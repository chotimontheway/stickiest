// HTTP server (spec 8): the static site from dist/ plus a few read only JSON routes. node:http only.
//   GET /api/boards                    weeks, newest first, with leader and seal
//   GET /api/boards/latest             summary of the newest board (no per token series)
//   GET /api/boards/:week              summary of one board
//   GET /api/boards/:week/raw          the exact sealed board bytes
//   GET /api/tokens/:week/:mint        one token row with its series
// The summaries and token rows are the public view of the sealed board (src/view.mjs): rank.move is
// counted the way the pages count it, and moveBasis says from which board. /raw is the sealed file.
//   GET /api/seal/:week                seal record plus a fresh chain check (cached 10 minutes)
//   GET /healthz                       { ok, latestWeek }
// No route accepts writes. The CoinGecko key is never used here: the server reads files only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { config, dirs } from './config.mjs';
import { isAddress, isWeek, safeMessage } from './util.mjs';
import { listWeeks, summarize, weekEntry, tokenDoc } from './export.mjs';
import { siteView } from './view.mjs';
import { createSealChecker, sealForBoard, isSealedBoard, sha256 } from './seal.mjs';
import { esc, TAGLINE } from '../public/js/format.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// Per IP token bucket for /api routes.
export function createRateLimiter({ perMinute = 120, burst = 30, now = Date.now } = {}) {
  const buckets = new Map();
  return function take(ip) {
    const t = now();
    let b = buckets.get(ip);
    if (!b) { b = { tokens: burst, at: t }; buckets.set(ip, b); }
    b.tokens = Math.min(burst, b.tokens + (t - b.at) / 60000 * perMinute);
    b.at = t;
    if (buckets.size > 10000) for (const [k, v] of buckets) if (t - v.at > 600000) buckets.delete(k);
    if (b.tokens < 1) return { ok: false, retryAfter: Math.ceil((1 - b.tokens) * 60 / perMinute) };
    b.tokens -= 1;
    return { ok: true };
  };
}

// The client address the rate limiter counts. Behind a reverse proxy or tunnel every request arrives
// from the proxy, so with trustProxy (TRUST_PROXY=1 in .env, only when a proxy you run sits in front)
// the last X-Forwarded-For hop is used: the address your proxy saw. Without it the socket peer is used,
// and a client cannot pick its own bucket by sending the header.
export function clientIp(req, trustProxy = false) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const hops = String(Array.isArray(xff) ? xff.join(',') : xff || '').split(',').map(s => s.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

export function createApp({
  boardsDir = dirs.boards, sealsDir = dirs.seals, distDir = dirs.dist,
  checker = null, perMinute = config.apiPerMinute, now = Date.now, trustProxy = config.trustProxy,
} = {}) {
  const checkSeal = checker || createSealChecker({ dir: sealsDir });
  const limit = createRateLimiter({ perMinute, burst: Math.max(10, Math.round(perMinute / 4)), now });

  // boards are read from disk and kept while the file is unchanged, at most BOARD_CACHE of them (the
  // least recently used one is dropped first), so memory does not grow with every archived week. The
  // archive list keeps only each week's small entry fields.
  const BOARD_CACHE = 4;
  const cache = new Map();
  const entries = new Map();
  function loadBoard(week) {
    if (!isWeek(week)) return null;
    const file = path.join(boardsDir, week + '.json');
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    const hit = cache.get(week);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { cache.delete(week); cache.set(week, hit); return hit; }
    const bytes = fs.readFileSync(file);
    let board;
    // a half written or hand edited file is that week's problem only: a clear 503, never a crash
    try { board = JSON.parse(bytes.toString('utf8')); } catch { throw new HttpError(503, `The board file for ${week} cannot be read right now`); }
    const sha = sha256(bytes);
    const entry = { mtimeMs: st.mtimeMs, size: st.size, bytes, board, summary: null, sha, etag: '"' + sha.slice(0, 32) + '"' };
    cache.delete(week);
    cache.set(week, entry);
    while (cache.size > BOARD_CACHE) cache.delete(cache.keys().next().value);
    return entry;
  }
  // one week's archive entry without keeping its board; null (and a log line) for a file that does not parse
  function listEntry(week) {
    const file = path.join(boardsDir, week + '.json');
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    let e = entries.get(week);
    if (!e || e.mtimeMs !== st.mtimeMs || e.size !== st.size) {
      let b;
      try { b = loadBoard(week); } catch (err) { console.error(`[server] skipped ${week} in the archive list: ${safeMessage(err)}`); return null; }
      if (!b) return null;
      const { sealed: _sealed, ...rest } = weekEntry(b.board, sealsDir, b.sha);
      e = { mtimeMs: b.mtimeMs, size: b.size, sha: b.sha, rest };
      entries.set(week, e);
    }
    // the seal state can change without the board changing: read it each time
    const rec = sealForBoard(week, e.sha, sealsDir);
    return { ...e.rest, sealed: isSealedBoard(rec, e.sha) ? { cluster: rec.cluster, signature: rec.signature } : null };
  }
  const latestWeek = () => listWeeks(boardsDir)[0] || null;
  // the public view of a loaded board, made again when the published board of the week before changes
  function viewOf(b) {
    const pw = b.board.previous && b.board.previous.week;
    let prev = null;
    if (pw && pw !== b.board.week) { try { prev = loadBoard(pw); } catch { prev = null; } }
    const key = prev ? prev.sha : '';
    if (!b.view || b.viewKey !== key) { b.view = siteView(b.board, prev ? prev.board : null); b.viewKey = key; b.summary = null; }
    return b.view;
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', ...headers });
    res.end(body);
  }
  function json(req, res, status, obj, { cache: cc = 'no-store', etag = null } = {}) {
    const body = typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj);
    const tag = etag || (status === 200 ? '"' + crypto.createHash('sha1').update(body).digest('hex') + '"' : null);
    if (tag && req.headers['if-none-match'] === tag) return send(res, 304, '', { etag: tag, 'cache-control': cc });
    send(res, status, req.method === 'HEAD' ? '' : body, {
      'content-type': 'application/json; charset=utf-8', 'cache-control': cc, 'access-control-allow-origin': '*',
      ...(tag ? { etag: tag } : {}),
    });
  }
  // only the sealed board bytes are immutable, and only while a confirmed seal covers exactly these bytes
  // (a board rebuilt with --force after its seal is cached for 5 minutes until it is sealed again);
  // files derived from them by code (summaries, the table, token files) are cached for 5 minutes
  const weekCache = (week, sha) => (sha && isSealedBoard(sealForBoard(week, sha, sealsDir), sha) ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
  const DERIVED = 'public, max-age=300';

  async function api(req, res, parts) {
    // parts: path segments after /api
    if (parts[0] === 'boards' && parts.length === 1) {
      const weeks = listWeeks(boardsDir).map(listEntry).filter(Boolean);
      return json(req, res, 200, weeks, { cache: 'public, max-age=60' });
    }
    if (parts[0] === 'boards' && (parts.length === 2 || parts.length === 3)) {
      const week = parts[1] === 'latest' ? latestWeek() : parts[1];
      if (parts[1] !== 'latest' && !isWeek(week)) throw new HttpError(400, 'Week must look like 2026-W50');
      if (!week) throw new HttpError(404, 'No board built yet. Run npm run report.');
      const b = loadBoard(week);
      if (!b) throw new HttpError(404, `No board for ${week}`);
      if (parts.length === 3) {
        if (parts[2] !== 'raw' || parts[1] === 'latest') throw new HttpError(404, 'Not found');
        if (req.headers['if-none-match'] === b.etag) return send(res, 304, '', { etag: b.etag });
        return send(res, 200, req.method === 'HEAD' ? '' : b.bytes, { 'content-type': 'application/json', 'cache-control': weekCache(week, b.sha), etag: b.etag, 'access-control-allow-origin': '*' });
      }
      const view = viewOf(b);
      if (!b.summary) b.summary = JSON.stringify(summarize(view));
      return json(req, res, 200, b.summary, { cache: DERIVED });
    }
    if (parts[0] === 'tokens' && parts.length === 3) {
      const [, week, mint] = parts;
      if (!isWeek(week)) throw new HttpError(400, 'Week must look like 2026-W50');
      if (!isAddress(mint)) throw new HttpError(400, 'That is not a Solana token address');
      const b = loadBoard(week);
      if (!b) throw new HttpError(404, `No board for ${week}`);
      const t = b.board.tokens[mint];
      if (!t) {
        const nr = (b.board.notRanked || []).find(n => n.mint === mint);
        throw new HttpError(404, nr ? `${nr.symbol} is tracked but has no row this week: ${nr.text}` : `That token is not on the ${week} board`);
      }
      return json(req, res, 200, tokenDoc(viewOf(b), week, mint), { cache: DERIVED });
    }
    if (parts[0] === 'seal' && parts.length === 2) {
      const week = parts[1];
      if (!isWeek(week)) throw new HttpError(400, 'Week must look like 2026-W50');
      const b = loadBoard(week);
      if (!b) throw new HttpError(404, `No board for ${week}`);
      const r = await checkSeal(week, b.sha);
      return json(req, res, 200, r, { cache: 'no-store' });
    }
    throw new HttpError(404, 'Not found');
  }

  const CSP = "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'";
  function serveStatic(req, res, urlPath) {
    let rel;
    try { rel = decodeURIComponent(urlPath); } catch { throw new HttpError(400, 'Bad path'); }
    if (rel.includes('\0')) throw new HttpError(400, 'Bad path');
    const root = path.resolve(distDir);
    let file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(403, 'Forbidden');
    let st = null;
    try { st = fs.statSync(file); } catch { /* missing */ }
    if (st && st.isDirectory()) { file = path.join(file, 'index.html'); try { st = fs.statSync(file); } catch { st = null; } }
    if (!st && !path.extname(file)) { const f = file + '.html'; try { st = fs.statSync(f); file = f; } catch { /* missing */ } }
    if (!st || !st.isFile()) {
      if (rel === '/' || rel === '/index.html') return placeholder(req, res);
      const nf = path.join(root, '404.html');
      if (fs.existsSync(nf)) return send(res, 404, req.method === 'HEAD' ? '' : fs.readFileSync(nf), { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': CSP });
      throw new HttpError(404, 'Not found');
    }
    const ext = path.extname(file).toLowerCase();
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const weekMatch = /^\/data\/(\d{4}-W\d{2})\/board\.json$/.exec(rel);
    // the published file must also be byte for byte the board file, or it is not the sealed board
    const weekSha = weekMatch ? (() => { const b = loadBoard(weekMatch[1]); return b && st.size === b.size ? b.sha : null; })() : null;
    const cc = ext === '.html' ? 'public, max-age=300'
      : weekMatch ? weekCache(weekMatch[1], weekSha)
        : /\.[0-9a-f]{8,}\.(js|css|png|svg|woff2|ttf)$/.test(file) ? 'public, max-age=31536000, immutable'
          : 'public, max-age=300';
    if (req.headers['if-none-match'] === etag) return send(res, 304, '', { etag, 'cache-control': cc });
    const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': cc, etag, 'content-length': st.size };
    if (ext === '.html') headers['content-security-policy'] = rel.startsWith('/embed/') ? CSP + '; frame-ancestors *' : CSP + "; frame-ancestors 'self'";
    if (rel.startsWith('/data/') || rel.startsWith('/embed/')) headers['access-control-allow-origin'] = '*';
    res.writeHead(200, { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', ...headers });
    if (req.method === 'HEAD') return res.end();
    // a file that vanished or cannot be opened after the stat (a rebuild, a lock) must not crash the server
    pipeline(fs.createReadStream(file), res, err => { if (err && !res.destroyed) res.destroy(); });
  }
  // a few rules from site.css for an empty dist (no stylesheet to link yet), so the dev only state still
  // looks like the site: newsprint paper, ink type, a serif title and the claret accent (review of 2026-12-14)
  const PLACEHOLDER_STYLE = '<style>:root{color-scheme:light dark}body{margin:0;background:#f7f4ec;color:#1a1814;font:17px/1.55 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}'
    + '.wrap{max-width:42rem;margin:0 auto;padding:56px 20px}.kicker{margin:0 0 8px;font-size:13px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#7a1f2b}'
    + '.page-h{margin:0 0 18px;padding-bottom:14px;border-bottom:3px double #1a1814;font:700 44px/1.1 "Source Serif 4",Georgia,"Times New Roman",serif}'
    + '.lead{font-size:19px;color:#5c574d}a{color:#7a1f2b;text-underline-offset:3px}'
    + '@media (prefers-color-scheme:dark){body{background:#161511;color:#ece7da}.page-h{border-color:#ece7da}.lead{color:#b9b2a2}.kicker,a{color:#e08a95}}</style>';
  function placeholder(req, res) {
    const week = latestWeek();
    const msg = week ? `The site pages have not been built yet. The ${week} board is at /api/boards/${week}.` : 'No board built yet. Run npm run report.';
    // the site's own stylesheet (public/ is copied to dist/ by every build), with a small inline style
    // for an empty dist; a phone gets a real viewport
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Stickiest Communities</title><link rel="icon" href="data:,">${fs.existsSync(path.join(path.resolve(distDir), 'css', 'site.css')) ? '<link rel="stylesheet" href="/css/site.css">' : PLACEHOLDER_STYLE}</head><body><main id="main"><div class="wrap prose"><p class="kicker">${esc(TAGLINE)}</p><h1 class="page-h">Stickiest Communities</h1><p class="lead">${esc(msg)}</p><p><a class="cg" href="https://www.coingecko.com" rel="noopener" target="_blank">Data from CoinGecko</a></p></div></main></body></html>`;
    send(res, 200, req.method === 'HEAD' ? '' : html, { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': CSP });
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('allow', 'GET, HEAD');
        throw new HttpError(405, 'Only GET and HEAD are supported');
      }
      if (url.pathname === '/healthz') return json(req, res, 200, { ok: true, latestWeek: latestWeek() });
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const ip = clientIp(req, trustProxy);
        const r = limit(ip);
        if (!r.ok) { res.setHeader('retry-after', String(r.retryAfter)); throw new HttpError(429, 'Too many requests; please slow down'); }
        const parts = url.pathname.slice(5).split('/').filter(Boolean);
        return await api(req, res, parts);
      }
      return serveStatic(req, res, url.pathname);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(`[server] ${safeMessage(e)}`);
      if (res.headersSent) { res.destroy(); return; }
      json(req, res, status, { error: status === 500 ? 'Internal error' : safeMessage(e) });
    }
  };
}

export function startServer({ port = config.port, host = process.env.HOST || '127.0.0.1', ...opts } = {}) {
  const server = http.createServer(createApp(opts));
  server.on('error', e => {
    console.error(e && e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Stop the other process or set PORT in .env.` : `Server error: ${safeMessage(e)}`);
    process.exit(1);
  });
  server.listen(port, host, () => console.log(`Stickiest Communities on http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();

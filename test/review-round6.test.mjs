// Fixes from the live review of 2026-12-14 (round 6): movement against the published previous board,
// archived token pages of tokens that left the board, the holder peak label on phones, the Verify page
// when the seal read fails, a deadline on the seal read, API URLs with a trailing slash, cache headers,
// the downloadable verify script, the widget page and the singular "1 week ago".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assembleBoard, publishedPositions } from '../src/boards.mjs';
import { THRESHOLDS } from '../src/metrics.mjs';
import { weeksAgoText } from '../src/flags.mjs';
import { applyPublishedMoves, VERIFY_KIT } from '../src/build.mjs';
import { sealBoard, createSealChecker, boardHash } from '../src/seal.mjs';
import { sealVerdict } from '../public/js/verdict.js';
import { peakLabelSpot, chartLayout } from '../public/js/chart.js';
import { ROOT, ASOF, META, holders, prices, fixtureBoard, fakeChain, tmpDir } from './helpers.mjs';

const SECRET = '2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6iuCXagjUCKEQF21awZnUGxmwD4m9vGXuC3qieHXJQHAcT';
const entries = () => Object.entries(META).map(([k, meta]) => ({ meta, holders: holders(k), prices: prices(k) }));

// ---------- movement ----------
test('movement compares with the published previous board when there is one; a token not ranked on it is new', () => {
  const plain = assembleBoard(entries(), ASOF, THRESHOLDS);
  const ranked = plain.boards.overall;
  assert.ok(ranked.length >= 3);
  assert.equal(plain.previous.reconstructed, true);
  // a published week 49 board on which the first ranked token was 7th and the second was not ranked
  const prevTokens = {};
  const prevOverall = [];
  ranked.slice(2).forEach((m, i) => { prevOverall.push(m); prevTokens[m] = { rank: { overall: i + 1 } }; });
  prevOverall.push(ranked[0]); prevTokens[ranked[0]] = { rank: { overall: 7 } };
  const published = { week: '2026-W49', boards: { overall: prevOverall }, tokens: prevTokens };
  assert.deepEqual(publishedPositions(published)[ranked[0]], 7);
  const b = assembleBoard(entries(), ASOF, THRESHOLDS, { published });
  assert.equal(b.previous.reconstructed, false);
  assert.equal(b.previous.week, '2026-W49');
  assert.equal(b.tokens[ranked[0]].rank.move, 7 - b.tokens[ranked[0]].rank.overall);
  assert.equal(b.tokens[ranked[1]].rank.move, 'new');
  // the leader of the published board decides "new leader": here it was another token, so it is new
  assert.equal(b.headline.kind, 'new_leader');
  assert.equal(b.headline.previousLeader, prevOverall[0]);
  // a board of another week is not used
  const wrong = assembleBoard(entries(), ASOF, THRESHOLDS, { published: { ...published, week: '2026-W40' } });
  assert.equal(wrong.previous.reconstructed, true);
});

test('the site shows movement against the published previous board without touching the sealed bytes', () => {
  const cur = fixtureBoard();
  const before = JSON.stringify(cur);
  cur.week = '2026-W51'; cur.previous = { ...cur.previous, week: '2026-W50', reconstructed: true };
  const m = cur.boards.overall;
  const prev = fixtureBoard();
  prev.boards.overall = [m[1], m[0]];
  for (const k of Object.keys(prev.tokens)) prev.tokens[k].rank.overall = null;
  prev.tokens[m[1]].rank.overall = 1; prev.tokens[m[0]].rank.overall = 2;
  const sealedBytes = JSON.stringify(prev);
  const basis = applyPublishedMoves(cur, { '2026-W50': { board: prev } });
  assert.deepEqual(basis, { week: '2026-W50', published: true });
  assert.equal(cur.tokens[m[0]].rank.move, 2 - cur.tokens[m[0]].rank.overall);
  assert.equal(cur.tokens[m[1]].rank.move, 1 - cur.tokens[m[1]].rank.overall);
  if (m[2]) assert.equal(cur.tokens[m[2]].rank.move, 'new');
  assert.equal(JSON.stringify(prev), sealedBytes);
  assert.notEqual(JSON.stringify(cur), before);
  // without the previous board the stored movement stays
  const lone = fixtureBoard();
  const moves = lone.boards.overall.map(x => lone.tokens[x].rank.move);
  assert.deepEqual(applyPublishedMoves(lone, {}), { week: lone.previous.week, published: false });
  assert.deepEqual(lone.boards.overall.map(x => lone.tokens[x].rank.move), moves);
});

// ---------- chart label ----------
test('the holder peak label stays inside the chart at phone widths', () => {
  const full = 'Holder peak 16,724, 15 Jun 2025', short = 'Holder peak 16,724';
  const m = { n: 30, hi: [100], pi: [100] };
  for (const width of [320, 360, 390, 720]) {
    const L = chartLayout(m, { width, height: 280 });
    for (let i = 0; i < m.n; i++) {
      const x = L.X(i);
      const p = peakLabelSpot(x, L, full, short);
      const w = p.label.length * 7.2;
      const left = p.anchor === 'end' ? p.x - w : p.x, right = p.anchor === 'end' ? p.x : p.x + w;
      assert.ok(left >= 0 && right <= width, `width ${width}, point ${i}: ${left} to ${right}`);
    }
  }
  // on a wide chart the full label with its date is kept
  const wide = chartLayout(m, { width: 720, height: 320 });
  assert.equal(peakLabelSpot(wide.X(5), wide, full, short).label, full);
});

// ---------- Verify page ----------
test('a failed seal read says so, offers Try again, and every note points at the memo above', () => {
  const sha = 'a'.repeat(64), week = '2026-W51', signer = 'Sig1111111111111111111111111111111111111111';
  const memo = `stickiest/1 board ${week} sha256:${sha} prev:genesis`;
  const rec = { status: 'sealed', cluster: 'mainnet-beta', signature: 'x', memo, signer };
  const failed = sealVerdict({ s: rec, computed: sha, apiOk: false, apiFailed: true, week, address: signer });
  assert.match(failed.note, /failed just now/);
  assert.match(failed.note, /memo above/);
  assert.equal(failed.retry, true);
  assert.equal(failed.kind, '');
  const staticHost = sealVerdict({ s: rec, computed: sha, apiOk: false, week, address: signer });
  assert.match(staticHost.note, /no live chain read/);
  assert.equal(staticHost.retry, false);
  const offline = sealVerdict({ s: { ...rec, chain: { ok: false, error: 'Could not reach Solana right now.' } }, computed: sha, apiOk: true, week, address: signer });
  assert.equal(offline.retry, true);
  for (const v of [failed, staticHost, offline]) assert.doesNotMatch(v.note, /below/);
});

test('the seal read answers within its deadline when the RPC hangs', async () => {
  const dir = tmpDir();
  try {
    const chain = fakeChain();
    const board = fixtureBoard();
    await sealBoard({ week: '2026-W50', board, cluster: 'devnet', secret: SECRET, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    const hang = () => new Promise(() => {});
    const check = createSealChecker({ dir, rpcFor: () => hang, deadlineMs: 150 });
    const t0 = Date.now();
    const r = await check('2026-W50', boardHash(board));
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(r.chain.ok, false);
    assert.match(r.chain.error, /Could not reach Solana/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- Vercel config ----------
test('vercel.json sends API URLs with a trailing slash to the function and caches static files', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const src = v.rewrites.map(r => r.source);
  for (const s of ['/api/:route*/', '/api/:route*', '/healthz']) assert.ok(src.includes(s), s);
  // /healthz/ redirects to /healthz (a rewrite of that exact path did not match on Vercel)
  assert.ok((v.redirects || []).some(r => r.source === '/healthz/' && r.destination === '/healthz' && r.permanent === false));
  // the slash form comes first, so it never falls through to the static 404
  assert.ok(src.indexOf('/api/:route*/') < src.indexOf('/api/:route*'));
  const cc = s => (v.headers.find(h => h.source === s) || { headers: [] }).headers.find(h => h.key === 'Cache-Control');
  assert.match(cc('/fonts/(.*)').value, /max-age=31536000/);
  assert.match(cc('/(css|js)/(.*)').value, /max-age=300/);
  assert.match(cc('/(img|cards)/(.*)').value, /max-age=3600/);
  // HTML and data keep the platform default, so a new week shows at once
  assert.ok(!v.headers.some(h => /data|html/.test(h.source) && h.headers.some(x => x.key === 'Cache-Control')));
});

test('the web serif is a renamed Latin subset; the original fonts stay for the cards', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /StickiestSerif-Semibold\.ttf/);
  assert.doesNotMatch(css, /SourceSerif4-/);
  for (const f of ['StickiestSerif-Semibold.ttf', 'StickiestSerif-Bold.ttf']) {
    const b = fs.readFileSync(path.join(ROOT, 'public', 'fonts', f));
    assert.ok(b.length < 150_000, f);
    // the Reserved Font Name is not used as the family name of the modified font
    assert.ok(b.includes(Buffer.from('Stickiest Serif', 'utf16le').swap16()) || b.includes(Buffer.from('Stickiest Serif')), f);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'public', 'fonts', 'SourceSerif4-Bold.ttf')));
});

test('"1 week ago", never "1 weeks ago"', () => {
  assert.equal(weeksAgoText(0), 'this week');
  assert.equal(weeksAgoText(1), '1 week ago');
  assert.equal(weeksAgoText(3), '3 weeks ago');
});

// ---------- the built site ----------
const dist = path.join(ROOT, 'dist');
const built = fs.existsSync(path.join(dist, 'index.html'));
const read = rel => fs.readFileSync(path.join(dist, rel), 'utf8');

test('built site: an archived token page links to the latest week only when the token has a page there', { skip: !built }, () => {
  const weeks = JSON.parse(read('data/weeks.json')).map(w => w.week);
  if (weeks.length < 2) return;
  const [latest, ...older] = weeks;
  for (const w of older) {
    const dir = path.join(dist, 'weeks', w, 't');
    if (!fs.existsSync(dir)) continue;
    for (const mint of fs.readdirSync(dir)) {
      const html = read(`weeks/${w}/t/${mint}/index.html`);
      const has = fs.existsSync(path.join(dist, 't', mint, 'index.html'));
      assert.equal(html.includes(`href="/t/${mint}/"`), has, `${w} ${mint}`);
      if (!has) assert.match(html, new RegExp(`not tracked on the latest board`));
      // an archived page shares its own token card when one exists
      const card = `/cards/${w}/t/${mint}.png`;
      if (fs.existsSync(path.join(dist, card))) assert.match(html, new RegExp(`og:image" content="[^"]*${card.replace(/[.]/g, '\\.')}"`));
    }
  }
  assert.ok(latest);
});

test('built site: no "1 weeks", the widget page, the verify kit and the mainnet signer link first', { skip: !built }, () => {
  assert.doesNotMatch(read('index.html'), /\b1 weeks\b/);
  const widget = read('widget/index.html');
  assert.match(widget, /&lt;iframe src=&quot;[^&]*\/embed\/top10\.html&quot; width=&quot;360&quot; height=&quot;420&quot;/);
  assert.match(widget, /Data from CoinGecko/);
  assert.match(read('index.html'), /href="\/widget\/">Top 10 widget/);
  for (const f of VERIFY_KIT) assert.equal(read(`verify/kit/${f}`), fs.readFileSync(path.join(ROOT, f), 'utf8'), f);
  const verify = read('verify/index.html');
  assert.match(verify, /verify\/kit\/scripts\/verify\.mjs/);
  const main = verify.indexOf('Signer on Solana Explorer (mainnet)');
  assert.ok(main > 0);
  const dev = verify.indexOf('Signer on Solana Explorer (devnet)');
  assert.ok(dev === -1 || dev > main);
});

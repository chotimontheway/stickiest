// Makes the demo film: dist/video/stk-demo.mp4 (1920 by 1080, 30 frames a second, H.264 with AAC sound
// at -14 LUFS, true peak at -1 dBTP or under).
//
//   node video/render.mjs [profile-root=<folder>]                 the whole film
//   node video/render.mjs stills=3,15,40 [profile-root=<folder>]  pictures of those seconds and one sheet
//                                                                 of them all, in dist/video/stills
//   site=http://127.0.0.1:8822                                    a local copy instead (to try a change)
//
// How: every page in the film is the production site (the Live demo address in README.md), opened in a
// headless Chrome or Edge with a new, empty profile (made under profile-root, the system temp folder by
// default, and deleted at the end; downloads are refused). The film is made frame by frame:
// video/director.js moves a camera over the real pages and draws the cursor, captions and highlights;
// the tabs, the search box, the TRUMP row, the head to head links and the menu are really clicked or
// typed into at their moments, and the Verify page really hashes the board in the browser and reads the
// seal from Solana mainnet. The hook, title, CoinGecko and closing cards are drawn by video/cards.js.
// Every number on screen is read from the live site: from its pages while they are filmed, and for the
// cards from its own data files (/data/weeks.json, the TRUMP token file, /project.js) and its Method
// page. No dash mark or double hyphen may show: the card texts, every caption and the page text in every
// frame are checked, and the film stops (leaving no MP4) on one. The music (video/music.mjs) runs on the
// same clock (video/timeline.mjs). Needs ffmpeg.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FPS, FRAMES, SCENES, MOMENTS, DURATION, cueFrame } from './timeline.mjs';
import { renderMusic } from './music.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'video');
const LOUDNESS = -14; // LUFS, integrated
const PEAK_LIMIT = 0.79; // the limiter's first ceiling in sample values; lowered if the AAC goes over TRUE_PEAK
const TRUE_PEAK = -1; // dBTP, the most the AAC in the film may reach
const TRUMP = '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN';

const args = process.argv.slice(2);
const flag = name => {
  const i = args.findIndex(a => a.replace(/^-+/, '').split('=')[0] === name);
  if (i < 0) return null;
  return args[i].includes('=') ? args[i].slice(args[i].indexOf('=') + 1) : (args[i + 1] ?? '');
};
const stills = flag('stills')?.split(',').map(Number).filter(n => Number.isFinite(n) && n >= 0) ?? null;
const profileRoot = path.resolve(flag('profile-root') || os.tmpdir());
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ffmpeg = list => { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...list], { encoding: 'utf8', maxBuffer: 1 << 28 }); if (r.error) throw new Error(`ffmpeg did not start: ${r.error.message}`); return r; };
const need = (m, what) => { if (!m) throw new Error(`the film could not find ${what}`); return m; };
const unhtml = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();

// The production site and the repository, as README.md names them
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const LIVE_SITE = new URL(need(readme.match(/^Live demo: \[(https:\/\/[^\]]+)\]/m), 'the Live demo line in README.md')[1]).origin;
// site=<origin> films a local copy instead, only to try a change to the film; the film itself is made
// from the production site
const SITE = flag('site') ? new URL(flag('site')).origin : LIVE_SITE;
const HOST = new URL(LIVE_SITE).host;
const REPO = need(readme.match(/https:\/\/github\.com\/chotimontheway\/stickiest(?=[^\w-]|$)/), 'the repository address in README.md')[0];

// What the cards show, read from the live site's own files
const get = async (p, as = 'json') => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(SITE + p, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'stickiest-demo-film' } });
    if (r.ok && !r.headers.get('x-vercel-mitigated')) return as === 'json' ? r.json() : r.text();
    console.log(`${p} answered ${r.status}${r.headers.get('x-vercel-mitigated') ? ' (Vercel checkpoint)' : ''}; waiting`);
    await sleep(20000 * (i + 1));
  }
  throw new Error(`${SITE}${p} could not be read`);
};
const weeks = await get('/data/weeks.json');
const W = weeks[0];
const tok = await get(`/data/${W.week}/t/${TRUMP}.json`);
const projectJs = await get('/project.js', 'text');
const SIGNER = need(projectJs.match(/PROJECT_SIGNER = '([1-9A-HJ-NP-Za-km-z]{32,44})'/), 'the project signer in /project.js')[1];
const methodHtml = await get('/method/', 'text');
const homeHtml = await get('/', 'text');
const kicker = unhtml(need(homeHtml.match(/<p class="mast-kicker">([\s\S]*?)<\/p>/), 'the masthead kicker')[1]);
const weekLabel = unhtml(need(homeHtml.match(/<span class="mast-week"><b>([^<]+)<\/b>/), 'the week line')[1]);
const runLine = need(unhtml(methodHtml).match(/A weekly run reads about ([\d,]+) CoinGecko answers \((\d+) holder histories, (\d+) price histories, (plus the universe and metadata)/), 'the weekly run line on the Method page');
console.log(`site ${SITE}, ${weekLabel} (${W.week}), signer ${SIGNER}`);

// numbers in the site's own formats
const pct1 = x => `${(x * 100).toFixed(1)}%`;
const T = tok.token;
// each line as a percent of its own peak (holders of the holder peak, price of the window high, as the
// token page draws them), from the holder peak week on: before it, a launch ramp from a handful of holders
const peakIdx = need(T.series.t.indexOf(T.holders.peakAt) + 1, 'the holder peak week in the series') - 1;
const hookSeries = T.series.t.map((d, i) => [Date.parse(d) / 1000, T.series.h[i] == null ? null : (T.series.h[i] / T.holders.peak) * 100, T.series.p[i] == null ? null : (T.series.p[i] / T.price.peak) * 100]).slice(peakIdx);
const lastH = T.holders.retention, lastP = T.price.now / T.price.peak;
const money = x => (x >= 100 ? `$${x.toFixed(0)}` : x >= 1 ? `$${x.toFixed(2)}` : `$${x.toPrecision(3)}`);
const intf = x => x.toLocaleString('en-US');

const ENDPOINT_WHY = [
  [/^\/coins\/list/, [['Every coin with its platforms: ', false], ['the Solana mint', true], [' and the home chain of each token', false]]],
  [/^\/coins\/markets/, [['The candidates: ', false], ['Solana meme and ecosystem tokens', true], [' by market cap, page by page', false]]],
  [/^\/coins\/\{id\}$/, [['Categories for the ', false], ['division', true], [' and the exclusions, plus image and links', false]]],
  [/holders_chart/, [['Weekly holder counts', true], [': the heart of the board, the "kept" in every row', false]]],
  [/market_chart/, [['Daily prices', true], [' for the price fall, the 7 day and 4 week changes and the charts', false]]],
  [/\/info$/, [['Top 10 wallet share', true], [' of supply, as a dated snapshot on the token pages', false]]],
];
const endpoints = tok.source.endpoints;
if (endpoints.length !== 6 || tok.source.name !== 'CoinGecko') throw new Error('the token file no longer lists six CoinGecko endpoints');

const cardsData = {
  hook: {
    cue: cueFrame('hook'), qAt: 110,
    kicker: `${T.name} (${T.symbol}) on Solana, ${weekLabel}`,
    line1: [[`The price of ${T.name} fell `, null], [pct1(T.price.drawdown), 'p'], ['.', null]],
    line2: [['Its holders: still ', null], [pct1(lastH), 'h'], [' of the peak.', null]],
    question: 'Price charts show the crash. This ranks who stayed.',
    series: hookSeries,
    axis: [[100, '100'], [50, '50'], [0, '0']],
    peakLabel: `Each line as a percent of its own peak. Holder peak ${intf(T.holders.peak)}`,
    hLabel: `Holders ${pct1(lastH)}`, hSub: `${intf(T.holders.now)} holders`,
    pLabel: `Price ${pct1(lastP)}`, pSub: money(T.price.now),
  },
  title: { kicker },
  data: {
    title: 'How CoinGecko data drives it',
    sub: 'Six CoinGecko API endpoints build every weekly board. The key stays on the build machine; the site needs none.',
    rows: endpoints.map(ep => ({ ep, why: need(ENDPOINT_WHY.find(([re]) => re.test(ep.split('?')[0])), `a purpose for ${ep}`)[1] })),
    foot: `A weekly run reads about ${runLine[1]} CoinGecko answers: ${runLine[2]} holder histories, ${runLine[3]} price histories, ${runLine[4]}.`,
    // the highlight steps down the rows and holds on the holder counts (the row the board is built on)
    hold: need(endpoints.findIndex(ep => /holders_chart/.test(ep)) + 1, 'the holders_chart endpoint') - 1,
    caps: [[6, 98, 'Six CoinGecko endpoints build each weekly board.'], [104, 214, 'Weekly holder counts: the heart of the board.']],
  },
  outro: {
    kicker,
    links: [['Live', HOST], ['Code', REPO.replace(/^https:\/\//, '')], ['Sealed', `on Solana mainnet, signer ${SIGNER}`, 'm'], ['Built for', 'Superteam Long Tail hackathon, Analytics, Data and Media track', 's']],
    foot: `(coingecko.com): weekly holder counts and daily prices. ${weekLabel}.`,
  },
};

// Motion helpers
const clamp01 = x => Math.min(1, Math.max(0, x));
const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const ramp = (f, a, b) => ease(clamp01((f - a) / (b - a)));
const mix = (a, b, p) => (typeof a === 'number' ? a + (b - a) * p : Object.fromEntries(Object.keys(a).map(k => [k, typeof a[k] === 'number' ? a[k] + (b[k] - a[k]) * p : b[k]])));
const keys = (f, list) => {
  if (f <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) if (f <= list[i][0]) return mix(list[i - 1][1], list[i][1], ease((f - list[i - 1][0]) / (list[i][0] - list[i - 1][0])));
  return list.at(-1)[1];
};
const during = (f, a, b, fade = 12) => ramp(f, a, a + fade) * (1 - ramp(f, b - fade, b));
const pick = (f, items) => items.find(it => f >= it[0] && f < it[1]) || null;
const capAt = (f, items) => { const it = pick(f, items); return it ? { text: it[2], lead: it[3] || '', o: during(f, it[0], it[1]) } : null; };
const hlAt = (f, items) => { const it = pick(f, items); return it && it[2] ? { ...it[2], o: during(f, it[0], it[1], 10) } : null; };
const clickAt = (f, at) => { const c = at.filter(a => a <= f).at(-1); return c != null && f - c < 16 ? (f - c) / 16 : null; };
const pressAt = (f, box, at) => (box ? { ...box, o: during(f, at, at + 12, 3) } : null);
const fades = (lf, n, inF = 10, outF = 10) => clamp01((inF ? 1 - ramp(lf, 0, inF) : 0) + (outF ? ramp(lf, n - outF, n) : 0));
const union = (...rs) => {
  rs = rs.flat().filter(Boolean);
  if (!rs.length) return null;
  const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y));
  return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y };
};
const mid = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
// The camera. The frame is 1280 by 720 CSS pixels; its lowest BAND pixels hold the caption, so a framed
// block ends above them.
const BAND = 120;
const USABLE = 720 - BAND;
const frameTop = (fx, top, s) => ({ fx, fy: top + 360 / s, s });
const fitTop = (box, top, bottom, max = 1.3, room = 40) => { const s = Math.max(1, Math.min(max, (1280 - room) / box.w, (USABLE - 12) / (bottom - top))); return frameTop(box.x + box.w / 2, top, s); };
const drift = (c, k) => ({ ...c, s: c.s * k });
// the band covers the page from y down, while a shot holds (null while the camera moves)
const maskAt = (f, items) => { const it = items.find(m => f >= m[0] && f < m[1]); return it ? it[2] : null; };
const firstSentence = s => need(s.match(/^[^.]+\./), `a sentence in "${s}"`)[0];

// Servers and the browser
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf' };
const allowed = [path.join(root, 'video') + path.sep, path.join(root, 'public', 'fonts') + path.sep];
const server = http.createServer((req, res) => {
  const file = path.join(root, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''));
  if (req.method !== 'GET' || !allowed.some(d => file.startsWith(d)) || !TYPES[path.extname(file)] || !fs.existsSync(file)) return void res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const cardsBase = `http://127.0.0.1:${server.address().port}`;

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p));
if (!exe) throw new Error('Neither Chrome nor Edge was found on this computer.');
fs.mkdirSync(profileRoot, { recursive: true });
const profile = fs.mkdtempSync(path.join(profileRoot, 'stk-film-profile-'));
const port = await freePort();
const browser = spawn(exe, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions', '--hide-scrollbars', '--mute-audio', '--window-size=1280,720', '--force-device-scale-factor=1.5', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });

let ended = false;
async function end() {
  if (ended) return;
  ended = true;
  browser.kill();
  server.close();
  await sleep(1000);
  for (let i = 0; i < 12; i++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(500); } }
  console.log(fs.existsSync(profile) ? `the browser profile could not be removed: ${profile}` : 'the browser profile was removed');
}

try {
  let target = null;
  for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { await sleep(250); } }
  if (!target) throw new Error('The browser did not start.');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  let ids = 0;
  const waiting = new Map();
  const thrown = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') thrown.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(r => { const id = ++ids; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? JSON.stringify(r.result.exceptionDetails));
    return r.result?.result?.value;
  };
  const J = JSON.stringify;
  const shot = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).result.data, 'base64');

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.setBypassCSP', { enabled: true });
  const dl = await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  if (dl.error) await send('Page.setDownloadBehavior', { behavior: 'deny' });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${J(SITE)}) { window.__film = ${J({ band: BAND })};\n${fs.readFileSync(path.join(root, 'video', 'director.js'), 'utf8')} }` });

  // waits until a page is ready: its own condition, every image loaded (lazy ones made eager), fonts
  async function settle(ready, what) {
    let ok = false;
    for (let i = 0; i < 400 && !ok; i++) {
      ok = await run(`document.readyState !== 'loading' && !/Security Checkpoint/i.test(document.title) && (${ready})`).catch(() => false);
      if (!ok) await sleep(100);
    }
    if (!ok) {
      const title = await run('document.title').catch(() => '');
      throw new Error(`${what} did not get ready (${title})`);
    }
    await run(`(() => { for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager'; return true; })()`);
    await run(`Promise.race([document.fonts.ready.then(() => Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })))), new Promise(r => setTimeout(r, 10000))]).then(() => true)`);
    await sleep(600);
  }
  async function open(url, ready) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await send('Page.navigate', { url });
      try { await settle(`location.href === ${J(url)} && (${ready})`, url); return; } catch (e) {
        const title = await run('document.title').catch(() => '');
        if (!/Security Checkpoint/i.test(title) || attempt === 2) throw e;
        console.log('Vercel checkpoint; waiting 3 minutes'); await sleep(180000);
      }
    }
  }
  const page = { key: null };
  // a real click on an element of the current page that opens another page
  async function clickThrough(spec, ready, what) {
    const before = await run('location.href');
    const ok = await run(`(() => { const e = window.__find(${J(spec)}); if (!e) return false; e.click(); return true; })()`);
    if (!ok) throw new Error(`the film could not find ${J(spec)} to click`);
    for (let i = 0; i < 200; i++) { const h = await run('location.href').catch(() => before); if (h !== before) break; await sleep(100); }
    await settle(ready, what);
  }
  const rects = spec => run(`window.__rects(${J(spec)})`);
  const text = spec => run(`window.__text(${J(spec)})`);
  const waitFor = async (cond, what, ms = 30000) => {
    const t = Date.now();
    while (Date.now() - t < ms) { if (await run(cond).catch(() => false)) return; await sleep(100); }
    throw new Error(`timed out waiting for ${what}`);
  };
  // where the band should start in a shot of the league table: just above the foot of the last row that
  // shows whole above the band (cam at its closest drift k), so the next row is never cut in half
  const rowCut = async (cam, k = 1) => {
    const bottoms = await run(`(() => { const b = document.body, keep = b.style.transform; b.style.transform = 'none'; const out = [...document.querySelectorAll('.league-table tbody tr.row')].map(r => r.getBoundingClientRect().bottom); b.style.transform = keep; return out; })()`);
    const lim = cam.fy + (USABLE - 360 - 8) / (cam.s * k);
    const n = bottoms.filter(y => y <= lim).length;
    return n && n < bottoms.length ? bottoms[n - 1] - 6 : null;
  };

  // ---------- the scenes on the live site ----------
  const tableReady = tab => `document.getElementById('tab-${tab}').getAttribute('aria-selected') === 'true' && !document.querySelector('.row-skel') && !!document.querySelector('.league-table tbody tr.row')`;
  const homeReady = `!!document.querySelector('.chart-hero .chart-plot svg .sc-dot') && document.querySelectorAll('.league-table tbody tr.row').length >= 10 && !!document.querySelector('.tiles .tile-value')`;
  const tokenReady = `!!document.querySelector('.token-head') && !!document.querySelector('.chart-main .chart-plot svg line.grid') && !!document.querySelector('.field-text')`;
  const vsReady = `!!document.querySelector('#vs-h') && /kept/.test(document.querySelector('#vs-h').textContent) && document.querySelectorAll('.vs-charts svg').length >= 2`;
  const fadeReady = `!!document.querySelector('.fade-panel .chart-plot svg line.grid') && !!document.querySelector('.fade .tiles .tile-value')`;
  const verifyReady = `!!document.querySelector('[data-seal-box] .result') && /INTACT|DIFFERENT/.test((document.querySelector('[data-file-result]') || {}).textContent || '')`;
  const PAGES = {
    home: { url: `${SITE}/`, ready: homeReady },
    token: { url: `${SITE}/t/${TRUMP}/`, ready: tokenReady, via: ['home', `.league-table tbody tr.row a[href*="${TRUMP}"]`] },
    vs: { url: null, ready: vsReady, via: ['token', ['.field-links a', '^Compare']] },
    fade: { url: `${SITE}/fade/`, ready: fadeReady, via: ['vs', '.topbar .nav a[href="/fade/"]'] },
    verify: { url: `${SITE}/verify/`, ready: verifyReady, via: ['fade', '.topbar .nav a[href="/verify/"]'] },
  };
  const PAGE_OF = { home: 'home', table: 'home', search: 'home', token: 'token', vs: 'vs', fade: 'fade', verify: 'verify' };

  async function enterPage(key) {
    if (page.key === key) return;
    const P = PAGES[key];
    if (P.via && page.key === P.via[0]) await clickThrough(P.via[1], P.ready, key);
    else await open(P.url || `${SITE}/vs/?a=${TRUMP}&b=${weeks[0].leader.mint}`, P.ready);
    page.key = key;
    page.url = await run('location.href');
  }

  // Each scene: setup() measures its page and returns frame(lf) and its actions (real clicks and typing
  // at their frames, each followed by a fresh measure)
  const SC = {};
  SC.home = async () => {
    const M = await rects({ kicker: '.mast-kicker', mastLine: '.mast-line', week: '.mast-week', badge: '.badge-sealed', cg: '.mast-cg', heroText: '.hero-text', headline: '#hero-h', fig: '.hero-fig', map: '.chart-hero', plot: '.chart-hero .chart-plot', sentence: '.hero-sentence' });
    const week = need((await text('.mast-week')).match(/^Week \d+, \d{4}/), 'the week on the home page')[0];
    const figText = await text('.hero-fig .fig');
    const figCap = await text('.hero-fig .fig-cap');
    const sym = need(figCap.match(/of (\S+?)'s holder peak/), 'the symbol in the headline figure')[1];
    const ranked = need((await text('.hero-sentence')).match(/one of the (\d+) ranked tokens/), 'the ranked count')[1];
    // the TRUMP dot, found by pointing at each dot and reading the tooltip. Only TRUMP is pointed at: the
    // tooltip opens beside its dot, and the leader's, at the top right, would cover the median label
    const tr = need(await run(`(() => {
      const plot = document.querySelector('.chart-hero .chart-plot'), tip = document.querySelector('.chart-hero .chart-tip');
      const b = document.body, keep = b.style.transform; b.style.transform = 'none';
      const box = plot.getBoundingClientRect();
      const head = () => ((tip.querySelector('.tip-head') || {}).textContent || '').split(' (')[0];
      let found = null;
      for (const c of plot.querySelectorAll('circle.sc-dot')) {
        const x = +c.getAttribute('cx'), y = +c.getAttribute('cy');
        plot.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + x, clientY: box.top + y, bubbles: true, pointerType: 'mouse' }));
        if (head() === 'TRUMP') { found = { x, y, tip: [...tip.querySelectorAll('.tip-row')].map(r => r.textContent.trim()) }; break; }
      }
      // the point the cursor rests on: a little up and right of the dot, as long as the site still reads
      // that point as the same dot
      if (found) {
        found.at = { x: found.x, y: found.y };
        for (const [dx, dy] of [[9, -6], [7, -5], [5, -3], [0, 0]]) {
          plot.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + found.x + dx, clientY: box.top + found.y + dy, bubbles: true, pointerType: 'mouse' }));
          if (head() === 'TRUMP') { found.at = { x: found.x + dx, y: found.y + dy }; break; }
        }
      }
      plot.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      b.style.transform = keep;
      return found;
    })()`), 'the TRUMP dot on the league map');
    const tKept = need(tr.tip[0].match(/^([\d.]+%) kept/), 'the kept share in the TRUMP tooltip')[1];
    const tFall = need(tr.tip[1].match(/^([\d.]+%) price fall/), 'the price fall in the TRUMP tooltip')[1];
    const tScore = need(tr.tip[2].match(/^([\d.]+) score/), 'the score in the TRUMP tooltip')[1];
    const camA = { fx: 640, fy: 360, s: 1 };
    // the masthead and the headline under it, one held shot a little closer, with the whole masthead line
    // in the frame (the week at its left, the seal and CoinGecko at its right); the seal badge and the
    // CoinGecko credit are then lit in place, one after the other
    const sH = Math.max(1, Math.min(1.2, (1280 - 56) / M.mastLine.w));
    const camH = frameTop(M.mastLine.x + M.mastLine.w / 2, M.kicker.y - 22, sH);
    const camB = frameTop(640, M.heroText.y - 22, 1);
    const pl = M.plot, sP = Math.min(1.42, (USABLE - 16) / pl.h, (1280 - 40) / pl.w);
    const camC = frameTop(pl.x + pl.w / 2, pl.y - 6, sP);
    // the cursor travels with no hover (so it opens no tooltip on the way), points at TRUMP on arrival and
    // stays there, its tooltip open, until the scene ends after the TRUMP caption
    const TH = tr.at;
    const path = lf => keys(lf, [[356, { x: TH.x - 60, y: TH.y + 70 }], [390, TH], [520, TH]]);
    return {
      frame: lf => ({
        cam: keys(lf, [[0, camA], [26, camH], [110, drift(camH, 1.01)], [130, camB], [252, drift(camB, 1.01)], [272, camC], [519, drift(camC, 1.01)]]),
        hl: hlAt(lf, [[28, 69, { ...M.badge, pad: 6 }], [69, 110, { ...M.cg, pad: 6 }], [134, 252, M.fig]]),
        // around the league map the page is covered, not dimmed: a zoomed shot shows no half words at its edges
        wash: lf >= 254 ? { ...M.map, a: 1, o: ramp(lf, 254, 272) } : null,
        hover: lf >= 390 ? { sel: '.chart-hero .chart-plot', ...path(lf) } : null,
        cur: { x: pl.x + path(lf).x, y: pl.y + path(lf).y, o: lf >= 356 ? ramp(lf, 356, 368) : 0 },
        cap: capAt(lf, [
          [6, 108, `The live board for ${week}.`, `${HOST}:`],
          [130, 256, `${sym} kept ${figText} of its holder peak.`, 'Headline of the week:'],
          [272, 398, `all ${ranked} ranked tokens, kept against price fall.`, 'The league map:'],
          [404, 520, `TRUMP kept ${tKept} through a ${tFall} price fall, score ${tScore}.`],
        ]),
        fade: fades(lf, 520, 12, 0),
      }),
      actions: [],
    };
  };

  SC.table = async () => {
    const specs = { tiles: 'section.tiles', demos: 'section.demos', head: '.league-head', tabs: '.tabs', note: '.board-note', rows: { all: '.league-table tbody tr.row:nth-child(-n+3)' }, row1: '.league-table tbody tr.row', growth: '#tab-growth', losing: '#tab-scatter', thead: '.league-table thead' };
    let M = await rects(specs);
    const tiles = await run(`[...document.querySelectorAll('section.tiles .tile')].map(t => [t.querySelector('.tile-label').textContent.trim(), t.querySelector('.tile-value').textContent.trim()])`);
    const tracked = need(tiles.find(t => t[0] === 'Tokens tracked'), 'the tokens tracked tile')[1];
    const medKept = need(tiles.find(t => t[0] === 'Median kept'), 'the median kept tile')[1];
    const note0 = firstSentence(await text('.board-note'));
    if (!/^Ranked by score: the share of peak holders still holding, times the share of price lost\.$/.test(note0)) throw new Error(`the Stickiest note changed: ${note0}`);
    const nGrowth = await text('#tab-growth .tab-n'), nLosing = await text('#tab-scatter .tab-n');
    let noteG = null, noteL = null, M2 = null, M3 = null;
    // the tiles, the story cards and the head of the table under them: the frame is full, not half empty
    const camT = fitTop(union(M.tiles, M.demos, M.tabs), M.tiles.y - 26, M.tabs.y + M.tabs.h + 6, 1.15);
    const camL = frameTop(640, M.head.y - 14, 1.12);
    const { tabGrowth: g, tabLosing: l } = MOMENTS;
    let cut0 = await rowCut(camL, 1.012), cutG = null, cutL = null;
    // after each click the cursor rests right of the tabs, off any text
    const REST = { x: M.growth.x + M.growth.w + 80, y: mid(M.growth).y };
    const cur = lf => {
      const G = mid(M.growth), L2 = mid(M.losing);
      return { ...keys(lf, [[236, { x: G.x + 120, y: G.y + 160 }], [g - 6, { x: G.x, y: G.y + 4 }], [g + 30, REST], [l - 34, REST], [l - 6, { x: L2.x, y: L2.y + 4 }], [l + 36, REST]]), o: ramp(lf, 236, 248) * (1 - ramp(lf, 620, 636)), click: clickAt(lf, [g, l]) };
    };
    return {
      frame: lf => ({
        cam: keys(lf, [[0, drift(camT, 1.01)], [120, camT], [156, camL], [639, drift(camL, 1.012)]]),
        mask: maskAt(lf, [[0, 122, M.tabs.y + M.tabs.h + 12], [156, g, cut0], [g, l, cutG], [l, 640, cutL]]),
        hl: hlAt(lf, [[12, 116, M.tiles], [172, 290, M.row1], [g + 10, l - 6, M2 && M2.rows], [l + 10, 636, M3 && M3.rows]]),
        cur: cur(lf),
        press: lf >= g && lf < g + 14 ? pressAt(lf, M.growth, g) : lf >= l && lf < l + 14 ? pressAt(lf, M.losing, l) : null,
        cap: capAt(lf, [
          [6, 118, `${tracked} tokens tracked; the median ranked token kept ${medKept}.`],
          [158, 296, 'share of holders kept × share of price lost.', 'Ranked by score:'],
          [g + 8, l - 6, `${nGrowth} tokens added holders in 4 weeks as price fell.`, 'Growing while falling:'],
          [l + 8, 636, noteL, 'Losing holders fastest:'],
        ]),
      }),
      actions: [
        { at: g, run: async () => { await run(`document.getElementById('tab-growth').click(), true`); await waitFor(tableReady('growth'), 'the Growing while falling tab'); await sleep(900); noteG = firstSentence(await text('.board-note')); if (!/^Holders up over the last 4 weeks while the price fell\.$/.test(noteG)) throw new Error(`the Growing while falling note changed: ${noteG}`); M2 = await rects(specs); cutG = await rowCut(camL, 1.012); } },
        { at: l, run: async () => { await run(`document.getElementById('tab-scatter').click(), true`); await waitFor(tableReady('scatter'), 'the Losing holders fastest tab'); await sleep(900); noteL = firstSentence(await text('.board-note')); M3 = await rects(specs); cutL = await rowCut(camL, 1.012); } },
      ],
    };
  };

  SC.search = async () => {
    const specs = { head: '.league-head', q: '#q', stick: '#tab-stickiest', losing: '#tab-scatter', growth: '#tab-growth', row: `.league-table tbody tr.row a[href*="${TRUMP}"]`, logo: `.league-table tbody tr.row:has(a[href*="${TRUMP}"]) img`, trow: { all: `.league-table tbody tr.row` } };
    let M = await rects(specs);
    const camL = frameTop(640, M.head.y - 14, 1.12);
    const { tabStickiest: st, searchFocus: fo, searchType: ty, searchRow: rw } = MOMENTS;
    const S0 = mid(M.stick), Q = { x: M.q.x + 60, y: M.q.y + M.q.h / 2 };
    // the cursor starts where the table scene left it, right of the tabs
    const REST = { x: M.growth.x + M.growth.w + 80, y: mid(M.growth).y };
    const WORD = 'TRUMP';
    let cut = await rowCut(camL, 1.025);
    return {
      frame: lf => {
        // the row is clicked on the token's logo, so the cursor covers none of its text
        const R = M.logo ? mid(M.logo) : M.row ? { x: M.row.x + 100, y: M.row.y + 16 } : Q;
        return {
          cam: keys(lf, [[0, drift(camL, 1.012)], [259, drift(camL, 1.025)]]),
          mask: cut,
          cur: { ...keys(lf, [[0, REST], [st - 6, { x: S0.x, y: S0.y + 4 }], [st + 8, { x: S0.x + 4, y: S0.y + 5 }], [fo - 4, Q], [fo + 30, { x: Q.x + 4, y: Q.y + 4 }], [ty + 50, { x: Q.x + 8, y: Q.y + 30 }], [rw - 8, R], [rw + 20, R]]), o: 1 - ramp(lf, 244, 256), click: clickAt(lf, [st, fo, rw]) },
          press: lf >= st && lf < st + 14 ? pressAt(lf, M.stick, st) : null,
          hl: hlAt(lf, [[ty + 70, 250, M.row ? M.trow : null]]),
          cap: capAt(lf, [[8, 110, 'Search by symbol, name or full address.'], [116, 250, 'One row: kept, price fall, score, five weeks of form, holders.']]),
          fade: fades(lf, 260, 0, 10),
        };
      },
      actions: [
        { at: st, run: async () => { await run(`document.getElementById('tab-stickiest').click(), true`); await waitFor(tableReady('stickiest'), 'the Stickiest tab'); await sleep(700); M = await rects(specs); cut = await rowCut(camL, 1.025); } },
        { at: fo, run: async () => { await run(`document.getElementById('q').focus({ preventScroll: true }), true`); } },
        ...[...WORD].map((_, i) => ({ at: ty + i * 6, run: async () => { await run(`(() => { const i = document.getElementById('q'); i.value = ${J(WORD.slice(0, i + 1))}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`); await sleep(150); cut = await rowCut(camL, 1.025); } })),
        { at: ty + 5 * 6 + 2, run: async () => { await waitFor(`document.querySelectorAll('.league-table tbody tr.row').length <= 3 && !!document.querySelector('.league-table tbody tr.row a[href*="${TRUMP}"]')`, 'the TRUMP row'); await sleep(500); M = await rects(specs); cut = await rowCut(camL, 1.025); } },
      ],
    };
  };

  SC.token = async () => {
    const M = await rects({ conc: 'p.conc', crumbs: 'nav.crumbs', head: '.token-head', addr: '.token-addr', lead: 'p.lead', tiles: '.tiles-6', kept3: { all: '.tiles-6 .tile:nth-child(-n+3)' }, timing: 'p.timing', chart: 'figure.chart-main', plot: '.chart-main .chart-plot', field: '.token-field', fieldText: '.field-text', compare: ['.field-links a', '^Compare'] });
    const G = await run(`window.__plot('.chart-main .chart-plot')`);
    const tv = await run(`[...document.querySelectorAll('.tiles-6 .tile')].map(t => [t.querySelector('.tile-label').textContent.trim(), t.querySelector('.tile-value').textContent.trim()])`);
    const tile = l => need(tv.find(t => t[0] === l), `the ${l} tile`)[1];
    const name = (await text('h1.token-name')).replace(/\s+\S+$/, '');
    const field = need((await text('.field-text')).match(/the (\d+) other tokens tracked that long had a median of ([\d.]+%)/), 'the Against the field sentence');
    const ends = await run(`[...document.querySelectorAll('.chart-main .end-label')].map(e => e.textContent.replace(/\\s+/g, ' ').trim())`);
    const hEnd = need(ends.join(' | ').match(/Holders\s*([\d.]+%)/), 'the holders end label')[1];
    const pEnd = need(ends.join(' | ').match(/Price\s*([\d.]+%)/), 'the price end label')[1];
    // the head of the page and its six tiles fit one shot: the address first, then the tiles
    const cA = fitTop(M.tiles, M.crumbs.y - 12, M.timing.y + M.timing.h + 10, 1.15);
    const cC = fitTop(M.chart, M.chart.y - 8, M.chart.y + M.chart.h + 4, 1.2, 12);
    const cD = fitTop(union(M.field, M.conc), M.field.y - 22, M.conc.y + M.conc.h + 12, 1.18, 80);
    cD.fx = Math.max(cD.fx, M.field.x - 36 + 640 / cD.s);
    const hx = f => G.ox + G.x1 + (G.x2 - G.x1) * f, hy = G.oy + G.yTop + (G.yBot - G.yTop) * 0.5;
    // the pointer sweeps only where the site's tooltip covers none of the chart's own labels (the holder
    // peak note at the left, the end labels at the right): each point is tried on the page itself
    const clear = await run(`(() => {
      const b = document.body, keep = b.style.transform; b.style.transform = 'none';
      const plot = document.querySelector('.chart-main .chart-plot'), tip = document.querySelector('.chart-main .chart-tip'), pr = plot.getBoundingClientRect();
      const labels = [...plot.querySelectorAll('.mark-label, .end-label, .end-raw, .gap-label')].map(e => e.getBoundingClientRect());
      const out = [];
      for (let i = 0; i <= 100; i++) {
        plot.dispatchEvent(new PointerEvent('pointermove', { clientX: pr.left + ${G.ox + G.x1} + ${G.x2 - G.x1} * i / 100, clientY: pr.top + ${hy}, bubbles: true, pointerType: 'mouse' }));
        const t = tip.getBoundingClientRect();
        out.push(!labels.some(l => t.left < l.right + 8 && t.right > l.left - 8 && t.top < l.bottom + 4 && t.bottom > l.top - 4));
      }
      plot.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      b.style.transform = keep;
      return out;
    })()`);
    let run0 = [0, -1];
    for (let i = 0, a = -1; i <= 100; i++) { if (clear[i]) { if (a < 0) a = i; if (i - a > run0[1] - run0[0]) run0 = [a, i]; } else a = -1; }
    if (run0[1] - run0[0] < 30) throw new Error('the token chart has no wide stretch where its tooltip covers no label');
    const f0 = (run0[0] + 2) / 100, f1 = (run0[1] - 2) / 100;
    const C = mid(M.compare), cc = MOMENTS.compareClick;
    return {
      frame: lf => ({
        cam: keys(lf, [[0, cA], [290, drift(cA, 1.01)], [308, cC], [556, drift(cC, 1.008)], [574, cD], [759, drift(cD, 1.01)]]),
        mask: maskAt(lf, [[0, 290, M.timing.y + M.timing.h + 16], [308, 556, M.chart.y + M.chart.h + 12], [574, 760, M.conc.y + M.conc.h + 16]]),
        hl: hlAt(lf, [[16, 150, M.addr], [160, 286, M.kept3]]),
        hover: lf >= 316 && lf < 426 ? { sel: '.chart-main .chart-plot', x: hx(keys(lf, [[316, f0], [410, f1]])), y: hy } : null,
        // after the click the cursor moves off the link's text
        cur: lf < 570 ? { atHover: true, o: ramp(lf, 316, 326) * (1 - ramp(lf, 414, 426)) } : { ...keys(lf, [[590, { x: C.x + 160, y: C.y + 90 }], [cc - 6, { x: C.x, y: C.y + 3 }], [cc + 26, { x: C.x + M.compare.w / 2 + 40, y: C.y + 34 }]]), o: ramp(lf, 590, 600), click: clickAt(lf, [cc]) },
        press: pressAt(lf, lf >= cc ? M.compare : null, cc),
        cap: capAt(lf, [
          [6, 156, 'every token has a page, with its full Solana mint address.', `${name}:`],
          [156, 286, `Kept ${tile('Kept')}, price fall ${tile('Price fall')}, score ${tile('Score')} (kept × price fall).`],
          [306, 434, 'Holders and price, each as a percent of its own peak.'],
          [438, 556, `Now: holders ${hEnd} of peak, price ${pEnd} of its high.`],
          [576, 756, `${field[1]} other tokens this far past their peak kept a median of ${field[2]}.`, 'Against the field:'],
        ]),
        fade: fades(lf, 760, 10, 6),
      }),
      actions: [],
    };
  };

  SC.vs = async () => {
    const specs = { kicker: '.vs p.kicker', pick: 'form.vs-pick', pop: '.vs-popular', match: ['.vs-popular a', 'MELANIA'], verdict: '.vs-verdict', vhead: '#vs-h', sub: '.vs-sub', charts: '.vs-charts', fadeNav: '.topbar .nav a[href="/fade/"]' };
    let M = await rects(specs);
    let head = null;
    const mc = MOMENTS.matchupClick, fc = MOMENTS.fadeClick;
    const cA = frameTop(640, M.kicker.y - 20, 1.08);
    let cV = null, cC = null;
    return {
      frame: lf => {
        const P = mid(M.match), Fn = mid(M.fadeNav);
        const camTop = { fx: 640, fy: 360, s: 1 };
        return {
          // the matchup is clicked early: its result is drawn under the form while the first caption
          // still reads, then the camera goes down to it
          cam: lf < 60 ? keys(lf, [[0, drift(cA, 1.01)], [59, cA]]) : keys(lf, [[60, cA], [84, cV], [268, drift(cV, 1.01)], [288, cC], [426, drift(cC, 1.008)], [442, camTop]]),
          mask: maskAt(lf, [[0, mc, M.pop.y + M.pop.h + 18], [84, 268, M.charts.y + M.charts.h + 12], [288, 426, M.charts.y + M.charts.h + 12], [442, 480, M.vhead.y - 6]]),
          // the cursor comes back for the menu only once the camera is at the top, so it is never cut by
          // the frame's top edge
          cur: lf < 100 ? { ...keys(lf, [[6, { x: P.x + 150, y: P.y + 120 }], [mc - 6, { x: P.x, y: P.y + 3 }], [mc + 20, { x: P.x + 4, y: P.y + 5 }]]), o: ramp(lf, 6, 14) * (1 - ramp(lf, 66, 78)), click: clickAt(lf, [mc]) }
            : { ...keys(lf, [[442, { x: Fn.x - 120, y: Fn.y + 160 }], [fc - 6, { x: Fn.x, y: Fn.y + 3 }], [fc + 18, { x: Fn.x, y: Fn.y + 44 }]]), o: ramp(lf, 442, 450), click: clickAt(lf, [fc]) },
          press: lf < 100 ? pressAt(lf, M.match, mc) : pressAt(lf, M.fadeNav, fc),
          hl: hlAt(lf, [[10, 52, M.pop]]),
          cap: capAt(lf, [
            [6, 132, "pick any two tokens on this week's board.", 'Head to head:'],
            [134, 270, 'One line says who kept more; below, both tokens week by week.'],
            [290, 426, 'Holders left, price right, each as a percent of its own peak.'],
          ]),
          fade: fades(lf, 480, 10, 10),
        };
      },
      actions: [
        { at: mc, run: async () => {
          await run(`window.__find(${J(specs.match)}).click(), true`);
          await waitFor(`${vsReady} && /MELANIA/.test(document.querySelector('#vs-h').textContent)`, 'the TRUMP v MELANIA matchup');
          await settle('true', 'the matchup');
          M = await rects(specs);
          const h = await text('#vs-h');
          const m = need(h.match(/^(\S+) kept more of its crowd: ([\d.]+%) of its holder peak, against ([\d.]+%) for (\S+?)\.?$/), `the matchup headline "${h}"`);
          head = `${m[1]} kept ${m[2]} of its holder peak, ${m[4]} ${m[3]}.`;
          // the verdict and both charts in one shot, a little under full size if they need it
          const vTop = M.vhead.y - 8, vBot = M.charts.y + M.charts.h + 6;
          cV = frameTop(640, vTop, Math.min(1.15, (USABLE - 12) / (vBot - vTop), (1280 - 40) / M.charts.w));
          cC = fitTop(M.charts, M.charts.y - 10, M.charts.y + M.charts.h + 6, 1.2, 12);
        } },
      ],
    };
  };

  SC.fade = async () => {
    const M = await rects({ kicker: '.fade p.kicker', intro: '.fade-intro', tiles: '.fade .tiles', panel: { all: '.fade-panel' }, verifyNav: '.topbar .nav a[href="/verify/"]' });
    const tv = await run(`[...document.querySelectorAll('.fade .tiles .tile')].map(t => [t.querySelector('.tile-label').textContent.trim(), t.querySelector('.tile-value').textContent.trim()])`);
    const hT = need(tv.find(t => /^Holders, (\d+) weeks on$/.test(t[0])), 'the holders tile of The fade');
    const pT = need(tv.find(t => /^Price, (\d+) weeks on$/.test(t[0])), 'the price tile of The fade');
    // the page's own total ("210 tokens are in it"), not the count of the 52 week curve
    const inFade = need((await text('.fade-intro')).match(/([\d,]+) tokens are in it\.$/), 'the token count of The fade')[1];
    const wk = hT[0].match(/(\d+)/)[1];
    // the head of the page and its tiles, with the top of the chart under them (faded by the band), so
    // the frame is not half empty
    const cA = frameTop(M.tiles.x + M.tiles.w / 2, M.kicker.y - 18, Math.max(1, Math.min(1.15, (1280 - 40) / M.tiles.w)));
    const cB = fitTop(M.panel, M.panel.y - 8, M.panel.y + M.panel.h + 4, 1.2, 12);
    const top = { fx: 640, fy: 360, s: 1 };
    const V = mid(M.verifyNav), vc = MOMENTS.verifyClick;
    return {
      frame: lf => ({
        cam: keys(lf, [[0, drift(cA, 1.01)], [134, cA], [152, cB], [272, drift(cB, 1.006)], [288, top]]),
        mask: maskAt(lf, [[152, 272, M.panel.y + M.panel.h + 12]]),
        hl: hlAt(lf, [[16, 134, M.intro]]),
        // the cursor comes in only once the camera is at the top
        cur: { ...keys(lf, [[290, { x: V.x - 140, y: V.y + 150 }], [vc - 6, { x: V.x, y: V.y + 3 }], [vc + 18, { x: V.x, y: V.y + 44 }]]), o: ramp(lf, 290, 298), click: clickAt(lf, [vc]) },
        press: pressAt(lf, lf >= vc ? M.verifyNav : null, vc),
        cap: capAt(lf, [
          [4, 140, `${inFade} tokens, each lined up at its own holder peak.`, 'The fade:'],
          [148, 286, `${wk} weeks on, the median token: holders ${hT[1]}, price ${pT[1]} of peak.`],
        ]),
        fade: fades(lf, 320, 10, 10),
      }),
      actions: [],
    };
  };

  SC.verify = async () => {
    const step = n => `ol.vsteps > li:nth-child(${n})`;
    const M = await rects({ h1: '.verify h1.page-h', s1: step(1), kv1: `${step(1)} dl.kv`, intact: '[data-file-result]', badge: '[data-seal-box] p', memo: '[data-seal-box] code.memo', kv2: '[data-seal-box] dl.kv', match: '[data-seal-box] .result' });
    const fileRes = await text('[data-file-result]'), sealRes = await text('[data-seal-box] .result');
    if (!/^INTACT/.test(fileRes)) throw new Error(`the board file check did not pass: ${fileRes}`);
    if (!/MATCH: the hash in the memo read from Solana equals the hash your browser computed/.test(sealRes)) throw new Error(`the seal check did not match: ${sealRes}`);
    const cluster = await text(['[data-seal-box] dl.kv dd', '^mainnet-beta$']);
    if (!cluster) throw new Error('the seal is not on mainnet-beta');
    const signerShown = await run(`(document.querySelector('[data-seal-box]').textContent || '').includes(${J(SIGNER)})`);
    if (!signerShown) throw new Error('the Verify page does not name the project signer');
    // a row of the seal box, its label and its value: the memo, and the link to the week before
    const row = label => run(`(() => {
      const b = document.body, keep = b.style.transform; b.style.transform = 'none';
      const dt = [...document.querySelectorAll('[data-seal-box] dl.kv dt')].find(e => new RegExp(${J(label)}).test(e.textContent.trim())), dd = dt && dt.nextElementSibling;
      const R = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
      const out = dt && dd ? { dt: R(dt), dd: R(dd) } : null;
      b.style.transform = keep;
      return out;
    })()`);
    const memoRow = need(await row('^Memo'), 'the memo row on the Verify page');
    const prev = need(await row('^Previous seal'), 'the previous seal row on the Verify page');
    const cue = cueFrame('verify');
    const cA = fitTop(M.s1, M.h1.y - 16, M.intact.y + M.intact.h + 10, 1.08);
    // the whole seal box with its labels, down to the MATCH line: every value is named by its label the
    // first time it shows (the memo row is lit first, then MATCH, then the previous seal)
    const cB = fitTop(M.kv2, M.badge.y - 10, M.match.y + M.match.h + 12, 1.2, 60);
    return {
      frame: lf => ({
        cam: keys(lf, [[0, drift(cA, 1.01)], [146, cA], [166, cB], [579, drift(cB, 1.015)]]),
        mask: maskAt(lf, [[0, 146, M.intact.y + M.intact.h + 16], [166, 580, M.match.y + M.match.h + 16]]),
        hl: hlAt(lf, [[30, 146, union(M.kv1, M.intact)], [170, 312, union(memoRow.dt, memoRow.dd)], [cue - 2, 428, M.match], [434, 574, union(prev.dt, prev.dd)]]),
        cap: capAt(lf, [
          [6, 146, 'Every weekly board is one JSON file; your browser computes its SHA-256.'],
          [168, 306, 'The same hash, in a memo read from Solana mainnet just now.'],
          [cue + 2, 430, "Match: the hash on Solana equals your browser's hash."],
          [432, 578, 'Each seal names the one before it. No need to trust this server.'],
        ]),
        fade: fades(lf, 580, 10, 14),
      }),
      actions: [],
    };
  };

  // ---------- the frame loop ----------
  let cur = null; // { id, frame, actions, done }
  let onCards = false;
  const shown = new Map();
  async function enterScene(sc) {
    if (cur && cur.id === sc.id) return;
    if (SC[sc.id]) {
      await enterPage(PAGE_OF[sc.id]);
      onCards = false;
      const s = await SC[sc.id]();
      cur = { id: sc.id, ...s, done: 0 };
    } else {
      if (!onCards) {
        await send('Page.navigate', { url: `${cardsBase}/video/cards.html` });
        await waitFor('window.__ready === true && document.readyState === "complete"', 'the cards page');
        await run('document.fonts.ready.then(() => true)');
        await run(`window.__data = ${J(cardsData)}; true`);
        onCards = true;
        page.key = null;
      }
      cur = { id: sc.id, card: true };
    }
  }
  const sceneAt = f => SCENES.findLast(s => s.firstFrame <= f);
  async function frame(f) {
    const sc = sceneAt(f), lf = f - sc.firstFrame;
    await enterScene(sc);
    if (cur.card) {
      const cap = capAt(lf, cardsData[sc.id]?.caps || []);
      if (cap && cap.o > 0) { const c = shown.get(cap.text) || { first: f, last: f }; c.last = f; shown.set(cap.text, c); }
      return run(`window.__scene(${J(sc.id)}, ${lf}, ${sc.frames}); true`);
    }
    while (cur.done < cur.actions.length && cur.actions[cur.done].at <= lf) { await cur.actions[cur.done].run(); cur.done++; }
    const st = cur.frame(lf);
    if (st.cap && st.cap.o > 0) {
      const k = `${st.cap.lead ? st.cap.lead + ' ' : ''}${st.cap.text}`;
      if (DASH.test(k)) throw new Error(`a caption holds a dash mark: ${k}`);
      const c = shown.get(k) || { first: f, last: f }; c.last = f; shown.set(k, c);
    }
    // the page text in the frame too (video/director.js finds each dash mark or double hyphen that shows)
    const r = await run(`window.__apply(${J(st)})`);
    if (r && r.dashes && r.dashes.length) throw new Error(`a dash mark shows on the page at ${(f / FPS).toFixed(2)} s (${sc.id} +${lf}): ${r.dashes.join(' | ')}`);
    return r;
  }

  // no caption, card or page text in the film may hold a dash mark or a double hyphen: the cards are
  // checked here, every caption and the page text of every frame as it is filmed (the film stops on one)
  const DASH = /[\u2012-\u2015\u2212]|--/;
  const cardTexts = JSON.stringify({ ...cardsData, hook: { ...cardsData.hook, series: null }, data: { ...cardsData.data, rows: cardsData.data.rows.map(r => r.why) } });
  if (DASH.test(cardTexts)) throw new Error('a card text holds a dash mark');

  if (stills) {
    const dir = path.join(out, 'stills');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const wanted = [...new Set(stills.map(s => Math.min(FRAMES - 1, Math.round(s * FPS))))].sort((a, b) => a - b);
    let n = 0;
    for (const f of wanted) {
      await frame(f);
      await sleep(150);
      fs.writeFileSync(path.join(dir, `s_${String(++n).padStart(3, '0')}.png`), await shot());
      console.log(`  ${(f / FPS).toFixed(2)} s  ${sceneAt(f).id} +${f - sceneAt(f).firstFrame}`);
    }
    const cols = Math.min(4, wanted.length);
    ffmpeg(['-v', 'error', '-y', '-i', path.join(dir, 's_%03d.png'), '-vf', `scale=640:360,tile=${cols}x${Math.ceil(wanted.length / cols)}:padding=6:color=0x222222`, '-frames:v', '1', path.join(dir, 'sheet.png')]);
    console.log(`${wanted.length} pictures and sheet.png in ${dir}`);
  } else {
    // the sound first: the music at -14 LUFS integrated under a limiter, measured and set again until
    // it lands within 0.2 LU; then encoded to AAC and measured again, with the ceiling lowered until the
    // AAC itself stays at TRUE_PEAK or under. The film carries that AAC as it is.
    const tmp = path.join(out, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    const wav = path.join(out, 'music.wav'), master = path.join(tmp, 'master.wav'), coded = path.join(tmp, 'master.m4a');
    fs.writeFileSync(wav, renderMusic());
    const measure = file => {
      const e = ffmpeg(['-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr;
      const sum = e.slice(e.lastIndexOf('Summary:'));
      return { i: Number((sum.match(/I:\s+(-?[\d.]+) LUFS/) || [])[1]), tp: Number((sum.match(/Peak:\s+(-?[\d.]+) dBFS/) || [])[1]) };
    };
    let gain = LOUDNESS - measure(wav).i, ceiling = PEAK_LIMIT, heard = null, aac = null;
    for (let round = 0; round < 6; round++) {
      for (let k = 0; k < 5; k++) {
        ffmpeg(['-v', 'error', '-y', '-i', wav, '-af', `volume=${gain.toFixed(3)}dB,alimiter=limit=${ceiling.toFixed(4)}:level=false:attack=1:release=60,aresample=48000`, '-c:a', 'pcm_s24le', master]);
        heard = measure(master);
        if (Math.abs(heard.i - LOUDNESS) <= 0.2) break;
        gain += LOUDNESS - heard.i;
      }
      ffmpeg(['-v', 'error', '-y', '-i', master, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', coded]);
      aac = measure(coded);
      if (aac.tp <= TRUE_PEAK) break;
      ceiling *= 10 ** ((TRUE_PEAK - 0.2 - aac.tp) / 20);
    }
    console.log(`sound: ${heard.i} LUFS and true peak ${heard.tp} dBTP before AAC, ${aac.i} LUFS and ${aac.tp} dBTP after`);
    if (!(aac.tp <= TRUE_PEAK)) throw new Error(`the AAC sound peaks at ${aac.tp} dBTP, over ${TRUE_PEAK}`);
    const mp4 = path.join(out, 'stk-demo.mp4');
    const packer = spawn('ffmpeg',
      // prettier-ignore
      ['-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
        '-i', coded,
        '-vf', 'scale=1920:1080:flags=lanczos,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-g', String(FPS * 2),
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        '-c:a', 'copy',
        '-movflags', '+faststart', '-shortest', mp4],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    const packed = new Promise((ok, no) => packer.on('exit', code => (code === 0 ? ok() : no(new Error(`ffmpeg ended with ${code}`)))));
    const tf = Date.now();
    try {
      for (let f = 0; f < FRAMES; f++) {
        await frame(f);
        const png = await shot();
        if (f === 0) { const w = png.readUInt32BE(16), h = png.readUInt32BE(20); if (w !== 1920 || h !== 1080) console.log(`frames are ${w} by ${h}; ffmpeg scales them to 1920 by 1080`); }
        if (!packer.stdin.write(png)) await new Promise(r => packer.stdin.once('drain', r));
        if (f % 300 === 299) console.log(`  ${f + 1} of ${FRAMES} frames, ${((Date.now() - tf) / 1000).toFixed(0)} s`);
      }
      packer.stdin.end();
      await packed;
    } catch (e) {
      // no half film is left behind
      packer.kill();
      await packed.catch(() => {});
      await sleep(500);
      fs.rmSync(mp4, { force: true });
      fs.rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
    const fin = measure(mp4);
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`wrote ${mp4} (${(fs.statSync(mp4).size / 1e6).toFixed(1)} MB, ${DURATION.toFixed(2)} s): ${fin.i} LUFS, true peak ${fin.tp} dBTP; ${((Date.now() - t0) / 1000).toFixed(0)} s in all`);
  }
  // every caption shown: no dash marks, and the reading speed
  const bad = [...shown.keys()].filter(k => DASH.test(k));
  if (bad.length) throw new Error(`captions with a dash mark: ${bad.join(' | ')}`);
  // two tests of reading speed: 17 characters a second or less, and at least a third of a second a word
  // plus half a second for the fades (both counted over the frames the caption shows, fades included)
  const rates = [...shown].map(([k, c]) => { const sec = (c.last - c.first + 1) / FPS, words = k.trim().split(/\s+/).length; return { k, sec, words, rate: k.length / sec, short: sec + 0.02 < words / 3 + 0.5 }; });
  if (!stills) {
    const fast = rates.filter(c => c.rate > 17);
    console.log(fast.length ? `captions over 17 characters a second: ${fast.map(c => `${c.rate.toFixed(1)} "${c.k}"`).join('; ')}` : `all ${shown.size} captions read at 17 characters a second or less`);
    const short = rates.filter(c => c.short);
    console.log(short.length ? `captions shorter than words/3 + 0.5 s: ${short.map(c => `${c.sec.toFixed(2)} s for ${c.words} words "${c.k}"`).join('; ')}` : `all ${shown.size} captions show for at least words/3 + 0.5 s`);
    console.log('captions:\n' + [...shown].map(([k, c]) => `  ${(c.first / FPS).toFixed(2)} to ${((c.last + 1) / FPS).toFixed(2)} s ${k}`).join('\n'));
  }
  if (thrown.length) console.log(`the pages reported: ${[...new Set(thrown)].slice(0, 4).join(' | ')}`);
} finally {
  await end();
}

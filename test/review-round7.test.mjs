// Fixes from the live review of 2026-12-14 (round 7): CoinGecko's relative "missing_large.png"
// placeholder as a token image, the league map and chart labels on a 320 px phone, the Verify page
// command block and memo, the archived top 10 snapshot date, the api/index.js side door, the
// Security Checkpoint in verify --site, movement in the data files and the API, and tie order.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { cleanImage, siteView } from '../src/view.mjs';
import { exportWeek } from '../src/export.mjs';
import { createApp } from '../src/server.mjs';
import { applyPublishedMoves, tableData, concWhen } from '../src/build.mjs';
import { restorePath, isFunctionPath, createVercelHandler } from '../api/index.js';
import { verifyBoard } from '../scripts/verify.mjs';
import { crest } from '../public/js/views.js';
import { scatterSVG, mapTableHTML } from '../public/js/scatter.js';
import { chartModel, chartSVG } from '../public/js/chart.js';
import { canonicalJson } from '../public/canonical.js';
import { ROOT, fixtureBoard, tmpDir } from './helpers.mjs';

const checker = async week => ({ week, status: 'unsealed', cluster: null, signature: null });

// two weeks: a published week 50 and a week 51 whose stored movement was rebuilt from its own series,
// with ranks on week 50 that differ from the rebuilt ones, one ranked token missing from week 50 and
// one token image that is CoinGecko's relative placeholder
function twoWeeks() {
  const prev = fixtureBoard();
  const cur = fixtureBoard();
  cur.week = '2026-W51'; cur.asOf = '2026-12-14T00:00:00Z';
  cur.previous = { ...cur.previous, week: '2026-W50', reconstructed: true };
  const m = cur.boards.overall;
  assert.ok(m.length >= 3);
  prev.boards.overall = [m[1], m[0]];
  for (const k of Object.keys(prev.tokens)) prev.tokens[k].rank = { ...prev.tokens[k].rank, overall: null };
  prev.tokens[m[1]].rank.overall = 1; prev.tokens[m[0]].rank.overall = 2;
  cur.tokens[m[0]].image = 'missing_large.png';
  cur.tokens[m[1]].image = 'https://coin-images.coingecko.com/coins/images/1/large/x.png';
  const dir = tmpDir();
  const boardsDir = path.join(dir, 'boards'), sealsDir = path.join(dir, 'seals'), distDir = path.join(dir, 'dist');
  for (const d of [boardsDir, sealsDir, distDir]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(boardsDir, '2026-W50.json'), canonicalJson(prev));
  fs.writeFileSync(path.join(boardsDir, '2026-W51.json'), canonicalJson(cur));
  return { dir, boardsDir, sealsDir, distDir, prev, cur, m };
}
async function serve(handler, fn) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); }
}

// ---------- images ----------
test('a token image is an absolute https URL or null: the "missing_large.png" placeholder is dropped', () => {
  assert.equal(cleanImage('missing_large.png'), null);
  assert.equal(cleanImage('/missing_large.png'), null);
  assert.equal(cleanImage('//coin-images.coingecko.com/x.png'), null);
  assert.equal(cleanImage('http://coin-images.coingecko.com/x.png'), null);
  assert.equal(cleanImage('javascript:alert(1)'), null);
  assert.equal(cleanImage(null), null);
  assert.equal(cleanImage('https://coin-images.coingecko.com/coins/images/1/large/x.png'), 'https://coin-images.coingecko.com/coins/images/1/large/x.png');
  // no image: the crest has only the monogram, never an img with a relative src
  assert.doesNotMatch(crest({ symbol: 'FRONTIER', image: null }), /<img/);
});

test('the pages, the data files and the API never ship the placeholder, while the sealed bytes keep it', async () => {
  const f = twoWeeks();
  try {
    exportWeek('2026-W50', { ...f, siteUrl: null });
    exportWeek('2026-W51', { ...f, siteUrl: null });
    const out = path.join(f.distDir, 'data', '2026-W51');
    assert.match(fs.readFileSync(path.join(out, 'board.json'), 'utf8'), /missing_large\.png/, 'the sealed file is byte for byte');
    assert.doesNotMatch(fs.readFileSync(path.join(out, 'index.json'), 'utf8'), /missing_large/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 't', f.m[0] + '.json'), 'utf8')).token.image, null);
    const b = JSON.parse(JSON.stringify(f.cur));
    applyPublishedMoves(b, { '2026-W50': { board: f.prev } });
    assert.doesNotMatch(JSON.stringify(tableData(b)), /missing_large/);
    await serve(createApp({ ...f, checker, perMinute: 1000 }), async base => {
      const t = await (await fetch(`${base}/api/tokens/2026-W51/${f.m[0]}`)).json();
      assert.equal(t.token.image, null);
      assert.equal((await (await fetch(`${base}/api/tokens/2026-W51/${f.m[1]}`)).json()).token.image, 'https://coin-images.coingecko.com/coins/images/1/large/x.png');
      assert.doesNotMatch(await (await fetch(`${base}/api/boards/2026-W51`)).text(), /missing_large/);
      assert.match(await (await fetch(`${base}/api/boards/2026-W51/raw`)).text(), /missing_large\.png/);
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a broken crest image shows the monogram without any page script: CSS ::after and the theme.js listener', () => {
  const html = crest({ symbol: 'AU79', image: 'https://coin-images.coingecko.com/x.png' });
  assert.match(html, /data-m="AU"/);
  for (const css of ['public/css/embed.css', 'public/css/site.css']) assert.match(fs.readFileSync(path.join(ROOT, css), 'utf8'), /\.crest img::after \{ content: attr\(data-m\)/, css);
  assert.match(fs.readFileSync(path.join(ROOT, 'public/js/theme.js'), 'utf8'), /addEventListener\('error'/);
});

// ---------- movement: pages, data files and API agree ----------
test('movement in the token files and the API is the movement on the pages, with moveBasis beside it', async () => {
  const f = twoWeeks();
  try {
    exportWeek('2026-W50', { ...f, siteUrl: null });
    exportWeek('2026-W51', { ...f, siteUrl: null });
    // what the pages show
    const pageBoard = JSON.parse(JSON.stringify(f.cur));
    applyPublishedMoves(pageBoard, { '2026-W50': { board: f.prev } });
    const rows = tableData(pageBoard).rows;
    assert.equal(rows[f.m[2]].mv, 'new');
    assert.equal(rows[f.m[0]].mv, 2 - rows[f.m[0]].ro);
    await serve(createApp({ ...f, checker, perMinute: 1000 }), async base => {
      const summary = await (await fetch(`${base}/api/boards/2026-W51`)).json();
      const latest = await (await fetch(`${base}/api/boards/latest`)).json();
      assert.deepEqual(summary.moveBasis, { week: '2026-W50', published: true, rebuilt: false });
      for (const m of f.m) {
        const file = JSON.parse(fs.readFileSync(path.join(f.distDir, 'data', '2026-W51', 't', m + '.json'), 'utf8'));
        const api = await (await fetch(`${base}/api/tokens/2026-W51/${m}`)).json();
        assert.equal(file.token.rank.move, rows[m].mv, `file ${m}`);
        assert.equal(api.token.rank.move, rows[m].mv, `api ${m}`);
        assert.equal(summary.tokens[m].rank.move, rows[m].mv, `summary ${m}`);
        assert.equal(latest.tokens[m].rank.move, rows[m].mv, `latest ${m}`);
        assert.deepEqual(api.moveBasis, { week: '2026-W50', published: true, rebuilt: false });
      }
      // the sealed bytes keep the stored (rebuilt) values
      const raw = JSON.parse(await (await fetch(`${base}/api/boards/2026-W51/raw`)).text());
      assert.deepEqual(raw.tokens[f.m[2]].rank, f.cur.tokens[f.m[2]].rank);
      // a week without its published previous board says its movement is rebuilt
      const w50 = await (await fetch(`${base}/api/boards/2026-W50`)).json();
      assert.equal(w50.moveBasis.rebuilt, true);
    });
    // the same view comes from siteView directly, and the sealed object is not changed
    const before = JSON.stringify(f.cur);
    siteView(f.cur, f.prev);
    assert.equal(JSON.stringify(f.cur), before);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

// ---------- the Vercel function side door ----------
test('the Vercel function answers 404 to a route that climbs out of /api and never serves static files', async () => {
  for (const u of ['/api/index?route=../index.html', '/api/index?route=../data/2026-W51/board.json', '/api/index?route=%2e%2e/x', '/api/index?route=/etc/passwd', '/api/index?route=boards%5C..%5Cx', '/api/index?route=a/./b']) {
    assert.equal(restorePath(u), null, u);
    assert.equal(isFunctionPath(restorePath(u)), false, u);
  }
  assert.equal(restorePath('/api/index?route=boards/latest'), '/api/boards/latest');
  const f = twoWeeks();
  fs.writeFileSync(path.join(f.distDir, 'index.html'), '<!doctype html><title>home</title>');
  try {
    await serve(createVercelHandler({ ...f, checker, perMinute: 1000 }), async base => {
      for (const route of ['../index.html', '../data/2026-W51/board.json', '../.env', '%2e%2e/index.html']) {
        const r = await fetch(`${base}/api/index?route=${route}`);
        assert.equal(r.status, 404, route);
        assert.match(r.headers.get('content-type'), /application\/json/);
        assert.deepEqual(await r.json(), { error: 'Not found' });
      }
      assert.equal((await fetch(`${base}/api/index?route=boards/latest`)).status, 200);
      assert.equal((await fetch(`${base}/api/index?health=1`)).status, 200);
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.match(v.functions['api/index.js'].excludeFiles, /^dist\//, 'the site is not bundled into the function');
});

// ---------- verify --site behind the Security Checkpoint ----------
test('verify --site says plainly when the host answers with its Security Checkpoint page', async () => {
  const html = '<!doctype html><title>Vercel Security Checkpoint</title>';
  const fetch = async () => ({ status: 403, headers: new Headers({ 'x-vercel-mitigated': 'challenge', 'content-type': 'text/html' }), arrayBuffer: async () => new TextEncoder().encode(html).buffer, json: async () => { throw new Error('not json'); } });
  const lines = [];
  const r = await verifyBoard('2026-W51', { site: 'https://example.test', fetch, sleep: async () => {}, out: l => lines.push(l) });
  assert.equal(r.ok, false);
  const text = lines.join('\n');
  assert.match(text, /Board +not available .*HTTP 403: the host's Security Checkpoint is challenging this address/);
  assert.match(text, /without --site against a local copy/);
});

// ---------- the league map at 320 px ----------
test('on a phone the median price fall label never runs into "Holders kept" and no label box leaves the chart', () => {
  // points like week 51: most falls above 90%, many tokens at 100% kept
  const pts = [];
  for (let i = 0; i < 200; i++) pts.push({ m: 'm' + i, s: 'T' + i, r: 0.7 + (i % 31) / 100, d: 0.9 + (i % 97) / 1000, pos: i + 1 });
  for (let i = 0; i < 12; i++) pts.push({ m: 'h' + i, s: 'H' + i, r: 1, d: 0.93 + i / 200, pos: 300 + i });
  for (const width of [250, 282, 320, 390, 720, 1100]) {
    const { svg } = scatterSVG(pts, { width, height: 320, medians: { r: 0.914, d: 0.961 } });
    const title = /<text class="axis-title" x="([\d.]+)" y="([\d.]+)"[^>]*>Holders kept</.exec(svg);
    const label = /<text class="sc-mlabel" x="([\d.]+)" y="([\d.]+)" dy="0.32em" text-anchor="(\w+)">median price fall/.exec(svg);
    assert.ok(title && label, `${width}: both labels drawn`);
    const tx0 = +title[1], tx1 = tx0 + 'Holders kept'.length * 6.4;
    const lw = 'median price fall 96.1%'.length * 6.4;
    const lx0 = label[3] === 'end' ? +label[1] - lw : +label[1], lx1 = lx0 + lw;
    const sameRow = Math.abs(+label[2] - +title[2]) < 16;
    assert.ok(!sameRow || lx0 >= tx1 || lx1 <= tx0, `${width}: the median label overlaps the axis title`);
    for (const rect of svg.matchAll(/<rect class="sc-box" x="([-\d.]+)" y="[-\d.]+" width="([\d.]+)"/g)) {
      assert.ok(+rect[1] >= 0 && +rect[1] + +rect[2] <= width, `${width}: a label box runs outside the chart`);
    }
    // the top label row sits clear of the dots at 100% kept (dot radius 4, text about 12 px high)
    const topDot = Math.min(...[...svg.matchAll(/<circle class="sc-dot" cx="[\d.]+" cy="([\d.]+)"/g)].map(x => +x[1]));
    assert.ok(+title[2] + 8 <= topDot - 4, `${width}: the label row touches the top dots`);
    if (+label[2] < topDot) assert.ok(+label[2] + 8 <= topDot - 4, `${width}: the median label touches the top dots`);
    // the median label stays inside the chart
    assert.ok(lx0 >= 0 && lx1 <= width, `${width}: the median label runs outside the chart`);
  }
});

// ---------- the token chart unit line at 320 px ----------
test('the chart unit line is short enough for a phone and long where it fits', () => {
  const board = fixtureBoard();
  const t = board.tokens[board.boards.overall[0]];
  const m = chartModel(t, { mode: 'peak' });
  const narrow = chartSVG(m, { width: 265, height: 260 }).svg;
  const wide = chartSVG(m, { width: 720, height: 320 }).svg;
  assert.match(wide, />Percent of peak \(each line: its own high = 100\)</);
  assert.doesNotMatch(narrow, /each line: its own high/);
  const unit = /<text class="axis-title"[^>]*>([^<]+)</.exec(narrow)[1];
  assert.ok(unit.length * 6.4 <= 265 - 4, unit);
});

// ---------- Verify page ----------
test('the Verify page offers Copy all for the five line download block, and memo fields stay whole', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'verify', 'index.html'), 'utf8');
  const btn = /<button type="button" class="copy" data-copy="([^"]+)" data-kit-copy[^>]*>Copy all<\/button>/.exec(html);
  assert.ok(btn, 'Copy all button');
  const lines = btn[1].split('\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^curl -fsS /);
  assert.match(lines[4], /^node scripts\/verify\.mjs 2026-W\d\d /);
  const css = fs.readFileSync(path.join(ROOT, 'public/css/site.css'), 'utf8');
  assert.match(css, /\.memo-k \{ white-space: nowrap;/);
  const js = fs.readFileSync(path.join(ROOT, 'public/js/verify.js'), 'utf8');
  assert.match(js, /data-kit-copy/);
  assert.doesNotMatch(js, /mono-wrap memo/);
});

// ---------- archived top 10 snapshot ----------
test('a top 10 snapshot taken days after the board date is called that, not "for this week\'s board"', () => {
  const late = concWhen({ asOf: '2026-12-07T00:00:00Z' }, '2026-12-14T08:25:31Z');
  assert.match(late, /when this board was built; that is after the board's data date of 7 Dec 2026/);
  assert.doesNotMatch(late, /this week's board/);
  assert.match(concWhen({ asOf: '2026-12-14T00:00:00Z' }, '2026-12-14T08:25:31Z'), /for this week's board/);
  const page = path.join(ROOT, 'dist', 'weeks', '2026-W50', 't', '375aiUqZERLrB9sHtsArKr4nuWCgBrtqibUDBMGeLvZC', 'index.html');
  if (fs.existsSync(page)) assert.doesNotMatch(fs.readFileSync(page, 'utf8'), /for this week's board/);
});

// ---------- tie order ----------
test('tied rows keep the board order in the league map table, as on the league table and the top 10 widget', () => {
  const pts = [{ m: 'a', s: 'OTK', pos: 2, r: 1, d: 0.9, sc: 98 }, { m: 'b', s: 'GST-SOL', pos: 2, r: 1, d: 0.9, sc: 98 }, { m: 'c', s: 'OOB', pos: 1, r: 1, d: 0.9, sc: 99 }];
  const html = mapTableHTML(pts);
  assert.ok(html.indexOf('OOB') < html.indexOf('OTK') && html.indexOf('OTK') < html.indexOf('GST-SOL'));
});

// Fixes from the review of 2026-12-14 (round 4): the window of tokens older than the holder data, the
// share of the peak a jump made, outlier prices with 3 significant digits, the seal chain order and the
// approval rule, the archive API with a broken board file, owner only .env files, the embed of a token
// that is not ranked, and league map labels that do not hide dots.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { computeMetrics, THRESHOLDS } from '../src/metrics.mjs';
import { computeFlags } from '../src/flags.mjs';
import { createApp } from '../src/server.mjs';
import { latestConfirmed, laterConfirmed, boardHash } from '../src/seal.mjs';
import { mapLimit } from '../src/util.mjs';
import { restrictToOwner, ownerOnlyCommand } from '../scripts/owner-only.mjs';
import { notRankedWhy } from '../src/build.mjs';
import { scatterSVG, scatterLayout } from '../public/js/scatter.js';
import { moveHTML } from '../public/js/views.js';
import { canonicalJson } from '../public/canonical.js';
import { ASOF, ROOT, fixtureBoard, tmpDir } from './helpers.mjs';

const DAY = 864e5, WEEK = 7 * DAY;
const iso = t => new Date(t).toISOString().replace('.000Z', 'Z');
const weekly = (values, end = ASOF) => values.map((v, i) => [iso(end - (values.length - 1 - i) * WEEK), v]);
const DATA_START = Date.parse('2024-10-07T00:00:00Z');

// ---------- the window of a token older than the holder data ----------
test('a token that traded before 7 Oct 2024 gets the history_cut flag; its window starts on 7 Oct 2024', () => {
  const n = Math.round((ASOF - DATA_START) / WEEK) + 1;
  const h = weekly(Array.from({ length: n }, (_, i) => 50000 - i * 10));
  assert.equal(h[0][0], '2024-10-07T00:00:00Z');
  // prices from 1 Jan 2023: a high of $8 in 2023, $1 from 7 Oct 2024 on, then $0.05
  const p = [];
  for (let t = Date.parse('2023-01-01T00:00:00Z'); t <= ASOF; t += DAY) p.push([t, t < Date.parse('2023-07-01T00:00:00Z') ? 8 : t < Date.parse('2025-01-01T00:00:00Z') ? 1 : 0.05]);
  const m = computeMetrics(h, p, ASOF);
  assert.equal(m.price.windowStart, '2024-10-07');
  assert.equal(m.price.peak, 1, 'the 2023 high of $8 is before the window and is not counted');
  const { flags } = computeFlags(m, ASOF);
  const cut = flags.find(f => f.code === 'history_cut');
  assert.ok(cut, 'history_cut flag');
  assert.match(cut.text, /holder data starts on 7 Oct 2024, and this token traded before that \(its CoinGecko prices start on 1 Jan 2023\)/);
  assert.match(cut.text, /earlier highs are not counted/);
  assert.ok(!flags.some(f => ['too_new', 'small', 'no_price', 'peak_after_spike'].includes(f.code)), 'information only');
  // the same holders with prices that start after 7 Oct 2024: no flag
  const later = p.filter(([t]) => t >= Date.parse('2024-12-01T00:00:00Z'));
  assert.ok(!computeFlags(computeMetrics(h, later, ASOF), ASOF).flags.some(f => f.code === 'history_cut'));
  // under 100 holders at the data start: the window starts at the real crossing, no flag
  const small = weekly(Array.from({ length: n }, (_, i) => (i < 5 ? 50 : 50000)));
  assert.ok(!computeFlags(computeMetrics(small, p, ASOF), ASOF).flags.some(f => f.code === 'history_cut'));
});

// ---------- the share of the peak one jump made ----------
test('a jump long before the peak that made 30% or more of it is named in the spike flag with its share', () => {
  // 1,000 holders, a jump to 2,500 in week 10, a slow climb to the peak of 4,000 thirty weeks later
  const v = Array.from({ length: 60 }, (_, i) => (i < 10 ? 1000 : i < 40 ? Math.round(2500 + (i - 10) * 50) : i === 40 ? 4000 : 3900));
  const crash = Array.from({ length: 421 }, (_, i) => [ASOF - (420 - i) * DAY, i < 300 ? 10 : 1]);
  const m = computeMetrics(weekly(v), crash, ASOF);
  const { flags } = computeFlags(m, ASOF);
  assert.ok(!flags.some(f => f.code === 'peak_after_spike'), 'the jump is 30 weeks before the peak: still ranked');
  const spike = flags.find(f => f.code === 'spike');
  assert.ok(spike);
  assert.equal(spike.peakShare, 0.375);
  assert.match(spike.text, /The jump of \d{1,2} [A-Z][a-z]{2} \d{4} added 38% of the holder peak, so kept partly counts wallets that arrived in that one week\./);
  // a jump that made a small share of the peak: no share sentence
  const v2 = v.map((x, i) => (i < 10 ? 1000 : i < 40 ? Math.round(2100 + (i - 10) * (5900 / 30)) : i === 40 ? 8000 : 7900));
  const s2 = computeFlags(computeMetrics(weekly(v2), crash, ASOF), ASOF).flags.find(f => f.code === 'spike');
  assert.ok(s2 && s2.peakShare == null && !/added/.test(s2.text));
  assert.equal(THRESHOLDS.spikeShareMark, 0.3);
});

// ---------- outlier prices ----------
test('the price outlier flag prints 3 significant digits and how far the day was from its neighbours', () => {
  const h = weekly(Array.from({ length: 30 }, () => 5000));
  const p = Array.from({ length: 200 }, (_, i) => [ASOF - (199 - i) * DAY, i === 100 ? 0.00029 : i === 99 ? 0.00102 : i === 101 ? 0.00101 : 0.001]);
  const f = computeFlags(computeMetrics(h, p, ASOF), ASOF).flags.find(x => x.code === 'price_outlier');
  assert.ok(f);
  assert.match(f.text, /\$0\.00029 on .+, 3\.4x below both the day before, \$0\.00102, and the day after, \$0\.00101\)/);
});

// ---------- seal chain ----------
function sealDir(records) {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'devnet'), { recursive: true });
  for (const r of records) fs.writeFileSync(path.join(dir, 'devnet', r.week + '.json'), JSON.stringify({ cluster: 'devnet', status: 'confirmed', ...r }));
  return dir;
}
test('a seal points at the newest confirmed seal of an EARLIER week, never a later one', () => {
  const dir = sealDir([{ week: '2026-W49', signature: 'sig49' }, { week: '2026-W51', signature: 'sig51' }]);
  try {
    assert.equal(latestConfirmed('devnet', dir).signature, 'sig51');
    assert.equal(latestConfirmed('devnet', dir, { before: '2026-W50' }).signature, 'sig49');
    assert.equal(latestConfirmed('devnet', dir, { before: '2026-W49' }), null);
    assert.deepEqual(laterConfirmed('devnet', '2026-W50', dir).map(s => s.week), ['2026-W51']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('seal CLI: picks the oldest unsealed week, and outside a terminal sends nothing without --yes on devnet too', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'boards'), { recursive: true });
  const b50 = fixtureBoard();
  const b51 = { ...JSON.parse(JSON.stringify(b50)), week: '2026-W51', asOf: '2026-12-14T00:00:00Z' };
  fs.writeFileSync(path.join(dir, 'boards', '2026-W50.json'), canonicalJson(b50));
  fs.writeFileSync(path.join(dir, 'boards', '2026-W51.json'), canonicalJson(b51));
  const env = { ...process.env, STICKIEST_DATA_DIR: dir, STICKIEST_DIST_DIR: path.join(dir, 'dist'), STICKIEST_NO_ENV: '1', SEAL_CLUSTER: 'devnet', SEAL_RPC_URL: 'http://127.0.0.1:9', SEAL_SECRET: '2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6iuCXagjUCKEQF21awZnUGxmwD4m9vGXuC3qieHXJQHAcT' };
  const run = args => { try { return { code: 0, out: execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seal.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString() }; } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; } };
  try {
    const dry = run(['--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.out, /Week {6}2026-W50/, 'the oldest unsealed week first');
    assert.match(dry.out, new RegExp(`sha256 {4}${boardHash(b50)}`));
    const dev = run([]);
    assert.equal(dev.code, 1);
    assert.match(dev.out, /run again with --yes to send this seal on devnet/);
    assert.match(dev.out, /Not sent/);
    assert.ok(!fs.existsSync(path.join(dir, 'seals', 'devnet', '2026-W50.json')), 'no seal record may be written');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- the archive API ----------
async function withServer(opts, fn) {
  const server = http.createServer(createApp(opts));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); }
}
test('one unreadable board file does not take down the archive list', async () => {
  const dir = tmpDir();
  const boardsDir = path.join(dir, 'boards'), sealsDir = path.join(dir, 'seals'), distDir = path.join(dir, 'dist');
  for (const d of [boardsDir, sealsDir, distDir]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(boardsDir, '2026-W50.json'), canonicalJson(fixtureBoard()));
  fs.writeFileSync(path.join(boardsDir, '2026-W49.json'), '{"broken":');
  const errors = [];
  const orig = console.error;
  console.error = m => errors.push(String(m));
  try {
    await withServer({ boardsDir, sealsDir, distDir, checker: async week => ({ week, status: 'unsealed' }), perMinute: 1000 }, async base => {
      const list = await fetch(`${base}/api/boards`);
      assert.equal(list.status, 200);
      const weeks = await list.json();
      assert.deepEqual(weeks.map(w => w.week), ['2026-W50']);
      assert.equal(weeks[0].sealed, null);
      assert.ok(weeks[0].leader && weeks[0].tracked > 0);
      const broken = await fetch(`${base}/api/boards/2026-W49`);
      assert.equal(broken.status, 503);
      assert.match((await broken.json()).error, /2026-W49 cannot be read/);
      assert.equal((await fetch(`${base}/api/boards/2026-W50`)).status, 200);
      assert.equal((await fetch(`${base}/api/seal/2026-W49`)).status, 503);
    });
    assert.ok(errors.some(e => /skipped 2026-W49 in the archive list/.test(e)));
  } finally { console.error = orig; fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- mapLimit stops on the first error ----------
test('mapLimit starts no new item after one throws', async () => {
  const started = [];
  await assert.rejects(mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2, async x => {
    started.push(x);
    await new Promise(r => setTimeout(r, 5));
    if (x === 2) throw new Error('stop');
    return x;
  }), /stop/);
  await new Promise(r => setTimeout(r, 40));
  assert.ok(started.length <= 3, `started ${started.join(',')}`);
});

// ---------- owner only .env ----------
test('.env is limited to its owner: icacls on Windows, mode 600 elsewhere', () => {
  const calls = [];
  assert.equal(restrictToOwner('C:/x/.env', { platform: 'win32', run: (cmd, args) => calls.push([cmd, ...args]) }), null);
  assert.equal(calls[0][0], 'icacls');
  assert.deepEqual(calls[0].slice(1, 4), ['C:/x/.env', '/inheritance:r', '/grant:r']);
  assert.match(calls[0][4], /:F$/);
  assert.deepEqual(ownerOnlyCommand('a', 'HOST\\me')[1], ['a', '/inheritance:r', '/grant:r', 'HOST\\me:F']);
  const note = restrictToOwner('C:/x/.env', { platform: 'win32', run: () => { throw new Error('denied'); } });
  assert.match(note, /icacls "C:\/x\/\.env" \/inheritance:r \/grant:r/);
  if (process.platform === 'win32') {
    const dir = tmpDir();
    const f = path.join(dir, '.env');
    fs.writeFileSync(f, 'X=1\n');
    try {
      assert.equal(restrictToOwner(f), null);
      const acl = execFileSync('icacls', [f]).toString();
      assert.ok(!/BUILTIN\\Users/.test(acl), acl);
      assert.ok(!/\(I\)/.test(acl), 'no inherited entries');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

// ---------- embed of a token that is not ranked ----------
test('the embed of a token that is not ranked names the reason instead of a score', () => {
  const board = fixtureBoard();
  const nr = board.notRanked.find(n => board.tokens[n.mint]);
  assert.ok(nr);
  assert.match(notRankedWhy(board, board.tokens[nr.mint]), /^(Not ranked|Not on the table|Flagged)/);
  const html = fs.readFileSync(path.join(ROOT, 'src', 'build.mjs'), 'utf8');
  assert.match(html, /\$\{ranked \? `<div><span class="e-l">Score<\/span>/);
});

// ---------- the move badge names its table ----------
test('the move mark on a token page says it is the overall move', () => {
  assert.match(moveHTML(5, { board: 'overall' }), /title="Up 5 places on the overall table since last week"/);
  assert.match(moveHTML(-1), /title="Down 1 place since last week"/);
});

// ---------- league map labels ----------
test('league map labels cover at most 2 dots and the median labels never cover a band of dots', () => {
  // a dense band of 200 dots around 90 to 99% kept, the medians in the middle of it
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const points = Array.from({ length: 200 }, (_, i) => ({ m: 'M' + i, s: 'T' + i, n: 'T' + i, r: 0.9 + rnd() * 0.1, d: 0.6 + rnd() * 0.399, sc: 50, pos: i + 1, hl: i < 4, dy: 0 }));
  for (const [w, h] of [[720, 400], [358, 320]]) {
    const { svg } = scatterSVG(points, { width: w, height: h, medians: { r: 0.95, d: 0.95 } });
    const L = scatterLayout(points, { width: w, height: h });
    const dots = points.map(p => ({ x: L.X(p.d), y: L.Yc(p.r) }));
    const boxes = [...svg.matchAll(/<rect class="sc-box" x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m => m.slice(1).map(Number));
    for (const [x, y, bw, bh] of boxes) {
      const n = dots.filter(d => d.x > x && d.x < x + bw && d.y > y && d.y < y + bh).length;
      assert.equal(n, 0, `an opaque label box covers ${n} dots at ${w} px`);
    }
    // every label text covers at most 2 dot centres
    for (const m of svg.matchAll(/<text class="(sc-label|sc-mlabel)" x="([\d.-]+)" y="([\d.-]+)" dy="0.32em" text-anchor="(start|end|middle)">([^<]+)<\/text>/g)) {
      const [, , xs, ys, anchor, text] = m;
      const x = Number(xs), y = Number(ys), tw = text.length * 6.6;
      const x0 = anchor === 'end' ? x - tw : anchor === 'middle' ? x - tw / 2 : x;
      const n = dots.filter(d => d.x > x0 && d.x < x0 + tw && d.y > y - 6 && d.y < y + 6).length;
      assert.ok(n <= 2, `"${text}" covers ${n} dots at ${w} px`);
    }
  }
});

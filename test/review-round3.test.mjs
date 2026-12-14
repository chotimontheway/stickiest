// Tests for the fixes made after the third review (2026-12-14): the price window start for a mid week
// launch, the thread's top N header, the one week step mark on Growing while falling, the leader
// headline, holder changes on a stale series, number formatting, calendar x ticks, the log scale
// league map, symbols two tokens share, the verify CLI with --site and the CoinGecko cache write.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeMetrics } from '../src/metrics.mjs';
import { assembleBoard } from '../src/boards.mjs';
import { THRESHOLDS } from '../src/metrics.mjs';
import { buildThread, MAX_POST } from '../src/thread.mjs';
import { pct as pctText } from '../src/text.mjs';
import { writeCache } from '../src/coingecko.mjs';
import { verifyBoard } from '../scripts/verify.mjs';
import { canonicalJson, sealMemo } from '../public/canonical.js';
import { boardHash } from '../src/seal.mjs';
import { pct, symbolLabels, TAGLINE } from '../public/js/format.js';
import { chartModel, idxText, idxLabel, xTickIdx, chartTableHTML } from '../public/js/chart.js';
import { scatterLayout } from '../public/js/scatter.js';
import { WEEK } from '../src/time.mjs';
import { ASOF, ROOT, fixtureBoard, tmpDir, parsedTx } from './helpers.mjs';

const DAY = 86400e3;
const iso = t => new Date(t).toISOString();
const weekly = (values, end = ASOF) => values.map((v, i) => [iso(end - (values.length - 1 - i) * WEEK), v]);
const dailyPrices = (fn, days = 200) => Array.from({ length: days + 1 }, (_, i) => [ASOF - (days - i) * DAY, fn(i, days)]);
const meta = sym => ({ id: sym.toLowerCase(), mint: (sym + '1111111111111111111111111111111111111111').slice(0, 40), symbol: sym, name: sym, division: 'Meme', marketCap: 1 });
const crash = dailyPrices(i => (i < 150 ? 10 : 1));
const falling = dailyPrices((i, n) => 10 * (1 - (0.8 * i) / n));

// ---------- the price window ----------
test('a mid week launch keeps its first trading days in the price window (the HTTPS and OOB case)', () => {
  // holders 93 on a Monday, 4,034 the next Monday; prices start on the Thursday in between with the
  // launch high, then fall
  const mon0 = ASOF - 20 * WEEK;
  const h = [[iso(mon0), 93], ...Array.from({ length: 20 }, (_, i) => [iso(mon0 + (i + 1) * WEEK), 4034 - i])];
  const p = [];
  for (let t = mon0 + 3 * DAY; t <= ASOF; t += DAY) p.push([t, t === mon0 + 4 * DAY ? 0.002965 : t < mon0 + 7 * DAY ? 0.0025 : 0.0005]);
  const m = computeMetrics(h, p, ASOF);
  assert.equal(m.price.windowStart, new Date(mon0 + 3 * DAY).toISOString().slice(0, 10), 'the window starts at the first price, after the day after the point under 100');
  assert.equal(m.price.peak, 0.002965);
  assert.equal(m.price.peakAt, new Date(mon0 + 4 * DAY).toISOString().slice(0, 10));
  assert.ok(Math.abs(m.price.drawdown - (1 - 0.0005 / 0.002965)) < 1e-12);
});

test('the window never reaches back more than 6 days before the first point with 100 holders', () => {
  // the point under 100 holders is 3 weeks before (two missing weeks): the window starts 6 days back
  const first = ASOF - 20 * WEEK;
  const h = [[iso(first - 3 * WEEK), 40], ...Array.from({ length: 21 }, (_, i) => [iso(first + i * WEEK), 5000])];
  const p = dailyPrices(() => 1, 300);
  const m = computeMetrics(h, p, ASOF);
  assert.equal(m.price.windowStart, new Date(first - 6 * DAY).toISOString().slice(0, 10));
  // a series that starts at or above 100 holders keeps its first point as the start
  const m2 = computeMetrics(h.slice(1), p, ASOF);
  assert.equal(m2.price.windowStart, new Date(first).toISOString().slice(0, 10));
});

test('the token chart starts one week earlier when the price high falls before the first 100 holder point', () => {
  const b = fixtureBoard();
  const trump = b.tokens['6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'];
  // TRUMP: the price high (22 Jan 2025) is after the first 100 holder point, so the chart starts there
  assert.equal(chartModel(trump).t[0], '2025-01-20');
  const early = JSON.parse(JSON.stringify(trump));
  early.price.peakAt = '2025-01-18';
  const m = chartModel(early);
  assert.equal(m.t[0], '2025-01-13');
  assert.ok(m.extra && m.extra.after === 0, 'the daily high is drawn between the two weeks around it');
});

// ---------- thread ----------
test('thread post 2 says Top N for exactly the N rows it lists', () => {
  const b = fixtureBoard();
  const posts = buildThread(b);
  const head = /^Top (\d+) by score/.exec(posts[1]);
  assert.ok(head, posts[1]);
  const rows = posts[1].split('\n').slice(1).filter(l => /^=?\d+\. /.test(l));
  assert.equal(Number(head[1]), rows.length);
  assert.equal(rows.length, Math.min(5, b.boards.overall.length));
  // long symbols: fewer rows fit, and the header still counts them
  for (const m of b.boards.overall) b.tokens[m].symbol = 'S'.repeat(40) + b.tokens[m].symbol;
  const long = buildThread(b)[1];
  const n = Number(/^Top (\d+) by score/.exec(long)[1]);
  assert.equal(n, long.split('\n').slice(1).filter(l => /^=?\d+\. /.test(l)).length);
  assert.ok(n < 5 && long.length <= MAX_POST - 5);
  assert.match(buildThread(fixtureBoard())[0], new RegExp(TAGLINE.replace(/[.?]/g, '\\$&')));
});

test('the thread on the built board lists all 5 top rows under Top 5', () => {
  const f = path.join(ROOT, 'dist', 'thread', '2026-W50.txt');
  if (!fs.existsSync(f)) return;
  const t = fs.readFileSync(f, 'utf8');
  const post = t.split(/\n\n(?=\d+\/\d+\n)/)[1];
  const n = Number(/Top (\d+) by score/.exec(post)[1]);
  assert.equal(n, post.split('\n').filter(l => /^=?\d+\. /.test(l)).length);
  assert.equal(n, 5);
});

// ---------- growth board and headline ----------
test('a growth row whose gain is one +38% week is marked as a step; a steady one is not (the BOBO case)', () => {
  const bobo = weekly([...Array.from({ length: 16 }, () => 6500), 6529, 6581, 6578, 6544, 9038, 8965].slice(-21));
  const steady = weekly([...Array.from({ length: 16 }, () => 20000), 20500, 21000, 21600, 22200, 22900]);
  const board = assembleBoard([
    { meta: meta('BOBO'), holders: bobo, prices: falling },
    { meta: meta('STEADY'), holders: steady, prices: falling },
    { meta: meta('KEPT'), holders: weekly(Array.from({ length: 21 }, () => 30000)), prices: crash },
  ], ASOF, THRESHOLDS);
  assert.ok(board.boards.growth.includes(meta('BOBO').mint), 'still on the board');
  assert.deepEqual(board.boards.growthNotes.map(x => x.mint), [meta('BOBO').mint]);
  const note = board.boards.growthNotes[0];
  assert.equal(note.reason, 'step');
  assert.match(note.text, /6,544 to 9,038/);
});

test('the same number one as last week gives a leader headline with its own numbers', () => {
  const board = assembleBoard([
    { meta: meta('KEPT'), holders: weekly(Array.from({ length: 21 }, () => 30000)), prices: crash },
    { meta: meta('HALF'), holders: weekly(Array.from({ length: 21 }, (_, i) => (i < 10 ? 30000 : 20000))), prices: crash },
  ], ASOF, THRESHOLDS);
  assert.equal(board.headline.kind, 'leader');
  assert.equal(board.headline.mint, meta('KEPT').mint);
  assert.match(board.headline.text, /^KEPT keeps the top spot: 100\.0% of its holder peak still holding, price 90\.0% below its high since \d{1,2} [A-Z][a-z]{2} \d{4}\.$/);
});

// ---------- stale holder data ----------
test('a holder series that ends 5 weeks before the board date has no 7 day, 4 week or form change', () => {
  const end = ASOF - 5 * WEEK;
  const h = weekly(Array.from({ length: 30 }, (_, i) => 10000 - i * 10), end);
  const m = computeMetrics(h, crash, ASOF);
  assert.equal(m.stale, true);
  assert.equal(m.holders.h1w, null);
  assert.equal(m.holders.h4w, null);
  assert.equal(m.holders.form, '');
  // a single missing week is still bridged (spec 5.7)
  const gap = weekly(Array.from({ length: 30 }, (_, i) => 10000 + i * 100)).filter((_, i) => i !== 27);
  const g = computeMetrics(gap, crash, ASOF);
  assert.notEqual(g.holders.h1w, null);
  assert.notEqual(g.holders.h4w, null);
});

// ---------- formatting ----------
test('percents of 1,000 or more have thousands separators', () => {
  assert.equal(pct(237), '23,700');
  assert.equal(pctText(247.98), '24,798');
  assert.equal(pct(0.983), '98');
});

test('the chart says 99.6% of peak, never 100, and uses 1 decimal for the same quantity as kept', () => {
  const peak = { mode: 'peak' };
  assert.equal(idxText(99.6, peak), '99.6');
  assert.equal(idxText(99.96, peak), '99.9');
  assert.equal(idxText(84.88, peak), '84.9');
  assert.equal(idxLabel(peak, 78.04), '78.0% of peak');
  assert.equal(idxText(104.4, { mode: 'window' }), '104');
  assert.equal(idxText(99.7, { mode: 'window' }), '99.7');
  const b = fixtureBoard();
  const wif = b.tokens.EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm;
  const html = chartTableHTML(chartModel(wif));
  assert.ok(!/<td>100<\/td>/.test(html.split('</tr>')[1] || ''), 'the newest row does not read 100');
});

test('x ticks sit on calendar steps with even gaps', () => {
  const series = (from, n) => ({ mode: 'peak', n, t: Array.from({ length: n }, (_, i) => iso(from + i * WEEK).slice(0, 10)) });
  // about 100 weeks from 6 Jan 2025: ticks on the first Monday of months on one step of months
  const long = series(Date.parse('2025-01-06T00:00:00Z'), 100);
  const idx = xTickIdx(long, 640);
  const months = idx.map(i => new Date(long.t[i] + 'T00:00:00Z')).map(d => d.getUTCFullYear() * 12 + d.getUTCMonth());
  const steps = months.slice(1).map((v, k) => v - months[k]);
  assert.ok(steps.length >= 2 && steps.every(s => s === steps[0]), JSON.stringify(steps));
  for (const i of idx) assert.ok(new Date(long.t[i] + 'T00:00:00Z').getUTCDate() <= 7, long.t[i]);
  // 10 weeks: every 2nd week counted back from the last point
  const short = series(Date.parse('2026-10-05T00:00:00Z'), 10);
  const s = xTickIdx(short, 640);
  const gaps = s.slice(1).map((v, k) => v - s[k]);
  assert.ok(gaps.every(g => g === gaps[0]), JSON.stringify(gaps));
  assert.equal(s[s.length - 1], 9);
});

test('the league map spreads deep price falls: 90%, 99% and 99.9% sit at even steps', () => {
  const pts = [0.5, 0.9, 0.99, 0.999].map((d, i) => ({ d, r: 0.9 + i * 0.01 }));
  const L = scatterLayout(pts, { width: 720, height: 400 });
  const a = L.X(0.9) - L.X(0.5), b = L.X(0.99) - L.X(0.9), c = L.X(0.999) - L.X(0.99);
  assert.ok(Math.abs(b - c) < 0.01, `${b} ${c}`);
  assert.ok(a > 0 && b > 0);
  assert.ok(L.X(0.999) <= L.margin.l + L.plotW + 0.01);
  assert.ok(L.xTicks.includes(0.99) && L.xTicks.includes(0.999));
});

test('a symbol two tokens share is shown with the name', () => {
  const L = symbolLabels([{ mint: 'a', symbol: 'GORK', name: 'Gork' }, { mint: 'b', symbol: 'GORK', name: 'New XAI Gork' }, { m: 'c', s: 'BONK', n: 'Bonk' }]);
  assert.equal(L.get('a'), 'GORK (Gork)');
  assert.equal(L.get('b'), 'GORK (New XAI Gork)');
  assert.equal(L.get('c'), 'BONK');
});

// ---------- built pages ----------
test('the built home page no longer claims the shown kept and price fall multiply to the score', () => {
  const f = path.join(ROOT, 'dist', 'index.html');
  if (!fs.existsSync(f)) return;
  const html = fs.readFileSync(f, 'utf8');
  assert.ok(!/so the two multiply to the score/.test(html));
  assert.match(html, /to 4 decimals/);
  assert.ok(!/When the price crashed, who stayed\?/.test(html));
});

// ---------- verify CLI ----------
test('verify --site compares the memo with the sealed hash of the record, and retries a body that fails mid download', async () => {
  const dir = tmpDir();
  try {
    const WALLET = 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9';
    const SIG1 = '3yQkaejbPoW4ydAi8rVzhgeSucaZkN8pa1qbcUxj4VWGYt2D7GmTCnwtCViKtDSLBGMss5UMZV6AkA6cZP9xhYeW';
    const board = fixtureBoard();
    const sha = boardHash(board);
    const memo = sealMemo({ week: '2026-W50', sha256: sha, prev: null });
    const raw = Buffer.from(canonicalJson(board), 'utf8');
    // the site answers with the current board hash in sha256 and the sealed one in sealedSha256
    const record = { week: '2026-W50', status: 'confirmed', cluster: 'devnet', signature: SIG1, memo, sealedSha256: sha, sha256: 'ff'.repeat(32), signer: WALLET, prev: null, slot: 1001 };
    let rawTries = 0;
    const fetch = async (url, init = {}) => {
      if (init.method === 'POST') {
        const { method, params } = JSON.parse(init.body);
        const result = method === 'getGenesisHash' ? 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' : method === 'getTransaction' && params[0] === SIG1 ? parsedTx({ signer: WALLET, memo, slot: 1001 }) : null;
        return { status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
      }
      if (url.endsWith('/raw')) {
        rawTries++;
        return { status: 200, arrayBuffer: async () => { if (rawTries === 1) throw new Error('connection reset'); return raw; } };
      }
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(record)) };
    };
    const lines = [];
    const r = await verifyBoard('2026-W50', { site: 'http://site.test', fetch, sleep: async () => {}, wallet: WALLET, out: l => lines.push(l), boardsDir: dir, sealsDir: dir });
    assert.equal(rawTries, 2, 'the board download was retried');
    assert.ok(lines.some(l => /PASS  memo hash matches the seal record/.test(l)), lines.join('\n'));
    assert.equal(r.ok, true, lines.join('\n'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- CoinGecko cache ----------
test('a cache write that fails does not throw (the fetched answer is still returned)', () => {
  assert.equal(writeCache('/test/key', { fetchedAt: new Date().toISOString(), body: {} }, { write: () => { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } }), false);
  let wrote = null;
  assert.equal(writeCache('/test/key', { fetchedAt: '2026-12-14T00:00:00Z', body: { a: 1 } }, { write: (f, d) => { wrote = { f, d }; } }), true);
  assert.equal(JSON.parse(wrote.d).key, '/test/key');
});

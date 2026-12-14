// Tests for the fixes made after the second review (2026-12-08): the score from published inputs, the
// launch date when holder data starts late, the universe guard, the offensive list, the proxy address,
// the thread link, the Method worked example, the token lead, the chart's daily high point, the share
// card columns, the growth exclusions and the archive links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMetrics, scoreOf } from '../src/metrics.mjs';
import { computeFlags, isEligible, launchOf } from '../src/flags.mjs';
import { universeProblem, isCapError, buildUniverse, classifyCoin, RULES } from '../src/universe.mjs';
import { clientIp } from '../src/server.mjs';
import { buildThread } from '../src/thread.mjs';
import { workedExample, leadText, timingText, tableData, sealAddress, baseOf } from '../src/build.mjs';
import { statLayout, textWidth, renderer } from '../src/cards.mjs';
import { chartModel, vertices } from '../public/js/chart.js';
import { rowHTML, moveHTML } from '../public/js/views.js';
import { PROJECT_SIGNER } from '../public/project.js';
import { WEEK } from '../src/time.mjs';
import { ASOF, fixtureBoard, fixture } from './helpers.mjs';

const DAY = 86400e3;
const START = Date.parse('2024-10-07T00:00:00Z'); // first point of CoinGecko holder history
const weeksFrom = (from, values) => values.map((v, i) => [new Date(from + i * WEEK).toISOString(), v]);
const nWeeks = Math.round((ASOF - START) / WEEK) + 1;
const daily = (from, fn) => { const out = []; for (let t = from, i = 0; t <= ASOF; t += DAY, i++) out.push([t, fn(i, t)]); return out; };
const codes = r => r.flags.map(f => f.code);
const flagsOf = (h, p) => { const m = computeMetrics(h, p, ASOF); return { m, ...computeFlags(m, ASOF) }; };

// ---------- score ----------
test('the score is 100 x kept x price fall on the 4 decimal values the board publishes', () => {
  // OOB on the W50 board: kept 0.9870, price fall 0.9937, so 98.1 (and 98.7 x 99.4 reads back as 98.1)
  assert.equal(scoreOf(0.987, 0.9937), 98.1);
  assert.equal(scoreOf(0.98704, 0.99366), scoreOf(0.987, 0.9937), 'inputs past 4 decimals do not change the score');
  assert.equal(scoreOf(null, 0.5), null);
  assert.equal(scoreOf(1, 1), 100);
  const b = fixtureBoard();
  for (const m of b.boards.overall) {
    const t = b.tokens[m];
    assert.equal(t.score, scoreOf(t.holders.retention, t.price.drawdown), t.symbol);
    assert.equal(t.score, Math.round(Math.round(t.holders.retention * 1e4) * Math.round(t.price.drawdown * 1e4) / 1e5) / 10, t.symbol);
  }
});

// ---------- launch date ----------
test('a token trading before the holder data starts is not "peaked in its launch week" (the SAMO case)', () => {
  // holders from 7 Oct 2024 with the peak in the second week; prices since 2023
  const h = weeksFrom(START, Array.from({ length: nWeeks }, (_, i) => (i === 1 ? 30000 : 28000 - i * 20)));
  const old = flagsOf(h, daily(Date.parse('2023-01-02T00:00:00Z'), i => 10 - i * 0.004));
  assert.deepEqual(launchOf(old.m), { t: Date.parse('2023-01-02T00:00:00Z'), fromPrice: true });
  assert.ok(!codes(old).includes('launch_peak'));
  // the same holders with prices that start with the holder data: a real launch, so the flag stays
  const fresh = flagsOf(h, daily(START, i => 10 - i * 0.01));
  assert.equal(launchOf(fresh.m).fromPrice, false);
  assert.ok(codes(fresh).includes('launch_peak'));
});

test('an airdrop jump in Oct 2024 on an older token is a spike, not part of a launch ramp (the SANC case)', () => {
  // 5,000 holders from 7 Oct 2024, a jump to 60,000 on 28 Oct 2024 and the peak right after it
  const vals = Array.from({ length: nWeeks }, (_, i) => (i < 3 ? 5000 : i === 3 ? 60000 : 58000 - i * 10));
  const h = weeksFrom(START, vals);
  const old = flagsOf(h, daily(Date.parse('2024-03-04T00:00:00Z'), i => 5 - i * 0.004));
  assert.ok(codes(old).includes('spike'));
  assert.ok(codes(old).includes('peak_after_spike'));
  assert.equal(isEligible(old.flags), false);
  // a token that launched with the holder data keeps its 4 week ramp: the same jump is not a spike
  const fresh = flagsOf(h, daily(START, i => 5 - i * 0.006));
  assert.ok(!codes(fresh).includes('spike'));
});

// ---------- universe ----------
test('the universe guard stops a run on an empty or broken CoinGecko answer and on a sudden shrink', () => {
  const tok = n => Array.from({ length: n }, (_, i) => ({ id: 'c' + i }));
  assert.match(universeProblem({ candidates: 0, failed: [], tokens: [] }), /no candidates/);
  assert.match(universeProblem({ candidates: 100, failed: tok(11), tokens: tok(80) }), /11 of 100/);
  assert.equal(universeProblem({ candidates: 100, failed: tok(10), tokens: tok(80) }), null);
  assert.match(universeProblem({ candidates: 100, failed: [], tokens: [] }), /no token/);
  assert.match(universeProblem({ candidates: 100, failed: [], tokens: tok(90) }, { previousTracked: 200 }), /--allow-shrink/);
  assert.equal(universeProblem({ candidates: 100, failed: [], tokens: tok(90) }, { previousTracked: 200, allowShrink: true }), null);
  assert.equal(universeProblem({ candidates: 100, failed: [], tokens: tok(150) }, { previousTracked: 200 }), null);
});

test('a call cap hit while reading coin records stops the universe step instead of counting as one failure', async () => {
  const list = fixture('coins-list.excerpt.json').body;
  const markets = fixture('markets.solana-ecosystem.p1.json').body;
  const api = {
    getCoinsList: async () => list,
    getMarketsPage: async (cat, p) => (cat === 'solana-ecosystem' && p === 1 ? markets : []),
    getCoin: async () => { throw new Error('CG_PROJECT_CAP reached: 15000 calls'); },
  };
  await assert.rejects(buildUniverse(api, { rules: RULES }), e => isCapError(e));
  assert.equal(isCapError(new Error('CoinGecko 404')), false);
});

test('a coin whose name is a hate symbol is left out by hand, with its reason', () => {
  const r = classifyCoin({ id: 'swasticoin', name: 'Swasticoin', asset_platform_id: 'solana', categories: ['Solana Ecosystem', 'Meme'] });
  assert.equal(r.keep, false);
  assert.equal(r.reason, 'excluded_offensive');
  assert.match(r.detail, /hate symbol/);
});

// ---------- server ----------
test('the rate limiter counts the proxy\'s last X-Forwarded-For hop only with TRUST_PROXY', () => {
  const req = { headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(clientIp(req, false), '127.0.0.1', 'without a trusted proxy the header is ignored');
  assert.equal(clientIp(req, true), '203.0.113.9', 'the hop the proxy added, not the one the client wrote');
  assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.2' } }, true), '10.0.0.2');
});

// ---------- thread, method, token page ----------
test('the last thread post links CoinGecko next to the attribution', () => {
  const posts = buildThread(fixtureBoard(), {});
  assert.match(posts[posts.length - 1], /Data from CoinGecko: https:\/\/www\.coingecko\.com/);
  const withSite = buildThread(fixtureBoard(), { siteUrl: 'https://stickiest.example' });
  assert.match(withSite[withSite.length - 1], /Data from CoinGecko: https:\/\/www\.coingecko\.com/);
});

test('the Method worked example falls back to the number one when TRUMP has no price, and to none on an empty board', () => {
  const b = fixtureBoard();
  const trumpMint = '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN';
  b.tokens[trumpMint].price = { ...b.tokens[trumpMint].price, drawdown: null, now: null, peak: null };
  const ex = workedExample(b);
  assert.ok(ex && ex.mint !== trumpMint);
  assert.equal(ex.mint, b.boards.overall[0]);
  const none = { ...b, boards: { ...b.boards, overall: [] } };
  assert.equal(workedExample(none), null);
});

test('the token lead does not repeat the flag sentences listed under Flags', () => {
  const t = { sentence: 'BONK kept 40.0% of its holder peak. Holders went from 1 to 3 in one week (3x) on 1 Jan 2025.', flags: [{ code: 'spike', text: 'Holders went from 1 to 3 in one week (3x) on 1 Jan 2025.' }] };
  assert.equal(leadText(t), 'BONK kept 40.0% of its holder peak. One flag is explained below.');
  assert.equal(leadText({ sentence: 'X kept 90.0%.', flags: [] }), 'X kept 90.0%.');
});

test('the token page says when the holder peak came after the price high', () => {
  const t = {
    holders: { peak: 10000, peakAt: '2025-03-03' },
    price: { peakAt: '2025-01-19', sinceHolderPeak: -0.5 },
    series: { t: ['2025-01-13', '2025-01-20', '2025-03-03'], h: [2000, 4000, 10000] },
  };
  const s = timingText(t);
  assert.match(s, /price high came first, on 19 Jan 2025, when the weekly count was 2,000 holders \(20\.0% of the later peak\)/);
  assert.match(s, /not one that held through the whole fall/);
  assert.match(timingText({ ...t, holders: { peak: 10000, peakAt: '2024-12-02' } }), /holder peak \(2 Dec 2024\) came before the price high/);
});

// ---------- charts ----------
test('in peak mode the price line passes through the daily high between two weekly points, at 100', () => {
  const token = {
    symbol: 'OOB', name: 'OOB',
    series: { t: ['2025-01-06', '2025-01-13', '2025-01-20', '2025-01-27'], h: [500, 900, 1000, 950], p: [1, 4, 2, 1] },
    holders: { peak: 1000, peakAt: '2025-01-20' },
    price: { peak: 8, peakAt: '2025-01-16' },
  };
  const m = chartModel(token, { mode: 'peak' });
  assert.deepEqual({ after: m.extra.after, frac: m.extra.frac, pi: m.extra.pi }, { after: 1, frac: 3 / 7, pi: 100 });
  assert.ok(Math.max(...m.pi) < 100, 'no weekly point reaches the daily high');
  const v = vertices(m, 'price', i => i * 70);
  assert.equal(v.length, 5);
  assert.deepEqual(v[2], [100, 100]);
  // a high that falls on a weekly date adds no point
  const onWeek = chartModel({ ...token, price: { peak: 4, peakAt: '2025-01-13' } }, { mode: 'peak' });
  assert.equal(onWeek.extra, null);
  assert.equal(vertices(onWeek, 'price', i => i).length, 4);
});

// ---------- share cards ----------
test('share card stat columns never overlap: "100.0%" then "98.0%" keep a gap', async () => {
  await renderer();
  const stats = [['KEPT', '100.0%'], ['PRICE FALL', '98.0%'], ['SCORE', '98.0']];
  const L = statLayout(stats, 610);
  for (let i = 0; i < stats.length - 1; i++) {
    const w = Math.max(textWidth(stats[i][0], 20, 600), textWidth(stats[i][1], L.sizes[i], 700, 'Inter', -1.5));
    assert.ok(L.xs[i + 1] - L.xs[i] >= w + 30, `column ${i} is ${w} wide, next starts ${L.xs[i + 1] - L.xs[i]} later`);
  }
  assert.ok(L.right <= 610);
  assert.ok(textWidth('100.0%', 56) > 150, 'resvg measured the real glyph widths');
});

// ---------- table data, links ----------
test('the table data lists the growth board exclusions with symbol and reason', () => {
  const b = fixtureBoard();
  const m = Object.keys(b.tokens)[0];
  b.boards.growthExcluded = [{ mint: m, reason: 'jump', text: 'Holders went from 1,391 to 2,384 in one week.' }];
  const td = tableData(b);
  assert.deepEqual(td.growthExcluded, [{ m, s: b.tokens[m].symbol, reason: 'jump', text: 'Holders went from 1,391 to 2,384 in one week.' }]);
});

test('archived weeks link their own token pages; an unchanged rank reads "same"', () => {
  assert.equal(baseOf('2026-W50', '2026-W50'), '');
  assert.equal(baseOf('2026-W50', '2026-W51'), '/weeks/2026-W50');
  const r = { m: 'oobQ3oX6ubRYMNMahG7VSCe8Z73uaQbAWFn6f22XTgo', s: 'OOB', n: 'OOB', d: 'Meme', i: null, ro: 1, rd: 1, mv: 0, tied: false, sc: 98.1, r: 0.987, dd: 0.9937, hn: 5000, h4: 0, p4: -0.1, f: '', fl: [], el: true };
  assert.match(rowHTML(r, { pos: 1, base: '/weeks/2026-W50' }), /href="\/weeks\/2026-W50\/t\/oobQ3oX6ubRYMNMahG7VSCe8Z73uaQbAWFn6f22XTgo\/"/);
  assert.match(rowHTML(r, { pos: 1 }), /href="\/t\/oobQ3oX6ubRYMNMahG7VSCe8Z73uaQbAWFn6f22XTgo\/"/);
  assert.match(rowHTML(r, { pos: 1 }), /99\.4%/);
  assert.match(moveHTML(0), /same/);
});

test('a clean build names the published signer on the Verify page', () => {
  const saved = process.env.SEAL_ADDRESS;
  delete process.env.SEAL_ADDRESS;
  try { assert.equal(sealAddress(), PROJECT_SIGNER); } finally { if (saved != null) process.env.SEAL_ADDRESS = saved; }
});

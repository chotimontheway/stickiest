import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleBoard, buildToken, rankBoards } from '../src/boards.mjs';
import { THRESHOLDS } from '../src/metrics.mjs';
import { WEEK } from '../src/time.mjs';
import { pct, pct1, tokenSentence } from '../src/text.mjs';
import { buildThread, threadText, MAX_POST } from '../src/thread.mjs';
import { concentrationTargets } from '../src/report.mjs';
import { fixtureBoard, META, ASOF } from './helpers.mjs';

const weekly = (values, end = ASOF) => values.map((v, i) => [new Date(end - (values.length - 1 - i) * WEEK).toISOString(), v]);
const dailyPrices = (fn, days = 200) => Array.from({ length: days + 1 }, (_, i) => { const t = ASOF - (days - i) * 86400e3; return [t, fn(i, days)]; });
const meta = (sym, division = 'Meme') => ({ id: sym.toLowerCase(), mint: (sym + '1111111111111111111111111111111111111111').slice(0, 40), symbol: sym, name: sym, division, marketCap: 1 });

test('the fixture board: eligibility, the price halved rule, the four boards', () => {
  const b = fixtureBoard();
  const T = b.tokens;
  const sym = m => T[m].symbol;
  // bc is flagged peak_after_spike, so it is not on the Stickiest table
  for (const s of ['WIF', 'BONK', 'TRUMP', 'ZBCN', 'RAY']) assert.ok(b.boards.overall.map(sym).includes(s), s);
  assert.ok(!b.boards.overall.map(sym).includes('BC'));
  assert.equal(b.notRanked.find(n => n.symbol === 'BC').reason, 'peak_after_spike');
  for (const m of b.boards.overall) assert.ok(T[m].price.drawdown >= 0.5 && T[m].eligible);
  // scores are sorted, positions follow
  const scores = b.boards.overall.map(m => T[m].score);
  assert.deepEqual(scores, [...scores].sort((x, y) => y - x));
  assert.equal(T[b.boards.overall[0]].rank.overall, 1);
  // growth while falling: THEROS (+24.6% holders in 4 weeks, price down) and none of the shrinking tokens
  assert.ok(b.boards.growth.map(sym).includes('THEROS'));
  for (const m of b.boards.growth) assert.ok(T[m].holders.h4w > 0 && T[m].price.p4w < 0);
  // losing holders fastest: RAY first (holders down 20% in 4 weeks)
  assert.equal(sym(b.boards.scatter[0]), 'RAY');
  // previous week is reconstructed and gives a movement for every ranked row
  assert.equal(b.previous.week, '2026-W49');
  assert.equal(b.previous.reconstructed, true);
  for (const m of b.boards.overall) assert.ok(T[m].rank.move === 'new' || Number.isInteger(T[m].rank.move));
  // stats come from the rows
  assert.equal(b.stats.ranked, b.boards.overall.length);
  assert.equal(b.stats.tracked, Object.keys(META).length);
  const theros = Object.values(T).find(t => t.symbol === 'THEROS');
  assert.equal(Math.round(theros.holders.h4w * 1000) / 1000, 0.246);
});

test('a token whose price did not halve is listed as not ranked, with the reason', () => {
  const h = weekly(Array.from({ length: 20 }, () => 10000));
  const p = dailyPrices(i => (i < 150 ? 10 : 6));
  const board = assembleBoard([{ meta: meta('HALF'), holders: h, prices: p }], ASOF, THRESHOLDS);
  assert.deepEqual(board.boards.overall, []);
  assert.equal(board.notRanked[0].reason, 'small_drawdown');
  assert.equal(board.tokens[meta('HALF').mint].price.drawdown, 0.4);
  assert.equal(board.headline.kind, 'empty');
});

test('ties share a position number', () => {
  const p = dailyPrices(i => (i < 150 ? 10 : 1));
  const h = weekly(Array.from({ length: 20 }, () => 10000));
  const rows = ['AAA', 'BBB', 'CCC'].map(s => buildToken(meta(s), h, p, ASOF).token);
  rows[2] = buildToken(meta('CCC'), weekly([...Array.from({ length: 19 }, () => 10000), 9000]), p, ASOF).token;
  const r = rankBoards(rows, ASOF);
  const pos = [...r.overallPos.values()];
  assert.deepEqual(pos.map(x => x.pos), [1, 1, 3]);
  assert.deepEqual(pos.map(x => x.tied), [true, true, false]);
});

test('the growth board leaves out tokens that spiked inside the 4 weeks and lists them', () => {
  const p = dailyPrices((i, n) => (i < n - 20 ? 2 : 1));
  const steady = buildToken(meta('GROW'), weekly([...Array.from({ length: 16 }, () => 5000), 5200, 5400, 5600, 5800]), p, ASOF).token;
  const spiky = buildToken(meta('SPIK'), weekly([10000, ...Array.from({ length: 16 }, () => 3000), 7000, 7100, 7200]), p, ASOF).token;
  assert.ok(spiky.flags.some(f => f.code === 'spike'));
  assert.ok(spiky.eligible, 'the peak came before the spike, so the row stays eligible');
  const r = rankBoards([steady, spiky], ASOF);
  assert.deepEqual(r.growth, [steady.mint]);
  assert.deepEqual(r.growthExcluded.map(g => g.mint), [spiky.mint]);
});

test('movement against the reconstructed previous week and the new leader headline', () => {
  // A held its holders until this week; B was behind and overtakes when A loses holders this week
  const p = dailyPrices(i => (i < 150 ? 10 : 1));
  const a = { meta: meta('AAA'), holders: weekly([...Array.from({ length: 19 }, () => 10000), 8000]), prices: p };
  const b = { meta: meta('BBB'), holders: weekly(Array.from({ length: 20 }, () => 9000).map((v, i) => (i < 10 ? 9500 : v))), prices: p };
  const board = assembleBoard([a, b], ASOF, THRESHOLDS);
  assert.equal(board.boards.overall[0], b.meta.mint);
  assert.equal(board.previous.positions[a.meta.mint], 1);
  assert.equal(board.tokens[b.meta.mint].rank.move, 1);
  assert.equal(board.tokens[a.meta.mint].rank.move, -1);
  assert.equal(board.headline.kind, 'new_leader');
  // no "through" claim: the holder peak need not come before the price high
  assert.match(board.headline.text, /^BBB takes top spot: \d+\.\d% of its holder peak still holding, price \d+\.\d% below its high since \d{1,2} [A-Z][a-z]{2} \d{4}\.$/);
});

test('percent formatting and the plain sentence', () => {
  assert.equal(pct(0.983), '98');
  assert.equal(pct(0.0606), '6.1');
  assert.equal(pct(0.9951), '99.5', 'never rounds up to 100');
  assert.equal(pct1(0.8488), '84.9');
  assert.equal(pct1(0.99996), '99.9');
  assert.equal(pct1(1), '100.0');
  const b = fixtureBoard();
  const trump = b.tokens[META.trump.mint];
  assert.equal(trump.sentence, tokenSentence(trump));
  assert.match(trump.sentence, /^Official Trump peaked at 817,768 holders in the week of 20 Jan 2025\. It has 694,145 now \(84\.9% kept\) while its price is 98\.3% below its high in this window\./);
  assert.match(trump.sentence, /Peaked in its launch week/);
});

test('thread: 6 posts, each at most 280 characters with its number, CoinGecko attribution last', () => {
  const b = fixtureBoard();
  const posts = buildThread(b);
  assert.equal(posts.length, 6);
  const text = threadText(posts);
  for (const chunk of text.trim().split('\n\n').reduce((acc, part) => { if (/^\d\/6\n/.test(part)) acc.push(part); else acc[acc.length - 1] += '\n\n' + part; return acc; }, [])) {
    assert.ok(chunk.length <= MAX_POST, `${chunk.length} characters`);
  }
  assert.match(posts[5], /Data from CoinGecko: https:\/\/www\.coingecko\.com$/);
  assert.match(posts[5], /Not sealed yet\./);
});

test('concentration targets: the headline token, board tops and the demo pair, at most 100', () => {
  const b = fixtureBoard();
  const t = concentrationTargets(b);
  assert.ok(t.includes(META.trump.mint));
  assert.ok(t.length <= 100);
  for (const m of b.boards.overall.slice(0, 20)) assert.ok(t.includes(m));
});

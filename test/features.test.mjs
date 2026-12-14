// Head to head (public/js/duel.js), The fade (src/fade.mjs) and the shared line chart
// (public/js/lines.js): numbers against hand computed values on small boards and on the real
// fixture tokens, plus the built pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fixtureBoard, META } from './helpers.mjs';
import { quantile, fadePath, fadePaths, fadeCurve, fadeCheckpoints, fadeDivisions, fadeData, fadeCompare, compareText, fadeHeadline, fadeExclusion, FADE } from '../src/fade.mjs';
import { tokenPoints, duelModel, duelRows, duelVerdict, duelBodyHTML, resolveToken, optionLabel, weeksAfterPeak } from '../public/js/duel.js';
import { linesSVG, linesTableHTML, linesLegendHTML, linesTicks, idxPct, linesEnds, linesLayout } from '../public/js/lines.js';
import { fadeModel } from '../public/js/fadeview.js';
import { vsPairs, vsPartner, MATCHUPS } from '../src/build.mjs';

// weekly Mondays from 2025-01-06
const mondays = n => Array.from({ length: n }, (_, i) => new Date(Date.parse('2025-01-06T00:00:00Z') + i * 7 * 864e5).toISOString().slice(0, 10));
// a token with holders h and prices p on weekly points; the peak is the max of h
function tok(mint, h, p, extra = {}) {
  const t = mondays(h.length);
  const peak = Math.max(...h), k = h.indexOf(peak);
  return {
    mint, symbol: mint.slice(0, 4).toUpperCase(), name: 'Token ' + mint, division: extra.division || 'Meme', eligible: extra.eligible ?? true,
    flags: extra.flags || [], rank: { overall: extra.rank ?? null, division: null, move: null, tied: false }, score: extra.score ?? null,
    holders: { peak, peakAt: t[k], now: h[h.length - 1], lastAt: t[t.length - 1], retention: h[h.length - 1] / peak, h1w: 0, h4w: 0, form: 'DDDDD' },
    price: { peak: Math.max(...p.filter(Boolean)), peakAt: t[p.indexOf(Math.max(...p.filter(Boolean)))], now: p[p.length - 1], drawdown: 1 - p[p.length - 1] / Math.max(...p.filter(Boolean)), windowStart: t[0] },
    series: { t, h, p, priceBase: p[k] > 0 ? { at: t[k], value: p[k], kind: 'holder_peak' } : null },
  };
}
const boardOf = tokens => ({ week: '2026-W50', asOf: '2026-12-07T00:00:00Z', tokens: Object.fromEntries(tokens.map(t => [t.mint, t])), boards: { overall: tokens.filter(t => t.rank.overall).sort((a, b) => a.rank.overall - b.rank.overall).map(t => t.mint) } });

test('quantile interpolates between order statistics', () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
  assert.equal(quantile([7], 0.75), 7);
  assert.equal(quantile([], 0.5), null);
});

test('a fade path starts at 100 in the peak week and counts weeks by date', () => {
  const t = tok('aaaa1', [100, 1000, 900, 800], [1, 2, 1, 0.5]);
  const p = fadePath(t);
  assert.equal(p.after, 2);
  assert.deepEqual(p.h, [100, 90, 80]);
  assert.deepEqual(p.p, [100, 50, 25]);
  // a missing weekly point (a zero) is a gap, never shifts later weeks
  const g = fadePath(tok('aaaa2', [100, 1000, 0, 800], [1, 2, 1, 0.5]));
  assert.deepEqual(g.h, [100, null, 80]);
  // without a price in the peak week the token has no price line
  const np = fadePath(tok('aaaa3', [100, 1000, 900], [1, null, 1]));
  assert.equal(np.priced, false);
  assert.deepEqual(np.p, [null, null]);
});

test('who is left out of the fade, and why', () => {
  assert.equal(fadeExclusion(tok('bbbb1', [1000, 900], [1, 1], { eligible: false })), 'not_eligible');
  assert.equal(fadeExclusion(tok('bbbb2', [1000, 900], [1, 1], { flags: [{ code: 'peak_at_window_start' }] })), 'peak_at_data_start');
  assert.equal(fadeExclusion(tok('bbbb3', [1000, 900], [1, 1])), null);
});

test('a curve follows one fixed cohort and gives medians and the middle half per week', () => {
  // three tokens 2 weeks past their peak, one only 1 week past: the 2 week cohort has 3 members
  const a = tok('cccc1', [1000, 900, 800], [10, 5, 2]);
  const b = tok('cccc2', [1000, 950, 900], [10, 8, 6]);
  const c = tok('cccc3', [1000, 700, 600], [10, 2, 1]);
  const d = tok('cccc4', [500, 1000, 100], [10, 10, 1]);
  const paths = fadePaths(boardOf([a, b, c, d]));
  const curve = fadeCurve(paths, 2);
  assert.equal(curve.n, 3);
  assert.deepEqual(curve.holders.map(s => s.n), [3, 3, 3]);
  assert.equal(curve.holders[2].med, 80);
  assert.equal(curve.holders[2].lo, 70);
  assert.equal(curve.holders[2].hi, 85);
  assert.equal(curve.price[2].med, 20);
  // the checkpoint at week 1 uses all four tokens
  const cp = fadeCheckpoints(paths, [1]);
  assert.equal(cp[0].holders.n, 4);
  assert.equal(cp[0].holders.med, 80); // 10, 70, 90, 95
  const div = fadeDivisions(paths, 1);
  assert.equal(div.find(x => x.division === 'Meme').enough, false); // 4 tokens, under the minimum
});

test('against the field: below and above count the other tokens at the same week after their peak', () => {
  const others = Array.from({ length: 12 }, (_, i) => tok('dddd' + i, [1000, 1000 - (i + 1) * 20, 500], [10, 5, 2]));
  const me = tok('mine1', [1000, 850], [10, 1]);
  const board = boardOf([me, ...others]);
  const c = fadeCompare(board, 'mine1');
  assert.equal(c.week, 1);
  assert.equal(c.others, 12);
  // others at week 1: 98, 96, ... 76; 85 sits above 76, 78, 80, 82, 84 and below the rest
  assert.equal(c.below, 5);
  assert.equal(c.above, 7);
  assert.equal(c.median, 87);
  const text = compareText(me, c);
  assert.match(text, /1 week past its holder peak and has 85\.0% of it/);
  assert.match(text, /5 kept less, 7 kept more/);
  // a holder record this week, too few to compare, not in the fade
  assert.equal(fadeCompare(boardOf([tok('rec01', [500, 1000], [1, 1]), ...others]), 'rec01').record, true);
  assert.equal(fadeCompare(boardOf([me, ...others.slice(0, 3)]), 'mine1').few, true);
  const out = fadeCompare(boardOf([tok('out01', [1000, 900], [1, 1], { eligible: false })]), 'out01');
  assert.equal(out.inFade, false);
  assert.match(compareText({ symbol: 'OUT' }, out), /is not in The fade/);
});

test('the fade on the real fixture tokens: TRUMP starts at 100 and ends at its share kept', () => {
  const board = fixtureBoard();
  const trump = board.tokens[META.trump.mint];
  const p = fadePath(trump);
  assert.equal(p.h[0], 100);
  assert.ok(Math.abs(p.h[p.after] - 100 * trump.holders.retention) < 0.01);
  assert.ok(Math.abs(p.p[p.after] - 100 * (trump.price.now / trump.series.priceBase.value)) < 0.5);
  const fd = fadeData(board);
  assert.equal(fd.week, '2026-W50');
  // the fixture board has 7 tokens: under the 20 token minimum, so no curve and no headline
  assert.equal(fd.curves.length, 0);
  assert.equal(fd.lead, null);
  assert.equal(fadeHeadline(null), null);
});

test('fade headline reads the lead cohort', () => {
  const text = fadeHeadline({ horizon: 52, n: 76, holders: { med: 86.29 }, price: { med: 15.52 } });
  assert.equal(text, "A year after their holder peak, the median token still had 86.3% of its peak holders, and its price was at 15.5% of the peak week's price.");
});

test('head to head: calendar model shares weeks and ends each line at its share kept', () => {
  const board = fixtureBoard();
  const a = board.tokens[META.trump.mint], b = board.tokens[META.bonk.mint];
  const m = duelModel(a, b, { metric: 'holders', align: 'calendar' });
  assert.equal(m.kind, 'date');
  assert.equal(m.x.length, m.dates.length);
  assert.deepEqual([...m.dates].sort(), m.dates);
  const last = arr => arr.filter(v => v != null).pop();
  assert.ok(Math.abs(last(m.series[0].v) - 100 * a.holders.retention) < 0.01);
  assert.ok(Math.abs(last(m.series[1].v) - 100 * b.holders.retention) < 0.01);
  // price ends at 100 minus the price fall
  const mp = duelModel(a, b, { metric: 'price' });
  assert.ok(Math.abs(last(mp.series[0].v) - 100 * (1 - a.price.drawdown)) < 0.1);
  // aligned at the holder peak: x is weeks, both lines are 100 at week 0
  const mk = duelModel(a, b, { align: 'peak' });
  assert.equal(mk.kind, 'week');
  assert.equal(mk.x[0], 0);
  assert.equal(mk.series[0].v[0], 100);
  assert.equal(mk.series[1].v[0], 100);
  assert.equal(mk.x[mk.x.length - 1], Math.max(weeksAfterPeak(a), weeksAfterPeak(b)));
});

test('head to head points start at the first week with 100 holders and respect the window', () => {
  const t = tok('eeee1', [5, 50, 200, 1000, 900], [9, 8, 4, 2, 1]);
  t.price.windowStart = t.series.t[2];
  t.price.peak = 4;
  const pts = tokenPoints(t);
  assert.equal(pts[0].date, t.series.t[2]);
  assert.equal(pts[0].pi, 100);
  assert.equal(pts[pts.length - 1].hi, 90);
});

test('duel rows mark the leader only where more is better', () => {
  const a = tok('ffff1', [1000, 900], [10, 1], { rank: 3, score: 81 });
  const b = tok('ffff2', [1000, 800], [10, 0.5], { rank: 9, score: 76 });
  const rows = Object.fromEntries(duelRows(a, b).map(r => [r.label, r]));
  assert.equal(rows.Position.lead, 'a');
  assert.equal(rows.Score.lead, 'a');
  assert.equal(rows.Kept.lead, 'a');
  assert.equal(rows['Price fall'].lead, null);
  assert.equal(rows['Holders now'].lead, null);
  // a tie as shown is no lead, and an unranked side gets no score lead
  const c = tok('ffff3', [1000, 900], [10, 1], { rank: null, score: 99 });
  const r2 = Object.fromEntries(duelRows(a, c).map(r => [r.label, r]));
  assert.equal(r2.Kept.lead, null);
  assert.equal(r2.Score.lead, null);
  assert.equal(r2.Position.lead, 'a');
  const v = duelVerdict(a, b);
  assert.equal(v.head, 'FFFF kept more of its crowd: 90.0% of its holder peak, against 80.0% for FFFF.');
  assert.match(duelVerdict(a, c).head, /^Level: /);
  assert.match(duelVerdict(a, c).sub, /not ranked this week/);
});

test('duel body escapes names and draws both charts with a legend and a table view', () => {
  const board = fixtureBoard();
  const a = { ...board.tokens[META.trump.mint], name: 'Bad <b>name</b>' }, b = board.tokens[META.wif.mint];
  const html = duelBodyHTML(a, b);
  assert.ok(!html.includes('<b>name</b>'));
  assert.equal((html.match(/data-lines="/g) || []).length, 2);
  assert.equal((html.match(/Show the numbers as a table/g) || []).length, 2);
  assert.match(html, /Data from CoinGecko/);
  assert.ok(!html.includes('NaN'));
});

test('resolveToken accepts a full address, an option label or a symbol only one token has', () => {
  const rows = [{ m: 'Mint1', s: 'GORK', n: 'Gork' }, { m: 'Mint2', s: 'GORK', n: 'New XAI gork' }, { m: 'Mint3', s: 'BONK', n: 'Bonk' }];
  assert.equal(resolveToken('Mint2', rows), 'Mint2');
  assert.equal(resolveToken(optionLabel(rows[1]), rows), 'Mint2');
  assert.equal(resolveToken('bonk', rows), 'Mint3');
  assert.equal(resolveToken('GORK', rows), null); // two tokens share the symbol
  assert.equal(resolveToken('', rows), null);
  assert.equal(resolveToken('nothing', rows), null);
});

test('matchups use only pairs on the board; the partner is never the token itself', () => {
  const board = fixtureBoard();
  const pairs = vsPairs(board);
  assert.ok(pairs.length >= 1);
  for (const [a, b] of pairs) { assert.ok(board.tokens[a] && board.tokens[b]); assert.notEqual(a, b); }
  assert.deepEqual(pairs[0], MATCHUPS[1]); // MELANIA is not in the fixtures, BONK v WIF is
  const first = board.boards.overall[0];
  assert.notEqual(vsPartner(board, first), first);
  assert.equal(vsPartner(board, META.trump.mint), first === META.trump.mint ? board.boards.overall[1] : first);
});

test('line chart: one axis, one path per series, bands, clean ticks and no NaN', () => {
  const m = { kind: 'week', x: [0, 1, 2, 3, 4], n: [9, 9, 9, 9, 9], series: [
    { key: 'holders', cls: 'holders', name: 'Holders, median', v: [100, 98, 96, 95, 94], band: { lo: [100, 95, 93, 90, 89], hi: [100, 99, 98, 97, 97] } },
    { key: 'price', cls: 'price', name: 'Price, median', v: [100, 60, null, 40, 30], band: { lo: [100, 40, null, 20, 10], hi: [100, 80, null, 60, 50] } },
  ], axisTitle: 'Index', title: 'Test <chart>' };
  const { svg } = linesSVG(m, { width: 720, height: 320, id: 't' });
  assert.equal((svg.match(/class="axis-title"/g) || []).length, 1); // the y axis title; the x title has its own class
  assert.equal((svg.match(/class="line line-/g) || []).length, 2);
  assert.equal((svg.match(/class="band band-/g) || []).length, 2);
  assert.ok(!svg.includes('NaN'));
  assert.ok(!svg.includes('<chart>'));
  assert.match(linesLegendHTML(m), /middle half of tokens/);
  // the band key shows each banded series' own wash, as the bands in the plot do
  assert.equal((linesLegendHTML(m).match(/lg-band lg-band-/g) || []).length, 2);
  const table = linesTableHTML(m);
  assert.equal((table.match(/<tr>/g) || []).length, 6);
  assert.equal(idxPct(99.96), '99.9%');
  assert.equal(idxPct(null), 'n/a');
  assert.deepEqual(linesTicks({ kind: 'week', x: Array.from({ length: 53 }, (_, i) => i) }, 600), [0, 13, 26, 39, 52]);
  // two end labels that would touch are moved at least 34 px apart
  const close = { ...m, series: [{ ...m.series[0], v: [100, 50] }, { ...m.series[1], v: [100, 49] }], x: [0, 1] };
  const ends = linesEnds(close, linesLayout(close, { width: 720, height: 320 }));
  assert.ok(Math.abs(ends[0].ly - ends[1].ly) >= 34);
});

test('fade model maps a curve to two series with bands', () => {
  const curve = fadeCurve(fadePaths(boardOf([tok('gggg1', [1000, 900, 800], [10, 5, 2]), tok('gggg2', [1000, 950, 900], [10, 8, 6])])), 2);
  const m = fadeModel(curve);
  assert.equal(m.series.length, 2);
  assert.deepEqual(m.x, [0, 1, 2]);
  assert.equal(m.series[0].v[0], 100);
  assert.ok(m.series[1].band.lo.length === 3);
});

test('built pages: head to head and the fade exist, carry the attribution and match the board', () => {
  const dist = path.join(ROOT, 'dist');
  const vs = path.join(dist, 'vs', 'index.html'), fade = path.join(dist, 'fade', 'index.html');
  if (!fs.existsSync(vs) || !fs.existsSync(fade)) return; // the site has not been built in this checkout
  const weeks = JSON.parse(fs.readFileSync(path.join(dist, 'data', 'weeks.json'), 'utf8'));
  const week = weeks[0].week;
  const board = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'boards', week + '.json'), 'utf8'));
  for (const f of [vs, fade]) {
    const html = fs.readFileSync(f, 'utf8');
    assert.match(html, /href="https:\/\/www\.coingecko\.com"[^>]*>Data from CoinGecko/);
    assert.match(html, /href="\/vs\/"/);
    assert.match(html, /href="\/fade\/"/);
  }
  // the published fade numbers are the ones computed from the sealed board
  const published = JSON.parse(fs.readFileSync(path.join(dist, 'data', week, 'fade.json'), 'utf8'));
  assert.deepEqual(published, JSON.parse(JSON.stringify(fadeData(board))));
  if (published.lead) assert.ok(fs.readFileSync(fade, 'utf8').includes(fadeHeadline(published.lead).replace(/'/g, '&#39;')));
  // every token page has its line against the field
  const anyMint = Object.keys(board.tokens)[0];
  const page = fs.readFileSync(path.join(dist, 't', anyMint, 'index.html'), 'utf8');
  assert.match(page, /Against the field/);
  // the head to head page lists every token of the board as an option
  const opts = (fs.readFileSync(vs, 'utf8').match(/<option value=/g) || []).length;
  assert.equal(opts, Object.keys(board.tokens).length);
  assert.ok(FADE.minCohort >= 20);
});

// ---------- the watchlist ----------
import { parseWatch, toggleWatch, sinceText, WATCH_MAX } from '../public/js/watch.js';

test('watchlist storage is cleaned: bad addresses, bad weeks, duplicates and junk are dropped', () => {
  const ok = { m: META.trump.mint, s: 'TRUMP', week: '2026-W50' };
  assert.deepEqual(parseWatch(JSON.stringify([ok, ok, { m: 'bad', week: '2026-W50' }, { m: META.bonk.mint, week: 'x' }, null, 5])), [ok]);
  assert.deepEqual(parseWatch('not json'), []);
  assert.deepEqual(parseWatch('{"m":1}'), []);
  const many = Array.from({ length: 80 }, (_, i) => ({ m: ('A' + i).padEnd(32, '1'), s: 'X', week: '2026-W50' }));
  assert.equal(parseWatch(JSON.stringify(many)).length, WATCH_MAX);
  // toggling adds newest first and removes on the second press
  let list = toggleWatch([], ok);
  list = toggleWatch(list, { m: META.bonk.mint, s: 'BONK', week: '2026-W50' });
  assert.deepEqual(list.map(e => e.s), ['BONK', 'TRUMP']);
  assert.deepEqual(toggleWatch(list, ok).map(e => e.s), ['BONK']);
});

test('watchlist change text since the week a token was followed', () => {
  const e = { m: META.trump.mint, s: 'TRUMP', week: '2026-W49' };
  assert.equal(sinceText(e, { ro: 95, r: 0.846 }, { ro: 98, tied: true, r: 0.8488 }, '2026-W50'), 'Since Week 49, 2026: position =98 to #95 (up 3), kept 84.9% to 84.6%.');
  assert.equal(sinceText(e, { ro: 98, tied: true, r: 0.8488 }, { ro: 98, tied: true, r: 0.8491 }, '2026-W50'), 'Since Week 49, 2026: still =98, kept still 84.9%.');
  assert.equal(sinceText(e, { ro: null, r: 0.5 }, { ro: 12, r: 0.9 }, '2026-W50'), 'Since Week 49, 2026: position #12 to not ranked, kept 90.0% to 50.0%.');
  assert.match(sinceText({ ...e, week: '2026-W50' }, { ro: 1, r: 1 }, null, '2026-W50'), /^Followed this week/);
  assert.match(sinceText(e, null, null, '2026-W50'), /^Not on this week's board/);
  assert.match(sinceText(e, { ro: 1, r: 1 }, null, '2026-W50', { boardMissing: true }), /not on this site/);
  assert.match(sinceText(e, { ro: 1, r: 1 }, null, '2026-W50'), /has no row/);
});

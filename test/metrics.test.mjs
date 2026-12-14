import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMetrics, holderSeries, priceSeries, priceSeriesWithOutliers, valueAt, weeklySteps, THRESHOLDS } from '../src/metrics.mjs';
import { asOfFor, isoWeek, mondayOfWeek, longDate, DAY } from '../src/time.mjs';
import { holders, prices, ASOF } from './helpers.mjs';

test('asOf is the latest Monday 00:00 UTC at least one hour old; ISO week labels', () => {
  assert.equal(asOfFor(Date.parse('2026-12-07T15:34:00Z')), ASOF);
  assert.equal(asOfFor(Date.parse('2026-12-07T00:30:00Z')), ASOF - 7 * DAY, 'less than an hour after Monday 00:00 uses the week before');
  assert.equal(asOfFor(Date.parse('2026-12-13T23:59:00Z')), ASOF);
  assert.equal(isoWeek(ASOF), '2026-W50');
  assert.equal(isoWeek(Date.parse('2025-01-20T00:00:00Z')), '2025-W04');
  assert.equal(isoWeek(Date.parse('2026-12-28T00:00:00Z')), '2026-W53');
  assert.equal(mondayOfWeek('2026-W50'), ASOF);
  assert.equal(mondayOfWeek('2026-W54'), null);
  assert.equal(longDate('2025-01-20'), '20 Jan 2025');
});

test('TRUMP metrics equal values computed by hand from the raw answers', () => {
  const m = computeMetrics(holders('trump'), prices('trump'), ASOF);
  assert.equal(m.ok, true);
  // holders_chart: 817,768 on 2025-01-20 (max), 694,145 on 2026-12-07
  assert.equal(m.holders.peak, 817768);
  assert.equal(m.holders.peakAt, '2025-01-20');
  assert.equal(m.holders.now, 694145);
  assert.equal(Math.round(m.holders.retention * 10000) / 10000, 0.8488);
  // market_chart daily: max $44.2087 on 2025-01-22 inside the window, $0.733859 at 2026-12-07 00:00 (the live point is dropped)
  assert.equal(m.price.peakAt, '2025-01-22');
  assert.equal(Number(m.price.peak.toPrecision(6)), 44.2087);
  assert.equal(Number(m.price.now.toPrecision(6)), 0.733859);
  assert.equal(Math.round(m.price.drawdown * 10000) / 10000, 0.9834);
  // computed from kept and price fall as published (4 decimals), so the sealed JSON reproduces it
  const r4 = x => Math.round(x * 10000) / 10000;
  assert.equal(m.score, Math.round(1000 * r4(694145 / 817768) * r4(1 - m.price.now / m.price.peak)) / 10);
  assert.equal(m.score, 83.5);
  // weekly changes: 2026-11-30 696,635 and 2026-11-09 694,333 in the raw list
  const raw = new Map(holders('trump').map(([t, v]) => [t.slice(0, 10), v]));
  assert.equal(m.holders.h1w, 694145 / raw.get('2026-11-30') - 1);
  assert.equal(m.holders.h4w, 694145 / raw.get('2026-11-09') - 1);
  assert.equal(m.holders.form.length, 5);
  assert.match(m.holders.form, /^[WDL]{5}$/);
  // the window starts the day after the last weekly point under 100 holders (5 on 2025-01-13), so at
  // the first price (2025-01-18), two days before the first point with 100 holders (2025-01-20)
  assert.equal(m.price.windowStart, '2025-01-18');
  assert.equal(m.liveIdx, 1, 'the first point (5 holders) is before launch');
  // index series: 100 at the holder peak for both lines
  const k = m.series.t.indexOf('2025-01-20');
  assert.equal(m.series.h[k], 817768);
  assert.equal(m.priceBase.at, '2025-01-20');
  assert.equal(m.priceBase.kind, 'holder_peak');
  assert.equal(m.series.p[k], m.priceBase.value);
  const lastIdx = m.series.t.length - 1;
  assert.equal(Math.round(1000 * m.series.h[lastIdx] / 817768) / 10, 84.9);
  assert.equal(Math.round(1000 * m.series.p[lastIdx] / m.priceBase.value) / 10, 1.7);
});

test('series preparation: zeros dropped, points after asOf dropped, live price dropped, gaps detected', () => {
  const H = holderSeries([['2026-11-02T00:00:00.000Z', 100], ['2026-11-09T00:00:00.000Z', 0], ['2026-11-16T00:00:00.000Z', 120], ['2026-12-14T00:00:00.000Z', 999]], ASOF);
  assert.deepEqual(H.map(p => p.v), [100, 120]);
  assert.equal(weeklySteps(H).length, 0, 'a step across a missing week is not a weekly step');
  const P = priceSeries([[ASOF - DAY, 1], [ASOF, 2], [ASOF + 3600e3 * 15, 3]], ASOF);
  assert.deepEqual(P.map(p => p.v), [1, 2]);
  assert.equal(valueAt(P, ASOF + DAY), 2);
  assert.equal(valueAt(P, ASOF - 5 * DAY, 2 * DAY), null);
});

test('one day price glitches are dropped and reported (ZBCN $6.60 on 2026-02-20)', () => {
  const { P, outliers } = priceSeriesWithOutliers(prices('zbcn'), ASOF, THRESHOLDS);
  assert.equal(outliers.length, 1);
  assert.equal(new Date(outliers[0].t).toISOString().slice(0, 10), '2026-02-20');
  assert.ok(outliers[0].v > 6 && outliers[0].before < 0.01 && outliers[0].after < 0.01);
  assert.ok(Math.max(...P.map(p => p.v)) < 0.01);
  const m = computeMetrics(holders('zbcn'), prices('zbcn'), ASOF);
  assert.ok(m.price.drawdown < 0.9, `drawdown ${m.price.drawdown} is no longer inflated by the glitch`);
});

test('a missing price at asOf falls back at most 2 days; no price at all gives no score', () => {
  const H = holders('wif');
  const m = computeMetrics(H, [], ASOF);
  assert.equal(m.hasPrice, false);
  assert.equal(m.score, null);
  const P2 = prices('wif').filter(([t]) => t < ASOF - 3 * DAY);
  assert.equal(computeMetrics(H, P2, ASOF).hasPrice, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMetrics } from '../src/metrics.mjs';
import { computeFlags, isEligible } from '../src/flags.mjs';
import { WEEK } from '../src/time.mjs';
import { holders, prices, ASOF } from './helpers.mjs';

const flagsOf = (h, p) => { const m = computeMetrics(h, p, ASOF); return { m, ...computeFlags(m, ASOF) }; };
const codes = r => r.flags.map(f => f.code);
// a weekly series ending at asOf
const weekly = values => values.map((v, i) => [new Date(ASOF - (values.length - 1 - i) * WEEK).toISOString(), v]);
const flatPrice = (from, n, v = 1) => Array.from({ length: n }, (_, i) => [from + i * 86400e3, v]);

test('bc-token: holders x112.6 on 2025-02-17 gives spike and peak_after_spike, so not ranked', () => {
  const r = flagsOf(holders('bc'), prices('bc'));
  assert.ok(codes(r).includes('spike'));
  assert.ok(codes(r).includes('peak_after_spike'));
  const s = r.flags.find(f => f.code === 'spike');
  assert.equal(s.at, '2025-02-17');
  assert.equal(s.multiple, 112.6);
  assert.match(s.text, /836 to 94,133/);
  assert.equal(isEligible(r.flags), false);
});

test('RAY: sudden drop of about 20% in the last week, still ranked', () => {
  const r = flagsOf(holders('ray'), prices('ray'));
  const d = r.flags.find(f => f.code === 'sudden_drop');
  assert.ok(d);
  assert.equal(d.at, '2026-12-07');
  assert.equal(d.weeksAgo, 0);
  assert.equal(d.recent, true);
  assert.match(d.text, /this week/);
  assert.ok(d.change < -0.19 && d.change > -0.21);
  assert.equal(isEligible(r.flags), true);
});

test('TRUMP: launch_peak (informational) and no spike thanks to the launch ramp', () => {
  const r = flagsOf(holders('trump'), prices('trump'));
  assert.ok(codes(r).includes('launch_peak'));
  assert.ok(!codes(r).includes('spike'));
  assert.ok(!codes(r).includes('peak_after_spike'));
  assert.equal(isEligible(r.flags), true);
});

test('a PYTH style series that peaks at the first point on 2024-10-07 gets peak_at_window_start', () => {
  const start = Date.parse('2024-10-07T00:00:00Z');
  const n = Math.round((ASOF - start) / WEEK) + 1;
  const h = Array.from({ length: n }, (_, i) => [new Date(start + i * WEEK).toISOString(), 50000 - i * 50]);
  const r = flagsOf(h, flatPrice(start, n * 7));
  const f = r.flags.find(x => x.code === 'peak_at_window_start');
  assert.ok(f);
  assert.match(f.text, /at most/);
});

test('a 10 point series is too_new; a small peak is small; zeros are skipped', () => {
  const ten = weekly([300, 500, 800, 900, 950, 1000, 2100, 2200, 2300, 2400]);
  const r = flagsOf(ten, flatPrice(ASOF - 80 * 86400e3, 81));
  assert.ok(codes(r).includes('too_new'));
  const small = flagsOf(weekly(Array.from({ length: 20 }, () => 1500)), flatPrice(ASOF - 150 * 86400e3, 151));
  assert.ok(codes(small).includes('small'));
  // a zero inside the series is treated as missing: no drop and no spike around it
  const zeros = weekly([...Array.from({ length: 14 }, () => 5000), 0, 5000, 5000]);
  const z = flagsOf(zeros, flatPrice(ASOF - 130 * 86400e3, 131));
  assert.ok(!codes(z).includes('sudden_drop'));
  assert.ok(!codes(z).includes('spike'));
  assert.equal(z.m.H.length, 16);
});

test('a stale series and late price history are flagged; no price blocks ranking', () => {
  const h = weekly(Array.from({ length: 20 }, () => 5000)).slice(0, -1);
  const r = flagsOf(h, flatPrice(ASOF - 60 * 86400e3, 61));
  assert.ok(codes(r).includes('stale'));
  assert.ok(codes(r).includes('price_short'));
  const np = flagsOf(weekly(Array.from({ length: 20 }, () => 5000)), []);
  assert.ok(codes(np).includes('no_price'));
  assert.equal(isEligible(np.flags), false);
});

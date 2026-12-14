// Core metrics (spec 5.1 and 5.2) from the two CoinGecko series of one token:
//   holders_chart?days=max   [[isoTime, count]]  weekly Monday points plus the latest daily point
//   market_chart daily       [[ms, usd]]         daily 00:00 UTC points plus a live last point
// Everything is computed as of one Monday 00:00 UTC, so the same answers give the same numbers.
import { DAY, WEEK, dayOf } from './time.mjs';

export const THRESHOLDS = Object.freeze({
  minDrawdown: 0.5, minWeeks: 12, minPeakHolders: 2000, liveHolders: 100,
  spikeMultiple: 2, spikeMinPrev: 500, dropRatio: 0.85, dropMinPrev: 1000,
  formStep: 0.005, launchRampWeeks: 4, spikeLookbackWeeks: 12, launchPeakWeeks: 2,
  priceShortDays: 14, priceLookbackDays: 2, priceOutlierFactor: 3,
  // a price glitch can last up to 3 days in a row; each run must also be at least 2x away from the
  // median of up to 7 daily points on each side (review of 2026-12-14, MASK)
  priceGlitchMaxRun: 3, priceGlitchContext: 7, priceGlitchContextFactor: 2,
  // growth board and headline (added after review on 2026-12-07): a week of +50% or more from at
  // least 500 holders is a holder jump; a 4 week change where one week makes more than half of it is
  // a step, not a trend; the growth headline also needs at least 10,000 holders
  jumpRatio: 1.5, jumpMinPrev: 500, stepShareMax: 0.5, headlineMinHolders: 10000,
  // a growth row whose gain is mostly one week of +10% or more is marked as a step (review of 2026-12-14)
  stepMarkMin: 0.10,
  // a spike before the holder peak that added this share of the peak or more is named in the spike
  // flag text with its share (review of 2026-12-14)
  spikeShareMark: 0.3,
});

const HOUR = 3600e3;

// Holder points at or before asOf, zeros and junk dropped (spec 5.7: zero points are missing),
// sorted by time, one point per timestamp.
export function holderSeries(list, asOfMs) {
  const seen = new Map();
  for (const p of Array.isArray(list) ? list : []) {
    if (!Array.isArray(p)) continue;
    const t = Date.parse(p[0]);
    const v = Number(p[1]);
    if (!isFinite(t) || !(v > 0) || t > asOfMs) continue;
    seen.set(t, v);
  }
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
}

// The time of the latest raw holder point before t, zeros included (they are dropped as missing by
// holderSeries, but they still show the count that Monday was not 100 or more). null when none.
export function lastPointBefore(list, t) {
  let best = null;
  for (const p of Array.isArray(list) ? list : []) {
    if (!Array.isArray(p)) continue;
    const pt = Date.parse(p[0]), v = Number(p[1]);
    if (!isFinite(pt) || !isFinite(v) || v < 0 || pt >= t - HOUR) continue;
    if (best == null || pt > best) best = pt;
  }
  return best;
}

// Daily prices at or before asOf. Only 00:00 UTC points are kept (the live last point is dropped).
// A glitch in the source is a run of 1 to priceGlitchMaxRun daily points that are all more than
// priceOutlierFactor times above both the point just before the run and the point just after it (or
// all below both by that factor), and also at least priceGlitchContextFactor times away from the median
// of up to priceGlitchContext points on each side of the run. Measured: ZBCN shows $6.60 on 2026-02-20 between $0.0020 and $0.0021 (a
// one day run); MASK (catwifmask) shows $0.0125 on 2026-11-13 and $0.0233 and $0.0244 on 11-15 and
// 11-16 around real prices near $0.0009 (review of 2026-12-14: testing each day only against its two
// neighbours dropped the real $0.000948 of 11-14, which sat between two glitches, and kept the two day
// run). The median test keeps a real day between glitches; a real price top that rises and falls over
// several days is not a run of equal height above both ends, so it stays. The dropped points are
// returned (with the prices just before and after their run) so the row can say so.
const medianOf = xs => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
export function priceSeriesWithOutliers(prices, asOfMs, th = THRESHOLDS) {
  const all = [];
  for (const p of Array.isArray(prices) ? prices : []) {
    if (!Array.isArray(p)) continue;
    const t = Number(p[0]), v = Number(p[1]);
    if (!isFinite(t) || !(v > 0)) continue;
    all.push({ t, v });
  }
  all.sort((a, b) => a.t - b.t);
  const pts = all.filter((p, i) => !(all[i + 1] && all[i + 1].t === p.t));
  const G = th.priceOutlierFactor;
  const maxRun = th.priceGlitchMaxRun || 1, ctx = th.priceGlitchContext || 1, CG = th.priceGlitchContextFactor || 1;
  const glitch = new Map(); // index -> { before, after, run }
  if (G) {
    for (let i = 1; i < pts.length - 1; i++) {
      for (let L = 1; L <= maxRun && i + L < pts.length; L++) {
        const seg = pts.slice(i, i + L).map(p => p.v);
        const a = pts[i - 1].v, b = pts[i + L].v;
        const lo = Math.min(...seg), hi = Math.max(...seg);
        const up = lo > G * Math.max(a, b), down = hi * G < Math.min(a, b);
        if (!up && !down) continue;
        const mb = medianOf(pts.slice(Math.max(0, i - ctx), i).map(p => p.v));
        const ma = medianOf(pts.slice(i + L, i + L + ctx).map(p => p.v));
        // the run must stand apart from the usual price on both sides (testing one side only dropped
        // both halves of a series that switched between two levels for two weeks, TSUKI in Dec 2025)
        const ok = up ? lo > CG * Math.max(mb, ma) : hi * CG < Math.min(mb, ma);
        if (!ok) continue;
        for (let k = i; k < i + L; k++) if (!glitch.has(k)) glitch.set(k, { before: a, after: b, run: L });
      }
    }
  }
  const out = [], outliers = [];
  for (let i = 0; i < pts.length; i++) {
    const { t, v } = pts[i];
    if (t > asOfMs || t % DAY !== 0) continue;
    const g = glitch.get(i);
    if (g) { outliers.push({ t, v, ...g }); continue; }
    out.push({ t, v });
  }
  return { P: out, outliers };
}
export const priceSeries = (prices, asOfMs, th = THRESHOLDS) => priceSeriesWithOutliers(prices, asOfMs, th).P;

// The point at t, or the nearest earlier one (within maxBackMs when given); null when none.
export function valueAt(series, t, maxBackMs = Infinity) {
  let lo = 0, hi = series.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= t + HOUR) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (best < 0) return null;
  if (t - series[best].t > maxBackMs) return null;
  return series[best].v;
}
export const priceAt = (P, t, th = THRESHOLDS) => valueAt(P, t, th.priceLookbackDays * DAY);
// the time of the point valueAt would use, or null
export function pointTimeAt(series, t, maxBackMs = Infinity) {
  let lo = 0, hi = series.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= t + HOUR) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (best < 0 || t - series[best].t > maxBackMs) return null;
  return series[best].t;
}

const ratio = (a, b) => (a != null && b != null && b > 0 ? a / b - 1 : null);

// The score from kept and price fall as the board publishes them (rounded to 4 decimals), so anyone can
// recompute it from the sealed JSON: 100 x kept x price fall, rounded half up to 1 decimal. The
// product is taken on whole numbers (kept and price fall in units of 0.0001), so it is exact.
export function scoreOf(R, D) {
  if (R == null || D == null || !isFinite(R) || !isFinite(D)) return null;
  const r = Math.round(R * 10000), d = Math.round(D * 10000);
  return Math.round((r * d) / 1e5) / 10;
}

// Consecutive holder points exactly one week apart (a step across a gap is not a weekly step and is
// not used for spike or drop tests).
export function weeklySteps(H) {
  const out = [];
  for (let i = 1; i < H.length; i++) {
    const gap = H[i].t - H[i - 1].t;
    if (Math.abs(gap - WEEK) <= HOUR) out.push({ i, t: H[i].t, prev: H[i - 1].v, v: H[i].v });
  }
  return out;
}

// All metrics for one token as of asOfMs. Returns { ok: false, reason } when no holder data.
export function computeMetrics(holdersList, pricesList, asOfMs, th = THRESHOLDS) {
  const H = holderSeries(holdersList, asOfMs);
  const { P, outliers } = priceSeriesWithOutliers(pricesList, asOfMs, th);
  if (!H.length) return { ok: false, reason: 'no_holder_data', H, P };

  const last = H[H.length - 1];
  const Hnow = last.v;
  let pk = 0;
  for (let i = 1; i < H.length; i++) if (H[i].v > H[pk].v) pk = i;
  const Hpeak = H[pk].v, peakT = H[pk].t;
  const R = Hnow / Hpeak;
  const liveIdx = H.findIndex(p => p.v >= th.liveHolders);
  const weeksLive = H.filter(p => p.v >= th.liveHolders).length;

  // drawdown window: from the week the token first reached 100 holders (or the first price, if later)
  // to asOf. Holder points are weekly, so a token that crossed 100 holders mid week did so after the
  // weekly point before (when that point had fewer): the window starts the day after it, at most 6
  // days before the first point with 100 holders. Starting at that first weekly point left out up to 6
  // days of launch trading (review of 2026-12-14: OOB's launch high of 12 Nov 2025, $0.736, fell
  // before its first 100 holder point of 17 Nov).
  // The weekly point before is read from the raw list with its zeros kept: a zero point is missing for
  // every holder number, but it still shows the token had no 100 holders that Monday (review of
  // 2026-12-14: VERSE has 0 on 2025-06-09 and 4,111 on 06-16, and its launch high of 06-10 was left out).
  const firstLive = liveIdx >= 0 ? H[liveIdx].t : H[0].t;
  const prevT = liveIdx >= 0 ? lastPointBefore(holdersList, firstLive) : null;
  const winFrom = prevT != null ? Math.max(prevT + DAY, firstLive - WEEK + DAY) : firstLive;
  const W0 = P.length ? Math.max(winFrom, P[0].t) : winFrom;
  const win = P.filter(p => p.t >= W0 - HOUR && p.t <= asOfMs);
  let Ppeak = null, PpeakT = null;
  for (const p of win) if (Ppeak == null || p.v > Ppeak) { Ppeak = p.v; PpeakT = p.t; }
  const Pnow = priceAt(P, asOfMs, th);
  const PnowT = pointTimeAt(P, asOfMs, th.priceLookbackDays * DAY);
  const hasPrice = Ppeak > 0 && Pnow > 0;
  const Dd = hasPrice ? Math.max(0, 1 - Pnow / Ppeak) : null;
  const score = hasPrice ? scoreOf(R, Dd) : null;

  const PatPeak = priceAt(P, peakT, th);
  // a holder change between two dates: each end is the weekly point at that date or at most one week
  // before it (a single missing week is bridged, spec 5.7). When both ends fall on the same point, or
  // an end has no point that recent (a stale series), there is no data for that change: null.
  const hChange = (a, b) => {
    const ta = pointTimeAt(H, a, WEEK + HOUR), tb = pointTimeAt(H, b, WEEK + HOUR);
    if (ta == null || tb == null || ta === tb) return null;
    return ratio(valueAt(H, a), valueAt(H, b));
  };
  const h1w = hChange(asOfMs, asOfMs - WEEK);
  const h4w = hChange(asOfMs, asOfMs - 4 * WEEK);
  const p1w = ratio(Pnow, priceAt(P, asOfMs - WEEK, th));
  const p4w = ratio(Pnow, priceAt(P, asOfMs - 4 * WEEK, th));

  // form: the last 5 weekly holder changes, newest on the right
  let form = '';
  for (let k = 4; k >= 0; k--) {
    const c = hChange(asOfMs - k * WEEK, asOfMs - (k + 1) * WEEK);
    if (c == null) continue;
    form += c >= th.formStep ? 'W' : c <= -th.formStep ? 'L' : 'D';
  }

  // series for the chart: every weekly holder point with the daily price on that date
  const series = { t: H.map(p => dayOf(p.t)), h: H.map(p => p.v), p: H.map(p => priceAt(P, p.t, th)) };
  let priceBase = null;
  if (PatPeak > 0) priceBase = { at: dayOf(peakT), value: PatPeak, kind: 'holder_peak' };
  else {
    const k = series.p.findIndex(v => v > 0);
    if (k >= 0) priceBase = { at: series.t[k], value: series.p[k], kind: 'first_price' };
  }

  return {
    ok: true, H, P, outliers, liveIdx, weeksLive, pk,
    stale: last.t < asOfMs - HOUR, lastAt: dayOf(last.t),
    // the price now comes from an earlier day than the board date (allowed up to priceLookbackDays)
    priceStale: hasPrice && PnowT != null && PnowT < asOfMs - HOUR, priceNowAt: PnowT != null ? dayOf(PnowT) : null,
    holders: { now: Hnow, peak: Hpeak, peakAt: dayOf(peakT), retention: R, h1w, h4w, form },
    price: {
      now: Pnow, peak: Ppeak, peakAt: PpeakT != null ? dayOf(PpeakT) : null, drawdown: Dd, p1w, p4w,
      sinceHolderPeak: ratio(Pnow, PatPeak), atHolderPeak: PatPeak,
      firstAt: P.length ? dayOf(P[0].t) : null, windowStart: dayOf(W0),
    },
    hasPrice, score, series, priceBase,
  };
}

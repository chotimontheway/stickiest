// The fade: how holders and price move in the weeks after a token's holder peak, across the whole
// board. Pure functions over a sealed board file (no CoinGecko calls, nothing stored in the board),
// so anyone with the board JSON gets the same numbers.
//
// Who is in it: every eligible token (not too new, not small, peak not after a holder jump, with a
// price), except tokens whose holder peak is the first weekly point CoinGecko has (2024-10-07): their
// real peak may be earlier, so their weeks after the peak are unknown.
//
// For a token with its holder peak in week k and weekly points h, p:
//   holders index at week w after the peak = 100 x h[k + w] / holder peak
//   price index at week w after the peak   = 100 x p[k + w] / price in the holder peak week
// The price index needs a price in the peak week (series.priceBase.kind === 'holder_peak').
//
// Curves follow one fixed group of tokens (a cohort): for a horizon of H weeks, every token at least
// H weeks past its peak, so the line never jumps because tokens join or leave it. Medians and the
// middle half (25th to 75th percentile, linear interpolation) at each week.

export const FADE = { horizons: [13, 26, 52], checkpoints: [4, 13, 26, 52], minCohort: 20, minDivision: 10, divisionWeek: 26, minCompare: 10 };

const day = d => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');

// quantile with linear interpolation between order statistics (sorted ascending input)
export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
const r2 = v => (v == null ? null : Math.round(v * 100) / 100);

// why a token is not in the fade, or null when it is
export function fadeExclusion(t) {
  if (!t || !t.eligible) return 'not_eligible';
  const codes = new Set((t.flags || []).map(f => f.code));
  if (codes.has('peak_at_window_start')) return 'peak_at_data_start';
  const s = t.series;
  if (!s || !t.holders || !t.holders.peak || !t.holders.peakAt) return 'no_series';
  if (s.t.indexOf(t.holders.peakAt) < 0) return 'no_series';
  return null;
}

// One token's path after its holder peak: { mint, symbol, division, after, h: [index], p: [index] }.
// after: the number of weekly points after the peak (0 when the peak is the latest point).
export function fadePath(t) {
  if (fadeExclusion(t)) return null;
  const s = t.series, k = s.t.indexOf(t.holders.peakAt);
  const pb = s.priceBase && s.priceBase.kind === 'holder_peak' && s.priceBase.value > 0 ? s.priceBase.value : null;
  const h = [], p = [];
  for (let i = k; i < s.t.length; i++) {
    h.push(s.h[i] > 0 ? (100 * s.h[i]) / t.holders.peak : null);
    p.push(pb && s.p[i] > 0 ? (100 * s.p[i]) / pb : null);
  }
  // weeks counted by date, so a missing weekly point never shifts the later weeks
  const w0 = day(s.t[k]);
  const weeks = s.t.slice(k).map(d => Math.round((day(d) - w0) / (7 * 864e5)));
  const H = [], P = [];
  const last = weeks[weeks.length - 1];
  for (let w = 0; w <= last; w++) { H.push(null); P.push(null); }
  weeks.forEach((w, j) => { H[w] = h[j]; P[w] = p[j]; });
  return { mint: t.mint, symbol: t.symbol, name: t.name, division: t.division, after: last, h: H, p: P, priced: !!pb };
}

export function fadePaths(board) {
  return Object.values(board.tokens).map(fadePath).filter(Boolean);
}

function stats(values) {
  const v = values.filter(x => x != null && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, lo: null, med: null, hi: null };
  return { n: v.length, lo: r2(quantile(v, 0.25)), med: r2(quantile(v, 0.5)), hi: r2(quantile(v, 0.75)) };
}

// The curve for one horizon: the cohort of tokens at least H weeks past their peak.
export function fadeCurve(paths, H) {
  const cohort = paths.filter(x => x.after >= H);
  const weeks = [], holders = [], price = [];
  for (let w = 0; w <= H; w++) {
    weeks.push(w);
    holders.push(stats(cohort.map(x => x.h[w])));
    price.push(stats(cohort.filter(x => x.priced).map(x => x.p[w])));
  }
  return { horizon: H, n: cohort.length, nPriced: cohort.filter(x => x.priced).length, weeks, holders, price };
}

// Medians at fixed weeks after the peak, each over every token tracked at least that long.
export function fadeCheckpoints(paths, weeks = FADE.checkpoints) {
  return weeks.map(w => {
    const group = paths.filter(x => x.after >= w);
    return { week: w, holders: stats(group.map(x => x.h[w])), price: stats(group.filter(x => x.priced).map(x => x.p[w])) };
  });
}

// The same at one week, per division (only divisions with enough tokens get numbers).
export function fadeDivisions(paths, w = FADE.divisionWeek, divisions = ['Meme', 'AI', 'DeFi', 'Infrastructure', 'Gaming and NFT', 'Other']) {
  return divisions.map(d => {
    const group = paths.filter(x => x.division === d && x.after >= w);
    const enough = group.length >= FADE.minDivision;
    return { division: d, n: group.length, enough, holders: enough ? stats(group.map(x => x.h[w])) : null, price: enough ? stats(group.filter(x => x.priced).map(x => x.p[w])) : null };
  });
}

// Everything the fade page and the token pages need, from one board.
export function fadeData(board) {
  const paths = fadePaths(board);
  const curves = FADE.horizons.map(H => fadeCurve(paths, H)).filter(c => c.n >= FADE.minCohort);
  const excluded = {};
  for (const t of Object.values(board.tokens)) { const why = fadeExclusion(t); if (why) excluded[why] = (excluded[why] || 0) + 1; }
  const lead = curves.length ? curves[curves.length - 1] : null;
  return {
    week: board.week, asOf: board.asOf,
    population: paths.length, priced: paths.filter(x => x.priced).length, excluded,
    curves, checkpoints: fadeCheckpoints(paths), divisions: fadeDivisions(paths),
    lead: lead ? { horizon: lead.horizon, n: lead.n, nPriced: lead.nPriced, holders: lead.holders[lead.horizon], price: lead.price[lead.horizon] } : null,
  };
}

// One token against the field: its holders index now (its own weeks after the peak) next to every
// other token at the same number of weeks after theirs. null when the token is not in the fade.
export function fadeCompare(board, mint, paths = fadePaths(board)) {
  const me = paths.find(x => x.mint === mint);
  if (!me) return { inFade: false, reason: fadeExclusion(board.tokens[mint]) };
  const w = me.after;
  const mine = me.h[w];
  if (w === 0) return { inFade: true, week: 0, record: true };
  const others = paths.filter(x => x.mint !== mint && x.after >= w && x.h[w] != null);
  if (others.length < FADE.minCompare || mine == null) return { inFade: true, week: w, few: true, others: others.length };
  const vals = others.map(x => x.h[w]).sort((a, b) => a - b);
  const below = vals.filter(v => v < mine).length;
  const pOthers = others.filter(x => x.priced && x.p[w] != null).map(x => x.p[w]).sort((a, b) => a - b);
  return {
    inFade: true, week: w, holders: r2(mine), price: r2(me.p[w]), others: others.length,
    median: r2(quantile(vals, 0.5)), below, above: vals.filter(v => v > mine).length,
    priceMedian: pOthers.length >= FADE.minCompare ? r2(quantile(pOthers, 0.5)) : null, priceOthers: pOthers.length,
  };
}

// ---------- text ----------
const pc = v => (v == null || !isFinite(v) ? 'n/a' : (v < 100 && Math.round(v * 10) >= 1000 ? Math.floor(v * 10) / 10 : Math.round(v * 10) / 10).toFixed(1) + '%');
export const horizonWords = H => (H === 52 ? 'A year' : H === 26 ? 'Six months' : H === 13 ? 'Three months' : `${H} weeks`);

// "A year after their holder peak, the median token still had 86.3% of its peak holders, and its price
// was at 15.5% of the peak week's price." from fadeData().lead
export function fadeHeadline(lead) {
  if (!lead) return null;
  return `${horizonWords(lead.horizon)} after their holder peak, the median token still had ${pc(lead.holders.med)} of its peak holders, and its price was at ${pc(lead.price.med)} of the peak week's price.`;
}

export const FADE_REASON = {
  not_eligible: 'is not in The fade: only tokens that pass the data checks of the board are in it (not too new, at least 2,000 holders at the peak, peak not after a holder jump, with a price)',
  peak_at_data_start: 'is not in The fade: its holder peak is the first week CoinGecko has (7 Oct 2024), so its real peak may be earlier and its weeks after the peak are unknown',
  no_series: 'is not in The fade: its holder series has no weekly point at the peak',
};

// The token page's "Against the field" sentence from fadeCompare().
export function compareText(t, c) {
  if (!c) return '';
  if (!c.inFade) return `${t.symbol} ${FADE_REASON[c.reason] || FADE_REASON.not_eligible}.`;
  if (c.record) return `${t.symbol} is at a holder record this week, so there is no fade to compare yet.`;
  const w = `${c.week} week${c.week === 1 ? '' : 's'}`;
  if (c.few) return `${t.symbol} is ${w} past its holder peak. Only ${c.others} other token${c.others === 1 ? ' is' : 's are'} tracked that far past their own peak, too few to compare.`;
  let s = `${t.symbol} is ${w} past its holder peak and has ${pc(c.holders)} of it. At the same point after their own peaks, the ${c.others} other tokens tracked that long had a median of ${pc(c.median)}: ${c.below} kept less, ${c.above} kept more.`;
  if (c.price != null && c.priceMedian != null) s += ` Its price is at ${pc(c.price)} of its holder peak week's price; theirs had a median of ${pc(c.priceMedian)}.`;
  return s;
}

// Number formatting and the generated sentences (spec 5.5, 5.6 and 13). Every number comes from the
// board. Style: thousands separators; percents with 1 decimal under 10, whole numbers otherwise, but
// kept and price fall always with 1 decimal. The score is computed from kept and price fall to 4
// decimals (as the board stores them), so the product of the 1 decimal values shown can differ from
// the shown score in the last digit. No em or en dashes anywhere.
import { longDate } from './time.mjs';
import { smallDecimal } from '../public/js/format.js';

export const int = n => (n == null ? 'n/a' : Math.round(n).toLocaleString('en-US'));
// a fraction as a percent number text without the sign: 0.983 -> "98", 0.0606 -> "6.1"
// (a value just under 100% never rounds up to "100": 0.9951 -> "99.5")
export function pct(x) {
  if (x == null || !isFinite(x)) return 'n/a';
  const v = Math.abs(x * 100);
  if (v < 10) return (Math.round(v * 10) / 10).toFixed(1);
  if (v < 100 && Math.round(v) >= 100) return (Math.floor(v * 10) / 10).toFixed(1);
  return Math.round(v).toLocaleString('en-US');
}
export function pct1(x) {
  if (x == null || !isFinite(x)) return 'n/a';
  const v = x * 100;
  if (v < 100 && Math.round(v * 10) >= 1000) return (Math.floor(v * 10) / 10).toFixed(1);
  return (Math.round(v * 10) / 10).toFixed(1);
}
export const score1 = s => (s == null || !isFinite(s) ? 'n/a' : s.toFixed(1));
export const signedPct = x => (x == null || !isFinite(x) ? 'n/a' : `${x > 0 ? '+' : x < 0 ? '-' : ''}${pct(x)}%`);
// prices under $1 keep 2 significant digits as plain decimals, never exponent notation
export const usd = x => (x == null || !isFinite(x) ? 'n/a' : '$' + (x >= 1 ? x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : smallDecimal(x, 2)));
export const times = x => (Math.round(x * 100) / 100).toString();

// Plain sentence per token (spec 5.6)
export function tokenSentence(t) {
  const h = t.holders, p = t.price;
  const parts = [];
  const name = t.name || t.symbol;
  if (h.retention >= 1) {
    parts.push(`${name} has ${int(h.now)} holders, a new holder record this week.`);
  } else {
    parts.push(`${name} peaked at ${int(h.peak)} holders in the week of ${longDate(h.peakAt)}.`);
  }
  if (p && p.drawdown != null) {
    if (h.retention >= 1) parts.push(`Its price is ${pct1(p.drawdown)}% below its high in this window.`);
    else parts.push(`It has ${int(h.now)} now (${pct1(h.retention)}% kept) while its price is ${pct1(p.drawdown)}% below its high in this window.`);
  } else if (h.retention < 1) {
    parts.push(`It has ${int(h.now)} now (${pct1(h.retention)}% kept).`);
  }
  if (h.h4w != null) {
    if (Math.abs(h.h4w) < 0.0005) parts.push('Over the last 4 weeks the holder count held steady.');
    else if (h.h4w > 0) parts.push(`Over the last 4 weeks holders rose ${pct(h.h4w)}%.`);
    else parts.push(`Over the last 4 weeks holders fell ${pct(h.h4w)}%.`);
  }
  for (const f of t.flags || []) if (f.text) parts.push(f.text);
  return parts.join(' ');
}

// "its high since 12 Nov 2025": the window high in plain words (the window start is the day the
// price fall is measured from), for headlines a newcomer reads first (review of 2026-12-14)
export const highSince = t => (t.price && t.price.windowStart ? `its high since ${longDate(t.price.windowStart)}` : 'its high');

// Kept is measured from the all time holder peak, which often comes after the price high (on the
// 2026-W50 board, for 176 of 209 ranked tokens), so no headline claims that holders sat through a crash.
// When the holder peak came after the price high, the headline says so: the crowd that is still there
// mostly arrived after the crash (review of 2026-12-14: OOB, #1 with its holder peak a year after
// its price high, read as a crowd that sat through the crash).
const peakAfterHigh = t => !!(t.holders.peakAt && t.price.peakAt && t.holders.peakAt > t.price.peakAt);
const keptClause = t => (peakAfterHigh(t)
  ? `its crowd peaked after the price high and ${pct1(t.holders.retention)}% of that peak still holds`
  : `${pct1(t.holders.retention)}% of its holder peak still holding`);
export const headlineText = {
  new_leader: t => `${t.symbol} takes top spot: ${keptClause(t)}, price ${pct1(t.price.drawdown)}% below ${highSince(t)}.`,
  growth: t => `${t.symbol} grew its holders ${pct(t.holders.h4w)}% in 4 weeks while its price fell ${pct(t.price.p4w)}%.`,
  // the same number one as last week (the reconstructed previous board)
  leader: t => `${t.symbol} keeps the top spot: ${keptClause(t)}, price ${pct1(t.price.drawdown)}% below ${highSince(t)}.`,
  // two medians taken separately, so the sentence never pins them on one token
  median: (r, d) => `On the ranked table the median share kept is ${pct1(r)}% and the median price fall is ${pct1(d)}%.`,
};

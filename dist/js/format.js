// Formatting shared by the browser and the site builder (src/build.mjs). No DOM, no Node imports.
// Rules (spec 5.6): thousands separators; percents with 1 decimal under 10, whole numbers otherwise;
// retention always with 1 decimal; a share just under 100% never shows as "100".

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);

export const int = n => (n == null || !isFinite(n) ? 'n/a' : Math.round(n).toLocaleString('en-US'));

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
// a signed change: +6.1%, -33%, or "0.0%" when it rounds to nothing
export function signedPct(x) {
  if (x == null || !isFinite(x)) return 'n/a';
  const body = pct(x);
  if (+body === 0) return '0.0%';
  return `${x > 0 ? '+' : '-'}${body}%`;
}
// negative numbers keep the plain ASCII hyphen: the typographic minus sign (U+2212) renders as wide
// as an en dash, which the house style rules out (review of 2026-12-14)
export const minus = s => String(s);

// a number under 1 as plain decimals with `sig` significant digits, never in exponent notation:
// 0.000000000593 stays "0.000000000593" (Number#toString would give "5.93e-10")
export function smallDecimal(x, sig = 3) {
  if (!(x > 0)) return '0';
  const d = Math.min(100, Math.max(0, sig - 1 - Math.floor(Math.log10(x))));
  const s = x.toFixed(d);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}
export function usd(x) {
  if (x == null || !isFinite(x)) return 'n/a';
  if (x >= 1000) return '$' + x.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (x >= 1) return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return '$' + smallDecimal(x, 3);
}
export function compactUsd(x) {
  if (x == null || !isFinite(x)) return 'n/a';
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(x >= 1e10 ? 0 : 1) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(x >= 1e7 ? 0 : 1) + 'M';
  if (x >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'K';
  return '$' + Math.round(x);
}
export function compactInt(n) {
  if (n == null || !isFinite(n)) return 'n/a';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
  if (n >= 1e4) return Math.round(n / 1e3) + 'K';
  return int(n);
}

const dayMs = s => Date.parse(String(s).slice(0, 10) + 'T00:00:00Z');
// "20 Jan 2025"
export function longDate(s) {
  const t = dayMs(s);
  if (!isFinite(t)) return String(s || '');
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
// "Jan 2025"
export function monthYear(s) {
  const d = new Date(dayMs(s));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
// "20 Jan"
export function dayMonth(s) {
  const d = new Date(dayMs(s));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
// "Week 50, 2026"
export function weekTitle(week) {
  const m = /^(\d{4})-W(\d{2})$/.exec(week || '');
  return m ? `Week ${+m[2]}, ${m[1]}` : String(week || '');
}
// "Mon 7 Dec 2026, 00:00 UTC"
export function asOfText(iso) {
  const d = new Date(iso);
  if (!isFinite(d)) return String(iso || '');
  const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

// The tagline. Kept counts from the holder peak, which for most ranked tokens came after the price
// high, so it asks how much of the crowd is still here, not who sat through the crash.
export const TAGLINE = 'The price crashed. How much of the crowd is still here?';

// Display labels for tokens whose symbol is not unique: "GORK (Gork)" next to "GORK (New XAI gork)".
// rows: board tokens { mint, symbol, name } or compact rows { m, s, n }. Returns Map mint -> label.
export function symbolLabels(rows) {
  const list = (rows || []).map(r => ({ m: r.mint || r.m, s: r.symbol != null ? r.symbol : r.s, n: r.name != null ? r.name : r.n }));
  const count = new Map();
  for (const r of list) count.set(String(r.s).toUpperCase(), (count.get(String(r.s).toUpperCase()) || 0) + 1);
  const out = new Map();
  for (const r of list) out.set(r.m, count.get(String(r.s).toUpperCase()) > 1 && r.n && r.n !== r.s ? `${r.s} (${r.n})` : String(r.s));
  return out;
}

export const DIVISIONS = ['Meme', 'AI', 'DeFi', 'Infrastructure', 'Gaming and NFT', 'Other'];
export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const REASONS = {
  peak_after_spike: { title: 'Flagged: peak after jump', short: 'Peak after jump' },
  too_new: { title: 'Not ranked yet: too new', short: 'Too new' },
  small: { title: 'Not ranked: fewer than 2,000 holders at the peak', short: 'Small' },
  no_price: { title: 'Not ranked: no price in the window', short: 'No price' },
  small_drawdown: { title: 'Not on the Stickiest ranking: price did not halve (still on the other tabs)', short: 'Price did not halve' },
  fetch_failed: { title: 'Not ranked: data could not be fetched', short: 'Fetch failed' },
  no_holder_data: { title: 'Not ranked: no holder history', short: 'No holder data' },
};

export const FLAG_LABEL = {
  spike: 'spike', peak_after_spike: 'peak after jump', sudden_drop: 'sudden drop', peak_at_window_start: 'kept at most',
  price_short: 'short price history', stale: 'stale', no_price: 'no price', launch_peak: 'launch peak', too_new: 'too new',
  small: 'small', price_outlier: 'price outlier', price_stale: 'older price', step: 'one week step', history_cut: 'data from Oct 2024',
  price_before_holders: 'earlier prices cut', other_chains: 'Solana holders only',
};
// the label of a holder jump that keeps a token off Growing while falling (not a flag: under the 2x
// spike rule, but +50% or more in one week)
export const JUMP_LABEL = 'holder jump';
// flags that explain a not ranked token are shown in the reason line, not as row marks
export const ROW_FLAGS = ['spike', 'sudden_drop', 'peak_at_window_start', 'history_cut', 'price_before_holders', 'stale', 'price_stale', 'launch_peak', 'price_short', 'price_outlier', 'other_chains', 'step'];

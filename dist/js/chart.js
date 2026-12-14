// The indexed holders and price chart, hand written SVG (spec 12.5). One y axis only.
// chartModel() and chartSVG() are pure and run in Node (the site builder prerenders every chart) and
// in the browser; mountChart() adds the crosshair, the tooltip and keyboard reading in the browser.
//
// Two modes:
//   peak    each line as a percent of its own peak in the board window: holders 100 = the holder peak,
//           price 100 = the highest daily price in the window. The holders line ends at the share
//           of holders kept and the price line ends at 100 minus the price fall, so the gap between
//           the two ends is exactly what the score multiplies. The weekly price samples rarely fall on
//           the day of the daily high, so that day is drawn as one extra price point between its two
//           weeks (model.extra): the price line touches 100 where the high was, as the axis says.
//   window  both lines indexed to one week (100 = that week), for the 4 week growth story.
import { esc, int, usd, pct, pct1, longDate, monthYear, dayMonth, signedPct, minus, MONTHS } from './format.js';

// "7 Dec 26"
const shortDate = s => { const d = new Date(Date.parse(String(s).slice(0, 10) + 'T00:00:00Z')); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; };

export const COLORS = { holders: 'var(--s-holders)', price: 'var(--s-price)' };

// t, h, p: weekly dates, holders, price at those dates (raw). Zeros in h count as missing (spec 5.7).
export function chartModel(token, { mode = 'peak', from = null } = {}) {
  const s = token.series || { t: [], h: [], p: [] };
  let t = s.t.slice(), h = s.h.map(v => (v > 0 ? v : null)), p = s.p.map(v => (v > 0 ? v : null));
  // lead: 1 when the chart starts on the weekly point before the window (to reach the price high)
  let start = 0, lead = 0;
  if (mode === 'window') start = Math.max(0, t.length - 1 - (from == null ? 4 : from));
  else {
    // start the chart at the board window: the first week with at least 100 holders, or the weekly
    // point before it when the price high falls in the days between the two (the window starts the
    // day after the last weekly point under 100 holders), so the price line can touch its 100
    const i = h.findIndex(v => v != null && v >= 100);
    start = i > 0 ? i : 0;
    const pk = token.price && token.price.peakAt ? String(token.price.peakAt).slice(0, 10) : null;
    if (start > 0 && pk && pk < String(t[start]).slice(0, 10)) { start -= 1; lead = 1; }
  }
  t = t.slice(start); h = h.slice(start); p = p.slice(start);
  const n = t.length;
  let hBase, pBase, hBaseAt, pBaseAt, peakIdx = -1;
  if (mode === 'window') {
    hBase = h[0]; pBase = p[0]; hBaseAt = pBaseAt = t[0];
  } else {
    hBase = token.holders && token.holders.peak ? token.holders.peak : Math.max(...h.filter(v => v != null));
    hBaseAt = token.holders ? token.holders.peakAt : null;
    peakIdx = t.indexOf(hBaseAt);
    if (peakIdx < 0) { peakIdx = h.indexOf(hBase); }
    pBase = token.price && token.price.peak ? token.price.peak : Math.max(...p.filter(v => v != null), 0) || null;
    pBaseAt = token.price ? token.price.peakAt : null;
  }
  const hi = h.map(v => (v != null && hBase ? (100 * v) / hBase : null));
  const pi = p.map(v => (v != null && pBase ? (100 * v) / pBase : null));
  // the daily price high as an extra point at its own date, between weekly points k and k+1
  let extra = null;
  if (mode !== 'window' && pBase && pBaseAt && n > 1) {
    const day = d => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
    const pk = day(pBaseAt);
    let k = -1;
    for (let i = 0; i < n; i++) if (day(t[i]) <= pk) k = i;
    if (k >= 0 && k < n - 1 && day(t[k]) !== pk) extra = { after: k, frac: (pk - day(t[k])) / (day(t[k + 1]) - day(t[k])), t: pBaseAt, p: pBase, pi: 100 };
  }
  return { mode, t, h, p, hi, pi, n, lead, hBase, pBase, hBaseAt, pBaseAt, peakIdx, extra, symbol: token.symbol, name: token.name };
}

// The vertices of a line as [x, value] (null over a gap). The price line also passes through the
// extra daily high point (X takes a fractional index: the point sits at its date between two weeks).
export function vertices(m, key, X) {
  const vals = key === 'price' ? m.pi : m.hi;
  const out = [];
  for (let i = 0; i < m.n; i++) {
    out.push(vals[i] == null ? null : [X(i), vals[i]]);
    if (key === 'price' && m.extra && m.extra.after === i) out.push([X(i + m.extra.frac), m.extra.pi]);
  }
  return out;
}
function pathOf(verts, Y) {
  let d = '', pen = false;
  for (const v of verts) {
    if (!v) { pen = false; continue; }
    d += (pen ? 'L' : 'M') + v[0].toFixed(1) + ' ' + Y(v[1]).toFixed(1);
    pen = true;
  }
  return d;
}

const lastIdx = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return i; return -1; };
const count = arr => arr.reduce((a, v) => a + (v != null ? 1 : 0), 0);
// at least two holder points inside the window (the lead point before it does not count)
export const drawable = m => count(m.hi) - (m.lead || 0) >= 2;

function niceTicks(max) {
  if (max <= 108) return { yMax: 110, ticks: [0, 25, 50, 75, 100] };
  const top = Math.max(110, max);
  const step = top <= 160 ? 25 : top <= 320 ? 50 : top <= 700 ? 100 : top <= 1400 ? 200 : 500;
  const yMax = Math.ceil(top / step) * step;
  const ticks = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) ticks.push(v);
  return { yMax, ticks };
}

// X ticks on calendar steps (review of 2026-12-14: evenly spaced indexes gave uneven gaps such as
// 2 weeks, 2 weeks, 1 week). Short series (under 120 days): every 1, 2, 4 or 8 weeks counted back from
// the last point. Longer ones: the first weekly point of every 1, 2, 3, 6 or 12th month (Jan, Apr,
// Jul, Oct for 3). The step is the smallest that keeps the labels at most `want` and 70 px apart.
export function xTickIdx(m, plotW) {
  const want = Math.max(2, Math.min(6, Math.floor(plotW / 110)));
  if (m.n <= 1) return [0];
  const day = d => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
  const span = (day(m.t[m.n - 1]) - day(m.t[0])) / 864e5;
  const px = plotW / Math.max(1, m.n - 1);
  const spaced = idx => idx.every((v, k) => k === 0 || (v - idx[k - 1]) * px >= 70);
  if (span < 120) {
    for (const s of [1, 2, 4, 8, 16]) {
      const idx = [];
      for (let i = m.n - 1; i >= 0; i -= s) idx.unshift(i);
      if (idx.length <= want && spaced(idx)) return idx;
    }
    return [m.n - 1];
  }
  for (const s of [1, 2, 3, 6, 12, 24]) {
    const idx = [];
    let prev = null;
    for (let i = 0; i < m.n; i++) {
      const d = new Date(day(m.t[i]));
      const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
      // the first weekly point of a month (the series' first point counts only if it is in the month's first week)
      if (key !== prev && key % s === 0 && (i > 0 || d.getUTCDate() <= 7)) idx.push(i);
      prev = key;
    }
    // a lone tick gets the series' first point beside it when that point is in a month of the step
    // (20 Jan 2025 reads "Jan 2025" next to "Jan 2026" on a phone)
    if (idx.length === 1 && idx[0] !== 0) { const d = new Date(day(m.t[0])); if ((d.getUTCFullYear() * 12 + d.getUTCMonth()) % s === 0) idx.unshift(0); }
    if (idx.length && idx.length <= want && spaced(idx)) return idx;
  }
  return [0];
}


// the region between the two lines, where both exist
function gapPath(m, X, Y) {
  const idx = [];
  for (let i = 0; i < m.n; i++) if (m.hi[i] != null && m.pi[i] != null) idx.push(i);
  if (idx.length < 2) return '';
  // only the longest run without gaps
  let best = [], run = [];
  for (const i of idx) { if (run.length && i !== run[run.length - 1] + 1) { if (run.length > best.length) best = run; run = []; } run.push(i); }
  if (run.length > best.length) best = run;
  if (best.length < 2) return '';
  const top = best.map(i => `${X(i).toFixed(1)} ${Y(m.hi[i]).toFixed(1)}`);
  const low = [];
  for (const i of best) {
    low.push(`${X(i).toFixed(1)} ${Y(m.pi[i]).toFixed(1)}`);
    if (m.extra && m.extra.after === i && best.includes(i + 1)) low.push(`${X(i + m.extra.frac).toFixed(1)} ${Y(m.extra.pi).toFixed(1)}`);
  }
  return 'M' + top.join('L') + 'L' + low.reverse().join('L') + 'Z';
}

export const xLabel = (m, i) => {
  const span = m.n > 1 ? (Date.parse(m.t[m.n - 1]) - Date.parse(m.t[0])) / 864e5 : 0;
  return span < 120 ? dayMonth(m.t[i]) : monthYear(m.t[i]);
};

// Layout for a given width. End labels sit right of the plot when there is room and they do not
// collide; otherwise they move into the legend (spec 7, mobile).
export function chartLayout(m, { width = 720, height = 320, compact = false, endLabels = true } = {}) {
  const roomy = endLabels && !compact && width >= 520;
  const margin = compact ? { l: 6, r: 6, t: 8, b: 8 } : { l: 40, r: roomy ? 128 : 14, t: 40, b: 30 };
  const plotW = Math.max(40, width - margin.l - margin.r), plotH = Math.max(40, height - margin.t - margin.b);
  const maxV = Math.max(...m.hi.filter(v => v != null), ...m.pi.filter(v => v != null), 100);
  const { yMax, ticks } = niceTicks(maxV);
  const X = i => margin.l + (m.n <= 1 ? plotW / 2 : (i * plotW) / (m.n - 1));
  const Y = v => margin.t + plotH - (v / yMax) * plotH;
  return { width, height, margin, plotW, plotH, yMax, ticks, X, Y, roomy, compact };
}

// Where the holder peak label goes: right of the dot when the dot is in the left 60% of the plot,
// otherwise left of it, but always inside the chart. The width is estimated (12 px semibold, about
// 7.2 px a character, a little more than Inter needs), so a phone never cuts the label off. When the
// full label fits on neither side, the date is dropped, and the label is moved inside if still needed.
export function peakLabelSpot(x, L, full, short) {
  const { margin, plotW } = L;
  const lo = 2, hi = margin.l + plotW + (L.roomy ? 0 : margin.r) - 2;
  const est = s => s.length * 7.2;
  const fitsR = w => x + 8 + w <= hi, fitsL = w => x - 8 - w >= lo;
  const preferRight = x < margin.l + plotW * 0.6;
  for (const label of [full, short]) {
    const w = est(label);
    if (preferRight && fitsR(w)) return { label, x: x + 8, anchor: 'start' };
    if (fitsL(w)) return { label, x: x - 8, anchor: 'end' };
    if (fitsR(w)) return { label, x: x + 8, anchor: 'start' };
  }
  const w = est(short);
  return { label: short, x: Math.max(lo, Math.min(x + 8, hi - w)), anchor: 'start' };
}

function endInfo(m, L) {
  const ih = lastIdx(m.hi), ip = lastIdx(m.pi);
  const out = [];
  if (ih >= 0) out.push({ key: 'holders', i: ih, y: L.Y(m.hi[ih]), idx: m.hi[ih], raw: int(m.h[ih]) + ' holders' });
  if (ip >= 0) out.push({ key: 'price', i: ip, y: L.Y(m.pi[ip]), idx: m.pi[ip], raw: usd(m.p[ip]) });
  // spread labels so the two blocks never overlap (each block is about 30 px tall)
  if (out.length === 2) {
    const [a, b] = out[0].y <= out[1].y ? [out[0], out[1]] : [out[1], out[0]];
    a.ly = a.y; b.ly = b.y;
    const gap = 34;
    if (b.ly - a.ly < gap) { const mid = (a.y + b.y) / 2; a.ly = mid - gap / 2; b.ly = mid + gap / 2; }
    const top = L.margin.t + 8, bottom = L.margin.t + L.plotH;
    if (a.ly < top) { b.ly += top - a.ly; a.ly = top; }
    if (b.ly > bottom) { a.ly -= b.ly - bottom; b.ly = bottom; }
  } else if (out.length === 1) out[0].ly = out[0].y;
  return out;
}

// An index value as text. In peak mode (a percent of peak, the same quantity as kept) always 1 decimal,
// like the Kept tile: 84.9, not 85. In window mode whole numbers from 10 up. Either way a value under
// 100 never rounds up to "100" (99.96 reads 99.9).
export function idxText(v, m = null) {
  if (v == null || !isFinite(v)) return 'n/a';
  const one = (!m || m.mode !== 'window') || v < 10;
  if (one) return v < 100 && Math.round(v * 10) >= 1000 ? (Math.floor(v * 10) / 10).toFixed(1) : v.toFixed(1);
  return v < 100 && Math.round(v) >= 100 ? (Math.floor(v * 10) / 10).toFixed(1) : Math.round(v).toLocaleString('en-US');
}
// an index value with its unit, so it never reads as a price: "0.6% of peak" or "index 104"
export const idxLabel = (m, v, short = false) => (v == null ? 'n/a' : m.mode === 'window' ? `index ${idxText(v, m)}` : `${idxText(v, m)}%${short ? '' : ' of peak'}`);

// a line's screen y at any x inside the plot (linear between its vertices), or null over a gap
function yAtX(vs, L, x) {
  for (let k = 0; k < vs.length - 1; k++) {
    const a = vs[k], b = vs[k + 1];
    if (!a || !b || x < a[0] || x > b[0]) continue;
    const f = b[0] === a[0] ? 0 : (x - a[0]) / (b[0] - a[0]);
    return L.Y(a[1] + (b[1] - a[1]) * f);
  }
  const last = vs[vs.length - 1];
  if (last && Math.abs(x - last[0]) < 0.5) return L.Y(last[1]);
  return null;
}
// Where the two line gap label fits: the whole text box (both lines, measured across its width)
// must sit between the two lines with a little room, so neither line runs through the text.
// Tries every weekly point with three anchors and keeps the roomiest spot; null when nothing fits.
export function gapLabelSpot(m, L, lines) {
  const { margin, plotW, X } = L;
  const textW = Math.max(...lines.filter(Boolean).map(s => String(s).length * 7.4)) + 8;
  const above = 18, below = lines[1] ? 24 : 6, pad = 4;
  const vh = vertices(m, 'holders', X), vp = vertices(m, 'price', X);
  let best = null;
  for (let i = Math.floor(m.n * 0.25); i < m.n; i++) {
    if (m.hi[i] == null || m.pi[i] == null) continue;
    for (const anchor of ['start', 'middle', 'end']) {
      const x = X(i) + (anchor === 'start' ? 8 : anchor === 'end' ? -8 : 0);
      const x0 = anchor === 'start' ? x : anchor === 'end' ? x - textW : x - textW / 2, x1 = x0 + textW;
      if (x0 < margin.l + 2 || x1 > margin.l + plotW - 2) continue;
      let lo = -Infinity, hi = Infinity, ok = true, upper = null;
      for (let k = 0; k <= 8 && ok; k++) {
        const xs = x0 + (textW * k) / 8;
        const a = yAtX(vh, L, xs), b = yAtX(vp, L, xs);
        if (a == null || b == null) { ok = false; break; }
        lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        // the lines must not cross under the label
        const u = a < b ? 'h' : 'p';
        if (upper == null) upper = u; else if (u !== upper) ok = false;
      }
      if (!ok) continue;
      const room = hi - lo - (above + below + 2 * pad);
      if (room >= 0 && (!best || room > best.room)) best = { x, anchor, y: lo + pad + above + room / 2, room };
    }
  }
  return best;
}

// about 6.4 px a character for the 12 px semibold axis title (a safe upper estimate)
export const AXIS_CHAR = 6.4;

// The SVG markup. opts.gap: shade the space between the lines and label it with opts.gapLines.
export function chartSVG(m, opts = {}) {
  const L = chartLayout(m, opts);
  const { width, height, margin, plotW, plotH, ticks, X, Y } = L;
  const id = opts.id || 'c';
  const title = opts.title || `${m.symbol}: holders and price as a percent of their peak`;
  const parts = [];
  parts.push(`<svg class="chart-svg${opts.animate ? ' draw' : ''}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="${id}-t" xmlns="http://www.w3.org/2000/svg">`);
  parts.push(`<title id="${id}-t">${esc(title)}</title>`);
  parts.push(`<defs><clipPath id="${id}-clip"><rect x="${margin.l - 6}" y="${margin.t - 6}" width="${plotW + 12}" height="${plotH + 12}"/></clipPath></defs>`);
  if (!L.compact) {
    // grid and y ticks
    for (const v of ticks) {
      const y = Y(v).toFixed(1);
      parts.push(`<line class="grid${v === 100 ? ' grid-ref' : ''}" x1="${margin.l}" x2="${margin.l + plotW}" y1="${y}" y2="${y}"/>`);
      parts.push(`<text class="tick${v === 100 ? ' tick-ref' : ''}" x="${margin.l - 8}" y="${y}" dy="0.32em" text-anchor="end">${v}</text>`);
    }
    // x ticks
    for (const i of xTickIdx(m, plotW)) {
      const x = X(i);
      // clamped at the plot edges: a label near either end is anchored inward so it is never cut
      const anchor = x - margin.l < 30 ? 'start' : margin.l + plotW - x < 30 ? 'end' : 'middle';
      parts.push(`<text class="tick" x="${x.toFixed(1)}" y="${margin.t + plotH + 20}" text-anchor="${anchor}">${esc(xLabel(m, i))}</text>`);
    }
    // the unit line in its long form where it fits, else its short form, so on a phone it never runs
    // past the card (review of 2026-12-14: 320 px)
    const room = width - (margin.l - 32) - 4;
    const long = opts.axisTitle || (m.mode === 'window' ? `Index, ${longDate(m.t[0])} = 100` : 'Percent of peak (each line: its own high = 100)');
    const short = opts.axisTitle ? opts.axisTitleShort : m.mode === 'window' ? null : 'Percent of each line\'s own peak';
    const unit = long.length * AXIS_CHAR > room && short ? short : long;
    parts.push(`<text class="axis-title" x="${margin.l - 32}" y="14">${esc(unit)}</text>`);
  } else {
    parts.push(`<line class="grid grid-ref" x1="${margin.l}" x2="${margin.l + plotW}" y1="${Y(100).toFixed(1)}" y2="${Y(100).toFixed(1)}"/>`);
  }
  parts.push(`<g clip-path="url(#${id}-clip)">`);
  if (opts.gap) {
    const g = gapPath(m, X, Y);
    if (g) parts.push(`<path class="gap-fill" d="${g}"/>`);
  }
  const ph = pathOf(vertices(m, 'price', X), Y), hh = pathOf(vertices(m, 'holders', X), Y);
  if (ph) parts.push(`<path class="line line-price" d="${ph}" pathLength="1"/>`);
  if (hh) parts.push(`<path class="line line-holders" d="${hh}" pathLength="1"/>`);
  parts.push('</g>');

  // gap label: inside the widest part of the gap in the right half
  if (opts.gap && opts.gapLines && !L.compact) {
    const g = gapLabelSpot(m, L, opts.gapLines);
    if (g) {
      parts.push(`<text class="gap-label" x="${g.x.toFixed(1)}" y="${(g.y - 4).toFixed(1)}" text-anchor="${g.anchor}">${esc(opts.gapLines[0])}</text>`);
      if (opts.gapLines[1]) parts.push(`<text class="gap-label gap-label-2" x="${g.x.toFixed(1)}" y="${(g.y + 16).toFixed(1)}" text-anchor="${g.anchor}">${esc(opts.gapLines[1])}</text>`);
    }
  }

  // holder peak marker (peak mode)
  if (m.mode === 'peak' && m.peakIdx >= 0 && m.hi[m.peakIdx] != null && !L.compact && m.peakIdx < m.n - 1) {
    const x = X(m.peakIdx), y = Y(m.hi[m.peakIdx]);
    parts.push(`<circle class="dot dot-holders" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"/>`);
    const p = peakLabelSpot(x, L, `Holder peak ${int(m.hBase)}, ${longDate(m.hBaseAt)}`, `Holder peak ${int(m.hBase)}`);
    parts.push(`<text class="mark-label" x="${p.x.toFixed(1)}" y="${(y - 9).toFixed(1)}" text-anchor="${p.anchor}">${esc(p.label)}</text>`);
  }

  // the daily price high (the price line's 100), when it falls between two weekly points
  if (m.extra && !L.compact) parts.push(`<circle class="dot dot-price dot-peak" cx="${X(m.extra.after + m.extra.frac).toFixed(1)}" cy="${Y(m.extra.pi).toFixed(1)}" r="3"/>`);

  // end dots and labels
  const ends = endInfo(m, L);
  for (const e of ends) {
    parts.push(`<circle class="dot dot-${e.key}" cx="${X(e.i).toFixed(1)}" cy="${e.y.toFixed(1)}" r="4"/>`);
    if (L.roomy) {
      const x = X(e.i) + 12;
      const name = e.key === 'holders' ? 'Holders' : 'Price';
      parts.push(`<text class="end-label" x="${x.toFixed(1)}" y="${(e.ly - 3).toFixed(1)}"><tspan class="end-key">${name}</tspan> ${esc(idxLabel(m, e.idx, true))}</text>`);
      parts.push(`<text class="end-raw" x="${x.toFixed(1)}" y="${(e.ly + 12).toFixed(1)}">${esc(e.raw)}</text>`);
    }
  }
  // crosshair layer (hidden until the pointer or keyboard uses it)
  if (!L.compact) {
    parts.push(`<line class="xhair" x1="0" x2="0" y1="${margin.t}" y2="${margin.t + plotH}" visibility="hidden"/>`);
    parts.push(`<circle class="xdot xdot-holders" r="4" visibility="hidden"/><circle class="xdot xdot-price" r="4" visibility="hidden"/>`);
    parts.push(`<rect class="hit" x="${margin.l}" y="${margin.t}" width="${plotW}" height="${plotH}" fill="transparent"/>`);
  }
  parts.push('</svg>');
  return { svg: parts.join(''), layout: L, ends };
}

// Legend: line keys. When end labels are not drawn, the legend carries the end values.
export function legendHTML(m, { withValues = false } = {}) {
  const ih = lastIdx(m.hi), ip = lastIdx(m.pi);
  const item = (key, name, v, raw) => `<span class="lg-item"><span class="lg-key lg-${key}" aria-hidden="true"></span>${esc(name)}${withValues && v != null ? ` <b>${esc(idxLabel(m, v))}</b> <span class="lg-raw">(${esc(raw)})</span>` : ''}</span>`;
  const out = [item('holders', 'Holders', ih >= 0 ? m.hi[ih] : null, ih >= 0 ? int(m.h[ih]) : '')];
  if (count(m.pi)) out.push(item('price', 'Price', ip >= 0 ? m.pi[ip] : null, ip >= 0 ? usd(m.p[ip]) : ''));
  return out.join('');
}

// Every point as a table (the chart's table view).
export function chartTableHTML(m) {
  // the date twice: in full, and short ("7 Dec 26") for a phone, where the full one wrapped
  const dateCell = d => `<span class="d-long">${esc(longDate(d))}</span><span class="d-short">${esc(shortDate(d))}</span>`;
  const rows = m.t.map((d, i) => `<tr><td>${dateCell(d)}</td><td>${m.h[i] != null ? int(m.h[i]) : 'n/a'}</td><td>${idxText(m.hi[i], m)}</td><td>${m.p[i] != null ? esc(usd(m.p[i])) : 'n/a'}</td><td>${idxText(m.pi[i], m)}</td></tr>`);
  // the daily price high between two weekly points gets its own row, in date order
  if (m.extra) rows.splice(m.extra.after + 1, 0, `<tr class="row-peak"><td>${dateCell(m.extra.t)} (daily high)</td><td>n/a</td><td>n/a</td><td>${esc(usd(m.extra.p))}</td><td>${idxText(m.extra.pi, m)}</td></tr>`);
  rows.reverse();
  const idxName = m.mode === 'window' ? 'index' : '% of peak';
  const note = m.n > 8 ? `<p class="table-note">All ${int(m.n)} weekly points, newest first. Scroll inside the table for the older weeks.</p>` : '';
  return note + `<table class="data-table num"><thead><tr><th scope="col">Week of</th><th scope="col">Holders</th><th scope="col">Holders, ${idxName}</th><th scope="col">Price (USD)</th><th scope="col">Price, ${idxName}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// ---------- browser only ----------
export function mountChart(root, m, opts = {}) {
  const plot = root.querySelector('.chart-plot');
  const legend = root.querySelector('.chart-legend');
  const tip = root.querySelector('.chart-tip');
  if (!plot) return;
  let L = null, cur = -1, firstDraw = !!opts.animate;
  function render() {
    const w = Math.round(plot.clientWidth) || opts.width || 720;
    const narrow = w < 520;
    const h = opts.heightFor ? opts.heightFor(w) : (narrow ? 220 : 320);
    const r = chartSVG(m, { ...opts, width: w, height: h, animate: firstDraw });
    firstDraw = false;
    plot.innerHTML = r.svg;
    L = r.layout;
    if (legend) legend.innerHTML = legendHTML(m, { withValues: !L.roomy });
    plot.classList.remove('is-stale');
    if (cur >= 0) show(cur);
  }
  function show(i) {
    const svg = plot.querySelector('svg');
    if (!svg || !L || i < 0 || i >= m.n) return;
    cur = i;
    const x = L.X(i);
    const xl = svg.querySelector('.xhair');
    xl.setAttribute('x1', x); xl.setAttribute('x2', x); xl.setAttribute('visibility', 'visible');
    for (const key of ['holders', 'price']) {
      const v = key === 'holders' ? m.hi[i] : m.pi[i];
      const dot = svg.querySelector('.xdot-' + key);
      if (v == null) { dot.setAttribute('visibility', 'hidden'); continue; }
      dot.setAttribute('cx', x); dot.setAttribute('cy', L.Y(v)); dot.setAttribute('visibility', 'visible');
    }
    if (!tip) return;
    tip.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tip-head';
    head.textContent = 'Week of ' + longDate(m.t[i]);
    tip.append(head);
    const row = (key, value, label) => {
      const r = document.createElement('div');
      r.className = 'tip-row';
      const k = document.createElement('span'); k.className = 'lg-key lg-' + key; k.setAttribute('aria-hidden', 'true');
      const b = document.createElement('b'); b.textContent = value;
      const s = document.createElement('span'); s.className = 'tip-sub'; s.textContent = label;
      r.append(k, b, s);
      tip.append(r);
    };
    row('holders', m.h[i] != null ? int(m.h[i]) : 'n/a', m.hi[i] != null ? `holders, ${idxLabel(m, m.hi[i])}` : 'holders');
    if (count(m.pi)) row('price', m.p[i] != null ? usd(m.p[i]) : 'n/a', m.pi[i] != null ? `price, ${idxLabel(m, m.pi[i])}` : 'no price that week');
    tip.hidden = false;
    const box = plot.getBoundingClientRect();
    const tw = tip.offsetWidth;
    let left = x + 14;
    if (left + tw > box.width - 4) left = x - tw - 14;
    tip.style.left = (plot.offsetLeft + Math.max(0, left)) + 'px';
    tip.style.top = (plot.offsetTop + L.margin.t + 4) + 'px';
    if (opts.onShow) opts.onShow(i);
  }
  function hide() {
    cur = -1;
    const svg = plot.querySelector('svg');
    if (svg) svg.querySelectorAll('.xhair,.xdot').forEach(n => n.setAttribute('visibility', 'hidden'));
    if (tip) tip.hidden = true;
  }
  const nearest = clientX => {
    const box = plot.getBoundingClientRect();
    const x = clientX - box.left;
    const f = (x - L.margin.l) / L.plotW;
    return Math.max(0, Math.min(m.n - 1, Math.round(f * (m.n - 1))));
  };
  plot.addEventListener('pointermove', e => { if (L) show(nearest(e.clientX)); });
  plot.addEventListener('pointerdown', e => { if (L) show(nearest(e.clientX)); });
  plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  plot.tabIndex = 0;
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', (opts.title || `${m.symbol} chart`) + '. Use the left and right arrow keys to read each week.');
  plot.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      show(cur < 0 ? (step > 0 ? 0 : m.n - 1) : Math.max(0, Math.min(m.n - 1, cur + step)));
    } else if (e.key === 'Home') { e.preventDefault(); show(0); } else if (e.key === 'End') { e.preventDefault(); show(m.n - 1); } else if (e.key === 'Escape') hide();
  });
  plot.addEventListener('focus', () => { if (cur < 0) show(m.n - 1); });
  plot.addEventListener('blur', hide);
  let rw = plot.clientWidth;
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { const w = plot.clientWidth; if (Math.abs(w - rw) > 2) { rw = w; render(); } }).observe(plot);
  }
  render();
  return { render, show, hide };
}

export { pct, pct1, signedPct, minus };

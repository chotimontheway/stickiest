// A small multi line chart for the Head to head and The fade pages, hand written SVG like chart.js.
// One y axis only (an index where 100 is each line's own base), solid hairline grid, 2 px lines,
// end dots with a surface ring, a legend always, direct end labels when they fit, a crosshair
// tooltip with every series, keyboard reading, and a table view built by the caller.
// linesSVG() is pure and runs in Node (the builder prerenders the charts) and in the browser.
//
// model = {
//   x: [numbers]            positions on the x axis (days for dates, weeks for weeks after the peak)
//   kind: 'date' | 'week'   how x reads: dates (model.dates holds the ISO days) or weeks after the peak
//   dates: [ISO days]       only for kind 'date'
//   series: [{ key, cls, name, v: [index or null], raw: [text or null], band: { lo: [], hi: [] } }]
//   n: [numbers]            optional, tokens behind each point (the fade), shown in the tooltip
//   axisTitle, axisTitleShort (used where axisTitle does not fit), title
// }
// cls is the colour role: 'holders', 'price' (the site's two series colours) or 'a', 'b' (the two
// tokens of a head to head, slots 1 and 3 of the documented palette).
import { esc, longDate, monthYear, dayMonth, int } from './format.js';

const lastIdx = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return i; return -1; };

export function idxPct(v) {
  if (v == null || !isFinite(v)) return 'n/a';
  // a value under 100 never rounds up to "100.0"
  return (v < 100 && Math.round(v * 10) >= 1000 ? Math.floor(v * 10) / 10 : Math.round(v * 10) / 10).toFixed(1) + '%';
}

export function xText(m, i, long = false) {
  if (m.kind === 'week') { const w = m.x[i]; return long ? (w === 0 ? 'Holder peak week' : `${w} week${w === 1 ? '' : 's'} after the holder peak`) : String(w); }
  if (long) return 'Week of ' + longDate(m.dates[i]);
  const span = m.x.length > 1 ? m.x[m.x.length - 1] - m.x[0] : 0;
  return span < 120 ? dayMonth(m.dates[i]) : monthYear(m.dates[i]);
}

function niceY(max) {
  if (max <= 108) return { yMax: 110, ticks: [0, 25, 50, 75, 100] };
  const step = max <= 160 ? 25 : max <= 320 ? 50 : 100;
  const yMax = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) ticks.push(v);
  return { yMax, ticks };
}

// x tick positions: weeks at a clean step; dates on the first weekly point of every 1, 2, 3, 6 or
// 12th month. Labels stay at least 70 px apart.
export function linesTicks(m, plotW) {
  const n = m.x.length;
  if (n <= 1) return [0];
  const want = Math.max(2, Math.min(7, Math.floor(plotW / 90)));
  const x0 = m.x[0], span = m.x[n - 1] - x0 || 1;
  const px = i => ((m.x[i] - x0) / span) * plotW;
  const spaced = idx => idx.every((v, k) => k === 0 || px(v) - px(idx[k - 1]) >= 70);
  if (m.kind === 'week') {
    for (const s of [1, 2, 4, 13, 26, 52]) {
      const idx = [];
      for (let i = 0; i < n; i++) if (m.x[i] % s === 0) idx.push(i);
      if (idx.length <= want && spaced(idx)) return idx;
    }
    return [0, n - 1];
  }
  for (const s of [1, 2, 3, 6, 12, 24]) {
    const idx = [];
    let prev = null;
    for (let i = 0; i < n; i++) {
      const d = new Date(m.x[i] * 864e5);
      const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (key !== prev && key % s === 0 && (i > 0 || d.getUTCDate() <= 7)) idx.push(i);
      prev = key;
    }
    if (idx.length && idx.length <= want && spaced(idx)) return idx;
  }
  return [0];
}

export function linesLayout(m, { width = 720, height = 320, endLabels = true } = {}) {
  const roomy = endLabels && width >= 520;
  // weeks after the peak get an x axis title under the tick labels, so the bottom margin is taller
  const margin = { l: 40, r: roomy ? 132 : 14, t: 40, b: m.kind === 'week' ? 48 : 30 };
  const plotW = Math.max(40, width - margin.l - margin.r), plotH = Math.max(40, height - margin.t - margin.b);
  let max = 100;
  for (const s of m.series) {
    for (const v of s.v) if (v != null && v > max) max = v;
    if (s.band) for (const v of s.band.hi) if (v != null && v > max) max = v;
  }
  const { yMax, ticks } = niceY(max);
  const n = m.x.length, x0 = m.x[0], span = n > 1 ? m.x[n - 1] - x0 : 1;
  const X = i => margin.l + (n <= 1 ? plotW / 2 : ((m.x[i] - x0) / span) * plotW);
  const Y = v => margin.t + plotH - (v / yMax) * plotH;
  return { width, height, margin, plotW, plotH, yMax, ticks, X, Y, roomy };
}

function pathOf(vals, X, Y) {
  let d = '', pen = false;
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] == null) { pen = false; continue; }
    d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(vals[i]).toFixed(1);
    pen = true;
  }
  return d;
}
// the band between lo and hi over the longest run where both exist
function bandPath(band, X, Y) {
  let best = [], run = [];
  for (let i = 0; i < band.lo.length; i++) {
    if (band.lo[i] != null && band.hi[i] != null) run.push(i);
    else { if (run.length > best.length) best = run; run = []; }
  }
  if (run.length > best.length) best = run;
  if (best.length < 2) return '';
  const top = best.map(i => `${X(i).toFixed(1)} ${Y(band.hi[i]).toFixed(1)}`);
  const low = best.map(i => `${X(i).toFixed(1)} ${Y(band.lo[i]).toFixed(1)}`).reverse();
  return 'M' + top.join('L') + 'L' + low.join('L') + 'Z';
}

// end labels: the last point of each series; two labels never overlap (each block is about 30 px)
export function linesEnds(m, L) {
  const out = [];
  for (const s of m.series) {
    const i = lastIdx(s.v);
    if (i >= 0) out.push({ s, i, y: L.Y(s.v[i]), ly: L.Y(s.v[i]) });
  }
  out.sort((a, b) => a.y - b.y);
  const gap = 34, top = L.margin.t + 8, bottom = L.margin.t + L.plotH;
  for (let k = 1; k < out.length; k++) if (out[k].ly - out[k - 1].ly < gap) out[k].ly = out[k - 1].ly + gap;
  const over = out.length ? out[out.length - 1].ly - bottom : 0;
  if (over > 0) for (const e of out) e.ly -= over;
  if (out.length && out[0].ly < top) { const d = top - out[0].ly; for (const e of out) e.ly += d; }
  return out;
}

export const drawableLines = m => m.series.some(s => s.v.filter(v => v != null).length >= 2);

export function linesSVG(m, opts = {}) {
  const L = linesLayout(m, opts);
  const { width, height, margin, plotW, plotH, ticks, X, Y } = L;
  const id = opts.id || 'l';
  const parts = [];
  parts.push(`<svg class="chart-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="${id}-t" xmlns="http://www.w3.org/2000/svg">`);
  parts.push(`<title id="${id}-t">${esc(m.title || 'Chart')}</title>`);
  parts.push(`<defs><clipPath id="${id}-clip"><rect x="${margin.l - 6}" y="${margin.t - 6}" width="${plotW + 12}" height="${plotH + 12}"/></clipPath></defs>`);
  for (const v of ticks) {
    const y = Y(v).toFixed(1);
    parts.push(`<line class="grid${v === 100 ? ' grid-ref' : ''}" x1="${margin.l}" x2="${margin.l + plotW}" y1="${y}" y2="${y}"/>`);
    parts.push(`<text class="tick${v === 100 ? ' tick-ref' : ''}" x="${margin.l - 8}" y="${y}" dy="0.32em" text-anchor="end">${v}</text>`);
  }
  for (const i of linesTicks(m, plotW)) {
    const x = X(i);
    const anchor = x - margin.l < 30 ? 'start' : margin.l + plotW - x < 30 ? 'end' : 'middle';
    parts.push(`<text class="tick" x="${x.toFixed(1)}" y="${margin.t + plotH + 20}" text-anchor="${anchor}">${esc(xText(m, i))}</text>`);
  }
  if (m.kind === 'week') parts.push(`<text class="axis-title axis-x" x="${margin.l + plotW}" y="${margin.t + plotH + 40}" text-anchor="end">Weeks after the holder peak</text>`);
  // the short unit line where the long one would run past the chart (a phone)
  const unit = m.axisTitle || 'Index';
  const fitUnit = unit.length * 6.4 > width - (margin.l - 32) - 4 && m.axisTitleShort ? m.axisTitleShort : unit;
  parts.push(`<text class="axis-title" x="${margin.l - 32}" y="14">${esc(fitUnit)}</text>`);
  parts.push(`<g clip-path="url(#${id}-clip)">`);
  for (const s of m.series) if (s.band) { const d = bandPath(s.band, X, Y); if (d) parts.push(`<path class="band band-${s.cls}" d="${d}"/>`); }
  // the first series is drawn last, on top
  for (const s of [...m.series].reverse()) { const d = pathOf(s.v, X, Y); if (d) parts.push(`<path class="line line-${s.cls}" d="${d}"/>`); }
  parts.push('</g>');
  const ends = linesEnds(m, L);
  for (const e of ends) {
    parts.push(`<circle class="dot dot-${e.s.cls}" cx="${X(e.i).toFixed(1)}" cy="${e.y.toFixed(1)}" r="4"/>`);
    if (L.roomy) {
      const x = X(e.i) + 12;
      // a leader line when the label had to move away from its dot
      if (Math.abs(e.ly - e.y) > 6) parts.push(`<line class="sc-leader" x1="${(X(e.i) + 5).toFixed(1)}" y1="${e.y.toFixed(1)}" x2="${(x - 3).toFixed(1)}" y2="${(e.ly - 7).toFixed(1)}"/>`);
      parts.push(`<text class="end-label" x="${x.toFixed(1)}" y="${(e.ly - 3).toFixed(1)}"><tspan class="end-key">${esc(e.s.short || e.s.name)}</tspan> ${esc(idxPct(e.s.v[e.i]))}</text>`);
      if (e.s.raw && e.s.raw[e.i]) parts.push(`<text class="end-raw" x="${x.toFixed(1)}" y="${(e.ly + 12).toFixed(1)}">${esc(e.s.raw[e.i])}</text>`);
    }
  }
  parts.push(`<line class="xhair" x1="0" x2="0" y1="${margin.t}" y2="${margin.t + plotH}" visibility="hidden"/>`);
  for (const s of m.series) parts.push(`<circle class="xdot xdot-${s.cls}" r="4" visibility="hidden"/>`);
  parts.push(`<rect class="hit" x="${margin.l}" y="${margin.t}" width="${plotW}" height="${plotH}" fill="transparent"/>`);
  parts.push('</svg>');
  return { svg: parts.join(''), layout: L, ends };
}

// Legend with line keys (a band key for the middle half). withValues: the end values, used when the
// chart is too narrow for end labels.
export function linesLegendHTML(m, { withValues = false } = {}) {
  const out = m.series.map(s => {
    const i = lastIdx(s.v);
    const val = withValues && i >= 0 ? ` <b>${esc(idxPct(s.v[i]))}</b>${s.raw && s.raw[i] ? ` <span class="lg-raw">(${esc(s.raw[i])})</span>` : ''}` : '';
    return `<span class="lg-item"><span class="lg-key lg-${esc(s.cls)}" aria-hidden="true"></span>${esc(s.name)}${val}</span>`;
  });
  // the band key in each banded series' own wash, matching the shaded bands in the plot
  const banded = m.series.filter(s => s.band);
  if (banded.length) out.push(`<span class="lg-item"><span class="lg-bands" aria-hidden="true">${banded.map(s => `<span class="lg-band lg-band-${esc(s.cls)}"></span>`).join('')}</span>Shaded band around each line: middle half of tokens (25th to 75th percentile)</span>`);
  return out.join('');
}

// Every point as a table (the chart's table view), newest first. For each series: its raw value when
// it has one, then the index; with bands, the middle half too.
export function linesTableHTML(m) {
  const head = [`<th scope="col">${m.kind === 'week' ? 'Weeks after the holder peak' : 'Week of'}</th>`];
  if (m.n) head.push('<th scope="col">Tokens</th>');
  for (const s of m.series) {
    if (s.raw) head.push(`<th scope="col">${esc(s.name)}</th>`);
    head.push(`<th scope="col">${esc(s.name)}, ${esc(s.unit || '%')}</th>`);
    if (s.band) head.push(`<th scope="col">${esc(s.name)}, middle half</th>`);
  }
  const rows = [];
  for (let i = 0; i < m.x.length; i++) {
    const cells = [`<td>${m.kind === 'week' ? esc(String(m.x[i])) : `<span class="d-long">${esc(longDate(m.dates[i]))}</span><span class="d-short">${esc(dayMonth(m.dates[i]) + ' ' + String(m.dates[i]).slice(2, 4))}</span>`}</td>`];
    if (m.n) cells.push(`<td>${m.n[i] != null ? int(m.n[i]) : 'n/a'}</td>`);
    for (const s of m.series) {
      if (s.raw) cells.push(`<td>${s.raw[i] ? esc(s.raw[i]) : 'n/a'}</td>`);
      cells.push(`<td>${idxPct(s.v[i])}</td>`);
      if (s.band) cells.push(`<td>${s.band.lo[i] != null ? `${idxPct(s.band.lo[i])} to ${idxPct(s.band.hi[i])}` : 'n/a'}</td>`);
    }
    rows.push(`<tr>${cells.join('')}</tr>`);
  }
  rows.reverse();
  const note = m.x.length > 8 ? `<p class="table-note">All ${int(m.x.length)} points, ${m.kind === 'week' ? 'last week first' : 'newest first'}. Scroll inside the table for the rest.</p>` : '';
  return note + `<table class="data-table num"><thead><tr>${head.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// ---------- browser only ----------
export function mountLines(root, m, opts = {}) {
  const plot = root.querySelector('.chart-plot');
  const legend = root.querySelector('.chart-legend');
  const tip = root.querySelector('.chart-tip');
  if (!plot) return null;
  let L = null, cur = -1;
  const n = m.x.length;
  function render() {
    const w = Math.round(plot.clientWidth) || 720;
    const h = opts.heightFor ? opts.heightFor(w) : (w < 520 ? 240 : 320);
    const r = linesSVG(m, { ...opts, width: w, height: h });
    plot.innerHTML = r.svg;
    L = r.layout;
    if (legend) legend.innerHTML = linesLegendHTML(m, { withValues: !L.roomy });
    plot.classList.remove('is-stale');
    if (cur >= 0) show(cur);
  }
  function show(i) {
    const svg = plot.querySelector('svg');
    if (!svg || !L || i < 0 || i >= n) return;
    cur = i;
    const x = L.X(i);
    const xl = svg.querySelector('.xhair');
    xl.setAttribute('x1', x); xl.setAttribute('x2', x); xl.setAttribute('visibility', 'visible');
    const dots = svg.querySelectorAll('.xdot');
    m.series.forEach((s, k) => {
      const dot = dots[k], v = s.v[i];
      if (!dot) return;
      if (v == null) { dot.setAttribute('visibility', 'hidden'); return; }
      dot.setAttribute('cx', x); dot.setAttribute('cy', L.Y(v)); dot.setAttribute('visibility', 'visible');
    });
    if (!tip) return;
    tip.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tip-head';
    head.textContent = xText(m, i, true) + (m.n && m.n[i] != null ? `, ${int(m.n[i])} tokens` : '');
    tip.append(head);
    for (const s of m.series) {
      const r = document.createElement('div');
      r.className = 'tip-row';
      const k = document.createElement('span'); k.className = 'lg-key lg-' + s.cls; k.setAttribute('aria-hidden', 'true');
      const b = document.createElement('b'); b.textContent = idxPct(s.v[i]);
      const sub = document.createElement('span'); sub.className = 'tip-sub';
      let text = s.name;
      if (s.raw && s.raw[i]) text += ', ' + s.raw[i];
      if (s.band && s.band.lo[i] != null) text += `, middle half ${idxPct(s.band.lo[i])} to ${idxPct(s.band.hi[i])}`;
      if (s.v[i] == null) text += s.missing ? ', ' + s.missing : '';
      sub.textContent = text;
      r.append(k, b, sub);
      tip.append(r);
    }
    tip.hidden = false;
    const box = plot.getBoundingClientRect();
    const tw = tip.offsetWidth;
    let left = x + 14;
    if (left + tw > box.width - 4) left = x - tw - 14;
    tip.style.left = (plot.offsetLeft + Math.max(0, left)) + 'px';
    tip.style.top = (plot.offsetTop + L.margin.t + 4) + 'px';
  }
  function hide() {
    cur = -1;
    const svg = plot.querySelector('svg');
    if (svg) svg.querySelectorAll('.xhair,.xdot').forEach(el => el.setAttribute('visibility', 'hidden'));
    if (tip) tip.hidden = true;
  }
  // the nearest point by x position (points need not be evenly spaced)
  const nearest = clientX => {
    const box = plot.getBoundingClientRect();
    const px = clientX - box.left;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(L.X(i) - px); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  plot.addEventListener('pointermove', e => { if (L) show(nearest(e.clientX)); });
  plot.addEventListener('pointerdown', e => { if (L) show(nearest(e.clientX)); });
  plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  plot.tabIndex = 0;
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', (m.title || 'Chart') + '. Use the left and right arrow keys to read each week.');
  plot.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      show(cur < 0 ? (step > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, cur + step)));
    } else if (e.key === 'Home') { e.preventDefault(); show(0); } else if (e.key === 'End') { e.preventDefault(); show(n - 1); } else if (e.key === 'Escape') hide();
  });
  plot.addEventListener('focus', () => { if (cur < 0) show(n - 1); });
  plot.addEventListener('blur', hide);
  let rw = plot.clientWidth;
  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => { const w = plot.clientWidth; if (Math.abs(w - rw) > 2) { rw = w; render(); } });
    ro.observe(plot);
  }
  render();
  return { render, show, hide, destroy: () => { if (ro) ro.disconnect(); } };
}

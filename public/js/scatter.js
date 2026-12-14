// The league map (Method page, and the home hero when the headline is the median or a leader that kept
// its spot): every ranked token as a dot, price fall across, holders kept up. The x axis is a log
// scale of the price left (1 minus the fall), so 50%, 90%, 99% and 99.9% falls sit at even steps: on a
// linear axis more than half of the board (falls of 95% and more) shared the last tenth of the width.
// One series in slot 1; highlighted tokens in ink with labels placed where they cover the fewest dots;
// optional median lines.
// Pure SVG builder plus a browser hover layer.
import { esc, pct1, score1 } from './format.js';

export function scatterLayout(points, { width = 720, height = 380 } = {}) {
  // t: room for one row of labels (the axis title, the median price fall) clear of the dots at 100%;
  // a narrow chart (a phone) gets two rows, as the two labels do not fit side by side
  const narrow = width < 420;
  const margin = { l: 46, r: 18, t: narrow ? 50 : 34, b: 40 };
  const plotW = width - margin.l - margin.r, plotH = height - margin.t - margin.b;
  // the y axis starts just below the 4th lowest point, so one or two far outliers do not squash
  // everyone else into a corner; points below it sit on the bottom edge as down arrows
  const sorted = points.map(p => p.r).sort((a, b) => a - b);
  const ref = sorted.length ? sorted[Math.min(3, sorted.length - 1)] : 0;
  const yMin = Math.max(0, Math.min(90, Math.floor((ref * 100 - 5) / 10) * 10));
  // price left from 50% down to the half decade at or below the smallest one on the board
  const lefts = points.map(p => 1 - p.d).filter(v => v > 0 && isFinite(v));
  const minLeft = lefts.length ? Math.min(...lefts) : 0.01;
  const STOPS = [0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005, 0.0002, 0.0001];
  const lMin = STOPS.find(v => v <= minLeft) || STOPS[STOPS.length - 1];
  const lo = Math.log10(0.5), hi = Math.log10(lMin);
  // falls deeper than the domain are drawn on the right edge
  const X = d => margin.l + ((lo - Math.log10(Math.max(lMin, Math.min(0.5, 1 - d)))) / (lo - hi)) * plotW;
  const xTicks = (plotW < 420 ? [0.5, 0.9, 0.99, 0.999, 0.9999] : [0.5, 0.8, 0.9, 0.95, 0.99, 0.995, 0.999, 0.9995, 0.9999]).filter(v => 1 - v >= lMin - 1e-12);
  const Y = r => margin.t + plotH - ((r * 100 - yMin) / (100 - yMin)) * plotH;
  const below = r => r * 100 < yMin;
  const Yc = r => Y(below(r) ? yMin / 100 : r);
  return { width, height, margin, plotW, plotH, yMin, X, Y, Yc, below, xTicks, lMin, narrow };
}

export function scatterSVG(points, opts = {}) {
  const L = scatterLayout(points, opts);
  const { width, height, margin, plotW, plotH, yMin, X, Y, Yc, below, xTicks } = L;
  const out = [`<svg class="chart-svg scatter" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="sc-t" xmlns="http://www.w3.org/2000/svg"><title id="sc-t">${esc(opts.title || 'Every ranked token: price fall against holders kept')}</title>`];
  for (let v = yMin; v <= 100; v += 10) {
    out.push(`<line class="grid" x1="${margin.l}" x2="${margin.l + plotW}" y1="${Y(v / 100).toFixed(1)}" y2="${Y(v / 100).toFixed(1)}"/>`);
    out.push(`<text class="tick" x="${margin.l - 8}" y="${Y(v / 100).toFixed(1)}" dy="0.32em" text-anchor="end">${v}%</text>`);
  }
  // a tick closer than 48 px to the one before is left out, so no two labels touch ("99.9%99.95%")
  const shown = [];
  for (const v of xTicks) if (!shown.length || X(v) - X(shown[shown.length - 1]) >= 48) shown.push(v);
  shown.forEach((v, k, xTicks) => {
    const x = X(v).toFixed(1);
    if (k) out.push(`<line class="grid" x1="${x}" x2="${x}" y1="${margin.t}" y2="${margin.t + plotH}"/>`);
    const label = (Math.round(v * 10000) / 100).toString() + '%';
    out.push(`<text class="tick" x="${x}" y="${margin.t + plotH + 20}" text-anchor="${k === 0 ? 'start' : k === xTicks.length - 1 && margin.l + plotW - X(v) < 24 ? 'end' : 'middle'}">${label}</text>`);
  });
  out.push(`<line class="axis" x1="${margin.l}" x2="${margin.l + plotW}" y1="${margin.t + plotH}" y2="${margin.t + plotH}"/>`);
  // label rows above the plot: TOP is the one next to the plot; a narrow chart also has TOP2 above it,
  // for the axis title
  const TOP = margin.t - 16, TOP2 = margin.t - 32;
  const TITLE_Y = L.narrow ? TOP2 : TOP;
  out.push(`<text class="axis-title" x="${margin.l}" y="${TITLE_Y}" dy="0.32em">Holders kept</text>`);
  out.push(`<text class="axis-title" x="${margin.l + plotW}" y="${height - 4}" text-anchor="end">Price fall from the window high (log scale)</text>`);
  const plain = points.filter(p => !p.hl && !below(p.r)), hl = points.filter(p => p.hl && !below(p.r)), low = points.filter(p => below(p.r));
  // every mark's centre, so a label can be placed where it covers the fewest dots (review of
  // 2026-12-14: an opaque label box over the median line hid up to 24 of 205 dots on a phone)
  const marks = points.map(p => ({ x: X(p.d), y: Yc(p.r) }));
  // about 6.4 px a character for the 12 px semibold titles and median labels, 7.4 for the bold token labels
  const boxOf = (x, y, text, anchor, cw = 7.4) => {
    const w = String(text).length * cw + 8;
    const x0 = anchor === 'end' ? x - w + 3 : anchor === 'middle' ? x - w / 2 : x - 3;
    return { x0, x1: x0 + w, y0: y - 8, y1: y + 8 };
  };
  // the two axis titles count as placed labels, so no label lands on them
  const placedBoxes = [boxOf(margin.l, TITLE_Y, 'Holders kept', 'start', 6.4), boxOf(margin.l + plotW, height - 8, 'Price fall from the window high (log scale)', 'end', 6.4)];
  const covered = b => marks.reduce((n, d) => n + (d.x > b.x0 - 3 && d.x < b.x1 + 3 && d.y > b.y0 - 3 && d.y < b.y1 + 3 ? 1 : 0), 0);
  const clash = b => placedBoxes.some(o => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const SVG_AREA = { x0: 2, x1: width - 2, y0: 2, y1: height - 2 };
  // a token label stays right of the holders ticks and above the price fall ticks
  const PLOT_AREA = { x0: margin.l - 2, x1: width - 2, y0: 2, y1: margin.t + plotH - 2 };
  const inside = (b, a) => b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
  // the candidate (in order of preference) that covers the fewest dots and no other label
  function place(cands, area = SVG_AREA) {
    let best = null;
    cands.forEach((c, k) => {
      const b = boxOf(c.x, c.y, c.text, c.anchor, c.cw);
      if (!inside(b, area)) return;
      const cost = covered(b) * 10 + (clash(b) ? 1000 : 0) + k * 0.05;
      if (!best || cost < best.cost) best = { ...c, b, cost, n: covered(b) };
    });
    if (!best) { const c = cands[0]; best = { ...c, b: boxOf(c.x, c.y, c.text, c.anchor, c.cw), n: 0 }; }
    placedBoxes.push(best.b);
    return best;
  }
  const labels = [];
  // medians: one hairline each (drawn under the dots). The price fall label sits in the top margin,
  // outside the plot; the kept label slides along its line to the stretch with the fewest dots.
  if (opts.medians && opts.medians.r != null && opts.medians.d != null) {
    const mx = X(opts.medians.d), my = Yc(opts.medians.r);
    out.push(`<line class="sc-median" x1="${mx.toFixed(1)}" x2="${mx.toFixed(1)}" y1="${margin.t}" y2="${margin.t + plotH}"/>`);
    out.push(`<line class="sc-median" x1="${margin.l}" x2="${margin.l + plotW}" y1="${my.toFixed(1)}" y2="${my.toFixed(1)}"/>`);
    // the price fall label sits in the top margin, beside the line, unless it would run into the
    // "Holders kept" title (a phone, review of 2026-12-14); then it goes inside the plot along the line
    const far = mx > margin.l + 220;
    const ftext = `median price fall ${pct1(opts.medians.d)}%`;
    const fw = ftext.length * 6.4 + 8;
    // beside the line on the row next to the plot, else slid along that row (still over the line where
    // it can be) so it stays inside the chart
    const slid = Math.max(margin.l, Math.min(width - 4 - fw, mx - fw / 2));
    const fc = [{ x: far ? mx + 4 : mx - 4, y: TOP, anchor: far ? 'end' : 'start' }, { x: far ? mx - 4 : mx + 4, y: TOP, anchor: far ? 'start' : 'end' }, { x: slid + 3, y: TOP, anchor: 'start' }]
      .map(c => ({ ...c, text: ftext, cls: 'sc-mlabel', cw: 6.4 }));
    const fits = fc.filter(c => { const b = boxOf(c.x, c.y, c.text, c.anchor, 6.4); return inside(b, SVG_AREA) && !clash(b); });
    const inner = [];
    for (let y = margin.t + 10; y < margin.t + plotH - 10; y += 12) for (const anchor of ['end', 'start']) inner.push({ x: anchor === 'end' ? mx - 5 : mx + 5, y, anchor, text: ftext, cls: 'sc-mlabel', cw: 6.4 });
    labels.push(place(fits.length ? fits : inner, PLOT_AREA));
    const text = `median kept ${pct1(opts.medians.r)}%`;
    const cands = [];
    for (let x = margin.l + 6; x < margin.l + plotW - 40; x += 12) for (const dy of [-10, 10]) cands.push({ x, y: my + dy, anchor: 'start', text, cls: 'sc-mlabel', cw: 6.4 });
    labels.push(place(cands, PLOT_AREA));
  }
  for (const p of plain) out.push(`<circle class="sc-dot" cx="${X(p.d).toFixed(1)}" cy="${Y(p.r).toFixed(1)}" r="4"/>`);
  // labels of the low points are stacked upwards when they would collide (about 7 px per character)
  const stacked = [];
  for (const p of low.slice().sort((a, b) => b.d - a.d)) {
    const x = X(p.d), y = Yc(p.r);
    out.push(`<path class="sc-dot sc-low" d="M${(x - 5).toFixed(1)} ${(y - 4).toFixed(1)}H${(x + 5).toFixed(1)}L${x.toFixed(1)} ${(y + 4).toFixed(1)}Z"/>`);
    const text = `${p.s} ${pct1(p.r)}%`, w = text.length * 8.4 + 10;
    const right = x > margin.l + plotW * 0.7;
    const x0 = right ? x - 9 - w : x + 9, x1 = x0 + w;
    let ly = y - 10;
    while (stacked.some(b => b.ly === ly && x0 < b.x1 && x1 > b.x0)) ly -= 15;
    stacked.push({ x0, x1, ly });
    const l = { x: right ? x - 9 : x + 9, y: ly - 4, anchor: right ? 'end' : 'start', text };
    l.b = boxOf(l.x, l.y, l.text, l.anchor); l.n = covered(l.b);
    placedBoxes.push(l.b);
    labels.push(l);
  }
  for (const p of hl) out.push(`<circle class="sc-dot sc-hl" cx="${X(p.d).toFixed(1)}" cy="${Y(p.r).toFixed(1)}" r="5"/>`);
  for (const p of hl) {
    const x = X(p.d), y = Y(p.r);
    const left = x > margin.l + plotW * 0.8;
    // right of the dot, left of it, above it or below it, nearest first and further out when crowded
    const cands = [];
    for (const off of [9, 16, 26, 40]) {
      for (const dy of [p.dy || 0, -12, 12, -22, 22, -32, 32]) {
        const side = [{ x: x + off, anchor: 'start' }, { x: x - off, anchor: 'end' }];
        for (const sd of left ? side.reverse() : side) cands.push({ x: sd.x, y: y + dy, anchor: sd.anchor, text: p.s, dot: { x, y }, off });
      }
    }
    const l = place(cands, PLOT_AREA);
    // a leader line when the label sits away from its dot
    if (l.off > 9 || Math.abs(l.y - y) > 10) out.push(`<line class="sc-leader" x1="${(x + (l.anchor === 'start' ? 5 : -5)).toFixed(1)}" x2="${(l.x + (l.anchor === 'start' ? -2 : 2)).toFixed(1)}" y1="${y.toFixed(1)}" y2="${l.y.toFixed(1)}"/>`);
    labels.push(l);
  }
  // labels last, with a 2 px text halo. A label that covers no dot also gets a surface box behind it,
  // so the median line never runs through its letters; one that does cover dots keeps only the halo,
  // so the dots around and between its letters stay visible
  for (const l of labels) {
    // the box never runs outside the chart (a label placed on its fallback can be wider than the room)
    const bx0 = Math.max(1, l.b.x0), bx1 = Math.min(width - 1, l.b.x1);
    if (!l.n && bx1 > bx0) out.push(`<rect class="sc-box" x="${bx0.toFixed(1)}" y="${l.b.y0.toFixed(1)}" width="${(bx1 - bx0).toFixed(1)}" height="${(l.b.y1 - l.b.y0).toFixed(1)}" rx="2"/>`);
    out.push(`<text class="${l.cls || 'sc-label'}" x="${l.x.toFixed(1)}" y="${l.y.toFixed(1)}" dy="0.32em" text-anchor="${l.anchor}">${esc(l.text)}</text>`);
  }
  out.push(`<circle class="sc-focus" r="7" visibility="hidden"/>`);
  out.push('</svg>');
  return { svg: out.join(''), layout: L };
}

// Every point of the map as a table, in position order (the map's table view). Tied rows keep the
// order of the points, which is the board's overall order, the same as the league table and the top 10
// widget (review of 2026-12-14: ties were alphabetical here)
export function mapTableHTML(points, { base = '' } = {}) {
  const rows = points.map((p, i) => [p, i]).sort((a, b) => a[0].pos - b[0].pos || a[1] - b[1]).map(x => x[0])
    .map(p => `<tr><td>${p.tied ? '=' : ''}${p.pos}</td><td><a href="${esc(base)}/t/${esc(p.m)}/">${esc(p.u || p.s)}</a></td><td>${pct1(p.r)}%</td><td>${pct1(p.d)}%</td><td>${score1(p.sc)}</td></tr>`);
  return `<table class="data-table num"><thead><tr><th scope="col">Pos</th><th scope="col">Token</th><th scope="col">Kept</th><th scope="col">Price fall</th><th scope="col">Score</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// opts: { medians, base, heightFor } (base: the week's path, so a click opens that week's token page)
export function mountScatter(root, points, opts = {}) {
  const plot = root.querySelector('.chart-plot'), tip = root.querySelector('.chart-tip');
  let L = null, cur = -1;
  // touch state: the last pointer was not a mouse; the dot a first tap showed; open it on this click
  let touch = false, tapped = -1, openOnClick = false;
  const base = opts.base || '';
  const order = points.map((p, i) => i).sort((a, b) => points[a].d - points[b].d);
  function render() {
    const w = plot.clientWidth || 720;
    const r = scatterSVG(points, { width: w, height: opts.heightFor ? opts.heightFor(w) : w < 520 ? 320 : 440, medians: opts.medians, title: opts.title });
    plot.innerHTML = r.svg; L = r.layout;
  }
  function show(i, { touch: byTouch = false } = {}) {
    cur = i;
    const p = points[i], svg = plot.querySelector('svg');
    const f = svg.querySelector('.sc-focus');
    const x = L.X(p.d), y = L.Yc(p.r);
    f.setAttribute('cx', x); f.setAttribute('cy', y); f.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const h = document.createElement('div'); h.className = 'tip-head'; h.textContent = `${p.s} (${p.n})`;
    const a = document.createElement('div'); a.className = 'tip-row'; const ab = document.createElement('b'); ab.textContent = pct1(p.r) + '%'; a.append(ab, ' kept');
    const b = document.createElement('div'); b.className = 'tip-row'; const bb = document.createElement('b'); bb.textContent = pct1(p.d) + '%'; b.append(bb, ' price fall');
    const c = document.createElement('div'); c.className = 'tip-row'; const cb = document.createElement('b'); cb.textContent = score1(p.sc); c.append(cb, ` score, ${p.tied ? '=' : '#'}${p.pos}`);
    tip.append(h, a, b, c);
    if (byTouch) { const o = document.createElement('div'); o.className = 'tip-row tip-hint'; o.textContent = 'Tap the dot again to open its page'; tip.append(o); }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = (plot.offsetLeft + Math.max(0, x + 14 + tw > L.width ? x - tw - 14 : x + 14)) + 'px';
    tip.style.top = (plot.offsetTop + Math.max(0, y - 30)) + 'px';
  }
  function hide() { cur = -1; tapped = -1; tip.hidden = true; const f = plot.querySelector('.sc-focus'); if (f) f.setAttribute('visibility', 'hidden'); }
  const nearestAt = e => {
    const box = plot.getBoundingClientRect();
    const mx = e.clientX - box.left, my = e.clientY - box.top;
    let best = -1, bd = 24 * 24;
    points.forEach((p, i) => { const dx = L.X(p.d) - mx, dy = L.Yc(p.r) - my; const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const open = i => { location.href = base + '/t/' + points[i].m + '/'; };
  // A mouse reads a dot on hover and opens it with a click. A touch has no hover: the first tap on a dot
  // shows its tooltip, a second tap on the same dot opens the token (review of 2026-12-14: on a phone the
  // pointerleave that follows a tap hid the dot before the click handler saw it, so a tap did nothing).
  plot.addEventListener('pointermove', e => {
    if (!L || e.pointerType !== 'mouse') return;
    const best = nearestAt(e);
    if (best >= 0) show(best); else hide();
  });
  plot.addEventListener('pointerdown', e => {
    touch = e.pointerType !== 'mouse';
    if (!L || !touch) return;
    const best = nearestAt(e);
    openOnClick = best >= 0 && best === tapped;
    if (best >= 0) show(best, { touch: true }); else hide();
  });
  plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  plot.addEventListener('click', () => {
    if (cur < 0) { tapped = -1; return; }
    if (!touch || openOnClick) { open(cur); return; }
    tapped = cur;
  });
  plot.tabIndex = 0;
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', 'League map. Use the arrow keys to step through tokens from the smallest price fall to the largest; Enter opens the token.');
  plot.addEventListener('keydown', e => {
    const k = order.indexOf(cur);
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); show(order[Math.min(order.length - 1, k + 1)]); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); show(order[Math.max(0, k < 0 ? 0 : k - 1)]); }
    else if (e.key === 'Enter' && cur >= 0) open(cur);
    else if (e.key === 'Escape') hide();
  });
  plot.addEventListener('blur', hide);
  let rw = 0;
  new ResizeObserver(() => { if (Math.abs(plot.clientWidth - rw) > 2) { rw = plot.clientWidth; render(); } }).observe(plot);
  render();
}

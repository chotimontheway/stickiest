// Head to head: two tokens of the same board side by side. Pure functions shared by the site builder
// (the default pair is prerendered) and the browser (any pair the reader picks). No DOM access here.
// a and b are board token rows with their series (dist/data/<week>/t/<mint>.json "token").
import { esc, int, pct1, score1, signedPct, minus, usd, longDate, FLAG_LABEL } from './format.js';
import { crest, formHTML, attribution } from './views.js';
import { linesSVG, linesLegendHTML, linesTableHTML, drawableLines } from './lines.js';

const day = d => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 864e5;

// The weekly points of one token inside its board window: from the first week with 100 holders.
// holders as a percent of the holder peak; price as a percent of the highest daily price in the
// window (the board's price fall), only from the window start.
export function tokenPoints(t) {
  const s = t.series || { t: [], h: [], p: [] };
  const start = s.h.findIndex(v => v != null && v >= 100);
  const out = [];
  if (start < 0) return out;
  const ws = t.price && t.price.windowStart ? day(t.price.windowStart) : -Infinity;
  for (let i = start; i < s.t.length; i++) {
    const h = s.h[i] > 0 ? s.h[i] : null, p = s.p[i] > 0 ? s.p[i] : null;
    out.push({
      date: s.t[i], d: day(s.t[i]), h, p,
      hi: h != null && t.holders.peak ? (100 * h) / t.holders.peak : null,
      pi: p != null && t.price && t.price.peak && day(s.t[i]) >= ws ? (100 * p) / t.price.peak : null,
    });
  }
  return out;
}

// The chart model for one metric ('holders' or 'price') of two tokens.
// align 'calendar': the two series on shared calendar weeks. align 'peak': x = weeks after each
// token's own holder peak, so two tokens that peaked a year apart start together.
export function duelModel(a, b, { metric = 'holders', align = 'calendar' } = {}) {
  const pa = tokenPoints(a), pb = tokenPoints(b);
  const key = metric === 'price' ? 'pi' : 'hi';
  const rawOf = metric === 'price' ? q => (q.p != null ? usd(q.p) : null) : q => (q.h != null ? int(q.h) + ' holders' : null);
  let x = [], dates = null, va = [], vb = [], ra = [], rb = [];
  if (align === 'peak') {
    const off = (pts, t) => { const p0 = day(t.holders.peakAt); return new Map(pts.filter(q => q.d >= p0).map(q => [Math.round((q.d - p0) / 7), q])); };
    const ma = off(pa, a), mb = off(pb, b);
    const max = Math.max(0, ...ma.keys(), ...mb.keys());
    for (let w = 0; w <= max; w++) {
      if (!ma.has(w) && !mb.has(w)) continue;
      x.push(w);
      const qa = ma.get(w), qb = mb.get(w);
      va.push(qa ? qa[key] : null); vb.push(qb ? qb[key] : null);
      ra.push(qa && qa[key] != null ? rawOf(qa) : null); rb.push(qb && qb[key] != null ? rawOf(qb) : null);
    }
  } else {
    const ma = new Map(pa.map(q => [q.date, q])), mb = new Map(pb.map(q => [q.date, q]));
    dates = [...new Set([...ma.keys(), ...mb.keys()])].sort();
    for (const d of dates) {
      x.push(day(d));
      const qa = ma.get(d), qb = mb.get(d);
      va.push(qa ? qa[key] : null); vb.push(qb ? qb[key] : null);
      ra.push(qa && qa[key] != null ? rawOf(qa) : null); rb.push(qb && qb[key] != null ? rawOf(qb) : null);
    }
  }
  const what = metric === 'price' ? 'price as a percent of its high in the window' : 'holders as a percent of the holder peak';
  return {
    kind: align === 'peak' ? 'week' : 'date', x, dates,
    axisTitle: metric === 'price' ? 'Price, percent of each token\'s window high' : 'Holders, percent of each token\'s holder peak',
    axisTitleShort: metric === 'price' ? 'Price, % of window high' : 'Holders, % of holder peak',
    title: `${a.symbol} and ${b.symbol}: ${what}${align === 'peak' ? ', weeks after each holder peak' : ''}`,
    series: [
      { key: 'a', cls: 'a', name: a.symbol, short: a.symbol, v: va, raw: ra, missing: 'no point that week' },
      { key: 'b', cls: 'b', name: b.symbol, short: b.symbol, v: vb, raw: rb, missing: 'no point that week' },
    ],
  };
}

// whole weeks from the holder peak to the latest point
export const weeksAfterPeak = t => (t.holders.peakAt && t.holders.lastAt ? Math.round((day(t.holders.lastAt) - day(t.holders.peakAt)) / 7) : null);

const posText = t => (t.rank && t.rank.overall ? `${t.rank.tied ? '=' : '#'}${t.rank.overall}` : 'Not ranked');
// which side leads: 'a', 'b' or null (equal, or a side without a value). Values are compared as shown.
function lead(x, y, higher = true, shown = v => v) {
  if (x == null || y == null || !isFinite(x) || !isFinite(y)) return null;
  const sx = shown(x), sy = shown(y);
  if (sx === sy) return null;
  return (higher ? x > y : x < y) ? 'a' : 'b';
}

// The rows of the duel table: { label, a, b, lead, hint }. a and b are HTML (escaped here).
export function duelRows(a, b) {
  const rows = [];
  const pa = a.rank && a.rank.overall, pb = b.rank && b.rank.overall;
  rows.push({ label: 'Position', a: esc(posText(a)), b: esc(posText(b)), lead: pa && pb ? lead(pa, pb, false) : pa ? 'a' : pb ? 'b' : null, hint: 'on the Stickiest table this week' });
  rows.push({ label: 'Score', a: score1(a.score), b: score1(b.score), lead: pa && pb ? lead(a.score, b.score, true, score1) : null, hint: 'kept × price fall, out of 100' });
  rows.push({ label: 'Kept', a: pct1(a.holders.retention) + '%', b: pct1(b.holders.retention) + '%', lead: lead(a.holders.retention, b.holders.retention, true, pct1), hint: 'share of the holder peak still holding' });
  rows.push({ label: 'Price fall', a: a.price.drawdown == null ? 'n/a' : pct1(a.price.drawdown) + '%', b: b.price.drawdown == null ? 'n/a' : pct1(b.price.drawdown) + '%', lead: null, hint: 'below the highest daily price in the window' });
  rows.push({ label: 'Holders now', a: int(a.holders.now), b: int(b.holders.now), lead: null, hint: '' });
  rows.push({ label: 'Holder peak', a: `${int(a.holders.peak)}<small>${esc(longDate(a.holders.peakAt))}</small>`, b: `${int(b.holders.peak)}<small>${esc(longDate(b.holders.peakAt))}</small>`, lead: null, hint: '' });
  const wa = weeksAfterPeak(a), wb = weeksAfterPeak(b);
  rows.push({ label: 'Weeks since the holder peak', a: wa == null ? 'n/a' : int(wa), b: wb == null ? 'n/a' : int(wb), lead: null, hint: '0 means a holder record this week' });
  rows.push({ label: 'Holders, 7 days', a: minus(signedPct(a.holders.h1w)), b: minus(signedPct(b.holders.h1w)), lead: lead(a.holders.h1w, b.holders.h1w, true, signedPct), hint: '' });
  rows.push({ label: 'Holders, 4 weeks', a: minus(signedPct(a.holders.h4w)), b: minus(signedPct(b.holders.h4w)), lead: lead(a.holders.h4w, b.holders.h4w, true, signedPct), hint: '' });
  rows.push({ label: 'Form', a: formHTML(a.holders.form), b: formHTML(b.holders.form), lead: null, hint: 'last 5 weeks, oldest first' });
  const conc = t => (t.concentration && t.concentration.top10 != null ? t.concentration.top10.toFixed(1) + '%' : 'n/a');
  rows.push({ label: 'Top 10 wallets', a: conc(a), b: conc(b), lead: null, hint: 'share of supply, CoinGecko snapshot at build' });
  const flags = t => { const l = t.flags || []; return l.length ? l.map(f => `<span class="chip chip-flag" title="${esc(f.text)}"><span aria-hidden="true">!</span> ${esc(FLAG_LABEL[f.code] || f.code)}</span>`).join(' ') : '<span class="muted">none</span>'; };
  rows.push({ label: 'Flags', a: flags(a), b: flags(b), lead: null, hint: 'explained on each token page' });
  return rows;
}

// The headline and the sentence under it. Plain text.
export function duelVerdict(a, b) {
  const ra = a.holders.retention, rb = b.holders.retention;
  let head;
  if (ra == null || rb == null) head = `${a.symbol} against ${b.symbol}`;
  else if (pct1(ra) === pct1(rb)) head = `Level: ${a.symbol} and ${b.symbol} both kept ${pct1(ra)}% of their holder peak.`;
  else {
    const [w, l] = ra > rb ? [a, b] : [b, a];
    head = `${w.symbol} kept more of its crowd: ${pct1(w.holders.retention)}% of its holder peak, against ${pct1(l.holders.retention)}% for ${l.symbol}.`;
  }
  const part = t => (t.rank && t.rank.overall ? `${t.symbol} is ${posText(t)} on the table with a score of ${score1(t.score)}` : `${t.symbol} is not ranked this week`);
  const fall = t => (t.price.drawdown == null ? `${t.symbol} has no price in its window` : `${t.symbol}'s price is ${pct1(t.price.drawdown)}% below its window high`);
  return { head, sub: `${part(a)}; ${part(b)}. ${fall(a)}, ${fall(b)}.` };
}

function figure(m, id, caption) {
  if (!drawableLines(m)) return `<p class="chart-none">Not enough weekly points to draw this chart.</p>`;
  const r = linesSVG(m, { width: 560, height: 300, id });
  return `<figure class="chart chart-small" data-lines="${esc(id)}">
<div class="chart-legend">${linesLegendHTML(m)}</div>
<div class="chart-plot">${r.svg}</div><div class="chart-tip" hidden role="status" aria-live="polite"></div>
<figcaption class="chart-cap">${caption} ${attribution()}.</figcaption>
<details class="table-view"><summary>Show the numbers as a table</summary><div class="table-scroll">${linesTableHTML(m)}</div></details>
</figure>`;
}

// The duel body: verdict, the two charts and the table. base: the week's path ('' for the latest).
export function duelBodyHTML(a, b, { align = 'calendar', base = '' } = {}) {
  const v = duelVerdict(a, b);
  const rows = duelRows(a, b);
  const mh = duelModel(a, b, { metric: 'holders', align }), mp = duelModel(a, b, { metric: 'price', align });
  const when = align === 'peak' ? 'Weeks after each token\'s own holder peak (week 0).' : 'Weekly points, Mondays 00:00 UTC.';
  const side = (t, cls) => `<a class="vs-side vs-${cls}" href="${base}/t/${esc(t.mint)}/">${crest(t, 48)}<span class="tok-text"><span class="vs-key lg-key lg-${cls}" aria-hidden="true"></span><span class="tok-sym">${esc(t.symbol)}</span><span class="tok-name">${esc(t.name)}</span></span></a>`;
  const cell = (r, k) => `<td class="${r.lead === k ? 'is-lead' : ''}">${r[k]}${r.lead === k ? '<span class="sr"> (leads)</span>' : ''}</td>`;
  return `<div class="vs-verdict"><div class="vs-sides">${side(a, 'a')}<span class="vs-vs" aria-hidden="true">v</span>${side(b, 'b')}</div>
<h2 class="headline small vs-head" id="vs-h">${esc(v.head)}</h2>
<p class="vs-sub">${esc(v.sub)}</p></div>
<div class="vs-align" role="group" aria-label="Line up the charts"><span class="label">Line up by</span><button type="button" class="div-btn" data-align="calendar" aria-pressed="${align !== 'peak'}">Calendar</button><button type="button" class="div-btn" data-align="peak" aria-pressed="${align === 'peak'}">Each holder peak</button></div>
<div class="duo vs-charts">
${figure(mh, 'vs-h-chart', `Holders as a percent of each token's own holder peak. ${when} Each line starts in the week its token first had 100 holders.`)}
${figure(mp, 'vs-p-chart', `Price as a percent of each token's highest daily price in its window, so each line ends at 100 minus its price fall. ${when} The daily high can fall between two weekly points.`)}
</div>
<div class="table-x"><table class="vs-table"><caption class="sr">${esc(a.symbol)} against ${esc(b.symbol)}, number by number</caption>
<thead><tr><th scope="col"><span class="sr">Measure</span></th><th scope="col"><span class="vs-key lg-key lg-a" aria-hidden="true"></span>${esc(a.symbol)}</th><th scope="col"><span class="vs-key lg-key lg-b" aria-hidden="true"></span>${esc(b.symbol)}</th></tr></thead>
<tbody>${rows.map(r => `<tr><th scope="row">${esc(r.label)}${r.hint ? `<span class="vs-hint">${esc(r.hint)}</span>` : ''}</th>${cell(r, 'a')}${cell(r, 'b')}</tr>`).join('')}</tbody></table></div>
<p class="vs-foot">A bar marks the side that leads on position, score, kept and the holder changes. Price fall, size and timing are shown without a winner: a deeper fall is not better, and a bigger crowd is not a stickier one. ${attribution()}.</p>`;
}

// Resolve what the reader typed: a full token address, an exact "SYMBOL, Name" option, or a symbol
// that only one token on the board has. rows: [{ m, s, n }]. Returns the mint or null.
export function resolveToken(q, rows) {
  const s = String(q || '').trim();
  if (!s) return null;
  const exact = rows.find(r => r.m === s);
  if (exact) return exact.m;
  const low = s.toLowerCase();
  const opt = rows.find(r => optionLabel(r).toLowerCase() === low);
  if (opt) return opt.m;
  const sym = rows.filter(r => String(r.s).toLowerCase() === low);
  if (sym.length === 1) return sym[0].m;
  // a symbol two tokens share is ambiguous: the reader picks the option with the name
  if (sym.length > 1) return null;
  const name = rows.filter(r => String(r.n).toLowerCase() === low);
  if (name.length === 1) return name[0].m;
  return null;
}
export const optionLabel = r => `${r.s}, ${r.n}`;

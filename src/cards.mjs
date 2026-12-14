// Share cards and OG images (spec 12.7), rendered from SVG templates with @resvg/resvg-js and the
// vendored fonts, so the cards match the site.
//   dist/cards/<week>/og.png        1200 x 630, headline and top 5
//   dist/cards/<week>/square.png    1080 x 1080, top 10
//   dist/cards/<week>/t/<mint>.png  1200 x 630 for every ranked token
// Token logos are fetched once from their CoinGecko image URL and kept in data/cache/img/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, dirs } from './config.mjs';
import { esc, int, pct, pct1, score1, signedPct, usd, longDate, weekTitle, asOfText, TAGLINE, symbolLabels } from '../public/js/format.js';
import { chartModel, chartLayout, drawable, vertices } from '../public/js/chart.js';
import { fadeData, horizonWords } from './fade.mjs';

const FONT_DIR = path.join(ROOT, 'public', 'fonts');
const IMG_DIR = path.join(dirs.cache, 'img');
const C = { paper: '#f7f4ec', card: '#fffdf7', ink: '#1a1814', ink2: '#5c574d', ink3: '#6b6559', rule: '#d9d3c4', accent: '#7a1f2b', up: '#006c10', down: '#b42318', holders: '#257de0', price: '#f47230', track: '#cce3fd' };
const SERIF = "'Source Serif 4'", SANS = 'Inter';
// the shield, scaled to a 0..1 box for objectBoundingBox clip paths
const SHIELD_BOX = 'M0.5 0.0417 L0.9219 0.1528 V0.4722 C0.9219 0.7167 0.7375 0.8778 0.5 0.9583 C0.2625 0.8778 0.0781 0.7167 0.0781 0.4722 V0.1528 Z';
const SHIELD = 'M16 1.5 L29.5 5.5 V17 C29.5 25.8 23.6 31.6 16 34.5 C8.4 31.6 2.5 25.8 2.5 17 V5.5 Z';

let Resvg = null;
async function renderer() {
  if (!Resvg) ({ Resvg } = await import('@resvg/resvg-js'));
  return Resvg;
}
const fontFiles = () => fs.readdirSync(FONT_DIR).filter(f => f.endsWith('.ttf')).map(f => path.join(FONT_DIR, f));

// The drawn width of a text in the vendored fonts, measured with resvg itself (cached), so the share
// card columns are spaced from the real values: "100.0%" in 56 px Inter Bold is 202 px wide.
const widths = new Map();
export function textWidth(text, size, weight = 700, family = SANS, letterSpacing = 0) {
  const key = `${family}|${weight}|${size}|${letterSpacing}|${text}`;
  if (widths.has(key)) return widths.get(key);
  if (!Resvg) throw new Error('renderer not loaded');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(size * String(text).length + 40)}" height="${Math.ceil(size * 2)}"><text x="10" y="${size * 1.4}" font-family="${family}" font-weight="${weight}" font-size="${size}" letter-spacing="${letterSpacing}">${esc(text)}</text></svg>`;
  const b = new Resvg(svg, { font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: SANS } }).getBBox();
  const w = b ? b.width : size * 0.6 * String(text).length;
  widths.set(key, w);
  return w;
}

async function toPng(svg, width) {
  const R = await renderer();
  const r = new R(svg, { fitTo: { mode: 'width', value: width }, font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: SANS }, shapeRendering: 2, textRendering: 1 });
  return r.render().asPng();
}

// ---------- logos ----------
function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 6 && buf.subarray(0, 3).toString() === 'GIF') return 'image/gif';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
async function logo(url) {
  if (!url || !/^https:\/\/(coin-images|assets)\.coingecko\.com\//.test(url)) return null;
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const file = path.join(IMG_DIR, crypto.createHash('sha1').update(url).digest('hex') + '.bin');
  // a logo that failed is not asked for again for a day
  const miss = file.replace(/\.bin$/, '.miss');
  let buf = null;
  if (fs.existsSync(file)) buf = fs.readFileSync(file);
  else {
    try { if (Date.now() - fs.statSync(miss).mtimeMs < 86400e3) return null; } catch { /* no recent miss */ }
    const ctl = new AbortController();
    // the timeout covers the whole download, body included
    const timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { 'user-agent': 'stickiest-communities-cards' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 2e6) throw new Error('too large');
      fs.writeFileSync(file, buf);
    } catch {
      try { fs.writeFileSync(miss, ''); } catch { /* cache folder not writable */ }
      return null;
    } finally { clearTimeout(timer); }
  }
  const type = sniff(buf);
  // resvg reads PNG, JPEG and GIF; anything else falls back to the monogram
  if (!type || type === 'image/webp') return null;
  return `data:${type};base64,${buf.toString('base64')}`;
}
async function logos(tokens) {
  const out = new Map();
  const queue = [...new Set(tokens.map(t => t.image).filter(Boolean))];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) { const u = queue.shift(); out.set(u, await logo(u)); }
  }));
  return out;
}

// ---------- pieces ----------
let clipN = 0;
function crestSVG(t, x, y, size, imgs) {
  const h = size * 1.125;
  const id = 'cl' + (++clipN);
  const data = t.image ? imgs.get(t.image) : null;
  const mono = String(t.symbol || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
  const inner = data
    ? `<rect x="${x}" y="${y}" width="${size}" height="${h}" fill="${C.card}" clip-path="url(#${id})"/><image href="${data}" x="${x}" y="${y + (h - size) / 2}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`
    : `<rect x="${x}" y="${y}" width="${size}" height="${h}" fill="${C.rule}" clip-path="url(#${id})"/><text x="${x + size / 2}" y="${y + h * 0.56}" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="${size * 0.34}" fill="${C.ink}">${esc(mono)}</text>`;
  return `<clipPath id="${id}" clipPathUnits="objectBoundingBox"><path d="${SHIELD_BOX}"/></clipPath>${inner}<path d="${SHIELD}" transform="translate(${x} ${y}) scale(${size / 32} ${h / 36})" fill="none" stroke="${C.ink}" stroke-width="${((size >= 80 ? 3 : 2) * 32 / size).toFixed(2)}"/>`;
}

// greedy word wrap by an average glyph width: every line, none dropped
function wrapAll(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}
// The text without its last sentence, or else without its last clause (ending with a full stop), or
// null when there is nothing left to drop.
export function dropLastPart(text) {
  const t = String(text).trim().replace(/\.$/, '');
  const i = t.lastIndexOf('. ');
  if (i > 0) return t.slice(0, i + 1);
  const j = t.lastIndexOf(', ');
  if (j > 0) return t.slice(0, j) + '.';
  return null;
}
// Wrap into at most maxLines lines. Text that needs more loses whole sentences or clauses from its end,
// never part of one (review of 2026-12-14: the share card cut the headline inside a date and read
// "below its high since 12.").
export function wrap(text, maxChars, maxLines) {
  let s = String(text);
  for (;;) {
    const lines = wrapAll(s, maxChars);
    if (lines.length <= maxLines) return lines;
    const shorter = dropLastPart(s);
    if (!shorter) return lines.slice(0, maxLines);
    s = shorter;
  }
}
// The largest of the given type sizes at which the whole text fits in maxHeight; at the smallest size,
// whole clauses are dropped from the end as a last resort. fits: [[fontSize, maxChars, lineHeight]]
export function fitText(text, fits, maxHeight) {
  for (const [size, chars, lh] of fits) {
    const lines = wrapAll(text, chars);
    if (lines.length * lh <= maxHeight) return { size, lh, lines };
  }
  const [size, chars, lh] = fits[fits.length - 1];
  return { size, lh, lines: wrap(text, chars, Math.max(1, Math.floor(maxHeight / lh))) };
}
const textLines = (lines, x, y, lh, attrs) => lines.map((l, i) => `<text x="${x}" y="${y + i * lh}" ${attrs}>${esc(l)}</text>`).join('');

function sealLine(seal) {
  if (seal && seal.status === 'confirmed') return seal.cluster === 'mainnet-beta' ? 'Sealed on Solana' : `Sealed on Solana ${seal.cluster}`;
  return 'Not sealed on Solana yet';
}

function frame(w, h, body, { week, seal }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="${C.paper}"/>
<rect x="0" y="0" width="${w}" height="10" fill="${C.accent}"/>
${body}
<line x1="56" x2="${w - 56}" y1="${h - 62}" y2="${h - 62}" stroke="${C.rule}" stroke-width="1"/>
<text x="56" y="${h - 30}" font-family="${SANS}" font-size="20" font-weight="600" fill="${C.ink2}">${esc(weekTitle(week))}  |  Data from CoinGecko  |  ${esc(sealLine(seal))}</text>
<text x="${w - 56}" y="${h - 30}" text-anchor="end" font-family="${SERIF}" font-size="24" font-weight="700" fill="${C.ink}">Stickiest Communities</text>
</svg>`;
}

function masthead(w, y) {
  return `<text x="56" y="${y}" font-family="${SANS}" font-size="17" font-weight="600" letter-spacing="2.4" fill="${C.accent}">${esc(TAGLINE.toUpperCase())}</text>
<line x1="56" x2="${w - 56}" y1="${y + 18}" y2="${y + 18}" stroke="${C.ink}" stroke-width="2.5"/>
<line x1="56" x2="${w - 56}" y1="${y + 24}" y2="${y + 24}" stroke="${C.ink}" stroke-width="1"/>`;
}

// right edges of the kept and price fall columns in a row block that starts at x and is w wide
const statCols = (x, w) => [x + w - 178, x + w - 96];
function colLabels(x, w, y) {
  const [kx, fx] = statCols(x, w);
  const t = (cx, s) => `<text x="${cx}" y="${y}" text-anchor="end" font-family="${SANS}" font-size="17" font-weight="600" fill="${C.ink2}">${s}</text>`;
  return t(kx, 'KEPT') + t(fx, 'FALL') + t(x + w - 8, 'SCORE');
}
function rowsSVG(rows, x, y, w, rowH, imgs, { size = 30, font = 24, labels = null } = {}) {
  let out = '';
  rows.forEach((t, k) => {
    const yy = y + k * rowH;
    out += `<line x1="${x}" x2="${x + w}" y1="${yy + rowH}" y2="${yy + rowH}" stroke="${C.rule}" stroke-width="1"/>`;
    if (k === 0) out += `<rect x="${x}" y="${yy + 6}" width="4" height="${rowH - 12}" fill="${C.accent}"/>`;
    out += `<text x="${x + 16}" y="${yy + rowH / 2 + font * 0.36}" font-family="${SANS}" font-weight="700" font-size="${font}" fill="${C.ink}">${t.rank.tied ? '=' : ''}${t.rank.overall}</text>`;
    out += crestSVG(t, x + 70, yy + (rowH - size * 1.125) / 2, size, imgs);
    out += `<text x="${x + 70 + size + 14}" y="${yy + rowH / 2 + font * 0.36}" font-family="${SANS}" font-weight="700" font-size="${font}" fill="${C.ink}">${esc((labels && labels.get(t.mint)) || t.symbol)}</text>`;
    // kept and price fall as numbers (no meter: on a score board nearly every row keeps 95% or more, so
    // the bars were all full); both with 1 decimal (the score uses the 4 decimal values of the board)
    const [kx, fx] = statCols(x, w);
    out += `<text x="${kx}" y="${yy + rowH / 2 + font * 0.32}" text-anchor="end" font-family="${SANS}" font-size="${font * 0.82}" fill="${C.ink}">${pct1(t.holders.retention)}%</text>`;
    out += `<text x="${fx}" y="${yy + rowH / 2 + font * 0.32}" text-anchor="end" font-family="${SANS}" font-size="${font * 0.82}" fill="${C.ink}">${pct1(t.price.drawdown)}%</text>`;
    out += `<text x="${x + w - 8}" y="${yy + rowH / 2 + font * 0.36}" text-anchor="end" font-family="${SANS}" font-weight="700" font-size="${font}" fill="${C.ink}">${score1(t.score)}</text>`;
  });
  return out;
}

function miniChart(t, x, y, w, h) {
  const m = chartModel(t, { mode: 'peak' });
  if (!drawable(m)) return '';
  const L = chartLayout(m, { width: w, height: h, compact: true });
  // the price line passes through the daily high between two weeks, as on the site chart
  const P = key => { let d = '', pen = false; for (const v of vertices(m, key, i => x + L.X(i))) { if (!v) { pen = false; continue; } d += (pen ? 'L' : 'M') + v[0].toFixed(1) + ' ' + (y + L.Y(v[1])).toFixed(1); pen = true; } return d; };
  // gap fill between the lines where both exist
  const idx = []; for (let i = 0; i < m.n; i++) if (m.hi[i] != null && m.pi[i] != null) idx.push(i);
  let gap = '';
  if (idx.length > 1) gap = 'M' + idx.map(i => `${(x + L.X(i)).toFixed(1)} ${(y + L.Y(m.hi[i])).toFixed(1)}`).join('L') + 'L' + idx.slice().reverse().map(i => `${(x + L.X(i)).toFixed(1)} ${(y + L.Y(m.pi[i])).toFixed(1)}`).join('L') + 'Z';
  const last = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return i; return -1; };
  const ih = last(m.hi), ip = last(m.pi);
  let out = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.card}" stroke="${C.rule}"/>`;
  out += `<line x1="${x + L.margin.l}" x2="${x + w - L.margin.r}" y1="${(y + L.Y(100)).toFixed(1)}" y2="${(y + L.Y(100)).toFixed(1)}" stroke="${C.ink3}" stroke-width="1"/>`;
  out += `<line x1="${x + L.margin.l}" x2="${x + w - L.margin.r}" y1="${(y + L.Y(0)).toFixed(1)}" y2="${(y + L.Y(0)).toFixed(1)}" stroke="${C.rule}" stroke-width="1"/>`;
  if (gap) out += `<path d="${gap}" fill="${C.ink2}" fill-opacity="0.1"/>`;
  out += `<path d="${P('price')}" fill="none" stroke="${C.price}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  out += `<path d="${P('holders')}" fill="none" stroke="${C.holders}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  if (ip >= 0) out += `<circle cx="${(x + L.X(ip)).toFixed(1)}" cy="${(y + L.Y(m.pi[ip])).toFixed(1)}" r="6" fill="${C.price}" stroke="${C.card}" stroke-width="3"/>`;
  if (ih >= 0) out += `<circle cx="${(x + L.X(ih)).toFixed(1)}" cy="${(y + L.Y(m.hi[ih])).toFixed(1)}" r="6" fill="${C.holders}" stroke="${C.card}" stroke-width="3"/>`;
  return out;
}

// a symbol two tracked tokens share gets its name too, cut to fit the card row (never an address)
function shortLabels(board, max = 14) {
  const out = new Map();
  for (const [m, l] of symbolLabels(Object.values(board.tokens))) {
    const t = board.tokens[m];
    if (l === t.symbol || l.length <= max) { out.set(m, l); continue; }
    // whole words of the name while they fit, at least the first one
    const words = String(t.name).split(/\s+/);
    let name = words[0];
    for (const w of words.slice(1)) { if (`${t.symbol} (${name} ${w})`.length > max) break; name += ' ' + w; }
    out.set(m, `${t.symbol} (${name})`);
  }
  return out;
}

// ---------- cards ----------
// headline type on the 1200 x 630 card: [font size, characters per line, line height], largest first
export const OG_HEAD_FITS = [[42, 26, 50], [36, 30, 43], [32, 34, 38], [28, 39, 34]];
function ogSVG(board, imgs, seal) {
  const W = 1200, H = 630;
  const top = board.boards.overall.slice(0, 5).map(m => board.tokens[m]);
  // the whole headline, in smaller type when it needs more lines (the subline must stay above the footer)
  const fit = fitText(board.headline ? board.headline.text : 'The weekly league table of Solana communities.', OG_HEAD_FITS, 348);
  const head = fit.lines;
  let body = masthead(W, 58);
  body += `<text x="56" y="130" font-family="${SANS}" font-size="18" font-weight="600" fill="${C.ink2}">HEADLINE OF THE WEEK</text>`;
  body += textLines(head, 56, 178, fit.lh, `font-family="${SERIF}" font-weight="600" font-size="${fit.size}" fill="${C.ink}"`);
  // the median headline already names the median kept: say how many tokens it covers instead
  const sub = board.headline && board.headline.kind === 'median'
    ? `${int(board.stats.tracked)} tokens tracked, ${int(board.boards.overall.length)} ranked`
    : `${int(board.stats.tracked)} tokens tracked, median kept ${pct1(board.stats.medianRetention)}%`;
  body += `<text x="56" y="${178 + head.length * fit.lh + 14}" font-family="${SANS}" font-size="20" fill="${C.ink2}">${sub}</text>`;
  body += `<text x="620" y="130" font-family="${SANS}" font-size="18" font-weight="600" fill="${C.ink2}">THE STICKIEST FIVE</text>`;
  body += colLabels(620, 524, 130);
  body += rowsSVG(top, 620, 146, 524, 72, imgs, { size: 36, font: 26, labels: shortLabels(board) });
  return frame(W, H, body, { week: board.week, seal });
}

function squareSVG(board, imgs, seal) {
  const W = 1080, H = 1080;
  const top = board.boards.overall.slice(0, 10).map(m => board.tokens[m]);
  let body = masthead(W, 70);
  body += `<text x="56" y="168" font-family="${SERIF}" font-weight="700" font-size="64" fill="${C.ink}">The Stickiest Ten</text>`;
  body += `<text x="56" y="210" font-family="${SANS}" font-size="24" fill="${C.ink2}">${esc(weekTitle(board.week))}: share of holders kept × share of price lost</text>`;
  body += colLabels(56, W - 112, 262);
  body += `<line x1="56" x2="${W - 56}" y1="274" y2="274" stroke="${C.ink}" stroke-width="1.5"/>`;
  body += rowsSVG(top, 56, 274, W - 112, 70, imgs, { size: 36, font: 28, labels: shortLabels(board, 24) });
  return frame(W, H, body, { week: board.week, seal });
}

// x of each stat column and the value font sizes; the columns start at 56 and keep a 36 px gap
export function statLayout(stats, maxRight, { gap = 36, label = 20 } = {}) {
  let sizes = stats.map((s, i) => (i === stats.length - 1 ? 64 : 56));
  for (let tries = 0; ; tries++) {
    const xs = [];
    let x = 56;
    stats.forEach(([l, v], i) => {
      xs.push(x);
      x += Math.max(textWidth(l, label, 600), textWidth(v, sizes[i], 700, SANS, -1.5)) + gap;
    });
    if (x - gap <= maxRight || tries >= 8) return { xs, sizes, right: x - gap };
    sizes = sizes.map(s => Math.max(36, Math.floor(s * 0.93)));
  }
}

function tokenSVG(board, t, imgs, seal) {
  const W = 1200, H = 630;
  let body = masthead(W, 58);
  body += crestSVG(t, 56, 118, 112, imgs);
  const name = t.name.length > 22 ? t.symbol : t.name;
  body += `<text x="196" y="170" font-family="${SERIF}" font-weight="700" font-size="${name.length > 16 ? 44 : 54}" fill="${C.ink}">${esc(name)}</text>`;
  body += `<text x="196" y="212" font-family="${SANS}" font-weight="600" font-size="24" fill="${C.ink2}">${esc(t.symbol)}  |  ${t.rank.tied ? '=' : '#'}${t.rank.overall} stickiest  |  #${t.rank.division} in ${esc(t.division)}</text>`;
  // the numbers: columns spaced from the measured width of each value (a fixed 196 px step ran
  // "100.0%" into the next column), smaller type only when the three do not fit left of the chart
  const stats = [['Kept', pct1(t.holders.retention) + '%'], ['Price fall', pct1(t.price.drawdown) + '%'], ['Score', score1(t.score)]];
  const { xs, sizes } = statLayout(stats, 610);
  stats.forEach(([l, v], i) => {
    body += `<text x="${xs[i].toFixed(1)}" y="300" font-family="${SANS}" font-weight="600" font-size="20" fill="${C.ink2}">${l}</text>`;
    body += `<text x="${xs[i].toFixed(1)}" y="364" font-family="${SANS}" font-weight="700" font-size="${sizes[i]}" fill="${C.ink}" letter-spacing="-1.5">${esc(v)}</text>`;
  });
  const line = t.holders.retention >= 1
    ? `${int(t.holders.now)} holders, a new holder record this week. Price ${pct1(t.price.drawdown)}% below its high of ${usd(t.price.peak)}.`
    : `Peak ${int(t.holders.peak)} holders (${longDate(t.holders.peakAt)}), ${int(t.holders.now)} now. Price ${pct1(t.price.drawdown)}% below its high of ${usd(t.price.peak)}.`;
  // kept counts from the holder peak: when that peak came after the price high, the card says so, so
  // "kept" never reads as holders who sat through the crash
  const later = t.holders.retention < 1 && t.holders.peakAt && t.price.peakAt && t.holders.peakAt > t.price.peakAt;
  const full = later ? `${line} The holder peak came after the price high (${longDate(t.price.peakAt)}).` : line;
  body += textLines(wrap(full, 46, 4), 56, 424, 32, `font-family="${SANS}" font-size="23" fill="${C.ink2}"`);
  // chart
  const cx = 650, cy = 260, cw = 494, ch = 270;
  body += miniChart(t, cx, cy, cw, ch);
  body += `<line x1="${cx}" x2="${cx + 26}" y1="${cy - 18}" y2="${cy - 18}" stroke="${C.holders}" stroke-width="4" stroke-linecap="round"/><text x="${cx + 36}" y="${cy - 11}" font-family="${SANS}" font-size="19" font-weight="600" fill="${C.ink2}">Holders</text>`;
  body += `<line x1="${cx + 130}" x2="${cx + 156}" y1="${cy - 18}" y2="${cy - 18}" stroke="${C.price}" stroke-width="4" stroke-linecap="round"/><text x="${cx + 166}" y="${cy - 11}" font-family="${SANS}" font-size="19" font-weight="600" fill="${C.ink2}">Price</text>`;
  body += `<text x="${cx + cw}" y="${cy - 11}" text-anchor="end" font-family="${SANS}" font-size="17" fill="${C.ink3}">% of each line's peak</text>`;
  return frame(W, H, body, { week: board.week, seal });
}

// The fade card (1200 x 630): the headline of The fade and its longest curve, medians and middle half.
export function fadeSVG(board, fd, seal) {
  const W = 1200, H = 630;
  const lead = fd && fd.lead;
  const c = fd && fd.curves.length ? fd.curves[fd.curves.length - 1] : null;
  if (!lead || !c) return null;
  let body = masthead(W, 58);
  body += `<text x="56" y="130" font-family="${SANS}" font-size="18" font-weight="600" fill="${C.ink2}">THE FADE: AFTER THE HOLDER PEAK</text>`;
  const pcH = v => (v < 100 && Math.round(v * 10) >= 1000 ? Math.floor(v * 10) / 10 : Math.round(v * 10) / 10).toFixed(1) + '%';
  const head = wrap(`${horizonWords(lead.horizon)} after the holder peak, the median token kept ${pcH(lead.holders.med)} of its holders and ${pcH(lead.price.med)} of its price.`, 24, 6);
  body += textLines(head, 56, 178, 48, `font-family="${SERIF}" font-weight="600" font-size="40" fill="${C.ink}"`);
  body += textLines(wrap(`Median of ${int(c.n)} Solana tokens, each at least ${c.horizon} weeks past its holder peak. Survivors only.`, 46, 2), 56, 178 + head.length * 48 + 18, 28, `font-family="${SANS}" font-size="20" fill="${C.ink2}"`);
  // chart
  const cx = 640, cy = 168, cw = 504, ch = 330, pl = 36, pr = 112, pt = 8, pb = 30;
  const pw = cw - pl - pr, ph = ch - pt - pb;
  const X = w => cx + pl + (w / c.horizon) * pw, Y = v => cy + pt + ph - (v / 110) * ph;
  body += `<rect x="${cx}" y="${cy - 44}" width="${cw}" height="${ch + 54}" fill="${C.card}" stroke="${C.rule}"/>`;
  for (const v of [0, 25, 50, 75, 100]) {
    body += `<line x1="${cx + pl}" x2="${cx + pl + pw}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${v === 100 ? C.ink3 : C.rule}" stroke-width="1"/>`;
    body += `<text x="${cx + pl - 8}" y="${(Y(v) + 6).toFixed(1)}" text-anchor="end" font-family="${SANS}" font-size="16" fill="${C.ink2}">${v}</text>`;
  }
  for (const w of [0, Math.round(c.horizon / 2), c.horizon]) body += `<text x="${X(w).toFixed(1)}" y="${cy + ch - 4}" text-anchor="middle" font-family="${SANS}" font-size="16" fill="${C.ink2}">${w === 0 ? 'peak' : w + ' wk'}</text>`;
  const series = [['price', c.price, C.price, 'Price'], ['holders', c.holders, C.holders, 'Holders']];
  for (const [, q, col] of series) {
    const pts = q.map((s, w) => (s.lo != null && s.hi != null ? w : null)).filter(w => w != null);
    if (pts.length > 1) body += `<path d="M${pts.map(w => `${X(w).toFixed(1)} ${Y(q[w].hi).toFixed(1)}`).join('L')}L${pts.slice().reverse().map(w => `${X(w).toFixed(1)} ${Y(q[w].lo).toFixed(1)}`).join('L')}Z" fill="${col}" fill-opacity="0.12"/>`;
  }
  const ends = [];
  for (const [, q, col, name] of series) {
    const pts = q.map((s, w) => (s.med != null ? w : null)).filter(w => w != null);
    if (pts.length < 2) continue;
    body += `<path d="M${pts.map(w => `${X(w).toFixed(1)} ${Y(q[w].med).toFixed(1)}`).join('L')}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    const w = pts[pts.length - 1];
    body += `<circle cx="${X(w).toFixed(1)}" cy="${Y(q[w].med).toFixed(1)}" r="6" fill="${col}" stroke="${C.card}" stroke-width="3"/>`;
    ends.push({ name, v: q[w].med, y: Y(q[w].med), x: X(w) });
  }
  ends.sort((a, b) => a.y - b.y);
  if (ends.length === 2 && ends[1].y - ends[0].y < 44) ends[1].y = ends[0].y + 44;
  const pc = v => (Math.round(v * 10) / 10).toFixed(1) + '%';
  for (const e of ends) {
    body += `<text x="${(e.x + 14).toFixed(1)}" y="${(e.y - 2).toFixed(1)}" font-family="${SANS}" font-size="17" font-weight="600" fill="${C.ink2}">${e.name}</text>`;
    body += `<text x="${(e.x + 14).toFixed(1)}" y="${(e.y + 22).toFixed(1)}" font-family="${SANS}" font-size="24" font-weight="700" fill="${C.ink}">${pc(e.v)}</text>`;
  }
  body += `<line x1="${cx + 20}" x2="${cx + 46}" y1="${cy - 22}" y2="${cy - 22}" stroke="${C.holders}" stroke-width="4" stroke-linecap="round"/><text x="${cx + 56}" y="${cy - 15}" font-family="${SANS}" font-size="18" font-weight="600" fill="${C.ink2}">Holders</text>`;
  body += `<line x1="${cx + 140}" x2="${cx + 166}" y1="${cy - 22}" y2="${cy - 22}" stroke="${C.price}" stroke-width="4" stroke-linecap="round"/><text x="${cx + 176}" y="${cy - 15}" font-family="${SANS}" font-size="18" font-weight="600" fill="${C.ink2}">Price</text>`;
  body += `<text x="${cx + cw - 20}" y="${cy - 15}" text-anchor="end" font-family="${SANS}" font-size="16" fill="${C.ink3}">peak week = 100</text>`;
  return frame(W, H, body, { week: board.week, seal });
}

function faviconSVG() {
  return fs.readFileSync(path.join(ROOT, 'public', 'favicon.svg'), 'utf8');
}

export async function buildCards({ boards, latest, seals = {}, log = console.log }) {
  await renderer();
  let n = 0;
  const out = rel => { const f = path.join(dirs.dist, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
  // icons
  for (const [name, size] of [['favicon-32.png', 32], ['apple-touch-icon.png', 180]]) { fs.writeFileSync(out(name), await toPng(faviconSVG(), size)); n++; }
  for (const board of boards) {
    const seal = seals[board.week] || null;
    const isLatest = board.week === latest;
    const ranked = board.boards.overall.map(m => board.tokens[m]);
    const need = isLatest ? ranked : ranked.slice(0, 10);
    const imgs = await logos(need);
    fs.writeFileSync(out(`cards/${board.week}/og.png`), await toPng(ogSVG(board, imgs, seal), 1200)); n++;
    fs.writeFileSync(out(`cards/${board.week}/square.png`), await toPng(squareSVG(board, imgs, seal), 1080)); n++;
    if (isLatest) {
      fs.rmSync(path.join(dirs.dist, 'cards', board.week, 't'), { recursive: true, force: true });
      for (const t of ranked) { fs.writeFileSync(out(`cards/${board.week}/t/${t.mint}.png`), await toPng(tokenSVG(board, t, imgs, seal), 1200)); n++; }
      const fsvg = fadeSVG(board, fadeData(board), seal);
      if (fsvg) { fs.writeFileSync(out(`cards/${board.week}/fade.png`), await toPng(fsvg, 1200)); n++; }
    }
    const missing = need.filter(t => t.image && !imgs.get(t.image)).length;
    if (missing) log(`cards: ${missing} logo(s) unavailable for ${board.week}; those cards use the monogram`);
  }
  return n;
}
export { asOfText, signedPct, renderer };

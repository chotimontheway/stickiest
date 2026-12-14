// The static site (spec 7): every page is a plain HTML file under dist/, prerendered from the board
// files, and enhanced by small ES modules from public/js. No frontend build step.
//   node src/build.mjs [--no-cards]
// Writes: dist/index.html, dist/weeks/<week>/index.html, dist/weeks/index.html, dist/t/<mint>/index.html,
// dist/method/, dist/verify/, dist/404.html, dist/embed/top10.html, dist/embed/token/<mint>.html,
// dist/data/<week>/table.json, the public assets, and (with @resvg/resvg-js) the PNG cards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, config, dirs } from './config.mjs';
import { listWeeks, readBoard, readBoardBytes, exportWeek, writeWeeks } from './export.mjs';
import { sealForBoard, listSeals, makeSigner, sha256, CLUSTERS } from './seal.mjs';
import { highSince } from './text.mjs';
import { siteView } from './view.mjs';
import { weeksAgoText } from './flags.mjs';
import { esc, int, pct, pct1, score1, signedPct, minus, usd, compactInt, compactUsd, longDate, weekTitle, asOfText, DIVISIONS, REASONS, FLAG_LABEL, JUMP_LABEL, slug, TAGLINE, symbolLabels } from '../public/js/format.js';
import { PROJECT_SIGNER } from '../public/project.js';
import { crest, rowHTML, tableHead, tile, addressHTML, sealBadge, attribution, formHTML, moveHTML, flagChips, meter } from '../public/js/views.js';
import { chartModel, chartSVG, legendHTML, chartTableHTML, drawable } from '../public/js/chart.js';
import { scatterSVG, mapTableHTML } from '../public/js/scatter.js';
import { linesSVG, linesLegendHTML, linesTableHTML, idxPct } from '../public/js/lines.js';
import { duelBodyHTML, optionLabel } from '../public/js/duel.js';
import { fadeModel } from '../public/js/fadeview.js';
import { fadeData, fadePaths, fadeCompare, compareText, fadeHeadline, horizonWords, FADE } from './fade.mjs';

// the public origin (SITE_URL). Unset: pages carry no canonical or share image URLs and embeds link
// back with relative URLs, so nothing points at a dead localhost address.
const SITE = config.siteUrl;
const PUBLIC = path.join(ROOT, 'public');
const NAME = 'Stickiest Communities';
// what "the window" means, said once wherever the price fall is read off a chart or a table
// (CoinGecko's holder data begins on 7 Oct 2024, so for a token that traded before then the window
// starts there and earlier highs are not counted; review of 2026-12-14)
const WINDOW_NOTE = 'The window starts in the week the token first had 100 holders in CoinGecko\'s holder data, which begins on 7 Oct 2024 at the earliest, or at its first CoinGecko price if that is later. For a token that traded before 7 Oct 2024 the window starts on that date, so earlier highs are not counted.';
// the line a token page adds when its window was cut at the start of the holder data
const CUT_NOTE = 'window starts 7 Oct 2024, when CoinGecko\'s holder data begins; earlier highs are not counted';
const isCut = t => (t.flags || []).some(f => f.code === 'history_cut');

// When the top 10 snapshot was taken, said against the board's own date: a board built days after its
// data date (an archived week built later) has a snapshot newer than the rest of its numbers, and the
// page says so instead of calling it this week's (review of 2026-12-14: week 50, dated 7 Dec, snapshot
// of 14 Dec)
export function concWhen(board, fetchedAt) {
  const late = Date.parse(fetchedAt) - Date.parse(board.asOf) > 2 * 86400000;
  return late
    ? `fetched on ${esc(asOfText(fetchedAt))}, when this board was built; that is after the board's data date of ${esc(longDate(board.asOf))}, so the snapshot can be newer than the other numbers here. It is stored in the board file, so it does not change`
    : `fetched on ${esc(asOfText(fetchedAt))} for this week's board and stored in the board file, so it does not change during the week`;
}

// the stories the home page offers as one click examples (spec 2.2); each is used only if it is on the board
export const DEMOS = [
  { mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', role: 'kept' },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', role: 'million' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', role: 'rank' },
  { mint: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', role: 'growth' },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', role: 'drop' },
  { mint: 'BCNT4t3rv5Hva8RnUtJUJLnxzeFAabcYp8CghC1SmWin', role: 'flagged' },
];
const RIVALS = ['6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', 'FUAfBo2jgks6gB4Z4LfZkqSZgzNucisEHqnNebaRxM1P'];

const jsonForScript = obj => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const write = (rel, content) => {
  const f = path.join(dirs.dist, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
};

// The signer the Verify page publishes: the committed project address (public/project.js, the same
// one scripts/verify.mjs checks), so a clean clone without .env or seal records shows it too.
// SEAL_ADDRESS overrides it for a fork. A SEAL_SECRET for another key only gets a warning.
export function sealAddress({ log = () => {} } = {}) {
  const addr = process.env.SEAL_ADDRESS || PROJECT_SIGNER;
  if (config.sealSecret) {
    try { const own = makeSigner(config.sealSecret).address; if (own !== addr) log(`build: WARNING: SEAL_SECRET signs as ${own}, not as the published signer ${addr}; seals from it would fail the Verify checks.`); } catch { /* not a usable key */ }
  }
  return addr;
}
// the path of a week's pages: '' for the latest week, /weeks/<week> for an archived one
export const baseOf = (week, latest) => (week === latest ? '' : `/weeks/${week}`);

// Movement and images shown on the site (src/view.mjs): movement counts from the published board of
// the week before when the site has it, so a token that was not ranked on it shows NEW and every number
// agrees with the archived table, and a token image that is not an absolute https URL is dropped. The
// board object is replaced by that view in place; the sealed file and its hash stay as they are, and
// the data files and the API serve the same view. Returns the basis the pages describe.
export function applyPublishedMoves(board, boards) {
  const pw = board.previous && board.previous.week;
  const prev = (pw && boards[pw] && boards[pw].board) || null;
  const v = siteView(board, prev);
  board.tokens = v.tokens;
  board.notRanked = v.notRanked;
  board.moveBasis = v.moveBasis;
  return { week: v.moveBasis.week, published: v.moveBasis.published };
}

// ---------- compact rows for the browser table ----------
export function compactRow(t) {
  return {
    m: t.mint, s: t.symbol, n: t.name, d: t.division, i: t.image || null,
    ro: t.rank.overall, rd: t.rank.division, mv: t.rank.move, tied: !!t.rank.tied,
    sc: t.score, r: t.holders.retention, dd: t.price.drawdown, hn: t.holders.now, h4: t.holders.h4w, p4: t.price.p4w,
    f: t.holders.form, fl: (t.flags || []).map(f => [f.code, f.text]), el: !!t.eligible,
  };
}
export function tableData(board) {
  const rows = {};
  for (const t of Object.values(board.tokens)) rows[t.mint] = compactRow(t);
  return {
    week: board.week, asOf: board.asOf, rows,
    boards: { overall: board.boards.overall, divisions: board.boards.divisions, scatter: board.boards.scatter, growth: board.boards.growth },
    // never silent: the rows left out of Growing while falling for a holder jump, with the reason
    growthExcluded: (board.boards.growthExcluded || []).map(x => ({ m: x.mint, s: board.tokens[x.mint] ? board.tokens[x.mint].symbol : '', reason: x.reason, text: x.text })),
    // rows that stay on Growing while falling with a "one week step" mark
    growthNotes: (board.boards.growthNotes || []).map(x => ({ m: x.mint, reason: x.reason, text: x.text })),
    excluded: (board.universe.excluded || []).map(x => ({ m: x.mint, s: x.symbol, reason: x.reason, detail: x.detail || null })),
    notRanked: (board.notRanked || []).map(n => ({ m: n.mint, s: n.symbol, n: n.name, reason: n.reason, text: n.text, i: board.tokens[n.mint] ? board.tokens[n.mint].image : null })),
  };
}

// ---------- page shell ----------
function head({ title, description, url, image, scripts = [], bodyClass = '', week = '', data = null, noindex = false, base = '' }) {
  const fullTitle = title === NAME ? `${NAME}: ${TAGLINE}` : `${title} | ${NAME}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f7f4ec" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#161511" media="(prefers-color-scheme: dark)">
${noindex ? '<meta name="robots" content="noindex">\n' : ''}${SITE ? `<link rel="canonical" href="${esc(SITE + url)}">\n` : ''}<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title === NAME ? `${NAME}: ${TAGLINE}` : title)}">
<meta property="og:description" content="${esc(description)}">
${SITE ? `<meta property="og:url" content="${esc(SITE + url)}">\n` : ''}${image && SITE ? `<meta property="og:image" content="${esc(SITE + image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(SITE + image)}">` : '<meta name="twitter:card" content="summary">'}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-400.ttf" as="font" type="font/ttf" crossorigin>
<link rel="preload" href="/fonts/StickiestSerif-Semibold.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="/css/site.css">
<script src="/js/theme.js"></script>
${scripts.map(s => `<script type="module" src="${s}"></script>`).join('\n')}
${data ? `<script type="application/json" id="page-data">${jsonForScript(data)}</script>` : ''}
</head>
<body class="${bodyClass}"${week ? ` data-week="${esc(week)}"` : ''}${base ? ` data-base="${esc(base)}"` : ''}>
<svg class="defs" aria-hidden="true" focusable="false" width="0" height="0"></svg>
<a class="skip" href="#main">Skip to content</a>`;
}

function topbar(active) {
  // on a phone the six links keep one row: the long label stays for screen readers, a short one shows
  const link = (href, label, key, short = null) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${short ? `<span class="n-long">${label}</span><span class="n-short" aria-hidden="true">${short}</span>` : label}</a>`;
  return `<header class="topbar"><div class="wrap topbar-in">
<a class="brand" href="/" aria-label="${NAME}, home"><svg class="brand-mark" viewBox="0 0 32 36" aria-hidden="true"><path d="M16 1.5 L29.5 5.5 V17 C29.5 25.8 23.6 31.6 16 34.5 C8.4 31.6 2.5 25.8 2.5 17 V5.5 Z"/><path class="brand-line" d="M7 14 L12 19 L17 15 L25 22"/></svg><span>Stickiest</span></a>
<nav class="nav" aria-label="Main">${link('/', 'The table', 'home', 'Table')}${link('/vs/', 'Head to head', 'vs', 'Compare')}${link('/fade/', 'The fade', 'fade', 'Fade')}${link('/method/', 'Method', 'method')}${link('/verify/', 'Verify', 'verify')}${link('/weeks/', 'Archive', 'weeks')}</nav>
<button type="button" class="theme-btn" data-theme-toggle aria-label="Colour theme: automatic. Change theme"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 3 A7 7 0 0 1 10 17 Z"/></svg><span class="theme-label">Auto</span></button>
</div></header>`;
}

function footer(weeks, latest) {
  const list = weeks.slice(0, 8).map(w => `<li><a href="${w.week === latest ? '/' : `/weeks/${w.week}/`}">${esc(weekTitle(w.week))}</a></li>`).join('');
  return `<footer class="footer"><div class="wrap">
<div class="footer-grid">
<div><p class="footer-name">${NAME}</p><p class="footer-tag">${TAGLINE}</p><p>A weekly league table of Solana tokens ranked by how well they kept their holders after their price fell.</p></div>
<div><h2 class="footer-h">Read</h2><ul><li><a href="/vs/">Head to head</a></li><li><a href="/fade/">The fade</a></li><li><a href="/method/">Method</a></li><li><a href="/verify/">Verify a board</a></li><li><a href="/widget/">Top 10 widget</a></li></ul></div>
<div><h2 class="footer-h">Archive</h2><ul>${list}<li><a href="/weeks/">All weeks</a></li></ul></div>
</div>
<p class="footer-legal">Not financial advice. ${attribution()}. Holder counts are net counts from CoinGecko onchain data; prices are CoinGecko daily prices at 00:00 UTC.</p>
</div></footer>`;
}
const end = '\n</body>\n</html>\n';

function masthead(board, seal, { big = true } = {}) {
  return `<div class="masthead${big ? '' : ' masthead-small'}"><div class="wrap">
${big ? `<p class="mast-kicker">${esc(TAGLINE)}</p><h1 class="mast-title">${NAME}</h1>` : ''}
<div class="mast-rule" aria-hidden="true"></div>
<div class="mast-line"><span class="mast-week"><b>${esc(weekTitle(board.week))}</b> <span class="mast-asof">(as of ${esc(asOfText(board.asOf))})</span></span><span class="mast-right">${sealBadge(seal, board.week)}${attribution('mast-cg')}</span></div>
</div></div>`;
}

const chartBlock = ({ id, m, opts, caption, className = '', table = true, legend = true }) => {
  // no frame, caption or table toggle for a chart that is not drawn: one line that says when it comes
  if (!drawable(m)) return `<p class="chart-none">No chart yet: a chart needs two weekly holder points with at least 100 holders, and this token has ${count(m.hi) - (m.lead || 0) === 1 ? 'one' : 'none'} so far. It gets one once CoinGecko has another weekly point, normally on a later Monday's board.</p>`;
  const r = chartSVG(m, { width: 720, height: 320, id, ...opts });
  return `<figure class="chart ${className}" data-chart="${id}">
${legend ? `<div class="chart-legend">${legendHTML(m, { withValues: false })}</div>` : ''}
<div class="chart-plot">${r.svg}</div><div class="chart-tip" hidden role="status" aria-live="polite"></div>
<figcaption class="chart-cap">${caption} ${attribution()}.</figcaption>
${table ? `<details class="table-view"><summary>Show the numbers as a table</summary><div class="table-scroll">${chartTableHTML(m)}</div></details>` : ''}
</figure>`;
};

// ---------- home ----------
// the league map points: every ranked token; hl maps the mints to label to a label offset
export function mapPoints(board, hl = {}) {
  // u: the symbol with the name when two tracked tokens share it ("GORK (Gork)"), for the table view
  const labels = symbolLabels(Object.values(board.tokens));
  return board.boards.overall.map(m => board.tokens[m]).filter(Boolean)
    .map(t => ({ m: t.mint, s: t.symbol, u: labels.get(t.mint) || t.symbol, n: t.name, r: t.holders.retention, d: t.price.drawdown, sc: t.score, pos: t.rank.overall, tied: !!t.rank.tied, hl: t.mint in hl, dy: hl[t.mint] || 0 }));
}
// the caption note for points below the holders axis of the league map
function belowNote(points, layout) {
  const n = points.filter(p => layout.below(p.r)).length;
  return n ? ` The holders axis starts at ${layout.yMin}%; ${n === 1 ? 'the one token' : `the ${n} tokens`} below that ${n === 1 ? 'sits' : 'sit'} on the bottom edge as ${n === 1 ? 'an arrow' : 'arrows'}, labelled with ${n === 1 ? 'its' : 'their'} share kept.` : '';
}

// Which came first? Kept counts from the holder peak, which often comes after the price high.
const orderText = t => (t.holders.peakAt && t.price.peakAt && t.holders.peakAt > t.price.peakAt ? ` The holder peak (${longDate(t.holders.peakAt)}) came after the price high (${longDate(t.price.peakAt)}).` : '');

// The hero. When the number one kept its spot (or the headline is the median), the hero is the league
// map with the number one labelled and the medians marked; the headline tells the number one's story
// and the figure is its score, so each number on the first screen appears once (the medians are on
// their lines and in the Median kept tile). A new leader or a growth story gets that token's chart.
function heroFor(board) {
  const hl = board.headline || {};
  if ((hl.kind === 'median' || hl.kind === 'leader') && board.boards.overall.length) {
    const s = board.stats;
    const lead = board.tokens[board.boards.overall[0]];
    return {
      kind: 'map', t: lead, crest: true, fig: pct1(lead.holders.retention) + '%', figLabel: 'Kept',
      figCap: `of ${lead.symbol}'s holder peak still holding. Score ${score1(lead.score)} out of 100: share kept × share of the price lost (${pct1(lead.price.drawdown)}%).${orderText(lead)}`,
      sentence: `Each dot on the map is one of the ${int(s.ranked)} ranked tokens. Hover or tap a dot to read it, or use the arrow keys.`,
      points: mapPoints(board, { [lead.mint]: 0 }), medians: { r: s.medianRetention, d: s.medianDrawdown },
    };
  }
  const mint = hl.mint || board.boards.overall[0];
  const t = mint ? board.tokens[mint] : null;
  if (!t) return null;
  if (hl.kind === 'growth') {
    const m = chartModel(t, { mode: 'window', from: 4 });
    return {
      kind: 'token', t, m, crest: true, fig: signedPct(t.holders.h4w), figLabel: 'Holders, 4 weeks', figCap: `holders in 4 weeks; price down ${pct(t.price.p4w)}% in the same 4 weeks, ${pct1(t.price.drawdown)}% below ${highSince(t)}`,
      gapLines: [`holders ${signedPct(t.holders.h4w)}`, `price ${minus(signedPct(t.price.p4w))}`],
      caption: `${t.symbol} over the last 4 weeks. Both lines are indexed to ${longDate(m.t[0])} = 100.`,
      sentence: t.sentence,
    };
  }
  const m = chartModel(t, { mode: 'peak' });
  // kept counts from the holder peak, which often comes after the price high: say which came first
  const order = orderText(t);
  return {
    kind: 'token', t, m, crest: true, fig: pct1(t.holders.retention) + '%', figLabel: 'Kept',
    figCap: `of its holder peak still holding; price ${pct1(t.price.drawdown)}% below ${highSince(t)}.${order}`,
    gapLines: [`holders at ${pct1(t.holders.retention)}% of their peak`, `price ${pct1(t.price.drawdown)}% below its high`],
    sentence: t.sentence,
    caption: `${t.symbol}, each line as a percent of its own peak: holders peaked at ${int(t.holders.peak)} (${longDate(t.holders.peakAt)}), price at ${usd(t.price.peak)} (${longDate(t.price.peakAt)}).${m.extra ? ' That daily high falls between two weekly points and is drawn at its own date.' : ''}`,
  };
}

function demoText(t, board) {
  const nr = (board.notRanked || []).find(n => n.mint === t.mint);
  const role = (DEMOS.find(d => d.mint === t.mint) || {}).role;
  if (nr) {
    const spike = (t.flags || []).find(f => f.code === 'spike' && f.multiple);
    return nr.reason === 'peak_after_spike' && spike ? `Flagged: ${FLAG_LABEL.peak_after_spike} (a ${Math.round(spike.multiple)}x holder week)` : (REASONS[nr.reason] || {}).short || 'Not ranked';
  }
  const drop = (t.flags || []).find(f => f.code === 'sudden_drop' && f.recent);
  if (role === 'drop' && drop) return `Sudden drop: holders ${minus(signedPct(drop.change))} ${weeksAgoText(drop.weeksAgo)}`;
  if (role === 'growth' && t.holders.h4w > 0 && t.price.p4w < 0) return `Holders ${signedPct(t.holders.h4w)} in 4 weeks while price ${minus(signedPct(t.price.p4w))}`;
  if (role === 'million' && t.holders.now >= 1e6) return `${compactInt(t.holders.now)} holders, ${pct1(t.holders.retention)}% of its peak`;
  if (role === 'rank' && t.rank.overall) return `#${t.rank.overall} overall: ${pct1(t.holders.retention)}% kept, price ${pct1(t.price.drawdown)}% down`;
  return `${pct1(t.holders.retention)}% of its holder peak kept, price ${pct1(t.price.drawdown)}% down`;
}

const TABS = [
  { id: 'stickiest', label: 'Stickiest', note: 'Ranked by score: the share of peak holders still holding, times the share of price lost. Only tokens whose price is at least half below its high in the window.' },
  { id: 'division', label: 'By division', note: 'The same rule inside each division. Divisions come from CoinGecko categories.' },
  { id: 'scatter', label: 'Losing holders fastest', note: 'The most holders lost over the last 4 weeks.' },
  { id: 'growth', label: 'Growing while falling', note: 'Holders up over the last 4 weeks while the price fell. Rows with a holder jump (+50% or more in one week) inside those weeks are left out; a gain that is mostly one week of +10% or more is marked "one week step".' },
];

function homeHTML(board, ctx) {
  const { weeks, seal, latest } = ctx;
  const url = board.week === latest ? '/' : `/weeks/${board.week}/`;
  const base = baseOf(board.week, latest);
  const hero = heroFor(board);
  const s = board.stats;
  const td = tableData(board);
  const overall = board.boards.overall;
  const first20 = overall.slice(0, 20).map((m, k) => { const r = td.rows[m]; return rowHTML(r, { pos: r.ro, tied: r.tied, first: k === 0 && r.ro === 1, base }); }).join('');
  const mover = s.biggestMover ? board.tokens[s.biggestMover.mint] : null;
  const demos = DEMOS.map(d => board.tokens[d.mint]).filter(Boolean);
  const rivals = RIVALS.map(m => board.tokens[m]).filter(t => t && t.holders.retention != null);
  const groups = {};
  for (const n of board.notRanked || []) (groups[n.reason] = groups[n.reason] || []).push(n);
  const known = ['peak_after_spike', 'small_drawdown', 'too_new', 'small', 'no_price', 'no_holder_data', 'fetch_failed'];
  // never hidden: any reason this list does not know yet still gets its own group at the end
  const groupOrder = [...known, ...Object.keys(groups).filter(k => !known.includes(k))].filter(k => groups[k]);
  const desc = board.headline ? board.headline.text + ' ' + TAGLINE : TAGLINE;

  const data = {
    week: board.week, base,
    hero: hero && hero.kind === 'token' ? { mode: hero.m.mode, token: { symbol: hero.t.symbol, name: hero.t.name, holders: hero.t.holders, price: hero.t.price, series: hero.t.series }, gapLines: hero.gapLines } : null,
    heroMap: hero && hero.kind === 'map' ? { points: hero.points, medians: hero.medians } : null,
    rivals: rivals.map(t => ({ mint: t.mint, symbol: t.symbol, name: t.name, holders: t.holders, price: t.price, series: t.series })),
    fade: board.week === latest && fadeFor(board).lead ? fadeFor(board).curves[fadeFor(board).curves.length - 1] : null,
  };

  let html = head({ title: board.week === latest ? NAME : `${weekTitle(board.week)} board`, description: desc, url, image: `/cards/${board.week}/og.png`, scripts: ['/js/home.js'], bodyClass: 'page-home', week: board.week, data, base });
  html += topbar(board.week === latest ? 'home' : 'weeks');
  html += `<main id="main">`;
  html += masthead(board, seal);
  if (board.week !== latest) html += `<div class="wrap"><p class="notice">This is an archived board. <a href="/">See the latest week</a>.</p></div>`;

  // hero
  if (hero) {
    const t = hero.t;
    let figure;
    if (hero.kind === 'map') {
      const sc = scatterSVG(hero.points, { width: 720, height: 400, medians: hero.medians, title: 'Every ranked token: price fall against the share of the holder peak still holding, with the medians marked' });
      figure = `<figure class="chart chart-hero chart-scatter" data-chart="hero-map"><div class="chart-plot">${sc.svg}</div><div class="chart-tip" hidden role="status" aria-live="polite"></div>
<figcaption class="chart-cap">Each dot is a ranked token: higher means more of its holder peak still holding, further right means a deeper price fall. The lines mark the medians.${belowNote(hero.points, sc.layout)} <a href="/method/#score">How this is measured</a>. ${attribution()}.</figcaption>
<details class="table-view"><summary>Show the numbers as a table</summary><div class="table-scroll">${mapTableHTML(hero.points, { base })}</div></details></figure>`;
    } else {
      figure = chartBlock({ id: 'hero', m: hero.m, className: 'chart-hero', table: true, opts: { gap: true, gapLines: hero.gapLines, animate: false, title: `${t.symbol}: holders and price` }, caption: esc(hero.caption) });
    }
    html += `<section class="hero wrap" aria-labelledby="hero-h">
<div class="hero-text">
<p class="kicker">Headline of the week</p>
<h2 class="headline" id="hero-h">${esc(board.headline.text)}</h2>
<div class="hero-fig">${hero.crest ? crest(t, 96, 'crest-hero') : ''}<div>${hero.figLabel ? `<div class="fig-label">${esc(hero.figLabel)}</div>` : ''}<div class="fig">${esc(minus(hero.fig))}</div><div class="fig-cap">${esc(hero.figCap)}</div></div></div>
<p class="hero-sentence">${esc(hero.sentence)}</p>
<p class="hero-cta"><a class="btn" href="${base}/t/${esc(t.mint)}/">Open the ${esc(t.symbol)} page</a> <a class="btn btn-quiet" href="#table">Jump to the table</a></p>
</div>
${figure}
</section>`;
  } else {
    html += `<section class="wrap"><p class="empty">No headline this week.</p></section>`;
  }

  // tiles
  html += `<div class="wrap"><section class="tiles tiles-3" aria-label="This week in numbers">
${tile('Tokens tracked', int(s.tracked), `${int(s.ranked)} ranked, ${int(s.tracked - s.ranked)} listed below with the reason`)}
${tile('Median kept', pct1(s.medianRetention) + '%', `of peak holders, on the ranked table; median price fall ${pct1(s.medianDrawdown)}%`)}
${mover ? tile('Biggest 4 week mover', `<a href="${base}/t/${esc(mover.mint)}/">${esc(mover.symbol)}</a> <span class="${chg(s.biggestMover.h4w)}">${esc(minus(signedPct(s.biggestMover.h4w)))}</span>`, `holders over 4 weeks, ${int(mover.holders.now)} now; among tokens with ${int(board.thresholds.headlineMinHolders)} or more holders, steady changes only`) : tile('Biggest 4 week mover', 'n/a', `no token with ${int(board.thresholds.headlineMinHolders)} or more holders moved steadily enough this week`)}
</section></div>`;

  // the reader's watchlist (localStorage, filled by home.js); hidden until it has a token
  if (board.week === latest) {
    html += `<section class="watch wrap" data-watch hidden aria-labelledby="watch-h"><div class="watch-head"><h2 class="section-h small" id="watch-h">Your watchlist <span class="tab-n" data-watch-n></span></h2><span class="nr-hint">Saved in this browser only. Follow a token on its page; each week this list says what changed since you followed it.</span></div>
<div class="table-wrap"><table class="league-table watch-table"><caption class="sr">Your watchlist, ${esc(weekTitle(board.week))}</caption>${tableHead('score')}<tbody data-watch-rows></tbody></table></div></section>`;
  }

  // demos
  if (demos.length) {
    html += `<section class="demos wrap" aria-labelledby="demos-h"><h2 class="section-h small" id="demos-h">Start with a story</h2><ul class="demo-list">${demos.map(t => `<li><a class="demo" href="${base}/t/${esc(t.mint)}/">${crest(t, 28)}<span><b>${esc(t.symbol)}</b><span class="demo-text">${esc(demoText(t, board))}</span></span></a></li>`).join('')}</ul></section>`;
  }

  // the table
  html += `<section class="league wrap" id="table" aria-labelledby="table-h">
<div class="league-head"><h2 class="section-h" id="table-h">The table</h2>
<form class="search" role="search" data-search><label for="q" class="sr">Find a token by symbol, name or address</label><input id="q" name="q" type="search" placeholder="Find a token: symbol, name or address" autocomplete="off" spellcheck="false"><button type="submit" class="sr">Search</button></form></div>
<div class="tabs" role="tablist" aria-label="Boards">${TABS.map((tb, i) => `<button type="button" role="tab" id="tab-${tb.id}" aria-controls="board-panel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-tab="${tb.id}">${esc(tb.label)}${tb.id === 'division' ? '' : ` <span class="tab-n">${tb.id === 'stickiest' ? overall.length : tb.id === 'scatter' ? board.boards.scatter.length : board.boards.growth.length}</span>`}</button>`).join('')}</div>
<div id="board-panel" role="tabpanel" aria-labelledby="tab-stickiest" tabindex="-1">
<div class="divs" data-divs hidden>${DIVISIONS.filter(d => (board.boards.divisions[d] || []).length).map((d, i) => `<button type="button" class="div-btn" aria-pressed="${i === 0}" data-div="${esc(slug(d))}">${esc(d)} <span class="tab-n">${board.boards.divisions[d].length}</span></button>`).join('')}</div>
<p class="board-note" data-note>${esc(TABS[0].note)}</p>
<p class="form-legend">Form: holder change in each of the last 5 weeks, oldest first. <span class="pill pill-W">W</span> up 0.5% or more, <span class="pill pill-L">L</span> down 0.5% or more, <span class="pill pill-D">D</span> about level.</p>
<div class="table-wrap"><table class="league-table" data-table aria-describedby="table-h"><caption class="sr">Stickiest overall, ${esc(weekTitle(board.week))}</caption>${tableHead('score')}<tbody data-rows>${first20}</tbody></table></div>
<p class="table-empty" data-empty hidden></p>
<p class="table-more"><button type="button" class="btn" data-more>Show all ${overall.length}</button></p>
<div class="board-excluded" data-excluded hidden></div>
<p class="table-foot">Score = kept × price fall, out of 100, from kept and price fall to 4 decimals as the <a href="/data/${esc(board.week)}/board.json">board JSON</a> stores them, so the 1 decimal values shown can differ in the last digit. "=2" is a tie. <a href="/method/#score">How the price window and the score are measured</a>. ${attribution()}.</p>
</div>
</section>`;

  // flagged and not ranked
  html += `<section class="unranked wrap" aria-labelledby="nr-h"><details class="nr" id="not-ranked"><summary><h2 class="section-h small" id="nr-h">Flagged and not ranked <span class="tab-n">${(board.notRanked || []).length}</span></h2><span class="nr-hint">Never hidden: every tracked token that is not on the Stickiest ranking, with the reason. Tokens whose price did not halve can still appear on the other tabs.</span></summary>
${groupOrder.map(k => `<div class="nr-group"><h3 class="nr-h">${esc(REASONS[k] ? REASONS[k].title : k)} <span class="tab-n">${groups[k].length}</span></h3><ul class="nr-list">${groups[k].map(n => { const t = board.tokens[n.mint]; const inner = `${crest({ image: t && t.image, symbol: n.symbol }, 24)}<span class="tok-text"><span class="tok-sym">${esc(n.symbol)}</span><span class="tok-name">${esc(n.name)}</span></span>`; return `<li>${t ? `<a class="tok" href="${base}/t/${esc(n.mint)}/">${inner}</a>` : `<span class="tok">${inner}</span>`}<p>${esc(n.text)}</p></li>`; }).join('')}</ul></div>`).join('')}
</details></section>`;

  // rival story
  if (rivals.length === 2) {
    const [a, b] = rivals;
    html += `<section class="feature wrap" aria-labelledby="feat-h"><div class="feature-text"><p class="kicker">From the archive desk</p><h2 class="headline small" id="feat-h">Same weekend, different fans: ${esc(a.symbol)} kept ${pct1(a.holders.retention)}% of its holders, ${esc(b.symbol)} ${pct1(b.holders.retention)}%.</h2>
<p>Both launched in January 2025 and both peaked in their first weeks. ${esc(a.symbol)} peaked at ${int(a.holders.peak)} holders on ${longDate(a.holders.peakAt)} and has ${int(a.holders.now)}; its price is ${pct1(a.price.drawdown)}% below its high. ${esc(b.symbol)} peaked at ${int(b.holders.peak)} on ${longDate(b.holders.peakAt)} and has ${int(b.holders.now)}, with the price ${pct1(b.price.drawdown)}% down.</p>${board.week === latest ? `<p class="hero-cta"><a class="btn btn-quiet" href="${vsHref(a.mint, b.mint)}">Open the head to head</a></p>` : ''}</div>
<div class="duo">${rivals.map((t, i) => chartBlock({ id: 'rival' + i, m: chartModel(t, { mode: 'peak' }), className: 'chart-small', table: true, opts: { title: `${t.symbol}: holders and price as a percent of peak`, endLabels: true }, caption: `<a href="${base}/t/${esc(t.mint)}/"><b>${esc(t.symbol)}</b></a>: holders ${pct1(t.holders.retention)}% of peak, price ${pct1(1 - t.price.drawdown)}% of peak.` })).join('')}</div>
</section>`;
  }
  // the fade teaser (latest week only: The fade page is built for the latest board)
  const fd = board.week === latest ? fadeFor(board) : null;
  if (fd && fd.lead) {
    const c = fd.curves[fd.curves.length - 1];
    html += `<section class="feature feature-fade wrap" aria-labelledby="fade-h"><div class="feature-text"><p class="kicker">From the data desk</p><h2 class="headline small" id="fade-h">${esc(fadeHeadline(fd.lead))}</h2>
<p>The fade lines up ${int(c.n)} tokens at their own holder peak and follows the median for ${c.horizon} weeks. Crowds leave slowly; prices leave fast.</p><p class="hero-cta"><a class="btn btn-quiet" href="/fade/">Open The fade</a></p></div>
<div class="feature-chart">${fadeFigure(c, { id: 'home-fade', compact: true })}</div></section>`;
  }
  html += `</main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- token page ----------
const chg = x => (x == null ? '' : x >= 0.0005 ? 'up' : x <= -0.0005 ? 'down' : '');
const count = arr => arr.reduce((a, v) => a + (v != null ? 1 : 0), 0);
// the weekly holder count `weeks` weeks before the token's last point, or null
function holdersBefore(t, weeks) {
  const s = t.series || { t: [], h: [] };
  const last = Date.parse(String(t.holders.lastAt) + 'T00:00:00Z');
  const want = last - weeks * 7 * 864e5;
  let v = null;
  for (let i = 0; i < s.t.length; i++) if (Date.parse(s.t[i] + 'T00:00:00Z') <= want + 3600e3 && s.h[i] > 0) v = s.h[i];
  return v;
}
// a holder change tile: a change from under 100 holders (a launch) reads n/a, not "+23,700%"
function changeTile(label, t, x, weeks, px) {
  const before = holdersBefore(t, weeks);
  if (x != null && before != null && before < 100) return tile(label, 'n/a', `new token: ${int(before)} holder${before === 1 ? '' : 's'} ${weeks === 1 ? 'a week' : `${weeks} weeks`} earlier; price ${esc(minus(signedPct(px)))}`);
  return tile(label, `<span class="${chg(x)}">${esc(minus(signedPct(x)))}</span>`, `holders; price ${esc(minus(signedPct(px)))}`);
}

// The token's sentence for the lead paragraph without the flag sentences (they are listed under Flags
// on the same page, so the lead only says how many there are).
export function leadText(t) {
  const texts = (t.flags || []).map(f => f.text).filter(Boolean);
  let lead = t.sentence || '';
  for (const x of texts) lead = lead.split(' ' + x).join('').split(x).join('');
  lead = lead.trim();
  if (texts.length) lead += ` ${texts.length === 1 ? 'One flag is' : `${texts.length} flags are`} explained below.`;
  return lead;
}

// Which came first, the price high or the holder peak? Kept counts from the holder peak, which often
// comes after the crash, so the token page says so with the holder count in the week of the price high.
export function timingText(t) {
  const h = t.holders, p = t.price, s = t.series || { t: [], h: [] };
  if (!p || !p.peakAt || !h.peakAt || !h.peak) return '';
  const day = d => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
  // when the holder peak is this week's point the price has not moved since it: say nothing
  const since = p.sinceHolderPeak != null && !(h.lastAt && h.peakAt >= h.lastAt) ? ` Since the holder peak the price has moved ${minus(signedPct(p.sinceHolderPeak))}.` : '';
  const sameWeek = day(p.peakAt) >= day(h.peakAt) && day(p.peakAt) < day(h.peakAt) + 7 * 864e5;
  if (sameWeek) return `Timing: the price high (${longDate(p.peakAt)}) came in the week of the holder peak (${longDate(h.peakAt)}).${since}`;
  if (day(h.peakAt) < day(p.peakAt)) return `Timing: the holder peak (${longDate(h.peakAt)}) came before the price high (${longDate(p.peakAt)}).${since}`;
  let k = -1;
  for (let i = 0; i < s.t.length; i++) if (day(s.t[i]) <= day(p.peakAt) && s.h[i] > 0) k = i;
  const at = k >= 0 ? `, when the weekly count was ${int(s.h[k])} holder${s.h[k] === 1 ? '' : 's'} (${pct1(s.h[k] / h.peak)}% of the later peak)` : '';
  return `Timing: the price high came first, on ${longDate(p.peakAt)}${at}. The holder peak followed on ${longDate(h.peakAt)}, so kept is measured from a crowd that formed after the price high, not one that held through the whole fall.${since}`;
}

function tokenHTML(board, t, ctx) {
  const { weeks, latest, seal } = ctx;
  const base = baseOf(board.week, latest);
  const archived = !!base;
  // an archived page links to the latest week only when the token has a page there
  const latestBoard = ctx.boards && ctx.boards[latest] && ctx.boards[latest].board;
  const onLatest = !archived || !latestBoard || !!latestBoard.tokens[t.mint];
  const nr = (board.notRanked || []).find(n => n.mint === t.mint);
  const ranked = !!t.rank.overall;
  const m = chartModel(t, { mode: 'peak' });
  const cardRel = `/cards/${board.week}/t/${t.mint}.png`;
  const cardExists = ranked && fs.existsSync(path.join(dirs.dist, cardRel));
  const hasCard = cardExists && !archived;
  const desc = t.sentence;
  const title = `${t.symbol} (${t.name}): ${ranked ? `#${t.rank.overall} stickiest` : 'not ranked'}${archived ? ` in ${weekTitle(board.week)}` : ''}, ${pct1(t.holders.retention)}% of holders kept`;
  const data = { week: board.week, token: { mint: t.mint, symbol: t.symbol, name: t.name, holders: t.holders, price: t.price, series: t.series } };
  const peakNote = t.series.priceBase && t.series.priceBase.kind === 'first_price' ? ` CoinGecko prices start on ${longDate(t.price.firstAt)}, after the holder peak.` : '';
  const atMost = (t.flags || []).some(f => f.code === 'peak_at_window_start');
  const tokenUrl = `${base}/t/${t.mint}/`;
  const flagCodes = new Set((t.flags || []).map(f => f.code));
  // the notice names the reason; when the reason is a flag its full text is under Flags, once
  const notice = nr ? `<div class="notice notice-flag" role="note"><b>${esc(REASONS[nr.reason] ? REASONS[nr.reason].title : 'Not ranked')}.</b> ${flagCodes.has(nr.reason) ? 'The reason is explained under Flags below.' : esc(nr.text)}</div>` : '';
  const jump = (board.boards.growthExcluded || []).find(x => x.mint === t.mint);
  const step = (board.boards.growthNotes || []).find(x => x.mint === t.mint);
  const notes = (t.flags || []).map(f => `<li><span class="chip chip-flag"><span aria-hidden="true">!</span> ${esc(FLAG_LABEL[f.code] || f.code)}</span> ${esc(f.text)}</li>`);
  if (jump) notes.push(`<li><span class="chip chip-flag"><span aria-hidden="true">!</span> ${esc(JUMP_LABEL)}</span> Left out of Growing while falling: ${esc(jump.text)}</li>`);
  if (step) notes.push(`<li><span class="chip chip-flag"><span aria-hidden="true">!</span> ${esc(FLAG_LABEL.step)}</span> Marked on Growing while falling: ${esc(step.text)}</li>`);
  const timing = timingText(t);
  let html = head({ title, description: desc, url: tokenUrl, image: cardExists ? cardRel : `/cards/${board.week}/og.png`, scripts: ['/js/token.js'], bodyClass: 'page-token', week: board.week, data, base });
  html += topbar('');
  html += `<main id="main">`;
  html += masthead(board, seal, { big: false });
  html += `<article class="wrap token">
<nav class="crumbs" aria-label="Breadcrumb"><a href="${base || '/'}">${archived ? `${esc(weekTitle(board.week))} table` : 'The table'}</a> <span aria-hidden="true">/</span> <span aria-current="page">${esc(t.symbol)}</span></nav>
${archived ? `<p class="notice">This is ${esc(t.symbol)} on the archived ${esc(weekTitle(board.week))} board. ${onLatest ? `<a href="/t/${esc(t.mint)}/">See it in the latest week</a>.` : `It is not tracked on the latest board (${esc(weekTitle(latest))}), so it has no page there. <a href="/">See the latest table</a>.`}</p>` : ''}
<header class="token-head">${crest(t, 96, 'crest-hero')}
<div class="token-id"><p class="kicker">${esc(t.division)} division</p><h1 class="token-name">${esc(t.name)} <span class="token-sym">${esc(t.symbol)}</span></h1>
<div class="badges">${ranked ? `<span class="pos-badge"><b>${t.rank.tied ? '=' : '#'}${t.rank.overall}</b> overall${moveHTML(t.rank.move, { board: 'overall' })}</span><span class="pos-badge"><b>#${t.rank.division}</b> in ${esc(t.division)}</span>` : `<span class="pos-badge pos-none">Not ranked this week</span>`}${archived ? '' : `<button type="button" class="btn btn-quiet btn-follow" data-follow data-mint="${esc(t.mint)}" data-symbol="${esc(t.symbol)}" aria-pressed="false" hidden>Follow</button>`}</div>
${archived ? '' : '<p class="follow-note muted" data-follow-note hidden></p>'}
</div></header>
<div class="token-addr"><span class="label">Token address</span>${addressHTML(t.mint, { label: 'token address' })}
<span class="links"><a href="https://www.coingecko.com/en/coins/${esc(t.coinId)}" rel="noopener" target="_blank">CoinGecko page</a><a href="https://explorer.solana.com/address/${esc(t.mint)}" rel="noopener" target="_blank">Solana Explorer</a></span></div>
${notice}
<p class="lead">${esc(leadText(t))}</p>
<section class="tiles tiles-6" aria-label="Key numbers">
${tile('Kept', t.holders.retention == null ? 'n/a' : `${atMost ? '<small>at most</small> ' : ''}${pct1(t.holders.retention)}%`, `${int(t.holders.now)} of ${int(t.holders.peak)} at the peak`, 'tile-kept')}
${tile('Price fall', t.price.drawdown == null ? 'n/a' : pct1(t.price.drawdown) + '%', t.price.peak ? `${esc(usd(t.price.peak))} on ${longDate(t.price.peakAt)} to ${esc(usd(t.price.now))}${isCut(t) ? `; ${CUT_NOTE}` : ''}` : 'no price in the window')}
${tile('Score', `<b>${score1(t.score)}</b>`, ranked ? 'kept × price fall' : 'not ranked, shown for reference')}
${tile('Holders now', int(t.holders.now), `on ${longDate(t.holders.lastAt)}`)}
${changeTile('7 days', t, t.holders.h1w, 1, t.price.p1w)}
${changeTile('4 weeks', t, t.holders.h4w, 4, t.price.p4w)}
</section>
${timing ? `<p class="timing">${esc(timing)}</p>` : ''}
<section class="token-chart" aria-labelledby="chart-h"><h2 class="section-h" id="chart-h">Holders against price</h2>
${chartBlock({ id: 'tok', m, className: 'chart-main', opts: { title: `${t.symbol}: holders and price as a percent of their peak` }, caption: `Weekly points, Mondays 00:00 UTC. Holders 100 = ${int(t.holders.peak)} (${longDate(t.holders.peakAt)}); ${t.price.peak ? `price 100 = ${esc(usd(t.price.peak))}, the highest daily price in the window (${longDate(t.price.peakAt)})${m.extra ? ', drawn as its own point between the two weeks around it' : ''}` : 'no CoinGecko price in the window, so only holders are drawn'}.${peakNote}${isCut(t) ? ` The ${CUT_NOTE}.` : ''}` })}
<p class="form-line"><span class="label">Form, last 5 weeks</span> ${formHTML(t.holders.form)} <span class="muted">oldest on the left</span></p>
</section>
<section class="token-field" aria-labelledby="field-h"><h2 class="section-h" id="field-h">Against the field</h2>
<p class="field-text">${esc(compareText(t, fadeCompare(board, t.mint, ctx.paths || fadePaths(board))))}</p>
${archived ? '' : `<p class="links field-links"><a href="/fade/">See The fade for every token</a>${vsPartner(board, t.mint) ? `<a href="${vsHref(t.mint, vsPartner(board, t.mint))}">Compare ${esc(t.symbol)} head to head</a>` : ''}</p>`}
</section>
<section class="token-notes" aria-labelledby="flags-h"><h2 class="section-h" id="flags-h">Flags</h2>
${notes.length ? `<ul class="flag-list">${notes.join('')}</ul>` : '<p class="muted">No flags. The holder series has no jump, no sudden drop and no gap.</p>'}
${t.concentration ? `<p class="conc">Top 10 wallets hold <b>${t.concentration.top10.toFixed(1)}%</b> of supply. This is a CoinGecko onchain snapshot ${t.concentration.fetchedAt ? concWhen(board, t.concentration.fetchedAt) : 'read for this week\'s board and stored in the board file, so it does not change during the week'}${t.concentration.at ? `; CoinGecko last updated it ${esc(asOfText(t.concentration.at))}` : ''}.</p>` : ''}
</section>
<section class="share" aria-labelledby="share-h"><h2 class="section-h" id="share-h">Share</h2>
<div class="share-grid">
<div class="share-actions">
${hasCard ? `<a class="btn" href="${cardRel}" download="stickiest-${esc(board.week)}-${esc(t.symbol.toLowerCase().replace(/[^a-z0-9]+/g, ''))}.png">Download card PNG</a>` : `<span class="muted">${archived ? 'Share cards and embeds are made for the latest week.' : 'No card: share cards are made for ranked tokens.'}</span>`}
<button type="button" class="btn" data-copy-link>Copy link</button>
${archived ? '' : `<label class="label" for="embed-code">Embed this token</label>
<textarea id="embed-code" class="embed-code" readonly rows="4" data-embed="/embed/token/${esc(t.mint)}.html">&lt;iframe src="${esc(SITE)}/embed/token/${esc(t.mint)}.html" width="360" height="200" style="border:0" title="${esc(t.symbol)} on ${NAME}" loading="lazy"&gt;&lt;/iframe&gt;</textarea>
<button type="button" class="btn btn-quiet" data-copy-embed>Copy embed snippet</button>`}
</div>
<div class="share-preview">${hasCard ? `<img class="card-img" src="${cardRel}" alt="Share card for ${esc(t.symbol)}: ${esc(t.sentence.split('. ')[0])}." width="1200" height="630" loading="lazy">` : ''}${archived ? '' : `<iframe class="embed-preview" src="/embed/token/${esc(t.mint)}.html" width="360" height="200" title="Embed preview for ${esc(t.symbol)}" loading="lazy"></iframe>`}</div>
</div>
</section>
</article>`;
  html += `</main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- method ----------
// The worked example: OFFICIAL TRUMP when it is ranked with a price, otherwise this week's number one,
// otherwise none (a TRUMP row with no price, or not ranked, must not break the build).
export function workedExample(board) {
  const ok = t => !!(t && t.rank && t.rank.overall && t.price && t.price.drawdown != null && t.price.now != null && t.price.peak != null && t.holders && t.holders.retention != null && t.score != null);
  const trump = board.tokens['6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'];
  if (ok(trump)) return trump;
  const top = board.boards.overall[0] ? board.tokens[board.boards.overall[0]] : null;
  return ok(top) ? top : null;
}

function methodHTML(board, ctx) {
  const { weeks, latest, seal } = ctx;
  const T = workedExample(board);
  const th = board.thresholds;
  const steps = board.universe.steps;
  const stepName = {
    listed_in_categories: 'Listed in the two CoinGecko categories', with_solana_mint: 'With a Solana token address', home_chain_solana: 'Home chain is Solana',
    market_cap_floor: `Market cap at least ${compactUsd(board.universe.minMarketCap)}`, volume_floor: `24 h volume at least ${compactUsd(board.universe.minVolume24h)}`,
    candidates: 'Candidates', not_native_solana: 'Left out: not native to Solana', excluded_category: 'Left out: stablecoin, staked, wrapped, bridged, tokenized, leveraged or LP',
    excluded_wrapper: 'Left out: strategy or asset wrapper (by name or reviewed)', excluded_offensive: 'Left out: offensive name (reviewed by hand)',
    metadata_failed: 'Left out: metadata could not be read', over_cap: 'Left out: over the 600 cap', tracked: 'Tracked this week',
  };
  const maxStep = Math.max(...steps.map(s => s.count));
  const flagCounts = {};
  for (const t of Object.values(board.tokens)) for (const f of t.flags || []) flagCounts[f.code] = (flagCounts[f.code] || 0) + 1;
  const ranked = board.boards.overall.map(m => board.tokens[m]);
  const HL = { '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN': 0, FUAfBo2jgks6gB4Z4LfZkqSZgzNucisEHqnNebaRxM1P: 0, pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn: 0, '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R': 0 };
  if (board.boards.overall[0]) HL[board.boards.overall[0]] = HL[board.boards.overall[0]] ?? -10;
  const points = mapPoints(board, HL);
  const sc = scatterSVG(points, { width: 900, height: 440 });
  const later = ranked.filter(t => t.holders.peakAt && t.price.peakAt && t.holders.peakAt > t.price.peakAt).length;
  const FLAGS = [
    ['too_new', `Fewer than ${th.minWeeks} weekly points with at least ${th.liveHolders} holders.`, 'Not ranked; listed as not ranked yet.'],
    ['small', `Holder peak under ${int(th.minPeakHolders)}.`, 'Not ranked; listed.'],
    ['spike', `After the first ${th.launchRampWeeks} weeks from launch, any week where holders at least ${th.spikeMultiple}x the week before (from at least ${int(th.spikeMinPrev)}).`, `Marked on the row with the date and the multiple. When such a week before the holder peak added ${Math.round((th.spikeShareMark ?? 0.3) * 100)}% or more of the peak, however long before it, the flag says how much.`],
    ['peak_after_spike', `A spike within the ${th.spikeLookbackWeeks} weeks before (or at) the holder peak.`, 'Not ranked: the peak is likely inflated by an airdrop or dust. Listed under Flagged with the reason.'],
    ['sudden_drop', `Any week where holders fall to ${Math.round(th.dropRatio * 100)}% or less of the week before (from at least ${int(th.dropMinPrev)}).`, 'Stays ranked, marked. Often dust accounts being closed.'],
    ['peak_at_window_start', 'The peak is the first point of the data (7 Oct 2024).', 'Stays ranked; kept is an upper bound, shown as "kept at most".'],
    ['history_cut', 'The token traded before CoinGecko\'s holder data begins (7 Oct 2024): its first holder point is that date, with 100 or more holders, and its CoinGecko prices start earlier.', 'Stays ranked; the window starts on 7 Oct 2024, so kept and the price fall are measured from the holder peak and the price high since then.'],
    ['price_short', `CoinGecko prices start more than ${th.priceShortDays} days after the first holder point.`, 'Stays ranked; the price window starts at the first price.'],
    ['price_before_holders', `CoinGecko prices start more than ${th.priceShortDays} days before the first holder point of this mint, and that point is after 7 Oct 2024: most likely the coin moved to a new mint.`, 'Stays ranked; the window starts with the holder data, so earlier prices and highs are not counted.'],
    ['price_outlier', `A run of 1 to ${th.priceGlitchMaxRun || 1} daily prices, each more than ${th.priceOutlierFactor}x away from the days just before and after the run and from the median of the week on each side.`, 'Those days are dropped from the price series and the flag says so.'],
    ['other_chains', 'The coin also exists on other chains (from its CoinGecko platforms).', 'Stays ranked; holder counts are for the Solana token only, and holders on other chains are not counted.'],
    ['launch_peak', `Holder peak within the first ${th.launchPeakWeeks} weeks after launch. Launch is the first week with ${th.liveHolders} holders, or the first CoinGecko price day when the token traded before the holder data starts (7 Oct 2024).`, 'Information only: net counts cannot tell an airdrop from a launch rush.'],
    ['no_price', 'No CoinGecko price in the window.', 'Not ranked; listed.'],
    ['stale', 'The last holder point is older than the board date.', 'Stays ranked; the date is shown.'],
    ['price_stale', `CoinGecko has no daily price for the board date, so the latest one from up to ${th.priceLookbackDays} days earlier is used.`, 'Stays ranked; the date of the price is shown.'],
  ];
  const data = { week: board.week, points };
  let html = head({ title: 'Method', description: 'How Stickiest Communities picks tokens, measures holders kept and price fall, scores them and flags airdrops, dust and thin data.', url: '/method/', image: `/cards/${board.week}/og.png`, scripts: ['/js/method.js'], bodyClass: 'page-method', week: board.week, data });
  html += topbar('method');
  html += `<main id="main">${masthead(board, seal, { big: false })}<article class="wrap prose">
<h1 class="page-h">Method</h1>
<p class="lead">Each week we take every Solana token that clears a size bar, read its weekly holder count and its daily price from CoinGecko up to Monday 00:00 UTC, and ask one question: after the price crashed, how much of the biggest crowd is still holding?</p>
<p>The board is dated by that Monday. Which tokens clear the size bar (market cap and 24 h volume) is read from CoinGecko's markets when the board is built: this board's universe was read on ${esc(asOfText((board.universe && board.universe.takenAt) || board.builtAt))}.</p>

<h2 class="section-h" id="score">The score</h2>
<div class="formula"><p><span class="f-name">Kept</span> = holders now / holder peak</p><p><span class="f-name">Price fall</span> = 1 - price now / highest daily price in the window</p><p><span class="f-name">Score</span> = 100 × kept × price fall, rounded to 1 decimal</p></div>
<p>100 means the holder count is at its peak while the price has fallen to zero. 0 means every holder left, or the price never fell. Only tokens whose price is at least ${Math.round(th.minDrawdown * 100)}% below the window high are on the Stickiest table, so the board stays about tokens that actually crashed. Ties share a position (shown as "=2").</p>
<p>Kept is measured from the all time holder peak, and that peak often comes after the price high: this week it came later for ${int(later)} of the ${int(ranked.length)} ranked tokens. So kept says how much of the biggest crowd is still holding, not how many holders sat through the crash. Every token page says which came first, with the holder count in the week of the price high.</p>
<p>The window starts in the week the token first had ${th.liveHolders} holders in CoinGecko's holder data: holder points are weekly, so it starts the day after the last weekly point under ${th.liveHolders} holders (at most 6 days before the first point with ${th.liveHolders}), which keeps a mid week launch's first trading days in the window. If the CoinGecko price history starts later, the window starts at the first price. CoinGecko's holder data begins on 7 Oct 2024, so for a token that already traded before then the window starts on 7 Oct 2024: both the holder peak and the price high are measured from that date, earlier highs are not counted, and the token carries the "${esc(FLAG_LABEL.history_cut)}" flag (${int(flagCounts.history_cut || 0)} tokens this week). Prices are daily closes at 00:00 UTC, so the price fall is a little smaller than a drawdown measured from an intraday high.</p>

${T ? `<h2 class="section-h" id="example">Worked example: ${esc(T.symbol)}</h2>
<table class="data-table num example"><tbody>
<tr><th scope="row">Holder peak</th><td>${int(T.holders.peak)} in the week of ${longDate(T.holders.peakAt)}</td></tr>
<tr><th scope="row">Holders now</th><td>${int(T.holders.now)} on ${longDate(T.holders.lastAt)}</td></tr>
<tr><th scope="row">Kept</th><td>${int(T.holders.now)} / ${int(T.holders.peak)} = <b>${pct1(T.holders.retention)}%</b></td></tr>
<tr><th scope="row">Price high in the window</th><td>${esc(usd(T.price.peak))} on ${longDate(T.price.peakAt)}</td></tr>
<tr><th scope="row">Price now</th><td>${esc(usd(T.price.now))}</td></tr>
<tr><th scope="row">Price fall</th><td>1 - ${esc(usd(T.price.now))} / ${esc(usd(T.price.peak))} = <b>${pct1(T.price.drawdown)}%</b></td></tr>
<tr><th scope="row">Score</th><td>100 × ${T.holders.retention.toFixed(4)} × ${T.price.drawdown.toFixed(4)} = <b>${score1(T.score)}</b>, position ${T.rank.tied ? '=' : ''}${T.rank.overall}</td></tr>
<tr><th scope="row">From the board</th><td>Kept and price fall are stored in the board to 4 decimals, and the score is computed from exactly those two numbers (rounded half up), so the published board file reproduces every score.</td></tr>
</tbody></table>
<p><a href="/t/${esc(T.mint)}/">See the ${esc(T.symbol)} page and chart</a>.</p>` : ''}

<h2 class="section-h" id="map">The league map</h2>
<p>Every ranked token this week. Further right means a deeper price fall; higher means more holders kept. The stickiest communities sit in the top right corner. The price fall axis is a log scale of the price left, so a 90%, a 99% and a 99.9% fall sit at even steps; on a straight scale more than half of the board would share the last tenth of the width.</p>
<figure class="chart chart-scatter" data-chart="scatter"><div class="chart-plot">${sc.svg}</div><div class="chart-tip" hidden role="status" aria-live="polite"></div>
<figcaption class="chart-cap">${ranked.length} ranked tokens, ${esc(weekTitle(board.week))}. Labelled: this week's #1 and a few tokens from the stories on the home page.${belowNote(points, sc.layout)} Hover or use the arrow keys to read any dot. ${attribution()}.</figcaption>
<details class="table-view"><summary>Show the numbers as a table</summary><div class="table-scroll">${mapTableHTML(points)}</div></details></figure>

<h2 class="section-h" id="other-boards">The other boards</h2>
<ul><li><b>By division</b>: the same rule inside Meme, AI, DeFi, Infrastructure, Gaming and NFT, and Other, from each coin's CoinGecko categories (first match wins, in that order). Categories that only say where a coin was launched or listed (an exchange launchpad or IDO), an index, a fund portfolio or an ecosystem are skipped, and a launchpad protocol's own token counts as DeFi only when no other division matches.</li>
<li><b>Losing holders fastest</b>: the largest holder loss over the last 4 weeks.</li>
<li><b>Growing while falling</b>: holders up over 4 weeks while the price fell over the same 4 weeks; rows with a holder jump in those weeks (a ${th.spikeMultiple}x week, or +${Math.round((th.jumpRatio - 1) * 100)}% or more in one week from at least ${int(th.jumpMinPrev)} holders) are left out, and a row whose gain is mostly one week of +${Math.round((th.stepMarkMin ?? 0.1) * 100)}% or more is marked "one week step".</li>
<li><b>Headline of the week</b>: a new number one if there is one; otherwise the top of Growing while falling if it grew at least 10% with at least ${int(th.headlineMinHolders)} holders and no single week making most of the gain; otherwise the number one that kept its spot.</li>
<li><b>Biggest 4 week mover</b> (the tile on the home page): the largest 4 week holder change among tokens that no flag keeps off the boards, with ${int(th.headlineMinHolders)} or more holders now, no holder jump in those weeks and no single week making most of the change.</li>
<li><b>Movement</b>: ${board.moveBasis && board.moveBasis.published ? `the position on the published ${esc(weekTitle(board.moveBasis.week))} board (the archived, sealed table) minus the position now. A token that was not ranked on that board shows NEW.${board.previous.reconstructed ? ' The sealed board file of this week also stores the positions of last week rebuilt from this week\'s series (previous.positions) and a movement counted from them. The pages, the data files in /data/ (except board.json, the sealed file itself) and the API use the published board instead, and their moveBasis field says so.' : ''}` : `there is no published board for the week before, so last week's board is rebuilt from the same series cut at ${esc(longDate(board.previous.asOf || ''))}, with the same universe and rules.`}</li>
<li><b>Form</b>: the last 5 weekly holder changes: W for +${(th.formStep * 100).toFixed(1)}% or more, L for -${(th.formStep * 100).toFixed(1)}% or less, D in between. Newest on the right.</li></ul>
<p>We use weekly holder points for the 7 day and 4 week changes. The 30 day holder endpoint has missing days, so it is not used for any number.</p>

<h2 class="section-h" id="universe">Which tokens</h2>
<p>${esc(board.universe.rule)}</p>
<ol class="steps">${steps.map(s => `<li class="${/^(not_native|excluded|metadata|over_cap)/.test(s.step) ? 'step-out' : ''}${s.step === 'tracked' ? ' step-final' : ''}"><span class="step-name">${esc(stepName[s.step] || s.step)}</span><span class="step-bar" aria-hidden="true"><span style="width:${((s.count / maxStep) * 100).toFixed(1)}%"></span></span><span class="step-n">${int(s.count)}</span></li>`).join('')}</ol>
<details class="excluded"><summary>The ${(board.universe.excluded || []).length} coins left out, with the reason</summary><div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Symbol</th><th scope="col">Reason</th><th scope="col">Token address</th></tr></thead><tbody>${(board.universe.excluded || []).map(x => `<tr><td>${esc(x.symbol)}</td><td>${esc(x.reason === 'not_native_solana' ? 'Not native to Solana' : x.detail || x.reason)}</td><td>${addressHTML(x.mint, { label: `${x.symbol} token address` })}</td></tr>`).join('')}</tbody></table></div></details>

<h2 class="section-h" id="flags">Flags</h2>
<p>A flag is never silent. Each one is stored in the board with its reason and dates, shown on the row and explained on the token page.</p>
<div class="table-x"><table class="data-table flags-table"><thead><tr><th scope="col">Flag</th><th scope="col">Rule</th><th scope="col">Effect</th><th scope="col" class="num">This week</th></tr></thead><tbody>${FLAGS.map(([code, rule, effect]) => `<tr><td><span class="chip chip-flag"><span aria-hidden="true">!</span> ${esc(FLAG_LABEL[code])}</span></td><td>${esc(rule)}</td><td>${esc(effect)}</td><td class="num">${int(flagCounts[code] || 0)}</td></tr>`).join('')}</tbody></table></div>

<h2 class="section-h" id="limits">Limitations</h2>
<ul>
<li>Holder counts are for the Solana token only. A coin that also lives on other chains (bridged or deployed there) has holders there that are not counted; such rows carry the "${esc(FLAG_LABEL.other_chains)}" flag (${int(flagCounts.other_chains || 0)} tokens this week).</li>
<li>These are net holder counts. If one wallet leaves and another arrives, the count does not move.</li>
<li>Counts can be inflated by airdrops and dust. The spike flags catch the obvious cases, not all of them.</li>
<li>Holder history starts on 7 Oct 2024 at the earliest. For tokens that traded before then, the holder peak and the price high are measured from that date, so an earlier peak or high is not counted; their pages carry the "${esc(FLAG_LABEL.history_cut)}" flag, and when the holder peak is that first week, kept is shown as "kept at most".</li>
<li>Prices are daily closes at 00:00 UTC, not intraday highs.</li>
<li>The top 10 wallet share on token pages is a CoinGecko onchain snapshot read while the board is built (the page gives the date it was fetched). It is stored in the board file (and covered by its seal once the board is sealed), so it does not update during the week.</li>
<li>Kept counts from the holder peak, which often comes after the price high (see the score section above), so it is not the share of holders who held through the crash.</li>
</ul>

<h2 class="section-h" id="data">Data and cost</h2>
<p>All data comes from CoinGecko: the coin list, category market pages, coin records, onchain holder history, daily price history and onchain token info. A weekly run reads about 1,000 CoinGecko answers (${board.stats.tracked} holder histories, ${board.stats.tracked} price histories, plus the universe and metadata, most of them cached between runs). The key stays on the server; this site needs none. ${attribution()}.</p>
<p>Every board is a canonical JSON file. Sealing writes its SHA-256 to Solana as a memo, chained to the previous week's seal (the badge at the top says whether this board is sealed yet). <a href="/verify/">Check a board on the Verify page</a>.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- verify ----------
// the files a visitor needs to run scripts/verify.mjs outside the project folder (it imports the other two)
export const VERIFY_KIT = ['scripts/verify.mjs', 'public/canonical.js', 'public/project.js'];
function verifyHTML(ctx) {
  const { weeks, latest, boards, log } = ctx;
  const addr = sealAddress({ log });
  const rows = weeks.map(w => {
    const b = boards[w.week];
    const rec = sealForBoard(w.week, b.sha);
    return { week: w.week, asOf: w.asOf, sha256: b.sha, bytes: b.bytes, seal: rec ? { cluster: rec.cluster, status: rec.status, sha256: rec.sha256 || null, signature: rec.signature || null, memo: rec.memo || null, slot: rec.slot ?? null, prev: rec.prev || null, signer: rec.signer || null } : null };
  });
  const sealsAll = CLUSTERS.flatMap(c => listSeals(c).map(s => ({ ...s, cluster: c }))).filter(s => s.status === 'confirmed').sort((a, b) => String(b.week).localeCompare(String(a.week)));
  // every seal on mainnet: the devnet explorer link would only distract
  const allMainnet = sealsAll.length > 0 && sealsAll.every(x => x.cluster === 'mainnet-beta');
  const cur = rows[0];
  const data = { weeks: rows, address: addr };
  const origin = SITE || `http://localhost:${config.port}`;
  const kitCmds = [...VERIFY_KIT.map(f => `curl -fsS ${'-'.repeat(2)}create-dirs -o stickiest-verify/${f} ${origin}/verify/kit/${f}`), 'cd stickiest-verify', `node scripts/verify.mjs ${cur.week} ${'-'.repeat(2)}site ${origin}`];
  let html = head({ title: 'Verify', description: 'Recompute the SHA-256 of a weekly board in your browser and compare it with the memo written on Solana.', url: '/verify/', image: `/cards/${latest}/og.png`, scripts: ['/js/verify.js'], bodyClass: 'page-verify', week: latest, data });
  html += topbar('verify');
  html += `<main id="main">${masthead(boards[latest].board, sealForBoard(latest, boards[latest].sha), { big: false })}<article class="wrap prose verify">
<h1 class="page-h">Verify a board</h1>
<p class="lead">Every weekly board is one JSON file. This page downloads it, computes its SHA-256 in your browser and compares the result with the memo written on Solana. You do not need to trust this server: the explorer link and the command line check read the chain directly.</p>
<p class="notice" data-week-notice hidden></p>
<div class="verify-pick"><label for="week-pick" class="label">Week</label><select id="week-pick">${rows.map(r => `<option value="${esc(r.week)}">${esc(weekTitle(r.week))} (${esc(r.week)})</option>`).join('')}</select></div>

<ol class="vsteps">
<li class="vstep" data-step="file"><h2 class="vstep-h"><span class="vnum">1</span> The board file</h2>
<p>Published file: <a data-raw href="/data/${esc(cur.week)}/board.json">/data/${esc(cur.week)}/board.json</a> (<span data-bytes>${int(cur.bytes)}</span> bytes), also served at <a data-api-raw href="/api/boards/${esc(cur.week)}/raw">/api/boards/${esc(cur.week)}/raw</a>.</p>
<dl class="kv"><dt>SHA-256 at build time</dt><dd><code class="hash" data-built>${esc(cur.sha256)}</code></dd>
<dt>SHA-256 computed in your browser</dt><dd><code class="hash" data-computed>Computing...</code></dd>
<dt>Canonical form</dt><dd data-canonical>Checking...</dd></dl>
<p class="result" data-file-result role="status" aria-live="polite"></p>
<p class="muted vnote">This first check only shows that the file you downloaded is intact: it compares it with the hash this site published when it was built. The independent check is step 2, the memo on Solana.</p></li>

<li class="vstep" data-step="seal"><h2 class="vstep-h"><span class="vnum">2</span> The seal on Solana</h2>
<div data-seal-box><p class="muted">Reading the seal record...</p></div></li>

<li class="vstep"><h2 class="vstep-h"><span class="vnum">3</span> The project signer</h2>
${addr ? `<p>Every seal is signed by this address. A memo signed by anyone else does not count.</p><p>${addressHTML(addr, { label: 'signer address' })}</p><p class="links"><a href="https://explorer.solana.com/address/${esc(addr)}" rel="noopener" target="_blank">Signer on Solana Explorer (mainnet)</a>${allMainnet ? '' : `<a href="https://explorer.solana.com/address/${esc(addr)}?cluster=devnet" rel="noopener" target="_blank">Signer on Solana Explorer (devnet)</a>`}</p>` : '<p class="muted">No project signer is configured on this build yet.</p>'}</li>

<li class="vstep"><h2 class="vstep-h"><span class="vnum">4</span> Check it yourself</h2>
<p>The command line check uses Node built ins only (Node 20.12 or newer). It loads the board, recomputes the hash, reads the seal transaction from a public Solana RPC, checks the memo and the signer, and walks the chain of previous seals back to the first one.</p>
<p>Get the script: it is three small files, <a href="/verify/kit/scripts/verify.mjs">scripts/verify.mjs</a>, <a href="/verify/kit/public/canonical.js">public/canonical.js</a> and <a href="/verify/kit/public/project.js">public/project.js</a>. Read them before you run them. These lines download them into a new folder and run the check against this site (curl ships with Windows 10 and later, macOS and Linux):</p>
<div class="cmd-kit"><div class="cmd-kit-bar"><span class="muted">${kitCmds.length} lines. Long lines scroll sideways; Copy all takes every line.</span><button type="button" class="copy" data-copy="${esc(kitCmds.join('\n'))}" data-kit-copy aria-label="Copy all ${kitCmds.length} lines">Copy all</button></div>
<pre class="cmd-block"><code data-kit>${esc(kitCmds.join('\n'))}</code></pre></div>
<p class="muted">The signer the script accepts is the address in public/project.js. To rely on an address you got elsewhere, add <code>${'-'.repeat(2)}wallet</code> followed by that address. Inside a copy of the project folder the shorter commands below work too.</p>
<div class="cmd"><code data-cmd>node scripts/verify.mjs ${esc(cur.week)}</code><button type="button" class="copy" data-copy="node scripts/verify.mjs ${esc(cur.week)}" data-cmd-copy aria-label="Copy command">Copy</button></div>
<div class="cmd"><code data-cmd-site>node scripts/verify.mjs ${esc(cur.week)} --site ${esc(SITE || `http://localhost:${config.port}`)}</code><button type="button" class="copy" data-copy="node scripts/verify.mjs ${esc(cur.week)} --site ${esc(SITE || `http://localhost:${config.port}`)}" data-cmd-site-copy aria-label="Copy command">Copy</button></div></li>

<li class="vstep"><h2 class="vstep-h"><span class="vnum">5</span> The chain of seals</h2>
${sealsAll.length ? `<ol class="chain">${sealsAll.map(s => `<li><b>${esc(s.week)}</b> on ${esc(s.cluster)}: ${addressHTML(s.signature, { label: 'signature', href: `https://explorer.solana.com/tx/${s.signature}${s.cluster === 'mainnet-beta' ? '' : '?cluster=' + s.cluster}` })} <span class="muted">prev: ${s.prev ? addressHTML(s.prev, { label: 'previous seal signature' }) : 'genesis'}</span></li>`).join('')}</ol>` : '<p class="muted">No board has been sealed yet on any cluster. The first seal will carry prev:genesis, and each later seal names the one before it.</p>'}</li>
</ol>
<p>Memo format: <code class="mono-wrap">stickiest/1 board &lt;week&gt; sha256:&lt;64 hex&gt; prev:&lt;previous signature or genesis&gt;</code></p>
<p>${attribution()}. The hash covers every number on the board.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- head to head ----------
// the matchups offered as one click links, each used only if both tokens are on the board; the
// first one that is on the board is the prerendered default
export const MATCHUPS = [
  ['6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', 'FUAfBo2jgks6gB4Z4LfZkqSZgzNucisEHqnNebaRxM1P'], // TRUMP, MELANIA
  ['DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'], // BONK, WIF
  ['CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', '2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump'], // GOAT, PNUT
  ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'], // JUP, RAY
];
export const vsHref = (a, b) => `/vs/?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`;
export function vsPairs(board) {
  const pairs = MATCHUPS.filter(([a, b]) => board.tokens[a] && board.tokens[b]);
  const o = board.boards.overall;
  if (!pairs.length && o.length >= 2) pairs.push([o[0], o[1]]);
  return pairs;
}
// the partner a token page offers: this week's number one, or the number two for the number one
export function vsPartner(board, mint) {
  const o = board.boards.overall.filter(m => m !== mint);
  if (o.length) return o[0];
  return Object.keys(board.tokens).find(m => m !== mint) || null;
}
const withSeries = t => ({ mint: t.mint, symbol: t.symbol, name: t.name, image: t.image, division: t.division, rank: t.rank, score: t.score, holders: t.holders, price: t.price, flags: t.flags, concentration: t.concentration, series: t.series });

function vsHTML(board, ctx) {
  const { weeks, latest, seal } = ctx;
  const pairs = vsPairs(board);
  const rowsList = Object.values(board.tokens).map(t => ({ m: t.mint, s: t.symbol, n: t.name })).sort((x, y) => String(x.s).localeCompare(String(y.s), 'en') || String(x.n).localeCompare(String(y.n), 'en'));
  let html = head({ title: 'Head to head', description: 'Pick any two Solana tokens on this week\'s board and see whose holders stayed after the price fell.', url: '/vs/', image: `/cards/${board.week}/og.png`, scripts: ['/js/vs.js'], bodyClass: 'page-vs', week: board.week,
    data: pairs.length ? { week: board.week, base: '', a: pairs[0][0], b: pairs[0][1], rows: rowsList, tokenA: withSeries(board.tokens[pairs[0][0]]), tokenB: withSeries(board.tokens[pairs[0][1]]), fallback: board.boards.overall[0] || null, fallback2: board.boards.overall[1] || null } : null });
  html += topbar('vs');
  html += `<main id="main">${masthead(board, seal, { big: false })}<article class="wrap vs">
<p class="kicker">Head to head</p>
<h1 class="page-h">Two crowds, one crash</h1>
<p class="lead">Pick any two tokens on this week's board and see whose holders stayed. Holders and price are drawn as a percent of each token's own peak, so a crowd of a million and a crowd of ten thousand share one scale.</p>`;
  if (!pairs.length) {
    html += `<p class="empty">This week's board has fewer than two tokens, so there is nothing to compare.</p></article></main>` + footer(weeks, latest) + end;
    return html;
  }
  const [a, b] = pairs[0].map(m => board.tokens[m]);
  const opt = r => `<option value="${esc(optionLabel(r))}"></option>`;
  html += `<form class="vs-pick" data-vs-form autocomplete="off">
<div class="vs-field"><label class="label" for="vs-a">First token</label><input id="vs-a" class="vs-input" list="vs-list" value="${esc(optionLabel({ s: a.symbol, n: a.name }))}" spellcheck="false" placeholder="Symbol, name or address"></div>
<button type="button" class="btn btn-quiet vs-swap" data-vs-swap aria-label="Swap the two tokens">Swap</button>
<div class="vs-field"><label class="label" for="vs-b">Second token</label><input id="vs-b" class="vs-input" list="vs-list" value="${esc(optionLabel({ s: b.symbol, n: b.name }))}" spellcheck="false" placeholder="Symbol, name or address"></div>
<button type="submit" class="btn vs-go">Compare</button>
<datalist id="vs-list">${rowsList.map(opt).join('')}</datalist>
</form>
<p class="notice notice-flag vs-err" data-vs-err role="alert" hidden></p>
<p class="vs-popular"><span class="label">Matchups</span>${pairs.map(([x, y]) => `<a href="${vsHref(x, y)}">${esc(board.tokens[x].symbol)} v ${esc(board.tokens[y].symbol)}</a>`).join('')}</p>
<section class="vs-body" data-vs-body aria-labelledby="vs-h" aria-live="polite">${duelBodyHTML(withSeries(a), withSeries(b), { align: 'calendar', base: '' })}</section>
<p class="vs-share"><button type="button" class="btn" data-vs-copy>Copy link to this matchup</button> <span class="muted">The link holds both token addresses, so it opens the same pair for anyone.</span></p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- the fade ----------
const pcText = idxPct;
// a median with its middle half under it
const midCell = q => (q && q.med != null ? `<b>${pcText(q.med)}</b><small class="mid">${pcText(q.lo)} to ${pcText(q.hi)}</small>` : 'n/a');
function fadeFigure(c, { id, compact = false } = {}) {
  const m = fadeModel(c);
  const r = linesSVG(m, { width: 720, height: compact ? 300 : 360, id });
  const priced = c.nPriced < c.n ? ` ${c.nPriced} of them have a price in their holder peak week, so the price line uses those.` : '';
  return `<figure class="chart${compact ? ' chart-small' : ''}" data-fade="${c.horizon}">
<div class="chart-legend">${linesLegendHTML(m)}</div>
<div class="chart-plot">${r.svg}</div><div class="chart-tip" hidden role="status" aria-live="polite"></div>
<figcaption class="chart-cap">Each line is the median of the same ${int(c.n)} tokens, every one at least ${c.horizon} weeks past its holder peak; the shaded bands hold the middle half of them. Holders: percent of each token's holder peak. Price: percent of its price in that same peak week.${priced} ${attribution()}.</figcaption>
<details class="table-view"><summary>Show the numbers as a table</summary><div class="table-scroll">${linesTableHTML(m)}</div></details>
</figure>`;
}

function fadeHTML(board, ctx, fd) {
  const { weeks, latest, seal } = ctx;
  const lead = fd.lead;
  const headline = fadeHeadline(lead);
  let html = head({ title: 'The fade', description: headline || 'How holders and price move in the weeks after a Solana token\'s holder peak.', url: '/fade/', image: fs.existsSync(path.join(dirs.dist, 'cards', board.week, 'fade.png')) ? `/cards/${board.week}/fade.png` : `/cards/${board.week}/og.png`, scripts: ['/js/fade.js'], bodyClass: 'page-fade', week: board.week, data: { week: board.week, curves: fd.curves } });
  html += topbar('fade');
  html += `<main id="main">${masthead(board, seal, { big: false })}<article class="wrap prose fade">
<p class="kicker">The fade</p>
<h1 class="page-h">What happens after the holder peak</h1>`;
  if (!lead) {
    html += `<p class="empty">Too few tokens are far enough past their holder peak to draw The fade this week (it needs ${FADE.minCohort} for a ${FADE.horizons[0]} week curve).</p></article></main>` + footer(weeks, latest) + end;
    return html;
  }
  const ex = fd.excluded;
  html += `<p class="lead fade-lead">${esc(headline)}</p>
<p class="fade-intro">Crowds leave slowly; prices leave fast. This page lines up every token on the board at its own holder peak and follows the median week by week, so a token that peaked in January 2025 and one that peaked last spring are measured the same way. ${int(fd.population)} tokens are in it.</p>
<section class="tiles tiles-3" aria-label="The fade in numbers">
${tile(`Holders, ${lead.horizon} weeks on`, pcText(lead.holders.med), `median share of the holder peak; middle half ${pcText(lead.holders.lo)} to ${pcText(lead.holders.hi)}`)}
${tile(`Price, ${lead.horizon} weeks on`, pcText(lead.price.med), `median share of the peak week's price; middle half ${pcText(lead.price.lo)} to ${pcText(lead.price.hi)}`)}
${tile('Tokens in this curve', int(lead.n), `every token at least ${lead.horizon} weeks past its holder peak, of ${int(fd.population)} in The fade`)}
</section>
<div class="vs-align fade-horizons" role="group" aria-label="How many weeks after the peak"><span class="label">Follow for</span>${fd.curves.map(c => `<button type="button" class="div-btn" data-horizon="${c.horizon}" aria-pressed="${c.horizon === lead.horizon}">${c.horizon} weeks <span class="tab-n">${int(c.n)}</span></button>`).join('')}</div>
${fd.curves.map(c => `<div class="fade-panel" data-fade-panel="${c.horizon}"${c.horizon === lead.horizon ? '' : ' hidden'}>${fadeFigure(c, { id: 'fade-' + c.horizon })}</div>`).join('')}
<h2 class="section-h" id="checkpoints">Checkpoints</h2>
<p>Each row uses every token tracked at least that long after its peak, so the rows have different groups; the curve above follows one fixed group.</p>
<div class="table-x"><table class="data-table num fade-table"><thead><tr><th scope="col">Weeks after the holder peak</th><th scope="col">Tokens</th><th scope="col">Holders, median<span class="th-sub">middle half</span></th><th scope="col">Price, median<span class="th-sub">middle half</span></th></tr></thead><tbody>
${fd.checkpoints.map(c => `<tr><td>${c.week}</td><td>${int(c.holders.n)}</td><td>${midCell(c.holders)}</td><td>${midCell(c.price)}</td></tr>`).join('')}
</tbody></table></div>
<h2 class="section-h" id="divisions">By division, ${FADE.divisionWeek} weeks after the peak</h2>
<p>Divisions with fewer than ${FADE.minDivision} tokens that far past their peak get no numbers: a median of a handful says little.</p>
<div class="table-x"><table class="data-table num fade-table"><thead><tr><th scope="col">Division</th><th scope="col">Tokens</th><th scope="col">Holders, median<span class="th-sub">middle half</span></th><th scope="col">Price, median<span class="th-sub">middle half</span></th></tr></thead><tbody>
${fd.divisions.map(d => d.enough ? `<tr><th scope="row">${esc(d.division)}</th><td>${int(d.n)}</td><td>${midCell(d.holders)}</td><td>${midCell(d.price)}</td></tr>` : `<tr><th scope="row">${esc(d.division)}</th><td>${int(d.n)}</td><td colspan="2" class="muted">too few tokens</td></tr>`).join('')}
</tbody></table></div>
<h2 class="section-h" id="read">How to read it</h2>
<ul class="fade-notes">
<li><b>Who is in it.</b> Every tracked token that passes the board's data checks: not too new, at least 2,000 holders at the peak, peak not after a holder jump, with a price. Tokens whose price did not halve are in it too, though they are not on the Stickiest table. ${int(ex.peak_at_data_start || 0)} more are left out because their holder peak is the first week CoinGecko has (7 Oct 2024), so their real peak may be earlier.</li>
<li><b>Survivors only.</b> The board tracks tokens that still have a market cap of $250,000 or more today. Tokens that died are not here, so across every launch the real fade is steeper than this.</li>
<li><b>Net holders.</b> A wallet that leaves and one that arrives cancel out, and dust or airdrops can hold a count up. These are CoinGecko's weekly holder counts, Mondays 00:00 UTC.</li>
<li><b>The holder peak is known in hindsight.</b> Each token's holder peak is its highest weekly count up to this board, so a token in the ${FADE.horizons[FADE.horizons.length - 1]} week curve is one whose holders never beat that peak in the ${FADE.horizons[FADE.horizons.length - 1]} weeks since. Tokens whose crowd is still growing have recent peaks and are only in the shorter curves, so the longer curves lean towards tokens that faded.</li>
<li><b>The price line.</b> Price is measured against the token's own price in its holder peak week, not its all time high, so the two lines start together at 100.</li>
<li><b>Nothing new is fetched.</b> The numbers are computed from the published board file of ${esc(weekTitle(board.week))}, so anyone with <a href="/data/${esc(board.week)}/board.json">the board JSON</a> gets the same result. The computed curves are in <a href="/data/${esc(board.week)}/fade.json">fade.json</a>.</li>
</ul>
${fs.existsSync(path.join(dirs.dist, 'cards', board.week, 'fade.png')) ? `<h2 class="section-h" id="share">Share</h2>
<p class="fade-share"><img class="card-img" src="/cards/${esc(board.week)}/fade.png" alt="Share card: ${esc(headline)}" width="1200" height="630" loading="lazy"></p>
<p class="hero-cta"><a class="btn" href="/cards/${esc(board.week)}/fade.png" download="stickiest-${esc(board.week)}-fade.png">Download card PNG</a> <a class="btn btn-quiet" href="/vs/">Compare two tokens</a> <a class="btn btn-quiet" href="/">Back to the table</a></p>` : '<p class="hero-cta"><a class="btn" href="/">Back to the table</a> <a class="btn btn-quiet" href="/vs/">Compare two tokens</a></p>'}
<p>${attribution()}.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- archive ----------
function weeksHTML(ctx) {
  const { weeks, latest, boards } = ctx;
  let html = head({ title: 'Archive', description: 'Every weekly Stickiest Communities board with its number one.', url: '/weeks/', image: `/cards/${latest}/og.png`, scripts: ['/js/site.js'], bodyClass: 'page-weeks', week: latest });
  html += topbar('weeks');
  html += `<main id="main">${masthead(boards[latest].board, sealForBoard(latest, boards[latest].sha), { big: false })}<article class="wrap">
<h1 class="page-h">Archive</h1><p class="lead">Every weekly board, newest first. Past boards never change once sealed; a correction would be a new seal that points at the old one.</p>
${weeks.length ? `<ol class="weeks">${weeks.map(w => {
    const b = boards[w.week].board;
    const t = w.leader ? b.tokens[w.leader.mint] : null;
    return `<li class="week-card"><div class="week-when"><a class="week-title" href="${w.week === latest ? '/' : `/weeks/${w.week}/`}">${esc(weekTitle(w.week))}</a><span class="muted">as of ${esc(asOfText(w.asOf))}</span></div>
<div class="week-leader">${t ? `<span class="kicker">Number one</span><a class="tok" href="${baseOf(w.week, latest)}/t/${esc(t.mint)}/">${crest(t, 32)}<span class="tok-text"><span class="tok-sym">${esc(t.symbol)}</span><span class="tok-name">${esc(t.name)}</span></span></a><span class="week-score">${score1(t.score)}</span>` : '<span class="muted">No ranked token</span>'}</div>
<div class="week-meta"><span>${int(w.tracked)} tracked, ${int(w.ranked)} ranked</span>${sealBadge(sealForBoard(w.week, boards[w.week].sha), w.week)}</div>
${b.headline ? `<p class="week-head"><span class="kicker">Headline</span> ${esc(b.headline.text)}</p>` : ''}
<p class="links"><a href="${w.week === latest ? '/' : `/weeks/${w.week}/`}">Table</a><a href="/verify/?week=${esc(w.week)}">Verify</a><a href="/data/${esc(w.week)}/board.json">Board JSON</a><a href="/thread/${esc(w.week)}.txt">Text thread</a></p></li>`;
  }).join('')}</ol>` : '<p class="empty">No board built yet. Run npm run report.</p>'}
<p>${attribution()}.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

function notFoundHTML(ctx) {
  const { weeks, latest } = ctx;
  let html = head({ title: 'Not found', description: 'That page is not on the board.', url: '/404.html', image: `/cards/${latest}/og.png`, scripts: ['/js/notfound.js'], bodyClass: 'page-404', week: latest, noindex: true });
  html += topbar('');
  html += `<main id="main"><article class="wrap prose nf">
<p class="kicker nf-kicker">Error 404</p><h1 class="page-h nf-h">That page is not on the board</h1>
<p class="lead" data-nf-text>If you followed a token link, that token may not be in this week's universe: we track native Solana tokens with a market cap of at least $250,000 and 24 h volume of at least $5,000.</p>
<form class="nf-search" data-nf-search role="search"><label for="nf-q" class="label">Find a token by symbol, name or address</label><div class="search-row"><input id="nf-q" type="search" autocomplete="off" spellcheck="false" placeholder="e.g. BONK or a token address"><button class="btn" type="submit">Find</button></div></form>
<ul class="nf-results" data-nf-results></ul>
<p><a class="btn" href="/">Back to the table</a> <a class="btn btn-quiet" href="/#not-ranked">See tokens not ranked</a></p>
<p>${attribution()}.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- the top 10 widget page ----------
function widgetHTML(board, ctx) {
  const { weeks, latest, seal } = ctx;
  const snippet = theme => `<iframe src="${SITE}/embed/top10.html${theme ? '?theme=' + theme : ''}" width="360" height="420" style="border:0" title="Top 10 on ${NAME}" loading="lazy"></iframe>`;
  let html = head({ title: 'Top 10 widget', description: `Put this week's ten stickiest Solana communities on your own site with one iframe.`, url: '/widget/', image: `/cards/${board.week}/og.png`, scripts: ['/js/site.js'], bodyClass: 'page-widget', week: board.week });
  html += topbar('');
  html += `<main id="main">${masthead(board, seal, { big: false })}<article class="wrap prose widget">
<h1 class="page-h">Top 10 widget</h1>
<p class="lead">This week's ten stickiest tokens in a 360 x 420 box for your own site. It updates when a new board is published, links back to each token page and names CoinGecko as the source.</p>
<div class="share-grid">
<div class="share-actions">
<label class="label" for="widget-code">Embed snippet</label>
<textarea id="widget-code" class="embed-code" readonly rows="4">${esc(snippet(''))}</textarea>
<button type="button" class="btn" data-copy="${esc(snippet(''))}">Copy embed snippet</button>
<p class="muted">The widget follows the reader's light or dark setting. To fix it to one, add <code>?theme=light</code> or <code>?theme=dark</code> to the address in the snippet. Each token page has its own 360 x 200 widget under Share.</p>
</div>
<div class="share-preview"><iframe class="embed-preview" src="/embed/top10.html" width="360" height="420" title="Preview of the top 10 widget" loading="lazy"></iframe></div>
</div>
<p>${attribution()}.</p>
</article></main>`;
  html += footer(weeks, latest);
  return html + end;
}

// ---------- embeds ----------
function embedHead(title) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/css/embed.css"><script src="/js/theme.js"></script></head>`;
}
// the short reason a token has no position, for the embed (the token page explains it in full)
export function notRankedWhy(board, t) {
  const nr = (board.notRanked || []).find(n => n.mint === t.mint);
  const r = nr && REASONS[nr.reason];
  return r ? (/^(Not|Flagged)/.test(r.title) ? r.title : `Not ranked: ${r.short.toLowerCase()}`) : 'Not ranked this week';
}
function embedTokenHTML(board, t) {
  const m = chartModel(t, { mode: 'peak' });
  const ranked = !!t.rank.overall;
  const spark = drawable(m) ? chartSVG(m, { width: 136, height: 64, compact: true, id: 'e' }).svg : '';
  return embedHead(`${t.symbol} on ${NAME}`) + `<body class="embed embed-token"><a class="e-card" href="${esc(SITE)}/t/${esc(t.mint)}/" target="_blank" rel="noopener">
<div class="e-top">${crest(t, 36)}<div class="e-id"><b>${esc(t.symbol)}</b><span>${esc(t.name)}</span></div><div class="e-pos">${ranked ? `<b>${t.rank.tied ? '=' : '#'}${t.rank.overall}</b><span>stickiest</span>` : '<span>not ranked</span>'}</div></div>
<div class="e-mid"><div class="e-stats"><div><span class="e-l">Kept</span><b>${pct1(t.holders.retention)}%</b></div><div><span class="e-l">Price fall</span><b>${t.price.drawdown == null ? 'n/a' : pct1(t.price.drawdown) + '%'}</b></div>${ranked ? `<div><span class="e-l">Score</span><b>${score1(t.score)}</b></div>` : ''}</div><div class="e-spark" aria-hidden="true">${spark}</div></div>
${!ranked ? `<p class="e-note e-why">${esc(notRankedWhy(board, t))}</p>` : t.holders.retention < 1 && t.holders.peakAt && t.price.peakAt && t.holders.peakAt > t.price.peakAt ? `<p class="e-note">Holder peak ${longDate(t.holders.peakAt)}, after the price high.</p>` : ''}
<div class="e-foot"><span>${esc(weekTitle(board.week))} <span class="e-key e-kh"></span>holders <span class="e-key e-kp"></span>price</span><span>${NAME}</span></div></a>
<p class="e-attr">${attribution()}</p></body></html>\n`;
}
function embedTop10HTML(board) {
  const rows = board.boards.overall.slice(0, 10).map(m => board.tokens[m]);
  return embedHead(`Top 10 on ${NAME}`) + `<body class="embed embed-top"><div class="e-card">
<div class="e-head"><a href="${esc(SITE)}/" target="_blank" rel="noopener"><b>${NAME}</b></a><span>${esc(weekTitle(board.week))}: kept × price fall</span></div>
<div class="e-cols" aria-hidden="true"><span>Token</span><span class="e-kept">Kept</span><b>Score</b></div>
<ol class="e-list">${rows.map(t => `<li><span class="e-n">${t.rank.tied ? '=' : ''}${t.rank.overall}</span>${crest(t, 22)}<a href="${esc(SITE)}/t/${esc(t.mint)}/" target="_blank" rel="noopener">${esc(t.symbol)}</a><span class="e-kept"><span class="sr">kept </span>${pct1(t.holders.retention)}%</span><b><span class="sr">score </span>${score1(t.score)}</b></li>`).join('')}</ol>
<p class="e-attr">${attribution()} <a href="${esc(SITE)}/" target="_blank" rel="noopener">Full table</a></p></div></body></html>\n`;
}

// ---------- assets ----------
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

// The fade of one board (src/fade.mjs), computed once per build
const fadeCache = new WeakMap();
export function fadeFor(board) {
  if (!fadeCache.has(board)) fadeCache.set(board, fadeData(board));
  return fadeCache.get(board);
}

export async function buildSite({ cards = true, log = console.log } = {}) {
  if (!SITE) log('build: WARNING: SITE_URL is not set. Pages get no canonical link and no share image URL, embeds link back with relative URLs and the thread names no link. Set SITE_URL to the public origin before building the copy you ship.');
  const weekList = listWeeks();
  copyDir(PUBLIC, dirs.dist);
  if (!weekList.length) {
    write('index.html', head({ title: NAME, description: TAGLINE, url: '/' }) + topbar('home') + `<main id="main"><div class="wrap prose"><h1 class="page-h">${NAME}</h1><p class="lead">No board built yet. Run npm run report.</p><p>${attribution()}.</p></div></main>` + end);
    log('build: no boards yet; wrote the empty home page');
    return { weeks: 0 };
  }
  const boards = {};
  for (const w of weekList) {
    const bytes = readBoardBytes(w);
    // the data products of every week (board.json byte for byte, and index.json, the token files and
    // the thread from the public view) are written again on every build, so they always match the
    // pages built from the same code
    exportWeek(w);
    boards[w] = { board: JSON.parse(bytes.toString('utf8')), sha: sha256(bytes), bytes: bytes.length };
  }
  // movement on the pages compares with the published board of the week before when the site has it
  for (const w of weekList) applyPublishedMoves(boards[w].board, boards);
  const weeks = writeWeeks();
  const latest = weekList[0];

  if (cards) {
    try {
      const { buildCards } = await import('./cards.mjs');
      const n = await buildCards({ boards: weekList.map(w => boards[w].board), latest, log, seals: Object.fromEntries(weekList.map(w => [w, sealForBoard(w, boards[w].sha)])) });
      log(`build: ${n} card images`);
    } catch (e) { log(`build: cards skipped (${e.message})`); }
  }

  for (const w of weekList) {
    const board = boards[w].board;
    const ctx = { weeks, latest, seal: sealForBoard(w, boards[w].sha), boards, paths: fadePaths(board) };
    write(path.join('data', w, 'table.json'), JSON.stringify(tableData(board)));
    write(path.join('data', w, 'fade.json'), JSON.stringify(fadeFor(board)));
    if (w === latest) {
      write('index.html', homeHTML(board, ctx));
      write('method/index.html', methodHTML(board, ctx));
      write('embed/top10.html', embedTop10HTML(board));
      const tdir = path.join(dirs.dist, 't');
      fs.rmSync(tdir, { recursive: true, force: true });
      fs.rmSync(path.join(dirs.dist, 'embed', 'token'), { recursive: true, force: true });
      for (const t of Object.values(board.tokens)) {
        write(path.join('t', t.mint, 'index.html'), tokenHTML(board, t, ctx));
        write(path.join('embed', 'token', t.mint + '.html'), embedTokenHTML(board, t));
      }
      // the latest week lives at / and /t/; /weeks/<latest>/ is the same board, so it just points there
      fs.rmSync(path.join(dirs.dist, 'weeks', w, 't'), { recursive: true, force: true });
      write(path.join('weeks', w, 'index.html'), homeHTML(board, ctx));
    } else {
      // an archived week keeps its own table and token pages, so its rows never open newer numbers
      write(path.join('weeks', w, 'index.html'), homeHTML(board, ctx));
      fs.rmSync(path.join(dirs.dist, 'weeks', w, 't'), { recursive: true, force: true });
      for (const t of Object.values(board.tokens)) write(path.join('weeks', w, 't', t.mint, 'index.html'), tokenHTML(board, t, ctx));
    }
  }
  const ctx = { weeks, latest, boards, log };
  {
    const lb = boards[latest].board;
    const lctx = { weeks, latest, seal: sealForBoard(latest, boards[latest].sha), boards };
    write('vs/index.html', vsHTML(lb, lctx));
    write('fade/index.html', fadeHTML(lb, lctx, fadeFor(lb)));
    write('widget/index.html', widgetHTML(lb, lctx));
  }
  // the verify script and the two files it imports, for visitors who want to run the check themselves
  for (const f of VERIFY_KIT) {
    const dst = path.join(dirs.dist, 'verify', 'kit', f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), dst);
  }
  write('verify/index.html', verifyHTML(ctx));
  write('weeks/index.html', weeksHTML(ctx));
  write('404.html', notFoundHTML(ctx));
  write('robots.txt', 'User-agent: *\nAllow: /\n');
  log(`build: ${weekList.length} week(s), ${Object.keys(boards[latest].board.tokens).length} token pages, latest ${latest}`);
  return { weeks: weekList.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cards = !process.argv.includes('--no-cards');
  buildSite({ cards }).catch(e => { console.error('build failed:', e.message); process.exit(1); });
}

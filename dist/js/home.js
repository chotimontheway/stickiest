// Home page: the hero chart, the rival charts and the league table (tabs, divisions, search, show all).
// The state lives in the URL hash, for example #tab=growth or #tab=division&div=meme&q=bonk&all=1.
import { pageData, reducedMotion, markLoadedCrests } from './site.js';
import { chartModel, mountChart } from './chart.js';
import { mountScatter } from './scatter.js';
import { rowHTML, crest } from './views.js';
import { esc, slug, DIVISIONS, REASONS } from './format.js';
import { mountLines } from './lines.js';
import { fadeModel } from './fadeview.js';

const data = pageData() || {};
const week = document.body.dataset.week;
// '' on the latest week, /weeks/<week> on an archived board: rows open that week's token pages
const base = document.body.dataset.base || '';

// ---------- charts ----------
const heroFig = document.querySelector('[data-chart="hero"]');
if (heroFig && data.hero) {
  const m = chartModel(data.hero.token, { mode: data.hero.mode, from: 4 });
  mountChart(heroFig, m, { gap: true, gapLines: data.hero.gapLines, animate: !reducedMotion(), id: 'hero', title: `${data.hero.token.symbol}: holders and price`, heightFor: w => (w < 520 ? 240 : 330) });
}
const mapFig = document.querySelector('[data-chart="hero-map"]');
if (mapFig && data.heroMap) mountScatter(mapFig, data.heroMap.points, { medians: data.heroMap.medians, base, heightFor: w => (w < 520 ? 320 : 400), title: 'Every ranked token: price fall against the share of the holder peak still holding, with the medians marked' });
(data.rivals || []).forEach((t, i) => {
  const fig = document.querySelector(`[data-chart="rival${i}"]`);
  if (fig) mountChart(fig, chartModel(t, { mode: 'peak' }), { id: 'rival' + i, title: `${t.symbol}: holders and price as a percent of peak`, heightFor: w => (w < 400 ? 210 : 250) });
});

// ---------- table ----------
const TABS = {
  stickiest: 'Ranked by score: the share of peak holders still holding, times the share of price lost. Only tokens whose price is at least half below its high in the window.',
  division: 'The same rule inside each division. Divisions come from CoinGecko categories.',
  scatter: 'The most holders lost over the last 4 weeks.',
  growth: 'Holders up over the last 4 weeks while the price fell. Rows with a holder jump (+50% or more in one week) inside those weeks are left out; a gain that is mostly one week of +10% or more is marked "one week step".',
};
const tabs = [...document.querySelectorAll('[role="tab"]')];
const tabStrip = document.querySelector('.tabs');
const panel = document.getElementById('board-panel');
const rowsEl = document.querySelector('[data-rows]');
const tableEl = document.querySelector('[data-table]');
const noteEl = document.querySelector('[data-note]');
const moreBtn = document.querySelector('[data-more]');
const emptyEl = document.querySelector('[data-empty]');
const divsEl = document.querySelector('[data-divs]');
const searchForm = document.querySelector('[data-search]');
const input = document.getElementById('q');
const divSlugs = DIVISIONS.map(slug);
const excludedEl = document.querySelector('[data-excluded]');
// the 20 rows built into the page, put back when the default view returns before the full table loads
const prerendered = rowsEl.innerHTML;
const prerenderedMore = moreBtn.textContent;

let table = null, loading = null, failed = false;
const state = readHash();

function readHash() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  const tab = TABS[p.get('tab')] ? p.get('tab') : 'stickiest';
  const div = divSlugs.includes(p.get('div')) ? p.get('div') : null;
  return { tab, div, q: (p.get('q') || '').slice(0, 64), all: p.get('all') === '1' };
}
function writeHash() {
  const p = new URLSearchParams();
  if (state.tab !== 'stickiest') p.set('tab', state.tab);
  if (state.tab === 'division' && state.div) p.set('div', state.div);
  if (state.q) p.set('q', state.q);
  if (state.all) p.set('all', '1');
  const h = p.toString();
  const url = location.pathname + location.search + (h ? '#' + h : '');
  if (url !== location.pathname + location.search + location.hash) history.replaceState(null, '', url);
}
const isDefault = () => state.tab === 'stickiest' && !state.q && !state.all;

function load() {
  if (table) return Promise.resolve(table);
  if (!loading) {
    loading = fetch(`/data/${week}/table.json`, { headers: { accept: 'application/json' } })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(j => { table = j; failed = false; return j; })
      .catch(e => { failed = true; loading = null; throw e; });
  }
  return loading;
}

function skeleton(n = 8) {
  rowsEl.innerHTML = Array.from({ length: n }, () => '<tr class="row row-skel" aria-hidden="true"><td colspan="9"><span class="skel"></span></td></tr>').join('');
  panel.setAttribute('aria-busy', 'true');
  moreBtn.hidden = true;
  emptyEl.hidden = true;
}

function listFor() {
  const b = table.boards;
  if (state.tab === 'stickiest') return { mints: b.overall, pos: r => r.ro, tied: r => r.tied, move: true, focus: 'score' };
  if (state.tab === 'scatter') return { mints: b.scatter, pos: (r, i) => i + 1, tied: () => false, move: false, focus: 'h4' };
  if (state.tab === 'growth') return { mints: b.growth, pos: (r, i) => i + 1, tied: () => false, move: false, focus: 'h4' };
  const name = DIVISIONS[divSlugs.indexOf(state.div || divSlugs.find(s => (b.divisions[DIVISIONS[divSlugs.indexOf(s)]] || []).length))];
  const mints = b.divisions[name] || [];
  // a tie inside a division shows as "=2", the same as on the overall board
  const count = new Map();
  for (const m of mints) { const r = table.rows[m]; if (r) count.set(r.rd, (count.get(r.rd) || 0) + 1); }
  return { mints, pos: r => r.rd, tied: r => (count.get(r.rd) || 0) > 1, move: false, focus: 'score', division: name };
}

const norm = s => String(s || '').toLowerCase();
function matches(r, q) {
  if (!q) return true;
  const n = norm(q);
  return norm(r.s).includes(n) || norm(r.n).includes(n) || r.m.toLowerCase() === n || (q.length >= 6 && r.m.includes(q));
}

// the tab strip and the division chips scroll sideways on a phone: keep the selected one in view and
// fade the edge that has more
function reveal(strip, el) {
  if (!strip || !el) return;
  const l = el.offsetLeft - strip.offsetLeft, r = l + el.offsetWidth;
  if (l < strip.scrollLeft) strip.scrollLeft = Math.max(0, l - 24);
  else if (r > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = r - strip.clientWidth + 24;
  updateFade();
}
const revealTab = tab => reveal(tabStrip, tab);
function fadeOf(strip) {
  if (!strip || strip.hidden) return;
  strip.classList.toggle('fade-left', strip.scrollLeft > 2);
  strip.classList.toggle('fade-right', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
}
function updateFade() { fadeOf(tabStrip); fadeOf(divsEl); }
for (const strip of [tabStrip, divsEl]) if (strip) strip.addEventListener('scroll', updateFade, { passive: true });
window.addEventListener('resize', updateFade);

const FOCUS = { stickiest: 'score', division: 'score', scatter: 'h4', growth: 'h4' };
function markSort(focus) {
  tableEl.classList.toggle('focus-h4', focus === 'h4');
  for (const th of tableEl.querySelectorAll('thead th')) th.classList.remove('is-sort');
  const sortTh = tableEl.querySelector(focus === 'h4' ? 'thead .c-h4' : 'thead .c-score');
  if (sortTh) sortTh.classList.add('is-sort');
}

function render({ animate = true } = {}) {
  // tabs
  for (const t of tabs) {
    const on = t.dataset.tab === state.tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on) revealTab(t);
  }
  // the sort mark follows the tab at once, also while the full table is still loading
  markSort(FOCUS[state.tab]);
  panel.setAttribute('aria-labelledby', 'tab-' + state.tab);
  noteEl.textContent = TABS[state.tab];
  divsEl.hidden = state.tab !== 'division';
  updateFade();
  if (input && input.value !== state.q) input.value = state.q;
  renderExcluded();

  if (!table) {
    if (isDefault()) {
      // the prerendered first 20 rows, also after an error on another tab cleared them
      if (rowsEl.innerHTML !== prerendered) { rowsEl.innerHTML = prerendered; markLoadedCrests(rowsEl); }
      panel.removeAttribute('aria-busy');
      emptyEl.hidden = true;
      moreBtn.hidden = false;
      moreBtn.textContent = prerenderedMore;
      return;
    }
    if (failed) return showError();
    skeleton();
    load().then(() => render({ animate })).catch(showError);
    return;
  }
  panel.removeAttribute('aria-busy');
  const L = listFor();
  if (state.tab === 'division') {
    const cur = slug(L.division || '');
    for (const b of divsEl.querySelectorAll('[data-div]')) b.setAttribute('aria-pressed', String(b.dataset.div === cur));
  }
  const all = L.mints.map((m, i) => ({ r: table.rows[m], i })).filter(x => x.r);
  const found = all.filter(x => matches(x.r, state.q));
  const shown = state.all || state.q ? found : found.slice(0, state.tab === 'division' ? 10 : 20);
  markSort(L.focus);
  tableEl.querySelector('caption').textContent = `${document.querySelector(`#tab-${state.tab}`).firstChild.textContent.trim()}${L.division ? ': ' + L.division : ''}`;
  // on Growing while falling, a gain that is mostly one week gets a "one week step" mark
  const steps = state.tab === 'growth' ? new Map((table.growthNotes || []).map(x => [x.m, x])) : new Map();
  rowsEl.innerHTML = shown.map(({ r, i }) => rowHTML(r, { pos: L.pos(r, i), tied: L.tied(r), showMove: L.move, focus: L.focus, first: L.move && r.ro === 1, base, extra: steps.has(r.m) ? [[steps.get(r.m).reason, steps.get(r.m).text]] : [] })).join('');
  markLoadedCrests(rowsEl);
  if (animate && !reducedMotion()) { rowsEl.classList.remove('fade'); void rowsEl.offsetWidth; rowsEl.classList.add('fade'); }
  // empty and more
  if (!found.length) {
    emptyEl.hidden = false;
    emptyEl.innerHTML = state.q ? emptySearch(state.q) : 'No token qualifies for this board this week.';
  } else emptyEl.hidden = true;
  const hiddenCount = found.length - shown.length;
  moreBtn.hidden = hiddenCount <= 0;
  moreBtn.textContent = `Show all ${found.length}`;
}

// never silent: under Growing while falling, the rows left out for a holder jump, with the reason
function renderExcluded() {
  if (!excludedEl) return;
  const list = state.tab === 'growth' && table ? (table.growthExcluded || []) : [];
  excludedEl.hidden = !list.length;
  excludedEl.innerHTML = list.length ? `<p><b>Left out of this board (${list.length}):</b></p>` + list.map(x => `<p><a href="${esc(base)}/t/${esc(x.m)}/">${esc(x.s || x.m)}</a>: ${esc(x.text)}</p>`).join('') : '';
}

function emptySearch(q) {
  const other = Object.values(table.rows).filter(r => matches(r, q)).slice(0, 6);
  const nr = table.notRanked.filter(n => matches({ s: n.s, n: n.n, m: n.m }, q));
  let html = `No token on this board matches "${esc(q)}".`;
  if (other.length) {
    html += ' Tracked tokens that match: ' + other.map(r => {
      const why = nr.find(n => n.m === r.m);
      return `<a href="${esc(base)}/t/${esc(r.m)}/">${esc(r.s)}</a>${why ? ` (${esc((REASONS[why.reason] || {}).short || 'not ranked')})` : ''}`;
    }).join(', ') + '.';
  } else html += ' It may be outside this week\'s universe; see the <a href="/method/#universe">Method page</a> for the rule.';
  return html;
}

function showError() {
  panel.removeAttribute('aria-busy');
  rowsEl.innerHTML = '';
  emptyEl.hidden = false;
  emptyEl.innerHTML = 'Could not load the full table just now. <button type="button" class="link-btn" data-retry>Try again</button>';
  moreBtn.hidden = true;
}

function setState(patch, opts) {
  Object.assign(state, patch);
  writeHash();
  render(opts);
}

tabs.forEach((t, k) => {
  t.addEventListener('click', () => setState({ tab: t.dataset.tab, all: false }));
  t.addEventListener('keydown', e => {
    let j = null;
    if (e.key === 'ArrowRight') j = (k + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') j = (k - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabs.length - 1;
    if (j == null) return;
    e.preventDefault();
    tabs[j].focus();
    setState({ tab: tabs[j].dataset.tab, all: false });
  });
});
divsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-div]');
  if (b) setState({ div: b.dataset.div, all: false });
});
moreBtn.addEventListener('click', () => setState({ all: true }, { animate: false }));
// Try again always asks for the table again, whatever the tab (render alone sent no request on the default tab)
emptyEl.addEventListener('click', e => {
  if (!e.target.closest('[data-retry]')) return;
  failed = false;
  if (!isDefault()) skeleton();
  load().then(() => render()).catch(() => { if (isDefault()) render(); else showError(); });
});
let typing;
input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => setState({ q: input.value.trim().slice(0, 64) }, { animate: false }), 120); });
searchForm.addEventListener('submit', e => {
  e.preventDefault();
  setState({ q: input.value.trim().slice(0, 64) }, { animate: false });
  // Enter on a full address, or on a symbol that exactly one tracked token has, opens the token page;
  // a symbol two tokens share stays on the filtered table so the reader can pick one
  if (table && state.q) {
    const q = state.q;
    const rows = Object.values(table.rows);
    const byAddress = rows.find(r => r.m === q);
    const bySymbol = rows.filter(r => norm(r.s) === norm(q));
    const exact = byAddress || (bySymbol.length === 1 ? bySymbol[0] : null);
    if (exact) location.href = `${base}/t/${exact.m}/`;
  }
});
window.addEventListener('hashchange', () => { Object.assign(state, readHash()); render(); });

// start: render the state from the URL, and fetch the full table in the background
render({ animate: false });
if (!table) load().then(() => { if (!isDefault()) render({ animate: false }); }).catch(() => { if (!isDefault()) showError(); });
if (state.q || state.tab !== 'stickiest') document.getElementById('table').scrollIntoView();

export { crest };

// the fade teaser at the end of the page
const fadeFig = document.querySelector('[data-fade]');
if (fadeFig && data.fade) mountLines(fadeFig, fadeModel(data.fade), { id: 'home-fade', heightFor: w => (w < 520 ? 240 : 300) });

// ---------- the watchlist (this browser only) ----------
import { readStored, writeStored, sinceText } from './watch.js';
const watchEl = document.querySelector('[data-watch]');
async function paintWatch() {
  if (!watchEl) return;
  const list = readStored();
  if (!list.length) { watchEl.hidden = true; return; }
  const body = watchEl.querySelector('[data-watch-rows]');
  let now;
  try { now = await load(); } catch { return; }
  // the boards of the weeks the tokens were followed, for the change since
  // only weeks this site has a board for (weeks.json), so a week that is gone is never requested
  let known = [];
  try { known = (await (await fetch('/data/weeks.json')).json()).map(w => w.week); } catch { known = []; }
  const weeks = [...new Set(list.map(e => e.week).filter(w => w !== week && known.includes(w)))];
  const then = {};
  await Promise.all(weeks.map(w => fetch(`/data/${encodeURIComponent(w)}/table.json`).then(r => (r.ok ? r.json() : null)).then(j => { then[w] = j; }).catch(() => { then[w] = null; })));
  body.replaceChildren();
  const tmp = document.createElement('tbody');
  for (const e of list) {
    const r = now.rows[e.m];
    const old = then[e.week] && then[e.week].rows ? then[e.week].rows[e.m] : null;
    let html = '';
    if (r) html += rowHTML(r, { pos: r.ro, tied: r.tied, base });
    html += `<tr class="watch-since"><td colspan="9"><span class="watch-text"></span> <button type="button" class="watch-x" data-unwatch="${esc(e.m)}">Unfollow<span class="sr"> ${esc(r ? r.s : e.s)}</span></button></td></tr>`;
    tmp.innerHTML = html;
    const text = tmp.querySelector('.watch-text');
    text.textContent = (r ? '' : `${e.s || 'A token'}: `) + sinceText(e, r, old, week, { boardMissing: e.week !== week && !then[e.week] });
    body.append(...tmp.children);
  }
  markLoadedCrests(body);
  const n = watchEl.querySelector('[data-watch-n]');
  if (n) n.textContent = String(list.length);
  watchEl.hidden = false;
}
if (watchEl) {
  watchEl.addEventListener('click', e => {
    const b = e.target.closest('[data-unwatch]');
    if (!b) return;
    writeStored(readStored().filter(x => x.m !== b.dataset.unwatch));
    paintWatch();
  });
  paintWatch();
  // another tab followed or unfollowed a token
  window.addEventListener('storage', ev => { if (ev.key === 'stk-watch') paintWatch(); });
}

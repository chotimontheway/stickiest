// Head to head page: pick two tokens of the latest board; the URL (?a=<address>&b=<address>&align=peak)
// holds the pair so it can be shared. The default pair is prerendered by the builder.
import { pageData, copyText, flash, markLoadedCrests } from './site.js';
import { duelBodyHTML, duelModel, resolveToken, optionLabel } from './duel.js';
import { mountLines } from './lines.js';

const data = pageData() || {};
const rows = data.rows || [];
const form = document.querySelector('[data-vs-form]');
const body = document.querySelector('[data-vs-body]');
const err = document.querySelector('[data-vs-err]');
const inA = document.getElementById('vs-a'), inB = document.getElementById('vs-b');
const byMint = new Map(rows.map(r => [r.m, r]));
const cache = new Map();
let state = { a: data.a, b: data.b, align: 'calendar' };
let tokens = { a: data.tokenA || null, b: data.tokenB || null };
let mounted = [];

async function load(mint) {
  if (cache.has(mint)) return cache.get(mint);
  const p = fetch(`/data/${encodeURIComponent(data.week)}/t/${encodeURIComponent(mint)}.json`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(j => j.token);
  cache.set(mint, p);
  p.catch(() => cache.delete(mint));
  return p;
}
if (tokens.a) cache.set(tokens.a.mint, Promise.resolve(tokens.a));
if (tokens.b) cache.set(tokens.b.mint, Promise.resolve(tokens.b));

function showError(text) {
  if (!err) return;
  err.textContent = text || '';
  err.hidden = !text;
}

function mountCharts() {
  for (const m of mounted) m.destroy();
  mounted = [];
  const pairs = [['vs-h-chart', 'holders'], ['vs-p-chart', 'price']];
  for (const [id, metric] of pairs) {
    const fig = body.querySelector(`[data-lines="${id}"]`);
    if (!fig) continue;
    const m = duelModel(tokens.a, tokens.b, { metric, align: state.align });
    const h = mountLines(fig, m, { id, heightFor: w => (w < 520 ? 240 : 300) });
    if (h) mounted.push(h);
  }
}

function paint() {
  body.innerHTML = duelBodyHTML(tokens.a, tokens.b, { align: state.align, base: data.base || '' });
  markLoadedCrests(body);
  mountCharts();
  document.title = `${tokens.a.symbol} v ${tokens.b.symbol} | Head to head | Stickiest Communities`;
}

function urlFor(s) {
  const q = new URLSearchParams({ a: s.a, b: s.b });
  if (s.align === 'peak') q.set('align', 'peak');
  return `${location.pathname}?${q}`;
}

// Only the newest go() call may paint (review of 2026-12-14: a slow pair change that resolved after a
// quicker align click painted the old alignment). `want` is the newest state asked for, so a toggle
// clicked while a pair is still loading applies to that pair.
let seq = 0, want = null;
const latest = () => want || state;
async function go(next, { push = true, keepError = false } = {}) {
  if (next.a === next.b) { showError('Pick two different tokens.'); return; }
  if (!keepError) showError('');
  const id = ++seq;
  want = next;
  body.classList.add('is-stale');
  try {
    const [a, b] = await Promise.all([load(next.a), load(next.b)]);
    if (id !== seq) return;
    tokens = { a, b };
    state = next;
    paint();
    if (push) history.pushState(state, '', urlFor(state));
    else history.replaceState(state, '', urlFor(state));
    inA.value = optionLabel(byMint.get(state.a) || { s: a.symbol, n: a.name });
    inB.value = optionLabel(byMint.get(state.b) || { s: b.symbol, n: b.name });
  } catch {
    if (id === seq) showError('Could not load the token data. Check the connection and try again.');
  } finally {
    if (id === seq) { body.classList.remove('is-stale'); want = null; }
  }
}

function fromUrl() {
  const q = new URLSearchParams(location.search);
  const a = q.get('a'), b = q.get('b');
  const next = { a: state.a, b: state.b, align: q.get('align') === 'peak' ? 'peak' : 'calendar' };
  const bad = [];
  if (a) { if (byMint.has(a)) next.a = a; else bad.push(a); }
  if (b) { if (byMint.has(b)) next.b = b; else bad.push(b); }
  // a pair given only by its first token gets a partner that is not itself
  if (next.a === next.b) next.b = data.fallback && data.fallback !== next.a ? data.fallback : data.fallback2;
  return { next, bad };
}

if (form && body && rows.length) {
  form.addEventListener('submit', e => {
    e.preventDefault();
    const a = resolveToken(inA.value, rows), b = resolveToken(inB.value, rows);
    if (!a || !b) {
      const which = !a && !b ? 'either box' : !a ? 'the first box' : 'the second box';
      showError(`No token on this week's board matches ${which}. Pick a name from the list, or paste a full token address.`);
      return;
    }
    go({ a, b, align: latest().align });
  });
  document.querySelector('[data-vs-swap]')?.addEventListener('click', () => { const s = latest(); go({ a: s.b, b: s.a, align: s.align }); });
  body.addEventListener('click', e => {
    const btn = e.target.closest('[data-align]');
    if (!btn || btn.dataset.align === latest().align) return;
    go({ ...latest(), align: btn.dataset.align });
  });
  const link = document.querySelector('[data-vs-copy]');
  if (link) link.addEventListener('click', async () => flash(link, (await copyText(location.origin + urlFor(state))) ? 'Link copied' : 'Press Ctrl+C'));
  window.addEventListener('popstate', () => { const { next } = fromUrl(); go(next, { push: false }); });

  const { next, bad } = fromUrl();
  if (bad.length) showError(`${bad.length === 1 ? 'One address in the link is' : 'The addresses in the link are'} not on this week\'s board, so ${bad.length === 1 ? 'a default token is shown in its place' : 'default tokens are shown in their place'}: ${bad.join(', ')}`);
  if (next.a !== state.a || next.b !== state.b || next.align !== state.align) go(next, { push: false, keepError: bad.length > 0 });
  else mountCharts();
}

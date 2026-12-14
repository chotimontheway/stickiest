// 404 page: search the latest board for a token.
import './site.js';
import { esc } from './format.js';

const week = document.body.dataset.week;
const form = document.querySelector('[data-nf-search]');
const out = document.querySelector('[data-nf-results]');
const input = document.getElementById('nf-q');
let rows = null, table = null;
async function loadTable() {
  if (table) return table;
  const r = await fetch(`/data/${week}/table.json`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  table = await r.json();
  return table;
}
async function load() {
  if (!rows) rows = Object.values((await loadTable()).rows);
  return rows;
}
// a token link that missed: offer the address from the path
const m = /^\/t\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/.exec(location.pathname);
if (m && input) {
  input.value = m[1];
  document.querySelector('[data-nf-text]').textContent = 'That token address is not on this week\'s board. We track native Solana tokens with a market cap of at least $250,000 and 24 h volume of at least $5,000.';
}
// a coin the universe left out on purpose says why
if (m) loadTable().then(t => {
  const x = (t.excluded || []).find(e => e.m === m[1]);
  if (!x) return;
  // CoinGecko category names arrive as written there ("Wrapped-Tokens"); show them as plain words
  const plain = d => String(d || '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const why = x.reason === 'not_native_solana' ? 'it is not native to Solana'
    : x.reason === 'excluded_wrapper' ? `it is a wrapper, not a community token (${x.detail || 'reviewed'})`
      : x.reason === 'excluded_offensive' ? 'it was left out by hand because its name is offensive'
      : `CoinGecko lists it under ${x.detail ? plain(x.detail) : 'an excluded category'}, and stablecoins, staked, wrapped, bridged, tokenized, leveraged and LP tokens are left out`;
  document.querySelector('[data-nf-text]').textContent = `${x.s} is not on the board because ${why}. Holder counts for those coins say little about a community.`;
}).catch(() => {});
form.addEventListener('submit', async e => {
  e.preventDefault();
  const q = input.value.trim().toLowerCase();
  if (!q) return;
  out.innerHTML = '<li class="muted">Searching...</li>';
  try {
    const list = (await load()).filter(r => r.s.toLowerCase().includes(q) || r.n.toLowerCase().includes(q) || r.m.toLowerCase() === q).slice(0, 12);
    out.innerHTML = list.length ? list.map(r => `<li><a href="/t/${esc(r.m)}/"><b>${esc(r.s)}</b> ${esc(r.n)}</a></li>`).join('') : `<li>No tracked token matches "${esc(input.value.trim())}".</li>`;
  } catch {
    out.innerHTML = '<li>Could not load the token list right now. Please try again.</li>';
  }
});

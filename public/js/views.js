// HTML pieces shared by the site builder and the browser (the table re-renders on tab changes).
// Every value passes through esc(). No DOM access here.
import { esc, int, pct, pct1, score1, signedPct, minus, FLAG_LABEL, ROW_FLAGS } from './format.js';

export const SHIELD = 'M16 1.5 L29.5 5.5 V17 C29.5 25.8 23.6 31.6 16 34.5 C8.4 31.6 2.5 25.8 2.5 17 V5.5 Z';
export const CG_URL = 'https://www.coingecko.com';
export const attribution = (cls = '') => `<a class="cg${cls ? ' ' + cls : ''}" href="${CG_URL}" rel="noopener" target="_blank">Data from CoinGecko</a>`;

export const monogram = sym => String(sym || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';

// Crest: the token image clipped to a shield, with a monogram underneath for missing images.
export function crest(row, size = 32, extra = '') {
  // data-m: the monogram again, drawn by CSS over a broken image where no script runs (the embeds)
  const img = row.image ? `<img src="${esc(row.image)}" alt="" data-m="${esc(monogram(row.symbol))}" width="${size}" height="${Math.round(size * 1.125)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
  return `<span class="crest${extra ? ' ' + extra : ''}" style="--crest:${size}px" aria-hidden="true"><span class="crest-mono">${esc(monogram(row.symbol))}</span>${img}<svg class="crest-rim" viewBox="0 0 32 36" focusable="false"><path d="${SHIELD}"/></svg></span>`;
}

// board: name the table the move is on ("overall"), where a page shows more than one position
export function moveHTML(move, { board = null } = {}) {
  const on = board ? ` on the ${board} table` : '';
  if (move === 'new') return `<span class="mv mv-new"${board ? ` title="New${on} this week"` : ''}>NEW</span>`;
  if (move == null) return '<span class="mv mv-none" aria-label="no movement data"></span>';
  // "same" in words: "=" already marks a tie in the position column next to it
  if (move === 0) return `<span class="mv mv-same" title="Same position${on} as last week">same<span class="sr"> position${on} as last week</span></span>`;
  const up = move > 0;
  const n = Math.abs(move);
  return `<span class="mv ${up ? 'mv-up' : 'mv-down'}" title="${up ? 'Up' : 'Down'} ${n} place${n === 1 ? '' : 's'}${on} since last week"><span aria-hidden="true">${up ? '▲' : '▼'}</span>${n}<span class="sr"> place${n === 1 ? '' : 's'} ${up ? 'up' : 'down'}${on}</span></span>`;
}

const FORM_WORD = { W: 'gained holders', L: 'lost holders', D: 'about level' };
export function formHTML(form) {
  if (!form) return '<span class="form form-empty">n/a</span>';
  const pills = form.split('').map(c => `<span class="pill pill-${c}" title="${FORM_WORD[c] || ''}">${c}</span>`).join('');
  const words = form.split('').map(c => FORM_WORD[c] || c).join(', ');
  return `<span class="form" role="img" aria-label="Last ${form.length} weeks, oldest first: ${esc(words)}">${pills}</span>`;
}

export function meter(r) {
  const w = r == null ? 0 : Math.max(0, Math.min(1, r)) * 100;
  return `<span class="meter" aria-hidden="true"><span class="meter-fill" style="width:${w.toFixed(1)}%"></span></span>`;
}

export function flagChips(flags, { all = false } = {}) {
  const list = (flags || []).filter(f => all || ROW_FLAGS.includes(f[0] || f.code));
  if (!list.length) return '';
  return `<span class="chips">${list.map(f => {
    const code = f[0] || f.code, text = f[1] || f.text || '';
    return `<span class="chip chip-flag" title="${esc(text)}" tabindex="0" data-tip="${esc(text)}"><span aria-hidden="true">!</span> ${esc(FLAG_LABEL[code] || code)}<span class="sr">: ${esc(text)}</span></span>`;
  }).join('')}</span>`;
}

const changeCls = x => (x == null ? '' : x >= 0.0005 ? 'up' : x <= -0.0005 ? 'down' : 'flat');

// One league table row. r is a compact row from table.json:
// { m, s, n, d, i, ro, rd, mv, tied, sc, r, dd, hn, h4, p4, f, fl }
// base: the path of the week the row belongs to ('' for the latest week, '/weeks/2026-W49' for an
// archived one), so an archived table links to that week's token pages.
// extra: more [code, text] marks for this board only (the "one week step" mark on Growing while falling)
export function rowHTML(r, { pos, tied = false, showMove = true, focus = 'score', first = false, base = '', extra = [] } = {}) {
  const href = `${base}/t/${r.m}/`;
  const posText = pos == null ? '' : (tied ? '=' : '') + pos;
  return `<tr class="row${first ? ' row-first' : ''} focus-${focus}">`
    + `<td class="c-pos"${tied ? ' title="Tied: the same score as another token"' : ''}><span class="sr">${tied ? 'Tied at position ' : 'Position '}</span>${esc(posText)}</td>`
    + `<td class="c-mv">${showMove ? moveHTML(r.mv) : ''}</td>`
    + `<th scope="row" class="c-token"><a class="tok" href="${href}">${crest({ image: r.i, symbol: r.s })}<span class="tok-text"><span class="tok-sym">${esc(r.s)}</span><span class="tok-name">${esc(r.n)}</span></span></a>${flagChips([...(r.fl || []), ...extra])}</th>`
    // the meter only where kept varies (the scatter and growth boards); on the score boards nearly
    // every row keeps 95% or more and a full bar says nothing
    + `<td class="c-kept"><span class="m-label">Kept</span>${focus === 'h4' ? meter(r.r) : ''}<span class="v">${pct1(r.r)}%</span></td>`
    // 1 decimal like kept (the score uses the 4 decimal values, so the shown product can differ by 0.1)
    + `<td class="c-fall"><span class="m-label">Price fall</span><span class="v">${r.dd == null ? 'n/a' : pct1(r.dd) + '%'}</span></td>`
    + `<td class="c-score"><span class="m-label">Score</span><b>${score1(r.sc)}</b></td>`
    + `<td class="c-form"><span class="m-label">Form</span>${formHTML(r.f)}</td>`
    + `<td class="c-hold"><span class="m-label">Holders</span>${int(r.hn)}</td>`
    + `<td class="c-h4 ${changeCls(r.h4)}"><span class="m-label">4 weeks</span>${minus(signedPct(r.h4))}</td>`
    + '</tr>';
}

export const tableHead = (focus = 'score') => `<thead><tr>`
  + `<th scope="col" class="c-pos"><abbr title="Position">Pos</abbr></th>`
  + `<th scope="col" class="c-mv"><span class="sr">Movement since last week</span></th>`
  + `<th scope="col" class="c-token">Token</th>`
  + `<th scope="col" class="c-kept" title="Share of peak holders still holding">Kept</th>`
  + `<th scope="col" class="c-fall" title="Price below its high in the window">Price fall</th>`
  + `<th scope="col" class="c-score${focus === 'score' ? ' is-sort' : ''}" title="Kept times price fall, out of 100. The table is sorted by this column">Score</th>`
  + `<th scope="col" class="c-form" title="Holder change in each of the last 5 weeks: W up 0.5% or more, L down 0.5% or more, D in between">Form</th>`
  + `<th scope="col" class="c-hold">Holders</th>`
  + `<th scope="col" class="c-h4${focus === 'h4' ? ' is-sort' : ''}" title="Holder change over the last 4 weeks">4 weeks</th>`
  + `</tr></thead>`;

export function tile(label, value, sub = '', cls = '') {
  return `<div class="tile${cls ? ' ' + cls : ''}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${value}</div>${sub ? `<div class="tile-sub">${sub}</div>` : ''}</div>`;
}

export function addressHTML(addr, { label = 'address', href = null } = {}) {
  const code = href ? `<a href="${esc(href)}" rel="noopener" target="_blank"><code>${esc(addr)}</code></a>` : `<code>${esc(addr)}</code>`;
  return `<span class="addr">${code}<button type="button" class="copy" data-copy="${esc(addr)}" aria-label="Copy ${esc(label)}">Copy</button></span>`;
}

// Seal badge (spec 12.4, 10): never a fake green. 'superseded' is a seal of an earlier build of the
// week: the board was corrected after it and is not sealed again yet.
export function sealBadge(seal, week) {
  if (seal && seal.status === 'superseded') return `<a class="badge badge-none" href="/verify/?week=${esc(week)}" title="This board was corrected after its last seal and is not written to Solana again yet. The old seal is listed on the Verify page.">Not sealed yet (correction pending seal)</a>`;
  if (seal && seal.status === 'confirmed' && seal.cluster === 'mainnet-beta') return `<a class="badge badge-sealed" href="/verify/?week=${esc(week)}">Sealed on Solana</a>`;
  if (seal && seal.status === 'confirmed') return `<a class="badge badge-devnet" href="/verify/?week=${esc(week)}">Sealed on Solana ${esc(seal.cluster)}, mainnet pending</a>`;
  return `<a class="badge badge-none" href="/verify/?week=${esc(week)}" title="The board's SHA-256 has not been written to Solana as a memo yet. Its hash is still checkable on the Verify page.">Not sealed on Solana yet</a>`;
}

// Verify page: recompute the board hash in the browser and compare it with the seal memo (spec 11).
import { pageData } from './site.js';
import { canonicalJson, sha256Hex, sealMemo, parseSealMemo } from '/canonical.js';
import { addressHTML, sealBadge } from './views.js';
import { esc, int } from './format.js';
import { sealVerdict } from './verdict.js';

const data = pageData() || { weeks: [] };
const pick = document.getElementById('week-pick');
const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
let week = params.get('week');
const asked = week;
if (!data.weeks.some(w => w.week === week)) week = data.weeks[0] && data.weeks[0].week;
if (pick && week) pick.value = week;
// a week in the link that has no board: say so, never switch weeks silently
const weekNotice = $('[data-week-notice]');
function showWeekNotice() {
  if (!weekNotice) return;
  const bad = asked && asked !== week && !data.weeks.some(w => w.week === asked);
  weekNotice.hidden = !bad;
  weekNotice.textContent = bad && week ? `No board for ${asked.slice(0, 16)}; showing the latest week, ${week}.` : '';
}
showWeekNotice();

// the files of the downloadable check (src/build.mjs VERIFY_KIT)
const KIT = ['scripts/verify.mjs', 'public/canonical.js', 'public/project.js'];
const explorerTx = (sig, cluster) => `https://explorer.solana.com/tx/${sig}${cluster === 'mainnet-beta' ? '' : '?cluster=' + cluster}`;
async function sha256Bytes(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}

// The memo with each field kept whole: a field moves to the next line as a unit, and only a hash or
// signature longer than the box breaks inside, never inside its "sha256:" or "prev:" label (review of
// 2026-12-14: "pre" / "v:Cxp..."). The text copied is the memo exactly, spaces included.
export function memoHTML(memo) {
  return String(memo).split(' ').map(f => {
    const m = /^([a-z0-9]+:)(.+)$/i.exec(f);
    return `<span class="memo-f">${m ? `<span class="memo-k">${esc(m[1])}</span>${esc(m[2])}` : esc(f)}</span>`;
  }).join(' ');
}

let runId = 0;
async function run() {
  const id = ++runId;
  const w = data.weeks.find(x => x.week === week);
  if (!w) return;
  const rawUrl = `/data/${week}/board.json`;
  $('[data-raw]').href = rawUrl; $('[data-raw]').textContent = rawUrl;
  $('[data-api-raw]').href = `/api/boards/${week}/raw`; $('[data-api-raw]').textContent = `/api/boards/${week}/raw`;
  $('[data-bytes]').textContent = int(w.bytes);
  $('[data-built]').textContent = w.sha256;
  const cmd = `node scripts/verify.mjs ${week}`;
  $('[data-cmd]').textContent = cmd; $('[data-cmd-copy]').dataset.copy = cmd;
  const siteCmd = `${cmd} --site ${location.origin}`;
  $('[data-cmd-site]').textContent = siteCmd; $('[data-cmd-site-copy]').dataset.copy = siteCmd;
  const kit = $('[data-kit]');
  const kitText = [...KIT.map(f => `curl -fsS --create-dirs -o stickiest-verify/${f} ${location.origin}/verify/kit/${f}`), 'cd stickiest-verify', `node scripts/verify.mjs ${week} --site ${location.origin}`].join('\n');
  if (kit) kit.textContent = kitText;
  const kitCopy = $('[data-kit-copy]');
  if (kitCopy) kitCopy.dataset.copy = kitText;
  const computedEl = $('[data-computed]'), canonEl = $('[data-canonical]'), result = $('[data-file-result]');
  computedEl.textContent = 'Computing...'; canonEl.textContent = 'Checking...'; result.textContent = ''; result.className = 'result'; result.removeAttribute('title');
  $('[data-seal-box]').innerHTML = '<p class="muted">Reading the seal record...</p>';

  let computed = null;
  try {
    if (!globalThis.crypto || !crypto.subtle) throw new Error('This browser cannot compute SHA-256 here (Web Crypto needs an https page or localhost).');
    const res = await fetch(rawUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`The board file answered HTTP ${res.status}.`);
    const buf = await res.arrayBuffer();
    if (id !== runId) return;
    computed = await sha256Bytes(buf);
    const canon = await sha256Hex(canonicalJson(JSON.parse(new TextDecoder().decode(buf))));
    computedEl.textContent = computed;
    canonEl.textContent = canon === computed ? 'Yes: the file is already in canonical form (keys sorted, no spaces), so its bytes are what the seal covers.' : `No: the canonical form hashes to ${canon}.`;
    const ok = computed === w.sha256;
    result.className = 'result ' + (ok ? 'ok' : 'bad');
    result.textContent = ok ? 'INTACT: the file you downloaded hashes to the value this site published at build time.' : 'DIFFERENT: the file you downloaded does not hash to the published value.';
  } catch (e) {
    computedEl.textContent = 'Not computed';
    canonEl.textContent = 'Not checked';
    result.className = 'result bad';
    // plain words first; the technical cause stays in a title for anyone debugging
    const noCrypto = !globalThis.crypto || !crypto.subtle;
    result.innerHTML = `${noCrypto ? esc(e.message) : 'The board file could not be downloaded just now, so its hash was not checked.'} <button type="button" class="link-btn" data-rerun>Try again</button>`;
    if (!noCrypto && e && e.message) result.title = e.message;
  }

  // the seal: our API adds a fresh chain read; a static host falls back to the record in the page
  // a 404 means a static host without the API; a network error, 429 or 5xx means the read failed now
  let seal = null, apiOk = false, apiFailed = false;
  try {
    const r = await fetch(`/api/seal/${week}`, { headers: { accept: 'application/json' }, cache: 'no-store' });
    if (r.ok) { seal = await r.json(); apiOk = true; } else if (r.status !== 404) apiFailed = true;
  } catch { apiFailed = true; seal = null; apiOk = false; }
  if (id !== runId) return;
  if (!apiOk) seal = w.seal ? { ...w.seal, sealedSha256: w.seal.sha256, status: staticStatus(w) } : { status: 'unsealed' };
  renderSeal(seal, computed, w.sha256, apiOk, apiFailed);
}

// on a static host: a stored seal of another build of this week is superseded, never a seal of this board
function staticStatus(w) {
  const s = w.seal;
  if (s.status === 'superseded' || (s.sha256 && s.sha256 !== w.sha256)) return 'superseded';
  return s.status !== 'confirmed' ? 'pending' : s.cluster === 'mainnet-beta' ? 'sealed' : 'pending_mainnet';
}

function renderSeal(s, computed, builtHash, apiOk, apiFailed = false) {
  const box = $('[data-seal-box]');
  const anySeal = data.weeks.some(w => w.seal && w.seal.status === 'confirmed');
  if (!s || s.status === 'unsealed') {
    box.innerHTML = `<p>${sealBadge(null, week)}</p>
<p>This board has not been written to Solana yet. The project signer needs SOL for the fee first. Until then the hash above is the reference, and nothing here claims a seal that does not exist.</p>
<p>When it is sealed, the memo will read:</p><p><code class="memo">${memoHTML(sealMemo({ week, sha256: computed || builtHash, prev: null }).replace('prev:genesis', anySeal ? 'prev:<signature of the previous seal>' : 'prev:genesis'))}</code></p>`;
    return;
  }
  if (s.status === 'superseded') {
    box.innerHTML = `<p>${sealBadge({ status: 'superseded' }, week)}</p>
<p>This board was corrected after it was sealed, and the corrected board is not written to Solana yet. The seal below covers the earlier build of this week, so it does not seal the file above.</p>
<dl class="kv"><dt>Hash the old seal covers</dt><dd><code class="mono-wrap">${esc(s.sealedSha256 || 'n/a')}</code></dd>
<dt>Hash of the current board</dt><dd><code class="mono-wrap">${esc(computed || builtHash)}</code></dd>
<dt>Old seal signature</dt><dd>${s.signature ? addressHTML(s.signature, { label: 'signature', href: explorerTx(s.signature, s.cluster) }) : 'n/a'}</dd></dl>`;
    return;
  }
  if (s.status === 'pending') {
    box.innerHTML = `<p>${sealBadge(null, week)}</p><p>A seal transaction for this week was sent but is not confirmed yet.</p>${s.signature ? `<p>${addressHTML(s.signature, { label: 'signature', href: explorerTx(s.signature, s.cluster) })}</p>` : ''}`;
    return;
  }
  const v = sealVerdict({ s, computed, apiOk, apiFailed, week, address: data.address || null });
  const { fromChain, confirmed, memo } = v;
  const chainNote = v.note ? `<p class="${v.noteKind === 'ok' ? 'muted' : 'notice'}">${esc(v.note)}${v.retry ? ' <button type="button" class="link-btn" data-rerun>Try again</button>' : ''}</p>` : '';
  const verdict = [v.kind, v.text];
  // unverified: the RPC this server reads serves another cluster, so the seal is not shown as sealed;
  // without a chain read just now there is no badge at all: the masthead already shows the stored state
  const noBadge = s.status === 'unverified' || (fromChain && !confirmed);
  const badge = !fromChain ? '' : `<p>${sealBadge(noBadge ? null : { status: 'confirmed', cluster: s.cluster }, week)}</p>`;
  box.innerHTML = `${badge}
<dl class="kv"><dt>Cluster</dt><dd>${esc(s.cluster)}</dd>
<dt>Memo${fromChain ? ', read from Solana' : ', stored record'}</dt><dd>${memo ? `<code class="memo">${memoHTML(memo)}</code>` : 'n/a'}</dd>
<dt>Signature</dt><dd>${s.signature ? addressHTML(s.signature, { label: 'signature', href: explorerTx(s.signature, s.cluster) }) : 'n/a'}</dd>
<dt>Slot</dt><dd>${s.slot != null ? int(s.slot) : 'n/a'}</dd>
<dt>Signer</dt><dd>${s.signer ? addressHTML(s.signer, { label: 'signer address' }) : 'n/a'}</dd>
<dt>Previous seal</dt><dd>${s.prev ? addressHTML(s.prev, { label: 'previous seal signature' }) : 'genesis (the first seal)'}</dd></dl>
${chainNote}
<p class="result ${verdict[0]}" role="status">${esc(verdict[1])}</p>`;
}

document.addEventListener('click', e => { if (e.target.closest('[data-rerun]')) run(); });
if (pick) pick.addEventListener('change', () => {
  week = pick.value;
  if (weekNotice) weekNotice.hidden = true;
  const u = new URL(location.href); u.searchParams.set('week', week); history.replaceState(null, '', u);
  run();
});
run();

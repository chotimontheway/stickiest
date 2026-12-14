// Behaviour shared by every page: copy buttons, crest fallbacks, the theme button.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fallback for pages without clipboard permission
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function flash(btn, text = 'Copied') {
  const old = btn.dataset.label || btn.textContent;
  btn.dataset.label = old;
  btn.textContent = text;
  btn.classList.add('is-done');
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.textContent = old; btn.classList.remove('is-done'); }, 1600);
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const ok = await copyText(b.getAttribute('data-copy'));
  flash(b, ok ? 'Copied' : 'Press Ctrl+C');
});

// a crest image that fails to load leaves the monogram underneath visible
function crestFallback(img) { img.remove(); }
document.addEventListener('error', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && t.parentElement && t.parentElement.classList.contains('crest')) crestFallback(t);
}, true);
for (const img of document.querySelectorAll('.crest img')) if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) crestFallback(img);
// a crest image that has painted gets its card fill (CSS), which hides the monogram behind a
// transparent logo; until then the monogram shows, never an empty shield
const crestLoaded = img => { if (img.naturalWidth > 0 && img.parentElement) img.parentElement.classList.add('is-loaded'); };
document.addEventListener('load', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && t.parentElement && t.parentElement.classList.contains('crest')) crestLoaded(t);
}, true);
export function markLoadedCrests(root = document) { for (const img of root.querySelectorAll('.crest img')) if (img.complete) crestLoaded(img); }
markLoadedCrests();

// theme button: Auto, Light, Dark
const THEMES = ['auto', 'light', 'dark'];
const LABEL = { auto: 'Auto', light: 'Light', dark: 'Dark' };
function currentTheme() { return document.documentElement.getAttribute('data-theme') || 'auto'; }
function paintThemeButton(btn) {
  const t = currentTheme();
  btn.querySelector('.theme-label').textContent = LABEL[t];
  btn.setAttribute('aria-label', `Colour theme: ${LABEL[t].toLowerCase()}${t === 'auto' ? ' (follows your system)' : ''}. Change theme`);
}
for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
  paintThemeButton(btn);
  btn.addEventListener('click', () => {
    const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
    if (next === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', next);
    try { if (next === 'auto') localStorage.removeItem('stk-theme'); else localStorage.setItem('stk-theme', next); } catch { /* private mode */ }
    paintThemeButton(btn);
  });
}

export function pageData() {
  const el = document.getElementById('page-data');
  if (!el) return null;
  try { return JSON.parse(el.textContent); } catch { return null; }
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

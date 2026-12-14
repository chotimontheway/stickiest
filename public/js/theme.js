// Applies the saved colour theme before the page paints (a classic script, no inline code under the CSP).
// ?theme=light or ?theme=dark wins (used by the embeds); otherwise the choice saved by the theme button.
// Also the crest image fallback for pages that load no other script.
(function () {
  var d = document.documentElement;
  var q = /[?&]theme=(light|dark)\b/.exec(location.search);
  var t = q ? q[1] : null;
  if (!t) { try { t = localStorage.getItem('stk-theme'); } catch (e) { t = null; } }
  if (t === 'light' || t === 'dark') d.setAttribute('data-theme', t);
  d.classList.add('js');
  // a crest image that fails to load is removed, so the monogram underneath shows; registered here,
  // before the body is parsed, because the embeds load no other script
  document.addEventListener('error', function (e) {
    var t = e.target, p = t && t.parentNode;
    if (t && t.tagName === 'IMG' && p && p.classList && p.classList.contains('crest')) p.removeChild(t);
  }, true);
})();

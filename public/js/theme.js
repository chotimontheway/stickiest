// Applies the saved colour theme before the page paints (a classic script, no inline code under the CSP).
// ?theme=light or ?theme=dark wins (used by the embeds); otherwise the choice saved by the theme button.
(function () {
  var d = document.documentElement;
  var q = /[?&]theme=(light|dark)\b/.exec(location.search);
  var t = q ? q[1] : null;
  if (!t) { try { t = localStorage.getItem('stk-theme'); } catch (e) { t = null; } }
  if (t === 'light' || t === 'dark') d.setAttribute('data-theme', t);
  d.classList.add('js');
})();

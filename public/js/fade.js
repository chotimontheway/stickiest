// The fade page: the horizon buttons swap between the prerendered cohorts and mount the tooltip.
import { pageData } from './site.js';
import { fadeModel } from './fadeview.js';
import { mountLines } from './lines.js';

const data = pageData() || {};
const curves = data.curves || [];
const mounted = new Map();

function mount(h) {
  if (mounted.has(h)) return;
  const fig = document.querySelector(`[data-fade="${h}"]`);
  const c = curves.find(x => x.horizon === h);
  if (fig && c) mounted.set(h, mountLines(fig, fadeModel(c), { id: 'fade-' + h, heightFor: w => (w < 520 ? 260 : 360) }));
}

function select(h) {
  for (const b of document.querySelectorAll('[data-horizon]')) b.setAttribute('aria-pressed', String(+b.dataset.horizon === h));
  for (const p of document.querySelectorAll('[data-fade-panel]')) p.hidden = +p.dataset.fadePanel !== h;
  mount(h);
}

for (const b of document.querySelectorAll('[data-horizon]')) b.addEventListener('click', () => select(+b.dataset.horizon));
const first = document.querySelector('[data-horizon][aria-pressed="true"]');
if (first) select(+first.dataset.horizon);

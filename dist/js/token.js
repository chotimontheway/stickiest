// Token page: the interactive chart and the share buttons.
import { pageData, copyText, flash } from './site.js';
import { chartModel, mountChart } from './chart.js';

const data = pageData() || {};
const fig = document.querySelector('[data-chart="tok"]');
if (fig && data.token) {
  mountChart(fig, chartModel(data.token, { mode: 'peak' }), { id: 'tok', title: `${data.token.symbol}: holders and price as a percent of their peak`, heightFor: w => (w < 520 ? 220 : 340) });
}

const embed = document.querySelector('[data-embed]');
if (embed) {
  // the snippet points at the site the reader is on
  const src = location.origin + embed.dataset.embed;
  embed.value = embed.value.replace(/src="[^"]*"/, `src="${src}"`);
  // grow the box to its content so no line is cut in half
  const fit = () => { embed.style.height = 'auto'; embed.style.height = embed.scrollHeight + 2 + 'px'; };
  fit();
  new ResizeObserver(fit).observe(embed.parentElement);
}
const linkBtn = document.querySelector('[data-copy-link]');
if (linkBtn) linkBtn.addEventListener('click', async () => flash(linkBtn, (await copyText(location.origin + location.pathname)) ? 'Link copied' : 'Press Ctrl+C'));
const embedBtn = document.querySelector('[data-copy-embed]');
if (embedBtn && embed) embedBtn.addEventListener('click', async () => { embed.select(); flash(embedBtn, (await copyText(embed.value)) ? 'Snippet copied' : 'Press Ctrl+C'); });

// follow: the token goes on the reader's watchlist (this browser only), shown on the home page
import { readStored, writeStored, toggleWatch } from './watch.js';
const followBtn = document.querySelector('[data-follow]');
const followNote = document.querySelector('[data-follow-note]');
if (followBtn && data.week) {
  const mint = followBtn.dataset.mint;
  const paint = (changed = false) => {
    const on = readStored().some(e => e.m === mint);
    followBtn.setAttribute('aria-pressed', String(on));
    followBtn.textContent = on ? 'Following' : 'Follow';
    if (followNote) {
      followNote.hidden = !changed;
      followNote.replaceChildren();
      if (changed && on) {
        followNote.append('On your watchlist, saved in this browser only. ');
        const a = document.createElement('a'); a.href = '/#watch-h'; a.textContent = 'See it on the home page';
        followNote.append(a, '.');
      } else if (changed) followNote.textContent = 'Removed from your watchlist.';
    }
  };
  followBtn.hidden = false;
  paint();
  followBtn.addEventListener('click', () => {
    const ok = writeStored(toggleWatch(readStored(), { m: mint, s: followBtn.dataset.symbol, week: data.week }));
    if (!ok) { if (followNote) { followNote.hidden = false; followNote.textContent = 'This browser does not allow saving a watchlist (private mode or storage turned off).'; } return; }
    paint(true);
  });
}

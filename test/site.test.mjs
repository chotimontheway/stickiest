// The site pieces: chart indexing, table rows, and the built pages (no inline scripts under the CSP).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { chartModel, chartSVG, drawable } from '../public/js/chart.js';
import { rowHTML, crest, moveHTML, formHTML } from '../public/js/views.js';
import { pct1, signedPct, esc } from '../public/js/format.js';

const token = {
  symbol: 'TST', name: 'Test <Token>',
  holders: { peak: 1000, peakAt: '2025-01-13', now: 850, retention: 0.85 },
  price: { peak: 10, peakAt: '2025-01-14', now: 0.5, drawdown: 0.95 },
  series: { t: ['2025-01-06', '2025-01-13', '2025-01-20', '2025-01-27'], h: [50, 1000, 900, 850], p: [null, 9, 2, 0.5] },
};

test('peak mode: each line ends at its share of its own peak, so the ends show kept and price fall', () => {
  const m = chartModel(token, { mode: 'peak' });
  assert.deepEqual(m.t, ['2025-01-13', '2025-01-20', '2025-01-27']); // starts at the first week with 100 holders
  assert.equal(m.hi[m.n - 1], 85);
  assert.equal(m.pi[m.n - 1], 5); // 100 x (1 - 0.95)
  assert.equal(m.peakIdx, 0);
  assert.ok(drawable(m));
});

test('window mode indexes both lines to the first week of the window', () => {
  const m = chartModel(token, { mode: 'window', from: 2 });
  assert.equal(m.t[0], '2025-01-13');
  assert.equal(m.hi[0], 100);
  assert.equal(m.pi[0], 100);
  assert.equal(Math.round(m.hi[2]), 85);
});

test('chart SVG has one y axis, a title, and escapes text', () => {
  const { svg } = chartSVG(chartModel(token), { width: 720, height: 320 });
  assert.match(svg, /<title id="c-t">/);
  assert.equal((svg.match(/class="axis-title"/g) || []).length, 1);
  assert.ok(!svg.includes('<Token>'));
});

test('rows and pieces escape names and pair colour with a glyph', () => {
  const html = rowHTML({ m: 'Mint1111111111111111111111111111111', s: 'A<B', n: 'x"y', i: null, ro: 1, mv: 3, sc: 90.1, r: 0.9, dd: 0.95, hn: 1234, h4: 0.02, f: 'WDL', fl: [['sudden_drop', 'Holders fell 20%']] }, { pos: 1 });
  assert.ok(!html.includes('A<B'));
  assert.match(html, /▲/);
  assert.match(html, /sudden drop/);
  assert.match(moveHTML('new'), /NEW/);
  assert.match(formHTML('WDL'), /aria-label/);
  assert.match(crest({ symbol: 'bonk' }), /BO/);
  assert.equal(pct1(0.9951), '99.5');
  assert.equal(signedPct(-0.0003), '0.0%');
  assert.equal(esc('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});

test('built pages load scripts from files only (the CSP has no inline scripts)', () => {
  const dist = path.join(ROOT, 'dist');
  const pages = ['index.html', 'method/index.html', 'verify/index.html', 'weeks/index.html', '404.html', 'embed/top10.html'].map(p => path.join(dist, p)).filter(f => fs.existsSync(f));
  if (!pages.length) return; // the site has not been built in this checkout
  for (const f of pages) {
    const html = fs.readFileSync(f, 'utf8');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attrs = m[1];
      if (/type="application\/json"/.test(attrs)) continue;
      assert.match(attrs, /src="/, `${path.relative(ROOT, f)} has an inline script`);
      assert.equal(m[2].trim(), '');
    }
  }
});

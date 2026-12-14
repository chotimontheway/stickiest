// Draws any frame of the text scenes of the demo film: window.__scene(id, frame, frames).
// video/render.mjs puts the data in window.__data first: numbers and texts read from the live site
// (its token file for TRUMP, its pages and its project.js), so no number here is typed in by hand.
(() => {
  const S = document.getElementById('stage');
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const ramp = (f, a, b) => ease(clamp((f - a) / (b - a)));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const show = (e, o, dy = 16) => { e.style.opacity = o; e.style.transform = `translateY(${((1 - o) * dy).toFixed(2)}px)`; };
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  // the site's mark (public/favicon.svg): a shield with a line that dips and recovers
  const logo = size => {
    const s = svg('svg', { viewBox: '0 0 32 32', width: size, height: size, class: 'logo' });
    s.append(svg('rect', { width: 32, height: 32, rx: 6, fill: '#7a1f2b' }),
      svg('path', { d: 'M16 4.5 L26 7.5 V15.5 C26 22 21.6 26.3 16 28.5 C10.4 26.3 6 22 6 15.5 V7.5 Z', fill: '#f7f4ec' }),
      svg('path', { d: 'M9.5 13.5 L13.5 17.5 L17 15 L22.5 20.5', fill: 'none', stroke: '#7a1f2b', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    return s;
  };
  // a text with parts: [text, class] pairs
  const rich = (cls, parts) => { const e = el('div', cls); for (const [t, c] of parts) e.append(c ? el('span', c, t) : t); return e; };
  let built = null, E = {};
  const curtain = (f, n, inF = 14, outF = 16) => { E.curtain.style.opacity = clamp(1 - ramp(f, 0, inF) + ramp(f, n - outF, n)); };

  const build = {
    hook() {
      const D = window.__data.hook;
      const t = el('div', 'hook-text');
      E.k = el('div', 'kick', D.kicker);
      E.l1 = rich('hook-l', D.line1); E.l2 = rich('hook-l', D.line2);
      t.append(E.k, E.l1, E.l2);
      const W = 900, H = 300;
      E.chart = svg('svg', { class: 'hook-chart', viewBox: `0 0 1060 ${H}`, width: 1060, height: H });
      E.W = W; E.H = H;
      for (const v of [0, 50, 100]) {
        const y = E.Y(v);
        E.chart.append(svg('line', { x1: 0, x2: W, y1: y, y2: y, stroke: v === 100 ? '#1a1814' : '#d9d3c4', 'stroke-width': v === 100 ? 1 : 1 }));
      }
      E.hp = svg('path', { fill: 'none', stroke: '#257de0', 'stroke-width': 3.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      E.pp = svg('path', { fill: 'none', stroke: '#f47230', 'stroke-width': 3.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      E.hd = svg('circle', { r: 6, fill: '#257de0', stroke: '#f7f4ec', 'stroke-width': 2.5 });
      E.pd = svg('circle', { r: 6, fill: '#f47230', stroke: '#f7f4ec', 'stroke-width': 2.5 });
      E.chart.append(E.pp, E.hp, E.pd, E.hd);
      E.ax = D.axis.map(([v, txt]) => { const a = el('div', 'hook-axis', txt); a.style.left = `${110 - 40}px`; a.style.width = '32px'; a.style.textAlign = 'right'; a.style.top = `${262 + E.Y(v) - 7}px`; return a; });
      E.hl = el('div', 'hook-lab'); E.hl.append(el('span', null, D.hLabel)); E.hl.style.color = '#257de0'; E.hl.append(el('small', null, D.hSub));
      E.pl = el('div', 'hook-lab'); E.pl.append(el('span', null, D.pLabel)); E.pl.style.color = '#c4531a'; E.pl.append(el('small', null, D.pSub));
      E.peak = el('div', 'hook-axis', D.peakLabel); E.peak.style.left = '118px'; E.peak.style.top = `${262 + E.Y(100) - 22}px`;
      const foot = el('div', 'hook-foot');
      E.q = el('div', 'hook-q', D.question);
      E.cg = el('div', 'cg-note'); E.cg.append(el('b', null, 'Data from CoinGecko'));
      foot.append(E.q, E.cg);
      E.curtain = el('div', 'curtain');
      S.append(t, E.chart, ...E.ax, E.peak, E.hl, E.pl, foot, E.curtain);
    },
    title() {
      const D = window.__data.title;
      const c = el('div', 'center');
      E.logo = logo(84); E.k = el('div', 'kick', D.kicker); E.k.style.marginTop = '22px';
      E.name = el('div', 'name', 'Stickiest Communities');
      E.rule = el('div', 'rule2');
      c.append(E.logo, E.k, E.name, E.rule);
      E.curtain = el('div', 'curtain');
      S.append(c, E.curtain);
    },
    data() {
      const D = window.__data.data;
      E.t = el('div', 'd-title', D.title); E.s = el('div', 'd-sub', D.sub);
      E.list = el('div', 'd-list');
      E.rows = D.rows.map((r, i) => {
        const row = el('div', 'd-row');
        const ep = el('div', 'd-ep'); ep.append(el('span', 'get', 'GET '), r.ep);
        const why = el('div', 'd-why'); for (const [t, b] of r.why) why.append(b ? el('b', null, t) : t);
        row.append(el('div', 'd-n', String(i + 1)), ep, why);
        E.list.append(row);
        return row;
      });
      E.foot = el('div', 'd-foot');
      E.foot.append(el('span', null, D.foot), (() => { const c = el('span', 'cg-note'); c.append(el('b', null, 'Data from CoinGecko')); return c; })());
      // the highlight that steps down the rows, drawn in the list so it moves and scales with it
      E.hl = el('div', 'd-hl');
      E.list.append(E.hl);
      E.curtain = el('div', 'curtain');
      S.append(E.t, E.s, E.list, E.foot, E.curtain);
      // the caption, as on the site's pages (video/director.js), outside the stage so it never scales
      E.cap = el('div', 'cap');
      document.body.append(E.cap);
    },
    outro() {
      const D = window.__data.outro;
      const c = el('div', 'center');
      E.logo = logo(72); E.name = el('div', 'name', 'Stickiest Communities'); E.name.style.fontSize = '64px';
      E.k = el('div', 'kick', D.kicker); E.k.style.marginTop = '14px';
      E.links = el('div', 'links');
      E.linkEls = D.links.map(([k, v, cls]) => { const a = el('div', 'k', k), b = el('div', `v${cls ? ' ' + cls : ''}`, v); E.links.append(a, b); return [a, b]; });
      c.append(E.logo, E.name, E.k, E.links);
      E.foot = el('div', 'foot cg-note'); E.foot.append(el('b', null, 'Data from CoinGecko'), ` ${D.foot}`);
      E.curtain = el('div', 'curtain');
      S.append(c, E.foot, E.curtain);
    },
  };

  const draw = {
    hook(f, n) {
      const D = window.__data.hook;
      const cue = D.cue;
      show(E.k, ramp(f, 0, 12), 8);
      show(E.l1, ramp(f, 2, 18), 14);
      show(E.l2, ramp(f, cue - 4, cue + 12), 14);
      // both lines drawn from the first week to now, then the holder line is the point
      const pts = D.series;
      const t0 = pts[0][0], t1 = pts.at(-1)[0];
      const X = t => ((t - t0) / (t1 - t0)) * E.W;
      const tNow = t0 + (t1 - t0) * ramp(f, 8, cue - 14);
      const path = k => {
        const vis = pts.filter(p => p[0] <= tNow && p[k] != null);
        return vis.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${E.Y(p[k]).toFixed(1)}`).join('');
      };
      E.hp.setAttribute('d', path(1)); E.pp.setAttribute('d', path(2));
      const last = pts.at(-1), done = tNow >= t1;
      E.hd.setAttribute('cx', X(last[0])); E.hd.setAttribute('cy', E.Y(last[1])); E.hd.style.opacity = done ? ramp(f, cue - 6, cue + 4) : 0;
      E.pd.setAttribute('cx', X(last[0])); E.pd.setAttribute('cy', E.Y(last[2])); E.pd.style.opacity = done ? ramp(f, cue - 14, cue - 6) : 0;
      E.hp.style.strokeWidth = 3.2 + 1.2 * ramp(f, cue, cue + 12);
      E.pl.style.left = `${110 + X(last[0]) + 16}px`; E.pl.style.top = `${262 + E.Y(last[2]) - 26}px`;
      E.hl.style.left = `${110 + X(last[0]) + 16}px`; E.hl.style.top = `${262 + E.Y(last[1]) - 18}px`;
      show(E.pl, ramp(f, cue - 14, cue - 4), 6);
      show(E.hl, ramp(f, cue, cue + 12), 6);
      E.ax.forEach(a => (a.style.opacity = ramp(f, 4, 16)));
      E.peak.style.opacity = ramp(f, 6, 18);
      show(E.q, ramp(f, D.qAt, D.qAt + 16), 10);
      E.cg.style.opacity = ramp(f, 6, 20);
      S.style.transform = `scale(${1 + 0.012 * (f / n)})`;
      curtain(f, n, 1, 14);
    },
    // the title is short (the home page that follows repeats its kicker): in fast, held, out
    title(f, n) {
      show(E.logo, ramp(f, 0, 8), 12);
      show(E.k, ramp(f, 1, 9), 8);
      show(E.name, ramp(f, 2, 10), 12);
      E.rule.style.opacity = ramp(f, 4, 12); E.rule.style.transform = `scaleX(${0.6 + 0.4 * ramp(f, 4, 16)})`;
      S.style.transform = `scale(${1 + 0.015 * (f / n)})`;
      curtain(f, n, 4, 8);
    },
    // the rows come in fast; the camera moves in a little and a highlight steps down the rows to the
    // holder counts and holds there; two captions say what the card shows
    data(f, n) {
      const D = window.__data.data;
      show(E.t, ramp(f, 2, 14)); show(E.s, ramp(f, 6, 18), 10);
      E.list.style.opacity = ramp(f, 8, 16);
      E.rows.forEach((r, i) => show(r, ramp(f, 10 + i * 6, 22 + i * 6), 10));
      show(E.foot, ramp(f, 30, 44), 8);
      const z = ramp(f, 56, 104) * (1 - ramp(f, 206, 232));
      S.style.transformOrigin = '640px 420px';
      S.style.transform = `scale(${(1 + 0.08 * z).toFixed(4)})`;
      // the highlight: row 1 at 60, one row every 14 frames down to the held row, which it keeps to 204
      const k = Math.min(D.hold, Math.max(0, (f - 60) / 14));
      const i0 = Math.floor(k), i1 = Math.min(D.hold, i0 + 1), t = ease(k - i0);
      const r0 = E.rows[i0], r1 = E.rows[i1];
      const top = r0.offsetTop + (r1.offsetTop - r0.offsetTop) * t, h = r0.offsetHeight + (r1.offsetHeight - r0.offsetHeight) * t;
      Object.assign(E.hl.style, { top: `${top - 2}px`, height: `${h + 4}px`, opacity: (ramp(f, 56, 64) * (1 - ramp(f, 204, 214))).toFixed(3) });
      E.rows.forEach((r, i) => r.classList.toggle('on', f >= 56 && f < 214 && Math.abs(k - i) < 0.5));
      const c = D.caps.find(([a, b]) => f >= a && f < b);
      if (c) {
        const o = ramp(f, c[0], c[0] + 12) * (1 - ramp(f, c[1] - 12, c[1]));
        if (E.cap.textContent !== c[2]) E.cap.textContent = c[2];
        E.cap.style.opacity = o.toFixed(3); E.cap.style.transform = `translateX(-50%) translateY(${((1 - o) * 10).toFixed(2)}px)`;
      } else E.cap.style.opacity = 0;
      curtain(f, n, 10, 14);
    },
    outro(f, n) {
      show(E.logo, ramp(f, 0, 10), 14); show(E.name, ramp(f, 2, 14), 14); show(E.k, ramp(f, 6, 18), 10);
      E.linkEls.forEach(([a, b], i) => { const o = ramp(f, 10 + i * 4, 24 + i * 4); show(a, o, 10); show(b, o, 10); });
      show(E.foot, ramp(f, 24, 38), 8);
      S.style.transform = `scale(${1 + 0.012 * (f / n)})`;
      curtain(f, n, 8, 20);
    },
  };

  window.__scene = (id, f, n) => {
    if (built !== id) {
      if (E.cap) E.cap.remove();
      S.replaceChildren(); S.style.transform = 'none'; S.style.transformOrigin = ''; E = {};
      // the hook chart's y scale: 0 at the foot of its box, 100 at 24 pixels from its top
      E.Y = v => 290 - (v / 100) * 262;
      build[id](); built = id;
    }
    draw[id](f, n);
  };
  window.__ready = true;
})();

// Put into every page of the live site while the demo film is made (video/render.mjs adds it before
// the site's own scripts run). It draws a camera, a cursor, captions, a highlight and fades over the
// site; it never changes what the site shows or how it computes it. The camera is a transform on the
// page body, so the page never scrolls; every box is measured with the camera at rest.
(() => {
  const F = window.__film || {};
  const q = s => document.querySelector(s);
  const qa = s => [...document.querySelectorAll(s)];
  const R = e => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width || r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
  const union = list => {
    const rs = list.filter(Boolean);
    if (!rs.length) return null;
    const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y));
    return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y };
  };
  // finds an element: a selector, or [selector, text pattern] for the first match whose text fits
  const find = spec => {
    if (typeof spec === 'string') return q(spec);
    const [sel, re] = spec;
    const rx = new RegExp(re);
    return qa(sel).find(e => rx.test(e.textContent.replace(/\s+/g, ' ').trim())) || null;
  };
  window.__find = find;

  // where things are on the page, in page pixels, with the camera at rest. spec: { name: selector |
  // [selector, pattern] | { all: selector } } (an "all" gives the union of every match)
  window.__rects = spec => {
    const b = document.body, keep = b.style.transform;
    b.style.transform = 'none';
    const out = { docH: b.offsetHeight };
    for (const [k, v] of Object.entries(spec)) out[k] = v && v.all ? union(qa(v.all).map(R)) : R(find(v));
    b.style.transform = keep;
    return out;
  };
  window.__text = spec => { const e = find(spec); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
  // the points of an SVG line chart's plot area: the grid lines' ends, in pixels from the plot's box
  window.__plot = sel => {
    const plot = q(sel), svg = plot && plot.querySelector('svg');
    if (!svg) return null;
    const b = document.body, keep = b.style.transform;
    b.style.transform = 'none';
    const pr = plot.getBoundingClientRect(), sr = svg.getBoundingClientRect();
    const g = svg.querySelector('line.grid');
    const ys = [...svg.querySelectorAll('line.grid')].map(l => +l.getAttribute('y1'));
    const out = { ox: sr.left - pr.left, oy: sr.top - pr.top, x1: +g.getAttribute('x1'), x2: +g.getAttribute('x2'), yTop: Math.min(...ys), yBot: Math.max(...ys) };
    b.style.transform = keep;
    return out;
  };

  // a mouse pointer over an element at (x, y) pixels from its top left at the camera's scale of 1: the
  // site's charts read the pointer against their own unscaled geometry (clientX minus the box's left),
  // so the event carries the unscaled offset; the drawn cursor is put at the scaled one
  let hovered = null;
  window.__hover = (sel, x, y, s) => {
    const e = q(sel);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    e.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + x, clientY: r.top + y, bubbles: true, pointerType: 'mouse' }));
    hovered = e;
    return { x: r.left + x * s, y: r.top + y * s };
  };
  window.__unhover = () => { if (hovered) hovered.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerType: 'mouse' })); hovered = null; };

  // the band at the foot of the frame that holds the captions (video/render.mjs frames every shot above
  // it), and the height of its soft top edge, in CSS pixels of the 1280 by 720 frame: tall enough that a
  // card, a row or a picture the band crosses while the camera moves fades out instead of being cut
  const BAND = Number.isFinite(F.band) ? F.band : 120, EDGE = 30;
  const PAPER = '247,244,236';
  // the top of the band for this frame: where it should be (t0), or higher, over the glyphs of any line
  // of text that its soft edge would cut in half, so a line at the foot of a shot shows whole or not at all
  const bandTop = t0 => {
    let top = t0;
    for (let x = 12; x < 1280; x += 24) {
      for (let dy = -3; dy <= EDGE + 1; dy += 4) {
        const r = document.caretRangeFromPoint(x, t0 + dy);
        const n = r && r.startContainer;
        if (!n || n.nodeType !== 3 || !n.length) continue;
        const k = Math.min(r.startOffset, n.length - 1);
        r.setStart(n, k); r.setEnd(n, k + 1);
        const g = r.getBoundingClientRect();
        if (!g.height || g.height > 90) continue;
        const gt = g.top + g.height * 0.1, gb = g.bottom - g.height * 0.1;
        if (gb > t0 - 2 && gt < t0 + EDGE) top = Math.min(top, gt - EDGE);
      }
    }
    return Math.max(t0 - 90, top);
  };
  let O = null;
  const css = (e, text) => { e.style.cssText = text; return e; };
  const make = () => {
    const root = document.documentElement;
    root.style.overflow = 'hidden';
    root.style.background = 'rgb(' + PAPER + ')';
    document.body.style.transformOrigin = '0 0';
    const ov = 'position:fixed;pointer-events:none;z-index:2147483000;';
    O = {};
    O.wash = css(document.createElement('div'), ov + 'border-radius:6px;opacity:0;');
    O.hl = css(document.createElement('div'), ov + 'border-radius:10px;opacity:0;');
    O.scrim = css(document.createElement('div'), ov + `left:0;right:0;bottom:0;top:${720 - BAND}px;background:linear-gradient(to bottom,rgba(${PAPER},0) 0,rgba(${PAPER},0.35) ${Math.round(EDGE * 0.35)}px,rgba(${PAPER},0.8) ${Math.round(EDGE * 0.7)}px,rgb(${PAPER}) ${EDGE}px);`);
    O.cap = css(document.createElement('div'), ov + 'left:50%;bottom:34px;transform:translateX(-50%);width:max-content;max-width:1160px;padding:12px 26px;border-radius:12px;background:#1a1814;box-shadow:0 10px 30px rgba(26,24,20,0.25);font:600 22px/1.35 Inter,system-ui,"Segoe UI",sans-serif;color:#f7f4ec;text-align:center;opacity:0;');
    O.tag = css(document.createElement('div'), ov + 'right:22px;bottom:12px;font:500 12px/1 Inter,system-ui,sans-serif;color:#5c574d;letter-spacing:0.02em;opacity:0;');
    O.tag.textContent = 'Data from CoinGecko';
    O.press = css(document.createElement('div'), ov + 'border-radius:6px;background:rgba(26,24,20,0.18);opacity:0;');
    O.rip = css(document.createElement('div'), ov + 'width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #7a1f2b;opacity:0;');
    const NS = 'http://www.w3.org/2000/svg';
    O.cur = document.createElementNS(NS, 'svg');
    O.cur.setAttribute('viewBox', '0 0 26 26');
    css(O.cur, ov + 'width:30px;height:30px;margin:-2px 0 0 -3px;opacity:0;filter:drop-shadow(0 3px 5px rgba(0,0,0,0.3));');
    const arrow = document.createElementNS(NS, 'path');
    arrow.setAttribute('d', 'M3 2 L3 20.5 L7.8 16 L11.2 23.6 L14.4 22.2 L11 14.8 L17.6 14.8 Z');
    arrow.setAttribute('fill', '#1a1814');
    arrow.setAttribute('stroke', '#ffffff');
    arrow.setAttribute('stroke-width', '1.5');
    arrow.setAttribute('stroke-linejoin', 'round');
    O.cur.append(arrow);
    O.fade = css(document.createElement('div'), ov + `inset:0;background:rgb(${PAPER});opacity:0;`);
    root.append(O.wash, O.hl, O.press, O.rip, O.cur, O.scrim, O.tag, O.fade, O.cap);
    O.capText = null;
  };

  window.__apply = S => {
    if (!O) make();
    window.scrollTo(0, 0);
    const b = document.body, docH = b.offsetHeight;
    const cam = S.cam || { fx: 640, fy: 360, s: 1 };
    const s = cam.s;
    let tx = 640 - cam.fx * s, ty = 360 - cam.fy * s;
    // below a scale of 1 the page is narrower than the frame: it may sit anywhere between the two edges
    tx = Math.min(Math.max(0, 1280 - 1280 * s), Math.max(Math.min(0, 1280 - 1280 * s), tx));
    ty = Math.min(0, Math.max(Math.min(0, 720 - BAND - docH * s), ty));
    b.style.transform = `translate(${tx.toFixed(2)}px,${ty.toFixed(2)}px) scale(${s.toFixed(4)})`;
    const V = (x, y) => [tx + x * s, ty + y * s];

    let hx = null, hy = null;
    if (S.hover) {
      const h = window.__hover(S.hover.sel, S.hover.x, S.hover.y, s);
      if (h) { hx = h.x; hy = h.y; }
    } else if (hovered) window.__unhover();

    const c = S.cur;
    if (c && c.o > 0) {
      const [vx, vy] = V(c.x ?? 0, c.y ?? 0);
      const x = c.atHover && hx != null ? hx : vx, y = c.atHover && hy != null ? hy : vy;
      O.cur.style.left = `${x}px`; O.cur.style.top = `${y}px`; O.cur.style.opacity = c.o;
      if (c.click != null && c.click < 1) {
        O.rip.style.left = `${x + 1}px`; O.rip.style.top = `${y + 1}px`;
        O.rip.style.opacity = (1 - c.click).toFixed(3);
        O.rip.style.transform = `scale(${(0.35 + 1.1 * c.click).toFixed(3)})`;
      } else O.rip.style.opacity = 0;
    } else { O.cur.style.opacity = 0; O.rip.style.opacity = 0; }

    const p = S.press;
    if (p && p.o > 0) {
      const [x, y] = V(p.x, p.y);
      Object.assign(O.press.style, { left: `${x}px`, top: `${y}px`, width: `${p.w * s}px`, height: `${p.h * s}px`, opacity: p.o.toFixed(3) });
    } else O.press.style.opacity = 0;

    const cap = S.cap;
    if (cap && cap.o > 0) {
      const key = `${cap.lead || ''}|${cap.text}`;
      if (O.capText !== key) {
        O.cap.replaceChildren();
        if (cap.lead) { const l = document.createElement('span'); l.textContent = cap.lead + ' '; l.style.color = '#f2b8bf'; O.cap.append(l); }
        O.cap.append(cap.text);
        O.capText = key;
      }
      O.cap.style.opacity = cap.o;
      O.cap.style.transform = `translateX(-50%) translateY(${((1 - cap.o) * 10).toFixed(2)}px)`;
    } else O.cap.style.opacity = 0;
    // S.mask: a page y from which the band covers the page too, for a shot that must end higher; the band
    // is drawn first, so the caret test below reads the page, not the band
    O.scrim.style.display = 'none'; O.cap.style.display = 'none'; O.fade.style.display = 'none';
    const t0 = Math.min(720 - BAND, Number.isFinite(S.mask) ? ty + S.mask * s : Infinity);
    const top = bandTop(t0);
    O.scrim.style.top = `${top}px`;
    O.scrim.style.display = ''; O.cap.style.display = ''; O.fade.style.display = '';
    const w = S.wash;
    if (w && w.o > 0) {
      const [x, y] = V(w.x - 10, w.y - 10);
      // w.a: how much of the page around the box is covered (1: none of it shows)
      Object.assign(O.wash.style, { left: `${x}px`, top: `${y}px`, width: `${(w.w + 20) * s}px`, height: `${(w.h + 20) * s}px`, opacity: 1, boxShadow: `0 0 0 4000px rgba(${PAPER},${((w.a ?? 0.94) * w.o).toFixed(3)})` });
    } else O.wash.style.opacity = 0;
    O.tag.style.opacity = S.tag === false ? 0 : 1;

    const hl = S.hl;
    if (hl && hl.o > 0) {
      const pad = hl.pad ?? 8, [x, y] = V(hl.x - pad, hl.y - pad);
      Object.assign(O.hl.style, { left: `${x}px`, top: `${y}px`, width: `${(hl.w + 2 * pad) * s}px`, height: `${(hl.h + 2 * pad) * s}px`, opacity: 1,
        border: `2px solid rgba(122,31,43,${hl.o})`, boxShadow: `0 0 0 4000px rgba(${PAPER},${(0.6 * hl.o).toFixed(3)}), 0 6px 26px rgba(122,31,43,${(0.18 * hl.o).toFixed(3)})` });
    } else O.hl.style.opacity = 0;

    O.fade.style.opacity = S.fade || 0;

    // every dash mark or double hyphen of the page that shows in this frame: above the band, inside the
    // box of a wash that hides the rest, and not under a full fade (video/render.mjs stops the film on one)
    if ((S.fade || 0) >= 0.99) return { dashes: [] };
    let box = { l: 0, t: 0, r: 1280, b: top };
    if (w && w.o * (w.a ?? 0.94) >= 0.99) {
      const [x, y] = V(w.x - 10, w.y - 10);
      box = { l: Math.max(0, x), t: Math.max(0, y), r: Math.min(1280, x + (w.w + 20) * s), b: Math.min(top, y + (w.h + 20) * s) };
    }
    return { dashes: dashesIn(box) };
  };

  const DASH = /[‒-―]|--/g;
  const dashesIn = box => {
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n.nodeValue;
      DASH.lastIndex = 0;
      if (!t || !DASH.test(t)) continue;
      const el = n.parentElement;
      if (!el || getComputedStyle(el).visibility !== 'visible') continue;
      DASH.lastIndex = 0;
      for (let m = DASH.exec(t); m; m = DASH.exec(t)) {
        const r = document.createRange();
        r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const seen = [...r.getClientRects()].some(g => g.width > 0 && g.right > box.l && g.left < box.r && g.bottom > box.t && g.top < box.b);
        if (seen) out.push(t.replace(/\s+/g, ' ').trim().slice(0, 120));
      }
    }
    return [...new Set(out)];
  };
})();

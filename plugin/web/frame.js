// Runs inside each version's page, and only while that page is shown in the switcher. It reports where the visitor
// is, moves the page when another version was scrolled or navigated, and draws the number labels in mix mode.
(() => {
  const tag = document.currentScript;
  const { v, shell: port } = tag.dataset;
  tag.remove(); // gone before React compares the page with what it expects
  if (window.parent === window) return;

  const shell = `${location.protocol}//${location.hostname}:${port}`;
  const tell = (bv, data = {}) => window.parent.postMessage({ bv, v, ...data }, shell);
  const root = document.documentElement;
  const path = () => location.pathname + location.search + location.hash;

  // ---------- sections ----------

  function box(el) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height) return r;
    const range = document.createRange(); // a wrapper without a box of its own: measure what is inside
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  }
  function pinned(el) {
    for (let e = el; e && e !== document.body && e !== root; e = e.parentElement) {
      const p = getComputedStyle(e).position;
      if (p === 'fixed' || p === 'sticky') return true;
    }
    return false;
  }
  function sections() {
    const list = [];
    for (const el of document.querySelectorAll('[data-bv]')) {
      const r = box(el);
      if (r.height < 1 || r.width < 1) continue;
      const before = list.at(-1); // several neighbours with one mark are one section
      if (before && before.mark === el.dataset.bv && el.previousElementSibling === before.last) before.last = el;
      else list.push({ mark: el.dataset.bv, el, last: el });
    }
    return list;
  }

  // ---------- keeping the same place in every version ----------

  const bottom = () => Math.max(0, root.scrollHeight - innerHeight);
  function place() {
    const y = scrollY;
    if (y <= 2) return { edge: 'top' };
    if (y >= bottom() - 2) return { edge: 'bottom', ratio: 1 };
    const line = innerHeight * 0.3;
    let best = null;
    for (const s of sections()) {
      const r = box(s.el);
      if (r.top <= line && r.bottom > line && (!best || r.height < best.r.height) && !pinned(s.el)) best = { s, r };
    }
    const spot = { ratio: y / bottom() };
    if (best) Object.assign(spot, { mark: best.s.mark, top: Math.max(0, best.r.top), inside: Math.max(0, -best.r.top) / best.r.height });
    return spot;
  }
  function goTo(spot) {
    if (!spot) return;
    let y = (spot.ratio ?? 0) * bottom();
    if (spot.edge) y = spot.edge === 'top' ? 0 : bottom();
    else if (spot.mark) {
      const s = sections().find((x) => x.mark === spot.mark);
      if (s) { const r = box(s.el); y = scrollY + r.top - spot.top + spot.inside * r.height; }
    }
    leading = 0;
    window.scrollTo({ top: y, behavior: 'instant' });
  }

  // Browsers do not load the lazy pictures of a page that is out of view. Fetch the ones around here with a copy that is
  // never shown, so they are there at once when this version comes to the front.
  const fetched = new Map();
  function fetchPictures() {
    for (const img of document.querySelectorAll('img[loading="lazy"]')) {
      const r = img.getBoundingClientRect();
      if (img.naturalWidth || fetched.has(img) || r.bottom < -innerHeight || r.top > innerHeight * 2) continue;
      const copy = (img.closest('picture') ?? img).cloneNode(true);
      (copy.querySelector('img') ?? copy).loading = 'eager';
      fetched.set(img, copy);
    }
  }

  // Only a page the visitor is really using may move the others. Without this they would push each other around.
  let leading = 0;
  const lead = (e) => {
    if (e && !e.isTrusted) return;
    if (performance.now() > leading) tell('lead');
    leading = performance.now() + 1500;
  };
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) addEventListener(type, lead, { capture: true, passive: true });
  let queued = false;
  addEventListener('scroll', () => {
    if (labels) requestAnimationFrame(drawLabels);
    if (performance.now() > leading || queued) return;
    leading = performance.now() + 1500;
    queued = true;
    requestAnimationFrame(() => { queued = false; tell('place', { place: place(), path: path() }); });
  }, { passive: true });

  // ---------- pages ----------

  // The browser's Back and Forward buttons move the version in which the link was clicked, and that need not be the one in
  // front. With `back` the switcher takes all versions along.
  let back = performance.getEntriesByType('navigation')[0]?.type === 'back_forward';
  if (window.navigation) navigation.addEventListener('navigate', (e) => { back = e.navigationType === 'traverse'; });
  else { // Older browsers do not say so. There, a step in the history right after a click is a # link, and any other is Back.
    let clicked = -1000;
    addEventListener('click', () => { clicked = performance.now(); }, true);
    addEventListener('popstate', () => { back = performance.now() - clicked > 200; });
  }
  const moved = () => tell('path', { path: path(), back });
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) { const r = original.apply(this, args); back = false; moved(); return r; };
  }
  addEventListener('popstate', () => { if (back) leading = 0; moved(); });
  addEventListener('hashchange', moved);
  addEventListener('click', (e) => {
    // Most other websites refuse to open inside a frame, so links to them get their own tab.
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || a.target || a.origin === location.origin || !/^https?:$/.test(a.protocol)) return;
    e.preventDefault();
    window.open(a.href, '_blank', 'noopener');
  });
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !/^[0-9]$/.test(e.key) || e.defaultPrevented) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
    tell('key', { key: e.key });
  });

  // ---------- number labels ----------

  let labels = null; // { map, picked, scale, compact } while mix mode is on
  let host = null;
  const css = `
    :host { all: initial; position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; }
    .ring { position: absolute; box-sizing: border-box; pointer-events: none; border: var(--w) solid transparent; }
    .ring.on { border-color: #ff5a1f; }
    button { all: unset; position: absolute; display: flex; align-items: center; gap: .45em; box-sizing: border-box;
      height: 2em; padding: 0 .65em; border-radius: .45em; background: #17171a; color: #fff; cursor: pointer; white-space: nowrap;
      font: 600 var(--f)/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums;
      box-shadow: 0 0 0 1px rgb(255 255 255 / .35), 0 .15em .6em rgb(0 0 0 / .3); }
    button span { font-weight: 450; opacity: .75; }
    [hidden] { display: none; }
    button:hover, button:focus-visible { background: #3a3a40; }
    button:focus-visible { outline: 2px solid #ff5a1f; outline-offset: 2px; }
    button.on { background: #ff5a1f; color: #1a0a03; }
    button.on span { opacity: .8; }`;

  function drawLabels() {
    if (!labels || !document.body) { host?.remove(); host = null; return; }
    if (!host?.isConnected) {
      host = document.createElement('bv-labels');
      host.attachShadow({ mode: 'open' }).innerHTML = `<style>${css}</style><div></div>`;
      root.append(host);
    }
    const layer = host.shadowRoot.lastElementChild;
    const size = 14 / labels.scale;
    host.style.setProperty('--f', `${size}px`);
    host.style.setProperty('--w', `${3 / labels.scale}px`);
    const items = sections().filter((s) => labels.map[s.mark]);
    while (layer.children.length > items.length * 2) layer.lastChild.remove();
    const placed = [];
    items.forEach((s, i) => {
      let ring = layer.children[i * 2];
      let btn = layer.children[i * 2 + 1];
      if (!ring) {
        ring = Object.assign(document.createElement('div'), { className: 'ring' });
        btn = document.createElement('button');
        btn.append(document.createElement('b'), document.createElement('span'));
        btn.addEventListener('click', () => tell('pick', { mark: btn.dataset.mark }));
        layer.append(ring, btn);
      }
      const { label, name } = labels.map[s.mark];
      const on = labels.picked.includes(s.mark);
      const first = box(s.el);
      const last = box(s.last);
      const top = first.top + scrollY;
      const left = first.left + scrollX;
      Object.assign(ring.style, { top: `${top}px`, left: `${left}px`, width: `${first.width}px`, height: `${last.bottom - first.top}px` });
      ring.className = on ? 'ring on' : 'ring';
      if (btn.dataset.mark !== s.mark || btn.firstChild.textContent !== label) {
        btn.dataset.mark = s.mark;
        btn.firstChild.textContent = label;
        btn.lastChild.textContent = name;
      }
      btn.className = on ? 'on' : '';
      btn.lastChild.hidden = labels.compact;
      btn.title = name;
      btn.setAttribute('aria-pressed', on);
      const w = btn.offsetWidth;
      const h = btn.offsetHeight;
      const gap = size * 0.6;
      let x = left + gap;
      const y = top + gap;
      // A header often lies on top of the hero. Slide the second label along so both can be read.
      for (const p of placed) if (y < p.y + p.h && y + h > p.y && x < p.x + p.w + gap / 2 && x + w > p.x) x = p.x + p.w + gap / 2;
      placed.push({ x, y, w, h });
      btn.style.left = `${x}px`;
      btn.style.top = `${y}px`;
    });
  }
  setInterval(() => { if (labels) drawLabels(); }, 250); // pages move on their own: images, fonts, animations

  // ---------- talking to the switcher ----------

  let known = '';
  function reportMarks() {
    const marks = [...new Set([...document.querySelectorAll('[data-bv]')].map((e) => e.dataset.bv))];
    if (marks.join() === known) return;
    known = marks.join();
    tell('marks', { marks });
  }
  let waiting = null;
  let lastPlace = null;
  addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== shell || !e.data?.bv) return;
    const m = e.data;
    if (m.bv === 'place') {
      lastPlace = m.place;
      goTo(m.place);
      fetchPictures();
      // A new page still grows for a moment. Go there again, unless the visitor has taken over.
      if (m.fresh) for (const ms of [50, 150, 400]) setTimeout(() => { if (lastPlace === m.place && performance.now() > leading) goTo(m.place); }, ms);
    }
    if (m.bv === 'show') requestAnimationFrame(() => {
      if (performance.now() > leading) goTo(m.place); // again: the page may have changed while nobody saw it
      requestAnimationFrame(() => tell('drawn'));
    });
    if (m.bv === 'labels') { labels = m.labels; drawLabels(); }
    if (m.bv === 'reload') location.reload();
    if (m.bv === 'path' && m.path !== path()) {
      leading = 0;
      location.replace(m.path); // not a step of its own in the browser's history: Back has to undo what the visitor did
    }
    if (m.bv === 'find') {
      const s = sections().find((x) => x.mark === m.mark);
      if (s) { lead(); window.scrollTo({ top: scrollY + box(s.el).top - 12, behavior: 'instant' }); tell('place', { place: place(), path: path() }); }
    }
  });
  function ready() {
    tell('ready', { path: path(), back });
    reportMarks();
    new MutationObserver(() => { clearTimeout(waiting); waiting = setTimeout(reportMarks, 250); })
      .observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready); else ready();
  addEventListener('load', () => { if (!leading && lastPlace) { goTo(lastPlace); fetchPictures(); } });
})();

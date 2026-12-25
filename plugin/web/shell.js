// The switcher page: one live frame per version, tabs to flip between them, and a panel to pick sections by number.
const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const stage = $('stage');

const SIZES = { fit: null, desktop: [1440, 900], tablet: [834, 1112], phone: [390, 844] };
let state = null;
const frames = new Map(); // version id -> { box, frame, tag, tab, port, marks, loading }
let active = null; // the version the visitor chose
let front = null; // the version on screen: the chosen one, as soon as it has been drawn
let leader = null; // the version the visitor is using; the others follow it
let showAll = false;
let mixing = false;
let path = null; // the page all versions are on
let place = { edge: 'top' };
let placeOf = null; // the version that said so
const visited = new Map(); // page -> the place there when the visitor left it, for the browser's Back button
let returning = { id: null, until: 0 }; // the version that Back moved. For a moment only this one says what the page is
let picks = {}; // mark -> version id

const ids = () => state.versions.map((v) => v.id);
const who = () => state?.assistant ?? 'Claude'; // the assistant that opened this page
const post = (name, body) => fetch(`/__bv/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
const tell = (id, bv, data) => { const f = frames.get(id); f?.frame.contentWindow?.postMessage({ bv, ...data }, originOf(f)); };
const originOf = (f) => `${location.protocol}//${location.hostname}:${f.port}`;

// ---------- names and numbers ----------

const split = (mark) => { const at = mark.lastIndexOf('/'); return at < 0 ? ['', mark] : [mark.slice(0, at), mark.slice(at + 1)]; };
const title = (slot) => { const t = slot.replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const numberOf = (mark) => { const [page, slot] = split(mark); return state.sections[page]?.[slot]; };
const short = (mark, id) => `${id.slice(1)}.${numberOf(mark)}`;
const full = (mark, id) => `${split(mark)[0]} ${short(mark, id)}`.trim(); // what to say in the chat: "about 1.2"

// ---------- frames ----------

function addFrame(v) {
  const frame = make('iframe', { title: `${v.id} ${v.name}`, allow: 'fullscreen; autoplay; clipboard-write; encrypted-media; geolocation; camera; microphone' });
  // Everything a page needs, except replacing the switcher itself.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation');
  const box = make('div', { className: 'version' }, make('div', { className: 'wait' }), frame);
  const tag = make('button', { className: 'name-tag', onclick: () => { showAll = false; show(v.id); } });
  const tab = make('button', { id: `tab-${v.id}`, onclick: () => show(v.id) });
  tab.setAttribute('role', 'tab');
  const f = { box, frame, tag, tab, port: v.port, marks: [], loading: false };
  frame.addEventListener('load', () => { if (f.loading) settled(f); });
  frames.set(v.id, f);
  stage.append(box, tag);
  return f;
}

function settled(f) { f.loading = false; f.box.classList.add('ready'); loadNext(); }

function open(f) {
  f.loading = true;
  f.loaded = true;
  f.frame.src = originOf(f) + path;
}

// The version in front goes first. The rest load once it is there, so the first view is not slowed down.
let patience;
function loadNext() {
  clearTimeout(patience);
  const next = [active, ...ids()].map((id) => frames.get(id)).find((f) => f && !f.loaded);
  if (!next) return;
  if ([...frames.values()].some((f) => f.loading) && next !== frames.get(active)) { patience = setTimeout(() => { open(next); loadNext(); }, 5000); return; }
  open(next);
  loadNext();
}

// ---------- where things go ----------

// Browsers do not draw a page that is out of view. So the old version stays in front until the new one says that it has
// been drawn. Without this there is a white flash at every switch.
let late = null;
function swap() { clearTimeout(late); late = null; front = active; layout(); }

let lastLayout = '';
function layout() {
  if (!state) return;
  if (front !== active && !late) {
    if (!showAll && frames.has(front) && frames.get(active).box.matches('.ready.away')) late = setTimeout(swap, 150);
    else front = active;
  }
  const area = stage.getBoundingClientRect();
  const whole = { w: document.body.clientWidth, h: document.body.clientHeight - $('bar').offsetHeight };
  const size = SIZES[$('width').value];
  const pad = 16;
  const spots = new Map();
  let [w, h] = size ?? [whole.w, whole.h];
  if (showAll) {
    // Every page keeps the size it has on its own and is only shown smaller, so nothing in it moves around.
    const n = frames.size;
    let best = { scale: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const scale = Math.min(1, (area.width - pad * (cols + 1)) / cols / w, ((area.height - pad * (rows + 1)) / rows - 28) / h);
      if (scale > best.scale) best = { scale, cols, rows };
    }
    const { scale, cols, rows } = best;
    const left = (area.width - cols * w * scale - (cols - 1) * pad) / 2;
    const top = (area.height - rows * (h * scale + 28) - (rows - 1) * pad) / 2;
    ids().forEach((id, i) => spots.set(id, { x: left + (i % cols) * (w * scale + pad), y: top + Math.floor(i / cols) * (h * scale + 28 + pad) + 28, scale }));
  } else {
    let scale = 1;
    if (!size || w === 1440) { // fills the area; with the mix panel open the page gets smaller instead of narrower
      scale = Math.min(1, area.width / w);
      h = area.height / scale;
    } else scale = Math.min(1, (area.width - pad * 2) / w, (area.height - pad * 2) / h);
    for (const id of ids()) spots.set(id, { x: (area.width - w * scale) / 2, y: (area.height - h * scale) / 2, scale });
  }
  const animate = lastLayout === `${w}x${h}`; // only when no page has to be laid out again
  lastLayout = `${w}x${h}`;
  stage.classList.toggle('moving', animate);
  for (const [id, f] of frames) {
    const s = spots.get(id);
    f.box.style.cssText = `width:${w}px;height:${h}px;transform:translate(${Math.round(s.x)}px,${Math.round(s.y)}px) scale(${s.scale});z-index:${id === front ? 3 : id === active ? 2 : 1};--scale:${s.scale}`;
    f.box.classList.toggle('framed', showAll || (Boolean(size) && w * s.scale < area.width));
    f.frame.inert = !showAll && id !== active; // the Tab key does not lead into a version nobody sees
    const away = f.frame.inert && id !== front;
    if (!away && f.box.classList.contains('away')) tell(id, 'show', { place: id === placeOf ? null : place }); // null: it is there already
    f.box.classList.toggle('away', away);
    f.tag.hidden = !showAll;
    f.tag.style.transform = `translate(${Math.round(s.x)}px,${Math.round(s.y) - 28}px)`;
    f.scale = s.scale;
  }
  if (mixing) sendLabels();
}

// ---------- switching ----------

function show(id) {
  if (!frames.has(id)) return;
  const changed = active !== id;
  if (changed) { clearTimeout(late); late = null; }
  active = id;
  leader = id;
  layout();
  paintBar();
  if (!showAll) frames.get(id).frame.focus({ preventScroll: true });
  if (changed && !frames.get(id).loaded) loadNext();
  history.replaceState(null, '', mixing ? '#mix' : showAll ? '#all' : `#${id}`);
}

function paintBar() {
  for (const v of state.versions) {
    const { tab, tag } = frames.get(v.id);
    for (const e of [tab, tag]) e.replaceChildren(make('b', { textContent: v.id }), ...(v.ownLook ? [lookDot(v)] : []), ...(v.name ? [make('span', { textContent: v.name })] : []));
    tab.title = (v.mix ? `Made from ${describe(v.mix)}` : v.from ? `Made from ${v.from}` : 'How your site was at the start') + (v.ownLook ? `. ${aboutLook(v)}` : '');
    tab.dataset.status = v.status ?? '';
    tab.setAttribute('aria-selected', !showAll && v.id === active);
    tab.tabIndex = v.id === active ? 0 : -1;
    frames.get(v.id).box.firstChild.textContent = state.type === 'next' ? `Starting ${v.id}. The first time takes a few seconds.` : `Loading ${v.id}`;
  }
  $('all').setAttribute('aria-pressed', showAll);
  $('mix').setAttribute('aria-pressed', mixing);
  document.title = `${showAll ? 'All versions' : active} · ${state.project}`;
  const last = state.versions.at(-1).id;
  $('tip-choose').textContent = `“choose ${last}”`;
}
const aboutLook = (v) => (v.ownLook === v.id ? 'It has colors and fonts of its own' : `It has the colors and fonts of ${v.ownLook}`);
function lookDot(v) { const e = make('i', { className: 'own-look', title: aboutLook(v) }); e.setAttribute('role', 'img'); e.setAttribute('aria-label', aboutLook(v)); return e; }
const describe = (mix) => Object.entries(mix).filter(([, id]) => id).map(([mark, id]) => full(mark, id)).join(', ');

function setAll(on) { showAll = on; show(active); }
function setMix(on) {
  mixing = on;
  $('panel').hidden = !on;
  show(active);
  if (on) { paintPanel(); post('number', {}); } else for (const id of frames.keys()) tell(id, 'labels', { labels: null });
}

// ---------- picking sections ----------

// All sections of the page in front, in page order. One that only some versions have goes after its neighbour.
function rows() {
  const list = [];
  for (const id of [active, ...ids()]) {
    let after = -1;
    for (const mark of frames.get(id).marks) {
      const at = list.indexOf(mark);
      if (at >= 0) after = at; else if (numberOf(mark)) list.splice(++after, 0, mark);
    }
  }
  return list;
}

function pick(mark, id) {
  if (picks[mark] === id) delete picks[mark]; else picks[mark] = id;
  post('picks', { picks });
  paintPanel();
  sendLabels();
}

function sendLabels() {
  for (const [id, f] of frames) {
    const map = Object.fromEntries(f.marks.filter(numberOf).map((m) => [m, { label: full(m, id), name: title(split(m)[1]) }]));
    tell(id, 'labels', { labels: { map, picked: Object.keys(picks).filter((m) => picks[m] === id), scale: f.scale, compact: f.scale < 0.6 } });
  }
}

function paintPanel() {
  const here = rows();
  const focused = document.activeElement?.dataset?.key;
  const page = here.map((m) => split(m)[0]).find(Boolean);
  $('panel-title').textContent = page ? `Mix sections: ${page} page` : 'Mix sections';
  const head = make('tr', {}, make('th', { scope: 'col' }), ...ids().map((id) => {
    const b = make('button', { textContent: id, title: `Show ${id}`, onclick: () => show(id) });
    return make('th', { scope: 'col' }, b);
  }));
  const body = here.map((mark) => make('tr', {}, make('th', { scope: 'row', textContent: title(split(mark)[1]) }), ...ids().map((id) => {
    if (!frames.get(id).marks.includes(mark)) return make('td', { className: 'none', textContent: '–', title: `${id} does not have this section` });
    const b = make('button', { textContent: short(mark, id), onclick: () => { if (picks[mark] !== id && !showAll) show(id); pick(mark, id); tell(id, 'find', { mark }); } });
    b.dataset.key = `${mark} ${id}`;
    b.setAttribute('aria-pressed', picks[mark] === id);
    return make('td', {}, b);
  })));
  $('grid').replaceChildren(make('thead', {}, head), make('tbody', {}, ...body));
  if (focused) $('grid').querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();

  const chosen = Object.entries(picks);
  const elsewhere = chosen.filter(([m]) => !here.includes(m));
  $('others').hidden = !elsewhere.length;
  $('others').replaceChildren('Also picked: ', ...elsewhere.map(([m, id]) => make('button', { textContent: `${full(m, id)} ${title(split(m)[1])} ×`, title: 'Remove', onclick: () => pick(m, id) })));
  const open = here.filter((m) => !picks[m]).map((m) => title(split(m)[1]));
  $('open').textContent = !chosen.length ? `Sections you do not pick are not guessed. ${who()} asks you about them.` : open.length ? `Not picked on this page: ${open.join(', ')}. ${who()} will ask you about ${open.length > 1 ? 'these' : 'this one'}.` : 'Every section on this page is picked.';
  $('look').hidden = new Set(Object.values(picks)).size < 2;
  $('sentence').hidden = !chosen.length;
  $('sentence').textContent = sentence();
  $('copy').disabled = $('clear').disabled = !chosen.length;
  $('copied').textContent = '';
}

const sentence = () => {
  const order = Object.entries(picks).sort(([a], [b]) => split(a)[0].localeCompare(split(b)[0]) || numberOf(a) - numberOf(b));
  return `I want a website with ${order.map(([m, id]) => full(m, id)).join(', ')}`;
};

async function copy() {
  const text = sentence();
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const area = make('textarea', { value: text });
    document.body.append(area);
    area.select();
    ok = document.execCommand('copy');
    area.remove();
  }
  $('copied').textContent = ok ? `Copied. Paste it into your chat with ${who()}.` : `Select the line above and copy it into your chat with ${who()}.`;
}

// ---------- messages from the pages ----------

addEventListener('message', (e) => {
  const f = frames.get(e.data?.v);
  if (!f || e.source !== f.frame.contentWindow || e.origin !== originOf(f)) return;
  const { bv: kind, v: id, back } = e.data;
  if (kind === 'lead') leader = id;
  if (kind === 'drawn' && id === active && front !== active) swap();
  if (kind === 'key') onDigit(e.data.key);
  if (kind === 'pick') pick(e.data.mark, id);
  const decides = performance.now() < returning.until ? id === returning.id : id === leader || back;
  if (e.data.path && e.data.path !== path && decides) { // to another page, or back to one
    visited.set(path, place);
    leader = placeOf = id;
    path = e.data.path;
    const known = back && visited.get(path);
    place = known || { edge: 'top' };
    sessionStorage.setItem('page', JSON.stringify({ root: state.root, path }));
    if (known) tell(id, 'place', { place, fresh: true });
    if (back) { // Safari moves all versions back by itself. Sending them there at the same time would stop that halfway
      returning = { id, until: performance.now() + 500 };
      setTimeout(() => goAlong(id), 100);
    } else goAlong(id);
  }
  if (kind === 'place' && id === leader && e.data.path === path) { place = e.data.place; placeOf = id; follow('place', { place }); }
  if (kind === 'ready') {
    settled(f);
    if (id !== leader) { if (e.data.path !== path) send(id); tell(id, 'place', { place, fresh: true }); }
  }
  if (kind === 'marks') {
    f.marks = e.data.marks;
    if (e.data.marks.some((m) => !numberOf(m))) post('marks', { marks: e.data.marks });
    if (mixing) { paintPanel(); sendLabels(); }
  }
});
function follow(kind, data) { for (const id of frames.keys()) if (id !== leader) tell(id, kind, data); }
function goAlong(from) { for (const [id, f] of frames) if (id !== from) { f.sent = 0; send(id); } }
// A version may redirect this page to another one. After three tries it stays where that leads, or it would load forever.
function send(id) { const f = frames.get(id); f.sent = (f.sent ?? 0) + 1; if (f.sent <= 3) tell(id, 'path', { path }); }

// ---------- news from the server ----------

function onState(next) {
  if (!next) return;
  // A version that was made a moment ago may have no address yet. It is shown as soon as it has one.
  next.versions = next.versions.filter((v) => v.port || frames.has(v.id));
  if (!next.versions.length) return;
  if (state && state.key !== next.key) { location.reload(); return; } // another site, or an updated plugin, at this address
  const first = !state;
  const known = new Set(frames.keys());
  state = next;
  picks = next.picks ?? {};
  if (first) {
    const last = JSON.parse(sessionStorage.getItem('page')); // after a reload, but not when another site was here before
    path = last?.root === state.root ? last.path : state.home;
  }
  for (const [id, f] of frames) if (!ids().includes(id)) { f.box.remove(); f.tag.remove(); frames.delete(id); }
  for (const v of state.versions) {
    const f = frames.get(v.id) ?? addFrame(v);
    if (v.port && f.port !== v.port) { f.port = v.port; f.loaded = false; }
  }
  const tabs = state.versions.map((v) => frames.get(v.id).tab);
  if (tabs.some((t, i) => $('tabs').children[i] !== t) || $('tabs').children.length !== tabs.length) $('tabs').replaceChildren(...tabs);
  const added = ids().filter((id) => !known.has(id));
  if (first) { active = ids().includes(state.current) ? state.current : ids()[0]; leader = active; fromHash(); }
  else if (added.length) { active = added.at(-1); leader = active; frames.get(active).tab.scrollIntoView({ inline: 'nearest' }); }
  else if (!frames.has(active)) active = leader = state.current;
  for (const e of document.querySelectorAll('.assistant')) e.textContent = who();
  layout();
  paintBar();
  if (mixing) { paintPanel(); sendLabels(); }
  loadNext();
  if (first && mixing) post('number', {});
}

function fromHash() {
  const h = location.hash.slice(1);
  showAll = h === 'all';
  mixing = h === 'mix';
  $('panel').hidden = !mixing;
  if (frames.has(h)) active = leader = h;
}

function message(text) { $('over').hidden = !text; $('over').firstElementChild.textContent = text; }
let lost;
let done = false;
const news = new EventSource('/__bv/events');
news.addEventListener('state', (e) => { clearTimeout(lost); lost = null; message(''); onState(JSON.parse(e.data)); });
news.addEventListener('reload', (e) => tell(JSON.parse(e.data).v, 'reload'));
news.addEventListener('bye', (e) => {
  const { chosen } = JSON.parse(e.data);
  if (!chosen) return;
  done = true;
  news.close();
  message(`${chosen} is now your website. You can close this tab.`);
});
news.addEventListener('error', () => { if (!done) lost ??= setTimeout(() => message(`The version switcher is not running. Ask ${who()} to open the versions again.`), 3000); });

// ---------- controls ----------

function onDigit(key) {
  if (key === '0') setAll(!showAll);
  else if (frames.has(`v${key}`)) { showAll = false; show(`v${key}`); }
}
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches('select, input, textarea')) return;
  if (/^[0-9]$/.test(e.key)) onDigit(e.key);
  if (e.key === 'Escape' && !$('tips').hidden) tips(false);
});
$('tabs').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const list = ids();
  showAll = false;
  show(list[(list.indexOf(active) + step + list.length) % list.length]);
  frames.get(active).tab.focus();
});
$('all').onclick = () => setAll(!showAll);
$('mix').onclick = () => setMix(!mixing);
$('copy').onclick = copy;
$('clear').onclick = () => { picks = {}; post('picks', { picks }); paintPanel(); sendLabels(); };
$('width').value = sessionStorage.getItem('width') ?? 'fit';
$('width').onchange = () => { sessionStorage.setItem('width', $('width').value); layout(); };
const tips = (on) => { $('tips').hidden = !on; $('help').setAttribute('aria-expanded', on); };
$('help').onclick = () => tips($('tips').hidden);
addEventListener('pointerdown', (e) => { if (!$('tips').contains(e.target) && e.target !== $('help')) tips(false); });
addEventListener('blur', () => tips(false)); // a click inside a page
addEventListener('hashchange', () => { if (state) { fromHash(); setMix(mixing); } });
new ResizeObserver(layout).observe(stage);

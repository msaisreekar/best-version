// Reads one version: its pages, the sections on them, where each section lives in the source, and how it looks.
import fs from 'node:fs';
import path from 'node:path';
import { definedIn, looksOnPage, namesOnPage, rulesByName, themeNames } from './compare.mjs';
import { attr, autoMark, barsOn, elementAt, findMarks, keepBars, parse, sectionTexts, strip, unmarkedBlocks, walk } from './marks.mjs';
import { hash, isMarkedType, listFiles, listPages } from './site.mjs';
import { registerMarks, splitMark, versionDir, within } from './state.mjs';
import { codeWithoutPaint, cssWithoutPaint, paintInCss, paintVariables } from './theme.mjs';

const read = (p) => { try { return fs.readFileSync(p, 'latin1'); } catch { return ''; } };
export const isRemote = (url) => /^([a-z][a-z+.-]*:|\/\/)/i.test(url);

// ---------- plain HTML: marking sections without anyone's help ----------

export function markStatic(root, state, id) {
  const dir = versionDir(root, id);
  const parent = state.versions.find((v) => v.id === id)?.from;
  let home;
  for (const p of listPages(dir, state)) { // the home page comes first
    const file = path.join(dir, p.file);
    const before = read(file);
    let after = autoMark(before, p.page, home && sectionTexts(home));
    if (after !== before) {
      after = keepBars(before, after, (parent && read(path.join(versionDir(root, parent), p.file))) || home || '');
      fs.writeFileSync(file, after, 'latin1');
    }
    if (!p.page) home = after;
  }
}

// ---------- reading a version ----------

// React sends slow parts of a page at the end and moves them into place with a script. This does the same, so that
// sections are found where a visitor sees them.
export function settle(html) {
  let out = html;
  for (let i = 0; i < 100 && /<div hidden(?:="")? id="S:/.test(out); i++) {
    const late = [...walk(parse(out))].find((n) => n.tag === 'div' && /^S:/.test(attr(n, 'id') ?? '') && attr(n, 'hidden') !== null);
    if (!late) break;
    const id = attr(late, 'id').slice(2);
    const content = out.slice(late.openEnd, late.end).replace(/<\/div>$/, '');
    out = out.slice(0, late.start) + out.slice(late.end);
    const spot = new RegExp(`<template id="([BP]):${id}"></template>`).exec(out);
    if (!spot) continue;
    let end = spot.index + spot[0].length;
    if (spot[1] === 'B') { // up to the end of this part, the placeholder is replaced too
      const marks = /<!--(\$[?!~]?|\/\$)-->/g;
      marks.lastIndex = end;
      for (let depth = 1, m; depth && (m = marks.exec(out));) { depth += m[1] === '/$' ? -1 : 1; end = m.index; }
    }
    out = out.slice(0, spot.index) + content + out.slice(end);
  }
  return out;
}

async function openPage(port, start) {
  let at = start;
  for (let hops = 0; hops < 4; hops++) {
    const url = new URL(at, `http://127.0.0.1:${port}`);
    const r = await fetch(url, { headers: { 'x-bv-raw': '1' }, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
    if (r.status < 300 || r.status > 399) return r.ok ? { html: settle(Buffer.from(await r.arrayBuffer()).toString('latin1')), sentTo: hops ? at : null } : { problem: `answers with error ${r.status}` };
    const next = new URL(r.headers.get('location') ?? '', url);
    if (next.port !== url.port) return { problem: `sends visitors to ${next.origin}` };
    at = next.pathname + next.search;
  }
  return { problem: 'keeps redirecting' };
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// Milliseconds since something in this folder was last written, moved or deleted.
export function sinceLastChange(dir, files) {
  let last = 0;
  for (const f of new Set([...files, ...files.map((x) => path.dirname(x))])) {
    try { const s = fs.statSync(path.join(dir, f)); last = Math.max(last, s.mtimeMs, s.ctimeMs); } catch { /* just deleted */ }
  }
  return Math.max(0, Date.now() - last);
}

export async function scan(root, state, id, ports = {}) {
  const dir = versionDir(root, id);
  const { files } = listFiles(dir, state.type);
  // Right after a change, a dev server still answers with the old page (measured: up to 0.23 seconds).
  const age = state.type === 'next' ? sinceLastChange(dir, files) : Infinity;
  if (age < 1000) await wait(1000 - age);
  const places = new Map(); // mark -> [{ file, line, index, alone }]
  const pages = listPages(dir, state);
  const homeFile = pages.find((p) => !p.page)?.file;
  for (const file of files.filter(isMarkedType).sort((a, b) => (b === homeFile) - (a === homeFile))) {
    const marks = findMarks(read(path.join(dir, file)));
    for (const { mark, line, index } of marks) {
      if (!places.has(mark)) places.set(mark, []);
      places.get(mark).push({ file, line, index, alone: marks.length === 1 });
    }
  }
  const until = Date.now() + 80_000;
  const visit = async (p) => {
    p.html = '';
    if (state.type === 'static') p.html = read(path.join(dir, p.file));
    else if (!p.path) p.problem = 'needs a value in its address';
    else if (Date.now() > until) p.problem = 'was not reached in time';
    else {
      try { Object.assign(p, { html: '' }, await openPage(ports[id], p.path)); } catch (e) { p.problem = `could not be opened (${e.cause?.message ?? e.message})`; }
    }
    p.html ??= '';
    p.marks = [...new Set(findMarks(p.html).map((m) => m.mark))];
    p.unmarked = p.html && !p.sentTo ? unmarkedBlocks(p.html) : [];
  };
  const visitAll = (queue) => Promise.all(Array.from({ length: 4 }, async () => { // a few at a time: a dev server builds each page on first visit
    for (let p; (p = queue.shift());) await visit(p);
  }));
  await visitAll(pages.filter((p) => !p.pattern));
  // A page such as /blog/[slug] needs a real address. The links on the other pages have one.
  const links = [...new Set(pages.flatMap((p) => [...(p.html ?? '').matchAll(/<a\s[^>]*?\bhref="(\/[^"?#]*)/g)].map((m) => m[1])))].sort();
  for (const p of pages) if (p.pattern) p.path = links.find((l) => p.pattern.test(l) && !pages.some((q) => q.path === l)) ?? null;
  await visitAll(pages.filter((p) => p.pattern));
  // A component can still carry the mark of a page that is gone.
  const has = new Set([...places.keys()].filter((m) => pages.some((p) => p.page === splitMark(m).page || p.marks.includes(m))));
  const bars = new Map(); // mark -> { role: 'header' or 'footer', pages: where it stands }
  for (const p of pages) for (const [mark, role] of barsOn(p.html)) bars.set(mark, { role, pages: new Set([...(bars.get(mark)?.pages ?? []), p.page]) });
  const version = { id, name: state.versions.find((v) => v.id === id)?.name ?? '', dir, files, pages, places, has, bars };
  const behind = age < 10_000 ? new Set(notShown(version).map((m) => splitMark(m).page)) : new Set();
  if (behind.size) { // a busy computer can need longer
    await wait(1500);
    await visitAll(pages.filter((p) => behind.has(p.page)));
  }
  return version;
}

// Marks that are in the files, but not on the finished page they belong to.
export const notShown = (version) => [...version.has].filter((m) => !version.pages.some((p) => p.marks.includes(m)) && version.pages.some((p) => p.page === splitMark(m).page && p.html && !p.sentTo));

// Sections in the order a visitor meets them. Those on pages that could not be opened come last.
export const marksInOrder = (version) => [...new Set([...version.pages.flatMap((p) => p.marks), ...version.has])].filter((m) => version.has.has(m));

// Page by page, so that every page counts from its own top: header 1, hero 2, and so on.
export function numberSections(state, versions) {
  let added = 0;
  for (const v of versions) {
    for (const p of v.pages) added += registerMarks(state, p.marks.filter((m) => v.has.has(m)));
    // Sections that were not met on any page, because it could not be opened. They count after the shared header.
    const seen = new Set(v.pages.flatMap((p) => p.marks));
    const open = markedPages(v);
    const everywhere = [...seen].filter((m) => !splitMark(m).page && open.every((p) => p.marks.includes(m)));
    const rest = [...v.has].filter((m) => !seen.has(m));
    for (const page of new Set(rest.map((m) => splitMark(m).page))) added += registerMarks(state, [...everywhere, ...rest.filter((m) => splitMark(m).page === page)]);
  }
  return added;
}

// ---------- what a page is styled with ----------

// A new picture often keeps the name of the old one. So wherever a local file is named, its content is what counts.
const contentOf = (file) => { try { return `file-${hash(fs.readFileSync(file))}`; } catch { return null; } };
const PICTURE = /(?:\/_next\/image\?url=([^&"'\s]+))|((?:[^\s"'(),=&;]|&amp;)+\.(?:png|jpe?g|webp|avif|gif|svg|ico|mp4|webm|mp3|ogg|wav|pdf|woff2?))(?=["'\s),?#]|$)/gi;
const filesByContent = (text, locate) => text.replace(PICTURE, (all, viaNext, url) => {
  if (/^\/_next\/static\/media\//.test(url ?? '')) return /\.([\da-f]{6,})\.\w+$/.exec(url)?.[1] ?? all; // the name holds a fingerprint already
  const address = viaNext ? decodeURIComponent(viaNext) : url;
  return (!isRemote(address) && contentOf(locate(address))) || all;
});

function withImports(file, dir, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  const css = read(file).replace(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?\s*;/g, (all, url) => {
    const at = path.join(path.dirname(file), url);
    return isRemote(url) || !fs.existsSync(at) ? all : withImports(at, dir, seen);
  });
  return filesByContent(css, (url) => (url.startsWith('/') ? path.join(dir, url) : path.join(path.dirname(file), url)));
}

export function localFile(dir, pageFile, url) {
  let clean = url.split(/[?#]/)[0];
  try { clean = decodeURI(clean); } catch { /* keep it as written */ }
  return clean.startsWith('/') ? path.join(dir, clean) : path.join(dir, path.dirname(pageFile), clean);
}

const styleTags = (html, nodes) => nodes.filter((n) => n.tag === 'style').map((n) => html.slice(n.openEnd, n.end).replace(/<\/style>$/i, '')).join('\n');
const isStylesheet = (n) => n.tag === 'link' && /stylesheet/i.test(attr(n, 'rel') ?? '') && attr(n, 'href');

export function stylesOf(state, version, page) {
  if (page.styles?.of !== page.html) page.styles = { of: page.html, ...readStyles(state, version, page) };
  return page.styles;
}
function readStyles(state, version, page) {
  const nodes = [...walk(parse(page.html))];
  const sheets = nodes.filter(isStylesheet).map((n) => attr(n, 'href'));
  const publicDir = state.type === 'next' ? path.join(version.dir, 'public') : version.dir;
  const html = filesByContent(page.html, (url) => (state.type === 'next' ? path.join(publicDir, url) : localFile(version.dir, page.file, url)));
  const out = { html, css: '', modules: [], links: sheets.filter(isRemote), scripts: [], extra: '', sheets: [] };
  if (state.type === 'static') {
    for (const url of sheets.filter((u) => !isRemote(u))) {
      const file = localFile(version.dir, page.file, url);
      out.css += `\n${withImports(file, publicDir)}`;
      out.sheets.push(within(version.dir, file));
    }
    for (const n of nodes) {
      if (n.tag !== 'script' || /json/.test(attr(n, 'type') ?? '')) continue;
      const src = attr(n, 'src');
      if (!src) out.scripts.push(page.html.slice(n.openEnd, n.end));
      else if (!isRemote(src)) out.scripts.push(read(localFile(version.dir, page.file, src)));
      else if (/tailwind/.test(src)) out.links.push(src);
    }
  } else {
    const files = version.files.filter((f) => /\.(css|scss|sass|less)$/.test(f)).sort();
    const isModule = (f) => /\.module\.\w+$/.test(f);
    out.sheets = files.filter((f) => !isModule(f));
    out.css = out.sheets.map((f) => withImports(path.join(version.dir, f), publicDir)).join('\n');
    out.modules = files.filter(isModule).map((f) => ({ base: path.basename(f).replace(/\.module\.\w+$/, ''), text: withImports(path.join(version.dir, f), publicDir) }));
    out.extra = version.files.filter((f) => /^tailwind\.config\./.test(f)).map((f) => read(path.join(version.dir, f))).join('\n');
  }
  out.css += `\n${styleTags(page.html, nodes)}`;
  return out;
}

export const markedPages = (version) => version.pages.filter((p) => p.marks.length);

// Is this a file with more in it than one section?
export const holdsMore = (version, file) => version.pages.some((p) => p.file === file) || /(^|\/)(layout|template|default|_app)\.\w+$/.test(file);

/*
  Adds to a version what looksOnPage() finds out about each section:
    looks, layouts, views: mark -> { on: { page: fingerprint }, code }, for sameLook()
    markups: mark -> { page: its HTML }     texts: mark -> text
    rules, paint, uses, fixed, needs, takes, names, own: mark -> Set
  and for the version as a whole: allPaint (every color and font of its sections and variables), variables (those that hold
  one: name -> values), defines (all variables and animations: name -> values), known (all classes, ids and elements) and theme (the names of
  its own Tailwind colors and fonts).
*/
export function addLooks(state, version) {
  if (version.looks) return version;
  const sets = ['rules', 'paint', 'uses', 'fixed', 'needs', 'takes', 'names', 'own'];
  for (const key of ['looks', 'layouts', 'views', 'markups', 'texts', 'variables', ...sets]) version[key] = new Map();
  const known = new Set(version.pages.flatMap((p) => [...namesOnPage(p.html)]));
  Object.assign(version, { known, allPaint: new Set(), defines: new Map(), theme: { colors: [], fonts: [] } });
  for (const page of markedPages(version)) {
    const styles = stylesOf(state, version, page);
    const theme = themeNames(styles);
    for (const p of [...theme.config.colors, ...theme.config.fonts.map((f) => `font ${f}`)]) version.allPaint.add(p);
    for (const [name, values] of paintVariables(styles.css)) {
      if (!version.variables.has(name)) version.variables.set(name, values);
      for (const p of paintInCss(values.map((v) => `${name}:${v}`).join(';'))) version.allPaint.add(p);
    }
    for (const [name, values] of definedIn([styles.css, ...styles.modules.map((m) => m.text)].join('\n'))) version.defines.set(name, [...new Set([...(version.defines.get(name) ?? []), ...values])]);
    for (const key of ['colors', 'fonts']) version.theme[key] = [...new Set([...version.theme[key], ...theme.all[key]])];
    for (const [mark, found] of looksOnPage(styles, known)) {
      version.markups.set(mark, { ...version.markups.get(mark), [page.page]: found.markup });
      version.texts.set(mark, `${version.texts.get(mark) ?? ''}${found.text}`);
      for (const [map, value] of [[version.looks, found.look], [version.layouts, found.layout], [version.views, found.view]]) map.set(mark, { on: { ...map.get(mark)?.on, [page.page]: value } });
      for (const key of sets) version[key].set(mark, new Set([...(version[key].get(mark) ?? []), ...found[key]]));
      for (const p of found.paint) version.allPaint.add(p);
    }
  }
  // A component can behave differently while it looks the same, so its code counts too: the whole file if it is there
  // for this section only, and just the section's own element in a page or layout that also holds other things.
  if (state.type === 'next') {
    for (const mark of version.looks.keys()) {
      const own = (version.places.get(mark) ?? []).map((p) => {
        const text = read(path.join(version.dir, p.file));
        return strip(p.alone && !holdsMore(version, p.file) ? text : elementAt(text, p.index));
      });
      version.looks.get(mark).code = own.map(hash).sort().join();
      version.layouts.get(mark).code = own.map((text) => hash(codeWithoutPaint(text, version.theme))).sort().join();
    }
  }
  return version;
}

// A class from a CSS module has a made-up name on the page. This is what it is called in every version: "hero.module .title".
// A copy of the file for a mix, such as hero-v2.module.css, counts as the same one.
const inModule = (file, name) => `${file.replace(/-v\d+$/, '')}.module ${name}`;
export function plainName(name) {
  const [, file, own] = /^\.([\w-]+)-module__[\w-]+?__([\w-]+)$/.exec(name) ?? /^\.([\w-]+?)_([\w-]+)__[\w-]{5}$/.exec(name) ?? [];
  return file ? inModule(file, `.${own}`) : name;
}

// What the stylesheets of a version say about a section with these names: name -> rules, over all of its pages. With
// `bare`, without colors and fonts.
export function stylesFor(state, version, names, bare) {
  const plain = [...names].map(plainName);
  const found = new Map();
  const done = new Set();
  const add = (css, wanted, known, as) => {
    if (done.has(css)) return;
    done.add(css);
    const holds = bare ? new Set([...version.variables.keys()]) : null;
    for (const [name, rules] of rulesByName(css, wanted, known)) {
      const text = bare ? rules.split('\n').map((r) => cssWithoutPaint(r, holds)).filter((r) => /\{[^{}]/.test(r)).join('\n') : rules;
      if (text) found.set(as(name), (found.get(as(name)) ?? '') + text);
    }
  };
  for (const page of markedPages(version)) {
    const { css, modules } = stylesOf(state, version, page);
    add(css, names, version.known, (name) => name);
    for (const m of modules) {
      const start = inModule(m.base, '');
      const own = plain.filter((n) => n.startsWith(start)).map((n) => n.slice(start.length));
      if (own.length) add(m.text, new Set([...own, ...[...names].filter((n) => n[0] === '<')]), new Set(), (name) => (name[0] === '<' ? name : inModule(m.base, name)));
    }
  }
  return found;
}

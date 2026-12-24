// Links: to files, to other pages, and to places on a page such as #prices. When sections of several versions come
// together, some of them no longer lead anywhere.
import fs from 'node:fs';
import path from 'node:path';
import { attr, parse, sectionsOf, utf8, walk } from './marks.mjs';
import { isRemote, localFile } from './scan.mjs';

export const folderOf = (file) => path.posix.dirname(file);

// Everything a piece of HTML points at: [{ url, attr, tag, node }]
export function linksIn(html) {
  const list = [];
  for (const n of walk(parse(html))) {
    const add = (name, url) => { if (url && !isRemote(url) && !(n.tag === 'a' ? /^(\?|\{)/ : /^(#|\?|data:|\{)/).test(url)) list.push({ url, attr: name, tag: n.tag, node: n }); };
    for (const name of ['src', 'href', 'poster']) add(name, attr(n, name)?.trim());
    for (const part of (attr(n, 'srcset') ?? '').split(/,\s+/)) add('srcset', part.trim().split(/\s+/)[0]);
    for (const m of (attr(n, 'style') ?? '').matchAll(/url\(\s*(?:&quot;|["'])?([^"')&]+)/g)) add('style', m[1]);
  }
  return list;
}

// Seen from a page in another folder, relative links have to be written in another way to lead to the same place.
export function relocate(text, fromPage, toPage) {
  const [here, there] = [fromPage, toPage].map(folderOf);
  if (here === there) return text;
  const move = (url) => {
    if (!url || /^[/#?{]/.test(url) || isRemote(url)) return url;
    const [, to, rest] = /^([^?#]*)([\s\S]*)$/.exec(url);
    return `${path.posix.relative(there, path.posix.join(here, to)) || '.'}${to.endsWith('/') ? '/' : ''}${rest}`;
  };
  let out = text;
  for (const n of [...walk(parse(text))].reverse()) { // from the end, so that the positions of the others stay right
    const tag = text.slice(n.start, n.openEnd)
      .replace(/(\s(?:src|href|poster)\s*=\s*)(["']?)([^"'\s>]+)/gi, (_, name, quote, url) => name + quote + move(url))
      .replace(/(\ssrcset\s*=\s*)(["'])([\s\S]*?)\2/gi, (_, name, quote, list) => name + quote + list.split(/,\s+/).map((part) => part.replace(/\S+/, move)).join(', ') + quote)
      .replace(/(url\(\s*(?:&quot;|["'])?)([^"')&]+)/g, (_, start, url) => start + move(url));
    out = out.slice(0, n.start) + tag + out.slice(n.openEnd);
  }
  return out;
}

// ---------- where a link leads ----------

const addressIn = (url) => url.split(/[?#]/)[0];
// The place on the page. Plain "#" and "#top" lead to its top, and "#/x" and "#!x" belong to a script. Pages are read
// byte by byte, so the place is too.
const placeIn = (url) => /#(?!top$|[!/:])(.+)$/i.exec(url)?.[1].replace(/%([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) ?? null;
const spellings = (file) => [file, `${file}.html`, path.join(file, 'index.html')];

function sectionAround(node) {
  for (let n = node; n; n = n.parent) if (attr(n, 'data-bv')) return attr(n, 'data-bv');
  return null;
}

// The places on a page: id -> the section it is in
function placesOn(page) {
  if (!page.ids) {
    page.ids = new Map();
    for (const n of walk(parse(page.html))) for (const id of [attr(n, 'id'), n.tag === 'a' && attr(n, 'name')]) if (id && !page.ids.has(id)) page.ids.set(id, sectionAround(n));
  }
  return page.ids;
}

// The page of this version that an address on `page` leads to, if it is one that could be read.
function pageAt(state, version, page, address) {
  if (!address) return page;
  if (state.type === 'next') return version.pages.find((p) => p.path === address.replace(/(.)\/$/, '$1'));
  const files = spellings(localFile(version.dir, page.file, address));
  return version.pages.find((p) => files.includes(path.join(version.dir, p.file)));
}

// Next.js also answers for files in the app folder: app/icon.png as /icon.png?icon.1a2b.png, app/feed.xml/route.ts as /feed.xml
function madeByNext(version, address) {
  const name = path.posix.basename(address);
  const plain = name.replace(/(-[a-z0-9]{6})?\.\w+$/, '');
  return version.files.some((f) => {
    if (!/^(src\/)?app\//.test(f)) return false;
    const own = path.basename(f.replace(/\/route\.\w+$/, ''));
    return own === name || own.split('.')[0] === plain;
  });
}

// Returns a function that says whether a link on a page of this version leads nowhere. In Next.js an address can also be
// answered by a redirect or another server. So a page is only missed when one of the other versions has it.
export function deadLinks(state, version, others = []) {
  const isThere = (file) => spellings(file).some((f) => fs.existsSync(f));
  const answers = (v, address) => v.pages.some((p) => p.path === address || p.pattern?.test(address));
  const inNext = (address, url) => {
    if (!address.startsWith('/') || /^\/(_next|api)\//.test(address)) return true;
    if (/\.\w{2,12}$/.test(address)) return madeByNext(version, address) || isThere(localFile(path.join(version.dir, 'public'), 'x', url));
    const page = address.replace(/(.)\/$/, '$1');
    return answers(version, page) || !others.some((v) => answers(v, page));
  };
  return (page, url) => {
    const address = addressIn(url);
    if (address && !(state.type === 'next' ? inNext(address, url) : isThere(localFile(version.dir, page.file, url)))) return true;
    const target = placeIn(url) && pageAt(state, version, page, address);
    return Boolean(target?.html) && !placesOn(target).has(placeIn(url));
  };
}

const allLinks = (state, version, isDead) => version.pages.flatMap((page) => linksIn(page.html).map(({ url, node }) => ({ version, page, url, mark: sectionAround(node), dead: isDead(page, url) })));

// ---------- after a change ----------

// The links that lead nowhere in this version, each with `worked`: the same link in a version where it leads somewhere.
// A link that never did is left out, because a script may handle it. `origin` names the version a section is from.
export function lostLinks(state, version, sources, isDead, origin) {
  const before = sources.flatMap((s) => allLinks(state, s, deadLinks(state, s)));
  const lost = new Map();
  for (const link of allLinks(state, version, isDead)) {
    if (!link.dead) continue;
    const same = before.filter((l) => l.url === link.url);
    const own = same.filter((l) => l.version.id === origin(link.mark));
    const then = own.length ? own : same;
    const here = then.filter((l) => l.page.page === link.page.page);
    const worked = (here.length ? here : then).find((l) => !l.dead);
    if (then.length && !worked) continue;
    // In Next.js an address means the same on every page, so it is listed once.
    const key = state.type === 'next' && addressIn(link.url) ? link.url : `${link.page.file} ${link.url}`;
    if (!lost.has(key)) lost.set(key, { ...link, worked });
  }
  return [...lost.values()];
}

// Where the section is now that a lost link led to, in words.
export function placeNow(state, version, { page, url, worked }, name) {
  const place = placeIn(url);
  const there = place && worked && pageAt(state, worked.version, worked.page, addressIn(url));
  const mark = there && placesOn(there).get(place);
  if (!mark) return '';
  const now = version.pages.find((p) => p.page === there.page && p.marks.includes(mark));
  if (!now) return `. It led to the section ${name(mark)}, which is not in ${version.id}`;
  const id = placesOn(now).has(place) ? place : attr(sectionsOf(now.html).find((s) => s.mark === mark).node, 'id');
  if (!id) return `. It led to the section ${name(mark)}, which has no id here: give it id="${utf8(place)}"`;
  const to = now === page ? '' : state.type === 'next' ? now.path : path.posix.relative(folderOf(page.file), now.file);
  return `. It led to the section ${name(mark)}, which is now ${to}#${utf8(id)}`;
}

// The ids that links in this version lead to
export const wantedIds = (version) => new Set(version.pages.flatMap((p) => linksIn(p.html).map((l) => placeIn(l.url))));

function withoutLinks(html, goes) {
  let out = html;
  for (const n of [...walk(parse(html))].reverse()) {
    if (n.tag === 'a' && goes({ url: attr(n, 'href'), text: html.slice(n.openEnd, n.end) })) out = out.slice(0, n.start) + out.slice(n.end);
  }
  return out.replace(/<li\b[^>]*><\/li>/g, ''); // a menu item that held nothing else
}

// For comparing a section with the version it is from: both pieces of HTML without the links in `gone`. Those lead nowhere
// in this version, so by now they may lead somewhere else or be taken out. An id that a link needs may be new as well.
export function apartFromLinks(there, here, gone, wanted) {
  const links = [...walk(parse(there))].filter((n) => n.tag === 'a').map((n) => ({ url: attr(n, 'href'), text: there.slice(n.openEnd, n.end) }));
  const isGone = (l) => gone.has(l.url);
  const changed = (l) => links.some((x) => isGone(x) && x.text === l.text) && !links.some((x) => !isGone(x) && x.text === l.text && x.url === l.url);
  return [withoutLinks(there, isGone), withoutLinks(here, changed).replace(/ id="([^"]*)"/g, (all, id) => (wanted.has(id) && !there.includes(all) ? '' : all))];
}

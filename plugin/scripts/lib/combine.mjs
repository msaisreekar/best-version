// Mixing. For plain HTML the script moves the sections itself. For any site it lists what is left to do by hand,
// and checks the finished mix against the versions its sections came from.
import fs from 'node:fs';
import path from 'node:path';
import { attr, parse, rangeOf, sectionsOf, textOf, utf8, walk } from './marks.mjs';
import { sameLook } from './compare.mjs';
import { apartFromLinks, deadLinks, folderOf, linksIn, lostLinks, placeNow, relocate, wantedIds } from './links.mjs';
import { foreign, mixPalette, onlyColorsDiffer } from './look.mjs';
import { sameBar } from './plan.mjs';
import { addLooks, localFile, notShown, plainName, stylesFor } from './scan.mjs';
import { splitMark, within } from './state.mjs';
import { isPaintClass, structureOf } from './theme.mjs';

const pageIn = (version, page) => version.pages.find((p) => p.page === page && p.html);
const order = (html) => [...new Set(sectionsOf(html).map((s) => s.mark))];

// The section as this version shows it on this page. Shared sections may differ a little per page, such as the
// highlighted menu item, so the same page is the best source, then one from the same folder, then any other.
function sourceOf(version, page, file, mark) {
  const own = pageIn(version, page);
  if (own?.marks.includes(mark)) return own;
  const others = splitMark(mark).page ? [] : version.pages.filter((p) => p.html && p.marks.includes(mark));
  return others.find((p) => folderOf(p.file) === folderOf(file)) ?? others[0] ?? null;
}

const lineStart = (html, at) => html.lastIndexOf('\n', at - 1) + 1;
const indentAt = (html, at) => /^[ \t]*/.exec(html.slice(lineStart(html, at), at))[0];

function placeSection(html, mark, source) {
  const from = rangeOf(source.html, mark);
  const text = source.html.slice(from.start, from.end);
  const old = rangeOf(html, mark);
  if (old) return { html: html.slice(0, old.start) + text + html.slice(old.end), how: 'replaced' };
  // New on this page: put it next to the same neighbour it had before.
  const marks = order(source.html);
  const at = marks.indexOf(mark);
  for (const near of marks.slice(0, at).reverse()) {
    const r = rangeOf(html, near);
    if (r) return { html: `${html.slice(0, r.end)}\n\n${indentAt(html, r.start)}${text}${html.slice(r.end)}`, how: 'added', after: near };
  }
  for (const near of marks.slice(at + 1)) {
    const r = rangeOf(html, near);
    if (r) return { html: `${html.slice(0, r.start)}${text}\n\n${indentAt(html, r.start)}${html.slice(r.start)}`, how: 'added', before: near };
  }
  const end = /<\/main>|<\/body>/i.exec(html)?.index ?? html.length;
  return { html: `${html.slice(0, end)}${text}\n${html.slice(end)}`, how: 'added', atEnd: true };
}

function removeSection(html, mark) {
  const r = rangeOf(html, mark);
  if (!r) return html;
  const start = html.slice(lineStart(html, r.start), r.start).trim() ? r.start : lineStart(html, r.start);
  return html.slice(0, start) + html.slice(r.end).replace(/^[ \t]*\r?\n(\s*\n)?/, '');
}

const same = (a, b) => { try { return fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };

// Brings along pictures and other files the section shows. A different file of the same name gets a new name.
function bringFiles(section, from, fromPage, targetDir, page, copied) {
  const text = relocate(section, fromPage, page);
  let out = text;
  for (const { url, attr: name, tag } of linksIn(text)) {
    if (name === 'href' && tag !== 'link' && !/\.(pdf|zip|png|jpe?g|webp|svg|mp4|docx?|xlsx?)([?#]|$)/i.test(url)) continue; // links to pages
    const src = localFile(from.dir, page, url);
    const dst = localFile(targetDir, page, url);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile() || same(src, dst)) continue;
    let place = dst;
    if (fs.existsSync(dst)) {
      const ext = path.extname(url.split(/[?#]/)[0]);
      const renamed = ext ? url.replace(ext, `-${from.id}${ext}`) : `${url}-${from.id}`;
      place = localFile(targetDir, page, renamed);
      out = out.split(url).join(renamed);
    }
    fs.mkdirSync(path.dirname(place), { recursive: true });
    fs.copyFileSync(src, place);
    copied.add(within(targetDir, place));
  }
  return out;
}

// instead: a mark that is left out -> the one that takes its place, such as another version's header with a name of its own
export function combineStatic(byId, base, targetDir, decided, pagesOut, instead = new Map()) {
  const log = { moved: [], removed: [], copied: new Set(), addedPages: [] };
  const files = new Map([...byId.values()].flatMap((v) => v.pages).map((p) => [p.file, p]));
  for (const { file, page } of files.values()) {
    if (pagesOut.includes(page)) continue;
    const wanted = [...decided].filter(([mark, id]) => id && splitMark(mark).page === page);
    let start = byId.get(base).pages.find((p) => p.file === file);
    let startId = base;
    if (!start) { // a page that only another version has
      if (!page || !wanted.length) continue;
      startId = wanted[0][1];
      start = pageIn(byId.get(startId), page);
      if (!start) continue;
      log.addedPages.push(file);
    }
    let html = start.html;
    if (startId !== base) html = bringFiles(html, byId.get(startId), start.file, targetDir, file, log.copied);
    const offered = new Set([...byId.values()].flatMap((v) => v.pages.find((p) => p.file === file)?.marks ?? []));
    // The section as another version has it, ready for this page: its links and files fit
    const fetched = (mark, id) => {
      const source = sourceOf(byId.get(id), page, file, mark);
      if (!source) return null;
      const range = rangeOf(source.html, mark);
      return { source, range, text: bringFiles(source.html.slice(range.start, range.end), byId.get(id), source.file, targetDir, file, log.copied) };
    };
    const note = (mark, id, source, how) => log.moved.push({ mark, from: id, file, lentBy: source.file === file ? null : source.file, ...how });
    const done = new Set();
    for (const [mark, next] of instead) {
      const [id, old] = [decided.get(next), rangeOf(html, mark)];
      const piece = old && !rangeOf(html, next) && fetched(next, id);
      if (!piece) continue;
      html = html.slice(0, old.start) + piece.text + html.slice(old.end);
      note(next, id, piece.source, { how: 'instead', of: mark });
      done.add(next);
    }
    for (const [mark, id] of decided) {
      if (!offered.has(mark) || done.has(mark)) continue;
      if (id === null) { if (rangeOf(html, mark)) { html = removeSection(html, mark); log.removed.push({ mark, file }); } continue; }
      if (id === startId) continue;
      const piece = fetched(mark, id);
      if (!piece || (!rangeOf(html, mark) && piece.source.page !== page)) continue; // that version does not show it on this page
      const { source, range, text } = piece;
      const placed = placeSection(html, mark, { html: source.html.slice(0, range.start) + text + source.html.slice(range.end) });
      html = placed.html;
      note(mark, id, source, { ...placed, html: undefined });
    }
    const out = path.join(targetDir, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, 'latin1');
  }
  return log;
}

// What the styles of a version say about one of its sections, and what those of another version (`target`) would make of it.
// missing: names with styles there and none here. differs: with other styles here. needs: variables and animations that are
// not defined here. other: those that are something else here. With `bare`, without colors and fonts. In words, "<h2" is h2.
export function styleGaps(state, from, target, mark, bare = false) {
  for (const v of [from, target]) addLooks(state, v);
  const names = from.names.get(mark) ?? new Set();
  const there = stylesFor(state, from, names, bare);
  const here = stylesFor(state, target, new Set([...names, ...(target.names.get(mark) ?? [])]), bare);
  const own = [...new Set([...(from.own.get(mark) ?? [])].map(plainName))].filter((n) => there.has(n));
  const takes = [...(from.takes.get(mark) ?? [])].filter((x) => !(bare && from.variables.has(x)));
  return {
    there, here, missing: own.filter((n) => !here.has(n)), differs: own.filter((n) => here.has(n) && here.get(n) !== there.get(n)),
    needs: takes.filter((x) => !target.defines.has(x)),
    other: takes.filter((x) => target.defines.has(x) && !(from.defines.get(x) ?? []).every((value) => target.defines.get(x).includes(value))),
  };
}
// The declarations in rules like ".card{padding:24px;gap:8px}", one by one
const declared = (rules) => [...rules.matchAll(/\{([^{}]*)\}/g)].flatMap((m) => m[1].split(';')).map((d) => d.trim()).filter(Boolean);
export const inWords = (names) => names.map((n) => n.replace('<', '')).join(', ');

// Stylesheets, fonts and scripts that one version's pages load and the other's do not.
export function loadsOnly(from, target) {
  const loaded = (v) => new Set(v.pages.flatMap((p) => [...walk(parse(p.html))].map((n) => (n.tag === 'script' ? attr(n, 'src') : n.tag === 'link' && /stylesheet/i.test(attr(n, 'rel') ?? '') ? attr(n, 'href') : null)).filter((u) => u && !u.startsWith('/_next/'))));
  const here = loaded(target);
  return [...loaded(from)].filter((u) => !here.has(u));
}

// ---------- checking a version ----------

function firstDifference(there, here) {
  let i = 0;
  while (i < there.length && there[i] === here[i]) i++;
  const start = Math.max(0, there.lastIndexOf('<', i), i - 200);
  const part = (html) => utf8(html.slice(start, Math.max(i + 40, start + 100))) || 'nothing';
  return `there: ${part(there)}   here: ${part(here)}`;
}

const on = (page) => ` on the ${page || 'home'} page`;

// One header, one footer, nothing missing, and everything in its place.
function misplaced(version, sources, base, mix, name) {
  const problems = [];
  const bars = sameBar(sources);
  const hidden = new Set(notShown(version));
  const idOf = (mark) => (mark in mix ? mix[mark] : base?.id);
  if (base) for (const mark of base.has) if (!(mark in mix) && !version.has.has(mark)) problems.push(`${name(mark)} is missing. It is in every version.`);
  for (const page of version.pages.filter((p) => p.html && !p.sentTo)) {
    const pages = sources.map((s) => ({ id: s.id, marks: s.pages.find((p) => p.page === page.page)?.marks ?? [] }));
    const missing = new Set(pages.flatMap(({ id, marks }) => marks.filter((m) => idOf(m) === id && version.has.has(m) && !hidden.has(m) && !page.marks.includes(m))));
    for (const mark of missing) problems.push(`${name(mark)} is missing${on(page.page)}.`);
    for (const mark of pages.find((p) => p.id === base?.id)?.marks ?? []) {
      const next = mix[mark] === null && bars.get(mark)?.others.find((m) => mix[m]);
      if (next && version.has.has(next) && !page.marks.includes(next) && !missing.has(next)) problems.push(`There is no ${bars.get(mark).role}${on(page.page)}: ${name(next)} from ${mix[next]} belongs there, in the place of ${name(mark)}.`);
    }
    for (const [i, mark] of page.marks.entries()) {
      const twin = bars.get(mark)?.others.find((m) => mix[m] !== null && mix[mark] !== null && page.marks.indexOf(m) > i);
      if (twin) problems.push(`There are two ${bars.get(mark).role}s${on(page.page)}: ${name(mark)} and ${name(twin)}. Keep the one the user picked.`);
    }
    // The header counts as the header, whatever a version calls it.
    const place = (m) => bars.get(m)?.role ?? m;
    const [now, orders] = [page.marks.map(place), pages.map(({ id, marks }) => ({ id, marks, places: marks.map(place) }))];
    const swapped = now.flatMap((a, i) => now.slice(i + 1).map((b, j) => ({ a, b, marks: [page.marks[i], page.marks[i + 1 + j]] }))).map((pair) => {
      const known = orders.filter(({ places }) => pair.a !== pair.b && places.includes(pair.a) && places.includes(pair.b));
      return known.length && known.every(({ places }) => places.indexOf(pair.b) < places.indexOf(pair.a)) ? { ...pair, known: known.find((k) => k.id === base?.id) ?? known[0] } : null;
    }).find(Boolean);
    if (swapped) problems.push(`The order is wrong${on(page.page)}: ${name(swapped.marks[0])} comes before ${name(swapped.marks[1])}. In ${swapped.known.id} it is ${swapped.known.marks.map(name).join(', ')}.`);
  }
  return problems;
}

// Names in a section whose styles here are still those of the version the mix started from
function untouchedIn(state, version, from, base, mark, bare) {
  const { there, here } = styleGaps(state, from, version, mark, bare);
  const was = base ? stylesFor(state, base, from.names.get(mark), bare) : new Map();
  const names = [...new Set([...from.own.get(mark)].map(plainName))];
  return names.filter((n) => was.has(n) && there.has(n) && there.get(n) !== was.get(n) && here.get(n) === was.get(n));
}

// Is this section what the user picked? With the colors and fonts of the site it is now on, if `strange` lists some that
// had to go, and exactly the same otherwise.
function unlike(state, version, from, base, mark, strange, isKept) {
  const problems = [];
  const bare = strange.length > 0;
  const { there, missing, other } = styleGaps(state, from, version, mark, bare);
  const [mine, now] = [from, version].map((v) => new Set([...v.own.get(mark)].map(plainName)));
  const has = (n) => now.has(n) || isKept;
  const gone = missing.filter(has);
  if (gone.length) problems.push(`these have styles in ${from.id} but none here: ${inWords(gone)}`);
  const untouched = untouchedIn(state, version, from, base, mark, bare).filter(has);
  if (untouched.length) problems.push(`these are still styled as in ${base.id}, not as in ${from.id}: ${inWords(untouched)}`);
  const changed = other.filter((x) => version.takes.get(mark).has(x));
  if (changed.length) problems.push(`it uses ${changed.map((x) => (x[0] === '-' ? `${x}, which is ${from.defines.get(x).join(' or ')} in ${from.id} and ${version.defines.get(x).join(' or ')} here` : `${x}, which is another animation here`)).join(', ')}. Give the section its own`);
  if (bare) {
    const known = stylesFor(state, from, from.names.get(mark), false);
    const lost = [...mine].filter((n) => n[0] === '.' && !now.has(n) && (there.has(n) || (!known.has(n) && !isPaintClass(n.slice(1), from.theme))));
    if (lost.length) problems.push(`these classes of ${from.id} are gone: ${inWords(lost)}`);
  }
  const text = version.texts.get(mark) ?? '';
  const uses = (x) => (x[0] === '-' ? new RegExp(`var\\(\\s*${x}\\s*\\)`) : new RegExp(`animat[^;}]*\\b${x.split(' ')[1]}\\b`)).test(text);
  const undefinedHere = [...from.defines.keys()].filter((x) => !version.defines.has(x) && uses(x));
  if (undefinedHere.length) problems.push(`it uses ${undefinedHere.join(', ')}, which ${version.id} does not define`);
  return problems;
}

// Single parts of the layout that a moved section had in its own version and does not have here, in words. A rule may have
// moved to another selector, so what counts is that every part of it still reaches the section. It can be on purpose: in
// another font, a headline may need another size.
export function lostParts(state, version, from, base, mark, bare) {
  if (!from.own.has(mark) || !version.own.has(mark)) return [];
  const { there, here } = styleGaps(state, from, version, mark, bare);
  const untouched = untouchedIn(state, version, from, base, mark, bare); // check() reports these
  const reaches = new Set([...here.values()].flatMap(declared));
  const now = new Set([...version.own.get(mark)].map(plainName));
  return [...now].filter((n) => there.has(n) && here.has(n) && !untouched.includes(n)).map((n) => [n, [...new Set(declared(there.get(n)))].filter((d) => !reaches.has(d))]).filter(([, lost]) => lost.length)
    .map(([n, lost]) => `${inWords([n])} { ${lost.slice(0, 6).join('; ')}${lost.length > 6 ? '; …' : ''} }`);
}

// Returns a list of problems in plain words. `sources` are the versions this one was made from, `entry` is what the
// state says about it: { from: the version it is a copy of, mix: { mark: version id }, style: whose colors and fonts it has,
// or 'keep' if every section kept its own, asked: true if the user asked for that style, checked: true once the mix was
// complete }. From then on the user may change it, so it is no longer compared.
export function check(state, version, sources, entry, name) {
  const problems = [];
  const mix = entry.checked ? null : entry.mix;
  const { style } = entry;
  const base = sources.find((s) => s.id === entry.from);
  if (mix) for (const v of [version, ...sources]) addLooks(state, v);
  if (version.pages.length && version.pages.every((p) => p.problem) && sources.some((s) => s.pages.every((p) => p.problem))) return [`${NOT_OPENED}: ${version.pages.map((p) => `the ${p.page || 'home'} page ${p.problem}`).join(', ')}, and it is the same in the version it was made from. Find out why first.`];
  const isDead = deadLinks(state, version, sources);
  for (const link of lostLinks(state, version, sources, isDead, (mark) => entry.mix?.[mark] ?? entry.from)) problems.push(`Broken link: ${link.page.file} -> ${utf8(link.url)}${placeNow(state, version, link, name)}`);
  for (const p of version.pages) {
    if (p.problem && !/needs a value/.test(p.problem) && !sources.some((s) => s.pages.some((q) => q.page === p.page && q.problem))) problems.push(`The ${p.page || 'home'} page ${p.problem}.`);
    for (const u of p.unmarked) problems.push(`${NO_MARK}${on(p.page)}: ${u.tag} "${u.text}"`);
    for (const mark of p.marks) if (rangeOf(p.html, mark).more) problems.push(`${name(mark)} is${on(p.page)} more than once.`);
  }
  const hidden = new Set(sources.flatMap(notShown)); // shows up under a condition only
  for (const mark of notShown(version)) {
    if (hidden.has(mark) || mix?.[mark] === null) continue;
    const { file, line } = version.places.get(mark)[0];
    problems.push(`${name(mark)} is in ${file}:${line}, but not on the finished page. Either nothing uses it, or that line is a component that does not pass data-bv on: then give the mark to each HTML element directly inside it.`);
  }
  if (!mix) return problems;

  problems.push(...misplaced(version, sources, base, mix, name));
  const palette = base && style !== 'keep' ? mixPalette(state, new Map(sources.map((s) => [s.id, s])), base, mix, entry.asked).palette : null;
  const wanted = wantedIds(version);
  for (const [mark, id] of Object.entries(mix)) {
    if (id === null) { if (version.has.has(mark)) problems.push(`${name(mark)} should be left out, but it is still there.`); continue; }
    if (!version.has.has(mark)) { problems.push(`${name(mark)} from ${id} is missing.`); continue; }
    const from = sources.find((s) => s.id === id);
    if (!from) continue;
    const strange = palette && from !== base ? foreign(from, mark, palette, base) : [];
    const wasDead = deadLinks(state, from);
    for (const p of version.pages.filter((q) => q.marks.includes(mark))) {
      const source = from.pages.find((q) => q.page === p.page && q.marks.includes(mark));
      if (!source) continue;
      const what = `${name(mark)}${splitMark(mark).page === p.page ? '' : on(p.page)}`;
      const gone = new Set(linksIn(source.html).map((l) => l.url).filter((url) => isDead(p, url) && !wasDead(source, url)));
      const [there, here] = apartFromLinks(from.markups.get(mark)[p.page], version.markups.get(mark)[p.page], gone, wanted);
      const [says, saysHere] = [there, here].map((html) => textOf(html, { start: 0, end: html.length }));
      const [built, builtHere] = strange.length ? [there, here].map(structureOf) : [there, here];
      if (says !== saysHere) problems.push(`${what} does not say the same as in ${id}. ${firstDifference(there, here)}`);
      else if (built !== builtHere) problems.push(`${what} is not the same as in ${id} yet. ${firstDifference(built, builtHere)}`);
    }
    if (from === base || !from.looks.has(mark) || !version.looks.has(mark)) continue;
    const same = base && sameLook(version, base, mark) && !sameLook(from, base, mark) && !(style === base.id && onlyColorsDiffer(from, base, mark));
    if (same) problems.push(`${name(mark)} still looks as it does in ${base.id}, not as in ${id}.`);
    else problems.push(...unlike(state, version, from, base, mark, strange, style === 'keep').map((p) => `${name(mark)}: ${p}`));
  }
  return problems;
}
export const NO_MARK = 'No data-bv mark yet';
export const NOT_OPENED = 'No page could be opened, so nothing was checked';

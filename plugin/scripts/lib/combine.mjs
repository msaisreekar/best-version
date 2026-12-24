// Mixing. For plain HTML the script moves the sections itself. For any site it lists what is left to do by hand,
// and checks the finished mix against the versions its sections came from.
import fs from 'node:fs';
import path from 'node:path';
import { attr, parse, rangeOf, sectionsOf, textOf, utf8, walk } from './marks.mjs';
import { sameLook } from './compare.mjs';
import { apartFromLinks, deadLinks, folderOf, linksIn, lostLinks, placeNow, relocate, wantedIds } from './links.mjs';
import { addLooks, allStyledNames, localFile, notShown, onlyStyleDiffers } from './scan.mjs';
import { splitMark, within } from './state.mjs';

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

export function combineStatic(byId, base, targetDir, decided, pagesOut) {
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
    for (const [mark, id] of decided) {
      if (!offered.has(mark)) continue;
      if (id === null) { if (rangeOf(html, mark)) { html = removeSection(html, mark); log.removed.push({ mark, file }); } continue; }
      if (id === startId) continue;
      const source = sourceOf(byId.get(id), page, file, mark);
      if (!source || (!rangeOf(html, mark) && source.page !== page)) continue; // that version does not show it on this page
      const range = rangeOf(source.html, mark);
      const text = bringFiles(source.html.slice(range.start, range.end), byId.get(id), source.file, targetDir, file, log.copied);
      const piece = { html: source.html.slice(0, range.start) + text + source.html.slice(range.end) };
      const placed = placeSection(html, mark, piece);
      html = placed.html;
      log.moved.push({ mark, from: id, file, lentBy: source.file === file ? null : source.file, ...placed, html: undefined });
    }
    const out = path.join(targetDir, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, 'latin1');
  }
  return log;
}

// Classes and ids of a section that have styles where it came from. `missing` have none in the mix, `differs` are
// styled in another way there.
export function styleGaps(state, from, target, mark) {
  addLooks(state, from);
  const there = (from.styled ??= allStyledNames(state, from));
  const here = (target.styled ??= allStyledNames(state, target));
  const names = [...(from.names.get(mark) ?? [])].filter((n) => there.has(n));
  return { missing: names.filter((n) => !here.has(n)), differs: names.filter((n) => here.has(n) && here.get(n) !== there.get(n)) };
}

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

// Returns a list of problems in plain words. `sources` are the versions this one was made from, `entry` is what the
// state says about it: { from: the version it is a copy of, mix: { mark: version id }, style: whose style it follows,
// checked: true once the mix was complete }. From then on the user may change it, so it is no longer compared.
export function check(state, version, sources, entry, name) {
  const problems = [];
  const mix = entry.checked ? null : entry.mix;
  const { style } = entry;
  const base = sources.find((s) => s.id === entry.from);
  if (mix) for (const v of [version, ...sources]) addLooks(state, v);
  const isDead = deadLinks(state, version, sources);
  for (const link of lostLinks(state, version, sources, isDead, (mark) => entry.mix?.[mark] ?? entry.from)) problems.push(`Broken link: ${link.page.file} -> ${utf8(link.url)}${placeNow(state, version, link, name)}`);
  for (const p of version.pages) {
    if (p.problem && !/needs a value/.test(p.problem) && !sources.some((s) => s.pages.some((q) => q.page === p.page && q.problem))) problems.push(`The ${p.page || 'home'} page ${p.problem}.`);
    for (const u of p.unmarked) problems.push(`No data-bv mark yet on the ${p.page || 'home'} page: ${u.tag} "${u.text}"`);
    for (const mark of p.marks) if (rangeOf(p.html, mark).more) problems.push(`${name(mark)} is on the ${p.page || 'home'} page more than once.`);
  }
  const hidden = new Set(sources.flatMap(notShown)); // shows up under a condition only
  for (const mark of notShown(version)) {
    if (hidden.has(mark) || mix?.[mark] === null) continue;
    const { file, line } = version.places.get(mark)[0];
    problems.push(`${name(mark)} is in ${file}:${line}, but not on the finished page. Either nothing uses it, or that line is a component that does not pass data-bv on: then give the mark to each HTML element directly inside it.`);
  }
  const wanted = wantedIds(version);
  for (const [mark, id] of Object.entries(mix ?? {})) {
    if (id === null) { if (version.has.has(mark)) problems.push(`${name(mark)} should be left out, but it is still there.`); continue; }
    if (!version.has.has(mark)) { problems.push(`${name(mark)} from ${id} is missing.`); continue; }
    const from = sources.find((s) => s.id === id);
    const wasDead = from && deadLinks(state, from);
    for (const p of version.pages.filter((q) => q.marks.includes(mark))) {
      const source = from?.pages.find((q) => q.page === p.page && q.marks.includes(mark));
      if (!source) continue;
      const what = `${name(mark)}${splitMark(mark).page === p.page ? '' : ` on the ${p.page || 'home'} page`}`;
      const gone = new Set(linksIn(source.html).map((l) => l.url).filter((url) => isDead(p, url) && !wasDead(source, url)));
      const [there, here] = apartFromLinks(from.markups.get(mark)[p.page], version.markups.get(mark)[p.page], gone, wanted);
      const [says, saysHere] = [there, here].map((html) => textOf(html, { start: 0, end: html.length }));
      if (says !== saysHere) problems.push(`${what} does not say the same as in ${id}. ${firstDifference(there, here)}`);
      else if ((style === 'keep' || style === id) && there !== here) problems.push(`${what} is not the same as in ${id} yet. ${firstDifference(there, here)}`);
    }
    if (from) {
      const { missing } = styleGaps(state, from, version, mark);
      if (missing.length) problems.push(`${name(mark)}: these have styles in ${id} but none here: ${missing.join(' ')}`);
      const unchanged = base && id !== base.id && sameLook(version, base, mark) && !sameLook(from, base, mark);
      if (unchanged && !(style === base.id && onlyStyleDiffers(from, base, mark))) problems.push(`${name(mark)} still looks as it does in ${base.id}, not as in ${id}.`);
    }
  }
  return problems;
}

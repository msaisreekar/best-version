// What needs a look before the user sees a version. Nothing here is broken for certain. It is what the user may not have asked
// for: other colors, sections that changed along with another one, pictures that may clash.
import fs from 'node:fs';
import path from 'node:path';
import { lostParts } from './combine.mjs';
import { sameLook } from './compare.mjs';
import { foreign, inWords, loadedFonts, mixPalette, onlyColorsDiffer } from './look.mjs';
import { attr, parse, sectionsOf, textOf, walk } from './marks.mjs';
import { addLooks, marksInOrder } from './scan.mjs';
import { paintInHtml } from './theme.mjs';

const onPage = (page) => `the ${page || 'home'} page`;
const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list.join(''));

// The rules that reach this section in only one of the two versions, by their selectors: [".btn", "h2"]
function changedRules(a, b, mark) {
  const [x, y] = [a, b].map((v) => v.rules.get(mark) ?? new Set());
  const other = [...[...x].filter((r) => !y.has(r)), ...[...y].filter((r) => !x.has(r))];
  return [...new Set(other.map((r) => (r[0] === '@' ? /\{([^{}]+)\{/.exec(r)?.[1] ?? r.split('{')[0] : r.split('{')[0])))].filter((s) => s.length < 60);
}
const because = (rules) => (rules.length ? ` (by ${rules.slice(0, 3).join(' and ')}${rules.length > 3 ? ' and more' : ''})` : '');
const sameMarkup = (a, b, mark) => { const [x, y] = [a, b].map((v) => v.markups.get(mark) ?? {}); return Object.keys(x).every((p) => !(p in y) || x[p] === y[p]); };

// Colors and fonts that `palette` does not have, and the sections they are in
function strangers(version, marks, palette, name) {
  const found = new Map();
  for (const mark of marks) {
    const list = foreign(version, mark, palette);
    if (list.length) found.set(inWords(version, list), [...(found.get(inWords(version, list)) ?? []), name(mark)]);
  }
  return [...found].map(([paint, where]) => `${paint} in ${and(where)}`);
}

const PICTURE = /\.(png|jpe?g|webp|avif|gif|svg|mp4|webm)$/i;
function newPictures(version, before, palette) {
  const had = new Set(before.files);
  const isSame = (f) => { const [a, b] = [version, before].map((v) => path.join(v.dir, f)); return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); };
  return version.files.filter((f) => PICTURE.test(f) && !(had.has(f) && isSame(f))).map((f) => {
    const strange = /\.svg$/i.test(f) ? [...paintInHtml(fs.readFileSync(path.join(version.dir, f), 'utf8'))].filter((p) => !palette.has(p)) : [];
    return `${f}${strange.length ? ` with ${strange.slice(0, 6).join(', ')}` : ''}`;
  });
}

// A page with two main titles, or two sections with the same title, may hold the same section twice.
function doubles(version, sources, name) {
  const notes = [];
  const count = (html, tag) => [...walk(parse(html))].filter((n) => n.tag === tag && attr(n, 'aria-hidden') !== 'true').length;
  const titles = (page) => {
    const found = new Map();
    for (const { mark, node, end } of sectionsOf(page.html)) {
      const heading = [...walk(node)].find((n) => /^h[1-3]$/.test(n.tag));
      const text = heading && textOf(page.html, { start: heading.openEnd, end: Math.min(heading.end, end) }).toLowerCase();
      if (text) found.set(text, [...new Set([...(found.get(text) ?? []), mark])]);
    }
    return found;
  };
  for (const page of version.pages.filter((p) => p.html && !p.sentTo)) {
    const before = sources.map((s) => s.pages.find((p) => p.page === page.page && p.html)).filter(Boolean);
    if (!before.length) continue;
    for (const tag of ['h1', 'nav', 'header', 'footer']) {
      const [now, most] = [count(page.html, tag), Math.max(...before.map((p) => count(p.html, tag)))];
      if (now > most && now > 1) notes.push(`${onPage(page.page)} has ${now} <${tag}> elements, and had ${most || 'none'}`);
    }
    for (const [text, marks] of titles(page)) if (marks.length > 1 && !before.some((p) => (titles(p).get(text)?.length ?? 0) > 1)) notes.push(`${and(marks.map(name))} on ${onPage(page.page)} have the same title`);
  }
  return notes;
}

// What a version is compared with, what it may use, and what it has besides: colors and fonts that the site does not have, in
// words. None for a new look, or if every section of a mix keeps its own, because then the user wants it like that.
export function newPaint(state, version, sources, entry, name) {
  for (const v of [version, ...sources]) addLooks(state, v);
  const byId = new Map([version, ...sources].map((v) => [v.id, v]));
  const site = byId.get(entry.look === 'same' ? 'v1' : entry.from);
  if (!site) return { strange: [] };
  const { owner, palette } = mixPalette(state, byId, site, entry.mix ?? {}, entry.asked);
  if (entry.look === 'new' || (entry.mix && entry.style === 'keep')) return { owner, palette, strange: [] };
  const from = (mark) => (entry.mix ? ` (from ${entry.mix[mark] ?? entry.from})` : '');
  const fonts = entry.mix ? [] : loadedFonts(state, version).filter((f) => !loadedFonts(state, site).includes(f)).map((f) => `the font ${f}`);
  return { owner, palette, strange: [...strangers(version, marksInOrder(version).filter((m) => version.looks.has(m)), palette, (m) => name(m) + from(m)), ...fonts] };
}

// Returns a list of notes in plain words. The arguments are those of check().
export function review(state, version, sources, entry, name) {
  const notes = [];
  const before = sources.find((s) => s.id === entry.from);
  if (!before) return notes;
  const { owner, palette, strange } = newPaint(state, version, sources, entry, name);
  const byId = new Map(sources.map((v) => [v.id, v]));
  const marks = marksInOrder(version).filter((m) => version.looks.has(m));
  const isKept = entry.mix && entry.style === 'keep';
  const isNew = entry.look === 'new';
  const isBack = entry.look === 'same' && before.id !== 'v1'; // the colors of the site again, so only the rest is compared
  const from = (mark) => entry.mix?.[mark] ?? before.id;
  const shut = version.pages.filter((p) => p.problem);
  if (shut.length && shut.length < version.pages.length) notes.push(`Not checked, because ${shut.length > 1 ? 'they' : 'it'} could not be opened: ${shut.map((p) => `${onPage(p.page)} ${p.problem}`).join('; ')}. If you changed something there, look at it yourself.`);

  if (entry.mix) {
    for (const [mark, id] of Object.entries(entry.checked ? {} : entry.mix)) { // later the user may have changed it
      const source = id !== before.id && byId.get(id);
      const lost = source ? lostParts(state, version, source, before, mark, !isKept && foreign(source, mark, palette, before).length > 0) : [];
      if (lost.length) notes.push(`${name(mark)} had this in ${id} and does not have it here: ${lost.join(', ')}. Bring it over, unless you changed it on purpose.`);
    }
    if (strange.length) notes.push(`Not among the colors and fonts of ${owner.id}: ${strange.join('; ')}. Use the site's own instead, unless one of these clearly goes with them.`);
    const matched = (m) => onlyColorsDiffer(version, before, m) && foreign(version, m, palette).length < foreign(before, m, palette).length; // as the note above says
    const touched = marks.filter((m) => from(m) === before.id && before.looks.has(m) && !matched(m)).map((m) => [m, changedRules(version, before, m)]).filter(([, rules]) => rules.length);
    if (touched.length) notes.push(`These are from ${before.id}, but the styles that reach them changed: ${touched.map(([m, rules]) => name(m) + because(rules)).join(', ')}. Keep what was brought along to its own section, and undo what the user did not ask for.`);
  } else {
    const differs = (m) => (isBack ? !sameLook(version, before, m, 'layouts') : !sameLook(version, before, m, 'views') || version.looks.get(m).code !== before.looks.get(m).code);
    const shared = marks.filter((m) => before.looks.has(m));
    const changed = shared.filter(differs);
    const added = marks.filter((m) => !before.has.has(m));
    const gone = marksInOrder(before).filter((m) => !version.has.has(m));
    if (isNew) {
      const left = shared.filter((m) => !differs(m));
      if (left.length) notes.push(`These still look as they do in ${before.id}: ${left.map(name).join(', ')}. A new look is for every page and every section.`);
    } else {
      if (shared.length + added.length + gone.length) notes.push(changed.length + added.length + gone.length
        ? `Changed: ${[...changed.map((m) => name(m) + (sameMarkup(version, before, m) ? because(changedRules(version, before, m)) : '')), ...added.map((m) => `${name(m)} is new`), ...gone.map((m) => `${name(m)} is gone`)].join(', ')}.${changed.length < shared.length ? ` The rest looks as it does in ${before.id}.` : ''} Undo what the user did not ask for.`
        : `Every section still looks as it does in ${before.id}${isBack ? ', apart from the colors' : ''}.`);
      if (strange.length) notes.push(`New colors or fonts: ${strange.join('; ')}. Use the site's own instead, unless the user asked for other ones.`);
    }
    const order = (v, page) => (v.pages.find((p) => p.page === page)?.marks ?? []);
    const moved = version.pages.map((p) => p.page).filter((page) => { const [a, b] = [order(version, page), order(before, page)]; return a.filter((m) => b.includes(m)).join() !== b.filter((m) => a.includes(m)).join(); });
    if (moved.length) notes.push(`The sections are in another order on ${and(moved.map(onPage))}: ${moved.map((page) => order(version, page).map(name).join(', ')).join('; ')}.`);
  }
  const twice = doubles(version, sources, name);
  if (twice.length) notes.push(`Something may be there twice: ${twice.join('; ')}.`);
  const pictures = newPictures(version, before, palette);
  if (pictures.length) notes.push(`New pictures: ${pictures.slice(0, 12).join(', ')}${pictures.length > 12 ? ` and ${pictures.length - 12} more` : ''}. Look whether they go with the page. If one clashes, tell the user.`);
  return notes;
}

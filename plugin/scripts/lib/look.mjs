// The look of a whole version: the colors and fonts all of its pages share. A new version keeps the one it was made from,
// and a mix has the one that most of its sections have.
import fs from 'node:fs';
import path from 'node:path';
import { sameLook, statements, themeNames } from './compare.mjs';
import { attr, parse, walk } from './marks.mjs';
import { addLooks, markedPages, stylesOf } from './scan.mjs';
import { configTheme, paintInCss, paintInHtml, paintVariables } from './theme.mjs';

const paintOf = (name, values) => [...paintInCss(values.map((v) => `${name}:${v}`).join(';'))];
const shown = (paint) => [...paint].map((p) => p.replace(/^font /, '')).join(' ');

// ---------- what reaches every page ----------

const ROOT = /^(?::root|:host|html|body|\*)?(?:\.(?:dark|light)|\[(?:data-[\w-]+|class)[^\]]*\])*$/;
const TEXT = /^(?:\*|a|p|h[1-6]|li|button|input|select|textarea|label|strong|em|small|blockquote|code|pre)?(?:::?[a-z-]+)*$/;

// The background, text color and font that a page gives to everything on it, as [property, value as it is written].
function* pageStyles(css, html) {
  const nodes = [...walk(parse(html))].filter((n) => n.tag === 'html' || n.tag === 'body');
  const names = new Set(nodes.flatMap((n) => [n.tag, ...(attr(n, 'class') ?? '').split(/\s+/).filter(Boolean).map((c) => `.${c}`), ...(attr(n, 'id') ? [`#${attr(n, 'id')}`] : [])]));
  const found = [];
  for (const { head, body } of statements(css)) {
    if (body === null || head[0] === '@') continue;
    for (const s of head.split(',')) {
      const parts = s === ':root' ? ['html'] : s.match(/[.#]?(?:\\.|[\w-])+/g) ?? [];
      if (/[\s>+~:*[]/.test(s.replace(/^:root/, '')) || !parts.length || !parts.every((p) => names.has(p))) continue;
      found.push({ body, weight: parts.reduce((sum, p) => sum + (p[0] === '#' ? 100 : p[0] === '.' ? 10 : p === 'body' ? 1 : 0), 0) });
    }
  }
  for (const { body } of found.sort((a, b) => a.weight - b.weight)) yield* properties(body);
  for (const n of nodes) yield* properties((attr(n, 'style') ?? '').replace(/&quot;/g, '"'));
}
const properties = (body) => body.split(';').map((d) => d.split(/:(.*)/s).map((x) => x.trim())).filter(([, value]) => value);

// The variables that are set for the whole site, the rules for plain elements such as a and h1, the theme of a Tailwind
// config, and what each page gives to everything on it.
// Returns what -> { value: in words, name: of the variable, page, raw: the value as it is written }
function sharedPaint(state, version) {
  if (version.shared) return version.shared;
  const found = (version.shared = new Map());
  for (const page of markedPages(version)) {
    const { css, extra, scripts } = stylesOf(state, version, page);
    const holds = paintVariables(css);
    const here = new Map();
    const note = (what, value, name) => { if (value) here.set(what, { value, name }); }; // the last one wins, as in a browser
    const read = (text, around) => {
      for (const { head, body } of statements(text)) {
        if (body === null) continue;
        if (/^@(media|supports|layer|container)/.test(head)) { read(body, /^@layer/.test(head) ? around : ` in ${head}${around}`); continue; }
        const selectors = head.split(',');
        const [isRoot, isText] = [/^@theme/.test(head) || selectors.every((s) => ROOT.test(s)), selectors.every((s) => TEXT.test(s))];
        const place = selectors.some((s) => /[.[]/.test(s)) ? ` in ${head}${around}` : around;
        for (const [name, value] of properties(body)) {
          if (name.startsWith('--')) { if (isRoot && holds.has(name)) note(`${name}${place}`, shown(paintOf(name, [value])) || value.replace(/\s+/g, ' '), name); }
          else if (isText) for (const s of selectors) note(`the ${name} of ${s}${around}`, shown(paintInCss(`${name}:${value}`)));
        }
      }
    };
    read(css, '');
    const { colors, fonts } = configTheme([extra, ...scripts.filter((t) => /tailwind\.config/.test(t))].join('\n'));
    for (const [name, value] of colors) note(`${name} in the Tailwind theme`, value, name);
    for (const [name, value] of fonts) note(`the font ${name} in the Tailwind theme`, value, `font ${name}`);
    for (const [what, x] of here) if (!found.has(what)) found.set(what, x);
    const [variables, values] = [new Map([...here.values()].filter((x) => x.name?.startsWith('--')).map((x) => [x.name, x.value])), new Map()];
    for (const [name, raw] of pageStyles(css, page.html)) {
      const what = { background: 'background', 'background-color': 'background', 'background-image': 'background', color: 'text color', font: 'font', 'font-family': 'font' }[name];
      if (what) values.set(what, { raw, value: shown(paintInCss(`${name}:${raw.replace(/var\((--[\w-]+)[^()]*\)/g, (all, x) => variables.get(x) ?? all)}`)) });
    }
    const inClasses = [...walk(parse(page.html))].filter((n) => n.tag === 'html' || n.tag === 'body').map((n) => shown(paintInHtml(`<i class="${attr(n, 'class') ?? ''}">`, themeNames(stylesOf(state, version, page)).config))).join(' ').trim();
    if (inClasses) values.set('look of the body', { raw: inClasses, value: inClasses });
    for (const [what, x] of values) if (x.value) found.set(`${what} ${page.page}`, { ...x, page: page.page, what });
  }
  return found;
}

// The fonts that a Next.js site loads: import { Inter } from 'next/font/google'
export function loadedFonts(state, version) {
  if (state.type !== 'next') return [];
  version.fonts ??= [...new Set(version.files.filter((f) => /\.[jt]sx?$/.test(f)).flatMap((f) => {
    const text = fs.readFileSync(path.join(version.dir, f), 'utf8');
    return [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/font\/google["']/g)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s/)[0].replace(/_/g, ' ')).filter(Boolean));
  }))].sort();
  return version.fonts;
}

// What a version changed about the look of the whole site, in words. Something new next to the old does not count, and
// neither does a variable that a single section uses.
export function lookChanges(state, before, after) {
  const [then, now] = [before, after].map((v) => sharedPaint(state, addLooks(state, v)));
  const usedBy = (name) => [...before.uses].filter(([mark, names]) => names.has(name) || before.paint.get(mark).has(name)).length;
  const list = [];
  const pages = new Map(); // what changed -> the pages where it did
  for (const [what, { value, raw, name, page, what: part }] of now) {
    const old = then.get(what);
    if (!old || old.value === value || (name && usedBy(name) < 2)) continue;
    if (page === undefined) list.push(`${what} is ${value}, not ${old.value}`);
    else if (old.raw !== raw) pages.set(`the ${part} is ${value}, not ${old.value}`, [...(pages.get(`the ${part} is ${value}, not ${old.value}`) ?? []), page || 'home']);
  }
  const both = markedPages(after).filter((p) => markedPages(before).some((q) => q.page === p.page)).length;
  for (const [text, where] of pages) list.push(where.length === both ? text : `${text}, on the ${where.join(' and ')} page${where.length > 1 ? 's' : ''}`);
  const [had, has] = [before, after].map((v) => loadedFonts(state, v));
  if (has.length && had.some((f) => !has.includes(f))) list.push(`the site loads the font ${has.join(' and ')}, not ${had.join(' and ')}`);
  return list;
}

// ---------- whose look ----------

// The version where the look of this one began: itself if it has one of its own, or else the one it was made from, and so on.
// It can also be back at the one of the site.
export function lookOf(state, byId, id) {
  const site = byId.get('v1');
  for (let at = id; ;) {
    const [entry, version] = [state.versions.find((v) => v.id === at), byId.get(at)];
    const parent = byId.get(entry?.look) ?? byId.get(entry?.from) ?? (at === 'v1' ? null : site);
    if (!parent || !version || entry.look === 'new') return at;
    if (lookChanges(state, parent, version).length) return site && !lookChanges(state, site, version).length ? 'v1' : at;
    at = parent.id;
  }
}

// Is this section the same in both versions, apart from its colors and fonts?
export const onlyColorsDiffer = (a, b, mark) => !sameLook(a, b, mark) && sameLook(a, b, mark, 'layouts');

// The colors and fonts of a page made of these sections ([version, mark]): all that the version has whose look it gets, and
// those that more than half of the sections use anyway.
export function paletteOf(look, sections) {
  const uses = new Map();
  for (const [version, mark] of sections) for (const p of version.paint.get(mark) ?? []) uses.set(p, (uses.get(p) ?? 0) + 1);
  return new Set([...look.allPaint, ...[...uses].filter(([, n]) => n * 2 > sections.length).map(([p]) => p)]);
}

// The colors and fonts of a section that a palette does not have. With `base`, only those that stay when the section moves
// there: a variable that this version has as well takes on its value by itself.
export function foreign(version, mark, palette, base = null) {
  if (!base) return [...(version.paint.get(mark) ?? [])].filter((p) => !palette.has(p));
  const brought = [...(version.needs.get(mark) ?? [])].filter((name) => !base.variables.has(name)).flatMap((name) => paintOf(name, version.variables.get(name) ?? []));
  return [...new Set([...(version.fixed.get(mark) ?? []), ...brought])].filter((p) => !palette.has(p));
}

// For a mix: `base` is the version it starts from, and `mix` says which version each other section is from. Its colors and
// fonts are those of `owner`, the version where the look of `base` began. An accent that `base` has in one section only is not
// among them, unless the user `asked` for the colors of `base`.
export function mixPalette(state, byId, base, mix, asked = false) {
  const sections = [...base.has].filter((m) => !(m in mix)).map((m) => [base, m]);
  for (const [mark, id] of Object.entries(mix)) if (byId.has(id)) sections.push([byId.get(id), mark]);
  const owner = asked ? base : byId.get(lookOf(state, byId, base.id));
  return { owner, palette: paletteOf(owner, sections) };
}

// Would this section be the one of `base` again, once it takes on the colors and fonts there? Not if it puts the colors that
// the site has to another use.
export function sameOnceRecolored(from, base, mark, palette) {
  if (!onlyColorsDiffer(from, base, mark)) return false;
  const isSame = (key) => { const [a, b] = [from, base].map((v) => v[key].get(mark)); return a.size === b.size && [...a].every((x) => b.has(x)); };
  const markups = [from, base].map((v) => v.markups.get(mark));
  if (isSame('rules') && Object.keys(markups[0]).every((p) => !(p in markups[1]) || markups[0][p] === markups[1][p])) return true;
  const only = (key) => [...from[key].get(mark)].filter((x) => !base[key].get(mark).has(x));
  return foreign(from, mark, palette, base).length > 0 && !only('fixed').some((p) => palette.has(p)) && !only('needs').some((name) => base.variables.has(name));
}

// ---------- in words ----------

// "#ff2d2d (--flame), the font Fraunces"
export function inWords(version, paint) {
  const names = new Map();
  for (const [name, values] of version.variables) for (const p of paintOf(name, values.slice(0, 1))) if (!names.has(p)) names.set(p, name);
  return paint.map((p) => `${p.replace(/^font /, 'the font ')}${names.has(p) ? ` (${names.get(p)})` : ''}`).join(', ');
}

// The colors and fonts of a site, to work with: the variables first, because they are what a new section should use. With
// `palette`, only what is in it.
export function lookLines(state, version, palette = null) {
  addLooks(state, version);
  const fits = (p) => !palette || palette.has(p);
  const list = (items, most = 24) => items.slice(0, most).join(', ') + (items.length > most ? ` and ${items.length - most} more` : '');
  const named = [...version.variables].filter(([name, values]) => paintOf(name, values).every(fits)).map(([name, [value]]) => `${name} ${value.replace(/\s+/g, ' ')}`);
  const inNames = new Set([...version.variables].flatMap(([name, values]) => paintOf(name, values)));
  const colors = [...version.allPaint].filter((p) => fits(p) && !inNames.has(p) && !p.startsWith('font '));
  const fonts = new Set([...loadedFonts(state, version), ...[...version.allPaint].filter((p) => fits(p) && p.startsWith('font ')).map((p) => p.slice(5))]);
  return [
    named.length ? `  Variables: ${list(named)}` : null,
    colors.length ? `  ${named.length ? 'Other colors' : 'Colors'}: ${list(colors)}` : null,
    fonts.size ? `  Fonts: ${[...fonts].join(', ')}` : null,
  ].filter(Boolean);
}

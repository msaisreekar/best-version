// Works out whether a section looks the same in two versions, so nobody has to choose between identical things.
// When in doubt the answer is "different": the worst case is one question too many, never one too few.
import { attr, parse, sectionsOf, strip, walk } from './marks.mjs';
import { hash } from './site.mjs';

const squash = (s) => s.replace(/\s+/g, ' ').replace(/\s*([{};:,>+~])\s*/g, '$1').trim();
const tidy = (css) => squash(css).replace(/;+(?=\}|$)/g, ''); // the last semicolon makes no difference

function* statements(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let start = 0;
  let open = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\\') i++;
    else if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '{') { if (depth++ === 0) open = i; }
    else if (c === '}') {
      if (depth && --depth === 0) { yield { head: squash(css.slice(start, open)), body: css.slice(open + 1, i) }; start = i + 1; }
    } else if (c === ';' && depth === 0) { yield { head: squash(css.slice(start, i)), body: null }; start = i + 1; }
  }
}

// Could this selector touch something in the section? `names` are the classes and ids in and around the section, and
// `known` are those on any page of the site.
function couldMatch(selector, names, known) {
  const wanted = (selector.replace(/:not\([^)]*\)/g, '').match(/[.#](?:\\.|[\w-]|[^\x00-\x7f])+/g) ?? []).map((n) => n.replace(/\\/g, ''));
  if (!wanted.length) return true;
  if (!wanted.some((n) => names.has(n))) return false;
  if (/[+~]|:(?:has|is|where|nth-child)\(/.test(selector)) return true; // these reach other elements, or list choices
  // ".hero .container" is about containers inside the hero. A name that no page has may still be added by a script.
  return wanted.every((n) => names.has(n) || !known.has(n));
}

function collect(css, names, known, rules, optional) {
  for (const { head, body } of statements(css)) {
    if (body === null) { if (head && !/^@(charset|layer)/.test(head)) rules.push(head); continue; }
    if (/^@(media|supports|layer|container|scope|starting-style)/.test(head)) {
      const inside = [];
      collect(body, names, known, inside, optional);
      if (inside.length) rules.push(`${head}{${inside.join('')}}`);
    } else if (/^@(-webkit-)?keyframes /.test(head)) {
      optional.push({ text: `${head}{${tidy(body)}}`, word: head.split(' ')[1] });
    } else if (head === '@font-face') {
      optional.push({ text: tidy(body), word: (/font-family:\s*["']?([^"';]+)/.exec(body)?.[1] ?? '').trim() });
    } else if (/^@theme/.test(head)) {
      for (const [name, value] of variables(body)) optional.push({ text: `${name}:${value}`, variable: name, theme: true });
    } else if (head.startsWith('@')) rules.push(`${head}{${tidy(body)}}`);
    else {
      const hits = head.split(',').filter((s) => couldMatch(s, names, known));
      if (!hits.length) continue;
      for (const [name, value] of variables(body)) optional.push({ text: `${hits}{${name}:${value}}`, variable: name });
      const rest = tidy(body.replace(/(^|[;{\s])--[\w-]+\s*:[^;}]*;?/g, '$1'));
      if (rest) rules.push(`${hits}{${rest}}`);
    }
  }
}

function* variables(body) {
  for (const m of body.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:([^;}]*)/g)) yield [m[1], squash(m[2])];
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isUsed(item, text, names) {
  if (item.variable) {
    if (new RegExp(`${escapeRe(item.variable)}(?![\\w-])`).test(text)) return true;
    if (!item.theme) return false;
    const suffix = item.variable.replace(/^--(default-)?[a-z]+-?/, ''); // --color-brand is what bg-brand and text-brand use
    return !suffix || item.variable.startsWith('--default') || [...names].some((n) => n.includes(suffix));
  }
  return Boolean(item.word) && text.toLowerCase().includes(item.word.toLowerCase());
}

function namesOf(nodes, names = new Set()) {
  for (const n of nodes) {
    for (const c of (attr(n, 'class') ?? '').split(/\s+/)) if (c) names.add(`.${c}`);
    const id = attr(n, 'id');
    if (id) names.add(`#${id}`);
  }
  return names;
}
function namesAround(node) {
  const names = namesOf([node, ...walk(node)]);
  for (let p = node.parent; p && p.tag !== '#top'; p = p.parent) namesOf([p], names);
  return names;
}
export const namesOnPage = (html) => namesOf(walk(parse(html)));

// Differences a visitor cannot see: scripts, comments, the ids React makes up while rendering, and the parts of CSS module
// names that depend on where the file lies.
const visible = (html) => squash(strip(html).replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/gi, '').replace(/(["'#])(?:_R_\w*_|_r_\w+_|:[rR]\w+:)/g, '$1id')
  .replace(/(?<=["'\s])[\w-]+-module__[\w-]+?__([\w-]+)|(?<=["'\s])[\w-]+?_([\w-]+)__(?=[\w-]*[\dA-Z])[\w-]{5}(?=["'\s])/g, (all, a, b) => a ?? b));

// What a section is made of, whatever it looks like: its elements and texts, without classes and inline styles.
const shapeOf = (html) => visible(html).replace(/\s(?:class|style)=(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '');

// class or id name -> everything the stylesheets say about it. Shows which styles a section would miss elsewhere.
export function styledNames(css, found = new Map(), around = '') {
  for (const { head, body } of statements(css)) {
    if (body === null) continue;
    if (/^@(media|supports|layer|container|scope)/.test(head)) { styledNames(body, found, `${around}${head} `); continue; }
    if (head.startsWith('@')) continue;
    for (const n of new Set(head.match(/[.#](?:\\.|[\w-]|[^\x00-\x7f])+/g) ?? [])) found.set(n.replace(/\\/g, ''), `${found.get(n) ?? ''}${around}${head}{${tidy(body)}}`);
  }
  return found;
}

// Colors and fonts that a piece of page or stylesheet uses, to tell whether two designs would look odd side by side.
export function styleTokens(text) {
  const tokens = new Set();
  for (const [c] of text.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([^)]*\)/gi)) tokens.add(squash(c.toLowerCase()));
  for (const m of text.matchAll(/font-family:([^;}]+)/gi)) tokens.add(squash(m[1].toLowerCase()));
  for (const m of text.matchAll(/(?<![\w-])(bg|text|border|from|via|to|ring|fill|stroke|divide|accent|outline|decoration)-(?:(white|black)|([a-z]+(?:-[a-z]+)*)-(\d{2,3}))(?![\w-])/g)) {
    if (m[3]) tokens.add(m[3]);
    if (m[1] === 'bg') tokens.add(m[2] === 'black' || Number(m[4]) >= 700 ? 'dark area' : 'light area');
  }
  for (const m of text.matchAll(/(?<![\w-])font-(sans|serif|mono|\[[^\]]+\])(?![\w-])/g)) tokens.add(`font ${m[1]}`);
  return tokens;
}

// page: { html, css, modules: [{ base, text }], links: [stylesheet urls], scripts: [text], extra }
// known: the classes and ids on all pages of the site
// Returns mark -> { look: fingerprint, shape: the same without its style, markup, tokens: colors and fonts, names: classes and ids }
export function looksOnPage(page, known) {
  const looks = new Map();
  for (const s of sectionsOf(page.html)) {
    const names = namesAround(s.node);
    const rules = [];
    const optional = [];
    collect(page.css, names, known, rules, optional);
    const around = [];
    for (let p = s.node.parent; p && p.tag !== '#top'; p = p.parent) around.push(visible(page.html.slice(p.start, p.openEnd)));
    for (const m of page.modules) if ([...names].some((n) => n.startsWith(`.${m.base}_`) || n.startsWith(`.${m.base}-module`))) rules.push(tidy(m.text));
    for (const url of page.links) {
      const fonts = [...url.matchAll(/family=([^:&]+)/g)].map((m) => decodeURIComponent(m[1]).replace(/\+/g, ' '));
      if (fonts.length) for (const word of fonts) optional.push({ text: `font ${word}`, word });
      else rules.push(url);
    }
    for (const text of page.scripts) if (/tailwind/.test(text) || [...names].some((n) => n.length > 3 && text.includes(n.slice(1)))) rules.push(squash(text));
    let text = [visible(page.html.slice(s.start, s.end)), ...around, ...rules, page.extra].join('\n');
    let left = optional;
    for (let more = true; more;) {
      const now = left.filter((o) => isUsed(o, text, names));
      left = left.filter((o) => !now.includes(o));
      text += `\n${now.map((o) => o.text).join('\n')}`;
      more = now.length > 0;
    }
    const old = looks.get(s.mark);
    const markup = visible(page.html.slice(s.start, s.end)).replace(/\s?\bfrom-v\d+\b/g, ''); // a class that keeps moved styles apart
    looks.set(s.mark, { markup: (old?.markup ?? '') + markup, look: hash(`${old?.look ?? ''}${text}`), shape: hash(`${old?.shape ?? ''}${shapeOf(page.html.slice(s.start, s.end))}`), tokens: new Set([...(old?.tokens ?? []), ...styleTokens(text)]), names: new Set([...(old?.names ?? []), ...names]) });
  }
  return looks;
}

// Does a section look the same in both versions? A shared one, such as the header, can be on more pages in one version
// than in the other. What counts are the pages that both versions have.
const pageNames = (version) => (version.pageNames ??= new Set(version.pages.map((p) => p.page)));
export function sameLook(a, b, mark, what = 'looks') {
  const [x, y] = [a, b].map((v) => v[what].get(mark));
  if (!x || !y || x.code !== y.code) return false;
  const both = [...new Set([...Object.keys(x.on), ...Object.keys(y.on)])].filter((p) => pageNames(a).has(p) && pageNames(b).has(p));
  return both.length > 0 && both.every((p) => x.on[p] === y.on[p]);
}

// Do two versions share the same overall style: fonts, colors, spacing, everything that is not tied to one section?
export function sameStyle(a, b) {
  const read = (page) => {
    const rules = [];
    const optional = [];
    collect(page.css, new Set(), new Set(), rules, optional);
    const vars = new Map(optional.filter((o) => o.variable).map((o) => [o.variable, o.text]));
    const tags = [...walk(parse(page.html))].filter((n) => n.tag === 'html' || n.tag === 'body');
    return { rules: rules.join('\n'), vars, tags: tags.map((n) => visible(page.html.slice(n.start, n.openEnd))).join(), extra: page.extra };
  };
  const x = read(a);
  const y = read(b);
  return x.rules === y.rules && x.tags === y.tags && x.extra === y.extra && [...x.vars].every(([k, v]) => !y.vars.has(k) || y.vars.get(k) === v);
}

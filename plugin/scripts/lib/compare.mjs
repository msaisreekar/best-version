// Works out whether a section looks the same in two versions, so nobody has to choose between identical things.
// When in doubt the answer is "different": the worst case is one question too many, never one too few.
import { attr, parse, sectionsOf, strip, walk } from './marks.mjs';
import { hash } from './site.mjs';
import { codeWithoutPaint, configTheme, cssWithoutPaint, htmlWithoutPaint, paintInCss, paintInHtml, paintVariables } from './theme.mjs';

const squash = (s) => s.replace(/\s+/g, ' ').replace(/\s*([{};:,>+~])\s*/g, '$1').trim();
const tidy = (css) => squash(css).replace(/;+(?=\}|$)/g, ''); // the last semicolon makes no difference
const fontsFrom = (url) => [...url.matchAll(/family=([^:&"')]+)/g)].map((m) => decodeURIComponent(m[1]).replace(/\+/g, ' ')); // Google Fonts and the like

export function* statements(source) {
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

// Could this selector touch something in the section? `names` are the classes, ids and elements in and around the section,
// and `known` are those on any page of the site.
const NAME = /[.#](?:\\.|[\w-]|[^\x00-\x7f])+/g;
const tagsIn = (selector) => (selector.replace(/\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?/g, '').match(/(?<![\w.#\\-])[a-z][\w-]*/gi) ?? []).map((tag) => `<${tag.toLowerCase()}`);
function couldMatch(selector, names, known) {
  let wanted = (selector.replace(/:not\([^)]*\)/g, '').match(NAME) ?? []).map((n) => n.replace(/\\/g, ''));
  if (!wanted.length) wanted = tagsIn(selector);
  if (!wanted.length) return true;
  if (!wanted.some((n) => names.has(n))) return false;
  if (/[+~]|:(?:has|is|where|nth-child)\(/.test(selector)) return true; // these reach other elements, or list choices
  // ".hero .container" is about containers inside the hero. A name that no page has may still be added by a script.
  return wanted.every((n) => names.has(n) || !known.has(n));
}

function collect(css, names, known, rules, optional) {
  for (const { head, body } of statements(css)) {
    if (body === null) {
      const fonts = /^@import/.test(head) ? fontsFrom(head) : [];
      for (const word of fonts) optional.push({ text: `font ${word}`, word });
      if (head && !fonts.length && !/^@(charset|layer)/.test(head)) rules.push(head);
      continue;
    }
    if (/^@(media|supports|layer|container|scope|starting-style)/.test(head)) {
      const inside = [];
      collect(body, names, known, inside, optional);
      if (inside.length) rules.push(`${head}{${inside.join('')}}`);
    } else if (/^@(-webkit-)?keyframes /.test(head)) {
      optional.push({ text: `${head}{${tidy(body)}}`, word: head.split(' ')[1], isMotion: true });
    } else if (head === '@font-face') {
      optional.push({ text: tidy(body), word: (/font-family:\s*["']?([^"';]+)/.exec(body)?.[1] ?? '').trim() });
    } else if (/^@theme/.test(head)) {
      for (const [name, value] of variables(body)) optional.push({ text: `${name}:${value}`, variable: name, theme: true });
    } else if (head.startsWith('@')) rules.push(`${head}{${tidy(body)}}`);
    else {
      const hits = head.split(',').filter((s) => couldMatch(s, names, known));
      if (!hits.length) continue;
      for (const [name, value] of variables(body)) optional.push({ text: `${hits}{${name}:${value}}`, variable: name });
      const rest = tidy(withoutVariables(body));
      if (rest) rules.push(`${hits}{${rest}}`);
    }
  }
}

const withoutVariables = (body) => body.replace(/(?<=^|[;{\s])--[\w-]+\s*:[^;}]*;?/g, '');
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
    names.add(`<${n.tag}`);
    for (const c of (attr(n, 'class') ?? '').split(/\s+/)) if (c) names.add(`.${c}`);
    const id = attr(n, 'id');
    if (id) names.add(`#${id}`);
  }
  return names;
}
const namesInside = (node) => namesOf([node, ...walk(node)]);
function namesAround(node) {
  const names = namesInside(node).add('<html').add('<body');
  for (let p = node.parent; p && p.tag !== '#top'; p = p.parent) namesOf([p], names);
  return names;
}
export const namesOnPage = (html) => namesOf(walk(parse(html)));

// Differences a visitor cannot see: scripts, comments, the ids React makes up while rendering, and the parts of CSS module
// names that depend on where the file lies.
const visible = (html) => squash(strip(html).replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/gi, '').replace(/(["'#])(?:_R_\w*_|_r_\w+_|:[rR]\w+:)/g, '$1id')
  .replace(/(?<=["'\s])[\w-]+-module__[\w-]+?__([\w-]+)|(?<=["'\s])[\w-]+?_([\w-]+)__(?=[\w-]*[\dA-Z])[\w-]{5}(?=["'\s])/g, (all, a, b) => a ?? b));

// What a stylesheet says about a section with these names: ".btn" -> its rules, and "<h2" -> those for the h2 elements.
// Shows which styles a section would miss in another version.
export function rulesByName(css, names, known) {
  const found = new Map();
  const visit = (text, around) => {
    for (const { head, body } of statements(text)) {
      if (body === null) continue;
      if (/^@(media|supports|layer|container|scope)/.test(head)) { visit(body, `${around}${head} `); continue; }
      const hits = head.startsWith('@') ? [] : head.split(',').filter((s) => couldMatch(s, names, known));
      const rest = tidy(withoutVariables(body));
      if (!hits.length || !rest) continue;
      const about = hits.flatMap((s) => [...(s.match(NAME) ?? []).map((n) => n.replace(/\\/g, '')), ...tagsIn(s.split(/[\s>+~]+(?![^(]*\))/).pop())]);
      for (const n of new Set(about)) found.set(n, `${found.get(n) ?? ''}${around}${hits}{${rest}}\n`);
    }
  };
  visit(css, '');
  return found;
}

// The variables and animations a stylesheet defines, with every value they get: "--glow" -> ["#f00"], "@keyframes rise" -> [its steps]
export function definedIn(css) {
  const found = new Map();
  const add = (name, value) => found.set(name, [...(found.get(name) ?? []), value]);
  for (const [name, value] of variables(css.replace(/\/\*[\s\S]*?\*\//g, ''))) add(name, value);
  const visit = (text) => {
    for (const { head, body } of statements(text)) {
      if (body === null) continue;
      if (/^@(-webkit-)?keyframes /.test(head)) add(`@keyframes ${head.split(' ')[1]}`, tidy(body));
      else if (/^@(media|supports|layer|theme)/.test(head)) visit(body);
    }
  };
  visit(css);
  return found;
}

// The names that a site's own Tailwind theme adds, so that bg-brand is known to be a color.
export function themeNames(page) {
  const { colors, fonts } = configTheme([page.extra, ...page.scripts.filter((t) => /tailwind\.config/.test(t))].join('\n'));
  const inCss = (kind) => [...page.css.matchAll(new RegExp(`--${kind}-([\\w-]+)\\s*:`, 'g'))].map((m) => m[1]);
  return { config: { colors: [...colors.keys()], fonts: [...fonts.keys()] }, all: { colors: [...colors.keys(), ...inCss('color')], fonts: [...fonts.keys(), ...inCss('font')] } };
}

// Everything that a text needs of the variables, fonts and animations a page offers, and what those need in turn.
function usedIn(text, optional, names) {
  const used = [];
  let all = text;
  let left = optional;
  for (let more = true; more;) {
    const now = left.filter((o) => isUsed(o, all, names));
    left = left.filter((o) => !now.includes(o));
    all += `\n${now.map((o) => o.text).join('\n')}`;
    used.push(...now);
    more = now.length > 0;
  }
  return { used, all };
}

/*
  page:  { html, css, modules: [{ base, text }], links: [stylesheet urls], scripts: [text], extra }
  known: the classes, ids and elements on all pages of the site
  Returns mark -> {
    look, layout, view   fingerprints: everything that can make a difference, the same without colors and fonts, and the
                         look without scripts
    markup, rules        its HTML, and the CSS that can touch it
    paint, uses          its colors and fonts, and the variables that some of them come from
    fixed, needs         the same for what the section would take along to another version: not what it gets from the page
    takes, text          every variable and animation it would need there, and its HTML with the rules about it
    names, own           the classes, ids and elements in and around it, and those inside
  }
*/
export function looksOnPage(page, known) {
  const looks = new Map();
  const theme = themeNames(page);
  const holds = new Set(paintVariables(page.css).keys());
  for (const s of sectionsOf(page.html)) {
    const around = namesAround(s.node);
    const own = new Set([...namesInside(s.node)].filter((n) => n[0] !== '<'));
    const [rules, ownRules, optional] = [[], [], []];
    collect(page.css, around, known, rules, optional);
    collect(page.css, own, known, ownRules, []);
    const outer = [];
    for (let p = s.node.parent; p && p.tag !== '#top'; p = p.parent) outer.push(page.html.slice(p.start, p.openEnd));
    for (const m of page.modules) {
      const isFrom = (n) => n.startsWith(`.${m.base}_`) || n.startsWith(`.${m.base}-module`);
      if ([...around].some(isFrom)) rules.push(tidy(m.text));
      if ([...own].some(isFrom)) ownRules.push(tidy(m.text));
    }
    for (const url of page.links) {
      const fonts = fontsFrom(url);
      if (fonts.length) for (const word of fonts) optional.push({ text: `font ${word}`, word });
      else rules.push(url);
    }
    const scripts = page.scripts.filter((text) => /tailwind/.test(text) || [...around].some((n) => n[0] !== '<' && n.length > 3 && text.includes(n.slice(1)))).map(squash);
    const html = page.html.slice(s.start, s.end);
    const seen = [html, ...outer].map(visible);
    const { used, all } = usedIn([...seen, ...rules, ...scripts, page.extra].join('\n'), optional, around);
    const mine = usedIn([html, ...ownRules].join('\n'), optional, own).used;
    const css = [...rules, ...used.map((o) => o.text)];
    const bare = [
      ...seen.map((h) => htmlWithoutPaint(h, holds, theme.all)),
      ...[...rules, ...used.filter((o) => !holds.has(o.variable)).map((o) => o.text)].map((r) => cssWithoutPaint(r, holds)).filter(Boolean),
      ...[...scripts, page.extra].map((t) => codeWithoutPaint(t, theme.all)),
    ];
    const variablesOf = (list) => list.map((o) => o.variable).filter((v) => holds.has(v));
    const old = looks.get(s.mark);
    const both = (key, more) => new Set([...(old?.[key] ?? []), ...more]);
    const print = (key, text) => hash(`${old?.[key] ?? ''}${text}`);
    looks.set(s.mark, {
      look: print('look', all), layout: print('layout', bare.join('\n')), view: print('view', [...seen, ...css].join('\n')),
      markup: (old?.markup ?? '') + seen[0].replace(/\s?\bfrom-v\d+\b/g, ''), // a class that keeps moved styles apart
      rules: both('rules', rules),
      paint: both('paint', [...paintInHtml([html, ...outer].join(''), theme.config), ...paintInCss(css.join('\n'))]), uses: both('uses', variablesOf(used)),
      fixed: both('fixed', [...paintInHtml(html, theme.config), ...paintInCss([...ownRules, ...mine.filter((o) => !o.variable).map((o) => o.text)].join('\n'))]), needs: both('needs', variablesOf(mine)),
      takes: both('takes', mine.filter((o) => o.variable || o.isMotion).map((o) => o.variable ?? `@keyframes ${o.word}`)), text: `${old?.text ?? ''}${html}\n${ownRules.join('\n')}\n`,
      names: both('names', around), own: both('own', namesInside(s.node)),
    });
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

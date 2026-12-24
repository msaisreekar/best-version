// Section marks: data-bv="hero" on the outer element of each section. They travel with every copy, which is how a
// section keeps its number, and they are removed again when a version is chosen.
import { joinMark, splitMark } from './state.mjs';

const MARK = /\s+data-bv=(?:"[^"]*"|'[^']*'|\{\s*(["'`])[^"'`{}]*\1\s*\})/g;
export const strip = (text) => (text.includes('data-bv') ? text.replace(MARK, '') : text);

// Works on any kind of source file.
export function findMarks(text) {
  const found = [];
  if (!text.includes('data-bv')) return found;
  for (const m of text.matchAll(/\sdata-bv=(?:"([^"]*)"|'([^']*)'|\{\s*["'`]([^"'`{}]*)["'`]\s*\})/g)) {
    found.push({ mark: m[1] ?? m[2] ?? m[3], index: m.index, line: text.slice(0, m.index).split('\n').length });
  }
  return found;
}

// Adds marks to the elements that start on certain lines, in HTML or JSX. wanted: [{ name, line }]
export function markLines(text, wanted) {
  const lines = text.split('\n');
  const problems = [];
  const used = new Map();
  for (const { name, line } of wanted) {
    let i = line - 1;
    while (i < line + 1 && /(^|[(?:]|&&|=>|\breturn)\s*$/.test(lines[i] ?? '.')) i++; // "return (" and the like: the element comes after it
    const at = lines[i] ?? '';
    const tag = /(?<![\w$])<([a-z][\w.:-]*)(?=[\s/>]|$)/.exec(at) ?? /(?<![\w$])<([A-Z][\w.]*)(?=[\s/>]|$)/.exec(at);
    if (!tag) problems.push(`line ${line} is not the start of an element${/<>/.test(at) ? '. It is a fragment: name every element directly inside it, all with the same name' : ''}: ${(lines[line - 1] ?? 'the file is shorter').trim().slice(0, 80)}`);
    else if (used.has(i)) problems.push(`${used.get(i)} and ${name} are on the same line (${i + 1}). Put each on a line of its own first`);
    else {
      used.set(i, name);
      const end = tag.index + 1 + tag[1].length;
      lines[i] = `${at.slice(0, end)} data-bv="${name}"${strip(at.slice(end))}`;
    }
  }
  return { text: lines.join('\n'), problems };
}

// The source of the element that carries the mark at this place, in HTML or JSX. The whole text if its end is unclear.
export function elementAt(text, index) {
  const start = text.lastIndexOf('<', index);
  const tag = /^<([\w.-]+)/.exec(text.slice(start, start + 80))?.[1];
  if (!tag) return text;
  const tagEnd = (from) => {
    let braces = 0;
    let quote = '';
    for (let i = from; i < text.length; i++) {
      const c = text[i];
      if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') braces++;
      else if (c === '}') braces--;
      else if (c === '>' && !braces) return i;
    }
    return text.length;
  };
  const either = new RegExp(`<(/?)${tag.replace(/[.]/g, '\\.')}(?=[\\s/>])`, 'g');
  either.lastIndex = start;
  for (let depth = 0, m; (m = either.exec(text));) {
    const end = tagEnd(either.lastIndex);
    if (m[1]) depth--; else if (text[end - 1] !== '/') depth++;
    either.lastIndex = end;
    if (depth === 0) return text.slice(start, end + 1);
  }
  return text;
}

// ---------- a small HTML reader ----------
// It only records positions. Files are always changed as text, never written back from this.

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript']);
const CLOSES_P = new Set('address article aside blockquote details div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(' '));
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/([a-zA-Z][^\s/>]*)[^>]*>|<([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

export function parse(html) {
  const top = { tag: '#top', attrs: '', start: 0, nameEnd: 0, openEnd: 0, end: html.length, kids: [], parent: null };
  let at = top;
  const close = (node, end) => { while (at !== node.parent) { at.end = at === node ? end : Math.min(at.end, end); at = at.parent; } };
  TOKEN.lastIndex = 0;
  for (let m; (m = TOKEN.exec(html));) {
    const [text, closing, opening, attrs] = m;
    if (closing) {
      let n = at;
      while (n && n.tag !== closing.toLowerCase()) n = n.parent;
      if (n) close(n, m.index + text.length);
    } else if (opening) {
      const tag = opening.toLowerCase();
      if (at.tag === 'p' && CLOSES_P.has(tag)) close(at, m.index);
      if (at.tag === 'li' && tag === 'li') close(at, m.index);
      const node = { tag, attrs, start: m.index, nameEnd: m.index + 1 + opening.length, openEnd: m.index + text.length, end: html.length, kids: [], parent: at };
      at.kids.push(node);
      if (VOID.has(tag) || attrs.trimEnd().endsWith('/')) { node.end = node.openEnd; continue; }
      if (RAW.has(tag)) {
        const rest = html.slice(node.openEnd).search(new RegExp(`</${tag}[\\s>]`, 'i'));
        node.end = rest < 0 ? html.length : html.indexOf('>', node.openEnd + rest) + 1;
        TOKEN.lastIndex = node.end;
        continue;
      }
      at = node;
    }
  }
  return top;
}

export function attr(node, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(node.attrs);
  return m ? m[1] ?? m[2] ?? m[3] : new RegExp(`(?:^|\\s)${name}(?=\\s|/|$)`, 'i').test(node.attrs) ? '' : null;
}
export function* walk(node) { for (const k of node.kids) { yield k; yield* walk(k); } }

export function sectionsOf(html) {
  const list = [];
  for (const node of walk(parse(html))) {
    const mark = attr(node, 'data-bv');
    if (mark) list.push({ mark, node, start: node.start, end: node.end, line: html.slice(0, node.start).split('\n').length });
  }
  return list;
}

// ---------- marking a plain HTML page ----------

const CANDIDATE = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'div', 'form', 'figure']);
const SEMANTIC = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer']);
const WRAPPER = /^(wrap|container|content|page|main|app|root|site|layout|inner|body)/i;
const PLAIN = /^(section|container|wrapper|wrap|content|block|row|inner|main|page|dark|light|alt|reveal|fade|animate|active|full|bg|site|app)([-_].*)?$/;
const HERO = /(^|[-_])(hero|banner|masthead|jumbotron|intro|landing|home|top)([-_]|$)/;

const slug = (s) => s.toLowerCase().replace(/&[a-z#0-9]+;/g, ' ').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 32).replace(/-+$/, '');
export const utf8 = (s) => Buffer.from(s, 'latin1').toString('utf8'); // files are read byte by byte, people read text
const inner = (html, n) => html.slice(n.openEnd, n.end).replace(/<\/[^>]*>$/, '');
const plainText = (html, n) => utf8(inner(html, n).replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function candidates(html, node) {
  return node.kids.filter((k) => CANDIDATE.has(k.tag) && attr(k, 'hidden') === null && attr(k, 'aria-hidden') !== 'true'
    && (plainText(html, k) || /<(img|video|svg|canvas|iframe|input|picture)\b/i.test(inner(html, k))));
}

// Looks through wrappers until it reaches the blocks a visitor would call sections.
function blocks(html, node) {
  const kids = candidates(html, node);
  return kids.flatMap((k) => {
    const deeper = candidates(html, k);
    const names = `${attr(k, 'id') ?? ''} ${attr(k, 'class') ?? ''}`.trim().split(/\s+/);
    const wraps = k.tag === 'main' ? deeper.length > 0
      : !['header', 'nav', 'footer', 'section', 'form', 'figure'].includes(k.tag) && deeper.length > 1
        && (kids.length === 1 || names.some((n) => WRAPPER.test(n)) || deeper.filter((d) => SEMANTIC.has(d.tag)).length > 1);
    return wraps ? blocks(html, k) : [k];
  });
}

function nameOf(html, node) {
  const id = slug(utf8(attr(node, 'id') ?? ''));
  const classes = utf8(attr(node, 'class') ?? '').split(/\s+/).filter(Boolean);
  const utilities = classes.some((c) => /[:[\]]|-\d/.test(c)); // Tailwind-style classes say nothing about the content
  const cls = utilities ? '' : classes.map((c) => slug(c).replace(/^section-|-(section|area|wrapper|container|block)$/g, '')).find((c) => c && !PLAIN.test(c)) ?? '';
  const h1 = [...walk(node)].some((n) => n.tag === 'h1');
  if (['header', 'nav', 'footer'].includes(node.tag)) return node.tag === 'header' && h1 && HERO.test(`${id} ${cls}`.replace(/ /g, '-')) ? 'hero' : node.tag;
  if (h1 && (HERO.test(id) || HERO.test(cls) || !(id || cls))) return 'hero';
  if ((id && !PLAIN.test(id)) || cls) return id && !PLAIN.test(id) ? id : cls;
  const heading = [...walk(node)].find((n) => /^h[1-6]$/.test(n.tag));
  return (heading && slug(plainText(html, heading).split(' ').slice(0, 3).join(' '))) || 'section';
}

const isMarked = (node) => attr(node, 'data-bv') !== null;
const underMark = (node) => { for (let n = node; n; n = n.parent) if (isMarked(n)) return true; return false; };
const bodyOf = (html) => { const top = parse(html); return [...walk(top)].find((n) => n.tag === 'body') ?? top; };
// The sections a visitor would see that carry no mark.
const unmarkedNodes = (html, body) => blocks(html, body).filter((n) => !underMark(n) && ![...walk(n)].some(isMarked));

// Marks every section of a page that has no mark yet. `homePage` maps mark -> text of the home page's sections: a
// header, a footer or a section that is exactly the same there is one shared section, with one number for the site.
export function autoMark(html, page, homePage = new Map()) {
  const body = bodyOf(html);
  const used = new Set(findMarks(html).map((m) => splitMark(m.mark).slot));
  const nodes = unmarkedNodes(html, body);
  if (!nodes.length && !used.size && body.tag === 'body') nodes.push(body);
  const marks = nodes.map((node) => {
    const base = node === body ? 'page' : nameOf(html, node);
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
    used.add(name);
    const shared = page && homePage.has(name) && (['header', 'nav', 'footer'].includes(name) || homePage.get(name) === html.slice(node.start, node.end));
    return { at: node.nameEnd, mark: shared ? name : joinMark(page, name) };
  });
  return marks.sort((a, b) => b.at - a.at).reduce((s, { at, mark }) => `${s.slice(0, at)} data-bv="${mark}"${s.slice(at)}`, html);
}

export const sectionTexts = (html) => new Map(sectionsOf(html).map((s) => [s.mark, strip(html.slice(s.start, s.end))]));

// The same, for telling people: [{ tag: '<section class="stats">', text: 'In numbers' }]
export function unmarkedBlocks(html) {
  const body = bodyOf(html);
  if (body.tag !== 'body') return [];
  return unmarkedNodes(html, body).map((n) => ({ tag: utf8(html.slice(n.start, Math.min(n.openEnd, n.start + 90))), text: plainText(html, n).slice(0, 60) }));
}

// Where a section starts and ends. Neighbours that carry the same mark are one section.
export function rangeOf(html, mark) {
  const parts = sectionsOf(html).filter((s) => s.mark === mark);
  if (!parts.length) return null;
  const range = { start: parts[0].start, end: parts[0].end };
  let i = 1;
  for (; i < parts.length && parts[i].node.parent === parts[0].node.parent && !html.slice(range.end, parts[i].start).trim(); i++) range.end = parts[i].end;
  return { ...range, more: parts.length - i };
}

export const textOf = (html, range) => plainText(html, { openEnd: range.start, end: range.end });

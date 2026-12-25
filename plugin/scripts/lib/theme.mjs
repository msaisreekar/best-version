// Colors and fonts: which ones a page or a section uses, and what it is like apart from them.
import { attr, parse, walk } from './marks.mjs';

// ---------- one color, however it is written ----------

const NAMED = new Map([...`aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000
  blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50
  cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400
  darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a
  darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493
  deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff
  gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4
  indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6
  lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a
  lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00
  limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db
  mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970
  mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500
  orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9
  peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1
  saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd
  slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347
  turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32`.matchAll(/([a-z]+) ([\da-f]{6})/g)].map(([, name, code]) => [name, `#${code}`]));

const toHex = (...rgb) => `#${rgb.map((x) => Math.min(255, Math.max(0, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;
function fromHsl(h, s, l) {
  const f = (n) => { const k = (n + (((h % 360) + 360) % 360) / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return toHex(f(0), f(8), f(4));
}
// Black, white or a gray
function isNeutral(color) {
  if (color[0] !== '#') return /^(?:oklch|lch)\(\S+ (?:0*\.?0*)%? /.test(color);
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb) <= 8;
}

// "#FFF", "white" and "rgb(255 255 255 / .9)" are all "#ffffff". Null if this is no color, if its value cannot be told from
// here, or if it is only a thin veil of black, white or gray.
export function colorOf(text) {
  const c = text.trim().toLowerCase();
  if (NAMED.has(c)) return NAMED.get(c);
  let color = null;
  let alpha = 1;
  const code = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(c)?.[1];
  const [, kind, inside] = /^(rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(([^()]*)\)$/.exec(c) ?? [];
  if (code) {
    const full = code.length < 5 ? [...code].map((x) => x + x).join('') : code;
    color = `#${full.slice(0, 6)}`;
    if (full.length > 6) alpha = parseInt(full.slice(6), 16) / 255;
  } else if (kind) {
    const parts = inside.split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || !parts.every((p) => /^(?:[-+]?[\d.]+(?:%|deg)?|none)$/.test(p))) return null; // made from a variable, for example
    const number = (p, whole) => (parseFloat(p) || 0) * (p.endsWith('%') ? whole / 100 : 1);
    if (parts[3]) alpha = number(parts[3], 1);
    if (/^rgb/.test(kind)) color = toHex(...parts.slice(0, 3).map((p) => number(p, 255)));
    else if (/^hsl/.test(kind)) color = fromHsl(parseFloat(parts[0]) || 0, (parseFloat(parts[1]) || 0) / 100, (parseFloat(parts[2]) || 0) / 100);
    else color = `${kind}(${parts.slice(0, 3).join(' ')})`;
  }
  return !color || alpha === 0 || (alpha < 0.5 && isNeutral(color)) ? null : color;
}

// ---------- colors and fonts in a stylesheet ----------

const VALUES = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\([^()]*\)/gi;
const HSL_PARTS = /^[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%$/; // "222 47% 11%", which a rule turns into hsl(var(--x))
// "59 130 246", for rgb(var(--x) / .5). Small numbers are more likely sizes.
const isRgbParts = (value) => { const n = /^(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})$/.exec(value)?.slice(1).map(Number); return Boolean(n) && Math.max(...n) > 20 && Math.max(...n) < 256; };
const TAKES_COLOR = /^(?:background(?:-color|-image)?|border(?:-\w+)*|outline|fill|stroke|column-rule|text-decoration|(?:[\w-]+-)?color)$|shadow$/;
const COMPOSED = /gradient\(|\b(?:solid|dashed|dotted)\b|(?:^|[\s,])-?[\d.]+(?:px|r?em)?\s+-?[\d.]+(?:px|r?em)/; // a border, a shadow or a gradient in a variable
const FONT_NAME = /^--(?!.*(?:size|weight|style|line|height|spacing|feature|variation|stretch)).*font/;

function* declarations(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi, 'url()');
  for (const m of text.matchAll(/(?:^|[{;\s])(--[\w-]+|-?[a-z][a-z-]*)\s*:\s*([^{};]+)(?=[;}]|$)/gi)) yield [m[1].startsWith('--') ? m[1] : m[1].toLowerCase(), m[2].replace(/!important/i, '').trim()];
}

function fontIn(name, value) {
  const list = name === 'font' ? /(?:^|\s)(?:[\d.]+[a-z%]+|(?:clamp|var|calc)\([^)]*\))(?:\s*\/\s*[\w.%-]+)?\s+(.+)$/i.exec(value)?.[1] : name === 'font-family' || FONT_NAME.test(name) ? value : null;
  const first = list?.split(',')[0].trim().replace(/^["']|["']$/g, '');
  return first && !/^(?:var\(|inherit$|initial$|unset$|revert|[\d.]+)/.test(first) ? `font ${first}` : null;
}

function* paintIn(name, value) {
  const font = fontIn(name, value);
  if (font) yield font;
  if (/mask/.test(name)) return; // its colors are not seen, they only say how much shows through
  const soft = /shadow|filter/.test(name); // every site may have a gray shadow
  const colors = (value.match(VALUES) ?? []).map(colorOf);
  if (name.startsWith('--')) colors.push(colorOf(HSL_PARTS.test(value) ? `hsl(${value})` : isRgbParts(value) ? `rgb(${value})` : value));
  if (name.startsWith('--') ? COMPOSED.test(value) && !HSL_PARTS.test(value) : TAKES_COLOR.test(name)) colors.push(...value.replace(/var\([^)]*\)/g, ' ').split(/[\s,()/]+/).map((w) => NAMED.get(w.toLowerCase())));
  for (const c of colors) if (c && !(soft && isNeutral(c))) yield c;
}

export function paintInCss(css) {
  const found = new Set();
  for (const [name, value] of declarations(css)) for (const p of paintIn(name, value)) found.add(p);
  return found;
}

// name -> its values in the order they are written, for the variables that hold a color or a font
export function paintVariables(css) {
  const all = new Map();
  for (const [name, value] of declarations(css)) if (name.startsWith('--')) all.set(name, [...(all.get(name) ?? []), value]);
  const holds = new Map();
  for (let more = true; more;) {
    more = false;
    for (const [name, values] of all) {
      if (holds.has(name) || !values.some((v) => !paintIn(name, v).next().done || /gradient\(|color-mix\(/.test(v) || [...v.matchAll(/^(?:\w+\()?var\((--[\w-]+)/g)].some((m) => holds.has(m[1])))) continue;
      holds.set(name, values);
      more = true;
    }
  }
  return holds;
}

// ---------- in a page ----------

const FAMILY = /^(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}$/;
const UTILITY = /^(?:\S*:)?!?(?:bg|text|border(?:-[trblxyse])?|from|via|to|ring(?:-offset)?|inset-ring|outline|fill|stroke|divide(?:-[xy])?|accent|caret|decoration|placeholder|(?:inset-|drop-|text-)?shadow)-(\[.+\]|[\w-]+)(?:\/\[?([\d.]+)%?\]?)?!?$/;
const FONT_UTILITY = /^(?:\S*:)?!?font-(\[.+\]|[\w-]+)!?$/;
const ATTRIBUTES = ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color', 'bgcolor'];
const readable = (value) => value.replace(/&quot;|&#x?(?:22|34);/gi, '"').replace(/&#x?(?:27|39);|&apos;/gi, "'").replace(/&amp;/gi, '&').replace(/&gt;/gi, '>').replace(/&#?\w+;/g, ' ');

// The color or font that a utility class such as bg-red-500 stands for. '' for one without a value of its own, such as
// text-current, and null for every other class. names: { colors, fonts } that the site's own theme defines.
function paintOfClass(c, names) {
  const [, value, alpha] = UTILITY.exec(c) ?? [];
  if (value) {
    if (value === 'white' || value === 'black') return alpha && Number(alpha) < (alpha.includes('.') ? 0.5 : 50) ? '' : NAMED.get(value);
    if (FAMILY.test(value)) return `${FAMILY.exec(value)[1]}-*`;
    if (/^(?:transparent|current|inherit)$/.test(value)) return '';
    if (value[0] === '[') return colorOf(value.slice(1, -1).replace(/^color:/, '').replace(/_/g, ' ')) ?? (/^\[(?:color:|var\(--[\w-]*color)/.test(value) ? '' : null);
    const own = names.colors.find((n) => value === n || value.startsWith(`${n}-`));
    if (own) return own;
  }
  const font = FONT_UTILITY.exec(c)?.[1];
  if (font?.[0] === '[') return /^\[(?:\d|weight)/.test(font) ? null : fontIn('font-family', font.slice(1, -1).replace(/^family-name:/, '').replace(/_/g, ' ')) ?? '';
  return font && (/^(?:sans|serif|mono)$/.test(font) || names.fonts.includes(font)) ? `font ${font}` : null;
}

const classesOf = (n) => readable(attr(n, 'class') ?? '').split(/\s+/).filter(Boolean);
export const NO_NAMES = { colors: [], fonts: [] };
export const isPaintClass = (c, names = NO_NAMES) => paintOfClass(c, names) !== null;

export function paintInHtml(html, names = NO_NAMES) {
  const found = new Set();
  for (const n of walk(parse(html))) {
    if (n.tag === 'style') for (const p of paintInCss(html.slice(n.openEnd, n.end))) found.add(p);
    if (!n.attrs) continue;
    for (const p of paintInCss(readable(attr(n, 'style') ?? ''))) found.add(p);
    for (const c of classesOf(n)) { const p = paintOfClass(c, names); if (p) found.add(p); }
    for (const a of ATTRIBUTES) { const p = colorOf(attr(n, a) ?? ''); if (p) found.add(p); }
  }
  return found;
}

// The entries of a block such as colors: { brand: '#c2410c', ink: { DEFAULT: '#111' } } in a Tailwind config: name -> value
function entriesOf(text, block) {
  const found = new Map();
  for (const m of text.matchAll(new RegExp(`\\b${block}\\s*:\\s*\\{`, 'g'))) {
    let depth = 1;
    let from = m.index + m[0].length;
    for (let i = from, quote = ''; i < text.length && depth; i++) {
      const c = text[i];
      if (quote) { if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (/[{[(]/.test(c)) depth++;
      if (/[}\])]/.test(c)) depth--;
      if ((c === ',' && depth === 1) || !depth) {
        const [, name, value] = /^\s*["']?([\w-]+)["']?\s*:\s*([\s\S]+)$/.exec(text.slice(from, i)) ?? [];
        if (name) found.set(name, value.replace(/\s+/g, ' ').trim());
        from = i + 1;
      }
    }
  }
  return found;
}
export function configTheme(text) {
  const plain = text.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '');
  return { colors: entriesOf(plain, 'colors'), fonts: entriesOf(plain, 'fontFamily') };
}

// ---------- everything but the colors and fonts ----------

// Two sections with the same text here differ in nothing but their colors and fonts. holds: the names of the variables that
// carry one.
export function cssWithoutPaint(css, holds) {
  let out = css.replace(/(^|[{;])(--[\w-]+|-?[a-z][a-z-]*):([^{};]*)/gi, (all, start, name, value) => {
    if (holds.has(name) || (/^(?:background(?:-color|-image)?|fill|stroke|font-family|color-scheme|(?:[\w-]+-)?color)$/i.test(name) && !/url\(/.test(value))) return start;
    const plain = value.replace(/var\((--[\w-]+)[^()]*\)/g, (v, inner) => (holds.has(inner) ? '¤' : v)).replace(VALUES, '¤');
    return `${start}${name}:${TAKES_COLOR.test(name) ? plain.replace(/[a-z]+/gi, (w) => (NAMED.has(w.toLowerCase()) ? '¤' : w)) : plain}`;
  }).replace(/;+(?=[;}]|$)/g, '').replace(/(^|\{);+/g, '$1');
  for (let before = ''; before !== out;) { before = out; out = out.replace(/[^{};]*\{\}/g, ''); }
  return out;
}

const TAG = /<([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
export function htmlWithoutPaint(html, holds, names = NO_NAMES) {
  return html.replace(/<style\b[\s\S]*?<\/style>/gi, '').replace(TAG, (all, tag, attrs) => `<${tag}${attrs
    .replace(new RegExp(`\\s(?:${ATTRIBUTES.join('|')})=(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'gi'), '')
    .replace(/\sstyle=("|')([\s\S]*?)\1/i, (_, q, css) => { const rest = cssWithoutPaint(readable(css).replace(/\s*([:;])\s*/g, '$1').trim(), holds); return rest ? ` style=${q}${rest}${q}` : ''; })
    .replace(/\sclass=("|')([\s\S]*?)\1/i, (_, q, list) => { const rest = readable(list).split(/\s+/).filter((c) => c && paintOfClass(c, names) === null); return rest.length ? ` class=${q}${rest.join(' ')}${q}` : ''; })}>`);
}
// Only its elements, texts and pictures, whatever the classes and styles say
export const structureOf = (html) => html.replace(/<style\b[\s\S]*?<\/style>/gi, '').replace(new RegExp(`\\s(?:class|style|${ATTRIBUTES.join('|')})=(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'g'), '');
// htmlWithoutPaint for the source of a component, where the classes stand in strings of all kinds.
export const codeWithoutPaint = (code, names = NO_NAMES) => code.replace(/[^\s"'`{}<>;]+/g, (w) => (paintOfClass(w, names) === null ? w : '')).replace(VALUES, '¤').replace(/\s+/g, ' ').replace(/ (?=["'`])|(?<=["'`]) /g, '');

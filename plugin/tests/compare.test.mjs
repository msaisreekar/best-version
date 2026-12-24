import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksOnPage, namesOnPage, sameLook, sameStyle, styleTokens } from '../scripts/lib/compare.mjs';
import { styleQuestion } from '../scripts/lib/plan.mjs';
import { onlyStyleDiffers, stylesClash } from '../scripts/lib/scan.mjs';

const html = (hero = '<h1>Hi</h1>') => `<html><body class="site"><section data-bv="hero" class="hero"><div class="box">${hero}</div></section><section data-bv="team" class="team"><div class="box">Us</div></section></body></html>`;
const css = 'body { font-family: Georgia; } .hero { padding: 1px; } .hero .box { width: 2px; } .team { padding: 3px; } .box { margin: 4px; }';
const looks = (style, page = html()) => looksOnPage({ html: page, css: style, modules: [], links: [], scripts: [], extra: '' }, namesOnPage(page));
// Which sections look different after this change to the stylesheet?
const changed = (from, to, base = css) => {
  assert.ok(base.includes(from), from);
  const a = looks(base);
  const b = looks(base.replace(from, to));
  return [...a.keys()].filter((m) => a.get(m).look !== b.get(m).look);
};

test('a changed rule only counts for the sections it can touch', () => {
  assert.deepEqual(changed('padding: 1px', 'padding: 9px'), ['hero']);
  assert.deepEqual(changed('width: 2px', 'width: 9px'), ['hero']); // ".hero .box" is not about the box in the team section
  assert.deepEqual(changed('margin: 4px', 'margin: 9px'), ['hero', 'team']);
  assert.deepEqual(changed('Georgia', 'Arial'), ['hero', 'team']);
  assert.deepEqual(changed('.team', '/* note */ .team'), []);
});

test('a rule that might touch a section counts, to be on the safe side', () => {
  assert.deepEqual(changed('.dark .team { color: red; }', '', `${css} .dark .team { color: red; }`), ['team']); // a script may add .dark
  assert.deepEqual(changed('.hero + .team { color: red; }', '', `${css} .hero + .team { color: red; }`), ['hero', 'team']);
  assert.deepEqual(changed('@media (max-width: 9px) { .hero .box { color: red; } }', '', `${css} @media (max-width: 9px) { .hero .box { color: red; } }`), ['hero']);
});

test('variables count only where they are used', () => {
  const base = ':root { --a: red; --b: blue; } .hero { color: var(--a); } .team { color: var(--b); }';
  assert.deepEqual(changed('red', 'pink', base), ['hero']);
  assert.deepEqual(changed('blue', 'navy', base), ['team']);
});

const site = (id, style, page = html()) => {
  const l = looks(style, page);
  const map = (key) => new Map([...l].map(([m, x]) => [m, x[key]]));
  const onHome = (key) => new Map([...l].map(([m, x]) => [m, { on: { '': x[key] } }]));
  return { id, dir: '/none', files: [], has: new Set(l.keys()), pages: [{ page: '', file: 'index.html', html: page.replace('<body', `<style>${style}</style><body`), marks: [...l.keys()] }],
    looks: onHome('look'), shapes: onHome('shape'), tokens: map('tokens'), names: map('names'), allTokens: styleTokens(`${page}\n${style}`) };
};
const clash = (versions, picks, base = 'v1') => stylesClash(
  { type: 'static', versions: versions.map((v) => ({ id: v.id, from: v.id === 'v1' ? null : 'v1' })) },
  new Map(versions.map((v) => [v.id, v])), new Map(Object.entries(picks)), base,
);

test('the style question is only asked when versions really have different styles', () => {
  const v1 = site('v1', css);
  const picks = { hero: 'v2', team: 'v1' };
  const bold = site('v2', `${css} .hero { background: #123456; color: #fedcba; }`); // only the hero was made bolder
  assert.equal(clash([v1, bold], picks), false);
  assert.equal(clash([v1, site('v2', css.replace('Georgia', 'Arial'))], picks), true);
  assert.equal(clash([v1, site('v2', css.replace('margin: 4px', 'margin: 9px'))], picks), true); // something both sections use
  const team = site('v3', `${css} .team { background: #abcdef; }`); // each version changed just the section that is taken from it
  assert.equal(clash([v1, bold, team], { hero: 'v2', team: 'v3' }, 'v3'), false);
  assert.equal(clash([v1, bold, team], { hero: 'v2', team: 'v3' }, 'v2'), false);
  // The same colors through utility classes, on every section: nothing in the stylesheet gives it away.
  const page = (color) => html().replace('class="hero"', `class="hero bg-${color}-900"`).replace('class="team"', `class="team bg-${color}-50"`);
  assert.equal(clash([site('v1', css, page('stone')), site('v2', css, page('lime'))], picks), true);
});

test('a pick that only differs in its style is named in the style question', () => {
  const v1 = site('v1', css);
  const v2 = site('v2', `${css} .hero { background: #123456; }`);
  assert.equal(onlyStyleDiffers(v2, v1, 'hero'), true);
  assert.equal(onlyStyleDiffers(v2, v1, 'team'), false);
  assert.equal(onlyStyleDiffers(site('v3', css, html('<h2>New</h2>')), v1, 'hero'), false);
  const versions = [{ id: 'v1', name: 'Original' }, { id: 'v2', name: '' }];
  const plain = styleQuestion(['v1', 'v2'], versions);
  assert.deepEqual(plain.options.map((o) => o.label), ['v1', 'v2', 'Keep each look']);
  const warned = styleQuestion(['v1', 'v2'], versions, new Map([['v1', ['2.2']], ['v2', []]]));
  assert.deepEqual(warned.options.map((o) => o.label), ['Keep each look', 'v1', 'v2']);
  assert.match(warned.options[1].description, /2\.2 would lose most of what is new/);
});

test('a shared section is compared on the pages that both versions have', () => {
  const v = (on, pages, code) => ({ pages: pages.map((page) => ({ page })), looks: new Map([['header', { on, code }]]) });
  const v1 = v({ '': 'a', about: 'b' }, ['', 'about']);
  assert.equal(sameLook(v1, v({ '': 'a', about: 'b', pricing: 'c' }, ['', 'about', 'pricing']), 'header'), true); // one page more
  assert.equal(sameLook(v1, v({ '': 'a', about: 'x' }, ['', 'about']), 'header'), false);
  assert.equal(sameLook(v1, v({ '': 'a' }, ['', 'about']), 'header'), false); // the about page is there, but without it
  assert.equal(sameLook(v({ about: 'b' }, ['', 'about']), v({ pricing: 'b' }, ['', 'pricing']), 'header'), false); // nothing to compare
  assert.equal(sameLook(v1, v({ '': 'a', about: 'b' }, ['', 'about'], 'other code'), 'header'), false);
  assert.equal(sameLook(v1, v1, 'footer'), false); // not there at all
});

test('small differences in how a stylesheet is written do not matter', () => {
  const page = (style) => ({ html: html(), css: style, modules: [], links: [], scripts: [], extra: '' });
  assert.equal(sameStyle(page('body{color:red}'), page('/* x */ body {\n  color : red;\n}')), true);
  assert.equal(sameStyle(page('body{color:red}'), page('body{color:blue}')), false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksOnPage, namesOnPage, sameLook } from '../scripts/lib/compare.mjs';
import { foreign, lookChanges, lookOf, onlyColorsDiffer, paletteOf } from '../scripts/lib/look.mjs';
import { addLooks } from '../scripts/lib/scan.mjs';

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

test('a rule for an element only counts where that element is', () => {
  assert.deepEqual(changed('h1 { color: red; }', '', `${css} h1 { color: red; }`), ['hero']);
  assert.deepEqual(changed('div { color: red; }', '', `${css} div { color: red; }`), ['hero', 'team']);
  assert.deepEqual(changed('* { color: red; }', '', `${css} * { color: red; }`), ['hero', 'team']);
});

const site = (id, style, page = html()) => addLooks({ type: 'static' }, {
  id, dir: '/none', files: [], has: new Set(['hero', 'team']), pages: [{ page: '', file: 'index.html', html: page.replace('<body', `<style>${style}</style><body`), marks: ['hero', 'team'] }],
});
const more = (extra) => `${css} ${extra}`;

test('it is known whether only the colors and fonts of a section are different', () => {
  const v1 = site('v1', css);
  const only = (style, mark = 'hero', page = html()) => onlyColorsDiffer(site('v2', style, page), v1, mark);
  assert.ok(only(more('.hero { background: #123456; color: white; border-color: red; }')));
  assert.ok(only(css.replace('Georgia', 'Arial')));
  assert.ok(only(css, 'hero', html().replace('class="hero"', 'class="hero bg-lime-400"')));
  assert.ok(!only(more('.hero { background: #123456; }'), 'team')); // nothing is different there
  assert.ok(!only(more('.hero { background: #123456; border-radius: 9px; }')));
  assert.ok(!only(css.replace('padding: 1px', 'padding: 9px')));
  assert.ok(!only(css, 'hero', html('<h2>New</h2>')));
});

test('the look of a version is what its sections share', () => {
  const base = ':root { --ink: #222222; --one: #333333; } body { color: var(--ink); font-family: Georgia; } .hero { padding: 1px; color: var(--ink); } .team { color: var(--ink); background: var(--one); } h2 { color: #444444; }';
  const v1 = site('v1', base);
  const change = (style, entry = {}) => {
    const v2 = site('v2', style);
    const state = { type: 'static', versions: [{ id: 'v1', from: null }, { id: 'v2', from: 'v1', ...entry }] };
    return [lookOf(state, new Map([['v1', v1], ['v2', v2]]), 'v2'), ...lookChanges(state, v1, v2)];
  };
  assert.deepEqual(change(base), ['v1']);
  assert.deepEqual(change(`${base} .hero { background: #ff0000; }`), ['v1']); // one section
  assert.deepEqual(change(base.replace('#333333', '#ff0000')), ['v1']); // a variable of one section
  assert.deepEqual(change(`${base} :root { --new: #ff0000; }`), ['v1']); // nothing the site had is different
  assert.deepEqual(change(`${base} @media (prefers-color-scheme: dark) { :root { --ink: #eeeeee; } }`), ['v1']);
  assert.deepEqual(change(base.replace('padding: 1px', 'padding: 9px')), ['v1']);
  assert.deepEqual(change(base.replace('#222222', '#ff0000')), ['v2', '--ink is #ff0000, not #222222']);
  assert.deepEqual(change(`${base} :root { --ink: #ff0000; }`), ['v2', '--ink is #ff0000, not #222222']); // the last one counts
  assert.deepEqual(change(base.replace('Georgia', 'Arial')), ['v2', 'the font is Arial, not Georgia']);
  assert.deepEqual(change(base.replace('#444444', '#ff0000')), ['v2', 'the color of h2 is #ff0000, not #444444']);
  assert.deepEqual(change(`${base} .site { background: #fff200; color: #111111; }`), ['v2', 'the text color is #111111, not #222222']);
  assert.deepEqual(change(base, { look: 'new' }), ['v2']); // the user asked for it
});

test('colors that do not belong are found', () => {
  const base = ':root { --bg: #0f1226; --accent: #7aa2ff; } .hero { background: var(--bg); } .team { color: var(--accent); }';
  const v1 = site('v1', base);
  const palette = paletteOf(v1, [[v1, 'hero'], [v1, 'team']]);
  const strange = (style, moved) => foreign(site('v2', style), 'hero', palette, moved ? v1 : null);
  assert.deepEqual(strange(base), []);
  assert.deepEqual(strange(`${base} .hero { color: rgb(122 162 255 / .4); border-color: #0F1226; }`), []); // the same colors, written differently
  assert.deepEqual(strange(`${base} .hero { color: #ff2d2d; font-family: Fraunces, serif; }`), ['#ff2d2d', 'font Fraunces']);
  assert.deepEqual(strange(`${base} .hero { box-shadow: 0 2px 9px rgba(0, 0, 0, .3); }`), []); // a soft gray shadow is no color
  const flame = base.replace('#0f1226', '#fff8ea');
  assert.deepEqual(strange(flame), ['#fff8ea']);
  assert.deepEqual(strange(flame, true), []); // moved to v1, the variable has the value of v1 there
  assert.deepEqual(strange(`${flame} :root { --flame: #ff2d2d; } .hero { color: var(--flame); }`, true), ['#ff2d2d']); // v1 does not have this one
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
  assert.deepEqual(changed('.hero { padding: 1px; }', '/* x */ .hero {\n  padding : 1px\n}'), []);
  assert.deepEqual(changed('.hero { padding: 1px; }', '.hero{padding:2px}'), ['hero']);
});

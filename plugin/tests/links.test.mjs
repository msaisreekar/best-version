// Links that lead nowhere any more after sections of several versions came together.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from '../scripts/lib/combine.mjs';
import { apartFromLinks } from '../scripts/lib/links.mjs';
import { findMarks } from '../scripts/lib/marks.mjs';

const bv = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bv.mjs');
const site = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-links-')));
const at = (p) => path.join(site, p);
const swap = (p, ...pairs) => { let text = fs.readFileSync(at(p), 'utf8'); for (const [a, b] of pairs) { assert.ok(text.includes(a), `${p} has no ${a}`); text = text.replace(a, b); } fs.writeFileSync(at(p), text); };
const run = (...args) => { const r = spawnSync(process.execPath, [bv, ...args], { cwd: site, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const ok = (...args) => { const r = run(...args); assert.equal(r.code, 0, r.out); return r.out; };
after(() => { run('stop'); fs.rmSync(site, { recursive: true, force: true }); });

test('a menu follows its sections into a mix', () => {
  fs.writeFileSync(at('index.html'), `<!doctype html><html><head><title>Bakery</title></head><body>
<header><ul><li><a href="#breads">Breads</a></li><li><a href="#prices">Prices</a></li><li><a href="#caf%C3%A9">Café</a></li></ul> <a href="#login">Log in</a> <a href="#">Up</a> <a href="#top">Top</a></header>
<main><section class="hero"><h1>Bakery</h1></section>
<section id="breads" class="breads"><h2>Breads</h2></section>
<section id="prices" class="prices"><h2>Prices</h2></section>
<section id="café" class="cafe"><h2>Our café</h2></section></main>
<footer>Main Street 1</footer></body></html>`);
  ok('new', '--name', 'New look');
  swap('.best-version/v2/index.html', ['href="#breads"', 'href="#menu"'], ['id="breads" class="breads"', 'id="menu" class="breads"'], ['<h2>Breads', '<h2>All breads'], ['id="café" class="cafe"', 'class="cafe"'], ['Our café', 'The café']);
  // "#login" never led anywhere, so a script handles it. The café has lost its id, which is a mistake in v2 itself.
  const v2 = run('check', 'v2').out;
  assert.match(v2, /1 to fix\s+Broken link: index\.html -> #caf%C3%A9\. It led to the section Cafe, which has no id here: give it id="café"\s*Also look at this/);

  ok('mix', '--picks', '1.1, 1.2, 2.3, 2.5, 1.6', '--leave-out', '1.4', '--name', 'Best');
  const found = run('check', 'v3').out;
  assert.match(found, /3 to fix/);
  assert.match(found, /index\.html -> #breads\. It led to the section Breads, which is now #menu$/m);
  assert.match(found, /index\.html -> #prices\. It led to the section Prices, which is not in v3$/m);
  assert.match(found, /index\.html -> #caf%C3%A9\. It led to the section Cafe, which has no id here/);

  const v3 = '.best-version/v3/index.html';
  swap(v3, ['href="#breads"', 'href="#menu"'], ['<li><a href="#prices">Prices</a></li>', ''], ['data-bv="cafe" class="cafe"', 'data-bv="cafe" id="café" class="cafe"']);
  swap(v3, ['Log in', 'Sign in']); // any other difference is still reported
  assert.match(run('check', 'v3').out, /1 to fix\s+Header does not say the same as in v1\. there: <a href="#login">Log in/);
  swap(v3, ['Sign in', 'Log in'], ['href="#top"', 'href="#menu"']);
  assert.match(run('check', 'v3').out, /1 to fix\s+Header is not the same as in v1 yet\. there: <a href="#top">/);
  swap(v3, ['<a href="#menu">Top', '<a href="#top">Top']);
  assert.match(ok('check', 'v3'), /no problems/);
});

test('in Next.js a shared menu can lead to a place on another page', () => {
  const page = (name, address, html) => ({ page: name, path: address, file: `app/${name || '.'}/page.tsx`, html, marks: [...new Set(findMarks(html).map((m) => m.mark))], unmarked: [] });
  const version = (id, ...pages) => { const marks = new Set(pages.flatMap((p) => p.marks)); return { id, name: id, dir: site, files: [], pages, places: new Map([...marks].map((m) => [m, [{ file: 'app/page.tsx', line: 1, index: 0, alone: false }]])), has: marks }; };
  const menu = '<header data-bv="header"><a href="#breads">Breads</a> <a href="/#breads">All</a> <a href="/about#team">Team</a></header>';
  const home = (id) => `<body>${menu}<section data-bv="breads" id="${id}">Rye</section></body>`;
  const about = (id) => `<body><header data-bv="header"><a href="/#breads">Breads</a></header><section data-bv="about/team"><h2 id="${id}">Team</h2></section></body>`;
  const v1 = version('v1', page('', '/', home('breads')), page('about', '/about', about('team')));
  const v2 = version('v2', page('', '/', home('breads')), page('about', '/about', about('people')), page('prices', '/prices', `<body>${menu}<section data-bv="prices/list">3 euro</section></body>`));
  const state = { type: 'next', sections: {}, versions: [] };
  assert.deepEqual(check(state, v2, [v1], { id: 'v2', from: 'v1' }, (m) => m), [
    'Broken link: app/./page.tsx -> /about#team. It led to the section about/team, which has no id here: give it id="team"', // once, not on every page
    'Broken link: app/prices/page.tsx -> #breads. It led to the section breads, which is now /#breads',
  ]);
  assert.deepEqual(check(state, v1, [], { id: 'v1' }, (m) => m), []);
});

test('only links that lead nowhere may differ', () => {
  const [a, b] = ['<nav><a href="#x">Menu</a><a href="/y">Menu</a></nav>', '<nav><a href="#z">Menu</a><a href="/y">Menu</a></nav>'];
  const same = (there, here, gone, wanted = []) => { const [x, y] = apartFromLinks(there, here, new Set(gone), new Set(wanted)); return x === y; };
  assert.ok(same(a, b, ['#x']));
  assert.ok(!same(a, b, []));
  assert.ok(!same(a, b.replace('/y', '/w'), ['#x'])); // the second one was fine
  assert.ok(same('<p>Hi</p>', '<p id="hi">Hi</p>', [], ['hi']) && !same('<p>Hi</p>', '<p id="hi">Hi</p>', []));
  assert.ok(!same('<p id="a">Hi</p>', '<p id="hi">Hi</p>', [], ['hi']));
});

// The Next.js parts that can be checked without installing Next.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { check } from '../scripts/lib/combine.mjs';
import { looksOnPage } from '../scripts/lib/compare.mjs';
import { foreign, onlyColorsDiffer, paletteOf } from '../scripts/lib/look.mjs';
import { compareNeeds, copyName, needsOf } from '../scripts/lib/imports.mjs';
import { findMarks, sectionsOf } from '../scripts/lib/marks.mjs';
import { review } from '../scripts/lib/review.mjs';
import { addLooks, notShown, numberSections, settle, sinceLastChange } from '../scripts/lib/scan.mjs';
import { listPages } from '../scripts/lib/site.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-next-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const folder = (name, files) => {
  const dir = path.join(base, name);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
};
const marksIn = (html) => sectionsOf(html).map((s) => s.mark);

test('pages get the names and addresses a visitor knows', () => {
  const dir = folder('routes', Object.fromEntries([
    'app/page.tsx', 'app/(shop)/pricing/page.tsx', 'app/[locale]/about/page.tsx', 'app/blog/[slug]/page.tsx', 'app/docs/[[...path]]/page.tsx', 'app/files/[...path]/page.jsx',
    'app/@modal/x/page.tsx', 'app/feed/(.)photo/page.tsx', 'app/_parts/page.tsx', 'app/layout.tsx', 'app/api/route.ts',
  ].map((f) => [f, ''])));
  const pages = Object.fromEntries(listPages(dir, { type: 'next', home: '/' }).map((p) => [p.page, p]));
  assert.deepEqual(Object.keys(pages), ['', 'about', 'blog/slug', 'docs/...path', 'files/...path', 'pricing']);
  assert.equal(pages.about.path, '/about');
  assert.equal(pages['docs/...path'].path, '/docs');
  assert.equal(pages['blog/slug'].path, null);
  assert.ok(pages['blog/slug'].pattern.test('/blog/first-light'));
  assert.ok(!pages['blog/slug'].pattern.test('/blog') && !pages['blog/slug'].pattern.test('/blog/a/b'));
  assert.ok(pages['files/...path'].pattern.test('/files/a/b'));
});

test('parts that arrive late are put where a visitor sees them', () => {
  const page = '<html><body><header data-bv="header"></header><!--$?--><template id="B:0"></template><p>Loading</p><!--/$--><footer data-bv="footer"></footer>'
    + '<div hidden id="S:0"><section data-bv="hero"><div>Hi</div></section><!--$?--><template id="B:1"></template><i>…</i><!--/$--><template id="P:2"></template></div><script>$RC("B:0","S:0")</script>'
    + '<div hidden id="S:1"><section data-bv="late"></section></div><script>$RC("B:1","S:1")</script><div hidden id="S:2"><section data-bv="last"></section></div></body></html>';
  assert.deepEqual(marksIn(settle(page)), ['header', 'hero', 'late', 'last', 'footer']);
  assert.doesNotMatch(settle(page), /Loading|hidden/);
  const plain = '<body><div hidden id="menu"></div><section data-bv="hero"></section></body>';
  assert.equal(settle(plain), plain);
});

test('a page that could not be opened counts from its own top', () => {
  const state = { sections: {} };
  const version = { has: new Set(['header', 'hero', 'features', 'footer', 'about/hero', 'blog/slug/post', 'blog/slug/more']), pages: [
    { page: '', marks: ['header', 'hero', 'features', 'footer'] }, { page: 'about', marks: ['header', 'about/hero', 'footer'] }, { page: 'blog/slug', marks: [] }] };
  numberSections(state, [version]);
  assert.deepEqual(state.sections['blog/slug'], { post: 2, more: 3 });
  assert.deepEqual(state.sections[''], { header: 1, hero: 2, features: 3, footer: 4 });
});

const hero = 'import { useState } from "react";\nimport { Button } from "@/ui/button";\nimport styles from "./hero.module.css";\nimport { motion } from "framer-motion";\nexport const Hero = () => <section data-bv="hero" className={styles.a}><img src="/lamp.svg" /><Button /></section>;\n';
const site = (more) => ({
  'tsconfig.json': '{\n  // paths\n  "include": ["**/*.ts"], "compilerOptions": { "paths": { "@/*": ["./src/*"] } }\n}', 'package.json': '{"dependencies":{"next":"1"}}',
  'src/parts/hero.tsx': hero, 'src/parts/hero.module.css': '.a{}', 'src/ui/button.tsx': 'import { cn } from "../lib/cn";\nexport const Button = () => <button className={cn()} />;', 'src/lib/cn.ts': 'export const cn = () => "";',
  'public/lamp.svg': '<svg/>', 'public/other.svg': '<svg/>',
  'src/app/page.tsx': 'import { Hero } from "@/parts/hero";\nimport { Other } from "../ui/other";\nexport default () => <><Hero /><section data-bv="visit"><Other icon="/other.svg" /></section></>;', 'src/ui/other.tsx': 'export const Other = () => null;',
  ...more,
});

test('everything a section needs is found through its imports', () => {
  const from = folder('needs-from', site());
  const alone = needsOf(from, { file: 'src/parts/hero.tsx', index: 0, alone: true }, false);
  assert.deepEqual(alone.files.sort(), ['public/lamp.svg', 'src/lib/cn.ts', 'src/parts/hero.module.css', 'src/parts/hero.tsx', 'src/ui/button.tsx']);
  assert.deepEqual(alone.packages, ['framer-motion']);
  // On a page, only what this one section uses.
  const text = fs.readFileSync(path.join(from, 'src/app/page.tsx'), 'utf8');
  assert.deepEqual(needsOf(from, { file: 'src/app/page.tsx', index: findMarks(text)[0].index, alone: true }, true).files.sort(), ['public/other.svg', 'src/ui/other.tsx']);

  const to = folder('needs-to', site({ 'src/ui/button.tsx': 'export const Button = 1;', 'public/lamp.svg': '<svg><g/></svg>' }));
  fs.rmSync(path.join(to, 'src/lib/cn.ts'));
  const plan = compareNeeds(alone, from, to);
  assert.deepEqual(plan.missing, ['src/lib/cn.ts']);
  assert.deepEqual(plan.differs.sort(), ['public/lamp.svg', 'src/ui/button.tsx']);
  assert.deepEqual(plan.packages, ['framer-motion']);
  // A copy under another name has to stay what it is for Next.js.
  assert.deepEqual(['src/ui/button.tsx', 'src/parts/hero.module.css', 'public/lamp.svg'].map((f) => copyName(f, 'v2')), ['src/ui/button-v2.tsx', 'src/parts/hero-v2.module.css', 'public/lamp-v2.svg']);
});

// A version as the scanner returns it, without a dev server.
const version = (id, dir, files, html) => {
  const places = new Map();
  for (const f of files) for (const { mark, line, index } of findMarks(fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : '')) places.set(mark, [...(places.get(mark) ?? []), { file: f, line, index, alone: true }]);
  return { id, name: '', dir, files, places, has: new Set(places.keys()), pages: [{ page: '', path: '/', file: 'app/page.tsx', html, marks: marksIn(html), unmarked: [] }] };
};

test('a mark that does not reach the finished page is reported', () => {
  const files = { 'app/page.tsx': '<Hero /><Box data-bv="visit">', 'parts/hero.tsx': '<section data-bv="hero">', 'parts/old.tsx': '<section data-bv="old">' };
  const dir = folder('swallowed', files);
  const v2 = version('v2', dir, Object.keys(files), '<body><section data-bv="hero">Hi</section><section>Visit</section></body>');
  assert.deepEqual(notShown(v2).sort(), ['old', 'visit']);
  const state = { type: 'next', sections: {}, versions: [] };
  const v1 = version('v1', dir, ['parts/old.tsx'], '<body><section data-bv="hero">Hi</section></body>'); // "old" was hidden before as well
  const problems = check(state, v2, [v1], { id: 'v2', from: 'v1' }, (m) => m);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^visit is in app\/page\.tsx:1, but not on the finished page/);
  v2.pages[0].html = ''; // could not be opened: nothing to say about its marks
  assert.deepEqual(notShown(v2), []);
});

test('a page that cannot be opened is never called fine', () => {
  const files = ['app/page.tsx', 'app/about/page.tsx'];
  const dir = folder('shut', Object.fromEntries(files.map((f) => [f, 'x'])));
  const shown = '<body><section data-bv="hero">Hi</section></body>';
  const found = (now, before) => {
    const [v2, v1] = [[...now, 'v2'], [...before, 'v1']].map(([home, about, id]) => {
      const v = version(id, dir, files, home.startsWith('<') ? home : '');
      v.pages.push({ page: 'about', path: '/about', file: files[1], html: about.startsWith('<') ? about : '', marks: [], unmarked: [] });
      for (const [i, x] of [home, about].entries()) if (!x.startsWith('<')) v.pages[i].problem = x;
      return v;
    });
    const state = { type: 'next', sections: {}, versions: [{ id: 'v1', from: null }, { id: 'v2', from: 'v1' }] };
    return [check, review].map((ask) => ask(state, v2, [v1], state.versions[1], (m) => m).join('\n'));
  };
  const down = 'answers with error 500';
  const [all, more] = found([down, down], [down, down]); // the site itself does not run here
  assert.match(all, /^No page could be opened, so nothing was checked: the home page answers with error 500, the about page/);
  assert.equal(more, '');
  assert.match(found([down, shown], [shown, shown])[0], /^The home page answers with error 500\.$/);
  const [fine, notes] = found([shown, down], [shown, down]);
  assert.equal(fine, '');
  assert.match(notes, /^Not checked, because it could not be opened: the about page answers with error 500\. If you changed something there, look at it yourself\./);
});

test('addresses that Next.js makes itself are not broken links', () => {
  const files = ['app/page.tsx', 'app/favicon.ico', 'app/(shop)/icon.png', 'app/apple-icon.tsx', 'app/manifest.ts', 'app/feed.xml/route.ts', 'public/lamp.svg'];
  const dir = folder('links', Object.fromEntries(files.map((f) => [f, 'x'])));
  const links = ['/favicon.ico?favicon.117ezoe8m31dk.ico', '/icon-1a2b3c.png?0f', '/apple-icon?ab', '/manifest.webmanifest', '/feed.xml', '/lamp.svg', '/about', '/missing.svg', '/gone.pdf'];
  const v = version('v1', dir, files, `<body>${links.map((l) => `<a href="${l}">x</a>`).join('')}</body>`);
  assert.deepEqual(check({ type: 'next', sections: {}, versions: [] }, v, [], { id: 'v1' }, (m) => m), ['Broken link: app/page.tsx -> /missing.svg', 'Broken link: app/page.tsx -> /gone.pdf']);
  // A page may be answered by a redirect. It is only missing when another version has it.
  const other = version('v2', dir, files, '<body></body>');
  other.pages.push({ page: 'about', path: '/about', file: 'app/about/page.tsx', html: '', marks: [], unmarked: [] });
  assert.ok(check({ type: 'next', sections: {}, versions: [] }, v, [other], { id: 'v1', from: 'v2' }, (m) => m).includes('Broken link: app/page.tsx -> /about'));
});

test('a change in the files is noticed, also when something is deleted', () => {
  const dir = folder('age', { 'app/page.tsx': '', 'parts/hero.tsx': '', 'parts/old.tsx': '' });
  const files = ['app/page.tsx', 'parts/hero.tsx'];
  assert.ok(sinceLastChange(dir, files) < 5000);
  assert.ok(sinceLastChange(path.join(base, 'no-such-folder'), files) > 1e9);
});

test('names from CSS modules do not make two versions look different', () => {
  const page = (name, css) => ({ html: `<body><section data-bv="stats" class="${name}">Hi</section></body>`, css: '', modules: [{ base: 'stats', text: css }], links: [], scripts: [], extra: '' });
  const look = (...args) => looksOnPage(page(...args), new Set()).get('stats').look;
  for (const [one, two] of [['stats-module__a1B2cQ__stats', 'stats-module__x9Y8zW__stats'], ['stats_stats__a1B2c', 'stats_stats__x9Y8z']]) {
    assert.equal(look(one, '.stats{padding:60px}'), look(two, '.stats{padding:60px}'));
    assert.notEqual(look(one, '.stats{padding:60px}'), look(one, '.stats{padding:90px}'));
  }
});

test('colors are told from the layout in CSS modules and with Tailwind', () => {
  let n = 0;
  const made = (hero, files) => {
    const dir = folder(`paint-${n += 1}`, files);
    return addLooks({ type: 'next' }, {
      id: `v${n}`, dir, files: Object.keys(files), has: new Set(['hero']), places: new Map(),
      pages: [{ page: '', path: '/', file: 'app/page.tsx', html: `<body>${hero}</body>`, marks: ['hero'], unmarked: [] }],
    });
  };
  const strange = (from, target) => foreign(from, 'hero', paletteOf(target, [[target, 'hero']]), target);

  const inModule = (hash, css) => made(`<section data-bv="hero" class="hero-module__${hash}__box">Hi</section>`, { 'parts/hero.module.css': css });
  const m1 = inModule('a1B2cQ', '.box { padding: 9px; color: #7aa2ff; }');
  const m2 = inModule('x9Y8zW', '.box { padding: 9px; color: #ff2d2d; }');
  const m3 = inModule('k3L4mN', '.box { padding: 9px; color: #ff2d2d; border-radius: 99px; }');
  assert.ok(onlyColorsDiffer(m2, m1, 'hero'));
  assert.ok(!onlyColorsDiffer(m3, m1, 'hero'));
  assert.deepEqual(strange(m3, m1), ['#ff2d2d']);

  const config = "export default { theme: { extend: { colors: { brand: '#c2410c' } } } }";
  const tailwind = (more) => made(`<section data-bv="hero" class="p-4 bg-slate-900 text-white ${more}">Hi</section>`, { 'tailwind.config.ts': config });
  const t1 = tailwind('');
  assert.deepEqual(strange(tailwind('ring-red-500'), t1), ['red-*']);
  assert.deepEqual(strange(tailwind('ring-slate-300 rounded-full border-brand'), t1), []); // another shade, and a color of the site
  assert.ok(onlyColorsDiffer(made('<section data-bv="hero" class="p-4 bg-red-900 text-white">Hi</section>', { 'tailwind.config.ts': config }), t1, 'hero'));
  assert.ok(!onlyColorsDiffer(made('<section data-bv="hero" class="p-8 bg-red-900 text-white">Hi</section>', { 'tailwind.config.ts': config }), t1, 'hero'));
});

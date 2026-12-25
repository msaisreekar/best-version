// A website keeps its colors and fonts through versions and mixes, and a mix has everything once and in its place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const bv = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bv.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-look-')));
const sites = [];
after(() => { for (const s of sites) s.run('stop'); fs.rmSync(base, { recursive: true, force: true }); });

const head = '<!doctype html><html><head><title>Lamps</title><link rel="stylesheet" href="style.css"></head><body>\n';
const header = '<header class="top"><a href="index.html">Lamps</a> <a href="about.html">About</a></header>\n';
const footer = '<footer class="foot">© Lamps</footer>\n';
const files = {
  'index.html': `${head}${header}<section class="hero"><h1>Light for late hours</h1><a class="btn" href="about.html">See more</a></section>\n<section class="features"><h2>Why it works</h2><p>Three levels.</p><a class="btn" href="about.html">Read on</a></section>\n<section class="reviews"><h2>Reviews</h2><p>I read every night.</p></section>\n${footer}</body></html>`,
  'about.html': `${head}${header}<section class="story"><h1>Our story</h1><p>We make lamps.</p></section>\n${footer}</body></html>`,
  'style.css': ':root { --bg: #0f1226; --ink: #eef0ff; --accent: #7aa2ff; --radius: 8px; }\nbody { background: var(--bg); color: var(--ink); font-family: Inter, sans-serif; }\n.top { padding: 20px; }\n.hero { padding: 80px; text-align: center; }\n.features { padding: 60px; }\n.btn { background: var(--accent); color: var(--bg); border-radius: var(--radius); }\n',
};
function newSite(name, more = {}) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir);
  const at = (p) => path.join(dir, p);
  const read = (p) => fs.readFileSync(at(p), 'utf8');
  const write = (p, text) => fs.writeFileSync(at(p), text);
  for (const [f, text] of Object.entries({ ...files, ...more })) write(f, text);
  const run = (...args) => { const r = spawnSync(process.execPath, [bv, ...args], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
  const site = {
    run, read, at,
    ok: (...args) => { const r = run(...args); assert.equal(r.code, 0, r.out); return r.out; },
    no: (...args) => { const r = run(...args); assert.equal(r.code, 1, r.out); return r.out; },
    swap: (p, ...pairs) => { let text = read(p); for (const [a, b] of pairs) { assert.ok(text.includes(a), `${p} has no ${a}`); text = text.replace(a, b); } write(p, text); },
    add: (p, text) => write(p, `${read(p)}${text}\n`),
    versions: () => fs.readdirSync(at('.best-version')).filter((f) => /^v\d+$/.test(f)).length,
  };
  sites.push(site);
  return site;
}
const css = (v) => `.best-version/${v}/style.css`;
const home = (v) => `.best-version/${v}/index.html`;
const count = (text, part) => text.split(part).length - 1;

test('a new version keeps the colors and fonts, and shows what changed besides', () => {
  const { ok, no, swap, add } = newSite('keeps');
  const made = ok('new', '--name', 'Hero left');
  assert.match(made, /The colors and fonts of the site\. Keep them, and change only what the user asked for/);
  assert.match(made, /Variables: --bg #0f1226, --ink #eef0ff, --accent #7aa2ff\n {2}Fonts: Inter/);
  assert.match(ok('check'), /Every section still looks as it does in v1/);

  swap(css('v2'), ['text-align: center', 'text-align: left']);
  assert.match(ok('check'), /Changed: Hero \(by \.hero\)\. The rest looks as it does in v1\./);
  swap(css('v2'), ['border-radius: var(--radius)', 'border-radius: 99px']); // the button is in the features as well
  assert.match(ok('check'), /Changed: Hero \(by \.hero and \.btn\), Features \(by \.btn\)\. The rest looks/);
  add(css('v2'), '.hero { background: #ff2d2d; font-family: Fraunces, serif; }');
  assert.match(ok('check'), /New colors or fonts: #ff2d2d, the font Fraunces in Hero\. Use the site's own instead/);

  swap(css('v2'), ['#7aa2ff', '#ffb000']);
  assert.match(no('check'), /1 to fix\s+The colors or fonts of the whole site changed: --accent is #ffb000, not #7aa2ff\. Put them back\. Only if the user asked for other ones, run: look v2 new/);
  swap(css('v2'), ['#ffb000', '#7AA2FF']);
  ok('check');
  swap(home('v2'), ['class="reviews"', 'class="reviews" style="color: white"']);
  assert.match(ok('check'), /#ffffff in Reviews/);
});

test('a completely different look has to be asked for, and then it covers everything', () => {
  const { ok, no, swap, versions } = newSite('new-look');
  const made = ok('new', '--new-look', '--name', 'Morning');
  assert.match(made, /A new look, as the user asked for: change these colors and fonts on every page and in every section/);
  assert.match(ok('check'), /These still look as they do in v1: Header, Hero, Features, Reviews, Footer, Story \(about page\)\. A new look is for every page/);
  swap(css('v2'), ['#0f1226', '#fff8ea'], ['#eef0ff', '#2a1c05']);
  assert.match(ok('check'), /no problems found/);
  assert.match(ok('status'), /v2 {2}Morning \(colors and fonts of its own\) {3}<- current/);

  // The next version does not start from it without a question.
  const asked = no('new', '--name', 'Cards');
  assert.match(asked, /No version was made yet/);
  assert.match(asked, /"question":"v2 \\"Morning\\" has other colors and fonts than the site\. Which version should the new one start from\?".*"label":"v1".*"label":"v2"/);
  assert.equal(versions(), 2);
  assert.match(ok('new', '--name', 'Cards', '--from', 'v1'), /v3 "Cards" is ready: a copy of v1/);
  assert.match(ok('new', '--name', 'Cards 2'), /a copy of v3/); // the last one looks like the site

  // It can be said later, or taken back, and what was made from a version keeps that when the version is deleted.
  ok('look', 'v2', 'same');
  assert.doesNotMatch(ok('status'), /of its own/);
  ok('use', 'v2');
  assert.match(no('new'), /v2 \\"Morning\\" has other colors and fonts/); // it can be seen in the stylesheet, too
  assert.match(no('look', 'v1', 'new'), /v1 is the original/);
  ok('look', 'v2', 'new');
  assert.match(ok('new', '--from', 'v2', '--name', 'Morning cards'), /The colors and fonts of v2, which the user asked for\. Keep them, .* v5 has to look like the same site as v2\./);
  ok('new', '--name', 'Morning list'); // nothing to ask: the user went on with these colors
  ok('new', '--name', 'Morning grid');
  assert.match(ok('status'), /v5 {2}Morning cards \(colors and fonts of v2\)\n {2}v6 {2}Morning list \(colors and fonts of v2\)\n {2}v7 .* \(colors and fonts of v2\)/);
  ok('delete', 'v6');
  assert.match(ok('status'), /v7 {2}Morning grid \(colors and fonts of v2\)/);
  ok('delete', 'v2');
  assert.match(ok('status'), /v5 {2}Morning cards \(colors and fonts of its own\)\n {2}v7 {2}Morning grid \(colors and fonts of v5\)/);
  assert.match(ok('mix', '--picks', '7.1, 7.2, 7.3, 7.4, 7.5', '--page', 'about=v7', '--name', 'Morning mix'), /starting as a copy of v[57]/);
  assert.match(ok('status'), /Morning mix \(colors and fonts of v5\)/);
});

test('the layout of a new look can get the colors of the site back', () => {
  const { ok, no, swap } = newSite('back');
  const [night, day] = [['#0f1226', '#eef0ff', '#7aa2ff'], ['#fff8ea', '#2a1c05', '#ff7a1a']];
  const recolor = (v, from, to) => swap(css(v), ...from.map((c, i) => [c, to[i]]));
  ok('new', '--new-look', '--name', 'Morning');
  recolor('v2', night, day);
  swap(css('v2'), ['text-align: center', 'text-align: left']);

  ok('new', '--from', 'v2', '--name', 'Night again');
  recolor('v3', day.slice(0, 1), night);
  assert.match(no('check', 'v3'), /--bg is #0f1226, not #fff8ea\. Put them back\. Only if the user asked for other ones, run: look v3 new\. If they asked for those of the site, run: look v3 same/);
  ok('look', 'v3', 'same');
  assert.match(no('check', 'v3'), /1 to fix\s+The colors or fonts of the whole site changed: --ink is #2a1c05, not #eef0ff; --accent is #ff7a1a, not #7aa2ff\./); // from now on it is compared with the site
  recolor('v3', day.slice(1), night.slice(1));
  assert.match(ok('check', 'v3'), /Every section still looks as it does in v2, apart from the colors\./);
  assert.doesNotMatch(ok('status'), /Night again \(/);

  // It is noticed without a word, too. Then its sections and those of the original have one look.
  ok('new', '--from', 'v2', '--name', 'Night once more');
  recolor('v4', day, night);
  ok('check', 'v4');
  assert.doesNotMatch(ok('status'), /Night once more \(/);
  assert.match(ok('pick', '1.1, 4.2, 1.3, 1.4, 2.5', '--page', 'about=v1'), /fonts of v1, because most sections have them/);
  assert.match(ok('new', '--name', 'And another'), /v5 .* a copy of v4[^]*The colors and fonts of the site\. Keep them/); // no question where to start
});

test('a color that does not belong is said once more when the version is chosen', () => {
  const { ok, swap, add } = newSite('leftover');
  ok('new', '--name', 'Cards');
  swap(home('v2'), ['<p>Three levels.</p>', '<p class="cards">Three levels.</p>']);
  add(css('v2'), '.cards { display: grid; background: #00ff66; }');
  ok('mix', '--picks', '2.3', '--rest', 'v1', '--name', 'Best');
  add(css('v3'), '.cards { display: grid; background: #00ff66; }');
  assert.match(ok('check', 'v3'), /Not among the colors and fonts of v1: #00ff66 in Features \(from v2\)/);
  assert.match(ok('choose', 'v3'), /v3 "Best" is now the site[^]*Not among the colors and fonts of the site: #00ff66 in Features \(from v2\)\. Tell the user, and offer to change that/);
});

test('a section picked for its layout takes on the colors of the site', () => {
  const { ok, no, swap, add, read } = newSite('capsule');
  ok('new', '--name', 'Capsule');
  for (const page of ['index', 'about']) swap(`.best-version/v2/${page}.html`, ['class="top"', 'class="capsule"']);
  const shape = 'margin: 16px auto; border-radius: 99px;';
  add(css('v2'), `.capsule { ${shape} background: #ff2d2d; color: #fff200; }`);
  assert.match(ok('pick', '2.1', '--page', 'about=v1'), /fonts of v1, because most sections have them/); // the other sections are the same everywhere, so nothing is asked, and they count for the original
  const plan = ok('pick', '2.1', '--rest', 'v1');
  assert.match(plan, /Look: everything gets the colors and fonts of v1, because most sections have them\.\n {2}2\.1 Header keeps its layout and gives up #ff2d2d, #fff200\n/);
  assert.doesNotMatch(plan, /AskUserQuestion/);

  const out = ok('mix', '--picks', '2.1', '--rest', 'v1');
  assert.match(out, /is made, starting as a copy of v1/);
  assert.match(out, /What to use:\n {2}Variables: --bg #0f1226/);
  assert.match(out, /only its layout, shape, sizes and motion where it gives up colors or fonts:\n {2}Header: styled in v2 but not here yet: \.capsule/);
  assert.match(no('check', 'v3'), /Header: these have styles in v2 but none here: \.capsule/);

  const plain = read(css('v3'));
  const withRule = (rule) => { fs.writeFileSync(path.join(base, 'capsule', css('v3')), `${plain}${rule}\n`); };
  const again = (rule) => { withRule(rule); const state = path.join(base, 'capsule/.best-version/state.json'); fs.writeFileSync(state, fs.readFileSync(state, 'utf8').replace(/,\s*"checked": true/, '')); return ok('check', 'v3'); };
  assert.match(again(`.capsule { ${shape} background: #ff2d2d; color: #fff200; }`), /Not among the colors and fonts of v1: #ff2d2d, #fff200 in Header \(from v2\)\. Use the site's own instead/);
  assert.match(again('.capsule { margin: 16px auto; background: var(--accent); color: var(--bg); }'), /Header had this in v2 and does not have it here: \.capsule \{ border-radius:99px \}/);
  assert.match(again(`.capsule { ${shape} background: var(--accent); color: var(--bg); }`), /no problems found/);
  // With an extra class that keeps the rules apart, and the same shape
  for (const page of ['index', 'about']) swap(`.best-version/v3/${page}.html`, ['class="capsule"', 'class="capsule from-v2"']);
  assert.match(again(`.from-v2.capsule { ${shape} background: var(--accent); color: var(--bg); }`), /no problems found/);
  // Rules of the rest of the page may not change along with it.
  assert.match(again(`.capsule { ${shape} color: var(--bg); }\n.btn { padding: 2px; }`), /These are from v1, but the styles that reach them changed: Hero \(by \.btn\), Features \(by \.btn\)\. Keep what was brought along to its own section/);
});

test('an accent that the main version has in one section only is not a color of the site', () => {
  const { ok, swap, add } = newSite('accent');
  ok('new', '--name', 'Bold');
  swap(css('v2'), ['.top { padding: 20px; }', '.top { padding: 4px; }'], ['text-align: center;', 'text-align: left; border-top: 4px solid #ff2d2d;'], ['.features { padding: 60px; }', '.features { padding: 90px; }']);
  ok('new', '--name', 'Wide', '--from', 'v1');
  add(css('v3'), '.reviews { padding: 30px; }');
  const picks = ['--picks', '2.1, 2.2, 2.3, 3.4'];
  const finished = (v) => { add(css(v), '.reviews { padding: 30px; }'); return ok('check', v); };

  const out = ok('mix', ...picks);
  assert.match(out, /starting as a copy of v2/);
  assert.match(out, /Look: everything gets the colors and fonts of v1, because most sections have them\./);
  assert.match(out, /What to use:\n {2}Variables: --bg #0f1226, --ink #eef0ff, --accent #7aa2ff\n {2}Fonts: Inter\n/); // and not the red
  assert.match(finished('v4'), /Not among the colors and fonts of v1: #ff2d2d in Hero \(from v2\)\. Use the site's own instead/);
  swap(css('v4'), ['solid #ff2d2d', 'solid var(--accent)']);
  assert.match(ok('check', 'v4'), /no problems found/); // and it does not mind that this was done
  swap(css('v4'), ['text-align: left', 'text-align: right']);
  assert.match(ok('check', 'v4'), /These are from v2, but the styles that reach them changed: Hero \(by \.hero\)\..* undo what the user did not ask for\./);

  // "Use the colors of v2" means all of them.
  const asked = ok('mix', ...picks, '--style', 'v2');
  assert.match(asked, /Look: everything gets the colors and fonts of v2, because the user asked for that\./);
  assert.match(asked, /Other colors: #ff2d2d\n/);
  assert.match(finished('v5'), /no problems found/);
});

test('settings such as a radius are noticed when they differ', () => {
  const { ok, no, swap, add } = newSite('radius');
  ok('new', '--name', 'Round');
  swap(css('v2'), ['--radius: 8px', '--radius: 99px'], ['.features { padding: 60px; }', '.features { padding: 60px; }\n@keyframes rise { from { opacity: 0; } }\n.cards { display: grid; animation: rise 1s; gap: var(--space); }'], [':root {', ':root { --space: 24px;']);
  swap(home('v2'), ['<p>Three levels.</p>', '<p class="cards">Three levels.</p>']);
  const out = ok('mix', '--picks', '2.3', '--rest', 'v1');
  assert.match(out, /Features: defined in v2 but not here: .*--space/);
  assert.match(out, /Features: something else in v2 and here: --radius \(99px there, 8px here\)\. Set it for this section only/);
  add(css('v3'), '.cards { display: grid; animation: rise 1s; gap: var(--space); }');
  const found = no('check', 'v3');
  assert.match(found, /Features: it uses --radius, which is 99px in v2 and 8px here\. Give the section its own/);
  assert.match(found, /Features: it uses --space, @keyframes rise, which v3 does not define/);
  add(css('v3'), '@keyframes rise { from { opacity: 0; } }\n.features { --space: 24px; --radius: 99px; }');
  assert.match(ok('check', 'v3'), /nothing is missing or broken|no problems found/);
});

test('night and morning: the most used colors win, and what is left without a difference is said', () => {
  const { ok, no, swap, versions } = newSite('night');
  ok('new', '--name', 'Morning', '--new-look');
  swap(css('v2'), ['#0f1226', '#fff8ea'], ['#eef0ff', '#2a1c05'], ['#7aa2ff', '#ff7a1a']);
  assert.match(ok('pick', '1.1, 1.2, 2.3, 1.4, 1.5', '--page', 'about=v1'), /fonts of v1, because most sections have them\.\n {2}Tell the user: 2\.3 differs from 1\.3 only in its colors or fonts, so with those of v1 it is 1\.3 again\./);
  assert.match(ok('pick', '2.1, 2.2, 2.3, 1.4, 2.5', '--page', 'about=v2'), /fonts of v2, because most sections have them\.\n {2}Tell the user: 1\.4 differs from 2\.4 only in its colors/);
  assert.match(no('mix', '--picks', '2.3', '--rest', 'v1'), /Nothing was mixed, because the result would be v1 again\./);
  assert.equal(versions(), 2);

  // Only in the user's own words does every section keep its colors.
  assert.match(ok('mix', '--picks', '2.3', '--rest', 'v1', '--style', 'keep', '--name', 'Both'), /Look: every section keeps its own colors and fonts, because the user asked for that\./);
  assert.match(no('check', 'v3'), /Features still looks as it does in v1, not as in v2\./);
  ok('delete', 'v3');

  // The cards are new and only their layout is wanted. They stay a pick of v2, although the header next to them does not.
  swap(home('v2'), ['<p>Three levels.</p>', '<div class="cards"><p>Three levels.</p></div>']);
  swap(css('v2'), ['.features { padding: 60px; }', '.features { padding: 60px; }\n.cards { display: grid; padding: 24px; background: #ffd9a8; }']);
  const out = ok('mix', '--picks', '2.1, 2.3', '--rest', 'v1');
  assert.match(out, /2\.3 Features keeps its layout and gives up #ffd9a8/);
  assert.match(out, /Tell the user: 2\.1 differs from 1\.1 only in its colors/);
  assert.match(no('check', 'v4'), /1 to fix\s+Features: these have styles in v2 but none here: \.cards/);
});

test('a mix has one header and one footer, in their place on every page', () => {
  const { ok, no, swap, read, at } = newSite('bars');
  ok('new', '--name', 'Capsule');
  // Version 2 builds both from other elements and calls them something else.
  for (const page of ['index', 'about']) {
    swap(`.best-version/v2/${page}.html`, [/<header[^]*?<\/header>/.exec(read(`.best-version/v2/${page}.html`))[0], '<nav data-bv="capsule" class="capsule"><a href="index.html">Lamps</a></nav>'],
      [/<footer[^]*?<\/footer>/.exec(read(`.best-version/v2/${page}.html`))[0], '<div data-bv="big-foot" class="big-foot">© Lamps, open all night</div>']);
  }
  const numbers = Object.fromEntries([...ok('sections', 'v2').matchAll(/(2\.\d+)\s+(Capsule|Big foot)/g)].map((m) => [m[2], m[1]]));
  assert.match(ok('pick', `1.1, ${numbers.Capsule}, 1.2, 1.3, 1.4, 1.5`), new RegExp(`You picked 1\\.1 and ${numbers.Capsule}\\. Both are the Header section\\. Which one\\?`));

  const out = ok('mix', '--picks', numbers.Capsule, '--rest', 'v1');
  assert.match(out, /Capsule from v2 takes the place of Header|Capsule: in the place of Header, in index\.html, about\.html/);
  for (const page of ['index', 'about']) {
    const html = read(`.best-version/v3/${page}.html`);
    assert.deepEqual([count(html, '<nav'), count(html, '<header'), count(html, '<footer'), count(html, 'big-foot')], [1, 0, 1, 0], page);
    assert.ok(html.indexOf('<nav') < html.indexOf('<section') && html.lastIndexOf('</section>') < html.indexOf('<footer'), page);
  }
  assert.match(ok('check', 'v3'), /no problems found|nothing is missing or broken/);

  // What can go wrong when it is finished by hand
  const good = read(home('v3'));
  const bar = /<nav[^]*?<\/nav>/.exec(good)[0];
  const foot = /<footer[^]*?<\/footer>/.exec(good)[0];
  const old = '<header data-bv="header" class="top"><a href="index.html">Lamps</a> <a href="about.html">About</a></header>';
  const state = at('.best-version/state.json');
  fs.writeFileSync(state, fs.readFileSync(state, 'utf8').replace(/,\s*"checked": true/, ''));
  const broken = (html) => { fs.writeFileSync(at(home('v3')), html); return no('check', 'v3'); };
  assert.match(broken(good.replace(bar, `${old}\n${bar}`)), /Header should be left out, but it is still there\.|There are two headers on the home page: Header and Capsule/);
  assert.match(broken(good.replace(bar, '')), /Capsule is missing on the home page\./);
  assert.match(broken(good.replace(foot, '')), /Footer is missing on the home page\./);
  assert.match(broken(good.replace(bar, foot).replace(new RegExp(`${foot}(?=\\s*</body>)`), bar)), /The order is wrong on the home page: Footer comes before Hero\. In v1 it is Header, Hero, Features, Reviews, Footer\./);
  assert.match(broken(good.replace(foot, `${foot}\n<p></p>\n${foot}`)), /Footer is on the home page more than once\./);
  assert.match(broken(good.replace(/<section data-bv="reviews"[^]*?<\/section>/, '')), /Reviews from v1 is missing|Reviews is missing/);
});

test('a header that is built anew keeps its number', () => {
  const { ok, swap, read } = newSite('rebuilt');
  ok('new', '--name', 'Other bars');
  for (const page of ['index', 'about']) {
    const text = read(`.best-version/v2/${page}.html`);
    swap(`.best-version/v2/${page}.html`, [/<header[^]*?<\/header>/.exec(text)[0], '<nav class="floating"><a href="index.html">Lamps</a></nav>'], [/<footer[^]*?<\/footer>/.exec(text)[0], '<div class="big-foot">© Lamps, open all night</div>']);
  }
  const list = ok('sections', 'v2');
  assert.match(list, /2\.1\s+Header\s+index\.html/);
  assert.match(list, /2\.5\s+Footer\s+index\.html/);
  assert.doesNotMatch(list, /Nav|Floating|Big foot/);
  assert.match(read('.best-version/v2/about.html'), /<nav data-bv="header" class="floating">/);
});

test('an unfinished version is not put live by accident', () => {
  const { ok, no, swap, add, read } = newSite('unfinished');
  ok('new', '--name', 'Cards');
  swap(home('v2'), ['<p>Three levels.</p>', '<p class="cards">Three levels.</p>']);
  add(css('v2'), '.cards { display: grid; }');
  ok('mix', '--picks', '2.3', '--rest', 'v1', '--name', 'Best');
  const before = read('index.html');
  const stopped = no('choose', 'v3');
  assert.match(stopped, /Nothing was changed\. v3 "Best" is not finished:\s+Features: these have styles in v2 but none here: \.cards/);
  assert.match(stopped, /only if they want it like this: choose v3 --anyway/);
  assert.equal(read('index.html'), before);
  ok('status'); // the versions are still there
  const chosen = ok('choose', 'v3', '--anyway');
  assert.match(chosen, /v3 "Best" is now the site/);
  assert.doesNotMatch(chosen, /colors and fonts of the site/); // there is nothing to say about them
  assert.match(read('index.html'), /class="cards"/);
  assert.doesNotMatch(read('index.html'), /data-bv/);
});

test('a new picture is named, with colors the site does not have', () => {
  const { ok, swap, at } = newSite('mascot');
  ok('new', '--name', 'Mascot');
  fs.writeFileSync(at('.best-version/v2/owl.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#00ff88"/><path fill="#7aa2ff"/></svg>');
  swap(home('v2'), ['</h1>', '</h1><img src="owl.svg" alt="An owl">']);
  assert.match(ok('check'), /New pictures: owl\.svg with #00ff88\. Look whether they go with the page\. If one clashes, tell the user\./);
});

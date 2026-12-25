// The whole life of a plain HTML site: versions, mixing, choosing and going back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-')));
const site = path.join(base, 'site');
const at = (...p) => path.join(site, ...p);
const read = (...p) => fs.readFileSync(at(...p), 'utf8');
const write = (p, text) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), text); };
const swap = (p, a, b) => { assert.ok(read(p).includes(a), `${p} has no ${a}`); write(p, read(p).replace(a, b)); };
const run = (...args) => { const r = spawnSync(process.execPath, [path.join(scripts, 'bv.mjs'), ...args], { cwd: site, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const ok = (...args) => { const r = run(...args); assert.equal(r.code, 0, r.out); return r.out; };
const hook = (event) => { const r = spawnSync(process.execPath, [path.join(scripts, 'hook.mjs')], { cwd: site, encoding: 'utf8', input: JSON.stringify({ cwd: site, ...event }) }); assert.equal(r.status, 0); return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null; };
const edit = (p) => hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: at(p) } })?.permissionDecision ?? 'free';
const patch = (...lines) => hook({ hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') } }); // how Codex edits
const prompt = (text) => hook({ hook_event_name: 'UserPromptSubmit', prompt: text })?.additionalContext ?? '';
const git = (...args) => spawnSync('git', ['-C', site, ...args], { encoding: 'utf8' }).stdout;

function everything(dir = site, found = {}, rel = '') {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const p = path.join(rel, e.name);
    if (e.name === '.git' || e.name === '.best-version') continue;
    if (e.isDirectory()) everything(dir, found, p); else found[p] = fs.readFileSync(path.join(dir, p)).toString('base64');
  }
  return found;
}

const page = (up, title, body) => `<!DOCTYPE html>\r\n<html lang="en">\r\n<head>\r\n<title>${title} – Café</title>\r\n<link rel="stylesheet" href="${up}css/style.css">\r\n</head>\r\n<body>\r\n<header class="top"><a href="${up}index.html">Home</a> <a href="${up}about.html">About</a></header>\r\n${body}\r\n<footer class="end">© Café</footer>\r\n</body>\r\n</html>\r\n`;
let original;

before(() => {
  write('index.html', page('', 'Home', '<main>\r\n  <section class="hero"><h1>Hello</h1><img src="img/a.svg" alt=""></section>\r\n  <section class="menu"><h2>Menu</h2></section>\r\n</main>'));
  write('about.html', page('', 'About', '<section class="story"><h1>Story</h1></section>'));
  write('blog/one.html', page('../', 'One', '<article class="post"><h1>One</h1></article>'));
  write('css/style.css', ':root { --brand: #224466; }\nbody { font-family: Georgia; color: #111; }\n.hero { padding: 40px; }\n.menu { color: var(--brand); }\n.top { height: 40px; }\n');
  write('img/a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  write('.env', 'SECRET=1');
  write('CLAUDE.md', 'notes');
  git('init', '-q');
  original = everything();
});
after(() => { run('stop'); fs.rmSync(base, { recursive: true, force: true }); });

test('nothing is said before there is a reason to', () => {
  assert.match(prompt('make the hero bolder'), /best-version:new/);
  assert.equal(prompt('fix the typo in the footer'), '');
  assert.equal(prompt('/clear'), '');
  assert.equal(edit('index.html'), 'free');
});

test('the first version leaves the site alone and stays out of git', () => {
  const out = ok('new', '--name', 'Bold');
  assert.match(out, /http:\/\/localhost:\d+\/#v2/);
  assert.deepEqual(everything(), original);
  assert.doesNotMatch(git('status', '--short'), /best-version/);
  assert.ok(fs.lstatSync(at('.best-version/v2/.env')).isSymbolicLink());
  assert.ok(!fs.existsSync(at('.best-version/v2/CLAUDE.md')));
  assert.match(read('.best-version/v2/index.html'), /<section data-bv="hero" class="hero">/);
});

test('edits are kept to the current version', () => {
  assert.equal(edit('index.html'), 'deny');
  assert.equal(edit('.best-version/v1/index.html'), 'deny');
  assert.equal(edit('.best-version/v2/index.html'), 'free');
  assert.equal(edit('CLAUDE.md'), 'free');
  ok('use', 'all');
  assert.equal(edit('.best-version/v1/index.html'), 'free');
  ok('use', 'v2');
  assert.equal(edit('.best-version/v1/index.html'), 'deny');
  assert.match(prompt('hello'), /current one is v2/);
});

test('patches from Codex are kept to the current version too', () => {
  assert.equal(patch('*** Update File: .best-version/v2/index.html', '@@', '-a', '+b'), null);
  assert.equal(patch(`*** Update File: ${at('.best-version/v2/index.html')}`, '@@', '-a', '+b'), null);
  assert.equal(patch('*** Add File: notes.md', '+*** Update File: index.html'), null); // a line of the content, not a file
  for (const line of ['*** Update File: index.html', `*** Update File: ${at('index.html')}`, '*** Add File: new.html', '*** Delete File: about.html', '*** Update File: .best-version/v1/index.html']) {
    assert.equal(patch(line)?.permissionDecision, 'deny', line);
  }
  const several = patch('*** Update File: .best-version/v2/index.html', '@@', '-a', '+b', '*** Update File: index.html', '*** Move to: blog/two.html', '@@', '-a', '+b').permissionDecisionReason;
  assert.match(several, /Edit these files instead:/);
  for (const f of ['index.html', 'blog/two.html']) assert.ok(several.includes(at('.best-version/v2', f)), several);
});

test('choosing the original changes nothing at all', () => {
  ok('choose', 'v1');
  assert.deepEqual(everything(), original);
  assert.deepEqual(fs.readdirSync(at('.best-version')), ['archive']);
  assert.match(prompt('make the hero bolder'), /no saved versions/);
  ok('restore');
});

test('sections of three versions become one page, and only complete plans are carried out', () => {
  swap('.best-version/v2/index.html', '<h1>Hello</h1>', '<h1 class="huge">HELLO</h1>');
  write('.best-version/v2/img/a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>');
  swap('.best-version/v2/css/style.css', '#224466', '#ff0055');
  write('.best-version/v2/css/style.css', `${read('.best-version/v2/css/style.css')}.huge { font-size: 9rem; }\n`);
  ok('new', '--from', 'v1', '--name', 'More');
  swap('.best-version/v3/index.html', '</main>', '<section class="faq"><h2>FAQ</h2></section>\r\n</main>');
  swap('.best-version/v3/about.html', '<h1>Story</h1>', '<h1>Our story</h1>');

  const asked = run('mix', '--picks', '1.1, 2.2');
  assert.equal(asked.code, 1);
  assert.match(asked.out, /Nothing was mixed yet/);
  assert.match(asked.out, /FAQ section is only in v3|Faq section is only in v3/);
  assert.ok(!fs.existsSync(at('.best-version/v4')));

  const out = ok('mix', '--picks', '1.1, 2.2, 1.3, 1.4, 3.5', '--page', 'about=v3', '--page', 'blog/one=v1', '--name', 'Best');
  assert.match(out, /Look: everything gets the colors and fonts of v1, because most sections have them\./);
  assert.match(out, /Files copied along: img\/a-v2\.svg/);
  assert.match(out, /styled in v2 but not here yet: \.huge/);
  const mixed = read('.best-version/v4/index.html');
  assert.match(mixed, /HELLO<\/h1><img src="img\/a-v2\.svg"/);
  assert.ok(mixed.indexOf('data-bv="hero"') < mixed.indexOf('data-bv="menu"') && mixed.indexOf('data-bv="menu"') < mixed.indexOf('data-bv="faq"'));
  assert.match(read('.best-version/v4/about.html'), /Our story/);
  assert.match(read('.best-version/v1/index.html'), /Hello/);

  assert.match(run('check', 'v4').out, /Hero: these have styles in v2 but none here: \.huge/);
  assert.doesNotMatch(run('check', 'v4').out, /still looks/); // the headline is new, so it does not look like v1
  write('.best-version/v4/css/style.css', `${read('.best-version/v4/css/style.css')}.huge { font-size: 6rem; }\n`);
  const checked = ok('check', 'v4');
  assert.match(checked, /nothing is missing or broken\. 2 things to look at before the user sees it:/);
  assert.match(checked, /Hero had this in v2 and does not have it here: \.huge \{ font-size:9rem \}/);
  assert.match(checked, /New pictures: img\/a-v2\.svg\. Look whether they go with the page/);
  assert.match(checked, /at desktop width and at phone width/);
  assert.doesNotMatch(ok('check', 'v4'), /Hero had this in v2/); // the mix is complete, and from now on it may change
});

test('a section that only differs in its styles is brought along, and nothing needless is asked', () => {
  ok('new', '--from', 'v1', '--name', 'Tall');
  swap('.best-version/v5/css/style.css', 'padding: 40px', 'padding: 400px');
  assert.match(ok('pick', '1.1, 5.2, 1.3, 1.4, 1.5'), /FAQ|Faq|no Faq/i);
  ok('mix', '--picks', '1.1, 5.2, 1.3, 1.4', '--leave-out', '3.5', '--page', 'about=v1', '--page', 'blog/one=v1');
  assert.match(run('check', 'v6').out, /Hero still looks as it does in v1, not as in v5/);
  swap('.best-version/v6/css/style.css', 'padding: 40px', 'padding: 400px');
  assert.match(ok('check', 'v6'), /no problems/);
  const asked = ok('pick', '1.1, 5.2, 1.3, 1.4', '--leave-out', '3.5', '--page', 'about=v1', '--page', 'blog/one=v1');
  assert.match(asked, /Look: everything gets the colors and fonts of v1/);
  assert.doesNotMatch(asked, /gives up|Tell the user/); // it is another layout, in the same colors
  write('.best-version/picks.json', '{"hero":"v5","header":"v1"}'); // as the version page saves them
  assert.match(ok('status'), /Picked in the switcher: 5\.2, 1\.1/);
  ok('delete', 'v6');
  ok('delete', 'v5');
  assert.match(ok('status'), /Picked in the switcher: 1\.1$/m);
  assert.match(run('status').out, /v4 {2}Best {3}<- current/);
  assert.equal(run('rename', 'v4').code, 1);
  assert.match(ok('status'), /v4 {2}Best/);
});

test('an edit in the site itself is never overwritten silently', () => {
  write('css/style.css', `${read('css/style.css')}/* mine */\n`);
  const r = run('choose', 'v4');
  assert.equal(r.code, 1);
  assert.match(r.out, /css\/style\.css/);
  assert.match(read('index.html'), /Hello/);
  write('.best-version/v4/css/style.css', `${read('.best-version/v4/css/style.css')}/* mine */\n`);
  ok('choose', 'v4', '--merged', 'css/style.css');
  assert.match(read('index.html'), /HELLO/);
  assert.match(read('css/style.css'), /mine/);
  assert.ok(fs.existsSync(at('img/a-v2.svg')));
  for (const f of ['index.html', 'about.html', 'blog/one.html']) assert.doesNotMatch(read(f), /data-bv/);
});

test('the original can be brought back after choosing another version', () => {
  ok('restore');
  assert.match(ok('status'), /v4 {2}Best {3}<- current/);
  ok('choose', 'v1');
  const now = everything();
  assert.deepEqual(now, original);
});

test('a page that only one version has can be taken along or left out', () => {
  ok('new', '--name', 'With prices');
  write('.best-version/v2/pricing.html', page('', 'Prices', '<section class="prices"><h1>Prices</h1></section>\r\n<section class="faq"><h2>FAQ</h2></section>'));
  swap('.best-version/v2/index.html', 'About</a>', 'About</a> <a href="pricing.html">Prices</a>');
  swap('.best-version/v2/index.html', 'Hello', 'Hi');
  const asked = ok('pick', '1.2');
  assert.match(asked, /Same in every version[^\n]*Footer \(\.4\)/); // the footer is on one more page in v2, and still the same
  assert.match(asked, /"The pricing page is only in v2\. Should the new version have it\?".*"Yes, from v2".*"Leave it out".*"Choose by section"/);

  assert.match(ok('mix', '--picks', '2.1, 2.2, 2.3', '--page', 'pricing=none'), /Page left out: pricing\.html is deleted in v3/);
  assert.ok(!fs.existsSync(at('.best-version/v3/pricing.html')) && fs.existsSync(at('.best-version/v2/pricing.html')));
  const left = run('check', 'v3').out;
  assert.match(left, /1 to fix\s+Broken link: index\.html -> pricing\.html/);

  assert.match(ok('mix', '--picks', '1.1, 1.2, 1.3, 1.4', '--page', 'pricing=v2'), /Pages added: pricing\.html/);
  assert.match(read('.best-version/v4/pricing.html'), /FAQ/);
  assert.match(read('.best-version/v4/index.html'), /Hello/);
  assert.match(ok('check', 'v4'), /no problems/);
});

test('secrets that were made for one version are not lost', () => {
  write('.best-version/v4/.env.local', 'KEY=4');
  fs.rmSync(at('.best-version/v4/.env')); // it was a link to the one of the site
  write('.best-version/v4/.env', 'SECRET=4');
  const out = ok('choose', 'v4');
  assert.match(out, /added {3}\.env\.local/);
  assert.match(out, /kept {4}\.env as it was\. v4 had another one/);
  assert.equal(read('.env.local'), 'KEY=4');
  assert.equal(read('.env'), 'SECRET=1');
  ok('restore');
  assert.equal(read('.best-version/v4/.env'), 'SECRET=4');
  assert.ok(fs.lstatSync(at('.best-version/v2/.env')).isSymbolicLink());
  fs.rmSync(at('.env.local'));
  ok('choose', 'v1');
  assert.deepEqual(everything(), original);
});

test('the plugin itself is not part of a site it lies in', () => {
  fs.cpSync(path.join(scripts, '..'), at('best-version'), { recursive: true });
  ok('new');
  assert.ok(!fs.existsSync(at('.best-version/v2/best-version')));
  assert.doesNotMatch(ok('sections', 'v1'), /shell/);
  fs.rmSync(at('best-version'), { recursive: true });
});

test('commands at the same moment share one switcher', async () => {
  ok('stop');
  const open = () => new Promise((done) => {
    const child = spawn(process.execPath, [path.join(scripts, 'bv.mjs'), 'open'], { cwd: site });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => done(out));
  });
  const [first, ...others] = await Promise.all([open(), open(), open()]);
  assert.match(first, /^http:\/\/localhost:\d+\//);
  for (const other of others) assert.equal(other, first);
  if (process.platform !== 'win32') { // Windows has no ps
    const running = spawnSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes('server.mjs') && l.includes(site));
    assert.equal(running.length, 1);
  }
  ok('choose', 'v1');
});

test('versions stay out of git, also when git is set up later', () => {
  fs.rmSync(at('.git'), { recursive: true });
  git('init', '-q');
  assert.doesNotMatch(git('status', '--short', '-uall'), /tar\.gz/); // only the packed versions are left at this point
  ok('restore');
  assert.doesNotMatch(git('status', '--short', '-uall'), /best-version/);
  ok('choose', 'v1');
});

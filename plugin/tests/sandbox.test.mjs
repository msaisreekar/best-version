// Codex runs commands in a sandbox: no ports, and a protected .git folder. No version may get lost or be made twice there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const bv = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bv.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-sandbox-')));
const site = path.join(base, "Bob's $HOME site"); // a name that a terminal would misread without the right quotes
const at = (...p) => path.join(site, ...p);
const exclude = at('.git/info/exclude');
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CODEX|CLAUDE)/.test(k)));
const run = (command, args, env) => { const r = spawnSync(command, args, { cwd: site, encoding: 'utf8', env: { ...clean, BROWSER: 'none', ...env } }); return { code: r.status, out: r.stdout + r.stderr }; };
const outside = (...args) => run(process.execPath, [bv, ...args], { CODEX_THREAD_ID: 'test' });
const inTerminal = (...args) => run(process.execPath, [bv, ...args], {});
// What the user gets when they type the offered line into a terminal, somewhere else.
const typed = (offer) => { const r = spawnSync(/own terminal: (.+)/.exec(offer)[1], { cwd: base, encoding: 'utf8', shell: true, env: { ...clean, BROWSER: 'none' } }); return { code: r.status, out: r.stdout + r.stderr }; };
// A Mac has a real sandbox at hand. Elsewhere, the variable that Codex sets has to be enough.
const inside = (...args) => {
  const env = { CODEX_THREAD_ID: 'test', CODEX_SANDBOX_NETWORK_DISABLED: '1' };
  return process.platform === 'darwin' ? run('sandbox-exec', ['-p', '(version 1)(allow default)(deny network*)', process.execPath, bv, ...args], env) : run(process.execPath, [bv, ...args], env);
};
const portIn = (out) => /:(\d+)\//.exec(out)?.[1];
const isProtected = process.getuid?.() !== 0; // the system administrator may write everywhere
const versions = () => fs.readdirSync(at('.best-version')).filter((f) => /^v\d+$/.test(f)).join(' ');
// A new connection each time: a page that starts again often gets the same port.
const page = (port) => new Promise((done) => { http.get(`http://127.0.0.1:${port}/__bv/state`, { agent: false }, (res) => { let t = ''; res.on('data', (d) => { t += d; }).on('end', () => done(JSON.parse(t))); }).on('error', () => done(null)); });

before(() => {
  fs.mkdirSync(site);
  fs.writeFileSync(at('index.html'), '<!doctype html>\n<html><body>\n<header>Top</header>\n<section class="hero"><h1>Hi</h1></section>\n<footer>End</footer>\n</body></html>\n');
  spawnSync('git', ['-C', site, 'init', '-q']);
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.writeFileSync(exclude, '');
  fs.chmodSync(exclude, 0o444);
});
after(() => { fs.chmodSync(exclude, 0o644); outside('stop'); fs.rmSync(base, { recursive: true, force: true }); });

let offer;
test('a new version is made once, and the way on is named', () => {
  const { code, out } = inside('new', '--name', 'Bold');
  assert.equal(code, 0, out);
  assert.match(out, /v2 "Bold" is ready/);
  assert.match(out, /v2 is saved, so do not run this command again\. Run "open v2" outside the sandbox \(sandbox_permissions "require_escalated"\)/);
  if (isProtected) assert.match(out, /git does not ignore \.best-version yet/);
  assert.equal(versions(), 'v1 v2');
  offer = out;
});

test('the line for the user opens the page from anywhere', async () => {
  const { code, out } = typed(offer);
  assert.equal(code, 0, out);
  assert.equal((await page(portIn(out))).root, site);
  assert.equal(outside('stop').code, 0);
});

test('the page cannot be opened there, and the message says what to do', () => {
  const { code, out } = inside('open', 'v2');
  assert.equal(code, 1);
  assert.match(out, /Run the same command again outside the sandbox/);
  assert.equal(typed(out).code, 0);
  assert.equal(outside('stop').code, 0);
  assert.match(inside('status').out, /Switcher: not running/);
});

test('outside the sandbox it opens, says Codex, and git ignores the versions', async () => {
  if (isProtected) assert.match(outside('status').out, /git does not ignore/);
  fs.chmodSync(exclude, 0o644);
  const { code, out } = outside('open', 'v2');
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /Note/);
  assert.match(fs.readFileSync(exclude, 'utf8'), /^\.best-version\/$/m);
  assert.equal((await page(portIn(out))).assistant, 'Codex');
});

test('the page names the assistant that was used last, also when the user opens it', async () => {
  const name = async (r) => (await page(portIn(r.out))).assistant;
  assert.equal(await name(inTerminal('open')), 'Codex');
  assert.equal(await name(run(process.execPath, [bv, 'open'], { CLAUDECODE: '1' })), 'Claude');
  assert.equal(await name(inTerminal('open')), 'Claude');
  assert.equal(await name(run(process.execPath, [bv, 'open'], { CLAUDECODE: '1', CODEX_THREAD_ID: 'test' })), 'Codex'); // started from a terminal of Claude Code
});

test('commands that a running page has to hear about wait until they can reach it', async () => {
  const { port } = JSON.parse(fs.readFileSync(at('.best-version/server.json'), 'utf8'));
  assert.match(inside('status').out, /Switcher: out of reach from inside this sandbox/);
  assert.match(inside('new', '--name', 'Third').out, /v3 is saved, so do not run this command again/);
  for (const args of [['rename', 'v2', 'Calm'], ['delete', 'v3'], ['choose', 'v2'], ['stop']]) {
    const { code, out } = inside(...args);
    assert.equal(code, 1, args.join(' '));
    assert.match(out, /Run the same command again outside the sandbox/, args.join(' '));
  }
  assert.equal(versions(), 'v1 v2 v3');
  assert.deepEqual((await page(port)).versions.filter((v) => v.port).map((v) => v.id), ['v1', 'v2']); // v3 follows with the next command outside
  assert.equal(outside('open', 'v3').code, 0);
  assert.deepEqual((await page(port)).versions.map((v) => `${v.id} ${v.name}`), ['v1 Original', 'v2 Bold', 'v3 Third']);
});

test('without a page, a version can be chosen in the sandbox', () => {
  assert.equal(outside('stop').code, 0);
  const { code, out } = inside('choose', 'v3');
  assert.equal(code, 0, out);
  assert.match(out, /v3 "Third" is now the site/);
});

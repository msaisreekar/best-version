// The plugin inside the real Codex, with a stand-in for the model. It runs where the "codex" command is installed, in a
// settings folder of its own, so it neither uses nor changes anybody's Codex.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const plugin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-codex-')));
const site = path.join(base, 'site');
const at = (...p) => path.join(site, ...p);
const env = { PATH: process.env.PATH, LANG: 'en_US.UTF-8', BROWSER: 'none', HOME: base, CODEX_HOME: path.join(base, '.codex') };

const help = process.platform === 'win32' ? '' : spawnSync('codex', ['exec', '--help'], { encoding: 'utf8' }).stdout ?? '';
const skip = !help ? 'Codex is not installed here' : !help.includes('--dangerously-bypass-hook-trust') && 'this Codex is too old for the test';

const run = (command, ...args) => new Promise((done) => {
  const child = spawn(command, args, { cwd: site, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  child.on('close', (code) => done({ code, out }));
});
const bv = (...args) => run(process.execPath, path.join(plugin, 'scripts', 'bv.mjs'), ...args);

// Answers every request with the next prepared step, a patch, and then says "done". Keeps what it was sent.
let steps = [];
let asked = [];
const model = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    if (!req.url.endsWith('/responses')) { res.writeHead(404).end('{}'); return; }
    asked.push(JSON.parse(body));
    const patch = steps.shift();
    const id = `step${asked.length}`;
    const script = `try { text(await tools.apply_patch(${JSON.stringify(patch)})); } catch (e) { text(String(e)); }`;
    const item = patch === undefined ? { type: 'message', role: 'assistant', id, content: [{ type: 'output_text', text: 'done' }] }
      : { type: 'custom_tool_call', id, call_id: id, status: 'completed', ...(/"type":"custom","name":"exec"/.test(body) ? { name: 'exec', input: script } : { name: 'apply_patch', input: patch }) };
    const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [type, data] of [['response.created', { response: { id } }], ['response.output_item.done', { output_index: 0, item }], ['response.completed', { response: { id, usage } }]]) {
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    }
    res.end();
  });
});

// Returns everything that Codex told the model: notes, skills and the results of the steps.
async function codex(prompt, ...patches) {
  steps = patches.map((lines) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n'));
  asked = [];
  const provider = `model_providers.standin={name="standin",base_url="http://127.0.0.1:${model.address().port}/v1",wire_api="responses"}`;
  const { code, out } = await run('codex', 'exec', '--skip-git-repo-check', '--ephemeral', '--dangerously-bypass-hook-trust', '--dangerously-bypass-approvals-and-sandbox', '-c', 'model_provider="standin"', '-c', provider, prompt);
  assert.equal(code, 0, out);
  assert.equal(asked.length, patches.length + 1, out);
  return asked.at(-1).input.flatMap((i) => [i.content, i.output].flat()).map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('\n');
}

before(async () => {
  if (skip) return;
  fs.mkdirSync(at('css'), { recursive: true });
  fs.mkdirSync(env.CODEX_HOME);
  fs.writeFileSync(at('index.html'), '<!doctype html>\n<html><body>\n<section class="hero"><h1>Hi</h1></section>\n</body></html>\n');
  fs.writeFileSync(at('css/style.css'), 'h1 { color: red }\n');
  await new Promise((done) => { model.listen(0, '127.0.0.1', done); });
});
after(async () => {
  if (!skip) await bv('stop');
  model.close();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

test('Codex installs it from this repository, with its four skills', { skip }, async () => {
  for (const args of [['marketplace', 'add', path.join(plugin, '..')], ['add', 'best-version@best-version']]) {
    const { code, out } = await run('codex', 'plugin', ...args);
    assert.equal(code, 0, out);
  }
  const told = await codex('hello');
  for (const name of ['new', 'open', 'mix', 'choose']) assert.ok(told.includes(`best-version:${name}`), name);
  assert.doesNotMatch(told, /Best version plugin:/);
});

test('a design request reaches the model with the note, other requests do not', { skip }, async () => {
  assert.match(await codex('make the hero bolder'), /Best version plugin: .*answer is required before any file is edited/);
  assert.doesNotMatch(await codex('fix the typo in the footer'), /Best version plugin:/);
});

test('edits outside the current version are stopped, with the right place to go', { skip }, async () => {
  const { code, out } = await bv('new', '--name', 'Bold');
  assert.equal(code, 0, out);
  const change = (file) => [`*** Update File: ${file}`, '@@', '-h1 { color: red }', '+h1 { color: blue }'];
  const told = await codex('go on', change('css/style.css'), change('.best-version/v1/css/style.css'), change('.best-version/v2/css/style.css'));
  assert.match(told, /This website has versions, so its own files stay as they are/);
  assert.match(told, /v1 is not the version being worked on/);
  assert.ok(told.includes(at('.best-version/v2/css/style.css')), told);
  assert.deepEqual(['css', '.best-version/v1/css', '.best-version/v2/css'].map((d) => /red|blue/.exec(fs.readFileSync(at(d, 'style.css'), 'utf8'))[0]), ['red', 'red', 'blue']);
});

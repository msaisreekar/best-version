// The plugin is described once for Claude Code and once for Codex. Both have to say the same and point at files that exist.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const plugin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.join(plugin, '..');
const json = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const claude = json(plugin, '.claude-plugin/plugin.json');
const codex = json(plugin, '.codex-plugin/plugin.json');

test('both descriptions of the plugin say the same', () => {
  for (const key of ['name', 'version', 'description', 'homepage', 'repository', 'license', 'keywords']) assert.deepEqual(codex[key], claude[key], key);
  assert.equal(codex.author.name, claude.author.name);
});

test('both catalogues offer it', () => {
  const [a, b] = [json(repo, '.claude-plugin/marketplace.json'), json(repo, '.agents/plugins/marketplace.json')];
  assert.equal(a.name, b.name);
  assert.deepEqual([a.plugins.length, b.plugins.length], [1, 1]);
  assert.equal(a.plugins[0].name, claude.name);
  assert.equal(b.plugins[0].name, claude.name);
  for (const source of [a.plugins[0].source, b.plugins[0].source.path]) assert.equal(path.resolve(repo, source), path.resolve(plugin));
});

test('what Codex shows is there', () => {
  const { interface: look, skills, hooks } = codex;
  for (const file of [skills, hooks, look.composerIcon, look.logo]) {
    assert.match(file, /^\.\//);
    assert.ok(fs.existsSync(path.join(plugin, file)), file);
  }
  assert.ok(look.defaultPrompt.length <= 3 && look.defaultPrompt.every((p) => p.length <= 128));
});

test('both start the same script at the same moments', () => {
  const [a, b] = [json(plugin, 'hooks/hooks.json'), json(plugin, 'hooks/codex.json')];
  assert.deepEqual(Object.keys(b.hooks), Object.keys(a.hooks));
  assert.ok(Object.keys(b).every((k) => ['description', 'hooks'].includes(k))); // Codex refuses the file otherwise
  for (const event of Object.keys(b.hooks)) {
    const [one] = b.hooks[event][0].hooks;
    assert.equal(one.command, 'node "${PLUGIN_ROOT}/scripts/hook.mjs" codex');
    assert.equal(one.args, undefined); // Codex would ignore them and run only "node"
    assert.match(a.hooks[event][0].hooks[0].args[0], /scripts\/hook\.mjs$/);
  }
});

test('every skill works in both', () => {
  const folder = path.join(plugin, 'skills');
  const names = fs.readdirSync(folder);
  assert.deepEqual(names.sort(), ['choose', 'mix', 'new', 'open']);
  for (const name of names) {
    const text = fs.readFileSync(path.join(folder, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(text, new RegExp(`^---\nname: ${name}\n`));
    assert.ok(/^description: (.+)$/m.exec(text)[1].length <= 1024, name); // the limit of Codex
    const script = /In Codex:\n[\s\S]*?full path of the script: it is `([^`]+)`, seen from the folder of this file/.exec(text)?.[1];
    assert.ok(script && fs.existsSync(path.join(folder, name, script)), `${name}: ${script}`);
    assert.match(fs.readFileSync(path.join(folder, name, 'agents/openai.yaml'), 'utf8'), new RegExp(`\\$best-version:${name}\\b`));
  }
});

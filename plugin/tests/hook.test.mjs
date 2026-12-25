import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { soundsLikeDesign } from '../scripts/hook.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'best-version-hook-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'hook.mjs');
const run = (input, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: base, encoding: 'utf8', input });
const note = (cwd, prompt = 'make the hero bolder', ...args) => {
  const r = run(JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd, prompt }), ...args);
  assert.equal(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
};
const folder = (name, files) => {
  for (const [f, text] of Object.entries(files)) { const p = path.join(base, name, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  return path.join(base, name);
};
const html = '<!doctype html><html><body><h1>Hi</h1></body></html>';

test('design wishes are recognised', () => {
  for (const p of ['redesign the hero', 'make the hero bolder', 'I want a new footer', 'try a different style', 'can you make another version of this site', 'make it look more modern',
    'change the colors to something warmer', 'add a testimonials section', 'give me a dark theme', 'the header looks boring, make something better', 'create a new hero with video background',
    'i dont like the design, do it in apple style', 'replace the cards with a carousel', 'restyle everything like stripe', 'use a serif font for headings', 'now build v2 with brutalist look',
    'fix the hero, it looks generic', 'Make the landing page feel premium',
    'improve the visual quality', 'make it better', 'make it more dynamic', 'move the hero text to the left and put a mascot on the right', 'polish this page', 'enhance the landing page', 'the pricing cards are boring, do something better',
    'make it stand out', 'it looks like a template', 'upgrade the homepage', 'rearrange the features section', 'fix the hero, the text should be on the left', 'I don’t like the hero', 'animate the hero', 'make this look nicer',
    'change this page differently and show me in a different version', 'make the cards pop']) assert.equal(soundsLikeDesign(p), true, p);
});

test('everything else is left alone', () => {
  for (const p of ['fix the typo in the footer', 'why is the menu not working on mobile?', 'commit this', 'the contact form throws an error', 'what does this script do', 'run the tests', 'deploy to vercel',
    'fix the broken link in the header', 'rename the function', 'thanks!', 'explain how the header works', 'add a unit test for the pricing component', 'push to github',
    'the phone number is wrong, it should be 555-1234', 'upgrade next to 16', 'improve the performance of the site', 'make the tests better', 'move the script to utils', 'make this function more dynamic', 'refactor the header component',
    'make the page load faster', 'this is plain html', 'make the error message better', 'the answer should be right', 'go ahead']) assert.equal(soundsLikeDesign(p), false, p);
});

test('a long text that was pasted does not hold anybody up', () => {
  const log = 'make the build of every page\n'.repeat(8000);
  const start = performance.now();
  soundsLikeDesign(log);
  assert.equal(soundsLikeDesign(`redesign the hero. This is what I have:\n${log}`), true);
  assert.equal(soundsLikeDesign(`${log}\nredesign the hero like that`), true);
  assert.ok(performance.now() - start < 1000);
});

test('it speaks up in websites only', () => {
  assert.match(note(folder('plain', { 'index.html': html })), /best-version:new/);
  assert.match(note(folder('node-server', { 'package.json': '{"dependencies":{"express":"4"}}', 'public/index.html': html })), /best-version:new/);
  assert.match(note(folder('next', { 'package.json': '{"dependencies":{"next":"16"}}', 'app/page.tsx': 'export default () => <h1>Shop</h1>' })), /best-version:new/);
  assert.equal(note(folder('next-new', { 'package.json': '{"dependencies":{"next":"16"}}', 'app/page.tsx': 'To get started, edit the page.tsx file.' })), ''); // nothing designed yet
  assert.equal(note(folder('templates', { 'index.html': '{% extends "base.html" %}' })), '');
  assert.equal(note(folder('astro', { 'package.json': '{"dependencies":{"astro":"5"}}', 'index.html': html })), '');
  assert.equal(note(folder('code', { 'main.py': 'print(1)', 'reports/index.html': html })), '');
  assert.equal(note(folder('empty', { 'notes.txt': '' })), '');
  assert.equal(note(path.join(base, 'plain'), '/help make a new hero'), '');
});

test('it reminds of the colors and fonts, because a design skill may suggest other ones', () => {
  assert.match(note(path.join(base, 'plain')), /Unless the user asks for other colors or fonts, the site keeps the ones it has, whatever a design skill suggests/);
  const versions = (look, current = 'v2') => folder(`versions-${look}-${current}`, { 'index.html': html, '.best-version/state.json': JSON.stringify({ schema: 1, type: 'static', home: 'index.html', current, sections: {}, versions: [{ id: 'v1', name: 'Original', from: null }, { id: 'v2', name: '', from: 'v1', ...(look ? { look } : {}) }, { id: 'v3', name: '', from: 'v2' }] }) });
  assert.match(note(versions('')), /v2 has the colors and fonts of the site\. Keep them/);
  assert.match(note(versions('new')), /The user asked for other colors and fonts in v2, so it has its own\. Keep them/);
  assert.match(note(versions('new', 'v3')), /The user asked for other colors and fonts in v2, and v3 has them as well\. Keep them/); // it was made from v2
  assert.match(note(versions('same', 'v3')), /v3 has the colors and fonts of the site\. Keep them/);
});

test("a plugin's own pages are not a website", () => {
  const tools = folder('tools', { 'best-version/.claude-plugin/plugin.json': '{"name":"best-version"}', 'best-version/web/shell.html': html });
  for (const cwd of [tools, path.join(tools, 'best-version'), path.join(tools, 'best-version', 'web')]) assert.equal(note(cwd), '', cwd);
  folder('tools', { 'site/index.html': html }); // the real site next to it is found
  assert.match(note(tools), /tools[\\/]site already has/);
  assert.match(note(folder('plugin-with-site', { '.claude-plugin/plugin.json': '{"name":"other"}', 'site/index.html': html })), /plugin-with-site[\\/]site already has/);
});

test('in Codex the note says that the answer is required', () => {
  const site = folder('codex', { 'index.html': html });
  assert.match(note(site, undefined, 'codex'), /answer is required before any file is edited.*one plain-text question/);
  assert.doesNotMatch(note(site), /plain-text/); // Claude Code has a tool for questions
  for (const call of ['$best-version:new a bolder hero', '[$best-version:new](/some/where/SKILL.md) a bolder hero']) assert.equal(note(site, call, 'codex'), '', call);
  assert.match(note(site, 'a new hero for $20 or less', 'codex'), /best-version:new/);
});

test('a problem in the hook never stops anything', () => {
  for (const input of ['', 'not json', '{}', '{"hook_event_name":"PreToolUse"}', '{"hook_event_name":"PreToolUse","tool_input":null}', '{"hook_event_name":"PreToolUse","tool_name":"apply_patch","tool_input":{"command":7}}', '{"hook_event_name":"UserPromptSubmit","cwd":"/nowhere/at/all","prompt":"new hero"}']) {
    const r = run(input);
    assert.equal(r.status, 0, input);
    assert.equal(r.stdout, '', input);
  }
});

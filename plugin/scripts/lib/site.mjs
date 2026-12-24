// Finds the website in a project, and decides which of its files belong to a version.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { strip } from './marks.mjs';
import { DIR, readJson, readState } from './state.mjs';

// One list for both copying and choosing, so files that tools generate inside a copy can never reach the real site.
const NEVER = new Set(['.git', 'node_modules', DIR, '.DS_Store', '.vercel', '.netlify', '.claude', 'CLAUDE.md', 'CLAUDE.local.md', '.codex', '.agents', 'AGENTS.md']);
const NEVER_NEXT = new Set(['.next', '.turbo', 'next-env.d.ts']);
const BUILD_OUTPUT = new Set(['out', 'build', 'dist', 'coverage']); // Next.js only, top level only
const OTHER_TOOLS = {
  astro: 'Astro', nuxt: 'Nuxt', gatsby: 'Gatsby', '@sveltejs/kit': 'SvelteKit', '@angular/core': 'Angular', 'react-scripts': 'Create React App',
  '@remix-run/dev': 'Remix', '@react-router/dev': 'React Router', '@11ty/eleventy': 'Eleventy', '@docusaurus/core': 'Docusaurus',
  vitepress: 'VitePress', expo: 'Expo', parcel: 'Parcel', vite: 'Vite',
};
const MARKED = /\.(html?|jsx?|tsx?|mjs|vue|svelte|astro|mdx?)$/i;
const isEnv = (name) => /^\.env(\.|$)/.test(name);
export const isPrivate = (name) => NEVER.has(name) || isEnv(name); // belongs to the project, not to a version
const exists = (p) => fs.existsSync(p);
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// A plugin can bring pages of its own, as this one does for the version bar. They are not the user's website.
const plugin = (dir) => readJson(path.join(dir, '.claude-plugin', 'plugin.json')) ?? readJson(path.join(dir, '.codex-plugin', 'plugin.json'));
const isThisPlugin = (dir) => plugin(dir)?.name === 'best-version';

// ---------- finding the site ----------

function* upwards(dir) {
  for (let d = dir; ; d = path.dirname(d)) { yield d; if (d === path.dirname(d)) return; }
}

// Folders that hold all kinds of things. A site placed directly in one cannot be copied without copying the rest.
const isGeneral = (dir) => dir === path.dirname(dir) || dir === os.homedir() || ['/tmp', '/private/tmp', os.tmpdir()].includes(dir)
  || (path.dirname(dir) === os.homedir() && ['Desktop', 'Documents', 'Downloads'].includes(path.basename(dir)));

function describe(dir) {
  const pkg = readJson(path.join(dir, 'package.json'));
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const at = { root: dir, general: isGeneral(dir) };
  if (deps.next && ['app', 'src/app', 'pages', 'src/pages'].some((d) => exists(path.join(dir, d)))) return { ...at, type: 'next', home: '/' };
  const other = Object.keys(OTHER_TOOLS).find((name) => deps[name]);
  if (other) return { ...at, type: 'other', tool: OTHER_TOOLS[other] };
  let pages = [];
  try { pages = fs.readdirSync(dir).filter((f) => /^[^.].*\.html?$/i.test(f)).sort(); } catch { return null; }
  if (!pages.length) return null;
  const first = pages.includes('index.html') ? 'index.html' : pages[0];
  if (first !== 'index.html' && [...upwards(dir)].slice(0, 4).some(plugin)) return null;
  if (/<\?php|<%|\{%|\{\{\s*(url_for|static|asset|csrf|include|extends)\b/.test(readText(path.join(dir, first)))) return { ...at, type: 'other', tool: 'page templates that a server fills in' };
  return { ...at, type: 'static', home: first === 'index.html' ? '/' : `/${encodeURIComponent(first)}`, sure: first === 'index.html' || pages.length === 1 };
}

function below(dir, depth, found = [], budget = { left: 200 }) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || NEVER.has(e.name) || BUILD_OUTPUT.has(e.name) || --budget.left < 0) continue;
    const p = path.join(dir, e.name);
    const site = readState(p) ? withState(p) : describe(p);
    if (site) found.push(site);
    else if (depth > 1 && !plugin(p)) below(p, depth - 1, found, budget);
  }
  return found;
}

function withState(root) {
  const state = readState(root);
  return { root, type: state.type, home: state.home, state };
}

// Returns one site, or { choices } when a folder holds several, or null.
export function findSite(start) {
  const from = path.resolve(start);
  for (const d of upwards(from)) if (exists(path.join(d, DIR, 'state.json'))) return withState(d);
  let steps = 0;
  for (const d of upwards(from)) {
    const site = describe(d);
    if (site && (d === from || !site.general)) return site;
    if (exists(path.join(d, '.git')) || isGeneral(d) || ++steps > 3) break;
  }
  if (isGeneral(from)) return null;
  const found = below(from, 2);
  return found.length > 1 ? { choices: found } : found[0] ?? null;
}

// The page a brand new Next.js project starts with. Nobody designed it, so there is nothing worth keeping as v1.
export function isStarterPage(site) {
  if (site.type !== 'next') return false;
  for (const d of ['app', 'src/app', 'pages', 'src/pages']) {
    for (const f of ['page.tsx', 'page.jsx', 'page.js', 'index.tsx', 'index.jsx', 'index.js']) {
      try { return /utm_source=create-next-app|Get started by editing|To get started, edit/.test(fs.readFileSync(path.join(site.root, d, f), 'utf8')); } catch { /* next */ }
    }
  }
  return false;
}

// ---------- files ----------

const skipped = (rel, name, type) => isPrivate(name) || /\.tsbuildinfo$/.test(name)
  || (type === 'next' && (NEVER_NEXT.has(name) || BUILD_OUTPUT.has(rel)));

export function listFiles(dir, type) {
  const files = [];
  const folderLinks = [];
  const visit = (at) => {
    for (const e of fs.readdirSync(path.join(dir, at), { withFileTypes: true })) {
      const rel = at ? `${at}/${e.name}` : e.name;
      if (skipped(rel, e.name, type)) continue;
      let kind = e;
      if (e.isSymbolicLink()) {
        try { kind = fs.statSync(path.join(dir, rel)); } catch { continue; }
        if (kind.isDirectory()) { folderLinks.push(rel); continue; }
      }
      if (kind.isDirectory()) { if (!isThisPlugin(path.join(dir, rel))) visit(rel); } // it may lie in the site's folder
      else if (kind.isFile()) files.push(rel);
    }
  };
  visit('');
  return { files, folderLinks };
}

export function checkSize(dir, type) {
  const { files } = listFiles(dir, type);
  const bytes = files.reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
  return { count: files.length, bytes, tooBig: files.length > 20_000 || bytes > 2 ** 31 };
}

// Copies next to the final place first, so a copy that was interrupted is never mistaken for a finished one.
export function copySite(from, to, root, type) {
  const tmp = `${to}.copying`;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const rel of listFiles(from, type).files) {
    const dst = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(from, rel), dst, fs.constants.COPYFILE_FICLONE); // no extra disk space where the system allows it
    fs.chmodSync(dst, fs.statSync(dst).mode | 0o200);
  }
  // A version that installed packages of its own passes them on.
  const own = path.join(from, 'node_modules');
  if (from !== root && exists(own)) copyFolder(own, path.join(tmp, 'node_modules'));
  fs.renameSync(tmp, to);
  linkExtras(from, to, root, type);
}

// What a version shares with the site instead of copying it: linked folders, secrets and, normally, the packages.
export function linkExtras(from, to, root, type) {
  for (const rel of listFiles(from, type).folderLinks) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
    const target = fs.realpathSync(path.join(from, rel));
    const within = path.relative(fs.realpathSync(from), target);
    linkOrCopy(within.startsWith('..') || path.isAbsolute(within) ? target : path.relative(path.dirname(path.join(to, rel)), path.join(to, within)), path.join(to, rel));
  }
  for (const name of fs.readdirSync(root)) if (isEnv(name)) linkOrCopy(path.join(root, name), path.join(to, name));
  // Next.js finds the site's packages from inside a copy, unless its settings name the site folder as the limit.
  if (type === 'next' && !exists(path.join(to, 'node_modules')) && exists(path.join(root, 'node_modules')) && pinsRoot(root)) copyFolder(path.join(root, 'node_modules'), path.join(to, 'node_modules'));
}

// Settings files with secrets that a version does not share with the site, because they were made or changed for it.
export function ownSecrets(dir, root) {
  const content = (d, name) => { try { return fs.readFileSync(path.join(d, name), 'latin1'); } catch { return null; } };
  return fs.readdirSync(dir).filter((name) => isEnv(name) && content(dir, name) !== null && content(dir, name) !== content(root, name));
}

const nextConfigs = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'];
const pinsRoot = (root) => nextConfigs.some((f) => /turbopack[\s\S]{0,400}\broot\s*[:,}]|outputFileTracingRoot/.test(readText(path.join(root, f))));

function linkOrCopy(target, at) {
  try { fs.symlinkSync(target, at); } catch (e) {
    if (e.code !== 'EEXIST') fs.cpSync(path.resolve(path.dirname(at), target), at, { recursive: true });
  }
}

function copyFolder(from, to) {
  const args = { darwin: ['-cR'], linux: ['-a', '--reflink=auto'] }[process.platform];
  if (args && spawnSync('cp', [...args, from, to]).status === 0) return;
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

// File content the way the real site would have it: without the section marks, and otherwise byte for byte the same.
export function cleanContent(file) {
  const raw = fs.readFileSync(file);
  if (!MARKED.test(file)) return raw;
  const text = raw.toString('latin1'); // keeps every byte, whatever the encoding
  const clean = strip(text);
  return clean === text ? raw : Buffer.from(clean, 'latin1');
}

export const hash = (content) => crypto.createHash('sha1').update(content).digest('hex');

export function hashSite(dir, type) {
  return Object.fromEntries(listFiles(dir, type).files.map((rel) => [rel, hash(cleanContent(path.join(dir, rel)))]));
}

// ---------- pages ----------

const LANGUAGE = /^\[+(\.\.\.)?(locale|lang|lng|language)\]+$/i; // app/[locale]/about is still the about page
const pageName = (s) => s.replace(/[^\w./-]+/g, '-').replace(/^[-/]+|[-/]+$/g, '');

const addressOf = (parts) => new RegExp(`^${parts.map((p) => (p.startsWith('[...') ? '/.+' : p.startsWith('[') ? '/[^/]+' : `/${p.replace(/[.*+?^${}()|\\]/g, '\\$&')}`)).join('')}/?$`);

export function listPages(dir, site) {
  const { files } = listFiles(dir, site.type);
  if (site.type === 'static') {
    const homeFile = site.home === '/' ? 'index.html' : decodeURIComponent(site.home.slice(1));
    return files.filter((f) => /\.html?$/i.test(f)).map((file) => {
      const url = '/' + file.split('/').map(encodeURIComponent).join('/').replace(/(^|\/)index\.html$/, '$1');
      return { file, path: url, page: file === homeFile ? '' : pageName(file.replace(/(\/index)?\.html?$/i, '')) };
    }).sort((a, b) => (a.page > b.page ? 1 : -1));
  }
  const pages = [];
  for (const file of files) {
    const m = /^(?:src\/)?(app|pages)\/(.*?)([^/]+)\.(tsx|jsx|ts|js|mdx|md)$/.exec(file);
    if (!m) continue;
    let parts;
    if (m[1] === 'app') {
      if (m[3] !== 'page') continue;
      parts = m[2].split('/').filter(Boolean);
      if (parts.some((p) => p.startsWith('@') || p.startsWith('_') || /^\(\.+\)/.test(p))) continue;
      parts = parts.filter((p) => !/^\(.*\)$/.test(p) && !LANGUAGE.test(p));
    } else {
      if (m[3].startsWith('_') || m[2].startsWith('api/')) continue;
      parts = [...m[2].split('/').filter(Boolean), ...(m[3] === 'index' ? [] : [m[3]])];
    }
    const fixed = parts.filter((p) => !p.startsWith('[[')); // [[...slug]] may be left out
    const open = fixed.some((p) => p.startsWith('[')); // needs a value, such as a blog post's name
    pages.push({ file, path: open ? null : '/' + fixed.join('/'), ...(open && { pattern: addressOf(fixed) }), page: pageName(parts.join('/').replace(/[[\]]/g, '')) });
  }
  return pages.sort((a, b) => (a.page > b.page ? 1 : -1));
}

// ---------- git ----------

// Keeps the copies out of git without touching any of the user's files. An ignore file inside the folder would be
// simpler, but Tailwind reads those too and would then produce no styles for the copies. Returns false when it is not
// allowed to: the sandbox of Codex protects the .git folder.
export function hideFromGit(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8' });
  if (r.status !== 0) return true;
  const file = path.resolve(root, r.stdout.trim());
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* not there yet */ }
  if (text.split('\n').includes(`${DIR}/`)) return true;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${DIR}/\n`);
  } catch (e) {
    if (['EPERM', 'EACCES', 'EROFS'].includes(e.code)) return false;
    throw e;
  }
  return true;
}

// Paths that climb out of the site folder point somewhere else from inside a copy, which sits two folders deeper.
export function outsideImports(root) {
  return ['tsconfig.json', 'jsconfig.json', ...nextConfigs].filter((f) => /["'`]\.\.\//.test(readText(path.join(root, f))));
}

export const isMarkedType = (file) => MARKED.test(file);

// Next.js: finds everything a section needs, by following its imports and the pictures it names.
import fs from 'node:fs';
import path from 'node:path';
import { elementAt } from './marks.mjs';
import { readJson, within } from './state.mjs';

const ENDINGS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.css', '.scss', '.sass', '.json', '.mdx'];
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// Short names for folders, such as "@/": read as text, because these files often hold comments.
function shortcuts(dir) {
  const text = read(path.join(dir, 'tsconfig.json')) || read(path.join(dir, 'jsconfig.json'));
  const base = path.join(dir, /"baseUrl"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? '.');
  const block = /"paths"\s*:\s*\{([\s\S]*?)\}/.exec(text)?.[1] ?? '';
  return [...block.matchAll(/"([^"]+)"\s*:\s*\[\s*"([^"]+)"/g)].map(([, from, to]) => ({ from: from.replace(/\*$/, ''), whole: !from.endsWith('*'), to: path.join(base, to.replace(/\*$/, '')) }));
}

function resolve(dir, file, name, short) {
  const s = short.find((x) => (x.whole ? name === x.from : name.startsWith(x.from)));
  const at = name.startsWith('.') ? path.join(dir, path.dirname(file), name) : s ? path.join(s.to, name.slice(s.from.length)) : null;
  if (!at) return null;
  const found = [at, ...ENDINGS.map((e) => at + e), ...ENDINGS.map((e) => path.join(at, `index${e}`))].find(isFile);
  return found && !within(dir, found).startsWith('..') ? within(dir, found) : null;
}

const IMPORT = /\bimport\s+(?:([\w$*\s{},]+?)\s+from\s*)?(["'])([^"'\n]+)\2|\bexport\s+[\w$*\s{},]+?\s+from\s*(["'])([^"'\n]+)\4|\b(?:import|require)\s*\(\s*(["'])([^"'\n]+)\6|@import\s+(["'])([^"'\n]+)\8/g;
const PUBLIC = /["'`(=](\/[^\s"'`()?#]+\.(?:png|jpe?g|webp|avif|gif|svg|ico|mp4|webm|mp3|ogg|wav|woff2?|ttf|otf|pdf|json|riv|glb))/gi;

// place: { file, index, alone }. Returns the files of this version and the packages that the section uses.
export function needsOf(dir, place, holdsMore) {
  const short = shortcuts(dir);
  const files = new Set();
  const packages = new Set();
  const visit = (file, only) => {
    if (files.has(file)) return;
    files.add(file);
    const text = read(path.join(dir, file));
    if (!/\.(tsx?|jsx?|mjs|mdx|css|scss|sass)$/.test(file)) return;
    for (const m of text.matchAll(IMPORT)) {
      // On a page with several sections, only the imports that this one uses count.
      const names = (m[1] ?? '').match(/[\w$]+/g)?.filter((n) => n !== 'type' && n !== 'as') ?? [];
      if (only !== undefined && !names.some((n) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(only))) continue;
      const name = m[3] ?? m[5] ?? m[7] ?? m[9];
      const target = resolve(dir, file, name, short);
      if (target) visit(target);
      else if (!name.startsWith('.') && !/^(node:|next(\/|$)|react(-dom)?(\/|$)|server-only$|client-only$)/.test(name)) packages.add(name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/'));
    }
    for (const m of (only ?? text).matchAll(PUBLIC)) if (isFile(path.join(dir, 'public', m[1]))) files.add(path.posix.join('public', m[1]));
  };
  const text = read(path.join(dir, place.file));
  const shared = holdsMore || !place.alone;
  visit(place.file, shared ? elementAt(text, place.index) : undefined);
  if (shared) files.delete(place.file); // the section is only a part of this file
  return { files: [...files], packages: [...packages] };
}

// What the copy of a file from another version is called. Next.js only treats *.module.css as the styles of one component,
// so that ending has to stay: hero-v2.module.css.
export const copyName = (file, id) => file.replace(/((?:\.module)?\.\w+)$/, `-${id}$1`);

// The same list, sorted by what has to happen with each file in the other version.
export function compareNeeds(needs, from, to) {
  const same = (f) => { try { return fs.readFileSync(path.join(from, f)).equals(fs.readFileSync(path.join(to, f))); } catch { return false; } };
  const pkg = readJson(path.join(to, 'package.json'), {});
  const has = { ...pkg.dependencies, ...pkg.devDependencies };
  const files = needs.files.filter((f) => !same(f));
  return { missing: files.filter((f) => !isFile(path.join(to, f))), differs: files.filter((f) => isFile(path.join(to, f))), packages: needs.packages.filter((p) => !has[p]) };
}

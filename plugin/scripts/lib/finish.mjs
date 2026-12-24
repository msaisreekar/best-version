// Making a version the real site, packing the others away, and bringing them back.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { findMarks } from './marks.mjs';
import { cleanContent, hash, hashSite, isMarkedType, linkExtras, listFiles, ownSecrets } from './site.mjs';
import { home, readJson, updateState, versionDir, writeJson } from './state.mjs';

const baselineFile = (root) => path.join(home(root), 'baseline.json');
const KEEP = new Set(['archive', 'settings.json']); // what stays in the folder after a choice

/*
  Compares three states of every file: the site when versions began, the site now, and the version.
  Only what the version really changed is applied. A file that changed on both sides is a conflict, never a guess.
*/
export function compareWithSite(root, state, id, merged) {
  const then = readJson(baselineFile(root));
  if (!then) throw new Error('baseline.json is missing, so it is not possible to tell what a version changed.');
  const now = hashSite(root, state.type);
  const version = hashSite(versionDir(root, id), state.type);
  const plan = { write: [], remove: [], conflicts: [], isNew: new Set(), secrets: [] };
  for (const f of [...new Set([...Object.keys(then), ...Object.keys(version)])].sort()) {
    if (version[f] === then[f] || version[f] === now[f]) continue;
    if (now[f] !== then[f] && !merged.has(f)) plan.conflicts.push(f);
    else if (version[f] === undefined) plan.remove.push(f);
    else { plan.write.push(f); if (now[f] === undefined) plan.isNew.add(f); }
  }
  for (const f of ownSecrets(versionDir(root, id), root)) {
    if (fs.existsSync(path.join(root, f))) plan.secrets.push(f); // the site keeps its own
    else { plan.write.push(f); plan.isNew.add(f); }
  }
  return plan;
}

function copyInto(from, to, files) {
  for (const f of files) {
    if (!fs.existsSync(path.join(from, f))) continue;
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
}

// Run inside the folder with short names only: some versions of tar take the C: of a Windows path for another computer.
function tar(at, args) {
  const r = spawnSync('tar', args, { cwd: at, encoding: 'utf8', maxBuffer: 2 ** 28 });
  if (r.status !== 0) throw new Error(`Packing the versions failed, so the site was left as it is.\n${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

function pack(root, state) {
  const at = home(root);
  const inside = (dir) => (fs.existsSync(path.join(at, dir)) ? listFiles(path.join(at, dir), state.type).files.map((f) => `${dir}/${f}`) : []);
  const secrets = ({ id }) => ownSecrets(path.join(at, id), root).map((f) => `${id}/${f}`);
  const files = ['state.json', 'baseline.json', ...state.versions.flatMap((v) => [...inside(v.id), ...secrets(v)]), ...inside('site-before'), ...inside('deleted')];
  fs.mkdirSync(path.join(at, 'archive'), { recursive: true });
  fs.writeFileSync(path.join(at, 'archive', '.gitignore'), '*\n'); // for a project that gets git only later
  // Local time down to the millisecond, so that the names sort in the order the choices were made.
  const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 23).replace('T', '-').replace(/:/g, '').replace('.', '-');
  const file = `archive/${stamp}.tar.gz`;
  fs.writeFileSync(path.join(at, 'files.txt'), `${files.join('\0')}\0`);
  tar(at, ['-czf', file, '--null', '-T', 'files.txt']);
  const packed = tar(at, ['-tzf', file]).split('\n').filter(Boolean).length;
  if (packed < files.length) throw new Error(`Packing the versions failed (${packed} of ${files.length} files), so the site was left as it is.`);
  return path.join(at, file);
}

export function putLive(root, state, id, plan) {
  const at = home(root);
  const from = versionDir(root, id);
  const before = path.join(at, 'site-before');
  const touched = [...plan.write, ...plan.remove];
  fs.rmSync(before, { recursive: true, force: true });
  copyInto(root, before, touched);
  updateState(root, (s) => { s.chosen = id; });
  const archive = pack(root, state);
  try {
    for (const f of plan.write) {
      const to = path.join(root, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, cleanContent(path.join(from, f)));
      if (plan.isNew.has(f)) fs.chmodSync(to, fs.statSync(path.join(from, f)).mode);
    }
    for (const f of plan.remove) {
      fs.rmSync(path.join(root, f), { force: true });
      for (let d = path.dirname(path.join(root, f)); d !== root && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
    }
    for (const f of plan.write) if (hash(fs.readFileSync(path.join(root, f))) !== hash(cleanContent(path.join(from, f)))) throw new Error(`${f} was not written completely.`);
  } catch (e) {
    for (const f of plan.isNew) fs.rmSync(path.join(root, f), { force: true });
    copyInto(before, root, touched);
    throw new Error(`The site was put back as it was, because of this problem: ${e.message}`);
  }
  for (const name of fs.readdirSync(at)) if (!KEEP.has(name)) fs.rmSync(path.join(at, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const marksLeft = listFiles(root, state.type).files.filter((f) => isMarkedType(f) && findMarks(fs.readFileSync(path.join(root, f), 'latin1')).length);
  return { archive, marksLeft, packages: touched.some((f) => /(^|\/)package\.json$/.test(f)) };
}

export function bringBack(root, name) {
  const at = home(root);
  const dir = path.join(at, 'archive');
  const packs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.tar.gz')).sort() : [];
  const file = name ? packs.find((p) => p.startsWith(path.basename(name))) : packs.at(-1);
  if (!file) return null;
  const tmp = path.join(at, 'unpacking');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp);
  tar(at, ['-xzf', `archive/${file}`, '-C', 'unpacking']);
  const state = readJson(path.join(tmp, 'state.json'));
  // The chosen version is what the site was made from, so it is the new starting point for "what did a version change".
  writeJson(path.join(tmp, 'baseline.json'), hashSite(path.join(tmp, state.chosen), state.type));
  const needInstall = [];
  for (const { id } of state.versions) {
    fs.rmSync(path.join(at, id), { recursive: true, force: true });
    fs.renameSync(path.join(tmp, id), path.join(at, id));
    linkExtras(root, path.join(at, id), root, state.type);
    const packages = (d) => { try { return fs.readFileSync(path.join(d, 'package.json'), 'utf8'); } catch { return ''; } };
    if (packages(path.join(at, id)) !== packages(root)) needInstall.push(id);
  }
  fs.renameSync(path.join(tmp, 'baseline.json'), baselineFile(root));
  writeJson(path.join(at, 'state.json'), { ...state, current: state.chosen, chosen: undefined, unlocked: false });
  fs.rmSync(tmp, { recursive: true, force: true });
  return { needInstall };
}

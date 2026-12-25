// What the plugin remembers about a site: its versions, which one is being worked on, and the section numbers.
import fs from 'node:fs';
import path from 'node:path';

export const DIR = '.best-version';
export const home = (root) => path.join(root, DIR);
export const versionDir = (root, id) => path.join(root, DIR, id);
export const within = (dir, file) => path.relative(dir, file).split(path.sep).join('/'); // the same on Windows
const file = (root) => path.join(root, DIR, 'state.json');

export function readJson(p, fallback = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

export function writeJson(p, value) {
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

export const readState = (root) => readJson(file(root));

// The command line tool and the switcher can both write. The lock keeps one from undoing the other.
export function updateState(root, change) {
  const lock = path.join(home(root), '.lock');
  for (let tries = 0; ; tries++) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (tries > 200) fs.rmSync(lock, { recursive: true, force: true }); // left behind by a crash
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    const state = readState(root);
    const result = change(state);
    writeJson(file(root), state);
    return result ?? state;
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function createState(root, state) {
  fs.mkdirSync(home(root), { recursive: true });
  writeJson(file(root), state);
  return state;
}

// "about/hero" is the hero on the about page. "header" has no page: it is on the home page or shared by all pages.
export function splitMark(mark) {
  const at = mark.lastIndexOf('/');
  return at < 0 ? { page: '', slot: mark } : { page: mark.slice(0, at), slot: mark.slice(at + 1) };
}
export const joinMark = (page, slot) => (page ? `${page}/${slot}` : slot);

// Gives every new section on a page the next unused number. A number is never changed or reused, so 2.3 always
// means the same section. Numbers of shared sections are skipped, so no page shows the same number twice.
export function registerMarks(state, marks) {
  const parts = marks.map(splitMark);
  let added = 0;
  for (const wantShared of [true, false]) {
    for (const { page, slot } of parts) {
      if (!page !== wantShared) continue;
      const numbers = (state.sections[page] ??= {});
      if (numbers[slot]) continue;
      const taken = new Set(Object.values(numbers));
      if (page) for (const p of parts) if (!p.page) taken.add(state.sections['']?.[p.slot]);
      let n = Math.max(0, ...Object.values(numbers)) + 1;
      while (taken.has(n)) n++;
      numbers[slot] = n;
      added++;
    }
  }
  return added;
}

export const title = (slot) => {
  const words = slot.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
export const label = (page, version, number) => `${page ? page + ' ' : ''}${version.replace(/^v/, '')}.${number}`;

// The version where colors and fonts other than those of the site began, if this one has them: itself, the one it was made
// from, and so on. Null if it has those of the site. look: 'new' if the user asked for other ones here, 'same' if they wanted
// those of the site back, or the version that has the same ones.
export function ownLook(state, id) {
  const find = (x) => state.versions.find((v) => v.id === x);
  for (let v = find(id); v && v.look !== 'same'; v = find(v.look ?? v.from)) if (v.look === 'new') return v.id;
  return null;
}

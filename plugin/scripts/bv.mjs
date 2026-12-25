#!/usr/bin/env node
// The one command behind every skill: saves versions, shows them, mixes their sections and puts the chosen one live.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NO_MARK, NOT_OPENED, check, combineStatic, inWords, loadsOnly, styleGaps } from './lib/combine.mjs';
import { NoPage, assistant, ensureServer, findServer, reachServer, stopServer } from './lib/client.mjs';
import { sameLook } from './lib/compare.mjs';
import { bringBack, compareWithSite, putLive } from './lib/finish.mjs';
import { compareNeeds, copyName, needsOf } from './lib/imports.mjs';
import { inWords as paintInWords, foreign, lookChanges, lookLines, lookOf, mixPalette, sameOnceRecolored } from './lib/look.mjs';
import { baseOf, byUse, decide, questionsFor, readPicks } from './lib/plan.mjs';
import { markLines } from './lib/marks.mjs';
import { newPaint, review } from './lib/review.mjs';
import { addLooks, holdsMore, markStatic, marksInOrder, notShown, numberSections, scan } from './lib/scan.mjs';
import { checkSize, copySite, findSite, hashSite, hideFromGit, listFiles, listPages, outsideImports } from './lib/site.mjs';
import { DIR, createState, home, label, ownLook, readJson, readState, splitMark, title, updateState, versionDir, within, writeJson } from './lib/state.mjs';

const HELP = `Best version

  status                          what exists and where to work
  new [--from v1] [--name text]   save a copy to work in, and make it the current one
      [--new-look]                only if the user asked for other colors or fonts, or a completely different site
      [--marks "hero=file:line"]  Next.js: name the sections first
  open [v2] [--mix] [--browser]   start the switcher and print its address
  sections [v2]                   every section with its number and source line
  use v2 | use all                change which version may be edited
  pick "1.2, 2.3"                 what these numbers settle, and what still has to be asked
  mix --picks "1.2, 2.3, ..." [--page about=v2|none] [--leave-out "3.4"] [--rest v1] [--name text]
      [--style v2|keep]           only if the user asked for it: the colors and fonts of v2, or every section in its own
  check [v4]                      is anything missing, broken, doubled, or in other colors than the site?
  look v2 new|same                v2 has colors and fonts of its own, because the user asked for them, or those of the site
  choose v3 [--merged "a, b"]     make a version the real site, pack the others away
      [--anyway]                  also if the check finds problems
  restore                         bring the packed versions back
  rename v2 "text" | delete v2 | stop | ask on|off

  --dir folder                    the site's folder, when it is not the current one`;

class Stop extends Error {} // something to explain, not a crash

// ---------- inside a sandbox ----------

// Codex runs commands in a sandbox that opens no ports and protects the .git folder, unless the user allows more.
const outside = () => `outside the sandbox${assistant() === 'Codex' ? ' (sandbox_permissions "require_escalated")' : ''}`;
// For when the assistant may not leave the sandbox: the user can always run it.
const quote = (text) => (/^[\w./:=@+-]+$/.test(text) ? text : process.platform === 'win32' ? `"${text}"` : `'${text.replaceAll("'", "'\\''")}'`);
const handOver = (args, root) => `If you may not do that, give the user this command for their own terminal: ${['node', fileURLToPath(import.meta.url), ...args, ...(root ? ['--dir', root] : [])].map(quote).join(' ')}`;
let inGit = false;
const hide = (root) => { if (!hideFromGit(root)) inGit = true; };

const say = (...lines) => console.log(lines.flat(Infinity).filter((l) => l !== null && l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n'));

// ---------- reading the command ----------

const FLAGS = new Set(['mix', 'browser', 'as-is', 'new-look', 'anyway', 'help']);
const VALUES = new Set(['dir', 'from', 'name', 'marks', 'picks', 'page', 'leave-out', 'rest', 'style', 'merged']);
const words = [];
const opt = {};
function readArgs(argv) {
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!m) { words.push(argv[i]); continue; }
    if (FLAGS.has(m[1])) { opt[m[1]] = true; continue; }
    if (!VALUES.has(m[1])) throw new Stop(`Unknown option --${m[1]}.\n\n${HELP}`);
    const value = m[2] ?? argv[++i];
    if (value === undefined) throw new Stop(`--${m[1]} needs a value.`);
    if (m[1] === 'page') (opt.page ??= []).push(value); else opt[m[1]] = value;
  }
}

const list = (s) => (s ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
function asId(s) {
  const m = /^v?(\d+)$/i.exec(String(s ?? '').trim());
  if (!m) throw new Stop(`"${s ?? ''}" is not a version. Write v1, v2 and so on.`);
  return `v${Number(m[1])}`;
}
function existing(state, s) {
  const id = asId(s);
  if (!state.versions.some((v) => v.id === id)) throw new Stop(`There is no ${id}. Versions: ${state.versions.map((v) => v.id).join(', ')}.`);
  return id;
}

function openSite({ fresh = false } = {}) {
  const site = findSite(path.resolve(opt.dir ?? process.cwd()));
  if (!site) throw new Stop('No website found here. This works in a folder with an index.html, or in a Next.js project. Use --dir to point at the site.');
  if (site.choices) throw new Stop(`There are several websites here. Run the command again with --dir and one of these:\n${site.choices.map((c) => `  ${c.root}`).join('\n')}`);
  if (site.type === 'other') throw new Stop(`This site is built with ${site.tool}. Best version works with plain HTML sites and Next.js for now, so nothing was changed.`);
  if (!site.state && !fresh) throw new Stop(`${site.root} has no versions yet. "new" makes the first one.`);
  if (!site.state && site.general) throw new Stop(`The website lies directly in ${site.root}, next to unrelated files. Move it into a folder of its own first, so that a copy of it is only the website.`);
  const root = fs.realpathSync(site.root);
  if (site.state) {
    hide(root); // git may have been set up since
    const who = assistant(); // the version page names the one that was used last
    if (who && site.state.assistant !== who) site.state = updateState(root, (s) => Object.assign(s, { assistant: who }));
  }
  return { ...site, root };
}

const nameOf = (state, id) => { const v = state.versions.find((x) => x.id === id); return v?.name ? `${id} "${v.name}"` : id; };
const numberOf = (state, mark) => { const { page, slot } = splitMark(mark); return state.sections[page]?.[slot]; };
const labelOf = (state, id, mark) => label(splitMark(mark).page, id, numberOf(state, mark));
const nameOfMark = (mark) => { const { page, slot } = splitMark(mark); return page ? `${title(slot)} (${page} page)` : title(slot); };
const link = (port, hash = '') => `http://localhost:${port}/${hash && `#${hash}`}`;

// For after a version was made. It is saved, so a page that cannot start is worth a note and not a failure: doing the
// same command again would make another version.
async function showPage(root, id) {
  const next = `open${id ? ` ${id}` : ''}`;
  try { return link((await ensureServer(root)).port, id); } catch (e) {
    if (!(e instanceof NoPage)) throw e;
    const why = e.blocked ? 'out of reach from inside this sandbox' : 'it did not start';
    return `${why}. ${id ? `${id} is saved` : 'The versions are saved'}, so do not run this command again. Run "${next}" ${e.blocked ? `${outside()} instead. ${handOver([...next.split(' '), '--browser'], root)}` : `instead.\n${e.message}`}`;
  }
}
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// ---------- versions ----------

const pageTable = (pages) => pages.map((p) => `  ${(p.page || 'home').padEnd(22)} ${p.file}`);

// Lines that start a header, section, footer and so on, to save reading every file.
function likelySections(site, dir) {
  const found = [];
  for (const f of listFiles(dir, site.type).files.filter((x) => /\.[tj]sx$/.test(x)).sort()) {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/^[^'"`]*?(?<![\w$])<(header|nav|section|article|aside|footer)(?=[\s>]|$)/.test(line) && !/data-bv=/.test(line)) found.push(`  ${f}:${i + 1}  ${short(line.trim(), 80)}`);
    });
  }
  return found.slice(0, 60);
}

const howToMark = (site, dir, again) => {
  const likely = likelySections(site, dir);
  const layouts = listFiles(dir, 'next').files.filter((f) => /^(src\/)?app\/(.*\/)?layout\.\w+$|^(src\/)?pages\/_app\.\w+$/.test(f));
  return [
    `Read the pages in ${dir} and list every section (header, hero, features, footer and so on) as name=file:line. The line is where its outermost HTML element starts.`,
    '- The name says what the section is: hero. A section that several pages share, such as the header, has one name everywhere.',
    '- Sections of any page but the home page start with that page\'s name from this list: about/hero.',
    '- If a section is a component of its own, open its file and use the element it returns.',
    '- If a section is a general component with something inside, such as <Container>, use its line on the page.',
    '- No section inside another one.',
    'Pages:', ...pageTable(listPages(dir, site)),
    ...(layouts.length ? [`Shared layout: ${layouts.join(', ')}`] : []),
    ...(likely.length ? ['', 'Lines that may start a section. Check them against the pages: some may be inside another section or not used, and some sections may be missing here.', ...likely] : []),
    '', 'Then run this, with your list. It writes the marks (data-bv) into the files for you:',
    `  ${again} --marks "header=components/header.tsx:5, hero=components/hero.tsx:8, about/hero=app/about/page.tsx:4"`,
  ];
};

function writeMarks(site, dir, text) {
  const pages = new Set(listPages(dir, site).map((p) => p.page));
  const files = new Map();
  const problems = [];
  for (const entry of list(text)) {
    const m = /^([\w.-]+(?:\/[\w.-]+)*)\s*=\s*(.+?):(\d+)$/.exec(entry);
    if (!m) { problems.push(`"${entry}" is not name=file:line`); continue; }
    const [, name, where, line] = m;
    const { page } = splitMark(name);
    const file = within(dir, path.resolve(dir, where));
    if (!pages.has(page)) problems.push(`${name}: there is no page called ${page}. Pages: ${[...pages].map((p) => p || 'home (no name in front)').join(', ')}`);
    else if (file.startsWith('..') || !fs.existsSync(path.join(dir, file))) problems.push(`${name}: there is no ${where}`);
    else files.set(file, [...(files.get(file) ?? []), { name, line: Number(line) }]);
  }
  const done = [...files].map(([file, wanted]) => {
    const result = markLines(fs.readFileSync(path.join(dir, file), 'utf8'), wanted);
    problems.push(...result.problems.map((p) => `${file}: ${p}`));
    return [file, result.text];
  });
  if (problems.length) throw new Stop(`No marks were written, because of this:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  for (const [file, result] of done) fs.writeFileSync(path.join(dir, file), result);
}

function begin(site) {
  const { root, type } = site;
  const size = checkSize(root, type);
  if (size.tooBig) throw new Stop(`${root} holds ${size.count} files (${Math.round(size.bytes / 2 ** 20)} MB). That is too much to copy for every version. If the website is only one part of it, use --dir with the website's own folder.`);
  const dir = versionDir(root, 'v1');
  if (fs.existsSync(dir)) throw new Stop(`${home(root)} holds version folders, but the file that lists them (state.json) is missing. Move that folder away if it is not needed, then try again.`);
  fs.mkdirSync(home(root), { recursive: true });
  hide(root);
  copySite(root, dir, root, type);
  writeJson(path.join(home(root), 'baseline.json'), hashSite(root, type));
  createState(root, {
    schema: 1, assistant: assistant() ?? 'Claude', type, home: site.home, current: 'v1', unlocked: false, last: 1, numbered: false, sections: {},
    versions: [{ id: 'v1', name: 'Original', from: null }],
  });
}

function fork(root, type, from, entry) {
  const id = updateState(root, (s) => `v${++s.last}`);
  copySite(versionDir(root, from), versionDir(root, id), root, type);
  updateState(root, (s) => {
    s.versions.push({ id, from, ...entry });
    Object.assign(s, { current: id, unlocked: false });
  });
  return id;
}

async function load(root, state, ids) {
  if (state.type === 'static') for (const id of ids) markStatic(root, state, id);
  const { ports } = state.type === 'next' ? await ensureServer(root) : {};
  const versions = [];
  for (const id of ids) versions.push(await scan(root, state, id, ports));
  if (numberSections(structuredClone(state), versions)) updateState(root, (s) => { numberSections(s, versions); });
  return versions;
}
const allIds = (state) => state.versions.map((v) => v.id);

function sectionLines(state, version, limit = Infinity) {
  const marks = marksInOrder(version);
  const wide = Math.max(4, ...marks.map((m) => labelOf(state, version.id, m).length));
  const lines = marks.map((mark) => {
    const [place, ...all] = version.places.get(mark) ?? [];
    const more = [...new Set(all.map((p) => p.file))].filter((f) => f !== place.file);
    return `  ${labelOf(state, version.id, mark).padEnd(wide)}  ${title(splitMark(mark).slot).padEnd(18)} ${place ? `${place.file}:${place.line}` : ''}${more.length ? `, also in ${short(more.join(', '), 90)}` : ''}`;
  });
  return lines.length > limit ? [...lines.slice(0, limit), `  … and ${lines.length - limit} more ("sections ${version.id}" lists all)`] : lines;
}

function notMarked(version) {
  return version.pages.flatMap((p) => p.unmarked.map((u) => `  ${(p.page || 'home').padEnd(12)} ${u.tag}  "${u.text}"`));
}

// Does this version have colors and fonts of its own, other than the version it was made from?
async function hasOwnLook(root, state, id) {
  const { look, from } = state.versions.find((v) => v.id === id);
  if (id === 'v1' || look === 'new' || state.type !== 'static') return id !== 'v1' && look === 'new';
  const versions = await load(root, state, allIds(state).filter((x) => [id, look, from, 'v1'].includes(x)));
  return lookOf(readState(root), new Map(versions.map((v) => [v.id, v])), id) === id;
}

// The question where a new version starts, for when the last one looks completely different from the site.
function askWhereToStart(state, from, again) {
  const all = { versions: state.versions.map((v) => (v.id === from ? { ...v, look: 'new' } : v)) }; // also if only its stylesheet says so
  const last = all.versions.filter((v) => !ownLook(all, v.id)).at(-1)?.id ?? 'v1';
  const about = (id) => ({ label: id, description: `${state.versions.find((v) => v.id === id).name || `Made from ${state.versions.find((v) => v.id === id).from}`}: ${id === from ? 'colors and fonts of its own' : 'the colors and fonts of the site'}` });
  const question = { question: `${nameOf(state, from)} has other colors and fonts than the site. Which version should the new one start from?`, header: 'Start from', multiSelect: false, options: [...new Set([last, from, 'v1'])].map(about) };
  process.exitCode = 1;
  return say(
    `No version was made yet. ${assistant() === 'Codex' ? 'Only the user can decide this. Ask in plain text and end your turn there:' : 'Only the user can decide this. Ask with AskUserQuestion:'}`,
    JSON.stringify(question), `Then run it again with the answer: ${again} --from v1 (or the version they name)`,
  );
}

async function newVersion() {
  const site = openSite({ fresh: true });
  const { root, type } = site;
  if (!site.state) begin(site);
  let state = readState(root);
  const from = opt.from ? existing(state, opt.from) : state.current;
  const again = `new${opt['new-look'] ? ' --new-look' : ''}${opt.from ? ` --from ${from}` : ''}${opt.name ? ` --name "${opt.name}"` : ''}`;
  if (!opt.from && !opt['new-look'] && await hasOwnLook(root, state, from)) return askWhereToStart(state, from, again);
  const dir = versionDir(root, from);
  const first = !state.numbered;
  if (opt.marks) writeMarks(site, dir, opt.marks);
  if (type === 'next' && first) {
    const warnings = outsideImports(root).map((f) => `Note: ${f} uses paths outside the site folder (../). They do not work from inside a copy, so pages that need them may fail.`);
    if (!listFiles(dir, type).files.some((f) => /\.(t|j)sx?$/.test(f) && fs.readFileSync(path.join(dir, f), 'utf8').includes('data-bv='))) {
      return say('v1 is saved: a full copy of the site as it is now. The site itself is untouched.', 'Before v2 can be made, the sections of v1 need names. They become the section numbers.', '', howToMark(site, dir, again), ...warnings);
    }
  }
  if (type === 'next' && first) state = updateState(root, (s) => { s.sections = {}; return s; }); // count again until every section has its name
  const [version] = await load(root, state, [from]);
  const missing = notMarked(version);
  const unseen = notShown(version);
  if (type === 'next' && (unseen.length || missing.length) && !opt['as-is']) {
    return say(
      ...(unseen.length ? [
        `These names are in the files of ${from}, but do not show up on the finished page:`,
        unseen.map((m) => `  ${m.padEnd(20)} ${version.places.get(m).map((p) => `${p.file}:${p.line}`).join(', ')}`),
        'Usually that line is a component that does not pass extra props on to its element. Name each HTML element directly inside it instead, all with this same name.', '',
      ] : []),
      ...(missing.length ? [`These parts of ${from} have no name yet:`, missing, ''] : []),
      ...(opt.marks ? [`Run it again with only what is missing: ${again} --marks "name=file:line, ..."`] : howToMark(site, dir, again)),
      'If something listed here is not a section, or only appears under a condition, add --as-is to go on without it.',
    );
  }
  if (first) updateState(root, (s) => { s.numbered = true; });
  const id = fork(root, type, from, { name: short((opt.name ?? '').trim(), 40), ...(opt['new-look'] ? { look: 'new' } : {}) });
  const page = await showPage(root, id);
  state = readState(root);
  const copy = { ...version, id, dir: versionDir(root, id) };
  const own = ownLook(state, id);
  const unread = version.pages.filter((p) => p.problem);
  return say(
    `${nameOf(state, id)} is ready: a copy of ${nameOf(state, from)}.`,
    `Work in:   ${copy.dir}`,
    `Untouched: the site itself${from === 'v1' ? ' and v1' : `, v1 and ${from}`}. Edits there are blocked until the user has chosen.`,
    `Switcher:  ${page}`,
    '', opt['new-look']
      ? `A new look, as the user asked for: change these colors and fonts on every page and in every section, not only where it shows first.`
      : `The colors and fonts of ${own ? `${own}, which the user asked for` : 'the site'}. Keep them, and change only what the user asked for: the layout, the components, the motion. ${id} has to look like the same site${own ? ` as ${own}. Only if the user wants the colors of the site back, run: look ${id} same, and change them on every page` : ''}.`,
    lookLines(state, version),
    '', `Sections of ${id}. Keep the data-bv marks when you edit. A section you replace keeps its mark, a new kind of section gets a new one.`,
    sectionLines(state, copy, 40),
    '', `When you are done, run: check ${id}`,
    ...(unread.length ? ['', 'Pages that could not be checked for marks:', ...unread.map((p) => `  ${p.page || 'home'} ${p.problem}`)] : []),
  );
}

const whoseLook = (state, id) => { const own = ownLook(state, id); return own ? ` (colors and fonts of ${own === id ? 'its own' : own})` : ''; };

async function status() {
  const site = openSite({ fresh: true });
  const { root, state } = site;
  const kind = site.type === 'next' ? 'Next.js' : 'plain HTML';
  if (!state) return say(`Site: ${root} (${kind})`, 'No versions yet. "new" saves the site as v1 and makes v2 to work in.');
  const { server, cutOff } = await findServer(root);
  const picked = Object.entries(readJson(path.join(home(root), 'picks.json'), {})).filter(([mark]) => numberOf(state, mark));
  return say(
    `Site: ${root} (${kind})`,
    ...state.versions.map((v) => `  ${v.id}  ${v.name || `made from ${v.from}`}${whoseLook(state, v.id)}${v.id === state.current ? '   <- current' : ''}`),
    state.unlocked ? 'Editing: every version is unlocked' : `Editing: ${versionDir(root, state.current)}`,
    `Switcher: ${server ? link(server.port) : cutOff ? `out of reach from inside this sandbox. Run "open" ${outside()}` : 'not running ("open" starts it)'}`,
    picked.length ? `Picked in the switcher: ${picked.map(([mark, id]) => labelOf(state, id, mark)).join(', ')}` : null,
  );
}

async function sections() {
  const { root, state } = openSite();
  const versions = await load(root, state, words[0] ? [existing(state, words[0])] : allIds(state));
  const now = readState(root);
  for (const v of versions) {
    say(nameOf(now, v.id), sectionLines(now, v));
    const missing = notMarked(v);
    if (missing.length) say('  No mark yet, so no number:', missing);
  }
}

function use() {
  const { root, state } = openSite();
  if (words[0] === 'all') {
    updateState(root, (s) => { s.unlocked = true; });
    return say('Every version can be edited now, and the site itself too. "use v2" (or another one) locks the others again.');
  }
  const id = existing(state, words[0]);
  updateState(root, (s) => Object.assign(s, { current: id, unlocked: false }) && undefined);
  return say(`${nameOf(state, id)} is the current version. Work in: ${versionDir(root, id)}`);
}

async function open() {
  const { root, state } = openSite();
  const id = words[0] ? existing(state, words[0]) : null;
  if (opt.mix) await load(root, state, allIds(state));
  const { port } = await ensureServer(root);
  const url = link(port, opt.mix ? 'mix' : id ?? '');
  if (opt.browser && process.env.BROWSER !== 'none') {
    const [cmd, ...args] = { darwin: ['open'], win32: ['cmd', '/c', 'start', ''] }[process.platform] ?? ['xdg-open'];
    spawn(cmd, [...args, url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  }
  say(url);
}

async function stop() {
  const { root } = openSite();
  say((await stopServer(root)) ? 'The switcher is stopped. The versions are still there.' : 'The switcher was not running.');
}

// ---------- mixing ----------

function readGiven(state) {
  const pages = Object.keys(state.sections);
  const wholePages = {};
  for (const entry of (opt.page ?? []).flatMap(list)) {
    const m = /^(.*?)\s*[=:]\s*(v?\d+|none)$/i.exec(entry);
    if (!m) throw new Stop(`--page needs a page and a version, like --page about=v2, or --page about=none to leave the page out. Got "${entry}".`);
    wholePages[m[1] === 'home' ? '' : m[1]] = /^none$/i.test(m[2]) ? null : asId(m[2]);
  }
  const text = [opt.picks, words[0]].filter(Boolean).join(', ');
  return { picks: readPicks(text, pages), leaveOut: readPicks(opt['leave-out'] ?? '', pages), pages: wholePages, rest: opt.rest ? asId(opt.rest) : null };
}

async function makePlan(root) {
  let state = readState(root);
  if (state.versions.length < 2) throw new Stop('There is only one version, so there is nothing to mix yet. "new" makes a second one.');
  const versions = await load(root, state, allIds(state));
  state = readState(root);
  for (const v of versions) addLooks(state, v);
  const given = readGiven(state);
  const plan = decide(state, versions, given);
  const byId = new Map(versions.map((v) => [v.id, v]));
  const used = byUse(plan.decided);
  const style = opt.style?.trim().toLowerCase();
  const base = style && style !== 'keep' ? existing(state, style) : baseOf(plan, new Map(versions.map((v) => [v.id, lookOf(state, byId, v.id)])));
  const home = byId.get(base);
  const { owner, palette } = style === 'keep' ? {} : mixPalette(state, byId, home, Object.fromEntries(plan.decided), Boolean(style));
  const picked = [...plan.decided].filter(([, id]) => id && id !== base);
  const again = palette ? picked.filter(([mark, id]) => home.has.has(mark) && sameOnceRecolored(byId.get(id), home, mark, palette)).map(([mark]) => mark) : [];
  // The colors and fonts that a section has to give up when it moves to this version
  const strange = new Map(palette ? picked.filter(([mark]) => !again.includes(mark)).map(([mark, id]) => [mark, foreign(byId.get(id), mark, palette, home)]).filter(([, list]) => list.length) : []);
  return { state, versions, byId, given, plan, used, base, style, owner, palette, again, strange };
}

// Whose colors and fonts the mix gets, and what that means for the sections of other versions.
function lookOfMix({ state, byId, plan, used, base, style, owner, again, strange }) {
  if (used.every((id) => id === base)) return [];
  if (style === 'keep') return ['Look: every section keeps its own colors and fonts, because the user asked for that.'];
  const back = again.map((mark) => `${labelOf(state, plan.decided.get(mark), mark)} differs from ${labelOf(state, base, mark)} only in its colors or fonts, so with those of ${base} it is ${labelOf(state, base, mark)} again`);
  return [
    `Look: everything gets the colors and fonts of ${owner.id}, ${style ? 'because the user asked for that' : 'because most sections have them'}.`,
    ...[...strange].map(([mark, list]) => `  ${labelOf(state, plan.decided.get(mark), mark)} ${nameOfMark(mark)} keeps its layout and gives up ${paintInWords(byId.get(plan.decided.get(mark)), list)}`),
    ...(back.length ? [`  Tell the user: ${back.join('. ')}.`] : []),
  ];
}

function planLines(made) {
  const { state, versions, given, plan } = made;
  const lines = [];
  const kept = [...plan.decided].filter(([, id]) => id);
  const out = [...plan.pagesOut.map((p) => `the whole ${p} page`), ...[...plan.decided].filter(([mark, id]) => !id && !plan.instead.has(mark) && !plan.pagesOut.includes(splitMark(mark).page)).map(([mark]) => nameOfMark(mark))];
  if (kept.length) lines.push('Settled:', ...kept.map(([mark, id]) => `  ${labelOf(state, id, mark).padEnd(12)} ${nameOfMark(mark)} from ${id}`));
  if (out.length) lines.push(`Left out: ${out.join(', ')}`);
  for (const [mark, next] of plan.instead) lines.push(`${nameOfMark(next)} from ${plan.decided.get(next)} takes the place of ${nameOfMark(mark)}, because a page has one of them.`);
  if (plan.same.length) lines.push(`Same in every version, so no choice needed (tell the user): ${plan.same.map((m) => `${nameOfMark(m)} (.${numberOf(state, m)})`).join(', ')}`);
  if (plan.problems.length) lines.push('Problems:', ...plan.problems.map((p) => `  ${p}`));
  const missing = versions.flatMap((v) => (notMarked(v).length ? [`  ${v.id}:`, ...notMarked(v)] : []));
  if (missing.length) lines.push('Parts without a mark, which cannot be picked. Add data-bv="name" to them first:', ...missing);
  const { first, asked, byPage, bySection } = questionsFor(plan, versions, given.picks);
  if (!asked.length) return [...lines, ...(plan.problems.length ? [] : lookOfMix(made)), 'Nothing left to ask.'];
  lines.push('', assistant() === 'Codex'
    ? 'Only the user can decide these, so nothing can be mixed before they have answered. Ask for all of them in one plain-text message that names each section with its possible answers, and end your turn there:'
    : 'Only the user can decide these. Ask with AskUserQuestion, at most 4 questions per call:');
  if (first) lines.push(JSON.stringify(first), 'If they want to choose one by one:');
  lines.push(...asked.map((q) => JSON.stringify(q)));
  if (byPage.length) lines.push('Only if they want to decide page by page:', ...byPage.map((q) => JSON.stringify(q)));
  if (bySection.length) lines.push('Only if they want to decide a page section by section:', ...bySection.map((q) => JSON.stringify(q)));
  lines.push('', 'Then: mix --picks "every settled number" plus, as answered, --page about=v2 (or about=none for a page that is left out), --leave-out "3.4", and --rest v1 only if the user said so.');
  return lines;
}

async function pick() {
  const { root } = openSite();
  say(planLines(await makePlan(root)));
}

// Next.js: what the section or page at these places needs besides its own markup. Files that are not there yet, and
// pictures, are copied here. Code that exists with other content has to come under another name, or the section would lose
// its layout. With `recolor`, it takes on the colors and fonts of the site.
function bringAlong(from, places, dir, id, here, recolor) {
  const needs = places.map((p) => needsOf(from.dir, p, !p.whole && holdsMore(from, p.file)));
  const { missing, differs, packages } = compareNeeds({ files: [...new Set(needs.flatMap((n) => n.files))], packages: [...new Set(needs.flatMap((n) => n.packages))] }, from.dir, dir);
  const copy = (file, as = file) => { fs.mkdirSync(path.dirname(path.join(dir, as)), { recursive: true }); fs.copyFileSync(path.join(from.dir, file), path.join(dir, as)); return as; };
  const url = (file) => file.replace(/^public/, '');
  const pictures = differs.filter((f) => f.startsWith('public/'));
  const code = differs.filter((f) => !f.startsWith('public/') && !here.some((p) => p.file === f));
  return [
    missing.length ? `copied along: ${missing.map((f) => copy(f)).join(', ')}` : null,
    ...pictures.map((f) => `copied along: ${url(copy(f, copyName(f, from.id)))}. Use it instead of ${url(f)}, which is another picture here`),
    ...code.map((f) => `it uses ${f}, which is different here: copy that one as ${copyName(f, from.id)} and import it from there${recolor ? '. Then give the copy the colors and fonts of the site' : ''}`),
    packages.length ? `it needs these packages, install them in the folder of ${id}: ${packages.join(' ')}` : null,
  ].filter(Boolean);
}

// A page with what belongs to it alone: in the app folder of Next.js also its layout, loading screen and so on.
function pageFiles(version, file) {
  const folder = path.posix.dirname(file);
  const own = /(^|\/)app\/.*page\.\w+$/.test(file) && !version.pages.some((p) => p.file !== file && p.file.startsWith(`${folder}/`));
  return own ? version.files.filter((f) => path.posix.dirname(f) === folder) : [file];
}

async function mix() {
  const { root } = openSite();
  const made = await makePlan(root);
  const { state, byId, plan, base, style, palette, again, strange } = made;
  if (plan.open.length || plan.problems.length || !plan.decided.size) {
    say('Nothing was mixed yet.', '', planLines(made));
    process.exitCode = 1;
    return;
  }
  const look = lookOfMix(made);
  for (const mark of again) plan.decided.set(mark, base);
  if (again.length && !plan.pagesOut.length && [...plan.decided].every(([mark, from]) => from === base || (from ? sameLook(byId.get(base), byId.get(from), mark) : !byId.get(base).has.has(mark)))) {
    say(`Nothing was mixed, because the result would be ${base} again.`, '', look, 'If they do want those colors, ask for which part. "--style v2" gives the whole page the ones of v2, and "--style keep" leaves every section its own.');
    process.exitCode = 1;
    return;
  }
  const settled = Object.fromEntries(plan.decided);
  const id = fork(root, state.type, base, { name: short((opt.name ?? `Mix of ${made.used.join(', ')}`).trim(), 40), mix: settled, style: style === 'keep' ? 'keep' : base, ...(style ? { asked: true } : {}) });
  fs.rmSync(path.join(home(root), 'picks.json'), { force: true });
  const dir = versionDir(root, id);
  const lines = [`${nameOf(readState(root), id)} is made, starting as a copy of ${base}. All earlier versions are unchanged.`, `Work in: ${dir}`, ''];
  // What looks the same in the version this one starts from is there already.
  const isThere = (mark, from) => Boolean(from) && from !== base && sameLook(byId.get(base), byId.get(from), mark);
  const wanted = new Map([...plan.decided].filter(([mark, from]) => !isThere(mark, from)));
  const others = [...wanted].filter(([, from]) => from !== base);
  const already = [...plan.decided].filter(([mark, from]) => isThere(mark, from));
  if (already.length) lines.push(`Already the same in ${base}: ${already.map(([mark, from]) => `${labelOf(state, from, mark)} ${nameOfMark(mark)}`).join(', ')}`, '');
  for (const p of byId.get(base).pages.filter((x) => plan.pagesOut.includes(x.page))) {
    const files = pageFiles(byId.get(base), p.file);
    for (const f of files) fs.rmSync(path.join(dir, f), { force: true });
    lines.push(`Page left out: ${files.join(', ')} ${files.length > 1 ? 'are' : 'is'} deleted in ${id}. Links to it have to go too.`, '');
  }
  const page = await showPage(root, id);
  let target;
  if (state.type === 'static') {
    const log = combineStatic(byId, base, dir, wanted, plan.pagesOut, plan.instead);
    target = await scan(root, readState(root), id);
    const byMark = new Map();
    for (const m of log.moved) byMark.set(m.mark, [...(byMark.get(m.mark) ?? []), m]);
    if (byMark.size) lines.push('These sections were moved in for you, markup only:');
    for (const [mark, moves] of byMark) {
      const how = moves[0].how === 'replaced' ? 'replaced' : moves[0].how === 'instead' ? `in the place of ${nameOfMark(moves[0].of)},` : moves[0].after ? `new, after ${nameOfMark(moves[0].after)}` : moves[0].before ? `new, before ${nameOfMark(moves[0].before)}` : 'new, at the end: check its place';
      const lent = moves.filter((m) => m.lentBy);
      lines.push(`  ${labelOf(state, moves[0].from, mark).padEnd(12)} ${nameOfMark(mark)}: ${how} in ${moves.map((m) => m.file).join(', ')}`);
      if (lent.length) lines.push(`               ${moves[0].from} has no ${lent.map((m) => m.file).join(', ')}, so there it is the one of ${lent[0].lentBy}: check which menu item is highlighted`);
    }
    if (log.removed.length) lines.push(`Taken out: ${[...new Set(log.removed.map((r) => nameOfMark(r.mark)))].join(', ')}`);
    if (log.addedPages.length) lines.push(`Pages added: ${log.addedPages.join(', ')}`);
    if (log.copied.size) lines.push(`Files copied along: ${[...log.copied].join(', ')}`);
  } else {
    // A page that this version does not have yet comes as a whole, with its own layout and whatever else it needs.
    const added = new Map(); // page -> the version it is from
    for (const [mark, from] of others) {
      const { page } = splitMark(mark);
      const file = from && !added.has(page) && !byId.get(base).pages.some((p) => p.page === page) && byId.get(from).pages.find((p) => p.page === page)?.file;
      if (!file) continue;
      added.set(page, from);
      lines.push(`Page added from ${from}: ${file}`, ...bringAlong(byId.get(from), pageFiles(byId.get(from), file).map((f) => ({ file: f, index: 0, alone: true, whole: true })), dir, id, [], [...strange.keys()].some((m) => splitMark(m).page === page)).map((l) => `               ${l}`), '');
    }
    target = await scan(root, readState(root), id, (await ensureServer(root)).ports);
    const todo = others.filter(([mark, from]) => { const { page } = splitMark(mark); return !plan.pagesOut.includes(page) && !(from && added.get(page) === from); });
    if (todo.length) lines.push('Put these sections in, from the version they belong to:');
    for (const [mark, from] of todo) {
      const there = target.places.get(mark) ?? [];
      const here = there.map((p) => `${p.file}:${p.line}`).join(', ');
      if (!from) { if (here && !plan.instead.has(mark)) lines.push(`  take out     ${nameOfMark(mark)}: ${here}`); continue; }
      const old = [...plan.instead].filter(([, next]) => next === mark).flatMap(([gone]) => (target.places.get(gone) ?? []).map((p) => `${p.file}:${p.line} (${nameOfMark(gone)})`)).join(', ');
      const order = marksInOrder(byId.get(from));
      const before = order.slice(0, order.indexOf(mark)).reverse().find((m) => target.has.has(m));
      lines.push(`  ${labelOf(state, from, mark).padEnd(12)} ${nameOfMark(mark)}: from ${(byId.get(from).places.get(mark) ?? []).map((p) => `${path.posix.join(DIR, from, p.file)}:${p.line}`).join(', ')}`);
      lines.push(`               ${here || old ? `replaces ${here || old}` : `new here${before ? `, goes after ${nameOfMark(before)}` : ', goes first'}`}`);
      lines.push(...bringAlong(byId.get(from), byId.get(from).places.get(mark) ?? [], dir, id, there, strange.has(mark)).map((l) => `               ${l}`));
    }
  }
  const moved = others.filter(([, from]) => from);
  if (moved.length) {
    lines.push('', look, style === 'keep' ? null : ['What to use:', ...lookLines(state, byId.get(base), palette)], `Bring along for each section${strange.size ? ', but only its layout, shape, sizes and motion where it gives up colors or fonts' : ''}:`);
    const before = lines.length;
    for (const [mark, from] of moved) {
      const { missing, differs, needs, other } = styleGaps(state, byId.get(from), target, mark, strange.has(mark));
      if (missing.length) lines.push(`  ${nameOfMark(mark)}: styled in ${from} but not here yet: ${inWords(missing)}`);
      if (differs.length) lines.push(`  ${nameOfMark(mark)}: styled differently in ${from} and here: ${inWords(differs)}`);
      if (needs.length) lines.push(`  ${nameOfMark(mark)}: defined in ${from} but not here: ${needs.join(', ')}`);
      if (other.length) lines.push(`  ${nameOfMark(mark)}: something else in ${from} and here: ${other.map((x) => (x[0] === '-' ? `${x} (${byId.get(from).defines.get(x).join(' or ')} there, ${target.defines.get(x).join(' or ')} here)` : x)).join(', ')}. Set it for this section only`);
    }
    if (lines.length === before) lines.push('  nothing, their styles are here already');
    for (const from of new Set(moved.map(([, f]) => f))) {
      const loads = loadsOnly(byId.get(from), target);
      if (loads.length) lines.push(`  ${from} loads files that ${id} does not: ${loads.join(', ')}`);
    }
  }
  say(lines, '', `Finish the work above, then run: check ${id}`, `Switcher: ${page}`);
}

// Reads a version with everything it was made from, up to the original, and checks it.
async function examine(root, state, id) {
  const ids = [id];
  for (const at of ids) { // grows on the way
    const { from, look: shared, mix: parts } = state.versions.find((v) => v.id === at);
    for (const x of [from, shared, ...(at === id ? Object.values(parts ?? {}) : []), 'v1']) if (x && !ids.includes(x) && state.versions.some((v) => v.id === x)) ids.push(x);
  }
  const [version, ...sources] = await load(root, state, ids);
  const now = readState(root);
  const entry = now.versions.find((v) => v.id === id);
  return { now, entry, version, sources, problems: check(now, version, sources, entry, nameOfMark) };
}

async function checkVersion() {
  const { root, state } = openSite();
  const id = words[0] ? existing(state, words[0]) : state.current;
  const { now, entry, version, sources, problems } = await examine(root, state, id);
  const [parent, site] = [entry.from, 'v1'].map((x) => sources.find((s) => s.id === x));
  let changed = parent && entry.look !== 'new' ? lookChanges(now, entry.look === 'same' ? site : parent, version) : [];
  if (changed.length && parent !== site && !lookChanges(now, site, version).length) { // the layout of another look, in the colors of the site
    updateState(root, (s) => { s.versions.find((v) => v.id === id).look = 'same'; });
    [entry.look, changed] = ['same', []];
  }
  if (changed.length) problems.push(`The colors or fonts of the whole site changed: ${changed.join('; ')}. Put them back. Only if the user asked for other ones, run: look ${id} new${ownLook(now, id) ? `. If they asked for those of the site, run: look ${id} same` : ''}`);
  const notes = review(now, version, sources, entry, nameOfMark);
  const added = parent && !entry.mix ? marksInOrder(version).filter((m) => !parent.has.has(m)) : [];
  if (!problems.length && entry.mix && !entry.checked) updateState(root, (s) => { s.versions.find((v) => v.id === id).checked = true; });
  if (problems.length) process.exitCode = 1;
  say(
    `${nameOf(state, id)}: ${problems.length ? `${problems.length} to fix` : notes.length ? `nothing is missing or broken. ${notes.length === 1 ? 'One thing' : `${notes.length} things`} to look at before the user sees it:` : 'no problems found.'}`, problems.map((p) => `  ${p}`),
    problems.length && notes.length ? 'Also look at this before the user sees it:' : null, notes.map((n) => `  ${n}`),
    added.length ? `Numbers of the new sections: ${added.map((m) => `${labelOf(now, id, m)} ${nameOfMark(m)}`).join(', ')}` : null,
    problems.length || !parent ? null : 'Then open every page that changed and look at it from top to bottom, at desktop width and at phone width (about 390 px).',
  );
}

async function look() {
  const { root, state } = openSite();
  const id = existing(state, words[0]);
  if (id === 'v1') throw new Stop('v1 is the original, so its colors and fonts are those of the site.');
  if (!['new', 'same'].includes(words[1])) throw new Stop(`Write "look ${id} new" or "look ${id} same".`);
  updateState(root, (s) => { s.versions.find((v) => v.id === id).look = words[1]; });
  if (await reachServer(root)) await ensureServer(root);
  say(words[1] === 'new'
    ? `${nameOf(state, id)} now has colors and fonts of its own. They have to be on every page and in every section. A section picked from it for a mix takes on those of the other sections.`
    : `${nameOf(state, id)} is meant to have the colors and fonts of the site again, on every page. "check ${id}" says what is still different.`);
}

// ---------- choosing ----------

async function choose() {
  const { root, state } = openSite();
  const id = existing(state, words[0]);
  let unchecked = null;
  let paint = [];
  if (id !== 'v1') {
    let problems = [];
    try {
      const found = await examine(root, state, id);
      problems = found.problems;
      paint = newPaint(found.now, found.version, found.sources, found.entry, nameOfMark).strange;
    } catch (e) {
      if (!(e instanceof NoPage)) throw e;
      unchecked = `${id} could not be checked before, because its pages are out of reach from here.`;
    }
    if (problems[0]?.startsWith(NOT_OPENED)) unchecked = `${id} could not be checked before, because none of its pages can be opened here. The same goes for the original.`;
    const unfinished = unchecked || opt.anyway ? [] : problems.filter((p) => !p.startsWith(NO_MARK));
    if (unfinished.length) {
      process.exitCode = 1;
      return say(
        `Nothing was changed. ${nameOf(state, id)} is not finished:`, unfinished.map((p) => `  ${p}`),
        '', `Fix this first, then run it again. Or tell the user what is wrong, and only if they want it like this: choose ${id} --anyway`,
      );
    }
  }
  const plan = compareWithSite(root, state, id, new Set(list(opt.merged)));
  if (plan.conflicts.length) {
    process.exitCode = 1;
    return say(
      `Nothing was changed. These files were edited in ${id} and also in the site itself since the versions began:`, plan.conflicts.map((f) => `  ${f}`),
      '', `For each one, bring the site's own change into ${versionDir(root, id)} as well. v1 shows how the file was before.`,
      `Then run: choose ${id} --merged "${plan.conflicts.join(', ')}"`,
    );
  }
  await stopServer(root, nameOf(state, id));
  const { archive, packages, marksLeft } = putLive(root, state, id, plan);
  return say(
    unchecked, `${nameOf(state, id)} is now the site. ${plan.write.length + plan.remove.length ? '' : 'Its files were already the same, so nothing had to change.'}`.trim(),
    ...plan.write.map((f) => `  ${plan.isNew.has(f) ? 'added  ' : 'changed'} ${f}`), ...plan.remove.map((f) => `  removed ${f}`),
    ...plan.secrets.map((f) => `  kept    ${f} as it was. ${id} had another one, which is packed with the versions. Tell the user if the site needs something from it`),
    paint.length ? `Not among the colors and fonts of the site: ${paint.join('; ')}. Tell the user, and offer to change that, unless they asked for it.` : null,
    'The version bar, the number labels and the copies are gone.',
    `All versions are packed in ${within(root, archive)}. "restore" brings them back.`,
    marksLeft.length ? `Section marks are still in: ${marksLeft.join(', ')}. Remove every data-bv="..." there.` : null,
    packages ? 'package.json changed. Run the install command (npm install) in the site folder.' : null,
  );
}

async function restore() {
  const site = openSite({ fresh: true });
  if (site.state) throw new Stop('There are versions already. Choose one first.');
  hide(site.root);
  const result = bringBack(site.root, words[0]);
  if (!result) throw new Stop('No packed versions found here.');
  const state = readState(site.root);
  const page = await showPage(site.root);
  return say(
    `The versions are back: ${state.versions.map((v) => nameOf(state, v.id)).join(', ')}. The site itself is unchanged and still shows ${state.current}.`,
    result.needInstall.length ? `Run npm install in: ${result.needInstall.map((v) => versionDir(site.root, v)).join(', ')}` : null,
    `Switcher: ${page}`,
  );
}

async function rename() {
  const { root, state } = openSite();
  const id = existing(state, words[0]);
  const name = short(words.slice(1).join(' ').trim(), 40);
  if (!name) throw new Stop(`Write the new name too: rename ${id} "Calm blue"`);
  const server = await reachServer(root);
  updateState(root, (s) => { s.versions.find((v) => v.id === id).name = name; });
  if (server) await ensureServer(root);
  say(`${id} is now called "${name}".`);
}

async function remove() {
  const { root, state } = openSite();
  const id = existing(state, words[0]);
  if (id === 'v1') throw new Stop('v1 is the original and stays until a version is chosen.');
  const server = await reachServer(root);
  updateState(root, (s) => {
    let own = ownLook(s, id);
    if (own === id) own = 'new';
    s.versions = s.versions.filter((v) => v.id !== id);
    if (own) for (const v of s.versions) if (v.look === id || (v.from === id && !v.look)) { v.look = own; if (own === 'new') own = v.id; } // they keep its colors and fonts
    if (s.current === id) s.current = s.versions.at(-1).id;
  });
  const picksFile = path.join(home(root), 'picks.json');
  const picks = readJson(picksFile);
  if (picks) writeJson(picksFile, Object.fromEntries(Object.entries(picks).filter(([, from]) => from !== id)));
  if (server) await ensureServer(root); // stops its dev server first
  const bin = path.join(home(root), 'deleted');
  fs.mkdirSync(bin, { recursive: true });
  fs.renameSync(versionDir(root, id), path.join(bin, id));
  say(`${id} is gone from the switcher. Its files are in ${path.posix.join(DIR, 'deleted', id)} until a version is chosen. Its number is not used again.`);
}

function ask() {
  const { root } = openSite({ fresh: true });
  if (!['on', 'off'].includes(words[0])) throw new Stop('Write "ask on" or "ask off".');
  fs.mkdirSync(home(root), { recursive: true });
  hide(root);
  writeJson(path.join(home(root), 'settings.json'), { ...readJson(path.join(home(root), 'settings.json'), {}), ask: words[0] === 'on' });
  say(words[0] === 'on' ? 'Best version offers a new version again when a design change is asked for in this project.' : 'Best version no longer offers a new version by itself in this project. It still works when asked for.');
}

// ---------- run ----------

const COMMANDS = { status, new: newVersion, open, sections, use, pick, mix, check: checkVersion, look, choose, restore, rename, delete: remove, stop, ask };

try {
  readArgs(process.argv.slice(2));
  const name = words.shift() ?? 'help';
  if (opt.help || name === 'help') say(HELP);
  else if (!Object.hasOwn(COMMANDS, name)) throw new Stop(`Unknown command "${name}".\n\n${HELP}`);
  else await COMMANDS[name]();
  if (inGit) say('', `Note: git does not ignore ${DIR} yet, because this sandbox protects the .git folder. The next command of this plugin that runs ${outside()} takes care of it.`);
} catch (e) {
  if (e instanceof NoPage && e.blocked) console.error(`This needs the version page, which is out of reach from inside this sandbox. Run the same command again ${outside()}. ${handOver(process.argv.slice(2), opt.dir ? '' : process.cwd())}`);
  else console.error(e instanceof NoPage ? `The version page did not start.\n${e.message}` : e instanceof Stop || e.name === 'Stop' ? e.message : e);
  process.exitCode = 1;
}

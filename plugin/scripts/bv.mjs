#!/usr/bin/env node
// The one command behind every skill: saves versions, shows them, mixes their sections and puts the chosen one live.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, combineStatic, loadsOnly, styleGaps } from './lib/combine.mjs';
import { NoPage, assistant, ensureServer, findServer, reachServer, stopServer } from './lib/client.mjs';
import { sameLook } from './lib/compare.mjs';
import { bringBack, compareWithSite, putLive } from './lib/finish.mjs';
import { compareNeeds, needsOf } from './lib/imports.mjs';
import { byUse, decide, questionsFor, readPicks, styleQuestion } from './lib/plan.mjs';
import { markLines } from './lib/marks.mjs';
import { addLooks, holdsMore, markStatic, marksInOrder, notShown, numberSections, onlyStyleDiffers, scan, stylesClash } from './lib/scan.mjs';
import { checkSize, copySite, findSite, hashSite, hideFromGit, listFiles, listPages, outsideImports } from './lib/site.mjs';
import { DIR, createState, home, label, readJson, readState, splitMark, title, updateState, versionDir, within, writeJson } from './lib/state.mjs';

const HELP = `Best version

  status                          what exists and where to work
  new [--from v1] [--name text]   save a copy to work in, and make it the current one
      [--marks "hero=file:line"]  Next.js: name the sections first
  open [v2] [--mix] [--browser]   start the switcher and print its address
  sections [v2]                   every section with its number and source line
  use v2 | use all                change which version may be edited
  pick "1.2, 2.3"                 what these numbers settle, and what still has to be asked
  mix --picks "1.2, 2.3, ..." [--page about=v2|none] [--leave-out "3.4"] [--rest v1] [--style v1|keep] [--name text]
  check [v4]                      look for missing sections, styles and files
  choose v3 [--merged "a, b"]     make a version the real site, pack the others away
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

const say = (...lines) => console.log(lines.flat().filter((l) => l !== null && l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n'));

// ---------- reading the command ----------

const FLAGS = new Set(['mix', 'browser', 'as-is', 'help']);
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

async function newVersion() {
  const site = openSite({ fresh: true });
  const { root, type } = site;
  if (!site.state) begin(site);
  let state = readState(root);
  const from = opt.from ? existing(state, opt.from) : state.current;
  const again = `new${opt.from ? ` --from ${from}` : ''}${opt.name ? ` --name "${opt.name}"` : ''}`;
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
  const id = fork(root, type, from, { name: short((opt.name ?? '').trim(), 40) });
  const page = await showPage(root, id);
  state = readState(root);
  const copy = { ...version, id, dir: versionDir(root, id) };
  const unread = version.pages.filter((p) => p.problem);
  return say(
    `${nameOf(state, id)} is ready: a copy of ${nameOf(state, from)}.`,
    `Work in:   ${copy.dir}`,
    `Untouched: the site itself${from === 'v1' ? ' and v1' : `, v1 and ${from}`}. Edits there are blocked until the user has chosen.`,
    `Switcher:  ${page}`,
    '', `Sections of ${id}. Keep the data-bv marks when you edit. A section you replace keeps its mark, a new kind of section gets a new one.`,
    sectionLines(state, copy, 40),
    ...(unread.length ? ['', 'Pages that could not be checked for marks:', ...unread.map((p) => `  ${p.page || 'home'} ${p.problem}`)] : []),
  );
}

async function status() {
  const site = openSite({ fresh: true });
  const { root, state } = site;
  const kind = site.type === 'next' ? 'Next.js' : 'plain HTML';
  if (!state) return say(`Site: ${root} (${kind})`, 'No versions yet. "new" saves the site as v1 and makes v2 to work in.');
  const { server, cutOff } = await findServer(root);
  const picked = Object.entries(readJson(path.join(home(root), 'picks.json'), {})).filter(([mark]) => numberOf(state, mark));
  return say(
    `Site: ${root} (${kind})`,
    ...state.versions.map((v) => `  ${v.id}  ${v.name || `made from ${v.from}`}${v.id === state.current ? '   <- current' : ''}`),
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
  given.style = opt.style;
  const byId = new Map(versions.map((v) => [v.id, v]));
  const used = byUse(plan.decided);
  let base = used[0] ?? state.versions[0].id;
  let clash = used.length > 1 && !opt.style && stylesClash(state, byId, plan.decided, base);
  const lost = new Map(used.map((id) => [id, [...plan.decided].filter(([m, from]) => from && from !== id && onlyStyleDiffers(byId.get(from), byId.get(id), m)).map(([m, from]) => labelOf(state, from, m))]));
  const style = opt.style?.trim().toLowerCase();
  if (style && style !== 'keep') { base = existing(state, style); clash = false; }
  return { state, versions, byId, given, plan, used, base, clash, lost, style };
}

function planLines({ state, versions, given, plan, used, clash, lost }) {
  const lines = [];
  const kept = [...plan.decided].filter(([, id]) => id);
  const out = [...plan.pagesOut.map((p) => `the whole ${p} page`), ...[...plan.decided].filter(([mark, id]) => !id && !plan.pagesOut.includes(splitMark(mark).page)).map(([mark]) => nameOfMark(mark))];
  if (kept.length) lines.push('Settled:', ...kept.map(([mark, id]) => `  ${labelOf(state, id, mark).padEnd(12)} ${nameOfMark(mark)} from ${id}`));
  if (out.length) lines.push(`Left out: ${out.join(', ')}`);
  if (plan.same.length) lines.push(`Same in every version, so no choice needed (tell the user): ${plan.same.map((m) => `${nameOfMark(m)} (.${numberOf(state, m)})`).join(', ')}`);
  if (plan.problems.length) lines.push('Problems:', ...plan.problems.map((p) => `  ${p}`));
  const missing = versions.flatMap((v) => (notMarked(v).length ? [`  ${v.id}:`, ...notMarked(v)] : []));
  if (missing.length) lines.push('Parts without a mark, which cannot be picked. Add data-bv="name" to them first:', ...missing);
  const { first, asked, byPage, bySection } = questionsFor(plan, versions, given.picks);
  const style = clash ? styleQuestion(used, versions, lost) : null;
  const together = used.length > 1 && !clash && !given.style ? 'Style: these versions go together, so there is no question about it.' : null;
  if (!asked.length && !style) return [...lines, together, 'Nothing left to ask.'];
  lines.push('', assistant() === 'Codex'
    ? 'Only the user can decide these, so nothing can be mixed before they have answered. Ask for all of them in one plain-text message that names each section with its possible answers, and end your turn there:'
    : 'Only the user can decide these. Ask with AskUserQuestion, at most 4 questions per call:');
  if (first) lines.push(JSON.stringify(first), 'If they want to choose one by one:');
  lines.push(...asked.map((q) => JSON.stringify(q)));
  if (style) lines.push(JSON.stringify(style));
  if (byPage.length) lines.push('Only if they want to decide page by page:', ...byPage.map((q) => JSON.stringify(q)));
  if (bySection.length) lines.push('Only if they want to decide a page section by section:', ...bySection.map((q) => JSON.stringify(q)));
  lines.push('', together, `Then: mix --picks "every settled number" plus, as answered, --page about=v2 (or about=none for a page that is left out), --leave-out "3.4"${style ? ', --style v1 or --style keep' : ''}, and --rest v1 only if the user said so.`);
  return lines;
}

async function pick() {
  const { root } = openSite();
  say(planLines(await makePlan(root)));
}

// Next.js: what the section or page at these places needs besides its own markup. Files that are not there yet, and
// pictures, are copied here. Code that exists with other content is left to the assistant, because it depends on the style
// that was chosen.
function bringAlong(from, places, dir, id, here, follow) {
  const needs = places.map((p) => needsOf(from.dir, p, !p.whole && holdsMore(from, p.file)));
  const { missing, differs, packages } = compareNeeds({ files: [...new Set(needs.flatMap((n) => n.files))], packages: [...new Set(needs.flatMap((n) => n.packages))] }, from.dir, dir);
  const copy = (file, as = file) => { fs.mkdirSync(path.dirname(path.join(dir, as)), { recursive: true }); fs.copyFileSync(path.join(from.dir, file), path.join(dir, as)); return as; };
  const rename = (file) => file.replace(/(\.\w+)$/, `-${from.id}$1`);
  const url = (file) => file.replace(/^public/, '');
  const pictures = differs.filter((f) => f.startsWith('public/'));
  const code = differs.filter((f) => !f.startsWith('public/') && !here.some((p) => p.file === f));
  return [
    missing.length ? `copied along: ${missing.map((f) => copy(f)).join(', ')}` : null,
    ...pictures.map((f) => `copied along: ${url(copy(f, rename(f)))}. Use it instead of ${url(f)}, which is another picture here`),
    ...code.map((f) => (follow ? `${f} is different here: use the one of ${id}` : `it uses ${f}, which is different here: copy that one as ${rename(f)} and import it from there`)),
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
  const { state, byId, plan, base, clash, style } = made;
  if (plan.open.length || plan.problems.length || clash || !plan.decided.size) {
    say('Nothing was mixed yet.', '', planLines(made));
    process.exitCode = 1;
    return;
  }
  const settled = Object.fromEntries(plan.decided);
  const id = fork(root, state.type, base, { name: short((opt.name ?? `Mix of ${made.used.join(', ')}`).trim(), 40), mix: settled, style: style ?? 'keep' });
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
    const log = combineStatic(byId, base, dir, wanted, plan.pagesOut);
    target = await scan(root, readState(root), id);
    const byMark = new Map();
    for (const m of log.moved) byMark.set(m.mark, [...(byMark.get(m.mark) ?? []), m]);
    if (byMark.size) lines.push('These sections were moved in for you, markup only:');
    for (const [mark, moves] of byMark) {
      const how = moves[0].how === 'replaced' ? 'replaced' : moves[0].after ? `new, after ${nameOfMark(moves[0].after)}` : moves[0].before ? `new, before ${nameOfMark(moves[0].before)}` : 'new, at the end: check its place';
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
      lines.push(`Page added from ${from}: ${file}`, ...bringAlong(byId.get(from), pageFiles(byId.get(from), file).map((f) => ({ file: f, index: 0, alone: true, whole: true })), dir, id, [], style && style !== 'keep').map((l) => `               ${l}`), '');
    }
    target = await scan(root, readState(root), id, (await ensureServer(root)).ports);
    const todo = others.filter(([mark, from]) => { const { page } = splitMark(mark); return !plan.pagesOut.includes(page) && !(from && added.get(page) === from); });
    if (todo.length) lines.push('Put these sections in, from the version they belong to:');
    for (const [mark, from] of todo) {
      const there = target.places.get(mark) ?? [];
      const here = there.map((p) => `${p.file}:${p.line}`).join(', ');
      if (!from) { if (here) lines.push(`  take out     ${nameOfMark(mark)}: ${here}`); continue; }
      const order = marksInOrder(byId.get(from));
      const before = order.slice(0, order.indexOf(mark)).reverse().find((m) => target.has.has(m));
      lines.push(`  ${labelOf(state, from, mark).padEnd(12)} ${nameOfMark(mark)}: from ${(byId.get(from).places.get(mark) ?? []).map((p) => `${path.posix.join(DIR, from, p.file)}:${p.line}`).join(', ')}`);
      lines.push(`               ${here ? `replaces ${here}` : `new here${before ? `, goes after ${nameOfMark(before)}` : ', goes first'}`}`);
      lines.push(...bringAlong(byId.get(from), byId.get(from).places.get(mark) ?? [], dir, id, there, style && style !== 'keep').map((l) => `               ${l}`));
    }
  }
  const moved = others.filter(([, from]) => from);
  if (moved.length) {
    lines.push('', style && style !== 'keep' ? `Style: everything follows ${base}.` : `Style: ${style ? '' : 'these versions go together, so '}every section keeps its own look, exactly as in its version.`);
    for (const [mark, from] of moved) {
      const { missing, differs } = styleGaps(state, byId.get(from), target, mark);
      if (missing.length) lines.push(`  ${nameOfMark(mark)}: styled in ${from} but not here yet: ${missing.join(' ')}`);
      if (differs.length) lines.push(`  ${nameOfMark(mark)}: styled differently in ${from} and here: ${differs.join(' ')}`);
    }
    for (const from of new Set(moved.map(([, f]) => f))) {
      const loads = loadsOnly(byId.get(from), target);
      if (loads.length) lines.push(`  ${from} loads files that ${id} does not: ${loads.join(', ')}`);
    }
  }
  say(lines, '', `Finish the work above, then run: check ${id}`, `Switcher: ${page}`);
}

async function checkVersion() {
  const { root, state } = openSite();
  const id = words[0] ? existing(state, words[0]) : state.current;
  const entry = state.versions.find((v) => v.id === id);
  const others = entry.mix ? [...new Set([entry.from, ...Object.values(entry.mix)])] : [entry.from];
  const ids = [id, ...others.filter((x) => x && x !== id && state.versions.some((v) => v.id === x))];
  const [version, ...sources] = await load(root, state, ids);
  const now = readState(root);
  const problems = check(now, version, sources, entry, nameOfMark);
  const parent = sources.find((s) => s.id === entry.from);
  const added = parent && !entry.mix ? marksInOrder(version).filter((m) => !parent.has.has(m)) : [];
  const news = added.length ? `New sections: ${added.map((m) => `${labelOf(now, id, m)} ${nameOfMark(m)}`).join(', ')}` : null;
  if (!problems.length) {
    if (entry.mix && !entry.checked) updateState(root, (s) => { s.versions.find((v) => v.id === id).checked = true; });
    return say(`${nameOf(state, id)}: no problems found.`, news);
  }
  say(`${nameOf(state, id)}: ${problems.length} to look at`, problems.map((p) => `  ${p}`), news);
  process.exitCode = 1;
  return undefined;
}

// ---------- choosing ----------

async function choose() {
  const { root, state } = openSite();
  const id = existing(state, words[0]);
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
    `${nameOf(state, id)} is now the site. ${plan.write.length + plan.remove.length ? '' : 'Its files were already the same, so nothing had to change.'}`.trim(),
    ...plan.write.map((f) => `  ${plan.isNew.has(f) ? 'added  ' : 'changed'} ${f}`), ...plan.remove.map((f) => `  removed ${f}`),
    ...plan.secrets.map((f) => `  kept    ${f} as it was. ${id} had another one, which is packed with the versions. Tell the user if the site needs something from it`),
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
    s.versions = s.versions.filter((v) => v.id !== id);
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

const COMMANDS = { status, new: newVersion, open, sections, use, pick, mix, check: checkVersion, choose, restore, rename, delete: remove, stop, ask };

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

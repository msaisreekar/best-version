// Runs before every prompt and every file edit, in Claude Code and in Codex. It never blocks a prompt, and it says nothing
// outside a website project.
//  - Before a prompt: tells the assistant that a version can be offered, or which version is being worked on.
//  - Before an edit: while versions exist, keeps edits out of the site itself and out of the versions that are done.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runningServer } from './lib/client.mjs';
import { findSite, isPrivate, isStarterPage } from './lib/site.mjs';
import { DIR, home, label, ownLook, readJson, readState, splitMark, versionDir } from './lib/state.mjs';

const bv = `node "${path.join(path.dirname(fileURLToPath(import.meta.url)), 'bv.mjs')}"`;
const inCodex = process.argv[2] === 'codex'; // hooks/codex.json says so

// ---------- does this sound like a change to how the site looks? ----------

const PARTS = 'hero|header|footer|nav(?:bar|igation)?|menu|sidebar|sections?|landing|home ?page|pages?|web ?site|site|web ?page|layouts?|design|styles?|styling|theme|look|vibe|ui|visuals?|typography|fonts?|colou?rs?|palette|gradients?|backgrounds?|animations?|motion|effects?|parallax|3d|mascots?|illustrations?|cards?|pricing|testimonials?|cta|banner|components?|buttons?|images?|gallery|slider|carousel';
const CHANGES = 'redo|rework|rebuild|remake|recreate|refresh|moderni[sz]e|change|replace|swap|try|create|add|make|build|give|improve|enhance|polish|upgrade|elevate|beautify|animate|simplify|declutter|update|switch|turn|convert|move|put|place|position|align|cent(?:er|re)|re-?(?:arrange|order|organi[sz]e)|design|style|use|want|need|another|different|new|other|alternative|instead';
const DULL = 'boring|generic|bland|dated|outdated|old-?fashioned|dull|ugly|cluttered|crowded|messy|cheap|unprofessional|plain(?! (?:html|css|js|javascript|text))';
const any = (...patterns) => new RegExp(patterns.join('|'), 'i');
const STRONG = any(
  '\\bre-?(?:design|style|vamp|imagine)', '\\bmake-?over\\b', '\\boverhaul\\b', '\\bversions?\\b', '\\bdark\\s+(?:mode|theme)',
  '\\b(?:new|another|different|other|second|third|alternative|alternate|fresh)\\s+(?:\\w+\\s+){0,2}(?:version|look|style|design|theme|layout|hero|header|footer|variant|variation|option|direction|concept)\\b',
  '\\blooks?\\s+(?:more|less|better|boring|generic|bland|dated)', '\\blooks?\\s+(?:just\\s+)?like\\s+(?:(?:an?|any|every|some)\\s+)?(?:\\w+\\s+)?(?:template|ai|other\\s+(?:web ?)?(?:site|page)s?)\\b',
  '\\bmore\\s+(?:modern|minimal|bold|premium|playful|elegant|clean|colou?rful|professional|fun|attractive|beautiful|exciting|engaging|polished|eye-?catching|stylish|sleek|vibrant|striking|lively|appealing|aesthetic)',
  `\\b(?:it|this|that|everything|${PARTS})\\s+(?:is|are|looks?|feels?|seems?)\\s+(?:[\\w-]+\\s+){0,2}?(?:${DULL})\\b`, // "the cards are a bit boring"
  `\\b(?:don.?t|do not|not)\\s+(?:really\\s+)?(?:like|love|happy with)\\s+(?:[\\w-]+\\s+){0,3}?(?:${PARTS})\\b`,
  '\\bshould\\s+(?:be|go|sit|stand|come|move)\\s+(?:on|to|in|at)\\s+(?:the\\s+)?(?:left|right|middle|cent(?:er|re))\\b',
);
// "make it better", but not "make the tests better"
const BETTER = any(`\\bmake\\s+(?:it|this|that|them|everything|(?:the|my|our|this|that|these)\\s+(?:[\\w-]+\\s+){0,3}?(?:${PARTS}))\\s+(?:(?:look|feel|more|a|bit|lot|much|even|way|really|little|visually)\\s+)*(?:better|nicer|prettier|cooler|cleaner|fresher|fancier|dynamic|interactive|unique|creative|alive|pop|shine|stand\\s+out)\\b`);
const [CHANGE, PART] = [CHANGES, PARTS].map((words) => any(`\\b(?:${words})\\b`));
const SMALL = /\b(?:typos?|misspell\w*|spelling|bugs?|errors?|broken|crash\w*|not working|doesn'?t work|fix\w*|lint\w*|tests?|deploy\w*|commit|push|merge|pull request|explain|what is|what does|how does|why|refactor\w*|the code|codebase|own file|performance|page ?speed|lighthouse|seo|accessib\w*|loads?\s+(?:\w+\s+)?(?:faster|quicker))\b/i;

export function soundsLikeDesign(prompt) {
  const text = prompt.length > 6000 ? `${prompt.slice(0, 4000)}\n${prompt.slice(-2000)}` : prompt; // the rest is something pasted, such as a log
  return STRONG.test(text) || (((CHANGE.test(text) && PART.test(text)) || BETTER.test(text)) && !SMALL.test(text));
}

// A folder can hold an HTML file without being a website: a report, a test page, documentation.
function isLikely(site, cwd) {
  if (site.general || (site.type === 'static' && !site.sure)) return false;
  const below = path.relative(cwd, site.root);
  return !below || below.startsWith('..') || site.type === 'next' || /^(site|website|web|www|public|front-?end|client|landing|app)$/i.test(path.basename(site.root));
}

// ---------- before a prompt ----------

async function onPrompt({ prompt = '', cwd = process.cwd() }) {
  if (/^\s*(\/|\[?\$best-version\b)/.test(prompt)) return null; // a command says for itself what it wants
  const site = findSite(cwd);
  if (!site || site.choices || site.type === 'other' || (!site.state && !isLikely(site, cwd))) return null;
  const { root } = site;
  if (!site.state) {
    if (readJson(path.join(home(root), 'settings.json'))?.ask === false || !soundsLikeDesign(prompt) || isStarterPage(site)) return null;
    return [
      `Best version plugin: ${root} already has a finished website and no saved versions of it.`,
      'The user installed this plugin to be offered a choice before the design of a finished site changes: make the change as a new version (v2) next to the current design, or change the current design itself.',
      'The skill best-version:new covers this choice and everything after it. It comes before any design skill and before the first edit; a design skill can then be used inside the new version.',
      'Unless the user asks for other colors or fonts, the site keeps the ones it has, whatever a design skill suggests: what changes is the layout, the components and the motion.',
      'It is meant for changes to the look, layout, sections or pages. Typos, text corrections and bug fixes are done without it.',
      // Codex is told to go on without questions unless an answer is required. This one is.
      inCodex ? 'The choice is the user\'s, and their answer is required before any file is edited. If they did not say which one they want, ask with one plain-text question and end your turn there, for example: "Should I make this a new version (v2) and keep your current design as v1, or change the current design itself?"' : '',
    ].filter(Boolean).join(' ');
  }
  const { state } = site;
  const own = ownLook(state, state.current);
  const server = await runningServer(root).catch(() => null);
  const picks = Object.entries(readJson(path.join(home(root), 'picks.json'), {})).flatMap(([mark, id]) => {
    const { page, slot } = splitMark(mark);
    const n = state.sections[page]?.[slot];
    return n ? [label(page, id, n)] : [];
  });
  return [
    `Best version plugin: this website has versions: ${state.versions.map((v) => v.id + (v.name ? ` "${v.name}"` : '')).join(', ')}.`,
    state.unlocked ? 'All versions are unlocked for editing.' : `The current one is ${state.current}. Its files are in ${versionDir(root, state.current)}, and that is where changes go. The site's own files and the other versions are locked until the user chooses.`,
    `${own ? `The user asked for other colors and fonts in ${own}, ${own === state.current ? 'so it has its own' : `and ${state.current} has them as well`}.` : `${state.current} has the colors and fonts of the site.`} Keep them, whatever a design skill suggests, unless the user asks for other ones.`,
    server ? `They are shown live at http://localhost:${server.port}/.` : 'The switcher that shows them is not running (skill best-version:open).',
    'Sections carry data-bv marks, which have to stay on them.',
    `Skills: best-version:new when another design change is asked for (it asks: new version, or change ${state.current}?${inCodex ? ' Their answer is required before you edit' : ''}), best-version:mix when numbers like 1.2 or 2.3 or sections from several versions are named, best-version:choose when the user settles on a version.`,
    picks.length ? `Picked by the user in the switcher: ${picks.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

// ---------- before an edit ----------

// Claude Code names the file it edits. Codex hands over a patch, which can touch several files.
function targets({ file_path: file, notebook_path: notebook, command }) {
  if (file ?? notebook) return [file ?? notebook];
  return typeof command === 'string' ? [...command.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map((m) => m[1]) : [];
}

function onEdit({ tool_input: input, cwd = process.cwd() }) {
  const locked = targets(input ?? {}).map((target) => whyLocked(path.resolve(cwd, target))).filter(Boolean);
  if (!locked.length) return null;
  const { root, current, id } = locked[0];
  return [
    ...new Set(locked.map((l) => l.why)),
    `The current version is ${current}. Edit ${locked.length > 1 ? 'these files' : 'this file'} instead:${locked.length > 1 ? '\n' : ' '}${[...new Set(locked.map((l) => l.right))].join('\n')}`,
    `If the user wants ${id ?? 'another version'} changed: ${bv} use ${id ?? 'v1'} --dir "${root}". For a fix that every version needs, "use all" unlocks everything; make the same fix in each version, then lock again with "use ${current}".`,
  ].join('\n');
}

function whyLocked(file) {
  let root = null;
  for (let d = path.dirname(file); ; d = path.dirname(d)) {
    if (path.basename(d) !== DIR && fs.existsSync(path.join(d, DIR, 'state.json'))) { root = d; break; }
    if (d === path.dirname(d)) return null;
  }
  const state = readState(root);
  if (!state || state.unlocked) return null;
  const parts = path.relative(root, file).split(path.sep);
  const inside = parts[0] === DIR;
  if (inside && (!/^v\d+$/.test(parts[1] ?? '') || parts[1] === state.current)) return null;
  if (!inside && (parts.some((p) => p.startsWith('.') || isPrivate(p)) || (parts.length === 1 && /\.(md|log)$/i.test(parts[0])))) return null;
  return {
    root, current: state.current, id: inside ? parts[1] : null,
    why: inside ? `${parts[1]} is not the version being worked on, so it stays as it is.` : 'This website has versions, so its own files stay as they are until the user chooses one.',
    right: path.join(versionDir(root, state.current), ...(inside ? parts.slice(2) : parts)),
  };
}

// ---------- run ----------

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const event = JSON.parse(text);
  const name = event.hook_event_name;
  if (name === 'UserPromptSubmit') {
    const note = await onPrompt(event);
    if (note) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: note } }));
  } else if (name === 'PreToolUse') {
    const reason = onEdit(event);
    if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: name, permissionDecision: 'deny', permissionDecisionReason: reason } }));
  }
}

// A problem in here must never get in the way of the user's work.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => {}).finally(() => { process.exitCode = 0; });

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseOf, byUse, decide, questionsFor, readPicks } from '../scripts/lib/plan.mjs';
import { registerMarks, splitMark } from '../scripts/lib/state.mjs';

const say = (picks) => picks.map((p) => `${p.page} ${p.v} ${p.n}`.trim());

test('numbers are read the way people write them', () => {
  assert.deepEqual(say(readPicks('i want website with 1.2,2.3,3.4', [''])), ['v1 2', 'v2 3', 'v3 4']);
  assert.deepEqual(say(readPicks('v1 - 1.2, v2- 2.3 , v3 - 3.4', [''])), ['v1 2', 'v2 3', 'v3 4']);
  assert.deepEqual(say(readPicks('1.10 and v2.3, then 1.2.', [''])), ['v1 10', 'v2 3', 'v1 2']);
  assert.deepEqual(say(readPicks('1.2, about 2.2, About page 2.3, blog/first post 1.2', ['', 'about', 'blog/first-post'])), ['v1 2', 'about v2 2', 'about v2 3', 'blog/first-post v1 2']);
  assert.deepEqual(say(readPicks('version 2 with 3 cards, 1.2.3 and 10%', [''])), []);
});

test('numbers follow each page from its top, and are never reused', () => {
  const state = { sections: {} };
  registerMarks(state, ['header', 'hero', 'features', 'footer']);
  registerMarks(state, ['header', 'about/hero', 'about/team', 'footer']);
  assert.deepEqual(state.sections, { '': { header: 1, hero: 2, features: 3, footer: 4 }, about: { hero: 2, team: 3 } });
  registerMarks(state, ['header', 'hero', 'pricing', 'footer']); // a later version without "features"
  assert.equal(state.sections[''].pricing, 5);
  registerMarks(state, ['about/map']);
  assert.equal(state.sections.about.map, 4);
});

const state = { sections: { '': { header: 1, hero: 2, features: 3, footer: 4, pricing: 5 }, about: { hero: 2, team: 3 } } };
const version = (id, looks) => ({
  id, name: id, has: new Set(Object.keys(looks)), looks: new Map(Object.entries(looks).map(([m, look]) => [m, { on: { [splitMark(m).page]: look } }])),
  pages: [...new Set(['', ...Object.keys(looks).map((m) => splitMark(m).page)])].map((page) => ({ page })),
});
const versions = [
  version('v1', { header: 'a', hero: 'a', features: 'a', footer: 'a', 'about/hero': 'a', 'about/team': 'a' }),
  version('v2', { header: 'a', hero: 'b', features: 'b', footer: 'b', 'about/hero': 'a', 'about/team': 'b' }),
  version('v3', { header: 'a', hero: 'a', features: 'c', footer: 'a', pricing: 'c', 'about/hero': 'a', 'about/team': 'a' }),
];
const plan = (text, more = {}) => decide(state, versions, { picks: readPicks(text, Object.keys(state.sections)), leaveOut: [], pages: {}, rest: null, ...more });

test('what the user did not mention is asked, never filled in', () => {
  const p = plan('1.2, 2.3');
  assert.deepEqual([...p.decided], [['hero', 'v1'], ['features', 'v2']]);
  assert.deepEqual(p.same, ['header', 'about/hero']); // identical everywhere, so there is nothing to choose
  assert.deepEqual(p.open.map((o) => o.mark), ['footer', 'pricing', 'about/team']);
  const { asked, first } = questionsFor(p, versions, readPicks('1.2, 2.3', ['']));
  assert.equal(first, null);
  assert.deepEqual(asked.map((q) => q.options.map((o) => o.label)), [
    ['1.4 from v1', '2.4 from v2'], ['Include 3.5', 'Leave it out'], ['v1', 'v2'], // only one section differs on the about page
  ]);
  for (const q of asked) {
    assert.ok(q.options.length >= 2 && q.options.length <= 4, q.question);
    assert.ok(q.header.length <= 12, q.header);
  }
});

test('a section that cannot be compared is asked about', () => {
  const blind = versions.map((v) => ({ ...v, looks: new Map() }));
  assert.equal(decide(state, blind, { picks: [], leaveOut: [], pages: {}, rest: null }).same.length, 0);
});

test('answers complete the plan', () => {
  const p = plan('1.2, 2.3, 3.4', { leaveOut: readPicks('3.5', ['']), pages: { about: 'v2' } });
  assert.equal(p.open.length, 0);
  assert.equal(p.decided.get('pricing'), null);
  assert.equal(p.decided.get('about/team'), 'v2');
  assert.equal(byUse(p.decided)[0], 'v2');
  const rest = plan('2.2', { rest: 'v1' });
  assert.equal(rest.open.length, 0);
  assert.equal(rest.decided.get('footer'), 'v1');
  assert.equal(rest.decided.get('pricing'), null); // v1 has none
});

test('a mix gets the look that most of its sections have', () => {
  const looks = (own = {}) => new Map(['v1', 'v2', 'v3'].map((id) => [id, own[id] ?? 'v1']));
  const base = (decided, same = [], own = {}) => baseOf({ decided: new Map(Object.entries(decided)), same }, looks(own));
  assert.equal(base({ header: 'v2', hero: 'v1', features: 'v1', footer: 'v1' }), 'v1');
  assert.equal(base({ header: 'v2', hero: 'v2', features: 'v2', footer: 'v1' }), 'v2');
  assert.equal(base({ header: 'v2', hero: 'v1' }), 'v1'); // a tie goes to the original
  assert.equal(base({ header: 'v3', hero: 'v2' }, [], { v3: 'v3' }), 'v2');
  assert.equal(base({ hero: 'v2' }, ['header', 'features', 'footer']), 'v1'); // what is the same everywhere is the site the user has
  assert.equal(base({ header: 'v2', hero: 'v3', features: 'v1', footer: 'v2' }, [], { v2: 'v2' }), 'v1'); // two and two: v3 looks like the original
  assert.equal(base({ header: 'v2', hero: 'v2', features: 'v3', footer: 'v1', faq: null }, [], { v2: 'v2', v3: 'v2' }), 'v2'); // three share the look of v2
  assert.equal(base({ hero: null }), 'v1');
});

test('a page has one header, whatever a version calls it', () => {
  const bar = (role) => ({ role, pages: new Set(['']) });
  const own = (id, looks, bars) => { const v = version(id, looks); return { ...v, bars: new Map(Object.entries(bars).map(([m, role]) => [m, bar(role)])), pages: [{ page: '', marks: Object.keys(looks) }] }; };
  const numbers = { sections: { '': { header: 1, hero: 2, footer: 3, capsule: 4, foot: 5 } } };
  const vs = [own('v1', { header: 'a', hero: 'a', footer: 'a' }, { header: 'header', footer: 'footer' }), own('v2', { capsule: 'b', hero: 'b', foot: 'b' }, { capsule: 'header', foot: 'footer' })];
  const go = (text, more = {}) => decide(numbers, vs, { picks: readPicks(text, ['']), leaveOut: [], pages: {}, rest: null, ...more });
  const taken = go('2.4', { rest: 'v1' });
  assert.deepEqual([...taken.decided].sort(), [['capsule', 'v2'], ['foot', null], ['footer', 'v1'], ['header', null], ['hero', 'v1']]);
  assert.deepEqual([...taken.instead], [['header', 'capsule'], ['foot', 'footer']]);
  assert.deepEqual(taken.open, []);
  const both = go('1.1, 2.4, 1.2, 1.3');
  assert.deepEqual(both.open.map((o) => [o.slot, o.clash]), [['header', true]]);
  assert.match(questionsFor(both, vs, readPicks('1.1', ['']))?.asked[0].question, /You picked 1\.1 and 2\.4\. Both are the Header section\. Which one\?/);
  const asked = questionsFor(go('1.2'), vs, readPicks('1.2', [''])).asked;
  assert.deepEqual(asked.map((q) => q.options.map((o) => o.label)), [['1.1 from v1', '2.4 from v2'], ['1.3 from v1', '2.5 from v2']]); // one question for each, and nobody can end up without
  // A version that shows both on one page needs both: a header and a menu below it, for example.
  vs.push(own('v3', { header: 'c', capsule: 'c', hero: 'c', footer: 'c' }, { header: 'header', footer: 'footer' }));
  assert.deepEqual([...go('2.4', { rest: 'v1' }).instead], [['foot', 'footer']]);
});

test('a double pick is asked about, also when the rest is settled', () => {
  const p = plan('1.2, 2.2', { rest: 'v1' });
  assert.deepEqual(p.open.map((o) => [o.mark, o.clash]), [['hero', true]]);
  assert.ok(!p.decided.has('hero'));
});

test('a page that not every version has can be left out', () => {
  const sections = { sections: { '': { hero: 1 }, about: { team: 2, map: 3 }, pricing: { table: 2, faq: 3 } } };
  const vs = [version('v1', { hero: 'a', 'about/team': 'a' }), version('v2', { hero: 'b', 'about/team': 'a', 'about/map': 'b', 'pricing/table': 'b', 'pricing/faq': 'b' })];
  const go = (more) => decide(sections, vs, { picks: readPicks('1.1', ['']), leaveOut: [], pages: {}, rest: null, ...more });
  const { asked } = questionsFor(go(), vs, readPicks('1.1', ['']));
  assert.deepEqual(asked.map((q) => q.options.map((o) => o.label)), [['v1', 'v2'], ['Yes, from v2', 'Leave it out', 'Choose by section']]); // the about page of v1 is there, without the map
  assert.match(asked[1].question, /pricing page is only in v2/);

  assert.deepEqual(go({ pages: { pricing: null } }).pagesOut, ['pricing']);
  assert.deepEqual(go({ rest: 'v1' }).pagesOut, ['pricing']);
  assert.deepEqual(go({ rest: 'v2' }).pagesOut, []);
  assert.deepEqual(go({ leaveOut: readPicks('pricing 2.2, pricing 2.3', ['pricing']) }).pagesOut, ['pricing']);
  assert.deepEqual(go({ leaveOut: readPicks('pricing 2.2', ['pricing']) }).pagesOut, []);
  assert.match(go({ pages: { '': null } }).problems[0], /home page cannot be left out/);
});

test('taking everything from one version says what is lost', () => {
  const many = { sections: { '': Object.fromEntries('abcdef'.split('').map((s, i) => [s, i + 1])), pricing: { table: 7 } } };
  const all = (id, marks) => version(id, Object.fromEntries(marks.map((m) => [m, id])));
  const vs = [all('v1', ['a', 'b', 'c', 'd', 'e']), all('v2', ['a', 'b', 'c', 'd', 'e', 'f', 'pricing/table'])];
  const { first } = questionsFor(decide(many, vs, { picks: readPicks('1.1', ['']), leaveOut: [], pages: {}, rest: null }), vs, readPicks('1.1', ['']));
  assert.deepEqual(first.options.map((o) => o.description), ['Decide for each of them', 'v1. Without: F, the pricing page', 'v2']);
});

test('contradictions and wrong numbers are reported', () => {
  const p = plan('1.2, 2.2, 4.1, 1.9, 1.5');
  assert.equal(p.open.find((o) => o.mark === 'hero').clash, true);
  assert.equal(p.problems.length, 3);
  assert.match(p.problems[0], /no v4/);
  assert.match(p.problems[1], /no section has number 9/);
  assert.match(p.problems[2], /v1 has no Pricing/);
});

test('many open sections come with one question to settle them all', () => {
  const many = { sections: { '': Object.fromEntries('abcdefg'.split('').map((s, i) => [s, i + 1])) } };
  const vs = ['v1', 'v2'].map((id) => version(id, Object.fromEntries('abcdefg'.split('').map((s) => [s, id]))));
  const picks = readPicks('1.1', ['']);
  const { first, asked } = questionsFor(decide(many, vs, { picks, leaveOut: [], pages: {}, rest: null }), vs, picks);
  assert.equal(asked.length, 6);
  assert.deepEqual(first.options.map((o) => o.label), ['Choose one by one', 'All from v1', 'All from v2']);
});

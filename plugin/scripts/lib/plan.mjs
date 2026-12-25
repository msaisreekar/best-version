// Turns "I want 1.2, 2.3 and 3.4" into a complete plan, and works out what still has to be asked.
import { sameLook } from './compare.mjs';
import { joinMark, label, splitMark, title } from './state.mjs';

const plain = (s) => s.toLowerCase().replace(/[-_/\s]+/g, ' ').trim();

// "1.2, about 2.3" -> [{ page: '', v: 'v1', n: 2 }, { page: 'about', v: 'v2', n: 3 }]
export function readPicks(text, pages) {
  const names = pages.filter(Boolean).sort((a, b) => b.length - a.length);
  const picks = [];
  for (const m of text.matchAll(/(?<![\d.])v?(\d+)\.(\d+)(?!\d|\.\d)/gi)) {
    const before = plain(text.slice(0, m.index)).replace(/ (page|v)$/, '');
    const page = names.find((p) => new RegExp(`(^|[^a-z0-9])${plain(p)}$`).test(before)) ?? '';
    const pick = { page, v: `v${Number(m[1])}`, n: Number(m[2]) };
    if (!picks.some((p) => p.page === page && p.v === pick.v && p.n === pick.n)) picks.push(pick);
  }
  return picks;
}

/*
  versions: [{ id, name, pages: [{ page }], has: Set(marks), looks: Map(mark -> { on: { page: look } }), bars }]
  given:    { picks, leaveOut, pages: { about: 'v2', pricing: null }, rest: 'v1' }   null: without this page
  Returns   { decided: Map(mark -> id | null), pagesOut: [pages], same: [marks], open: [items], problems: [text],
              instead: Map(mark -> the one that takes its place) }
*/
const hasPage = (version, page) => version.pages.some((p) => p.page === page);

// Versions that are alike are one choice.
function groupBy(versions, alike) {
  const groups = [];
  for (const v of versions) {
    const twins = groups.find((g) => g.every((w) => alike(v, w)));
    if (twins) twins.push(v); else groups.push([v]);
  }
  return groups.map((g) => ({ ids: g.map((v) => v.id) }));
}

// A version can have its header under another name than the others: a <nav> instead of the <header>, for example. A page has
// one header and one footer, so these are the same choice, unless a version shows both on one page.
// Returns mark -> { role: 'header' or 'footer', others: [marks] }
export function sameBar(versions) {
  const bars = versions.flatMap((v) => [...(v.bars ?? [])].map(([mark, bar]) => ({ mark, ...bar })));
  const together = (a, b) => versions.some((v) => v.pages.some((p) => p.marks?.includes(a) && p.marks.includes(b)));
  const found = new Map();
  for (const a of bars) for (const b of bars) {
    if (a.mark === b.mark || a.role !== b.role || splitMark(a.mark).page !== splitMark(b.mark).page || ![...a.pages].some((p) => b.pages.has(p)) || together(a.mark, b.mark)) continue;
    const { others } = found.get(a.mark) ?? found.set(a.mark, { role: a.role, others: [] }).get(a.mark);
    if (!others.includes(b.mark)) others.push(b.mark);
  }
  return found;
}

export function decide(state, versions, given) {
  const decided = new Map();
  const bars = sameBar(versions);
  const problems = [];
  const clashes = new Map();
  const byId = new Map(versions.map((v) => [v.id, v]));
  const find = (p) => {
    const slot = Object.entries(state.sections[p.page] ?? {}).find(([, n]) => n === p.n)?.[0];
    const text = label(p.page, p.v, p.n);
    if (!byId.has(p.v)) problems.push(`${text}: there is no ${p.v}. Versions: ${versions.map((v) => v.id).join(', ')}.`);
    else if (!slot) problems.push(`${text}: no section has number ${p.n}${p.page ? ` on the ${p.page} page` : ' on the home page'}.`);
    else if (!byId.get(p.v).has.has(joinMark(p.page, slot))) problems.push(`${text}: ${p.v} has no ${title(slot)} section.`);
    else return joinMark(p.page, slot);
    return null;
  };
  for (const p of given.picks) {
    const mark = find(p);
    if (!mark) continue;
    if (decided.has(mark) && decided.get(mark) !== p.v) clashes.set(mark, [...(clashes.get(mark) ?? [decided.get(mark)]), p.v]);
    else decided.set(mark, p.v);
  }
  for (const [mark, id] of [...decided]) if (!clashes.has(mark) && bars.get(mark)?.others.some((m) => decided.has(m))) clashes.set(mark, [id]);
  for (const mark of clashes.keys()) decided.delete(mark);
  for (const mark of [...decided.keys()]) for (const other of bars.get(mark)?.others ?? []) decided.set(other, null);
  for (const p of given.leaveOut ?? []) { const mark = find(p); if (mark) decided.set(mark, null); }
  for (const [page, id] of Object.entries(given.pages ?? {})) {
    if (!state.sections[page]) { problems.push(`There is no page called "${page}". Pages: ${Object.keys(state.sections).map((p) => p || 'home').join(', ')}.`); continue; }
    if (id === null && !page) { problems.push('The home page cannot be left out.'); continue; }
    if (id !== null && !byId.has(id)) { problems.push(`There is no ${id}.`); continue; }
    for (const slot of Object.keys(state.sections[page])) {
      const mark = joinMark(page, slot);
      if (!decided.has(mark) && !clashes.has(mark)) decided.set(mark, byId.get(id)?.has.has(mark) ? id : null);
    }
  }
  if (given.rest && !byId.has(given.rest)) problems.push(`There is no ${given.rest}.`);

  const same = [];
  const open = [];
  const asked = new Set();
  const numbered = (group, mark) => ({ ...group, mark, n: state.sections[splitMark(mark).page][splitMark(mark).slot] });
  for (const page of Object.keys(state.sections)) {
    for (const [slot, n] of Object.entries(state.sections[page]).sort((a, b) => a[1] - b[1])) {
      const mark = joinMark(page, slot);
      const having = versions.filter((v) => v.has.has(mark));
      if (!having.length || decided.has(mark) || asked.has(mark)) continue;
      const bar = bars.get(mark);
      const all = [mark, ...(bar?.others ?? []).filter((m) => !decided.has(m) && versions.some((v) => v.has.has(m)))];
      const twice = all.some((m) => clashes.has(m));
      if (all.length > 1 && (twice || !given.rest)) { // one question for the header, whatever each version calls it
        const groups = all.flatMap((m) => (twice ? (clashes.get(m) ?? []).map((id) => ({ ids: [id] })) : groupBy(versions.filter((v) => v.has.has(m)), (v, w) => sameLook(v, w, m))).map((g) => numbered(g, m)));
        open.push({ mark, marks: all, page, slot: bar.role, n, groups, canSkip: !twice && versions.some((v) => !all.some((m) => v.has.has(m))), clash: twice });
        for (const m of all) asked.add(m);
        continue;
      }
      const groups = groupBy(having, (v, w) => sameLook(v, w, mark));
      const everywhere = having.length === versions.length;
      if (everywhere && groups.length === 1 && !clashes.has(mark)) { same.push(mark); continue; }
      if (given.rest && byId.has(given.rest) && !clashes.has(mark)) { decided.set(mark, byId.get(given.rest).has.has(mark) ? given.rest : null); continue; }
      const picked = clashes.get(mark);
      open.push({ mark, marks: [mark], page, slot, n, groups: picked ? picked.map((id) => ({ ids: [id] })) : groups, canSkip: !everywhere && !picked, clash: Boolean(picked) });
    }
  }
  // A page without any section left goes as a whole, unless the user took it from a version that shows it like that.
  const pagesOut = Object.keys(state.sections).filter((page) => {
    const marks = Object.keys(state.sections[page]).map((slot) => joinMark(page, slot)).filter((m) => versions.some((v) => v.has.has(m)));
    const from = byId.get(given.pages?.[page] ?? given.rest);
    return page && marks.length && marks.every((m) => decided.get(m) === null) && !(from && hasPage(from, page));
  });
  const instead = new Map([...decided].filter(([, id]) => id === null).map(([mark]) => [mark, bars.get(mark)?.others.find((m) => decided.get(m))]).filter(([, m]) => m));
  return { decided, pagesOut, same, open, problems, instead };
}

// ---------- questions, in the exact shape the AskUserQuestion tool takes ----------

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function question(text, header, options) {
  const shown = options.length > 4 ? options.slice(0, 4) : options;
  const more = options.slice(4).map((o) => o.label).join(', ');
  return { question: more ? `${text} (Also possible: ${more}.)` : text, header: cut(header, 12), multiSelect: false, options: shown };
}

export function questionsFor(plan, versions, picks) {
  const name = (id) => versions.find((v) => v.id === id)?.name ?? '';
  const alike = (ids) => (ids.length > 1 ? `Looks the same in ${ids.join(' and ')}` : name(ids[0]) || ids[0]);
  const ask = (o) => {
    const what = `${title(o.slot)} section${o.page ? ` on the ${o.page} page` : ''}`;
    const num = (g) => label('', g.ids[0], g.n ?? o.n);
    const skip = { label: 'Leave it out', description: `The new version has no ${what}` };
    if (o.canSkip && o.groups.length === 1) {
      const { ids } = o.groups[0];
      return question(`The ${what} is only in ${ids.join(' and ')}. Should the new version have it?`, title(o.slot), [{ label: `Include ${num(o.groups[0])}`, description: `From ${ids[0]} ${name(ids[0])}`.trim() }, skip]);
    }
    const options = o.groups.map((g) => ({ label: `${num(g)} from ${g.ids[0]}`, description: alike(g.ids) }));
    if (o.canSkip) options.push(skip);
    return question(o.clash ? `You picked ${o.groups.map(num).join(' and ')}. Both are the ${what}. Which one?` : `Which ${what} should it have?`, title(o.slot), options);
  };
  // Pages the user said nothing about get one question each, instead of one for every section on them.
  const touched = new Set(picks.map((p) => p.page));
  const pages = [...new Set(plan.open.map((o) => o.page))].filter((p) => !touched.has(p));
  const single = plan.open.filter((o) => touched.has(o.page));
  const partsOf = (page) => plan.open.filter((o) => o.page === page);
  const askPage = (page) => {
    const what = `${page || 'home'} page`;
    const having = versions.filter((v) => hasPage(v, page));
    const groups = groupBy(having, (v, w) => partsOf(page).every(({ mark }) => sameLook(v, w, mark) || (!v.has.has(mark) && !w.has.has(mark))));
    const everywhere = having.length === versions.length;
    const options = groups.map(({ ids }) => ({ label: groups.length > 1 ? ids[0] : `Yes, from ${ids[0]}`, description: alike(ids) }));
    if (!everywhere) options.push({ label: 'Leave it out', description: `The new version has no ${what}` });
    if (partsOf(page).length > 1) options.push({ label: 'Choose by section', description: 'Decide for each section of this page' });
    const only = `The ${what} is only in ${having.map((v) => v.id).join(' and ')}.`;
    return question(everywhere ? `You did not mention the ${what}. Which version should it come from?` : `${only} ${groups.length > 1 ? 'Which one should the new version have?' : 'Should the new version have it?'}`, page || 'Home', options);
  };
  // Taking everything from one version leaves out what that version does not have. The user should see that first.
  const allFrom = (v, items, label) => {
    const lost = [...new Set(items.filter((o) => !o.marks.some((m) => v.has.has(m))).map((o) => (hasPage(v, o.page) ? `${title(o.slot)}${o.page ? ` on the ${o.page} page` : ''}` : `the ${o.page} page`)))];
    return { label, description: cut(`${v.name || v.id}${lost.length ? `. Without: ${lost.join(', ')}` : ''}`, 160) };
  };
  const asked = single.map(ask);
  const everyPage = pages.map(askPage);
  const many = pages.length > 3;
  if (many) {
    asked.push(question(`You did not mention these pages: ${pages.map((p) => p || 'home').join(', ')}. Which version should they come from?`, 'Other pages', [...versions.map((v) => allFrom(v, pages.flatMap(partsOf), v.id)), { label: 'Page by page', description: 'Decide for each page' }]));
  } else asked.push(...everyPage);
  // Many open sections: let the user settle them in one go, if they want to.
  const first = asked.length > 4 ? question(
    `You did not mention ${asked.length} parts of the site: ${[...single.map((o) => title(o.slot)), ...pages.map((p) => `the ${p || 'home'} page`)].join(', ')}. Where should they come from?`,
    'The rest',
    [{ label: 'Choose one by one', description: 'Decide for each of them' }, ...versions.map((v) => allFrom(v, plan.open, `All from ${v.id}`))],
  ) : null;
  return { first, asked, byPage: many ? everyPage : [], bySection: pages.map(partsOf).filter((parts) => parts.length > 1).flat().map(ask) };
}

// Most used version first. Ties go to the lower number.
const number = (id) => Number(id.slice(1));
const uses = (decided) => { const count = new Map(); for (const id of decided.values()) if (id) count.set(id, (count.get(id) ?? 0) + 1); return count; };
export const byUse = (decided) => [...uses(decided)].sort((a, b) => b[1] - a[1] || number(a[0]) - number(b[0])).map(([id]) => id);

// The version a mix starts from. It gets the look that most of its sections have, or the original one if there is a tie, and
// of the versions with that look it is the one with the most sections. A section that is the same in every version counts for
// the original. looks: version id -> the version where its look began
export function baseOf({ decided, same }, looks) {
  const picked = uses(decided);
  const all = new Map(picked);
  if (same.length || !all.size) all.set('v1', (all.get('v1') ?? 0) + same.length);
  const byLook = new Map();
  for (const [id, n] of all) byLook.set(looks.get(id), (byLook.get(looks.get(id)) ?? 0) + n);
  const [[main]] = [...byLook].sort((a, b) => b[1] - a[1] || number(a[0]) - number(b[0]));
  return [...all].filter(([id]) => looks.get(id) === main).sort((a, b) => b[1] - a[1] || (picked.get(b[0]) ?? 0) - (picked.get(a[0]) ?? 0) || number(a[0]) - number(b[0]))[0][0];
}

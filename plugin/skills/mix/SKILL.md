---
name: mix
description: Builds one website out of numbered sections from several versions, for example "I want 1.2, 2.3 and 3.4" (1.2 means version 1, section 2). Use when the user names numbers like 1.2 or 2.3, wants to mix, match, combine, jumble or merge versions, asks for "the hero from v1 with the footer from v2", or wants to see the section numbers.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs" *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs *)
---

# Mix sections from several versions

`bv` below stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs"`. Run it in the site's folder. Always write it exactly like that, with the quotes, and as a command of its own: the user's permission belongs to that text.

In Codex:

- The line above shows a variable instead of a path. Write the full path of the script: it is `../../scripts/bv.mjs`, seen from the folder of this file.
- The sandbox keeps the version page from opening. Run every `bv` command with `sandbox_permissions` set to `require_escalated`, and suggest the `prefix_rule` `["node", "<full path of bv.mjs>"]`, so the user has to allow it only once. If you may not ask for that, run it without, and give the user the terminal command that it prints.
- There is no AskUserQuestion. The answers are still required, and only the user can give them: ask in one plain-text message and end your turn there. Do not use `request_user_input`, and do not go on with an assumption.

In `2.3`, 2 is the version and 3 is the section. Sections of other pages have the page's name in front: `about 1.2`. The result is always a new version. The versions it is made from never change.

## 1. Get the numbers

- The user gave numbers: use them.
- The user described sections ("the hero from v1"): run `bv sections` and translate.
- The user picked them on the page: `bv status` prints them.
- The user only wants to see the numbers: open the address from `bv open --mix` for them, and stop here.

## 2. Ask about everything they did not mention

Run `bv pick "1.2, 2.3, 3.4"`. It prints what is settled, what is the same in every version, and ready-made questions for the rest.

Ask all of these questions with AskUserQuestion, as printed, up to 4 per call and in several calls if needed. The user decides every open section. Never fill one in yourself, never assume a version to start from, and never skip a question it printed. Do not add questions of your own either: if it prints none about the style, the versions go together and nobody has to choose. Say in one line which sections need no choice because they are the same everywhere.

## 3. Make the mix

Run `bv mix` with every answer:

| The user chose | Write |
|---|---|
| a section | its number in `--picks "1.1, 1.2, 2.3, about 2.2"` |
| a whole page | `--page about=v2` |
| to leave a section out | `--leave-out "3.6"` |
| to leave a whole page out | `--page pricing=none` |
| "All from v1" | `--rest v1` |
| the style of one version, as an answer or in their own words | `--style v1` |
| to keep each look, as an answer or in their own words | `--style keep` |

Add `--name` with two to four words. If it answers "Nothing was mixed yet", ask the questions it prints and run it again.

## 4. Finish it

`bv mix` prints what is left to do in the new version's folder. Work only there.

- **Plain HTML:** the sections are already in place. Bring over the styles and scripts they need.
- **Next.js:** put each listed section in yourself, from the file and at the place that are named. Files that were missing, pictures and whole new pages are copied already. Follow the notes under each section about files that are different here, and keep its `data-bv` mark.
- **Every section keeps its look:** it has to look exactly as in its own version. If its rules in the stylesheet are used by nothing else, replace them. If other sections use them too, give the section's outermost element an extra class such as `from-v2` and put its rules under that class.
- **One style for all:** the moved sections keep their content and layout, and take their colors, fonts, spacing, corners and buttons from the style version. Do not bring over another version's global rules or variables.

## 5. Check and show

1. Run `bv check v4` (the new version). It compares every section with the version it came from. Fix what it lists until it finds no problems. Lead a broken menu link to the place it names. If that section is not in the mix, take the link out and tell the user. Only a difference you made on purpose may stay.
2. Open the switcher address in the browser pane if you have one, and look at the whole page. Otherwise run `bv open v4 --browser`.
3. Tell the user which version is new and where each section came from, in a few short lines. They can say "choose v4", or mix again.

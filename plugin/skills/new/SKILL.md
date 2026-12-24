---
name: new
description: Puts a design change into a new version of the website (v2, v3 and so on) and keeps the current one, so the user can flip between them live and pick the best. Use before editing whenever a website already exists and the user asks for a new style, look, theme, layout, hero, header, footer, section or component, a redesign, "another version" or "something different", even if they never mention versions. It asks first whether to make a new version or change the current one. Not for a brand new site, typos, text corrections or bug fixes.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs" *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs *)
---

# Make a new version

`bv` below stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs"`. Run it in the site's folder. Always write it exactly like that, with the quotes, and as a command of its own: the user's permission belongs to that text.

In Codex:

- The line above shows a variable instead of a path. Write the full path of the script: it is `../../scripts/bv.mjs`, seen from the folder of this file.
- The sandbox keeps the version page from opening. Run every `bv` command with `sandbox_permissions` set to `require_escalated`, and suggest the `prefix_rule` `["node", "<full path of bv.mjs>"]`, so the user has to allow it only once. If you may not ask for that, run it without, and give the user the terminal command that it prints.
- There is no AskUserQuestion. The answers are still required, and only the user can give them: ask in one plain-text message and end your turn there. Do not use `request_user_input`, and do not go on with an assumption.

## 1. Look

Run `bv status`. If it says there is no website here or that the site is built with something it does not support, tell the user in one sentence and do their change the normal way.

## 2. Ask

Skip this step only if the user already asked for a version ("another version", "keep the old one", "v2") or typed this command themselves.

Ask one question with AskUserQuestion, before any file is edited:

- No versions yet: "Make this a new version, or change your current design?"
  - "New version (v2)": Your current design stays as v1. You can flip between both and pick one.
  - "Change the current design": The old design is not kept.
- Versions exist: "Make this v3, or change v2?" with the real numbers.
  - "New version (v3)": v2 stays as it is.
  - "Change v2"

If they want the current design changed: make the change in the site itself when there are no versions, or in the current version's folder when there are. Then you are done with this skill.

## 3. Make the copy

Run `bv new --name "Bold hero"`, with two to four words for what will be different. It copies the current version. Add `--from v1` to start from another one.

On a Next.js site the first run asks you to name the sections. Follow what it prints: read the pages, then run the command it shows with your list. That command writes the marks itself, so do not edit v1.

## 4. Make the change

Work only in the folder that `bv new` printed.

- Each section carries a mark such as `data-bv="hero"` on its outermost element. It is the section's number, so keep it. When you replace a section, give the new element the same mark.
- A kind of section that did not exist before gets a mark with a new name: `data-bv="pricing"`, or `data-bv="about/pricing"` on the About page. A page's sections start with the page's name.
- Never use `data-bv` in CSS or JavaScript. The marks are removed at the end.
- Install new packages inside that folder, so the other versions do not change.
- Do not start a dev server. The switcher runs every version.

Any other design skill can be used for the design itself, inside this folder.

## 5. Check and show

1. Run `bv check` and fix what it lists. It also prints the numbers of new sections.
2. Open the switcher address that `bv new` printed in the browser pane if you have one, and look at the result. Otherwise run `bv open --browser`.
3. Tell the user in a few short lines: which version is new, that the tabs at the bottom of the page flip between versions (keys 1, 2, 3, and 0 for all), and what they can say next: "choose v2", "make another version", or section numbers to mix, like "1.2 and 2.3". Only name numbers that `bv` printed.

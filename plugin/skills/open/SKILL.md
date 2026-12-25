---
name: open
description: Opens the live page with the version tabs, where the user flips between website versions or sees them all side by side. Use when the user wants to see, compare, flip between or list versions, or when the version page does not load. Also renames, deletes or unlocks a version, marks one as a completely different look, and turns the offer to make versions on or off for a project.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs" *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs *)
---

# Show the versions

`bv` below stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs"`. Run it in the site's folder. Always write it exactly like that, with the quotes, and as a command of its own: the user's permission belongs to that text.

In Codex:

- The line above shows a variable instead of a path. Write the full path of the script: it is `../../scripts/bv.mjs`, seen from the folder of this file.
- The sandbox keeps the version page from opening. Run every `bv` command with `sandbox_permissions` set to `require_escalated`, and suggest the `prefix_rule` `["node", "<full path of bv.mjs>"]`, so the user has to allow it only once. If you may not ask for that, run it without, and give the user the terminal command that it prints.

Run `bv open`, or `bv open v2` for one version, or `bv open --mix` to show the section numbers. It starts the page if needed and prints its address. Open that address in the browser pane if you have one. Otherwise run it again with `--browser`.

| The user wants | Run |
|---|---|
| a list of versions | `bv status` |
| a better name | `bv rename v2 "Calm blue"` |
| a version gone | `bv delete v3`, after they confirm |
| to work on another version | `bv use v1` |
| other colors or fonts for a whole version after it was made | `bv look v2 new`, then change them on every page (`bv look v2 same`: those of the site again) |
| the same fix in every version | `bv use all`, make the edit in each version's folder, then `bv use v2` again |
| the page stopped | `bv stop` |
| no more offers to make versions here | `bv ask off` (and `bv ask on`) |

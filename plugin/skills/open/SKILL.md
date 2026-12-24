---
name: open
description: Opens the live page with the version tabs, where the user flips between website versions or sees them all side by side. Use when the user wants to see, compare, flip between or list versions, or when the version page does not load. Also renames, deletes or unlocks a version, and turns the offer to make versions on or off for a project.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs" *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs *)
---

# Show the versions

`bv` below stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs"`. Run it in the site's folder. Always write it exactly like that, with the quotes, and as a command of its own: the user's permission belongs to that text.

Run `bv open`, or `bv open v2` for one version, or `bv open --mix` to show the section numbers. It starts the page if needed and prints its address. Open that address in the browser pane if you have one. Otherwise run it again with `--browser`.

| The user wants | Run |
|---|---|
| a list of versions | `bv status` |
| a better name | `bv rename v2 "Calm blue"` |
| a version gone | `bv delete v3`, after they confirm |
| to work on another version | `bv use v1` |
| the same fix in every version | `bv use all`, make the edit in each version's folder, then `bv use v2` again |
| the page stopped | `bv stop` |
| no more offers to make versions here | `bv ask off` (and `bv ask on`) |

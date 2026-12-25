---
name: choose
description: Makes one version the real website and ends the comparison. Puts its files in place of the site's own, packs the other versions away, and removes the version bar and the section numbers. Use when the user settles on a version ("choose v2", "go with v3", "use this one", "keep the original"), or wants the packed versions back afterwards.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs" *)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs *)
---

# Choose the best version

`bv` below stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/bv.mjs"`. Run it in the site's folder. Always write it exactly like that, with the quotes, and as a command of its own: the user's permission belongs to that text.

In Codex:

- The line above shows a variable instead of a path. Write the full path of the script: it is `../../scripts/bv.mjs`, seen from the folder of this file.
- The sandbox keeps the version page from opening. Run every `bv` command with `sandbox_permissions` set to `require_escalated`, and suggest the `prefix_rule` `["node", "<full path of bv.mjs>"]`, so the user has to allow it only once. If you may not ask for that, run it without, and give the user the terminal command that it prints.

1. Be sure which version is meant. "The original" is v1. If "this one" could mean two versions, ask.
2. Run `bv choose v2`. Only what this version really changed is written to the site.
   - It checks the version first. If it stops because something is missing, doubled or broken, fix that and run it again. If the user wants it as it is, tell them what is wrong, and add `--anyway` only after they said yes to that.
   - If it stops because a file was edited in both places, do what it prints: bring the site's own change into the version, then run it again with `--merged`. Ask the user if the two changes contradict each other.
3. If it says that package.json changed, run the project's install command in the site's folder.
4. Tell the user in a few short lines: which version is now the site, how many files changed, that nothing was committed, and that the other versions are packed away and can be brought back by asking. If it names colors or fonts that the site does not have, tell them that too, and offer to change it.

To bring them back, run `bv restore`. All versions and the bar return, and another one can be chosen.

# Best version: the guide

Try a new design for your website without losing the old one. For the short tour with pictures, see the [front page](../README.md).

When you ask Claude Code or Codex for a design change, this plugin offers to make it as a **new version** (v2, v3 and so on). The version you had stays as it is. A bar at the bottom of the page lets you flip between them live, and you can build one website out of the best sections of each.

## What you need

- Claude Code or Codex, and Node.js 18 or newer (tested with 18, 24 and 25)
- A website made with **plain HTML** or **Next.js** (tested with Next.js 14 and 16)

There is nothing else to install. The plugin has no dependencies and sends nothing to the internet.

## Install in Claude Code

Type these two lines in Claude Code, one after the other:

```text
/plugin marketplace add msaisreekar/best-version
```

```text
/plugin install best-version@best-version
```

Or run the same in a terminal:

```bash
claude plugin marketplace add msaisreekar/best-version
```

```bash
claude plugin install best-version@best-version
```

Then start a new session in your website's folder.

When you install it, Claude Code tells you that a hook reads every prompt you send. That is how the plugin notices a design request: it looks for words like "redesign" or "new hero". This happens on your computer. It keeps nothing, sends nothing to the internet, and only leaves Claude a short note. A second hook runs before Claude edits a file, to protect the versions that should not change.

To get the newest version of the plugin later:

```bash
claude plugin marketplace update best-version
```

```bash
claude plugin update best-version@best-version
```

To remove it:

```bash
claude plugin uninstall best-version@best-version
```

To try it for one session without installing, download the project and start Claude Code in your website's folder with the project's `plugin` folder. Replace `/path/to` with the place where you put it:

```bash
claude --plugin-dir "/path/to/best-version/plugin"
```

## Install in Codex

Run these two lines in a terminal, one after the other:

```bash
codex plugin marketplace add msaisreekar/best-version
```

```bash
codex plugin add best-version@best-version
```

Then start Codex in your website's folder. It says that two hooks need review: choose **Trust all and continue**, or **Review hooks** to look at them first. Codex runs no hook that you have not approved, and it asks again when an update changes one. Later you find them with `/hooks`.

- The **first hook** reads your prompts and notices a design request, just as in Claude Code. Without it, Codex may still think of the plugin by itself, but it does not always. You can call it by name at any time: `$best-version:new`.
- The **second hook** protects the versions that should not change.

Codex also asks whether it may run a command that starts with `node .../bv.mjs`. That is the command that makes, shows and mixes the versions. It has to run outside the sandbox of Codex, because a page on your computer cannot open from inside it. Choose "Yes, and don't ask again" and the question comes only once, until the next update. If you say no, the versions are still made, and Codex gives you a line to open the page yourself.

To get the newest version of the plugin later:

```bash
codex plugin marketplace upgrade best-version
```

To remove it:

```bash
codex plugin remove best-version@best-version
```

## How to use it

Just talk to Claude or Codex in your website's folder.

| Say | What happens |
|---|---|
| "make the hero bolder" | The question: new version, or change the current one? |
| "another version, from the original" | A new version that starts from v1 |
| "another version, in dark green" | A new version with other colors, on every page |
| "show me the versions" | Opens the page with the version bar |
| "I want 1.2, 2.3, 3.4" | Mixes these sections into a new version |
| "choose v3" | v3 becomes your website, the others are packed away |
| "bring the versions back" | Unpacks them again |

You can also call it by name:

| Claude Code | Codex |
|---|---|
| `/best-version:new` | `$best-version:new` |
| `/best-version:open` | `$best-version:open` |
| `/best-version:mix` | `$best-version:mix` |
| `/best-version:choose` | `$best-version:choose` |

The plugin only speaks up for design changes in a website that already exists. It stays quiet for typos, bug fixes and brand new sites. To turn the offers off in one project, say "stop offering versions here".

### Same website, other design

A new version keeps the colors and fonts of your website. What changes is the layout, the components and the motion, and only in the part you asked about. So the versions go together, and you can take a section from any of them.

For other colors or fonts, just ask: "another version, in dark green". That version gets them on every page, and a dot in two colors marks it in the bar, and also the versions made from it. If you ask for one more version after that, you are asked which one it should start from.

Before you see a new version, Claude or Codex looks for colors your site does not have, for sections that changed although you did not ask for it, and at how it looks on a phone. A picture that does not go with the page is not changed without asking: you are told.

### The version bar

- Click **v1**, **v2**, **v3**, or press `1`, `2`, `3`. You stay on the same page, at the same spot.
- **See all** (or `0`) shows every version side by side, scrolling together.
- **Mix** puts a number on every section. Click the ones you like, then press **Copy for Claude** (or **Copy for Codex**) and paste.
- **Width** shows the page as on a phone, a tablet or a desktop.

### Mixing by number

In `2.3`, the 2 is the version and the 3 is the section. So `1.2, 2.3, 3.4` means: section 2 of v1, section 3 of v2, section 4 of v3. On other pages the page's name comes first: `about 1.2`.

- Mixing works as soon as there are two versions.
- **Sections you do not mention are never guessed.** You are asked which version each one should come from. Sections that are the same in every version are not asked about.
- **A mix has one set of colors and fonts:** those that most of its sections have. If there is a tie, it is the ones of your original site. A section from another version keeps its layout and shape, and takes on these colors. If you want it differently, say so: "use the colors of v2" or "let every section keep its own colors".
- **One header, one footer, everything in its place.** A mix is checked before you see it: no section missing, doubled or in the wrong order, no link that leads nowhere, and no color that does not belong. The header still counts as the header if a version built it in another way.
- A mix is always saved as a new version. Nothing you mixed from is changed.
- A section keeps its number, also when others are added or removed.

## Good to know

- **Where things are.** Versions live in `.best-version/` inside your project, each one a full copy. Git ignores that folder. Other tools do not know about it, so leave `.best-version` out when you upload the project folder by hand or deploy it with a command such as `vercel`.
- **Your real website does not change** until you choose a version. If that version is not finished, you are told first, and if it brings a color that your site did not have, you are told as well. Then only the files that this version changed are written, and nothing is committed for you. If you edited the same file yourself in the meantime, it stops and says so instead of overwriting it.
- **Permission questions.** Claude Code and Codex may ask before they run the plugin's command (`node .../bv.mjs`). That is the command that makes, shows and mixes the versions.
- **Secrets.** Files such as `.env.local` are shared by all versions, not copied. If one is made for a single version, it goes along when you choose that version.
- **Your own server.** The version page runs its own servers, only on your computer. It does not touch the one you may have running.

## Limits

- Other frameworks, such as Astro, Vite, Vue or WordPress, are not supported yet. There, everything simply works without versions.
- All versions of a Next.js site run at the same time, so many versions at once need memory. Delete the ones you are done with.
- Versions share the outside world. If your site writes to a database, all versions write to the same one.
- Built and tested on a Mac, with the browser engines of Chrome, Safari and Firefox. The automatic tests pass on Linux and Windows too, but the version page itself has not been looked at there yet.
- In Codex, it was tried in the command line on a Mac, not yet in the desktop app or on Windows. An automatic test also runs it inside the newest Codex on Linux.
- While versions exist, tools that go through the whole project, such as a linter or a test runner, see the copies too.
- While versions exist, the editing tools of Claude and Codex are kept away from the original files. A shell command could still change them. If that happens, nothing is overwritten: you are told when you choose a version.

## For developers

```bash
cd plugin
```

```bash
node --test tests/*.test.mjs
```

These tests cover the command and the server. They do not open a browser, so look at the version page yourself after a change in `plugin/web/`. GitHub runs them on Linux and Windows after every change to the plugin.

`tests/codex.test.mjs` runs the plugin inside the real Codex, with a stand-in for the model. It needs the `codex` command and is skipped without it. It uses a settings folder of its own, so it costs nothing and leaves your Codex alone.

| Folder | What is in it |
|---|---|
| `plugin/skills/` | What Claude and Codex are told: new, mix, choose, open |
| `plugin/hooks/` | Notices design requests, and guards the versions that should not change. `hooks.json` is for Claude Code, `codex.json` for Codex |
| `plugin/.claude-plugin/`, `plugin/.codex-plugin/` | What each of the two shows about the plugin. A test makes sure that they agree |
| `plugin/scripts/bv.mjs` | The command behind it all. Run it without arguments for help |
| `plugin/scripts/server.mjs` | The page with the version bar |
| `plugin/scripts/lib/` | Copying, numbering, comparing and mixing |
| `plugin/web/` | The version bar and the number labels |
| `media/` | The pictures and the film on the front page |

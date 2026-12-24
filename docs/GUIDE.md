# Best version: the guide

Try a new design for your website without losing the old one. For the short tour with pictures, see the [front page](../README.md).

When you ask Claude Code for a design change, this plugin offers to make it as a **new version** (v2, v3 and so on). The version you had stays as it is. A bar at the bottom of the page lets you flip between them live, and you can build one website out of the best sections of each.

## What you need

- Claude Code, and Node.js 18 or newer (tested with 18, 24 and 25)
- A website made with **plain HTML** or **Next.js** (tested with Next.js 14 and 16)

There is nothing else to install. The plugin has no dependencies and sends nothing to the internet.

## Install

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

## How to use it

Just talk to Claude in your website's folder.

| Say | What happens |
|---|---|
| "make the hero bolder" | Claude asks: new version, or change the current one? |
| "another version, from the original" | A new version that starts from v1 |
| "show me the versions" | Opens the page with the version bar |
| "I want 1.2, 2.3, 3.4" | Mixes these sections into a new version |
| "choose v3" | v3 becomes your website, the others are packed away |
| "bring the versions back" | Unpacks them again |

You can also type `/best-version:new`, `/best-version:open`, `/best-version:mix` and `/best-version:choose`.

The plugin only speaks up for design changes in a website that already exists. It stays quiet for typos, bug fixes and brand new sites. To turn the offers off in one project, say "stop offering versions here".

### The version bar

- Click **v1**, **v2**, **v3**, or press `1`, `2`, `3`. You stay on the same page, at the same spot.
- **See all** (or `0`) shows every version side by side, scrolling together.
- **Mix** puts a number on every section. Click the ones you like, then press **Copy for Claude** and paste.
- **Width** shows the page as on a phone, a tablet or a desktop.

### Mixing by number

In `2.3`, the 2 is the version and the 3 is the section. So `1.2, 2.3, 3.4` means: section 2 of v1, section 3 of v2, section 4 of v3. On other pages the page's name comes first: `about 1.2`.

- Mixing works as soon as there are two versions.
- **Sections you do not mention are never guessed.** Claude asks which version each one should come from. Sections that are the same in every version are not asked about.
- If the versions have different styles, Claude also asks whether one style should cover the whole page or each section keeps its own look.
- A mix is always saved as a new version. Nothing you mixed from is changed.
- A section keeps its number, also when others are added or removed.

## Good to know

- **Where things are.** Versions live in `.best-version/` inside your project, each one a full copy. Git ignores that folder. Other tools do not know about it, so leave `.best-version` out when you upload the project folder by hand or deploy it with a command such as `vercel`.
- **Your real website does not change** until you choose a version. Then only the files that this version changed are written, and nothing is committed for you. If you edited the same file yourself in the meantime, it stops and says so instead of overwriting it.
- **Permission questions.** Claude Code may ask before it runs the plugin's command (`node .../bv.mjs`). That is the command that makes, shows and mixes the versions.
- **Secrets.** Files such as `.env.local` are shared by all versions, not copied. If one is made for a single version, it goes along when you choose that version.
- **Your own server.** The version page runs its own servers, only on your computer. It does not touch the one you may have running.

## Limits

- Other frameworks, such as Astro, Vite, Vue or WordPress, are not supported yet. There Claude simply works without versions.
- All versions of a Next.js site run at the same time, so many versions at once need memory. Delete the ones you are done with.
- Versions share the outside world. If your site writes to a database, all versions write to the same one.
- Built and tested on a Mac, with the browser engines of Chrome, Safari and Firefox. The automatic tests pass on Linux and Windows too, but the version page itself has not been looked at there yet.
- While versions exist, tools that go through the whole project, such as a linter or a test runner, see the copies too.
- While versions exist, Claude's editing tools are kept away from the original files. A shell command could still change them.

## For developers

```bash
cd plugin
```

```bash
node --test tests/*.test.mjs
```

These tests cover the command and the server. They do not open a browser, so look at the version page yourself after a change in `plugin/web/`. GitHub runs them on Linux and Windows after every change to the plugin.

| Folder | What is in it |
|---|---|
| `plugin/skills/` | What Claude is told: new, mix, choose, open |
| `plugin/hooks/` | Notices design requests, and guards the versions that should not change |
| `plugin/scripts/bv.mjs` | The command behind it all. Run it without arguments for help |
| `plugin/scripts/server.mjs` | The page with the version bar |
| `plugin/scripts/lib/` | Copying, numbering, comparing and mixing |
| `plugin/web/` | The version bar and the number labels |
| `media/` | The pictures and the film on the front page |

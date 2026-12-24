# Best version

Try a new design for your website without losing the old one.

When you ask Claude Code for a design change, this plugin offers to make it as a **new version** (v2, v3 and so on). The version you had stays as it is. A bar at the bottom of the page lets you flip between them live, and you can build one website out of the best sections of each.

## What you need

- Claude Code, and Node.js 18 or newer (tested with 24 and 25)
- A website made with **plain HTML** or **Next.js** (tested with Next.js 14 and 16)

There is nothing else to install. The plugin has no dependencies and sends nothing to the internet.

## Install

In these commands, replace `/path/to/best-version` with the place where this folder is on your computer. Keep the quotes, in case that place has spaces in its name.

Try it for one session, without installing. Run this in your website's folder:

```bash
claude --plugin-dir "/path/to/best-version"
```

Or install it for good, for all your websites:

```bash
claude plugin marketplace add "/path/to/best-version"
```

```bash
claude plugin install best-version@best-version
```

The installed plugin runs from this folder, so keep the folder. If you move it, run the first of these two commands again with the new place.

To remove it later: `claude plugin uninstall best-version@best-version`.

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
- Built and tested on a Mac, with the browser engines of Chrome, Safari and Firefox. Linux should work. Windows has not been tested.
- While versions exist, tools that go through the whole project, such as a linter or a test runner, see the copies too.
- While versions exist, Claude's editing tools are kept away from the original files. A shell command could still change them.

## For developers

```bash
node --test tests/*.test.mjs
```

These tests cover the command and the server. They do not open a browser, so look at the version page yourself after a change in `web/`.

| Folder | What is in it |
|---|---|
| `skills/` | What Claude is told: new, mix, choose, open |
| `hooks/` | Notices design requests, and guards the versions that should not change |
| `scripts/bv.mjs` | The command behind it all. Run it without arguments for help |
| `scripts/server.mjs` | The page with the version bar |
| `scripts/lib/` | Copying, numbering, comparing and mixing |
| `web/` | The version bar and the number labels |

<img src="media/banner.webp" alt="Best version. Compare, mix and choose website versions in Claude Code and Codex. Beside the name, a website in the shape of an ice pop, made of sections with the numbers 1.2, 2.3, 3.4 and 3.5.">

<h1 align="center">Try a new design without losing the old one</h1>

<p align="center">
  You ask Claude Code or Codex to make your website bolder. It does. But was the old one better?<br>
  <b>Best version</b> is a plugin that keeps both, side by side, and lets you build one site from the best parts.
</p>

<p align="center">
  <a href="#install">Install</a> &nbsp;|&nbsp;
  <a href="#how-it-works">How it works</a> &nbsp;|&nbsp;
  <a href="docs/GUIDE.md">Guide</a> &nbsp;|&nbsp;
  <a href="#contribute">Contribute</a> &nbsp;|&nbsp;
  <a href="#sponsor-this-project">Sponsor</a>
</p>

<a href="media/best-version.mp4?raw=true"><img src="media/film-preview.webp" alt="Silent preview of the film: someone asks for a bolder website, Claude asks whether to make it a new version, the page flips between three versions, sections are picked by number, and the finished mix becomes the website."></a>

<p align="center">
  The whole idea in 44 seconds. This preview is silent, so <a href="media/best-version.mp4?raw=true">download the film</a> (7 MB) to hear it too.
</p>

<p align="center">
  <a href="https://github.com/sponsors/msaisreekar"><img src="media/sponsor.webp" height="48" alt="Sponsor this project"></a>
  &nbsp;
  <a href="https://buymeacoffee.com/saisreekar"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="48" alt="Buy me a coffee"></a>
</p>

## Install

It works in Claude Code and in Codex. You also need Node.js 18 or newer.

### Claude Code

Type these two lines in Claude Code, one after the other:

```text
/plugin marketplace add msaisreekar/best-version
```

```text
/plugin install best-version@best-version
```

Then start a new session in your website's folder and ask for a change.

### Codex

Run these two lines in a terminal, one after the other:

```bash
codex plugin marketplace add msaisreekar/best-version
```

```bash
codex plugin add best-version@best-version
```

Then start Codex in your website's folder. It asks about two new hooks: choose **Trust all and continue**, or look at them first. One notices when you ask for a new design, the other protects the versions you keep. Now ask for a change.

## How it works

The ice pop shop in these pictures is made up, but its versions were made with the plugin. The bar, **See all** and **Mix** are real. Claude's questions are redrawn, word for word. In Codex it works the same way, only the questions come as normal messages.

### 1. Ask for a change

Say what you want in your own words. It asks first: make this a new version, or change the design you have? A new version keeps your colors and fonts, unless you ask for others.

<img src="media/1-ask.webp" alt="Now Claude asks first. The request is: make my website bolder and more playful. Claude's question: Make this a new version, or change your current design? The answers: New version (v2), your current design stays as v1. Or: Change the current design, the old design is not kept.">

### 2. Flip between versions

Press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>, or click the tabs at the bottom. The page changes live, and you stay at the same spot.

<img src="media/2-flip.webp" alt="A moving picture. The flavours section of the ice pop shop changes between v1 Original, v2 Big shapes and v3 Poster. All three have the same colors. The bar at the bottom shows which version is open.">

### 3. See them all at once

**See all** puts every version side by side. Scroll one, and the others follow.

<img src="media/3-see-all.webp" alt="Three versions of the same section side by side, all in the same colors: v1 Original as a simple row, v2 Big shapes with columns in the shape of ice pops, and v3 Poster as a menu board.">

### 4. Pick the parts you like

Every section gets a number. In `2.3`, the 2 is the version and the 3 is the section. Click your favourites and press **Copy for Claude** (in Codex: **Copy for Codex**), or just type "I want 1.2, 2.3, 3.4".

<img src="media/4-mix.webp" alt="The Mix panel beside the page. A grid lists Header, Hero, Flavours, Story and Footer for v1, v2 and v3. The numbers 1.2, 2.3 and 3.4 are picked. Below: Not picked on this page: Header, Footer. Claude will ask you about these. Your mix gets one look: the colors and fonts that most of its sections have. And a button: Copy for Claude.">

### 5. It asks about the rest

You didn't mention the header or the footer? It asks which version they should come from. It never guesses.

<img src="media/5-it-asks.webp" alt="It asks, it never guesses. The request is: I want a website with 1.2, 2.3, 3.4. Claude's question: Which Footer section should it have? The answers: 1.5 from v1, 2.5 from v2, or 3.5 from v3.">

### 6. Your mix is a new version

The parts come together as v4, in one look: the colors and fonts that most of its sections have. Before you see it, it is checked: one header, one footer, no section missing or doubled. Versions 1, 2 and 3 stay exactly as they were, so you can mix as often as you like.

<img src="media/6-new-version.webp" alt="The finished page with a label beside each part: 1.1 Header, 1.2 Hero, 2.3 Flavours, 3.4 Story and 3.5 Footer.">

### 7. Choose the best one

Say "choose v4" and it becomes your real website. The bar and the numbers disappear. The other versions are packed away, in case you want them back.

<img src="media/7-choose.webp" alt="The words choose v4 typed over the finished page, with the version bar still at the bottom.">

## What you can say

| You say | You get |
|---|---|
| "make the hero bolder" | The question: a new version, or change this one? |
| "another version, from the original" | A new version that starts from v1 |
| "show me the versions" | The page with the version bar |
| "I want 1.2, 2.3, 3.4" | A new version made of these sections |
| "choose v3" | v3 as your website, the others packed away |
| "bring the versions back" | All the versions again |

You can also call it by name: `/best-version:new` in Claude Code, `$best-version:new` in Codex. The others are `open`, `mix` and `choose`.

It only speaks up when you want to change the design of a website that already exists. Typos, bug fixes and brand new sites are left alone. For no offers at all in a project, say "stop offering versions here".

## Your website is safe

- **Nothing changes until you choose.** Your real files stay as they are. When you choose a version, only the files it changed are written, and nothing is committed for you.
- **It never overwrites your own edits.** If you changed the same file yourself in the meantime, it stops and tells you.
- **It stays on your computer.** The plugin has no dependencies and sends nothing to the internet.
- **About the hooks.** Claude Code tells you that a hook reads every prompt you send, and Codex asks you to approve it. That is how the plugin notices a design request. It looks for words like "redesign" or "new hero", keeps nothing, and only leaves a short note for Claude or Codex. A second hook protects the versions that should not change.
- **Versions live in `.best-version/`** inside your project. Git ignores that folder. Leave it out if you upload your site by hand.

## What it works with

Websites made with **plain HTML** or **Next.js** (tested with 14 and 16). Astro, Vite, Vue and WordPress are not supported yet; there, everything just works without versions.

It was built and tested on a Mac. The automatic tests pass on Linux and Windows too, but the version page itself has not been looked at on Windows yet. In Codex it was tried in the command line, not yet in the desktop app.

More about every part, and the limits, is in [the guide](docs/GUIDE.md).

## Contribute

Ideas, bug reports and changes are welcome.

- **Something is broken or missing?** [Open an issue](https://github.com/msaisreekar/best-version/issues/new). Say what you asked for, what happened, and whether your site is plain HTML or Next.js.
- **You want to change the code?** Fork the project, make your change, run the tests and open a pull request. There is nothing to install first:

  ```bash
  cd plugin && node --test tests/*.test.mjs
  ```

- **Not sure where to start?** This would help the most: support for Astro or Vite, and a look at the version page on Windows.

[The guide](docs/GUIDE.md#for-developers) shows where everything is.

## Sponsor this project

Best version is free. If it saved a design of yours, you can [sponsor it on GitHub](https://github.com/sponsors/msaisreekar) or [buy me a coffee](https://buymeacoffee.com/saisreekar). A star helps too: that way more people find it.

<p align="center">
  <a href="https://github.com/sponsors/msaisreekar"><img src="media/sponsor.webp" height="48" alt="Sponsor this project"></a>
  &nbsp;
  <a href="https://buymeacoffee.com/saisreekar"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="48" alt="Buy me a coffee"></a>
</p>

## License

[MIT](LICENSE): use it, change it and share it, as long as the copyright line and the license text stay with it. The music and the Pixabay sounds in the film are not covered by this. They keep the licenses of Mixkit and Pixabay.

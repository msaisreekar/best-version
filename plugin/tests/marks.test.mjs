import assert from 'node:assert/strict';
import { test } from 'node:test';
import { relocate } from '../scripts/lib/links.mjs';
import { autoMark, barsOn, elementAt, findMarks, keepBars, markLines, rangeOf, sectionTexts, strip, unmarkedBlocks } from '../scripts/lib/marks.mjs';

const marksOf = (html, ...rest) => findMarks(autoMark(html, ...rest)).map((m) => m.mark);
const page = (body) => `<!DOCTYPE html>\n<html>\n<head><title>x</title></head>\n<body>\n${body}\n</body>\n</html>\n`;

test('a typical landing page gets one mark per section, in order', () => {
  assert.deepEqual(marksOf(page(`
    <header class="site-header"><nav><a href="/">Home</a></nav></header>
    <main>
      <section class="hero"><h1>Hi</h1></section>
      <section id="features"><h2>What you get</h2></section>
      <section class="section testimonials-section"><h2>People</h2></section>
      <section><h2>Simple Pricing, no tricks</h2></section>
    </main>
    <footer>Bye</footer>`)), ['header', 'hero', 'features', 'testimonials', 'simple-pricing-no', 'footer']);
});

test('wrappers, Tailwind classes and plain divs are understood', () => {
  assert.deepEqual(marksOf(page(`
    <div class="min-h-screen bg-white">
      <nav class="fixed top-0 z-50 w-full">Menu</nav>
      <div class="relative px-6 pt-14 lg:px-8"><h1 class="text-6xl">Big</h1></div>
      <div class="py-24 sm:py-32"><h2>Our work</h2></div>
      <div class="py-24 sm:py-32"><h2>Our work</h2></div>
      <footer class="bg-gray-900">x</footer>
    </div>`)), ['nav', 'hero', 'our-work', 'our-work-2', 'footer']);
});

test('text in scripts, comments and attributes is not mistaken for sections', () => {
  const html = page(`<!-- <section class="old">no</section> -->
    <script>document.write("<section class='fake'>no</section>")</script>
    <section class="hero" data-note="a > b"><h1>Real</h1><p>One<p>Two</section>
    <div hidden><p>Template</p></div>
    <SECTION CLASS=team><IMG SRC=a.png></SECTION>`);
  assert.deepEqual(marksOf(html), ['hero', 'team']);
});

test('a second page shares the header and footer and names its own sections', () => {
  const home = autoMark(page('<header>H</header><section class="hero"><h1>A</h1></section><section class="cta">Buy</section><footer>F</footer>'), '');
  const about = page('<header>H, about</header><section class="hero"><h1>B</h1></section><section class="cta">Buy</section><footer>F</footer>');
  assert.deepEqual(marksOf(about, 'about', sectionTexts(home)), ['header', 'about/hero', 'cta', 'footer']);
});

test('a page that has marks only gets the missing ones', () => {
  const html = page('<section data-bv="hero"><h1>A</h1></section><section class="hero"><h2>B</h2></section><section class="faq">C</section>');
  assert.deepEqual(marksOf(html), ['hero', 'hero-2', 'faq']);
  assert.equal(unmarkedBlocks(html).length, 2);
  assert.equal(unmarkedBlocks(autoMark(html, '')).length, 0);
});

test('removing the marks gives back the same bytes', () => {
  for (const html of [
    page('<header\n  class="a">x</header>\r\n<section   id=top >y</section>'),
    Buffer.from(page('<section class="hero"><h1>Café – ünïcödé 日本語 😀</h1></section>')).toString('latin1'),
    '<section>no body tag</section><footer>x</footer>',
    '\ufeff<html><body><p>only text</p></body></html>',
  ]) {
    const marked = autoMark(html, '');
    assert.notEqual(marked, html);
    assert.equal(strip(marked), html);
  }
  assert.equal(strip('<Hero data-bv={"hero"} x="1" /><div data-bv=\'a\' data-bv-other="keep">'), '<Hero x="1" /><div data-bv-other="keep">');
});

test('marks are written on the lines that are named', () => {
  const jsx = ['export const Hero: FC<Props> = () => {', '  return (', '    <section className="hero">', '      <h1>Hi</h1>', '    </section>', '  );', '};', 'export const A = () => <Box id="a" />;', 'const B = () => <>', '<p>x</p></>;'].join('\n');
  const at = (line) => markLines(jsx, [{ name: 'x', line }]);
  assert.match(at(3).text, /<section data-bv="x" className="hero">/);
  assert.equal(at(2).text, at(3).text); // "return (" means the element after it
  assert.match(at(8).text, /<Box data-bv="x" id="a" \/>/);
  assert.match(at(9).problems[0], /fragment/);
  assert.match(at(7).problems[0], /line 7 is not the start/);
  assert.match(at(99).problems[0], /file is shorter/);
  assert.match(at(1).problems[0], /line 1 is not/); // FC<Props> is a type, not an element
  assert.match(markLines(jsx, [{ name: 'a', line: 3 }, { name: 'b', line: 3 }]).problems[0], /a and b are on the same line/);
  assert.equal(strip(at(3).text), jsx);
  assert.equal(markLines(at(3).text, [{ name: 'y', line: 3 }]).text, at(3).text.replace('"x"', '"y"'));
});

test('the source of one section is found in JSX', () => {
  const hero = `<section data-bv="hero" className={open ? "a > b" : 'c'} onClick={() => go(1)}>
        <section className="inner" /><section>x</section>
      </section>`;
  const jsx = `import x from "y";\nexport default () => (<>\n  <Top />\n  ${hero}\n  <section>other</section>\n</>);`;
  assert.equal(elementAt(jsx, findMarks(jsx)[0].index), hero);
  const single = '<div><img data-bv="photo" src="a.png" /> text</div>';
  assert.equal(elementAt(single, findMarks(single)[0].index), '<img data-bv="photo" src="a.png" />');
  assert.equal(elementAt('<p data-bv="x">never closed', 2), '<p data-bv="x">never closed');
});

test('neighbours with the same mark are one section', () => {
  const html = '<body><h1 data-bv="hero">A</h1>\n<p data-bv="hero">B</p><i>c</i><p data-bv="hero">D</p></body>';
  const r = rangeOf(html, 'hero');
  assert.equal(html.slice(r.start, r.end), '<h1 data-bv="hero">A</h1>\n<p data-bv="hero">B</p>');
  assert.equal(r.more, 1);
});

test('links lead to the same place when a section moves to a page in another folder', () => {
  const at = (up) => `<header><a href="${up}index.html">index.html</a><a href="${up}blog/one.html#top">B</a><a href="/about">C</a><a href="https://a.b/c">D</a><a href="#top">E</a><a href='mailto:a@b.c'>F</a>`
    + `<img src=${up}img/a.png srcset="${up}img/a.png 1x, ${up}img/b.png 2x"><p style="background:url('${up}img/c.png')">G</p></header>`;
  assert.equal(relocate(at(''), 'index.html', 'shop/list.html'), at('../'));
  assert.equal(relocate(at('../'), 'shop/list.html', 'index.html'), at(''));
  assert.equal(relocate(at('../'), 'shop/list.html', 'shop/old/list.html'), at('../../'));
  assert.equal(relocate('<a href="./">Home</a>', 'index.html', 'shop/list.html'), '<a href="../">Home</a>');
  assert.equal(relocate(at(''), 'a/b.html', 'a/c.html'), at(''));
});

test('the header and the footer are known, whatever they are built from', () => {
  const bars = (body) => Object.fromEntries([...barsOn(autoMark(Buffer.from(page(body)).toString('latin1'), ''))].map(([mark, role]) => [role, mark]));
  const middle = '<section class="hero"><h1>Hi</h1></section><section class="faq"><h2>Questions</h2></section>';
  assert.deepEqual(bars(`<header>A</header>${middle}<footer>B</footer>`), { header: 'header', footer: 'footer' });
  assert.deepEqual(bars(`<nav class="pill">A</nav>${middle}<div class="site-footer">B</div>`), { header: 'nav', footer: 'footer' });
  assert.deepEqual(bars(`<div class="site-header"><div class="logo">Lamps</div><nav>A</nav></div>${middle}<div class="site-footer"><div class="links">B</div><div class="legal">C</div></div>`), { header: 'header', footer: 'footer' });
  assert.deepEqual(bars(`<div id="main-nav" class="px-4 py-2">A</div>${middle}<div class="footer bg-gray-900 py-8">B</div>`), { header: 'nav', footer: 'footer' });
  assert.deepEqual(bars(`<div class="floating"><nav>A</nav></div>${middle}<div class="closing"><p>© 2026 Lamps</p></div>`), { header: 'floating', footer: 'closing' });
  assert.deepEqual(bars(`<div class="offer">Free shipping</div><header>A</header><nav class="tabs">B</nav>${middle}<footer>C</footer>`), { header: 'header', footer: 'footer' });
  assert.deepEqual(bars(`<header>A</header>${middle}<footer>B</footer><div class="cookie-note">C</div>`), { header: 'header', footer: 'footer' });
  assert.deepEqual(marksOf(page('<div class="site-header">A</div><div class="page-header"><h1>About us</h1></div><div class="site-footer">B</div>'), 'about', new Map([['header', ''], ['footer', '']])), ['header', 'about/hero', 'footer']); // shared by all pages
  // A page can be without them, and a hero that is a <header> with a headline is not the bar at the top.
  assert.deepEqual(bars(middle), {});
  assert.deepEqual(bars('<header class="hero"><h1>Hi</h1></header><section class="faq"><h2>Questions</h2></section>'), {});
});

test('a header that was built anew takes the place of the old one', () => {
  const v1 = autoMark(page('<header>A</header><section class="hero"><h1>Hi</h1></section><footer>B</footer>'), '');
  const now = (html) => marksIn(keepBars(html, autoMark(html, ''), v1));
  const marksIn = (html) => findMarks(html).map((m) => m.mark);
  assert.deepEqual(now(page('<nav class="pill">A</nav><section data-bv="hero"><h1>Hi</h1></section><div class="big-foot">© Lamps</div>')), ['header', 'hero', 'footer']);
  assert.deepEqual(now(page('<nav class="pill">A</nav><header data-bv="header">A</header><section data-bv="hero"><h1>Hi</h1></section><footer data-bv="footer">B</footer>')), ['nav', 'header', 'hero', 'footer']); // the old one is still there
  assert.deepEqual(now(page('<nav data-bv="pill" class="pill">A</nav><section data-bv="hero"><h1>Hi</h1></section><footer data-bv="footer">B</footer>')), ['pill', 'hero', 'footer']); // a mark that somebody wrote stays
});

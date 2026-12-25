// Colors and fonts, however a site writes them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeWithoutPaint, colorOf, configTheme, cssWithoutPaint, htmlWithoutPaint, paintInCss, paintInHtml, paintVariables } from '../scripts/lib/theme.mjs';

test('one color has one name', () => {
  for (const same of ['#FFF', 'white', '#ffffff', '#fffffff0', 'rgb(255, 255, 255)', 'rgb(255 255 255 / 90%)', 'hsl(0 0% 100%)', 'hsla(0, 0%, 100%, 1)']) assert.equal(colorOf(same), '#ffffff', same);
  assert.equal(colorOf('hsl(222 47% 11%)'), '#0f1729');
  assert.equal(colorOf('rgb(255 45 45 / .2)'), '#ff2d2d'); // a soft red is that red
  assert.equal(colorOf('oklch(0.7 0.1 200 / 50%)'), 'oklch(0.7 0.1 200)');
  for (const none of ['rgb(0 0 0 / .2)', '#0000', 'transparent', 'currentColor', 'inherit', 'var(--ink)', 'rgb(var(--ink) / .5)', 'cafe', '#cafe-menu', '12px', '']) assert.equal(colorOf(none), null, none);
});

test('a stylesheet names its colors and fonts', () => {
  const found = (css) => [...paintInCss(css)].sort();
  assert.deepEqual(found('.a { color: red; background: url(red.png) #FFF; border: 1px solid rgb(0 0 255); }'), ['#0000ff', '#ff0000', '#ffffff']);
  assert.deepEqual(found('.a { background-image: linear-gradient(90deg, #111 0%, tomato 90%); }'), ['#111111', '#ff6347']);
  assert.deepEqual(found('.a { font: 600 1.2rem/1.4 "Fraunces", serif; } .b { font-family: Inter, sans-serif } .c { font: inherit }'), ['font Fraunces', 'font Inter']);
  assert.deepEqual(found(':root { --ink: 222 47% 11%; --font-size: 12px; --font-body: "Inter"; --gap: 12px; }'), ['#0f1729', 'font Inter']);
  assert.deepEqual(found('.a { box-shadow: 0 1px 2px #000, 0 0 9px #ff2d2d; }'), ['#ff2d2d']); // any site may have a gray shadow
  assert.deepEqual(found('.a { mask-image: linear-gradient(#000, transparent); -webkit-mask: linear-gradient(red, blue); }'), []); // nobody sees these
  assert.deepEqual(found(':root { --primary: 59 130 246; --accent: 255, 45, 45; --pad: 1 2 3; --inset: 0 0 0; --big: 300 20 30; }'), ['#3b82f6', '#ff2d2d']); // for rgb(var(--primary) / .5)
  assert.deepEqual(found('#cafe { width: 1px } a[href="#fff"] { top: 0 } .tan { left: 0 } .a { transition: color .2s; animation: gold 1s } /* #123456 */'), []);
});

test('a page names its own, but only where it styles something', () => {
  const found = (html, names) => [...paintInHtml(html, names)].sort();
  assert.deepEqual(found('<p style="color: red; background: #fff">x</p><svg><path fill="#123456" stroke="none"/></svg>'), ['#123456', '#ff0000', '#ffffff']);
  assert.deepEqual(found('<div class="bg-red-500 text-red-100 hover:bg-lime-400/50 text-lg text-center border-2 from-white via-[#abcdef] font-bold font-serif text-current"></div>'), ['#abcdef', '#ffffff', 'font serif', 'lime-*', 'red-*']);
  assert.deepEqual(found('<div class="bg-brand text-brand-dark font-display bg-cover"></div>', { colors: ['brand'], fonts: ['display'] }), ['brand', 'font display']);
  assert.deepEqual(found('<p>It&#8217;s red &#169; #ff0000 <a href="#cafe">Café</a> <a href="#fff" title="gold">x</a></p>'), []);
});

test('variables that carry a color are known, also through another one', () => {
  const held = (css) => [...paintVariables(css).keys()].sort();
  assert.deepEqual(held(':root { --ink: #111; --text: var(--ink); --soft: color-mix(in srgb, var(--ink) 20%, transparent); --gap: 9px; --wide: var(--gap); }'), ['--ink', '--soft', '--text']);
  assert.deepEqual(held('.dark { --card: 222 47% 11%; } :root { --shadow: 0 1px 2px red; --time: 2s; --name: "Gold"; --pad: 1px 2px; }'), ['--card', '--shadow']);
});

test('the theme of a Tailwind config is read', () => {
  const { colors, fonts } = configTheme(`export default { theme: { extend: {
    // colors: { old: '#000' }
    colors: { brand: '#c2410c', ink: { DEFAULT: '#111', soft: '#333' }, 'night-sky': "hsl(var(--night))" }, fontFamily: { display: ['Fraunces', 'serif'] } } } }`);
  assert.deepEqual([...colors.keys()], ['brand', 'ink', 'night-sky']);
  assert.deepEqual([...fonts.keys()], ['display']);
});

test('what is left without colors and fonts is the layout', () => {
  const css = (text, ...holds) => cssWithoutPaint(text, new Set(holds));
  assert.equal(css('.a{color:red;padding:1px;background:#fff}'), '.a{padding:1px}');
  assert.equal(css('.a{color:red}.b{gap:1px}'), '.b{gap:1px}');
  assert.equal(css('.a{border:1px solid red}'), css('.a{border:1px solid var(--line)}', '--line'));
  assert.notEqual(css('.a{border:1px solid red}'), css('.a{border:2px solid red}'));
  assert.equal(css('.a{background:url(a.png) red}'), '.a{background:url(a.png) ¤}'); // a picture is more than a color
  const html = (text) => htmlWithoutPaint(text, new Set());
  assert.equal(html('<p class="bg-red-500 p-4" style="color:red;top:1px">a</p>'), html('<p class="bg-lime-50 p-4" style="color:blue;top:1px">a</p>'));
  assert.notEqual(html('<p class="bg-red-500 p-4">a</p>'), html('<p class="bg-red-500 p-8">a</p>'));
  assert.equal(codeWithoutPaint('<div className={cn("bg-red-500 p-4", on && "text-white")} />'), codeWithoutPaint('<div className={cn("bg-sky-500 p-4", on && "text-black")} />'));
  assert.notEqual(codeWithoutPaint('<div className="p-4" />'), codeWithoutPaint('<div className="p-8" />'));
});

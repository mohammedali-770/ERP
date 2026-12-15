import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/**
 * The console in First Taste's visual identity (apps/console/README.md, "Look"): the
 * guide's colours, its English face held to Latin, and no Arabic face the company has not
 * confirmed a licence for (Q-31).
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const css = read('apps/console/src/style.css');
const lightTokens = css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)'));

test('the main colour is the identity guide\'s, and the gold is never a text colour', () => {
  assert.match(lightTokens, /--accent: #81494c;/);
  assert.match(lightTokens, /--text: #302122;/);
  assert.match(css, /--gold: #f4ac18;/);
  assert.doesNotMatch(css, /(^|[;{\s])color: var\(--gold\)/m, 'gold on white is too faint to read');
});

test('Foda is held to Latin, so Arabic falls through to Tajawal', () => {
  const face = css.slice(css.indexOf('@font-face'), css.indexOf('}', css.indexOf('@font-face')));
  assert.match(face, /font-family: "Foda"/);
  const range = /unicode-range: ([^;]+);/.exec(face);
  assert.ok(range, 'Foda carries Arabic glyphs of its own; without a range it would set Arabic headings');
  for (const part of (range[1] ?? '').split(',')) {
    const [lo = NaN, hi = lo] = part.trim().replace(/^U\+/, '').split('-').map((h) => parseInt(h, 16));
    assert.ok(hi < 0x0600 || lo > 0x06ff, `${part.trim()} reaches the Arabic block`);
  }
  assert.match(read('apps/console/src/main.tsx'), /@fontsource\/tajawal/);
});

test('no Arabic brand font ships until its licence is confirmed (Q-31)', () => {
  const files = readdirSync(new URL('apps/console/src/assets/brand/', root));
  assert.ok(files.some((f) => f.startsWith('foda')), 'Foda, free for commercial use, ships');
  assert.ok(files.includes('FODA-LICENCE.txt'), 'with its note beside it');
  assert.deepEqual(files.filter((f) => /albert/i.test(f)), []);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /albert/i, 'named in a rule, not only in a comment');
});

test('the sign-in screen and the top bar carry the logo, and the tagline is in both languages', () => {
  assert.match(read('apps/console/src/screens/SignIn.tsx'), /assets\/brand\/logo-on-plum\.svg/);
  const app = read('apps/console/src/App.tsx');
  assert.match(app, /assets\/brand\/mark\.svg/);
  assert.match(app, /assets\/brand\/mark-dark\.svg/);
  const i18n = read('apps/console/src/i18n.ts');
  assert.equal(i18n.match(/signin_tagline:/g)?.length, 2);
});

test('a primary action keeps its label on hover, a link styled as one included', () => {
  // a:hover recolours every link; a primary link's background turns the same colour.
  const rule = /\.primary:hover[^{]*\{([^}]*)\}/.exec(css);
  assert.ok(rule, 'a hover rule for primary actions');
  assert.match(rule[1] ?? '', /(^|;)\s*color: var\(--accent-text\)/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HELP } from '../src/help-content.ts';
import { helpFor, inLang, runs } from '../src/help.ts';
import { NAVIGATION } from '../src/navigation.ts';

const BUILT = NAVIGATION.flatMap((g) => g.items).filter((i) => i.planned !== true).map((i) => i.id);

test('every built screen, the launcher and the bell have a guide, and no guide names a screen that is not there', () => {
  for (const id of [...BUILT, 'home', 'notifications']) assert.ok(helpFor(HELP, id === 'home' ? null : id) !== null, `${id} has a guide`);
  for (const key of Object.keys(HELP)) assert.ok([...BUILT, 'home', 'notifications'].includes(key), `${key} is a screen`);
  assert.equal(helpFor(HELP, 'payroll'), null, 'a planned screen has no guide yet');
});

test('every sentence is written in both languages, with its bold marks paired', () => {
  for (const [key, topic] of Object.entries(HELP)) {
    for (const both of [topic.what, ...topic.steps, ...(topic.tips ?? [])]) {
      for (const lang of ['en', 'ar'] as const) {
        const text = inLang(both, lang);
        assert.ok(text.trim() !== '', `${key} ${lang}`);
        assert.equal((text.match(/\*\*/g) ?? []).length % 2, 0, `${key} ${lang}: ${text}`);
      }
      assert.match(both[1], /[\u0600-\u06ff]/, `${key}: the second is Arabic`);
    }
    assert.ok(topic.steps.length > 0, `${key} has steps`);
  }
});

test('bold runs alternate at the marks', () => {
  assert.deepEqual(runs('Press **Save** now'), [{ text: 'Press ', bold: false }, { text: 'Save', bold: true }, { text: ' now', bold: false }]);
});

test('the guide holds no timer, asks nothing of the edge, and opens from the top bar', () => {
  const panel = readFileSync(new URL('../src/screens/Help.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /setTimeout|setInterval|api\./);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /className="hud-btn hud-help"/);
});

test('"Show me" points at the control a step names in bold, ignoring case and closing marks, or at nothing', async () => {
  const { showMeIndex } = await import('../src/help.ts');
  assert.equal(showMeIndex('Use **Read again** to see it.', ['Back', 'read again', 'Read again']), 1);
  assert.equal(showMeIndex('Press **Close month…** then **Save**.', ['Save', 'Close month']), 1, 'the first name that matches wins');
  assert.equal(showMeIndex('Press **Save**.', ['Save changes']), null, 'CONTROL: a name is matched whole, never in part');
  assert.equal(showMeIndex('No bold here.', ['Save']), null);
  const screen = readFileSync(new URL('../src/screens/Help.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /setTimeout|setInterval/, 'the glow ends by its own animation, never a timer');
  assert.match(screen, /animationend/);
});

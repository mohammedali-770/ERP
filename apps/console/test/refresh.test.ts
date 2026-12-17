import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mayRefresh, quietRead, REFRESH_EVERY_MS } from '../src/refresh.ts';

const src = new URL('../src/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, src), 'utf8');
const HOOK = read('screens/useRefresh.tsx');
const APP = read('App.tsx');
const SIGN_IN = read('screens/SignIn.tsx');

// Owner decision 5 (2026-12-16, docs/program/feature-gap-plan.md), built in the Spicy Meal merge.

test('a waiting screen reads again every 20 seconds, only in front, never while someone types', () => {
  assert.equal(REFRESH_EVERY_MS, 20_000);
  const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable });
  assert.equal(mayRefresh({ visibilityState: 'visible', activeElement: el('BODY') }), true);
  assert.equal(mayRefresh({ visibilityState: 'visible', activeElement: null }), true);
  assert.equal(mayRefresh({ visibilityState: 'hidden', activeElement: el('BODY') }), false,
    'CONTROL: a tab behind another asks nothing, so it still signs itself out after 30 minutes idle');
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
    assert.equal(mayRefresh({ visibilityState: 'visible', activeElement: el(tag) }), false, tag);
  }
  assert.equal(mayRefresh({ visibilityState: 'visible', activeElement: el('DIV', true) }), false, 'an editable area');
  assert.equal(quietRead(3, 3), false, 'a read the person asked draws Loading');
  assert.equal(quietRead(3, 4), true, 'a read the tick asked keeps what is shown');
});

test('the refresh tick is the console\'s one timer, cleared when the shell goes', () => {
  const timers = readdirSync(new URL('screens/', src)).map((f) => `screens/${f}`)
    .concat(readdirSync(src).filter((f) => /\.tsx?$/.test(f)))
    .filter((f) => /setInterval\(/.test(read(f)));
  assert.deepEqual(timers, ['screens/useRefresh.tsx']);
  assert.match(HOOK, /if \(mayRefresh\(document\)\) setTick/);
  assert.match(HOOK, /return \(\) => window\.clearInterval\(id\);/);
  assert.match(APP, /const refreshTick = useRefreshTick\(ready\);/, 'only while the shell is shown');
});

test('Lock ends the session at once and keeps only the page and the employee number', () => {
  const lock = APP.slice(APP.indexOf('function lock('), APP.indexOf('  if (token === null) {\n    return ('));
  assert.match(lock, /signedOut\(t\(lang, 'locked_notice'\)\);/);
  assert.match(lock, /void api\.signOut\(token\)/, 'the server ends the session too');
  assert.doesNotMatch(lock, /location\.hash = ''/, 'the page is kept');
  assert.match(APP, /onClick=\{\(\) => lock\(data\.person\.employee_number\)\}/);
  assert.match(SIGN_IN, /useState\(lockedNumber \?\? ''\)/, 'only the PIN is asked');
  assert.doesNotMatch(lock, /pin/i, 'no PIN is kept');
});

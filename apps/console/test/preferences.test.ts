import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_FAVOURITES, alreadySo, canStarMore, signedInLanguage, withStar } from '../src/preferences.ts';
import type { Failure } from '../src/api.ts';

const failure = (constraint: string | null): Failure =>
  ({ ok: false, http: 422, status: 'refused', message: null, constraint, detail: null, field: null });

test('the person\'s saved language wins once signed in; none saved keeps the browser\'s', () => {
  assert.equal(signedInLanguage('en', 'ar'), 'en');
  assert.equal(signedInLanguage(null, 'ar'), 'ar');
  assert.equal(signedInLanguage('ar', 'en'), 'ar');
});

test('a star appends, an unstar takes out, as 0035 records them, and nothing is doubled', () => {
  assert.deepEqual(withStar(['items'], 'current_stock', true), ['items', 'current_stock']);
  assert.deepEqual(withStar(['items', 'current_stock'], 'items', false), ['current_stock']);
  assert.deepEqual(withStar(['items'], 'items', true), ['items']);
  assert.deepEqual(withStar([], 'items', false), []);
});

test('at most 24 favourites, as 0035 checks', () => {
  const migration = readFileSync(new URL('../../../supabase/migrations/20261216002000_person_preferences.sql', import.meta.url), 'utf8');
  assert.match(migration, new RegExp(`cardinality\\(favourites\\) <= ${MAX_FAVOURITES}\\)`));
  assert.equal(canStarMore(Array.from({ length: 23 }, (_, i) => `s${i}`)), true);
  assert.equal(canStarMore(Array.from({ length: 24 }, (_, i) => `s${i}`)), false);
});

test('a change another tab already made is told apart from a failure', () => {
  assert.equal(alreadySo(failure('person_preference_unchanged')), true);
  assert.equal(alreadySo(failure('person_preference_favourites_are_few')), false);
  assert.equal(alreadySo(failure(null)), false);
});

test('the console never names a person in a preference request, and names the screen in the path', () => {
  const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
  const block = api.slice(api.indexOf('myPreferences: () =>'), api.indexOf('markNotificationsRead: (facilityId, mark) =>'));
  assert.match(block, /\/preferences\/favourites\/\$\{encodeURIComponent\(screenId\)\}/);
  assert.doesNotMatch(block, /person|actor/);
});

test('the shell saves a language only when signed in, and reads the person\'s on sign-in', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /if \(token === null\) return;\s*void api\.saveLanguage\(uuidv7\(\), next\)/);
  assert.match(app, /setLang\(\(l\) => signedInLanguage\(answer\.value\.language, l\)\)/);
});

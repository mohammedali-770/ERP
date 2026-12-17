import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAVIGATION, itemIsVisible, itemIsWritable, type CapabilityState, type Viewer } from '../src/navigation.ts';
import { SETTINGS, SETTINGS_PAGES, settingsFor } from '../src/settings.ts';
import { helpChapters } from '../src/help.ts';
import { HELP } from '../src/help-content.ts';
import { STRINGS } from '../src/i18n.ts';

function viewer(states: Record<string, CapabilityState>, permissions: readonly string[]): Viewer {
  return { states: new Map(Object.entries(states)), permissions: new Set(permissions), preview: false };
}
const entry = (id: string) => NAVIGATION.flatMap((g) => g.items).find((i) => i.id === id)!;

test('the settings entry follows exactly the pages its rows link, and is a map: never writable', () => {
  assert.deepEqual([...(entry('settings').followsAny ?? [])].sort(), [...SETTINGS_PAGES].sort());
  for (const id of SETTINGS_PAGES) {
    const e = entry(id);
    assert.ok(e !== undefined && e.planned !== true && e.followsAny === undefined, `${id} is a built page of its own`);
  }
  const admin = viewer({ 'org.facilities': 'enabled' }, ['org.facilities:read', 'org.facilities:write']);
  assert.equal(itemIsWritable(entry('settings'), admin), false);
  assert.equal(entry('settings').planned, undefined, 'no longer "Soon"');
});

test('a row is shown only where its page opens; the "Soon" lines go to whoever sees the page', () => {
  const facilitiesOnly = viewer({ 'org.facilities': 'enabled' }, ['org.facilities:read']);
  assert.equal(itemIsVisible(entry('settings'), facilitiesOnly), true);
  const page = settingsFor(facilitiesOnly);
  assert.deepEqual(page.flatMap((s) => s.rows.map((r) => r.navId)), ['facilities']);
  assert.ok(page.some((s) => (s.soon ?? []).some((r) => r.labelKey === 'settings_second_approval')));

  const nobody = viewer({}, []);
  assert.equal(itemIsVisible(entry('settings'), nobody), false, 'CONTROL: holding none of its pages, no settings entry');
  assert.equal(settingsFor(nobody).flatMap((s) => s.rows).length, 0);

  const hidden = viewer({ 'org.facilities': 'hidden' }, ['org.facilities:read']);
  assert.equal(itemIsVisible(entry('settings'), hidden), false, 'a hidden module shows no row, as its page is not shown');
});

test('every settings word is in both languages', () => {
  const keys = SETTINGS.flatMap((s) => [s.titleKey, ...s.rows.map((r) => r.descKey), ...(s.soon ?? []).flatMap((r) => [r.labelKey, r.descKey])]);
  for (const k of [...keys, 'settings_intro']) {
    for (const lang of ['en', 'ar'] as const) {
      assert.ok(((STRINGS[lang] as Record<string, string>)[k] ?? '').length > 0, `${k} in ${lang}`);
    }
  }
  const source = readFileSync(new URL('../src/screens/Settings.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /api\.|fetch\(|setInterval|setTimeout/, 'the page asks the edge nothing and holds no timer');
});

test('the help page is the manual of the screens the person may open, by application, each once', () => {
  const stockOnly = viewer({ 'inventory.stock': 'enabled', 'inventory.items': 'enabled' },
    ['inventory.stock:read', 'inventory.items:read']);
  assert.equal(itemIsVisible(entry('help'), stockOnly), true);
  assert.equal(itemIsVisible(entry('help'), viewer({}, [])), false, 'CONTROL: nobody who may open nothing');
  const groups = NAVIGATION.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'help' && itemIsVisible(i, stockOnly)) }))
    .filter((g) => g.items.length > 0);
  const chapters = helpChapters(groups, HELP);
  const ids = chapters.flatMap((c) => c.guides.map((g) => g.id));
  assert.ok(ids.includes('current_stock') && ids.includes('items'));
  assert.ok(!ids.includes('purchase_orders') && !ids.includes('users'), 'nothing the person may not open');
  assert.equal(new Set(ids).size, ids.length, 'each screen once');
  assert.ok(chapters.every((c) => c.guides.length > 0), 'no empty chapter');
});

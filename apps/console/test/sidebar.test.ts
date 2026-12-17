import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NAVIGATION,
  activeSub,
  filterMenu,
  groupOf,
  itemIsVisible,
  itemIsWritable,
  menuGroups,
  visibleNavigation,
  type CapabilityState,
  type Viewer,
} from '../src/navigation.ts';
import { STRINGS, asKey } from '../src/i18n.ts';
import { parseRoute } from '../src/route.ts';
import { labelsMatch, openGroupsStore, parseOpenGroups } from '../src/screen-search.ts';

/**
 * The sidebar (2026-12-17): sections in a working day's order, a button for every feature with
 * the planned ones marked "Soon" for everyone signed in (owner answer S1), sub-pages under their
 * page, folding sections remembered per person and a filter box (owner answer S2).
 */

function viewer(states: Record<string, CapabilityState>, permissions: readonly string[]): Viewer {
  return { states: new Map(Object.entries(states)), permissions: new Set(permissions), preview: false };
}
const NOBODY = viewer({}, []);
const ALL_ITEMS = NAVIGATION.flatMap((g) => g.items);
const PLANNED = ALL_ITEMS.filter((i) => i.planned === true);

test('a planned entry is shown to everyone signed in, even with no right at all, and never as a door', () => {
  assert.ok(PLANNED.length >= 20, 'every feature of the plan not built yet has its entry');
  const groups = menuGroups(NAVIGATION, NOBODY);
  const shown = groups.flatMap((g) => g.entries);
  for (const item of PLANNED) {
    const entry = shown.find((e) => e.id === item.id);
    assert.ok(entry !== undefined && entry.planned, `${item.id} is shown, marked planned`);
    assert.deepEqual(entry.subs, []);
  }
  assert.equal(shown.some((e) => !e.planned), false, 'and nothing built is shown to someone holding nothing');
});

test('a planned entry is never visible, writable or searchable, whatever is held (CAP-P04)', () => {
  for (const item of PLANNED) {
    const v = viewer({ [item.capability]: 'enabled' }, [`${item.capability}:read`, `${item.capability}:write`]);
    assert.equal(itemIsVisible(item, v), false, item.id);
    assert.equal(itemIsWritable(item, v), false, item.id);
  }
  // Control: the same capability, held, does show a built entry that asks it.
  const v = viewer({ 'inventory.items': 'enabled' }, ['inventory.items:read']);
  assert.equal(itemIsVisible(ALL_ITEMS.find((i) => i.id === 'items')!, v), true);
  assert.equal(visibleNavigation(NAVIGATION, NOBODY).length, 0, 'the screen search and the home count no planned entry');
});

test('a planned entry has no route behind it: it opens the "not built yet" page', () => {
  for (const item of PLANNED) {
    assert.deepEqual(parseRoute(`#${item.id}`), { screen: 'unknown', id: item.id }, item.id);
  }
});

test('a built entry still follows its capability, and a hidden one is not shown (CAP-P02)', () => {
  const hidden = viewer({ 'inventory.items': 'hidden' }, ['inventory.items:read']);
  assert.equal(menuGroups(NAVIGATION, hidden).flatMap((g) => g.entries).some((e) => e.id === 'items'), false);
  const open = viewer({ 'inventory.items': 'enabled' }, ['inventory.items:read']);
  assert.equal(menuGroups(NAVIGATION, open).flatMap((g) => g.entries).some((e) => e.id === 'items'), true);
});

test('a sub-page is shown under its page, and only where what it further reads is held', () => {
  const jobs = { 'maintenance.jobs': 'enabled' as const };
  const without = menuGroups(NAVIGATION, viewer(jobs, ['maintenance.jobs:read']))
    .flatMap((g) => g.entries).find((e) => e.id === 'maintenance')!;
  assert.deepEqual(without.subs.map((s) => s.hash), ['#maintenance/schedules', '#maintenance/licenses', '#maintenance/assets']);
  const withCosts = menuGroups(NAVIGATION, viewer({ ...jobs, 'inventory.costing': 'enabled' }, ['maintenance.jobs:read', 'inventory.costing:read']))
    .flatMap((g) => g.entries).find((e) => e.id === 'maintenance')!;
  assert.ok(withCosts.subs.some((s) => s.hash === '#maintenance/costs'));
});

test('every sub-page is a hash its page serves, under its own entry', () => {
  for (const item of ALL_ITEMS) {
    for (const sub of item.subs ?? []) {
      const route = parseRoute(sub.hash);
      assert.notEqual(route.screen, 'unknown', `${sub.hash} is a route`);
      assert.ok(sub.hash.startsWith(`#${item.id}/`), `${sub.hash} is under #${item.id}`);
    }
  }
});

test('the sub-page shown is marked, and keeps its mark on a record under it', () => {
  const entry = menuGroups(NAVIGATION, viewer({ 'maintenance.jobs': 'enabled' }, ['maintenance.jobs:read']))
    .flatMap((g) => g.entries).find((e) => e.id === 'maintenance')!;
  assert.equal(activeSub(entry, '#maintenance/schedules'), '#maintenance/schedules');
  assert.equal(activeSub(entry, '#maintenance/schedules/3f1c'), '#maintenance/schedules');
  assert.equal(activeSub(entry, '#maintenance'), null);
  assert.equal(activeSub(entry, '#maintenance/schedulesx'), null, 'a hash that only begins alike is not under it');
});

test('the section of the page shown is found from its entry', () => {
  const groups = menuGroups(NAVIGATION, NOBODY);
  assert.equal(groupOf(groups, 'payroll'), 'nav_staff');
  assert.equal(groupOf(groups, null), null);
});

test('every name the sidebar shows is written in English and Arabic', () => {
  const keys = new Set<string>(['menu_label', 'menu_filter', 'menu_open_all', 'menu_close_all', 'menu_soon', 'menu_nothing_found', 'planned_feature']);
  for (const group of NAVIGATION) {
    keys.add(group.labelKey);
    for (const item of group.items) {
      keys.add(item.labelKey);
      for (const sub of item.subs ?? []) keys.add(sub.labelKey);
    }
  }
  for (const key of keys) {
    const k = asKey(key);
    assert.ok(k !== null, `${key} is a string the console has`);
    assert.ok(STRINGS.en[k!].trim() !== '' && STRINGS.ar[k!].trim() !== '', key);
  }
});

test('the filter finds an entry by its name or its section\'s, a sub-page by its own, in either language', () => {
  const groups = menuGroups(NAVIGATION, NOBODY);
  const ids = (q: string) => filterMenu(groups, q, labelsMatch).flatMap((g) => g.entries.map((e) => e.id));
  assert.deepEqual(ids('ledger'), ['general_ledger']);
  assert.ok(ids('الرواتب').includes('payroll'), 'found by its Arabic name');
  assert.ok(ids('accounting').includes('general_ledger'), 'an entry is found by its section');
  assert.deepEqual(ids('zzzz'), []);
  assert.deepEqual(filterMenu(groups, '  ', labelsMatch), groups, 'an empty filter keeps all');
  const maint = menuGroups(NAVIGATION, viewer({ 'maintenance.jobs': 'enabled' }, ['maintenance.jobs:read']));
  const hit = filterMenu(maint, 'licen', labelsMatch).flatMap((g) => g.entries).find((e) => e.id === 'maintenance');
  assert.deepEqual(hit?.subs.map((s) => s.hash), ['#maintenance/licenses'], 'only the sub-page that matched');
});

test('the sections open are kept per person, as section keys and nothing else', () => {
  assert.deepEqual(parseOpenGroups(null), []);
  assert.deepEqual(parseOpenGroups('nope'), []);
  assert.deepEqual(parseOpenGroups('["nav_finance","nav_finance","<script>",3]'), ['nav_finance']);
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  const person = '0b9d7c1e-1111-4222-8333-944455556666';
  openGroupsStore(storage, person).write(['nav_books', 'bad key']);
  assert.deepEqual(openGroupsStore(storage, person).read(), ['nav_books']);
  assert.deepEqual(openGroupsStore(storage, '0c9d7c1e-1111-4222-8333-944455556666').read(), [], 'another person keeps their own');
  openGroupsStore(storage, 'not-a-person').write(['nav_books']);
  assert.equal(kept.size, 1, 'without a person id of the session\'s shape nothing is kept');
});

test('the sidebar holds no timer and asks nothing of the edge', () => {
  const SIDEBAR = readFileSync(new URL('../src/screens/Sidebar.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(SIDEBAR, /setInterval|setTimeout|api\./);
});

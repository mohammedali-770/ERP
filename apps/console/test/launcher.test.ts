import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NAVIGATION,
  activeSub,
  appHref,
  appOf,
  filterMenu,
  itemIsVisible,
  itemIsWritable,
  menuGroups,
  visibleNavigation,
  type CapabilityState,
  type Viewer,
} from '../src/navigation.ts';
import { STRINGS, asKey } from '../src/i18n.ts';
import { parseRoute } from '../src/route.ts';
import { labelsMatch } from '../src/screen-search.ts';
import { foundHref, greetingKey, launcherSearch, riyadhHour, tileCount } from '../src/launcher.ts';

/**
 * The launcher and the tabs (Spicy Meal merge plan, Phase A, 2026-12-17; owner answer 1: his
 * launcher and tabs, no sidebar): eleven applications in that system's order, a tab for every
 * feature with the planned ones marked "Soon" for everyone signed in (owner answer S1), sub-pages
 * as a second row of tabs, and a search box on the launcher.
 */

function viewer(states: Record<string, CapabilityState>, permissions: readonly string[]): Viewer {
  return { states: new Map(Object.entries(states)), permissions: new Set(permissions), preview: false };
}
const NOBODY = viewer({}, []);
const ALL_ITEMS = NAVIGATION.flatMap((g) => g.items);
const PLANNED = ALL_ITEMS.filter((i) => i.planned === true);

test('a planned entry is shown to everyone signed in, even with no right at all, and never as a door', () => {
  assert.ok(PLANNED.length >= 5, 'every feature of the plan not built yet has its entry (barcodes, settings, help, journals, month end, statements, VAT, fixed assets, the bank, the auditor export, the staff list, scheduling and customers since built)');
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

test('the application of the page shown is found from its entry', () => {
  const groups = menuGroups(NAVIGATION, NOBODY);
  assert.equal(appOf(groups, 'payroll')?.id, 'staff');
  assert.equal(appOf(groups, null), null);
});

test('the applications are the Spicy Meal ERP\'s eleven, in its order, and every entry is in exactly one', () => {
  assert.deepEqual(NAVIGATION.map((g) => g.id),
    ['my_day', 'orders', 'inventory', 'purchasing', 'production', 'finance', 'payments', 'maintenance', 'reports', 'staff', 'admin']);
  const ids = ALL_ITEMS.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, 'no entry is in two applications');
});

test('a tile opens its first built screen, or its first planned one when none is built', () => {
  const groups = menuGroups(NAVIGATION, viewer({ 'maintenance.jobs': 'enabled' }, ['maintenance.jobs:read']));
  assert.equal(appHref(groups.find((g) => g.id === 'maintenance')!), '#maintenance');
  assert.equal(appHref(groups.find((g) => g.id === 'staff')!), '#attendance', 'planned only to this viewer: its first planned screen');
  const count = (id: string) => tileCount(groups.find((g) => g.id === id)!);
  assert.deepEqual(count('maintenance'), { key: 'lx_one_screen', n: 1 });
  assert.deepEqual(count('staff'), { key: 'lx_soon_only', n: 0 });
});

test('the greeting follows Riyadh\'s hour, whatever the device\'s zone', () => {
  assert.equal(riyadhHour(new Date('2026-12-17T05:30:00Z')), 8);
  assert.equal(riyadhHour(new Date('2026-12-17T21:30:00Z')), 0, 'half past midnight in Riyadh');
  assert.equal(greetingKey(8), 'lx_morning');
  assert.equal(greetingKey(12), 'lx_afternoon');
  assert.equal(greetingKey(18), 'lx_evening');
  assert.equal(greetingKey(0), 'lx_morning');
});

test('the launcher\'s search finds applications by name or description and screens by their own name, in either language', () => {
  const groups = menuGroups(NAVIGATION, NOBODY);
  const found = (q: string) => launcherSearch(groups, q);
  assert.deepEqual(found('e-invoicing').screens.map((s) => s.entry.id), ['e_invoicing']);
  assert.equal(found('e-invoicing').screens[0]?.app.id, 'finance');
  assert.ok(found('الرواتب').screens.some((s) => s.entry.id === 'payroll'), 'found by its Arabic name');
  assert.ok(found('finance').apps.some((a) => a.id === 'finance'), 'an application with a Soon screen is found by its name');
  assert.equal(found('accounting').screens.length, 0, 'a screen is not found by its application\'s name alone');
  assert.deepEqual(found('  '), { apps: [], screens: [] }, 'an empty search finds nothing; the tiles show');
  assert.deepEqual(found('zzzz'), { apps: [], screens: [] });
});

test('the launcher\'s search finds a sub-page by its own name and opens that sub-page, not its screen', () => {
  const maint = menuGroups(NAVIGATION, viewer({ 'maintenance.jobs': 'enabled' }, ['maintenance.jobs:read']));
  const hits = launcherSearch(maint, 'licen').screens;
  assert.deepEqual(hits.map(foundHref), ['#maintenance/licenses']);
  assert.equal(hits[0]?.entry.id, 'maintenance');
  const jobs = launcherSearch(maint, 'maintenance jobs').screens.map(foundHref);
  assert.ok(jobs.includes('#maintenance'), 'the screen itself, when its own name matched');
});

test('every name the launcher and the tabs show is written in English and Arabic', () => {
  const keys = new Set<string>(['menu_soon', 'planned_feature', 'lx_morning', 'lx_afternoon', 'lx_evening', 'lx_search', 'lx_apps',
    'lx_favourites', 'lx_recent', 'lx_screens', 'lx_screen_count', 'lx_one_screen', 'lx_soon_only', 'lx_nothing', 'lx_waiting',
    'hud_switch_app', 'hud_tabs', 'hud_sub_tabs']);
  for (const group of NAVIGATION) {
    keys.add(group.labelKey);
    keys.add(group.descKey);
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

test('the launcher, the switcher and the tabs hold no timer and ask nothing of the edge', () => {
  for (const file of ['screens/Launcher.tsx', 'screens/AppBar.tsx', 'launcher.ts']) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /setInterval|setTimeout|api\./, file);
  }
});

test('there is no sidebar on any screen size', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /<Sidebar|className="menu"|drawerOpen/);
  assert.match(app, /<AppTabs /);
  assert.match(app, /<AppSwitcher /);
});

test('a search keeps only the sub-pages that matched, and an empty one keeps all', () => {
  const maint = menuGroups(NAVIGATION, viewer({ 'maintenance.jobs': 'enabled' }, ['maintenance.jobs:read']));
  const hit = filterMenu(maint, 'licen', labelsMatch).flatMap((g) => g.entries).find((e) => e.id === 'maintenance');
  assert.deepEqual(hit?.subs.map((s) => s.hash), ['#maintenance/licenses'], 'only the sub-page that matched');
  assert.deepEqual(filterMenu(maint, '  ', labelsMatch), maint);
});

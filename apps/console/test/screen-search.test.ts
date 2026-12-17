import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_RECENT,
  entriesFor,
  normalise,
  opensScreenSearch,
  parseRecent,
  recentStore,
  screenEntries,
  searchScreens,
  visit,
} from '../src/screen-search.ts';
import { STRINGS, asKey } from '../src/i18n.ts';
import { NAVIGATION, visibleNavigation, type Viewer } from '../src/navigation.ts';
import type { StorageLike } from '../src/session.ts';

function viewer(open: readonly string[]): Viewer {
  return {
    states: new Map(open.map((c) => [c, 'enabled'] as const)),
    permissions: new Set(open.map((c) => `${c}:read`)),
    preview: false,
  };
}

const EVERYTHING = viewer([...new Set(NAVIGATION.flatMap((g) => g.items.flatMap((i) => [i.capability, ...(i.alsoReads ?? [])])))]);
const ALL = screenEntries(visibleNavigation(NAVIGATION, EVERYTHING), true);

function memory(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

const PERSON = '0b7d2c0e-9a43-4f3e-8f0e-2f6f1b9d1a11';

// ---------------------------------------------------------------------------
// The search offers only what the menu offers (CAP-P04)
// ---------------------------------------------------------------------------

test('the entries are the menu as the viewer sees it, and nothing the menu hides', () => {
  const v = viewer(['inventory.items']);
  const entries = screenEntries(visibleNavigation(NAVIGATION, v), false);
  // The change log follows items (ADR-0045), so it is shown wherever items are; it is in Reports,
  // before Administration, where items are (the applications' order, 2026-12-17). Help follows
  // every screen, so it is there too, last in Administration.
  assert.deepEqual(entries.map((e) => e.id), ['change_log', 'items', 'help']);
  assert.deepEqual(searchScreens(entries, 'stock'), [], 'stock is hidden from this viewer, so it is never found');
});

test('the bell\'s page is found only while the bell is shown', () => {
  const groups = visibleNavigation(NAVIGATION, viewer(['inventory.items']));
  assert.equal(screenEntries(groups, false).some((e) => e.id === 'notifications'), false);
  assert.equal(screenEntries(groups, true).some((e) => e.id === 'notifications'), true);
});

test('every menu entry is found by its own English and Arabic names', () => {
  for (const entry of ALL) {
    for (const lang of ['en', 'ar'] as const) {
      // Read through the shared table, so a renamed label is found by its new name.
      const name = readLabel(lang, entry.labelKey);
      assert.ok(searchScreens(ALL, name).some((e) => e.id === entry.id), `${entry.id} not found by ${lang} "${name}"`);
    }
  }
});

test('either language is searched, whichever the console shows', () => {
  assert.equal(searchScreens(ALL, 'purchase ord')[0]?.id, 'purchase_orders');
  assert.equal(searchScreens(ALL, 'الأصناف')[0]?.id, 'items');
});

test('Arabic is matched without diacritics, and with alef, ya and ta marbuta folded', () => {
  assert.equal(normalise('أَصْنَاف'), normalise('اصناف'));
  assert.equal(normalise('إدارة'), 'اداره');
  assert.equal(normalise('مستوى'), 'مستوي');
  assert.ok(searchScreens(ALL, 'اصناف').some((e) => e.id === 'items'));
});

test('a name\'s start ranks above a match inside it, and every word must match', () => {
  const found = searchScreens(ALL, 'stock');
  const at = (id: string) => found.findIndex((e) => e.id === id);
  assert.equal(found[0]?.id, 'stock_alerts', 'a name starting "stock" first');
  assert.ok(at('current_stock') > at('stock_alerts'), 'then a name with a word starting "stock"');
  assert.deepEqual(searchScreens(ALL, 'stock zebra'), [], 'a word matching nothing matches no screen');
});

test('a group\'s name finds its screens', () => {
  const found = searchScreens(ALL, 'purchasing').map((e) => e.id);
  assert.ok(found.includes('suppliers') && found.includes('purchase_orders'));
});

test('an empty or blank query finds nothing: the dialog shows recent screens instead', () => {
  assert.deepEqual(searchScreens(ALL, ''), []);
  assert.deepEqual(searchScreens(ALL, '   '), []);
});

// ---------------------------------------------------------------------------
// Recent screens
// ---------------------------------------------------------------------------

test('a visit goes to the front, once, and the list keeps the last eight', () => {
  let r: string[] = [];
  for (const id of ['items', 'suppliers', 'items']) r = visit(r, id);
  assert.deepEqual(r, ['items', 'suppliers']);
  for (let i = 0; i < 20; i += 1) r = visit(r, `screen_${i}`);
  assert.equal(r.length, MAX_RECENT);
  assert.equal(r[0], 'screen_19');
});

test('a stored list of the wrong shape reads as nothing kept', () => {
  for (const raw of [null, '', 'not json', '{}', '"items"', '[1,2]', '[["items"]]']) {
    assert.deepEqual(parseRecent(raw), [], String(raw));
  }
  assert.deepEqual(parseRecent('["items","Bad Id","items","suppliers"]'), ['items', 'suppliers']);
});

test('a recent screen the viewer can no longer open is not shown', () => {
  const narrow = screenEntries(visibleNavigation(NAVIGATION, viewer(['inventory.items'])), false);
  assert.deepEqual(entriesFor(['current_stock', 'items'], narrow).map((e) => e.id), ['items']);
});

test('each person keeps their own list, by id, and a malformed id keeps nothing', () => {
  const s = memory();
  recentStore(s, PERSON).write(['items']);
  assert.deepEqual(recentStore(s, PERSON).read(), ['items']);
  assert.deepEqual(recentStore(s, PERSON.replace('11', '22')).read(), [], 'another person reads none of it');
  assert.deepEqual([...s.map.keys()], [`erp.console.recent.${PERSON}`], 'keyed by the person id alone, never a name');
  recentStore(s, 'Ahmed').write(['items']);
  assert.equal(s.map.size, 1, 'no person id, nothing kept');
});

test('storage that throws keeps nothing and breaks nothing', () => {
  const broken: StorageLike = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.deepEqual(recentStore(broken, PERSON).read(), []);
  assert.doesNotThrow(() => recentStore(broken, PERSON).write(['items']));
  assert.deepEqual(recentStore(null, PERSON).read(), []);
});

// ---------------------------------------------------------------------------
// The shortcut and the shell
// ---------------------------------------------------------------------------

test('Ctrl K and ⌘ K open the search, on either keyboard layout; nothing else does', () => {
  const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
    ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(opensScreenSearch(key('k', { ctrlKey: true })), true);
  assert.equal(opensScreenSearch(key('k', { metaKey: true })), true);
  assert.equal(opensScreenSearch(key('ك', { ctrlKey: true })), true, 'the Arabic layout\'s K key');
  assert.equal(opensScreenSearch(key('k')), false, 'typing k in a field');
  assert.equal(opensScreenSearch(key('k', { ctrlKey: true, shiftKey: true })), false);
  assert.equal(opensScreenSearch(key('j', { ctrlKey: true })), false);
});

test('the shell searches the menu it shows, and records only screens that menu offers', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const screens = screenEntries\(groups, seesBell\);/, 'the visible menu, and the bell\'s page when shown');
  assert.match(app, /entries=\{screens\}/, 'the dialog searches it');
  assert.match(app, /screenEntries\(visibleNavigation\(NAVIGATION, toViewer\(session\.viewer\)\), seesBell\)\.some/);
  const search = readFileSync(new URL('../src/screens/ScreenSearch.tsx', import.meta.url), 'utf8');
  assert.match(search, /window\.location\.hash = entry\.id/, 'opening a screen sets the hash, so the leave guard asks');
  assert.doesNotMatch(search + app.slice(app.indexOf('Ctrl K (')), /setInterval|setTimeout/, 'no timer moves the idle clock');
});

function readLabel(lang: 'en' | 'ar', key: string): string {
  const k = asKey(key);
  assert.ok(k !== null, `no string for ${key}`);
  return STRINGS[lang][k];
}

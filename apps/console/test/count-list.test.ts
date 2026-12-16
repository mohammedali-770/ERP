import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { StockBalance } from '../src/api.ts';
import {
  COUNT_LIST_MAX_PAGES, COUNT_LIST_PAGE, COUNT_LIST_SIZES, compareForCount, countList, daysSinceCount,
} from '../src/count-list.ts';
import { STRINGS } from '../src/i18n.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

let n = 0;
function balance(code: string, on_hand: string, last_counted_at: string | null): StockBalance {
  n++;
  return {
    item_id: `01936f00-0000-7000-8000-${String(n).padStart(12, '0')}`, code, item_kind: 'raw', base_unit_key: 'kg',
    name_en: code, name_ar: code, item_status: 'active', on_hand, last_counted_at,
    as_of_decision_id: '01936f00-0000-7000-8000-000000000900', units: [],
  };
}

test('never counted comes first, then the oldest count, then by code', () => {
  const rows = [
    balance('B', '5', '2026-12-10T08:00:00Z'),
    balance('A', '5', '2026-12-10T08:00:00Z'),
    balance('Z', '5', null),
    balance('C', '5', '2026-11-01T08:00:00Z'),
    balance('Y', '5', null),
    balance('D', '5', '2026-12-15T08:00:00Z'),
  ];
  assert.deepEqual(countList(rows, 10).map((r) => r.code), ['Y', 'Z', 'C', 'A', 'B', 'D']);
});

test('a count compared by its moment, not its text: an offset does not reorder it', () => {
  const early = balance('E', '1', '2026-12-10T10:00:00+03:00'); // 07:00 UTC
  const late = balance('F', '1', '2026-12-10T08:00:00Z');
  assert.ok(compareForCount(early, late) < 0);
});

test('codes order as 0020 orders them, by byte, so the screen and the database agree', () => {
  const rows = [balance('a1', '1', null), balance('B1', '1', null), balance('10', '1', null)];
  assert.deepEqual(countList(rows, 10).map((r) => r.code), ['10', 'B1', 'a1']);
});

test('an item at nothing is left out; one below zero is listed, as it most needs a count', () => {
  const rows = [balance('A', '0', null), balance('B', '0.000', null), balance('C', '-2.5', '2026-12-01T00:00:00Z'), balance('D', '3', null)];
  assert.deepEqual(countList(rows, 10).map((r) => r.code), ['D', 'C']);
});

test('the list is cut to the size chosen, and the sizes are a day\'s counting', () => {
  const rows = Array.from({ length: 60 }, (_, i) => balance(`I${String(i).padStart(2, '0')}`, '1', null));
  for (const size of COUNT_LIST_SIZES) assert.equal(countList(rows, size).length, size);
  assert.deepEqual([...COUNT_LIST_SIZES], [10, 20, 50]);
});

test('the list never reorders what it was handed', () => {
  const rows = [balance('B', '1', null), balance('A', '1', null)];
  countList(rows, 10);
  assert.deepEqual(rows.map((r) => r.code), ['B', 'A']);
});

test('days since a count are whole days elapsed, never below nothing, and none for never counted', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  assert.equal(daysSinceCount(null, now), null);
  assert.equal(daysSinceCount('2026-12-16T11:00:00Z', now), 0);
  assert.equal(daysSinceCount('2026-12-15T12:00:00Z', now), 1);
  assert.equal(daysSinceCount('2026-12-06T13:00:00Z', now), 9);
  assert.equal(daysSinceCount('2026-12-17T00:00:00Z', now), 0);
});

test('every balance is read through the stock list\'s own route, a page at the edge\'s largest, and the loop ends', () => {
  const SCREEN = read('apps/console/src/screens/StockList.tsx');
  assert.equal(COUNT_LIST_PAGE, 500);
  const FIELDS = read('supabase/functions/_shared/fields.ts');
  assert.match(FIELDS, /limit < 1 \|\| limit > 500/, 'the edge still allows a page of 500');
  assert.ok(COUNT_LIST_MAX_PAGES * COUNT_LIST_PAGE >= 10_000);
  const list = SCREEN.slice(SCREEN.indexOf('function CountList'));
  assert.match(list, /for \(let page = 0; page < COUNT_LIST_MAX_PAGES; page\+\+\)/);
  assert.match(list, /api\.stockOnHand\(\{ facilityId, search: null, after, limit: COUNT_LIST_PAGE, negativeOnly: false \}\)/);
  assert.match(list, /if \(after === null\) break;/);
});

test('the count list asks on the person\'s doing only, never on a timer', () => {
  const SCREEN = read('apps/console/src/screens/StockList.tsx');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
});

test('no quantity is parsed for the count list: a balance is compared with nothing by its text', () => {
  const LOGIC = read('apps/console/src/count-list.ts');
  assert.doesNotMatch(LOGIC, /Number\(|parseFloat|parseInt|on_hand\s*[<>]/);
});

test('every count list string is in both languages', () => {
  for (const key of ['stock_view_all', 'count_list', 'count_list_hint', 'count_list_size', 'count_list_refresh', 'count_list_days']) {
    assert.ok((STRINGS.en as Record<string, string>)[key]?.length, key);
    assert.ok((STRINGS.ar as Record<string, string>)[key]?.length, key);
  }
});

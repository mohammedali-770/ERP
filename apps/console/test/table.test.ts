import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cellText,
  columnStore,
  columnTotal,
  compareDecimal,
  defaultHidden,
  findRows,
  hasTotals,
  nextSort,
  riyadhDay,
  sheetFileName,
  shownColumns,
  sortRows,
  sortChoice,
  parseSortChoice,
  sumDecimal,
  tableSheet,
  type Column,
} from '../src/table.ts';
import { barShares, largestFirst } from '../src/chart.ts';
import type { StorageLike } from '../src/session.ts';

interface Row { code: string; name: string; qty: string | null; value: number | null; lines: number; at: string }

const ROWS: Row[] = [
  { code: 'B-2', name: 'دجاج مشوي', qty: '10.5', value: 29, lines: 2, at: '2026-12-01T09:00:00+03:00' },
  { code: 'A-10', name: 'Rice', qty: '10.500001', value: 1000, lines: 1, at: '2026-12-02T09:00:00+03:00' },
  { code: 'A-9', name: 'أرز بسمتي', qty: null, value: null, lines: 3, at: '2026-11-30T23:00:00+03:00' },
  { code: 'C-1', name: '=HYPERLINK("x")', qty: '0.1', value: -5, lines: 0, at: '2026-12-01T08:00:00+03:00' },
];

const COLUMNS: Column<Row>[] = [
  { key: 'code', label: 'Code', kind: 'text', value: (r) => r.code },
  { key: 'name', label: 'Name', kind: 'text', value: (r) => r.name, hideable: true },
  { key: 'qty', label: 'Quantity', kind: 'quantity', value: (r) => r.qty, total: true, hideable: true },
  { key: 'value', label: 'Value', kind: 'money', value: (r) => r.value, total: true, hideable: true },
  { key: 'lines', label: 'Lines', kind: 'count', value: (r) => r.lines, total: true, hideable: true, hiddenByDefault: true },
  { key: 'at', label: 'When', kind: 'moment', value: (r) => r.at, hideable: true },
];

const col = (key: string) => COLUMNS.find((c) => c.key === key)!;
const codes = (rows: readonly Row[]) => rows.map((r) => r.code);

// ---------------------------------------------------------------------------
// No float touches a figure
// ---------------------------------------------------------------------------

test('quantities compare as decimal text, so the sixth decimal tells them apart', () => {
  assert.equal(compareDecimal('10.5', '10.500001'), -1);
  assert.equal(compareDecimal('10.500000', '10.5'), 0);
  assert.equal(compareDecimal('-1', '0.1'), -1);
  assert.equal(compareDecimal('9', '10'), -1, 'not as text: 9 is less than 10');
  // A float could not hold this apart: 2^53 + 1.
  assert.equal(compareDecimal('9007199254740993', '9007199254740992'), 1);
});

test('quantities sum exactly, at their widest scale, with no trailing zeros', () => {
  assert.equal(sumDecimal(['0.1', '0.2']), '0.3', 'a float says 0.30000000000000004');
  assert.equal(sumDecimal(['10.5', '10.500001', '0.1']), '21.100001');
  assert.equal(sumDecimal(['1.000000', '2']), '3');
  assert.equal(sumDecimal(['-0.5', '0.25']), '-0.25');
  assert.equal(sumDecimal([]), '0');
  assert.equal(sumDecimal(['9007199254740993', '1']), '9007199254740994');
});

test('the source has no parseFloat, Number() of a figure, or toFixed', () => {
  for (const f of ['table.ts', 'xlsx.ts', 'chart.ts']) {
    const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /parseFloat|toFixed|Number\(v\)|Number\(value\)|\+value\b/, f);
  }
});

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

test('a heading sorts ascending, then descending, then back to the rows\' own order', () => {
  let s = nextSort(null, 'qty');
  assert.deepEqual(s, { key: 'qty', direction: 'asc' });
  s = nextSort(s, 'qty');
  assert.deepEqual(s, { key: 'qty', direction: 'desc' });
  assert.equal(nextSort(s, 'qty'), null);
  assert.deepEqual(nextSort(s, 'code'), { key: 'code', direction: 'asc' }, 'another heading starts ascending');
});

test('each kind sorts by its own rule, and an empty cell sorts last either way', () => {
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, { key: 'qty', direction: 'asc' })), ['C-1', 'B-2', 'A-10', 'A-9']);
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, { key: 'qty', direction: 'desc' })), ['A-10', 'B-2', 'C-1', 'A-9']);
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, { key: 'value', direction: 'asc' })), ['C-1', 'B-2', 'A-10', 'A-9']);
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, { key: 'code', direction: 'asc' })), ['A-9', 'A-10', 'B-2', 'C-1'], 'numeric within text: A-9 before A-10');
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, { key: 'at', direction: 'asc' })), ['A-9', 'C-1', 'B-2', 'A-10'], 'moments as instants');
  assert.deepEqual(codes(sortRows('en', ROWS, COLUMNS, null)), codes(ROWS));
});

test('a sort is stable: equal rows keep their order', () => {
  const rows: Row[] = ROWS.map((r) => ({ ...r, qty: '1' }));
  assert.deepEqual(codes(sortRows('en', rows, COLUMNS, { key: 'qty', direction: 'desc' })), codes(rows));
});

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

test('find matches any shown column, every word, with Arabic folded', () => {
  assert.deepEqual(codes(findRows('en', ROWS, COLUMNS, 'rice')), ['A-10']);
  assert.deepEqual(codes(findRows('ar', ROWS, COLUMNS, 'ارز')), ['A-9'], 'أرز found as ارز');
  assert.deepEqual(codes(findRows('en', ROWS, COLUMNS, 'a- 10')), ['A-10']);
  assert.deepEqual(codes(findRows('en', ROWS, COLUMNS, '  ')), codes(ROWS));
  assert.deepEqual(findRows('en', ROWS, COLUMNS, 'zebra'), []);
});

test('a hidden column is not searched', () => {
  const shown = shownColumns(COLUMNS, new Set(['name']));
  assert.deepEqual(findRows('en', ROWS, shown, 'rice'), []);
});

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

test('the naming column cannot be hidden, and the default hides what it says', () => {
  assert.deepEqual([...defaultHidden(COLUMNS)], ['lines']);
  const shown = shownColumns(COLUMNS, new Set(['code', 'name']));
  assert.deepEqual(shown.map((c) => c.key), ['code', 'qty', 'value', 'lines', 'at']);
});

test('a column choice is kept per table, and a bad record or storage keeps the default', () => {
  const map = new Map<string, string>();
  const s: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  assert.equal(columnStore(s, 'items').read(), null);
  columnStore(s, 'items').write(new Set(['name', 'at']));
  assert.deepEqual([...columnStore(s, 'items').read()!], ['at', 'name']);
  assert.equal(columnStore(s, 'suppliers').read(), null);
  map.set('erp.console.columns.items', '"nope"');
  assert.equal(columnStore(s, 'items').read(), null);
  const broken: StorageLike = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); }, removeItem: () => {} };
  assert.equal(columnStore(broken, 'items').read(), null);
  assert.doesNotThrow(() => columnStore(broken, 'items').write(new Set()));
  assert.equal(columnStore(s, 'Bad Id!').read(), null);
});

// ---------------------------------------------------------------------------
// Cells and totals
// ---------------------------------------------------------------------------

test('cells show quantities trimmed, amounts in riyals from halalas, in the reader\'s language', () => {
  assert.equal(cellText('en', col('qty'), ROWS[0]!), '10.5');
  assert.equal(cellText('en', col('value'), ROWS[0]!), 'SAR 0.29', '29 halalas, never 0.28');
  assert.equal(cellText('ar', col('value'), ROWS[1]!), '10.00 ر.س');
  assert.equal(cellText('en', col('qty'), ROWS[2]!), '');
});

test('totals are exact and only where asked; a footer exists only if something is totalled', () => {
  assert.equal(columnTotal('en', col('qty'), ROWS), '21.100001');
  assert.equal(columnTotal('en', col('value'), ROWS), 'SAR 10.24');
  assert.equal(columnTotal('en', col('lines'), ROWS), '6');
  assert.equal(columnTotal('en', col('name'), ROWS), null);
  assert.equal(hasTotals(COLUMNS), true);
  assert.equal(hasTotals(COLUMNS.filter((c) => c.total !== true)), false);
});

// ---------------------------------------------------------------------------
// The Excel sheet
// ---------------------------------------------------------------------------

test('the sheet holds the shown columns and rows, figures as numbers, totals last', () => {
  const shown = shownColumns(COLUMNS, new Set(['at', 'lines']));
  const sheet = tableSheet('en', 'Stock', shown, ROWS, 'Total');
  assert.deepEqual(sheet.header, ['Code', 'Name', 'Quantity', 'Value']);
  assert.deepEqual(sheet.rows[0], [
    { t: 'text', v: 'B-2' }, { t: 'text', v: 'دجاج مشوي' }, { t: 'number', v: '10.5' }, { t: 'money', minor: 29n },
  ]);
  assert.deepEqual(sheet.rows[2]?.slice(2), [{ t: 'empty' }, { t: 'empty' }]);
  assert.deepEqual(sheet.footer, [{ t: 'text', v: 'Total' }, { t: 'empty' }, { t: 'number', v: '21.100001' }, { t: 'money', minor: 1024n }]);
  assert.equal(sheet.rightToLeft, false);
  assert.equal(tableSheet('ar', 'x', shown, ROWS, 'الإجمالي').rightToLeft, true);
});

test('a file is named for its table and Riyadh\'s day, never UTC\'s', () => {
  assert.equal(riyadhDay(new Date('2026-12-16T21:30:00Z')), '2026-12-17');
  assert.equal(sheetFileName('Current stock', '2026-12-17'), 'Current-stock-2026-12-17.xlsx');
  assert.equal(sheetFileName('a/b:c', '2026-12-17'), 'a-b-c-2026-12-17.xlsx');
  assert.equal(sheetFileName('المخزون الحالي', '2026-12-17'), 'المخزون-الحالي-2026-12-17.xlsx');
});

// ---------------------------------------------------------------------------
// The chart
// ---------------------------------------------------------------------------

test('bars are shares of the largest, worked in BigInt; nothing has no bar, a little keeps a sliver', () => {
  assert.deepEqual(barShares(['10', '5', '0', '-3']), [100, 50, 0, 0]);
  assert.deepEqual(barShares(['1000000', '1']), [100, 0.5]);
  assert.deepEqual(barShares(['0.1', '0.3']), [33.3, 100]);
  assert.deepEqual(barShares([3n, 4n]), [75, 100]);
  // Whole numbers beside decimal text share its scale: 100 is twice 50.0, not a fifth of it.
  assert.deepEqual(barShares([100n, '50.0']), [100, 50]);
  assert.deepEqual(barShares(['0.5', 1n]), [50, 100]);
  assert.deepEqual(barShares(['0', '0']), [0, 0]);
  assert.deepEqual(barShares([]), []);
});

test('a chart shows the largest first, comparing decimal text exactly', () => {
  const rows = [{ k: 'a', v: '10.5' }, { k: 'b', v: '10.500001' }, { k: 'c', v: '9' }];
  assert.deepEqual(largestFirst(rows, (r) => r.v).map((r) => r.k), ['b', 'a', 'c']);
});

test('the chart keeps its figures in the shared table below it', () => {
  const src = readFileSync(new URL('../src/screens/BarChart.tsx', import.meta.url), 'utf8');
  assert.match(src, /<DataTable /);
  assert.match(src, /chart_figures/);
});

test('on a phone, the sort list names each shown column both ways, and reads back only what it offered', () => {
  const shown = [{ key: 'name' }, { key: 'qty:x' }];
  assert.equal(sortChoice(null), '');
  assert.equal(sortChoice({ key: 'name', direction: 'desc' }), 'name:desc');
  assert.deepEqual(parseSortChoice('name:asc', shown), { key: 'name', direction: 'asc' });
  assert.deepEqual(parseSortChoice('qty:x:desc', shown), { key: 'qty:x', direction: 'desc' });
  assert.equal(parseSortChoice('', shown), null);
  assert.equal(parseSortChoice('hidden:asc', shown), null);
  assert.equal(parseSortChoice('name:sideways', shown), null);
  assert.equal(parseSortChoice(':asc', shown), null);
  for (const c of [{ key: 'name', direction: 'asc' as const }, { key: 'qty:x', direction: 'desc' as const }]) {
    assert.deepEqual(parseSortChoice(sortChoice(c), shown), c);
  }
});

test('the phone sort list is shown only where the headings are hidden', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.data-table-phone-sort \{ display: none; \}/);
  const phone = css.slice(css.indexOf('/* On a phone, each row is a card'));
  assert.match(phone.slice(0, phone.indexOf('\n}\n')), /\.data-table-phone-sort \{ display: grid; \}/);
  const screen = readFileSync(new URL('../src/screens/DataTable.tsx', import.meta.url), 'utf8');
  assert.match(screen, /className="field data-table-phone-sort"/);
});

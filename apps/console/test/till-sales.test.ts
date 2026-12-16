import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ViewerFacility } from '../src/api.ts';
import { parseCsv } from '../src/csv.ts';
import { STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  branchLabels, bodyOf, clearMappingBody, columnProblems, guessColumns, guessDayFormat, holdsImport, holdsMapping, importBody,
  MAPPING_KINDS, mappingInForce, mappingLines, mappingQuantity, matchBranch, MAX_MAPPING_LINES, MAX_TILL_FILE_BYTES, MAX_TILL_NOTE,
  MAX_TILL_ROWS, NO_TILL_SALES_RIGHTS, prepareTillImport, readAmount, readDay, readQuantity, riyadhToday, ROW_AMOUNT, ROW_QUANTITY,
  setMappingBody, sumMinor, TILL_SALES, tillBranchesCsv, tillProductsCsv, tillReportFileName, tillSalesRights, tillUsageCsv, unmappedShare, vatBasisPoints, type BranchChoice, type Columns,
} from '../src/till-sales.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216001800_till_sales.sql');
const EDGE = read('supabase/functions/_shared/till-sales.ts');
const SCREEN = read('apps/console/src/screens/TillSales.tsx');
const APP = read('apps/console/src/App.tsx');

const NORTH = '01936f00-0000-7000-8000-000000000401';
const SOUTH = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const PRODUCT = '01936f00-0000-7000-8000-0000000e3101';
const PACK = '01936f00-0000-7000-8000-000000004201';
const D = '01936f00-0000-7000-8000-0000000c0001';

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({
      status: 'ok', decision_id: 'd', summary: {}, imports: [], next_before: null, import: {}, products: [], next: null, mappings: [],
      branches: [], usage: [],
    }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

const fac = (id: string, type: string, code: string, en: string, ar: string): ViewerFacility =>
  ({ facility_id: id, code, facility_type: type, name_en: en, name_ar: ar, brand_id: 'b' });
const FACILITIES = [
  fac(NORTH, 'branch', 'SM-N', 'Spicy North', 'سبايسي الشمال'),
  fac(SOUTH, 'branch', 'SM-S', 'Spicy South', 'سبايسي الجنوب'),
  fac(WAREHOUSE, 'warehouse', 'WH-1', 'Warehouse', 'المستودع'),
];

// --- the client ----------------------------------------------------------------

test('CONTROL: no till-sales call names an actor or a facility; the product mapped is the path', async () => {
  const f = fake();
  const a = api(f);
  const records = parseCsv('Date,Branch,SKU,Product,Qty,Total\n2026-12-01,SM-N,C1,Cola,3,34.50\n');
  const cols = guessColumns(records[0]!.fields);
  const prepared = prepareTillImport(records, cols, 'ymd', new Map([['SM-N', { kind: 'branch', branchId: NORTH }]]));
  assert.ok(prepared.ok);
  await a.importTillSales(importBody({ decision_id: D }, { fileName: ' sales.csv ', vatBp: 1500, prepared: prepared.value, note: ' ' }));
  await a.tillSalesImports(null);
  await a.tillSalesImport(D);
  await a.tillProducts({ on: null, unmappedOnly: true, after: null });
  await a.tillProducts({ on: '2026-12-01', unmappedOnly: false, after: { after_code: 'C1', after_id: PRODUCT } });
  await a.tillProductMappings(PRODUCT);
  await a.setTillProductMapping(PRODUCT, setMappingBody({ decision_id: D }, {
    effectiveFrom: '2026-12-01', lines: [{ item_unit_id: PACK, quantity: '0.33' }], reason: ' Recipe card. ',
  }));
  await a.clearTillProductMapping(PRODUCT, clearMappingBody({ decision_id: D }, { effectiveFrom: '2026-12-02', reason: 'Dropped.' }));
  await a.tillSalesByBranch({ from: '2026-12-01', to: '2027-01-01' });
  await a.tillSalesByProduct(NORTH, { from: '2026-12-01', to: '2027-01-01' });
  await a.tillSalesUsage(NORTH, { from: '2026-12-01', to: '2027-01-01' });
  for (const s of f.sent) {
    for (const k of keys(s.body)) assert.ok(!['actor_id', 'person_id', 'facility_id', 'till_product_id', 'kind'].includes(k), `${s.url}: ${k}`);
    assert.doesNotMatch(s.url, /facility_id|actor/, s.url);
  }
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /till-sales/imports',
    'GET /till-sales/imports?limit=20',
    `GET /till-sales/imports/${D}`,
    'GET /till-sales/products?unmapped_only=true',
    `GET /till-sales/products?on=2026-12-01&after_code=C1&after_id=${PRODUCT}`,
    `GET /till-sales/products/${PRODUCT}/mappings`,
    `POST /till-sales/products/${PRODUCT}/mapping`,
    `POST /till-sales/products/${PRODUCT}/mapping/clear`,
    'GET /till-sales/branches?from=2026-12-01&to=2027-01-01',
    `GET /till-sales/branches/${NORTH}/products?from=2026-12-01&to=2027-01-01`,
    `GET /till-sales/branches/${NORTH}/usage?from=2026-12-01&to=2027-01-01`,
  ]);
  // Every path the console asks is one the edge routes.
  for (const p of ["'imports'", "'products'", "'mappings'", "'mapping'", "'clear'", "'branches'", "'usage'"]) assert.ok(EDGE.includes(p), p);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, file_name: 'sales.csv', amounts_vat_bp: 1500, note: null, left_out: [],
    rows: [{ line: 2, branch_id: NORTH, day: '2026-12-01', code: 'C1', name: 'Cola', quantity: '3', amount_minor: 3450 }],
  });
  assert.deepEqual(f.sent[6]!.body, { decision_id: D, effective_from: '2026-12-01', lines: [{ item_unit_id: PACK, quantity: '0.33' }], reason: 'Recipe card.' });
});

test('the edge\'s and 0031\'s bounds are the console\'s, read from their sources', () => {
  assert.match(EDGE, new RegExp(`ROW_LIMIT = ${MAX_TILL_ROWS.toLocaleString('en').replace(/,/g, '_')};`));
  assert.match(EDGE, /FILE_LIMIT = 16 \* 1024 \* 1024;/);
  assert.equal(MAX_TILL_FILE_BYTES, 16 * 1024 * 1024);
  assert.match(MIGRATION, /'an import holds 1 to 50000 rows'/);
  assert.match(MIGRATION, /'a mapping has 1 to 50 lines'/);
  assert.equal(MAX_MAPPING_LINES, 50);
  assert.match(MIGRATION, /'a note is at most 500 characters'/);
  assert.equal(MAX_TILL_NOTE, 500);
  // A row's quantity and amount are 0031's own patterns.
  assert.ok(MIGRATION.includes(`!~ '${ROW_QUANTITY.source.replace('\\.', '\\.')}'`), ROW_QUANTITY.source);
  assert.ok(MIGRATION.includes(`!~ '${ROW_AMOUNT.source}'`), ROW_AMOUNT.source);
  // 15 digits never pass 2^53: an amount the console sends is one JSON carries exactly.
  assert.ok(Number('9'.repeat(15)) < Number.MAX_SAFE_INTEGER);
  // A mapping names only these kinds.
  assert.match(MIGRATION, /erp\.assert_item_active\(lu\.item_id, array\['raw_ingredient', 'semi_finished', 'finished_product', 'packaging'\]\)/);
  assert.deepEqual([...MAPPING_KINDS].sort(), ['finished_product', 'packaging', 'raw_ingredient', 'semi_finished']);
});

// --- who and where -----------------------------------------------------------------

const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'till_sales')!;

function viewerWith(perms: string[], state = 'pilot', preview = false) {
  const v = toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: true, facilities: [],
    permissions: perms, states: { 'sales.till_sales': state, 'inventory.items': 'enabled', 'ordering.branch_order_reports': 'enabled' },
    brands: [], units: [],
  } as never);
  return { ...v, preview };
}
const rights = (facilityId: string | null, perms: string[], state = 'pilot', preview = false) => {
  const v = viewerWith(perms, state, preview);
  return tillSalesRights(facilityId, v, ENTRY, itemIsVisible, itemIsWritable, perms.includes('inventory.items:read'),
    perms.includes('ordering.branch_order_reports:read'));
};
const ACCOUNTANT = ['sales.till_sales:read', 'sales.till_sales:write', 'inventory.items:read', 'ordering.branch_order_reports:read'];
const GM = ['sales.till_sales:read', 'inventory.items:read', 'ordering.branch_order_reports:read'];

test('CONTROL: till sales are read and changed organisation-wide only; importing is write, mapping is write and items read', () => {
  assert.equal(ENTRY.capability, TILL_SALES);
  assert.equal(ENTRY.action, 'read');
  assert.equal(ENTRY.alsoReads, undefined, 'the imports and the sales ask nothing besides');
  // Every 0031 route asks with no facility.
  const asks = [...MIGRATION.matchAll(/perform erp\.assert_permitted\(p_actor_id, '[a-z_.]+', '[a-z]+', ([^)]+)\);/g)].map((m) => m[1]);
  assert.ok(asks.length >= 13);
  assert.ok(asks.every((a) => a === 'null'), asks.join(', '));
  assert.match(MIGRATION, /'sales\.till_sales', 'write', null\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.items', 'read', null\);\s+perform erp\.assert_till_mapping_decision_is_new/);
  assert.match(MIGRATION, /'sales\.till_sales', 'read', null\);\s+perform erp\.assert_permitted\(p_actor_id, 'ordering\.branch_order_reports', 'read', null\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.items', 'read', null\);/);

  assert.deepEqual(rights(null, ACCOUNTANT), { holds: true, sees: true, readsMappings: true, readsUsage: true, imports: true, maps: true });
  assert.deepEqual(rights(null, GM), { holds: true, sees: true, readsMappings: true, readsUsage: true, imports: false, maps: false });
  // At a facility, nothing is read or offered: the page says to choose the organisation.
  assert.deepEqual(rights(NORTH, ACCOUNTANT), { ...NO_TILL_SALES_RIGHTS, holds: true });
  // Without items, no mapping is read or set; without reports, no usage.
  assert.deepEqual(rights(null, ACCOUNTANT.filter((p) => p !== 'inventory.items:read')),
    { holds: true, sees: true, readsMappings: false, readsUsage: false, imports: true, maps: false });
  assert.deepEqual(rights(null, ACCOUNTANT.filter((p) => p !== 'ordering.branch_order_reports:read')),
    { holds: true, sees: true, readsMappings: true, readsUsage: false, imports: true, maps: true });
  // Read-only, withdrawn and a preview read and admit nothing new; hidden is nothing.
  for (const [state, preview] of [['read_only', false], ['withdrawn', false], ['pilot', true]] as const) {
    assert.deepEqual(rights(null, ACCOUNTANT, state, preview), { holds: true, sees: true, readsMappings: true, readsUsage: true, imports: false, maps: false }, state);
  }
  assert.deepEqual(rights(null, ACCOUNTANT, 'hidden'), NO_TILL_SALES_RIGHTS);
  assert.deepEqual(rights(null, []), NO_TILL_SALES_RIGHTS);
  assert.match(APP, /tillSales: tillSalesRights\(facilityId, viewer, TILL_SALES, itemIsVisible, itemIsWritable,\s+itemIsVisible\(ITEMS, viewer\), itemIsVisible\(BRANCH_ORDER_REPORTS, viewer\)\),/);
  assert.match(APP, /if \(!ctx\.tillSales\.holds\) return <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;\s+if \(!ctx\.tillSales\.sees\) return <Notice tone="info" text=\{t\(lang, 'ts_choose_org'\)\} \/>;/);
  // The screens offer the forms and the reads only by those rights.
  assert.match(SCREEN, /if \(!ctx\.tillSales\.imports\) \{/);
  assert.match(SCREEN, /\{ctx\.tillSales\.maps \? \(/);
  assert.match(SCREEN, /if \(readsUsage\) \{\s+void api\.tillSalesUsage/);
  assert.match(SCREEN, /\{ctx\.tillSales\.readsMappings\s+\? <button/);
});

test('the routes round-trip, belong to the till-sales entry, and never name a facility, a branch or a day', () => {
  const routes: Route[] = [{ screen: 'till_sales' }, { screen: 'till_sales_import' }, { screen: 'till_sales_products' }];
  for (const r of routes) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'till_sales');
  }
  for (const bad of ['#till_sales/x', `#till_sales/${NORTH}`, '#till_sales/import/x', '#till_sales/products/2026-12-01']) {
    assert.equal(parseRoute(bad).screen, 'unknown', bad);
  }
});

// --- days, quantities and amounts -------------------------------------------------

test('a day is read in the format chosen, as calendar text, never rolled over and never a moment', () => {
  assert.equal(readDay('2026-12-01', 'ymd'), '2026-12-01');
  assert.equal(readDay('1/12/2026', 'dmy'), '2026-12-01');
  assert.equal(readDay('12/1/2026', 'mdy'), '2026-12-01');
  assert.equal(readDay('01.12.2026 23:59', 'dmy'), '2026-12-01', 'a spreadsheet\'s time is dropped');
  assert.equal(readDay('2026-12-01T00:00:00', 'ymd'), '2026-12-01');
  assert.equal(readDay('٠١/١٢/٢٠٢٦', 'dmy'), '2026-12-01', 'Arabic-Indic digits');
  assert.equal(readDay('30/02/2026', 'dmy'), null, '30 February is never 2 March');
  assert.equal(readDay('2026-13-01', 'ymd'), null);
  assert.equal(readDay('1/12/26', 'dmy'), null, 'a two-digit year is not guessed');
  assert.equal(readDay('2026-12-01', 'dmy'), null, 'read only in the format chosen');
  assert.equal(readDay('', 'ymd'), null);
  assert.equal(guessDayFormat(['2026-12-01']), 'ymd');
  assert.equal(guessDayFormat(['12/13/2026']), 'mdy');
  assert.equal(guessDayFormat(['13/12/2026', '01/12/2026']), 'dmy');
  assert.equal(guessDayFormat(['01/12/2026']), 'dmy', 'Saudi Arabia writes the day first');
  assert.equal(riyadhToday(new Date('2026-12-15T21:30:00Z')), '2026-12-16', '21:30 UTC is the next day in Riyadh');
});

test('CONTROL: an amount in riyals becomes whole halalas digit by digit; a third place is refused, never rounded', () => {
  assert.equal(readAmount('0.29'), 29, 'a float makes 28.999… of it');
  assert.equal(readAmount('23.5'), 2350);
  assert.equal(readAmount('1,234.56'), 123456);
  assert.equal(readAmount('SAR 12.00'), 1200);
  assert.equal(readAmount('12.00 ر.س'), 1200);
  assert.equal(readAmount('(12.50)'), -1250, 'an accountant\'s negative');
  assert.equal(readAmount('-0'), 0);
  assert.equal(readAmount('٢٣٫٥'), 2350, 'Arabic digits and decimal mark');
  assert.equal(readAmount('23.505'), null);
  assert.equal(readAmount('1.2.3'), null);
  assert.equal(readAmount('1e3'), null);
  assert.equal(readAmount(''), null);
  assert.equal(readAmount('9'.repeat(13)), Number(`${'9'.repeat(13)}00`), 'fifteen digits of halalas');
  assert.equal(readAmount('9'.repeat(14)), null, 'past 0031\'s fifteen digits');
  for (const v of ['0.29', '23.5', '(12.50)', '٢٣٫٥']) assert.match(String(readAmount(v)), ROW_AMOUNT, v);
  assert.equal(vatBasisPoints('15'), 1500);
  assert.equal(vatBasisPoints('15.5'), 1550);
  assert.equal(vatBasisPoints('0'), 0);
  assert.equal(vatBasisPoints('100'), 10000);
  assert.equal(vatBasisPoints('101'), null);
  assert.equal(vatBasisPoints('15.555'), null);
  assert.equal(vatBasisPoints('-1'), null);
});

test('a quantity is 0031\'s decimal text, a refund\'s negative included', () => {
  assert.equal(readQuantity('3'), '3');
  assert.equal(readQuantity('3.000000000'), '3', 'trailing zeros say nothing');
  assert.equal(readQuantity('0.50'), '0.5');
  assert.equal(readQuantity('-2'), '-2');
  assert.equal(readQuantity('007'), '7');
  assert.equal(readQuantity('1,000'), '1000');
  assert.equal(readQuantity('٣'), '3');
  assert.equal(readQuantity('1.1234567'), null);
  assert.equal(readQuantity('1234567890123'), null);
  assert.equal(readQuantity('abc'), null);
  assert.equal(mappingQuantity('0.33'), '0.33');
  assert.equal(mappingQuantity('٠٫٥'), '0.5');
  assert.equal(mappingQuantity('0'), null, 'more than nothing');
  assert.equal(mappingQuantity('-1'), null);
});

// --- the file ------------------------------------------------------------------

const HEADER = 'Date,Branch,SKU,Product,Qty,Total';
const FILE = parseCsv(`${HEADER}\n01/12/2026,SM-N,C1,Cola,3,34.50\n01/12/2026,Spicy South,B2,Burger,2,46.00\n01/12/2026,Old Mall,B2,Burger,1,23\n\n`);
const COLS = guessColumns(FILE[0]!.fields);

test('the columns are guessed from the header, each once, and the name alone may be none', () => {
  assert.deepEqual(COLS, { day: 0, branch: 1, code: 2, name: 3, quantity: 4, amount: 5 });
  assert.deepEqual(guessColumns(['التاريخ', 'الفرع', 'الكود', 'الكمية', 'المبلغ']), { day: 0, branch: 1, code: 2, name: null, quantity: 3, amount: 4 });
  assert.deepEqual(columnProblems({ ...COLS, name: null }), { missing: [], twice: false });
  assert.deepEqual(columnProblems({ ...COLS, amount: null }), { missing: ['amount'], twice: false });
  assert.deepEqual(columnProblems({ ...COLS, amount: 4 }), { missing: [], twice: true });
});

test('CONTROL: every branch the file names is matched or left out on purpose, and nothing is skipped unseen', () => {
  const body = bodyOf(FILE);
  assert.equal(body.length, 3, 'the blank line is no row');
  assert.deepEqual(branchLabels(body, 1), [{ label: 'SM-N', rows: 1 }, { label: 'Spicy South', rows: 1 }, { label: 'Old Mall', rows: 1 }]);
  assert.deepEqual(matchBranch('sm-n', FACILITIES), { kind: 'branch', branchId: NORTH }, 'by code, without case');
  assert.deepEqual(matchBranch('Spicy South', FACILITIES), { kind: 'branch', branchId: SOUTH });
  assert.deepEqual(matchBranch('سبايسي الشمال', FACILITIES), { kind: 'branch', branchId: NORTH });
  assert.deepEqual(matchBranch('WH-1', FACILITIES), { kind: 'undecided' }, 'a warehouse has no tills');
  assert.deepEqual(matchBranch('Old Mall', FACILITIES), { kind: 'undecided' });
  assert.deepEqual(matchBranch('', FACILITIES), { kind: 'undecided' });

  const auto = new Map(branchLabels(body, 1).map((l) => [l.label, matchBranch(l.label, FACILITIES)]));
  const undecided = prepareTillImport(FILE, COLS, 'dmy', auto);
  assert.deepEqual(undecided, { ok: false, problems: [{ kind: 'undecided', label: 'Old Mall' }] }, 'Upload is refused until decided');

  const decided = new Map<string, BranchChoice>(auto).set('Old Mall', { kind: 'left_out' });
  const ok = prepareTillImport(FILE, COLS, 'dmy', decided);
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.leftOut, [{ label: 'Old Mall', rows: 1 }], 'left out, and recorded with its rows');
  assert.deepEqual(ok.value.rows.map((r) => [r.line, r.branch_id, r.day, r.code, r.quantity, r.amount_minor]), [
    [2, NORTH, '2026-12-01', 'C1', '3', 3450], [3, SOUTH, '2026-12-01', 'B2', '2', 4600],
  ]);
  assert.equal(ok.value.firstDay, '2026-12-01');
  assert.equal(ok.value.lastDay, '2026-12-01');

  const none = new Map<string, BranchChoice>([['SM-N', { kind: 'left_out' }], ['Spicy South', { kind: 'left_out' }], ['Old Mall', { kind: 'left_out' }]]);
  assert.deepEqual(prepareTillImport(FILE, COLS, 'dmy', none), { ok: false, problems: [{ kind: 'nothing_left' }] });
});

test('a row that cannot be read is refused by its line before anything is sent; a left-out row is never read', () => {
  const file = parseCsv(`${HEADER}\n31/02/2026,SM-N,C1,Cola,3,34.50\n01/12/2026,SM-N,,Cola,3,1\n01/12/2026,SM-N,C1,Cola,x,1\n01/12/2026,SM-N,C1,Cola,1,1.234\n01/12/2026,SM-N,C1\nbad,Old Mall,,,,\n`);
  const choices = new Map<string, BranchChoice>([['SM-N', { kind: 'branch', branchId: NORTH }], ['Old Mall', { kind: 'left_out' }]]);
  const r = prepareTillImport(file, COLS, 'dmy', choices);
  assert.deepEqual(r, {
    ok: false,
    problems: [
      { kind: 'day', line: 2, value: '31/02/2026' }, { kind: 'code', line: 3 }, { kind: 'quantity', line: 4, value: 'x' },
      { kind: 'amount', line: 5, value: '1.234' }, { kind: 'width', line: 6 },
    ],
  });
  assert.deepEqual(prepareTillImport(parseCsv(HEADER), COLS, 'dmy', new Map()), { ok: false, problems: [{ kind: 'empty' }] });
  assert.deepEqual(prepareTillImport(FILE, { ...COLS, amount: null } as Columns, 'dmy', new Map()), { ok: false, problems: [{ kind: 'columns' }] });
  const big = parseCsv(`${HEADER}\n${'01/12/2026,SM-N,C1,Cola,1,1\n'.repeat(MAX_TILL_ROWS + 1)}`);
  assert.deepEqual(prepareTillImport(big, COLS, 'dmy', choices), { ok: false, problems: [{ kind: 'too_many', rows: MAX_TILL_ROWS + 1 }] });
});

test('a blank branch is never left out, and names 0031 reads as one are left out once, as 0031 asks', () => {
  const file = parseCsv(`${HEADER}\n01/12/2026,SM-N,C1,Cola,3,34.50\n01/12/2026,,C1,Cola,1,1\n01/12/2026,Old Mall,C1,Cola,1,1\n01/12/2026,OLD MALL,C1,Cola,1,1\n`);
  const blankOut = new Map<string, BranchChoice>([['SM-N', { kind: 'branch', branchId: NORTH }], ['', { kind: 'left_out' }],
    ['Old Mall', { kind: 'left_out' }], ['OLD MALL', { kind: 'left_out' }]]);
  assert.deepEqual(prepareTillImport(file, COLS, 'dmy', blankOut), { ok: false, problems: [{ kind: 'undecided', label: '' }] },
    '0031 refuses a blank label left out, so it is never sent as one');
  const matched = new Map<string, BranchChoice>(blankOut).set('', { kind: 'branch', branchId: SOUTH });
  const ok = prepareTillImport(file, COLS, 'dmy', matched);
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.leftOut, [{ label: 'Old Mall', rows: 2 }], 'one name, compared without case, with both its rows');
  assert.deepEqual(new Set(ok.value.leftOut.map((l) => l.label.trim().toLowerCase())).size, ok.value.leftOut.length);
  assert.match(SCREEN, /\{l\.label === '' \? null : <option value="-">/, 'a blank label is not offered Leave out');
  assert.match(SCREEN, /p\.label === '' \? t\(lang, 'ts_problem_blank_label'\)/);
});

test('Back from a product asks before dropping typed lines, and waits while a write is out or in doubt', () => {
  assert.match(SCREEN, /<button type="button" className="link" disabled=\{held > 0\} onClick=\{\(\) => \{ if \(ctx\.mayLeave\(\)\) onBack\(\); \}\}>/);
  assert.doesNotMatch(SCREEN, /onClick=\{\(\) => \{ setOpen\(null\)/, 'no Back closes the product without asking');
  assert.match(APP, /mayLeave: \(\) => guard\.allows\(\),/);
});

test('CONTROL: the report downloads as shown, UTF-8 with a byte-order mark, CRLF, riyals from BigInt and no formula', () => {
  const branches = [
    { branch_id: NORTH, branch_code: 'SM-N', branch_name_en: 'Spicy North', branch_name_ar: 'سبايسي الشمال', day_count: 3,
      amount_minor: 107500, unmapped_amount_minor: 12500, unmapped_line_count: 2, currency: 'SAR' },
    { branch_id: SOUTH, branch_code: 'SM-S', branch_name_en: '=cmd', branch_name_ar: 'سبايسي الجنوب', day_count: 1,
      amount_minor: 29, unmapped_amount_minor: 0, unmapped_line_count: 0, currency: 'SAR' },
  ];
  const csv = tillBranchesCsv('en', branches);
  assert.ok(csv.startsWith('﻿'), 'Excel reads UTF-8 only after a byte-order mark');
  assert.deepEqual(csv.slice(1).split('\r\n'), [
    'Branch code,Branch,Days,Sales without VAT (SAR),Of products not mapped (SAR)',
    'SM-N,Spicy North,3,1075.00,125.00',
    "SM-S,'=cmd,1,0.29,0.00",
    ',Total,,1075.29,125.00',
    '',
  ]);
  assert.match(tillBranchesCsv('ar', branches), /سبايسي الشمال/);

  const products = tillProductsCsv('en', [
    { till_product_id: PRODUCT, code: 'C1', name: 'Cola, large', quantity: '20', amount_minor: 4600, unmapped_quantity: '0', currency: 'SAR' },
    { till_product_id: D, code: 'F1', name: 'Fries', quantity: '-1', amount_minor: -500, unmapped_quantity: '-1', currency: 'SAR' },
  ]);
  assert.deepEqual(products.slice(1).split('\r\n'), [
    'Product code,Product name,Quantity,Sales without VAT (SAR),Not mapped',
    'C1,"Cola, large",20,46.00,0',
    'F1,Fries,-1,-5.00,-1',
    ',Total,,41.00,',
    '',
  ]);
  const usage = tillUsageCsv('en', (k) => (k === 'l' ? 'litre' : k), [
    { item_id: PACK, code: 'OIL', name_en: 'Oil', name_ar: 'زيت', item_kind: 'raw_ingredient', base_unit_key: 'l',
      expected_base_quantity: '0.4', received_base_quantity: '10', difference_base_quantity: '9.6' },
  ]);
  assert.equal(usage.slice(1).split('\r\n')[1], 'OIL,Oil,litre,0.4,10,9.6');

  const period = { from: '2026-12-01', to: '2027-01-01' };
  assert.equal(tillReportFileName('branches', period), 'till-sales-branches_2026-12-01_2026-12-31.csv');
  assert.equal(tillReportFileName('products', period, 'SM/N'), 'till-sales-products_SM_N_2026-12-01_2026-12-31.csv');
  for (const kind of ['branches', 'products', 'usage']) assert.match(SCREEN, new RegExp(`download\\(tillReportFileName\\('${kind}'`));
});

// --- mappings ------------------------------------------------------------------

test('a mapping is 1 to 50 lines, one per item, each a pack and a quantity more than nothing, and nothing else', () => {
  const line = (itemId: string, itemUnitId: string, quantity: string) => ({ itemId, itemUnitId, quantity });
  assert.deepEqual(mappingLines([line('i1', 'u1', '0.33'), line('i2', 'u2', '1')]),
    { ok: true, value: [{ item_unit_id: 'u1', quantity: '0.33' }, { item_unit_id: 'u2', quantity: '1' }] });
  assert.deepEqual(mappingLines([]), { ok: false, problem: 'none' });
  assert.deepEqual(mappingLines(Array.from({ length: 51 }, (_, i) => line(`i${i}`, `u${i}`, '1'))), { ok: false, problem: 'too_many' });
  assert.deepEqual(mappingLines([line('i1', '', '1')]), { ok: false, problem: 'pack', line: 1 });
  assert.deepEqual(mappingLines([line('i1', 'u1', '1'), line('i1', 'u9', '2')]), { ok: false, problem: 'item_twice', line: 2 });
  assert.deepEqual(mappingLines([line('i1', 'u1', '0')]), { ok: false, problem: 'quantity', line: 1 });
  assert.deepEqual(clearMappingBody({ decision_id: D }, { effectiveFrom: '2026-12-02', reason: ' x ' }), { decision_id: D, effective_from: '2026-12-02', reason: 'x' });
});

test('a lost write is known by its own id when the record is read again', () => {
  const mappings = [{ decision_id: 'a', kind: 'mapping_cleared', in_force_today: false }, { decision_id: 'b', kind: 'mapping_set', in_force_today: true }];
  assert.equal(holdsMapping(mappings, 'b'), true);
  assert.equal(holdsMapping(mappings, 'c'), false);
  assert.equal(holdsMapping(null, 'b'), false);
  assert.equal(holdsImport({ imports: [{ decision_id: 'x' }] }, 'x'), true);
  assert.equal(holdsImport({ imports: [] }, 'x'), false);
  assert.equal(mappingInForce(mappings as never)?.decision_id, 'b');
  assert.equal(mappingInForce([{ decision_id: 'a', kind: 'mapping_cleared', in_force_today: true }] as never), null);
  assert.match(SCREEN, /\(seen\) => holdsMapping\(seen, ids\.decision_id\)/);
});

test('the report totals are BigInt, never a float', () => {
  const rows = [{ amount_minor: 2 ** 52, unmapped_amount_minor: 2 ** 52 }, { amount_minor: 2 ** 52, unmapped_amount_minor: 1 }];
  assert.equal(sumMinor(rows), 2n ** 53n);
  assert.equal(unmappedShare(rows), 2n ** 52n + 1n);
});

// --- words -----------------------------------------------------------------------

test('every constraint 0031 raises for a person to act on is worded in both languages, and its retry keys are not', () => {
  const unreachable = new Set([
    // The retry keys: a route's is already_recorded.
    'till_sales_import_decision_pkey', 'till_mapping_decision_pkey',
    // Guards no route reaches, a 404, and two the console never sends wrong.
    'till_sales_day_fixed', 'till_sales_day_never_deleted', 'facility_exists', 'page_size', 'till_products_cursor',
  ]);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !unreachable.has(c));
  assert.ok(raised.length >= 20, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of [...raised, 'till_mapping_line_quantity_is_exact', 'till_mapping_line_base_is_exact']) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /till_(sales_import|mapping)_decision_pkey:/, 'a native collision is no "already saved"');
  assert.match(MIGRATION, /erp\.recipe_quantity\(v_line -> 'quantity', lu\.factor, false, 'line ' \|\| v_no, 'till_mapping_line'\)/);
  // Every till string is in both languages, and the Arabic is not the English.
  for (const k of Object.keys(STRINGS.en).filter((k) => k.startsWith('ts_') || k.startsWith('rule_ts_'))) {
    const en = STRINGS.en[k as keyof typeof STRINGS.en];
    const ar = STRINGS.ar[k as keyof typeof STRINGS.ar];
    assert.ok(ar !== undefined && ar !== '' && ar !== en, k);
    assert.deepEqual([...ar.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), `${k}: placeholders`);
  }
});

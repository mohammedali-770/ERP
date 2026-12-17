import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BranchOrderSummaryRow, type BranchOrderTotalRow, type BranchScorecardRow, type Fetch, type ViewerFacility, type ViewerUnit } from '../src/api.ts';
import {
  addDays, averageScore, rankScores, wastePercent, BRANCH_ORDER_REPORTS, daysBetween, formatTotal, isDay, lastDay, MAX_PERIOD_DAYS, monthOf, monthPeriod, rangePeriod,
  reportFileName, reportPlace, riyals, scorecardCsv, SCORE_MONEY, scoreTotal, shiftMonth, summaryCsv, toCsv, totalMinor, totalsCsv,
  unpricedItems, unpricedLines, unpricedShown,
} from '../src/branch-order-reports.ts';
import { asKey } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261215000200_branch_order_reports.sql');
const EDGE = read('supabase/functions/_shared/branch-order-reports.ts');
const LOGIC = read('apps/console/src/branch-order-reports.ts');
const SCREEN = read('apps/console/src/screens/BranchOrderReports.tsx');
const APP = read('apps/console/src/App.tsx');
const SCORECARD_SQL = read('supabase/migrations/20261216007700_branch_scorecard.sql');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const OTHER_BRANCH = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_order_reports')!;

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: init?.body });
    return new Response(JSON.stringify({ status: 'ok', summary: [], totals: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });

function viewerWith(perms: string[], state = 'enabled') {
  return toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: false, facilities: [],
    permissions: perms, states: { [BRANCH_ORDER_REPORTS]: state }, brands: [], units: [],
  } as never);
}
const fac = (id: string, type: string, code = 'X'): ViewerFacility => ({ facility_id: id, code, facility_type: type, name_en: 'x', name_ar: 'س', brand_id: 'b' });

// What 0027 answers for the pgTAP fixture (supabase/tests/210_branch_order_reports_test.sql).
const SUMMARY: BranchOrderSummaryRow[] = [
  row(BRANCH, 'BR-001', 'MB-200', 'carton', '200', 1, '1', '200', 4000, 'piece'),
  row(BRANCH, 'BR-001', 'CHK-10', 'carton', '10', 1, '1.25', '12.5', 23750, 'kg'),
  row(OTHER_BRANCH, 'BR-002', 'MB-200', 'piece', '1', 1, '50', '50', 0, 'piece'),
  row(OTHER_BRANCH, 'BR-002', 'CHK-10', 'carton', '10', 1, '1.666667', '16.66667', 31667, 'kg'),
];
const TOTALS: BranchOrderTotalRow[] = [
  { branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Olaya', branch_name_ar: 'العليا', order_count: 1, line_count: 2, unpriced_line_count: 0, value_minor: 27750, currency: 'SAR' },
  { branch_id: OTHER_BRANCH, branch_code: 'BR-002', branch_name_en: 'Malaz', branch_name_ar: 'الملز', order_count: 1, line_count: 2, unpriced_line_count: 1, value_minor: 31667, currency: 'SAR' },
];
const UNITS: ViewerUnit[] = [
  { unit_key: 'carton', dimension: 'pack', name_en: 'Carton', name_ar: 'كرتون', symbol_en: 'ctn', symbol_ar: 'كرتون' },
  { unit_key: 'piece', dimension: 'count', name_en: 'Piece', name_ar: 'حبة', symbol_en: 'pc', symbol_ar: 'حبة' },
  { unit_key: 'kg', dimension: 'mass', name_en: 'Kilogram', name_ar: 'كيلوغرام', symbol_en: 'kg', symbol_ar: 'كغ' },
];

function row(branch: string, code: string, item: string, unit: string, factor: string, orders: number, qty: string, base: string,
             value: number, baseUnit: string): BranchOrderSummaryRow {
  return {
    branch_id: branch, branch_code: code, branch_name_en: code === 'BR-001' ? 'Olaya' : 'Malaz', branch_name_ar: code === 'BR-001' ? 'العليا' : 'الملز',
    supplier_id: WAREHOUSE, supplier_code: 'WH-001', supplier_name_en: 'Central warehouse', supplier_name_ar: 'المستودع المركزي',
    item_id: `i-${item}`, item_code: item, item_name_en: item === 'CHK-10' ? 'Chicken' : 'Meal box', item_name_ar: item === 'CHK-10' ? 'دجاج' : 'علبة وجبة',
    base_unit_key: baseUnit, item_unit_id: `u-${item}-${unit}`, unit_key: unit, factor, order_count: orders, received_quantity: qty,
    received_base_quantity: base, value_minor: value, currency: 'SAR',
  };
}

// --- the client ----------------------------------------------------------------

test('CONTROL: a report is two reads, its period stated as the two days given, and names no actor; organisation-wide sends no facility', async () => {
  const f = fake();
  const a = api(f);
  await a.branchOrderItemSummary({ facilityId: WAREHOUSE, from: '2026-12-01', to: '2027-01-01', branchId: null });
  await a.branchOrderItemSummary({ facilityId: null, from: '2026-12-01', to: '2027-01-01', branchId: BRANCH });
  await a.branchOrderBranchTotals({ facilityId: null, from: '2026-02-01', to: '2026-03-01' });
  assert.deepEqual(f.sent.map((s) => [s.method, s.url.replace('https://edge.test/functions/v1', ''), s.body]), [
    ['GET', `/branch-order-reports/summary?facility_id=${WAREHOUSE}&from=2026-12-01&to=2027-01-01`, undefined],
    ['GET', `/branch-order-reports/summary?from=2026-12-01&to=2027-01-01&branch_id=${BRANCH}`, undefined],
    ['GET', '/branch-order-reports/totals?from=2026-02-01&to=2026-03-01', undefined],
  ]);
  for (const s of f.sent) assert.doesNotMatch(s.url, /actor|person|employee/);
  // The paths and fields are the edge's own.
  assert.match(EDGE, /'summary'/);
  assert.match(EDGE, /'totals'/);
  for (const field of ["'from'", "'to'", "'branch_id'"]) assert.ok(EDGE.includes(field), field);
});

test('the client reads the edge\'s answer whole: quantities stay text and amounts whole halalas', async () => {
  const fetch: Fetch = async () => new Response(JSON.stringify({ status: 'ok', summary: SUMMARY, totals: TOTALS }), { status: 200 });
  const a = createApi({ base: 'https://edge.test', fetch, token: () => 't' });
  const s = await a.branchOrderItemSummary({ facilityId: null, from: '2026-12-01', to: '2027-01-01', branchId: null });
  const t = await a.branchOrderBranchTotals({ facilityId: null, from: '2026-12-01', to: '2027-01-01' });
  assert.ok(s.ok && t.ok);
  assert.equal(s.value[3]!.received_quantity, '1.666667');
  assert.equal(t.value[1]!.value_minor, 31667);
});

// --- the period ----------------------------------------------------------------

test('a month is its first day to the first of the next, across a year\'s end and a leap February', () => {
  assert.deepEqual(monthPeriod('2026-12'), { ok: true, period: { from: '2026-12-01', to: '2027-01-01' } });
  assert.deepEqual(monthPeriod('2028-02'), { ok: true, period: { from: '2028-02-01', to: '2028-03-01' } });
  assert.deepEqual(monthPeriod('٢٠٢٦-٠٢'), { ok: true, period: { from: '2026-02-01', to: '2026-03-01' } }, 'Arabic-Indic digits');
  for (const bad of ['', '2026-13', '2026-00', '2026-1', '2026-12-01', 'December']) assert.deepEqual(monthPeriod(bad), { ok: false, problem: 'month' }, bad);
  assert.equal(lastDay({ from: '2028-02-01', to: '2028-03-01' }), '2028-02-29');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-05', -17), '2024-12');
});

test('CONTROL: chosen days count the last one too, are sent as the day after it, and are never defaulted', () => {
  assert.deepEqual(rangePeriod('2026-12-01', '2026-12-01'), { ok: true, period: { from: '2026-12-01', to: '2026-12-02' } }, 'one day');
  assert.deepEqual(rangePeriod('2026-12-15', '2026-12-31'), { ok: true, period: { from: '2026-12-15', to: '2027-01-01' } });
  // A half-typed date, as <input type=date> reports one, is refused: never "since ever" or "until now".
  assert.deepEqual(rangePeriod('', '2026-12-31'), { ok: false, problem: 'first' });
  assert.deepEqual(rangePeriod('2026-12-01', ''), { ok: false, problem: 'last' });
  // Off the calendar, as the edge refuses it (its day()), and a moment rather than a day.
  assert.deepEqual(rangePeriod('2026-02-30', '2026-03-01'), { ok: false, problem: 'first' });
  assert.deepEqual(rangePeriod('2026-12-01T00:00:00+03:00', '2026-12-02'), { ok: false, problem: 'first' });
  assert.deepEqual(rangePeriod('2026-12-02', '2026-12-01'), { ok: false, problem: 'order' });
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('2028-02-29'), true);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
});

test('CONTROL: a period is at most 0027\'s 366 days, a leap year whole, and one day more is refused before asking', () => {
  assert.match(MIGRATION, /p_to - p_from > 366 then/);
  assert.equal(MAX_PERIOD_DAYS, 366);
  assert.deepEqual(rangePeriod('2028-01-01', '2028-12-31'), { ok: true, period: { from: '2028-01-01', to: '2029-01-01' } });
  assert.deepEqual(rangePeriod('2026-01-01', '2027-01-01'), { ok: true, period: { from: '2026-01-01', to: '2027-01-02' } }, '366 days');
  assert.deepEqual(rangePeriod('2026-01-01', '2027-01-02'), { ok: false, problem: 'too_long' }, '367 days');
  assert.deepEqual(rangePeriod('2028-01-01', '2029-01-01'), { ok: false, problem: 'too_long' }, 'a leap year and a day');
});

test('CONTROL: "this month" is Riyadh\'s, so 21:30 UTC on the last of November is already December', () => {
  const late = new Date('2026-11-30T21:30:00Z');
  assert.equal(monthOf(late), '2026-12');
  // The control: read on UTC's clock, as the edge's would be, it is still November.
  assert.equal(monthOf(late, 'UTC'), '2026-11');
  assert.equal(monthOf(new Date('2026-12-31T20:59:59Z')), '2026-12');
  assert.equal(monthOf(new Date('2026-12-31T21:00:00Z')), '2027-01');
});

// --- amounts -------------------------------------------------------------------

test('CONTROL: amounts are written from whole halalas in BigInt, and totalled in BigInt, never as floats', () => {
  assert.equal(riyals(23750), '237.50');
  assert.equal(riyals(29), '0.29');
  assert.equal(riyals(5), '0.05');
  assert.equal(riyals(0), '0.00');
  assert.equal(riyals(-150), '-1.50');
  assert.equal(totalMinor(TOTALS), 59417n);
  // Past what a double holds exactly: added as numbers, the last halala is lost.
  const big = [{ value_minor: Number.MAX_SAFE_INTEGER }, { value_minor: 1 }, { value_minor: 1 }];
  assert.equal(totalMinor(big), 9007199254740993n);
  assert.notEqual(BigInt(big.reduce((n, r) => n + r.value_minor, 0)), 9007199254740993n, 'the control: a float sum rounds');
  assert.equal(riyals(totalMinor(big)), '90071992547409.93');
  assert.equal(formatTotal('en', 59417n, 'SAR'), 'SAR 594.17');
  assert.equal(formatTotal('ar', 123456789n, 'SAR'), '1,234,567.89 ر.س');
  assert.doesNotMatch(LOGIC + SCREEN, /parseFloat|Number\(r\.|Number\(row|toFixed/, 'no quantity or amount is read as a float');
  assert.equal(unpricedLines(TOTALS), 1);
});

test('CONTROL: the unpriced warning follows what is shown: the branch chosen by item, every branch by branch', () => {
  assert.equal(unpricedShown(TOTALS, 'items', null), 1);
  assert.equal(unpricedShown(TOTALS, 'items', OTHER_BRANCH), 1);
  assert.equal(unpricedShown(TOTALS, 'items', BRANCH), 0, 'BR-001 had every line priced');
  // The control: a branch left chosen from the item view, whose filter the branch view does not show.
  assert.equal(unpricedShown(TOTALS, 'branches', BRANCH), 1, 'BR-002\'s unpriced line is in the table, so warned of');
  assert.match(SCREEN, /unpricedShown\(totals, view, branchId === '' \? null : branchId\)/);
});

// --- the file ------------------------------------------------------------------

test('CONTROL: the download is UTF-8 with a byte-order mark, CRLF, and what is shown, amounts in riyals to two decimals', () => {
  const csv = summaryCsv('en', UNITS, SUMMARY);
  const bytes = new TextEncoder().encode(csv);
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'Excel reads the Arabic as Arabic only with the mark');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.at(-1), '', 'ends with CRLF');
  assert.equal(lines[0], 'Branch code,Branch,Supplier code,Supplied by,Item code,Item,Pack,Base units per pack,Orders,Received (packs),Received (base unit),Base unit,Value (SAR)');
  assert.equal(lines[2], 'BR-001,Olaya,WH-001,Central warehouse,CHK-10,Chicken,Carton,10,1,1.25,12.5,Kilogram,237.50');
  assert.equal(lines[4], 'BR-002,Malaz,WH-001,Central warehouse,CHK-10,Chicken,Carton,10,1,1.666667,16.66667,Kilogram,316.67');
  assert.equal(lines[5], ',Total,,,,,,,,,,,594.17');
  const ar = summaryCsv('ar', UNITS, SUMMARY).slice(1).split('\r\n');
  assert.equal(ar[0]!.split(',')[1], 'الفرع');
  assert.equal(ar[1], 'BR-001,العليا,WH-001,المستودع المركزي,MB-200,علبة وجبة,كرتون,200,1,1,200,حبة,40.00');
  const totals = totalsCsv('en', TOTALS).slice(1).split('\r\n');
  assert.deepEqual(totals.slice(0, 4), [
    'Branch code,Branch,Orders,Lines,Lines priced at nothing,Value (SAR)',
    'BR-001,Olaya,1,2,0,277.50',
    'BR-002,Malaz,1,2,1,316.67',
    ',Total,2,4,1,594.17',
  ]);
});

test('CONTROL: a field is quoted where it would split, and a name that starts like a formula is never run as one', () => {
  const r = { ...SUMMARY[0]!, branch_name_en: 'Olaya, North', item_name_en: '12" plate', supplier_name_en: '=HYPERLINK("http://x")', item_code: '-1' };
  const line = summaryCsv('en', UNITS, [r]).slice(1).split('\r\n')[1]!;
  assert.ok(line.includes('"Olaya, North"'));
  assert.ok(line.includes('"12"" plate"'));
  assert.ok(line.includes(`"'=HYPERLINK(""http://x"")"`), line);
  assert.ok(line.includes(",'-1,"), 'a code too');
  assert.equal(toCsv([['a', 'b']]), '﻿a,b\r\n');
});

test('the file is named for what it is, where it was read from, and the days it counts', () => {
  const p = { from: '2026-12-01', to: '2027-01-01' };
  assert.equal(reportFileName('items', reportPlace(null, undefined), p), 'branch-orders-items_all_2026-12-01_2026-12-31.csv');
  assert.equal(reportFileName('branches', reportPlace(WAREHOUSE, fac(WAREHOUSE, 'warehouse', 'WH-001')), p),
    'branch-orders-branches_WH-001_2026-12-01_2026-12-31.csv');
  assert.equal(reportFileName('items', reportPlace(null, undefined), p, 'BR/001'), 'branch-orders-items_all_BR_001_2026-12-01_2026-12-31.csv');
});

// --- where, and who --------------------------------------------------------------

test('CONTROL: a report is read at a warehouse or factory, or organisation-wide; never at a branch, an office or an unknown facility', () => {
  assert.equal(reportPlace(null, undefined).kind, 'org');
  assert.equal(reportPlace(WAREHOUSE, fac(WAREHOUSE, 'warehouse')).kind, 'supplier');
  assert.equal(reportPlace(FACTORY, fac(FACTORY, 'factory')).kind, 'supplier');
  assert.equal(reportPlace(BRANCH, fac(BRANCH, 'branch')).kind, 'none');
  assert.equal(reportPlace(BRANCH, fac(BRANCH, 'office')).kind, 'none');
  assert.equal(reportPlace(BRANCH, undefined).kind, 'none', 'never organisation-wide for an unknown facility');
  const holder = viewerWith([`${BRANCH_ORDER_REPORTS}:read`]);
  assert.equal(itemIsVisible(ENTRY, holder), true);
  assert.equal(itemIsVisible(ENTRY, viewerWith(['ordering.branch_orders:read'])), false, 'reading orders is not reading reports');
  assert.equal(itemIsVisible(ENTRY, viewerWith([`${BRANCH_ORDER_REPORTS}:read`], 'hidden')), false);
  // Withdrawn reads its history, as every capability's.
  assert.equal(itemIsVisible(ENTRY, viewerWith([`${BRANCH_ORDER_REPORTS}:read`], 'withdrawn')), true);
  // The screen reads nothing unless the place is one 0027 reads from: the control is the page's own guard.
  assert.match(SCREEN, /const facilityId = place\.kind === 'none' \? undefined : place\.facilityId;/);
  assert.match(SCREEN, /if \(facilityId === undefined \|\| period === null\) return;/);
});

test('the entry is 0027\'s right alone, read only: the accountant reads reports without holding a single order', () => {
  assert.equal(ENTRY.capability, BRANCH_ORDER_REPORTS);
  assert.equal(ENTRY.action, 'read');
  assert.equal(ENTRY.alsoReads, undefined, '0027 asks for nothing besides');
  assert.match(MIGRATION, /\('ordering\.branch_order_reports', 'Branch order reports', 'تقارير طلبات الفروع'/);
  assert.equal((MIGRATION.match(/erp\.assert_permitted\(p_actor_id, 'ordering\.branch_order_reports', 'read', v_at\)/g) ?? []).length, 2);
  assert.match(APP, /reportPlace: reportsFrom,\s+holdsBranchOrderReports: itemIsVisible\(BRANCH_ORDER_REPORTS, viewer\),/);
  assert.match(APP, /navIdOf\(route\) === 'branch_order_reports'\) \{[^}]*ctx\.holdsBranchOrderReports \? <BranchOrderReports/);
  // The screen offers nothing to change: it calls only the two reads, and 0077's scorecard and
  // 0310's scores on the same right.
  assert.deepEqual([...new Set([...SCREEN.matchAll(/api\.(\w+)\(/g)].map((m) => m[1]))].sort(),
    ['branchOrderBranchTotals', 'branchOrderItemSummary', 'branchScorecard', 'branchScores']);
});

test('the reports\' route parses and formats both ways, names no facility or day, and marks its own entry, not branch orders\'', () => {
  assert.deepEqual(parseRoute('#branch_order_reports'), { screen: 'branch_order_reports' });
  assert.equal(formatRoute({ screen: 'branch_order_reports' }), '#branch_order_reports');
  assert.equal(parseRoute('#branch_order_reports/2026-12').screen, 'unknown');
  assert.equal(parseRoute(`#branch_order_reports/${WAREHOUSE}`).screen, 'unknown');
  assert.equal(navIdOf({ screen: 'branch_order_reports' }), 'branch_order_reports');
  assert.equal(navIdOf({ screen: 'branch_orders' }), 'branch_orders');
});

test('every constraint 0027 raises is worded, and every report rule the console words is one 0027 raises', () => {
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(branch_order_report_\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised.sort(), ['branch_order_report_period', 'branch_order_report_scope']);
  const generic = failureMessage('en', { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    const m = failureMessage('en', { ok: false, http: 422, status: 'invalid', message: 'm', constraint: c, detail: null, field: null });
    assert.notEqual(m.text, generic, c);
  }
  const messages = read('apps/console/src/messages.ts');
  for (const c of [...messages.matchAll(/^\s+(branch_order_report_\w+): '/gm)].map((m) => m[1]!)) assert.ok(raised.includes(c), c);
  for (const k of ['branch_order_reports', 'bor_unpriced_warning', 'bor_problem_too_long', 'bor_download']) assert.notEqual(asKey(k), null, k);
});

// --- the branch scorecard (0077, ADR-0080's step 5 addendum) --------------------

const SCORE: BranchScorecardRow[] = [
  { branch_id: BRANCH, code: 'BR-001', name_en: 'Olaya', name_ar: 'العليا', status: 'open', days_closed: 30, closing_counts: 28,
    written_off_minor: 9500, unexplained_minor: -1205, shortfall_minor: 19000, unpriced_items: 0, currency: 'SAR' },
  { branch_id: OTHER_BRANCH, code: '=BR-002', name_en: 'Malaz', name_ar: 'الملز', status: 'closed', days_closed: 3, closing_counts: 1,
    written_off_minor: 0, unexplained_minor: 9007199254740991, shortfall_minor: 0, unpriced_items: 2, currency: 'SAR' },
];

test('CONTROL: the scorecard is asked organisation-wide, its period alone, and names no facility or actor (W3-I)', async () => {
  const f = fake();
  await api(f).branchScorecard({ from: '2026-12-01', to: '2027-01-01' });
  assert.deepEqual(f.sent.map((s) => [s.method, s.url.replace('https://edge.test/functions/v1', '')]),
    [['GET', '/branch-order-reports/scorecard?from=2026-12-01&to=2027-01-01']]);
  assert.match(EDGE, /'scorecard'/);
  assert.match(SCORECARD_SQL, /assert_permitted\(p_actor_id, 'ordering\.branch_order_reports', 'read', null\)/,
    'the right the page is entered by is the one 0077 asks, organisation-wide');
});

test('CONTROL: the scorecard\'s money is three figures, each totalled in BigInt, never added into one score (W3-G)', () => {
  assert.deepEqual([...SCORE_MONEY], ['written_off_minor', 'unexplained_minor', 'shortfall_minor']);
  for (const k of SCORE_MONEY) assert.match(SCORECARD_SQL, new RegExp(`${k} bigint`), `${k} is 0077's`);
  assert.equal(scoreTotal(SCORE, 'unexplained_minor'), 9007199254739786n, 'past a float\'s exact range, and below nothing, in BigInt');
  assert.equal(scoreTotal(SCORE, 'written_off_minor'), 9500n);
  assert.equal(unpricedItems(SCORE), 2);
  assert.doesNotMatch(LOGIC, /score_total|combined|weight/i);
});

test('CONTROL: the scorecard\'s download is what is shown, riyals from halalas, a code shaped like a formula never run', () => {
  const csv = scorecardCsv('en', SCORE);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], 'Branch code,Branch,Days closed,Closing counts,Written off (SAR),Unexplained usage (SAR),Delivery shortfalls (SAR),Items with no price');
  assert.equal(lines[1], 'BR-001,Olaya,30,28,95.00,-12.05,190.00,0');
  assert.equal(lines[2], "'=BR-002,Malaz,3,1,0.00,90071992547409.91,0.00,2");
  assert.equal(lines[3], ',Total,33,29,95.00,90071992547397.86,190.00,2');
  assert.equal(reportFileName('scorecard', { kind: 'org', facilityId: null }, { from: '2026-12-01', to: '2027-01-01' }),
    'branch-orders-scorecard_all_2026-12-01_2026-12-31.csv');
});

test('the scorecard view is offered organisation-wide only, asked only when shown, and every word is in both languages', () => {
  assert.match(SCREEN, /place\.kind === 'org' \? \(\s*<button[^>]*aria-pressed=\{view === 'scorecard'\}/);
  assert.match(SCREEN, /const scorecardShown = view === 'scorecard' && place\.kind === 'org';/);
  assert.match(SCREEN, /if \(!scorecardShown \|\| period === null\) return;/);
  assert.match(SCREEN, /api\.branchScorecard\(\{ from: period\.from, to: period\.to \}\)/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of ['bor_view_scorecard', 'score_hint', 'score_days_closed', 'score_closing_counts', 'score_written_off',
    'score_unexplained', 'score_shortfall', 'score_unpriced_items', 'score_unpriced_warning', 'score_closed_branch', 'score_none']) {
    assert.notEqual(asKey(k), null, k);
    assert.equal(i18n.split(`\n  ${k}: '`).length, 3, `${k} in English and Arabic`);
  }
});

test('the 100-point scores are ranked, averaged in BigInt and their waste said in tenths (0310, ADR-0310)', () => {
  const r = (code: string, score: number | null) => ({ branch_id: code, code, name_en: code, name_ar: code, status: 'open',
    orders: 0, received_minor: 0, written_off_minor: 0, waste_permille: null, deliveries: 0, deliveries_with_difference: 0,
    closing_counts: 0, counts_needed: 1, rejected: 0, lost_waste: 0, lost_differences: 0, lost_no_count: 0, lost_rejected: 0, score });
  assert.deepEqual(rankScores([r('BR-2', 80), r('BR-1', null), r('BR-3', 95), r('BR-0', 80)]).map((x) => x.code),
    ['BR-3', 'BR-0', 'BR-2', 'BR-1']);
  assert.equal(averageScore([r('a', 80), r('b', 85), r('c', null)]), 83, '82.5 rounds half up');
  assert.equal(averageScore([r('a', null)]), null);
  assert.equal(wastePercent(25), '2.5%');
  assert.equal(wastePercent(500), '50.0%');
  assert.equal(wastePercent(null), null);
  const migration = read('supabase/migrations/20261219501000_branch_scores.sql');
  assert.match(migration, /perform erp\.assert_permitted\(p_actor_id, 'ordering\.branch_order_reports', 'read', null\)/);
});

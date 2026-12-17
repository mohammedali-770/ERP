import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BudgetRow, type Fetch, type PaymentsBreakdownRow } from '../src/api.ts';
import { label } from '../src/i18n.ts';
import {
  ALERT_KINDS, alertCounts, alertHref, budgetsByPressure, columnTotal, percentAbove, previousPeriod, REPORT_GROUPS, sideBySide,
  waitingFigures, weekOf,
} from '../src/payments-dashboard.ts';
import { parseRoute, formatRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500600_payments_dashboard.sql');
const SCREEN = read('apps/console/src/screens/PaymentsDashboard.tsx');

const A = '01936f00-0000-7000-8000-0000000f3061';
const B = '01936f00-0000-7000-8000-0000000f3062';
const R = '01936f00-0000-7000-8000-0000000f3063';

function row(id: string, code: string, due: number, paid: number | null): PaymentsBreakdownRow {
  return { group_id: id, code, name_en: code, name_ar: code, requests: 1, due_minor: due, paid_minor: paid };
}

test('a period is set beside the same number of days just before it; a week starts on Saturday', () => {
  assert.deepEqual(previousPeriod({ from: '2026-12-01', to: '2027-01-01' }), { from: '2026-10-31', to: '2026-12-01' });
  assert.deepEqual(previousPeriod({ from: '2026-12-12', to: '2026-12-19' }), { from: '2026-12-05', to: '2026-12-12' });
  assert.deepEqual(weekOf('2026-12-17'), { from: '2026-12-12', to: '2026-12-19' }, 'a Thursday, in the week from Saturday');
  assert.deepEqual(weekOf('2026-12-12'), { from: '2026-12-12', to: '2026-12-19' }, 'a Saturday starts its own week');
  assert.deepEqual(weekOf('2026-12-13'), { from: '2026-12-12', to: '2026-12-19' }, 'a Sunday');
});

test('CONTROL: two periods are set side by side by group and added up in BigInt, a group in one only reading nothing in the other', () => {
  const big = 4_000_000_000_000_001;
  const rows = sideBySide([row(A, 'RENT', big, 100), row(B, 'FOOD', 500, 0)], [row(A, 'RENT', big, 50), row(R, 'GAS', 300, 300)]);
  assert.deepEqual(rows.map((r) => [r.code, r.due, r.before_due, r.change]),
    [['RENT', 4_000_000_000_000_001n, 4_000_000_000_000_001n, 0n], ['FOOD', 500n, 0n, 500n], ['GAS', 0n, 300n, -300n]]);
  assert.equal(columnTotal(rows, 'due'), 4_000_000_000_000_001n + 500n);
  assert.equal(columnTotal(rows, 'before_due'), 4_000_000_000_000_001n + 300n);
  assert.equal(columnTotal(rows, 'paid'), 100n);
  assert.equal(columnTotal(rows, 'before_paid'), 350n);
  const centres = sideBySide([row(A, 'HQ', 900, null)], [row(A, 'HQ', 400, null)]);
  assert.equal(columnTotal(centres, 'paid'), null, 'a cost centre says what fell due only');
});

test('an alert opens what it is about, and says how far above its usual in whole percent', () => {
  assert.equal(alertHref({ payment_request_id: A, supplier_invoice_id: B, cost_centre_id: null }), `#payment_requests/${A}`);
  assert.equal(alertHref({ payment_request_id: null, supplier_invoice_id: B, cost_centre_id: null }), `#supplier_invoices/${B}`);
  assert.equal(alertHref({ payment_request_id: null, supplier_invoice_id: null, cost_centre_id: R }), '#payment_requests/budgets');
  assert.equal(percentAbove(150000, 100000), 50n);
  assert.equal(percentAbove(150000, null), null);
  assert.equal(percentAbove(150000, 0), null, 'never divided by nothing');
  assert.deepEqual(alertCounts([{ certainty: 'fact' }, { certainty: 'possible' }, { certainty: 'fact' }]), { facts: 2, possibles: 1 });
});

test('the alert kinds and the groupings are 0306\'s, each worded in both languages', () => {
  for (const k of ALERT_KINDS) assert.match(MIGRATION, new RegExp(`'${k}'`), k);
  assert.match(MIGRATION, /p_by not in \('category', 'cost_centre', 'supplier'\)/);
  assert.deepEqual([...REPORT_GROUPS], ['category', 'cost_centre', 'supplier']);
  for (const lang of ['en', 'ar'] as const) {
    for (const k of ALERT_KINDS) assert.notEqual(label(lang, `alerts_kind_${k}`), `alerts_kind_${k}`, `${lang} ${k}`);
    for (const g of REPORT_GROUPS) assert.notEqual(label(lang, `pdash_by_${g}`), `pdash_by_${g}`, `${lang} ${g}`);
  }
});

test('the dashboard and the alerts are pages of payments, read under their path, and hold no timer', async () => {
  for (const [hash, screen] of [['#payment_requests/dashboard', 'payments_dashboard'], ['#payment_requests/alerts', 'expense_alerts']] as const) {
    const route = parseRoute(hash);
    assert.equal(route.screen, screen);
    assert.equal(formatRoute(route), hash);
  }
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', overview: {}, rows: [], alerts: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.paymentsOverview();
  await api.paymentsReport('2026-12-01', '2027-01-01', 'cost_centre');
  await api.expenseAlerts();
  assert.deepEqual(sent, ['GET /payment-requests/dashboard', 'GET /payment-requests/report?from=2026-12-01&to=2027-01-01&by=cost_centre',
    'GET /payment-requests/alerts']);
});

// 0350 (ADR-0306's approvals waiting addendum): what else waits for the CFO, and the month's budgets.
const WAITING = read('supabase/migrations/20261219600000_payments_approvals_waiting.sql');

function budget(cc: string, approved: number | null, spent: number): BudgetRow {
  return {
    budget_id: approved === null ? null : cc, month: '2026-12-01', expense_category_id: 'cat', expense_category_code: 'RENT',
    expense_category_name_en: 'Rent', expense_category_name_ar: 'إيجار', cost_centre_id: cc, cost_centre_code: cc,
    cost_centre_name_en: cc, cost_centre_name_ar: cc, approved_minor: approved, proposed_minor: null, proposed_by: null,
    spent_minor: spent, as_of_decision_id: null,
  };
}

test('what else waits is every figure 0350 answers, petty cash left out where it answered null, never nought', () => {
  const columns = /returns table \(([\s\S]*?)\)\s*language/.exec(WAITING)![1]!.split(',').map((c) => c.trim().split(/\s+/)[0]);
  const all = waitingFigures({ changes_waiting: 1, budgets_waiting: 2, boxes_waiting: 0, top_ups_waiting: 3, top_ups_waiting_minor: 4500, boxes_low: 1 });
  assert.deepEqual(all.map((f) => f.key), ['pdash_changes_waiting', 'pdash_budgets_waiting', 'pdash_boxes_waiting', 'pdash_top_ups_waiting', 'pdash_boxes_low']);
  for (const f of all) {
    assert.ok(columns.includes(f.key.replace('pdash_', '')), `${f.key} is a column of 0350`);
    assert.notEqual(label('en', f.key), f.key);
    assert.notEqual(label('ar', f.key), label('en', f.key), `${f.key} in Arabic`);
  }
  assert.equal(all.find((f) => f.key === 'pdash_top_ups_waiting')!.minor, 4500);
  const noPetty = waitingFigures({ changes_waiting: 0, budgets_waiting: 0, boxes_waiting: null, top_ups_waiting: null, top_ups_waiting_minor: null, boxes_low: null });
  assert.deepEqual(noPetty.map((f) => f.key), ['pdash_changes_waiting', 'pdash_budgets_waiting'], 'CONTROL: a null is left out');
});

test('CONTROL: budgets are listed least left first in BigInt, over budget leading, only those approved, at most five', () => {
  const big = 2 ** 53 - 1;
  const rows = [budget('A', 1000, 100), budget('B', 1000, 1500), budget('C', null, 9000), budget('D', big, big - 1), budget('E', 500, 0),
    budget('F', 800, 0), budget('G', 950, 0)];
  assert.deepEqual(budgetsByPressure(rows).map((r) => r.cost_centre_id), ['B', 'D', 'E', 'F', 'A']);
  assert.deepEqual(budgetsByPressure(rows, 10).map((r) => r.cost_centre_id), ['B', 'D', 'E', 'F', 'A', 'G']);
});

test('what else waits is read under the dashboard\'s path, and the budgets\' month is the database\'s today', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', waiting: {} }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.paymentsApprovalsWaiting();
  assert.deepEqual(sent, ['GET /payment-requests/dashboard/waiting']);
  assert.match(SCREEN, /overview\.today\.slice\(0, 7\)/);
  assert.doesNotMatch(SCREEN, /api\.budgets\(monthOf/);
});

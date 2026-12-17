// Results by branch, the cash flow and suppliers' balances (0330, ADR-0331), as the Spicy Meal ERP draws them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BranchResultRow, CashFlowRow, SupplierBalanceRow } from '../src/api.ts';
import { t, type Key } from '../src/i18n.ts';
import {
  branchResults, CASH_FLOW_SECTIONS, cashFlowStatement, changePercent, compareGroup, comparePeriod, supplierBalances,
} from '../src/statements.ts';

const root = new URL('../../../', import.meta.url);
const SCREEN = readFileSync(new URL('apps/console/src/screens/FinancialStatements.tsx', root), 'utf8');
const MIGRATION = readFileSync(new URL('supabase/migrations/20261219503000_branch_results_cash_flow.sql', root), 'utf8');

function branch(id: string | null, o: Partial<BranchResultRow> = {}): BranchResultRow {
  return {
    branch_id: id, branch_code: id === null ? null : `BR-${id}`, branch_en: id, branch_ar: id,
    sales_minor: 0, other_income_minor: 0, food_minor: 0, stock_change_minor: 0, waste_minor: 0, short_minor: 0,
    maintenance_minor: 0, depreciation_minor: 0, other_minor: 0, ...o,
  };
}

test('a branch\'s food cost is food sent, its stock change, waste and short deliveries, and its share of sales in tenths', () => {
  const { branches, total } = branchResults([
    branch(null, { other_minor: 4000 }),
    branch('2', { sales_minor: 100000, food_minor: 30000, stock_change_minor: -1000, waste_minor: 500, short_minor: 166,
      maintenance_minor: 2000, depreciation_minor: 1000, other_minor: 700, other_income_minor: 200 }),
    branch('1', { sales_minor: 0, waste_minor: 300 }),
  ]);
  assert.deepEqual(branches.map((b) => b.row.branch_id), ['1', '2', null], 'branches by code, no branch last');
  const two = branches[1]!;
  assert.equal(two.foodCost, 29666n);
  assert.equal(two.totalCost, 29666n + 3700n);
  assert.equal(two.result, 100000n + 200n - 33366n);
  assert.equal(two.foodCostTenths, 297n, '29.666% rounds half up to 29.7%');
  assert.equal(branches[0]!.foodCostTenths, null, 'no sales, no share');
  assert.equal(total.sales, 100000n);
  assert.equal(total.totalCost, 33366n + 300n + 4000n);
  assert.equal(total.result, 100200n - 37666n);
  assert.deepEqual([total.row.waste_minor, total.row.short_minor, total.row.maintenance_minor, total.row.depreciation_minor,
    total.row.other_minor], [800, 166, 2000, 1000, 4700], 'the total row\'s own columns are the branches\' sums, never nought');
});

test('the cash flow keeps his classes in his three sections, and says what does not add up', () => {
  const keys = [...MIGRATION.matchAll(/\('([a-z_]+)', \d+\)/g)].map((m) => m[1]);
  assert.deepEqual(Object.values(CASH_FLOW_SECTIONS).flat(), keys, 'the console\'s classes are 0330\'s, in its order');
  const rows: CashFlowRow[] = [
    { flow_key: 'cash_opening', amount_minor: 1000 }, { flow_key: 'opening_entries', amount_minor: 50000 },
    { flow_key: 'sales', amount_minor: 100000 }, { flow_key: 'tax', amount_minor: 15000 }, { flow_key: 'assets', amount_minor: -30000 },
    { flow_key: 'owners', amount_minor: 0 }, { flow_key: 'cash_closing', amount_minor: 136000 },
  ];
  const c = cashFlowStatement(rows);
  assert.deepEqual(c.sections.map((s) => [s.section, s.total]), [['operating', 115000n], ['investing', -30000n], ['financing', 0n]]);
  assert.deepEqual(c.sections[2]!.lines, [], 'a class that moved nothing is left out');
  assert.equal(c.net, 85000n);
  assert.equal(c.unexplained, 0n);
  assert.equal(cashFlowStatement(rows.map((r) => r.flow_key === 'cash_closing' ? { ...r, amount_minor: 136500 } : r)).unexplained, 500n,
    'CONTROL: cash the movements do not explain is said, never hidden');
});

test('supplier balances split what we owe from what they owe us, largest first, totalled in BigInt', () => {
  const row = (id: string, net: number): SupplierBalanceRow =>
    ({ supplier_id: id, supplier_code: id, supplier_en: id, supplier_ar: id, net_minor: net });
  const s = supplierBalances([row('a', -500), row('b', -9000), row('c', 300)]);
  assert.deepEqual(s.weOwe.map((l) => [l.row.supplier_id, l.amount]), [['b', 9000n], ['a', 500n]]);
  assert.deepEqual(s.theyOwe.map((l) => [l.row.supplier_id, l.amount]), [['c', 300n]]);
  assert.equal(s.totalWeOwe, 9500n);
  assert.equal(s.totalTheyOwe, 300n);
});

test('every view, class and heading is worded in both languages', () => {
  const keys: Key[] = ['fs_view_cf', 'fs_view_br', 'fs_view_sb', 'cf_opening', 'cf_closing', 'cf_net', 'cf_unexplained',
    'br_hint', 'br_food_cost_pct', 'br_no_branch', 'sbal_we_owe', 'sbal_they_owe', 'sbal_hint'];
  for (const s of Object.keys(CASH_FLOW_SECTIONS)) keys.push(`cf_section_${s}` as Key);
  for (const k of Object.values(CASH_FLOW_SECTIONS).flat()) keys.push(`cf_key_${k}` as Key);
  for (const k of keys) {
    assert.ok(t('en', k) && t('ar', k), k);
    assert.notEqual(t('en', k), t('ar', k), `${k} is translated`);
  }
});

test('the statements read on the person\'s doing, never on a timer, and the supplier balances at the month\'s end', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /glSupplierBalances\(on\)/);
  assert.match(SCREEN, /<Suppliers ctx=\{ctx\} on=\{shiftDay\(period\.to\)\} \/>/);
  assert.match(SCREEN, /const VIEWS: readonly StatementView\[\] = \['pl', 'bs', 'cf', 'br', 'sb', 'gj'\]/);
});

// Profit and loss set beside an earlier period, his profitLoss() compare.

test('the period before is the same length in months, and last year is twelve months back', () => {
  const p = { from: '2026-03-01', to: '2026-04-01' };
  assert.deepEqual(comparePeriod(p, 'month', 'previous'), { from: '2026-02-01', to: '2026-03-01' });
  assert.deepEqual(comparePeriod({ from: '2026-01-01', to: '2026-04-01' }, 'quarter', 'previous'), { from: '2025-10-01', to: '2026-01-01' });
  assert.deepEqual(comparePeriod({ from: '2026-01-01', to: '2026-04-01' }, 'year', 'previous'), { from: '2025-01-01', to: '2025-04-01' },
    'the year to date is set beside last year\'s same months');
  assert.deepEqual(comparePeriod(p, 'month', 'last_year'), { from: '2025-03-01', to: '2025-04-01' });
});

test('an account in either period is shown once with both amounts, and a change against nothing is not divided', () => {
  const r = (id: string, code: string) => ({ gl_account_id: id, code, account_type: 'income', statement_group: 'sales', name_en: id, name_ar: id,
    active: true, opening_minor: 0, debit_minor: 0, credit_minor: 0, closing_minor: 0 }) as const;
  const lines = compareGroup(
    { group: 'sales', lines: [{ row: r('b', '4120'), amount: 50n }], total: 50n },
    { group: 'sales', lines: [{ row: r('a', '4110'), amount: 30n }, { row: r('b', '4120'), amount: 40n }], total: 70n });
  assert.deepEqual(lines.map((l) => [l.row.gl_account_id, l.now, l.before]), [['a', 0n, 30n], ['b', 50n, 40n]]);
  assert.equal(changePercent(50n, 40n), 25n);
  assert.equal(changePercent(30n, 40n), -25n);
  assert.equal(changePercent(1n, 3n), -67n, 'rounded half away from nothing');
  assert.equal(changePercent(10n, 0n), null);
});

test('the general journal groups the period\'s lines by entry, in the order booked, a debit and a credit side by side', async () => {
  const { generalJournal } = await import('../src/statements.ts');
  const line = (seq: number, no: number, amount: number) => ({
    entry_seq: seq, entry_id: `e${seq}`, entry_date: '2026-12-01', source_kind: 'gl_journal', source_id: 's', about: 'journal',
    reverses_kind: null, reference: null, line_no: no, account_code: '1110', account_en: 'Cash', account_ar: 'Cash', account_type: 'asset' as const,
    amount_minor: amount, facility_code: null, branch_code: null, supplier_code: null, cost_centre_code: null,
  });
  const j = generalJournal([line(2, 1, 700), line(1, 2, -500), line(2, 2, -700), line(1, 1, 500)]);
  assert.deepEqual(j.entries.map((e) => [e.first.entry_seq, e.lines.map((l) => [l.debit, l.credit])]),
    [[1, [[500n, 0n], [0n, 500n]]], [2, [[700n, 0n], [0n, 700n]]]]);
  assert.deepEqual([j.debit, j.credit], [1200n, 1200n]);
  assert.match(SCREEN, /view === 'gj' \? <Journal/);
});

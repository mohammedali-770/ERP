// The books dashboard (0332, ADR-0333), the Spicy Meal ERP's finance dashboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TrialBalanceRow } from '../src/api.ts';
import { cashAccounts, dashboardBalances, dashboardPeriods, monthResults, topCosts } from '../src/books-dashboard.ts';
import { t, type Key } from '../src/i18n.ts';

const root = new URL('../../../', import.meta.url);
const SCREEN = readFileSync(new URL('apps/console/src/screens/BooksDashboard.tsx', root), 'utf8');

let n = 0;
function row(type: TrialBalanceRow['account_type'], group: string, o: Partial<TrialBalanceRow> = {}): TrialBalanceRow {
  n += 1;
  return {
    gl_account_id: `a${n}`, code: String(1000 + n), account_type: type, statement_group: group, name_en: `A${n}`, name_ar: `A${n}`,
    active: true, opening_minor: 0, debit_minor: 0, credit_minor: 0, closing_minor: 0, ...o,
  };
}

test('the periods are this month to today and the twelve months to today, never more than the books\' 366 days', () => {
  assert.deepEqual(dashboardPeriods('2026-12-17'), {
    month: { from: '2026-12-01', to: '2026-12-18' }, trend: { from: '2026-01-01', to: '2026-12-18' }, lastMonth: '2026-11-01',
  });
  const p = dashboardPeriods('2028-02-29');
  assert.deepEqual([p.month.to, p.trend.from, p.lastMonth], ['2028-03-01', '2027-03-01', '2028-01-01']);
  const days = (Date.parse(p.trend.to) - Date.parse(p.trend.from)) / 86400_000;
  assert.ok(days <= 366);
  // The longest: a 31-day month's last day, twelve months back.
  const q = dashboardPeriods('2028-12-31');
  assert.ok((Date.parse(q.trend.to) - Date.parse(q.trend.from)) / 86400_000 <= 366);
});

test('his eight balances: cash without CLEARING, what we owe and equity turned round, equity with profit to date', () => {
  const cash = row('asset', 'cash', { closing_minor: 50000 });
  const clearing = row('asset', 'cash', { closing_minor: 1200 });
  const ap = row('liability', 'payable', { closing_minor: -30000 });
  const vatOut = row('liability', 'tax', { closing_minor: -1500 });
  const vatIn = row('asset', 'tax', { closing_minor: 400 });
  const stock = row('asset', 'inventory', { closing_minor: 9000 });
  const fa = row('asset', 'fixed_asset', { closing_minor: 12000 });
  const dep = row('asset', 'accumulated_depreciation', { closing_minor: -2000 });
  const capital = row('equity', 'capital', { closing_minor: -40000 });
  const sales = row('income', 'sales', { closing_minor: -10000 });
  const cost = row('cost', 'cost_of_sales', { closing_minor: 4000 });
  const keys = [{ gl_account_id: clearing.gl_account_id, sys_key: 'CLEARING' }, { gl_account_id: vatOut.gl_account_id, sys_key: 'VAT_OUTPUT' },
    { gl_account_id: vatIn.gl_account_id, sys_key: 'VAT_INPUT' }];
  const b = dashboardBalances([cash, clearing, ap, vatOut, vatIn, stock, fa, dep, capital, sales, cost], keys);
  assert.deepEqual(b, {
    cash: 50000n, clearing: 1200n, receivables: 0n, payables: 30000n, vat: 1100n, stock: 9000n, fixedAssets: 10000n, equity: 46000n,
  });
});

test('a month\'s profit is sales and other income less cost and expenses, in BigInt', () => {
  const [m] = monthResults([{ month: '2026-12-01', sales_minor: 100000, other_income_minor: 200, cost_minor: 30000, expenses_minor: 80000 }]);
  assert.deepEqual(m, { month: '2026-12', sales: 100000n, otherIncome: 200n, cost: 30000n, expenses: 80000n, profit: -9800n });
  const big = monthResults([{ month: '2026-12-01', sales_minor: 2 ** 52, other_income_minor: 2 ** 52, cost_minor: 0, expenses_minor: 0 }]);
  assert.equal(big[0]!.profit, 2n ** 53n);
});

test('the biggest costs are cost and expense accounts by what moved this month, at most eight, largest first', () => {
  const rows = [
    row('cost', 'cost_of_sales', { debit_minor: 500 }),
    row('expense', 'operating', { debit_minor: 900, credit_minor: 100 }),
    row('expense', 'operating', { debit_minor: 100, credit_minor: 300 }),
    row('income', 'sales', { debit_minor: 99999 }),
    ...Array.from({ length: 9 }, () => row('expense', 'operating', { debit_minor: 10 })),
  ];
  const top = topCosts(rows);
  assert.equal(top.length, 8);
  assert.deepEqual(top.slice(0, 2).map((c) => c.amount), [800n, 500n]);
  assert.ok(top.every((c) => c.row.account_type !== 'income' && c.amount > 0n), 'CONTROL: no income, nothing that moved down');
});

test('the cash accounts are those holding something, by code', () => {
  const a = row('asset', 'cash', { code: '1120', closing_minor: 5 });
  const b = row('asset', 'cash', { code: '1110', closing_minor: -3 });
  const c = row('asset', 'cash', { code: '1130', closing_minor: 0 });
  assert.deepEqual(cashAccounts([a, b, c, row('asset', 'inventory', { closing_minor: 9 })]).map((r) => r.code), ['1110', '1120']);
});

test('the page holds no timer, writes nothing, and every word it uses is in both languages', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.doesNotMatch(SCREEN, /useWrite|method: 'POST'/);
  assert.match(SCREEN, /riyadhToday\(new Date\(\)\)/, 'Riyadh\'s today, never UTC\'s');
  for (const key of new Set([...SCREEN.matchAll(/'(bd_[a-z_]+|nav_books_dashboard)'/g)].map((m) => m[1] as Key))) {
    assert.notEqual(t('en', key), key, `${key} in English`);
    assert.notEqual(t('ar', key), t('en', key), `${key} in Arabic`);
  }
});

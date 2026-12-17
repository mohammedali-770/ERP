// The financial statements and the VAT return (Phase F4), drawn from the trial balance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TrialBalanceRow } from '../src/api.ts';
import { GROUPS_OF } from '../src/chart-of-accounts.ts';
import { t, type Key } from '../src/i18n.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';
import { ASSET_GROUPS, balanceSheet, EQUITY_GROUPS, LIABILITY_GROUPS, profitAndLoss, statementPeriod, vatReturn } from '../src/statements.ts';

const root = new URL('../../../', import.meta.url);
const SCREEN = readFileSync(new URL('apps/console/src/screens/FinancialStatements.tsx', root), 'utf8');

let n = 0;
/** An account in the trial balance; `closing` is its balance after, debit more than nothing. */
function acc(type: TrialBalanceRow['account_type'], group: string, debit: number, credit: number, closing = debit - credit): TrialBalanceRow {
  n += 1;
  return { gl_account_id: `a${n}`, code: String(1000 + n), account_type: type, statement_group: group, name_en: `A${n}`, name_ar: `ح${n}`,
    active: true, opening_minor: closing - (debit - credit), debit_minor: debit, credit_minor: credit, closing_minor: closing };
}

test('profit and loss reads income as credits and costs as debits, through gross, operating and net', () => {
  const rows = [
    acc('income', 'sales', 0, 100000), acc('cost', 'cost_of_sales', 40000, 0), acc('expense', 'operating', 25000, 5000),
    acc('income', 'other_income', 0, 1000), acc('expense', 'finance', 300, 0), acc('expense', 'zakat', 700, 0),
    acc('asset', 'cash', 99999, 0),
  ];
  const p = profitAndLoss(rows);
  assert.equal(p.sales.total, 100000n);
  assert.equal(p.grossProfit, 60000n);
  assert.equal(p.operatingProfit, 60000n - 20000n + 1000n);
  assert.equal(p.profitBeforeZakat, 40700n);
  assert.equal(p.netProfit, 40000n);
  assert.equal(p.depreciation.lines.length, 0, 'an account with nothing is left out');
});

test('the balance sheet balances with the year\'s profit on its own line, and says when it does not', () => {
  // Capital 1000 in cash; sales 500 for cash; rent 200 owed.
  const rows = [
    acc('asset', 'cash', 1500, 0), acc('equity', 'capital', 0, 1000), acc('income', 'sales', 0, 500),
    acc('expense', 'operating', 200, 0), acc('liability', 'payable', 0, 200),
  ];
  const b = balanceSheet(rows);
  assert.deepEqual([b.totalAssets, b.totalLiabilities, b.profitToDate, b.totalEquity, b.difference], [1500n, 200n, 300n, 1300n, 0n]);
  assert.notEqual(balanceSheet([acc('asset', 'cash', 10, 0)]).difference, 0n);
  // Every group of 0313's chart is on the sheet or the profit and loss.
  assert.deepEqual([...ASSET_GROUPS], GROUPS_OF.asset);
  assert.deepEqual([...LIABILITY_GROUPS], GROUPS_OF.liability);
  assert.deepEqual([...EQUITY_GROUPS], GROUPS_OF.equity);
});

test('the VAT return is output less input, found by the accounts\' keys', () => {
  const out = acc('liability', 'tax', 100, 1600);
  const inp = acc('asset', 'other_current_asset', 900, 0);
  const sales = acc('income', 'sales', 0, 10000);
  const keys = [{ gl_account_id: out.gl_account_id, sys_key: 'VAT_OUTPUT' }, { gl_account_id: inp.gl_account_id, sys_key: 'VAT_INPUT' },
    { gl_account_id: sales.gl_account_id, sys_key: 'SALES_FOOD' }];
  assert.deepEqual(vatReturn([out, inp, sales], keys), { sales: 10000n, output: 1500n, input: 900n, net: 600n });
  assert.equal(vatReturn([acc('liability', 'tax', 0, 100)], []).output, 0n, 'a tax account that is not the books\' output VAT is not counted');
});

test('a period is a month, its quarter or the year to date, sent as the day after the last', () => {
  assert.deepEqual(statementPeriod('2026-12', 'month'), { from: '2026-12-01', to: '2027-01-01' });
  assert.deepEqual(statementPeriod('2026-11', 'quarter'), { from: '2026-10-01', to: '2027-01-01' });
  assert.deepEqual(statementPeriod('2026-02', 'quarter'), { from: '2026-01-01', to: '2026-04-01' });
  assert.deepEqual(statementPeriod('2026-05', 'year'), { from: '2026-01-01', to: '2026-06-01' });
});

test('the pages are on the books\' own right, routed, worded in both languages and never on a timer', () => {
  const items = NAVIGATION.flatMap((g) => g.items);
  for (const id of ['financial_statements', 'vat_return']) {
    const item = items.find((i) => i.id === id);
    assert.equal(item?.capability, 'finance.ledger', id);
    assert.ok(!item?.planned, id);
    assert.deepEqual(parseRoute(formatRoute({ screen: id } as never)), { screen: id });
  }
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|useWrite/);
  for (const key of [...SCREEN.matchAll(/'(fs_[a-z_]+)'/g)].map((m) => m[1]!)) {
    for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, key as Key), key, `${key} ${lang}`);
  }
});

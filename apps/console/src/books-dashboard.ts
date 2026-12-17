/**
 * The books dashboard (0332, ADR-0333), the Spicy Meal ERP's finance dashboard (`glreports.js`
 * dashboard()): the balances that matter today, this month against last, twelve months of results,
 * the month's biggest costs, the cash accounts and what is waiting.
 *
 * THIS IS NOT A CONTROL. Every read asks read on finance.ledger and books what the records hold
 * first. This file only picks the periods to ask for and adds the answers up in BigInt, as his
 * dashboard does: a balance is the trial balance's closing figure, a debit more than nothing.
 */
import type { GlAccountRow, MonthResultRow, TrialBalanceRow } from './api.ts';
import { shiftMonth, type Period } from './branch-order-reports.ts';

/** The day after a calendar day. */
function dayAfter(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * What the dashboard asks for on a day, Riyadh's: this month to today for the balances and the
 * month's costs, and the eleven months before it with this one for the results, never more than
 * the books' 366 days.
 */
export function dashboardPeriods(today: string): { readonly month: Period; readonly trend: Period; readonly lastMonth: string } {
  const month = today.slice(0, 7);
  const to = dayAfter(today);
  return { month: { from: `${month}-01`, to }, trend: { from: `${shiftMonth(month, -11)}-01`, to }, lastMonth: `${shiftMonth(month, -1)}-01` };
}

export interface DashboardBalances {
  readonly cash: bigint;
  readonly clearing: bigint;
  readonly receivables: bigint;
  readonly payables: bigint;
  readonly vat: bigint;
  readonly stock: bigint;
  readonly fixedAssets: bigint;
  readonly equity: bigint;
}

const PL_TYPES: readonly string[] = ['income', 'cost', 'expense'];

/** His eight balances, each read as it is: what we owe, the VAT due and equity turned round. */
export function dashboardBalances(rows: readonly TrialBalanceRow[], accounts: readonly Pick<GlAccountRow, 'gl_account_id' | 'sys_key'>[]): DashboardBalances {
  const keyOf = new Map(accounts.map((a) => [a.gl_account_id, a.sys_key]));
  const sum = (pick: (r: TrialBalanceRow) => boolean) => rows.filter(pick).reduce((n, r) => n + BigInt(r.closing_minor), 0n);
  const key = (...keys: string[]) => (r: TrialBalanceRow) => keys.includes(keyOf.get(r.gl_account_id) ?? '');
  const inGroup = (...groups: string[]) => (r: TrialBalanceRow) => groups.includes(r.statement_group);
  return {
    cash: sum((r) => r.statement_group === 'cash' && keyOf.get(r.gl_account_id) !== 'CLEARING'),
    clearing: sum(key('CLEARING')),
    receivables: sum(inGroup('receivable')),
    payables: -sum(inGroup('payable')),
    vat: -sum(key('VAT_OUTPUT', 'VAT_INPUT', 'VAT_DUE')),
    stock: sum(inGroup('inventory')),
    fixedAssets: sum(inGroup('fixed_asset', 'accumulated_depreciation')),
    equity: -sum((r) => r.account_type === 'equity' || PL_TYPES.includes(r.account_type)),
  };
}

export interface MonthResult {
  readonly month: string;
  readonly sales: bigint;
  readonly otherIncome: bigint;
  readonly cost: bigint;
  readonly expenses: bigint;
  readonly profit: bigint;
}

/** Each month as the books gave it, with its profit: sales and other income less cost and expenses. */
export function monthResults(rows: readonly MonthResultRow[]): readonly MonthResult[] {
  return rows.map((r) => {
    const sales = BigInt(r.sales_minor);
    const otherIncome = BigInt(r.other_income_minor);
    const cost = BigInt(r.cost_minor);
    const expenses = BigInt(r.expenses_minor);
    return { month: r.month.slice(0, 7), sales, otherIncome, cost, expenses, profit: sales + otherIncome - cost - expenses };
  });
}

/** The month's biggest costs: cost and expense accounts by what moved in the period, largest first. */
export function topCosts(rows: readonly TrialBalanceRow[], limit = 8): readonly { readonly row: TrialBalanceRow; readonly amount: bigint }[] {
  return rows.filter((r) => r.account_type === 'cost' || r.account_type === 'expense')
    .map((row) => ({ row, amount: BigInt(row.debit_minor) - BigInt(row.credit_minor) }))
    .filter((c) => c.amount > 0n)
    .sort((a, b) => (a.amount === b.amount ? Number(a.row.code) - Number(b.row.code) : a.amount > b.amount ? -1 : 1))
    .slice(0, limit);
}

/** Each cash account holding something, CLEARING included, by its code. */
export function cashAccounts(rows: readonly TrialBalanceRow[]): readonly TrialBalanceRow[] {
  return rows.filter((r) => r.statement_group === 'cash' && r.closing_minor !== 0)
    .sort((a, b) => Number(a.code) - Number(b.code));
}

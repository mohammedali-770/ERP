/**
 * The financial statements and the VAT return (the Spicy Meal merge plan, Phase F4), read from
 * the trial balance (0314's erp.gl_trial_balance()), as the Spicy Meal ERP draws them from its
 * ledger: profit and loss for a period, the balance sheet at a period's end, and the VAT a
 * period owes.
 *
 * THIS IS NOT A CONTROL. The trial balance asks read on finance.ledger, bounds the period and
 * books what the records hold first. This file only sorts its accounts by their type and group
 * and adds them up in BigInt. Amounts are as the trial balance gives them, a debit more than
 * nothing; a statement turns income, liabilities and equity round so each reads as it is.
 */
import type { GlAccountRow, TrialBalanceRow } from './api.ts';
import { shiftMonth, type Period } from './branch-order-reports.ts';

/** One account on a statement, its amount as the statement reads it. */
export interface StatementLine {
  readonly row: TrialBalanceRow;
  readonly amount: bigint;
}

export interface StatementGroup {
  readonly group: string;
  readonly lines: readonly StatementLine[];
  readonly total: bigint;
}

const byCode = (a: TrialBalanceRow, b: TrialBalanceRow) => Number(a.code) - Number(b.code);
const movement = (r: TrialBalanceRow) => BigInt(r.debit_minor) - BigInt(r.credit_minor);

function group(rows: readonly TrialBalanceRow[], name: string, amount: (r: TrialBalanceRow) => bigint): StatementGroup {
  const lines = rows.filter((r) => r.statement_group === name).sort(byCode)
    .map((row) => ({ row, amount: amount(row) })).filter((l) => l.amount !== 0n);
  return { group: name, lines, total: lines.reduce((n, l) => n + l.amount, 0n) };
}

export interface ProfitAndLoss {
  readonly sales: StatementGroup;
  readonly costOfSales: StatementGroup;
  readonly grossProfit: bigint;
  readonly operating: StatementGroup;
  readonly depreciation: StatementGroup;
  readonly otherIncome: StatementGroup;
  readonly operatingProfit: bigint;
  readonly finance: StatementGroup;
  readonly profitBeforeZakat: bigint;
  readonly zakat: StatementGroup;
  readonly netProfit: bigint;
}

/** Profit and loss for the trial balance's period: what moved in it, income as credits, costs as debits. */
export function profitAndLoss(rows: readonly TrialBalanceRow[]): ProfitAndLoss {
  const income = (r: TrialBalanceRow) => -movement(r);
  const sales = group(rows, 'sales', income);
  const costOfSales = group(rows, 'cost_of_sales', movement);
  const operating = group(rows, 'operating', movement);
  const depreciation = group(rows, 'depreciation', movement);
  const otherIncome = group(rows, 'other_income', income);
  const finance = group(rows, 'finance', movement);
  const zakat = group(rows, 'zakat', movement);
  const grossProfit = sales.total - costOfSales.total;
  const operatingProfit = grossProfit - operating.total - depreciation.total + otherIncome.total;
  const profitBeforeZakat = operatingProfit - finance.total;
  return {
    sales, costOfSales, grossProfit, operating, depreciation, otherIncome, operatingProfit, finance, profitBeforeZakat, zakat,
    netProfit: profitBeforeZakat - zakat.total,
  };
}

export const ASSET_GROUPS = ['cash', 'receivable', 'inventory', 'other_current_asset', 'fixed_asset', 'accumulated_depreciation', 'other_asset'] as const;
export const LIABILITY_GROUPS = ['payable', 'tax', 'other_current_liability', 'long_term_liability'] as const;
export const EQUITY_GROUPS = ['capital', 'reserves', 'retained', 'owner', 'opening'] as const;

export interface BalanceSheet {
  readonly assets: readonly StatementGroup[];
  readonly totalAssets: bigint;
  readonly liabilities: readonly StatementGroup[];
  readonly totalLiabilities: bigint;
  readonly equity: readonly StatementGroup[];
  /** Profit not yet carried to retained earnings: every income, cost and expense account's balance, turned round. */
  readonly profitToDate: bigint;
  readonly totalEquity: bigint;
  /** Assets less liabilities and equity: nothing when the books balance. */
  readonly difference: bigint;
}

/** The balance sheet at the trial balance's end: each account's balance after the period. */
export function balanceSheet(rows: readonly TrialBalanceRow[]): BalanceSheet {
  const closing = (r: TrialBalanceRow) => BigInt(r.closing_minor);
  const credit = (r: TrialBalanceRow) => -BigInt(r.closing_minor);
  const assets = ASSET_GROUPS.map((g) => group(rows, g, closing)).filter((g) => g.lines.length > 0);
  const liabilities = LIABILITY_GROUPS.map((g) => group(rows, g, credit)).filter((g) => g.lines.length > 0);
  const equity = EQUITY_GROUPS.map((g) => group(rows, g, credit)).filter((g) => g.lines.length > 0);
  const profitToDate = rows.filter((r) => r.account_type === 'income' || r.account_type === 'cost' || r.account_type === 'expense')
    .reduce((n, r) => n - BigInt(r.closing_minor), 0n);
  const sum = (gs: readonly StatementGroup[]) => gs.reduce((n, g) => n + g.total, 0n);
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity) + profitToDate;
  return { assets, totalAssets, liabilities, totalLiabilities, equity, profitToDate, totalEquity,
    difference: totalAssets - totalLiabilities - totalEquity };
}

export interface VatReturn {
  /** Sales in the period, before VAT. */
  readonly sales: bigint;
  /** VAT charged on sales: VAT_OUTPUT's credits less its debits. */
  readonly output: bigint;
  /** VAT paid on purchases: VAT_INPUT's debits less its credits. */
  readonly input: bigint;
  /** Owed to ZATCA, or to be claimed back when less than nothing. */
  readonly net: bigint;
}

/** The VAT a period owes, from the books' own VAT accounts and sales, found by their keys. */
export function vatReturn(rows: readonly TrialBalanceRow[], accounts: readonly Pick<GlAccountRow, 'gl_account_id' | 'sys_key'>[]): VatReturn {
  const key = new Map(accounts.map((a) => [a.gl_account_id, a.sys_key]));
  let sales = 0n;
  let output = 0n;
  let input = 0n;
  for (const r of rows) {
    const k = key.get(r.gl_account_id) ?? null;
    if (k === 'VAT_OUTPUT') output -= movement(r);
    else if (k === 'VAT_INPUT') input += movement(r);
    else if (r.statement_group === 'sales') sales -= movement(r);
  }
  return { sales, output, input, net: output - input };
}

/** A month's period, its year to date, or its quarter, each as the edge takes it. */
export function statementPeriod(month: string, span: 'month' | 'year' | 'quarter'): Period {
  const [y, m] = month.split('-').map(Number) as [number, number];
  if (span === 'year') return { from: `${String(y).padStart(4, '0')}-01-01`, to: `${shiftMonth(month, 1)}-01` };
  if (span === 'quarter') {
    const first = `${String(y).padStart(4, '0')}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}`;
    return { from: `${first}-01`, to: `${shiftMonth(first, 3)}-01` };
  }
  return { from: `${month}-01`, to: `${shiftMonth(month, 1)}-01` };
}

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
import type { BranchResultRow, CashFlowRow, GlAccountRow, GlExportLineRow, SupplierBalanceRow, TrialBalanceRow } from './api.ts';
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

// ---------------------------------------------------------------------------
// 0330 (ADR-0331): results by branch, the cash flow and suppliers' balances. The database sums
// the lines; this only adds the columns up, in BigInt, as his glreports.js does.
// ---------------------------------------------------------------------------

export interface BranchResult {
  readonly row: BranchResultRow;
  readonly sales: bigint;
  readonly otherIncome: bigint;
  /** Food sent, the change in the branch's stock, waste and short deliveries: his food cost. */
  readonly foodCost: bigint;
  readonly totalCost: bigint;
  readonly result: bigint;
  /** Food cost as tenths of a percent of sales, rounded half up; `null` with no sales. */
  readonly foodCostTenths: bigint | null;
}

const b = (n: number) => BigInt(n);

function branchResult(row: BranchResultRow): BranchResult {
  const sales = b(row.sales_minor);
  const otherIncome = b(row.other_income_minor);
  const foodCost = b(row.food_minor) + b(row.stock_change_minor) + b(row.waste_minor) + b(row.short_minor);
  const totalCost = foodCost + b(row.maintenance_minor) + b(row.depreciation_minor) + b(row.other_minor);
  const foodCostTenths = sales === 0n ? null : roundedTenths(foodCost * 1000n, sales);
  return { row, sales, otherIncome, foodCost, totalCost, result: sales + otherIncome - totalCost, foodCostTenths };
}

/** n / d rounded half up, away from nothing for a negative. */
function roundedTenths(n: bigint, d: bigint): bigint {
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  return neg ? -q : q;
}

/** Branches first by their code, the lines naming no branch last, and every column totalled. */
export function branchResults(rows: readonly BranchResultRow[]): { readonly branches: readonly BranchResult[]; readonly total: BranchResult } {
  const sorted = [...rows].sort((x, y) => (x.branch_id === null ? 1 : 0) - (y.branch_id === null ? 1 : 0)
    || (x.branch_code ?? '').localeCompare(y.branch_code ?? ''));
  const sum = (k: keyof BranchResultRow) => rows.reduce((n, r) => n + b(r[k] as number), 0n);
  // The total row holds each column's sum, so the columns the table reads from the row (waste,
  // short, maintenance, depreciation and other) add up as the branches' do.
  const totalRow: BranchResultRow = {
    branch_id: null, branch_code: null, branch_en: null, branch_ar: null,
    sales_minor: Number(sum('sales_minor')), other_income_minor: Number(sum('other_income_minor')),
    food_minor: Number(sum('food_minor')), stock_change_minor: Number(sum('stock_change_minor')),
    waste_minor: Number(sum('waste_minor')), short_minor: Number(sum('short_minor')),
    maintenance_minor: Number(sum('maintenance_minor')), depreciation_minor: Number(sum('depreciation_minor')),
    other_minor: Number(sum('other_minor')),
  };
  const sales = sum('sales_minor');
  const otherIncome = sum('other_income_minor');
  const foodCost = sum('food_minor') + sum('stock_change_minor') + sum('waste_minor') + sum('short_minor');
  const totalCost = foodCost + sum('maintenance_minor') + sum('depreciation_minor') + sum('other_minor');
  return {
    branches: sorted.map(branchResult),
    total: { row: totalRow, sales, otherIncome, foodCost, totalCost, result: sales + otherIncome - totalCost,
      foodCostTenths: sales === 0n ? null : roundedTenths(foodCost * 1000n, sales) },
  };
}

/** His three sections, each class in his order. */
export const CASH_FLOW_SECTIONS = {
  operating: ['customers', 'sales', 'suppliers', 'expenses', 'tax', 'advances', 'stock', 'other_operating'],
  investing: ['assets'],
  financing: ['loans', 'owners'],
} as const;

export interface CashFlowStatement {
  readonly opening: bigint;
  readonly openingEntries: bigint;
  readonly sections: readonly { readonly section: keyof typeof CASH_FLOW_SECTIONS; readonly lines: readonly { readonly key: string; readonly amount: bigint }[]; readonly total: bigint }[];
  readonly net: bigint;
  readonly closing: bigint;
  /** Cash at the end less what the statement explains: nothing when it adds up. */
  readonly unexplained: bigint;
}

export function cashFlowStatement(rows: readonly CashFlowRow[]): CashFlowStatement {
  const at = (k: string) => b(rows.find((r) => r.flow_key === k)?.amount_minor ?? 0);
  const sections = (Object.keys(CASH_FLOW_SECTIONS) as (keyof typeof CASH_FLOW_SECTIONS)[]).map((section) => {
    const lines = CASH_FLOW_SECTIONS[section].map((key) => ({ key, amount: at(key) })).filter((l) => l.amount !== 0n);
    return { section, lines, total: lines.reduce((n, l) => n + l.amount, 0n) };
  });
  const net = sections.reduce((n, s) => n + s.total, 0n);
  const opening = at('cash_opening');
  const openingEntries = at('opening_entries');
  const closing = at('cash_closing');
  return { opening, openingEntries, sections, net, closing, unexplained: closing - opening - openingEntries - net };
}

/** Suppliers we owe (credit balances) and suppliers who owe us, each largest first, with their totals. */
export function supplierBalances(rows: readonly SupplierBalanceRow[]) {
  const weOwe = rows.filter((r) => r.net_minor < 0).map((row) => ({ row, amount: -b(row.net_minor) }));
  const theyOwe = rows.filter((r) => r.net_minor > 0).map((row) => ({ row, amount: b(row.net_minor) }));
  const order = (x: { amount: bigint }, y: { amount: bigint }) => (y.amount > x.amount ? 1 : y.amount < x.amount ? -1 : 0);
  weOwe.sort(order);
  theyOwe.sort(order);
  return {
    weOwe, theyOwe,
    totalWeOwe: weOwe.reduce((n, l) => n + l.amount, 0n),
    totalTheyOwe: theyOwe.reduce((n, l) => n + l.amount, 0n),
  };
}

// ---------------------------------------------------------------------------
// Profit and loss set beside an earlier period (his profitLoss() compare: previous or last year).
// ---------------------------------------------------------------------------

export type Compare = 'none' | 'previous' | 'last_year';

/** The period to set beside one: the one just before it, the same length in months, or a year back. */
export function comparePeriod(p: Period, span: 'month' | 'year' | 'quarter', compare: Exclude<Compare, 'none'>): Period {
  const back = compare === 'last_year' || span === 'year' ? 12 : span === 'quarter' ? 3 : 1;
  const shift = (day: string) => `${shiftMonth(day.slice(0, 7), -back)}-01`;
  return { from: shift(p.from), to: shift(p.to) };
}

export interface CompareLine {
  readonly row: TrialBalanceRow;
  readonly now: bigint;
  readonly before: bigint;
}

/** One group's accounts in either period, by code, each with both amounts. */
export function compareGroup(now: StatementGroup, before: StatementGroup): readonly CompareLine[] {
  const map = new Map<string, { row: TrialBalanceRow; now: bigint; before: bigint }>();
  for (const l of now.lines) map.set(l.row.gl_account_id, { row: l.row, now: l.amount, before: 0n });
  for (const l of before.lines) {
    const x = map.get(l.row.gl_account_id);
    if (x) x.before = l.amount;
    else map.set(l.row.gl_account_id, { row: l.row, now: 0n, before: l.amount });
  }
  return [...map.values()].sort((a, b) => byCode(a.row, b.row));
}

/** The change as whole percent of the earlier amount, rounded half away from nothing; null when it was nothing. */
export function changePercent(now: bigint, before: bigint): bigint | null {
  if (before === 0n) return null;
  const d = (now - before) * 100n;
  const ab = before < 0n ? -before : before;
  const q = ((d < 0n ? -d : d) * 2n + ab) / (ab * 2n);
  return d < 0n ? -q : q;
}

// ---------------------------------------------------------------------------
// The general journal (his generalJournal()): every entry of the period, in the order booked,
// each line's debit and credit side by side. Read from the auditor export's lines (ADR-0321).

export interface JournalEntry {
  readonly first: GlExportLineRow;
  readonly lines: readonly { readonly row: GlExportLineRow; readonly debit: bigint; readonly credit: bigint }[];
  readonly debit: bigint;
  readonly credit: bigint;
}

/** The lines grouped by entry, entries by their number in the books, lines by their own; totals in BigInt. */
export function generalJournal(rows: readonly GlExportLineRow[]): { readonly entries: readonly JournalEntry[]; readonly debit: bigint; readonly credit: bigint } {
  const by = new Map<string, GlExportLineRow[]>();
  for (const r of [...rows].sort((a, b) => a.entry_seq - b.entry_seq || a.line_no - b.line_no)) {
    const list = by.get(r.entry_id);
    if (list) list.push(r); else by.set(r.entry_id, [r]);
  }
  const entries = [...by.values()].map((list) => {
    const lines = list.map((row) => {
      const v = BigInt(row.amount_minor);
      return { row, debit: v > 0n ? v : 0n, credit: v < 0n ? -v : 0n };
    });
    return {
      first: list[0]!, lines,
      debit: lines.reduce((n, l) => n + l.debit, 0n), credit: lines.reduce((n, l) => n + l.credit, 0n),
    };
  });
  return { entries, debit: entries.reduce((n, e) => n + e.debit, 0n), credit: entries.reduce((n, e) => n + e.credit, 0n) };
}

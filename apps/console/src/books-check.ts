/**
 * The books check before a month is closed (0329, ADR-0330), the Spicy Meal ERP's Books Check.
 *
 * THIS IS NOT A CONTROL. erp.books_check() asks read on finance.ledger and works every check out.
 * This file only names each check's words and the page that settles it, and the month asked.
 */
import type { BooksCheckRow } from './api.ts';

/** 0329's checks, in the order it answers them. */
export const BOOKS_CHECKS = ['closed', 'journals', 'petty_cash', 'bank', 'clearing', 'invoices', 'branch_counts', 'costs',
  'stock_value', 'opening', 'vat'] as const;
export type BooksCheckKey = typeof BOOKS_CHECKS[number];

/** The page that settles each check: a menu entry the console has. */
export const CHECK_PAGE: Readonly<Record<BooksCheckKey, string>> = {
  closed: 'month_end', journals: 'journals', petty_cash: 'petty_cash', bank: 'bank_reconciliation',
  clearing: 'bank_reconciliation', invoices: 'supplier_invoices', branch_counts: 'branch_closings', costs: 'costing',
  stock_value: 'costing', opening: 'journals', vat: 'vat_return',
};

/** The month the page opens on, as his: the one before Riyadh's this month ('YYYY-MM'). */
export function defaultMonth(thisMonth: string): string {
  const [y, m] = thisMonth.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The month asked, as 0329 takes it: its first day. A half-typed month is null, never guessed. */
export function monthFirst(month: string): string | null {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `${month}-01` : null;
}

/** How a check reads: settled, open, or open as information only. */
export function checkState(r: Pick<BooksCheckRow, 'ok' | 'info'>): 'ok' | 'info' | 'open' {
  return r.ok ? 'ok' : r.info ? 'info' : 'open';
}

/** The words for a check as it stands: `bc_<key>_ok` or `bc_<key>_open`. */
export function checkKey(r: Pick<BooksCheckRow, 'check_key' | 'ok'>): string {
  return `bc_${r.check_key}_${r.ok ? 'ok' : 'open'}`;
}

/** How many checks still stand in the way of closing (information never does). */
export function openChecks(rows: readonly Pick<BooksCheckRow, 'check_key' | 'ok' | 'info'>[]): number {
  return rows.filter((r) => r.check_key !== 'closed' && checkState(r) === 'open').length;
}

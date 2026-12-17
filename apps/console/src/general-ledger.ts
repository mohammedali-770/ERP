/**
 * The general ledger (0314, ADR-0314): the trial balance and one account's lines.
 *
 * THIS IS NOT A CONTROL. erp.gl_trial_balance() and erp.gl_account_lines() ask read on
 * finance.ledger, bound the period and book what is costed first. This file only adds up what
 * they answer, in BigInt, and names what each line books.
 */
import type { GlLineRow, TrialBalanceRow } from './api.ts';
import { ACCOUNT_TYPES, type AccountType } from './chart-of-accounts.ts';

/** 0314's period bound, the edge's too. */
export const MAX_GL_PERIOD_DAYS = 366;

/** What 0314 (stock), 0315 (payables), 0316 (branches, tills), 0317 (journals), 0319 and 0327 (bank) and 0326 (customers) book, each worded in both languages; anything else reads as itself. */
export const BOOKED_KINDS = [
  'receipt', 'dispatch', 'return', 'count', 'adjustment', 'waste', 'damage', 'expiry', 'production', 'supplier_return',
  'reversal', 'cost_set',
  'invoice', 'contractor_invoice', 'recurring_due', 'payment', 'payment_part', 'payment_taken_back', 'petty_spend', 'petty_top_up',
  'branch_shelf', 'till_day',
  'journal', 'journal_reversal',
  'fixed_asset', 'fixed_asset_depreciation', 'fixed_asset_disposed',
  'bank_match', 'bank_booking', 'vat_return_filed', 'vat_return_paid',
  'customer_invoice', 'customer_receipt',
] as const;

export interface TrialTotals {
  readonly opening: bigint;
  readonly debit: bigint;
  readonly credit: bigint;
  readonly closing: bigint;
}

/** The chart's totals: debits and credits must agree, as every entry balances. */
export function trialTotals(rows: readonly TrialBalanceRow[]): TrialTotals {
  let opening = 0n;
  let debit = 0n;
  let credit = 0n;
  let closing = 0n;
  for (const r of rows) {
    opening += BigInt(r.opening_minor);
    debit += BigInt(r.debit_minor);
    credit += BigInt(r.credit_minor);
    closing += BigInt(r.closing_minor);
  }
  return { opening, debit, credit, closing };
}

/** Whether the trial balance balances: debits equal credits and every balance nets to nothing. */
export function balances(t: TrialTotals): boolean {
  return t.debit === t.credit && t.opening === 0n && t.closing === 0n;
}

/** The trial balance by type, in the chart's order; an account with nothing at all is left out unless asked. */
export function trialByType(rows: readonly TrialBalanceRow[], showEmpty: boolean):
    ReadonlyArray<{ type: AccountType; rows: readonly TrialBalanceRow[] }> {
  const kept = rows.filter((r) => showEmpty || r.opening_minor !== 0 || r.debit_minor !== 0 || r.credit_minor !== 0);
  return ACCOUNT_TYPES.map((type) => ({ type, rows: kept.filter((r) => r.account_type === type) }))
    .filter((g) => g.rows.length > 0);
}

/** An account's lines with the balance after each, from what it held before the period, in BigInt. */
export function runningLines(opening: number, lines: readonly GlLineRow[]): ReadonlyArray<GlLineRow & { readonly after: bigint }> {
  let at = BigInt(opening);
  return lines.map((l) => {
    at += BigInt(l.amount_minor);
    return { ...l, after: at };
  });
}

/** The i18n key of what a line books; a reversal names what it reverses, with that kind's key. */
export function aboutKeys(line: Pick<GlLineRow, 'about' | 'reverses_kind'> & { readonly source_kind?: string }):
    { key: string | null; reverses: string | null } {
  const known = (k: string | null): k is string => k !== null && (BOOKED_KINDS as readonly string[]).includes(k);
  // 0318: a month's depreciation carries its asset in about, so it is known by its source.
  if (line.source_kind === 'fixed_asset_depreciation') return { key: 'gl_about_fixed_asset_depreciation', reverses: null };
  // 0326: a customer invoice or credit note carries its kind in about, so it is known by its source.
  if (line.source_kind === 'customer_invoice') return { key: line.about === 'credit' ? 'gl_about_customer_credit' : 'gl_about_customer_invoice', reverses: null };
  if (line.about === 'reversal') return { key: 'gl_about_reversal', reverses: known(line.reverses_kind) ? `gl_about_${line.reverses_kind}` : null };
  return { key: known(line.about) ? `gl_about_${line.about}` : null, reverses: null };
}

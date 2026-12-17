/**
 * The supplier statement screens' logic (module 21, gap 59, ADR-0064), kept out of .tsx so
 * test/supplier-statements.test.ts can read it.
 *
 * A SUPPLIER STATEMENT IS TYPED OR PASTED AS ITS INVOICE LINES (the owner, 2026-12-17): one
 * line per invoice the statement lists, its number, its amount and, where printed, its day.
 * The text is read here line by line, so every line that cannot be read is named before
 * anything is sent; what the lines mean is 0054's, which checks each against the ERP's own
 * invoices and payments whenever the statement is read.
 *
 * A LINE is cells split by a tab (a spreadsheet's copy), by a semicolon, or else by spaces.
 * The amount is the last cell, which must read as one; a day, the cell that reads as a calendar
 * day, written 2026-11-04 or 04/11/2026; the number, what is left. A thousands comma in an
 * amount is read away (3,220.00); a decimal comma is never guessed at.
 *
 * MONEY IS NEVER A FLOAT (F1): riyals are read into whole halalas by their digits.
 *
 * Who may: recording needs write on supplier invoices (0054 asks it, with read on payment
 * requests); reading needs read on both.
 *
 * Requirements: FIN-009 · PRC-007 · PRG-014
 */
import type { RecordSupplierStatementInput, SupplierStatementCheck } from './api.ts';
import { isDay } from './branch-order-reports.ts';
import { amountInput } from './cash-purchases.ts';
import { latinDigits } from './format.ts';
import type { PaymentRequestRights } from './payment-requests.ts';
import type { SupplierInvoiceRights } from './supplier-invoices.ts';

/** 0054's bounds. */
export const MAX_STATEMENT_LINES = 500;
export const MAX_NUMBER = 64;
/** The list's page (0054 answers 1 to 500). */
export const STATEMENT_PAGE = 100;

/** 0054's results, in the order the check page lists differences first. */
export const RESULTS = ['amount_differs', 'not_recorded', 'rejected_here', 'not_on_statement', 'agrees'] as const;
export type StatementResult = (typeof RESULTS)[number];

/** What the person may do with statements, from the two entries' rights. */
export function statementRights(invoices: SupplierInvoiceRights, payments: PaymentRequestRights): { reads: boolean; records: boolean } {
  const reads = invoices.sees && payments.sees;
  return { reads, records: reads && invoices.records };
}

/** An invoice number as 0050 compares numbers: lower case, Latin digits, letters and digits only. */
export function numberKey(number: string): string {
  return latinDigits(number.toLowerCase()).replace(/[^\p{L}\p{N}]/gu, '');
}

/** An amount as printed: riyals, a thousands comma allowed, into whole halalas. */
export function statementAmount(raw: string): { ok: true; value: number } | { ok: false } {
  let v = latinDigits(raw).trim().replace(/^(SAR|SR|ر\.س)\s*/i, '').replace(/\s*(SAR|SR|ر\.س)$/i, '');
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(v)) v = v.replace(/,/g, '');
  return amountInput(v);
}

/** A day as printed: 2026-11-04, or 04/11/2026 (day first, as in Saudi Arabia), as 'YYYY-MM-DD'. */
export function statementDay(raw: string): string | null {
  const v = latinDigits(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return isDay(v) ? v : null;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  if (m === null) return null;
  const day = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isDay(day) ? day : null;
}

export interface StatementLine {
  readonly number: string;
  readonly amount_minor: number;
  readonly invoice_date: string | null;
}

/** Why a row could not be read, by its row number in the text (from 1). */
export interface RowProblem {
  readonly row: number;
  readonly problem: 'number' | 'amount' | 'date' | 'repeated';
}

export type ReadLines =
  | { readonly ok: true; readonly lines: readonly StatementLine[] }
  | { readonly ok: false; readonly problems: readonly RowProblem[]; readonly lines: readonly StatementLine[] }
  | { readonly ok: false; readonly count: 'none' | 'too_many' };

function cellsOf(row: string): { cells: string[]; spaced: boolean } {
  if (row.includes('\t')) return { cells: row.split('\t'), spaced: false };
  if (row.includes(';')) return { cells: row.split(';'), spaced: false };
  return { cells: row.trim().split(/\s+/), spaced: true };
}

/**
 * The text typed or pasted, read line by line. Blank lines are skipped; every other line is
 * one invoice. Every line that cannot be read is named, so the person mends the text, never
 * a guess.
 */
export function readStatementLines(text: string): ReadLines {
  const rows = text.split(/\r\n|\n|\r/).map((r, i) => ({ row: i + 1, text: r })).filter((r) => r.text.trim() !== '');
  if (rows.length === 0) return { ok: false, count: 'none' };
  if (rows.length > MAX_STATEMENT_LINES) return { ok: false, count: 'too_many' };
  const lines: StatementLine[] = [];
  const problems: RowProblem[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const { cells: raw, spaced } = cellsOf(r.text);
    const cells = raw.map((c) => c.trim()).filter((c) => c !== '');
    // The amount is the last cell, and only the last: an earlier number is a reference or a
    // description, never taken for an amount the last cell failed to give.
    const last = cells.length >= 2 ? statementAmount(cells[cells.length - 1]!) : { ok: false as const };
    if (!last.ok) {
      // A lone amount is a line with no number; anything else has no amount at its end.
      problems.push({ row: r.row, problem: cells.length === 1 && statementAmount(cells[0]!).ok ? 'number' : 'amount' });
      continue;
    }
    const amountAt = cells.length - 1;
    const amount = last.value;
    if (amount < 1) {
      problems.push({ row: r.row, problem: 'amount' });
      continue;
    }
    const rest = cells.filter((_, i) => i !== amountAt);
    const dayAt = rest.findIndex((c, i) => i > 0 && statementDay(c) !== null);
    const dayLike = rest.findIndex((c, i) => i > 0 && /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(latinDigits(c)));
    if (dayAt < 0 && dayLike >= 0) {
      problems.push({ row: r.row, problem: 'date' });
      continue;
    }
    const invoiceDate = dayAt >= 0 ? statementDay(rest[dayAt]!) : null;
    const left = rest.filter((_, i) => i !== dayAt);
    // Split by spaces, the number is every word left; split by a tab or semicolon, the first cell.
    const number = (spaced ? left.join(' ') : (left[0] ?? '')).trim();
    if (number === '' || [...number].length > MAX_NUMBER || numberKey(number) === '') {
      problems.push({ row: r.row, problem: 'number' });
      continue;
    }
    const key = numberKey(number);
    if (seen.has(key)) {
      problems.push({ row: r.row, problem: 'repeated' });
      continue;
    }
    seen.add(key);
    lines.push({ number, amount_minor: amount, invoice_date: invoiceDate });
  }
  return problems.length === 0 ? { ok: true, lines } : { ok: false, problems, lines };
}

/** The statement's lines added up, in BigInt, as whole halalas. */
export function linesTotal(lines: readonly { amount_minor: number }[]): number {
  return Number(lines.reduce((sum, l) => sum + BigInt(l.amount_minor), 0n));
}

/** A closing balance as printed: empty for none, a leading minus for a credit. */
export function closingBalanceInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  const v = latinDigits(raw).trim();
  if (v === '') return { ok: true, value: null };
  const negative = v.startsWith('-') || v.startsWith('−');
  const a = statementAmount(negative ? v.slice(1) : v);
  if (!a.ok) return { ok: false };
  return { ok: true, value: negative ? -a.value : a.value };
}

/** A period: from on or before to, to on or before the day printed, the day printed not after today, at most 366 days. */
export function periodProblem(f: { statementDate: string; periodFrom: string; periodTo: string; today: string }): boolean {
  const { statementDate, periodFrom, periodTo, today } = f;
  if (!isDay(statementDate) || !isDay(periodFrom) || !isDay(periodTo)) return true;
  if (periodFrom > periodTo || periodTo > statementDate || statementDate > today) return true;
  const days = (Date.parse(`${periodTo}T00:00:00Z`) - Date.parse(`${periodFrom}T00:00:00Z`)) / 86_400_000;
  return days >= 366;
}

/** The statement's body: its ids minted when the form opened; the check is never sent. */
export function statementBody(ids: { decision_id: string; supplier_statement_id: string }, f: {
  supplierId: string; statementDate: string; periodFrom: string; periodTo: string; closingBalanceMinor: number | null;
  lines: readonly StatementLine[]; reason: string;
}): RecordSupplierStatementInput {
  return {
    decision_id: ids.decision_id,
    supplier_statement_id: ids.supplier_statement_id,
    supplier_id: f.supplierId,
    statement_date: f.statementDate,
    period_from: f.periodFrom,
    period_to: f.periodTo,
    closing_balance_minor: f.closingBalanceMinor,
    lines: f.lines.map((l) => ({ number: l.number, amount_minor: l.amount_minor, invoice_date: l.invoice_date })),
    reason: f.reason.trim(),
  };
}

/** How many lines of each result. */
export function resultCounts(lines: readonly Pick<SupplierStatementCheck, 'result'>[]): Record<StatementResult, number> {
  const out = Object.fromEntries(RESULTS.map((r) => [r, 0])) as Record<StatementResult, number>;
  for (const l of lines) out[l.result] += 1;
  return out;
}

/** The check, differences first, each kept in the order 0054 gave it. */
export function differencesFirst<T extends Pick<SupplierStatementCheck, 'result'>>(lines: readonly T[]): T[] {
  return lines.map((l, i) => ({ l, i }))
    .sort((a, b) => RESULTS.indexOf(a.l.result) - RESULTS.indexOf(b.l.result) || a.i - b.i)
    .map((x) => x.l);
}

/** What the supplier says less what the ERP says, or null where the statement prints no balance. */
export function balanceDifference(s: { closing_balance_minor: number | null; erp_balance_minor: number }): number | null {
  return s.closing_balance_minor === null ? null : Number(BigInt(s.closing_balance_minor) - BigInt(s.erp_balance_minor));
}

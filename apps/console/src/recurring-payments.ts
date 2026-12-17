/**
 * The recurring payment and payables calendar screens' logic (module 21, gap 73, ADR-0065),
 * kept out of .tsx so test/recurring-payments.test.ts can read it.
 *
 * A RECURRING PAYMENT RAISES ITS OWN REQUESTS (the owner, 2026-12-17): on each due day it
 * raises a payment request by itself, with no supplier invoice, and the CFO approves each one
 * as any other request. Setting one up needs no approval of its own (the owner, 2026-12-17):
 * whoever holds write on payment requests sets it up, changes it and retires it. Nothing here
 * raises a request: 0055's reads do, when the payables are read.
 *
 * MONEY IS NEVER A FLOAT (F1): an amount is typed in riyals and read into whole halalas by its
 * digits (cash-purchases.ts, amountInput); a calendar's totals are added in BigInt.
 *
 * A DAY IS RIYADH'S: a next due day is not before Riyadh's today, as 0055 checks; the calendar's
 * period is two calendar days, from and up to, never defaulted by the edge.
 *
 * Requirements: FIN-009 · PRC-004 · PRG-014
 */
import type { PayablesCalendarLine, SetRecurringPaymentInput } from './api.ts';
import { addDays, isDay } from './branch-order-reports.ts';
import { amountInput } from './cash-purchases.ts';
import { latinDigits } from './format.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** 0055's bounds. */
export const MAX_TITLE = 120;
export const MIN_EVERY_MONTHS = 1;
export const MAX_EVERY_MONTHS = 12;
/** 0055's calendar: 1 to 366 days. */
export const MAX_CALENDAR_DAYS = 366;
/** The months offered: monthly, every two, quarterly, every four, half-yearly and yearly. */
export const EVERY_OFFERED = [1, 2, 3, 4, 6, 12] as const;

/** 0055's decision kinds, in its order. */
export const RECURRING_KINDS = ['recurring_set', 'recurring_raised', 'recurring_retired'] as const;
/** 0055's calendar lines, in its order. */
export const CALENDAR_KINDS = ['invoice', 'request', 'recurring'] as const;

/** What the person may do with recurring payments: read with the requests; set up with write, no approval. */
export function recurringRights(payments: PaymentRequestRights): { reads: boolean; sets: boolean } {
  return { reads: payments.sees, sets: payments.sees && payments.raises };
}

/** A title: trimmed, 1 to 120 characters counted as PostgreSQL counts them, by code point. */
export function titleInput(raw: string): { ok: true; value: string } | { ok: false } {
  const v = raw.trim();
  const n = [...v].length;
  return n >= 1 && n <= MAX_TITLE ? { ok: true, value: v } : { ok: false };
}

/** How often, in whole months: 1 to 12. */
export function everyInput(raw: string): { ok: true; value: number } | { ok: false } {
  const v = latinDigits(raw).trim();
  if (!/^\d{1,2}$/.test(v)) return { ok: false };
  const n = Number(v);
  return n >= MIN_EVERY_MONTHS && n <= MAX_EVERY_MONTHS ? { ok: true, value: n } : { ok: false };
}

/** The form as typed. */
export interface RecurringDraft {
  readonly supplierId: string;
  readonly title: string;
  /** In riyals, as typed. */
  readonly amount: string;
  readonly every: string;
  readonly nextDue: string;
  /** Empty for no last day. */
  readonly endsOn: string;
  readonly reason: string;
  /** 0056: what each request it raises is spent on; '' until chosen. */
  readonly expenseCategoryId: string;
  readonly costCentreId: string;
}

export type RecurringProblem = 'title' | 'amount' | 'every' | 'next_due' | 'ends_on' | 'spend';

/** What cannot be sent, each named; none when the draft is whole. */
export function recurringProblems(d: RecurringDraft, today: string): RecurringProblem[] {
  const out: RecurringProblem[] = [];
  if (!titleInput(d.title).ok) out.push('title');
  const amount = amountInput(d.amount);
  if (!amount.ok || amount.value < 1) out.push('amount');
  if (!everyInput(d.every).ok) out.push('every');
  if (!isDay(d.nextDue) || d.nextDue < today) out.push('next_due');
  if (d.endsOn.trim() !== '' && (!isDay(d.endsOn) || (isDay(d.nextDue) && d.endsOn < d.nextDue))) out.push('ends_on');
  if (d.expenseCategoryId === '' || d.costCentreId === '') out.push('spend');
  return out;
}

/**
 * The body: its ids minted when the form opened, against the decision read (null for a new
 * one). A last day or a reason left empty is sent as null, never left out.
 */
export function recurringBody(ids: { decision_id: string; recurring_payment_id: string }, d: RecurringDraft,
                              expected: string | null): SetRecurringPaymentInput {
  const amount = amountInput(d.amount);
  const every = everyInput(d.every);
  const title = titleInput(d.title);
  if (!amount.ok || !every.ok || !title.ok) throw new Error('recurringBody: check recurringProblems first');
  const reason = d.reason.trim();
  return {
    decision_id: ids.decision_id,
    recurring_payment_id: ids.recurring_payment_id,
    supplier_id: d.supplierId,
    title: title.value,
    amount_minor: amount.value,
    every_months: every.value,
    next_due: d.nextDue,
    ends_on: d.endsOn.trim() === '' ? null : d.endsOn,
    expected_decision_id: expected,
    reason: reason === '' ? null : reason,
    expense_category_id: d.expenseCategoryId,
    cost_centre_id: d.costCentreId,
  };
}

/**
 * The next occurrences from a start, as 0055 counts them: the start moved on by whole periods,
 * each from the start, so 31 January monthly falls on 28 February and again on 31 March.
 */
export function occurrences(startsOn: string, everyMonths: number, count: number, endsOn: string | null = null): string[] {
  const [y, m, day] = startsOn.split('-').map(Number) as [number, number, number];
  const out: string[] = [];
  for (let n = 0; out.length < count && n < count + 1; n++) {
    const months = (m - 1) + n * everyMonths;
    const year = y + Math.floor(months / 12);
    const month = (months % 12) + 1;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const d = `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (endsOn !== null && d > endsOn) break;
    out.push(d);
  }
  return out;
}

/** A calendar period: from before to, at most 366 days. */
export function calendarPeriodProblem(from: string, to: string): boolean {
  if (!isDay(from) || !isDay(to) || to <= from) return true;
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > MAX_CALENDAR_DAYS;
}

/** The calendar's default period: Riyadh's today and the 30 days after it, sent as the day after. */
export function defaultCalendarPeriod(today: string): { from: string; to: string } {
  return { from: today, to: addDays(today, 31) };
}

/** The calendar grouped by day, in the order 0055 gave, with each day's total in BigInt. */
export function calendarDays(lines: readonly PayablesCalendarLine[]): { day: string; lines: PayablesCalendarLine[]; total: number }[] {
  const out: { day: string; lines: PayablesCalendarLine[]; total: bigint }[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last !== undefined && last.day === l.due_on) {
      last.lines.push(l);
      last.total += BigInt(l.amount_minor);
    } else {
      out.push({ day: l.due_on, lines: [l], total: BigInt(l.amount_minor) });
    }
  }
  return out.map((d) => ({ day: d.day, lines: d.lines, total: Number(d.total) }));
}

/** The calendar's whole total, and what of it is overdue, in BigInt. */
export function calendarTotals(lines: readonly PayablesCalendarLine[]): { total: number; overdue: number } {
  let total = 0n;
  let overdue = 0n;
  for (const l of lines) {
    total += BigInt(l.amount_minor);
    if (l.overdue) overdue += BigInt(l.amount_minor);
  }
  return { total: Number(total), overdue: Number(overdue) };
}

/** Where a calendar line opens: its request, its invoice, or its recurring payment. */
export function calendarHref(l: PayablesCalendarLine): string {
  if (l.payment_request_id !== null) return `#payment_requests/${l.payment_request_id}`;
  if (l.supplier_invoice_id !== null) return `#supplier_invoices/${l.supplier_invoice_id}`;
  return `#payment_requests/recurring/${l.recurring_payment_id}`;
}

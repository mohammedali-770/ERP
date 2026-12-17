/**
 * The payment request screens' logic (module 21, ADR-0061's step 3), kept out of .tsx so
 * test/payment-requests.test.ts can read it.
 *
 * FINANCE IS ORGANISATION-WIDE (ADR-0060 F4). Every 0051 route asks its rights with no
 * facility, so nothing is read or offered while working at a facility, as supplier invoices'.
 *
 * MONEY IS NEVER A FLOAT (F1). An amount is typed in riyals and read into whole halalas by its
 * digits (cash-purchases.ts, amountInput), and compared with what is left of the invoice as an
 * integer. 0051 checks what is left itself, under the invoice's lock: two requests typed at
 * once see each other there, not here.
 *
 * THE CFO ALONE APPROVES (the owner, 2026-12-16), and never what they raised (F5). Approve and
 * reject are offered only on a requested request someone else raised, to one who holds
 * approve; cancel and paid to one who holds write. 0051 refuses the rest.
 *
 * NOTHING IS PAID HERE (F3, CLAUDE.md §6). "Mark paid" records a payment made by hand,
 * outside the ERP: its day, its way and its reference.
 *
 * Requirements: FIN-009 · PRC-004 · PRG-014
 */
import type {
  DecidePaymentRequestInput, MarkPaymentRequestPaidInput, PaymentRequest, RaisePaymentRequestInput,
} from './api.ts';
import { amountInput } from './cash-purchases.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';

/** The capability (0051): read, write, approve. */
export const PAYMENT_REQUESTS = 'finance.payment_requests';

/** 0051's states, in its order. */
export const REQUEST_STATES = ['requested', 'approved', 'rejected', 'cancelled', 'paid'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

/** 0051's decision paths: the decision is the path, never a body's kind. */
export const REQUEST_DECISIONS = ['approve', 'reject', 'cancel'] as const;
export type RequestDecision = (typeof REQUEST_DECISIONS)[number];

/** What a request page offers: the three decisions, and marking paid. */
export type RequestAction = RequestDecision | 'paid';

/** 0051's ways of paying (payment_request_method_is_known). */
export const PAYMENT_METHODS = ['bank_transfer', 'cheque', 'cash'] as const;

/** 0051's reference (payment_request_reference_is_canonical). */
export const MAX_REFERENCE = 64;

/** A reason, as every decision log's. */
export const MAX_REASON = 500;

/** The list's page (0051 answers 1 to 500). */
export const REQUEST_PAGE = 100;

/**
 * What a request or change is known by: its invoice's number, or, for a recurring payment's
 * request (0055), the recurring payment's title.
 */
export function requestSubject(r: { invoice_number: string | null; recurring_title?: string | null }): string {
  return r.invoice_number ?? r.recurring_title ?? '';
}

// --- rights --------------------------------------------------------------------

export interface PaymentRequestRights {
  /** Holds read (the menu shows the entry), wherever the person works. */
  readonly holds: boolean;
  /** Reads requests: organisation-wide only, as 0051 asks. */
  readonly sees: boolean;
  /** Raises, cancels and marks paid: write, where the capability admits new work. */
  readonly raises: boolean;
  /** Approves and rejects a request someone else raised: approve, where it admits new work. */
  readonly approves: boolean;
}

export const NO_PAYMENT_REQUEST_RIGHTS: PaymentRequestRights = { holds: false, sees: false, raises: false, approves: false };

function admits(viewer: Viewer, action: 'write' | 'approve'): boolean {
  const state = stateOf(viewer, PAYMENT_REQUESTS);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, PAYMENT_REQUESTS, action);
}

/** What the person may do, by the menu entry's own checks, and only organisation-wide. */
export function paymentRequestRights(facilityId: string | null, viewer: Viewer, entry: NavItem,
                                     visible: (i: NavItem, v: Viewer) => boolean): PaymentRequestRights {
  const sees = visible(entry, viewer);
  const here = sees && facilityId === null;
  return { holds: sees, sees: here, raises: here && admits(viewer, 'write'), approves: here && admits(viewer, 'approve') };
}

/**
 * What is offered on one request: approve and reject only on a requested one someone else
 * raised; cancel while requested or approved; paid only once approved.
 */
export function requestActions(request: Pick<PaymentRequest, 'state' | 'requested_by'>, personId: string,
                               rights: PaymentRequestRights): readonly RequestAction[] {
  const out: RequestAction[] = [];
  if (request.state === 'requested' && rights.approves && request.requested_by !== personId) out.push('approve', 'reject');
  if (request.state === 'approved' && rights.raises) out.push('paid');
  if ((request.state === 'requested' || request.state === 'approved') && rights.raises) out.push('cancel');
  return out;
}

// --- the amount ------------------------------------------------------------------

/** An amount as typed, in riyals, against what is left of the invoice: whole halalas, more than nothing, no more than left. */
export function requestAmount(raw: string, leftMinor: number):
  { ok: true; value: number } | { ok: false; problem: 'amount' | 'more_than_left' } {
  const a = amountInput(raw);
  if (!a.ok || a.value < 1) return { ok: false, problem: 'amount' };
  if (a.value > leftMinor) return { ok: false, problem: 'more_than_left' };
  return { ok: true, value: a.value };
}

/** Halalas as the riyals a field shows, to prefill what is left: 160000 → "1600.00". */
export function riyalsOf(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

// --- bodies ---------------------------------------------------------------------

/** A request: its ids minted when the form opened. A day left empty asks for the invoice's due day. */
export function raiseRequestBody(ids: { decision_id: string; payment_request_id: string }, f: {
  supplierInvoiceId: string; amountMinor: number; payBy: string; reason: string; expenseCategoryId: string; costCentreId: string;
}): RaisePaymentRequestInput {
  return {
    decision_id: ids.decision_id,
    payment_request_id: ids.payment_request_id,
    supplier_invoice_id: f.supplierInvoiceId,
    amount_minor: f.amountMinor,
    // Stated, null included: the edge refuses a request that leaves it out (ADR-0061's step 2 addendum).
    pay_by: f.payBy.trim() === '' ? null : f.payBy.trim(),
    reason: f.reason.trim(),
    expense_category_id: f.expenseCategoryId,
    cost_centre_id: f.costCentreId,
  };
}

/**
 * A decision's body: the request and the decision are the path, never here. An approval states
 * whether the invoice's possible repeats were checked (0053), and only an approval may say yes;
 * a rejection or a cancellation says false, which 0053 does not read.
 */
export function decideRequestBody(ids: { decision_id: string }, f: { reason: string; repeatChecked: boolean },
  decision: RequestDecision): DecidePaymentRequestInput {
  return { decision_id: ids.decision_id, repeat_checked: decision === 'approve' && f.repeatChecked, reason: f.reason.trim() };
}

/**
 * Whether an approval must first be ticked as checked (0053): the invoice has a possible
 * repeat — another of the same supplier and total, within 30 days, not rejected or voided.
 */
export function needsRepeatCheck(request: { possible_repeats: readonly unknown[] }, decision: RequestDecision): boolean {
  return decision === 'approve' && request.possible_repeats.length > 0;
}

/** A payment made by hand: its day, its way, and its reference, stated, null where none was typed. */
export function paidBody(ids: { decision_id: string }, f: {
  paidOn: string; method: string; reference: string; reason: string;
}): MarkPaymentRequestPaidInput {
  const reference = f.reference.trim();
  return {
    decision_id: ids.decision_id,
    paid_on: f.paidOn,
    method: f.method,
    reference: reference === '' ? null : reference,
    reason: f.reason.trim(),
  };
}

/** Whether a request read after a lost answer holds the decision in doubt. */
export function requestHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as PaymentRequest | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

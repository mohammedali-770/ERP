/**
 * The payment change screens' logic (module 21, ADR-0062's step 3), kept out of .tsx so
 * test/payment-changes.test.ts can read it.
 *
 * A PAYMENT CHANGE is asked by the accountant and decided by the CFO alone (the owner,
 * 2026-12-16), under the same capability as payment requests, so the same rights apply
 * (payment-requests.ts): whoever holds write asks and cancels; whoever holds approve
 * approves or rejects a change someone else asked. 0052 refuses the rest.
 *
 * Two kinds: an adjustment to what an invoice costs — a credit note, a discount or a penalty
 * takes off, an extra charge adds — and a payment marked paid taken back. Nothing is refunded
 * and nothing is sent anywhere (F3): a payment taken back is a mark taken back.
 *
 * MONEY IS NEVER A FLOAT (F1): an adjustment is typed in riyals and read into whole halalas by
 * its digits. Whether a reduction fits what is left is 0052's to say, under the invoice's lock.
 *
 * Requirements: FIN-009 · PRC-004 · PRG-014
 */
import type { DecidePaymentChangeInput, PaymentChange, RequestPaymentChangeInput } from './api.ts';
import { amountInput } from './cash-purchases.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** 0052's states, in its order. */
export const CHANGE_STATES = ['requested', 'approved', 'rejected', 'cancelled'] as const;

/** 0052's two kinds of change. */
export const CHANGE_KINDS = ['invoice_adjustment', 'payment_reversal'] as const;

/** 0052's adjustments, in its order. Only an extra charge adds. */
export const ADJUSTMENTS = ['credit_note', 'discount', 'penalty', 'extra_charge'] as const;

/** 0052's decision paths: the decision is the path, never a body's kind. */
export const CHANGE_DECISIONS = ['approve', 'reject', 'cancel'] as const;
export type ChangeDecision = (typeof CHANGE_DECISIONS)[number];

/** The list's page (0052 answers 1 to 500). */
export const CHANGE_PAGE = 100;

/**
 * What is offered on one change: approve and reject only on a requested one someone else
 * asked, to one who holds approve; cancel on a requested one, to one who holds write.
 */
export function changeActions(change: Pick<PaymentChange, 'state' | 'requested_by'>, personId: string,
                              rights: PaymentRequestRights): readonly ChangeDecision[] {
  const out: ChangeDecision[] = [];
  if (change.state !== 'requested') return out;
  if (rights.approves && change.requested_by !== personId) out.push('approve', 'reject');
  if (rights.raises) out.push('cancel');
  return out;
}

/** Whether a paid request may be asked to be taken back, by this person. */
export function mayTakeBack(request: { state: string }, rights: PaymentRequestRights): boolean {
  return request.state === 'paid' && rights.raises;
}

/** What an adjustment does to the amount to pay: an extra charge adds, the rest take off. */
export function signedAdjustment(adjustment: string, amountMinor: number): number {
  return adjustment === 'extra_charge' ? amountMinor : -amountMinor;
}

/** An adjustment as typed, in riyals: whole halalas, more than nothing. */
export function adjustmentAmount(raw: string): { ok: true; value: number } | { ok: false } {
  const a = amountInput(raw);
  return a.ok && a.value >= 1 ? { ok: true, value: a.value } : { ok: false };
}

/** An adjustment asked: its ids minted when the form opened. */
export function adjustmentBody(ids: { decision_id: string; payment_change_id: string }, f: {
  supplierInvoiceId: string; adjustment: string; amountMinor: number; reason: string;
}): RequestPaymentChangeInput {
  return {
    decision_id: ids.decision_id,
    payment_change_id: ids.payment_change_id,
    change_kind: 'invoice_adjustment',
    supplier_invoice_id: f.supplierInvoiceId,
    adjustment: f.adjustment,
    amount_minor: f.amountMinor,
    reason: f.reason.trim(),
  };
}

/** A payment taken back asked: the request is named, nothing else. */
export function takeBackBody(ids: { decision_id: string; payment_change_id: string }, f: {
  paymentRequestId: string; reason: string;
}): RequestPaymentChangeInput {
  return {
    decision_id: ids.decision_id,
    payment_change_id: ids.payment_change_id,
    change_kind: 'payment_reversal',
    payment_request_id: f.paymentRequestId,
    reason: f.reason.trim(),
  };
}

/** A decision's body: the change and the decision are the path, never here. */
export function decideChangeBody(ids: { decision_id: string }, f: { reason: string }): DecidePaymentChangeInput {
  return { decision_id: ids.decision_id, reason: f.reason.trim() };
}

/** Whether a change read after a lost answer holds the decision in doubt. */
export function changeHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as PaymentChange | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

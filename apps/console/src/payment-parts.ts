/**
 * A payment paid in parts (0305, ADR-0305): the Spicy Meal ERP's "in part or in full, never more
 * than is owed". Whoever marks payments paid records a part of an approved request, each on its
 * own day, way and reference; the part that pays what is left marks it paid. Sums are BigInt.
 *
 * Plain TypeScript, so the Node tests drive it.
 */
import type { PaymentPartRow, PaymentRequest, RecordPaymentPartInput } from './api.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** What the counting parts paid, in halalas, added in BigInt. */
export function partsPaid(parts: readonly Pick<PaymentPartRow, 'amount_minor' | 'counts'>[]): bigint {
  return parts.reduce((sum, p) => (p.counts ? sum + BigInt(p.amount_minor) : sum), 0n);
}

/** What is left of the request to pay, never below nothing. */
export function partsLeft(amountMinor: number, parts: readonly Pick<PaymentPartRow, 'amount_minor' | 'counts'>[]): bigint {
  const left = BigInt(amountMinor) - partsPaid(parts);
  return left < 0n ? 0n : left;
}

/** A part is offered only on an approved request, to whoever marks payments paid (0305). */
export function mayPayPart(request: Pick<PaymentRequest, 'state'>, rights: PaymentRequestRights): boolean {
  return request.state === 'approved' && rights.raises;
}

/** A part is voided only while its request is still being paid, and only if it counts. */
export function mayVoidPart(request: Pick<PaymentRequest, 'state'>, part: Pick<PaymentPartRow, 'counts'>,
                            rights: PaymentRequestRights): boolean {
  return request.state === 'approved' && part.counts && rights.raises;
}

/** A part's body: its id minted when the form opened; a reference and a reason left empty are null. */
export function partBody(ids: { part_id: string }, f: {
  amountMinor: number; paidOn: string; method: string; reference: string; reason: string;
}): RecordPaymentPartInput {
  const reference = f.reference.trim();
  const reason = f.reason.trim();
  return {
    part_id: ids.part_id,
    amount_minor: f.amountMinor,
    paid_on: f.paidOn,
    method: f.method,
    reference: reference === '' ? null : reference,
    reason: reason === '' ? null : reason,
  };
}

/** Whether a parts list read after a lost answer holds the part in doubt (voided, when `voided`). */
export function partsHold(seen: unknown, partId: string, voided = false): boolean {
  return ((seen as readonly PaymentPartRow[] | null) ?? []).some((p) => p.part_id === partId && (!voided || p.voided));
}

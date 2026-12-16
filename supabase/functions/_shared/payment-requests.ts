/**
 * The payment-requests function: 0051's three write routes and three reads over HTTP (module
 * 21, ADR-0061).
 *
 *   GET   /payment-requests                             erp.payment_requests()
 *   GET   /payment-requests/invoices                    erp.supplier_invoices_to_pay()
 *   GET   /payment-requests/{payment_request_id}        erp.get_payment_request()
 *   POST  /payment-requests                             erp.raise_payment_request()
 *   POST  /payment-requests/{id}/approve                erp.decide_payment_request(), request_approved
 *   POST  /payment-requests/{id}/reject                 erp.decide_payment_request(), request_rejected
 *   POST  /payment-requests/{id}/cancel                 erp.decide_payment_request(), request_cancelled
 *   POST  /payment-requests/{id}/paid                   erp.mark_payment_request_paid()
 *
 * As ./supplier-invoices.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether an invoice has that much left, who may
 *   approve, whether a payment's day or way is one — every rule is 0051's, and its refusal
 *   comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: approve, reject, cancel and paid are four paths, so no body
 *   names a kind or a state, and the request decided is named only in the path.
 *
 *   FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no route names a facility, and a facility_id
 *   sent anywhere is never passed on.
 *
 *   A RETRY is 409 already_recorded on payment_request_decision_pkey.
 *
 * TWO THINGS OF ITS OWN:
 *
 *   AN AMOUNT IS A WHOLE JSON NUMBER OF HALALAS, MORE THAN NOTHING (F1). Sent as text, as a
 *   fraction or past a safe integer, it is refused, never guessed at. The day to pay by is
 *   stated: a calendar day, or null for the invoice's due date; missing is a 400.
 *
 *   NOTHING IS PAID (F3, CLAUDE.md §6). /paid records a payment made by hand: its day, its way
 *   and its reference, stated, null where there is none. No route talks to a bank or a
 *   provider, and none ever will from here.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  form, listLimit, Malformed, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { DecidePaymentRequest } from './payment-requests-db.ts';

const DECISIONS: Readonly<Record<string, DecidePaymentRequest['kind']>> = {
  approve: 'request_approved',
  reject: 'request_rejected',
  cancel: 'request_cancelled',
};

/** A whole number of halalas, more than nothing, as a JSON number. */
function amount(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Malformed(field);
  return v;
}

/** A page ends before a seq: decimal text of a positive int8. */
function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

/** The day to pay by: stated, as a calendar day or null. */
function payBy(source: Source): string | null {
  if (!('pay_by' in source)) throw new Malformed('pay_by');
  return source['pay_by'] === null ? null : day(source, 'pay_by');
}

/** A payment's reference: stated, as text of up to 64 characters or null. */
function reference(source: Source): string | null {
  if (!('reference' in source)) throw new Malformed('reference');
  return optionalText(source, 'reference', 64);
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path.length === 0) {
    const limit = listLimit(q);
    const requests = await db.paymentRequests(actor, {
      state: optionalText(q, 'state', 16), beforeSeq: beforeSeq(q), limit,
    });
    const last = requests[requests.length - 1];
    return ok({ requests, next_before: requests.length === limit && last !== undefined ? last.seq : null });
  }
  if (path.length === 1 && path[0] === 'invoices') {
    return ok({ invoices: await db.supplierInvoicesToPay(actor) });
  }
  if (path.length === 1) {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    return ok({ request: await db.getPaymentRequest(actor, paymentRequestId) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'payment-requests');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path.length === 0) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const paymentRequestId = uuid(b, 'payment_request_id');
    await db.raisePaymentRequest(actor, {
      decisionId, paymentRequestId, supplierInvoiceId: uuid(b, 'supplier_invoice_id'),
      amountMinor: amount(b, 'amount_minor'), payBy: payBy(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId, payment_request_id: paymentRequestId });
  }
  if (path.length !== 2 || path[0] === 'invoices') return noSuchRoute;
  const kind = DECISIONS[path[1]!];
  if (kind === undefined && path[1] !== 'paid') return noSuchRoute;
  const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (kind !== undefined) {
    await db.decidePaymentRequest(actor, { decisionId, paymentRequestId, kind, reason: text(b, 'reason', 500) });
  } else {
    await db.markPaymentRequestPaid(actor, {
      decisionId, paymentRequestId, paidOn: day(b, 'paid_on'), method: text(b, 'method', 16),
      reference: reference(b), reason: text(b, 'reason', 500),
    });
  }
  return ok({ decision_id: decisionId });
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const paymentRequests = endpoint(['GET', 'POST'], shaped(dispatch));

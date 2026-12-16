/**
 * The cash-purchases function: 0034's two write routes and three reads over HTTP (module 15,
 * step 2).
 *
 *   GET   /cash-purchases                            erp.cash_purchases()
 *   GET   /cash-purchases/day                        erp.stock_day()
 *   GET   /cash-purchases/{decision_id}              erp.get_cash_purchase()
 *   POST  /cash-purchases                            erp.record_cash_purchase()
 *   POST  /cash-purchases/{decision_id}/reverse      erp.reverse_cash_purchase()
 *
 * As ./production.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether the supplier or the item is active,
 *   whether the item expires, whether stock would go below zero — every rule is 0034's, 0029's
 *   or 0020's, and its refusal comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: a reversal names the purchase it reverses only in the path.
 *
 *   A RETRY is 409 already_recorded on stock_decision_pkey: a cash purchase and its reversal
 *   are stock decisions, posted under the id the console minted (I-1).
 *
 * THREE THINGS OF ITS OWN:
 *
 *   A WRITE NAMES ITS FACILITY, always: a cash purchase is a stock movement, so null is a 400,
 *   as every stock write's (ADR-0029's step 2 addendum).
 *
 *   A LINE CARRIES ON ONLY ITS PACK, ITS QUANTITY AS DECIMAL TEXT, WHAT WAS PAID AS A WHOLE
 *   NUMBER OF HALALAS, and, where given, the label's expiry as a calendar day. Anything else
 *   a client puts on a line is dropped; an amount sent as text or a fraction is refused, never
 *   guessed at.
 *
 *   A PERIOD is two calendar days, never defaulted, and THE DAY is one, never "today": the
 *   console's, in the facility's time zone, never the edge's UTC clock.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  facilityOf, form, Malformed, moment, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, UUID,
  type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { CashPurchaseLine } from './cash-purchases-db.ts';

/** Decimal text. How many digits, and that it is more than nothing, is 0034's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** A cash purchase is a document of up to 200 lines, as a purchase order is. */
export const DOCUMENT_LIMIT = 64 * 1024;

/** 1 to 200 lines: a pack by id, a quantity as decimal text, halalas as a whole JSON number, whether the slip showed VAT, and an optional expiry. */
function lines(source: Source): CashPurchaseLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 200) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    const quantity = l['quantity'];
    if (typeof quantity !== 'string' || !QUANTITY.test(quantity)) throw new Malformed(`lines[${i}].quantity`);
    const amount = l['amount_minor'];
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) throw new Malformed(`lines[${i}].amount_minor`);
    // Whether the slip showed VAT is stated on every line, never read as no (0039).
    const vat = l['vat_included'];
    if (typeof vat !== 'boolean') throw new Malformed(`lines[${i}].vat_included`);
    if (l['expiry_date'] === undefined || l['expiry_date'] === null) {
      return { item_unit_id: itemUnitId, quantity, amount_minor: amount, vat_included: vat };
    }
    const field = `lines[${i}].expiry_date`;
    return { item_unit_id: itemUnitId, quantity, amount_minor: amount, vat_included: vat, expiry_date: day({ [field]: l['expiry_date'] }, field) };
  });
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const facilityId = facilityOf(request);
  const db = deps.db;
  if (path.length === 0) {
    return ok({ purchases: await db.cashPurchases(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path.length === 1 && path[0] === 'day') {
    return ok({ items: await db.stockDay(actor, facilityId, day(q, 'day')) });
  }
  if (path.length === 1) {
    const decisionId = uuid({ decision_id: path[0] }, 'decision_id');
    return ok({ purchase: await db.getCashPurchase(actor, facilityId, decisionId) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'cash-purchases');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path.length === 0) {
    const b = await form(request, DOCUMENT_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    await db.recordCashPurchase(actor, {
      decisionId, facilityId: uuid(b, 'facility_id'), supplierId: uuid(b, 'supplier_id'),
      boughtAt: moment(b, 'bought_at'), lines: lines(b), slipNumber: optionalText(b, 'slip_number', 64),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[1] === 'reverse' && path[0] !== 'day') {
    const purchaseDecisionId = uuid({ decision_id: path[0] }, 'decision_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.reverseCashPurchase(actor, {
      decisionId, facilityId: uuid(b, 'facility_id'), purchaseDecisionId, reason: text(b, 'reason', 500),
      overrideReason: optionalText(b, 'override_reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const cashPurchases = endpoint(['GET', 'POST'], shaped(dispatch));

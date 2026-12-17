/**
 * The supplier-invoices function: 0050's two write routes and four reads over HTTP (module 21,
 * ADR-0060).
 *
 *   GET   /supplier-invoices                             erp.supplier_invoices()
 *   GET   /supplier-invoices/orders                      erp.purchase_orders_to_invoice()
 *   GET   /supplier-invoices/orders/{purchase_order_id}  erp.purchase_order_for_invoice()
 *   GET   /supplier-invoices/{supplier_invoice_id}       erp.get_supplier_invoice()
 *   POST  /supplier-invoices                             erp.record_supplier_invoice()
 *   POST  /supplier-invoices/{id}/approve                erp.decide_supplier_invoice(), invoice_approved
 *   POST  /supplier-invoices/{id}/reject                 erp.decide_supplier_invoice(), invoice_rejected
 *   POST  /supplier-invoices/{id}/void                   erp.decide_supplier_invoice(), invoice_voided
 *   GET   /supplier-invoices/bills                       erp.maintenance_bills_to_invoice() (0108)
 *   POST  /supplier-invoices/bills/{bill_id}             erp.record_supplier_invoice_for_bill() (0108)
 *   GET   /supplier-invoices/{id}/copies                 erp.supplier_invoice_copies() (0057), no bytes
 *   GET   /supplier-invoices/{id}/copies/{copy_id}       erp.supplier_invoice_copy_content(), whole as base64
 *   POST  /supplier-invoices/{id}/copies                 erp.add_supplier_invoice_copy() (0057)
 *
 * As ./cash-purchases.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether the order has received goods, whether a
 *   number is repeated, whether a line differs from the order — every rule is 0050's, and its
 *   refusal comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: approve, reject and void are three paths, so no body names a
 *   kind, and the invoice decided is named only in the path.
 *
 *   A RETRY is 409 already_recorded on supplier_invoice_decision_pkey.
 *
 * THREE THINGS OF ITS OWN:
 *
 *   FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no route names a facility, and a facility_id
 *   sent anywhere is never passed on.
 *
 *   AN AMOUNT IS A WHOLE JSON NUMBER OF HALALAS (F1): the VAT and the total printed, and each
 *   line's price. An amount sent as text, as a fraction or past a safe integer is refused,
 *   never guessed at. A line carries on only its order line, its quantity as decimal text and
 *   its price; anything else on it is dropped.
 *
 *   THE DUE DATE IS STATED: a calendar day, or null for the supplier's payment terms. Missing
 *   is a 400, never read as either.
 *
 * AN INVOICE ON A CONTRACTOR'S BILL (0108, ADR-0116) names its bill only in the path, and states
 * its due date as above, the VAT rate in basis points as a JSON integer of 0 to 10000, and the
 * VAT and the total printed in halalas. Its supplier, number and date are the bill's, never sent.
 *
 * AN INVOICE'S SCANNED COPY (0057, ADR-0066's documents addendum) is added one at a time, its
 * copy_id minted by the console, stating content_type and content_base64 — standard padded
 * base64 of 1 byte to 2 MiB — in a body of up to 3 MB. Whether the bytes are what the type says,
 * and how many an invoice holds, are 0057's. A copy is read only under its own invoice: another
 * invoice's is 404. A retry is 409 on supplier_invoice_copy_pkey.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  form, listLimit, Malformed, noSuchRoute, ok, optionalText, optionalUuid, routeOf, shaped, text, uuid,
  type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import { base64Of } from './branch-orders.ts';
import { COPY_BODY_LIMIT, copyBytes } from './maintenance.ts';
import type { DecideSupplierInvoice, SupplierInvoiceLine } from './supplier-invoices-db.ts';

/** A VAT rate in basis points, as a JSON integer: 1500 is 15%. */
function rateBp(source: Source): number {
  const v = source['vat_rate_bp'];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 10000) throw new Malformed('vat_rate_bp');
  return v;
}

/** Decimal text. How many digits, and that it is more than nothing, is 0050's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** An invoice is a document of up to 200 lines, as a purchase order is. */
export const DOCUMENT_LIMIT = 64 * 1024;

const DECISIONS: Readonly<Record<string, DecideSupplierInvoice['kind']>> = {
  approve: 'invoice_approved',
  reject: 'invoice_rejected',
  void: 'invoice_voided',
};

/** A whole number of halalas, as a JSON number. */
function minor(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Malformed(field);
  return v;
}

/** 1 to 200 lines: an order line by number, a quantity as decimal text, a price in halalas. */
function lines(source: Source): SupplierInvoiceLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 200) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const lineNo = l['line_no'];
    if (typeof lineNo !== 'number' || !Number.isSafeInteger(lineNo) || lineNo < 1) throw new Malformed(`lines[${i}].line_no`);
    const quantity = l['quantity'];
    if (typeof quantity !== 'string' || !QUANTITY.test(quantity)) throw new Malformed(`lines[${i}].quantity`);
    return { line_no: lineNo, quantity, price_minor: priceOf(l, i) };
  });
}

function priceOf(l: Source, i: number): number {
  const v = l['price_minor'];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Malformed(`lines[${i}].price_minor`);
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

/** The due date: stated, as a calendar day or null. */
function dueDate(source: Source): string | null {
  if (!('due_date' in source)) throw new Malformed('due_date');
  return source['due_date'] === null ? null : day(source, 'due_date');
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path.length === 0) {
    const limit = listLimit(q);
    const invoices = await db.supplierInvoices(actor, {
      state: optionalText(q, 'state', 16), supplierId: optionalUuid(q, 'supplier_id'), beforeSeq: beforeSeq(q), limit,
    });
    const last = invoices[invoices.length - 1];
    return ok({ invoices, next_before: invoices.length === limit && last !== undefined ? last.seq : null });
  }
  if (path.length === 1 && path[0] === 'bills') {
    return ok({ bills: await db.maintenanceBillsToInvoice(actor) });
  }
  if (path.length === 1 && path[0] === 'orders') {
    return ok({ orders: await db.purchaseOrdersToInvoice(actor, optionalUuid(q, 'supplier_id')) });
  }
  if (path.length === 2 && path[0] === 'orders') {
    const purchaseOrderId = uuid({ purchase_order_id: path[1] }, 'purchase_order_id');
    return ok({ order: await db.purchaseOrderForInvoice(actor, purchaseOrderId) });
  }
  if (path.length === 1) {
    const supplierInvoiceId = uuid({ supplier_invoice_id: path[0] }, 'supplier_invoice_id');
    return ok({ invoice: await db.getSupplierInvoice(actor, supplierInvoiceId) });
  }
  if ((path.length === 2 || path.length === 3) && path[1] === 'copies' && path[0] !== 'orders' && path[0] !== 'bills') {
    const supplierInvoiceId = uuid({ supplier_invoice_id: path[0] }, 'supplier_invoice_id');
    if (path.length === 2) return ok({ copies: await db.supplierInvoiceCopies(actor, supplierInvoiceId) });
    const copy = await db.supplierInvoiceCopyContent(actor, uuid({ copy_id: path[2] }, 'copy_id'));
    if (copy.supplier_invoice_id !== supplierInvoiceId) return noSuchRoute;
    return ok({
      copy: { copy_id: copy.copy_id, content_type: copy.content_type, sha256: copy.sha256, content_base64: base64Of(copy.content) },
    });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'supplier-invoices');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path.length === 0) {
    const b = await form(request, DOCUMENT_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const supplierInvoiceId = uuid(b, 'supplier_invoice_id');
    await db.recordSupplierInvoice(actor, {
      decisionId, supplierInvoiceId, purchaseOrderId: uuid(b, 'purchase_order_id'), number: text(b, 'number', 64),
      invoiceDate: day(b, 'invoice_date'), dueDate: dueDate(b), vatMinor: minor(b, 'vat_minor'),
      totalMinor: minor(b, 'total_minor'), lines: lines(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId, supplier_invoice_id: supplierInvoiceId });
  }
  if (path.length === 2 && path[0] === 'bills') {
    const billId = uuid({ bill_id: path[1] }, 'bill_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const supplierInvoiceId = uuid(b, 'supplier_invoice_id');
    await db.recordSupplierInvoiceForBill(actor, {
      decisionId, supplierInvoiceId, billId, dueDate: dueDate(b), vatRateBp: rateBp(b), vatMinor: minor(b, 'vat_minor'),
      totalMinor: minor(b, 'total_minor'), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId, supplier_invoice_id: supplierInvoiceId });
  }
  if (path.length === 2 && path[1] === 'copies' && path[0] !== 'orders' && path[0] !== 'bills') {
    const supplierInvoiceId = uuid({ supplier_invoice_id: path[0] }, 'supplier_invoice_id');
    const b = await form(request, COPY_BODY_LIMIT);
    const copyId = uuid(b, 'copy_id');
    await db.addSupplierInvoiceCopy(actor, {
      copyId, supplierInvoiceId, contentType: text(b, 'content_type', 32), content: copyBytes(b, 'content_base64'),
    });
    return ok({ copy_id: copyId, supplier_invoice_id: supplierInvoiceId });
  }
  const kind = path.length === 2 && path[0] !== 'orders' && path[0] !== 'bills' ? DECISIONS[path[1]!] : undefined;
  if (kind !== undefined) {
    const supplierInvoiceId = uuid({ supplier_invoice_id: path[0] }, 'supplier_invoice_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.decideSupplierInvoice(actor, { decisionId, supplierInvoiceId, kind, reason: text(b, 'reason', 500) });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const supplierInvoices = endpoint(['GET', 'POST'], shaped(dispatch));

/**
 * The books' customers (0326; ADR-0327): the Spicy Meal ERP's customers who buy on credit, their
 * invoices, credit notes and money received. Reached through the books function:
 *
 *   GET   /books/customers?day                         erp.customers()
 *   GET   /books/customers/{id}/history                erp.customer_history()
 *   POST  /books/customers/{id}                        erp.set_customer()
 *   GET   /books/customer-invoices?customer            erp.customer_invoices()
 *   GET   /books/customer-invoices/{id}/lines          erp.customer_invoice_lines()
 *   GET   /books/customer-invoices/{id}/allocations    erp.customer_allocations()
 *   POST  /books/customer-invoices/{id}                erp.record_customer_invoice()
 *   POST  /books/customer-invoices/{id}/credits/{credit_id}  erp.record_customer_credit()
 *   POST  /books/customer-invoices/{id}/cancel         erp.cancel_customer_record()
 *   GET   /books/customer-receipts?customer            erp.customer_receipts()
 *   GET   /books/customer-receipts/{id}/allocations    erp.customer_allocations()
 *   POST  /books/customer-receipts/{id}                erp.record_customer_receipt()
 *   POST  /books/customer-receipts/{id}/cancel         erp.cancel_customer_record()
 *
 *   A CUSTOMER is stated whole: `name` text; `vat_number`, `cr_number` and `address` text or
 *   `null`; `credit_days` a JSON integer or `null`; `credit_limit_minor` whole halalas or `null`;
 *   `active` a JSON boolean; and `expected_decision_id`, `null` for a new one. No contact person,
 *   phone or email crosses: one sent is never passed on.
 *
 *   AN INVOICE'S LINES carry on only `description` and `quantity` as text, and `unit_price_minor`
 *   and `vat_rate_bp` as whole JSON numbers; anything else on a line is dropped. What a line
 *   comes to, and the VAT, is 0326's, never a client's. `due_date`, `branch_id`, `gl_account_id`,
 *   `einvoice_no` and `notes` are stated, `null` for the customer's credit days, no branch,
 *   catering sales and none. Money received states `allocations`, `[]` for the oldest first.
 *
 *   The day `customers` counts overdue on is stated, never the edge's today. A cancellation's
 *   reason is stated. The record and its step are the path; a credit note's own id is the path
 *   too. A retry is 409 already_recorded on 0326's key.
 */
import { type Deps, type Reply } from './http.ts';
import { day } from './branch-order-reports.ts';
import { form, Malformed, noSuchRoute, ok, text, UUID, uuid, type Source } from './fields.ts';
import type { CustomerAllocationInput, CustomerLineInput } from './books-db.ts';

const MAX_MINOR = 10_000_000_000_000;
/** 100 lines with their descriptions: 64 KiB. */
export const CUSTOMER_FORM_LIMIT = 64 * 1024;

function statedUuid(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : uuid(source, field);
}

function statedText(source: Source, field: string, max: number): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : text(source, field, max);
}

/** Whole halalas in a JSON number, nothing or more; with `stated`, `null` too, but never absent. */
function minor(source: Source, field: string, label = field): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > MAX_MINOR) throw new Malformed(label);
  return v;
}

function statedMinor(source: Source, field: string): number | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : minor(source, field);
}

function statedInteger(source: Source, field: string): number | null {
  if (!(field in source)) throw new Malformed(field);
  const v = source[field];
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(field);
  return v;
}

/** A calendar day or `null`, stated. */
function statedDay(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : day(source, field);
}

function flag(source: Source, field: string): boolean {
  const v = source[field];
  if (typeof v !== 'boolean') throw new Malformed(field);
  return v;
}

/** 1 to 100 lines, each carrying on only its own four fields. */
function lines(source: Source): CustomerLineInput[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 100) throw new Malformed('lines');
  return v.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Malformed(`lines[${i}]`);
    const l = raw as Source;
    const name = (f: string) => `lines[${i}].${f}`;
    if (typeof l['description'] !== 'string' || l['description'].length > 200) throw new Malformed(name('description'));
    if (typeof l['quantity'] !== 'string' || l['quantity'].length > 12) throw new Malformed(name('quantity'));
    return {
      description: l['description'],
      quantity: l['quantity'],
      unit_price_minor: minor(l, 'unit_price_minor', name('unit_price_minor')),
      vat_rate_bp: minor(l, 'vat_rate_bp', name('vat_rate_bp')),
    };
  });
}

/** 0 to 200 `{invoice_id, amount_minor}`, nothing else passed on. */
function allocations(source: Source): CustomerAllocationInput[] {
  const v = source['allocations'];
  if (!Array.isArray(v) || v.length > 200) throw new Malformed('allocations');
  return v.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Malformed(`allocations[${i}]`);
    const a = raw as Source;
    if (typeof a['invoice_id'] !== 'string' || !UUID.test(a['invoice_id'])) throw new Malformed(`allocations[${i}].invoice_id`);
    return { invoice_id: a['invoice_id'], amount_minor: minor(a, 'amount_minor', `allocations[${i}].amount_minor`) };
  });
}

/** The customer a list is of, or every customer when none is asked. */
function customerQuery(request: Request): string | null {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  return 'customer' in q ? uuid(q, 'customer') : null;
}

export async function customers(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length === 1) {
      const q = Object.fromEntries(new URL(request.url).searchParams);
      return ok({ customers: await deps.db.customers(actor, day(q, 'day')) });
    }
    if (path.length === 3 && path[2] === 'history') {
      return ok({ decisions: await deps.db.customerHistory(actor, uuid({ id: path[1] }, 'id')) });
    }
    return noSuchRoute;
  }
  if (path.length !== 2) return noSuchRoute;
  const customerId = uuid({ customer_id: path[1] }, 'customer_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  await deps.db.setCustomer(actor, {
    decisionId, customerId,
    name: text(b, 'name', 120),
    vatNumber: statedText(b, 'vat_number', 15),
    crNumber: statedText(b, 'cr_number', 30),
    address: statedText(b, 'address', 300),
    creditDays: statedInteger(b, 'credit_days'),
    creditLimitMinor: statedMinor(b, 'credit_limit_minor'),
    active: flag(b, 'active'),
    expectedDecisionId: statedUuid(b, 'expected_decision_id'),
  });
  return ok({ decision_id: decisionId });
}

export async function customerInvoices(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length === 1) return ok({ invoices: await deps.db.customerInvoices(actor, customerQuery(request)) });
    if (path.length === 3 && path[2] === 'lines') {
      return ok({ lines: await deps.db.customerInvoiceLines(actor, uuid({ id: path[1] }, 'id')) });
    }
    if (path.length === 3 && path[2] === 'allocations') {
      return ok({ allocations: await deps.db.customerAllocations(actor, { invoiceId: uuid({ id: path[1] }, 'id'), receiptId: null }) });
    }
    return noSuchRoute;
  }
  const isNew = path.length === 2;
  const isCredit = path.length === 4 && path[2] === 'credits';
  const isCancel = path.length === 3 && path[2] === 'cancel';
  if (!isNew && !isCredit && !isCancel) return noSuchRoute;
  const invoiceId = uuid({ invoice_id: path[1] }, 'invoice_id');
  if (isCancel) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.cancelCustomerRecord(actor, { decisionId, invoiceId, receiptId: null, reason: text(b, 'reason', 300) });
    return ok({ decision_id: decisionId });
  }
  const b = await form(request, CUSTOMER_FORM_LIMIT);
  if (isCredit) {
    const creditId = uuid({ credit_id: path[3] }, 'credit_id');
    const number = await deps.db.recordCustomerCredit(actor, {
      creditId, invoiceId,
      creditDate: day(b, 'credit_date'),
      einvoiceNo: statedText(b, 'einvoice_no', 60),
      reason: text(b, 'reason', 300),
      lines: lines(b),
    });
    return ok({ credit_id: creditId, number });
  }
  const number = await deps.db.recordCustomerInvoice(actor, {
    invoiceId,
    customerId: uuid(b, 'customer_id'),
    invoiceDate: day(b, 'invoice_date'),
    dueDate: statedDay(b, 'due_date'),
    branchId: statedUuid(b, 'branch_id'),
    glAccountId: statedUuid(b, 'gl_account_id'),
    einvoiceNo: statedText(b, 'einvoice_no', 60),
    notes: statedText(b, 'notes', 500),
    lines: lines(b),
  });
  return ok({ invoice_id: invoiceId, number });
}

export async function customerReceipts(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length === 1) return ok({ receipts: await deps.db.customerReceipts(actor, customerQuery(request)) });
    if (path.length === 3 && path[2] === 'allocations') {
      return ok({ allocations: await deps.db.customerAllocations(actor, { invoiceId: null, receiptId: uuid({ id: path[1] }, 'id') }) });
    }
    return noSuchRoute;
  }
  if (path.length !== 2 && !(path.length === 3 && path[2] === 'cancel')) return noSuchRoute;
  const receiptId = uuid({ receipt_id: path[1] }, 'receipt_id');
  if (path.length === 3) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.cancelCustomerRecord(actor, { decisionId, invoiceId: null, receiptId, reason: text(b, 'reason', 300) });
    return ok({ decision_id: decisionId });
  }
  const b = await form(request, CUSTOMER_FORM_LIMIT);
  const number = await deps.db.recordCustomerReceipt(actor, {
    receiptId,
    customerId: uuid(b, 'customer_id'),
    receiptDate: day(b, 'receipt_date'),
    amountMinor: minor(b, 'amount_minor'),
    glAccountId: uuid(b, 'gl_account_id'),
    reference: statedText(b, 'reference', 80),
    notes: statedText(b, 'notes', 300),
    allocations: allocations(b),
  });
  return ok({ receipt_id: receiptId, number });
}

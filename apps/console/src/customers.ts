/**
 * Customers who buy on credit (0326, ADR-0327), the Spicy Meal ERP's receivables: customers kept by
 * accounts, their invoices and credit notes, the money received, what is owed by how late it is,
 * and each customer's statement.
 *
 * THIS IS NOT A CONTROL. erp.record_customer_invoice() and its siblings check every bound, work out
 * each line and its VAT, and set money against the oldest invoices. This file reads riyals by
 * their digits into whole halalas, shows the figures 0326 will record, in BigInt, builds what is
 * sent, offers each step only to whom 0326 takes it from, and works the aging and the statement
 * out of the lists the edge answers.
 */
import type { CustomerInvoiceRow, CustomerReceiptRow, CustomerRow } from './api.ts';
import { riyalsInput } from './journals.ts';
import { latinDigits } from './format.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';

/** 0326's bounds, read by test/customers.test.ts from the migration. */
export const MAX_CUSTOMER_NAME = 120;
export const MAX_CUSTOMER_CR = 30;
export const MAX_CUSTOMER_ADDRESS = 300;
export const MAX_CREDIT_DAYS = 365;
export const MAX_INVOICE_LINES = 100;
export const MAX_LINE_DESCRIPTION = 200;
export const MAX_EINVOICE_NO = 60;
export const MAX_INVOICE_NOTES = 500;
export const MAX_RECEIPT_REFERENCE = 80;
export const MAX_RECEIPT_NOTES = 300;
export const MAX_CANCEL_REASON = 300;
/** 0326's quantity: up to seven digits and three decimals. */
export const QUANTITY = /^[0-9]{1,7}(\.[0-9]{1,3})?$/;
export const VAT_NUMBER = /^[0-9]{15}$/;
/** The VAT rate the form starts a line with: 15%, in basis points. */
export const STANDARD_VAT_BP = 1500;

const CUSTOMERS = 'finance.customers';

export interface CustomerRights {
  readonly reads: boolean;
  /** Accounts: customers, invoices, credit notes and money received. */
  readonly writes: boolean;
  /** The CFO: cancels an invoice, a credit note or a receipt. */
  readonly cancels: boolean;
}

/** Organisation-wide, as the books are: nothing is offered at a facility or in a preview. */
export function customerRights(facilityId: string | null, viewer: Viewer): CustomerRights {
  const state = stateOf(viewer, CUSTOMERS);
  const shown = facilityId === null && state !== 'hidden';
  const open = shown && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return {
    reads: shown && holds(viewer, CUSTOMERS, 'read'),
    writes: open && holds(viewer, CUSTOMERS, 'write'),
    cancels: open && holds(viewer, CUSTOMERS, 'approve'),
  };
}

export type CustomerProblem =
  | 'name' | 'vat' | 'cr' | 'address' | 'days' | 'limit' | 'customer' | 'day' | 'due' | 'lines' | 'description'
  | 'quantity' | 'price' | 'rate' | 'einvoice' | 'notes' | 'amount' | 'account' | 'reference' | 'reason' | 'allocation'
  | 'over_open' | 'over_receipt';

type Built<T> = { ok: true; body: T } | { ok: false; problem: CustomerProblem; line?: number };

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const optional = (v: string) => (v.trim() === '' ? null : v.trim());

/** A customer as the form holds it. */
export interface CustomerDraft {
  readonly name: string;
  readonly vatNumber: string;
  readonly crNumber: string;
  readonly address: string;
  readonly creditDays: string;
  readonly creditLimit: string;
  readonly active: boolean;
}

export interface CustomerBody {
  readonly decision_id: string;
  readonly name: string;
  readonly vat_number: string | null;
  readonly cr_number: string | null;
  readonly address: string | null;
  readonly credit_days: number | null;
  readonly credit_limit_minor: number | null;
  readonly active: boolean;
  readonly expected_decision_id: string | null;
}

/** A customer stated whole, against the decision read: null for a new one. */
export function customerBody(decisionId: string, d: CustomerDraft, expected: string | null): Built<CustomerBody> {
  const name = d.name.trim();
  if (name === '' || [...name].length > MAX_CUSTOMER_NAME) return { ok: false, problem: 'name' };
  const vat = latinDigits(d.vatNumber).replace(/\s/g, '');
  if (vat !== '' && !VAT_NUMBER.test(vat)) return { ok: false, problem: 'vat' };
  const cr = optional(d.crNumber);
  if (cr !== null && [...cr].length > MAX_CUSTOMER_CR) return { ok: false, problem: 'cr' };
  const address = optional(d.address);
  if (address !== null && [...address].length > MAX_CUSTOMER_ADDRESS) return { ok: false, problem: 'address' };
  const daysRaw = latinDigits(d.creditDays).trim();
  let days: number | null = null;
  if (daysRaw !== '') {
    if (!/^\d{1,3}$/.test(daysRaw) || Number(daysRaw) > MAX_CREDIT_DAYS) return { ok: false, problem: 'days' };
    days = Number(daysRaw);
  }
  let limit: number | null = null;
  if (d.creditLimit.trim() !== '') {
    const v = riyalsInput(d.creditLimit);
    if (v === null) return { ok: false, problem: 'limit' };
    limit = Number(v);
  }
  return {
    ok: true,
    body: {
      decision_id: decisionId, name, vat_number: vat === '' ? null : vat, cr_number: cr, address, credit_days: days,
      credit_limit_minor: limit, active: d.active, expected_decision_id: expected,
    },
  };
}

/** One line as the form holds it: the price in riyals as typed, the VAT rate in percent. */
export interface LineDraft {
  readonly description: string;
  readonly quantity: string;
  readonly price: string;
  readonly vatPercent: string;
}

export interface LineBody {
  readonly description: string;
  readonly quantity: string;
  readonly unit_price_minor: number;
  readonly vat_rate_bp: number;
}

/** A VAT rate typed in percent ("15", "5.5") as basis points, 0 to 100%; null when unreadable. */
export function vatRateInput(raw: string): number | null {
  const v = latinDigits(raw).trim();
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= 10000 ? bp : null;
}

/** Half up, as PostgreSQL's round() on a positive numeric: n / d in BigInt. */
function roundDiv(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

/** A quantity's thousandths, from 0326's own pattern. */
function thousandths(q: string): bigint {
  const [whole, frac = ''] = q.split('.');
  return BigInt(whole!) * 1000n + BigInt(frac.padEnd(3, '0'));
}

/** What a line comes to and its VAT, as 0326 records them: round(q × price), round(amount × rate / 10000). */
export function lineFigures(l: LineBody): { amount: bigint; vat: bigint } {
  const amount = roundDiv(thousandths(l.quantity) * BigInt(l.unit_price_minor), 1000n);
  return { amount, vat: roundDiv(amount * BigInt(l.vat_rate_bp), 10000n) };
}

/** The lines read, each named by its place when it cannot be. */
export function linesBody(drafts: readonly LineDraft[]): Built<LineBody[]> {
  const kept = drafts.filter((d) => d.description.trim() !== '' || d.quantity.trim() !== '' || d.price.trim() !== '');
  if (kept.length < 1 || kept.length > MAX_INVOICE_LINES) return { ok: false, problem: 'lines' };
  const out: LineBody[] = [];
  for (const [i, d] of kept.entries()) {
    const line = i + 1;
    const description = d.description.trim();
    if (description === '' || [...description].length > MAX_LINE_DESCRIPTION) return { ok: false, problem: 'description', line };
    const quantity = latinDigits(d.quantity).trim();
    if (!QUANTITY.test(quantity) || thousandths(quantity) === 0n) return { ok: false, problem: 'quantity', line };
    const price = riyalsInput(d.price);
    if (price === null || d.price.trim() === '') return { ok: false, problem: 'price', line };
    const rate = vatRateInput(d.vatPercent);
    if (rate === null) return { ok: false, problem: 'rate', line };
    out.push({ description, quantity, unit_price_minor: Number(price), vat_rate_bp: rate });
  }
  const totals = linesTotals(out);
  if (totals.subtotal <= 0n) return { ok: false, problem: 'price' };
  return { ok: true, body: out };
}

/** The subtotal, the VAT and the total of lines, in BigInt. */
export function linesTotals(lines: readonly LineBody[]): { subtotal: bigint; vat: bigint; total: bigint } {
  let subtotal = 0n;
  let vat = 0n;
  for (const l of lines) {
    const f = lineFigures(l);
    subtotal += f.amount;
    vat += f.vat;
  }
  return { subtotal, vat, total: subtotal + vat };
}

export interface InvoiceDraft {
  readonly customerId: string;
  readonly invoiceDate: string;
  readonly dueDate: string;
  readonly branchId: string;
  readonly glAccountId: string;
  readonly einvoiceNo: string;
  readonly notes: string;
  readonly lines: readonly LineDraft[];
}

export interface InvoiceBody {
  readonly customer_id: string;
  readonly invoice_date: string;
  readonly due_date: string | null;
  readonly branch_id: string | null;
  readonly gl_account_id: string | null;
  readonly einvoice_no: string | null;
  readonly notes: string | null;
  readonly lines: readonly LineBody[];
}

/** An invoice: every none stated as null, a due day left empty for the customer's credit days. */
export function invoiceBody(d: InvoiceDraft): Built<InvoiceBody> {
  if (d.customerId === '') return { ok: false, problem: 'customer' };
  if (!isDay(d.invoiceDate)) return { ok: false, problem: 'day' };
  if (d.dueDate !== '' && (!isDay(d.dueDate) || d.dueDate < d.invoiceDate)) return { ok: false, problem: 'due' };
  const ein = optional(d.einvoiceNo);
  if (ein !== null && [...ein].length > MAX_EINVOICE_NO) return { ok: false, problem: 'einvoice' };
  const notes = optional(d.notes);
  if (notes !== null && [...notes].length > MAX_INVOICE_NOTES) return { ok: false, problem: 'notes' };
  const lines = linesBody(d.lines);
  if (!lines.ok) return lines;
  return {
    ok: true,
    body: {
      customer_id: d.customerId, invoice_date: d.invoiceDate, due_date: d.dueDate === '' ? null : d.dueDate,
      branch_id: d.branchId === '' ? null : d.branchId, gl_account_id: d.glAccountId === '' ? null : d.glAccountId,
      einvoice_no: ein, notes, lines: lines.body,
    },
  };
}

export interface CreditBody {
  readonly credit_date: string;
  readonly einvoice_no: string | null;
  readonly reason: string;
  readonly lines: readonly LineBody[];
}

/** A credit note against an invoice: not dated before it, saying why, for no more than is owed. */
export function creditBody(invoice: CustomerInvoiceRow, day: string, einvoiceNo: string, reason: string,
                           lines: readonly LineDraft[]): Built<CreditBody> {
  if (!isDay(day) || day < invoice.invoice_date) return { ok: false, problem: 'day' };
  const why = reason.trim();
  if (why === '' || [...why].length > MAX_CANCEL_REASON) return { ok: false, problem: 'reason' };
  const ein = optional(einvoiceNo);
  if (ein !== null && [...ein].length > MAX_EINVOICE_NO) return { ok: false, problem: 'einvoice' };
  const built = linesBody(lines);
  if (!built.ok) return built;
  if (linesTotals(built.body).total > BigInt(invoice.open_minor)) return { ok: false, problem: 'over_open' };
  return { ok: true, body: { credit_date: day, einvoice_no: ein, reason: why, lines: built.body } };
}

export interface ReceiptDraft {
  readonly customerId: string;
  readonly receiptDate: string;
  readonly amount: string;
  readonly glAccountId: string;
  readonly reference: string;
  readonly notes: string;
  /** Riyals typed against each open invoice, by its id; '' for none. */
  readonly against: Readonly<Record<string, string>>;
}

export interface ReceiptBody {
  readonly customer_id: string;
  readonly receipt_date: string;
  readonly amount_minor: number;
  readonly gl_account_id: string;
  readonly reference: string | null;
  readonly notes: string | null;
  readonly allocations: readonly { readonly invoice_id: string; readonly amount_minor: number }[];
}

/** Money received: not ahead of today; what is set against each invoice is within what is owed and the sum. */
export function receiptBody(d: ReceiptDraft, open: readonly CustomerInvoiceRow[], today: string): Built<ReceiptBody> {
  if (d.customerId === '') return { ok: false, problem: 'customer' };
  if (!isDay(d.receiptDate) || d.receiptDate > today) return { ok: false, problem: 'day' };
  const amount = riyalsInput(d.amount);
  if (amount === null || amount <= 0n) return { ok: false, problem: 'amount' };
  if (d.glAccountId === '') return { ok: false, problem: 'account' };
  const reference = optional(d.reference);
  if (reference !== null && [...reference].length > MAX_RECEIPT_REFERENCE) return { ok: false, problem: 'reference' };
  const notes = optional(d.notes);
  if (notes !== null && [...notes].length > MAX_RECEIPT_NOTES) return { ok: false, problem: 'notes' };
  const allocations: { invoice_id: string; amount_minor: number }[] = [];
  let set = 0n;
  for (const inv of open) {
    const raw = d.against[inv.customer_invoice_id] ?? '';
    if (raw.trim() === '') continue;
    const v = riyalsInput(raw);
    if (v === null) return { ok: false, problem: 'allocation' };
    if (v === 0n) continue;
    if (v > BigInt(inv.open_minor)) return { ok: false, problem: 'over_open' };
    set += v;
    allocations.push({ invoice_id: inv.customer_invoice_id, amount_minor: Number(v) });
  }
  if (set > amount) return { ok: false, problem: 'over_receipt' };
  return {
    ok: true,
    body: {
      customer_id: d.customerId, receipt_date: d.receiptDate, amount_minor: Number(amount), gl_account_id: d.glAccountId,
      reference, notes, allocations,
    },
  };
}

/** What Start over reads: the customer list holds a decision; the invoice and receipt lists hold a record. */
export function customerHolds(seen: unknown, decisionId: string, customerId: string | null): boolean {
  const rows = seen as readonly CustomerRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId || (customerId !== null && r.customer_id === customerId));
}

export function invoiceHolds(seen: unknown, invoiceId: string, cancelled = false): boolean {
  const rows = seen as readonly CustomerInvoiceRow[] | null;
  return rows !== null && rows.some((r) => r.customer_invoice_id === invoiceId && (!cancelled || r.status === 'cancelled'));
}

export function receiptHolds(seen: unknown, receiptId: string, cancelled = false): boolean {
  const rows = seen as readonly CustomerReceiptRow[] | null;
  return rows !== null && rows.some((r) => r.customer_receipt_id === receiptId && (!cancelled || r.status === 'cancelled'));
}

/** What an invoice offers: a credit note and money received to accounts while owed; cancel to the CFO while nothing is set against it. */
export function invoiceActions(r: CustomerInvoiceRow, rights: CustomerRights, all: readonly CustomerInvoiceRow[]): ('credit' | 'cancel')[] {
  if (r.status !== 'issued') return [];
  const out: ('credit' | 'cancel')[] = [];
  if (rights.writes && r.kind === 'invoice' && r.open_minor > 0) out.push('credit');
  const credited = all.some((x) => x.credit_of === r.customer_invoice_id && x.status === 'issued');
  if (rights.cancels && r.received_minor === 0 && !credited) out.push('cancel');
  return out;
}

export const AGING_BUCKETS = ['current', 'd30', 'd60', 'd90', 'older'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface AgingRow {
  readonly customerId: string;
  readonly name: string;
  readonly buckets: Readonly<Record<AgingBucket, bigint>>;
  readonly total: bigint;
  readonly unapplied: bigint;
}

/** Whole days from one calendar day to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** His aging: what each customer owes on open invoices dated by the day, by how late it is on that day. */
export function bucketOf(dueDate: string, day: string): AgingBucket {
  const late = daysBetween(dueDate, day);
  return late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'older';
}

export function aging(invoices: readonly CustomerInvoiceRow[], receipts: readonly CustomerReceiptRow[], day: string): AgingRow[] {
  const rows = new Map<string, { name: string; buckets: Record<AgingBucket, bigint>; total: bigint; unapplied: bigint }>();
  for (const i of invoices) {
    if (i.kind !== 'invoice' || i.status !== 'issued' || i.open_minor <= 0 || i.invoice_date > day) continue;
    const r = rows.get(i.customer_id) ?? { name: i.customer_name, buckets: { current: 0n, d30: 0n, d60: 0n, d90: 0n, older: 0n }, total: 0n, unapplied: 0n };
    r.buckets[bucketOf(i.due_date, day)] += BigInt(i.open_minor);
    r.total += BigInt(i.open_minor);
    rows.set(i.customer_id, r);
  }
  for (const rc of receipts) {
    const r = rows.get(rc.customer_id);
    if (r !== undefined && rc.status === 'posted') r.unapplied += BigInt(rc.unapplied_minor);
  }
  return [...rows.entries()]
    .map(([customerId, r]) => ({ customerId, ...r }))
    .sort((a, b) => (a.total === b.total ? a.name.localeCompare(b.name) : a.total > b.total ? -1 : 1));
}

export interface StatementMove {
  readonly date: string;
  readonly ref: string;
  readonly kind: 'invoice' | 'credit' | 'receipt';
  readonly amount: bigint;
  readonly balance: bigint;
  readonly einvoiceNo: string | null;
  readonly reference: string | null;
}

/** His statement: a customer's standing invoices, credit notes and money received, from a day to a day, with the running balance. */
export function statement(customerId: string, invoices: readonly CustomerInvoiceRow[], receipts: readonly CustomerReceiptRow[],
                          from: string, to: string): { opening: bigint; closing: bigint; moves: StatementMove[] } {
  type Raw = Omit<StatementMove, 'balance'>;
  const raw: Raw[] = [];
  for (const i of invoices) {
    if (i.customer_id !== customerId || i.status !== 'issued') continue;
    raw.push({ date: i.invoice_date, ref: i.number, kind: i.kind, amount: i.kind === 'invoice' ? BigInt(i.total_minor) : -BigInt(i.total_minor),
               einvoiceNo: i.einvoice_no, reference: null });
  }
  for (const r of receipts) {
    if (r.customer_id !== customerId || r.status !== 'posted') continue;
    raw.push({ date: r.receipt_date, ref: r.number, kind: 'receipt', amount: -BigInt(r.amount_minor), einvoiceNo: null, reference: r.reference });
  }
  raw.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1));
  let opening = 0n;
  let balance = 0n;
  const moves: StatementMove[] = [];
  for (const m of raw) {
    if (from !== '' && m.date < from) {
      opening += m.amount;
      balance += m.amount;
      continue;
    }
    if (m.date > to) continue;
    balance += m.amount;
    moves.push({ ...m, balance });
  }
  return { opening, closing: balance, moves };
}

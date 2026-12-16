/**
 * The supplier invoice screens' logic (module 21, step 3), kept out of .tsx so
 * test/supplier-invoices.test.ts can read it.
 *
 * FINANCE IS ORGANISATION-WIDE (ADR-0060 F4). Every 0050 route asks its rights with no
 * facility, so nothing is read or offered while working at a facility: the page says to
 * choose the organisation, as till sales' does (till-sales.ts, tillSalesRights).
 *
 * MONEY IS NEVER A FLOAT (F1). A price, the VAT and the total are typed in riyals and read
 * into whole halalas by their digits (cash-purchases.ts, amountInput). What the invoice will
 * be checked against is worked out in BigInt as 0050 will: a line is round(quantity × price),
 * the VAT expected is round(subtotal × rate / 10000), half up (purchase-orders.ts).
 *
 * THE CHECK SHOWN HERE IS A COURTESY. 0050 runs the three-way check itself, under the
 * order's lock, and records matched or pending whatever this page said: two invoices typed
 * at once against one line see each other there, not here.
 *
 * NOBODY APPROVES WHAT THEY RECORDED (F5). Approve and reject are offered only on a pending
 * invoice someone else recorded, to one who holds approve; 0050 refuses the rest.
 *
 * Requirements: FIN-009 · PRC-007 · PRC-004 · PRG-014
 */
import type {
  DecideSupplierInvoiceInput, InvoiceOrder, RecordSupplierInvoiceInput, SupplierInvoice, SupplierInvoiceLineInput,
} from './api.ts';
import { amountInput } from './cash-purchases.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';
import { compareQuantity, lineAmount } from './purchase-orders.ts';
import { quantityInput } from './stock.ts';

/** The capability (0050): read, write, approve. */
export const SUPPLIER_INVOICES = 'finance.supplier_invoices';

/** 0050's states, in its order. */
export const INVOICE_STATES = ['matched', 'pending', 'approved', 'rejected', 'voided'] as const;
export type InvoiceState = (typeof INVOICE_STATES)[number];

/** 0050's decision paths: the decision is the path, never a body's kind. */
export const INVOICE_DECISIONS = ['approve', 'reject', 'void'] as const;
export type InvoiceDecision = (typeof INVOICE_DECISIONS)[number];

/** 0050's line limit (supplier_invoice_lines_are_stated). */
export const MAX_INVOICE_LINES = 200;

/** 0050's number (supplier_invoice_number_is_canonical). */
export const MAX_NUMBER = 64;

/** A reason, as every decision log's. */
export const MAX_REASON = 500;

/** The list's page (0050 answers 1 to 500). */
export const INVOICE_PAGE = 100;

// --- rights --------------------------------------------------------------------

export interface SupplierInvoiceRights {
  /** Holds read (the menu shows the entry), wherever the person works. */
  readonly holds: boolean;
  /** Reads invoices: organisation-wide only, as 0050 asks. */
  readonly sees: boolean;
  /** Records and voids: write, where the capability admits new work. */
  readonly records: boolean;
  /** Approves and rejects a pending invoice someone else recorded: approve, where it admits new work. */
  readonly approves: boolean;
}

export const NO_SUPPLIER_INVOICE_RIGHTS: SupplierInvoiceRights = { holds: false, sees: false, records: false, approves: false };

function admits(viewer: Viewer, action: 'write' | 'approve'): boolean {
  const state = stateOf(viewer, SUPPLIER_INVOICES);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, SUPPLIER_INVOICES, action);
}

/** What the person may do, by the menu entry's own checks, and only organisation-wide. */
export function supplierInvoiceRights(facilityId: string | null, viewer: Viewer, entry: NavItem,
                                      visible: (i: NavItem, v: Viewer) => boolean): SupplierInvoiceRights {
  const sees = visible(entry, viewer);
  const here = sees && facilityId === null;
  return { holds: sees, sees: here, records: here && admits(viewer, 'write'), approves: here && admits(viewer, 'approve') };
}

/** What is offered on one invoice: approve and reject only on a pending one someone else recorded; void until it is finished. */
export function invoiceActions(invoice: Pick<SupplierInvoice, 'state' | 'recorded_by'>, personId: string,
                               rights: SupplierInvoiceRights): readonly InvoiceDecision[] {
  const out: InvoiceDecision[] = [];
  if (invoice.state === 'pending' && rights.approves && invoice.recorded_by !== personId) out.push('approve', 'reject');
  if ((invoice.state === 'matched' || invoice.state === 'pending' || invoice.state === 'approved') && rights.records) out.push('void');
  return out;
}

// --- the lines -------------------------------------------------------------------

/** One order line as the form holds it: what was typed against it. A line left empty is not billed. */
export interface DraftInvoiceLine {
  readonly lineNo: number;
  readonly quantity: string;
  /** In riyals, as typed. */
  readonly price: string;
}

export type InvoiceLineProblem =
  | { readonly kind: 'no_lines' }
  | { readonly kind: 'quantity'; readonly line: number }
  | { readonly kind: 'price'; readonly line: number };

/**
 * The lines an invoice sends: each order line with a quantity typed, as decimal text above
 * nothing, and its price per pack in whole halalas. A line with neither is left out; a line
 * with only one is a problem, named by the order's line number.
 */
export function invoiceLines(drafts: readonly DraftInvoiceLine[]):
  { ok: true; value: SupplierInvoiceLineInput[]; subtotal: bigint } | { ok: false; problem: InvoiceLineProblem } {
  const lines: SupplierInvoiceLineInput[] = [];
  let subtotal = 0n;
  for (const d of drafts) {
    if (d.quantity.trim() === '' && d.price.trim() === '') continue;
    const q = quantityInput(d.quantity, false);
    if (!q.ok) return { ok: false, problem: { kind: 'quantity', line: d.lineNo } };
    const p = amountInput(d.price);
    if (!p.ok) return { ok: false, problem: { kind: 'price', line: d.lineNo } };
    subtotal += lineAmount(q.value, p.value);
    lines.push({ line_no: d.lineNo, quantity: q.value, price_minor: p.value });
  }
  if (lines.length === 0 || lines.length > MAX_INVOICE_LINES) return { ok: false, problem: { kind: 'no_lines' } };
  return { ok: true, value: lines, subtotal };
}

/** The VAT 0050 expects: round(subtotal × rate / 10000), half up, in BigInt. */
export function expectedVat(subtotal: bigint, vatRateBp: number): bigint {
  const n = subtotal * BigInt(vatRateBp);
  const q = n / 10_000n;
  return (n % 10_000n) * 2n >= 10_000n ? q + 1n : q;
}

/** What is still to bill on an order line: received less what standing invoices bill, as decimal text compared, never floats. */
export function quantityDiffers(billed: string, received: string, invoiced: string): boolean {
  // received − invoiced, in millionths, against billed.
  const toMicro = (q: string) => {
    const [w, f = ''] = q.split('.');
    return BigInt(w!) * 1_000_000n + BigInt(f.padEnd(6, '0').slice(0, 6) || '0');
  };
  return toMicro(billed) > toMicro(received) - toMicro(invoiced);
}

export interface InvoicePreview {
  readonly lines: ReadonlyArray<{ readonly lineNo: number; readonly priceDiffers: boolean; readonly quantityDiffers: boolean }>;
  readonly subtotal: bigint;
  readonly expectedVat: bigint;
  readonly vatDiffers: boolean;
  readonly totalDiffers: boolean;
  /** Whether 0050 would record it pending, as the order read now stands. */
  readonly differs: boolean;
}

/** The three-way check as 0050 will run it, against the order as last read: a courtesy, never the decision. */
export function previewInvoice(order: Pick<InvoiceOrder, 'lines' | 'vat_rate_bp'>, lines: readonly SupplierInvoiceLineInput[],
                               subtotal: bigint, vatMinor: number, totalMinor: number): InvoicePreview {
  const byNo = new Map(order.lines.map((l) => [l.line_no, l]));
  const checked = lines.map((l) => {
    const o = byNo.get(l.line_no);
    return {
      lineNo: l.line_no,
      priceDiffers: o === undefined || o.price_minor !== l.price_minor,
      quantityDiffers: o === undefined || quantityDiffers(l.quantity, o.received, o.invoiced),
    };
  });
  const vat = expectedVat(subtotal, order.vat_rate_bp);
  const vatDiffers = BigInt(vatMinor) !== vat;
  const totalDiffers = BigInt(totalMinor) !== subtotal + BigInt(vatMinor);
  return {
    lines: checked, subtotal, expectedVat: vat, vatDiffers, totalDiffers,
    differs: vatDiffers || totalDiffers || checked.some((c) => c.priceDiffers || c.quantityDiffers),
  };
}

/** The order lines still worth offering: something received that standing invoices do not yet bill. */
export function openLines<L extends { received: string; invoiced: string }>(lines: readonly L[]): L[] {
  return lines.filter((l) => compareQuantity(l.received, l.invoiced) > 0);
}

// --- bodies ---------------------------------------------------------------------

/** An invoice: its ids minted when the form opened. No facility: 0050 takes the order's. A due day left empty asks for the supplier's terms. */
export function recordInvoiceBody(ids: { decision_id: string; supplier_invoice_id: string }, f: {
  purchaseOrderId: string; number: string; invoiceDate: string; dueDate: string;
  vatMinor: number; totalMinor: number; lines: readonly SupplierInvoiceLineInput[]; reason: string;
}): RecordSupplierInvoiceInput {
  return {
    decision_id: ids.decision_id,
    supplier_invoice_id: ids.supplier_invoice_id,
    purchase_order_id: f.purchaseOrderId,
    number: f.number.trim(),
    invoice_date: f.invoiceDate,
    // Stated, null included: the edge refuses an invoice that leaves it out (ADR-0060's step 2 addendum).
    due_date: f.dueDate.trim() === '' ? null : f.dueDate.trim(),
    vat_minor: f.vatMinor,
    total_minor: f.totalMinor,
    lines: f.lines,
    reason: f.reason.trim(),
  };
}

/** A decision's body: the invoice and the decision are the path, never here. */
export function decideInvoiceBody(ids: { decision_id: string }, f: { reason: string }): DecideSupplierInvoiceInput {
  return { decision_id: ids.decision_id, reason: f.reason.trim() };
}

/** Whether an invoice read after a lost answer holds the decision in doubt. */
export function invoiceHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as SupplierInvoice | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

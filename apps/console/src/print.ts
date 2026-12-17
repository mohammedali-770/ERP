/**
 * Printed documents (Phase 3's print residual): a purchase order, a goods received note
 * for one of its receipts, a branch order, and the delivery note that travels with a
 * branch order's goods. Kept out of .tsx so test/print.test.ts can read it; the one
 * component that lays a document out is screens/Print.tsx.
 *
 * A DOCUMENT IS BUILT FROM THE RECORD AS READ, NOTHING MORE. Every figure is the one the
 * order's page shows, formatted by the same functions (formatMinor, formatQuantity,
 * formatRiyadh), so the paper and the screen never disagree. Nothing is summed here: a
 * total is the order's own, as 0023 and 0026 recorded it.
 *
 * PAPER OUTLIVES THE SCREEN, so a document says what it is not. A purchase order or a
 * branch order that is waiting, rejected or cancelled is stamped as not an order; a
 * reversed receipt is stamped as reversed. A delivery note exists only once goods have
 * left (sent or received), and states every line sent; until the branch receives, its
 * received, short and damaged columns are left blank to be written by hand at the door.
 *
 * A document names the person who printed it nowhere, and nobody else by id: signatures
 * are blank lines, signed by hand (SUP-007 keeps names off what is not theirs to show).
 *
 * A BRANCH STATEMENT (Wave 2, gap 42) is the one document that adds up: it is module 12's
 * items report for one branch and period on paper, and its total is the report's own, the
 * BigInt sum of the rows the page shows (totalMinor), never a float. Lines with no price are
 * said, as the page says them.
 *
 * Arabic is written right to left by the page's own direction (App.tsx sets it on <html>);
 * a code, a number or an amount is marked left to right so a bidi run never reorders it.
 * The title is given in both languages, as the warehouse's printed forms were.
 *
 * Requirements: PRC-001 · PRC-006 · PRG-014
 */
import type {
  PickingLine,
  BranchOrder, BranchOrderSummaryRow, BranchReceipt, PurchaseOrder, ReceiptRow, ViewerFacility, ViewerUnit,
} from './api.ts';
import { currencyOf, formatTotal, lastDay, totalMinor, type Period } from './branch-order-reports.ts';
import { formatFactor } from './format.ts';
import { label, localName, t, type Key, type Lang } from './i18n.ts';
import { unitName } from './items.ts';
import { formatVat } from './purchase-orders.ts';
import { formatQuantity } from './stock.ts';
import { formatMinor, formatRiyadh } from './transfer-prices.ts';

/** One run of text; `ltr` marks a code, a number or an amount, isolated left to right. */
export interface Run {
  readonly text: string;
  readonly ltr?: boolean;
}
export type Cell = readonly Run[];

export const PRINT_KINDS = ['purchase_order', 'goods_received', 'branch_order', 'delivery_note', 'branch_statement', 'picking_sheet', 'staff_schedule'] as const;
export type PrintKind = (typeof PRINT_KINDS)[number];

export interface PrintDoc {
  readonly kind: PrintKind;
  /** The title in the reader's language, and in the other one beneath it. */
  readonly title: string;
  readonly titleOther: string;
  readonly number: string;
  /** Said across the document when it is not what its title says: not an order, reversed. */
  readonly stamp: string | null;
  readonly facts: readonly { readonly label: string; readonly value: Cell }[];
  readonly columns: readonly { readonly label: string; readonly numeric: boolean }[];
  readonly rows: readonly (readonly Cell[])[];
  readonly totals: readonly { readonly label: string; readonly value: string; readonly strong: boolean }[];
  readonly notes: readonly string[];
  readonly signatures: readonly string[];
  /** When it was printed, so two copies can be told apart. */
  readonly printedAt: string;
}

export interface PrintContext {
  readonly lang: Lang;
  readonly units: readonly ViewerUnit[];
  /** ISO moment of printing: passed in, so a test is not at the clock's mercy. */
  readonly now: string;
}

const other = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');
const plain = (text: string): Run => ({ text });
const ltr = (text: string): Run => ({ text, ltr: true });
const codeAndName = (code: string, name: string): Cell => (name === '' ? [ltr(code)] : [ltr(code), plain(` — ${name}`)]);

function titles(lang: Lang, key: Key): { title: string; titleOther: string } {
  return { title: t(lang, key), titleOther: t(other(lang), key) };
}

function itemCell(lang: Lang, l: { code: string; name_en: string; name_ar: string }): Cell {
  return codeAndName(l.code, localName(lang, l));
}

function packCell(c: PrintContext, l: { unit_key: string; factor: string; base_unit_key: string }): Cell {
  const unit = (key: string) => unitName(c.lang, c.units, key);
  return [plain(`${unit(l.unit_key)} (`), ltr(formatFactor(l.factor)), plain(` ${unit(l.base_unit_key)})`)];
}

const qty = (q: string): Cell => [ltr(formatQuantity(q))];
const blank: Cell = [];

/** The stamp an order carries on paper when it is not, or is no longer, an order to act on. */
export function orderStamp(lang: Lang, state: string): string | null {
  switch (state) {
    case 'pending': return t(lang, 'print_stamp_pending');
    case 'rejected': return t(lang, 'print_stamp_rejected');
    case 'cancelled': return t(lang, 'print_stamp_cancelled');
    default: return null;
  }
}

/** A purchase order as the supplier receives it: what is ordered, at what price, with VAT. */
export function purchaseOrderDoc(c: PrintContext, order: PurchaseOrder, facility: ViewerFacility): PrintDoc {
  const { lang } = c;
  const money = (minor: number) => formatMinor(lang, minor, order.currency);
  return {
    kind: 'purchase_order',
    ...titles(lang, 'print_purchase_order'),
    number: order.number,
    stamp: orderStamp(lang, order.state),
    facts: [
      { label: t(lang, 'print_buyer'), value: codeAndName(facility.code, localName(lang, facility)) },
      { label: t(lang, 'supplier'), value: codeAndName(order.supplier_code, localName(lang, { name_en: order.supplier_name_en, name_ar: order.supplier_name_ar })) },
      { label: t(lang, 'business_date'), value: [ltr(order.business_date)] },
      { label: t(lang, 'print_state'), value: [plain(label(lang, `po_state_${order.state}`))] },
    ],
    columns: [
      { label: '#', numeric: true },
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'po_ordered'), numeric: true },
      { label: t(lang, 'po_price_per_pack'), numeric: true },
      { label: t(lang, 'po_amount'), numeric: true },
    ],
    rows: order.lines.map((l) => [
      [ltr(String(l.line_no))], itemCell(lang, l), packCell(c, l), qty(l.quantity),
      [ltr(money(l.price_minor))], [ltr(money(l.amount_minor))],
    ]),
    totals: [
      { label: t(lang, 'po_subtotal'), value: money(order.subtotal_minor), strong: false },
      { label: `${t(lang, 'po_vat')} (${formatVat(order.vat_rate_bp)}%)`, value: money(order.vat_minor), strong: false },
      { label: t(lang, 'po_total'), value: money(order.total_minor), strong: true },
    ],
    notes: [],
    signatures: [t(lang, 'print_sign_prepared'), t(lang, 'print_sign_approved'), t(lang, 'print_sign_supplier')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

/** One receipt against a purchase order: what arrived, by line, with the supplier's note. */
export function goodsReceivedDoc(c: PrintContext, order: PurchaseOrder, receipt: ReceiptRow, facility: ViewerFacility): PrintDoc {
  const { lang } = c;
  const lineOf = new Map(order.lines.map((l) => [l.line_no, l]));
  return {
    kind: 'goods_received',
    ...titles(lang, 'print_goods_received'),
    number: order.number,
    stamp: receipt.reversed_by_decision_id === null ? null : t(lang, 'print_stamp_reversed'),
    facts: [
      { label: t(lang, 'print_received_at'), value: codeAndName(facility.code, localName(lang, facility)) },
      { label: t(lang, 'supplier'), value: codeAndName(order.supplier_code, localName(lang, { name_en: order.supplier_name_en, name_ar: order.supplier_name_ar })) },
      { label: t(lang, 'po_received_at'), value: [plain(formatRiyadh(lang, receipt.occurred_at))] },
      { label: t(lang, 'business_date'), value: [ltr(receipt.business_date)] },
      { label: t(lang, 'po_delivery_note'), value: receipt.delivery_note === null ? [plain('—')] : [plain(receipt.delivery_note)] },
    ],
    columns: [
      { label: '#', numeric: true },
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'po_ordered'), numeric: true },
      { label: t(lang, 'print_received_now'), numeric: true },
    ],
    rows: receipt.lines.map((x) => {
      const l = lineOf.get(x.order_line_no);
      return [
        [ltr(String(x.order_line_no))],
        l === undefined ? blank : itemCell(lang, l),
        l === undefined ? blank : packCell(c, l),
        l === undefined ? blank : qty(l.quantity),
        qty(x.quantity),
      ];
    }),
    totals: [],
    notes: [],
    signatures: [t(lang, 'print_sign_received'), t(lang, 'print_sign_driver')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

const branchOf = (lang: Lang, o: BranchOrder) => codeAndName(o.branch_code, localName(lang, { name_en: o.branch_name_en, name_ar: o.branch_name_ar }));
const supplierOf = (lang: Lang, o: BranchOrder) => codeAndName(o.supplier_code, localName(lang, { name_en: o.supplier_name_en, name_ar: o.supplier_name_ar }));

/** A branch order as placed: for the supplier preparing it, priced at the moment it was placed. */
export function branchOrderDoc(c: PrintContext, order: BranchOrder): PrintDoc {
  const { lang } = c;
  const money = (minor: number) => formatMinor(lang, minor, order.currency);
  return {
    kind: 'branch_order',
    ...titles(lang, 'print_branch_order'),
    number: order.number,
    stamp: orderStamp(lang, order.state),
    facts: [
      { label: t(lang, 'bo_branch'), value: branchOf(lang, order) },
      { label: t(lang, 'bo_supplier'), value: supplierOf(lang, order) },
      { label: t(lang, 'business_date'), value: [ltr(order.business_date)] },
      { label: t(lang, 'bo_for_date'), value: [ltr(order.for_date)] },
      { label: t(lang, 'print_state'), value: [plain(label(lang, `bo_state_${order.state}`))] },
    ],
    columns: [
      { label: '#', numeric: true },
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'quantity'), numeric: true },
      { label: t(lang, 'bo_price'), numeric: true },
      { label: t(lang, 'bo_amount'), numeric: true },
    ],
    rows: order.lines.map((l) => [
      [ltr(String(l.line_no))], itemCell(lang, l), packCell(c, l), qty(l.quantity),
      [ltr(money(l.price_minor))], [ltr(money(l.amount_minor))],
    ]),
    totals: [{ label: t(lang, 'bo_total'), value: money(order.total_minor), strong: true }],
    notes: [t(lang, 'bo_priced_when_placed')],
    signatures: [t(lang, 'print_sign_prepared'), t(lang, 'print_sign_approved')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

/** Whether a branch order has a delivery note: only once its goods have left, and while they stand sent. */
export function hasDeliveryNote(order: Pick<BranchOrder, 'state'>): boolean {
  return order.state === 'dispatched' || order.state === 'received';
}

/** The moment the standing dispatch was made: the newest dispatch on the order's log. */
export function dispatchedAt(order: Pick<BranchOrder, 'decisions'>): string | null {
  const d = [...order.decisions].reverse().find((x) => x.kind === 'order_dispatched');
  return d === undefined ? null : d.decided_at;
}

/**
 * The note that travels with the goods: every line sent, without prices, which the driver
 * has no need of. Received, short and damaged are the standing receipt's once there is
 * one, and blank until then, for the branch to write at the door.
 */
export function deliveryNoteDoc(c: PrintContext, order: BranchOrder, receipt: BranchReceipt | null): PrintDoc | null {
  if (!hasDeliveryNote(order)) return null;
  const { lang } = c;
  const got = new Map((receipt?.lines ?? []).map((x) => [x.line_no, x]));
  const sent = dispatchedAt(order);
  return {
    kind: 'delivery_note',
    ...titles(lang, 'print_delivery_note'),
    number: order.number,
    stamp: null,
    facts: [
      { label: t(lang, 'print_from'), value: supplierOf(lang, order) },
      { label: t(lang, 'print_to'), value: branchOf(lang, order) },
      { label: t(lang, 'bo_for_date'), value: [ltr(order.for_date)] },
      { label: t(lang, 'print_sent_at'), value: [plain(sent === null ? '—' : formatRiyadh(lang, sent))] },
      ...(receipt === null ? [] : [{ label: t(lang, 'print_received_on'), value: [plain(formatRiyadh(lang, receipt.decided_at))] }]),
    ],
    columns: [
      { label: '#', numeric: true },
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'print_sent'), numeric: true },
      { label: t(lang, 'print_received'), numeric: true },
      { label: t(lang, 'print_short'), numeric: true },
      { label: t(lang, 'print_damaged'), numeric: true },
    ],
    rows: order.lines.map((l) => {
      const r = got.get(l.line_no);
      return [
        [ltr(String(l.line_no))], itemCell(lang, l), packCell(c, l), qty(l.quantity),
        r === undefined ? blank : qty(r.received_quantity),
        r === undefined ? blank : qty(r.short_quantity),
        r === undefined ? blank : qty(r.damaged_quantity),
      ];
    }),
    totals: [],
    notes: receipt === null ? [t(lang, 'print_delivery_hint')] : (receipt.note === null ? [] : [receipt.note]),
    signatures: [t(lang, 'print_sign_sent'), t(lang, 'print_sign_driver'), t(lang, 'print_sign_received')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

/**
 * One branch's statement for a period: what it received usable from each supplier, by item and
 * pack, valued at each line's own price, as module 12's items report shows it (ADR-0035 R2).
 * `rows` are that report's rows for the one branch; `supplierSide` is where it was read from,
 * or null organisation-wide.
 */
export function branchStatementDoc(c: PrintContext, branch: { code: string; name: string }, period: Period,
  rows: readonly BranchOrderSummaryRow[], supplierSide: ViewerFacility | null, unpricedLines: number): PrintDoc {
  const { lang } = c;
  const currency = currencyOf(rows);
  const unit = (key: string) => unitName(lang, c.units, key);
  const supplierName = (r: BranchOrderSummaryRow) => localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
  const itemName = (r: BranchOrderSummaryRow) => localName(lang, { name_en: r.item_name_en, name_ar: r.item_name_ar });
  return {
    kind: 'branch_statement',
    ...titles(lang, 'print_branch_statement'),
    number: `${branch.code}-${period.from}`,
    stamp: null,
    facts: [
      { label: t(lang, 'print_branch'), value: codeAndName(branch.code, branch.name) },
      { label: t(lang, 'print_period'), value: [ltr(period.from), plain(' – '), ltr(lastDay(period))] },
      ...(supplierSide === null ? [] : [{ label: t(lang, 'supplier'), value: codeAndName(supplierSide.code, localName(lang, supplierSide)) }]),
    ],
    columns: [
      { label: t(lang, 'supplier'), numeric: false },
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'print_orders'), numeric: true },
      { label: t(lang, 'po_received'), numeric: true },
      { label: t(lang, 'po_amount'), numeric: true },
    ],
    rows: rows.map((r) => [
      codeAndName(r.supplier_code, supplierName(r)),
      codeAndName(r.item_code, itemName(r)),
      [plain(`${unit(r.unit_key)} (`), ltr(formatFactor(r.factor)), plain(` ${unit(r.base_unit_key)})`)],
      [ltr(String(r.order_count))],
      qty(r.received_quantity),
      [ltr(formatMinor(lang, r.value_minor, r.currency))],
    ]),
    totals: [{ label: t(lang, 'po_total'), value: formatTotal(lang, totalMinor(rows), currency), strong: true }],
    notes: [t(lang, 'print_statement_note'), ...(unpricedLines > 0 ? [t(lang, 'bor_unpriced_warning', { n: unpricedLines })] : [])],
    signatures: [t(lang, 'print_sign_prepared'), t(lang, 'print_sign_branch')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

/**
 * A driver's picking sheet (ADR-0090): every pack their day's orders hold, totalled as 0080's
 * erp.picking_sheet() answers it, quantities as text. `from` is where it was read from, or null
 * organisation-wide.
 */
export function pickingSheetDoc(c: PrintContext, driver: { employee_number: string; name: string }, runDate: string,
  rows: readonly PickingLine[], from: ViewerFacility | null): PrintDoc {
  const { lang } = c;
  return {
    kind: 'picking_sheet',
    ...titles(lang, 'print_picking_sheet'),
    number: `${driver.employee_number}-${runDate}`,
    stamp: null,
    facts: [
      { label: t(lang, 'print_driver'), value: codeAndName(driver.employee_number, driver.name) },
      { label: t(lang, 'print_run_date'), value: [ltr(runDate)] },
      ...(from === null ? [] : [{ label: t(lang, 'supplier'), value: codeAndName(from.code, localName(lang, from)) }]),
    ],
    columns: [
      { label: t(lang, 'item_code'), numeric: false },
      { label: t(lang, 'pack'), numeric: false },
      { label: t(lang, 'quantity'), numeric: true },
      { label: t(lang, 'print_orders'), numeric: true },
    ],
    rows: rows.map((r) => [
      codeAndName(r.item_code, localName(lang, { name_en: r.item_name_en, name_ar: r.item_name_ar })),
      [plain(unitName(lang, c.units, r.unit_key))],
      qty(r.quantity),
      [ltr(r.orders)],
    ]),
    totals: [],
    notes: [t(lang, 'print_picking_note')],
    signatures: [t(lang, 'print_sign_prepared'), t(lang, 'print_sign_driver')],
    printedAt: formatRiyadh(lang, c.now),
  };
}

/** The file name a browser suggests when the document is saved as a PDF: the document's title. */
export function printTitle(doc: Pick<PrintDoc, 'kind' | 'number'>): string {
  return `${doc.kind.replace(/_/g, '-')}-${doc.number}`.replace(/[^A-Za-z0-9._-]/g, '_');
}

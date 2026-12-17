/**
 * What the purchase-orders function asks the database: 0023's nine runtime routes, one
 * method each.
 *
 * As ./stock-alerts-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./purchase-orders.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a
 * parameter: the driver passes the database's now().
 *
 * TWO KINDS OF NUMBER, kept apart:
 *
 *   A QUANTITY IS DECIMAL TEXT, both ways, as stock's are: "12.5", never the number 12.5.
 *
 *   AN AMOUNT IS A WHOLE NUMBER OF HALALAS, both ways, as transfer prices' are: 12500,
 *   never "125.00". The driver turns the routes' bigint amounts into numbers through
 *   ./transfer-prices-db.ts's withMinor(), which refuses anything not a safe integer; 0023
 *   caps every amount far below 2^53. A VAT rate is whole basis points: 1500 is 15%.
 *
 * ONE ORDER'S NESTED RECORDS come as 0023's jsonb builds them, not as the list's columns:
 * inside erp.get_purchase_order()'s `lines`, `decisions` and `receipts`, a `seq` is a JSON
 * number and a moment is PostgreSQL's text (`…10:36:37.565678+00:00`), while the order's
 * own `raised_at` is the driver's (`…05:30:00.000Z`). Both moments parse to the same
 * instant. Nothing pages by a nested seq; anything that does should ask 0023 for text,
 * as the list's is (found in review).
 */

/** One line of a new order, as erp.raise_purchase_order() reads it (0023). */
export interface PurchaseOrderLine {
  readonly item_unit_id: string;
  /** Decimal text, in packs. That it is above nothing and exact is 0023's rule. */
  readonly quantity: string;
  /** Whole halalas per pack, before VAT. Its range is 0023's rule. */
  readonly price_minor: number;
}

/** One line of a receipt: the order's line, by number, and how much of it arrived. */
export interface ReceiptLine {
  readonly line_no: number;
  /** Decimal text, in the order line's own pack. */
  readonly quantity: string;
  /** 'YYYY-MM-DD', the expiry on the label: stated if and only if the item has a lot rule (0029). */
  readonly expiry_date?: string;
  /** The supplier's batch number from the label, as typed (0110, ADR-0037 answer C): optional on any line. */
  readonly supplier_lot?: string;
}

/** One order at a facility, as erp.purchase_orders() lists it. */
export interface PurchaseOrderRow {
  readonly purchase_order_id: string;
  /** Decimal text of the raise's seq (int8): what the list pages by. */
  readonly seq: string;
  readonly number: string;
  readonly business_date: string;
  readonly state: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'closed';
  /** How much has arrived: none, part, or every line in full. */
  readonly progress: 'none' | 'partial' | 'full';
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly vat_rate_bp: number;
  readonly subtotal_minor: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly line_count: number;
  readonly raised_by: string;
  readonly raised_at: string;
  /** The stamp of the decision in force. */
  readonly as_of_decision_id: string;
}

export interface PurchaseOrderQuery {
  /** Where the list is asked; left out, 0023 refuses it rather than mix every facility's. */
  readonly facilityId: string | null;
  /** One state, or null for every one. Which words are states is 0023's rule. */
  readonly state: string | null;
  /** Decimal text of a seq: the page ends before it. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface PurchaseLimitQuery {
  readonly facilityId: string | null;
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface RaisePurchaseOrder {
  readonly decisionId: string;
  /** The order's own id, minted by the console with the decision's (I-1). */
  readonly purchaseOrderId: string;
  readonly facilityId: string;
  readonly supplierId: string;
  readonly vatRateBp: number;
  readonly lines: readonly PurchaseOrderLine[];
  readonly reason: string;
}

/** What a decision about an order puts in force; the path names it. */
export type OrderDecisionKind = 'order_approved' | 'order_rejected' | 'order_cancelled' | 'order_closed';

export interface DecidePurchaseOrder {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly purchaseOrderId: string;
  readonly kind: OrderDecisionKind;
  readonly reason: string;
}

export interface ReceivePurchaseOrder {
  /** A stock decision's id: a receipt is a stock movement (ADR-0032 §5). */
  readonly decisionId: string;
  readonly facilityId: string;
  readonly purchaseOrderId: string;
  /** When the goods arrived, with its offset, or null for now. */
  readonly receivedAt: string | null;
  readonly lines: readonly ReceiptLine[];
  readonly deliveryNote: string | null;
}

export interface ReversePurchaseReceipt {
  readonly decisionId: string;
  readonly facilityId: string;
  /** The receipt's own decision id. */
  readonly receiptDecisionId: string;
  readonly reason: string;
  /** D1: why stock may go below zero, where the goods have since been used; or null. */
  readonly overrideReason: string | null;
}

export interface SetPurchaseLimit {
  readonly decisionId: string;
  readonly facilityId: string;
  /** Whole halalas, before VAT. More than nothing is 0023's rule. */
  readonly limitMinor: number;
  readonly currency: string;
  /** The stamp of the decision in force, a clearing included, or null when the facility never had a limit. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

export interface ClearPurchaseLimit {
  readonly decisionId: string;
  readonly facilityId: string;
  /** There is a limit to clear, so there is always a stamp. */
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** One item's suggested purchase at a warehouse or factory, as 0041's erp.purchase_suggestions() answers it (ADR-0051 §2). */
export interface SuggestionRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** Decimal text in the base unit: used over `days`, per day, held, still to come, suggested. */
  readonly used: string;
  readonly days: number;
  readonly daily_use: string;
  readonly on_hand: string;
  readonly on_order: string;
  readonly cover_days: number;
  readonly suggested: string;
  /** The preferred active supply, or null where the item has none. */
  readonly supplier_item_id: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_name_en: string | null;
  readonly supplier_name_ar: string | null;
  readonly item_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  /** Whole packs, as decimal text; null with no supply. */
  readonly suggested_packs: string | null;
}

/** A line of a return to a supplier: the receipt line it sends back, and how much, in that line's pack (0042). */
export interface SupplierReturnLine {
  readonly receipt_line_no: number;
  /** Decimal text. More than nothing, and no more than the line has left, are 0042's rules. */
  readonly quantity: string;
}

export interface ReturnToSupplier {
  /** A stock decision's id: a return is a stock movement out (ADR-0052). */
  readonly decisionId: string;
  readonly facilityId: string;
  /** The receipt the goods came in on: its own decision id. */
  readonly receiptDecisionId: string;
  readonly lines: readonly SupplierReturnLine[];
  readonly reason: string;
  /** D1: why stock may go below zero; or null. */
  readonly overrideReason: string | null;
}

/** A receipt line and what it may still send back, as 0042's erp.supplier_returnable() answers it. */
export interface ReturnableRow {
  readonly receipt_line_no: number;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly unit_key: string;
  /** Decimal text, in the receipt line's pack. */
  readonly factor: string;
  readonly received: string;
  readonly returned: string;
  readonly returnable: string;
  /** Whole halalas per pack, before VAT: what it was bought at. */
  readonly price_minor: number;
  readonly reversed: boolean;
}

/** A return made at a facility, as 0042's erp.supplier_returns() answers it. */
export interface SupplierReturnRow {
  readonly decision_id: string;
  readonly business_date: string;
  readonly occurred_at: string;
  readonly purchase_order_id: string;
  readonly order_number: string;
  readonly receipt_decision_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly reversed: boolean;
  /** Whole halalas, before VAT: what the supplier owes back at the price bought. */
  readonly credit_minor: number;
  readonly lines: readonly Readonly<Record<string, unknown>>[];
}

export interface SupplierReturnQuery {
  readonly facilityId: string | null;
  /** 'YYYY-MM-DD': the first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
}

export interface PurchaseOrdersDb {
  purchaseOrders(actor: string, query: PurchaseOrderQuery): Promise<readonly PurchaseOrderRow[]>;
  getPurchaseOrder(actor: string, facilityId: string | null, purchaseOrderId: string): Promise<Record<string, unknown>>;
  purchaseLimitHistory(actor: string, query: PurchaseLimitQuery): Promise<readonly Record<string, unknown>[]>;
  purchaseSuggestions(actor: string, facilityId: string | null, days: number): Promise<readonly SuggestionRow[]>;
  raisePurchaseOrder(actor: string, input: RaisePurchaseOrder): Promise<void>;
  decidePurchaseOrder(actor: string, input: DecidePurchaseOrder): Promise<void>;
  receivePurchaseOrder(actor: string, input: ReceivePurchaseOrder): Promise<void>;
  reversePurchaseReceipt(actor: string, input: ReversePurchaseReceipt): Promise<void>;
  supplierReturnable(actor: string, facilityId: string | null, receiptDecisionId: string): Promise<readonly ReturnableRow[]>;
  supplierReturns(actor: string, query: SupplierReturnQuery): Promise<readonly SupplierReturnRow[]>;
  returnToSupplier(actor: string, input: ReturnToSupplier): Promise<void>;
  setPurchaseLimit(actor: string, input: SetPurchaseLimit): Promise<void>;
  clearPurchaseLimit(actor: string, input: ClearPurchaseLimit): Promise<void>;
}

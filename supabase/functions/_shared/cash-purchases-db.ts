/**
 * What the cash-purchases function asks the database: 0034's two write routes and three
 * reads, one method each.
 *
 * As ./lots-db.ts: every method takes the actor FIRST and as its own argument, never inside
 * an input object. The only caller is ./cash-purchases.ts, which passes `session.personId`
 * there and nothing else (ADR-0025). The decision time is not a parameter: the driver passes
 * the database's now().
 *
 * A QUANTITY IS DECIMAL TEXT, A DAY IS 'YYYY-MM-DD' TEXT, and AN AMOUNT IS A WHOLE NUMBER OF
 * HALALAS: never a float, never a Date.
 */

/** One line of a cash purchase as sent: a pack, a quantity, what was paid, and an expiry where the item expires. */
export interface CashPurchaseLine {
  readonly item_unit_id: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Whole halalas, VAT included where the slip had any. */
  readonly amount_minor: number;
  /** Whether the slip showed VAT on this line; costing takes 15% out where it did (0039). */
  readonly vat_included: boolean;
  /** 'YYYY-MM-DD', the label's, only where the item has a lot rule (0029's rule). */
  readonly expiry_date?: string;
}

/** One cash purchase as erp.cash_purchases() lists it, newest first. */
export interface CashPurchaseRow {
  readonly decision_id: string;
  /** 'YYYY-MM-DD'. */
  readonly business_date: string;
  readonly occurred_at: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly slip_number: string | null;
  readonly currency: string;
  /** Whole halalas. */
  readonly total_minor: number;
  readonly line_count: number;
  readonly bought_by: string;
  readonly reversed_by_decision_id: string | null;
}

/** One item's row on the day's sheet, as erp.stock_day() answers it, by item code. */
export interface StockDayRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  /** Decimal text, in the base unit: held when the day began, and when it ended. */
  readonly opening: string;
  readonly closing: string;
  /** What moved that day: { kind, direction, base_quantity } with the quantity as decimal text. */
  readonly moved: readonly { readonly kind: string; readonly direction: 'in' | 'out'; readonly base_quantity: string }[];
}

export interface CashPurchaseQuery {
  /** 0034 refuses null: cash purchases are read at one facility. */
  readonly facilityId: string | null;
  /** 'YYYY-MM-DD': the first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
}

export interface RecordCashPurchase {
  readonly decisionId: string;
  /** Always a warehouse or factory: a stock write names its facility. */
  readonly facilityId: string;
  readonly supplierId: string;
  /** With its offset, or null for the database's clock. */
  readonly boughtAt: string | null;
  readonly lines: readonly CashPurchaseLine[];
  readonly slipNumber: string | null;
}

export interface ReverseCashPurchase {
  readonly decisionId: string;
  readonly facilityId: string;
  /** The cash purchase reversed: its own decision id, named in the path. */
  readonly purchaseDecisionId: string;
  readonly reason: string;
  readonly overrideReason: string | null;
}

export interface CashPurchasesDb {
  cashPurchases(actor: string, query: CashPurchaseQuery): Promise<readonly CashPurchaseRow[]>;
  getCashPurchase(actor: string, facilityId: string | null, decisionId: string): Promise<Record<string, unknown>>;
  stockDay(actor: string, facilityId: string | null, day: string): Promise<readonly StockDayRow[]>;
  recordCashPurchase(actor: string, input: RecordCashPurchase): Promise<void>;
  reverseCashPurchase(actor: string, input: ReverseCashPurchase): Promise<void>;
}

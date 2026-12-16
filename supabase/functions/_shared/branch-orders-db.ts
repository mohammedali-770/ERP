/**
 * What the branch-orders function asks the database: 0026's twelve runtime routes, one
 * method each.
 *
 * As ./purchase-orders-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./branch-orders.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a
 * parameter: the driver passes the database's now().
 *
 * WHERE A WRITE ACTS FROM is stated: a facility, or null for the organisation (ADR-0034 §4).
 * An order has two sides, its branch and its supplier, and 0026 asks permission at the one
 * the person acts from; null is never read from an absent field (./branch-orders.ts).
 *
 * A POSITION is the phone's, sent only when acting at the branch (B5): three decimal texts,
 * or null. 0026 hands it to erp.assert_at_facility() and keeps none of it (B6).
 *
 * TWO KINDS OF NUMBER, kept apart, as module 8's:
 *
 *   A QUANTITY IS DECIMAL TEXT, both ways: "12.5", never the number 12.5.
 *
 *   AN AMOUNT IS A WHOLE NUMBER OF HALALAS, both ways: the driver turns the routes' bigint
 *   amounts into numbers through ./transfer-prices-db.ts's withMinor(). Inside
 *   erp.get_branch_order()'s jsonb they are numbers already.
 */

/** 0045's image types; the database checks the bytes match (ADR-0054 P3). */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

/** 0045's size cap: 1 MiB of image. */
export const PHOTO_MAX_BYTES = 1048576;

/** A photo the branch side adds to the standing receipt of an order (0045). */
export interface AddDeliveryPhoto {
  readonly photoId: string;
  /** Where it is added from: the branch, or null for the organisation. */
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly receiptDecisionId: string;
  readonly contentType: PhotoType;
  readonly content: Uint8Array;
}

/** A photo as erp.delivery_photos() lists it, without its bytes. */
export interface DeliveryPhotoRow {
  readonly photo_id: string;
  readonly receipt_decision_id: string;
  readonly seq: number;
  readonly content_type: PhotoType;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_by: string;
  readonly added_at: string;
  readonly receipt_reversed: boolean;
}

/** One photo's bytes, and the order it is of. */
export interface DeliveryPhotoContent {
  readonly photo_id: string;
  readonly branch_order_id: string;
  readonly content_type: PhotoType;
  readonly content: Uint8Array;
  readonly sha256: string;
}

/** Where the phone is, as the browser reads it: each a decimal text. */
export interface Position {
  readonly latitude: string;
  readonly longitude: string;
  /** Metres, as the browser reports its accuracy. Within 100 is 0019's rule. */
  readonly accuracy_m: string;
}

/** One line a placement, a change or an approval states (0026). The price is 0026's. */
export interface BranchOrderLine {
  readonly item_unit_id: string;
  /** Decimal text, in packs. That it is above nothing and exact is 0026's rule. */
  readonly quantity: string;
}

/** What a receipt says of one line sent: what was short and what arrived damaged. */
export interface BranchReceiptLine {
  readonly line_no: number;
  /** Decimal text, in the line's own pack; "0" when all arrived. */
  readonly short_quantity: string;
  readonly damaged_quantity: string;
}

export type BranchOrderState = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'dispatched' | 'received';

/** One order, as erp.branch_orders() lists it. */
export interface BranchOrderRow {
  readonly branch_order_id: string;
  /** Decimal text of the placement's seq (int8): what the list pages by. */
  readonly seq: string;
  readonly number: string;
  /** The supplier's day it was placed on, and the day it is for: text, never a Date. */
  readonly business_date: string;
  readonly for_date: string;
  readonly state: BranchOrderState;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly line_count: number;
  readonly total_minor: number;
  readonly currency: string;
  readonly placed_by: string;
  readonly placed_at: string;
  readonly as_of_decision_id: string;
}

/** One pack an order form offers, as erp.branch_order_catalogue() lists it. */
export interface CatalogueRow {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text. */
  readonly factor: string;
  /** Whole halalas now, or null where the pack has no price and cannot be ordered. */
  readonly price_minor: number | null;
  /** The branch's par in the base unit, as decimal text, or null. */
  readonly par: string | null;
}

export interface BranchOrderQuery {
  /** Where the list is asked: a branch, a supplier, or null for the organisation. */
  readonly facilityId: string | null;
  readonly state: string | null;
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface CatalogueQuery {
  readonly facilityId: string | null;
  readonly branchId: string;
  readonly supplierId: string;
}

export interface PlaceBranchOrder {
  readonly decisionId: string;
  /** The order's own id, minted by the console with the decision's (I-1). */
  readonly branchOrderId: string;
  readonly facilityId: string | null;
  readonly branchId: string;
  readonly supplierId: string;
  readonly lines: readonly BranchOrderLine[];
  readonly note: string | null;
  readonly position: Position | null;
}

export interface ChangeBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  /** The decision whose lines the person read. Always stated. */
  readonly expectedDecisionId: string;
  readonly lines: readonly BranchOrderLine[];
  readonly note: string | null;
  readonly position: Position | null;
}

export interface ApproveBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly expectedDecisionId: string;
  /** The lines approved, stated whole (B7), or null to approve the order as it stands. */
  readonly lines: readonly BranchOrderLine[] | null;
  readonly note: string | null;
}

export interface RejectBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly note: string;
}

export interface CancelBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly note: string;
  readonly position: Position | null;
}

export interface DispatchBranchOrder {
  /** A stock decision's id too: a dispatch is a stock movement (ADR-0034 §3). */
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly note: string | null;
  /** D1: why stock may go below zero; or null. */
  readonly overrideReason: string | null;
}

export interface ReceiveBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly lines: readonly BranchReceiptLine[];
  readonly note: string | null;
  readonly position: Position | null;
}

/** A dispatch or a receipt reversed, through its order (B3). */
export interface ReverseBranchOrder {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly note: string;
  readonly overrideReason: string | null;
}

/** A suggested line for a branch order, as 0041's erp.branch_order_quick_fill() answers it (ADR-0051 §1). */
export interface QuickFillRow {
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly unit_key: string;
  /** Decimal text. */
  readonly factor: string;
  /** Decimal text, in the pack. */
  readonly quantity: string;
  /** How many past orders the suggestion was read from. */
  readonly orders_read: number;
}

export interface QuickFillQuery {
  readonly facilityId: string | null;
  readonly supplierId: string;
  readonly basis: 'last' | 'weekday';
  /** 'YYYY-MM-DD', the day the order is for; required for 'weekday'. */
  readonly forDate: string | null;
}

export interface BranchOrdersDb {
  branchOrders(actor: string, query: BranchOrderQuery): Promise<readonly BranchOrderRow[]>;
  getBranchOrder(actor: string, facilityId: string | null, branchOrderId: string): Promise<Record<string, unknown>>;
  branchOrderCatalogue(actor: string, query: CatalogueQuery): Promise<readonly CatalogueRow[]>;
  branchOrderQuickFill(actor: string, query: QuickFillQuery): Promise<readonly QuickFillRow[]>;
  placeBranchOrder(actor: string, input: PlaceBranchOrder): Promise<void>;
  changeBranchOrder(actor: string, input: ChangeBranchOrder): Promise<void>;
  approveBranchOrder(actor: string, input: ApproveBranchOrder): Promise<void>;
  rejectBranchOrder(actor: string, input: RejectBranchOrder): Promise<void>;
  cancelBranchOrder(actor: string, input: CancelBranchOrder): Promise<void>;
  dispatchBranchOrder(actor: string, input: DispatchBranchOrder): Promise<void>;
  receiveBranchOrder(actor: string, input: ReceiveBranchOrder): Promise<void>;
  reverseBranchOrderDispatch(actor: string, input: ReverseBranchOrder): Promise<void>;
  reverseBranchOrderReceipt(actor: string, input: ReverseBranchOrder): Promise<void>;
  /** 0045 (ADR-0054): photos of a receipt that found something short or damaged. */
  addDeliveryPhoto(actor: string, input: AddDeliveryPhoto): Promise<void>;
  deliveryPhotos(actor: string, facilityId: string | null, branchOrderId: string): Promise<readonly DeliveryPhotoRow[]>;
  deliveryPhotoContent(actor: string, facilityId: string | null, photoId: string): Promise<DeliveryPhotoContent>;
}

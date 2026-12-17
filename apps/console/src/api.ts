/**
 * The console's client for the edge functions: sign-in, the session, sign-out, module 1's
 * items routes (supabase/functions/_shared/items.ts), module 2's suppliers routes
 * (supabase/functions/_shared/suppliers.ts), module 3's transfer-prices routes
 * (supabase/functions/_shared/transfer-prices.ts), module 4's facilities routes
 * (supabase/functions/_shared/facilities.ts), module 5's stock routes
 * (supabase/functions/_shared/stock.ts), module 6's notifications routes
 * (supabase/functions/_shared/notifications.ts), module 7's stock-alerts routes
 * (supabase/functions/_shared/stock-alerts.ts), module 8's purchase-orders routes
 * (supabase/functions/_shared/purchase-orders.ts), module 9's ordering-setup routes
 * (supabase/functions/_shared/ordering-setup.ts) and module 10's branch-orders routes
 * (supabase/functions/_shared/branch-orders.ts).
 *
 * Plain TypeScript, and `fetch` is a parameter, so test/api.test.ts drives every call
 * against a fake without a browser or a server.
 *
 * WHAT THIS NEVER SENDS: an actor. The edge takes the actor from the session the token
 * names (ADR-0025), so no request below carries a person id, and a body that tried would
 * be ignored. The token travels only in `Authorization`, never in a URL.
 *
 * EVERY ANSWER IS ONE OF TWO SHAPES. `{ ok: true, value }`, or a `Failure` carrying the
 * HTTP status and the edge's own `status` word. A refusal is an answer the screen shows
 * (refusal.ts on the edge); a network failure is `http: 0, status: 'network'`, so no
 * screen has to catch.
 *
 * DECISION IDS ARE THE CALLER'S. Each write carries the ids of the decisions it records,
 * chosen by the form when it opens (ids.ts). A form that retries after a lost answer
 * sends the same ids, and the database answers `already_recorded` instead of recording
 * the decision twice.
 *
 * Requirements: IAM-003 · IAM-006 · IAM-P11 · INV-002 · INV-005 · INV-009 · INV-P01 · PRC-005 · SEC-008 · CAP-P04
 */

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Failure {
  readonly ok: false;
  /** The HTTP status, or 0 when no answer arrived. */
  readonly http: number;
  /** The edge's word: `forbidden`, `conflict`, `stale`, `malformed`, `idle`, `network`… */
  readonly status: string;
  readonly message: string | null;
  readonly constraint: string | null;
  readonly detail: string | null;
  /** For `malformed`: the field the edge refused. */
  readonly field: string | null;
}

export type Answer<T> = { readonly ok: true; readonly value: T } | Failure;

/** The session statuses that mean the token names nobody any more. */
export const SESSION_ENDED: ReadonlySet<string> = new Set(['unauthenticated', 'invalid', 'ended', 'expired', 'idle', 'disabled']);

/** True when the answer says the person must sign in again. */
export function sessionEnded(answer: Answer<unknown>): boolean {
  return !answer.ok && answer.http === 401 && SESSION_ENDED.has(answer.status);
}

export type SignInResult =
  | { readonly status: 'ok'; readonly person_id: string; readonly token: string; readonly expires_at: string }
  | { readonly status: 'wrong'; readonly attempts_left?: number }
  | { readonly status: 'locked'; readonly locked_until: string }
  | { readonly status: 'disabled' }
  | { readonly status: 'throttled' }
  | { readonly status: 'malformed' };

export interface ViewerFacility {
  readonly facility_id: string;
  readonly code: string;
  readonly facility_type: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly brand_id: string;
}

export interface ViewerBrand {
  readonly brand_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

export interface ViewerUnit {
  readonly unit_key: string;
  readonly dimension: 'mass' | 'volume' | 'count' | 'pack';
  readonly name_en: string;
  readonly name_ar: string;
  readonly symbol_en: string;
  readonly symbol_ar: string;
}

export interface ViewerPerson {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
  readonly primary_facility_id: string | null;
  readonly status: string;
}

/** `erp.viewer()` (0015), as GET /session returns it. */
export interface ViewerData {
  readonly person: ViewerPerson;
  readonly facility_id: string | null;
  readonly org_wide: boolean;
  readonly facilities: readonly ViewerFacility[];
  readonly permissions: readonly string[];
  readonly states: Readonly<Record<string, string>>;
  readonly brands: readonly ViewerBrand[];
  readonly units: readonly ViewerUnit[];
}

/** A person's own preferences, as GET /preferences answers them (0035, ADR-0043). */
export interface Preferences {
  /** 'ar' or 'en'; null where the person never chose one. */
  readonly language: 'ar' | 'en' | null;
  /** Menu ids, in the order starred. */
  readonly favourites: readonly string[];
  readonly as_of_decision_id: string | null;
}

export interface SessionData {
  readonly person_id: string;
  readonly expires_at: string;
  readonly viewer: ViewerData;
}

export interface ItemUnit {
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
}

export interface Item {
  readonly item_id: string;
  readonly brand_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly description_en: string | null;
  readonly description_ar: string | null;
  readonly picture_path: string | null;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
  readonly units: readonly ItemUnit[];
}

/** One row of erp.item_decision, as GET /items/:id/history returns it. */
export interface ItemDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly item_unit_id: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly unit_key: string | null;
  readonly factor: number | string | null;
  readonly status: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly [field: string]: unknown;
}

export interface ItemList {
  readonly items: readonly Item[];
  /** The code the next page starts after, or null when this page is the last. */
  readonly next_after: string | null;
}

export interface ListQuery {
  readonly facilityId: string | null;
  readonly brandId?: string | null;
  readonly status?: 'active' | 'retired' | 'all';
  readonly itemKind?: string | null;
  readonly search?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

export interface CreateItemInput {
  readonly decision_id: string;
  readonly item_id: string;
  readonly base_unit_decision_id: string;
  readonly base_item_unit_id: string;
  readonly brand_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly description_en: string | null;
  readonly description_ar: string | null;
  readonly reason: string;
}

export interface AmendItemInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly description_en: string | null;
  readonly description_ar: string | null;
  readonly picture_path: string | null;
  readonly reason: string;
}

export interface StatusInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly status: 'active' | 'retired';
  readonly reason: string;
}

export interface AddUnitInput {
  readonly decision_id: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text, never a number: the edge refuses a JSON number (no float reaches a factor). */
  readonly factor: string | null;
  readonly reason: string;
}

export interface RetireUnitInput {
  readonly decision_id: string;
  readonly reason: string;
}

export interface ImportSummary {
  readonly created: number;
  readonly amended: number;
  readonly unchanged: number;
}

/** One supplier, as erp.list_suppliers() returns it. Contacts live here, never in its log (SEC-008). */
export interface Supplier {
  readonly supplier_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly vat_number: string | null;
  readonly cr_number: string | null;
  readonly payment_terms_days: number;
  readonly status: 'active' | 'retired';
  readonly contact_person: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly address: string | null;
  /** The stamp an edit form sends back as `expected_decision_id`. */
  readonly as_of_decision_id: string;
}

/**
 * One thing a supplier sells: a conversion of an item, copied whole (0016). Its own
 * status is the supply's; the pack's and the item's are shown beside it, because a supply
 * on a pack or item retired since stays active itself.
 */
export interface Supply {
  readonly supplier_item_id: string;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly unit_key: string;
  readonly factor: number | string;
  /** The supplier's own code for the pack. */
  readonly supplier_code: string | null;
  readonly preferred: boolean;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
  readonly conversion_status: 'active' | 'retired';
  readonly item_status: 'active' | 'retired';
}

/**
 * erp.get_supplier(): the supplier with what it sells at the facility's brand. `supplies`
 * is null — not shown — for someone who may not read items there (ADR-0026 §4).
 */
export interface SupplierDetail extends Supplier {
  readonly supplies: readonly Supply[] | null;
}

/** One row of erp.supplier_decision. No contact value is ever in one. */
export interface SupplierDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly supplier_item_id: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly payment_terms_days: number | null;
  readonly item_id: string | null;
  readonly unit_key: string | null;
  readonly factor: number | string | null;
  readonly supplier_code: string | null;
  readonly preferred: boolean | null;
  readonly status: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly [field: string]: unknown;
}

/** erp.item_suppliers(): who sells an item, live supplies of live suppliers on live packs first. */
export interface ItemSupply {
  readonly supplier_item_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly supplier_status: 'active' | 'retired';
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  readonly their_code: string | null;
  readonly preferred: boolean;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
  readonly conversion_status: 'active' | 'retired';
  readonly item_status: 'active' | 'retired';
}

export interface SupplierList {
  readonly suppliers: readonly Supplier[];
  readonly next_after: string | null;
}

export interface SupplierQuery {
  readonly facilityId: string | null;
  readonly status?: 'active' | 'retired' | 'all';
  readonly search?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

export interface CreateSupplierInput {
  readonly decision_id: string;
  readonly supplier_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly vat_number: string | null;
  readonly cr_number: string | null;
  /** A JSON integer: the edge refuses text and fractions. */
  readonly payment_terms_days: number;
  readonly reason: string;
}

/**
 * An amendment puts the whole business record in force, so the edge requires the VAT and
 * CR numbers stated, as text or null: one left out would clear it.
 */
export interface AmendSupplierInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly vat_number: string | null;
  readonly cr_number: string | null;
  readonly payment_terms_days: number;
  readonly reason: string;
}

/**
 * The whole contact, every field stated; all four null erases it. NO REASON: the database
 * records a fixed one, because the reason a person would type names the person, and the
 * log keeps reasons for good (ADR-0026 §2). The edge refuses a body that carries one.
 */
export interface ContactInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly contact_person: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly address: string | null;
}

export interface AddSupplyInput {
  readonly decision_id: string;
  readonly supplier_item_id: string;
  readonly item_unit_id: string;
  readonly supplier_code: string | null;
  readonly preferred: boolean;
  readonly reason: string;
}

/** The supplier's own code is stated, as text or null: the amendment overwrites it. */
export interface AmendSupplyInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly supplier_code: string | null;
  readonly preferred: boolean;
  readonly reason: string;
}

/**
 * One pack of one item on the price list, as erp.list_transfer_prices() returns it. An
 * amount is a whole number of halalas, never riyals (ADR-0027's step 2 addendum).
 */
export interface PriceListRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  /** The price in force now, or null: an unpriced pack, which no order can be charged. */
  readonly price_id: string | null;
  readonly price_minor: number | null;
  readonly currency: string | null;
  readonly effective_from: string | null;
  /** The next price set ahead, if any. */
  readonly next_price_id: string | null;
  readonly next_price_minor: number | null;
  readonly next_effective_from: string | null;
}

export interface PriceList {
  readonly prices: readonly PriceListRow[];
  readonly next_after: string | null;
}

export interface PriceQuery {
  readonly facilityId: string | null;
  readonly search?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

/** One price ever set for an item's packs, as erp.item_transfer_prices() returns it. */
export interface ItemPrice {
  readonly price_id: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  readonly price_minor: number;
  readonly currency: string;
  readonly effective_from: string;
  readonly status: 'active' | 'withdrawn';
  readonly in_force: boolean;
  readonly conversion_status: 'active' | 'retired';
  readonly as_of_decision_id: string;
}

/** One row of erp.transfer_price_decision. */
export interface PriceDecision {
  readonly decision_id: string;
  readonly kind: 'price_set' | 'price_withdrawn' | string;
  readonly price_id: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  readonly price_minor: number;
  readonly currency: string;
  readonly effective_from: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly [field: string]: unknown;
}

/**
 * A price for one pack. The amount is whole halalas as a JSON integer; the moment is
 * ISO 8601 with its offset written out, or null for now. The edge refuses text for the
 * one and a moment without an offset for the other.
 */
export interface SetPriceInput {
  readonly decision_id: string;
  readonly price_id: string;
  readonly item_unit_id: string;
  readonly price_minor: number;
  readonly currency: string;
  readonly effective_from: string | null;
  readonly reason: string;
}

/**
 * One facility, as erp.list_facilities() and erp.get_facility() return it (0019). A
 * coordinate is decimal TEXT, six places as stored, never a number: the edge answers it as
 * postgres.js reads a numeric.
 */
export interface Facility {
  readonly facility_id: string;
  readonly operating_unit_id: string;
  readonly brand_id: string;
  readonly facility_type: 'branch' | 'warehouse' | 'factory' | 'office';
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly tz_name: string;
  readonly latitude: string | null;
  readonly longitude: string | null;
  readonly geofence_radius_m: number | null;
  readonly status: 'open' | 'closed';
  /** The stamp an edit form sends back as `expected_decision_id`. */
  readonly as_of_decision_id: string;
}

/** One row of erp.facility_decision: the whole facility the decision left. */
export interface FacilityDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly latitude: string | null;
  readonly longitude: string | null;
  readonly geofence_radius_m: number | null;
  readonly status: 'open' | 'closed';
  readonly reason: string;
  /** Null only for `facility_recorded`: a facility older than the log, recorded by nobody. */
  readonly actor_id: string | null;
  readonly decided_at: string;
  readonly [field: string]: unknown;
}

export interface FacilityList {
  readonly facilities: readonly Facility[];
  readonly next_after: string | null;
}

export interface FacilityQuery {
  readonly facilityId: string | null;
  readonly status?: 'open' | 'closed' | 'all';
  readonly search?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

export interface CreateFacilityInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly operating_unit_id: string;
  readonly facility_type: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly reason: string;
}

/** Both addresses are stated, as text or null: the edge refuses one left out, which would clear it. */
export interface AmendFacilityInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly reason: string;
}

/**
 * An area, stated whole: a point as decimal text and a radius in whole metres, or all
 * three null to remove it. A null radius with a point is 0019's default of 150 m.
 */
export interface AreaInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly latitude: string | null;
  readonly longitude: string | null;
  readonly radius_m: number | null;
  readonly reason: string;
}

export interface FacilityStatusInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly status: 'open' | 'closed';
  readonly reason: string;
}

/**
 * One item's balance at a facility, as erp.stock_on_hand() returns it (0020). A quantity
 * is decimal TEXT in the item's base unit, never a number, and may stand below zero after
 * an override (D1); a pack's factor is text too.
 */
export interface StockBalance {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: 'active' | 'retired';
  readonly on_hand: string;
  readonly last_counted_at: string | null;
  readonly as_of_decision_id: string;
  readonly units: readonly { readonly item_unit_id: string; readonly unit_key: string; readonly factor: string; readonly status: 'active' | 'retired' }[];
}

export interface StockList {
  readonly balances: readonly StockBalance[];
  readonly next_after: string | null;
}

/** Stock is held at one facility: every read names it (ADR-0029 D4). */
export interface StockQuery {
  readonly facilityId: string;
  readonly search?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
  readonly negativeOnly?: boolean;
}

export type StockKind = 'count' | 'adjustment' | 'waste' | 'damage' | 'expiry' | 'reversal' | 'receipt';

/**
 * One decision on an item's stock card, as erp.stock_history() returns it: what it moved
 * in the item's base unit, or what a count found. A business date is the facility's
 * calendar day as text ("2026-09-25"); a seq is decimal text, the page's bookmark.
 */
export interface StockCardRow {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: StockKind;
  readonly occurred_at: string;
  readonly business_date: string;
  readonly quantity_in: string;
  readonly quantity_out: string;
  readonly counted: string | null;
  readonly reason: string;
  readonly override_reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly reverses_decision_id: string | null;
  readonly reversed_by_decision_id: string | null;
}

export interface StockCard {
  readonly decisions: readonly StockCardRow[];
  readonly next_before: string | null;
}

export interface StockEntry {
  readonly entry_id: string | number;
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly direction: 'in' | 'out';
  readonly quantity: string;
  readonly base_quantity: string;
  readonly reverses_entry_id: string | number | null;
}

export interface StockCounted {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
}

/** One stock decision whole, as erp.get_stock_decision() returns it, at its own facility. */
export interface StockDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: StockKind;
  readonly facility_id: string;
  readonly occurred_at: string;
  readonly business_date: string;
  readonly reverses_decision_id: string | null;
  readonly reversed_by_decision_id: string | null;
  readonly override_reason: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly entries: readonly StockEntry[];
  readonly counted: readonly StockCounted[];
}

/** A line as the edge takes it: a conversion, a quantity as decimal text, a direction on an adjustment, and on a write-off the lot it takes from, where one is chosen. */
/** The day a branch's closing count is due for (0071's erp.branch_closing_count_due()). */
export interface ClosingCountDue {
  readonly business_day: string;
  readonly closes_at: string;
  readonly open_until: string;
  readonly decision_id: string | null;
}

/** A closing count: no day and no moment, which 0071 reads from the clock; a count line's two fields. */
export interface ClosingCountInput {
  readonly decision_id: string;
  readonly lines: readonly { readonly item_unit_id: string; readonly quantity: string }[];
  readonly reason: string;
}

/** A transfer a branch sent or was sent, as erp.branch_transfers() answers it (0073, W3-C). */
export interface BranchTransferRow {
  readonly transfer_id: string;
  /** 'out' where the branch read sent it, 'in' where it was sent to it. */
  readonly direction: 'out' | 'in';
  readonly other_facility_id: string;
  readonly other_code: string;
  readonly other_name_en: string;
  readonly other_name_ar: string;
  readonly state: 'sent' | 'received' | 'cancelled';
  readonly reason: string;
  readonly sent_at: string;
  readonly sent_on: string;
  readonly line_count: number;
  readonly outcome_decision_id: string | null;
  readonly ended_at: string | null;
  readonly cancel_reason: string | null;
}

/** A transfer's line, its quantities decimal text in the pack sent: what arrived and went back once it ended. */
export interface BranchTransferLineRow {
  readonly line_no: number;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly unit_key: string;
  readonly sent: string;
  readonly received: string | null;
  readonly returned: string | null;
}

/**
 * One item's usage between two closing counts (erp.branch_usage(), 0075, W3-E): quantities in the
 * item's base unit as decimal text, never a cost. `used` is below zero where more was found.
 */
export interface BranchUsageRow {
  readonly from_day: string;
  readonly to_day: string;
  readonly closing_count_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly opening: string;
  readonly received: string;
  readonly sent: string;
  readonly written_off: string;
  readonly adjusted: string;
  readonly closing: string;
  readonly used: string;
  /** What the tills sold on the row's days (0076), net of a day imported again; "0" with none. */
  readonly sold: string;
  /** used less sold: what neither the records nor the tills explain. */
  readonly unaccounted: string;
}

/** A branch a transfer may go to (erp.branch_transfer_branches()). */
export interface TransferBranchRow {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A sending: where it goes, each line's pack and quantity, why. The sender is the path. */
export interface SendTransferInput {
  readonly decision_id: string;
  readonly to_facility_id: string;
  readonly lines: readonly { readonly item_unit_id: string; readonly quantity: string }[];
  readonly reason: string;
}

/** A receipt: every line sent, by its number, with what arrived as decimal text. */
export interface ReceiveTransferInput {
  readonly decision_id: string;
  readonly lines: readonly { readonly line_no: number; readonly received: string }[];
}

/** Where a receipt or a cancellation acts: the branch worked at, and the transfer. Both are the path. */
export interface TransferAt {
  readonly branchId: string;
  readonly transferId: string;
}

export interface CancelTransferInput {
  readonly decision_id: string;
  readonly reason: string;
}

/** A waste or a damage at a branch, with its photos (0072, W3-B). The branch is the path. */
export interface BranchWasteInput {
  readonly decision_id: string;
  readonly kind: 'waste' | 'damage';
  readonly occurred_at: string | null;
  readonly lines: readonly StockLineInput[];
  readonly reason: string;
  readonly override_reason: string | null;
  readonly photos: readonly { readonly content_type: PhotoType; readonly content_base64: string }[];
}

/** A write-off's photo as the edge lists it, without its bytes. */
export interface WastePhotoRow {
  readonly seq: number;
  readonly content_type: PhotoType;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_at: string;
}

/** One write-off photo whole. */
export interface WastePhoto {
  readonly seq: number;
  readonly content_type: PhotoType;
  readonly sha256: string;
  readonly content_base64: string;
}

export interface StockLineInput {
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly direction?: 'in' | 'out';
  /** A waste, a damage or an expiry only (0029's stock_line_lot_not_for_kind); absent takes first expiry first out. */
  readonly lot_id?: string;
}

/**
 * An adjustment or a write-off at one facility. The moment is ISO 8601 with its offset,
 * or null for now; the override reason is D1's, or null.
 */
export interface StockAdjustmentInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly kind: 'adjustment' | 'waste' | 'damage' | 'expiry';
  readonly occurred_at: string | null;
  readonly lines: readonly StockLineInput[];
  readonly reason: string;
  readonly override_reason: string | null;
}

export interface StockCountInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly counted_at: string | null;
  readonly lines: readonly StockLineInput[];
  readonly reason: string;
}

/** An opening stock file (0030): one count, its rows as the file has them, the file named by its digest. */
export interface OpeningStockInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly counted_at: string | null;
  readonly file_name: string | null;
  readonly file_sha256: string;
  readonly rows: readonly Readonly<Record<string, string | null>>[];
  readonly reason: string;
}

/** What an import posted: the count, how many lines and how many items. */
export interface OpeningStockSummary {
  readonly decision_id: string;
  readonly lines: number;
  readonly items: number;
  /** The lots stated for items that expire, one per row (0173). */
  readonly lots: number;
}

/** An import made at a facility (erp.opening_stock_imports()). */
export interface OpeningImport {
  readonly decision_id: string;
  readonly seq: string;
  readonly occurred_at: string;
  readonly business_date: string;
  readonly file_name: string | null;
  readonly file_sha256: string;
  readonly row_count: number;
  readonly reason: string;
  readonly actor_id: string;
  readonly recorded_at: string;
}

/** A reversal names the decision it reverses in the path only. */
export interface StockReversalInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly reason: string;
  readonly override_reason: string | null;
}

/** One item a stock notification names, read when the bell is read (0021). */
export interface NotificationItem {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** Decimal text: the balance the decision left, in the item's base unit. */
  readonly on_hand: string;
  /** Decimal text: on a low-stock notification only, the minimum it crossed (0022). */
  readonly minimum?: string;
  /** On a lot notification only (0030): the lot, its code read when the bell is read, and its expiry as 'YYYY-MM-DD'. */
  readonly lot_id?: string;
  readonly lot_code?: string;
  readonly expires_on?: string;
}

/**
 * One item's minimum at a facility, as erp.stock_minimums() returns it (0022): its minimum
 * in the base unit and as entered, what is on hand ("0" for an item never moved there),
 * and whether it is at or below its minimum. Quantities are decimal TEXT.
 */
export interface MinimumRow {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: 'active' | 'retired';
  readonly minimum: string;
  readonly on_hand: string;
  readonly is_low: boolean;
  readonly as_of_decision_id: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly decided_at: string;
}

export interface MinimumList {
  readonly minimums: readonly MinimumRow[];
  readonly next_after: string | null;
}

/** A minimum is held at one facility: every read names it, as stock's do. */
export interface MinimumQuery {
  readonly facilityId: string;
  readonly lowOnly?: boolean;
  readonly after?: string | null;
  readonly limit?: number;
}

/**
 * One decision about an item's minimum, as erp.stock_minimum_history() returns it, newest
 * first: set, with the pack and quantity entered and the base quantity, or cleared, with
 * none. `is_current` marks the one in force, whose id is the stamp the next decision is
 * checked against.
 */
export interface MinimumDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'minimum_set' | 'minimum_cleared';
  readonly item_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  readonly quantity: string | null;
  readonly minimum: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly is_current: boolean;
}

export interface MinimumHistory {
  readonly decisions: readonly MinimumDecision[];
  readonly next_before: string | null;
}

/** A minimum, in a pack, against the stamp read: null only when the item never had one here. */
export interface SetMinimumInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

/** A clear names its item in the path only, and always a stamp. */
export interface ClearMinimumInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One notification, as erp.list_notifications() returns it: the reader's own. */
export interface Notification {
  readonly notification_id: string;
  /** The page cursor: decimal text of an int8, never a number. */
  readonly seq: string;
  readonly kind: string;
  /** Where it happened, which may not be where the person is working; null for a message or request (0092). */
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly stock_decision_id: string | null;
  readonly created_at: string;
  readonly read_at: string | null;
  readonly items: readonly NotificationItem[];
  /** On a branch order notification only (0032): the order, read now. Null on every other kind. */
  readonly branch_order: NotificationBranchOrder | null;
  /** On a message notification only (0092): its conversation's id and subject, read now. */
  readonly conversation: { readonly conversation_id: string; readonly subject: string } | null;
  /** On a request notification only (0092): its request's id and title, read now. */
  readonly request: { readonly request_id: string; readonly title: string } | null;
  /**
   * On an approval notification only (0094): the record waiting or answered and the number a person
   * knows it by (the order's, or the invoice's), read now; never an amount.
   */
  readonly approval: {
    readonly record: 'purchase_order' | 'supplier_invoice' | 'payment_request' | 'payment_change';
    readonly id: string;
    readonly number: string;
  } | null;
  /** On a calendar notification only (0096): its entry, title and start, read now, and an answer given. */
  readonly calendar: {
    readonly entry_id: string;
    readonly title: string;
    readonly all_day: boolean;
    readonly starts_at: string | null;
    readonly first_day: string | null;
    readonly answer: 'accepted' | 'declined' | null;
  } | null;
}

/** A topic a person may turn off on their own bell (0092, ADR-0102 §4). */
export type NotificationTopic = 'stock' | 'lots' | 'branch_orders' | 'messages' | 'requests' | 'approvals' | 'calendar';

/** One topic's choice: on unless turned off, with the stamp to send back, null where never chosen. */
export interface NotificationChoice {
  readonly topic: NotificationTopic;
  readonly muted: boolean;
  readonly as_of_decision_id: string | null;
}

/** Turning a topic off or on: where the bell is asked, the choice read, and no person. */
export interface SetNotificationChoiceInput {
  readonly facility_id: string | null;
  readonly decision_id: string;
  readonly topic: NotificationTopic;
  readonly muted: boolean;
  readonly expected_decision_id: string | null;
}

/** The order a branch order notification is about: its number and both sides' codes, read when the bell is read. */
export interface NotificationBranchOrder {
  readonly branch_order_id: string;
  readonly number: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
}

/** A person a message or a team may name: active, by name and number (0090, ADR-0100). */
export interface PersonChoice {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
}

/** A team, as erp.teams() lists it. */
export interface TeamRow {
  readonly team_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'active' | 'retired';
  readonly members: number;
  readonly as_of_decision_id: string;
}

export interface TeamDecision {
  readonly decision_id: string;
  readonly kind: 'team_created' | 'team_renamed' | 'member_added' | 'member_removed' | 'team_retired';
  readonly person_id: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One team, as erp.get_team() answers it: its members now, and its history, newest first. */
export interface Team {
  readonly team_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
  readonly members: readonly (PersonChoice & { readonly person_status: string })[];
  readonly history: readonly TeamDecision[];
}

export interface CreateTeamInput {
  readonly decision_id: string;
  readonly team_id: string;
  readonly name_en: string;
  readonly name_ar: string;
}

export interface RenameTeamInput {
  readonly decision_id: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** Who a person may write to (T2): every other active person, and every active team. */
export interface Recipients {
  readonly people: readonly PersonChoice[];
  readonly teams: readonly { readonly team_id: string; readonly name_en: string; readonly name_ar: string }[];
}

/** One conversation in a person's list, newest message first. A seq is decimal text. */
export interface ConversationRow {
  readonly conversation_id: string;
  readonly kind: 'people' | 'team';
  readonly subject: string;
  readonly team_id: string | null;
  readonly team_name_en: string | null;
  readonly team_name_ar: string | null;
  readonly started_by: string;
  readonly started_at: string;
  readonly last_seq: string;
  readonly last_sender_id: string;
  readonly last_sent_at: string;
  readonly unread: number;
  readonly people: number;
}

export interface ConversationPage {
  /** Every unread message in every conversation the person may read, not this page's alone. */
  readonly unread: number;
  readonly conversations: readonly ConversationRow[];
}

export interface Message {
  readonly message_id: string;
  readonly seq: string;
  readonly sender_id: string;
  readonly sender_name_en: string | null;
  readonly sender_name_ar: string | null;
  readonly body: string;
  readonly sent_at: string;
}

/** One conversation, as erp.get_conversation() answers it: its messages newest first. */
export interface Conversation {
  readonly conversation_id: string;
  readonly kind: 'people' | 'team';
  readonly subject: string;
  readonly started_by: string;
  readonly started_at: string;
  readonly team: { readonly team_id: string; readonly name_en: string; readonly name_ar: string; readonly status: 'active' | 'retired' } | null;
  readonly people: readonly { readonly person_id: string; readonly full_name_en: string | null; readonly full_name_ar: string | null }[];
  /** The last message seq the person has read, or null. */
  readonly read_to: string | null;
  readonly messages: readonly Message[];
}

/** Starting a conversation: its kind's fields only, and where it is written from, null for the organisation. */
export type StartConversationInput = {
  readonly facility_id: string | null;
  readonly conversation_id: string;
  readonly message_id: string;
  readonly subject: string;
  readonly body: string;
} & ({ readonly kind: 'people'; readonly person_ids: readonly string[] } | { readonly kind: 'team'; readonly team_id: string });

export interface ReplyInput {
  readonly facility_id: string | null;
  readonly message_id: string;
  readonly body: string;
}

export interface MarkConversationReadInput {
  readonly facility_id: string | null;
  readonly message_id: string;
}

/** One request, as erp.my_requests() lists it (0091, ADR-0101). A day is calendar text. */
export interface RequestRow {
  readonly request_id: string;
  readonly title: string;
  /** The menu entry and page it is about, or null. */
  readonly about_screen: string | null;
  readonly about_path: string | null;
  readonly raised_by: string;
  readonly raised_by_name_en: string | null;
  readonly raised_by_name_ar: string | null;
  readonly raised_at: string;
  readonly owner_id: string;
  readonly owner_name_en: string | null;
  readonly owner_name_ar: string | null;
  readonly due_on: string;
  readonly status: 'open' | 'done' | 'cancelled';
  /** Open and due before today, Riyadh's day. */
  readonly late: boolean;
  readonly as_of_decision_id: string;
}

/** A person's requests: those given to them and those they asked, with Riyadh's today. */
export interface RequestLists {
  readonly today: string;
  readonly mine: readonly RequestRow[];
  readonly asked: readonly RequestRow[];
}

export type RequestDecisionKind = 'raised' | 'reassigned' | 'due_changed' | 'done' | 'reopened' | 'cancelled';

export interface RequestDecision {
  readonly decision_id: string;
  readonly kind: RequestDecisionKind;
  readonly owner_id: string | null;
  readonly owner_name_en: string | null;
  readonly owner_name_ar: string | null;
  readonly due_on: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly actor_name_en: string | null;
  readonly actor_name_ar: string | null;
  readonly decided_at: string;
}

/** One request, as erp.get_request() answers it: its body and its history, newest first. */
export interface RequestDetail extends RequestRow {
  readonly body: string | null;
  readonly history: readonly RequestDecision[];
}

/** Raising a request: where it is written from, null for the organisation; never a raiser. */
export interface RaiseRequestInput {
  readonly facility_id: string | null;
  readonly decision_id: string;
  readonly request_id: string;
  readonly title: string;
  readonly body: string | null;
  readonly owner_id: string;
  readonly due_on: string;
  readonly about_screen: string | null;
  readonly about_path: string | null;
}

/** A step on a request: its kind's fields alone, and where it is written from. The request and step are the path. */
export type RequestStep =
  | { readonly step: 'reassign'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly owner_id: string; readonly reason: string | null } }
  | { readonly step: 'due'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly due_on: string } }
  | { readonly step: 'done'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly note: string | null } }
  | { readonly step: 'reopen' | 'cancel'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly reason: string } };

/**
 * One calendar entry, as erp.my_calendar() lists it (0095, ADR-0104). An all-day entry has two
 * calendar days; a timed one two moments; never both.
 */
export interface CalendarRow {
  readonly entry_id: string;
  readonly title: string;
  readonly place: string | null;
  readonly all_day: boolean;
  readonly starts_at: string | null;
  readonly ends_at: string | null;
  readonly first_day: string | null;
  readonly last_day: string | null;
  readonly status: 'active' | 'cancelled';
  readonly owner_id: string;
  readonly owner_name_en: string | null;
  readonly owner_name_ar: string | null;
  readonly team_id: string | null;
  readonly team_name_en: string | null;
  readonly team_name_ar: string | null;
  /** Company-wide: everyone who may read the calendar reads it (0231, C1). */
  readonly company: boolean;
  /** The reader owns it. */
  readonly mine: boolean;
  /** The reader's own answer, where they are invited; null otherwise. */
  readonly my_answer: 'waiting' | 'accepted' | 'declined' | null;
  /** How many are invited. */
  readonly invited: number;
  readonly as_of_decision_id: string;
}

export interface CalendarPeriod {
  readonly from: string;
  readonly to: string;
  readonly entries: readonly CalendarRow[];
}

export type CalendarDecisionKind = 'made' | 'changed' | 'invited' | 'uninvited' | 'answered' | 'cancelled';

export interface CalendarDecision {
  readonly decision_id: string;
  readonly kind: CalendarDecisionKind;
  readonly answer: 'accepted' | 'declined' | null;
  readonly reason: string | null;
  /** How many people the decision named. */
  readonly people: number;
  readonly actor_id: string;
  readonly actor_name_en: string | null;
  readonly actor_name_ar: string | null;
  readonly decided_at: string;
}

export interface CalendarInvitation {
  readonly person_id: string;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
  readonly answer: 'waiting' | 'accepted' | 'declined';
}

/** One entry, as erp.get_calendar_entry() answers it: its notes, who is invited, and its history, newest first. */
export interface CalendarDetail extends CalendarRow {
  readonly notes: string | null;
  readonly invitations: readonly CalendarInvitation[];
  readonly history: readonly CalendarDecision[];
}

/** Who an entry may be shared with: active people to invite, and the teams the reader belongs to. */
export interface CalendarPeople {
  readonly people: readonly PersonChoice[];
  readonly teams: readonly { readonly team_id: string; readonly name_en: string; readonly name_ar: string }[];
  /** Whether the asker may make an entry company-wide: the company calendar's write, organisation-wide (0231). */
  readonly company: boolean;
}

/** What and when, stated whole: an all-day entry's two days and no moment, or a timed one's two moments and no day. */
export interface CalendarWhatInput {
  readonly title: string;
  readonly notes: string | null;
  readonly place: string | null;
  readonly all_day: boolean;
  readonly starts_at: string | null;
  readonly ends_at: string | null;
  readonly first_day: string | null;
  readonly last_day: string | null;
}

/** Making an entry: where it is written from, never an owner. */
export interface MakeCalendarEntryInput extends CalendarWhatInput {
  readonly facility_id: string | null;
  readonly decision_id: string;
  readonly entry_id: string;
  readonly team_id: string | null;
  /** Company-wide (0231, C1), always stated. */
  readonly company: boolean;
  readonly people: readonly string[];
}

/** A step on an entry: its kind's fields alone. The entry and the step are the path. */
export type CalendarStep =
  | { readonly step: 'change'; readonly body: CalendarWhatInput & { readonly facility_id: string | null; readonly decision_id: string; readonly expected_decision_id: string } }
  | { readonly step: 'invite' | 'uninvite'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly people: readonly string[] } }
  | { readonly step: 'answer'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly answer: 'accepted' | 'declined' } }
  | { readonly step: 'cancel'; readonly body: { readonly facility_id: string | null; readonly decision_id: string; readonly reason: string | null } };

export interface NotificationPage {
  readonly notifications: readonly Notification[];
  /** The page after this one ends before this seq; null when this is the last. */
  readonly next_before: string | null;
}

/** The ids marked read, 1 to 100, or every unread one, said: never an empty list. */
export type MarkRead = { readonly notificationIds: readonly string[] } | { readonly all: true };

/**
 * One order at a facility, as erp.purchase_orders() lists it (0023). Amounts are whole
 * HALALAS as JSON numbers; a seq is decimal text, the page's bookmark; a business date is
 * the facility's day as text.
 */
export interface PurchaseOrderRow {
  readonly purchase_order_id: string;
  readonly seq: string;
  readonly number: string;
  readonly business_date: string;
  readonly state: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'closed';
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
  readonly as_of_decision_id: string;
}

export interface OrderList {
  readonly orders: readonly PurchaseOrderRow[];
  readonly next_before: string | null;
}

/** An order goes to one facility (P1): every read names it, as stock's do. */
export interface OrderQuery {
  readonly facilityId: string;
  readonly state?: PurchaseOrderRow['state'] | null;
  readonly before?: string | null;
  readonly limit?: number;
}

/** One line of an order, with what has arrived and what is still to come, in its own pack. Quantities are TEXT. */
export interface PurchaseOrderLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly supplier_item_id: string;
  readonly quantity: string;
  readonly price_minor: number;
  readonly amount_minor: number;
  readonly received: string;
  readonly remaining: string;
}

/**
 * One decision about an order, oldest first. Built by 0023 as jsonb: its seq is a JSON
 * number and its moments PostgreSQL's text, unlike the list's (purchase-orders-db.ts).
 */
export interface OrderDecisionRow {
  readonly decision_id: string;
  readonly seq: number;
  readonly kind: 'order_raised' | 'order_approved' | 'order_rejected' | 'order_cancelled' | 'order_closed';
  readonly state: PurchaseOrderRow['state'];
  /** On a raise approved by the limit: the limit's decision. */
  readonly limit_decision_id: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
}

/** One receipt against an order: a stock decision, with the order lines it received and its reversal, if any. */
export interface ReceiptRow {
  readonly decision_id: string;
  readonly occurred_at: string;
  readonly business_date: string;
  readonly delivery_note: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly reversed_by_decision_id: string | null;
  readonly reversed_by: string | null;
  readonly reversed_at: string | null;
  readonly lines: readonly { readonly order_line_no: number; readonly quantity: string }[];
}

/** erp.get_purchase_order(): the order whole. */
export interface PurchaseOrder extends Omit<PurchaseOrderRow, 'seq' | 'line_count'> {
  readonly supplier_status: 'active' | 'retired';
  readonly lines: readonly PurchaseOrderLine[];
  readonly decisions: readonly OrderDecisionRow[];
  readonly receipts: readonly ReceiptRow[];
}

/** One decision about a facility's approval limit, newest first; `is_current` marks the stamp. */
export interface LimitDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'limit_set' | 'limit_cleared';
  /** Whole halalas before VAT, or null on a clearing. */
  readonly limit_minor: number | null;
  readonly currency: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly is_current: boolean;
}

export interface LimitHistory {
  readonly decisions: readonly LimitDecision[];
  readonly next_before: string | null;
}

/** A line as the edge takes it: a pack the supplier sells, a quantity as decimal text, a price in halalas. */
export interface OrderLineInput {
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly price_minor: number;
}

export interface RaiseOrderInput {
  readonly decision_id: string;
  readonly purchase_order_id: string;
  readonly facility_id: string;
  readonly supplier_id: string;
  readonly vat_rate_bp: number;
  readonly lines: readonly OrderLineInput[];
  readonly reason: string;
}

/** Approve, reject, cancel or close: which one is the path, never the body. */
export type OrderDecisionPath = 'approve' | 'reject' | 'cancel' | 'close';

export interface DecideOrderInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly reason: string;
}

/** A receipt line names its order line by number: it arrives in the pack ordered. */
export interface ReceiptLineInput {
  readonly line_no: number;
  readonly quantity: string;
  /** 'YYYY-MM-DD', the expiry on the label, sent only when typed: 0029 asks it of an item with a lot rule, and refuses it of any other. */
  readonly expiry_date?: string;
  /** The supplier's batch number on the label, sent only when typed (0110): optional on any line. */
  readonly supplier_lot?: string;
}

export interface ReceiveInput {
  readonly decision_id: string;
  readonly facility_id: string;
  /** When the goods arrived, with its offset, or null for now. */
  readonly received_at: string | null;
  readonly lines: readonly ReceiptLineInput[];
  readonly delivery_note: string | null;
}

/** A receipt's reversal names the receipt in the path only. */
export interface ReceiptReversalInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly reason: string;
  readonly override_reason: string | null;
}

/** A line sent back to the supplier: the receipt line's number and a quantity as typed, in that line's pack (0042). */
export interface ReturnLineInput {
  readonly receipt_line_no: number;
  readonly quantity: string;
}

/** A return to a supplier names its receipt in the path only (ADR-0052). */
export interface SupplierReturnInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly lines: readonly ReturnLineInput[];
  readonly reason: string;
  readonly override_reason: string | null;
}

/** A receipt line and what it may still send back (0042's erp.supplier_returnable()). */
export interface ReturnableLine {
  readonly receipt_line_no: number;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly unit_key: string;
  readonly factor: string;
  /** Decimal text in the receipt line's pack. */
  readonly received: string;
  readonly returned: string;
  readonly returnable: string;
  /** Whole halalas per pack, before VAT. */
  readonly price_minor: number;
  readonly reversed: boolean;
}

/** A return made at a facility (0042's erp.supplier_returns()). */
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
  /** Whole halalas before VAT: what the supplier owes back at the price bought. */
  readonly credit_minor: number;
  readonly lines: readonly {
    readonly line_no: number; readonly receipt_line_no: number; readonly item_unit_id: string; readonly code: string;
    readonly name_en: string; readonly name_ar: string; readonly unit_key: string; readonly quantity: string;
  }[];
}

export interface SetLimitInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly limit_minor: number;
  readonly currency: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

export interface ClearLimitInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/**
 * An item and the warehouse or factory that supplies branches with it, as
 * erp.replenishment_sources() returns it (0024, O1). `as_of_decision_id` is null only when
 * the item has NEVER had a source; a cleared one keeps the clearing's stamp.
 */
export interface SourceRow {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: 'active' | 'retired';
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_type: 'warehouse' | 'factory' | null;
  readonly facility_name_en: string | null;
  readonly facility_name_ar: string | null;
  readonly as_of_decision_id: string | null;
  readonly decided_at: string | null;
}

export interface SourceList {
  readonly sources: readonly SourceRow[];
  readonly next_after: string | null;
}

/** Sources are a master: read at the facility worked at, or organisation-wide (null). */
export interface SourceQuery {
  readonly facilityId: string | null;
  /** Only the items this warehouse or factory supplies. */
  readonly suppliedBy?: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

/** One decision about an item's source, newest first; `is_current` marks the stamp. */
export interface SourceDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'source_set' | 'source_cleared';
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly is_current: boolean;
}

export interface SourceHistory {
  readonly decisions: readonly SourceDecision[];
  readonly next_before: string | null;
}

/** The item is named in the path; the facility is `supplied_by`, never read as where the person works. */
export interface SetSourceInput {
  readonly decision_id: string;
  readonly supplied_by: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

export interface ClearSourceInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/**
 * A warehouse or factory and its cut-off, as erp.order_cutoffs() returns it (0024, O2):
 * 'HH:MM' at the facility, in its own time zone, or null when it has none.
 */
export interface CutoffRow {
  readonly facility_id: string;
  readonly code: string;
  readonly facility_type: 'warehouse' | 'factory';
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'open' | 'closed';
  readonly tz_name: string;
  readonly cutoff: string | null;
  readonly as_of_decision_id: string | null;
  readonly decided_at: string | null;
}

export interface CutoffList {
  readonly cutoffs: readonly CutoffRow[];
  readonly next_after: string | null;
}

export interface CutoffQuery {
  readonly facilityId: string | null;
  readonly after?: string | null;
  readonly limit?: number;
}

/** One decision about a facility's cut-off, newest first; `is_current` marks the stamp. */
export interface CutoffDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'cutoff_set' | 'cutoff_cleared';
  readonly cutoff: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly is_current: boolean;
}

export interface CutoffHistory {
  readonly decisions: readonly CutoffDecision[];
  readonly next_before: string | null;
}

/** The facility is named in the path; the cut-off is 'HH:MM' text. */
/** One branch and its closing time, as erp.branch_closings() answers it (0070, ADR-0080). */
export interface BranchClosingRow {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'open' | 'closed';
  readonly tz_name: string;
  /** 'HH:MM' in the branch's zone, or null: no closing time, so no stock there yet. */
  readonly closing: string | null;
  readonly as_of_decision_id: string | null;
  readonly effective_at: string | null;
  /** 'YYYY-MM-DD': the business day the branch is in now, or null with no closing time. */
  readonly business_day: string | null;
}

export interface SetBranchClosingInput {
  readonly decision_id: string;
  readonly closing: string;
  /** The branch's stamp as read, or null for one that never had a closing time. */
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

/** One branch's till sales switch (erp.till_deductions(), 0076, W3-F). */
export interface TillDeductionRow {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** 'YYYY-MM-DD', the business day till sales come off from, or null while off. */
  readonly starts_on: string | null;
  /** The decision in force, or null for a branch whose switch was never set. */
  readonly as_of_decision_id: string | null;
}

export interface SetTillDeductionInput {
  readonly decision_id: string;
  /** A business day to switch on from, or null to stop. */
  readonly starts_on: string | null;
  /** The switch's stamp as read, or null for one never set. */
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

export interface SetCutoffInput {
  readonly decision_id: string;
  readonly cutoff: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

export interface ClearCutoffInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/**
 * A branch's par for an item, as erp.par_levels() returns it (0024, O4): in the base unit
 * and as entered, with the facility that supplies the item now. Quantities are decimal TEXT.
 */
export interface ParRow {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: 'active' | 'retired';
  readonly par: string;
  readonly source_facility_id: string | null;
  readonly as_of_decision_id: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly decided_at: string;
}

export interface ParList {
  readonly pars: readonly ParRow[];
  readonly next_after: string | null;
}

/** A branch's pars, read at the branch, at a facility that supplies it, or organisation-wide (null). */
export interface ParQuery {
  readonly facilityId: string | null;
  readonly branchId: string;
  readonly after?: string | null;
  readonly limit?: number;
}

/** One decision about an item's par at a branch, newest first; `is_current` marks the stamp. */
export interface ParDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'par_set' | 'par_cleared';
  readonly item_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  readonly quantity: string | null;
  readonly par: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  readonly is_current: boolean;
}

export interface ParHistory {
  readonly decisions: readonly ParDecision[];
  readonly next_before: string | null;
}

/**
 * A par, in a pack, against the stamp read. The branch is named in the path; `facility_id`
 * is where it is set from: the facility that supplies the item, or null for the organisation.
 */
export interface SetParInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

/** The branch and the item are named in the path only. */
export interface ClearParInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** What a par's clear names in its path: the branch it is for, and its item. */
export interface ParPath {
  readonly branchId: string;
  readonly itemId: string;
}

// --- module 10: branch orders (0026) ---------------------------------------------

/** Where the phone is, as decimal text each: the browser's reading, never kept (B6). */
export interface Position {
  readonly latitude: string;
  readonly longitude: string;
  /** Metres, as the browser reports its accuracy. */
  readonly accuracy_m: string;
}

export type BranchOrderState = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'dispatched' | 'received';

/** One order, as erp.branch_orders() lists it. */
export interface BranchOrderRow {
  readonly branch_order_id: string;
  /** Decimal text: what the list pages by. */
  readonly seq: string;
  readonly number: string;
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
  /** Whole halalas, at the price the order was placed at. */
  readonly total_minor: number;
  readonly currency: string;
  readonly placed_by: string;
  readonly placed_at: string;
  readonly as_of_decision_id: string;
}

export interface BranchOrderList {
  readonly orders: readonly BranchOrderRow[];
  readonly next_before: string | null;
}

/** One line in force on an order, at the price the order was placed at. */
export interface BranchOrderLineRow {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly price_minor: number;
  readonly amount_minor: number;
}

export interface BranchOrderDecision {
  readonly decision_id: string;
  readonly seq: number;
  readonly kind: string;
  readonly state: BranchOrderState;
  /** Whether this decision stated the order's lines: a placing, a change, an approval that changed them. */
  /**
   * Whether the decision recorded lines: every placing, change and approval does, 0026
   * copying the lines in force into an approval made as it stands. So it never says an
   * approval changed them, and no screen shows it as if it did (found writing the staff
   * testing pack).
   */
  readonly lines_stated: boolean;
  readonly stock_decision_id: string | null;
  readonly reverses_decision_id: string | null;
  readonly note: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
}

export interface BranchReceiptLineRow {
  readonly line_no: number;
  readonly quantity: string;
  readonly short_quantity: string;
  readonly damaged_quantity: string;
  readonly received_quantity: string;
}

export interface BranchReceipt {
  readonly decision_id: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly stock_decision_id: string | null;
  readonly note: string | null;
  readonly reversed_by_decision_id: string | null;
  readonly reversed_by: string | null;
  readonly reversed_at: string | null;
  readonly lines: readonly BranchReceiptLineRow[];
}

/** A delivery photo's type, as 0045 checks it by its bytes. */
export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

/** A photo as the edge lists it, without its bytes. */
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

/** One photo whole, as the edge answers it. */
export interface DeliveryPhoto {
  readonly photo_id: string;
  readonly content_type: PhotoType;
  readonly sha256: string;
  readonly content_base64: string;
}

export interface AddDeliveryPhotoInput {
  readonly photo_id: string;
  readonly facility_id: string | null;
  readonly receipt_decision_id: string;
  readonly content_type: PhotoType;
  readonly content_base64: string;
}

/** One order whole, as erp.get_branch_order() reads it. */
export interface BranchOrder {
  readonly branch_order_id: string;
  readonly number: string;
  readonly business_date: string;
  readonly for_date: string;
  readonly cutoff_decision_id: string | null;
  readonly state: BranchOrderState;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly total_minor: number;
  readonly currency: string;
  readonly placed_by: string;
  readonly placed_at: string;
  readonly lines_decision_id: string;
  /** The stamp a change or an approval is made against. */
  readonly as_of_decision_id: string;
  readonly lines: readonly BranchOrderLineRow[];
  readonly decisions: readonly BranchOrderDecision[];
  readonly receipts: readonly BranchReceipt[];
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
  readonly factor: string;
  /** Whole halalas now, or null where the pack has no price and cannot be ordered. */
  readonly price_minor: number | null;
  /** The branch's par in the base unit, or null. */
  readonly par: string | null;
}

/** Read where the person works: a branch, the facility that supplies it, or the organisation (null). */
export interface BranchOrderQuery {
  readonly facilityId: string | null;
  readonly state?: BranchOrderState | null;
  readonly before?: string | null;
  readonly limit?: number;
}

export interface CatalogueQuery {
  readonly facilityId: string | null;
  readonly branchId: string;
  readonly supplierId: string;
}

/** A line as an order states it: a pack and a quantity of packs as decimal text. No price: 0026's. */
export interface BranchOrderLineInput {
  readonly item_unit_id: string;
  readonly quantity: string;
}

export interface BranchReceiptLineInput {
  readonly line_no: number;
  readonly short_quantity: string;
  readonly damaged_quantity: string;
}

/**
 * Every write states where it acts from: a facility, or null for the organisation, never
 * left out (the edge refuses one that is).
 */
export interface PlaceBranchOrderInput {
  readonly decision_id: string;
  readonly branch_order_id: string;
  readonly facility_id: string | null;
  readonly branch_id: string;
  readonly supplier_id: string;
  readonly lines: readonly BranchOrderLineInput[];
  readonly note: string | null;
  readonly position: Position | null;
}

/** The order is named in the path only. */
export interface ChangeBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly expected_decision_id: string;
  readonly lines: readonly BranchOrderLineInput[];
  readonly note: string | null;
  readonly position: Position | null;
}

export interface ApproveBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly expected_decision_id: string;
  /** Stated whole (B7), or null to approve the order as it stands. */
  readonly lines: readonly BranchOrderLineInput[] | null;
  readonly note: string | null;
}

export interface RejectBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly note: string;
}

export interface CancelBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly note: string;
  readonly position: Position | null;
}

export interface DispatchBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly note: string | null;
  readonly override_reason: string | null;
}

export interface ReceiveBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly lines: readonly BranchReceiptLineInput[];
  readonly note: string | null;
  readonly position: Position | null;
}

/** A dispatch or a receipt reversed, through its order, which the path names. */
export interface ReverseBranchOrderInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly note: string;
  readonly override_reason: string | null;
}

/** One branch's receipts of one pack from one supplier in a period (0027, erp.branch_order_item_summary()). */
export interface BranchOrderSummaryRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text: base units in one pack. */
  readonly factor: string;
  readonly order_count: number;
  /** Decimal text, in the pack: sent less short less damaged (ADR-0035 R2). */
  readonly received_quantity: string;
  /** Decimal text, in the item's base unit. */
  readonly received_base_quantity: string;
  /** Whole halalas, at each line's own price. */
  readonly value_minor: number;
  readonly currency: string;
}

/** 0037's cards (ADR-0040), in its order. */
export type HomeCardKey =
  | 'branch_orders_pending' | 'branch_orders_approved' | 'branch_orders_dispatched' | 'branch_orders_placed_today'
  | 'purchase_orders_pending' | 'purchase_orders_approved' | 'stock_low' | 'lots_due' | 'lots_expired'
  | 'production_today' | 'branch_orders_received' | 'items_unorderable' | 'items_unsupplied';

/** One home card (erp.home_cards()): a count, the oldest of what it counts, and its value in halalas. */
export interface HomeCard {
  readonly card: HomeCardKey;
  readonly total: number;
  /** A moment with its offset, or null where the card has none. */
  readonly oldest_at: string | null;
  /** Whole halalas, or null where the card has no value. */
  readonly value_minor: number | null;
  readonly currency: string | null;
}

/** 0044's figures, in its order (ADR-0053). */
export type ManagementFigureKey = 'sales' | 'branch_orders_received' | 'purchases' | 'losses' | 'stock_value';

/** One figure of the dashboard: this month to the day asked, against the same days last month. */
export interface ManagementFigure {
  readonly figure: ManagementFigureKey;
  /** Whole halalas. */
  readonly this_minor: number;
  readonly last_minor: number;
  /** True where the figure leaves out something its page points to. */
  readonly partial: boolean;
  /** 'YYYY-MM-DD', each period from its first day up to the day after its last. */
  readonly this_from: string;
  readonly this_to: string;
  readonly last_from: string;
  readonly last_to: string;
  readonly currency: string;
}

/** Where the home is read from (null: the organisation), and the month, its first day, or null to leave receipts out. */
export interface HomeQuery {
  readonly facilityId: string | null;
  readonly month: string | null;
}

/** One branch's orders received in a period (0027, erp.branch_order_branch_totals()). */
export interface BranchOrderTotalRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly order_count: number;
  readonly line_count: number;
  /** Lines priced at nothing. */
  readonly unpriced_line_count: number;
  readonly value_minor: number;
  readonly currency: string;
}

/** One branch's stock figures, side by side and never one score (0077, owner answer W3-G). */
export interface BranchScorecardRow {
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: string;
  /** Business days of the period that have closed under a closing time. */
  readonly days_closed: number;
  /** Closing counts made on those days. */
  readonly closing_counts: number;
  /** Whole halalas at the transfer price (W3-H): waste, damage and expiry, net of reversals. */
  readonly written_off_minor: number;
  /** Whole halalas: usage between closing counts that nothing recorded explains; below nothing where more was found. */
  readonly unexplained_minor: number;
  /** Whole halalas, at each order line's own price: what deliveries brought short or damaged. */
  readonly shortfall_minor: number;
  /** Items counted at nothing because no pack of theirs had a transfer price. */
  readonly unpriced_items: number;
  readonly currency: string;
}

/** One branch's 100-point score (0310, ADR-0310): the Spicy Meal ERP's, which the owner chose (Q4). */
export interface BranchScoreRow {
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: string;
  readonly orders: number;
  readonly received_minor: number;
  readonly written_off_minor: number;
  /** Waste as a share of received, in tenths of a percent; null where nothing was received. */
  readonly waste_permille: number | null;
  readonly deliveries: number;
  readonly deliveries_with_difference: number;
  readonly closing_counts: number;
  readonly counts_needed: number;
  readonly rejected: number;
  readonly lost_waste: number;
  readonly lost_differences: number;
  readonly lost_no_count: number;
  readonly lost_rejected: number;
  /** null: nothing happened at the branch, so it is not scored. */
  readonly score: number | null;
}

/** The scorecard's period: organisation-wide, so it names no facility (W3-I). */
export interface BranchScorecardQuery {
  readonly from: string;
  readonly to: string;
}

/**
 * A report's period, read where the person works: a warehouse or factory, or the organisation
 * (null). `from` is the first day and `to` the day after the last, both 'YYYY-MM-DD'; neither
 * is ever left for the edge to default.
 */
export interface BranchOrderReportQuery {
  readonly facilityId: string | null;
  readonly from: string;
  readonly to: string;
}

export interface BranchOrderSummaryQuery extends BranchOrderReportQuery {
  /** One branch, or null for every branch the report reaches. */
  readonly branchId: string | null;
}

/** One line a recipe or a batch states (0028): a pack by id and a quantity as decimal text, nothing else. */
export interface ProductionLineInput {
  readonly item_unit_id: string;
  /** Decimal text in the pack; "0" only on a batch's line of a recipe item. */
  readonly quantity: string;
}

/** One item with a recipe, as erp.recipes() lists it: the version in force, and the next one set ahead. */
export interface RecipeRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly item_status: string;
  /** The version in force; null where only one set ahead stands. */
  readonly recipe_id: string | null;
  readonly yield_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  readonly yield_quantity: string | null;
  readonly yield_base: string | null;
  readonly effective_from: string | null;
  readonly line_count: number;
  readonly next_recipe_id: string | null;
  readonly next_effective_from: string | null;
}

/** One line of a version, as 0028's jsonb answers it. Quantities are decimal text. */
export interface RecipeLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
}

/** One version of an item's recipe, newest moment first (erp.item_recipes()). */
export interface RecipeVersion {
  readonly recipe_id: string;
  readonly yield_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly yield_quantity: string;
  readonly yield_base: string;
  readonly effective_from: string;
  readonly status: 'active' | 'withdrawn';
  readonly in_force: boolean;
  /** The decision that set it, or the one that withdrew it. */
  readonly as_of_decision_id: string;
  readonly set_by: string;
  readonly set_at: string;
  readonly set_reason: string;
  readonly set_decision_id: string;
  readonly lines: readonly RecipeLine[];
}

/** What a quantity of an item needs by the recipe in force, per line (erp.production_requirements()). */
export interface RequirementRow {
  readonly recipe_id: string;
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  /** The pack the recipe states the line in. */
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  /** In the base unit, decimal text. */
  readonly expected_base: string;
  /** What the factory holds now, in the base unit, decimal text. */
  readonly on_hand: string;
}

/** One batch, as erp.production_batches() lists it. */
export interface ProductionBatchRow {
  readonly batch_id: string;
  readonly business_date: string;
  readonly produced_at: string;
  readonly state: 'recorded' | 'reversed';
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly recipe_id: string;
  readonly line_count: number;
  readonly recorded_by: string;
  readonly as_of_decision_id: string;
}

/** One line of a batch: what was used beside what its recipe expected, in the base unit (MFG-006). */
export interface BatchLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly expected_base_quantity: string;
  /** Used less expected, signed decimal text. */
  readonly variance_base_quantity: string;
}

export interface BatchDecision {
  readonly decision_id: string;
  readonly seq: number;
  readonly kind: 'batch_recorded' | 'batch_reversed';
  readonly state: 'recorded' | 'reversed';
  /** The stock decision it is: the same id (ADR-0036 §5). */
  readonly stock_decision_id: string;
  readonly reverses_decision_id: string | null;
  readonly note: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
}

/** One lot at a facility, as erp.stock_lots() lists it (the lots function, GET /lots). */
export interface LotRow {
  readonly lot_id: string;
  /** <item code>-<yymmdd>-<n>. */
  readonly code: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** 'YYYY-MM-DD': the business day it began. */
  readonly begun_on: string;
  /** 'YYYY-MM-DD', or null where unknown. */
  readonly expires_on: string | null;
  /** Decimal text, in the item's base unit. */
  readonly on_hand: string;
  readonly expiry_state: string;
  readonly days_left: number | null;
  readonly warning_days: number | null;
  /** The stock decision kind that began it, or 'opening'. */
  readonly begun_kind: string;
  readonly begun_decision_id: string | null;
  readonly as_of_decision_id: string;
  /** The supplier's batch number the receipt that began it stated, or null (0110). */
  readonly supplier_lot: string | null;
}

/** One line of a lot's story, as erp.lot_trace() answers it, oldest first (the lots function, GET /lots/{lot_id}/trace). */
export interface LotTraceRow {
  /** 'movement'; 'made_from', a lot this batch's lot was made from; 'went_into', a batch's lot it went into (MFG-008). */
  readonly relation: string;
  readonly lot_entry_id: string;
  readonly direction: 'in' | 'out';
  /** Decimal text, in the item's base unit. */
  readonly base_quantity: string;
  readonly decision_id: string;
  readonly kind: string;
  readonly occurred_at: string;
  /** 'YYYY-MM-DD'. */
  readonly business_date: string;
  readonly purchase_order_id: string | null;
  readonly branch_order_id: string | null;
  readonly batch_id: string | null;
  readonly other_lot_id: string | null;
  readonly other_lot_code: string | null;
}

/** One decision about an item's lot rule, newest first, as erp.lot_rule_history() answers it (GET /lots/rules/{item_id}). */
export interface LotRuleDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'lot_rule_set' | 'lot_rule_cleared';
  readonly warning_days: number | null;
  readonly shelf_life_days: number | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  /** The decision the rule stands on now: a set in force, or the clearing that left none. */
  readonly is_current: boolean;
}

/** A lot rule set: the item is named in the path, never here; no facility, since a rule is the item's organisation-wide (ADR-0037 §2). */
export interface SetLotRuleInput {
  readonly decision_id: string;
  readonly warning_days: number;
  /** Only for what a recipe makes; null for none. */
  readonly shelf_life_days: number | null;
  /** The newest decision the history marks, or null where the item never had one. */
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

/** A lot rule cleared: against the rule in force, never null. */
export interface ClearLotRuleInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One decision about an item's barcode, newest first (0300's erp.item_barcode_history(), ADR-0300). */
export interface ItemBarcodeDecision {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'barcode_set' | 'barcode_cleared';
  readonly barcode: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly recorded_at: string;
  /** The decision the barcode stands on now: a set in force, or the clearing that left none. */
  readonly is_current: boolean;
}

/** A barcode set: the item is named in the path, never here; no facility, since a barcode is the item's. */
export interface SetItemBarcodeInput {
  readonly decision_id: string;
  readonly barcode: string;
  /** The newest decision the history marks, or null where the item never had one. */
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

/** A barcode cleared: against the barcode in force, never null. */
export interface ClearItemBarcodeInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** What a scan named (0300 B3): the item, and what of it matched. */
export interface ScanMatch {
  readonly item_id: string;
  readonly matched_by: 'barcode' | 'item_code' | 'lot_code';
}

/** One batch's yield check (0036's erp.production_yield(), GET /production/yield; ADR-0044). */
export interface YieldRow {
  readonly batch_id: string;
  readonly business_date: string;
  readonly produced_at: string;
  readonly state: 'recorded' | 'reversed';
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly base_quantity: string;
  readonly line_count: number;
  readonly lines_off: number;
  readonly unplanned_lines: number;
  readonly worst_line_no: number | null;
  readonly worst_item_code: string | null;
  /** Signed decimal text to one place; null for an item the recipe does not name. */
  readonly worst_percent: string | null;
  readonly tolerance_percent: string;
  readonly flagged: boolean;
}

/** One batch whole (erp.get_production_batch()). */
export interface ProductionBatch {
  readonly batch_id: string;
  readonly facility_id: string;
  readonly business_date: string;
  readonly produced_at: string;
  readonly state: 'recorded' | 'reversed';
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly recipe_id: string;
  readonly recipe_effective_from: string;
  readonly recorded_by: string;
  readonly as_of_decision_id: string;
  readonly lines: readonly BatchLine[];
  readonly decisions: readonly BatchDecision[];
}

export interface SetRecipeInput {
  readonly decision_id: string;
  /** A factory, or null for the organisation: always stated. */
  readonly facility_id: string | null;
  readonly recipe_id: string;
  readonly yield_unit_id: string;
  readonly yield_quantity: string;
  readonly lines: readonly ProductionLineInput[];
  /** With Riyadh's offset, or null for now. */
  readonly effective_from: string | null;
  readonly reason: string;
}

export interface WithdrawRecipeInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly reason: string;
}

export interface RecordBatchInput {
  readonly decision_id: string;
  /** The factory: always named. */
  readonly facility_id: string;
  readonly batch_id: string;
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly lines: readonly ProductionLineInput[];
  readonly produced_at: string | null;
  readonly note: string | null;
  readonly override_reason: string | null;
}

export interface ReverseBatchInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly note: string;
  readonly override_reason: string | null;
}

export interface RequirementsQuery {
  /** The factory. */
  readonly facilityId: string;
  readonly itemUnitId: string;
  /** Decimal text, in the pack. */
  readonly quantity: string;
  /** The moment whose version is asked, with its offset; null for now. */
  readonly at: string | null;
}

/** A factory's batches over a period: the first day, and the day after the last, 'YYYY-MM-DD'. */
export interface ProductionBatchQuery {
  readonly facilityId: string;
  readonly from: string;
  readonly to: string;
}

// --- till sales (0031, module 18) ------------------------------------------------

/** One branch left out of a till file on purpose, by the file's own name for it (S6). */
export interface TillLeftOut {
  readonly label: string;
  readonly rows: number;
}

/** A till file as 0031 takes it: every row matched to a branch, amounts whole halalas, quantities text. */
export interface ImportTillSalesInput {
  readonly decision_id: string;
  readonly file_name: string;
  /** The VAT the amounts include, in basis points; 0 when they are net (S2). */
  readonly amounts_vat_bp: number;
  readonly rows: readonly {
    readonly line: number; readonly branch_id: string; readonly day: string; readonly code: string; readonly name?: string;
    readonly quantity: string; readonly amount_minor: number;
  }[];
  readonly left_out: readonly TillLeftOut[];
  readonly note: string | null;
}

/** What erp.import_till_sales() counted. */
export interface TillImportSummary {
  readonly decision_id: string;
  readonly rows: number;
  readonly lines: number;
  readonly days: number;
  readonly replaced_days: number;
  readonly new_products: number;
  readonly first_day: string;
  readonly last_day: string;
  readonly left_out_rows: number;
}

/** One import, newest first (erp.till_sales_imports()). */
export interface TillImportRow {
  readonly decision_id: string;
  readonly seq: string;
  readonly brand_id: string;
  readonly file_name: string;
  readonly amounts_vat_bp: number;
  readonly first_day: string;
  readonly last_day: string;
  readonly row_count: number;
  readonly line_count: number;
  readonly day_count: number;
  readonly standing_day_count: number;
  readonly amount_minor: number;
  readonly left_out: readonly TillLeftOut[];
  readonly left_out_row_count: number;
  readonly note: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly currency: string;
}

export interface TillImportPage {
  readonly imports: readonly TillImportRow[];
  readonly next_before: string | null;
}

/** One till product with the mapping in force on the day asked (erp.till_products()). */
export interface TillProductRow {
  readonly till_product_id: string;
  readonly brand_id: string;
  readonly code: string;
  readonly name: string;
  /** The import that first named it, or null where Lazywait's menu did (ADR-0146). */
  readonly first_decision_id: string | null;
  readonly first_seen_at: string;
  readonly mapping_decision_id: string | null;
  readonly mapping_effective_from: string | null;
  readonly mapping_line_count: number | null;
  readonly first_menu_sync_id: string | null;
  /** Its Lazywait menu price, VAT included, in whole halalas; null where the menu states none. */
  readonly menu_price_minor: number | null;
  readonly menu_category_name: string | null;
}

export interface TillProductPage {
  readonly products: readonly TillProductRow[];
  readonly next: { readonly after_code: string; readonly after_id: string } | null;
}

export interface TillProductQuery {
  /** The day whose mapping is shown, 'YYYY-MM-DD'; null for today in Riyadh. */
  readonly on: string | null;
  readonly unmappedOnly: boolean;
  readonly after: { readonly after_code: string; readonly after_id: string } | null;
}

/** One line of a mapping as 0031 answers it. */
export interface TillMappingLineRow {
  readonly line_no: number;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly base_unit_key: string;
}

/** One mapping decision about a product, newest day first (erp.till_product_mappings()). */
export interface TillMappingRow {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'mapping_set' | 'mapping_cleared';
  readonly effective_from: string;
  readonly in_force_today: boolean;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly lines: readonly TillMappingLineRow[] | null;
}

/** A mapping's line as the console sends it: a pack and a quantity, nothing else. */
export interface TillMappingLineInput {
  readonly item_unit_id: string;
  readonly quantity: string;
}

export interface SetTillMappingInput {
  readonly decision_id: string;
  /** The first sale day it counts for, 'YYYY-MM-DD'. */
  readonly effective_from: string;
  readonly lines: readonly TillMappingLineInput[];
  readonly reason: string;
}

export interface ClearTillMappingInput {
  readonly decision_id: string;
  readonly effective_from: string;
  readonly reason: string;
}

/** A period: the first day, and the day after the last. */
export interface TillPeriod {
  readonly from: string;
  readonly to: string;
}

export interface TillBranchRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly day_count: number;
  readonly amount_minor: number;
  readonly unmapped_amount_minor: number;
  readonly unmapped_line_count: number;
  readonly currency: string;
}

export interface TillProductSalesRow {
  readonly till_product_id: string;
  readonly code: string;
  readonly name: string;
  readonly quantity: string;
  readonly amount_minor: number;
  readonly unmapped_quantity: string;
  readonly currency: string;
}

export interface TillUsageRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly expected_base_quantity: string;
  readonly received_base_quantity: string;
  readonly difference_base_quantity: string;
}

// --- the Lazywait connection (0120, ADR-0120) -------------------------------------

/** One brand's connection to Lazywait (erp.lazywait_status()). Never a token. */
export interface LazywaitStatusRow {
  readonly brand_id: string;
  readonly brand_name_en: string;
  readonly brand_name_ar: string;
  readonly status: 'connected' | 'disconnected';
  readonly client_id: string | null;
  readonly connected_by: string | null;
  readonly connected_by_name_en: string | null;
  readonly connected_by_name_ar: string | null;
  readonly connected_at: string | null;
  readonly as_of_decision_id: string | null;
}

/** Where the administrator signs in at Lazywait, for a client the edge registered. */
export interface LazywaitConnectStart {
  readonly client_id: string;
  readonly authorize_url: string;
}

export interface LazywaitConnectStartInput {
  readonly redirect_uri: string;
  readonly state: string;
  readonly code_challenge: string;
}

export interface LazywaitConnectInput {
  readonly decision_id: string;
  readonly brand_id: string;
  readonly client_id: string;
  readonly code: string;
  readonly code_verifier: string;
  readonly redirect_uri: string;
}

export interface LazywaitDisconnectInput {
  readonly decision_id: string;
  readonly brand_id: string;
}

/** A branch as Lazywait lists it now. */
export interface LazywaitLiveBranch {
  readonly lazywait_branch_id: string;
  readonly name_en: string;
  readonly name_ar: string | null;
}

/** A Lazywait branch decided so far (erp.lazywait_branches()). */
export interface LazywaitDecidedRow {
  readonly lazywait_branch_id: string;
  readonly name_en: string;
  readonly name_ar: string | null;
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_name_en: string | null;
  readonly facility_name_ar: string | null;
  readonly as_of_decision_id: string;
  readonly decided_at: string;
}

export interface LazywaitBranchesAnswer {
  /** Whether the brand is connected: Lazywait's list is read only then. */
  readonly connected: boolean;
  readonly lazywait: readonly LazywaitLiveBranch[];
  readonly decided: readonly LazywaitDecidedRow[];
}

/** A branch matched (facility_id) or left out on purpose (null), stated against the decision read. */
export interface SetLazywaitBranchInput {
  readonly decision_id: string;
  readonly brand_id: string;
  readonly name_en: string;
  readonly name_ar: string | null;
  readonly facility_id: string | null;
  readonly expected_decision_id: string | null;
}

/** One night's pull of one day (erp.lazywait_pulls()), newest first. */
export interface LazywaitPullRow {
  readonly seq: string;
  readonly pull_id: string;
  readonly sales_day: string;
  readonly outcome: string;
  readonly import_decision_id: string | null;
  readonly reason: string | null;
  readonly branch_count: number;
  readonly left_out_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export interface LazywaitPullPage {
  readonly pulls: readonly LazywaitPullRow[];
  readonly next_before: string | null;
}

/** One night's staff sync of one brand (erp.lazywait_staff_syncs(), ADR-0121), newest first. */
export interface LazywaitStaffSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: string | null;
  readonly staff_count: number;
  readonly added_count: number;
  readonly linked_count: number;
  readonly switched_off_count: number;
  readonly switched_on_count: number;
  readonly skipped_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export interface LazywaitStaffSyncPage {
  readonly syncs: readonly LazywaitStaffSyncRow[];
  readonly next_before: string | null;
}

/** What one staff sync did to one Lazywait employee (erp.lazywait_staff_lines()). */
export interface LazywaitStaffLineRow {
  readonly line_no: number;
  readonly lazywait_employee_id: string;
  readonly outcome: 'added' | 'linked' | 'switched_off' | 'switched_on' | 'skipped';
  readonly reason: string | null;
  readonly person_id: string | null;
  readonly employee_number: string | null;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
}

/** One night's supplier sync of one brand (erp.lazywait_supplier_syncs(), ADR-0140), newest first. */
export interface LazywaitSupplierSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: string | null;
  readonly supplier_count: number;
  readonly added_count: number;
  readonly linked_count: number;
  readonly retired_count: number;
  readonly reinstated_count: number;
  readonly skipped_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export interface LazywaitSupplierSyncPage {
  readonly syncs: readonly LazywaitSupplierSyncRow[];
  readonly next_before: string | null;
}

/** What one supplier sync did to one Lazywait supplier (erp.lazywait_supplier_lines()). */
export interface LazywaitSupplierLineRow {
  readonly line_no: number;
  readonly lazywait_supplier_id: string;
  readonly outcome: 'added' | 'linked' | 'retired' | 'reinstated' | 'skipped';
  readonly reason: string | null;
  readonly supplier_id: string | null;
  readonly code: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
}

/** One night's read of one brand's raw materials (erp.lazywait_raw_material_syncs(), ADR-0141), newest first. */
export interface LazywaitRawMaterialSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: string | null;
  readonly material_count: number;
  readonly new_count: number;
  readonly changed_count: number;
  readonly gone_count: number;
  readonly back_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export interface LazywaitRawMaterialSyncPage {
  readonly syncs: readonly LazywaitRawMaterialSyncRow[];
  readonly next_before: string | null;
}

/** One night's read of one brand's menu (erp.lazywait_menu_syncs(), ADR-0146), newest first. */
export interface LazywaitMenuSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: string | null;
  readonly item_count: number;
  /** A search answered its full 100, so some menu items may wait for their first sale. */
  readonly capped: boolean;
  readonly new_count: number;
  readonly changed_count: number;
  readonly products_added: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export interface LazywaitMenuSyncPage {
  readonly syncs: readonly LazywaitMenuSyncRow[];
  readonly next_before: string | null;
}

/** One raw material on a brand's review list (erp.lazywait_raw_materials(), ADR-0141). */
export interface LazywaitRawMaterialRow {
  readonly lazywait_raw_material_id: string;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly unit_name: string | null;
  /** False once Lazywait no longer lists it. */
  readonly listed: boolean;
  readonly state: 'pending' | 'added' | 'linked' | 'skipped';
  /** The latest review, which the next one states; null where none was made. */
  readonly decision_id: string | null;
  readonly item_id: string | null;
  readonly item_code: string | null;
  readonly item_name_en: string | null;
  readonly item_name_ar: string | null;
  readonly decided_by: string | null;
  readonly decided_at: string | null;
}

/**
 * One review, as sent (ADR-0141's edge addendum): the stamp read and the reason always stated,
 * null for none; an item for a link or an addition; an addition's fields only on an addition,
 * a pack's factor as decimal text.
 */
export type ReviewRawMaterialInput = {
  readonly decision_id: string;
  readonly brand_id: string;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
} & (
  | { readonly outcome: 'skipped' | 'reopened' }
  | { readonly outcome: 'linked'; readonly item_id: string }
  | {
      readonly outcome: 'added'; readonly item_id: string; readonly code: string; readonly item_kind: string;
      readonly base_unit_key: string; readonly name_en: string; readonly name_ar: string;
      readonly pack_unit_key: string | null; readonly pack_factor: string | null;
    }
);

// --- cash purchases (0034, module 15) ------------------------------------------

/** One line of a cash purchase as sent: a pack, a quantity as decimal text, what was paid in whole halalas, and the label's expiry where the item expires. */
export interface CashPurchaseLineInput {
  readonly item_unit_id: string;
  readonly quantity: string;
  readonly amount_minor: number;
  /** Whether the slip showed VAT on this line: costing takes 15% out where it did (0039). Always stated. */
  readonly vat_included: boolean;
  /** 'YYYY-MM-DD', sent only when typed: 0020's seam asks it of an item with a lot rule, and refuses it of any other. */
  readonly expiry_date?: string;
}

/** One cash purchase as erp.cash_purchases() lists it, newest first. */
export interface CashPurchaseRow {
  readonly decision_id: string;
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

/** One line of a cash purchase as erp.get_cash_purchase() answers it. */
export interface CashPurchaseLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly base_quantity: string;
  /** Whole halalas. */
  readonly amount_minor: number;
  /** Whether the slip showed VAT on this line (0039); false for a line recorded before it. */
  readonly vat_included: boolean;
  /** The lot it began, 'YYYY-MM-DD', or null for an item with no lot rule. */
  readonly expires_on: string | null;
}

/** One cash purchase whole (erp.get_cash_purchase()). */
export interface CashPurchase extends CashPurchaseRow {
  readonly facility_id: string;
  readonly recorded_at: string;
  readonly reversed_at: string | null;
  readonly reversal_reason: string | null;
  readonly lines: readonly CashPurchaseLine[];
}

/** One item on a day's sheet (erp.stock_day()): what it held when the day began and ended, and what moved, in its base unit. */
export interface StockDayRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly opening: string;
  readonly closing: string;
  readonly moved: readonly { readonly kind: string; readonly direction: 'in' | 'out'; readonly base_quantity: string }[];
}

export interface RecordCashPurchaseInput {
  /** The purchase's id too: a cash purchase is the stock decision it records. */
  readonly decision_id: string;
  /** A warehouse or a factory: always named. */
  readonly facility_id: string;
  readonly supplier_id: string;
  /** With Riyadh's offset, or null for now. */
  readonly bought_at: string | null;
  readonly lines: readonly CashPurchaseLineInput[];
  readonly slip_number: string | null;
}

export interface ReverseCashPurchaseInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly reason: string;
  readonly override_reason: string | null;
}

/** A facility's cash purchases over a period: the first day, and the day after the last, 'YYYY-MM-DD'. */
export interface CashPurchaseQuery {
  readonly facilityId: string;
  readonly from: string;
  readonly to: string;
}

/** The sources 0037's change log reads, one a call (ADR-0045), in the order the page lists them. */
export const CHANGE_LOG_SOURCES = [
  'item', 'supplier', 'transfer_price', 'facility', 'stock', 'stock_minimum', 'purchase_order', 'purchase_limit',
  'production', 'recipe', 'lot_rule', 'replenishment_source', 'order_cutoff',
] as const;
export type ChangeLogSource = (typeof CHANGE_LOG_SOURCES)[number];

/** One recorded decision, as erp.change_log() answers it. */
export interface ChangeLogRow {
  readonly source: ChangeLogSource;
  readonly decision_id: string;
  readonly kind: string;
  readonly decided_at: string;
  /** decided_at to the microsecond, in UTC: what the next page resumes after. Never a Date. */
  readonly cursor_at: string;
  /** An id: names are read here, as every history does (SUP-007). */
  readonly actor_id: string;
  readonly record_id: string;
  readonly record_code: string | null;
  readonly record_name_en: string | null;
  readonly record_name_ar: string | null;
  readonly facility_id: string | null;
  readonly reason: string | null;
}

export interface ChangeLogQuery {
  readonly facilityId: string | null;
  readonly source: ChangeLogSource;
  /** The first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
  readonly search: string | null;
  readonly mineOnly: boolean;
  /** The last row shown, or null for the first page. */
  readonly before: { readonly at: string; readonly id: string } | null;
  readonly limit: number;
}

// --- roles and people (0060, ADR-0070) ------------------------------------------------

/** One permission: an action on a capability. */
export interface RolePermission {
  readonly capability_key: string;
  readonly action: string;
}

/** A role as erp.list_roles() answers it. */
export interface RoleRow {
  readonly role_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly protected: boolean;
  readonly status: 'active' | 'retired';
  /** Active people holding it anywhere. */
  readonly holders: number;
  /** Every assignment of it, whatever its holder's status: a role is retired only at none (R3). */
  readonly assignments: number;
  readonly permissions: readonly RolePermission[];
  /** Its latest decision; null for a role a migration or the seed made, never changed here. */
  readonly last_decision_id: string | null;
}

/** A capability a role's permissions are ticked against, with its state organisation-wide. */
export interface CapabilityRow {
  readonly capability_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly protected: boolean;
  readonly state: string;
}

export interface RolesData {
  readonly roles: readonly RoleRow[];
  readonly capabilities: readonly CapabilityRow[];
}

/** A capability's state at one facility that has its own (0172). */
export interface CapabilityFacilityState {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly state: string;
  readonly decision_id: string;
}

/** A capability as the switches page reads it (0172): its state organisation-wide and where it differs. */
export interface CapabilitySwitchRow {
  readonly capability_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly protected: boolean;
  readonly requirement_refs: readonly string[];
  readonly state: string;
  /** The decision in force organisation-wide; null where none was ever taken (hidden). */
  readonly decision_id: string | null;
  readonly facilities: readonly CapabilityFacilityState[];
  readonly depends_on: readonly string[];
  readonly needed_by: readonly string[];
}

/** An open facility a state may be set at. */
export interface CapabilityFacility {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly facility_type: string;
}

export interface CapabilitiesData {
  readonly capabilities: readonly CapabilitySwitchRow[];
  readonly facilities: readonly CapabilityFacility[];
}

export interface CapabilityDecision {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_name_en: string | null;
  readonly facility_name_ar: string | null;
  readonly state: string;
  readonly reason: string;
  readonly actor_type: 'administrator' | 'system';
  readonly actor_name_en: string | null;
  readonly actor_name_ar: string | null;
  readonly decided_at: string;
}

/** One decision at one scope: `facility_id` null for organisation-wide, the stamp read, null for none. */
export interface SetCapabilityStateInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly state: string;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

export interface RoleDecision {
  readonly decision_id: string;
  readonly kind: 'role_created' | 'role_renamed' | 'permissions_changed' | 'role_retired';
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly actor_name_en: string;
  readonly actor_name_ar: string;
  readonly decided_at: string;
  readonly changes: readonly (RolePermission & { readonly change: 'granted' | 'revoked' })[];
}

/** A role a person holds: organisation-wide where facility_id is null. */
export interface PersonRole {
  readonly role_key: string;
  readonly facility_id: string | null;
  readonly as_of_decision_id: string;
}

export interface PersonRow {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly status: 'active' | 'suspended' | 'terminated';
  readonly primary_facility_id: string | null;
  readonly roles: readonly PersonRole[];
}

export interface CreateRoleInput {
  readonly decision_id: string;
  readonly role_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly permissions: readonly RolePermission[];
  readonly reason: string;
}

export interface RenameRoleInput {
  readonly decision_id: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly reason: string;
}

export interface ChangeRolePermissionsInput {
  readonly decision_id: string;
  readonly granted: readonly RolePermission[];
  readonly revoked: readonly RolePermission[];
  readonly reason: string;
}

export interface RetireRoleInput {
  readonly decision_id: string;
  readonly reason: string;
}

/** A role given or taken: `facility_id` is always stated, null for organisation-wide. */
export interface RoleAssignmentInput {
  readonly decision_id: string;
  readonly role_key: string;
  readonly facility_id: string | null;
  readonly reason: string;
}

export interface ApiConfig {
  /** The functions' base, e.g. `http://127.0.0.1:54321/functions/v1`. No trailing slash needed. */
  readonly base: string;
  readonly fetch: Fetch;
  /** The current session's token, or null when nobody is signed in. */
  readonly token: () => string | null;
}

// --- costing (module 16; 0033) ---------------------------------------------------

/**
 * What an item held at a warehouse or factory is worth, as erp.stock_valuation() lists it
 * (0033): its balance in the base unit as decimal TEXT, its value in whole halalas, and its
 * moving average per base unit as decimal TEXT of halalas, null where it has never had a cost
 * there (C3). `cost_decision_id` is the latest cost a person set there: a set's stamp.
 */
export interface ValuationRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: 'active' | 'retired';
  readonly on_hand: string;
  readonly value_minor: number;
  readonly unit_cost: string | null;
  readonly has_cost: boolean;
  readonly cost_decision_id: string | null;
  readonly as_of_cost_entry_id: string;
  readonly updated_at: string;
}

/**
 * What one item lost at one facility in a period for one reason, as erp.stock_losses() answers
 * it (0040, ADR-0050): net of reversals, its quantity as decimal TEXT in the base unit and its
 * value in whole halalas at the cost it took out; the part lost while it had no cost apart.
 */
export interface LossRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly reason: 'waste' | 'damage' | 'expiry' | 'count_shortfall';
  readonly entries: number;
  readonly base_quantity: string;
  readonly value_minor: number;
  readonly unpriced_base_quantity: string;
}

/**
 * What one item with a recipe in force costs to make at a factory, against one pack a branch is
 * charged in, as erp.recipe_costs() answers it (0130, ADR-0042's step 1b addendum). Halalas are
 * whole numbers; a cost per base unit and a percentage are decimal TEXT; null where a recipe
 * line has no cost, or the item no price.
 */
export interface RecipeCostRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly recipe_id: string;
  readonly yield_unit_key: string;
  readonly yield_quantity: string;
  readonly yield_base: string;
  readonly line_count: number;
  readonly lines_without_cost: number;
  readonly batch_cost_minor: number | null;
  readonly unit_cost: string | null;
  readonly price_unit_id: string | null;
  readonly price_unit_key: string | null;
  readonly price_factor: string | null;
  readonly price_minor: number | null;
  readonly pack_cost_minor: number | null;
  readonly food_cost_percent: string | null;
}

/**
 * One ingredient a factory's standing batches used in a period, beside what their recipes
 * expected, valued at today's average, as erp.production_usage_cost() answers it (0130).
 */
export interface UsageCostRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly batch_count: number;
  readonly expected: string;
  readonly used: string;
  readonly difference: string;
  readonly unit_cost: string | null;
  readonly expected_value_minor: number | null;
  readonly used_value_minor: number | null;
  readonly difference_value_minor: number | null;
}

/** One item's stock at one facility at the end of a day, as known now: erp.stock_value_on() (0040). */
export interface ValueOnRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly on_hand: string;
  readonly value_minor: number;
  readonly has_cost: boolean;
}

/** One line of an item's cost card, as erp.stock_cost_history() answers it, newest first. */
export interface CostEntry {
  /** Decimal text of an int8: a page of older entries ends before it. */
  readonly cost_entry_id: string;
  readonly movement: 'in' | 'out' | 'cost_set';
  /** The stock decision's kind, or 'cost_set'. */
  readonly kind: string;
  readonly stock_decision_id: string | null;
  readonly cost_decision_id: string | null;
  readonly occurred_at: string;
  readonly base_quantity: string;
  readonly basis: string;
  readonly value_minor: number;
  readonly adjustment_minor: number;
  readonly on_hand_after: string;
  readonly value_after_minor: number;
  readonly unit_cost_after: string | null;
  readonly unit_key: string | null;
  readonly price_minor: number | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly costed_at: string;
}

/** A cost per pack, in whole halalas before VAT, at a named facility, against the cost read: null only where none ever was there. */
export interface SetCostInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly item_unit_id: string;
  readonly price_minor: number;
  readonly expected_decision_id: string | null;
  readonly reason: string;
}

// --- ordering help (0041, ADR-0051) ---------------------------------------------------

/** A suggested line for a branch order (erp.branch_order_quick_fill()): a pack and a quantity as decimal TEXT. */
export interface QuickFillRow {
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly quantity: string;
  readonly orders_read: number;
}

/** One item's suggested purchase (erp.purchase_suggestions()): quantities as decimal TEXT in the base unit. */
export interface SuggestionRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly used: string;
  readonly days: number;
  readonly daily_use: string;
  readonly on_hand: string;
  readonly on_order: string;
  readonly cover_days: number;
  readonly suggested: string;
  readonly supplier_item_id: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_name_en: string | null;
  readonly supplier_name_ar: string | null;
  readonly item_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  readonly suggested_packs: string | null;
}

/** A product ordered from a factory for a day (erp.production_plan()). */
export interface PlanRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly ordered: string;
  readonly orders: number;
  readonly on_hand: string;
  readonly to_make: string;
  readonly recipe_id: string | null;
}

/** What a day's plan uses, per ingredient (erp.production_plan_ingredients()). */
export interface PlanIngredientRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly needed: string;
  readonly on_hand: string;
  readonly short: string;
}

export interface ProductionPlan {
  readonly products: readonly PlanRow[];
  readonly ingredients: readonly PlanIngredientRow[];
}

// --- supplier invoices (module 21; 0050) ---------------------------------------------

/** One line of an invoice as sent: the order line it bills, a quantity as decimal text in that line's pack, a price per pack in whole halalas. */
export interface SupplierInvoiceLineInput {
  readonly line_no: number;
  readonly quantity: string;
  readonly price_minor: number;
}

/** An invoice against one order. No facility: finance is organisation-wide, and 0050 takes the order's. */
export interface RecordSupplierInvoiceInput {
  readonly decision_id: string;
  readonly supplier_invoice_id: string;
  readonly purchase_order_id: string;
  readonly number: string;
  readonly invoice_date: string;
  /** Stated: null asks for the supplier's payment terms. */
  readonly due_date: string | null;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly lines: readonly SupplierInvoiceLineInput[];
  readonly reason: string;
}

export interface DecideSupplierInvoiceInput {
  readonly decision_id: string;
  readonly reason: string;
}

/** An order that may be billed, as erp.purchase_orders_to_invoice() lists it. */
export interface InvoiceOrderRow {
  readonly purchase_order_id: string;
  readonly number: string;
  readonly facility_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly state: string;
  readonly business_date: string;
  readonly vat_rate_bp: number;
  readonly total_minor: number;
  readonly lines_to_bill: number;
}

/** One order line as erp.purchase_order_for_invoice() answers it: quantities as decimal text in its pack. */
export interface InvoiceOrderLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly ordered: string;
  readonly received: string;
  readonly invoiced: string;
  readonly price_minor: number;
}

/** An order whole, for billing it. */
export interface InvoiceOrder {
  readonly purchase_order_id: string;
  readonly number: string;
  readonly facility_id: string;
  readonly state: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly payment_terms_days: number;
  readonly currency: string;
  readonly vat_rate_bp: number;
  readonly lines: readonly InvoiceOrderLine[];
}

/** One invoice as erp.supplier_invoices() lists it, newest first. */
export interface SupplierInvoiceRow {
  /** Decimal text of an int8: an older page starts before it. */
  readonly seq: string;
  readonly supplier_invoice_id: string;
  readonly number: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  /** Null for an invoice on a contractor's bill (0108, ADR-0116). */
  readonly purchase_order_id: string | null;
  readonly purchase_order_number: string | null;
  readonly facility_id: string;
  readonly invoice_date: string;
  readonly due_date: string;
  readonly currency: string;
  readonly subtotal_minor: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly differs: boolean;
  readonly state: string;
  readonly recorded_by: string;
  readonly recorded_at: string;
  /** The contractor's bill and its job, where it stands on one instead of an order (0108). */
  readonly maintenance_contractor_bill_id: string | null;
  readonly maintenance_job_id: string | null;
  readonly maintenance_job_title: string | null;
}

export interface SupplierInvoiceLine {
  readonly line_no: number;
  readonly order_line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly unit_key: string;
  readonly quantity: string;
  readonly price_minor: number;
  readonly amount_minor: number;
  readonly order_price_minor: number;
  readonly available_quantity: string;
  readonly price_differs: boolean;
  readonly quantity_differs: boolean;
}

export interface SupplierInvoiceDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly state: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One invoice whole (erp.get_supplier_invoice()): what was billed, what it was checked against, and every decision. */
export interface SupplierInvoice {
  readonly supplier_invoice_id: string;
  readonly number: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  /** Null for an invoice on a contractor's bill (0108, ADR-0116). */
  readonly purchase_order_id: string | null;
  readonly purchase_order_number: string | null;
  readonly facility_id: string;
  readonly invoice_date: string;
  readonly due_date: string;
  readonly currency: string;
  readonly vat_rate_bp: number;
  readonly subtotal_minor: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly expected_vat_minor: number;
  readonly vat_differs: boolean;
  readonly total_differs: boolean;
  readonly state: string;
  readonly recorded_by: string;
  readonly recorded_at: string;
  readonly as_of_decision_id: string;
  readonly lines: readonly SupplierInvoiceLine[];
  readonly history: readonly SupplierInvoiceDecision[];
  /** 0108: the bill it stands on, its job and its amount; whether the total printed is not that amount. */
  readonly maintenance_contractor_bill_id: string | null;
  readonly maintenance_job_id: string | null;
  readonly maintenance_job_title: string | null;
  readonly bill_amount_minor: number | null;
  readonly bill_differs: boolean | null;
}

/** A contractor's bill waiting for a supplier invoice (0108's erp.maintenance_bills_to_invoice()). */
export interface BillToInvoice {
  readonly bill_id: string;
  readonly maintenance_job_id: string;
  readonly job_title: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly bill_number: string;
  readonly billed_on: string;
  /** Whole halalas, with VAT. */
  readonly amount_minor: number;
  readonly currency: string;
  readonly work_done: string;
  readonly copy_type: string | null;
  readonly recorded_at: string;
}

/** An invoice on a bill (0108): the bill is the path; its supplier, number and day are the bill's. */
export interface RecordInvoiceOnBillInput {
  readonly decision_id: string;
  readonly supplier_invoice_id: string;
  /** 'YYYY-MM-DD', or null for the contractor's terms after the day billed. */
  readonly due_date: string | null;
  /** Basis points: 1500 is 15%. */
  readonly vat_rate_bp: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly reason: string;
}

export interface SupplierInvoiceQuery {
  readonly state: string | null;
  readonly supplierId: string | null;
  readonly before: string | null;
  readonly limit: number;
}

/** A payment request as raised (0051): one invoice, an amount in halalas, a day to pay by or null for the invoice's due day. */
export interface RaisePaymentRequestInput {
  readonly decision_id: string;
  readonly payment_request_id: string;
  readonly supplier_invoice_id: string;
  readonly amount_minor: number;
  readonly pay_by: string | null;
  readonly reason: string;
  /** 0056: both named, every time (the owner, 2026-12-17). */
  readonly expense_category_id: string;
  readonly cost_centre_id: string;
}

/** Approve, reject or cancel: the request and the decision are the path. */
export interface DecidePaymentRequestInput {
  readonly decision_id: string;
  /** 0053: on an approval, whether the invoice's possible repeats were checked; false otherwise. */
  readonly repeat_checked: boolean;
  readonly reason: string;
}

/** Another invoice of the same supplier and total, dated within 30 days (0053): it may be the same bill. */
export interface PossibleRepeat {
  readonly supplier_invoice_id: string;
  readonly number: string;
  readonly invoice_date: string;
  readonly state: string;
}

/** A payment made by hand, marked paid: its day, its way, its reference or null. Nothing is sent anywhere. */
/** A part paid (0305): its id minted by the console; reference and reason stated, null for none. */
export interface RecordPaymentPartInput {
  readonly part_id: string;
  readonly amount_minor: number;
  readonly paid_on: string;
  readonly method: string;
  readonly reference: string | null;
  readonly reason: string | null;
}

/** What a part left (0305). */
export interface PaymentPartResult {
  readonly part_id: string;
  readonly paid_minor: number;
  readonly left_minor: number;
  readonly state: 'approved' | 'paid';
}

/** One part of a request, oldest first (0305). */
export interface PaymentPartRow {
  readonly part_id: string;
  readonly amount_minor: number;
  readonly paid_on: string;
  readonly method: string;
  readonly reference: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly voided: boolean;
  readonly void_reason: string | null;
  readonly counts: boolean;
}

export interface MarkPaymentRequestPaidInput {
  readonly decision_id: string;
  readonly paid_on: string;
  readonly method: string;
  readonly reference: string | null;
  readonly reason: string;
}

/** An invoice a request may be raised for (erp.supplier_invoices_to_pay()). */
export interface InvoiceToPay {
  readonly supplier_invoice_id: string;
  readonly number: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly invoice_date: string;
  readonly due_date: string;
  readonly currency: string;
  readonly total_minor: number;
  readonly requested_minor: number;
  readonly left_minor: number;
  readonly state: string;
  readonly possible_repeats: readonly PossibleRepeat[];
}

/** One request as erp.payment_requests() lists it, newest first. */
export interface PaymentRequestRow {
  readonly payment_request_id: string;
  readonly seq: string;
  /** The invoice it pays, or null for a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  /** 0055: the recurring payment raised for, its title and the day due; null for an invoice's. */
  readonly recurring_payment_id: string | null;
  readonly recurring_title: string | null;
  readonly due_on: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly pay_by: string;
  readonly state: string;
  readonly requested_by: string;
  readonly requested_at: string;
  readonly paid_on: string | null;
  /** 0056: the expense category and cost centre it is spent on. */
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
}

export interface PaymentRequestDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly state: string;
  readonly reason: string;
  readonly paid_on: string | null;
  readonly method: string | null;
  readonly reference: string | null;
  /** 0053: on an approval, the possible repeats its approver stated they checked. */
  readonly repeats_checked: readonly string[] | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One request whole (erp.get_payment_request()). */
export interface PaymentRequest {
  readonly payment_request_id: string;
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;

  /** The invoice's fields are null on a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly invoice_total_minor: number | null;
  readonly invoice_due_date: string | null;
  readonly recurring_payment_id: string | null;
  readonly recurring_title: string | null;
  readonly due_on: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly pay_by: string;
  readonly state: string;
  readonly requested_by: string;
  readonly requested_at: string;
  readonly as_of_decision_id: string;
  /** 0053: the invoice's possible repeats, read now. */
  readonly possible_repeats: readonly PossibleRepeat[];
  readonly history: readonly PaymentRequestDecision[];
}

export interface PaymentRequestQuery {
  readonly state: string | null;
  readonly before: string | null;
  readonly limit: number;
}

// --- drivers and deliveries (Wave 4, 0080, ADR-0090) -----------------------------------------------

export type DeliveryState = 'assigned' | 'unassigned' | 'loaded' | 'delivered';

/** A stop of a driver's usual route, in visiting order. */
export interface RouteStop {
  readonly stop_no: number;
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A driver and their usual route (erp.driver_routes()); route_decision_id is null for none ever set. */
export interface DriverRouteRow {
  readonly driver_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly route_decision_id: string | null;
  readonly stops: readonly RouteStop[];
}

/** One order on the dispatcher's board (erp.delivery_board()), with who carries it, if anyone. */
export interface DeliveryBoardRow {
  readonly branch_order_id: string;
  readonly number: string;
  readonly order_state: string;
  readonly for_date: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly driver_id: string | null;
  readonly driver_name_en: string | null;
  readonly driver_name_ar: string | null;
  readonly run_date: string | null;
  readonly stop_no: number | null;
  readonly delivery_state: DeliveryState | null;
  readonly loaded_at: string | null;
  readonly delivered_at: string | null;
  readonly as_of_decision_id: string | null;
}

/** One pack to pick for a driver's day (erp.picking_sheet()): quantity and orders as decimal text. */
export interface PickingLine {
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly quantity: string;
  readonly orders: string;
}

/** One line of a stop's order, as erp.my_deliveries() gives it: its quantity as text. */
export interface MyDeliveryLine {
  readonly line_no: number;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly quantity: string;
}

/** One stop of the driver's own day (erp.my_deliveries()). */
export interface MyDeliveryRow {
  readonly branch_order_id: string;
  readonly number: string;
  readonly order_state: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly stop_no: number;
  readonly delivery_state: DeliveryState;
  readonly loaded_at: string | null;
  readonly delivered_at: string | null;
  readonly lines: readonly MyDeliveryLine[];
}

/** One driver's figures over a period (erp.driver_performance()): counts as decimal text. */
export interface DriverPerformanceRow {
  readonly driver_id: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly stops: string;
  readonly loaded: string;
  readonly delivered: string;
  readonly with_differences: string;
  readonly average_minutes: number | null;
}

export interface SetDriverRouteInput {
  readonly decision_id: string;
  readonly expected_decision_id: string | null;
  readonly branch_ids: readonly string[];
  readonly note: string | null;
}

export interface AssignDeliveryInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly driver_id: string;
  readonly run_date: string;
  readonly stop_no: number | null;
  readonly note: string | null;
}

export interface UnassignDeliveryInput {
  readonly decision_id: string;
  readonly facility_id: string | null;
  readonly note: string | null;
}

export interface MarkLoadedInput {
  readonly decision_id: string;
}

export interface MarkDeliveredInput {
  readonly decision_id: string;
  readonly position: Position | null;
}

// --- recurring payments and the payables calendar (0055, ADR-0065) ------------------------------

/** One recurring payment as erp.recurring_payments() lists it. */
export interface RecurringPaymentRow {
  readonly recurring_payment_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly title: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly every_months: number;
  readonly starts_on: string;
  readonly next_due: string;
  readonly ends_on: string | null;
  readonly status: string;
  /** Past its last day: it raises nothing more. */
  readonly ended: boolean;
  readonly set_by: string;
  readonly as_of_decision_id: string;
  readonly last_request_id: string | null;
  readonly last_due_on: string | null;
  readonly last_request_state: string | null;
  /** 0056: the expense category and cost centre it is spent on. */
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
}

export interface RecurringPaymentDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly title: string;
  readonly amount_minor: number;
  readonly every_months: number;
  readonly next_due: string;
  readonly ends_on: string | null;
  readonly status: string;
  readonly payment_request_id: string | null;
  readonly raised_for: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One recurring payment whole (erp.get_recurring_payment()), with every request it raised. */
export interface RecurringPayment extends Omit<RecurringPaymentRow, 'last_request_id' | 'last_due_on' | 'last_request_state'> {
  readonly requests: readonly { payment_request_id: string; due_on: string; amount_minor: number; state: string }[];
  readonly history: readonly RecurringPaymentDecision[];
}

/** A recurring payment set: both ids minted by the console; the last day, stamp and reason stated. */
export interface SetRecurringPaymentInput {
  readonly decision_id: string;
  readonly recurring_payment_id: string;
  readonly supplier_id: string;
  readonly title: string;
  readonly amount_minor: number;
  readonly every_months: number;
  readonly next_due: string;
  readonly ends_on: string | null;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
  /** 0056: what each request it raises is spent on. */
  readonly expense_category_id: string;
  readonly cost_centre_id: string;
}

export interface RetireRecurringPaymentInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

// --- expense categories and cost centres (0056, ADR-0066) --------------------------------------

export interface ExpenseCategoryRow {
  readonly expense_category_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: string;
  readonly as_of_decision_id: string;
}

export interface CostCentreRow {
  readonly cost_centre_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** Null for the organisation's. */
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly department_id: string | null;
  readonly department_code: string | null;
  readonly status: string;
  readonly as_of_decision_id: string;
}

/** A cost centre file's row as sent (0304): cells as typed, the file's own line. */
export interface CostCentreImportRowInput {
  readonly line: number;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly facility_code: string | null;
  readonly department_code: string | null;
}

export interface ImportCostCentresInput {
  readonly import_id: string;
  readonly file_name: string;
  readonly rows: readonly CostCentreImportRowInput[];
  readonly reason: string | null;
}

/** One cost centre import as erp.cost_centre_imports() lists it, newest first (0304). */
export interface CostCentreImportRow {
  readonly import_id: string;
  readonly file_name: string;
  readonly rows_read: number;
  readonly added: number;
  readonly renamed: number;
  readonly unchanged: number;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** What an import did (0304). */
export interface CostCentreImportResult {
  readonly import_id: string;
  readonly added: number;
  readonly renamed: number;
  readonly unchanged: number;
}

export interface CostCentreDepartmentRow {
  readonly department_id: string;
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A category set: both ids minted by the console; the stamp and reason stated, null for none. */
export interface SetExpenseCategoryInput {
  readonly decision_id: string;
  readonly expense_category_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A cost centre set: where it sits stated, null for the organisation and for no department. */
/** One scanned copy of a supplier invoice, or one proof of a payment, without its bytes (0057). */
export interface PayablesDocumentRow {
  readonly copy_id: string;
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_by: string;
  readonly added_at: string;
  /** A proof only: the paid decision it shows. */
  readonly paid_decision_id?: string;
  /** A proof only: whether it shows the payment as the request stands, not one taken back. */
  readonly current?: boolean;
}

/** One document whole, as the edge answers it (0057). */
export interface PayablesDocument {
  readonly copy_id: string;
  readonly content_type: string;
  readonly sha256: string;
  readonly content_base64: string;
}

/** An invoice's scanned copy added: the invoice is the path (0057). */
export interface AddSupplierInvoiceCopyInput {
  readonly copy_id: string;
  readonly content_type: string;
  readonly content_base64: string;
}

/** A payment's proof added: the request is the path; the stamp is the paid decision the page read (0057). */
export interface AddPaymentProofInput {
  readonly copy_id: string;
  readonly expected_decision_id: string;
  readonly content_type: string;
  readonly content_base64: string;
}

export interface SetCostCentreInput {
  readonly decision_id: string;
  readonly cost_centre_id: string;
  readonly cost_centre_facility_id: string | null;
  readonly department_id: string | null;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A category or cost centre retired: against the stamp read, saying why. */
export interface RetireListEntryInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One budget line of a month (0059, ADR-0067): a budget set, or spending with none (budget_id null). */
export interface BudgetRow {
  readonly budget_id: string | null;
  readonly month: string;
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly expense_category_name_en: string;
  readonly expense_category_name_ar: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
  readonly cost_centre_name_en: string;
  readonly cost_centre_name_ar: string;
  /** The figure in force, approved by the CFO; null where none is. */
  readonly approved_minor: number | null;
  /** A figure waiting for the CFO; null where none waits. */
  readonly proposed_minor: number | null;
  readonly proposed_by: string | null;
  readonly spent_minor: number;
  readonly as_of_decision_id: string | null;
}

/** A payment request against its month's budget: over_minor null where no budget is approved. */
export interface PaymentRequestBudget {
  readonly month: string;
  readonly budget_id: string | null;
  readonly approved_minor: number | null;
  readonly spent_minor: number;
  readonly amount_minor: number;
  readonly over_minor: number | null;
}

/** One part of a payment request's split (0303): the cost centre that bears it, in whole halalas. */
export interface PaymentSplitRow {
  readonly split_decision_id: string;
  readonly line_no: number;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
  readonly cost_centre_name_en: string;
  readonly cost_centre_name_ar: string;
  readonly amount_minor: number;
}

/** A split set, or cleared with no parts, against the split read: null where the request had none (0303). */
export interface SetPaymentSplitInput {
  readonly decision_id: string;
  readonly shares: ReadonlyArray<{ readonly cost_centre_id: string; readonly amount_minor: number }>;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A budget proposed: against the decision read, null for one not yet set; a reason null for none. */
export interface ProposeBudgetInput {
  readonly decision_id: string;
  readonly budget_id: string;
  readonly month: string;
  readonly expense_category_id: string;
  readonly cost_centre_id: string;
  readonly amount_minor: number;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

export type BudgetDecision = 'approve' | 'reject' | 'withdraw';

/** A budget decided: the kind and the budget are the path. */
export interface DecideBudgetInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string | null;
}

// --- petty cash (0220, ADR-0068) -------------------------------------------------------------

/** One petty cash box as the list reads it: kept at a facility, its figures whole halalas. */
export interface PettyCashBox {
  readonly box_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly code: string;
  readonly name: string;
  /** In force; null until the CFO first approves. */
  readonly keeper_id: string | null;
  readonly keeper_name_en: string | null;
  readonly keeper_name_ar: string | null;
  readonly float_minor: number | null;
  readonly cap_minor: number | null;
  readonly balance_minor: number;
  readonly proposed_keeper_id: string | null;
  readonly proposed_float_minor: number | null;
  readonly proposed_cap_minor: number | null;
  readonly proposed_by: string | null;
  readonly status: 'active' | 'retired';
  readonly standing_top_up_id: string | null;
  readonly standing_top_up_state: 'requested' | 'approved' | null;
  readonly standing_top_up_minor: number | null;
  readonly as_of_decision_id: string;
}

/** A spend as the box reads it. */
export interface PettyCashSpend {
  readonly spend_id: string;
  readonly amount_minor: number;
  readonly spent_on: string;
  readonly expense_category_id: string;
  readonly cost_centre_id: string;
  readonly description: string;
  readonly recorded_by: string;
  readonly decided_at: string;
  readonly photos: number;
  readonly voided: boolean;
  readonly void_reason: string | null;
}

/** A top-up as the box reads it. */
export interface PettyCashBoxTopUp {
  readonly top_up_id: string;
  readonly amount_minor: number;
  readonly state: 'requested' | 'approved' | 'rejected' | 'cancelled' | 'handed_over';
  readonly requested_by: string;
  readonly requested_at: string;
  readonly handed_on: string | null;
  readonly way: 'cash' | 'bank_transfer' | null;
  readonly reference: string | null;
  readonly as_of_decision_id: string;
}

/** One box whole: its history, its spends from a day, and its top-ups. */
export interface PettyCashBoxPage {
  readonly box_id: string;
  readonly facility_id: string;
  readonly code: string;
  readonly name: string;
  readonly keeper_id: string | null;
  readonly keeper_name_en: string | null;
  readonly keeper_name_ar: string | null;
  readonly float_minor: number | null;
  readonly cap_minor: number | null;
  readonly balance_minor: number;
  /** Named, so whoever approves sees who will hold the cash. */
  readonly proposed_keeper_id: string | null;
  readonly proposed_keeper_name_en: string | null;
  readonly proposed_keeper_name_ar: string | null;
  readonly proposed_float_minor: number | null;
  readonly proposed_cap_minor: number | null;
  readonly proposed_by: string | null;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
  readonly history: readonly {
    readonly decision_id: string; readonly kind: string; readonly keeper_id: string | null;
    readonly keeper_name_en: string | null; readonly keeper_name_ar: string | null; readonly float_minor: number | null;
    readonly cap_minor: number | null; readonly reason: string | null; readonly actor_id: string; readonly decided_at: string;
  }[];
  readonly spends: readonly PettyCashSpend[];
  readonly top_ups: readonly PettyCashBoxTopUp[];
}

/** A top-up waiting, across boxes. */
export interface PettyCashTopUp {
  readonly top_up_id: string;
  readonly box_id: string;
  readonly box_code: string;
  readonly facility_code: string;
  readonly amount_minor: number;
  readonly state: 'requested' | 'approved';
  readonly requested_by: string;
  readonly requested_at: string;
  readonly as_of_decision_id: string;
}

export interface PettyCashKeeper {
  readonly person_id: string;
  readonly employee_number: string | null;
  readonly full_name_en: string;
  readonly full_name_ar: string;
}

export interface PettyCashSpendList {
  readonly list: 'category' | 'cost_centre';
  readonly id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

export interface PettyCashReceipt {
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
}

/** A box proposed: its place is box_facility_id, never facility_id; against the decision read, null for a new box. */
export interface ProposePettyCashBoxInput {
  readonly decision_id: string;
  readonly box_id: string;
  readonly box_facility_id: string;
  readonly code: string;
  readonly name: string;
  readonly keeper_id: string;
  readonly float_minor: number;
  readonly cap_minor: number;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

export type PettyCashBoxDecision = 'approve' | 'reject' | 'withdraw' | 'retire';

/** A box decided: the kind and the box are the path. */
export interface DecidePettyCashBoxInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string | null;
}

/** A spend: one to three receipt photos, each its type as its bytes say and its bytes as base64. */
export interface RecordPettyCashSpendInput {
  readonly spend_id: string;
  readonly box_id: string;
  readonly amount_minor: number;
  readonly spent_on: string;
  readonly expense_category_id: string;
  readonly cost_centre_id: string;
  readonly description: string;
  readonly photos: readonly { readonly content_type: string; readonly content_base64: string }[];
}

export interface RaisePettyCashTopUpInput {
  readonly decision_id: string;
  readonly top_up_id: string;
  readonly box_id: string;
}

export type PettyCashTopUpDecision = 'approve' | 'reject' | 'cancel' | 'handed-over';

/** A top-up decided: the kind and the top-up are the path; only handing over states its day, way and reference. */
export type DecidePettyCashTopUpInput =
  | { readonly decision_id: string; readonly reason: string | null }
  | {
    readonly decision_id: string; readonly handed_on: string; readonly way: 'cash' | 'bank_transfer';
    readonly reference: string | null; readonly reason: string | null;
  };

/** One line of the payables calendar. */
/**
 * What else waits for the CFO beside the payments dashboard (0350, ADR-0306's approvals waiting
 * addendum). The petty cash figures are null to whoever does not read petty cash.
 */
export interface PaymentsApprovalsWaiting {
  readonly changes_waiting: number;
  readonly budgets_waiting: number;
  readonly boxes_waiting: number | null;
  readonly top_ups_waiting: number | null;
  readonly top_ups_waiting_minor: number | null;
  readonly boxes_low: number | null;
}

/** The payments dashboard's figures (0306, ADR-0306), on Riyadh's today. */
export interface PaymentsOverview {
  readonly today: string;
  readonly overdue_count: number;
  readonly overdue_minor: number;
  readonly waiting_count: number;
  readonly waiting_minor: number;
  readonly due_7_count: number;
  readonly due_7_minor: number;
  readonly due_15_count: number;
  readonly due_15_minor: number;
  readonly due_30_count: number;
  readonly due_30_minor: number;
  readonly to_request_count: number;
  readonly to_request_minor: number;
  readonly month_due_minor: number;
  readonly month_paid_minor: number;
}

export type PaymentsReportGroup = 'category' | 'cost_centre' | 'supplier';

/** One group of a period (0306): what fell due, and what was paid in it (null for a cost centre). */
export interface PaymentsBreakdownRow {
  readonly group_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly requests: number;
  readonly due_minor: number;
  readonly paid_minor: number | null;
}

/** One expense alert (0306): a fact, or a possible worth a look. */
export interface ExpenseAlertRow {
  readonly kind: string;
  readonly certainty: 'fact' | 'possible';
  readonly day: string;
  readonly payment_request_id: string | null;
  readonly supplier_invoice_id: string | null;
  readonly recurring_payment_id: string | null;
  readonly cost_centre_id: string | null;
  readonly code: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly amount_minor: number;
  readonly compare_minor: number | null;
  readonly periods: number | null;
  readonly days: number | null;
}

/** 0307 (ADR-0307): 7, 3 and 1 days before, the day, and overdue. */
export type PaymentReminderStage = 'd7' | 'd3' | 'd1' | 'd0' | 'overdue';

/** One payment reminder (0307): a request not yet paid, or an invoice with something still to request. */
export interface PaymentReminderRow {
  readonly subject: 'request' | 'invoice';
  readonly subject_id: string;
  readonly stage: PaymentReminderStage;
  readonly due_on: string;
  readonly days: number;
  readonly amount_minor: number;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly invoice_number: string | null;
  readonly recurring_title: string | null;
  readonly request_state: string | null;
  readonly seen: boolean;
}

/** 0309: one area of a month's purchase budgets. */
export interface PurchaseBudgetRow {
  readonly area: 'warehouse' | 'factory' | 'maintenance';
  /** This month's own decision, the stamp to set against; null for none. */
  readonly decision_id: string | null;
  readonly budget_minor: number | null;
  /** 'YYYY-MM-DD': the month the figure in force was set for. */
  readonly budget_month: string | null;
  readonly set_by: string | null;
  readonly set_by_en: string | null;
  readonly set_by_ar: string | null;
  readonly set_at: string | null;
  readonly spent_minor: number;
  /** The month in progress alone, never maintenance. */
  readonly on_order_minor: number | null;
  readonly left_minor: number | null;
}

/** 0313: one account of the chart. */
export interface GlAccountRow {
  readonly gl_account_id: string;
  readonly code: string;
  /** The key the books post to; null for an account added by hand. */
  readonly sys_key: string | null;
  readonly account_type: 'asset' | 'liability' | 'equity' | 'income' | 'cost' | 'expense';
  readonly statement_group: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly active: boolean;
  readonly as_of_decision_id: string;
}

/** 0314: one account in a trial balance. */
export interface TrialBalanceRow {
  readonly gl_account_id: string;
  readonly code: string;
  readonly account_type: GlAccountRow['account_type'];
  readonly statement_group: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly active: boolean;
  readonly opening_minor: number;
  readonly debit_minor: number;
  readonly credit_minor: number;
  readonly closing_minor: number;
}

/** 0321: one employee on the staff list, with their details where any were set. */
export interface StaffRow {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly status: 'active' | 'suspended' | 'terminated';
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_en: string | null;
  readonly facility_ar: string | null;
  readonly job_title: string | null;
  readonly department: string | null;
  readonly workplace: string | null;
  readonly note: string | null;
  readonly last_day: string | null;
  /** The details' stamp; null where none were ever set. */
  readonly as_of_decision_id: string | null;
}

/** 0322: a person's scheduling facts, where any were recorded (ADR-0323). */
export interface SchedulingPerson {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly status: 'active' | 'suspended' | 'terminated';
  /** Where they work: f:<facility id> or w:<workplace>, or null. */
  readonly home_ref: string | null;
  readonly job_title: string | null;
  readonly scheduling: 'scheduled' | 'office' | 'leave' | null;
  readonly status_note: string | null;
  readonly roles: readonly string[];
  readonly shifts: readonly string[];
  /** Decimal text, such as "8.5". */
  readonly daily_hours: string | null;
  readonly day_off: string | null;
  readonly cannot_days: readonly string[];
  readonly relief: 'no' | 'yes' | 'only' | null;
  readonly preferred: readonly string[];
  readonly covers: readonly string[];
  readonly note: string | null;
  readonly checked: boolean;
  readonly checked_at: string | null;
  readonly as_of_decision_id: string | null;
}

export type OpeningHours = { readonly open: string; readonly close: string } | { readonly closed: true };

/** 0322: a place a schedule can name, with its facts. */
export interface SchedulingPlace {
  readonly place_ref: string;
  readonly facility_code: string | null;
  readonly label_en: string;
  readonly label_ar: string;
  readonly is_facility: boolean;
  readonly facility_type: string | null;
  readonly active_staff: number;
  readonly shift_pattern: 'two' | 'evening' | null;
  readonly day_start: string | null;
  readonly day_end: string | null;
  readonly eve_start: string | null;
  readonly eve_end: string | null;
  readonly hours: Readonly<Record<string, OpeningHours>>;
  readonly needs: Readonly<Record<string, number>>;
  readonly busy: Readonly<Record<string, number>>;
  readonly support_rank: number | null;
  readonly note: string | null;
  readonly as_of_decision_id: string | null;
}

/** 0322: the company's scheduling rules; every field null where none were ever set. */
export interface SchedulingRules {
  readonly off_per_week: number | null;
  readonly no_off_days: readonly string[];
  readonly min_rest_hours: number | null;
  readonly max_days_in_row: number | null;
  readonly day_before_off: 'no' | 'yes' | null;
  readonly fair_day: 'no' | 'yes' | null;
  readonly double_shift: 'no' | 'same' | 'yes' | null;
  readonly kitchen_as_cashier: 'no' | 'need_support' | 'yes' | null;
  readonly day_start: string | null;
  readonly day_end: string | null;
  readonly eve_start: string | null;
  readonly eve_end: string | null;
  readonly full_start: string | null;
  readonly full_end: string | null;
  readonly cover_order: string | null;
  readonly ramadan: string | null;
  readonly other: string | null;
  readonly as_of_decision_id: string | null;
}

/** 0322: one thing the facts check points at. */
export interface SchedulingFinding {
  readonly kind: string;
  readonly person_id: string | null;
  readonly employee_number: string | null;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
  readonly place_ref: string | null;
  readonly detail: readonly string[];
}

/** A write of scheduling facts: stated whole, against the stamp read. */
export interface SetSchedulingFacts {
  readonly decision_id: string;
  readonly expected_decision_id: string | null;
  readonly facts: Readonly<Record<string, unknown>>;
}

/** 0324: a staff schedule as listed (ADR-0325). */
export interface StaffScheduleRow {
  readonly schedule_id: string;
  readonly name: string;
  readonly kind: 'branch' | 'call_centre';
  readonly start_on: string;
  readonly end_on: string;
  readonly version: number;
  readonly status: 'active' | 'put_away';
  readonly draft: boolean;
  readonly source_file: string | null;
  readonly created_by_en: string;
  readonly created_by_ar: string;
  readonly created_at: string;
  readonly people: number;
  readonly shifts: number;
  readonly as_of_decision_id: string;
}

export type StaffScheduleJob = 'cashier' | 'support' | 'agent';
export type StaffShiftKind = 'day' | 'evening' | 'full' | 'standby' | 'as_support';

/** One shift of one day, as 0324 writes it: a place `f:<facility>` or `w:<workplace>`, times 'HH:MM'. */
export interface StaffShift {
  readonly kind: StaffShiftKind;
  readonly place: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly note: string | null;
}

/** 0324: one schedule whole. */
export interface StaffSchedule {
  readonly schedule_id: string;
  readonly name: string;
  readonly kind: 'branch' | 'call_centre';
  readonly start_on: string;
  readonly end_on: string;
  readonly version: number;
  readonly status: 'active' | 'put_away';
  readonly draft: boolean;
  readonly source_file: string | null;
  readonly source_updated: string | null;
  readonly support: readonly string[];
  readonly hide_off: readonly string[];
  readonly created_at: string;
  readonly as_of_decision_id: string;
  /** 0325: how the builder made a draft; null for a schedule loaded from a plan file. */
  readonly build?: unknown;
  readonly places: readonly {
    readonly place_ref: string; readonly two_shifts: boolean | null; readonly label_en: string; readonly label_ar: string;
    readonly is_facility: boolean;
  }[];
  readonly people: readonly {
    readonly job: StaffScheduleJob; readonly person_id: string; readonly employee_number: string; readonly full_name_en: string;
    readonly full_name_ar: string; readonly status: 'active' | 'suspended' | 'terminated'; readonly last_day: string | null;
    readonly hours: string | null; readonly label: string | null; readonly roles: readonly string[];
  }[];
  /** Only days holding a shift; a day not listed is a day off. */
  readonly days: readonly { readonly job: StaffScheduleJob; readonly person_id: string; readonly day: string; readonly shifts: readonly StaffShift[] }[];
}

/** 0324: one change, newest first: this system's decisions, then the plan file's own log. */
export interface StaffScheduleChangeRow {
  readonly version: number;
  readonly kind: 'loaded' | 'built' | 'started' | 'day_changed' | 'person_added' | 'person_removed' | 'settings_changed' | 'put_away' | 'brought_back' | 'from_file';
  readonly from_file: boolean;
  readonly when_text: string | null;
  readonly text: string | null;
  readonly job: StaffScheduleJob | null;
  readonly person_id: string | null;
  readonly employee_number: string | null;
  readonly day: string | null;
  readonly before: unknown;
  readonly after: unknown;
  readonly reason: string | null;
  readonly actor_en: string | null;
  readonly actor_ar: string | null;
  readonly decided_at: string | null;
}

/** 0324's plan, stated whole: what the console read from the plan file. */
export interface StaffSchedulePlan {
  readonly name: string;
  readonly kind: 'branch' | 'call_centre';
  readonly file_name: string | null;
  readonly source_updated: string | null;
  readonly version: number;
  readonly start_on: string;
  readonly end_on: string;
  readonly places: readonly { readonly place: string; readonly two_shifts: boolean | null }[];
  readonly support: readonly string[];
  readonly people: readonly { readonly job: StaffScheduleJob; readonly person_id: string; readonly hours: number | null; readonly label: string | null }[];
  readonly days: readonly { readonly job: StaffScheduleJob; readonly person_id: string; readonly day: string; readonly shifts: readonly StaffShift[] }[];
  readonly changes: readonly { readonly version: number; readonly when: string | null; readonly text: string; readonly cells: number | null }[];
}

export interface LoadStaffScheduleInput { readonly decision_id: string; readonly schedule_id: string; readonly plan: StaffSchedulePlan }
/** 0325: a draft made by the schedule builder, with how it was built (ADR-0326). */
export interface BuildStaffScheduleInput extends LoadStaffScheduleInput { readonly build: Readonly<Record<string, unknown>> }
export interface StartStaffScheduleInput { readonly decision_id: string; readonly expected_decision_id: string }
export interface SetStaffScheduleDayInput {
  readonly decision_id: string; readonly expected_decision_id: string; readonly job: StaffScheduleJob; readonly person_id: string;
  readonly day: string; readonly shifts: readonly StaffShift[]; readonly reason: string | null;
}
export interface SetStaffSchedulePersonInput {
  readonly decision_id: string; readonly expected_decision_id: string; readonly job: StaffScheduleJob; readonly person_id: string; readonly on: boolean;
}
export interface SetStaffScheduleSettingsInput {
  readonly decision_id: string; readonly expected_decision_id: string;
  readonly settings: { readonly name: string; readonly support: readonly string[]; readonly hide_off: readonly string[] };
}
export interface SetStaffScheduleStatusInput {
  readonly decision_id: string; readonly expected_decision_id: string; readonly put_away: boolean; readonly reason: string | null;
}

/** 0321: one change to a person, their details' or their own, newest first. */
export interface StaffHistoryRow {
  readonly decision_id: string;
  readonly kind: string;
  readonly job_title: string | null;
  readonly department: string | null;
  readonly workplace: string | null;
  readonly note: string | null;
  readonly last_day: string | null;
  readonly status: string | null;
  readonly role_key: string | null;
  readonly reason: string | null;
  readonly file_name: string | null;
  readonly actor_id: string | null;
  readonly actor_en: string | null;
  readonly actor_ar: string | null;
  readonly decided_at: string;
}

/** 0321: one staff file imported, newest first. */
export interface StaffImportRow {
  readonly import_id: string;
  readonly file_name: string;
  readonly rows_read: number;
  readonly changed: number;
  readonly actor_en: string;
  readonly actor_ar: string;
  readonly decided_at: string;
}

/** 0321: a person's details, stated whole against the stamp read. */
export interface SetStaffProfileInput {
  readonly decision_id: string;
  readonly job_title: string | null;
  readonly department: string | null;
  readonly workplace: string | null;
  readonly note: string | null;
  readonly last_day: string | null;
  readonly expected_decision_id: string | null;
}

/** 0321: a staff file, each row's details as text or null to keep what is there. */
export interface ImportStaffInput {
  readonly import_id: string;
  readonly file_name: string;
  readonly rows: readonly {
    readonly line: number;
    readonly employee_number: string;
    readonly job_title: string | null;
    readonly department: string | null;
    readonly workplace: string | null;
    readonly note: string | null;
  }[];
}

export interface StaffImportResult {
  readonly import_id: string;
  readonly changed: number;
  readonly unchanged: number;
}

/** 0320: one line of the books, as the auditor export reads it. Debit positive, credit negative. */
export interface GlExportLineRow {
  readonly entry_seq: number;
  readonly entry_id: string;
  readonly entry_date: string;
  readonly source_kind: string;
  readonly source_id: string;
  readonly about: string;
  readonly reverses_kind: string | null;
  readonly reference: string | null;
  readonly line_no: number;
  readonly account_code: string;
  readonly account_en: string;
  readonly account_ar: string;
  readonly account_type: GlAccountRow['account_type'];
  readonly amount_minor: number;
  readonly facility_code: string | null;
  readonly branch_code: string | null;
  readonly supplier_code: string | null;
  readonly cost_centre_code: string | null;
}

/** 0314: one line of an account. */
export interface GlLineRow {
  readonly entry_id: string;
  readonly seq: string;
  readonly entry_date: string;
  readonly source_kind: string;
  readonly source_id: string;
  readonly about: string;
  readonly reverses_kind: string | null;
  readonly line_no: number;
  readonly amount_minor: number;
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_en: string | null;
  readonly facility_ar: string | null;
  readonly branch_id: string | null;
  readonly branch_code: string | null;
  readonly branch_en: string | null;
  readonly branch_ar: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_en: string | null;
  readonly supplier_ar: string | null;
  /** 0315: the cost centre an expense line is booked to. */
  readonly cost_centre_id: string | null;
  readonly cost_centre_code: string | null;
  readonly cost_centre_en: string | null;
  readonly cost_centre_ar: string | null;
}

/** 0317: a journal written by hand, as erp.gl_journals() lists it. */
export interface GlJournalRow {
  readonly journal_id: string;
  readonly number: string;
  readonly entry_date: string;
  readonly memo: string;
  readonly state: 'written' | 'posted' | 'returned' | 'withdrawn';
  readonly total_minor: number;
  readonly written_by: string;
  readonly written_by_en: string;
  readonly written_by_ar: string;
  readonly written_at: string;
  readonly reverses_journal_id: string | null;
  readonly reverses_number: string | null;
  readonly reversed_by_journal_id: string | null;
  readonly reversed_by_number: string | null;
  readonly as_of_decision_id: string;
  readonly decided_by: string;
  readonly decided_by_en: string;
  readonly decided_by_ar: string;
  readonly decided_at: string;
  readonly reason: string | null;
}

/** 0317: one line of a journal; a debit is more than nothing, a credit less. */
export interface GlJournalLineRow {
  readonly line_no: number;
  readonly gl_account_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly amount_minor: number;
  readonly branch_id: string | null;
  readonly branch_code: string | null;
  readonly branch_en: string | null;
  readonly branch_ar: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_en: string | null;
  readonly supplier_ar: string | null;
  readonly cost_centre_id: string | null;
  readonly cost_centre_code: string | null;
  readonly cost_centre_en: string | null;
  readonly cost_centre_ar: string | null;
  readonly memo: string | null;
}

/** 0317: a month of the books, closed or open, and what still waits in it. */
export interface GlPeriodRow {
  readonly month: string;
  readonly closed: boolean;
  readonly current: boolean;
  readonly as_of_decision_id: string | null;
  readonly decided_by: string | null;
  readonly decided_by_en: string | null;
  readonly decided_by_ar: string | null;
  readonly decided_at: string | null;
  readonly reason: string | null;
  readonly journals_waiting: number;
}

/** 0319: a bank statement line, as erp.bank_lines() lists it. */
export interface BankLineRow {
  readonly line_id: string;
  readonly code: string;
  readonly line_date: string;
  readonly direction: 'out' | 'in';
  readonly amount_minor: number;
  readonly description: string;
  readonly reference: string | null;
  readonly beneficiary: string | null;
  readonly balance_minor: number | null;
  readonly import_id: string;
  readonly import_row: number;
  readonly kept: boolean;
  readonly status: 'to_match' | 'partly' | 'matched' | 'aside' | 'money_in' | 'voided' | 'booked';
  readonly matched_minor: number;
  readonly rest_minor: number;
  readonly aside_reason: string | null;
  readonly void_reason: string | null;
  readonly last_decision_id: string | null;
  /** 0327: the booking standing, the account it is booked to and the rule that booked it, null where none. */
  readonly booking_id: string | null;
  readonly booked_account_id: string | null;
  readonly booked_account_code: string | null;
  readonly booked_account_en: string | null;
  readonly booked_account_ar: string | null;
  readonly booked_rule_id: string | null;
  readonly booked_note: string | null;
}

/** 0327: a line's booking to an account, standing or taken back. */
export interface BankBookingRow {
  readonly booking_id: string;
  readonly gl_account_id: string;
  readonly account_code: string;
  readonly account_en: string;
  readonly account_ar: string;
  readonly rule_id: string | null;
  readonly rule_contains: string | null;
  readonly note: string | null;
  readonly booked_by_en: string;
  readonly booked_by_ar: string;
  readonly booked_at: string;
  readonly undone: boolean;
  readonly undo_decision_id: string | null;
  readonly undo_reason: string | null;
  readonly undone_by_en: string | null;
  readonly undone_by_ar: string | null;
  readonly undone_at: string | null;
}

/** 0328: a period's VAT as the books hold it, and the return standing over it, if any. */
export interface VatFiguresRow {
  readonly output_minor: number;
  readonly input_minor: number;
  readonly net_minor: number;
  readonly entries: number;
  readonly vat_return_id: string | null;
}

/** 0328: an entry behind a period's VAT. */
export interface VatEntryRow {
  readonly entry_id: string;
  readonly entry_date: string;
  readonly source_kind: string;
  readonly about: string | null;
  readonly reverses_kind: string | null;
  readonly side: 'output' | 'input';
  readonly vat_minor: number;
}

/** 0329: one check of the books before a month is closed (ADR-0330). */
/** 0330 (ADR-0331): one branch's results in the period, in the Spicy Meal ERP's columns; no branch is `null`. */
/** 0332 (ADR-0333): one month of results, as erp.gl_month_results() gives it. */
export interface MonthResultRow {
  readonly month: string;
  readonly sales_minor: number;
  readonly other_income_minor: number;
  readonly cost_minor: number;
  readonly expenses_minor: number;
}

export interface BranchResultRow {
  readonly branch_id: string | null;
  readonly branch_code: string | null;
  readonly branch_en: string | null;
  readonly branch_ar: string | null;
  readonly sales_minor: number;
  readonly other_income_minor: number;
  readonly food_minor: number;
  readonly stock_change_minor: number;
  readonly waste_minor: number;
  readonly short_minor: number;
  readonly maintenance_minor: number;
  readonly depreciation_minor: number;
  readonly other_minor: number;
}

/** 0330: cash at the start (`cash_opening`), opening balances, each of his classes, and cash at the end (`cash_closing`). */
export interface CashFlowRow {
  readonly flow_key: string;
  readonly amount_minor: number;
}

/** 0330: a supplier's balance in the books on a day, debit positive: below nothing is what we owe. */
export interface SupplierBalanceRow {
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_en: string;
  readonly supplier_ar: string;
  readonly net_minor: number;
}

/** 0331 (ADR-0332): an income, cost or expense account's year, its budget beside the books' actual. */
export interface GlBudgetRow {
  readonly gl_account_id: string;
  readonly code: string;
  readonly account_type: 'income' | 'cost' | 'expense';
  readonly statement_group: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly active: boolean;
  /** The stamp to set against: null where none was ever set. */
  readonly decision_id: string | null;
  /** January to December, halalas or null for no figure. */
  readonly budget: readonly (number | null)[];
  /** January to December, the books' movement, income turned round. */
  readonly actual: readonly number[];
}

export interface BooksCheckRow {
  readonly check_key: string;
  readonly ok: boolean;
  readonly info: boolean;
  readonly item_count: number | null;
  readonly amount_minor: number | null;
  readonly due_on: string | null;
}

/** 0328: a VAT return recorded, with what became of it. */
export interface VatReturnRow {
  readonly vat_return_id: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly output_minor: number;
  readonly input_minor: number;
  readonly net_minor: number;
  readonly filed_on: string;
  readonly reference: string | null;
  readonly filed_by_en: string;
  readonly filed_by_ar: string;
  readonly status: 'filed' | 'to_pay' | 'paid' | 'cancelled';
  readonly paid_on: string | null;
  readonly paid_account_code: string | null;
  readonly paid_account_en: string | null;
  readonly paid_account_ar: string | null;
  readonly paid_reference: string | null;
  readonly cancel_reason: string | null;
  readonly last_decision_id: string;
}

/** 0327: a bank rule as it stands. */
export interface BankRuleRow {
  readonly rule_id: string;
  readonly contains: string;
  readonly direction: 'in' | 'out' | 'any';
  readonly gl_account_id: string;
  readonly account_code: string;
  readonly account_en: string;
  readonly account_ar: string;
  readonly active: boolean;
  readonly lines_booked: number;
  readonly set_by_en: string;
  readonly set_by_ar: string;
  readonly set_at: string;
  readonly as_of_decision_id: string;
}

/** 0319: a line's match, standing or undone. */
export interface BankMatchRow {
  readonly match_id: string;
  readonly payment_kind: 'request_paid' | 'payment_part';
  readonly payment_id: string;
  readonly amount_minor: number;
  readonly paid_on: string | null;
  readonly reference: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_en: string | null;
  readonly supplier_ar: string | null;
  readonly payment_stands: boolean;
  readonly matched_by_en: string;
  readonly matched_by_ar: string;
  readonly matched_at: string;
  readonly undone: boolean;
  readonly undo_reason: string | null;
}

/** 0319: a payment a line of money out may be, best first. */
export interface BankSuggestionRow {
  readonly payment_kind: 'request_paid' | 'payment_part';
  readonly payment_id: string;
  readonly payment_request_id: string;
  readonly amount_minor: number;
  readonly paid_on: string;
  readonly reference: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_en: string;
  readonly supplier_ar: string;
  readonly score: number;
  readonly same_amount: boolean;
  readonly days_apart: number;
  readonly same_reference: boolean;
  readonly same_name: boolean;
}

/** 0319: a month of one bank account set beside the books. */
export interface BankReconciliationRow {
  readonly month: string;
  readonly lines: number;
  readonly money_in_minor: number;
  readonly money_out_minor: number;
  readonly statement_balance_minor: number | null;
  readonly books_balance_minor: number;
  readonly to_match: number;
  readonly to_match_minor: number;
  readonly aside_minor: number;
  readonly matched_minor: number;
  /** 0327: what is booked to an account, and how many lines of money in wait to be booked. */
  readonly booked_minor: number;
  readonly in_to_book: number;
}

/** 0319: a statement file imported. */
export interface BankImportRow {
  readonly import_id: string;
  readonly gl_account_id: string;
  readonly file_name: string;
  readonly rows_total: number;
  readonly imported: number;
  readonly left_out: number;
  readonly kept_reason: string | null;
  readonly actor_en: string;
  readonly actor_ar: string;
  readonly decided_at: string;
}

/** 0319: the import's request, each row stated whole. */
export interface ImportBankStatementInput {
  readonly gl_account_id: string;
  readonly file_name: string;
  readonly file_sha256: string;
  readonly kept_reason: string | null;
  readonly rows: ReadonlyArray<{
    readonly line: number; readonly date: string; readonly direction: 'out' | 'in'; readonly amount_minor: number;
    readonly description: string; readonly reference: string | null; readonly beneficiary: string | null;
    readonly balance_minor: number | null; readonly keep: boolean;
  }>;
}

/** 0319: what an import did, row by row. */
export interface BankImportResult {
  readonly import_id: string;
  readonly imported: number;
  readonly left_out: number;
  readonly rows: ReadonlyArray<{ readonly line: number; readonly outcome: 'imported' | 'duplicate' | 'kept' }>;
}

/** 0318: a fixed asset, as erp.fixed_assets() lists it, booked when read. */
/** 0326: a customer who buys on credit, with what it owes on the day asked (ADR-0327). */
export interface CustomerRow {
  readonly customer_id: string;
  readonly name: string;
  readonly vat_number: string | null;
  readonly cr_number: string | null;
  readonly address: string | null;
  readonly credit_days: number | null;
  readonly credit_limit_minor: number | null;
  readonly active: boolean;
  readonly owed_minor: number;
  readonly overdue_minor: number;
  readonly unapplied_minor: number;
  readonly open_invoices: number;
  readonly as_of_decision_id: string;
}

/** 0326: an invoice or credit note recorded for a customer, with what is still owed on it. */
export interface CustomerInvoiceRow {
  readonly customer_invoice_id: string;
  readonly number: string;
  readonly kind: 'invoice' | 'credit';
  readonly credit_of: string | null;
  readonly credit_of_number: string | null;
  readonly einvoice_no: string | null;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly invoice_date: string;
  readonly due_date: string;
  readonly branch_id: string | null;
  readonly branch_code: string | null;
  readonly gl_account_id: string;
  readonly account_code: string;
  readonly account_en: string;
  readonly account_ar: string;
  readonly subtotal_minor: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  readonly credited_minor: number;
  readonly received_minor: number;
  readonly open_minor: number;
  readonly notes: string | null;
  readonly status: 'issued' | 'cancelled';
  readonly created_en: string;
  readonly created_ar: string;
  readonly created_at: string;
  readonly cancel_reason: string | null;
  readonly cancelled_at: string | null;
}

export interface CustomerInvoiceLineRow {
  readonly line_no: number;
  readonly description: string;
  readonly quantity: string;
  readonly unit_price_minor: number;
  readonly vat_rate_bp: number;
  readonly amount_minor: number;
  readonly vat_minor: number;
}

/** 0326: money received from a customer, with what is not yet set against an invoice. */
export interface CustomerReceiptRow {
  readonly customer_receipt_id: string;
  readonly number: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly receipt_date: string;
  readonly amount_minor: number;
  readonly gl_account_id: string;
  readonly account_code: string;
  readonly account_en: string;
  readonly account_ar: string;
  readonly reference: string | null;
  readonly notes: string | null;
  readonly status: 'posted' | 'cancelled';
  readonly unapplied_minor: number;
  readonly created_en: string;
  readonly created_ar: string;
  readonly created_at: string;
  readonly cancel_reason: string | null;
  readonly cancelled_at: string | null;
}

export interface CustomerAllocationRow {
  readonly customer_receipt_id: string;
  readonly receipt_number: string;
  readonly receipt_date: string;
  readonly receipt_status: 'posted' | 'cancelled';
  readonly customer_invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_date: string;
  readonly amount_minor: number;
  readonly chosen: boolean;
}

export interface FixedAssetRow {
  readonly fixed_asset_id: string;
  readonly code: string;
  readonly name: string;
  readonly category: 'vehicles' | 'kitchen' | 'furniture' | 'it' | 'leasehold' | 'other';
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_en: string | null;
  readonly facility_ar: string | null;
  readonly acquired_on: string;
  readonly cost_minor: number;
  readonly vat_minor: number;
  readonly salvage_minor: number;
  readonly life_months: number;
  readonly funding: 'paid' | 'supplier' | 'opening';
  readonly paid_account_id: string | null;
  readonly supplier_id: string | null;
  readonly supplier_code: string | null;
  readonly supplier_en: string | null;
  readonly supplier_ar: string | null;
  readonly opening_accum_minor: number;
  readonly maintenance_asset_id: string | null;
  readonly maintenance_asset_code: string | null;
  readonly invoice_no: string | null;
  readonly notes: string | null;
  readonly status: 'in_use' | 'disposed' | 'cancelled';
  readonly disposed_on: string | null;
  readonly proceeds_minor: number | null;
  readonly proceeds_account_id: string | null;
  readonly reason: string | null;
  readonly depreciated_minor: number;
  readonly months_booked: number;
  readonly book_value_minor: number;
  readonly added_by: string;
  readonly as_of_decision_id: string;
}

/** 0308: the limit above which an approved payment needs a second approval; null when none was ever set. */
export interface SecondApprovalLimit {
  readonly decision_id: string;
  readonly limit_minor: number | null;
  readonly actor_id: string;
  readonly actor_name_en: string;
  readonly actor_name_ar: string;
  readonly decided_at: string;
}

/** A request whose latest approval needed a second approval (0308). */
export interface SecondApprovalRow {
  readonly payment_request_id: string;
  readonly state: 'waiting' | 'given' | 'refused';
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly invoice_number: string | null;
  readonly amount_minor: number;
  readonly pay_by: string;
  readonly limit_minor: number;
  readonly total_minor: number;
  readonly approved_by: string;
  readonly approved_by_name_en: string;
  readonly approved_by_name_ar: string;
  readonly needed_at: string;
  readonly answered_by: string | null;
  readonly answered_by_name_en: string | null;
  readonly answered_by_name_ar: string | null;
  readonly answered_at: string | null;
  readonly reason: string | null;
}

export interface PayablesCalendarLine {
  readonly due_on: string;
  readonly line_kind: 'invoice' | 'request' | 'recurring';
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly payment_request_id: string | null;
  readonly request_state: string | null;
  readonly recurring_payment_id: string | null;
  readonly recurring_title: string | null;
  readonly overdue: boolean;
}

// --- maintenance (Wave 8, 0100, ADR-0110) -------------------------------------------------------

/** One job as erp.maintenance_jobs() and erp.my_maintenance_jobs() list it, newest first. */
export interface MaintenanceJobRow {
  readonly maintenance_job_id: string;
  /** Decimal text: the job's number, and the page cursor. */
  readonly job_no: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly state: string;
  readonly technician_id: string | null;
  readonly technician_name_en: string | null;
  readonly technician_name_ar: string | null;
  /** 'YYYY-MM-DD', once given to a technician. */
  readonly due_on: string | null;
  readonly overdue: boolean;
  readonly reported_by: string;
  readonly reported_at: string;
}

export interface MaintenanceJobDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly state: string;
  readonly priority: string | null;
  readonly technician_id: string | null;
  readonly due_on: string | null;
  readonly resolution: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One job whole (erp.get_maintenance_job()). */
export interface MaintenanceJob extends MaintenanceJobRow {
  readonly description: string;
  readonly done_by: string | null;
  readonly resolution: string | null;
  readonly reported_by_name_en: string;
  readonly reported_by_name_ar: string;
  readonly as_of_decision_id: string;
  readonly history: readonly MaintenanceJobDecision[];
}

/** Someone a job may be given to, with how many jobs they have open (decimal text). */
export interface MaintenanceTechnician {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly open_jobs: string;
}

export interface MaintenanceJobQuery {
  /** The facility read at, or null for organisation-wide. */
  readonly facilityId: string | null;
  readonly state: string | null;
  readonly before: string | null;
  readonly limit: number;
}

/** A problem reported: always at a facility; both ids minted by the console. */
export interface ReportMaintenanceJobInput {
  readonly decision_id: string;
  readonly maintenance_job_id: string;
  readonly facility_id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
  /** The vehicle or equipment it is about, kept where it is reported; null for none (0104). */
  readonly maintenance_asset_id: string | null;
}

/** A job given out: the job is the path; a reason stated, null for none. */
export interface AssignMaintenanceJobInput {
  readonly decision_id: string;
  readonly technician_id: string;
  readonly priority: string;
  readonly due_on: string;
  readonly reason: string | null;
}

/** Started or done: only done says what was done. */
export interface WorkMaintenanceJobInput {
  readonly decision_id: string;
  readonly resolution?: string;
}

/** Closed (reason or null), sent back (new due day and reason) or cancelled (reason). */
export interface DecideMaintenanceJobInput {
  readonly decision_id: string;
  readonly due_on?: string;
  readonly reason: string | null;
}

/** One schedule as erp.maintenance_schedules() lists it, soonest due first (0102, ADR-0111). */
export interface MaintenanceScheduleRow {
  readonly maintenance_schedule_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly every_days: number;
  readonly lead_days: number;
  /** 'YYYY-MM-DD'. */
  readonly next_due: string;
  readonly status: 'active' | 'retired';
  readonly last_job_id: string | null;
  readonly last_job_state: string | null;
  readonly last_raised_for: string | null;
  readonly as_of_decision_id: string;
}

/** One decision about a schedule: set, a job raised for it, or retired. */
export interface MaintenanceScheduleDecision {
  readonly decision_id: string;
  readonly kind: 'schedule_set' | 'schedule_raised' | 'schedule_retired';
  /** The work as it stood after this decision. */
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
  readonly next_due: string;
  readonly every_days: number;
  readonly lead_days: number;
  readonly maintenance_job_id: string | null;
  readonly raised_for: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One schedule whole (erp.get_maintenance_schedule()). */
export interface MaintenanceSchedule extends Omit<MaintenanceScheduleRow, 'last_job_id' | 'last_job_state' | 'last_raised_for'> {
  readonly description: string;
  readonly set_by: string;
  readonly history: readonly MaintenanceScheduleDecision[];
}

/** A schedule made or changed: the schedule is the path; its days are JSON integers. */
export interface SetMaintenanceScheduleInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
  readonly every_days: number;
  readonly lead_days: number;
  readonly next_due: string;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A schedule retired, against the stamp read, saying why. */
export interface RetireMaintenanceScheduleInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One license as erp.maintenance_licenses() lists it, soonest to run out first (0103, ADR-0112). */
export interface MaintenanceLicenseRow {
  readonly maintenance_license_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly license_kind: string;
  readonly title: string;
  readonly license_number: string | null;
  readonly issuer: string | null;
  readonly expires_on: string;
  readonly renew_lead_days: number;
  readonly status: 'active' | 'retired';
  readonly expired: boolean;
  readonly renewal_raised_for: string | null;
  readonly renewal_job_id: string | null;
  readonly renewal_job_state: string | null;
  readonly as_of_decision_id: string;
}

/** One decision about a license, the license as it then stood. */
export interface MaintenanceLicenseDecision {
  readonly decision_id: string;
  readonly kind: 'license_set' | 'license_renewal_raised' | 'license_retired';
  readonly license_kind: string;
  readonly title: string;
  readonly license_number: string | null;
  readonly issuer: string | null;
  readonly issued_on: string | null;
  readonly expires_on: string;
  readonly renew_lead_days: number;
  readonly maintenance_job_id: string | null;
  readonly raised_for: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One license whole (erp.get_maintenance_license()). */
export interface MaintenanceLicense extends Omit<MaintenanceLicenseRow, 'renewal_job_state'> {
  readonly issued_on: string | null;
  readonly set_by: string;
  readonly history: readonly MaintenanceLicenseDecision[];
}

/** One scanned copy of a license, without its bytes (erp.maintenance_license_copies(), 0105). */
export interface MaintenanceLicenseCopyRow {
  readonly copy_id: string;
  readonly license_decision_id: string;
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_by: string;
  readonly added_at: string;
  /** Whether it belongs to the license as it stands, not a version before a renewal. */
  readonly current: boolean;
}

/** One copy whole, as the edge answers it. */
export interface MaintenanceLicenseCopy {
  readonly copy_id: string;
  readonly content_type: string;
  readonly sha256: string;
  readonly content_base64: string;
}

/** A scanned copy added to a license: the license is the path; the stamp is the one the page read. */
export interface AddMaintenanceLicenseCopyInput {
  readonly copy_id: string;
  readonly expected_decision_id: string;
  readonly content_type: string;
  readonly content_base64: string;
}

/** A license recorded, changed or renewed: the license is the path; what is not known is null. */
export interface SetMaintenanceLicenseInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly license_kind: string;
  readonly title: string;
  readonly license_number: string | null;
  readonly issuer: string | null;
  readonly issued_on: string | null;
  readonly expires_on: string;
  readonly renew_lead_days: number;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A license retired, against the stamp read, saying why. */
export interface RetireMaintenanceLicenseInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One vehicle or piece of equipment as erp.maintenance_assets() lists it (0104, ADR-0113). */
export interface MaintenanceAssetRow {
  readonly maintenance_asset_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly asset_kind: string;
  readonly code: string;
  readonly name: string;
  readonly plate_number: string | null;
  readonly make_model: string | null;
  readonly status: 'active' | 'retired';
  /** The vehicle's usual driver (0302), or null. */
  readonly driver_id: string | null;
  readonly driver_name_en: string | null;
  readonly driver_name_ar: string | null;
  readonly open_jobs: number;
  readonly last_job_id: string | null;
  readonly last_job_state: string | null;
  readonly last_reported_at: string | null;
  readonly as_of_decision_id: string;
}

/** One decision about an asset, the asset as it then stood. */
export interface MaintenanceAssetDecision {
  readonly decision_id: string;
  readonly kind: 'asset_set' | 'asset_retired';
  readonly facility_id: string;
  readonly facility_code: string;
  readonly name: string;
  readonly plate_number: string | null;
  readonly make_model: string | null;
  readonly serial_number: string | null;
  readonly in_service_on: string | null;
  readonly driver_id: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One job about an asset, newest first. */
export interface MaintenanceAssetJob {
  readonly maintenance_job_id: string;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly state: string;
  readonly reported_at: string;
}

/** One asset whole (erp.get_maintenance_asset()). */
export interface MaintenanceAsset {
  readonly maintenance_asset_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly asset_kind: string;
  readonly code: string;
  readonly name: string;
  readonly plate_number: string | null;
  readonly make_model: string | null;
  readonly serial_number: string | null;
  readonly in_service_on: string | null;
  readonly status: 'active' | 'retired';
  readonly driver_id: string | null;
  readonly driver_name_en: string | null;
  readonly driver_name_ar: string | null;
  readonly as_of_decision_id: string;
  readonly history: readonly MaintenanceAssetDecision[];
  readonly jobs: readonly MaintenanceAssetJob[];
}

/** An asset registered, changed or moved: the asset is the path; what there is none of is null. */
export interface SetMaintenanceAssetInput {
  readonly decision_id: string;
  readonly facility_id: string;
  readonly asset_kind: string;
  readonly code: string;
  readonly name: string;
  readonly plate_number: string | null;
  readonly make_model: string | null;
  readonly serial_number: string | null;
  readonly in_service_on: string | null;
  /** The vehicle's usual driver, stated: null for none (0302). */
  readonly driver_id: string | null;
  readonly expected_decision_id: string | null;
  readonly reason: string | null;
}

/** A driver a vehicle may be given to (0302). */
export interface MaintenanceAssetDriver {
  readonly driver_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
}

/** An asset retired, against the stamp read, saying why. */
export interface RetireMaintenanceAssetInput {
  readonly decision_id: string;
  readonly expected_decision_id: string;
  readonly reason: string;
}

/** One line of a part handed over for a job (erp.maintenance_job_parts(), 0106, ADR-0114). */
export interface MaintenanceJobPart {
  readonly stock_decision_id: string;
  readonly line_no: number;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text, as 0020 keeps it. */
  readonly quantity: string;
  readonly issued_by: string;
  readonly issued_at: string;
  /** Taken back into stock by 0020's reversal. */
  readonly reversed: boolean;
}

/** A contractor's bill on a job, without its copy's bytes (erp.maintenance_job_bills(), 0107, ADR-0115). */
/** 0109's line (ADR-0117): one job's cost in a period, in whole halalas; its number as text. */
export interface MaintenanceCost {
  readonly maintenance_job_id: string;
  readonly job_no: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly title: string;
  readonly state: string;
  readonly maintenance_asset_id: string | null;
  readonly asset_code: string | null;
  readonly asset_name: string | null;
  readonly parts_minor: number;
  readonly parts_unpriced: boolean;
  readonly bills_minor: number;
  readonly bill_count: number;
  readonly total_minor: number;
}

/** GET /maintenance/costs: a stated period, `to` the day after the last; null facility is organisation-wide. */
export interface MaintenanceCostsQuery {
  readonly facilityId: string | null;
  readonly from: string;
  readonly to: string;
}

export interface MaintenanceBill {
  readonly bill_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly bill_number: string;
  readonly billed_on: string;
  /** Whole halalas, with VAT. */
  readonly amount_minor: number;
  readonly currency: string;
  readonly work_done: string;
  readonly copy_type: string | null;
  readonly copy_bytes: number | null;
  readonly recorded_by: string;
  readonly recorded_at: string;
  readonly voided: boolean;
  readonly void_reason: string | null;
  readonly voided_by: string | null;
  readonly voided_at: string | null;
}

/** One bill's copy, whole. */
export interface MaintenanceBillCopy {
  readonly bill_id: string;
  readonly copy_type: string;
  readonly sha256: string;
  readonly content_base64: string;
}

/** A contractor the supervisor may name: an active supplier. */
export interface MaintenanceContractor {
  readonly supplier_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A contractor's bill recorded on a job; its copy's type and bytes both, or both null. */
export interface RecordMaintenanceBillInput {
  readonly bill_id: string;
  readonly supplier_id: string;
  readonly bill_number: string;
  readonly billed_on: string;
  readonly amount_minor: number;
  readonly work_done: string;
  readonly copy_type: string | null;
  readonly copy_base64: string | null;
}

/** Parts handed over for a job: a stock decision's id, each line a pack and a quantity; every line goes out. */
export interface IssueMaintenancePartsInput {
  readonly decision_id: string;
  readonly lines: readonly { readonly item_unit_id: string; readonly quantity: string }[];
  /** 0020's D1: why stock may go below zero, null for no override. */
  readonly override_reason: string | null;
}

/** A payment change asked (0052): an adjustment names its invoice, kind and halalas; a payment taken back, its request. */
export type RequestPaymentChangeInput = {
  readonly decision_id: string;
  readonly payment_change_id: string;
  readonly reason: string;
} & (
  | { readonly change_kind: 'invoice_adjustment'; readonly supplier_invoice_id: string; readonly adjustment: string;
      readonly amount_minor: number }
  | { readonly change_kind: 'payment_reversal'; readonly payment_request_id: string }
);

/** Approve, reject or cancel a change: the change and the decision are the path. */
export interface DecidePaymentChangeInput {
  readonly decision_id: string;
  readonly reason: string;
}

/** One statement as erp.supplier_statements() lists it, newest first (0054, ADR-0064). */
export interface SupplierStatementRow {
  readonly supplier_statement_id: string;
  readonly seq: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly statement_date: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly currency: string;
  readonly closing_balance_minor: number | null;
  readonly line_count: number;
  readonly statement_total_minor: number;
  readonly recorded_by: string;
  readonly recorded_at: string;
}

export interface SupplierStatementQuery {
  readonly supplierId: string | null;
  readonly before: string | null;
  readonly limit: number;
}

/** One line of the check: a line the statement lists, or an invoice here it leaves out. */
export interface SupplierStatementCheck {
  readonly result: 'agrees' | 'amount_differs' | 'not_recorded' | 'rejected_here' | 'not_on_statement';
  /** The statement's line, or null for an invoice it leaves out. */
  readonly line_no: number | null;
  readonly stated_number: string | null;
  readonly stated_date: string | null;
  readonly stated_amount_minor: number | null;
  /** The invoice here, or null where none was recorded. */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly invoice_date: string | null;
  readonly invoice_state: string | null;
  readonly invoice_total_minor: number | null;
  readonly payable_minor: number | null;
  readonly paid_minor: number | null;
}

/** One statement whole (erp.get_supplier_statement()), checked against the ERP as it stands. */
export interface SupplierStatement {
  readonly supplier_statement_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly statement_date: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly currency: string;
  readonly closing_balance_minor: number | null;
  readonly statement_total_minor: number;
  readonly erp_balance_minor: number;
  readonly reason: string;
  readonly recorded_by: string;
  readonly recorded_at: string;
  readonly decision_id: string;
  readonly lines: readonly SupplierStatementCheck[];
}

/** A statement typed in: its lines as read from the text, nothing about the check. */
export interface RecordSupplierStatementInput {
  readonly decision_id: string;
  readonly supplier_statement_id: string;
  readonly supplier_id: string;
  readonly statement_date: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly closing_balance_minor: number | null;
  readonly lines: readonly { readonly number: string; readonly amount_minor: number; readonly invoice_date: string | null }[];
  readonly reason: string;
}

/** One change as erp.payment_changes() lists it, newest first. */
export interface PaymentChangeRow {
  readonly payment_change_id: string;
  readonly seq: string;
  readonly change_kind: string;
  /** Null on a payment taken back from a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly adjustment: string | null;
  readonly amount_minor: number | null;
  readonly payment_request_id: string | null;
  readonly state: string;
  readonly requested_by: string;
  readonly requested_at: string;
}

export interface PaymentChangeDecision {
  readonly decision_id: string;
  readonly kind: string;
  readonly state: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
}

/** One change whole (erp.get_payment_change()), with what its invoice is to pay. */
export interface PaymentChange {
  readonly payment_change_id: string;
  readonly change_kind: string;
  /** Null on a payment taken back from a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly invoice_total_minor: number | null;
  readonly invoice_payable_minor: number | null;
  readonly invoice_requested_minor: number | null;
  readonly adjustment: string | null;
  readonly amount_minor: number | null;
  readonly payment_request_id: string | null;
  readonly payment_request_amount_minor: number | null;
  readonly payment_request_state: string | null;
  readonly state: string;
  readonly requested_by: string;
  readonly requested_at: string;
  readonly as_of_decision_id: string;
  readonly history: readonly PaymentChangeDecision[];
}

export interface PaymentChangeQuery {
  readonly state: string | null;
  readonly supplierInvoiceId: string | null;
  readonly before: string | null;
  readonly limit: number;
}

export interface Api {
  signIn(employeeNumber: string, pin: string): Promise<Answer<SignInResult>>;
  session(facilityId: string | null): Promise<Answer<SessionData>>;
  /** Ends the session `token` names: the caller clears it locally first, then sends this. */
  signOut(token: string): Promise<Answer<{ status: string }>>;
  listItems(query: ListQuery): Promise<Answer<ItemList>>;
  getItem(facilityId: string | null, itemId: string): Promise<Answer<Item>>;
  itemHistory(facilityId: string | null, itemId: string): Promise<Answer<readonly ItemDecision[]>>;
  createItem(input: CreateItemInput): Promise<Answer<{ decision_id: string }>>;
  amendItem(itemId: string, input: AmendItemInput): Promise<Answer<{ decision_id: string }>>;
  changeStatus(itemId: string, input: StatusInput): Promise<Answer<{ decision_id: string }>>;
  addUnit(itemId: string, input: AddUnitInput): Promise<Answer<{ decision_id: string }>>;
  retireUnit(itemUnitId: string, input: RetireUnitInput): Promise<Answer<{ decision_id: string }>>;
  importItems(reason: string, rows: readonly Record<string, unknown>[]): Promise<Answer<ImportSummary>>;
  listSuppliers(query: SupplierQuery): Promise<Answer<SupplierList>>;
  getSupplier(facilityId: string | null, supplierId: string): Promise<Answer<SupplierDetail>>;
  supplierHistory(facilityId: string | null, supplierId: string): Promise<Answer<readonly SupplierDecision[]>>;
  itemSuppliers(facilityId: string | null, itemId: string): Promise<Answer<readonly ItemSupply[]>>;
  createSupplier(input: CreateSupplierInput): Promise<Answer<{ decision_id: string }>>;
  amendSupplier(supplierId: string, input: AmendSupplierInput): Promise<Answer<{ decision_id: string }>>;
  changeSupplierStatus(supplierId: string, input: StatusInput): Promise<Answer<{ decision_id: string }>>;
  setSupplierContact(supplierId: string, input: ContactInput): Promise<Answer<{ decision_id: string }>>;
  addSupply(supplierId: string, input: AddSupplyInput): Promise<Answer<{ decision_id: string }>>;
  amendSupply(supplierItemId: string, input: AmendSupplyInput): Promise<Answer<{ decision_id: string }>>;
  retireSupply(supplierItemId: string, input: RetireUnitInput): Promise<Answer<{ decision_id: string }>>;
  importSuppliers(reason: string, rows: readonly Record<string, unknown>[]): Promise<Answer<ImportSummary>>;
  listTransferPrices(query: PriceQuery): Promise<Answer<PriceList>>;
  itemTransferPrices(facilityId: string | null, itemId: string): Promise<Answer<readonly ItemPrice[]>>;
  transferPriceHistory(facilityId: string | null, itemId: string): Promise<Answer<readonly PriceDecision[]>>;
  setTransferPrice(input: SetPriceInput): Promise<Answer<{ decision_id: string }>>;
  /** The price withdrawn is the one the path names; the body carries the decision and its reason only. */
  withdrawTransferPrice(priceId: string, input: RetireUnitInput): Promise<Answer<{ decision_id: string }>>;
  listFacilities(query: FacilityQuery): Promise<Answer<FacilityList>>;
  getFacility(facilityId: string | null, targetId: string): Promise<Answer<Facility>>;
  facilityHistory(facilityId: string | null, targetId: string): Promise<Answer<readonly FacilityDecision[]>>;
  createFacility(input: CreateFacilityInput): Promise<Answer<{ decision_id: string }>>;
  /** The facility changed is the one the path names; `facilityId` in these is the target, never where one works. */
  amendFacility(targetId: string, input: AmendFacilityInput): Promise<Answer<{ decision_id: string }>>;
  setFacilityArea(targetId: string, input: AreaInput): Promise<Answer<{ decision_id: string }>>;
  changeFacilityStatus(targetId: string, input: FacilityStatusInput): Promise<Answer<{ decision_id: string }>>;
  stockOnHand(query: StockQuery): Promise<Answer<StockList>>;
  stockCard(facilityId: string, itemId: string, before?: string | null): Promise<Answer<StockCard>>;
  getStockDecision(facilityId: string, decisionId: string): Promise<Answer<StockDecision>>;
  recordStockAdjustment(input: StockAdjustmentInput): Promise<Answer<{ decision_id: string }>>;
  recordStockCount(input: StockCountInput): Promise<Answer<{ decision_id: string }>>;
  /** The branch is the path; null when it had no closing time when it last closed (0071). */
  closingCountDue(branchId: string): Promise<Answer<ClosingCountDue | null>>;
  recordClosingCount(branchId: string, input: ClosingCountInput): Promise<Answer<{ decision_id: string }>>;
  /** A waste or a damage at a branch with its photos (0072); the branch is the path. */
  recordBranchWaste(branchId: string, input: BranchWasteInput): Promise<Answer<{ decision_id: string }>>;
  wastePhotos(branchId: string, decisionId: string): Promise<Answer<readonly WastePhotoRow[]>>;
  wastePhoto(branchId: string, decisionId: string, seq: number): Promise<Answer<WastePhoto>>;
  /** Transfers between branches (0073): the branch acted at is the path, and the transfer and its step. */
  branchTransfers(branchId: string): Promise<Answer<readonly BranchTransferRow[]>>;
  branchTransferLines(branchId: string, transferId: string): Promise<Answer<readonly BranchTransferLineRow[]>>;
  transferBranches(branchId: string): Promise<Answer<readonly TransferBranchRow[]>>;
  /** Usage between closing counts at a branch, for the closing counts of `from` to `to`, both counted (0075). */
  branchUsage(branchId: string, from: string, to: string): Promise<Answer<readonly BranchUsageRow[]>>;
  sendBranchTransfer(branchId: string, input: SendTransferInput): Promise<Answer<{ decision_id: string }>>;
  receiveBranchTransfer(at: TransferAt, input: ReceiveTransferInput): Promise<Answer<{ decision_id: string }>>;
  cancelBranchTransfer(at: TransferAt, input: CancelTransferInput): Promise<Answer<{ decision_id: string }>>;
  /** The decision reversed is the one the path names; the body names the facility, as every stock write does. */
  reverseStockDecision(targetDecisionId: string, input: StockReversalInput): Promise<Answer<{ decision_id: string }>>;
  /** One count from a file, at the facility the body names (0030). */
  importOpeningStock(input: OpeningStockInput): Promise<Answer<OpeningStockSummary>>;
  openingStockImports(facilityId: string): Promise<Answer<readonly OpeningImport[]>>;
  /** The bell is asked where the person works; it lists their notifications from every facility they may open. */
  listNotifications(facilityId: string | null, before?: string | null): Promise<Answer<NotificationPage>>;
  unreadNotifications(facilityId: string | null): Promise<Answer<number>>;
  /** The signed-in person's own language and favourite screens: the token names them, never a request. */
  myPreferences(): Promise<Answer<Preferences>>;
  saveLanguage(decisionId: string, language: 'ar' | 'en'): Promise<Answer<{ decision_id: string }>>;
  /** A screen starred or unstarred: the screen is named in the path. */
  starScreen(screenId: string, decisionId: string, starred: boolean): Promise<Answer<{ decision_id: string }>>;
  /** Answers how many were marked: none, for ones already read, which is no error. */
  markNotificationsRead(facilityId: string | null, mark: MarkRead): Promise<Answer<number>>;
  /** 0092: the person's own bell choices; the topic set is the body's, and no person is named. */
  notificationChoices(facilityId: string | null): Promise<Answer<readonly NotificationChoice[]>>;
  setNotificationChoice(input: SetNotificationChoiceInput): Promise<Answer<{ decision_id: string }>>;
  /** 0090 (ADR-0100). Teams are the organisation's: no facility is sent. The team is the one the path names. */
  teams(): Promise<Answer<readonly TeamRow[]>>;
  getTeam(teamId: string): Promise<Answer<Team>>;
  teamPeople(): Promise<Answer<readonly PersonChoice[]>>;
  createTeam(input: CreateTeamInput): Promise<Answer<{ decision_id: string }>>;
  renameTeam(teamId: string, input: RenameTeamInput): Promise<Answer<{ decision_id: string }>>;
  /** Adding and removing are their own paths: no body names a kind of member change. */
  addTeamMember(teamId: string, input: { decision_id: string; person_id: string }): Promise<Answer<{ decision_id: string }>>;
  removeTeamMember(teamId: string, input: { decision_id: string; person_id: string }): Promise<Answer<{ decision_id: string }>>;
  retireTeam(teamId: string, input: { decision_id: string }): Promise<Answer<{ decision_id: string }>>;
  /** Messages are asked where the person works; the conversation is the one the path names. */
  messageRecipients(facilityId: string | null): Promise<Answer<Recipients>>;
  myConversations(facilityId: string | null, before?: string | null): Promise<Answer<ConversationPage>>;
  getConversation(facilityId: string | null, conversationId: string, before?: string | null): Promise<Answer<Conversation>>;
  startConversation(input: StartConversationInput): Promise<Answer<{ message_id: string }>>;
  replyToConversation(conversationId: string, input: ReplyInput): Promise<Answer<{ message_id: string }>>;
  markConversationRead(conversationId: string, input: MarkConversationReadInput): Promise<Answer<{ message_id: string }>>;
  /** 0091 (ADR-0101): asked where the person works; the request is the one the path names. */
  myRequests(facilityId: string | null, closed: boolean): Promise<Answer<RequestLists>>;
  getRequest(facilityId: string | null, requestId: string): Promise<Answer<RequestDetail>>;
  requestOwners(facilityId: string | null): Promise<Answer<readonly PersonChoice[]>>;
  raiseRequest(input: RaiseRequestInput): Promise<Answer<{ decision_id: string }>>;
  /** The step is the path, never a field of the body. */
  decideRequest(requestId: string, input: RequestStep): Promise<Answer<{ decision_id: string }>>;
  /** 0095 (ADR-0104): the calendar, read for two calendar days, the second not counted. */
  myCalendar(facilityId: string | null, from: string, to: string): Promise<Answer<CalendarPeriod>>;
  getCalendarEntry(facilityId: string | null, entryId: string): Promise<Answer<CalendarDetail>>;
  calendarPeople(facilityId: string | null): Promise<Answer<CalendarPeople>>;
  makeCalendarEntry(input: MakeCalendarEntryInput): Promise<Answer<{ decision_id: string }>>;
  decideCalendarEntry(entryId: string, input: CalendarStep): Promise<Answer<{ decision_id: string }>>;
  stockMinimums(query: MinimumQuery): Promise<Answer<MinimumList>>;
  stockMinimumHistory(facilityId: string, itemId: string, before?: string | null): Promise<Answer<MinimumHistory>>;
  setStockMinimum(input: SetMinimumInput): Promise<Answer<{ decision_id: string }>>;
  /** The item cleared is the one the path names; the body names the facility and the stamp. */
  clearStockMinimum(itemId: string, input: ClearMinimumInput): Promise<Answer<{ decision_id: string }>>;
  purchaseOrders(query: OrderQuery): Promise<Answer<OrderList>>;
  getPurchaseOrder(facilityId: string, purchaseOrderId: string): Promise<Answer<PurchaseOrder>>;
  purchaseLimitHistory(facilityId: string, before?: string | null): Promise<Answer<LimitHistory>>;
  raisePurchaseOrder(input: RaiseOrderInput): Promise<Answer<{ decision_id: string }>>;
  /** The order and the decision are named in the path; the body carries neither. */
  decidePurchaseOrder(purchaseOrderId: string, decision: OrderDecisionPath, input: DecideOrderInput): Promise<Answer<{ decision_id: string }>>;
  receivePurchaseOrder(purchaseOrderId: string, input: ReceiveInput): Promise<Answer<{ decision_id: string }>>;
  /** The receipt reversed is named in the path. */
  reversePurchaseReceipt(receiptId: string, input: ReceiptReversalInput): Promise<Answer<{ decision_id: string }>>;
  /** What each line of a receipt may still send back to its supplier (0042). */
  supplierReturnable(facilityId: string, receiptId: string): Promise<Answer<readonly ReturnableLine[]>>;
  /** The returns made at a facility from `from` up to the day before `to` (0042). */
  supplierReturns(facilityId: string, from: string, to: string): Promise<Answer<readonly SupplierReturnRow[]>>;
  returnToSupplier(receiptId: string, input: SupplierReturnInput): Promise<Answer<{ decision_id: string }>>;
  setPurchaseLimit(input: SetLimitInput): Promise<Answer<{ decision_id: string }>>;
  clearPurchaseLimit(input: ClearLimitInput): Promise<Answer<{ decision_id: string }>>;
  replenishmentSources(query: SourceQuery): Promise<Answer<SourceList>>;
  replenishmentSourceHistory(facilityId: string | null, itemId: string, before?: string | null): Promise<Answer<SourceHistory>>;
  /** The item is the one the path names. */
  setReplenishmentSource(itemId: string, input: SetSourceInput): Promise<Answer<{ decision_id: string }>>;
  clearReplenishmentSource(itemId: string, input: ClearSourceInput): Promise<Answer<{ decision_id: string }>>;
  /** 0070: every branch's closing time, at the facility worked at (a branch reads itself) or organisation-wide. */
  branchClosings(facilityId: string | null): Promise<Answer<readonly BranchClosingRow[]>>;
  /** The branch is the one the path names. */
  setBranchClosing(branchId: string, input: SetBranchClosingInput): Promise<Answer<{ decision_id: string }>>;
  /** 0076: every branch's till sales switch, at the facility worked at or organisation-wide. */
  tillDeductions(facilityId: string | null): Promise<Answer<readonly TillDeductionRow[]>>;
  /** The branch is the one the path names. */
  setTillDeduction(branchId: string, input: SetTillDeductionInput): Promise<Answer<{ decision_id: string }>>;
  orderCutoffs(query: CutoffQuery): Promise<Answer<CutoffList>>;
  /** Asked at the facility the cut-off is of, which the path names: no other facility is sent. */
  orderCutoffHistory(facilityId: string, before?: string | null): Promise<Answer<CutoffHistory>>;
  /** The facility is the one the path names. */
  setOrderCutoff(facilityId: string, input: SetCutoffInput): Promise<Answer<{ decision_id: string }>>;
  clearOrderCutoff(facilityId: string, input: ClearCutoffInput): Promise<Answer<{ decision_id: string }>>;
  parLevels(query: ParQuery): Promise<Answer<ParList>>;
  parLevelHistory(facilityId: string | null, branchId: string, itemId: string, before?: string | null): Promise<Answer<ParHistory>>;
  /** The branch is the one the path names. */
  setParLevel(branchId: string, input: SetParInput): Promise<Answer<{ decision_id: string }>>;
  /** The branch and the item are the ones the path names. */
  clearParLevel(par: ParPath, input: ClearParInput): Promise<Answer<{ decision_id: string }>>;
  branchOrders(query: BranchOrderQuery): Promise<Answer<BranchOrderList>>;
  getBranchOrder(facilityId: string | null, branchOrderId: string): Promise<Answer<BranchOrder>>;
  branchOrderCatalogue(query: CatalogueQuery): Promise<Answer<readonly CatalogueRow[]>>;
  /** Suggested lines from the branch's last order, or its usual for the weekday of `forDate`; orders nothing. */
  branchOrderQuickFill(facilityId: string | null, supplierId: string, basis: 'last' | 'weekday', forDate: string | null): Promise<Answer<readonly QuickFillRow[]>>;
  /** What to buy at a warehouse or factory, from the last `days` whole days' use; raises nothing. */
  purchaseSuggestions(facilityId: string, days: number): Promise<Answer<readonly SuggestionRow[]>>;
  /** What branches ordered from a factory for a stated day, and what it uses. */
  productionPlan(facilityId: string, day: string): Promise<Answer<ProductionPlan>>;
  placeBranchOrder(input: PlaceBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  /** The order and the decision are named in the path; the body carries neither. */
  changeBranchOrder(branchOrderId: string, input: ChangeBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  approveBranchOrder(branchOrderId: string, input: ApproveBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  rejectBranchOrder(branchOrderId: string, input: RejectBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  cancelBranchOrder(branchOrderId: string, input: CancelBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  dispatchBranchOrder(branchOrderId: string, input: DispatchBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  receiveBranchOrder(branchOrderId: string, input: ReceiveBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  reverseBranchOrderDispatch(branchOrderId: string, input: ReverseBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  reverseBranchOrderReceipt(branchOrderId: string, input: ReverseBranchOrderInput): Promise<Answer<{ decision_id: string }>>;
  /** 0045: the photos of an order, without their bytes, read where the order is read. */
  deliveryPhotos(facilityId: string | null, branchOrderId: string): Promise<Answer<readonly DeliveryPhotoRow[]>>;
  /** One photo whole, asked for only when the person opens it. */
  deliveryPhoto(facilityId: string | null, branchOrderId: string, photoId: string): Promise<Answer<DeliveryPhoto>>;
  /** The order is the path; the photo names itself and the receipt it shows. */
  addDeliveryPhoto(branchOrderId: string, input: AddDeliveryPhotoInput): Promise<Answer<{ photo_id: string }>>;
  branchOrderItemSummary(query: BranchOrderSummaryQuery): Promise<Answer<readonly BranchOrderSummaryRow[]>>;
  branchOrderBranchTotals(query: BranchOrderReportQuery): Promise<Answer<readonly BranchOrderTotalRow[]>>;
  /** 0077, organisation-wide: no facility is sent. */
  branchScorecard(query: BranchScorecardQuery): Promise<Answer<readonly BranchScorecardRow[]>>;
  /** 0310: each branch's 100-point score. */
  branchScores(query: BranchScorecardQuery): Promise<Answer<readonly BranchScoreRow[]>>;
  homeCards(query: HomeQuery): Promise<Answer<readonly HomeCard[]>>;
  /** 0044, organisation-wide, for a day stated as 'YYYY-MM-DD' (Riyadh's, as the console reads it). */
  managementFigures(day: string): Promise<Answer<readonly ManagementFigure[]>>;
  recipes(facilityId: string | null): Promise<Answer<readonly RecipeRow[]>>;
  itemRecipes(facilityId: string | null, itemId: string): Promise<Answer<readonly RecipeVersion[]>>;
  productionRequirements(query: RequirementsQuery): Promise<Answer<readonly RequirementRow[]>>;
  productionBatches(query: ProductionBatchQuery): Promise<Answer<readonly ProductionBatchRow[]>>;
  productionYield(query: ProductionBatchQuery): Promise<Answer<readonly YieldRow[]>>;
  getProductionBatch(facilityId: string, batchId: string): Promise<Answer<ProductionBatch>>;
  setRecipe(input: SetRecipeInput): Promise<Answer<{ decision_id: string }>>;
  /** The version withdrawn is named in the path. */
  withdrawRecipe(recipeId: string, input: WithdrawRecipeInput): Promise<Answer<{ decision_id: string }>>;
  recordProductionBatch(input: RecordBatchInput): Promise<Answer<{ decision_id: string }>>;
  /** The batch reversed is named in the path. */
  reverseProductionBatch(batchId: string, input: ReverseBatchInput): Promise<Answer<{ decision_id: string }>>;
  /** Organisation-wide, all of them: no facility is ever sent (ADR-0039 §6). */
  importTillSales(input: ImportTillSalesInput): Promise<Answer<TillImportSummary>>;
  tillSalesImports(before?: string | null): Promise<Answer<TillImportPage>>;
  tillSalesImport(decisionId: string): Promise<Answer<TillImportRow>>;
  tillProducts(query: TillProductQuery): Promise<Answer<TillProductPage>>;
  tillProductMappings(tillProductId: string): Promise<Answer<readonly TillMappingRow[]>>;
  /** The product is the one the path names. */
  setTillProductMapping(tillProductId: string, input: SetTillMappingInput): Promise<Answer<{ decision_id: string }>>;
  clearTillProductMapping(tillProductId: string, input: ClearTillMappingInput): Promise<Answer<{ decision_id: string }>>;
  tillSalesByBranch(period: TillPeriod): Promise<Answer<readonly TillBranchRow[]>>;
  tillSalesByProduct(branchId: string, period: TillPeriod): Promise<Answer<readonly TillProductSalesRow[]>>;
  tillSalesUsage(branchId: string, period: TillPeriod): Promise<Answer<readonly TillUsageRow[]>>;
  /** Organisation-wide, all of them (ADR-0120): no facility is ever sent, and no token ever answered. */
  lazywaitStatus(): Promise<Answer<readonly LazywaitStatusRow[]>>;
  lazywaitConnectStart(input: LazywaitConnectStartInput): Promise<Answer<LazywaitConnectStart>>;
  lazywaitConnect(input: LazywaitConnectInput): Promise<Answer<{ decision_id: string; branch_count: number }>>;
  lazywaitDisconnect(input: LazywaitDisconnectInput): Promise<Answer<{ decision_id: string }>>;
  lazywaitBranches(brandId: string): Promise<Answer<LazywaitBranchesAnswer>>;
  /** The Lazywait branch is the one the path names. */
  setLazywaitBranch(lazywaitBranchId: string, input: SetLazywaitBranchInput): Promise<Answer<{ decision_id: string }>>;
  lazywaitPulls(brandId: string, before?: string | null): Promise<Answer<LazywaitPullPage>>;
  lazywaitStaffSyncs(brandId: string, before?: string | null): Promise<Answer<LazywaitStaffSyncPage>>;
  lazywaitStaffLines(syncId: string): Promise<Answer<readonly LazywaitStaffLineRow[]>>;
  lazywaitSupplierSyncs(brandId: string, before?: string | null): Promise<Answer<LazywaitSupplierSyncPage>>;
  lazywaitSupplierLines(syncId: string): Promise<Answer<readonly LazywaitSupplierLineRow[]>>;
  lazywaitRawMaterials(brandId: string): Promise<Answer<readonly LazywaitRawMaterialRow[]>>;
  lazywaitRawMaterialSyncs(brandId: string, before?: string | null): Promise<Answer<LazywaitRawMaterialSyncPage>>;
  lazywaitMenuSyncs(brandId: string, before?: string | null): Promise<Answer<LazywaitMenuSyncPage>>;
  reviewLazywaitRawMaterial(lazywaitRawMaterialId: string, input: ReviewRawMaterialInput): Promise<Answer<{ decision_id: string }>>;
  cashPurchases(query: CashPurchaseQuery): Promise<Answer<readonly CashPurchaseRow[]>>;
  getCashPurchase(facilityId: string, decisionId: string): Promise<Answer<CashPurchase>>;
  /** The day is stated, never "today": the console's Riyadh day, sent as 'YYYY-MM-DD'. */
  stockDay(facilityId: string, day: string): Promise<Answer<readonly StockDayRow[]>>;
  recordCashPurchase(input: RecordCashPurchaseInput): Promise<Answer<{ decision_id: string }>>;
  /** The purchase reversed is named in the path. */
  reverseCashPurchase(decisionId: string, input: ReverseCashPurchaseInput): Promise<Answer<{ decision_id: string }>>;
  /** Organisation-wide with `null`; otherwise one warehouse or factory. */
  stockValuation(facilityId: string | null): Promise<Answer<readonly ValuationRow[]>>;
  /** One item's cost card at one facility: 0033 reads it nowhere else. */
  stockCostHistory(facilityId: string, itemId: string, before?: string | null, limit?: number): Promise<Answer<readonly CostEntry[]>>;
  setStockCost(input: SetCostInput): Promise<Answer<{ decision_id: string }>>;
  /** Losses in a period stated as two calendar days, the second the day after the last; `null` organisation-wide. */
  stockLosses(facilityId: string | null, from: string, to: string): Promise<Answer<readonly LossRow[]>>;
  /** The value at the end of a stated calendar day, never "today" by the edge's clock; `null` organisation-wide. */
  stockValueOn(facilityId: string | null, day: string): Promise<Answer<readonly ValueOnRow[]>>;
  /** What each item with a recipe costs to make at one factory, and its food cost: 0130 reads it nowhere else. */
  recipeCosts(facilityId: string): Promise<Answer<readonly RecipeCostRow[]>>;
  /** What one factory's batches used past their recipes in a period of two calendar days, valued now. */
  productionUsageCost(facilityId: string, from: string, to: string): Promise<Answer<readonly UsageCostRow[]>>;
  /** The lots of one item at a warehouse or factory, emptied ones too where `heldOnly` is false. */
  stockLots(facilityId: string, itemId: string, heldOnly: boolean): Promise<Answer<readonly LotRow[]>>;
  /** One lot's story at the facility it is at: 0029 reads it nowhere else. */
  lotTrace(facilityId: string, lotId: string): Promise<Answer<readonly LotTraceRow[]>>;
  /** Every decision about one item's lot rule, newest first. */
  lotRuleHistory(facilityId: string | null, itemId: string): Promise<Answer<readonly LotRuleDecision[]>>;
  itemBarcodeHistory(facilityId: string | null, itemId: string): Promise<Answer<readonly ItemBarcodeDecision[]>>;
  setItemBarcode(itemId: string, input: SetItemBarcodeInput): Promise<Answer<{ decision_id: string }>>;
  clearItemBarcode(itemId: string, input: ClearItemBarcodeInput): Promise<Answer<{ decision_id: string }>>;
  /** What was scanned or typed, read at the facility worked at: its barcode, code or lot code. */
  findItemByScan(facilityId: string | null, code: string): Promise<Answer<ScanMatch>>;
  setLotRule(itemId: string, input: SetLotRuleInput): Promise<Answer<{ decision_id: string }>>;
  clearLotRule(itemId: string, input: ClearLotRuleInput): Promise<Answer<{ decision_id: string }>>;
  changeLog(query: ChangeLogQuery): Promise<Answer<readonly ChangeLogRow[]>>;
  /** Every capability, its states, and the open facilities (0172): capability administration's read. */
  listCapabilities(): Promise<Answer<CapabilitiesData>>;
  capabilityHistory(capabilityKey: string): Promise<Answer<readonly CapabilityDecision[]>>;
  /** The capability switched is the one the path names. */
  setCapabilityState(capabilityKey: string, input: SetCapabilityStateInput): Promise<Answer<{ decision_id: string }>>;
  /** Every role and the capabilities they are ticked against (0060): identity administration's read. */
  listRoles(): Promise<Answer<RolesData>>;
  roleHistory(roleKey: string): Promise<Answer<readonly RoleDecision[]>>;
  createRole(input: CreateRoleInput): Promise<Answer<{ decision_id: string }>>;
  /** The role changed is the one the path names. */
  renameRole(roleKey: string, input: RenameRoleInput): Promise<Answer<{ decision_id: string }>>;
  changeRolePermissions(roleKey: string, input: ChangeRolePermissionsInput): Promise<Answer<{ decision_id: string }>>;
  retireRole(roleKey: string, input: RetireRoleInput): Promise<Answer<{ decision_id: string }>>;
  listPeople(): Promise<Answer<readonly PersonRow[]>>;
  /** The person is the one the path names. */
  grantRole(personId: string, input: RoleAssignmentInput): Promise<Answer<{ decision_id: string }>>;
  revokeRole(personId: string, input: RoleAssignmentInput): Promise<Answer<{ decision_id: string }>>;
  supplierInvoices(query: SupplierInvoiceQuery): Promise<Answer<{ invoices: readonly SupplierInvoiceRow[]; next_before: string | null }>>;
  getSupplierInvoice(supplierInvoiceId: string): Promise<Answer<SupplierInvoice>>;
  ordersToInvoice(supplierId: string | null): Promise<Answer<readonly InvoiceOrderRow[]>>;
  orderForInvoice(purchaseOrderId: string): Promise<Answer<InvoiceOrder>>;
  recordSupplierInvoice(input: RecordSupplierInvoiceInput): Promise<Answer<{ decision_id: string }>>;
  /** Approve, reject and void are three paths: no body names a decision. */
  approveSupplierInvoice(supplierInvoiceId: string, input: DecideSupplierInvoiceInput): Promise<Answer<{ decision_id: string }>>;
  rejectSupplierInvoice(supplierInvoiceId: string, input: DecideSupplierInvoiceInput): Promise<Answer<{ decision_id: string }>>;
  voidSupplierInvoice(supplierInvoiceId: string, input: DecideSupplierInvoiceInput): Promise<Answer<{ decision_id: string }>>;
  billsToInvoice(): Promise<Answer<BillToInvoice[]>>;
  recordInvoiceOnBill(billId: string, input: RecordInvoiceOnBillInput): Promise<Answer<{ decision_id: string }>>;
  paymentRequests(query: PaymentRequestQuery): Promise<Answer<{ requests: readonly PaymentRequestRow[]; next_before: string | null }>>;
  getPaymentRequest(paymentRequestId: string): Promise<Answer<PaymentRequest>>;
  invoicesToPay(): Promise<Answer<readonly InvoiceToPay[]>>;
  raisePaymentRequest(input: RaisePaymentRequestInput): Promise<Answer<{ decision_id: string }>>;
  /** Approve, reject, cancel and paid are four paths: no body names a decision. */
  approvePaymentRequest(paymentRequestId: string, input: DecidePaymentRequestInput): Promise<Answer<{ decision_id: string }>>;
  rejectPaymentRequest(paymentRequestId: string, input: DecidePaymentRequestInput): Promise<Answer<{ decision_id: string }>>;
  cancelPaymentRequest(paymentRequestId: string, input: DecidePaymentRequestInput): Promise<Answer<{ decision_id: string }>>;
  markPaymentRequestPaid(paymentRequestId: string, input: MarkPaymentRequestPaidInput): Promise<Answer<{ decision_id: string }>>;
  /** 0305: a part paid, its voiding, and a request's parts. */
  recordPaymentPart(paymentRequestId: string, input: RecordPaymentPartInput): Promise<Answer<PaymentPartResult>>;
  voidPaymentPart(paymentRequestId: string, partId: string, input: { reason: string }): Promise<Answer<{ part_id: string }>>;
  paymentRequestParts(paymentRequestId: string): Promise<Answer<readonly PaymentPartRow[]>>;
  paymentChanges(query: PaymentChangeQuery): Promise<Answer<{ changes: readonly PaymentChangeRow[]; next_before: string | null }>>;
  getPaymentChange(paymentChangeId: string): Promise<Answer<PaymentChange>>;
  requestPaymentChange(input: RequestPaymentChangeInput): Promise<Answer<{ decision_id: string }>>;
  approvePaymentChange(paymentChangeId: string, input: DecidePaymentChangeInput): Promise<Answer<{ decision_id: string }>>;
  rejectPaymentChange(paymentChangeId: string, input: DecidePaymentChangeInput): Promise<Answer<{ decision_id: string }>>;
  cancelPaymentChange(paymentChangeId: string, input: DecidePaymentChangeInput): Promise<Answer<{ decision_id: string }>>;
  supplierStatements(query: SupplierStatementQuery): Promise<Answer<{ statements: readonly SupplierStatementRow[]; next_before: string | null }>>;
  getSupplierStatement(supplierStatementId: string): Promise<Answer<SupplierStatement>>;
  recordSupplierStatement(input: RecordSupplierStatementInput): Promise<Answer<{ decision_id: string }>>;
  recurringPayments(): Promise<Answer<readonly RecurringPaymentRow[]>>;
  getRecurringPayment(recurringPaymentId: string): Promise<Answer<RecurringPayment>>;
  setRecurringPayment(input: SetRecurringPaymentInput): Promise<Answer<{ decision_id: string }>>;
  retireRecurringPayment(recurringPaymentId: string, input: RetireRecurringPaymentInput): Promise<Answer<{ decision_id: string }>>;
  /** From one day up to, not including, another. */
  payablesCalendar(from: string, to: string): Promise<Answer<readonly PayablesCalendarLine[]>>;
  paymentsOverview(): Promise<Answer<PaymentsOverview>>;
  paymentsApprovalsWaiting(): Promise<Answer<PaymentsApprovalsWaiting>>;
  /** From one day up to, not including, another, grouped. */
  paymentsReport(from: string, to: string, by: PaymentsReportGroup): Promise<Answer<readonly PaymentsBreakdownRow[]>>;
  expenseAlerts(): Promise<Answer<readonly ExpenseAlertRow[]>>;
  /** 0307: what is due within 7 days or overdue, and the reader's own marks. */
  paymentReminders(): Promise<Answer<readonly PaymentReminderRow[]>>;
  markPaymentRemindersRead(items: readonly { subject_id: string; stage: PaymentReminderStage }[]): Promise<Answer<number>>;
  /** 0309: purchase budgets, spent, on order and left. */
  purchaseBudgets(month: string): Promise<Answer<readonly PurchaseBudgetRow[]>>;
  setPurchaseBudget(body: { decision_id: string; month: string; area: PurchaseBudgetRow['area']; amount_minor: number | null;
    expected_decision_id: string | null; reason: string | null }): Promise<Answer<{ decision_id: string }>>;
  /** 0308: a second approval for large payments. */
  secondApprovalLimit(): Promise<Answer<SecondApprovalLimit | null>>;
  glAccounts(): Promise<Answer<readonly GlAccountRow[]>>;
  glTrialBalance(from: string, to: string): Promise<Answer<readonly TrialBalanceRow[]>>;
  glAccountLines(glAccountId: string, from: string, to: string): Promise<Answer<readonly GlLineRow[]>>;
  glExportLines(from: string, to: string): Promise<Answer<readonly GlExportLineRow[]>>;
  staffList(): Promise<Answer<readonly StaffRow[]>>;
  staffHistory(personId: string): Promise<Answer<readonly StaffHistoryRow[]>>;
  staffImports(): Promise<Answer<readonly StaffImportRow[]>>;
  setStaffProfile(personId: string, input: SetStaffProfileInput): Promise<Answer<{ decision_id: string }>>;
  importStaffProfiles(input: ImportStaffInput): Promise<Answer<StaffImportResult>>;
  schedulingPeople(): Promise<Answer<readonly SchedulingPerson[]>>;
  schedulingPlaces(): Promise<Answer<readonly SchedulingPlace[]>>;
  schedulingRules(): Promise<Answer<SchedulingRules>>;
  schedulingCheck(): Promise<Answer<readonly SchedulingFinding[]>>;
  setStaffFacts(personId: string, input: SetSchedulingFacts): Promise<Answer<{ decision_id: string }>>;
  setWorkplaceFacts(placeRef: string, input: SetSchedulingFacts): Promise<Answer<{ decision_id: string }>>;
  setSchedulingRules(input: SetSchedulingFacts): Promise<Answer<{ decision_id: string }>>;
  staffSchedules(personId?: string): Promise<Answer<readonly StaffScheduleRow[]>>;
  staffSchedule(scheduleId: string): Promise<Answer<StaffSchedule>>;
  staffScheduleChanges(scheduleId: string): Promise<Answer<readonly StaffScheduleChangeRow[]>>;
  loadStaffSchedule(input: LoadStaffScheduleInput): Promise<Answer<{ decision_id: string; version: number }>>;
  buildStaffSchedule(input: BuildStaffScheduleInput): Promise<Answer<{ decision_id: string; version: number }>>;
  startStaffSchedule(scheduleId: string, input: StartStaffScheduleInput): Promise<Answer<{ decision_id: string; version: number }>>;
  setStaffScheduleDay(scheduleId: string, input: SetStaffScheduleDayInput): Promise<Answer<{ decision_id: string; version: number }>>;
  setStaffSchedulePerson(scheduleId: string, input: SetStaffSchedulePersonInput): Promise<Answer<{ decision_id: string; version: number }>>;
  setStaffScheduleSettings(scheduleId: string, input: SetStaffScheduleSettingsInput): Promise<Answer<{ decision_id: string }>>;
  setStaffScheduleStatus(scheduleId: string, input: SetStaffScheduleStatusInput): Promise<Answer<{ decision_id: string }>>;
  setGlAccount(glAccountId: string, body: { decision_id: string; code: string; account_type: GlAccountRow['account_type'];
    statement_group: string; name_en: string; name_ar: string; expected_decision_id: string | null; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  glJournals(state: GlJournalRow['state'] | null): Promise<Answer<readonly GlJournalRow[]>>;
  glJournalLines(journalId: string): Promise<Answer<readonly GlJournalLineRow[]>>;
  writeGlJournal(journalId: string, body: { decision_id: string; entry_date: string; memo: string;
    lines: ReadonlyArray<{ gl_account_id: string; debit_minor: number; credit_minor: number; branch_id: string | null;
      supplier_id: string | null; cost_centre_id: string | null; memo: string | null }> }): Promise<Answer<{ decision_id: string }>>;
  decideGlJournal(journalId: string, step: 'post' | 'return' | 'withdraw', body: { decision_id: string; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  reverseGlJournal(journalId: string, body: { decision_id: string; reversal_id: string; entry_date: string; reason: string }):
    Promise<Answer<{ decision_id: string }>>;
  glPeriods(): Promise<Answer<readonly GlPeriodRow[]>>;
  decideGlPeriod(month: string, step: 'close' | 'reopen', body: { decision_id: string; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  switchGlAccount(glAccountId: string, body: { decision_id: string; active: boolean; expected_decision_id: string; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  bankLines(glAccountId: string, from: string, to: string): Promise<Answer<readonly BankLineRow[]>>;
  bankLineMatches(lineId: string): Promise<Answer<readonly BankMatchRow[]>>;
  bankLineSuggestions(lineId: string): Promise<Answer<readonly BankSuggestionRow[]>>;
  bankReconciliation(glAccountId: string, month: string): Promise<Answer<BankReconciliationRow | null>>;
  bankImports(): Promise<Answer<readonly BankImportRow[]>>;
  importBankStatement(importId: string, body: ImportBankStatementInput): Promise<Answer<BankImportResult>>;
  matchBankLine(lineId: string, body: { decision_id: string; payment_kind: BankMatchRow['payment_kind']; payment_id: string }):
    Promise<Answer<{ decision_id: string }>>;
  undoBankMatch(matchId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  setBankLineAside(lineId: string, body: { decision_id: string; aside: boolean; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  voidBankLine(lineId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  bankLineBookings(lineId: string): Promise<Answer<readonly BankBookingRow[]>>;
  bankRules(): Promise<Answer<readonly BankRuleRow[]>>;
  vatFigures(from: string, to: string): Promise<Answer<VatFiguresRow | null>>;
  vatEntries(from: string, to: string): Promise<Answer<readonly VatEntryRow[]>>;
  vatReturns(): Promise<Answer<readonly VatReturnRow[]>>;
  booksCheck(month: string): Promise<Answer<readonly BooksCheckRow[]>>;
  glBranchResults(from: string, to: string): Promise<Answer<readonly BranchResultRow[]>>;
  glMonthResults(from: string, to: string): Promise<Answer<readonly MonthResultRow[]>>;
  glBudgets(year: number, branchId: string | null): Promise<Answer<readonly GlBudgetRow[]>>;
  setGlBudget(year: number, glAccountId: string, body: {
    decision_id: string; branch_id: string | null; months: readonly (number | null)[]; expected_decision_id: string | null; reason: string | null;
  }): Promise<Answer<{ decision_id: string }>>;
  glCashFlow(from: string, to: string): Promise<Answer<readonly CashFlowRow[]>>;
  glSupplierBalances(on: string): Promise<Answer<readonly SupplierBalanceRow[]>>;
  fileVatReturn(vatReturnId: string, body: { decision_id: string; from: string; to: string; filed_on: string; reference: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  payVatReturn(vatReturnId: string, body: { decision_id: string; paid_on: string; gl_account_id: string; reference: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  cancelVatReturn(vatReturnId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  bookBankLine(lineId: string, body: { decision_id: string; gl_account_id: string; note: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  unbookBankLine(bookingId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  setBankRule(ruleId: string, body: {
    decision_id: string; contains: string; direction: BankRuleRow['direction']; gl_account_id: string; active: boolean;
    expected_decision_id: string | null;
  }): Promise<Answer<{ decision_id: string }>>;
  fixedAssets(): Promise<Answer<readonly FixedAssetRow[]>>;
  addFixedAsset(fixedAssetId: string, body: { decision_id: string; name: string; category: FixedAssetRow['category'];
    facility_id: string | null; acquired_on: string; cost_minor: number; vat_minor: number; salvage_minor: number; life_months: number;
    funding: FixedAssetRow['funding']; paid_account_id: string | null; supplier_id: string | null; opening_accum_minor: number;
    maintenance_asset_id: string | null; invoice_no: string | null; notes: string | null }): Promise<Answer<{ decision_id: string }>>;
  changeFixedAsset(fixedAssetId: string, body: { decision_id: string; name: string; facility_id: string | null; salvage_minor: number;
    life_months: number; maintenance_asset_id: string | null; invoice_no: string | null; notes: string | null;
    expected_decision_id: string }): Promise<Answer<{ decision_id: string }>>;
  disposeFixedAsset(fixedAssetId: string, body: { decision_id: string; disposed_on: string; proceeds_minor: number;
    proceeds_account_id: string | null; reason: string; expected_decision_id: string }): Promise<Answer<{ decision_id: string }>>;
  cancelFixedAsset(fixedAssetId: string, body: { decision_id: string; reason: string; expected_decision_id: string }):
    Promise<Answer<{ decision_id: string }>>;
  customers(day: string): Promise<Answer<readonly CustomerRow[]>>;
  setCustomer(customerId: string, body: import('./customers.ts').CustomerBody): Promise<Answer<{ decision_id: string }>>;
  customerInvoices(customerId: string | null): Promise<Answer<readonly CustomerInvoiceRow[]>>;
  customerInvoiceLines(invoiceId: string): Promise<Answer<readonly CustomerInvoiceLineRow[]>>;
  customerInvoiceAllocations(invoiceId: string): Promise<Answer<readonly CustomerAllocationRow[]>>;
  recordCustomerInvoice(invoiceId: string, body: import('./customers.ts').InvoiceBody): Promise<Answer<{ number: string }>>;
  recordCustomerCredit(invoiceId: string, creditId: string, body: import('./customers.ts').CreditBody):
    Promise<Answer<{ number: string }>>;
  cancelCustomerInvoice(invoiceId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  customerReceipts(customerId: string | null): Promise<Answer<readonly CustomerReceiptRow[]>>;
  recordCustomerReceipt(receiptId: string, body: import('./customers.ts').ReceiptBody): Promise<Answer<{ number: string }>>;
  cancelCustomerReceipt(receiptId: string, body: { decision_id: string; reason: string }): Promise<Answer<{ decision_id: string }>>;
  setSecondApprovalLimit(body: { decision_id: string; limit_minor: number | null; expected_decision_id: string | null;
    reason: string | null }): Promise<Answer<{ decision_id: string }>>;
  secondApprovals(): Promise<Answer<readonly SecondApprovalRow[]>>;
  secondApprovalOf(paymentRequestId: string): Promise<Answer<SecondApprovalRow | null>>;
  decideSecondApproval(paymentRequestId: string, answer: 'give' | 'refuse', body: { decision_id: string; reason: string | null }):
    Promise<Answer<{ decision_id: string }>>;
  expenseCategories(): Promise<Answer<readonly ExpenseCategoryRow[]>>;
  setExpenseCategory(input: SetExpenseCategoryInput): Promise<Answer<{ decision_id: string }>>;
  retireExpenseCategory(expenseCategoryId: string, input: RetireListEntryInput): Promise<Answer<{ decision_id: string }>>;
  costCentres(): Promise<Answer<readonly CostCentreRow[]>>;
  costCentreDepartments(): Promise<Answer<readonly CostCentreDepartmentRow[]>>;
  setCostCentre(input: SetCostCentreInput): Promise<Answer<{ decision_id: string }>>;
  retireCostCentre(costCentreId: string, input: RetireListEntryInput): Promise<Answer<{ decision_id: string }>>;
  /** 0304: a file's rows whole, all or nothing; every failing line named in the refusal. */
  importCostCentres(input: ImportCostCentresInput): Promise<Answer<CostCentreImportResult>>;
  costCentreImports(): Promise<Answer<readonly CostCentreImportRow[]>>;
  supplierInvoiceCopies(supplierInvoiceId: string): Promise<Answer<readonly PayablesDocumentRow[]>>;
  supplierInvoiceCopy(supplierInvoiceId: string, copyId: string): Promise<Answer<PayablesDocument>>;
  addSupplierInvoiceCopy(supplierInvoiceId: string, input: AddSupplierInvoiceCopyInput): Promise<Answer<{ copy_id: string }>>;
  paymentProofs(paymentRequestId: string): Promise<Answer<readonly PayablesDocumentRow[]>>;
  paymentProof(paymentRequestId: string, copyId: string): Promise<Answer<PayablesDocument>>;
  addPaymentProof(paymentRequestId: string, input: AddPaymentProofInput): Promise<Answer<{ copy_id: string }>>;
  /** A month, named by its first day. */
  budgets(month: string): Promise<Answer<readonly BudgetRow[]>>;
  paymentRequestBudget(paymentRequestId: string): Promise<Answer<PaymentRequestBudget>>;
  /** A request's split as it stands, in its order; none where it is not split (0303). */
  paymentRequestSplit(paymentRequestId: string): Promise<Answer<readonly PaymentSplitRow[]>>;
  setPaymentSplit(paymentRequestId: string, input: SetPaymentSplitInput): Promise<Answer<{ decision_id: string }>>;
  proposeBudget(input: ProposeBudgetInput): Promise<Answer<{ decision_id: string }>>;
  decideBudget(budgetId: string, decision: BudgetDecision, input: DecideBudgetInput): Promise<Answer<{ decision_id: string }>>;
  /** Organisation-wide with null; at one facility otherwise (0220). */
  pettyCashBoxes(facilityId: string | null): Promise<Answer<readonly PettyCashBox[]>>;
  pettyCashBox(boxId: string, from: string): Promise<Answer<PettyCashBoxPage>>;
  pettyCashKeepers(facilityId: string): Promise<Answer<readonly PettyCashKeeper[]>>;
  pettyCashSpendLists(boxId: string): Promise<Answer<readonly PettyCashSpendList[]>>;
  pettyCashTopUps(): Promise<Answer<readonly PettyCashTopUp[]>>;
  pettyCashReceipts(spendId: string): Promise<Answer<readonly PettyCashReceipt[]>>;
  pettyCashReceipt(spendId: string, seq: number): Promise<Answer<{ readonly seq: number; readonly content_type: PhotoType; readonly content_base64: string }>>;
  proposePettyCashBox(input: ProposePettyCashBoxInput): Promise<Answer<{ decision_id: string }>>;
  decidePettyCashBox(target: { readonly boxId: string; readonly decision: PettyCashBoxDecision }, input: DecidePettyCashBoxInput): Promise<Answer<{ decision_id: string }>>;
  recordPettyCashSpend(input: RecordPettyCashSpendInput): Promise<Answer<{ spend_id: string }>>;
  voidPettyCashSpend(spendId: string, input: { readonly reason: string }): Promise<Answer<{ spend_id: string }>>;
  raisePettyCashTopUp(input: RaisePettyCashTopUpInput): Promise<Answer<{ decision_id: string }>>;
  decidePettyCashTopUp(target: { readonly topUpId: string; readonly decision: PettyCashTopUpDecision }, input: DecidePettyCashTopUpInput): Promise<Answer<{ decision_id: string }>>;
  maintenanceJobs(query: MaintenanceJobQuery): Promise<Answer<{ jobs: readonly MaintenanceJobRow[]; next_before: string | null }>>;
  myMaintenanceJobs(query: Omit<MaintenanceJobQuery, 'facilityId'>): Promise<Answer<{ jobs: readonly MaintenanceJobRow[]; next_before: string | null }>>;
  getMaintenanceJob(maintenanceJobId: string): Promise<Answer<MaintenanceJob>>;
  maintenanceTechnicians(): Promise<Answer<readonly MaintenanceTechnician[]>>;
  reportMaintenanceJob(input: ReportMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  /** Assign, start, done, close, reopen and cancel are six paths: no body names a step. */
  assignMaintenanceJob(maintenanceJobId: string, input: AssignMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  startMaintenanceJob(maintenanceJobId: string, input: WorkMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  doneMaintenanceJob(maintenanceJobId: string, input: WorkMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  closeMaintenanceJob(maintenanceJobId: string, input: DecideMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  reopenMaintenanceJob(maintenanceJobId: string, input: DecideMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  cancelMaintenanceJob(maintenanceJobId: string, input: DecideMaintenanceJobInput): Promise<Answer<{ decision_id: string }>>;
  maintenanceSchedules(facilityId: string | null): Promise<Answer<readonly MaintenanceScheduleRow[]>>;
  getMaintenanceSchedule(maintenanceScheduleId: string): Promise<Answer<MaintenanceSchedule>>;
  setMaintenanceSchedule(maintenanceScheduleId: string, input: SetMaintenanceScheduleInput): Promise<Answer<{ decision_id: string }>>;
  retireMaintenanceSchedule(maintenanceScheduleId: string, input: RetireMaintenanceScheduleInput): Promise<Answer<{ decision_id: string }>>;
  maintenanceLicenses(facilityId: string | null): Promise<Answer<readonly MaintenanceLicenseRow[]>>;
  getMaintenanceLicense(maintenanceLicenseId: string): Promise<Answer<MaintenanceLicense>>;
  setMaintenanceLicense(maintenanceLicenseId: string, input: SetMaintenanceLicenseInput): Promise<Answer<{ decision_id: string }>>;
  retireMaintenanceLicense(maintenanceLicenseId: string, input: RetireMaintenanceLicenseInput): Promise<Answer<{ decision_id: string }>>;
  /** 0105: a license's scanned copies, every version's, without bytes; one whole; one added. */
  maintenanceLicenseCopies(maintenanceLicenseId: string): Promise<Answer<readonly MaintenanceLicenseCopyRow[]>>;
  maintenanceLicenseCopy(maintenanceLicenseId: string, copyId: string): Promise<Answer<MaintenanceLicenseCopy>>;
  addMaintenanceLicenseCopy(maintenanceLicenseId: string, input: AddMaintenanceLicenseCopyInput): Promise<Answer<{ copy_id: string }>>;
  maintenanceAssets(facilityId: string | null): Promise<Answer<readonly MaintenanceAssetRow[]>>;
  getMaintenanceAsset(maintenanceAssetId: string): Promise<Answer<MaintenanceAsset>>;
  setMaintenanceAsset(maintenanceAssetId: string, input: SetMaintenanceAssetInput): Promise<Answer<{ decision_id: string }>>;
  /** Whom a vehicle may be given to, where the supervisor registers assets (0302). */
  maintenanceAssetDrivers(facilityId: string | null): Promise<Answer<readonly MaintenanceAssetDriver[]>>;
  retireMaintenanceAsset(maintenanceAssetId: string, input: RetireMaintenanceAssetInput): Promise<Answer<{ decision_id: string }>>;
  /** 0106: a job's spare parts, and parts handed over for it from the facility's stock. */
  maintenanceJobParts(maintenanceJobId: string): Promise<Answer<readonly MaintenanceJobPart[]>>;
  issueMaintenanceParts(maintenanceJobId: string, input: IssueMaintenancePartsInput): Promise<Answer<{ decision_id: string }>>;
  /** 0080 (ADR-0090): drivers' usual routes, the day's board, a picking sheet, the driver's own stops, performance. */
  /** The drivers, read organisation-wide (`null`) or at the supplier dispatched from (0081). */
  driverRoutes(facilityId: string | null): Promise<Answer<readonly DriverRouteRow[]>>;
  deliveryBoard(facilityId: string | null, runDate: string): Promise<Answer<readonly DeliveryBoardRow[]>>;
  pickingSheet(facilityId: string | null, driverId: string, runDate: string): Promise<Answer<readonly PickingLine[]>>;
  myDeliveries(runDate: string): Promise<Answer<readonly MyDeliveryRow[]>>;
  driverPerformance(from: string, to: string): Promise<Answer<readonly DriverPerformanceRow[]>>;
  setDriverRoute(driverId: string, input: SetDriverRouteInput): Promise<Answer<{ decision_id: string }>>;
  assignDelivery(branchOrderId: string, input: AssignDeliveryInput): Promise<Answer<{ decision_id: string }>>;
  unassignDelivery(branchOrderId: string, input: UnassignDeliveryInput): Promise<Answer<{ decision_id: string }>>;
  markLoaded(branchOrderId: string, input: MarkLoadedInput): Promise<Answer<{ decision_id: string }>>;
  markDelivered(branchOrderId: string, input: MarkDeliveredInput): Promise<Answer<{ decision_id: string }>>;
  /** 0107: a job's contractor bills, one bill's copy, the contractors, and a bill recorded or voided. */
  maintenanceJobBills(maintenanceJobId: string): Promise<Answer<readonly MaintenanceBill[]>>;
  maintenanceBillCopy(billId: string): Promise<Answer<MaintenanceBillCopy>>;
  maintenanceContractors(): Promise<Answer<readonly MaintenanceContractor[]>>;
  maintenanceCosts(query: MaintenanceCostsQuery): Promise<Answer<readonly MaintenanceCost[]>>;
  recordMaintenanceBill(maintenanceJobId: string, input: RecordMaintenanceBillInput): Promise<Answer<{ bill_id: string }>>;
  voidMaintenanceBill(billId: string, input: { readonly reason: string }): Promise<Answer<{ bill_id: string }>>;
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function failure(http: number, body: unknown): Failure {
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  return {
    ok: false,
    http,
    status: text(b['status']) ?? (http === 0 ? 'network' : 'error'),
    message: text(b['message']),
    constraint: text(b['constraint']),
    detail: text(b['detail']),
    field: text(b['field']),
  };
}

/** Query string from the defined, non-empty values only. */
function query(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s === '' ? '' : `?${s}`;
}

export function createApi(config: ApiConfig): Api {
  const base = config.base.replace(/\/+$/, '');

  /**
   * One call. `accept` says which answers are values; anything else is a Failure. By
   * default only a 200 is. Sign-in widens it to its own statuses, because a wrong PIN, a
   * lock and a disabled account are answers the screen shows, not failures; an origin the
   * edge refuses is still a failure, though it shares sign-in's 403.
   */
  async function call<T>(method: 'GET' | 'POST', path: string, body: unknown, pick: (b: Record<string, unknown>) => T,
                         accept: (http: number, b: Record<string, unknown>) => boolean = (http) => http === 200,
                         tokenOverride: string | null = null,
  ): Promise<Answer<T>> {
    const headers: Record<string, string> = {};
    const token = tokenOverride ?? config.token();
    if (token !== null) headers['authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await config.fetch(`${base}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // No cookie goes with a call: the token is the only credential (ADR-0025). Every
        // answer is no-store at the edge, so the browser keeps none of them.
        credentials: 'omit',
      });
    } catch {
      return failure(0, null);
    }
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    const record = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>) : null;
    if (record !== null && accept(response.status, record)) return { ok: true, value: pick(record) };
    return failure(response.status, parsed);
  }

  const SIGN_IN: Readonly<Record<string, number>> = { ok: 200, wrong: 401, disabled: 403, locked: 423, throttled: 429, malformed: 400 };
  const asIs = <T>(b: Record<string, unknown>) => b as unknown as T;
  const decision = (b: Record<string, unknown>) => ({ decision_id: String(b['decision_id']) });
  const summary = (b: Record<string, unknown>): ImportSummary => ({
    created: Number(b['created']), amended: Number(b['amended']), unchanged: Number(b['unchanged']),
  });

  return {
    signIn: (employeeNumber, pin) =>
      call('POST', '/sign-in', { employee_number: employeeNumber, pin }, (b) => b as unknown as SignInResult,
        (http, b) => typeof b['status'] === 'string' && SIGN_IN[b['status']] === http),
    session: (facilityId) =>
      call('GET', `/session${query({ facility_id: facilityId })}`, undefined, asIs<SessionData>),
    signOut: (token) => call('POST', '/sign-out', undefined, (b) => ({ status: String(b['status']) }), undefined, token),
    listItems: (q) =>
      call('GET', `/items${query({
        facility_id: q.facilityId, brand_id: q.brandId, status: q.status, item_kind: q.itemKind,
        search: q.search, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ items: b['items'] as Item[], next_after: text(b['next_after']) })),
    getItem: (facilityId, itemId) =>
      call('GET', `/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['item'] as Item),
    itemHistory: (facilityId, itemId) =>
      call('GET', `/items/${encodeURIComponent(itemId)}/history${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decisions'] as ItemDecision[]),
    createItem: (input) => call('POST', '/items', input, decision),
    amendItem: (itemId, input) => call('POST', `/items/${encodeURIComponent(itemId)}/amend`, input, decision),
    changeStatus: (itemId, input) => call('POST', `/items/${encodeURIComponent(itemId)}/status`, input, decision),
    addUnit: (itemId, input) => call('POST', `/items/${encodeURIComponent(itemId)}/units`, input, decision),
    retireUnit: (itemUnitId, input) =>
      call('POST', `/items/units/${encodeURIComponent(itemUnitId)}/retire`, input, decision),
    importItems: (reason, rows) => call('POST', '/items/import', { reason, rows }, summary),

    listSuppliers: (q) =>
      call('GET', `/suppliers${query({
        facility_id: q.facilityId, status: q.status, search: q.search, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ suppliers: b['suppliers'] as Supplier[], next_after: text(b['next_after']) })),
    getSupplier: (facilityId, supplierId) =>
      call('GET', `/suppliers/${encodeURIComponent(supplierId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['supplier'] as SupplierDetail),
    supplierHistory: (facilityId, supplierId) =>
      call('GET', `/suppliers/${encodeURIComponent(supplierId)}/history${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decisions'] as SupplierDecision[]),
    itemSuppliers: (facilityId, itemId) =>
      call('GET', `/suppliers/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['supplies'] as ItemSupply[]),
    createSupplier: (input) => call('POST', '/suppliers', input, decision),
    amendSupplier: (supplierId, input) =>
      call('POST', `/suppliers/${encodeURIComponent(supplierId)}/amend`, input, decision),
    changeSupplierStatus: (supplierId, input) =>
      call('POST', `/suppliers/${encodeURIComponent(supplierId)}/status`, input, decision),
    setSupplierContact: (supplierId, input) =>
      call('POST', `/suppliers/${encodeURIComponent(supplierId)}/contact`, input, decision),
    addSupply: (supplierId, input) =>
      call('POST', `/suppliers/${encodeURIComponent(supplierId)}/supplies`, input, decision),
    amendSupply: (supplierItemId, input) =>
      call('POST', `/suppliers/supplies/${encodeURIComponent(supplierItemId)}/amend`, input, decision),
    retireSupply: (supplierItemId, input) =>
      call('POST', `/suppliers/supplies/${encodeURIComponent(supplierItemId)}/retire`, input, decision),
    importSuppliers: (reason, rows) => call('POST', '/suppliers/import', { reason, rows }, summary),

    listTransferPrices: (q) =>
      call('GET', `/transfer-prices${query({ facility_id: q.facilityId, search: q.search, after: q.after, limit: q.limit })}`,
        undefined, (b) => ({ prices: b['prices'] as PriceListRow[], next_after: text(b['next_after']) })),
    itemTransferPrices: (facilityId, itemId) =>
      call('GET', `/transfer-prices/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['prices'] as ItemPrice[]),
    transferPriceHistory: (facilityId, itemId) =>
      call('GET', `/transfer-prices/items/${encodeURIComponent(itemId)}/history${query({ facility_id: facilityId })}`,
        undefined, (b) => b['decisions'] as PriceDecision[]),
    setTransferPrice: (input) => call('POST', '/transfer-prices', input, decision),
    withdrawTransferPrice: (priceId, input) =>
      call('POST', `/transfer-prices/${encodeURIComponent(priceId)}/withdraw`, input, decision),

    listFacilities: (q) =>
      call('GET', `/facilities${query({
        facility_id: q.facilityId, status: q.status, search: q.search, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ facilities: b['facilities'] as Facility[], next_after: text(b['next_after']) })),
    getFacility: (facilityId, targetId) =>
      call('GET', `/facilities/${encodeURIComponent(targetId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['facility'] as Facility),
    facilityHistory: (facilityId, targetId) =>
      call('GET', `/facilities/${encodeURIComponent(targetId)}/history${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decisions'] as FacilityDecision[]),
    createFacility: (input) => call('POST', '/facilities', input, decision),
    amendFacility: (targetId, input) =>
      call('POST', `/facilities/${encodeURIComponent(targetId)}/amend`, input, decision),
    setFacilityArea: (targetId, input) =>
      call('POST', `/facilities/${encodeURIComponent(targetId)}/area`, input, decision),
    changeFacilityStatus: (targetId, input) =>
      call('POST', `/facilities/${encodeURIComponent(targetId)}/status`, input, decision),

    stockOnHand: (q) =>
      call('GET', `/stock${query({
        facility_id: q.facilityId, search: q.search, after: q.after, limit: q.limit,
        negative: q.negativeOnly === true ? 'true' : null,
      })}`, undefined, (b) => ({ balances: b['balances'] as StockBalance[], next_after: text(b['next_after']) })),
    stockCard: (facilityId, itemId, before = null) =>
      call('GET', `/stock/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ decisions: b['decisions'] as StockCardRow[], next_before: text(b['next_before']) })),
    getStockDecision: (facilityId, decisionId) =>
      call('GET', `/stock/decisions/${encodeURIComponent(decisionId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decision'] as StockDecision),
    recordStockAdjustment: (input) => call('POST', '/stock/adjustments', input, decision),
    recordStockCount: (input) => call('POST', '/stock/counts', input, decision),
    closingCountDue: (branchId) =>
      call('GET', `/branch-stock/closing-counts/${encodeURIComponent(branchId)}`, undefined,
        (b) => (b['due'] ?? null) as ClosingCountDue | null),
    recordClosingCount: (branchId, input) =>
      call('POST', `/branch-stock/closing-counts/${encodeURIComponent(branchId)}`, input, decision),
    branchTransfers: (branchId) =>
      call('GET', `/branch-stock/transfers/${encodeURIComponent(branchId)}`, undefined,
        (b) => b['transfers'] as BranchTransferRow[]),
    branchTransferLines: (branchId, transferId) =>
      call('GET', `/branch-stock/transfers/${encodeURIComponent(branchId)}/${encodeURIComponent(transferId)}`, undefined,
        (b) => b['lines'] as BranchTransferLineRow[]),
    branchUsage: (branchId, from, to) =>
      call('GET', `/branch-stock/usage/${encodeURIComponent(branchId)}?${new URLSearchParams({ from, to }).toString()}`, undefined,
        (b) => b['usage'] as BranchUsageRow[]),
    transferBranches: (branchId) =>
      call('GET', `/branch-stock/transfer-branches/${encodeURIComponent(branchId)}`, undefined,
        (b) => b['branches'] as TransferBranchRow[]),
    sendBranchTransfer: (branchId, input) =>
      call('POST', `/branch-stock/transfers/${encodeURIComponent(branchId)}`, input, decision),
    receiveBranchTransfer: (at, input) =>
      call('POST', `/branch-stock/transfers/${encodeURIComponent(at.branchId)}/${encodeURIComponent(at.transferId)}/receive`, input, decision),
    cancelBranchTransfer: (at, input) =>
      call('POST', `/branch-stock/transfers/${encodeURIComponent(at.branchId)}/${encodeURIComponent(at.transferId)}/cancel`, input, decision),
    recordBranchWaste: (branchId, input) =>
      call('POST', `/branch-stock/waste/${encodeURIComponent(branchId)}`, input, decision),
    wastePhotos: (branchId, decisionId) =>
      call('GET', `/branch-stock/waste/${encodeURIComponent(branchId)}/${encodeURIComponent(decisionId)}/photos`, undefined,
        (b) => b['photos'] as WastePhotoRow[]),
    wastePhoto: (branchId, decisionId, seq) =>
      call('GET', `/branch-stock/waste/${encodeURIComponent(branchId)}/${encodeURIComponent(decisionId)}/photos/${seq}`, undefined,
        (b) => b['photo'] as WastePhoto),
    reverseStockDecision: (targetDecisionId, input) =>
      call('POST', `/stock/decisions/${encodeURIComponent(targetDecisionId)}/reverse`, input, decision),
    importOpeningStock: (input) => call('POST', '/stock/openings', input, (b) => ({
      decision_id: String(b['decision_id']), lines: Number(b['lines']), items: Number(b['items']),
      lots: Number(b['lots'] ?? 0),
    })),
    openingStockImports: (facilityId) =>
      call('GET', `/stock/openings${query({ facility_id: facilityId })}`, undefined, (b) => b['imports'] as OpeningImport[]),

    listNotifications: (facilityId, before = null) =>
      call('GET', `/notifications${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ notifications: b['notifications'] as Notification[], next_before: text(b['next_before']) })),
    unreadNotifications: (facilityId) =>
      call('GET', `/notifications/unread${query({ facility_id: facilityId })}`, undefined, (b) => Number(b['unread'])),
    myPreferences: () => call('GET', '/preferences', undefined, (b) => b['preferences'] as Preferences),
    saveLanguage: (decisionId, language) => call('POST', '/preferences/language', { decision_id: decisionId, language }, decision),
    starScreen: (screenId, decisionId, starred) =>
      call('POST', `/preferences/favourites/${encodeURIComponent(screenId)}`, { decision_id: decisionId, starred }, decision),
    markNotificationsRead: (facilityId, mark) =>
      call('POST', '/notifications/read', {
        facility_id: facilityId,
        ...('all' in mark ? { all: true } : { notification_ids: mark.notificationIds }),
      }, (b) => Number(b['marked'])),
    notificationChoices: (facilityId) =>
      call('GET', `/notifications/choices${query({ facility_id: facilityId })}`, undefined, (b) => b['choices'] as NotificationChoice[]),
    setNotificationChoice: (input) => call('POST', '/notifications/choices', input, decision),
    teams: () => call('GET', '/teams', undefined, (b) => b['teams'] as TeamRow[]),
    getTeam: (teamId) => call('GET', `/teams/${encodeURIComponent(teamId)}`, undefined, (b) => b['team'] as Team),
    teamPeople: () => call('GET', '/teams/people', undefined, (b) => b['people'] as PersonChoice[]),
    createTeam: (input) => call('POST', '/teams', input, decision),
    renameTeam: (teamId, input) => call('POST', `/teams/${encodeURIComponent(teamId)}/rename`, input, decision),
    addTeamMember: (teamId, input) => call('POST', `/teams/${encodeURIComponent(teamId)}/add`, input, decision),
    removeTeamMember: (teamId, input) => call('POST', `/teams/${encodeURIComponent(teamId)}/remove`, input, decision),
    retireTeam: (teamId, input) => call('POST', `/teams/${encodeURIComponent(teamId)}/retire`, input, decision),
    messageRecipients: (facilityId) =>
      call('GET', `/messages/recipients${query({ facility_id: facilityId })}`, undefined,
        (b) => ({ people: b['people'] as PersonChoice[], teams: b['teams'] as Recipients['teams'] })),
    myConversations: (facilityId, before = null) =>
      call('GET', `/messages${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ unread: Number(b['unread']), conversations: b['conversations'] as ConversationRow[] })),
    getConversation: (facilityId, conversationId, before = null) =>
      call('GET', `/messages/${encodeURIComponent(conversationId)}${query({ facility_id: facilityId, before })}`, undefined,
        (b) => b['conversation'] as Conversation),
    startConversation: (input) => call('POST', '/messages', input, (b) => ({ message_id: String(b['message_id']) })),
    replyToConversation: (conversationId, input) =>
      call('POST', `/messages/${encodeURIComponent(conversationId)}/reply`, input, (b) => ({ message_id: String(b['message_id']) })),
    markConversationRead: (conversationId, input) =>
      call('POST', `/messages/${encodeURIComponent(conversationId)}/read`, input, (b) => ({ message_id: String(b['message_id']) })),
    myRequests: (facilityId, closed) =>
      call('GET', `/requests${query({ facility_id: facilityId, closed: closed ? 'true' : null })}`, undefined, asIs<RequestLists>),
    getRequest: (facilityId, requestId) =>
      call('GET', `/requests/${encodeURIComponent(requestId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['request'] as RequestDetail),
    requestOwners: (facilityId) =>
      call('GET', `/requests/owners${query({ facility_id: facilityId })}`, undefined, (b) => b['people'] as PersonChoice[]),
    raiseRequest: (input) => call('POST', '/requests', input, decision),
    decideRequest: (requestId, input) =>
      call('POST', `/requests/${encodeURIComponent(requestId)}/${input.step}`, input.body, decision),
    myCalendar: (facilityId, from, to) =>
      call('GET', `/calendar${query({ facility_id: facilityId, from, to })}`, undefined, asIs<CalendarPeriod>),
    getCalendarEntry: (facilityId, entryId) =>
      call('GET', `/calendar/${encodeURIComponent(entryId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['entry'] as CalendarDetail),
    calendarPeople: (facilityId) =>
      call('GET', `/calendar/people${query({ facility_id: facilityId })}`, undefined, asIs<CalendarPeople>),
    makeCalendarEntry: (input) => call('POST', '/calendar', input, decision),
    decideCalendarEntry: (entryId, input) =>
      call('POST', `/calendar/${encodeURIComponent(entryId)}/${input.step}`, input.body, decision),

    stockMinimums: (q) =>
      call('GET', `/stock-alerts${query({
        facility_id: q.facilityId, low: q.lowOnly === true ? 'true' : null, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ minimums: b['minimums'] as MinimumRow[], next_after: text(b['next_after']) })),
    stockMinimumHistory: (facilityId, itemId, before = null) =>
      call('GET', `/stock-alerts/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ decisions: b['decisions'] as MinimumDecision[], next_before: text(b['next_before']) })),
    setStockMinimum: (input) => call('POST', '/stock-alerts/minimums', input, decision),
    clearStockMinimum: (itemId, input) =>
      call('POST', `/stock-alerts/items/${encodeURIComponent(itemId)}/clear`, input, decision),

    purchaseOrders: (q) =>
      call('GET', `/purchase-orders${query({ facility_id: q.facilityId, state: q.state, before: q.before, limit: q.limit })}`,
        undefined, (b) => ({ orders: b['orders'] as PurchaseOrderRow[], next_before: text(b['next_before']) })),
    getPurchaseOrder: (facilityId, purchaseOrderId) =>
      call('GET', `/purchase-orders/${encodeURIComponent(purchaseOrderId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['order'] as PurchaseOrder),
    purchaseLimitHistory: (facilityId, before = null) =>
      call('GET', `/purchase-orders/limits${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ decisions: b['decisions'] as LimitDecision[], next_before: text(b['next_before']) })),
    raisePurchaseOrder: (input) => call('POST', '/purchase-orders', input, decision),
    decidePurchaseOrder: (purchaseOrderId, path, input) =>
      call('POST', `/purchase-orders/${encodeURIComponent(purchaseOrderId)}/${path}`, input, decision),
    receivePurchaseOrder: (purchaseOrderId, input) =>
      call('POST', `/purchase-orders/${encodeURIComponent(purchaseOrderId)}/receipts`, input, decision),
    reversePurchaseReceipt: (receiptId, input) =>
      call('POST', `/purchase-orders/receipts/${encodeURIComponent(receiptId)}/reverse`, input, decision),
    supplierReturnable: (facilityId, receiptId) =>
      call('GET', `/purchase-orders/receipts/${encodeURIComponent(receiptId)}/returnable${query({ facility_id: facilityId })}`,
        undefined, (b) => b['lines'] as ReturnableLine[]),
    supplierReturns: (facilityId, from, to) =>
      call('GET', `/purchase-orders/returns${query({ facility_id: facilityId, from, to })}`, undefined,
        (b) => b['returns'] as SupplierReturnRow[]),
    returnToSupplier: (receiptId, input) =>
      call('POST', `/purchase-orders/receipts/${encodeURIComponent(receiptId)}/return`, input, decision),
    setPurchaseLimit: (input) => call('POST', '/purchase-orders/limits', input, decision),
    clearPurchaseLimit: (input) => call('POST', '/purchase-orders/limits/clear', input, decision),

    replenishmentSources: (q) =>
      call('GET', `/ordering-setup/sources${query({
        facility_id: q.facilityId, supplied_by: q.suppliedBy, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ sources: b['sources'] as SourceRow[], next_after: text(b['next_after']) })),
    replenishmentSourceHistory: (facilityId, itemId, before = null) =>
      call('GET', `/ordering-setup/sources/${encodeURIComponent(itemId)}${query({ facility_id: facilityId, before })}`, undefined,
        (b) => ({ decisions: b['decisions'] as SourceDecision[], next_before: text(b['next_before']) })),
    setReplenishmentSource: (itemId, input) =>
      call('POST', `/ordering-setup/sources/${encodeURIComponent(itemId)}`, input, decision),
    clearReplenishmentSource: (itemId, input) =>
      call('POST', `/ordering-setup/sources/${encodeURIComponent(itemId)}/clear`, input, decision),
    branchClosings: (facilityId) =>
      call('GET', `/branch-stock/closings${query({ facility_id: facilityId })}`, undefined,
        (b) => b['closings'] as BranchClosingRow[]),
    setBranchClosing: (branchId, input) =>
      call('POST', `/branch-stock/closings/${encodeURIComponent(branchId)}`, input, decision),
    tillDeductions: (facilityId) =>
      call('GET', `/branch-stock/till-deductions${query({ facility_id: facilityId })}`, undefined,
        (b) => b['deductions'] as TillDeductionRow[]),
    setTillDeduction: (branchId, input) =>
      call('POST', `/branch-stock/till-deductions/${encodeURIComponent(branchId)}`, input, decision),
    orderCutoffs: (q) =>
      call('GET', `/ordering-setup/cutoffs${query({ facility_id: q.facilityId, after: q.after, limit: q.limit })}`, undefined,
        (b) => ({ cutoffs: b['cutoffs'] as CutoffRow[], next_after: text(b['next_after']) })),
    orderCutoffHistory: (facilityId, before = null) =>
      call('GET', `/ordering-setup/cutoffs/${encodeURIComponent(facilityId)}${query({ before })}`, undefined,
        (b) => ({ decisions: b['decisions'] as CutoffDecision[], next_before: text(b['next_before']) })),
    setOrderCutoff: (facilityId, input) =>
      call('POST', `/ordering-setup/cutoffs/${encodeURIComponent(facilityId)}`, input, decision),
    clearOrderCutoff: (facilityId, input) =>
      call('POST', `/ordering-setup/cutoffs/${encodeURIComponent(facilityId)}/clear`, input, decision),
    parLevels: (q) =>
      call('GET', `/ordering-setup/pars/${encodeURIComponent(q.branchId)}${query({
        facility_id: q.facilityId, after: q.after, limit: q.limit,
      })}`, undefined, (b) => ({ pars: b['pars'] as ParRow[], next_after: text(b['next_after']) })),
    parLevelHistory: (facilityId, branchId, itemId, before = null) =>
      call('GET', `/ordering-setup/pars/${encodeURIComponent(branchId)}/items/${encodeURIComponent(itemId)}${query({
        facility_id: facilityId, before,
      })}`, undefined, (b) => ({ decisions: b['decisions'] as ParDecision[], next_before: text(b['next_before']) })),
    setParLevel: (branchId, input) =>
      call('POST', `/ordering-setup/pars/${encodeURIComponent(branchId)}`, input, decision),
    clearParLevel: (par, input) =>
      call('POST', `/ordering-setup/pars/${encodeURIComponent(par.branchId)}/items/${encodeURIComponent(par.itemId)}/clear`,
        input, decision),

    branchOrders: (q) =>
      call('GET', `/branch-orders${query({ facility_id: q.facilityId, state: q.state, before: q.before, limit: q.limit })}`, undefined,
        (b) => ({ orders: b['orders'] as BranchOrderRow[], next_before: text(b['next_before']) })),
    getBranchOrder: (facilityId, id) =>
      call('GET', `/branch-orders/${encodeURIComponent(id)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['order'] as BranchOrder),
    branchOrderCatalogue: (q) =>
      call('GET', `/branch-orders/catalogue${query({ facility_id: q.facilityId, branch_id: q.branchId, supplier_id: q.supplierId })}`,
        undefined, (b) => b['catalogue'] as CatalogueRow[]),
    branchOrderQuickFill: (facilityId, supplierId, basis, forDate) =>
      call('GET', `/branch-orders/quick-fill${query({ facility_id: facilityId, supplier_id: supplierId, basis, for_date: forDate })}`,
        undefined, (b) => b['lines'] as QuickFillRow[]),
    purchaseSuggestions: (facilityId, days) =>
      call('GET', `/purchase-orders/suggestions${query({ facility_id: facilityId, days: String(days) })}`, undefined,
        (b) => b['suggestions'] as SuggestionRow[]),
    productionPlan: (facilityId, day) =>
      call('GET', `/production/plan${query({ facility_id: facilityId, day })}`, undefined,
        (b) => ({ products: b['products'] as PlanRow[], ingredients: b['ingredients'] as PlanIngredientRow[] })),
    placeBranchOrder: (input) => call('POST', '/branch-orders', input, decision),
    changeBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/change`, input, decision),
    approveBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/approve`, input, decision),
    rejectBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/reject`, input, decision),
    cancelBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/cancel`, input, decision),
    dispatchBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/dispatch`, input, decision),
    receiveBranchOrder: (id, input) => call('POST', `/branch-orders/${encodeURIComponent(id)}/receive`, input, decision),
    reverseBranchOrderDispatch: (id, input) =>
      call('POST', `/branch-orders/${encodeURIComponent(id)}/dispatch/reverse`, input, decision),
    reverseBranchOrderReceipt: (id, input) =>
      call('POST', `/branch-orders/${encodeURIComponent(id)}/receipt/reverse`, input, decision),
    deliveryPhotos: (facilityId, id) =>
      call('GET', `/branch-orders/${encodeURIComponent(id)}/photos${query({ facility_id: facilityId })}`, undefined,
        (b) => b['photos'] as DeliveryPhotoRow[]),
    deliveryPhoto: (facilityId, id, photoId) =>
      call('GET', `/branch-orders/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}${query({ facility_id: facilityId })}`,
        undefined, (b) => b['photo'] as DeliveryPhoto),
    addDeliveryPhoto: (id, input) =>
      call('POST', `/branch-orders/${encodeURIComponent(id)}/photos`, input, (b) => ({ photo_id: b['photo_id'] as string })),

    branchOrderItemSummary: (q) =>
      call('GET', `/branch-order-reports/summary${query({ facility_id: q.facilityId, from: q.from, to: q.to, branch_id: q.branchId })}`,
        undefined, (b) => b['summary'] as BranchOrderSummaryRow[]),
    branchOrderBranchTotals: (q) =>
      call('GET', `/branch-order-reports/totals${query({ facility_id: q.facilityId, from: q.from, to: q.to })}`,
        undefined, (b) => b['totals'] as BranchOrderTotalRow[]),
    branchScorecard: (q) =>
      call('GET', `/branch-order-reports/scorecard${query({ from: q.from, to: q.to })}`,
        undefined, (b) => b['scorecard'] as BranchScorecardRow[]),
    branchScores: (q) =>
      call('GET', `/branch-order-reports/scores${query({ from: q.from, to: q.to })}`,
        undefined, (b) => b['scores'] as BranchScoreRow[]),
    homeCards: (q) =>
      call('GET', `/home${query({ facility_id: q.facilityId, month: q.month })}`, undefined, (b) => b['cards'] as HomeCard[]),
    managementFigures: (day) =>
      call('GET', `/home/figures${query({ day })}`, undefined, (b) => b['figures'] as ManagementFigure[]),

    recipes: (facilityId) =>
      call('GET', `/production/recipes${query({ facility_id: facilityId })}`, undefined, (b) => b['recipes'] as RecipeRow[]),
    itemRecipes: (facilityId, itemId) =>
      call('GET', `/production/recipes/${encodeURIComponent(itemId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['versions'] as RecipeVersion[]),
    productionRequirements: (q) =>
      call('GET', `/production/requirements${query({
        facility_id: q.facilityId, item_unit_id: q.itemUnitId, quantity: q.quantity, at: q.at,
      })}`,
        undefined, (b) => b['requirements'] as RequirementRow[]),
    productionBatches: (q) =>
      call('GET', `/production/batches${query({ facility_id: q.facilityId, from: q.from, to: q.to })}`, undefined,
        (b) => b['batches'] as ProductionBatchRow[]),
    productionYield: (q) =>
      call('GET', `/production/yield${query({ facility_id: q.facilityId, from: q.from, to: q.to })}`, undefined,
        (b) => b['batches'] as YieldRow[]),
    getProductionBatch: (facilityId, id) =>
      call('GET', `/production/batches/${encodeURIComponent(id)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['batch'] as ProductionBatch),
    setRecipe: (input) => call('POST', '/production/recipes', input, decision),
    withdrawRecipe: (id, input) => call('POST', `/production/recipes/${encodeURIComponent(id)}/withdraw`, input, decision),
    recordProductionBatch: (input) => call('POST', '/production/batches', input, decision),
    reverseProductionBatch: (id, input) => call('POST', `/production/batches/${encodeURIComponent(id)}/reverse`, input, decision),

    importTillSales: (input) => call('POST', '/till-sales/imports', input, (b) => b['summary'] as TillImportSummary),
    tillSalesImports: (before = null) =>
      call('GET', `/till-sales/imports${query({ before, limit: 20 })}`, undefined,
        (b) => ({ imports: b['imports'] as TillImportRow[], next_before: text(b['next_before']) })),
    tillSalesImport: (id) =>
      call('GET', `/till-sales/imports/${encodeURIComponent(id)}`, undefined, (b) => b['import'] as TillImportRow),
    tillProducts: (q) =>
      call('GET', `/till-sales/products${query({
        on: q.on, unmapped_only: q.unmappedOnly ? 'true' : null, after_code: q.after?.after_code, after_id: q.after?.after_id,
      })}`, undefined, (b) => ({ products: b['products'] as TillProductRow[], next: (b['next'] ?? null) as TillProductPage['next'] })),
    tillProductMappings: (id) =>
      call('GET', `/till-sales/products/${encodeURIComponent(id)}/mappings`, undefined, (b) => b['mappings'] as TillMappingRow[]),
    setTillProductMapping: (id, input) => call('POST', `/till-sales/products/${encodeURIComponent(id)}/mapping`, input, decision),
    clearTillProductMapping: (id, input) =>
      call('POST', `/till-sales/products/${encodeURIComponent(id)}/mapping/clear`, input, decision),
    tillSalesByBranch: (p) =>
      call('GET', `/till-sales/branches${query({ from: p.from, to: p.to })}`, undefined, (b) => b['branches'] as TillBranchRow[]),
    tillSalesByProduct: (branchId, p) =>
      call('GET', `/till-sales/branches/${encodeURIComponent(branchId)}/products${query({ from: p.from, to: p.to })}`, undefined,
        (b) => b['products'] as TillProductSalesRow[]),
    tillSalesUsage: (branchId, p) =>
      call('GET', `/till-sales/branches/${encodeURIComponent(branchId)}/usage${query({ from: p.from, to: p.to })}`, undefined,
        (b) => b['usage'] as TillUsageRow[]),
    lazywaitStatus: () => call('GET', '/lazywait/status', undefined, (b) => b['brands'] as LazywaitStatusRow[]),
    lazywaitConnectStart: (input) => call('POST', '/lazywait/connect/start', input, asIs<LazywaitConnectStart>),
    lazywaitConnect: (input) => call('POST', '/lazywait/connect', input,
      (b) => ({ decision_id: String(b['decision_id']), branch_count: Number(b['branch_count']) })),
    lazywaitDisconnect: (input) => call('POST', '/lazywait/disconnect', input, decision),
    lazywaitBranches: (brandId) => call('GET', `/lazywait/branches${query({ brand_id: brandId })}`, undefined,
      (b) => ({ connected: b['connected'] === true, lazywait: b['lazywait'] as LazywaitLiveBranch[], decided: b['decided'] as LazywaitDecidedRow[] })),
    setLazywaitBranch: (id, input) => call('POST', `/lazywait/branches/${encodeURIComponent(id)}`, input, decision),
    lazywaitPulls: (brandId, before = null) =>
      call('GET', `/lazywait/pulls${query({ brand_id: brandId, before, limit: 30 })}`, undefined,
        (b) => ({ pulls: b['pulls'] as LazywaitPullRow[], next_before: text(b['next_before']) })),
    lazywaitStaffSyncs: (brandId, before = null) =>
      call('GET', `/lazywait/staff-syncs${query({ brand_id: brandId, before, limit: 30 })}`, undefined,
        (b) => ({ syncs: b['syncs'] as LazywaitStaffSyncRow[], next_before: text(b['next_before']) })),
    lazywaitStaffLines: (syncId) =>
      call('GET', `/lazywait/staff-syncs/${encodeURIComponent(syncId)}/lines`, undefined,
        (b) => b['lines'] as LazywaitStaffLineRow[]),
    lazywaitSupplierSyncs: (brandId, before = null) =>
      call('GET', `/lazywait/supplier-syncs${query({ brand_id: brandId, before, limit: 30 })}`, undefined,
        (b) => ({ syncs: b['syncs'] as LazywaitSupplierSyncRow[], next_before: text(b['next_before']) })),
    lazywaitSupplierLines: (syncId) =>
      call('GET', `/lazywait/supplier-syncs/${encodeURIComponent(syncId)}/lines`, undefined,
        (b) => b['lines'] as LazywaitSupplierLineRow[]),
    lazywaitRawMaterials: (brandId) =>
      call('GET', `/lazywait/raw-materials${query({ brand_id: brandId })}`, undefined,
        (b) => b['raw_materials'] as LazywaitRawMaterialRow[]),
    lazywaitRawMaterialSyncs: (brandId, before = null) =>
      call('GET', `/lazywait/raw-material-syncs${query({ brand_id: brandId, before, limit: 30 })}`, undefined,
        (b) => ({ syncs: b['syncs'] as LazywaitRawMaterialSyncRow[], next_before: text(b['next_before']) })),
    lazywaitMenuSyncs: (brandId, before = null) =>
      call('GET', `/lazywait/menu-syncs${query({ brand_id: brandId, before, limit: 30 })}`, undefined,
        (b) => ({ syncs: b['syncs'] as LazywaitMenuSyncRow[], next_before: text(b['next_before']) })),
    reviewLazywaitRawMaterial: (id, input) =>
      call('POST', `/lazywait/raw-materials/${encodeURIComponent(id)}/review`, input, decision),

    cashPurchases: (q) =>
      call('GET', `/cash-purchases${query({ facility_id: q.facilityId, from: q.from, to: q.to })}`, undefined,
        (b) => b['purchases'] as CashPurchaseRow[]),
    getCashPurchase: (facilityId, id) =>
      call('GET', `/cash-purchases/${encodeURIComponent(id)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['purchase'] as CashPurchase),
    stockDay: (facilityId, day) =>
      call('GET', `/cash-purchases/day${query({ facility_id: facilityId, day })}`, undefined, (b) => b['items'] as StockDayRow[]),
    recordCashPurchase: (input) => call('POST', '/cash-purchases', input, decision),
    reverseCashPurchase: (id, input) => call('POST', `/cash-purchases/${encodeURIComponent(id)}/reverse`, input, decision),

    stockValuation: (facilityId) =>
      call('GET', `/costing${query({ facility_id: facilityId })}`, undefined, (b) => b['values'] as ValuationRow[]),
    stockCostHistory: (facilityId, itemId, before = null, limit) =>
      call('GET', `/costing/items/${encodeURIComponent(itemId)}${query({ facility_id: facilityId, before, limit })}`, undefined,
        (b) => b['entries'] as CostEntry[]),
    setStockCost: (input) => call('POST', '/costing/costs', input, decision),
    stockLosses: (facilityId, from, to) =>
      call('GET', `/costing/losses${query({ facility_id: facilityId, from, to })}`, undefined, (b) => b['losses'] as LossRow[]),
    recipeCosts: (facilityId) =>
      call('GET', `/costing/recipes${query({ facility_id: facilityId })}`, undefined, (b) => b['recipes'] as RecipeCostRow[]),
    productionUsageCost: (facilityId, from, to) =>
      call('GET', `/costing/usage${query({ facility_id: facilityId, from, to })}`, undefined, (b) => b['usage'] as UsageCostRow[]),
    stockValueOn: (facilityId, day) =>
      call('GET', `/costing/on${query({ facility_id: facilityId, day })}`, undefined, (b) => b['values'] as ValueOnRow[]),
    stockLots: (facilityId, itemId, heldOnly) =>
      call('GET', `/lots${query({ facility_id: facilityId, item_id: itemId, held: heldOnly ? 'true' : 'false' })}`, undefined,
        (b) => b['lots'] as LotRow[]),
    lotTrace: (facilityId, lotId) =>
      call('GET', `/lots/${encodeURIComponent(lotId)}/trace${query({ facility_id: facilityId })}`, undefined,
        (b) => b['trace'] as LotTraceRow[]),
    lotRuleHistory: (facilityId, itemId) =>
      call('GET', `/lots/rules/${encodeURIComponent(itemId)}${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decisions'] as LotRuleDecision[]),
    setLotRule: (itemId, input) => call('POST', `/lots/rules/${encodeURIComponent(itemId)}`, input, decision),
    clearLotRule: (itemId, input) => call('POST', `/lots/rules/${encodeURIComponent(itemId)}/clear`, input, decision),
    itemBarcodeHistory: (facilityId, itemId) =>
      call('GET', `/items/${encodeURIComponent(itemId)}/barcode${query({ facility_id: facilityId })}`, undefined,
        (b) => b['decisions'] as ItemBarcodeDecision[]),
    setItemBarcode: (itemId, input) => call('POST', `/items/${encodeURIComponent(itemId)}/barcode`, input, decision),
    clearItemBarcode: (itemId, input) => call('POST', `/items/${encodeURIComponent(itemId)}/barcode/clear`, input, decision),
    findItemByScan: (facilityId, code) =>
      call('GET', `/items/scan${query({ facility_id: facilityId, code })}`, undefined, (b) => b['match'] as ScanMatch),

    changeLog: (q) =>
      call('GET', `/change-log${query({
        facility_id: q.facilityId, source: q.source, from: q.from, to: q.to, search: q.search,
        mine: q.mineOnly ? 'true' : null, before_at: q.before?.at, before_id: q.before?.id, limit: q.limit,
      })}`, undefined, (b) => b['changes'] as ChangeLogRow[]),
    listCapabilities: () => call('GET', '/capabilities', undefined, (b) => ({
      capabilities: b['capabilities'] as CapabilitySwitchRow[], facilities: b['facilities'] as CapabilityFacility[],
    })),
    capabilityHistory: (key) => call('GET', `/capabilities/${encodeURIComponent(key)}/history`, undefined,
      (b) => b['decisions'] as CapabilityDecision[]),
    setCapabilityState: (key, input) => call('POST', `/capabilities/${encodeURIComponent(key)}/state`, input, decision),
    listRoles: () => call('GET', '/roles', undefined, (b) => ({
      roles: b['roles'] as RoleRow[], capabilities: b['capabilities'] as CapabilityRow[],
    })),
    roleHistory: (roleKey) => call('GET', `/roles/${encodeURIComponent(roleKey)}/history`, undefined,
      (b) => b['decisions'] as RoleDecision[]),
    createRole: (input) => call('POST', '/roles', input, decision),
    renameRole: (roleKey, input) => call('POST', `/roles/${encodeURIComponent(roleKey)}/rename`, input, decision),
    changeRolePermissions: (roleKey, input) => call('POST', `/roles/${encodeURIComponent(roleKey)}/permissions`, input, decision),
    retireRole: (roleKey, input) => call('POST', `/roles/${encodeURIComponent(roleKey)}/retire`, input, decision),
    listPeople: () => call('GET', '/people', undefined, (b) => b['people'] as PersonRow[]),
    grantRole: (personId, input) => call('POST', `/people/${encodeURIComponent(personId)}/roles/grant`, input, decision),
    revokeRole: (personId, input) => call('POST', `/people/${encodeURIComponent(personId)}/roles/revoke`, input, decision),

    // Finance is organisation-wide (ADR-0060 F4): no call names a facility.
    supplierInvoices: (q) =>
      call('GET', `/supplier-invoices${query({ state: q.state, supplier_id: q.supplierId, before: q.before, limit: q.limit })}`, undefined,
        (b) => ({ invoices: b['invoices'] as SupplierInvoiceRow[], next_before: text(b['next_before']) })),
    getSupplierInvoice: (id) =>
      call('GET', `/supplier-invoices/${encodeURIComponent(id)}`, undefined, (b) => b['invoice'] as SupplierInvoice),
    ordersToInvoice: (supplierId) =>
      call('GET', `/supplier-invoices/orders${query({ supplier_id: supplierId })}`, undefined, (b) => b['orders'] as InvoiceOrderRow[]),
    orderForInvoice: (id) =>
      call('GET', `/supplier-invoices/orders/${encodeURIComponent(id)}`, undefined, (b) => b['order'] as InvoiceOrder),
    recordSupplierInvoice: (input) => call('POST', '/supplier-invoices', input, decision),
    approveSupplierInvoice: (id, input) => call('POST', `/supplier-invoices/${encodeURIComponent(id)}/approve`, input, decision),
    rejectSupplierInvoice: (id, input) => call('POST', `/supplier-invoices/${encodeURIComponent(id)}/reject`, input, decision),
    voidSupplierInvoice: (id, input) => call('POST', `/supplier-invoices/${encodeURIComponent(id)}/void`, input, decision),
    billsToInvoice: () => call('GET', '/supplier-invoices/bills', undefined, (b) => b['bills'] as BillToInvoice[]),
    recordInvoiceOnBill: (billId, input) =>
      call('POST', `/supplier-invoices/bills/${encodeURIComponent(billId)}`, input, decision),
    paymentRequests: (q) =>
      call('GET', `/payment-requests${query({ state: q.state, before: q.before, limit: q.limit })}`, undefined,
        (b) => ({ requests: b['requests'] as PaymentRequestRow[], next_before: text(b['next_before']) })),
    getPaymentRequest: (id) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}`, undefined, (b) => b['request'] as PaymentRequest),
    invoicesToPay: () => call('GET', '/payment-requests/invoices', undefined, (b) => b['invoices'] as InvoiceToPay[]),
    raisePaymentRequest: (input) => call('POST', '/payment-requests', input, decision),
    approvePaymentRequest: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/approve`, input, decision),
    rejectPaymentRequest: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/reject`, input, decision),
    cancelPaymentRequest: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/cancel`, input, decision),
    markPaymentRequestPaid: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/paid`, input, decision),
    recordPaymentPart: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/parts`, input, (b) => ({
      part_id: b['part_id'] as string, paid_minor: b['paid_minor'] as number, left_minor: b['left_minor'] as number,
      state: b['state'] as 'approved' | 'paid',
    })),
    voidPaymentPart: (id, partId, input) => call('POST',
      `/payment-requests/${encodeURIComponent(id)}/parts/${encodeURIComponent(partId)}/void`, input,
      (b) => ({ part_id: b['part_id'] as string })),
    paymentRequestParts: (id) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}/parts`, undefined, (b) => b['parts'] as PaymentPartRow[]),
    paymentChanges: (q) =>
      call('GET', `/payment-requests/changes${query({ state: q.state, invoice: q.supplierInvoiceId, before: q.before, limit: q.limit })}`,
        undefined, (b) => ({ changes: b['changes'] as PaymentChangeRow[], next_before: text(b['next_before']) })),
    getPaymentChange: (id) =>
      call('GET', `/payment-requests/changes/${encodeURIComponent(id)}`, undefined, (b) => b['change'] as PaymentChange),
    requestPaymentChange: (input) => call('POST', '/payment-requests/changes', input, decision),
    approvePaymentChange: (id, input) => call('POST', `/payment-requests/changes/${encodeURIComponent(id)}/approve`, input, decision),
    rejectPaymentChange: (id, input) => call('POST', `/payment-requests/changes/${encodeURIComponent(id)}/reject`, input, decision),
    cancelPaymentChange: (id, input) => call('POST', `/payment-requests/changes/${encodeURIComponent(id)}/cancel`, input, decision),
    supplierStatements: (q) =>
      call('GET', `/payment-requests/statements${query({ supplier: q.supplierId, before: q.before, limit: q.limit })}`,
        undefined, (b) => ({ statements: b['statements'] as SupplierStatementRow[], next_before: text(b['next_before']) })),
    getSupplierStatement: (id) =>
      call('GET', `/payment-requests/statements/${encodeURIComponent(id)}`, undefined, (b) => b['statement'] as SupplierStatement),
    recordSupplierStatement: (input) => call('POST', '/payment-requests/statements', input, decision),
    recurringPayments: () => call('GET', '/payment-requests/recurring', undefined, (b) => b['recurring'] as RecurringPaymentRow[]),
    getRecurringPayment: (id) =>
      call('GET', `/payment-requests/recurring/${encodeURIComponent(id)}`, undefined, (b) => b['recurring'] as RecurringPayment),
    setRecurringPayment: (input) => call('POST', '/payment-requests/recurring', input, decision),
    retireRecurringPayment: (id, input) =>
      call('POST', `/payment-requests/recurring/${encodeURIComponent(id)}/retire`, input, decision),
    payablesCalendar: (from, to) =>
      call('GET', `/payment-requests/calendar${query({ from, to })}`, undefined, (b) => b['lines'] as PayablesCalendarLine[]),
    paymentsOverview: () => call('GET', '/payment-requests/dashboard', undefined, (b) => b['overview'] as PaymentsOverview),
    paymentsApprovalsWaiting: () =>
      call('GET', '/payment-requests/dashboard/waiting', undefined, (b) => b['waiting'] as PaymentsApprovalsWaiting),
    paymentsReport: (from, to, by) =>
      call('GET', `/payment-requests/report${query({ from, to, by })}`, undefined, (b) => b['rows'] as PaymentsBreakdownRow[]),
    expenseAlerts: () => call('GET', '/payment-requests/alerts', undefined, (b) => b['alerts'] as ExpenseAlertRow[]),
    paymentReminders: () => call('GET', '/payment-requests/reminders', undefined, (b) => b['reminders'] as PaymentReminderRow[]),
    markPaymentRemindersRead: (items) =>
      call('POST', '/payment-requests/reminders/read', { items }, (b) => Number(b['marked'])),
    purchaseBudgets: (month) =>
      call('GET', `/payment-requests/purchase-budgets?month=${encodeURIComponent(month)}`, undefined,
        (b) => b['budgets'] as PurchaseBudgetRow[]),
    setPurchaseBudget: (body) => call('POST', '/payment-requests/purchase-budgets', body, decision),
    secondApprovalLimit: () =>
      call('GET', '/payment-requests/second-approval-limit', undefined, (b) => (b['limit'] ?? null) as SecondApprovalLimit | null),
    glAccounts: () => call('GET', '/books/accounts', undefined, (b) => b['accounts'] as GlAccountRow[]),
    glTrialBalance: (from, to) =>
      call('GET', `/books/trial-balance${query({ from, to })}`, undefined, (b) => b['accounts'] as TrialBalanceRow[]),
    staffList: () => call('GET', '/staff', undefined, (b) => b['staff'] as StaffRow[]),
    staffHistory: (personId) =>
      call('GET', `/staff/${encodeURIComponent(personId)}/history`, undefined, (b) => b['decisions'] as StaffHistoryRow[]),
    staffImports: () => call('GET', '/staff/imports', undefined, (b) => b['imports'] as StaffImportRow[]),
    setStaffProfile: (personId, input) => call('POST', `/staff/${encodeURIComponent(personId)}`, input, decision),
    importStaffProfiles: ({ import_id, ...body }) => call('POST', `/staff/imports/${encodeURIComponent(import_id)}`, body, (b) => ({
      import_id: b['import_id'] as string, changed: b['changed'] as number, unchanged: b['unchanged'] as number,
    })),
    schedulingPeople: () => call('GET', '/staff/scheduling/people', undefined, (b) => b['people'] as SchedulingPerson[]),
    schedulingPlaces: () => call('GET', '/staff/scheduling/places', undefined, (b) => b['places'] as SchedulingPlace[]),
    schedulingRules: () => call('GET', '/staff/scheduling/rules', undefined, (b) => b['rules'] as SchedulingRules),
    schedulingCheck: () => call('GET', '/staff/scheduling/check', undefined, (b) => b['findings'] as SchedulingFinding[]),
    setStaffFacts: (personId, input) => call('POST', `/staff/scheduling/people/${encodeURIComponent(personId)}`, input, decision),
    setWorkplaceFacts: (placeRef, input) => call('POST', `/staff/scheduling/places/${encodeURIComponent(placeRef)}`, input, decision),
    setSchedulingRules: (input) => call('POST', '/staff/scheduling/rules', input, decision),
    staffSchedules: (personId) => call('GET', `/staff/schedules${query({ person_id: personId })}`, undefined,
      (b) => b['schedules'] as StaffScheduleRow[]),
    staffSchedule: (scheduleId) => call('GET', `/staff/schedules/${encodeURIComponent(scheduleId)}`, undefined,
      (b) => b['schedule'] as StaffSchedule),
    staffScheduleChanges: (scheduleId) => call('GET', `/staff/schedules/${encodeURIComponent(scheduleId)}/changes`, undefined,
      (b) => b['changes'] as StaffScheduleChangeRow[]),
    loadStaffSchedule: ({ schedule_id, ...body }) => call('POST', `/staff/schedules/${encodeURIComponent(schedule_id)}`, body,
      (b) => ({ decision_id: String(b['decision_id']), version: Number(b['version']) })),
    buildStaffSchedule: ({ schedule_id, ...body }) => call('POST', `/staff/schedules/${encodeURIComponent(schedule_id)}/draft`, body,
      (b) => ({ decision_id: String(b['decision_id']), version: Number(b['version']) })),
    startStaffSchedule: (scheduleId, input) => call('POST', `/staff/schedules/${encodeURIComponent(scheduleId)}/start`, input,
      (b) => ({ decision_id: String(b['decision_id']), version: Number(b['version']) })),
    setStaffScheduleDay: (scheduleId, input) => call('POST', `/staff/schedules/${encodeURIComponent(scheduleId)}/day`, input,
      (b) => ({ decision_id: String(b['decision_id']), version: Number(b['version']) })),
    setStaffSchedulePerson: (scheduleId, input) => call('POST', `/staff/schedules/${encodeURIComponent(scheduleId)}/people`, input,
      (b) => ({ decision_id: String(b['decision_id']), version: Number(b['version']) })),
    setStaffScheduleSettings: (scheduleId, input) => call('POST', `/staff/schedules/${encodeURIComponent(scheduleId)}/settings`, input, decision),
    setStaffScheduleStatus: (scheduleId, input) => call('POST', `/staff/schedules/${encodeURIComponent(scheduleId)}/status`, input, decision),
    glExportLines: (from, to) =>
      call('GET', `/books/export${query({ from, to })}`, undefined, (b) => b['lines'] as GlExportLineRow[]),
    glAccountLines: (glAccountId, from, to) =>
      call('GET', `/books/accounts/${encodeURIComponent(glAccountId)}/lines${query({ from, to })}`, undefined,
        (b) => b['lines'] as GlLineRow[]),
    setGlAccount: (glAccountId, body) => call('POST', `/books/accounts/${encodeURIComponent(glAccountId)}`, body, decision),
    switchGlAccount: (glAccountId, body) =>
      call('POST', `/books/accounts/${encodeURIComponent(glAccountId)}/switch`, body, decision),
    glJournals: (state) =>
      call('GET', `/books/journals${state === null ? '' : query({ state })}`, undefined, (b) => b['journals'] as GlJournalRow[]),
    glJournalLines: (journalId) =>
      call('GET', `/books/journals/${encodeURIComponent(journalId)}/lines`, undefined, (b) => b['lines'] as GlJournalLineRow[]),
    writeGlJournal: (journalId, body) => call('POST', `/books/journals/${encodeURIComponent(journalId)}`, body, decision),
    decideGlJournal: (journalId, step, body) =>
      call('POST', `/books/journals/${encodeURIComponent(journalId)}/${step}`, body, decision),
    reverseGlJournal: (journalId, body) =>
      call('POST', `/books/journals/${encodeURIComponent(journalId)}/reverse`, body, decision),
    glPeriods: () => call('GET', '/books/periods', undefined, (b) => b['periods'] as GlPeriodRow[]),
    bankLines: (account, from, to) =>
      call('GET', `/books/bank/lines${query({ account, from, to })}`, undefined, (b) => b['lines'] as BankLineRow[]),
    bankLineMatches: (id) =>
      call('GET', `/books/bank/lines/${encodeURIComponent(id)}/matches`, undefined, (b) => b['matches'] as BankMatchRow[]),
    bankLineSuggestions: (id) =>
      call('GET', `/books/bank/lines/${encodeURIComponent(id)}/suggestions`, undefined, (b) => b['suggestions'] as BankSuggestionRow[]),
    bankReconciliation: (account, month) => call('GET', `/books/bank/reconciliation${query({ account, month })}`, undefined,
      (b) => (b['reconciliation'] ?? null) as BankReconciliationRow | null),
    bankImports: () => call('GET', '/books/bank/imports', undefined, (b) => b['imports'] as BankImportRow[]),
    importBankStatement: (id, body) => call('POST', `/books/bank/imports/${encodeURIComponent(id)}`, body, (b) => ({
      import_id: b['import_id'] as string, imported: b['imported'] as number, left_out: b['left_out'] as number,
      rows: b['rows'] as BankImportResult['rows'],
    })),
    matchBankLine: (id, body) => call('POST', `/books/bank/lines/${encodeURIComponent(id)}/match`, body, decision),
    undoBankMatch: (id, body) => call('POST', `/books/bank/matches/${encodeURIComponent(id)}/undo`, body, decision),
    setBankLineAside: (id, body) => call('POST', `/books/bank/lines/${encodeURIComponent(id)}/aside`, body, decision),
    voidBankLine: (id, body) => call('POST', `/books/bank/lines/${encodeURIComponent(id)}/void`, body, decision),
    bankLineBookings: (id) =>
      call('GET', `/books/bank/lines/${encodeURIComponent(id)}/bookings`, undefined, (b) => b['bookings'] as BankBookingRow[]),
    bankRules: () => call('GET', '/books/bank/rules', undefined, (b) => b['rules'] as BankRuleRow[]),
    vatFigures: (from, to) => call('GET', `/books/vat/figures${query({ from, to })}`, undefined,
      (b) => (b['figures'] ?? null) as VatFiguresRow | null),
    vatEntries: (from, to) => call('GET', `/books/vat/entries${query({ from, to })}`, undefined, (b) => b['entries'] as VatEntryRow[]),
    vatReturns: () => call('GET', '/books/vat/returns', undefined, (b) => b['returns'] as VatReturnRow[]),
    booksCheck: (month) => call('GET', `/books/check?month=${encodeURIComponent(month)}`, undefined, (b) => b['checks'] as BooksCheckRow[]),
    glMonthResults: (from, to) =>
      call('GET', `/books/month-results${query({ from, to })}`, undefined, (b) => b['months'] as MonthResultRow[]),
    glBranchResults: (from, to) =>
      call('GET', `/books/branch-results${query({ from, to })}`, undefined, (b) => b['branches'] as BranchResultRow[]),
    glBudgets: (year, branchId) => call('GET',
      `/books/budgets/${year}${branchId === null ? '' : `/branches/${encodeURIComponent(branchId)}`}`, undefined,
      (b) => b['accounts'] as GlBudgetRow[]),
    setGlBudget: (year, glAccountId, body) =>
      call('POST', `/books/budgets/${year}/accounts/${encodeURIComponent(glAccountId)}`, body, decision),
    glCashFlow: (from, to) => call('GET', `/books/cash-flow${query({ from, to })}`, undefined, (b) => b['flows'] as CashFlowRow[]),
    glSupplierBalances: (on) =>
      call('GET', `/books/supplier-balances${query({ on })}`, undefined, (b) => b['suppliers'] as SupplierBalanceRow[]),
    fileVatReturn: (id, body) => call('POST', `/books/vat/returns/${encodeURIComponent(id)}`, body, decision),
    payVatReturn: (id, body) => call('POST', `/books/vat/returns/${encodeURIComponent(id)}/pay`, body, decision),
    cancelVatReturn: (id, body) => call('POST', `/books/vat/returns/${encodeURIComponent(id)}/cancel`, body, decision),
    bookBankLine: (id, body) => call('POST', `/books/bank/lines/${encodeURIComponent(id)}/book`, body, decision),
    unbookBankLine: (id, body) => call('POST', `/books/bank/bookings/${encodeURIComponent(id)}/undo`, body, decision),
    setBankRule: (id, body) => call('POST', `/books/bank/rules/${encodeURIComponent(id)}`, body, decision),
    fixedAssets: () => call('GET', '/books/fixed-assets', undefined, (b) => b['assets'] as FixedAssetRow[]),
    addFixedAsset: (id, body) => call('POST', `/books/fixed-assets/${encodeURIComponent(id)}`, body, decision),
    changeFixedAsset: (id, body) => call('POST', `/books/fixed-assets/${encodeURIComponent(id)}/change`, body, decision),
    disposeFixedAsset: (id, body) => call('POST', `/books/fixed-assets/${encodeURIComponent(id)}/dispose`, body, decision),
    cancelFixedAsset: (id, body) => call('POST', `/books/fixed-assets/${encodeURIComponent(id)}/cancel`, body, decision),
    customers: (day) => call('GET', `/books/customers${query({ day })}`, undefined, (b) => b['customers'] as CustomerRow[]),
    setCustomer: (id, body) => call('POST', `/books/customers/${encodeURIComponent(id)}`, body, decision),
    customerInvoices: (customerId) => call('GET', `/books/customer-invoices${customerId === null ? '' : query({ customer: customerId })}`,
      undefined, (b) => b['invoices'] as CustomerInvoiceRow[]),
    customerInvoiceLines: (id) =>
      call('GET', `/books/customer-invoices/${encodeURIComponent(id)}/lines`, undefined, (b) => b['lines'] as CustomerInvoiceLineRow[]),
    customerInvoiceAllocations: (id) => call('GET', `/books/customer-invoices/${encodeURIComponent(id)}/allocations`, undefined,
      (b) => b['allocations'] as CustomerAllocationRow[]),
    recordCustomerInvoice: (id, body) =>
      call('POST', `/books/customer-invoices/${encodeURIComponent(id)}`, body, (b) => ({ number: String(b['number']) })),
    recordCustomerCredit: (id, creditId, body) =>
      call('POST', `/books/customer-invoices/${encodeURIComponent(id)}/credits/${encodeURIComponent(creditId)}`, body,
        (b) => ({ number: String(b['number']) })),
    cancelCustomerInvoice: (id, body) => call('POST', `/books/customer-invoices/${encodeURIComponent(id)}/cancel`, body, decision),
    customerReceipts: (customerId) => call('GET', `/books/customer-receipts${customerId === null ? '' : query({ customer: customerId })}`,
      undefined, (b) => b['receipts'] as CustomerReceiptRow[]),
    recordCustomerReceipt: (id, body) =>
      call('POST', `/books/customer-receipts/${encodeURIComponent(id)}`, body, (b) => ({ number: String(b['number']) })),
    cancelCustomerReceipt: (id, body) => call('POST', `/books/customer-receipts/${encodeURIComponent(id)}/cancel`, body, decision),
    decideGlPeriod: (month, step, body) =>
      call('POST', `/books/periods/${encodeURIComponent(month)}/${step}`, body, decision),
    setSecondApprovalLimit: (body) => call('POST', '/payment-requests/second-approval-limit', body, decision),
    secondApprovals: () => call('GET', '/payment-requests/second-approvals', undefined, (b) => b['requests'] as SecondApprovalRow[]),
    secondApprovalOf: (paymentRequestId) =>
      call('GET', `/payment-requests/${encodeURIComponent(paymentRequestId)}/second-approval`, undefined,
        (b) => (b['second_approval'] ?? null) as SecondApprovalRow | null),
    decideSecondApproval: (paymentRequestId, answer, body) =>
      call('POST', `/payment-requests/${encodeURIComponent(paymentRequestId)}/second-approval/${answer}`, body, decision),
    expenseCategories: () => call('GET', '/payment-requests/categories', undefined, (b) => b['categories'] as ExpenseCategoryRow[]),
    setExpenseCategory: (input) => call('POST', '/payment-requests/categories', input, decision),
    retireExpenseCategory: (id, input) =>
      call('POST', `/payment-requests/categories/${encodeURIComponent(id)}/retire`, input, decision),
    costCentres: () => call('GET', '/payment-requests/cost-centres', undefined, (b) => b['cost_centres'] as CostCentreRow[]),
    costCentreDepartments: () =>
      call('GET', '/payment-requests/cost-centres/departments', undefined, (b) => b['departments'] as CostCentreDepartmentRow[]),
    setCostCentre: (input) => call('POST', '/payment-requests/cost-centres', input, decision),
    retireCostCentre: (id, input) =>
      call('POST', `/payment-requests/cost-centres/${encodeURIComponent(id)}/retire`, input, decision),
    importCostCentres: (input) => call('POST', '/payment-requests/cost-centres/import', input, (b) => ({
      import_id: b['import_id'] as string, added: b['added'] as number, renamed: b['renamed'] as number,
      unchanged: b['unchanged'] as number,
    })),
    costCentreImports: () =>
      call('GET', '/payment-requests/cost-centres/imports', undefined, (b) => b['imports'] as CostCentreImportRow[]),
    // 0057: an invoice's scanned copies and a payment's proofs, each read whole only when asked for.
    supplierInvoiceCopies: (id) =>
      call('GET', `/supplier-invoices/${encodeURIComponent(id)}/copies`, undefined, (b) => b['copies'] as PayablesDocumentRow[]),
    supplierInvoiceCopy: (id, copyId) =>
      call('GET', `/supplier-invoices/${encodeURIComponent(id)}/copies/${encodeURIComponent(copyId)}`, undefined,
        (b) => b['copy'] as PayablesDocument),
    addSupplierInvoiceCopy: (id, input) =>
      call('POST', `/supplier-invoices/${encodeURIComponent(id)}/copies`, input, (b) => ({ copy_id: b['copy_id'] as string })),
    paymentProofs: (id) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}/proofs`, undefined, (b) => b['proofs'] as PayablesDocumentRow[]),
    paymentProof: (id, copyId) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}/proofs/${encodeURIComponent(copyId)}`, undefined,
        (b) => b['proof'] as PayablesDocument),
    addPaymentProof: (id, input) =>
      call('POST', `/payment-requests/${encodeURIComponent(id)}/proofs`, input, (b) => ({ copy_id: b['copy_id'] as string })),
    budgets: (month) => call('GET', `/payment-requests/budgets${query({ month })}`, undefined, (b) => b['budgets'] as BudgetRow[]),
    paymentRequestBudget: (id) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}/budget`, undefined, (b) => b['budget'] as PaymentRequestBudget),
    paymentRequestSplit: (id) =>
      call('GET', `/payment-requests/${encodeURIComponent(id)}/split`, undefined, (b) => b['shares'] as PaymentSplitRow[]),
    setPaymentSplit: (id, input) => call('POST', `/payment-requests/${encodeURIComponent(id)}/split`, input, decision),
    proposeBudget: (input) => call('POST', '/payment-requests/budgets', input, decision),
    decideBudget: (id, kind, input) =>
      call('POST', `/payment-requests/budgets/${encodeURIComponent(id)}/${kind}`, input, decision),
    pettyCashBoxes: (facilityId) =>
      call('GET', facilityId === null ? '/payment-requests/petty-cash/boxes'
        : `/payment-requests/petty-cash/boxes/at/${encodeURIComponent(facilityId)}`, undefined, (b) => b['boxes'] as PettyCashBox[]),
    pettyCashBox: (id, from) =>
      call('GET', `/payment-requests/petty-cash/boxes/${encodeURIComponent(id)}${query({ from })}`, undefined,
        (b) => b['box'] as PettyCashBoxPage),
    pettyCashKeepers: (facilityId) =>
      call('GET', `/payment-requests/petty-cash/keepers/${encodeURIComponent(facilityId)}`, undefined,
        (b) => b['keepers'] as PettyCashKeeper[]),
    pettyCashSpendLists: (boxId) =>
      call('GET', `/payment-requests/petty-cash/boxes/${encodeURIComponent(boxId)}/spend-lists`, undefined,
        (b) => b['lists'] as PettyCashSpendList[]),
    pettyCashTopUps: () => call('GET', '/payment-requests/petty-cash/top-ups', undefined, (b) => b['top_ups'] as PettyCashTopUp[]),
    pettyCashReceipts: (id) =>
      call('GET', `/payment-requests/petty-cash/spends/${encodeURIComponent(id)}/photos`, undefined,
        (b) => b['photos'] as PettyCashReceipt[]),
    pettyCashReceipt: (id, seq) =>
      call('GET', `/payment-requests/petty-cash/spends/${encodeURIComponent(id)}/photos/${seq}`, undefined,
        (b) => b['photo'] as { seq: number; content_type: PhotoType; content_base64: string }),
    proposePettyCashBox: (input) => call('POST', '/payment-requests/petty-cash/boxes', input, decision),
    decidePettyCashBox: (target, input) =>
      call('POST', `/payment-requests/petty-cash/boxes/${encodeURIComponent(target.boxId)}/${target.decision}`, input, decision),
    recordPettyCashSpend: (input) =>
      call('POST', '/payment-requests/petty-cash/spends', input, (b) => ({ spend_id: String(b['spend_id']) })),
    voidPettyCashSpend: (id, input) =>
      call('POST', `/payment-requests/petty-cash/spends/${encodeURIComponent(id)}/void`, input,
        (b) => ({ spend_id: String(b['spend_id']) })),
    raisePettyCashTopUp: (input) => call('POST', '/payment-requests/petty-cash/top-ups', input, decision),
    decidePettyCashTopUp: (target, input) =>
      call('POST', `/payment-requests/petty-cash/top-ups/${encodeURIComponent(target.topUpId)}/${target.decision}`, input, decision),
    maintenanceJobs: (q) =>
      call('GET', `/maintenance/jobs${query({ facility_id: q.facilityId, state: q.state, before: q.before, limit: q.limit })}`,
        undefined, (b) => ({ jobs: b['jobs'] as MaintenanceJobRow[], next_before: text(b['next_before']) })),
    myMaintenanceJobs: (q) =>
      call('GET', `/maintenance/jobs/mine${query({ state: q.state, before: q.before, limit: q.limit })}`,
        undefined, (b) => ({ jobs: b['jobs'] as MaintenanceJobRow[], next_before: text(b['next_before']) })),
    getMaintenanceJob: (id) =>
      call('GET', `/maintenance/jobs/${encodeURIComponent(id)}`, undefined, (b) => b['job'] as MaintenanceJob),
    maintenanceTechnicians: () =>
      call('GET', '/maintenance/technicians', undefined, (b) => b['technicians'] as MaintenanceTechnician[]),
    reportMaintenanceJob: (input) => call('POST', '/maintenance/jobs', input, decision),
    assignMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/assign`, input, decision),
    startMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/start`, input, decision),
    doneMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/done`, input, decision),
    closeMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/close`, input, decision),
    reopenMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/reopen`, input, decision),
    cancelMaintenanceJob: (id, input) => call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/cancel`, input, decision),
    maintenanceSchedules: (facilityId) =>
      call('GET', `/maintenance/schedules${query({ facility_id: facilityId })}`, undefined,
        (b) => b['schedules'] as MaintenanceScheduleRow[]),
    getMaintenanceSchedule: (id) =>
      call('GET', `/maintenance/schedules/${encodeURIComponent(id)}`, undefined, (b) => b['schedule'] as MaintenanceSchedule),
    setMaintenanceSchedule: (id, input) => call('POST', `/maintenance/schedules/${encodeURIComponent(id)}`, input, decision),
    retireMaintenanceSchedule: (id, input) =>
      call('POST', `/maintenance/schedules/${encodeURIComponent(id)}/retire`, input, decision),
    maintenanceLicenses: (facilityId) =>
      call('GET', `/maintenance/licenses${query({ facility_id: facilityId })}`, undefined,
        (b) => b['licenses'] as MaintenanceLicenseRow[]),
    getMaintenanceLicense: (id) =>
      call('GET', `/maintenance/licenses/${encodeURIComponent(id)}`, undefined, (b) => b['license'] as MaintenanceLicense),
    setMaintenanceLicense: (id, input) => call('POST', `/maintenance/licenses/${encodeURIComponent(id)}`, input, decision),
    retireMaintenanceLicense: (id, input) =>
      call('POST', `/maintenance/licenses/${encodeURIComponent(id)}/retire`, input, decision),
    maintenanceLicenseCopies: (id) =>
      call('GET', `/maintenance/licenses/${encodeURIComponent(id)}/copies`, undefined,
        (b) => b['copies'] as MaintenanceLicenseCopyRow[]),
    maintenanceLicenseCopy: (id, copyId) =>
      call('GET', `/maintenance/licenses/${encodeURIComponent(id)}/copies/${encodeURIComponent(copyId)}`, undefined,
        (b) => b['copy'] as MaintenanceLicenseCopy),
    addMaintenanceLicenseCopy: (id, input) =>
      call('POST', `/maintenance/licenses/${encodeURIComponent(id)}/copies`, input, (b) => ({ copy_id: b['copy_id'] as string })),
    maintenanceAssets: (facilityId) =>
      call('GET', `/maintenance/assets${query({ facility_id: facilityId })}`, undefined,
        (b) => b['assets'] as MaintenanceAssetRow[]),
    getMaintenanceAsset: (id) =>
      call('GET', `/maintenance/assets/${encodeURIComponent(id)}`, undefined, (b) => b['asset'] as MaintenanceAsset),
    setMaintenanceAsset: (id, input) => call('POST', `/maintenance/assets/${encodeURIComponent(id)}`, input, decision),
    maintenanceAssetDrivers: (facilityId) =>
      call('GET', `/maintenance/asset-drivers${query({ facility_id: facilityId })}`, undefined,
        (b) => b['drivers'] as MaintenanceAssetDriver[]),
    retireMaintenanceAsset: (id, input) =>
      call('POST', `/maintenance/assets/${encodeURIComponent(id)}/retire`, input, decision),
    maintenanceJobParts: (id) =>
      call('GET', `/maintenance/jobs/${encodeURIComponent(id)}/parts`, undefined, (b) => b['parts'] as MaintenanceJobPart[]),
    issueMaintenanceParts: (id, input) =>
      call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/parts`, input, decision),
    driverRoutes: (facilityId) =>
      call('GET', `/deliveries/routes${query({ facility_id: facilityId })}`, undefined, (b) => b['drivers'] as DriverRouteRow[]),
    deliveryBoard: (facilityId, runDate) =>
      call('GET', `/deliveries/board${query({ facility_id: facilityId, run_date: runDate })}`, undefined,
        (b) => b['orders'] as DeliveryBoardRow[]),
    pickingSheet: (facilityId, driverId, runDate) =>
      call('GET', `/deliveries/picking${query({ facility_id: facilityId, driver_id: driverId, run_date: runDate })}`, undefined,
        (b) => b['lines'] as PickingLine[]),
    myDeliveries: (runDate) =>
      call('GET', `/deliveries/mine${query({ run_date: runDate })}`, undefined, (b) => b['stops'] as MyDeliveryRow[]),
    driverPerformance: (from, to) =>
      call('GET', `/deliveries/performance${query({ from, to })}`, undefined, (b) => b['drivers'] as DriverPerformanceRow[]),
    setDriverRoute: (id, input) => call('POST', `/deliveries/routes/${encodeURIComponent(id)}`, input, decision),
    assignDelivery: (id, input) => call('POST', `/deliveries/orders/${encodeURIComponent(id)}/assign`, input, decision),
    unassignDelivery: (id, input) => call('POST', `/deliveries/orders/${encodeURIComponent(id)}/unassign`, input, decision),
    markLoaded: (id, input) => call('POST', `/deliveries/orders/${encodeURIComponent(id)}/loaded`, input, decision),
    markDelivered: (id, input) => call('POST', `/deliveries/orders/${encodeURIComponent(id)}/delivered`, input, decision),
    maintenanceJobBills: (id) =>
      call('GET', `/maintenance/jobs/${encodeURIComponent(id)}/bills`, undefined, (b) => b['bills'] as MaintenanceBill[]),
    maintenanceBillCopy: (id) =>
      call('GET', `/maintenance/bills/${encodeURIComponent(id)}/copy`, undefined, (b) => b['copy'] as MaintenanceBillCopy),
    maintenanceContractors: () =>
      call('GET', '/maintenance/contractors', undefined, (b) => b['contractors'] as MaintenanceContractor[]),
    maintenanceCosts: (q) =>
      call('GET', `/maintenance/costs${query({ facility_id: q.facilityId, from: q.from, to: q.to })}`,
        undefined, (b) => b['costs'] as MaintenanceCost[]),
    recordMaintenanceBill: (id, input) =>
      call('POST', `/maintenance/jobs/${encodeURIComponent(id)}/bills`, input, (b) => ({ bill_id: b['bill_id'] as string })),
    voidMaintenanceBill: (id, input) =>
      call('POST', `/maintenance/bills/${encodeURIComponent(id)}/void`, input, (b) => ({ bill_id: b['bill_id'] as string })),
  };
}

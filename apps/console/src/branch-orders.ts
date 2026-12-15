/**
 * The branch-order screens' logic (module 10, step 3), kept out of .tsx so
 * test/branch-orders.test.ts can read it.
 *
 * AN ORDER HAS TWO SIDES (ADR-0034 §4). Its branch places, changes and receives it; its
 * supplier, a warehouse or a factory, approves, rejects, sends and reverses. Someone working
 * for the organisation may act on either side. The screens read and write from where the
 * person is working (orderPlace), state it on every write as `facility_id` — the facility,
 * or null for the organisation, never left out — and offer a decision only on the side 0026
 * would take it from (orderActions).
 *
 * A POSITION IS ASKED ONLY AT THE BRANCH (B5). Placing, changing, cancelling a waiting order
 * and receiving, done at the branch, send the phone's position, which 0026 checks against
 * the branch's area and keeps none of (B6). Done for the organisation they send null, and
 * the supplier's decisions carry none. The browser hands a position as numbers; it is sent
 * as decimal text (positionOf), as the edge requires, so no float is ever read back.
 *
 * NO LINE NAMES A PRICE. 0026 prices every line at the moment the order was placed (ADR-0027
 * §8), so a form shows the catalogue's price now as an estimate and sends only a pack and a
 * quantity, decimal text throughout (stock.ts, quantityInput).
 *
 * A RECEIPT STATES EVERY LINE SENT (ADR-0034 §6): what was short and what was damaged, "0"
 * where none, together never more than was sent, compared as decimal text, never as floats.
 *
 * WHAT IS CHECKED HERE IS A COURTESY. 0026 decides every rule.
 *
 * Requirements: INV-014 · INV-016 · INV-008 · IAM-006 · IAM-P11 · PRG-014
 */
import type {
  ApproveBranchOrderInput, BranchOrder, BranchOrderLineInput, BranchOrderState, BranchReceiptLineInput, CancelBranchOrderInput,
  CatalogueRow, ChangeBranchOrderInput, DispatchBranchOrderInput, PlaceBranchOrderInput, Position, ReceiveBranchOrderInput,
  RejectBranchOrderInput, ReverseBranchOrderInput, ViewerFacility,
} from './api.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';
import { compareQuantity, lineAmount } from './purchase-orders.ts';
import { quantityInput } from './stock.ts';

/** An order's states, in 0026's order (branch_order_state_is_known). */
export const BRANCH_ORDER_STATES = ['pending', 'approved', 'rejected', 'cancelled', 'dispatched', 'received'] as const;

/** The decisions 0026 records about an order (branch_order_decision_kind_is_known), for labels. */
export const BRANCH_ORDER_KINDS = [
  'order_placed', 'order_changed', 'order_approved', 'order_rejected', 'order_cancelled',
  'order_dispatched', 'dispatch_reversed', 'order_received', 'receipt_reversed',
] as const;

/** 0026's line limit (branch_order_lines_are_stated). */
export const MAX_BRANCH_ORDER_LINES = 200;

/** A note, as 0026 keeps it: trimmed, at most 500 characters (branch_order_note_is_canonical). */
export const MAX_NOTE = 500;

/** The capability, and what its reads ask besides (0026: every order read asks read on items). */
export const BRANCH_ORDERS = 'ordering.branch_orders';

/**
 * Where the person reads and acts from: a branch, a supplier (a warehouse or a factory), or
 * the organisation. An office has no orders (branch_order_read_scope). Organisation-wide
 * is the person's choice in the picker, never a fallback for an unknown facility.
 */
export type OrderPlace =
  | { readonly kind: 'org'; readonly facilityId: null }
  | { readonly kind: 'branch'; readonly facilityId: string; readonly facility: ViewerFacility }
  | { readonly kind: 'supplier'; readonly facilityId: string; readonly facility: ViewerFacility }
  | { readonly kind: 'none' };

export function orderPlace(facilityId: string | null, facility: ViewerFacility | undefined): OrderPlace {
  if (facilityId === null) return { kind: 'org', facilityId: null };
  if (facility === undefined) return { kind: 'none' };
  if (facility.facility_type === 'branch') return { kind: 'branch', facilityId, facility };
  if (facility.facility_type === 'warehouse' || facility.facility_type === 'factory') return { kind: 'supplier', facilityId, facility };
  return { kind: 'none' };
}

/** What the person may do with branch orders where they work, by 0026's gates. */
export interface BranchOrderRights {
  /** Read on branch orders and on items here: every 0026 read asks both. */
  readonly sees: boolean;
  /** Place, change, cancel a waiting order, receive, and send: write here. */
  readonly writes: boolean;
  /** Approve, reject, cancel an approved order, and reverse: approve here. */
  readonly approves: boolean;
  /** Send and reverse move stock: write on stock here too. */
  readonly movesStock: boolean;
}

export const NO_BRANCH_ORDER_RIGHTS: BranchOrderRights = { sees: false, writes: false, approves: false, movesStock: false };

/** New work is admitted where the capability is enabled or in pilot (erp.capability_admits_new_work()), never in a preview. */
function admits(viewer: Viewer, capability: string, action: 'write' | 'approve'): boolean {
  const state = stateOf(viewer, capability);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, capability, action);
}

/**
 * The rights where the person works, from a viewer computed there, as 0026 asks there. `entry`
 * is the menu's: its visibility is the read every order route asks. Nothing is offered at an
 * office.
 */
export function branchOrderRights(place: OrderPlace, viewer: Viewer, entry: NavItem,
                                  itemIsVisible: (item: NavItem, viewer: Viewer) => boolean): BranchOrderRights {
  if (place.kind === 'none') return NO_BRANCH_ORDER_RIGHTS;
  const sees = itemIsVisible(entry, viewer);
  return {
    sees,
    writes: sees && admits(viewer, BRANCH_ORDERS, 'write'),
    approves: sees && admits(viewer, BRANCH_ORDERS, 'approve'),
    movesStock: sees && admits(viewer, 'inventory.stock', 'write'),
  };
}

/** Whether an order may be placed from here: at a branch, or for the organisation (the branch side). */
export function placesOrders(place: OrderPlace, rights: BranchOrderRights): boolean {
  return rights.writes && (place.kind === 'branch' || place.kind === 'org');
}

/** What an order's page offers, by its state and the side the person acts from. */
export interface BranchOrderActions {
  readonly change: boolean;
  readonly approve: boolean;
  readonly reject: boolean;
  readonly cancel: boolean;
  readonly dispatch: boolean;
  readonly receive: boolean;
  readonly reverseDispatch: boolean;
  readonly reverseReceipt: boolean;
}

export const NO_ACTIONS: BranchOrderActions = {
  change: false, approve: false, reject: false, cancel: false, dispatch: false, receive: false, reverseDispatch: false, reverseReceipt: false,
};

/**
 * The decisions offered on an order, as 0026 would take them (ADR-0034 §4):
 *
 *   change            pending; the branch side, with write
 *   approve, reject   pending; the supplier side, with approve
 *   cancel            pending on the branch side with write; approved on the supplier side with approve
 *   dispatch          approved; the supplier side, with write and write on stock
 *   receive           dispatched; the branch side, with write
 *   reverse dispatch  dispatched; the supplier side, with approve and write on stock
 *   reverse receipt   received; the supplier side, with approve and write on stock
 *
 * The branch side is the order's branch or the organisation; the supplier side its supplier
 * or the organisation. A place known to be closed is offered nothing: 0026 refuses it.
 */
export function orderActions(order: { readonly state: BranchOrderState; readonly branch_id: string; readonly supplier_id: string },
                             place: OrderPlace, rights: BranchOrderRights, placeOpen: boolean): BranchOrderActions {
  if (place.kind === 'none' || !placeOpen) return NO_ACTIONS;
  const branchSide = place.kind === 'org' || (place.kind === 'branch' && place.facilityId === order.branch_id);
  const supplierSide = place.kind === 'org' || (place.kind === 'supplier' && place.facilityId === order.supplier_id);
  const s = order.state;
  return {
    change: s === 'pending' && branchSide && rights.writes,
    approve: s === 'pending' && supplierSide && rights.approves,
    reject: s === 'pending' && supplierSide && rights.approves,
    cancel: (s === 'pending' && branchSide && rights.writes) || (s === 'approved' && supplierSide && rights.approves),
    dispatch: s === 'approved' && supplierSide && rights.writes && rights.movesStock,
    receive: s === 'dispatched' && branchSide && rights.writes,
    reverseDispatch: s === 'dispatched' && supplierSide && rights.approves && rights.movesStock,
    reverseReceipt: s === 'received' && supplierSide && rights.approves && rights.movesStock,
  };
}

/** Whether a write from here sends the phone's position: only when acting at the branch (B5). */
export function asksPosition(place: OrderPlace): boolean {
  return place.kind === 'branch';
}

/** A number the browser gave, as decimal text of at most `places` decimals, without exponent or trailing zeros. */
function decimalText(n: number, places: number): string {
  const s = n.toFixed(places);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** The edge's own patterns (supabase/functions/_shared/branch-orders.ts), which a position sent must meet. */
export const COORDINATE = /^-?\d{1,3}(\.\d{1,15})?$/;
export const ACCURACY = /^\d{1,9}(\.\d{1,15})?$/;

/**
 * The browser's reading as the edge takes it: each a decimal text, never a number. Seven
 * decimals of a degree are about a centimetre, finer than any phone reads. Null when the
 * reading is not a position on Earth: the form then says it could not read one.
 */
export function positionOf(c: { readonly latitude: number; readonly longitude: number; readonly accuracy: number }): Position | null {
  if (![c.latitude, c.longitude, c.accuracy].every(Number.isFinite)) return null;
  if (Math.abs(c.latitude) > 90 || Math.abs(c.longitude) > 180 || c.accuracy < 0) return null;
  const p = { latitude: decimalText(c.latitude, 7), longitude: decimalText(c.longitude, 7), accuracy_m: decimalText(c.accuracy, 1) };
  // -0.0000000 is "-0": the edge's pattern takes it, and the database reads it as 0.
  return COORDINATE.test(p.latitude) && COORDINATE.test(p.longitude) && ACCURACY.test(p.accuracy_m) ? p : null;
}

/** One line as an order form holds it: the pack chosen and the quantity as typed. */
export interface DraftBranchLine {
  readonly itemUnitId: string;
  readonly quantity: string;
}

export type BranchLineProblem =
  | { readonly kind: 'no_lines' }
  | { readonly kind: 'too_many' }
  | { readonly kind: 'pack'; readonly line: number }
  | { readonly kind: 'quantity'; readonly line: number }
  | { readonly kind: 'repeat'; readonly line: number; readonly first: number };

/**
 * The lines an order states: each a pack and a quantity of packs as decimal text above
 * nothing, one line per pack (branch_order_line_pack_once). A problem names its line,
 * counted from 1. Nothing else goes on a line: no price, which is 0026's.
 */
export function branchOrderLines(drafts: readonly DraftBranchLine[]):
  { ok: true; value: BranchOrderLineInput[] } | { ok: false; problem: BranchLineProblem } {
  if (drafts.length === 0) return { ok: false, problem: { kind: 'no_lines' } };
  if (drafts.length > MAX_BRANCH_ORDER_LINES) return { ok: false, problem: { kind: 'too_many' } };
  const seen = new Map<string, number>();
  const lines: BranchOrderLineInput[] = [];
  for (const [i, d] of drafts.entries()) {
    const line = i + 1;
    if (d.itemUnitId === '') return { ok: false, problem: { kind: 'pack', line } };
    const first = seen.get(d.itemUnitId);
    if (first !== undefined) return { ok: false, problem: { kind: 'repeat', line, first } };
    seen.set(d.itemUnitId, line);
    const q = quantityInput(d.quantity, false);
    if (!q.ok) return { ok: false, problem: { kind: 'quantity', line } };
    lines.push({ item_unit_id: d.itemUnitId, quantity: q.value });
  }
  return { ok: true, value: lines };
}

/** The packs an order form offers: those with a price now. A pack without one is not ordered (ADR-0034 §5). */
export function orderablePacks(catalogue: readonly CatalogueRow[]): CatalogueRow[] {
  return catalogue.filter((c) => c.price_minor !== null);
}

/**
 * What the lines come to at the catalogue's prices now, in whole halalas, or null when a line
 * cannot be read or its pack has no price. An estimate: 0026 prices the order at the moment
 * it was placed, which a change or an approval keeps.
 */
export function estimate(lines: readonly DraftBranchLine[], catalogue: readonly CatalogueRow[]): bigint | null {
  const price = new Map(catalogue.map((c) => [c.item_unit_id, c.price_minor]));
  let total = 0n;
  for (const l of lines) {
    const q = quantityInput(l.quantity, false);
    const p = price.get(l.itemUnitId);
    if (!q.ok || p === undefined || p === null) return null;
    total += lineAmount(q.value, p);
  }
  return total;
}

/** An order's lines in force, as a form starts from them: a change or an approval states them again whole. */
export function draftsOf(order: Pick<BranchOrder, 'lines'>): DraftBranchLine[] {
  return order.lines.map((l) => ({ itemUnitId: l.item_unit_id, quantity: l.quantity }));
}

/** Whether the lines typed say the same as the order's: an approval that changes nothing is approved as it stands. */
export function sameLines(order: Pick<BranchOrder, 'lines'>, lines: readonly BranchOrderLineInput[]): boolean {
  return order.lines.length === lines.length
    && order.lines.every((l, i) => l.item_unit_id === lines[i]!.item_unit_id && compareQuantity(l.quantity, lines[i]!.quantity) === 0);
}

/** What a receipt form holds for one line sent: what was short and what was damaged, as typed. */
export interface DraftReceiptLine {
  readonly short: string;
  readonly damaged: string;
}

export type BranchReceiptProblem =
  | { readonly kind: 'short'; readonly line: number }
  | { readonly kind: 'damaged'; readonly line: number }
  | { readonly kind: 'more_than_sent'; readonly line: number };

/** Decimal text a + b, exactly: both 0020's shape, twelve digits and six places at most. */
function addQuantities(a: string, b: string): string {
  const micro = (q: string): bigint => {
    const [whole, part = ''] = q.split('.');
    return BigInt(whole!) * 1_000_000n + BigInt(part.padEnd(6, '0'));
  };
  const sum = micro(a) + micro(b);
  const whole = sum / 1_000_000n;
  const part = (sum % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return part === '' ? whole.toString() : `${whole}.${part}`;
}

/**
 * A receipt's lines: every line sent, each its number, what was short and what was damaged,
 * decimal text, "0" where the box was left blank — a blank is "all arrived", which is what
 * the person reads beside it. Together never more than was sent
 * (branch_order_receipt_not_more_than_sent). A problem names the order's line number.
 */
export function branchReceiptLines(order: Pick<BranchOrder, 'lines'>, typed: Readonly<Record<number, DraftReceiptLine>>):
  { ok: true; value: BranchReceiptLineInput[] } | { ok: false; problem: BranchReceiptProblem } {
  const lines: BranchReceiptLineInput[] = [];
  for (const l of order.lines) {
    const t = typed[l.line_no] ?? { short: '', damaged: '' };
    const short = t.short.trim() === '' ? { ok: true as const, value: '0' } : quantityInput(t.short, true);
    if (!short.ok) return { ok: false, problem: { kind: 'short', line: l.line_no } };
    const damaged = t.damaged.trim() === '' ? { ok: true as const, value: '0' } : quantityInput(t.damaged, true);
    if (!damaged.ok) return { ok: false, problem: { kind: 'damaged', line: l.line_no } };
    if (compareQuantity(addQuantities(short.value, damaged.value), l.quantity) > 0) {
      return { ok: false, problem: { kind: 'more_than_sent', line: l.line_no } };
    }
    lines.push({ line_no: l.line_no, short_quantity: short.value, damaged_quantity: damaged.value });
  }
  return { ok: true, value: lines };
}

/** Optional text as the routes take it: blank is null. */
const optional = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** A new order: its ids minted when the form opened, the branch and the supplier chosen, from where the person works. */
export function placeBody(ids: { decision_id: string; branch_order_id: string }, f: {
  facilityId: string | null; branchId: string; supplierId: string; lines: readonly BranchOrderLineInput[]; note: string;
  position: Position | null;
}): PlaceBranchOrderInput {
  return {
    decision_id: ids.decision_id,
    branch_order_id: ids.branch_order_id,
    // Stated, null included: the edge refuses a write that leaves it out.
    facility_id: f.facilityId,
    branch_id: f.branchId,
    supplier_id: f.supplierId,
    lines: f.lines,
    note: optional(f.note),
    position: f.position,
  };
}

/** A waiting order's lines stated again whole, against the decision read. The order is the path. */
export function changeBody(ids: { decision_id: string }, f: {
  facilityId: string | null; expectedDecisionId: string; lines: readonly BranchOrderLineInput[]; note: string; position: Position | null;
}): ChangeBranchOrderInput {
  return {
    decision_id: ids.decision_id, facility_id: f.facilityId, expected_decision_id: f.expectedDecisionId,
    lines: f.lines, note: optional(f.note), position: f.position,
  };
}

/** An approval: the lines stated whole when the supplier changed them (B7), null to approve as it stands. */
export function approveBody(ids: { decision_id: string }, f: {
  facilityId: string | null; expectedDecisionId: string; lines: readonly BranchOrderLineInput[] | null; note: string;
}): ApproveBranchOrderInput {
  return {
    decision_id: ids.decision_id, facility_id: f.facilityId, expected_decision_id: f.expectedDecisionId,
    // Stated, null included: the edge refuses an approval that leaves it out.
    lines: f.lines, note: optional(f.note),
  };
}

export function rejectBody(ids: { decision_id: string }, f: { facilityId: string | null; note: string }): RejectBranchOrderInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, note: f.note.trim() };
}

export function cancelBody(ids: { decision_id: string }, f: {
  facilityId: string | null; note: string; position: Position | null;
}): CancelBranchOrderInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, note: f.note.trim(), position: f.position };
}

/** A dispatch is a stock movement too, under the same id: its override, where held, lets stock go below zero (D1). */
export function dispatchBody(ids: { decision_id: string }, f: {
  facilityId: string | null; note: string; overrideReason: string;
}): DispatchBranchOrderInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, note: optional(f.note), override_reason: optional(f.overrideReason) };
}

export function receiveBody(ids: { decision_id: string }, f: {
  facilityId: string | null; lines: readonly BranchReceiptLineInput[]; note: string; position: Position | null;
}): ReceiveBranchOrderInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, lines: f.lines, note: optional(f.note), position: f.position };
}

/** A dispatch or a receipt reversed, through its order: which one is the path. */
export function reverseBody(ids: { decision_id: string }, f: {
  facilityId: string | null; note: string; overrideReason: string;
}): ReverseBranchOrderInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, note: f.note.trim(), override_reason: optional(f.overrideReason) };
}

/** The receipt standing on an order: the newest not reversed. A received order has exactly one. */
export function standingReceipt(order: Pick<BranchOrder, 'receipts'>): BranchOrder['receipts'][number] | null {
  return [...order.receipts].reverse().find((r) => r.reversed_by_decision_id === null) ?? null;
}

/** Whether what Start over read holds the decision in doubt: every write here is a decision on the order's log. */
export function holdsDecision(seen: unknown, decisionId: string): boolean {
  return (seen as BranchOrder).decisions.some((d) => d.decision_id === decisionId);
}

/**
 * 0026's refusals that mean the order is no longer in the state the page read: someone else
 * approved, sent, cancelled or received it while the page was open. 0026 checks the state
 * before the stamp, so these are refusals, not `stale`. The page then reads the order again,
 * so it offers what the new state takes (found in review).
 */
export const STATE_MOVED = ['branch_order_not_pending', 'branch_order_not_approved',
  'branch_order_not_dispatched', 'branch_order_not_received'] as const;

export function stateMoved(refusal: { readonly constraint: string | null }): boolean {
  return (STATE_MOVED as readonly (string | null)[]).includes(refusal.constraint);
}

/** 0026's refusals that a position settles, by moving or by asking: the form then says what to do. */
export const POSITION_REFUSALS: ReadonlySet<string> = new Set([
  'position_required', 'position_outside_facility', 'position_too_vague', 'facility_has_no_area',
]);

/** 0026's refusal when a dispatch or a reversal would take stock below zero (D1): the form then offers the override. */
export const WOULD_GO_NEGATIVE = 'stock_would_go_negative';

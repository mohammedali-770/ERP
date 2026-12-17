/**
 * The branch closing times page's logic, kept out of .tsx so test/branch-stock.test.ts can read
 * it (Wave 3, ADR-0080).
 *
 * A BRANCH'S BUSINESS DAY ENDS AT ITS CLOSING TIME (Q-06, as the owner answered it). 0070 keeps
 * one per branch, and dates every stock movement there by the one in force at its moment. A
 * branch with none holds no stock, so this page is where branch stock is switched on, one
 * branch at a time, before the capability is opened.
 *
 * A CLOSING TIME IS 'HH:MM' TEXT, typed on the 24-hour clock and checked by 0070's own pattern;
 * never a time input, a number or a moment. A set states the stamp it was read against: the
 * branch's as_of_decision_id, or null for one that never had a closing time.
 *
 * WHO SETS ONE: write on inventory.branch_stock organisation-wide, as 0070 asks
 * (erp.set_branch_closing(): assert_permitted(…, 'write', null)). So the form is offered only
 * while working organisation-wide, never in a preview.
 *
 * Requirements: INV-003 · INV-007 · PRG-014
 */
import type {
  BranchClosingRow, BranchTransferLineRow, BranchTransferRow, BranchWasteInput, CancelTransferInput, ClosingCountDue,
  ClosingCountInput, ReceiveTransferInput, SendTransferInput, SetBranchClosingInput, SetTillDeductionInput, StockAdjustmentInput,
  StockLineInput, TillDeductionRow, ViewerFacility,
} from './api.ts';
import { compareQuantity } from './purchase-orders.ts';
import { quantityInput } from './stock.ts';
import type { PreparedPhoto } from './delivery-photos.ts';
import { latinDigits } from './format.ts';
import { addDays, daysBetween, isDay } from './branch-order-reports.ts';
import { riyadhDay } from './table.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable, type NavItem, type Viewer } from './navigation.ts';

/** 0070's rule for a closing time (set_branch_closing: branch_closing_is_valid): 00:00 to 23:59. */
export const CLOSING_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** A closing time as typed: '02:00', '2:00' or '0200', Arabic-Indic digits read; anything else refused. */
export function closingInput(raw: string): { ok: true; value: string } | { ok: false } {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(latinDigits(raw).trim());
  if (m === null) return { ok: false };
  const value = `${m[1]!.padStart(2, '0')}:${m[2]!}`;
  return CLOSING_PATTERN.test(value) ? { ok: true, value } : { ok: false };
}

/** Whether a closing time is after midnight: before noon, as 0070's erp.branch_day_for() reads it. */
export function closesAfterMidnight(closing: string): boolean {
  return closing < '12:00';
}

/** The body a set sends: the decision, the time, the stamp read, the reason. No branch: it is the path. */
export function setClosingBody(ids: { decision_id: string }, f: {
  closing: string; expectedDecisionId: string | null; reason: string;
}): SetBranchClosingInput {
  return { decision_id: ids.decision_id, closing: f.closing, expected_decision_id: f.expectedDecisionId, reason: f.reason.trim() };
}

const ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_closings')!;

/** Whether the page is shown: as its menu entry, read on branch stock and the capability not hidden. */
export function seesClosings(viewer: Viewer): boolean {
  return itemIsVisible(ENTRY, viewer);
}

/** Whether closing times are set here: write on branch stock while it admits new work, organisation-wide, never in a preview. */
export function setsClosings(viewer: Viewer, facilityId: string | null): boolean {
  return facilityId === null && itemIsWritable(ENTRY, viewer);
}

/** Whether a row offers its form: the person sets closing times, and the branch is open. */
export function closingEditable(sets: boolean, row: BranchClosingRow): boolean {
  return sets && row.status === 'open';
}

/** Whether a lost write is known to have landed: the branch's stamp is the decision it carried. */
export function closingRecorded(rows: readonly BranchClosingRow[], facilityId: string, decisionId: string): boolean {
  return rows.some((r) => r.facility_id === facilityId && r.as_of_decision_id === decisionId);
}

/**
 * TILL SALES OFF BRANCH STOCK (0076, W3-F). A switch per branch, set on this page by whoever
 * sets closing times, as 0076 asks the same right organisation-wide. On, it names the business
 * day till sales start coming off from: never before the branch's own day, which the closings
 * list reads, so no past day moves. Off is a stop, sent as `starts_on: null`. Only an open branch
 * with a closing time offers it: 0076 refuses one without by name.
 */
export function tillDeductionEditable(sets: boolean, row: BranchClosingRow): boolean {
  return closingEditable(sets, row) && row.closing !== null && row.business_day !== null;
}

/** The day typed to start from: a calendar day, Arabic-Indic digits read, not before the branch's business day. */
export function tillStartInput(raw: string, businessDay: string): { ok: true; value: string } | { ok: false } {
  const day = latinDigits(raw).trim();
  return isDay(day) && daysBetween(businessDay, day) >= 0 ? { ok: true, value: day } : { ok: false };
}

/** The body a switch sends: the decision, the day or null to stop, the stamp read, the reason. No branch: it is the path. */
export function setTillDeductionBody(ids: { decision_id: string }, f: {
  startsOn: string | null; expectedDecisionId: string | null; reason: string;
}): SetTillDeductionInput {
  return { decision_id: ids.decision_id, starts_on: f.startsOn, expected_decision_id: f.expectedDecisionId, reason: f.reason.trim() };
}

/** Whether a lost switch is known to have landed: the branch's stamp is the decision it carried. */
export function tillDeductionRecorded(rows: readonly TillDeductionRow[], facilityId: string, decisionId: string): boolean {
  return rows.some((r) => r.facility_id === facilityId && r.as_of_decision_id === decisionId);
}

/** The branch worked at, when it is one: the stock pages read its closing time from the list. */
export function workingBranch(facility: ViewerFacility | undefined): ViewerFacility | undefined {
  return facility?.facility_type === 'branch' ? facility : undefined;
}

/**
 * Whether a closing count is offered now (0071, W3-A): the last day the branch closed is due
 * until six hours after its close, unless a count already closed it. 'open' offers it; 'done'
 * and 'closed' say why not; null when no closing time was in force then. The clock is only a
 * courtesy: 0071 reads its own, and refuses a late one by name.
 */
export function closingCountOffer(due: ClosingCountDue | null, now: number): 'open' | 'done' | 'closed' | null {
  if (due === null) return null;
  if (due.decision_id !== null) return 'done';
  return now <= Date.parse(due.open_until) ? 'open' : 'closed';
}

/** The body a closing count sends: the decision, each line's pack and quantity, the reason. No branch, day or moment. */
export function closingCountBody(ids: { decision_id: string }, lines: readonly StockLineInput[], reason: string): ClosingCountInput {
  return {
    decision_id: ids.decision_id,
    lines: lines.map((l) => ({ item_unit_id: l.item_unit_id, quantity: l.quantity })),
    reason: reason.trim(),
  };
}

/**
 * WASTE AND DAMAGE AT A BRANCH NEED A PHOTO (0072, W3-B, the owner's answer of 2026-12-17): one
 * to three, sent with the write-off in one request to the branch-stock function, which 0072
 * records in one transaction. 0070's stock route refuses a waste or a damage at a branch by
 * name, so the form never sends one there. An expiry, an adjustment and anything at a warehouse
 * or a factory need none.
 */
export const WASTE_PHOTO_KINDS: ReadonlySet<string> = new Set(['waste', 'damage']);
export const WASTE_PHOTOS_MAX = 3;

/** Whether a write-off of this kind at this facility is recorded with photos. */
export function wasteNeedsPhoto(facility: Pick<ViewerFacility, 'facility_type'> | null | undefined, kind: string): boolean {
  return facility?.facility_type === 'branch' && WASTE_PHOTO_KINDS.has(kind);
}

/** The photos ready to send: only those the console prepared, at most three. */
export function readyPhotos(photos: readonly PreparedPhoto[]): Extract<PreparedPhoto, { ok: true }>[] {
  return photos.filter((p): p is Extract<PreparedPhoto, { ok: true }> => p.ok).slice(0, WASTE_PHOTOS_MAX);
}

/**
 * The body a branch's waste sends: the adjustment's own fields but its facility, which is the
 * path, and each photo's type, as its bytes say, and its bytes as base64. Nothing else.
 */
export function branchWasteBody(adjustment: StockAdjustmentInput,
                                photos: readonly Extract<PreparedPhoto, { ok: true }>[]): BranchWasteInput {
  if (adjustment.kind !== 'waste' && adjustment.kind !== 'damage') throw new Error(`${adjustment.kind} takes no photo`);
  return {
    decision_id: adjustment.decision_id,
    kind: adjustment.kind,
    occurred_at: adjustment.occurred_at,
    lines: adjustment.lines,
    reason: adjustment.reason,
    override_reason: adjustment.override_reason,
    photos: photos.map((p) => ({ content_type: p.contentType, content_base64: p.base64 })),
  };
}

/**
 * TRANSFERS BETWEEN BRANCHES (0073, W3-C, the owner's answer of 2026-12-17). A branch sends stock
 * to another branch of its brand; it leaves the sender at once. The receiving branch confirms
 * what arrived of each line, and what it does not confirm goes back to the sender's stock. The
 * sender may cancel before it is received, and everything goes back.
 *
 * WHERE: only at a branch, the one worked at, which is the path of every request. Sending and
 * cancelling are the sender's; receiving the receiver's. Each request names the transfer and its
 * step in the path, never a kind or a state.
 *
 * A QUANTITY IS TEXT: what arrived is checked by 0020's pattern (0 allowed) and compared with what
 * was sent as decimal text, never as a float.
 */
const TRANSFER_ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_transfers')!;

/** Whether the page is shown: as its menu entry, read on branch stock (and items) and the capability not hidden. */
export function seesTransfers(viewer: Viewer): boolean {
  return itemIsVisible(TRANSFER_ENTRY, viewer);
}

/** Whether transfers are made here: write on branch stock while it admits new work, at a branch, never in a preview. */
export function transfersWritable(viewer: Viewer, branch: ViewerFacility | undefined): boolean {
  return branch !== undefined && itemIsWritable(TRANSFER_ENTRY, viewer);
}

/** The body a sending sends: the decision, where to, each line's pack and quantity, the reason. The sender is the path. */
export function sendTransferBody(ids: { decision_id: string }, toFacilityId: string, lines: readonly StockLineInput[],
                                 reason: string): SendTransferInput {
  return {
    decision_id: ids.decision_id,
    to_facility_id: toFacilityId,
    lines: lines.map((l) => ({ item_unit_id: l.item_unit_id, quantity: l.quantity })),
    reason: reason.trim(),
  };
}

/** What arrived of a line, as typed: 0020's pattern, 0 allowed, never more than was sent. */
export function receivedInput(raw: string, sent: string): { ok: true; value: string } | { ok: false } {
  const q = quantityInput(raw, true);
  if (!q.ok || compareQuantity(q.value, sent) > 0) return { ok: false };
  return q;
}

/**
 * The body a receipt sends: every line sent, by its number, with what arrived. A line whose
 * entry is not a quantity from 0 to what was sent is named, and nothing is built.
 */
export function receiveBody(ids: { decision_id: string }, lines: readonly BranchTransferLineRow[],
                            typed: Readonly<Record<number, string>>): { ok: true; value: ReceiveTransferInput } | { ok: false; line: number } {
  const out: { line_no: number; received: string }[] = [];
  for (const l of lines) {
    const r = receivedInput(typed[l.line_no] ?? l.sent, l.sent);
    if (!r.ok) return { ok: false, line: l.line_no };
    out.push({ line_no: l.line_no, received: r.value });
  }
  return { ok: true, value: { decision_id: ids.decision_id, lines: out } };
}

/** The body a cancellation sends: the decision and why. */
export function cancelTransferBody(ids: { decision_id: string }, reason: string): CancelTransferInput {
  return { decision_id: ids.decision_id, reason: reason.trim() };
}

/** What a transfer offers the branch reading it: receive at the receiver, cancel at the sender, only while on its way. */
export function transferOffers(row: BranchTransferRow, writes: boolean): { receive: boolean; cancel: boolean } {
  const open = writes && row.state === 'sent';
  return { receive: open && row.direction === 'in', cancel: open && row.direction === 'out' };
}

/** Whether a lost sending landed: the list holds a transfer of its id. */
export function transferSent(rows: readonly BranchTransferRow[], decisionId: string): boolean {
  return rows.some((r) => r.transfer_id === decisionId);
}

/** Whether a lost receipt or cancellation landed: the transfer ended by its id. */
export function transferEnded(rows: readonly BranchTransferRow[], transferId: string, decisionId: string): boolean {
  return rows.some((r) => r.transfer_id === transferId && r.outcome_decision_id === decisionId);
}

/**
 * USAGE BETWEEN CLOSING COUNTS (0075, W3-E, the owner's answer of 2026-12-17): what the branch
 * used, worked out from one closing count to the next, day by day; days with no closing count join
 * the next counted day. Quantities only, as the edge answers them in each item's base unit; the
 * page adds nothing up and never shows a cost.
 *
 * WHERE: only at a branch, the one worked at, which is the path. THE PERIOD is the business days
 * whose closing counts are shown, first and last both counted and both stated, as 0075 takes
 * them; never more than its 92 days. It opens on the last seven days to Riyadh's today.
 */
const USAGE_ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_usage')!;

/** 0075's longest period, in business days, both ends counted. */
export const USAGE_MAX_DAYS = 92;

/** Whether the page is shown: as its menu entry, read on branch stock and items and the capability not hidden. */
export function seesUsage(viewer: Viewer): boolean {
  return itemIsVisible(USAGE_ENTRY, viewer);
}

export interface UsagePeriod {
  /** The first and the last business day, both counted, as 0075 takes them. */
  readonly from: string;
  readonly to: string;
}

export type UsageProblem = 'first' | 'last' | 'order' | 'too_long';

/** The days typed, both counted: a half-typed day, a last day before the first or more than 92 days is refused. */
export function usagePeriod(rawFirst: string, rawLast: string):
  { readonly ok: true; readonly period: UsagePeriod } | { readonly ok: false; readonly problem: UsageProblem } {
  const first = latinDigits(rawFirst).trim();
  const last = latinDigits(rawLast).trim();
  if (!isDay(first)) return { ok: false, problem: 'first' };
  if (!isDay(last)) return { ok: false, problem: 'last' };
  if (daysBetween(first, last) < 0) return { ok: false, problem: 'order' };
  if (daysBetween(first, last) + 1 > USAGE_MAX_DAYS) return { ok: false, problem: 'too_long' };
  return { ok: true, period: { from: first, to: last } };
}

/** The last seven days to Riyadh's today, as the page opens: never UTC's day. */
export function openingUsagePeriod(now: Date): UsagePeriod {
  const today = riyadhDay(now);
  return { from: addDays(today, -6), to: today };
}


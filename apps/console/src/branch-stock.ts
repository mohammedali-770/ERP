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
import type { BranchClosingRow, ClosingCountDue, ClosingCountInput, SetBranchClosingInput, StockLineInput, ViewerFacility } from './api.ts';
import { latinDigits } from './format.ts';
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

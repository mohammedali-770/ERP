/**
 * Petty cash boxes (module 21, gap 62, ADR-0068), kept out of .tsx so test/petty-cash.test.ts can
 * read it.
 *
 * ONE KEEPER PER BOX AT A FACILITY (the owner, 2026-12-17): a box is kept at one facility, and its
 * keeper reads it and spends from it there. Everyone else reads boxes organisation-wide, through
 * payment requests.
 *
 * THE ACCOUNTANT PROPOSES, THE CFO APPROVES (the owner, 2026-12-17): whoever raises payment
 * requests proposes a box's keeper, float and most for one spend, or withdraws a proposal
 * waiting; whoever approves them approves or rejects it, never one they proposed.
 *
 * A SPEND IS AN AMOUNT, A CATEGORY, A COST CENTRE AND ONE TO THREE RECEIPT PHOTOS (the owner,
 * 2026-12-17), within the box's cap and what is in it. The photos are shrunk and drawn again in
 * the browser before sending, as a branch's waste photos are.
 *
 * A TOP-UP BRINGS THE BOX BACK TO ITS FLOAT (the owner, 2026-12-17): it names only its box, and
 * 0220 works out the amount. The CFO approves it; whoever raised it records it handed over, in
 * cash or by transfer, made by hand. Nothing is paid from here.
 *
 * MONEY IS NEVER A FLOAT (F1): a figure is typed in riyals and read into whole halalas by its
 * digits, more than nothing, within 0220's cap; totals are added in BigInt.
 *
 * Requirements: FIN-009 · PRG-014
 */
import type {
  DecidePettyCashBoxInput, DecidePettyCashTopUpInput, PettyCashBox, PettyCashBoxDecision, PettyCashBoxPage,
  PettyCashSpend, PettyCashTopUpDecision, ProposePettyCashBoxInput, RecordPettyCashSpendInput,
} from './api.ts';
import type { PreparedPhoto } from './delivery-photos.ts';
import { latinDigits } from './format.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** The capability (0220): read, write. */
export const PETTY_CASH = 'finance.petty_cash';

/** 0220's cap on a float, a cap, a spend and a top-up: 100 billion riyals, in halalas. */
export const MAX_PETTY_CASH_MINOR = 10_000_000_000_000n;

/** 0220's code (petty_cash_box_code_is_canonical). */
export const BOX_CODE = /^[A-Z0-9][A-Z0-9-]{0,19}$/;

/** 0220's bounds: a name, a spend's description, a hand-over's reference. */
export const MAX_BOX_NAME = 80;
export const MAX_DESCRIPTION = 200;
export const MAX_TOP_UP_REFERENCE = 100;

/** A spend is on a day not after today, and within the last 92 days (petty_cash_spend_day_is_stated). */
export const SPEND_DAYS_BACK = 92;

/** One to three receipt photos (petty_cash_spend_has_one_to_three_photos). */
export const RECEIPTS_MAX = 3;

/** 0220's ways of handing a top-up over (petty_cash_top_up_way_is_known). */
export const TOP_UP_WAYS = ['cash', 'bank_transfer'] as const;

export interface PettyCashRights {
  /** Holds read: the menu shows the entry. */
  readonly holds: boolean;
  /** Reads every box and the top-ups waiting: organisation-wide, with payment requests. */
  readonly manages: boolean;
  /** Proposes, withdraws and retires boxes, raises, cancels and hands over top-ups, voids spends. */
  readonly proposes: boolean;
  /** Approves and rejects boxes and top-ups someone else proposed or raised. */
  readonly approves: boolean;
  /** Reads the boxes at the facility worked at. */
  readonly readsHere: boolean;
  /** Spends from a box they keep, at the facility worked at. */
  readonly keeps: boolean;
}

export const NO_PETTY_CASH_RIGHTS: PettyCashRights = {
  holds: false, manages: false, proposes: false, approves: false, readsHere: false, keeps: false,
};

function admits(viewer: Viewer): boolean {
  const state = stateOf(viewer, PETTY_CASH);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, PETTY_CASH, 'write');
}

/**
 * What the person may do. Organisation-wide, the accountant and the CFO act through payment
 * requests too (0220 asks both); at a facility, its keeper reads and spends there.
 */
export function pettyCashRights(facilityId: string | null, viewer: Viewer, entry: NavItem,
                                visible: (i: NavItem, v: Viewer) => boolean, payments: PaymentRequestRights): PettyCashRights {
  const sees = visible(entry, viewer);
  const org = sees && facilityId === null;
  return {
    holds: sees,
    manages: org && payments.sees,
    proposes: org && payments.sees && payments.raises && admits(viewer),
    approves: org && payments.sees && payments.approves,
    readsHere: sees && facilityId !== null,
    keeps: sees && facilityId !== null && admits(viewer),
  };
}

/** A figure typed in riyals as whole halalas, more than nothing, at most two decimals, within 0220's cap. */
export function pettyAmountInput(raw: string): { ok: true; value: number } | { ok: false } {
  const v = latinDigits(raw).trim();
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return { ok: false };
  const halalas = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  if (halalas < 1n || halalas > MAX_PETTY_CASH_MINOR) return { ok: false };
  return { ok: true, value: Number(halalas) };
}

/** A box's code as 0220 takes it: upper case, letters, digits and dashes. */
export function boxCodeInput(raw: string): string | null {
  const v = latinDigits(raw).trim().toUpperCase();
  return BOX_CODE.test(v) ? v : null;
}

export type BoxAction = 'propose' | PettyCashBoxDecision | 'top_up';

/**
 * What is offered on one box, as 0220 takes it: approve and reject a proposal waiting to whoever
 * did not propose it; withdraw it to whoever proposes; a new proposal, and retiring an empty box,
 * only when nothing waits; a top-up when the box has a keeper, holds less than its float and none
 * stands.
 */
export function boxActions(box: Pick<PettyCashBox, 'status' | 'keeper_id' | 'float_minor' | 'balance_minor'
  | 'proposed_keeper_id' | 'proposed_by' | 'standing_top_up_id'>, personId: string, rights: PettyCashRights): readonly BoxAction[] {
  const out: BoxAction[] = [];
  if (box.status !== 'active') return out;
  const waiting = box.proposed_keeper_id !== null;
  if (waiting && rights.approves && box.proposed_by !== personId) out.push('approve', 'reject');
  if (waiting && rights.proposes) out.push('withdraw');
  if (!waiting && rights.proposes) out.push('propose');
  if (box.keeper_id !== null && box.float_minor !== null && rights.proposes && box.standing_top_up_id === null
      && BigInt(box.balance_minor) < BigInt(box.float_minor)) out.push('top_up');
  if (!waiting && rights.proposes && box.balance_minor === 0 && box.standing_top_up_id === null) out.push('retire');
  return out;
}

/** What is offered on a top-up: approve and reject a requested one raised by someone else; cancel while standing; handed over once approved. */
export function topUpActions(topUp: { state: string; requested_by: string }, personId: string,
                             rights: PettyCashRights): readonly PettyCashTopUpDecision[] {
  const out: PettyCashTopUpDecision[] = [];
  if (topUp.state === 'requested' && rights.approves && topUp.requested_by !== personId) out.push('approve', 'reject');
  if (topUp.state === 'approved' && rights.proposes) out.push('handed-over');
  if ((topUp.state === 'requested' || topUp.state === 'approved') && rights.proposes) out.push('cancel');
  return out;
}

/** Whether the person may spend from this box: its keeper, at its facility, while it is in use. */
export function spendsFrom(box: Pick<PettyCashBox, 'status' | 'keeper_id' | 'facility_id' | 'float_minor'>,
                           personId: string, facilityId: string | null, rights: PettyCashRights): boolean {
  return rights.keeps && box.status === 'active' && box.float_minor !== null && box.keeper_id === personId
    && box.facility_id === facilityId;
}

/** Whether a spend may be voided: by whoever proposes boxes, once. */
export function voidsSpend(spend: Pick<PettyCashSpend, 'voided'>, rights: PettyCashRights): boolean {
  return rights.proposes && !spend.voided;
}

/** What a spend may take: no more than the cap, nor than is in the box. */
export function spendRoom(box: Pick<PettyCashBox, 'cap_minor' | 'balance_minor'>): number {
  const cap = box.cap_minor === null ? 0n : BigInt(box.cap_minor);
  const left = BigInt(box.balance_minor);
  return Number(cap < left ? cap : left);
}

/** The day a spend may be on: from 92 days back to today, Riyadh's. */
export function spendDayIn(day: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${today}T00:00:00Z`);
  const d = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(d) || new Date(d).toISOString().slice(0, 10) !== day) return false;
  return d <= t && d >= t - SPEND_DAYS_BACK * 86_400_000;
}

/** The first day of the month a day is in: the box's spends are read from it. */
export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** The photos ready to send: only those the console prepared, at most three. */
export function readyReceipts(photos: readonly PreparedPhoto[]): Extract<PreparedPhoto, { ok: true }>[] {
  return photos.filter((p): p is Extract<PreparedPhoto, { ok: true }> => p.ok).slice(0, RECEIPTS_MAX);
}

/** Spent in the period read and not voided, in BigInt. */
export function spentTotal(spends: readonly Pick<PettyCashSpend, 'amount_minor' | 'voided'>[]): number {
  let total = 0n;
  for (const s of spends) if (!s.voided) total += BigInt(s.amount_minor);
  return Number(total);
}

// --- bodies ----------------------------------------------------------------------------------

const orNull = (s: string) => (s.trim() === '' ? null : s.trim());

/** A proposal: its place is box_facility_id, against the decision read, null for a new box. */
export function proposeBoxBody(ids: { decision_id: string; box_id: string }, f: {
  facilityId: string; code: string; name: string; keeperId: string; floatMinor: number; capMinor: number; reason: string;
}, expected: string | null): ProposePettyCashBoxInput {
  return {
    decision_id: ids.decision_id, box_id: ids.box_id, box_facility_id: f.facilityId, code: f.code, name: f.name.trim(),
    keeper_id: f.keeperId, float_minor: f.floatMinor, cap_minor: f.capMinor, expected_decision_id: expected,
    reason: orNull(f.reason),
  };
}

/** A box decision: against the stamp read; a reason left empty is null. */
export function decideBoxBody(ids: { decision_id: string }, reason: string, expected: string): DecidePettyCashBoxInput {
  return { decision_id: ids.decision_id, expected_decision_id: expected, reason: orNull(reason) };
}

/** A spend: its photos as their bytes say, nothing else on them. */
export function spendBody(ids: { spend_id: string }, f: {
  boxId: string; amountMinor: number; spentOn: string; expenseCategoryId: string; costCentreId: string; description: string;
  photos: readonly Extract<PreparedPhoto, { ok: true }>[];
}): RecordPettyCashSpendInput {
  return {
    spend_id: ids.spend_id, box_id: f.boxId, amount_minor: f.amountMinor, spent_on: f.spentOn,
    expense_category_id: f.expenseCategoryId, cost_centre_id: f.costCentreId, description: f.description.trim(),
    photos: f.photos.map((p) => ({ content_type: p.contentType, content_base64: p.base64 })),
  };
}

/** A top-up decision: only handing over states its day, way and reference. */
export function decideTopUpBody(ids: { decision_id: string }, decision: PettyCashTopUpDecision, f: {
  reason: string; handedOn: string; way: (typeof TOP_UP_WAYS)[number]; reference: string;
}): DecidePettyCashTopUpInput {
  if (decision === 'handed-over') {
    return { decision_id: ids.decision_id, handed_on: f.handedOn, way: f.way, reference: orNull(f.reference), reason: orNull(f.reason) };
  }
  return { decision_id: ids.decision_id, reason: orNull(f.reason) };
}

// --- start over ------------------------------------------------------------------------------

/** Did the box take the lost decision? Then it was recorded. */
export function boxHoldsDecision(box: Pick<PettyCashBoxPage, 'history'> | Pick<PettyCashBox, 'as_of_decision_id'>,
                                 decisionId: string): boolean {
  return 'history' in box ? box.history.some((h) => h.decision_id === decisionId) : box.as_of_decision_id === decisionId;
}

/** Did the box take the lost spend, or its voiding? */
export function boxHoldsSpend(box: Pick<PettyCashBoxPage, 'spends'>, spendId: string, voided = false): boolean {
  return box.spends.some((s) => s.spend_id === spendId && (!voided || s.voided));
}

/** Did the box take the lost top-up decision? A top-up's stamp is its latest decision. */
export function boxHoldsTopUp(box: Pick<PettyCashBoxPage, 'top_ups'>, topUpId: string, decisionId: string): boolean {
  return box.top_ups.some((u) => u.top_up_id === topUpId && u.as_of_decision_id === decisionId);
}

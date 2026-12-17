/**
 * A second approval for large payments (0308, ADR-0308).
 *
 * THIS IS NOT A CONTROL. erp.set_payment_second_approval_limit() asks write and
 * erp.decide_payment_second_approval() asks approve on finance.payment_second_approval, and the
 * database counts the supplier's week and holds the payment back. This file only offers what
 * those will take, and builds what is sent.
 */
import type { SecondApprovalRow } from './api.ts';
import { amountInput } from './cash-purchases.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';

export const SECOND_APPROVAL = 'finance.payment_second_approval';

/** 0308's reason bound. */
export const MAX_SECOND_REASON = 500;

export interface SecondApprovalRights {
  /** Sets or switches off the limit: write, organisation-wide, where the capability admits new work. */
  readonly setsLimit: boolean;
  /** Gives or refuses a second approval: approve, likewise. */
  readonly gives: boolean;
}

export function secondApprovalRights(facilityId: string | null, viewer: Viewer): SecondApprovalRights {
  const state = stateOf(viewer, SECOND_APPROVAL);
  const open = facilityId === null && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return { setsLimit: open && holds(viewer, SECOND_APPROVAL, 'write'), gives: open && holds(viewer, SECOND_APPROVAL, 'approve') };
}

/** A limit typed in riyals, read by its digits; empty switches it off. */
export function limitInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  if (raw.trim() === '') return { ok: true, value: null };
  const a = amountInput(raw);
  return a.ok && a.value >= 1 ? { ok: true, value: a.value } : { ok: false };
}

export function limitBody(ids: { decision_id: string }, limitMinor: number | null, expectedDecisionId: string | null,
                          reason: string) {
  return { decision_id: ids.decision_id, limit_minor: limitMinor, expected_decision_id: expectedDecisionId,
           reason: reason.trim() === '' ? null : reason.trim() };
}

/** Give or refuse: the request and the answer are the path; only the reason crosses, null for none on a give. */
export function secondBody(ids: { decision_id: string }, reason: string) {
  return { decision_id: ids.decision_id, reason: reason.trim() === '' ? null : reason.trim() };
}

/**
 * Offered only to someone who may give it, on a request that waits, and never to whoever raised
 * it or gave its first approval — 0308 refuses both.
 */
export function mayAnswer(row: SecondApprovalRow | null, requestedBy: string, me: string, rights: SecondApprovalRights): boolean {
  return row !== null && row.state === 'waiting' && rights.gives && me !== requestedBy && me !== row.approved_by;
}

/** Whether what was read holds the answer a lost request sent. */
export function secondHolds(seen: unknown, row: SecondApprovalRow | null): boolean {
  const now = (seen as SecondApprovalRow | null) ?? null;
  return row !== null && now !== null && now.state !== 'waiting';
}

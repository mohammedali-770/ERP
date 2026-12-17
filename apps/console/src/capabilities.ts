/**
 * The capability switches (0172, ADR-0130 §6): what the console offers, worked out from the viewer
 * and the list as read, and the requests it builds. Plain TypeScript so `npm test` can hold it.
 *
 * THIS IS NOT A CONTROL. Every route asks erp.assert_permitted() on platform.capability_admin,
 * organisation-wide, and 0172 refuses a stale stamp, a state already in force, a protected
 * capability closed (CAP-P08), a capability closed while one that needs it is open, or opened
 * while one it needs is closed (CAP-P07). A screen offering a state only spares a person a refusal.
 *
 * A switch is one decision at one scope: the organisation, or one open facility, whose own state
 * then comes before the organisation's (CAP-P02). It always states the decision it read at that
 * scope, `null` where the scope never had one, so two administrators never undo each other unseen.
 *
 * Requirements: CAP-P02 · CAP-P03 · CAP-P07 · CAP-P08
 */
import type { CapabilitySwitchRow, SetCapabilityStateInput } from './api.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';

/** 0010's five states, in the order its check lists them. test/capabilities.test.ts reads the migration. */
export const STATES = ['hidden', 'pilot', 'enabled', 'read_only', 'withdrawn'] as const;
export type CapabilityState = (typeof STATES)[number];

/** A switch's reason, as every decision's: stated, and at most 500 characters at the edge. */
export const REASON_MAX = 500;

/** The edge's capability key pattern, which test/capabilities.test.ts reads from its source. */
export const CAPABILITY_KEY = /^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,63}$/;

export interface CapabilitiesRights {
  /** May read the switches: the menu's entry. */
  readonly sees: boolean;
  /** May switch: capability administration's write, and not a preview (CAP-P11). */
  readonly writes: boolean;
}

/** Capability administration is protected (CAP-P08), so it is never closed, but a preview is read only. */
export function capabilitiesRights(viewer: Viewer): CapabilitiesRights {
  const open = stateOf(viewer, 'platform.capability_admin') !== 'hidden';
  const sees = open && holds(viewer, 'platform.capability_admin', 'read');
  return { sees, writes: sees && !viewer.preview && holds(viewer, 'platform.capability_admin', 'write') };
}

/** The state in force at a scope as read: a facility's own, else the organisation's (CAP-P02). */
export function stateAt(row: CapabilitySwitchRow, facilityId: string | null): string {
  if (facilityId !== null) {
    const own = row.facilities.find((f) => f.facility_id === facilityId);
    if (own !== undefined) return own.state;
  }
  return row.state;
}

/** The stamp a switch at that scope states: that scope's own decision, null where it never had one. */
export function stampAt(row: CapabilitySwitchRow, facilityId: string | null): string | null {
  if (facilityId === null) return row.decision_id;
  return row.facilities.find((f) => f.facility_id === facilityId)?.decision_id ?? null;
}

/**
 * The states offered at a scope: every state but the one in force there, and for a protected
 * capability none but `enabled` (CAP-P08).
 */
export function statesOffered(row: CapabilitySwitchRow, facilityId: string | null): CapabilityState[] {
  const current = stateAt(row, facilityId);
  // A facility that never had its own decision reads the organisation's; its own may still repeat it.
  const own = facilityId === null || row.facilities.some((f) => f.facility_id === facilityId);
  return STATES.filter((s) => (row.protected ? s === 'enabled' : true) && !(own && s === current));
}

/** Opening is pilot or enabled (CAP-P04). */
export const opens = (state: string): boolean => state === 'pilot' || state === 'enabled';

/**
 * What would stop the switch, read from the list as it stands, so the page can say so before
 * sending: the capabilities this one needs that are closed at that scope (when opening), or those
 * needing it that are open there (when closing). 0172 asks again under its lock.
 */
export function blockers(rows: readonly CapabilitySwitchRow[], row: CapabilitySwitchRow, facilityId: string | null,
                         state: string): string[] {
  const byKey = new Map(rows.map((r) => [r.capability_key, r]));
  if (opens(state)) {
    return row.depends_on.filter((k) => {
      const other = byKey.get(k);
      return other === undefined || !opens(stateAt(other, facilityId));
    });
  }
  return row.needed_by.filter((k) => {
    const other = byKey.get(k);
    return other !== undefined && opens(stateAt(other, facilityId));
  });
}

/** The capabilities, grouped by the module their key begins with, in key order. */
export function switchGroups(rows: readonly CapabilitySwitchRow[]): { group: string; rows: CapabilitySwitchRow[] }[] {
  const groups = new Map<string, CapabilitySwitchRow[]>();
  for (const r of [...rows].sort((a, b) => (a.capability_key < b.capability_key ? -1 : a.capability_key > b.capability_key ? 1 : 0))) {
    const group = r.capability_key.split('.')[0]!;
    groups.set(group, [...(groups.get(group) ?? []), r]);
  }
  return [...groups].map(([group, list]) => ({ group, rows: list }));
}

/** The request: where it is stated, never left out, and the stamp read at that scope. */
export function switchBody(ids: { decision_id: string }, row: CapabilitySwitchRow, input: {
  facilityId: string | null; state: CapabilityState; reason: string;
}): SetCapabilityStateInput {
  return {
    decision_id: ids.decision_id,
    facility_id: input.facilityId,
    state: input.state,
    expected_decision_id: stampAt(row, input.facilityId),
    reason: input.reason,
  };
}

/**
 * Roles and the people holding them (0060, ADR-0070): what the console offers, worked out from
 * the viewer, and the requests it builds. Plain TypeScript so `npm test` can hold it.
 *
 * THIS IS NOT A CONTROL. Every route asks erp.assert_permitted() on platform.identity_admin,
 * organisation-wide; a screen offering a change only spares a person a refusal.
 *
 * The owner's answers of 2026-12-16:
 *   R1  an administrator makes roles, ticks what each may do, and gives roles to people,
 *       organisation-wide or at one facility;
 *   R2  the Administrator role may be given more, never fewer of its administration's
 *       permissions: those boxes are shown ticked and cannot be cleared;
 *   R3  a role is retired once nobody holds it, and is then given to nobody.
 *
 * A change of permissions is sent as what was ticked and what was cleared against the role as
 * read, never as a whole list: 0060 refuses a permission already held or not held by name, so
 * two administrators changing different boxes keep both, and one whose box someone else
 * changed first is told to read the role again.
 *
 * Requirements: IAM-003 · IAM-006 · CAP-P04 · CAP-P08
 */
import type { CapabilityRow, PersonRole, RoleAssignmentInput, RolePermission, RoleRow } from './api.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';

/** The three actions, in the order 0011's check lists them. test/roles.test.ts reads the migration. */
export const ACTIONS = ['read', 'write', 'approve'] as const;
export type RoleAction = (typeof ACTIONS)[number];

/** 0060's erp.role_key_is_well_formed(), read from the migration by test/roles.test.ts. */
export const ROLE_KEY = /^[a-z][a-z0-9_]{1,39}$/;
/** The one key the pattern admits that 0060 refuses: `#roles/new` is the creation page. */
export const RESERVED_ROLE_KEY = 'new';
/** A key 0060 would take: its pattern, and not the creation page's name. */
export function roleKeyOk(key: string): boolean {
  return ROLE_KEY.test(key) && key !== RESERVED_ROLE_KEY;
}

/** A role's names: 1 to 80 characters each, as 0060's role_decision_names_are_short. */
export const NAME_MAX = 80;

export interface RolesRights {
  /** May read roles and people: the menu's entries. */
  readonly sees: boolean;
  /** May change them: identity administration's write, open, and not a preview. */
  readonly writes: boolean;
}

/**
 * Identity administration is protected (CAP-P08), so it is never closed, but a preview
 * (CAP-P11) is read only, as every write is.
 */
export function rolesRights(viewer: Viewer): RolesRights {
  const open = stateOf(viewer, 'platform.identity_admin') !== 'hidden';
  const sees = open && holds(viewer, 'platform.identity_admin', 'read');
  return { sees, writes: sees && !viewer.preview && holds(viewer, 'platform.identity_admin', 'write') };
}

export const permissionKey = (capability: string, action: string) => `${capability}:${action}`;

/** A role's permissions as `capability:action` keys. */
export function heldKeys(permissions: readonly RolePermission[]): Set<string> {
  return new Set(permissions.map((p) => permissionKey(p.capability_key, p.action)));
}

function asPermission(key: string): RolePermission {
  const at = key.lastIndexOf(':');
  return { capability_key: key.slice(0, at), action: key.slice(at + 1) };
}

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** What was ticked and what was cleared, against what the role held when it was read. */
export function permissionChange(held: ReadonlySet<string>, ticked: ReadonlySet<string>): {
  granted: RolePermission[]; revoked: RolePermission[];
} {
  return {
    granted: [...ticked].filter((k) => !held.has(k)).sort(byKey).map(asPermission),
    revoked: [...held].filter((k) => !ticked.has(k)).sort(byKey).map(asPermission),
  };
}

/** R2: a box the protected role holds on a protected capability is shown ticked and cannot be cleared. */
export function boxLocked(role: Pick<RoleRow, 'protected'> | null, capability: Pick<CapabilityRow, 'protected'>,
                          held: boolean): boolean {
  return role !== null && role.protected && capability.protected && held;
}

/** R3: retired only once nobody holds it, and never the protected role. */
export function retireOffered(role: RoleRow): boolean {
  return !role.protected && role.status === 'active' && role.assignments === 0;
}

/**
 * A key suggested from the English name, which the person may change: lower case, words joined
 * by underscores, a letter first, at most 40 characters. Empty when nothing usable is left, so
 * the person types one.
 */
export function suggestRoleKey(nameEn: string): string {
  const key = nameEn.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+/, '').replace(/_+$/, '').slice(0, 40)
    .replace(/_+$/, '');
  return roleKeyOk(key) ? key : '';
}

/** The capabilities, grouped by the module their key begins with, in key order. */
export function capabilityGroups(capabilities: readonly CapabilityRow[]): { group: string; rows: CapabilityRow[] }[] {
  const groups = new Map<string, CapabilityRow[]>();
  for (const c of [...capabilities].sort((a, b) => byKey(a.capability_key, b.capability_key))) {
    const group = c.capability_key.split('.')[0]!;
    groups.set(group, [...(groups.get(group) ?? []), c]);
  }
  return [...groups].map(([group, rows]) => ({ group, rows }));
}

/** The roles a person may be given: active ones they do not already hold at that scope. */
export function grantableRoles(roles: readonly RoleRow[], held: readonly PersonRole[], facilityId: string | null): RoleRow[] {
  return roles.filter((r) => r.status === 'active'
    && !held.some((h) => h.role_key === r.role_key && h.facility_id === facilityId)
    // A protected role is organisation-wide or nothing (0011).
    && !(r.protected && facilityId !== null));
}

/** A grant or revoke always states where: a facility, or null for organisation-wide. */
export function assignmentBody(ids: { decision_id: string }, input: {
  roleKey: string; facilityId: string | null; reason: string;
}): RoleAssignmentInput {
  return { decision_id: ids.decision_id, role_key: input.roleKey, facility_id: input.facilityId, reason: input.reason };
}

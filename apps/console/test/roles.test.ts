import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CapabilityRow, RoleRow } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import { NAVIGATION, type Viewer } from '../src/navigation.ts';
import {
  ACTIONS, assignmentBody, boxLocked, capabilityGroups, grantableRoles, heldKeys, NAME_MAX, permissionChange, retireOffered,
  RESERVED_ROLE_KEY, ROLE_KEY, roleKeyOk, rolesRights, suggestRoleKey,
} from '../src/roles.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216006000_role_administration.sql');
const IDENTITY = read('supabase/migrations/20261002000100_identity.sql');

const role = (over: Partial<RoleRow> = {}): RoleRow => ({
  role_key: 'shift_lead', name_en: 'Shift lead', name_ar: 'مشرف', protected: false, status: 'active',
  holders: 0, assignments: 0, permissions: [], last_decision_id: null, ...over,
});
const cap = (key: string, prot = false): CapabilityRow => ({ capability_key: key, name_en: key, name_ar: key, protected: prot, state: 'enabled' });
const viewer = (permissions: string[], preview = false): Viewer => ({
  states: new Map([['platform.identity_admin', 'enabled']]), permissions: new Set(permissions), preview,
});

test('the key, the actions and the name length are 0060\'s and 0011\'s', () => {
  assert.ok(MIGRATION.includes(`select p_role_key ~ '${ROLE_KEY.source}' and p_role_key <> '${RESERVED_ROLE_KEY}'`), 'the key pattern is erp.role_key_is_well_formed()\'s');
  assert.ok(IDENTITY.includes(`action in (${ACTIONS.map((a) => `'${a}'`).join(', ')})`), 'the actions are role_permission\'s');
  assert.ok(MIGRATION.includes(`between 1 and ${NAME_MAX}`), 'a name is at most 80 characters');
});

test('a change sends what was ticked and what was cleared against the role as read, never a whole list', () => {
  const held = heldKeys([{ capability_key: 'inventory.items', action: 'read' }, { capability_key: 'inventory.stock', action: 'write' }]);
  const ticked = new Set(['inventory.items:read', 'inventory.items:write']);
  assert.deepEqual(permissionChange(held, ticked), {
    granted: [{ capability_key: 'inventory.items', action: 'write' }],
    revoked: [{ capability_key: 'inventory.stock', action: 'write' }],
  });
  assert.deepEqual(permissionChange(held, held), { granted: [], revoked: [] }, 'nothing changed sends nothing');
});

test('R2: only the protected role\'s held boxes on a protected capability are locked', () => {
  const admin = role({ protected: true });
  assert.equal(boxLocked(admin, cap('platform.identity_admin', true), true), true, 'CONTROL: its administration stays');
  assert.equal(boxLocked(admin, cap('platform.identity_admin', true), false), false, 'an unheld box may be ticked');
  assert.equal(boxLocked(admin, cap('inventory.items'), true), false, 'what it was given beyond may be cleared');
  assert.equal(boxLocked(role(), cap('platform.identity_admin', true), true), false, 'any other role may lose it');
  assert.equal(boxLocked(null, cap('platform.identity_admin', true), true), false, 'a new role has nothing locked');
});

test('R3: retire is offered only for an active, unprotected role nobody holds', () => {
  assert.equal(retireOffered(role()), true);
  assert.equal(retireOffered(role({ assignments: 1 })), false, 'held, even by someone suspended');
  assert.equal(retireOffered(role({ protected: true })), false);
  assert.equal(retireOffered(role({ status: 'retired' })), false);
});

test('a key is suggested from the English name, and only a well-formed one', () => {
  assert.equal(suggestRoleKey('Shift Lead'), 'shift_lead');
  assert.equal(suggestRoleKey('  HR / Payroll officer '), 'hr_payroll_officer');
  assert.equal(suggestRoleKey('2nd shift'), 'nd_shift');
  assert.equal(suggestRoleKey('مشرف'), '');
  assert.equal(suggestRoleKey('New'), '', 'new is the creation page, never a role');
  assert.equal(roleKeyOk('new'), false);
  assert.equal(roleKeyOk('new_hire'), true);
  assert.equal(suggestRoleKey('x'.repeat(60)).length, 40);
});

test('a role is given only where it is not held, a retired one never, a protected one organisation-wide only', () => {
  const roles = [role(), role({ role_key: 'old', status: 'retired' }), role({ role_key: 'administrator', protected: true })];
  const held = [{ role_key: 'shift_lead', facility_id: 'f1', as_of_decision_id: 'd' }];
  assert.deepEqual(grantableRoles(roles, held, 'f1').map((r) => r.role_key), []);
  assert.deepEqual(grantableRoles(roles, held, null).map((r) => r.role_key), ['shift_lead', 'administrator']);
});

test('a grant or revoke always states where, null for organisation-wide, and never names an actor', () => {
  const body = assignmentBody({ decision_id: 'd1' }, { roleKey: 'shift_lead', facilityId: null, reason: 'r' });
  assert.ok('facility_id' in body);
  assert.equal(body.facility_id, null);
  assert.deepEqual(Object.keys(body).sort(), ['decision_id', 'facility_id', 'reason', 'role_key']);
});

test('changes are offered to identity administration\'s write, never in a preview', () => {
  assert.deepEqual(rolesRights(viewer(['platform.identity_admin:read'])), { sees: true, writes: false });
  assert.deepEqual(rolesRights(viewer(['platform.identity_admin:read', 'platform.identity_admin:write'])), { sees: true, writes: true });
  assert.deepEqual(rolesRights(viewer(['platform.identity_admin:read', 'platform.identity_admin:write'], true)), { sees: true, writes: false });
  assert.deepEqual(rolesRights(viewer([])), { sees: false, writes: false });
});

test('capabilities are grouped by their module, in key order', () => {
  const groups = capabilityGroups([cap('platform.identity_admin'), cap('inventory.stock'), cap('inventory.items')]);
  assert.deepEqual(groups.map((g) => [g.group, g.rows.map((r) => r.capability_key)]), [
    ['inventory', ['inventory.items', 'inventory.stock']], ['platform', ['platform.identity_admin']],
  ]);
});

test('roles and users have routes and menu entries under identity administration', () => {
  for (const hash of ['#roles', '#roles/new', '#roles/shift_lead', '#users', '#users/01936f00-0000-7000-8000-000000000901']) {
    const r = parseRoute(hash);
    assert.notEqual(r.screen, 'unknown', hash);
    assert.equal(formatRoute(r), hash);
  }
  assert.equal(parseRoute('#roles/Shift').screen, 'unknown');
  assert.equal(navIdOf(parseRoute('#roles/shift_lead')), 'roles');
  assert.equal(navIdOf(parseRoute('#users/01936f00-0000-7000-8000-000000000901')), 'users');
  const entries = NAVIGATION.flatMap((g) => g.items).filter((i) => i.id === 'roles' || i.id === 'users');
  assert.deepEqual(entries.map((i) => [i.id, i.capability, i.action]),
    [['users', 'platform.identity_admin', 'read'], ['roles', 'platform.identity_admin', 'read']]);
});

test('every 0060 refusal a person can meet is worded in both languages', () => {
  const messages = readFileSync(new URL('../src/messages.ts', import.meta.url), 'utf8');
  for (const constraint of ['role_key_is_taken', 'role_key_is_well_formed', 'role_decision_names_are_short', 'role_unchanged',
    'role_permission_unchanged', 'role_permission_named_once', 'role_keeps_its_administration', 'role_is_held', 'role_is_retired',
    'role_exists', 'person_role_unchanged']) {
    assert.ok(MIGRATION.includes(`constraint = '${constraint}'`) || MIGRATION.includes(`constraint ${constraint}`), `${constraint} is 0060's`);
    const key = new RegExp(`  ${constraint}: '(rule_[a-z_]+)'`).exec(messages)?.[1];
    assert.ok(key !== undefined, `${constraint} has a message`);
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key!], `${key} in ${lang}`);
  }
});

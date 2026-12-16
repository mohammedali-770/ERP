# ADR-0070 — Role administration: roles an administrator makes, and the permissions they carry

- **Status:** Proposed. The owner decided R1 to R3 (§1) on 2026-12-16, and the database
  layer, the edge functions and the console were built under them the same day
- **Date:** 2026-12-16
- **Requirements:** IAM-003 · IAM-006 · IAM-008
- **Related:** ADR-0025 · ADR-0043 · invariants I-1, I-7, I-8 ·
  `supabase/migrations/20261216006000_role_administration.sql` ·
  `supabase/functions/_shared/roles.ts` · `supabase/functions/_shared/people.ts` ·
  `apps/console/src/roles.ts`

## Context

Every feature of the ERP is already a capability (`erp.capability`), and a role already holds
read, write or approve on any of them (`erp.role_permission`, migration 0011). People already
hold roles at the organisation or at one facility (`erp.person_role`), through
`erp.grant_role()` and `erp.revoke_role()`. But only the Administrator role was ever made by a
migration; every other role came from the seed, and nothing let anyone make a role or change
what it may do. The owner asked on 2026-12-16 that "every feature is a permission and admin can
create roles and give them permissions".

## Decision

### 1. The owner's answers (2026-12-16)

- **R1. Roles, their permissions, and giving them to people who already exist.** An
  administrator makes a role, ticks read, write or approve per feature, and gives it to a
  person organisation-wide or at one facility. Adding a person or resetting a PIN is gap 38's
  users screen, and a sign-in change; it is not here.
- **R2. The Administrator role may be given more, but never loses its administration.** Its
  write on `platform.identity_admin` and `platform.capability_admin` can never be revoked, and
  it is never retired, so nobody can lock the organisation out of its own roles.
- **R3. A role is retired, never deleted, and only once nobody holds it.** A retired role is
  given to nobody again; its history stays.

### 2. Shape

Migration 0060 adds `erp.role.status` (`active` or `retired`) and two append-only logs:
`erp.role_decision` (`role_created`, `role_renamed`, `permissions_changed`, `role_retired`) and
`erp.role_permission_log`, the permissions each decision granted or revoked. Both are found by
db-check's `%_decision` / `%_log` predicate, so they get the append-only triggers and grants
every log has. A guard trigger keeps a role's key and protection fixed, its retirement final,
and refuses every delete and truncate, binding the owner too.

`erp.role` and `erp.role_permission` carry no `as_of_*` stamp. Module migrations still insert
their capabilities' permissions into the seed roles directly, and a stamp column would have to
be `NOT NULL`. Instead db-check's `role-permissions-match-their-decisions` asks that, for every
role with a decision, each permission its log last granted is held and each it last revoked is
not; it is asked of the seed and again after the probes.

### 3. Routes

`erp.create_role()`, `erp.rename_role()`, `erp.change_role_permissions()` and
`erp.retire_role()` are security definer routes gated by `platform.identity_admin` write at the
organisation. Each is retry-safe on `role_decision_pkey`, as every write route is (ADR-0025).
A change states what it grants and what it revokes, refuses an empty change, a permission named
twice, a grant already held and a revoke not held, so every logged row is a real change.

`erp.grant_role()` and `erp.revoke_role()` are replaced: retry-safe on
`identity_decision_pkey`, refusing a retired role (read `FOR SHARE`, so a retirement in flight
is waited for), a facility that does not exist, a protected role at a facility, a grant already
held and a revoke not held. `erp.list_roles()`, `erp.role_history()` and `erp.list_people()`
are reads gated by `platform.identity_admin` read.

### 4. Edge and console

Two edge functions, `roles` and `people`, pass these routes on; a grant or revoke always states
`facility_id`, `null` for organisation-wide, never read from its absence. The console adds
Administration > Roles (list, new role, a role's permission grid, rename, retire, history) and
Users (people and the roles they hold, give and take a role), offered only to identity
administration. The grid never offers to untick the Administrator's administration (R2), and
Retire is offered only to a role nobody holds (R3).

## Consequences

- A role made here is a real role at once: the next `erp.assert_permitted()` reads it.
- `platform.identity_admin` held at a facility reads nothing here and changes nothing: every
  route asks at the organisation. Giving it at a facility is refused only for protected roles,
  so a role made with it can still be given at a facility, where it does nothing.
- Amount limits and temporary access (IAM-003's amounts, IAM-007) are not here.

/**
 * What the roles and people functions ask the database: 0060's routes and reads, and 0011's
 * role assignments, made safe to retry by 0060 (ADR-0070).
 *
 * As every module's: the actor is the FIRST argument and its own, never inside an input
 * object, and the only callers are ./roles.ts and ./people.ts, which pass `session.personId`
 * there and nothing else (ADR-0025). The decision time is not a parameter: the driver passes
 * now().
 */

/** One permission: an action on a capability. Which exist is 0060's to say. */
export interface Permission {
  readonly capability_key: string;
  readonly action: string;
}

/** erp.list_roles(): every role with what it may do, and the register ticks are made against. */
export interface RolesAnswer {
  readonly roles: readonly Readonly<Record<string, unknown>>[];
  readonly capabilities: readonly Readonly<Record<string, unknown>>[];
}

export interface CreateRoleInput {
  readonly decisionId: string;
  readonly roleKey: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly permissions: readonly Permission[];
  readonly reason: string;
}

export interface RenameRoleInput {
  readonly decisionId: string;
  readonly roleKey: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly reason: string;
}

export interface ChangeRolePermissionsInput {
  readonly decisionId: string;
  readonly roleKey: string;
  readonly granted: readonly Permission[];
  readonly revoked: readonly Permission[];
  readonly reason: string;
}

export interface RetireRoleInput {
  readonly decisionId: string;
  readonly roleKey: string;
  readonly reason: string;
}

/** A role given or taken: organisation-wide when facilityId is null, stated so. */
export interface RoleAssignmentInput {
  readonly decisionId: string;
  readonly personId: string;
  readonly roleKey: string;
  readonly facilityId: string | null;
  readonly reason: string;
}

export interface RolesDb {
  listRoles(actor: string): Promise<RolesAnswer>;
  roleHistory(actor: string, roleKey: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  createRole(actor: string, input: CreateRoleInput): Promise<void>;
  renameRole(actor: string, input: RenameRoleInput): Promise<void>;
  changeRolePermissions(actor: string, input: ChangeRolePermissionsInput): Promise<void>;
  retireRole(actor: string, input: RetireRoleInput): Promise<void>;
  listPeople(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  grantRole(actor: string, input: RoleAssignmentInput): Promise<void>;
  revokeRole(actor: string, input: RoleAssignmentInput): Promise<void>;
}

/**
 * The roles function: 0060's role administration over HTTP (ADR-0070).
 *
 *   GET   /roles                              erp.list_roles()
 *   GET   /roles/{role_key}/history           erp.role_history()
 *   POST  /roles                              erp.create_role()
 *   POST  /roles/{role_key}/rename            erp.rename_role()
 *   POST  /roles/{role_key}/permissions       erp.change_role_permissions()
 *   POST  /roles/{role_key}/retire            erp.retire_role()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts): a role key in the path is a key's shape, a name
 *   is text, a permission list is a list of objects each naming a capability and an action as
 *   text. Whether the capability exists, the action is one of three, a permission is already
 *   held, the Administrator role keeps its administration (R2) or a role is held by anyone
 *   (R3) — every rule is 0060's, and its refusal comes back through ./refusal.ts.
 *
 *   THE ROLE CHANGED IS THE PATH, as a reversal's target is, so no body names another. Only a
 *   new role's key is in its body, since it has no path yet.
 *
 *   A PERMISSION carries on only its capability_key and action; anything else on it is dropped.
 *
 *   A RETRY is 409 already_recorded on role_decision_pkey; the console confirms it through the
 *   role's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import type { Permission } from './roles-db.ts';

/** A role key's shape, read from the path. That it exists, or is free, is 0060's. */
export const ROLE_KEY = /^[a-z][a-z0-9_]{0,63}$/;

export function roleKey(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ROLE_KEY.test(value)) throw new Malformed(field);
  return value;
}

/** A list of permissions, at most 500, each carrying on only its capability and action. */
function permissions(source: Source, field: string): Permission[] {
  const v = source[field];
  if (!Array.isArray(v) || v.length > 500) throw new Malformed(field);
  return v.map((p) => {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Malformed(field);
    const e = p as Source;
    const capability = e['capability_key'];
    const action = e['action'];
    if (typeof capability !== 'string' || capability.length < 1 || capability.length > 64
        || typeof action !== 'string' || action.length < 1 || action.length > 16) {
      throw new Malformed(field);
    }
    return { capability_key: capability, action };
  });
}

/** A form's limit: 500 permissions of about 70 bytes each, two names and a reason. */
const ROLE_FORM_LIMIT = 64 * 1024;

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'roles');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 0) return ok(await deps.db.listRoles(actor) as unknown as Record<string, unknown>);
    if (path.length === 2 && path[1] === 'history') {
      return ok({ decisions: await deps.db.roleHistory(actor, roleKey(path[0], 'role_key')) });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 0) {
    const b = await form(request, ROLE_FORM_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.createRole(actor, {
      decisionId,
      roleKey: roleKey(b['role_key'], 'role_key'),
      nameEn: text(b, 'name_en', 200),
      nameAr: text(b, 'name_ar', 200),
      permissions: permissions(b, 'permissions'),
      reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && ['rename', 'permissions', 'retire'].includes(path[1]!)) {
    const key = roleKey(path[0], 'role_key');
    const b = await form(request, ROLE_FORM_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const reason = text(b, 'reason', 500);
    if (path[1] === 'rename') {
      await deps.db.renameRole(actor, {
        decisionId, roleKey: key, nameEn: text(b, 'name_en', 200), nameAr: text(b, 'name_ar', 200), reason,
      });
    } else if (path[1] === 'permissions') {
      await deps.db.changeRolePermissions(actor, {
        decisionId, roleKey: key, granted: permissions(b, 'granted'), revoked: permissions(b, 'revoked'), reason,
      });
    } else {
      await deps.db.retireRole(actor, { decisionId, roleKey: key, reason });
    }
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const roles = endpoint(['GET', 'POST'], shaped(dispatch));

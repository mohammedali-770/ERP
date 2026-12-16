/**
 * The people function: who works here, the roles they hold and where, and giving or taking a
 * role (ADR-0070 R1). 0011's routes, made safe to retry by 0060.
 *
 *   GET   /people                                erp.list_people()
 *   POST  /people/{person_id}/roles/grant        erp.grant_role()
 *   POST  /people/{person_id}/roles/revoke       erp.revoke_role()
 *
 * Adding a person, switching one off and resetting a PIN are the users screen's, a sign-in
 * change the owner approves on its own (feature-gap plan, gap 38): not here.
 *
 * As ./roles.ts: the actor is the token's (ADR-0025); shape only is checked here; the person is
 * the path, so no body names another.
 *
 *   WHERE IS STATED. A grant or revoke names `facility_id`: a facility, or null for
 *   organisation-wide. Left out, or empty, it is a 400, never read as organisation-wide: a form
 *   that never chose a scope must not pass for one that chose the widest.
 *
 *   A RETRY is 409 already_recorded on identity_decision_pkey; the console confirms it by
 *   reading the person again.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import { roleKey } from './roles.ts';

/** A scope the form chose: a facility, or null for organisation-wide. Absent or empty is malformed. */
function statedFacility(source: Source): string | null {
  return source['facility_id'] === null ? null : uuid(source, 'facility_id');
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'people');
  const actor = s.personId;

  if (request.method === 'GET') {
    return path.length === 0 ? ok({ people: await deps.db.listPeople(actor) }) : noSuchRoute;
  }

  if (path.length === 3 && path[1] === 'roles' && (path[2] === 'grant' || path[2] === 'revoke')) {
    const personId = uuid({ person_id: path[0] }, 'person_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const input = {
      decisionId,
      personId,
      roleKey: roleKey(b['role_key'], 'role_key'),
      facilityId: statedFacility(b),
      reason: text(b, 'reason', 500),
    };
    if (path[2] === 'grant') await deps.db.grantRole(actor, input);
    else await deps.db.revokeRole(actor, input);
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const people = endpoint(['GET', 'POST'], shaped(dispatch));

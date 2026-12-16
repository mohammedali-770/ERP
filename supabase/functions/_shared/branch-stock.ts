/**
 * The branch-stock function: 0070's closing time route and its read over HTTP (Wave 3,
 * ADR-0080).
 *
 *   GET   /branch-stock/closings                     erp.branch_closings()
 *   POST  /branch-stock/closings/{facility_id}       erp.set_branch_closing()
 *
 * As ./ordering-setup.ts's cut-offs, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as
 *   its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). A closing time is 'HH:MM' text, never a number
 *   or a moment; that it is a time of day, that it is a branch's, that a change does not move
 *   the day the branch is in — every rule is 0070's, and its refusal comes back through
 *   ./refusal.ts. So '24:00' reaches 0070 and is refused there by name.
 *
 *   THE BRANCH IS NAMED IN THE PATH, so no body can name another.
 *
 *   THE STAMP IS STATED: `expected_decision_id`, the decision read, or null for a branch that
 *   never had a closing time. Left out, or empty, it is a 400, never read as "none".
 *
 *   THE DECISION IDS are minted by the console (I-1). A retried write is answered 409
 *   already_recorded, and the console confirms it by reading the list: the branch's stamp is
 *   the lost decision, or it was used for another.
 *
 * The read asks at the query's `facility_id`, a branch reading only itself, or
 * organisation-wide without one.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';

/** 'HH:MM' in shape: which hours and minutes are a time of day is 0070's rule. */
const CLOSING = /^\d{2}:\d{2}$/;

function closing(source: Source): string {
  const v = source['closing'];
  if (typeof v !== 'string' || !CLOSING.test(v)) throw new Malformed('closing');
  return v;
}

function statedStamp(source: Source): string | null {
  // Only null is none: absent and empty fail uuid(), and are malformed.
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'branch-stock');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 1 && path[0] === 'closings') {
      return ok({ closings: await deps.db.branchClosings(actor, facilityOf(request)) });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 2 && path[0] === 'closings') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setBranchClosing(actor, {
      decisionId, facilityId, closing: closing(b), expectedDecisionId: statedStamp(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const branchStock = endpoint(['GET', 'POST'], shaped(dispatch));

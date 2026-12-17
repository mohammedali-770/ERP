/**
 * The capabilities function: 0172's capability switches over HTTP (ADR-0130 §6).
 *
 *   GET   /capabilities                         erp.list_capabilities()
 *   GET   /capabilities/{key}/history           erp.capability_history()
 *   POST  /capabilities/{key}/state             erp.set_capability_state()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts): a key in the path is a key's shape, a state is
 *   text, a facility and a stamp are uuids or null. Whether the capability exists, the state is
 *   one of five, the facility is open, the stamp is current, the capability is protected
 *   (CAP-P08) or its dependencies are open (CAP-P07) is 0172's, and its refusal comes back
 *   through ./refusal.ts.
 *
 *   WHERE AND AGAINST WHAT ARE STATED. `facility_id` and `expected_decision_id` must be present:
 *   `null` says organisation-wide, and a scope that never had a decision. Absent, either is a 400,
 *   never read as the organisation or as "never decided".
 *
 *   THE CAPABILITY CHANGED IS THE PATH, so no body names another.
 *
 *   A RETRY is 409 already_recorded on capability_decision_pkey; the console confirms it
 *   through the capability's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';

/** A capability key's shape, read from the path: module, a dot, a name. That it exists is 0172's. */
export const CAPABILITY_KEY = /^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,63}$/;

export function capabilityKey(value: unknown, field: string): string {
  if (typeof value !== 'string' || !CAPABILITY_KEY.test(value)) throw new Malformed(field);
  return value;
}

/** A uuid or null, which must be stated: absent is never read as null. */
function statedUuid(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : uuid(source, field);
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'capabilities');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 0) {
      return ok(await deps.db.listCapabilities(actor) as unknown as Record<string, unknown>);
    }
    if (path.length === 2 && path[1] === 'history') {
      return ok({ decisions: await deps.db.capabilityHistory(actor, capabilityKey(path[0], 'capability_key')) });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 2 && path[1] === 'state') {
    const key = capabilityKey(path[0], 'capability_key');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setCapabilityState(actor, {
      decisionId,
      capabilityKey: key,
      facilityId: statedUuid(b, 'facility_id'),
      state: text(b, 'state', 16),
      expectedDecisionId: statedUuid(b, 'expected_decision_id'),
      reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const capabilities = endpoint(['GET', 'POST'], shaped(dispatch));

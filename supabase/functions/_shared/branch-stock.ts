/**
 * The branch-stock function: 0070's closing time route and its read over HTTP (Wave 3,
 * ADR-0080).
 *
 *   GET   /branch-stock/closings                     erp.branch_closings()
 *   POST  /branch-stock/closings/{facility_id}       erp.set_branch_closing()
 *   GET   /branch-stock/closing-counts/{facility_id} erp.branch_closing_count_due()     (0071)
 *   POST  /branch-stock/closing-counts/{facility_id} erp.record_branch_closing_count() (0071)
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
 *
 * A CLOSING COUNT (0071, W3-A) names its branch in the path and states no day and no moment:
 * 0071 closes the last day the branch closed, within six hours of it, and refuses a later one
 * by name. Its lines carry on only a conversion and a quantity as decimal text, a count's two
 * fields. A retry is answered on stock_decision_pkey, as every stock route's.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, form, Malformed, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid, type Source } from './fields.ts';
import type { ClosingCountLine } from './branch-stock-db.ts';

/** 'HH:MM' in shape: which hours and minutes are a time of day is 0070's rule. */
const CLOSING = /^\d{2}:\d{2}$/;

function closing(source: Source): string {
  const v = source['closing'];
  if (typeof v !== 'string' || !CLOSING.test(v)) throw new Malformed('closing');
  return v;
}

/** 0020's quantity in shape: decimal text, never a number. That it is exact is 0020's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** 1 to 500 count lines, as 0020's; only the conversion and the quantity go on. A bad line names itself. */
function countLines(source: Source): ClosingCountLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 500) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    const quantity = l['quantity'];
    if (typeof quantity !== 'string' || !QUANTITY.test(quantity)) throw new Malformed(`lines[${i}].quantity`);
    return { item_unit_id: itemUnitId, quantity };
  });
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
    if (path.length === 2 && path[0] === 'closing-counts') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      return ok({ due: await deps.db.closingCountDue(actor, facilityId) });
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
  if (path.length === 2 && path[0] === 'closing-counts') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request, 128 * 1024);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.recordClosingCount(actor, { decisionId, facilityId, lines: countLines(b), reason: text(b, 'reason', 500) });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const branchStock = endpoint(['GET', 'POST'], shaped(dispatch));

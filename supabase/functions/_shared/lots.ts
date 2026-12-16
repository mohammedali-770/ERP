/**
 * The lots function: 0029's two write routes and four reads over HTTP (module 14, step 2).
 *
 *   GET   /lots                          erp.stock_lots()
 *   GET   /lots/{lot_id}/trace           erp.lot_trace()
 *   GET   /lots/rules                    erp.lot_rules()
 *   GET   /lots/rules/{item_id}          erp.lot_rule_history()
 *   POST  /lots/rules/{item_id}          erp.set_lot_rule()
 *   POST  /lots/rules/{item_id}/clear    erp.clear_lot_rule()
 *
 * Where a lot moves, it moves through the routes that already move stock: a write-off naming
 * its lot is ./stock.ts's, and a receipt stating its label's expiry is ./purchase-orders.ts's.
 *
 * As ./stock-alerts.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether a warning period or a shelf life is in
 *   range, whether a shelf life is for what is made, whether the item may take a rule — every
 *   rule is 0029's, and its refusal comes back through ./refusal.ts.
 *
 *   THE ITEM IS THE PATH. A rule is the item's, organisation-wide (ADR-0037 §2): set and
 *   clear name the item only in the path and no facility at all, whatever the body says.
 *
 *   THE STAMP IS STATED. A set states `expected_decision_id`: the rule the form read, or
 *   `null` where the item has never had one; absent or empty is a 400, never read as "none".
 *   A clear's is always a decision: a rule cleared is one that was set.
 *
 *   A RETRY is 409 already_recorded on lot_rule_decision_pkey; a stamp that moved is 409
 *   stale on lot_rule_stale.
 *
 * WHAT IS ANSWERED: days as 'YYYY-MM-DD' text and quantities as decimal text. Lots and a lot's
 * story are read at the one facility asked; 0029 refuses them organisation-wide.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';

/** A whole number of days, as JSON's number: never text, never a fraction. Its range is 0029's. */
function days(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(field);
  return v;
}

/** A shelf life: present, a whole number of days or null for none. Absent is malformed, never "none". */
function shelfLife(source: Source): number | null {
  if (!Object.hasOwn(source, 'shelf_life_days')) throw new Malformed('shelf_life_days');
  return source['shelf_life_days'] === null ? null : days(source, 'shelf_life_days');
}

/** A stamp the form read: present, and a UUID or null. Absent or empty is malformed, never "none". */
function statedStamp(source: Source): string | null {
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

/** `held=false` lists empty lots too; held only by default, as 0029's. */
function heldOnly(query: Source): boolean {
  const v = query['held'];
  if (v === undefined || v === 'true') return true;
  if (v === 'false') return false;
  throw new Malformed('held');
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const facilityId = facilityOf(request);
  const db = deps.db;
  if (path.length === 0) {
    const itemId = q['item_id'] === undefined ? null : uuid(q, 'item_id');
    return ok({ lots: await db.stockLots(actor, { facilityId, itemId, heldOnly: heldOnly(q) }) });
  }
  if (path[0] === 'rules' && path.length === 1) return ok({ rules: await db.lotRules(actor, facilityId) });
  if (path[0] === 'rules' && path.length === 2) {
    const itemId = uuid({ item_id: path[1] }, 'item_id');
    return ok({ decisions: await db.lotRuleHistory(actor, facilityId, itemId) });
  }
  if (path.length === 2 && path[1] === 'trace') {
    const lotId = uuid({ lot_id: path[0] }, 'lot_id');
    return ok({ trace: await db.lotTrace(actor, facilityId, lotId) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'lots');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 2 && path[0] === 'rules') {
    const itemId = uuid({ item_id: path[1] }, 'item_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setLotRule(actor, {
      decisionId, itemId, warningDays: days(b, 'warning_days'), shelfLifeDays: shelfLife(b),
      expectedDecisionId: statedStamp(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 3 && path[0] === 'rules' && path[2] === 'clear') {
    const itemId = uuid({ item_id: path[1] }, 'item_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.clearLotRule(actor, {
      decisionId, itemId, expectedDecisionId: uuid(b, 'expected_decision_id'), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const lots = endpoint(['GET', 'POST'], shaped(dispatch));

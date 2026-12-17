/**
 * The costing function: 0033's one write route and two reads over HTTP (module 16, step 2).
 *
 *   GET   /costing                     erp.stock_valuation()
 *   GET   /costing/items/{item_id}     erp.stock_cost_history()
 *   POST  /costing/costs               erp.set_stock_cost()
 *   GET   /costing/losses              erp.stock_losses() (0040)
 *   GET   /costing/on                  erp.stock_value_on() (0040)
 *   GET   /costing/recipes             erp.recipe_costs() (0130)
 *   GET   /costing/usage               erp.production_usage_cost() (0130)
 *
 * As ./lots.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether the pack is the brand's and active,
 *   whether the facility holds stock, whether the cost is in range — every rule is 0033's,
 *   and its refusal comes back through ./refusal.ts.
 *
 *   A COST NAMES ITS FACILITY. `facility_id` is required and never null: a cost is a
 *   warehouse's or a factory's own (ADR-0042 §1), never organisation-wide.
 *
 *   MONEY IS WHOLE HALALAS. `price_minor` is a JSON integer: text, a fraction or a float is a
 *   400, never rounded or guessed at. A unit cost is answered as decimal text.
 *
 *   THE STAMP IS STATED. A cost states `expected_decision_id`: the latest cost set the form
 *   read, or `null` where none ever was; absent or empty is a 400, never read as "none".
 *
 *   A RETRY is 409 already_recorded on stock_cost_decision_pkey; a stamp that moved is 409
 *   stale on stock_cost_stale.
 *
 * WHAT IS ANSWERED: the valuation at one facility, or organisation-wide with no facility_id;
 * a cost card at one facility, which 0033 refuses organisation-wide. Losses in a period of two
 * calendar days (`from`, and `to` the day after the last) and the value on one `day`, each at
 * one facility or organisation-wide (ADR-0050). A day is calendar text, never a moment and
 * never defaulted to the edge's UTC clock. Recipe costs and usage in money at one factory, which
 * 0130 refuses anywhere else; usage over a period stated as losses' is (ADR-0042's step 1b
 * addendum).
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { day } from './branch-order-reports.ts';
import { facilityOf, form, listLimit, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';

/** Whole halalas, as JSON's number: never text, never a fraction. Its range is 0033's. */
function minor(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(field);
  return v;
}

/** A stamp the form read: present, and a UUID or null. Absent or empty is malformed, never "none". */
function statedStamp(source: Source): string | null {
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

/** A cost card's page ends before a cost entry: decimal text of a positive int8. */
function beforeEntry(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const facilityId = facilityOf(request);
  if (path.length === 0) return ok({ values: await deps.db.stockValuation(actor, facilityId) });
  if (path.length === 1 && path[0] === 'losses') {
    return ok({ losses: await deps.db.stockLosses(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path.length === 1 && path[0] === 'on') {
    return ok({ values: await deps.db.stockValueOn(actor, facilityId, day(q, 'day')) });
  }
  if (path.length === 1 && path[0] === 'recipes') {
    return ok({ recipes: await deps.db.recipeCosts(actor, facilityId) });
  }
  if (path.length === 1 && path[0] === 'usage') {
    return ok({ usage: await deps.db.productionUsageCost(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path.length === 2 && path[0] === 'items') {
    const itemId = uuid({ item_id: path[1] }, 'item_id');
    return ok({
      entries: await deps.db.stockCostHistory(actor, {
        facilityId, itemId, beforeEntryId: beforeEntry(q), limit: listLimit(q),
      }),
    });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'costing');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 1 && path[0] === 'costs') {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setStockCost(actor, {
      decisionId, facilityId: uuid(b, 'facility_id'), itemUnitId: uuid(b, 'item_unit_id'),
      priceMinor: minor(b, 'price_minor'), expectedDecisionId: statedStamp(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const costing = endpoint(['GET', 'POST'], shaped(dispatch));

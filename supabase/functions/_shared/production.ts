/**
 * The production function: 0028's nine runtime routes over HTTP (module 13, step 2).
 *
 *   GET   /production/recipes                              erp.recipes()
 *   GET   /production/recipes/{item_id}                    erp.item_recipes()
 *   GET   /production/requirements                         erp.production_requirements()
 *   GET   /production/batches                              erp.production_batches()
 *   GET   /production/batches/{batch_id}                   erp.get_production_batch()
 *   GET   /production/yield                                erp.production_yield() (0036)
 *   GET   /production/plan                                 erp.production_plan() and its ingredients (0041)
 *   POST  /production/recipes                              erp.set_recipe()
 *   POST  /production/recipes/{recipe_id}/withdraw         erp.withdraw_recipe()
 *   POST  /production/batches                              erp.record_production_batch()
 *   POST  /production/batches/{batch_id}/reverse           erp.reverse_production_batch()
 *
 * As ./branch-orders.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether a recipe loops, is backdated or names
 *   a finished product as an ingredient; whether a batch states every recipe item; whether
 *   stock would go below zero — every rule is 0028's or 0020's, and its refusal comes back
 *   through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: withdraw and reverse are paths, and no body names a kind or a
 *   state. The version withdrawn and the batch reversed are named only in the path.
 *
 *   THE DECISION IDS are minted by the console (I-1), and so are a new version's and a new
 *   batch's own ids. A retried write is answered 409 already_recorded on
 *   recipe_decision_pkey or production_decision_pkey — 0028 asks its own log first, so a
 *   batch's retry is never answered on the stock log's.
 *
 * THREE THINGS OF ITS OWN:
 *
 *   WHERE A WRITE ACTS FROM is stated. A recipe is set or withdrawn from a factory or the
 *   organisation: `facility_id` is always present, null for the organisation, and absent
 *   or empty is a 400, never read as organisation-wide. A batch is a stock movement, so its
 *   `facility_id` is a factory, always: null is a 400 too, as every stock write's
 *   (ADR-0029's step 2 addendum).
 *
 *   A LINE CARRIES ON ONLY ITS PACK AND QUANTITY, as decimal text, never a number: a
 *   recipe's lines and a batch's what-was-used alike. Anything else a client puts on a line
 *   is dropped, since 0028 refuses a line naming more. What the recipe expected is 0028's to
 *   work out; no client states it.
 *
 *   A MOMENT CARRIES ITS OFFSET, or is null for the database's clock: a version's
 *   `effective_from` and a batch's `produced_at`. A period of batches is two calendar days,
 *   never defaulted, as the reports' (./branch-order-reports.ts).
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  facilityOf, form, Malformed, moment, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, UUID,
  type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { ProductionLine } from './production-db.ts';

/** Decimal text. How many digits, and whether 0 is allowed, is 0028's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** A recipe or a batch is a document of up to 100 lines (0028). */
export const DOCUMENT_LIMIT = 32 * 1024;

/** Where a recipe is decided from: present, and a UUID or null for the organisation. Absent or empty is malformed. */
function actingFrom(source: Source): string | null {
  if (!Object.hasOwn(source, 'facility_id')) throw new Malformed('facility_id');
  return source['facility_id'] === null ? null : uuid(source, 'facility_id');
}

function quantity(source: Source, field: string): string {
  const v = source[field];
  if (typeof v !== 'string' || !QUANTITY.test(v)) throw new Malformed(field);
  return v;
}

/** 1 to 100 lines, each a pack by id and a quantity as decimal text, and nothing else. */
function lines(source: Source): ProductionLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 100) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    const q = l['quantity'];
    if (typeof q !== 'string' || !QUANTITY.test(q)) throw new Malformed(`lines[${i}].quantity`);
    return { item_unit_id: itemUnitId, quantity: q };
  });
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const facilityId = facilityOf(request);
  const db = deps.db;
  if (path[0] === 'recipes' && path.length === 1) return ok({ recipes: await db.recipes(actor, facilityId) });
  if (path[0] === 'recipes' && path.length === 2) {
    const itemId = uuid({ item_id: path[1] }, 'item_id');
    return ok({ versions: await db.itemRecipes(actor, facilityId, itemId) });
  }
  if (path[0] === 'requirements' && path.length === 1) {
    const requirements = await db.productionRequirements(actor, {
      facilityId, itemUnitId: uuid(q, 'item_unit_id'), quantity: quantity(q, 'quantity'), at: moment(q, 'at'),
    });
    return ok({ requirements });
  }
  if (path[0] === 'batches' && path.length === 1) {
    return ok({ batches: await db.productionBatches(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path[0] === 'plan' && path.length === 1) {
    return ok({ ...(await db.productionPlan(actor, facilityId, day(q, 'day'))) });
  }
  if (path[0] === 'yield' && path.length === 1) {
    return ok({ batches: await db.productionYield(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path[0] === 'batches' && path.length === 2) {
    const batchId = uuid({ batch_id: path[1] }, 'batch_id');
    return ok({ batch: await db.getProductionBatch(actor, facilityId, batchId) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'production');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path.length === 1 && path[0] === 'recipes') {
    const b = await form(request, DOCUMENT_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const recipeId = uuid(b, 'recipe_id');
    await db.setRecipe(actor, {
      decisionId, facilityId: actingFrom(b), recipeId, yieldUnitId: uuid(b, 'yield_unit_id'),
      yieldQuantity: quantity(b, 'yield_quantity'), lines: lines(b), effectiveFrom: moment(b, 'effective_from'),
      reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId, recipe_id: recipeId });
  }
  if (path.length === 3 && path[0] === 'recipes' && path[2] === 'withdraw') {
    const recipeId = uuid({ recipe_id: path[1] }, 'recipe_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.withdrawRecipe(actor, { decisionId, facilityId: actingFrom(b), recipeId, reason: text(b, 'reason', 500) });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 1 && path[0] === 'batches') {
    const b = await form(request, DOCUMENT_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const batchId = uuid(b, 'batch_id');
    await db.recordProductionBatch(actor, {
      decisionId, facilityId: uuid(b, 'facility_id'), batchId, itemUnitId: uuid(b, 'item_unit_id'),
      quantity: quantity(b, 'quantity'), lines: lines(b), producedAt: moment(b, 'produced_at'),
      note: optionalText(b, 'note', 500), overrideReason: optionalText(b, 'override_reason', 500),
    });
    return ok({ decision_id: decisionId, batch_id: batchId });
  }
  if (path.length === 3 && path[0] === 'batches' && path[2] === 'reverse') {
    const batchId = uuid({ batch_id: path[1] }, 'batch_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.reverseProductionBatch(actor, {
      decisionId, facilityId: uuid(b, 'facility_id'), batchId, note: text(b, 'note', 500),
      overrideReason: optionalText(b, 'override_reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const production = endpoint(['GET', 'POST'], shaped(dispatch));

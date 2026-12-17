/**
 * The deliveries function: 0080's four write routes and five reads over HTTP (Wave 4, ADR-0090).
 *
 *   GET   /deliveries/routes                      erp.driver_routes(): every driver and their usual route
 *   GET   /deliveries/board?run_date=             erp.delivery_board(), at ?facility_id= or organisation-wide
 *   GET   /deliveries/picking?driver_id=&run_date=  erp.picking_sheet(), at ?facility_id= or organisation-wide
 *   GET   /deliveries/mine?run_date=              erp.my_deliveries(): the driver's own stops
 *   GET   /deliveries/performance?from=&to=       erp.driver_performance()
 *   POST  /deliveries/routes/{driver_id}          erp.set_driver_route(): stated whole, empty clears it
 *   POST  /deliveries/orders/{id}/assign          erp.assign_delivery()
 *   POST  /deliveries/orders/{id}/unassign        erp.unassign_delivery()
 *   POST  /deliveries/orders/{id}/loaded          erp.mark_delivery(), delivery_loaded
 *   POST  /deliveries/orders/{id}/delivered       erp.mark_delivery(), delivery_delivered
 *
 * As ./maintenance.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor: on /mine,
 *   /loaded and /delivered the driver is the token.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who is a driver, which order may be carried, which
 *   step follows which: every rule is 0080's, and its refusal comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: four paths, so no body names a kind or a state, and the order and
 *   the driver whose route is set are named only in the path.
 *
 * THINGS OF ITS OWN:
 *
 *   A DAY IS STATED, NEVER "TODAY": run_date, from and to are 'YYYY-MM-DD' text, and missing is
 *   a 400. Which day it is in Riyadh is the console's to say, never the edge's UTC clock.
 *
 *   AN ASSIGNMENT STATES WHERE IT ACTS FROM AND ITS STOP: facility_id is a uuid or null for the
 *   organisation, and missing or empty is a 400, as a branch order's; stop_no is a JSON integer,
 *   or null to take the branch's place on the driver's usual route (W4), and missing is a 400.
 *
 *   A ROUTE IS STATED WHOLE: branch_ids is an array of 0 to 50 uuids in visiting order, empty
 *   clearing it; expected_decision_id is stated, null only for a driver who never had one.
 *
 *   DELIVERED STATES THE PHONE'S POSITION: position is ./branch-orders.ts's, three decimal texts
 *   or null, and missing is a 400. 0080 checks it against the branch's area and keeps nothing
 *   (W1). Loaded is not asked where, and sends none, whatever the body says.
 *
 *   A RETRY is 409 already_recorded on driver_route_decision_pkey or delivery_decision_pkey.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, optionalText, optionalUuid, routeOf, shaped, uuid, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';
import { actingFrom, position } from './branch-orders.ts';

/** 0080's bounds on a usual route. */
const MAX_STOPS = 50;

/** A note: text of up to 500 characters, or absent or null for none. */
function note(source: Source): string | null {
  return optionalText(source, 'note', 500);
}

/** The stamp the page read: present, a UUID or null. Absent or empty is malformed, never "none". */
function statedStamp(source: Source): string | null {
  if (!Object.hasOwn(source, 'expected_decision_id')) throw new Malformed('expected_decision_id');
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

/** The branches of a route in visiting order: an array of 0 to 50 UUIDs. */
function branchIds(source: Source): string[] {
  const v = source['branch_ids'];
  if (!Array.isArray(v) || v.length > MAX_STOPS) throw new Malformed('branch_ids');
  return v.map((id, i) => uuid({ [`branch_ids[${i}]`]: id }, `branch_ids[${i}]`));
}

/** A stop stated: a JSON integer, or null for the usual route's. Missing, text or a fraction is malformed. */
function stopNo(source: Source): number | null {
  if (!Object.hasOwn(source, 'stop_no')) throw new Malformed('stop_no');
  const v = source['stop_no'];
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed('stop_no');
  return v;
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q: Source = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path.length !== 1) return noSuchRoute;
  switch (path[0]) {
    case 'routes':
      return ok({ drivers: await db.driverRoutes(actor, optionalUuid(q, 'facility_id')) });
    case 'board':
      return ok({ orders: await db.deliveryBoard(actor, optionalUuid(q, 'facility_id'), day(q, 'run_date')) });
    case 'picking':
      return ok({
        lines: await db.pickingSheet(actor, optionalUuid(q, 'facility_id'), uuid(q, 'driver_id'), day(q, 'run_date')),
      });
    case 'mine':
      return ok({ stops: await db.myDeliveries(actor, day(q, 'run_date')) });
    case 'performance':
      return ok({ drivers: await db.driverPerformance(actor, day(q, 'from'), day(q, 'to')) });
    default:
      return noSuchRoute;
  }
}

/** POST /deliveries/orders/{id}/{step}. The order and the step are the path. */
async function order(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const step = path[2];
  if (path.length !== 3 || (step !== 'assign' && step !== 'unassign' && step !== 'loaded' && step !== 'delivered')) {
    return noSuchRoute;
  }
  const branchOrderId = uuid({ branch_order_id: path[1] }, 'branch_order_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  const db = deps.db;
  switch (step) {
    case 'assign':
      await db.assignDelivery(actor, {
        decisionId, facilityId: actingFrom(b), branchOrderId, driverId: uuid(b, 'driver_id'),
        runDate: day(b, 'run_date'), stopNo: stopNo(b), note: note(b),
      });
      break;
    case 'unassign':
      await db.unassignDelivery(actor, { decisionId, facilityId: actingFrom(b), branchOrderId, note: note(b) });
      break;
    case 'loaded':
      await db.markDelivery(actor, { decisionId, branchOrderId, kind: 'delivery_loaded', position: null });
      break;
    case 'delivered':
      await db.markDelivery(actor, { decisionId, branchOrderId, kind: 'delivery_delivered', position: position(b) });
      break;
  }
  return ok({ decision_id: decisionId, branch_order_id: branchOrderId });
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'deliveries');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path[0] === 'orders') return order(request, path, actor, deps);
  if (path[0] !== 'routes' || path.length !== 2) return noSuchRoute;
  const driverId = uuid({ driver_id: path[1] }, 'driver_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  await deps.db.setDriverRoute(actor, {
    decisionId, driverId, expectedDecisionId: statedStamp(b), branchIds: branchIds(b), note: note(b),
  });
  return ok({ decision_id: decisionId, driver_id: driverId });
}

export const deliveries = endpoint(['GET', 'POST'], shaped(dispatch));

/**
 * The branch-order-reports function: 0027's two reports over HTTP (module 12, step 2).
 *
 *   GET  /branch-order-reports/summary   erp.branch_order_item_summary()
 *   GET  /branch-order-reports/totals    erp.branch_order_branch_totals()
 *   GET  /branch-order-reports/scorecard erp.branch_scorecard() (0077)
 *   GET  /branch-order-reports/scores    erp.branch_scores() (0310)
 *
 * As ./branch-orders.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of the query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may read, from where, and how long a
 *   period may be are 0027's rules (ADR-0035 R3), and their refusals come back through
 *   ./refusal.ts: a branch as 422 branch_order_report_scope, a period past a year as 422
 *   branch_order_report_period, no report right as 403.
 *
 *   WHERE IT IS READ FROM is the query's `facility_id`, as every read's: a warehouse or
 *   factory, or none for the organisation.
 *
 * ONE THING OF ITS OWN:
 *
 *   A PERIOD IS STATED, both ends, as 'YYYY-MM-DD': `from`, the first day, and `to`, the
 *   day after the last. Neither is ever defaulted — "this month" is the console's, in the
 *   facility's time zone, not the edge's, whose clock is UTC — and a day that is not on the
 *   calendar, 2026-02-30, is a 400 naming the field, never sent for PostgreSQL to refuse
 *   in its own words.
 *
 *   THE SCORECARD NAMES NO FACILITY. It sets every branch side by side, organisation-wide, on
 *   the reports' own right (owner answer W3-I), so a `facility_id` sent with it is never passed
 *   on; its period is stated as the reports' is.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, Malformed, noSuchRoute, ok, optionalUuid, routeOf, shaped, type Source } from './fields.ts';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day as 'YYYY-MM-DD', present and real. */
export function day(source: Source, field: string): string {
  const v = source[field];
  const m = typeof v === 'string' ? DAY.exec(v) : null;
  if (m === null) throw new Malformed(field);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  // Date.UTC rolls 30 February over into March, and years below 100 into the 1900s.
  if (y < 1 || at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) {
    throw new Malformed(field);
  }
  return v as string;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'branch-order-reports');
  if (path.length !== 1 || (path[0] !== 'summary' && path[0] !== 'totals' && path[0] !== 'scorecard' && path[0] !== 'scores')) return noSuchRoute;
  const q = Object.fromEntries(new URL(request.url).searchParams);
  if (path[0] === 'scores') {
    return ok({ scores: await deps.db.branchScores(s.personId, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path[0] === 'scorecard') {
    return ok({ scorecard: await deps.db.branchScorecard(s.personId, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  const period = { facilityId: facilityOf(request), from: day(q, 'from'), to: day(q, 'to') };
  if (path[0] === 'summary') {
    const summary = await deps.db.branchOrderItemSummary(s.personId, { ...period, branchId: optionalUuid(q, 'branch_id') });
    return ok({ summary });
  }
  return ok({ totals: await deps.db.branchOrderBranchTotals(s.personId, period) });
}

/** Three reads, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const branchOrderReports = endpoint(['GET'], shaped(dispatch));

/**
 * The home function: 0037's cards over HTTP (module 19, step 2).
 *
 *   GET  /home           erp.home_cards()
 *   GET  /home/figures   erp.management_figures(), organisation-wide (0044, ADR-0053)
 *
 * As ./branch-order-reports.ts, line for line where the route allows:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of the query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Which cards a person is shown is 0037's
 *   (ADR-0040 H1); a facility that does not exist comes back as 404, and a month that is
 *   not a first day as 422 home_month, through ./refusal.ts.
 *
 *   WHERE IT IS READ FROM is the query's `facility_id`, as every read's, or none for the
 *   organisation.
 *
 * ONE THING OF ITS OWN:
 *
 *   THE MONTH IS STATED OR LEFT OUT. `month`, when sent, is a calendar day as 'YYYY-MM-DD'
 *   — the console's first day of Riyadh's month — and a day off the calendar is a 400 naming
 *   it. When it is not sent, the month's receipts are left out. It is never defaulted here:
 *   the edge's clock is UTC, and for three hours each month UTC is in the month before.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, noSuchRoute, ok, routeOf, shaped } from './fields.ts';
import { day } from './branch-order-reports.ts';

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'home');
  if (path.length === 1 && path[0] === 'figures') {
    // The dashboard (gap 44): its day is stated, Riyadh's as the console reads it, never the
    // edge's UTC clock, and it is read organisation-wide only, so no facility is passed on.
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const figures = await deps.db.managementFigures(s.personId, day(q, 'day'));
    return ok({ figures });
  }
  if (path.length !== 0) return noSuchRoute;
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const month = Object.hasOwn(q, 'month') ? day(q, 'month') : null;
  const cards = await deps.db.homeCards(s.personId, { facilityId: facilityOf(request), month });
  return ok({ cards });
}

/** One read, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const home = endpoint(['GET'], shaped(dispatch));

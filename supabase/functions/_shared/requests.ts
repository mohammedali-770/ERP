/**
 * The requests function: 0091's requests over HTTP (ADR-0101).
 *
 *   GET   /requests                         erp.my_requests()        ?closed=true for closed ones too
 *   GET   /requests/owners                  erp.request_owners()
 *   GET   /requests/{request_id}            erp.get_request()
 *   POST  /requests                         erp.raise_request()
 *   POST  /requests/{request_id}/reassign   erp.reassign_request()
 *   POST  /requests/{request_id}/due        erp.change_request_due()
 *   POST  /requests/{request_id}/done       erp.finish_request()
 *   POST  /requests/{request_id}/reopen     erp.reopen_request()
 *   POST  /requests/{request_id}/cancel     erp.cancel_request()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession (ADR-0025). No
 *   field of any body or query is read as an actor, a raiser or an owner of the moment: the
 *   owner a request is given to is the one person a body names, and only on a raise or a hand-on.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may move a request, whether its day is ahead
 *   and whether its owner is active are 0091's rules, refused through ./refusal.ts.
 *
 *   WHERE THE RIGHT IS ASKED is `facility_id`: in a read's query, absent for the organisation;
 *   STATED in a write's body, `null` for the organisation, so one that lost it is a 400.
 *
 *   THE REQUEST and what is done to it are the path; no body names a kind or a state.
 *   A DAY IS CALENDAR TEXT, 'YYYY-MM-DD', never a moment. A NOTE OR REASON IS STATED where it may
 *   be none (a hand-on's reason, a done's note: `null` says none), so one that was lost is a 400,
 *   never read as none.
 *
 *   A RETRY is 409 already_recorded on request_decision_pkey; the console confirms it by
 *   reading the request's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, form, Malformed, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';

/** The database counts characters once trimmed; these bound the bytes. */
const TITLE_MAX = 500;
const BODY_MAX = 16_000;
const REASON_MAX = 2_000;
const REQUEST_FORM_LIMIT = 32 * 1024;

function requestOf(value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) throw new Malformed('request_id');
  return value;
}

/** Stated: a facility's id, or null for the organisation. Absent or empty is malformed. */
function statedFacility(source: Source): string | null {
  return source['facility_id'] === null ? null : uuid(source, 'facility_id');
}

/** Stated: text, or null for none. Absent is malformed, never read as none. */
function statedText(source: Source, field: string, max: number): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : text(source, field, max);
}

/** Optional: absent or null is none; anything else is text. */
function maybeText(source: Source, field: string, max: number): string | null {
  return source[field] === undefined || source[field] === null ? null : text(source, field, max);
}

function closedOf(query: Source): boolean {
  const v = query['closed'];
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  throw new Malformed('closed');
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'requests');
  const actor = s.personId;

  if (request.method === 'GET') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const facilityId = facilityOf(request);
    if (path.length === 0) return ok({ ...await deps.db.myRequests(actor, { facilityId, closed: closedOf(q) }) });
    if (path.length === 1 && path[0] === 'owners') return ok({ people: await deps.db.requestOwners(actor, facilityId) });
    if (path.length === 1) return ok({ request: await deps.db.getRequest(actor, { facilityId, requestId: requestOf(path[0]) }) });
    return noSuchRoute;
  }

  if (path.length === 0) {
    const b = await form(request, REQUEST_FORM_LIMIT);
    const input = {
      facilityId: statedFacility(b),
      decisionId: uuid(b, 'decision_id'),
      requestId: uuid(b, 'request_id'),
      title: text(b, 'title', TITLE_MAX),
      body: maybeText(b, 'body', BODY_MAX),
      ownerId: uuid(b, 'owner_id'),
      dueOn: day(b, 'due_on'),
      aboutScreen: maybeText(b, 'about_screen', 40),
      aboutPath: maybeText(b, 'about_path', 200),
    };
    await deps.db.raiseRequest(actor, input);
    return ok({ decision_id: input.decisionId, request_id: input.requestId });
  }
  if (path.length === 2) {
    const requestId = requestOf(path[0]);
    const step = path[1];
    if (step !== 'reassign' && step !== 'due' && step !== 'done' && step !== 'reopen' && step !== 'cancel') return noSuchRoute;
    const b = await form(request, REQUEST_FORM_LIMIT);
    const common = { facilityId: statedFacility(b), decisionId: uuid(b, 'decision_id'), requestId };
    switch (step) {
      case 'reassign':
        await deps.db.reassignRequest(actor, { ...common, ownerId: uuid(b, 'owner_id'), reason: statedText(b, 'reason', REASON_MAX) });
        break;
      case 'due':
        await deps.db.changeRequestDue(actor, { ...common, dueOn: day(b, 'due_on') });
        break;
      case 'done':
        await deps.db.finishRequest(actor, { ...common, note: statedText(b, 'note', REASON_MAX) });
        break;
      case 'reopen':
      case 'cancel':
        await deps.db.closeOrReopenRequest(actor, { ...common, step, reason: text(b, 'reason', REASON_MAX) });
        break;
    }
    return ok({ decision_id: common.decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const requests = endpoint(['GET', 'POST'], shaped(dispatch));

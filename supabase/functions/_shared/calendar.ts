/**
 * The calendar function: 0095's entries and invitations over HTTP (ADR-0104).
 *
 *   GET   /calendar?from=&to=                erp.my_calendar()        two calendar days, the second not counted
 *   GET   /calendar/people                   erp.calendar_people()
 *   GET   /calendar/{entry_id}               erp.get_calendar_entry()
 *   POST  /calendar                          erp.make_calendar_entry()
 *   POST  /calendar/{entry_id}/change        erp.change_calendar_entry()
 *   POST  /calendar/{entry_id}/invite        erp.invite_to_calendar_entry()
 *   POST  /calendar/{entry_id}/uninvite      erp.uninvite_from_calendar_entry()
 *   POST  /calendar/{entry_id}/answer        erp.answer_calendar_invitation()
 *   POST  /calendar/{entry_id}/cancel        erp.cancel_calendar_entry()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession (ADR-0025). No
 *   field of any body or query is read as an actor or an owner: whoever makes an entry owns it,
 *   and the people a body names are only those it invites or takes off.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may change, invite to or answer an entry, how
 *   long it may be and who may be invited are 0095's rules, refused through ./refusal.ts.
 *
 *   WHERE THE RIGHT IS ASKED is `facility_id`: in a read's query, absent for the organisation;
 *   STATED in a write's body, `null` for the organisation, so one that lost it is a 400.
 *
 *   THE ENTRY and what is done to it are the path; no body names a kind or a state.
 *   WHEN IS STATED WHOLE: `all_day` a JSON boolean; an all-day entry's `first_day` and `last_day`
 *   calendar text, a timed one's `starts_at` and `ends_at` moments WITH their offset, and the
 *   other pair absent or `null`. A period read is two calendar days, never defaulted.
 *   NOTES, A PLACE, A TEAM AND A REASON ARE STATED where they may be none (`null` says none), so
 *   one that was lost is a 400, never read as none. A change states the stamp it read. A new
 *   entry states `company` as a JSON boolean (0231, C1): whether everyone who may read the
 *   calendar reads it; who may say yes is 0231's.
 *
 *   A RETRY is 409 already_recorded on calendar_decision_pkey; the console confirms it by
 *   reading the entry's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, form, Malformed, moment, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { CalendarWhat } from './messages-db.ts';

/** The database counts characters once trimmed; these bound the bytes. */
const TITLE_MAX = 500;
const NOTES_MAX = 8_000;
const PLACE_MAX = 500;
const REASON_MAX = 2_000;
const CALENDAR_FORM_LIMIT = 32 * 1024;

function entryOf(value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) throw new Malformed('entry_id');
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

/** Absent or null: the field belongs to the other kind of entry, and says nothing. */
function none(source: Source, field: string): null {
  if (source[field] !== undefined && source[field] !== null) throw new Malformed(field);
  return null;
}

/** A moment with its offset, required. */
function requiredMoment(source: Source, field: string): string {
  const v = moment(source, field);
  if (v === null) throw new Malformed(field);
  return v;
}

/** People named: `min` to 50 ids, each a uuid. Whether each is one person, active and not the owner is 0095's. */
export function peopleOf(source: Source, min: 0 | 1): string[] {
  const v = source['people'];
  if (!Array.isArray(v) || v.length < min || v.length > 50) throw new Malformed('people');
  v.forEach((id, i) => {
    if (typeof id !== 'string' || !UUID.test(id)) throw new Malformed(`people[${i}]`);
  });
  return v as string[];
}

/** Company-wide (0231, C1): a JSON boolean, stated, never read from its absence. */
export function companyOf(b: Source): boolean {
  const v = b['company'];
  if (typeof v !== 'boolean') throw new Malformed('company');
  return v;
}

/** What and when, stated whole. */
export function whatOf(b: Source): CalendarWhat {
  const title = text(b, 'title', TITLE_MAX);
  const notes = statedText(b, 'notes', NOTES_MAX);
  const place = statedText(b, 'place', PLACE_MAX);
  const allDay = b['all_day'];
  if (typeof allDay !== 'boolean') throw new Malformed('all_day');
  return allDay
    ? { title, notes, place, allDay, startsAt: none(b, 'starts_at'), endsAt: none(b, 'ends_at'),
        firstDay: day(b, 'first_day'), lastDay: day(b, 'last_day') }
    : { title, notes, place, allDay, startsAt: requiredMoment(b, 'starts_at'), endsAt: requiredMoment(b, 'ends_at'),
        firstDay: none(b, 'first_day'), lastDay: none(b, 'last_day') };
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'calendar');
  const actor = s.personId;

  if (request.method === 'GET') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const facilityId = facilityOf(request);
    if (path.length === 0) return ok({ ...await deps.db.myCalendar(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
    if (path.length === 1 && path[0] === 'people') return ok({ ...await deps.db.calendarPeople(actor, facilityId) });
    if (path.length === 1) return ok({ entry: await deps.db.getCalendarEntry(actor, { facilityId, entryId: entryOf(path[0]) }) });
    return noSuchRoute;
  }

  if (path.length === 0) {
    const b = await form(request, CALENDAR_FORM_LIMIT);
    const input = {
      facilityId: statedFacility(b),
      decisionId: uuid(b, 'decision_id'),
      entryId: uuid(b, 'entry_id'),
      ...whatOf(b),
      teamId: b['team_id'] === null ? null : uuid(b, 'team_id'),
      company: companyOf(b),
      invitees: peopleOf(b, 0),
    };
    await deps.db.makeCalendarEntry(actor, input);
    return ok({ decision_id: input.decisionId, entry_id: input.entryId });
  }
  if (path.length === 2) {
    const entryId = entryOf(path[0]);
    const step = path[1];
    if (step !== 'change' && step !== 'invite' && step !== 'uninvite' && step !== 'answer' && step !== 'cancel') return noSuchRoute;
    const b = await form(request, CALENDAR_FORM_LIMIT);
    const common = { facilityId: statedFacility(b), decisionId: uuid(b, 'decision_id'), entryId };
    switch (step) {
      case 'change':
        await deps.db.changeCalendarEntry(actor, { ...common, expectedDecisionId: uuid(b, 'expected_decision_id'), ...whatOf(b) });
        break;
      case 'invite':
      case 'uninvite':
        await deps.db.inviteToCalendarEntry(actor, { ...common, step, people: peopleOf(b, 1) });
        break;
      case 'answer': {
        const answer = b['answer'];
        if (answer !== 'accepted' && answer !== 'declined') throw new Malformed('answer');
        await deps.db.answerCalendarInvitation(actor, { ...common, answer });
        break;
      }
      case 'cancel':
        await deps.db.cancelCalendarEntry(actor, { ...common, reason: statedText(b, 'reason', REASON_MAX) });
        break;
    }
    return ok({ decision_id: common.decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const calendar = endpoint(['GET', 'POST'], shaped(dispatch));

/**
 * The staff function: the Spicy Meal ERP's staff list over HTTP (merge plan Phase G; ADR-0322).
 *
 *   GET   /staff                         erp.staff_list()
 *   GET   /staff/imports                 erp.staff_imports()
 *   GET   /staff/{person_id}/history     erp.staff_history()
 *   POST  /staff/{person_id}             erp.set_staff_profile()
 *   POST  /staff/imports/{import_id}     erp.import_staff_profiles()
 *   GET   /staff/scheduling/people       erp.scheduling_people()        (0322; ADR-0323)
 *   GET   /staff/scheduling/places       erp.scheduling_places()
 *   GET   /staff/scheduling/rules        erp.scheduling_rules_now()
 *   GET   /staff/scheduling/check        erp.scheduling_facts_check()
 *   POST  /staff/scheduling/people/{person_id}   erp.set_staff_facts()
 *   POST  /staff/scheduling/places/{place_ref}   erp.set_workplace_facts()   (f:<uuid> or w:<name>, URL-encoded)
 *   POST  /staff/scheduling/rules        erp.set_scheduling_rules()
 *
 *   SCHEDULING FACTS are stated whole: `decision_id`, `expected_decision_id` (`null` where none
 *   were ever set) and `facts`, an object holding every field its kind names, `null` for not
 *   recorded. Absent, any is a 400 naming it; only the named fields pass, and what each may hold
 *   is 0322's to refuse by name.
 *
 *   A PERSON'S DETAILS are stated whole: `job_title`, `department`, `workplace` and `note` as text
 *   or `null` for none, `last_day` as calendar text or `null`, and `expected_decision_id` as the
 *   stamp read, `null` where the person had no details. Absent, any is a 400, never read as none.
 *   No pay is taken (HR-015).
 *
 *   A STAFF FILE crosses as the rows the console read: 1 to 2000, each its `line` as a whole JSON
 *   number, `employee_number` as text, and `job_title`, `department`, `workplace` and `note` as
 *   text or `null`, each stated; anything else on a row is dropped. Who exists and which rows can
 *   be read is 0321's, which names each failing line.
 *
 * As every module's function: THE ACTOR is the token's person, through withSession (ADR-0025);
 * SHAPE ONLY is checked here; THE PERSON IS THE PATH, so no body names another; the staff list is
 * organisation-wide, so a `facility_id` sent anywhere is never passed on. A RETRY is 409
 * already_recorded on staff_profile_decision_pkey or staff_import_log_pkey.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { day } from './branch-order-reports.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import type { StaffRowInput } from './staff-db.ts';

/** A uuid or null, which must be stated: absent is never read as null. */
function statedUuid(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : uuid(source, field);
}

/** Text or null, which must be stated: absent is never read as none. */
function statedText(source: Source, field: string, max: number): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : text(source, field, max);
}

/** A calendar day or null, which must be stated. */
function statedDay(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : day(source, field);
}

export const MAX_STAFF_ROWS = 2000;
/** 2000 rows with their details in Arabic: 2 MiB, never the 8 KiB a form is. */
export const STAFF_FORM_LIMIT = 2 * 1024 * 1024;

/** A file's rows: 1 to 2000 objects, each carrying on only its own fields. */
function staffRows(source: Source): StaffRowInput[] {
  const v = source['rows'];
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_STAFF_ROWS) throw new Malformed('rows');
  return v.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Malformed(`rows[${i}]`);
    const r = raw as Source;
    const name = (f: string) => `rows[${i}].${f}`;
    const line = r['line'];
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1 || line > 999_999) throw new Malformed(name('line'));
    const no = r['employee_number'];
    if (typeof no !== 'string' || no.length < 1 || no.length > 20) throw new Malformed(name('employee_number'));
    const orNull = (f: string, max: number) => {
      if (!(f in r)) throw new Malformed(name(f));
      const x = r[f];
      if (x === null) return null;
      if (typeof x !== 'string' || x.length > max) throw new Malformed(name(f));
      return x;
    };
    return {
      line,
      employee_number: no,
      job_title: orNull('job_title', 200),
      department: orNull('department', 200),
      workplace: orNull('workplace', 200),
      note: orNull('note', 1000),
    };
  });
}

/** The fields each kind of scheduling facts states (0322). */
export const PERSON_FACTS = ['scheduling', 'status_note', 'roles', 'shifts', 'daily_hours', 'day_off', 'cannot_days', 'relief',
  'preferred', 'covers', 'note', 'checked'] as const;
export const PLACE_FACTS = ['shift_pattern', 'day_start', 'day_end', 'eve_start', 'eve_end', 'hours', 'needs', 'busy',
  'support_rank', 'note'] as const;
export const RULE_FACTS = ['off_per_week', 'no_off_days', 'min_rest_hours', 'max_days_in_row', 'day_before_off', 'fair_day',
  'double_shift', 'kitchen_as_cashier', 'day_start', 'day_end', 'eve_start', 'eve_end', 'full_start', 'full_end', 'cover_order',
  'ramadan', 'other'] as const;

/** An object stating every field named, carrying on only those. */
function statedFacts(source: Source, fields: readonly string[]): Record<string, unknown> {
  const v = source['facts'];
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Malformed('facts');
  const f = v as Source;
  const out: Record<string, unknown> = {};
  for (const k of fields) {
    if (!(k in f)) throw new Malformed(`facts.${k}`);
    out[k] = f[k];
  }
  return out;
}

/** A place: f:<uuid> or w:<1 to 80 characters>. */
function placeRef(raw: string): string {
  let v: string;
  try {
    v = decodeURIComponent(raw);
  } catch {
    throw new Malformed('place_ref');
  }
  if (/^f:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)) return v;
  if (v.startsWith('w:') && v.trim().length > 2 && v.length <= 82) return v;
  throw new Malformed('place_ref');
}

async function scheduling(request: Request, path: readonly string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length !== 1) return noSuchRoute;
    if (path[0] === 'people') return ok({ people: await deps.db.schedulingPeople(actor) });
    if (path[0] === 'places') return ok({ places: await deps.db.schedulingPlaces(actor) });
    if (path[0] === 'rules') return ok({ rules: await deps.db.schedulingRules(actor) });
    if (path[0] === 'check') return ok({ findings: await deps.db.schedulingCheck(actor) });
    return noSuchRoute;
  }
  const kind = path[0];
  if (!((kind === 'rules' && path.length === 1) || ((kind === 'people' || kind === 'places') && path.length === 2))) return noSuchRoute;
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  const expectedDecisionId = statedUuid(b, 'expected_decision_id');
  if (kind === 'people') {
    const personId = uuid({ person_id: path[1] }, 'person_id');
    await deps.db.setStaffFacts(actor, personId, { decisionId, expectedDecisionId, facts: statedFacts(b, PERSON_FACTS) });
  } else if (kind === 'places') {
    await deps.db.setWorkplaceFacts(actor, placeRef(path[1]!), { decisionId, expectedDecisionId, facts: statedFacts(b, PLACE_FACTS) });
  } else {
    await deps.db.setSchedulingRules(actor, { decisionId, expectedDecisionId, facts: statedFacts(b, RULE_FACTS) });
  }
  return ok({ decision_id: decisionId });
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'staff');
  const actor = s.personId;
  if (path[0] === 'scheduling') return scheduling(request, path.slice(1), actor, deps);

  if (request.method === 'GET') {
    if (path.length === 0) return ok({ staff: await deps.db.staffList(actor) });
    if (path.length === 1 && path[0] === 'imports') return ok({ imports: await deps.db.staffImports(actor) });
    if (path.length === 2 && path[1] === 'history') {
      return ok({ decisions: await deps.db.staffHistory(actor, uuid({ person_id: path[0] }, 'person_id')) });
    }
    return noSuchRoute;
  }

  if (path.length === 2 && path[0] === 'imports') {
    const importId = uuid({ import_id: path[1] }, 'import_id');
    const b = await form(request, STAFF_FORM_LIMIT);
    const result = await deps.db.importStaffProfiles(actor, { importId, fileName: text(b, 'file_name', 255), rows: staffRows(b) });
    return ok({ import_id: importId, ...result });
  }
  if (path.length === 1 && path[0] !== 'imports') {
    const personId = uuid({ person_id: path[0] }, 'person_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setStaffProfile(actor, {
      decisionId,
      personId,
      jobTitle: statedText(b, 'job_title', 200),
      department: statedText(b, 'department', 200),
      workplace: statedText(b, 'workplace', 200),
      note: statedText(b, 'note', 1000),
      lastDay: statedDay(b, 'last_day'),
      expectedDecisionId: statedUuid(b, 'expected_decision_id'),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const staff = endpoint(['GET', 'POST'], shaped(dispatch));

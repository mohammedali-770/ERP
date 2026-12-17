/**
 * Staff schedules (0324, ADR-0325): the Spicy Meal ERP's plan file read into 0324's words, the
 * views and the print, and what deserves a look. Nothing here decides anything: a plan file is
 * stated as it is, and every match of a name to a place or a person is the administrator's.
 *
 * His plan file is JSON in one of two shapes:
 *   branches:    { days: [...], branches: [{name, two}], jobs: { cashier | supportservices:
 *                  { people: [{no, hours, branch}], cells: { no: { day: [[kind, where, 'HH:MM-HH:MM', note]] } },
 *                    needed: [branch...] } }, changes: [{v, when, text, cells}], version, updated }
 *   call centre: { days: [...], agents: [name...], plan: { name: { day: 'D' | 'N' } } }
 * Kinds D, N, DN, SB and SP are 0324's day, evening, full, standby and as_support.
 */
import type {
  SchedulingPerson, SchedulingPlace, StaffSchedule, StaffSchedulePlan, StaffScheduleJob, StaffShift, StaffShiftKind,
} from './api.ts';
import { localName, t, type Key, type Lang } from './i18n.ts';
import type { Cell, PrintDoc } from './print.ts';
import { DAYS } from './scheduling.ts';
import { formatRiyadh } from './transfer-prices.ts';

export const MAX_DAYS = 120;
export const MAX_PEOPLE = 400;
export const MAX_FILE_SHIFTS = 4;
export const MAX_DAY_SHIFTS = 2;
export const MAX_NOTE = 300;
export const MAX_REASON = 300;
export const MAX_NAME = 120;
export const MAX_LABEL = 200;
export const MAX_WORKPLACE = 80;

export const JOBS_OF: Readonly<Record<'branch' | 'call_centre', readonly StaffScheduleJob[]>> = {
  branch: ['cashier', 'support'], call_centre: ['agent'],
};
export const KINDS_OF: Readonly<Record<StaffScheduleJob, readonly StaffShiftKind[]>> = {
  cashier: ['day', 'evening', 'full', 'standby', 'as_support'],
  support: ['day', 'evening', 'full'],
  agent: ['day', 'evening'],
};
/** His file's letters for each kind, used on the sheets too. */
export const FILE_KIND: Readonly<Record<string, StaffShiftKind>> = { D: 'day', N: 'evening', DN: 'full', SB: 'standby', SP: 'as_support' };
export const LETTER: Readonly<Record<StaffShiftKind, string>> = { day: 'D', evening: 'N', full: 'DN', standby: 'SB', as_support: 'SP' };
const JOB_IN: Readonly<Record<string, StaffScheduleJob>> = { cashier: 'cashier', supportservices: 'support' };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A place shift needs one: every kind but standby, and never an agent. */
export const needsPlace = (job: StaffScheduleJob, kind: StaffShiftKind): boolean => job !== 'agent' && kind !== 'standby';

/** His key(): a name lower-cased, everything but letters and digits dropped. */
export function placeKey(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const own = (o: Record<string, unknown>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export function validDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** Every day from the first to the last. */
export function daysOf(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length <= MAX_DAYS; d = nextDay(d)) out.push(d);
  return out;
}
/** 0 Sunday to 6 Saturday. */
export const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/** What the reading found wrong, worded by the page: a code and what it names. */
export interface PlanProblem {
  readonly code: string;
  readonly name?: string;
  readonly day?: string;
  readonly text?: string;
}
export interface UnknownPlace { readonly key: string; readonly name: string; readonly rows: number }
export interface AgentMatch { readonly name: string; readonly personId: string | null; readonly suggested: string | null }

export interface PlanReading {
  readonly kind: 'branch' | 'call_centre' | null;
  readonly problems: readonly PlanProblem[];
  readonly unknownPlaces: readonly UnknownPlace[];
  readonly agents: readonly AgentMatch[];
  readonly summary: {
    readonly start: string | null; readonly end: string | null; readonly days: number; readonly version: number; readonly changes: number;
    readonly byKind: Readonly<Partial<Record<StaffShiftKind, number>>>;
    readonly jobs: readonly { readonly job: StaffScheduleJob; readonly people: number; readonly shifts: number }[];
    readonly places: number; readonly support: number;
  };
  /** Ready only with nothing wrong, every place matched and every agent chosen. */
  readonly plan: StaffSchedulePlan | null;
}

export interface ReadChoices {
  /** A place name's key → `f:<facility>` or `w:<workplace>`, as the administrator chose. */
  readonly places: Readonly<Record<string, string>>;
  /** An agent's name in the file → the person chosen for it. */
  readonly agents: Readonly<Record<string, string>>;
}

/** Find a place by its name: a facility by its English or Arabic name or code, then a workplace, then a choice made. */
export function placeResolver(places: readonly SchedulingPlace[], choices: Readonly<Record<string, string>>) {
  const byKey = new Map<string, string>();
  for (const p of places) {
    for (const n of [p.label_en, p.label_ar, p.facility_code ?? '']) {
      const k = placeKey(n);
      if (k !== '' && !byKey.has(k)) byKey.set(k, p.place_ref);
    }
  }
  const unknown = new Map<string, UnknownPlace>();
  return {
    resolve(name: string): string | null {
      const k = placeKey(name);
      if (k === '') return null;
      const found = byKey.get(k) ?? (own(choices, k) ? choices[k] : undefined);
      if (found !== undefined && found !== '') return found;
      unknown.set(k, { key: k, name: name.slice(0, MAX_WORKPLACE), rows: (unknown.get(k)?.rows ?? 0) + 1 });
      return null;
    },
    unknown: () => [...unknown.values()],
  };
}

/** A new workplace named as the file names it, for a place the administrator says is no facility. */
export const workplaceRef = (name: string): string => `w:${name.trim().replace(/\s+/g, ' ').slice(0, MAX_WORKPLACE)}`;

function readDays(plan: Record<string, unknown>, problems: PlanProblem[]): string[] {
  const days = Array.isArray(plan['days']) ? plan['days'] as unknown[] : [];
  if (days.length === 0) { problems.push({ code: 'no_days' }); return []; }
  if (days.length > MAX_DAYS) { problems.push({ code: 'too_many_days' }); return []; }
  for (let i = 0; i < days.length; i++) {
    if (!validDay(days[i])) { problems.push({ code: 'not_a_day', text: str(days[i], 20) }); return []; }
    if (i > 0 && days[i] !== nextDay(days[i - 1] as string)) {
      problems.push({ code: 'days_apart', day: days[i] as string, text: days[i - 1] as string });
      return [];
    }
  }
  return days as string[];
}

function readChanges(plan: Record<string, unknown>, problems: PlanProblem[]): StaffSchedulePlan['changes'] {
  const out: StaffSchedulePlan['changes'][number][] = [];
  for (const c of Array.isArray(plan['changes']) ? (plan['changes'] as unknown[]).slice(0, 2000) : []) {
    if (!isObj(c)) continue;
    const v = Number(c['v']);
    const text = str(c['text'], 2000);
    if (!Number.isInteger(v) || v < 0 || v > 1e6 || text === '') { problems.push({ code: 'change_log' }); continue; }
    const cells = c['cells'];
    out.push({ version: v, when: str(c['when'], 60) || null, text,
      cells: typeof cells === 'number' && Number.isInteger(cells) && cells >= 0 ? cells : null });
  }
  return out;
}

/** Daily hours as the file states them: a number above 0, at most 24, one decimal place; null for none. */
export function readHours(v: unknown): number | null | 'bad' {
  if (v === null || v === undefined || v === '') return null;
  const text = String(v).trim();
  if (!/^\d{1,2}(\.\d)?$/.test(text)) return 'bad';
  const n = Number(text);
  return n > 0 && n <= 24 ? n : 'bad';
}

const empty = { start: null, end: null, days: 0, version: 1, changes: 0, byKind: {}, jobs: [], places: 0, support: 0 };

/**
 * His plan file read into 0324's plan: people by employee number, places by name, agents by the
 * administrator's choice. Nothing is filled in: whatever cannot be read is named, and the plan is
 * built only once nothing is.
 */
export function readPlan(text: string, fileName: string, name: string, people: readonly SchedulingPerson[],
                         places: readonly SchedulingPlace[], choices: ReadChoices,
                         fallback: Readonly<Record<'branch' | 'call_centre', string>> = { branch: 'Cashiers and support services', call_centre: 'Call centre' }): PlanReading {
  let plan: unknown;
  try {
    plan = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { kind: null, problems: [{ code: 'not_json' }], unknownPlaces: [], agents: [], summary: empty, plan: null };
  }
  if (!isObj(plan)) return { kind: null, problems: [{ code: 'not_json' }], unknownPlaces: [], agents: [], summary: empty, plan: null };
  const kind = isObj(plan['jobs']) ? 'branch' : Array.isArray(plan['agents']) && isObj(plan['plan']) ? 'call_centre' : null;
  if (kind === null) return { kind: null, problems: [{ code: 'not_schedule' }], unknownPlaces: [], agents: [], summary: empty, plan: null };
  const named = name.trim() === '' ? fallback[kind] : name;
  return kind === 'branch' ? readBranches(plan, fileName, named, people, places, choices) : readCallCentre(plan, fileName, named, people, choices);
}

function readBranches(plan: Record<string, unknown>, fileName: string, name: string, people: readonly SchedulingPerson[],
                      knownPlaces: readonly SchedulingPlace[], choices: ReadChoices): PlanReading {
  const problems: PlanProblem[] = [];
  const R = placeResolver(knownPlaces, choices.places);
  const days = readDays(plan, problems);
  const daySet = new Set(days);
  const byNumber = new Map(people.map((p) => [p.employee_number.toLowerCase(), p]));
  const places: { place: string; two_shifts: boolean | null }[] = [];
  const placeAt = new Map<string, number>();
  const place = (n: string): { place: string; two_shifts: boolean | null } | null => {
    const ref = R.resolve(n);
    if (ref === null) return null;
    const k = ref.toLowerCase();
    if (!placeAt.has(k)) { placeAt.set(k, places.length); places.push({ place: ref, two_shifts: null }); }
    return places[placeAt.get(k)!]!;
  };
  for (const b of Array.isArray(plan['branches']) ? (plan['branches'] as unknown[]).slice(0, 300) : []) {
    if (!isObj(b) || str(b['name'], 80) === '') continue;
    const p = place(str(b['name'], 80));
    if (p !== null && typeof b['two'] === 'boolean') p.two_shifts = b['two'];
  }
  const jobs = plan['jobs'] as Record<string, unknown>;
  if (Object.keys(jobs).length === 0) problems.push({ code: 'no_jobs' });
  const outPeople: StaffSchedulePlan['people'][number][] = [];
  const outDays: StaffSchedulePlan['days'][number][] = [];
  const support: string[] = [];
  const byKind: Partial<Record<StaffShiftKind, number>> = {};
  const counts: { job: StaffScheduleJob; people: number; shifts: number }[] = [];
  for (const [jname, jv] of Object.entries(jobs)) {
    const job = JOB_IN[placeKey(jname)];
    if (job === undefined) { problems.push({ code: 'job_unknown', name: str(jname, 40) }); continue; }
    if (counts.some((c) => c.job === job)) { problems.push({ code: 'job_twice', name: str(jname, 40) }); continue; }
    const seen = new Map<string, string>();
    const list = isObj(jv) && Array.isArray(jv['people']) ? jv['people'] as unknown[] : [];
    if (list.length > MAX_PEOPLE) { problems.push({ code: 'too_many_people' }); continue; }
    let shifts = 0;
    for (const p of list) {
      const no = isObj(p) ? str(p['no'], 30) : '';
      const person = byNumber.get(no.toLowerCase());
      if (person === undefined) { problems.push({ code: 'person_unknown', name: no }); continue; }
      if (seen.has(no.toLowerCase())) { problems.push({ code: 'person_twice', name: person.employee_number, text: job }); continue; }
      const hours = readHours((p as Record<string, unknown>)['hours']);
      if (hours === 'bad') { problems.push({ code: 'hours', name: person.employee_number }); continue; }
      seen.set(no.toLowerCase(), person.person_id);
      outPeople.push({ job, person_id: person.person_id, hours, label: str((p as Record<string, unknown>)['branch'], MAX_LABEL) || null });
    }
    for (const [no, byDay] of Object.entries(isObj(jv) && isObj(jv['cells']) ? jv['cells'] : {})) {
      const personId = seen.get(no.toLowerCase());
      if (personId === undefined) { problems.push({ code: 'cells_not_listed', name: str(no, 30), text: job }); continue; }
      for (const [day, segs] of Object.entries(isObj(byDay) ? byDay : {})) {
        if (!daySet.has(day)) { problems.push({ code: 'day_outside', name: str(no, 30), day: str(day, 20) }); continue; }
        if (!Array.isArray(segs) || segs.length === 0 || segs.length > MAX_FILE_SHIFTS) {
          problems.push({ code: 'shifts_unclear', name: str(no, 30), day });
          continue;
        }
        const out: StaffShift[] = [];
        let bad = false;
        for (const g of segs as unknown[]) {
          const a = Array.isArray(g) ? g : [];
          const letter = str(a[0], 4);
          const where = str(a[1], 80);
          const time = str(a[2], 20);
          const note = str(a[3], MAX_NOTE);
          const k = FILE_KIND[letter];
          if (k === undefined || !KINDS_OF[job].includes(k)) { problems.push({ code: 'kind_unknown', name: str(no, 30), day, text: letter }); bad = true; continue; }
          let from: string | null = null;
          let to: string | null = null;
          if (time !== '') {
            const m = time.split('-');
            if (m.length !== 2 || !TIME.test(m[0]!) || !TIME.test(m[1]!)) { problems.push({ code: 'time_unclear', name: str(no, 30), day, text: time }); bad = true; continue; }
            [from, to] = [m[0]!, m[1]!];
          }
          let ref: string | null = null;
          if (needsPlace(job, k)) {
            if (where === '') { problems.push({ code: 'no_place', name: str(no, 30), day }); bad = true; continue; }
            const p = place(where);
            if (p === null) { bad = true; continue; }
            ref = p.place;
          }
          out.push({ kind: k, place: ref, from, to, note: note || null });
          byKind[k] = (byKind[k] ?? 0) + 1;
        }
        if (!bad && out.length > 0) {
          outDays.push({ job, person_id: personId, day, shifts: out });
          shifts += out.length;
        }
      }
    }
    if (isObj(jv) && Array.isArray(jv['needed']) && job === 'support') {
      for (const n of (jv['needed'] as unknown[]).slice(0, 100)) {
        const p = str(n, 80) === '' ? null : place(str(n, 80));
        if (p === null) continue;
        if (!p.place.startsWith('f:')) { problems.push({ code: 'support_not_branch', name: str(n, 80) }); continue; }
        if (!support.some((x) => x.toLowerCase() === p.place.toLowerCase())) support.push(p.place);
      }
    }
    counts.push({ job, people: seen.size, shifts });
  }
  const changes = readChanges(plan, problems);
  const version = readVersion(plan, changes, problems);
  const unknownPlaces = R.unknown();
  const start = days[0] ?? null;
  const end = days[days.length - 1] ?? null;
  const summary = { start, end, days: days.length, version, changes: changes.length, byKind, jobs: counts, places: places.length, support: support.length };
  const ready = problems.length === 0 && unknownPlaces.length === 0 && start !== null && end !== null;
  return {
    kind: 'branch', problems: dedupe(problems), unknownPlaces, agents: [], summary,
    plan: ready ? {
      name: name.trim().slice(0, MAX_NAME), kind: 'branch', file_name: fileName.slice(0, 200) || null,
      source_updated: str(plan['updated'], 80) || null, version, start_on: start!, end_on: end!, places, support,
      people: outPeople, days: outDays, changes,
    } : null,
  };
}

function readVersion(plan: Record<string, unknown>, changes: StaffSchedulePlan['changes'], problems: PlanProblem[]): number {
  const raw = plan['version'];
  const v = raw === null || raw === undefined ? Math.max(1, ...changes.map((c) => c.version)) : Number(raw);
  if (!Number.isInteger(v) || v < 1 || v > 1e6) { problems.push({ code: 'version' }); return 1; }
  return v;
}

const norm = (x: string): string => x.trim().replace(/\s+/g, ' ').toLowerCase();

/** A suggestion only when exactly one person working now has this name, or a name starting with it. */
export function suggestAgent(name: string, people: readonly SchedulingPerson[]): string | null {
  const n = norm(name);
  const fits = people.filter((p) => p.status === 'active'
    && [p.full_name_en, p.full_name_ar].some((x) => norm(x) === n || norm(x).startsWith(`${n} `)));
  return fits.length === 1 ? fits[0]!.person_id : null;
}

function readCallCentre(plan: Record<string, unknown>, fileName: string, name: string, people: readonly SchedulingPerson[],
                        choices: ReadChoices): PlanReading {
  const problems: PlanProblem[] = [];
  const days = readDays(plan, problems);
  const daySet = new Set(days);
  const names = (plan['agents'] as unknown[]).map((a) => str(a, MAX_LABEL)).filter((a) => a !== '');
  if (names.length === 0) problems.push({ code: 'no_agents' });
  if (names.length > MAX_PEOPLE) problems.push({ code: 'too_many_people' });
  if (new Set(names).size !== names.length) problems.push({ code: 'agent_twice' });
  const byId = new Map(people.map((p) => [p.person_id, p]));
  const shiftsOf = plan['plan'] as Record<string, unknown>;
  const agents: AgentMatch[] = [];
  const used = new Set<string>();
  const outPeople: StaffSchedulePlan['people'][number][] = [];
  const outDays: StaffSchedulePlan['days'][number][] = [];
  const byKind: Partial<Record<StaffShiftKind, number>> = {};
  let shifts = 0;
  for (const n of names.slice(0, MAX_PEOPLE)) {
    const chosen = own(choices.agents, n) ? byId.get(choices.agents[n]!) : undefined;
    agents.push({ name: n, personId: chosen?.person_id ?? null, suggested: suggestAgent(n, people) });
    if (chosen === undefined) continue;
    if (used.has(chosen.person_id)) { problems.push({ code: 'agent_chosen_twice', name: chosen.employee_number }); continue; }
    used.add(chosen.person_id);
    outPeople.push({ job: 'agent', person_id: chosen.person_id, hours: null, label: n });
    for (const [day, v] of Object.entries(isObj(shiftsOf[n]) ? shiftsOf[n] as Record<string, unknown> : {})) {
      if (!daySet.has(day)) { problems.push({ code: 'day_outside', name: chosen.employee_number, day: str(day, 20) }); continue; }
      if (v !== 'D' && v !== 'N') { problems.push({ code: 'kind_unknown', name: chosen.employee_number, day, text: str(v, 6) }); continue; }
      const k = FILE_KIND[v]!;
      outDays.push({ job: 'agent', person_id: chosen.person_id, day, shifts: [{ kind: k, place: null, from: null, to: null, note: null }] });
      byKind[k] = (byKind[k] ?? 0) + 1;
      shifts++;
    }
  }
  if (Object.keys(shiftsOf).some((k) => !names.includes(str(k, MAX_LABEL)))) problems.push({ code: 'agent_not_listed' });
  const start = days[0] ?? null;
  const end = days[days.length - 1] ?? null;
  const waiting = agents.some((a) => a.personId === null);
  const summary = { start, end, days: days.length, version: 1, changes: 0, byKind, jobs: [{ job: 'agent' as const, people: used.size, shifts }], places: 0, support: 0 };
  const ready = problems.length === 0 && !waiting && start !== null && end !== null;
  return {
    kind: 'call_centre', problems: dedupe(problems), unknownPlaces: [], agents, summary,
    plan: ready ? {
      name: name.trim().slice(0, MAX_NAME), kind: 'call_centre', file_name: fileName.slice(0, 200) || null,
      source_updated: null, version: 1, start_on: start!, end_on: end!, places: [], support: [], people: outPeople, days: outDays, changes: [],
    } : null,
  };
}

function dedupe(problems: readonly PlanProblem[]): PlanProblem[] {
  const seen = new Set<string>();
  return problems.filter((p) => { const k = JSON.stringify(p); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 200);
}

// ---------------------------------------------------------------------------
// A loaded schedule
// ---------------------------------------------------------------------------

export type ScheduleDay = StaffSchedule['days'][number];
export type SchedulePerson = StaffSchedule['people'][number];

/** One person's day, keyed by job, person and day; a day not held is off. */
export function dayIndex(s: Pick<StaffSchedule, 'days'>): Map<string, readonly StaffShift[]> {
  return new Map(s.days.map((d) => [`${d.job}|${d.person_id}|${d.day}`, d.shifts]));
}
export const dayKey = (job: string, personId: string, day: string): string => `${job}|${personId}|${day}`;

export type SchedulePlace = StaffSchedule['places'][number];

/**
 * The schedule's places, then any place a shift names that its list does not hold: a day changed
 * to a known place outside the plan is saved, and is shown, checked and printed with the rest.
 */
export function placesOf(s: Pick<StaffSchedule, 'places' | 'days'>, known: readonly SchedulingPlace[] = []): SchedulePlace[] {
  const out: SchedulePlace[] = [...s.places];
  const seen = new Set(out.map((p) => p.place_ref.toLowerCase()));
  for (const d of s.days) {
    for (const x of d.shifts) {
      if (x.place === null || seen.has(x.place.toLowerCase())) continue;
      seen.add(x.place.toLowerCase());
      const k = known.find((p) => p.place_ref.toLowerCase() === x.place!.toLowerCase());
      const name = k === undefined ? (x.place.startsWith('w:') ? x.place.slice(2) : x.place) : null;
      out.push({
        place_ref: x.place, two_shifts: k === undefined ? null : k.shift_pattern === null ? null : k.shift_pattern === 'two',
        label_en: k?.label_en ?? name!, label_ar: k?.label_ar ?? name!, is_facility: x.place.startsWith('f:'),
      });
    }
  }
  return out;
}

/** A place's name, from the schedule's own list; a workplace by its own name. */
export function schedulePlaceName(lang: Lang, s: Pick<StaffSchedule, 'places'>, known: readonly SchedulingPlace[], ref: string | null): string {
  if (ref === null) return '';
  const p = s.places.find((x) => x.place_ref.toLowerCase() === ref.toLowerCase())
    ?? known.find((x) => x.place_ref.toLowerCase() === ref.toLowerCase());
  if (p !== undefined) return localName(lang, { name_en: p.label_en, name_ar: p.label_ar });
  return ref.startsWith('w:') ? ref.slice(2) : ref;
}

/** A shift written short, as his sheets write it: the letter, the place and the times. */
export function shiftShort(lang: Lang, s: Pick<StaffSchedule, 'places'>, known: readonly SchedulingPlace[], x: StaffShift): string {
  const where = schedulePlaceName(lang, s, known, x.place);
  return [LETTER[x.kind], where, x.from !== null && x.to !== null ? `${x.from}-${x.to}` : ''].filter((v) => v !== '').join(' ');
}

/** What deserves a look. It only points: nothing is changed and nothing is decided here (his lookAt). */
export interface LookAt {
  readonly gaps: readonly { readonly day: string; readonly place: string; readonly shift: 'day' | 'evening' }[];
  readonly supportOpen: readonly { readonly day: string; readonly place: string; readonly rank: number }[];
  readonly kitchenNights: readonly { readonly day: string; readonly place: string; readonly personId: string }[];
  readonly afterLastDay: readonly { readonly day: string; readonly personId: string; readonly job: StaffScheduleJob }[];
  readonly rolesUnknown: number;
}

export function lookAt(s: StaffSchedule, known: readonly SchedulingPlace[] = []): LookAt {
  const person = new Map(s.people.map((p) => [`${p.job}|${p.person_id}`, p]));
  const afterLastDay = s.days.filter((d) => {
    const p = person.get(`${d.job}|${d.person_id}`);
    return p !== undefined && p.last_day !== null && d.day > p.last_day;
  }).map((d) => ({ day: d.day, personId: d.person_id, job: d.job }));
  if (s.kind !== 'branch') return { gaps: [], supportOpen: [], kitchenNights: [], afterLastDay, rolesUnknown: 0 };
  const days = daysOf(s.start_on, s.end_on);
  const dayCash = new Set<string>();
  const eveCash = new Set<string>();
  const support = new Set<string>();
  for (const d of s.days) {
    for (const x of d.shifts) {
      if (x.place === null) continue;
      const k = `${d.day}|${x.place.toLowerCase()}`;
      // Support covers the night only on a shift that reaches it: a day shift is no night support.
      if (d.job === 'support' || x.kind === 'as_support') { if (x.kind !== 'day') support.add(k); }
      else if (d.job === 'cashier') {
        if (x.kind === 'day' || x.kind === 'full') dayCash.add(k);
        if (x.kind === 'evening' || x.kind === 'full') eveCash.add(k);
      }
    }
  }
  const gaps: { day: string; place: string; shift: 'day' | 'evening' }[] = [];
  if (s.people.some((p) => p.job === 'cashier')) {
    for (const pl of placesOf(s, known)) {
      for (const day of days) {
        const k = `${day}|${pl.place_ref.toLowerCase()}`;
        if (!eveCash.has(k)) gaps.push({ day, place: pl.place_ref, shift: 'evening' });
        if (pl.two_shifts === true && !dayCash.has(k)) gaps.push({ day, place: pl.place_ref, shift: 'day' });
      }
    }
  }
  const supportOpen: { day: string; place: string; rank: number }[] = [];
  s.support.forEach((ref, i) => {
    for (const day of days) if (!support.has(`${day}|${ref.toLowerCase()}`)) supportOpen.push({ day, place: ref, rank: i + 1 });
  });
  const kitchenNights: { day: string; place: string; personId: string }[] = [];
  for (const d of s.days) {
    if (d.job !== 'cashier') continue;
    const p = person.get(`cashier|${d.person_id}`);
    if (p === undefined || !p.roles.includes('kitchen')) continue;
    for (const x of d.shifts) {
      if (x.place === null || (x.kind !== 'evening' && x.kind !== 'full')) continue;
      if (!support.has(`${d.day}|${x.place.toLowerCase()}`)) kitchenNights.push({ day: d.day, place: x.place, personId: d.person_id });
    }
  }
  const rolesUnknown = s.people.filter((p) => p.job === 'cashier' && p.roles.length === 0).length;
  return { gaps, supportOpen, kitchenNights, afterLastDay, rolesUnknown };
}

/** Who works at a place on a day, under each heading of the branch view. */
export function atPlace(s: StaffSchedule, ref: string, day: string): { job: StaffScheduleJob; personId: string; shift: StaffShift }[] {
  const out: { job: StaffScheduleJob; personId: string; shift: StaffShift }[] = [];
  for (const d of s.days) {
    if (d.day !== day) continue;
    for (const x of d.shifts) if (x.place !== null && x.place.toLowerCase() === ref.toLowerCase()) out.push({ job: d.job, personId: d.person_id, shift: x });
  }
  return out;
}

/** The weeks of a schedule, each its days, Saturday first as his sheets are. */
export function weeksOf(start: string, end: string): string[][] {
  const out: string[][] = [];
  for (const d of daysOf(start, end)) {
    if (out.length === 0 || weekday(d) === 6) out.push([]);
    out[out.length - 1]!.push(d);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Changing a day, a person, the settings
// ---------------------------------------------------------------------------

export interface ShiftDraft { kind: StaffShiftKind | ''; place: string; from: string; to: string; note: string }
export const blankShift = (): ShiftDraft => ({ kind: '', place: '', from: '', to: '', note: '' });
export const shiftDraft = (x: StaffShift): ShiftDraft => ({ kind: x.kind, place: x.place ?? '', from: x.from ?? '', to: x.to ?? '', note: x.note ?? '' });

export type DayProblem = 'too_many' | 'kind' | 'place' | 'time' | 'both_times' | 'same' | 'note' | 'reason';

/** A day's shifts stated whole for 0324, checked by its rules before sending: [] for a day off. */
export function dayShifts(job: StaffScheduleJob, drafts: readonly ShiftDraft[], reason: string):
    { ok: true; shifts: StaffShift[]; reason: string | null } | { ok: false; problem: DayProblem } {
  if (drafts.length > MAX_DAY_SHIFTS) return { ok: false, problem: 'too_many' };
  const out: StaffShift[] = [];
  for (const d of drafts) {
    if (d.kind === '' || !KINDS_OF[job].includes(d.kind)) return { ok: false, problem: 'kind' };
    const place = needsPlace(job, d.kind) ? d.place.trim() : '';
    if (needsPlace(job, d.kind) && place === '') return { ok: false, problem: 'place' };
    const from = d.from.trim();
    const to = d.to.trim();
    if ((from !== '' && !TIME.test(from)) || (to !== '' && !TIME.test(to))) return { ok: false, problem: 'time' };
    if ((from === '') !== (to === '')) return { ok: false, problem: 'both_times' };
    const note = d.note.trim();
    if ([...note].length > MAX_NOTE) return { ok: false, problem: 'note' };
    out.push({ kind: d.kind, place: place === '' ? null : place, from: from || null, to: to || null, note: note || null });
  }
  if (out.length === 2 && out[0]!.kind === out[1]!.kind && (out[0]!.place ?? '').toLowerCase() === (out[1]!.place ?? '').toLowerCase()) {
    return { ok: false, problem: 'same' };
  }
  const r = reason.trim();
  if ([...r].length > MAX_REASON) return { ok: false, problem: 'reason' };
  return { ok: true, shifts: out, reason: r || null };
}

/** Did the schedule read hold the decision sent? Its stamp names it, or its history lists it. */
export function scheduleHolds(seen: unknown, decisionId: string): boolean {
  return seen !== null && typeof seen === 'object' && (seen as { as_of_decision_id?: unknown }).as_of_decision_id === decisionId;
}

/** The plan loaded under this id? Then the lost attempt made it. */
export const loadedHolds = (rows: readonly { schedule_id: string }[], scheduleId: string): boolean => rows.some((r) => r.schedule_id === scheduleId);

/** The usual times of a kind for a job: the ones this schedule already uses most, else none. */
export function usualTimes(s: StaffSchedule, job: StaffScheduleJob, kind: StaffShiftKind): { from: string; to: string } | null {
  const count = new Map<string, number>();
  for (const d of s.days) {
    if (d.job !== job) continue;
    for (const x of d.shifts) if (x.kind === kind && x.from !== null && x.to !== null) count.set(`${x.from}-${x.to}`, (count.get(`${x.from}-${x.to}`) ?? 0) + 1);
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (best === undefined) return null;
  const [from, to] = best[0].split('-');
  return { from: from!, to: to! };
}

// ---------------------------------------------------------------------------
// Print, in English or Arabic: one page per person, one per branch, or everyone week by week
// ---------------------------------------------------------------------------

export type PrintView = 'person' | 'branch' | 'week';
const other = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');
const plain = (text: string): Cell => (text === '' ? [] : [{ text }]);
const ltr = (text: string): Cell => [{ text, ltr: true }];
export const dayName = (lang: Lang, day: string): string => t(lang, `sch_day_${DAYS[weekday(day)]!}` as Key);
const personName = (lang: Lang, p: SchedulePerson): string => localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar });
export const jobName = (lang: Lang, job: StaffScheduleJob): string => t(lang, `ss_job_${job}` as Key);

function base(lang: Lang, s: StaffSchedule, title: Key, number: string, now: string, facts: PrintDoc['facts']): Omit<PrintDoc, 'columns' | 'rows'> {
  return {
    kind: 'staff_schedule', title: t(lang, title), titleOther: t(other(lang), title), number, stamp: s.status === 'put_away' ? t(lang, 'ss_put_away') : null,
    facts: [
      { label: t(lang, 'ss_name'), value: plain(s.name) },
      { label: t(lang, 'ss_period'), value: ltr(`${s.start_on} – ${s.end_on}`) },
      { label: t(lang, 'ss_version'), value: ltr(String(s.version)) },
      ...facts,
    ],
    totals: [], notes: [], signatures: [], printedAt: formatRiyadh(lang, now),
  };
}

/** A person's day on paper: their shifts, "Off", or nothing where their days off stay off the sheet. */
function dayCell(lang: Lang, s: StaffSchedule, known: readonly SchedulingPlace[], index: Map<string, readonly StaffShift[]>,
                 job: StaffScheduleJob, personId: string, day: string): Cell {
  const shifts = index.get(dayKey(job, personId, day)) ?? [];
  if (shifts.length === 0) return s.hide_off.includes(personId) ? [] : plain(t(lang, 'ss_off'));
  return plain(shifts.map((x) => shiftLong(lang, s, known, x)).join(' + '));
}

/** A shift in words: its kind, place and times. */
export function shiftLong(lang: Lang, s: Pick<StaffSchedule, 'places'>, known: readonly SchedulingPlace[], x: StaffShift): string {
  const where = schedulePlaceName(lang, s, known, x.place);
  return [t(lang, `ss_kind_${x.kind}` as Key), where, x.from !== null && x.to !== null ? `${x.from}–${x.to}` : '', x.note ?? '']
    .filter((v) => v !== '').join(' · ');
}

export function schedulePrint(view: PrintView, lang: Lang, s: StaffSchedule, known: readonly SchedulingPlace[], now: string): PrintDoc[] {
  const index = dayIndex(s);
  const days = daysOf(s.start_on, s.end_on);
  if (view === 'person') {
    return s.people.map((p) => ({
      ...base(lang, s, 'ss_print_person', p.employee_number, now, [
        { label: t(lang, 'staff_name'), value: plain(personName(lang, p)) },
        { label: t(lang, 'ss_job'), value: plain(jobName(lang, p.job)) },
      ]),
      columns: [{ label: t(lang, 'ss_day'), numeric: false }, { label: t(lang, 'ss_date'), numeric: false }, { label: t(lang, 'ss_shifts'), numeric: false }],
      rows: days.map((d) => [plain(dayName(lang, d)), ltr(d), dayCell(lang, s, known, index, p.job, p.person_id, d)]),
    }));
  }
  const number = (personId: string): string => s.people.find((p) => p.person_id === personId)?.employee_number ?? '';
  const named = (personId: string): string => {
    const p = s.people.find((x) => x.person_id === personId);
    return p === undefined ? '' : `${p.employee_number} ${personName(lang, p)}`;
  };
  if (view === 'branch') {
    return placesOf(s, known).map((pl) => ({
      ...base(lang, s, 'ss_print_branch', schedulePlaceName('en', s, known, pl.place_ref).slice(0, 40), now, [
        { label: t(lang, 'ss_place'), value: plain(localName(lang, { name_en: pl.label_en, name_ar: pl.label_ar })) },
      ]),
      columns: [t(lang, 'ss_day'), t(lang, 'ss_date'), t(lang, 'ss_cashier_day'), t(lang, 'ss_cashier_evening'), t(lang, 'ss_support')]
        .map((label) => ({ label, numeric: false })),
      rows: days.map((d) => {
        const here = atPlace(s, pl.place_ref, d);
        const list = (f: (x: (typeof here)[number]) => boolean) => plain(here.filter(f).map((x) => named(x.personId)).join(', '));
        return [plain(dayName(lang, d)), ltr(d),
          list((x) => x.job === 'cashier' && (x.shift.kind === 'day' || x.shift.kind === 'full')),
          list((x) => x.job === 'cashier' && (x.shift.kind === 'evening' || x.shift.kind === 'full')),
          list((x) => x.job === 'support' || x.shift.kind === 'as_support')];
      }),
    }));
  }
  return weeksOf(s.start_on, s.end_on).map((week, i) => ({
    ...base(lang, s, 'ss_print_week', `${i + 1}`, now, []),
    columns: [{ label: t(lang, 'staff_number'), numeric: false }, { label: t(lang, 'staff_name'), numeric: false },
      ...week.map((d) => ({ label: `${dayName(lang, d)} ${d.slice(5)}`, numeric: false }))],
    rows: s.people.map((p) => [ltr(number(p.person_id)), plain(personName(lang, p)),
      ...week.map((d) => {
        const shifts = index.get(dayKey(p.job, p.person_id, d)) ?? [];
        if (shifts.length === 0) return s.hide_off.includes(p.person_id) ? [] : plain(t(lang, 'ss_off'));
        return plain(shifts.map((x) => shiftShort(lang, s, known, x)).join(' + '));
      })]),
  }));
}

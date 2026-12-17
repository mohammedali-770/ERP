/**
 * Scheduling facts (0322; ADR-0323): the Spicy Meal ERP's "scheduling facts", "workplaces and
 * rules" and "facts check". Each kind is a draft of what the form shows and a body built once from
 * it, every field stated, `null` for not recorded. Nothing is worked out or guessed.
 *
 * THIS IS NOT A CONTROL. erp.set_staff_facts(), erp.set_workplace_facts() and
 * erp.set_scheduling_rules() ask write on hr.scheduling and check every field by name; the console
 * offers what they take so a person is told before sending.
 */
import type { SchedulingFinding, SchedulingPerson, SchedulingPlace, SchedulingRules, SetSchedulingFacts } from './api.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';
import { localName, t, type Key, type Lang } from './i18n.ts';

export const SCHEDULING = 'hr.scheduling';

/** 0322's words, in its order. */
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const ROLES = ['cashier', 'support', 'kitchen', 'driver', 'agent', 'supervisor', 'office'] as const;
export const SHIFTS = ['day', 'evening', 'full'] as const;
export const NEED_ROLES = ['cashier', 'support', 'kitchen', 'driver', 'agent'] as const;
export const NEED_SHIFTS = ['day', 'eve'] as const;
export const MAX_PREFERRED = 5;
export const MAX_COVERS = 60;

export interface SchedulingRights {
  readonly reads: boolean;
  readonly sets: boolean;
}

export function schedulingRights(facilityId: string | null, viewer: Viewer): SchedulingRights {
  const state = stateOf(viewer, SCHEDULING);
  const shown = facilityId === null && state !== 'hidden';
  const open = shown && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return { reads: shown && holds(viewer, SCHEDULING, 'read'), sets: open && holds(viewer, SCHEDULING, 'write') };
}

/** A place's name, as the places list read it; a workplace not listed by its own name. */
export function placeName(lang: Lang, places: readonly SchedulingPlace[], ref: string | null): string | null {
  if (ref === null) return null;
  const p = places.find((x) => x.place_ref.toLowerCase() === ref.toLowerCase());
  if (p !== undefined) return localName(lang, { name_en: p.label_en, name_ar: p.label_ar });
  return ref.startsWith('w:') ? ref.slice(2) : ref;
}

const blank = (s: string) => {
  const v = s.trim();
  return v === '' ? null : v;
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WHOLE = /^\d+$/;
const codePoints = (s: string) => [...s].length;

// ---------------------------------------------------------------------------
// A person's facts
// ---------------------------------------------------------------------------

export interface PersonDraft {
  readonly scheduling: string;
  readonly statusNote: string;
  readonly roles: readonly string[];
  readonly shifts: readonly string[];
  readonly dailyHours: string;
  readonly dayOff: string;
  readonly cannotDays: readonly string[];
  readonly relief: string;
  readonly preferred: readonly string[];
  readonly covers: readonly string[];
  readonly note: string;
  readonly checked: boolean;
}

export function personDraft(p: SchedulingPerson): PersonDraft {
  return {
    scheduling: p.scheduling ?? '', statusNote: p.status_note ?? '', roles: p.roles, shifts: p.shifts,
    dailyHours: p.daily_hours === null ? '' : p.daily_hours.replace(/\.0$/, ''), dayOff: p.day_off ?? '', cannotDays: p.cannot_days,
    relief: p.relief ?? '', preferred: p.preferred, covers: p.covers, note: p.note ?? '', checked: p.checked,
  };
}

export type PersonProblem = 'hours' | 'status_note' | 'note' | 'too_many_preferred';

/** Kept in the known order, each once: 0322 stores a set that way. */
const inOrder = (known: readonly string[], chosen: readonly string[]) => known.filter((k) => chosen.includes(k));

export function personBody(decisionId: string, p: SchedulingPerson, d: PersonDraft):
    { ok: true; body: SetSchedulingFacts } | { ok: false; problem: PersonProblem } {
  let hours: number | null = null;
  const h = d.dailyHours.trim();
  if (h !== '') {
    if (!/^\d{1,2}(\.[05])?$/.test(h)) return { ok: false, problem: 'hours' };
    hours = Number(h);
    if (hours < 1 || hours > 24) return { ok: false, problem: 'hours' };
  }
  const statusNote = blank(d.statusNote);
  if (statusNote !== null && codePoints(statusNote) > 300) return { ok: false, problem: 'status_note' };
  const note = blank(d.note);
  if (note !== null && codePoints(note) > 1000) return { ok: false, problem: 'note' };
  if (d.preferred.length > MAX_PREFERRED) return { ok: false, problem: 'too_many_preferred' };
  return {
    ok: true,
    body: {
      decision_id: decisionId,
      expected_decision_id: p.as_of_decision_id,
      facts: {
        scheduling: d.scheduling === '' ? null : d.scheduling,
        status_note: statusNote,
        roles: inOrder(ROLES, d.roles),
        shifts: inOrder(SHIFTS, d.shifts),
        daily_hours: hours,
        day_off: d.dayOff === '' ? null : d.dayOff,
        cannot_days: inOrder(DAYS, d.cannotDays),
        relief: d.relief === '' ? null : d.relief,
        preferred: [...d.preferred],
        covers: d.covers.slice(0, MAX_COVERS),
        note,
        checked: d.checked,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// A workplace's facts
// ---------------------------------------------------------------------------

export interface PlaceDraft {
  readonly shiftPattern: string;
  readonly dayStart: string;
  readonly dayEnd: string;
  readonly eveStart: string;
  readonly eveEnd: string;
  /** Per day: open and close as typed, or closed. */
  readonly hours: Readonly<Record<string, { readonly open: string; readonly close: string; readonly closed: boolean }>>;
  /** Per "<job>_<day|eve>": the number as typed. */
  readonly needs: Readonly<Record<string, string>>;
  readonly busy: Readonly<Record<string, string>>;
  readonly supportRank: string;
  readonly note: string;
}

export function placeDraft(p: SchedulingPlace): PlaceDraft {
  const hours: Record<string, { open: string; close: string; closed: boolean }> = {};
  for (const day of DAYS) {
    const h = p.hours[day];
    hours[day] = h === undefined ? { open: '', close: '', closed: false }
      : 'closed' in h ? { open: '', close: '', closed: true } : { open: h.open, close: h.close, closed: false };
  }
  const needs: Record<string, string> = {};
  for (const r of NEED_ROLES) for (const s of NEED_SHIFTS) needs[`${r}_${s}`] = p.needs[`${r}_${s}`]?.toString() ?? '';
  const busy: Record<string, string> = {};
  for (const day of DAYS) busy[day] = p.busy[day]?.toString() ?? '';
  return {
    shiftPattern: p.shift_pattern ?? '', dayStart: p.day_start ?? '', dayEnd: p.day_end ?? '', eveStart: p.eve_start ?? '',
    eveEnd: p.eve_end ?? '', hours, needs, busy, supportRank: p.support_rank?.toString() ?? '', note: p.note ?? '',
  };
}

export type PlaceProblem = 'time' | 'shift_pair' | 'hours_pair' | 'need' | 'busy' | 'rank' | 'note';

export function placeBody(decisionId: string, p: SchedulingPlace, d: PlaceDraft):
    { ok: true; body: SetSchedulingFacts } | { ok: false; problem: PlaceProblem } {
  const times = [d.dayStart, d.dayEnd, d.eveStart, d.eveEnd].map((x) => x.trim());
  if (times.some((x) => x !== '' && !TIME.test(x))) return { ok: false, problem: 'time' };
  if ((times[0] === '') !== (times[1] === '') || (times[2] === '') !== (times[3] === '')) return { ok: false, problem: 'shift_pair' };
  const hours: Record<string, unknown> = {};
  for (const day of DAYS) {
    const h = d.hours[day];
    if (h === undefined) continue;
    if (h.closed) {
      hours[day] = { closed: true };
      continue;
    }
    const open = h.open.trim();
    const close = h.close.trim();
    if (open === '' && close === '') continue;
    if (!TIME.test(open) || !TIME.test(close)) return { ok: false, problem: 'hours_pair' };
    hours[day] = { open, close };
  }
  const needs: Record<string, number> = {};
  for (const [k, v] of Object.entries(d.needs)) {
    const x = v.trim();
    if (x === '') continue;
    if (!WHOLE.test(x) || Number(x) > 40) return { ok: false, problem: 'need' };
    needs[k] = Number(x);
  }
  const busy: Record<string, number> = {};
  for (const [k, v] of Object.entries(d.busy)) {
    const x = v.trim();
    if (x === '') continue;
    if (!/^[1-7]$/.test(x)) return { ok: false, problem: 'busy' };
    busy[k] = Number(x);
  }
  const rank = d.supportRank.trim();
  if (rank !== '' && (!WHOLE.test(rank) || Number(rank) < 1 || Number(rank) > 99)) return { ok: false, problem: 'rank' };
  const note = blank(d.note);
  if (note !== null && codePoints(note) > 1000) return { ok: false, problem: 'note' };
  const time = (x: string) => (x === '' ? null : x);
  return {
    ok: true,
    body: {
      decision_id: decisionId,
      expected_decision_id: p.as_of_decision_id,
      facts: {
        shift_pattern: d.shiftPattern === '' ? null : d.shiftPattern,
        day_start: time(times[0]!), day_end: time(times[1]!), eve_start: time(times[2]!), eve_end: time(times[3]!),
        hours, needs, busy, support_rank: rank === '' ? null : Number(rank), note,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// The company's rules
// ---------------------------------------------------------------------------

export const RULE_TIMES = ['day_start', 'day_end', 'eve_start', 'eve_end', 'full_start', 'full_end'] as const;
export const RULE_TEXTS = ['cover_order', 'ramadan', 'other'] as const;
export const RULE_CHOICES = {
  day_before_off: ['no', 'yes'], fair_day: ['no', 'yes'], double_shift: ['no', 'same', 'yes'],
  kitchen_as_cashier: ['no', 'need_support', 'yes'],
} as const;
export const RULE_NUMBERS = { off_per_week: [0, 7], min_rest_hours: [0, 24], max_days_in_row: [1, 31] } as const;

/** Every field of the rules as typed: numbers, times and texts as text; choices as their word or ''. */
export function rulesDraft(r: SchedulingRules): { fields: Record<string, string>; noOffDays: readonly string[] } {
  const fields: Record<string, string> = {};
  for (const k of Object.keys(RULE_NUMBERS) as (keyof typeof RULE_NUMBERS)[]) fields[k] = r[k]?.toString() ?? '';
  for (const k of Object.keys(RULE_CHOICES) as (keyof typeof RULE_CHOICES)[]) fields[k] = r[k] ?? '';
  for (const k of RULE_TIMES) fields[k] = r[k] ?? '';
  for (const k of RULE_TEXTS) fields[k] = r[k] ?? '';
  return { fields, noOffDays: r.no_off_days };
}

export type RulesProblem = 'number' | 'time' | 'text';

export function rulesBody(decisionId: string, r: SchedulingRules, fields: Readonly<Record<string, string>>, noOffDays: readonly string[]):
    { ok: true; body: SetSchedulingFacts } | { ok: false; problem: RulesProblem; field: string } {
  const facts: Record<string, unknown> = {};
  for (const [k, [min, max]] of Object.entries(RULE_NUMBERS)) {
    const x = (fields[k] ?? '').trim();
    if (x !== '' && (!WHOLE.test(x) || Number(x) < min || Number(x) > max)) return { ok: false, problem: 'number', field: k };
    facts[k] = x === '' ? null : Number(x);
  }
  facts['no_off_days'] = inOrder(DAYS, noOffDays);
  for (const k of Object.keys(RULE_CHOICES)) facts[k] = (fields[k] ?? '') === '' ? null : fields[k];
  for (const k of RULE_TIMES) {
    const x = (fields[k] ?? '').trim();
    if (x !== '' && !TIME.test(x)) return { ok: false, problem: 'time', field: k };
    facts[k] = x === '' ? null : x;
  }
  for (const k of RULE_TEXTS) {
    const x = blank(fields[k] ?? '');
    if (x !== null && codePoints(x) > 3000) return { ok: false, problem: 'text', field: k };
    facts[k] = x;
  }
  return { ok: true, body: { decision_id: decisionId, expected_decision_id: r.as_of_decision_id, facts } };
}

/** Did the read after a lost write hold it? */
export function factsHold(seen: unknown, decisionId: string): boolean {
  if (Array.isArray(seen)) return seen.some((r) => (r as { as_of_decision_id?: unknown }).as_of_decision_id === decisionId);
  return seen !== null && typeof seen === 'object' && (seen as { as_of_decision_id?: unknown }).as_of_decision_id === decisionId;
}

/** Who has facts recorded, who confirmed, and who is on the schedule: his summary. */
export function factsSummary(people: readonly SchedulingPerson[]): { active: number; recorded: number; confirmed: number; scheduled: number } {
  const active = people.filter((p) => p.status === 'active');
  return {
    active: active.length,
    recorded: active.filter((p) => p.as_of_decision_id !== null).length,
    confirmed: active.filter((p) => p.checked).length,
    scheduled: active.filter((p) => p.scheduling === 'scheduled').length,
  };
}

/** One finding of the facts check, in words. */
export function findingText(lang: Lang, f: SchedulingFinding, places: readonly SchedulingPlace[]): string {
  const who = f.person_id === null ? null
    : `${localName(lang, { name_en: f.full_name_en ?? '', name_ar: f.full_name_ar ?? '' })} (${f.employee_number ?? ''})`;
  const place = placeName(lang, places, f.place_ref) ?? '—';
  const detail = f.kind === 'missing' || f.kind === 'place_missing'
    ? f.detail.map((x) => t(lang, `sch_field_${x}` as Key)).join(', ')
    : f.kind === 'same_support_rank' ? f.detail.map((r) => placeName(lang, places, r) ?? r).join(', ')
    : f.detail.map((x) => (DAYS as readonly string[]).includes(x) ? t(lang, `sch_day_${x}` as Key) : t(lang, `sch_shift_${x}` as Key)).join(', ');
  return t(lang, `sch_finding_${f.kind}` as Key, { who: who ?? '', place, detail });
}

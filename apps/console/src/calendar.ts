/**
 * The calendar pages' logic, kept out of .tsx so test/calendar.test.ts can read it (Wave 7,
 * step 4; ADR-0104).
 *
 * AN ENTRY HAS ONE OWNER. Whoever makes it owns it; only they change it, invite to it, take
 * people off it and cancel it. Someone invited answers it, accepted or declined, and may change
 * their mind. The console offers each step only to whom 0095 takes it from, and 0095 refuses it
 * again by name.
 *
 * WHEN IS STATED WHOLE. An all-day entry is two calendar days, 'YYYY-MM-DD'; a timed one is two
 * moments typed as a date and a time of day, read in Riyadh and sent with Riyadh's offset, never
 * the browser's. The bounds (a title of 120 characters, 31 days, 7 days) are 0095's, checked here
 * so a person hears them before sending.
 *
 * THE MONTH SHOWN is Riyadh's, never UTC's, and is read on the person's doing, never on a timer.
 *
 * Requirements: SUP-007 · PRG-014
 */
import type { CalendarDetail, CalendarPeriod, CalendarRow, CalendarWhatInput, MakeCalendarEntryInput } from './api.ts';
import { addDays, daysBetween, isDay, monthOf } from './branch-order-reports.ts';
import { latinDigits } from './format.ts';
import { chars } from './messaging.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable, type NavItem, type Viewer } from './navigation.ts';
import { RIYADH_OFFSET, momentInput } from './transfer-prices.ts';

const CALENDAR: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'calendar')!;

/** 0095's bounds, checked here so a person hears them before sending; the database checks them again. */
export const TITLE_MAX = 120;
export const NOTES_MAX = 2000;
export const PLACE_MAX = 120;
export const REASON_MAX = 500;
/** An all-day entry's last day is at most this many days after its first (31 days in all). */
export const ALL_DAY_SPAN_MAX = 30;
/** A timed entry is at most this long. */
export const TIMED_HOURS_MAX = 7 * 24;
/** How many people one step invites or takes off. */
export const PEOPLE_MAX = 50;

export interface CalendarRights {
  readonly sees: boolean;
  /** An entry is made, changed and answered here. */
  readonly writes: boolean;
}

export function calendarRights(viewer: Viewer): CalendarRights {
  return { sees: itemIsVisible(CALENDAR, viewer), writes: itemIsWritable(CALENDAR, viewer) };
}

/** Riyadh's month now, 'YYYY-MM': the month the calendar opens on. */
export function calendarMonth(now: Date): string {
  return monthOf(now);
}

/** What and when, as the form holds it: text as typed. */
export interface WhatForm {
  readonly title: string;
  readonly notes: string;
  readonly place: string;
  readonly allDay: boolean;
  readonly startDate: string;
  readonly startTime: string;
  readonly endDate: string;
  readonly endTime: string;
}

export type WhatProblem = 'title' | 'notes' | 'place' | 'when' | 'order' | 'too_long';

const optional = (s: string): string | null => (s.trim() === '' ? null : s.trim());

/** What and when as the edge takes them, or what is wrong before sending. */
export function whatInput(f: WhatForm): { ok: true; value: CalendarWhatInput } | { ok: false; problem: WhatProblem } {
  const title = f.title.trim();
  if (chars(title) < 1 || chars(title) > TITLE_MAX) return { ok: false, problem: 'title' };
  if (chars(f.notes.trim()) > NOTES_MAX) return { ok: false, problem: 'notes' };
  if (chars(f.place.trim()) > PLACE_MAX) return { ok: false, problem: 'place' };
  const common = { title, notes: optional(f.notes), place: optional(f.place) };
  if (f.allDay) {
    const first = latinDigits(f.startDate).trim();
    const last = latinDigits(f.endDate).trim();
    if (!isDay(first) || !isDay(last)) return { ok: false, problem: 'when' };
    if (last < first) return { ok: false, problem: 'order' };
    if (daysBetween(first, last) > ALL_DAY_SPAN_MAX) return { ok: false, problem: 'too_long' };
    return { ok: true, value: { ...common, all_day: true, starts_at: null, ends_at: null, first_day: first, last_day: last } };
  }
  const starts = momentInput('later', f.startDate, f.startTime);
  const ends = momentInput('later', f.endDate, f.endTime);
  if (!starts.ok || !ends.ok || starts.value === null || ends.value === null) return { ok: false, problem: 'when' };
  // Both carry Riyadh's offset, so the difference is the wall clock's.
  const length = Date.parse(ends.value) - Date.parse(starts.value);
  if (length <= 0) return { ok: false, problem: 'order' };
  if (length > TIMED_HOURS_MAX * 3_600_000) return { ok: false, problem: 'too_long' };
  return { ok: true, value: { ...common, all_day: false, starts_at: starts.value, ends_at: ends.value, first_day: null, last_day: null } };
}

/** A moment as Riyadh's wall clock reads it: its date and its time of day. */
export function riyadhParts(iso: string): { date: string; time: string } {
  const offsetMs = Number(RIYADH_OFFSET.slice(1, 3)) * 3_600_000;
  const wall = new Date(Date.parse(iso) + offsetMs).toISOString();
  return { date: wall.slice(0, 10), time: wall.slice(11, 16) };
}

/** An entry as the change form starts: its own words and time, as it stands. */
export function whatOf(e: CalendarDetail): WhatForm {
  const common = { title: e.title, notes: e.notes ?? '', place: e.place ?? '', allDay: e.all_day };
  if (e.all_day) {
    return { ...common, startDate: e.first_day ?? '', startTime: '', endDate: e.last_day ?? '', endTime: '' };
  }
  const s = riyadhParts(e.starts_at!);
  const n = riyadhParts(e.ends_at!);
  return { ...common, startDate: s.date, startTime: s.time, endDate: n.date, endTime: n.time };
}

/** The body an entry is made with: where it is written from, never an owner. */
export function makeBody(ids: { decision_id: string; entry_id: string }, facilityId: string | null, what: CalendarWhatInput,
  teamId: string | null, company: boolean, people: readonly string[]): MakeCalendarEntryInput {
  // A company-wide entry shares with no team (0231): the company holds every one.
  return { facility_id: facilityId, decision_id: ids.decision_id, entry_id: ids.entry_id, ...what,
           team_id: company ? null : teamId, company, people: [...people] };
}

export type CalendarStepName = 'change' | 'invite' | 'uninvite' | 'answer' | 'cancel';

/** The steps offered on an entry to the person reading it, as 0095 takes them. */
export function stepsOffered(e: CalendarDetail, rights: CalendarRights): ReadonlySet<CalendarStepName> {
  const steps = new Set<CalendarStepName>();
  if (!rights.writes || e.status !== 'active') return steps;
  if (e.mine) {
    steps.add('change');
    steps.add('invite');
    if (e.invitations.length > 0) steps.add('uninvite');
    steps.add('cancel');
  }
  if (e.my_answer !== null) steps.add('answer');
  return steps;
}

/** Whether a lost step is known to have landed: it is in the entry's history. */
export function calendarDecisionRecorded(seen: CalendarDetail, decisionId: string): boolean {
  return seen.history.some((d) => d.decision_id === decisionId);
}

/** Whether a lost making is known to have landed: the entry is on the calendar of its first day. */
export function entryMade(seen: CalendarPeriod, entryId: string): boolean {
  return seen.entries.some((e) => e.entry_id === entryId);
}

/** The period a made entry is read back on: its first day, to the day after. */
export function firstDayOf(what: CalendarWhatInput): { from: string; to: string } {
  const day = what.all_day ? what.first_day! : riyadhParts(what.starts_at!).date;
  return { from: day, to: addDays(day, 1) };
}

/** The Riyadh day an entry begins on, to group the month's list by. */
export function dayOfEntry(e: Pick<CalendarRow, 'all_day' | 'first_day' | 'starts_at'>): string {
  return e.all_day ? e.first_day! : riyadhParts(e.starts_at!).date;
}

/** People to invite: active people not yet invited, never the owner. */
export function invitable<P extends { person_id: string }>(people: readonly P[], e: CalendarDetail | null, me: string): P[] {
  const invited = new Set(e?.invitations.map((i) => i.person_id) ?? []);
  return people.filter((p) => p.person_id !== me && !invited.has(p.person_id));
}

/** A reason that may be none: '' is null, otherwise trimmed and within 500. */
export function optionalReason(reason: string): string | null | false {
  const r = reason.trim();
  if (r === '') return null;
  return chars(r) <= REASON_MAX ? r : false;
}

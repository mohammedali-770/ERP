/**
 * The requests pages' logic, kept out of .tsx so test/requests.test.ts can read it (Wave 7,
 * step 2; ADR-0101).
 *
 * A REQUEST HAS ONE OWNER AND A DUE DAY (§1). It is asked of one person, raised where the
 * person works (people.requests at the facility worked at, or the organisation), and read only
 * by whoever raised it and whoever owns it.
 *
 * WHO MOVES IT (R1, as built): its owner marks it done; its raiser reopens a done one or cancels
 * an open one; either hands it on or moves its day while it is open. The console offers each
 * step only to whom 0091 takes it from, and 0091 refuses it again by name.
 *
 * A DAY IS CALENDAR TEXT, 'YYYY-MM-DD', compared as text against the today 0091 answered,
 * Riyadh's, never the browser's clock.
 *
 * "ASK SOMEONE ABOUT THIS SCREEN" carries the page it was asked from in the new request's own
 * route, so it survives a reload: its menu entry and its hash, each held to 0091's patterns.
 *
 * Requirements: SUP-007 · PRG-014
 */
import type { PersonChoice, RaiseRequestInput, RequestDetail, RequestLists, RequestRow, RequestStep } from './api.ts';
import { isDay } from './branch-order-reports.ts';
import { label, type Lang } from './i18n.ts';
import { chars } from './messaging.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable, type NavItem, type Viewer } from './navigation.ts';
import { ABOUT_PATH, formatRoute, navIdOf, parseRoute, type Route } from './route.ts';

const REQUESTS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'requests')!;

/** 0091's bounds, checked here so a person hears them before sending; the database checks them again. */
export const TITLE_MAX = 120;
export const BODY_MAX = 4000;
export const REASON_MAX = 500;

export interface RequestRights {
  readonly sees: boolean;
  /** A request is raised, and moved, here. */
  readonly writes: boolean;
}

export function requestRights(viewer: Viewer): RequestRights {
  return { sees: itemIsVisible(REQUESTS, viewer), writes: itemIsWritable(REQUESTS, viewer) };
}

/** What a new request is about, from its route's `about`: a menu entry and its page, or null. */
export function aboutOf(about: string | null): { about_screen: string; about_path: string } | null {
  if (about === null || !ABOUT_PATH.test(about)) return null;
  const screen = navIdOf(parseRoute(`#${about}`));
  if (screen === null || screen === 'requests') return null;
  return { about_screen: screen, about_path: `#${about}` };
}

/** The menu label of the page a request is about, in the reader's language; the id itself where none. */
export function aboutLabel(lang: Lang, screen: string): string {
  const item = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === screen);
  return label(lang, item?.labelKey ?? screen);
}

/** Where "Ask someone about this screen" leads from a page, or null where it is not offered. */
export function askHref(route: Route): string | null {
  const about = formatRoute(route).replace(/^#/, '');
  return aboutOf(about) === null ? null : `#requests/new/${about}`;
}

export type RaiseProblem = 'title' | 'body' | 'owner' | 'due' | 'past';

/** What is wrong with a request before it is sent, or null. */
export function raiseProblem(f: { title: string; body: string; ownerId: string; dueOn: string }, today: string): RaiseProblem | null {
  if (chars(f.title.trim()) < 1 || chars(f.title.trim()) > TITLE_MAX) return 'title';
  if (chars(f.body.trim()) > BODY_MAX) return 'body';
  if (f.ownerId === '') return 'owner';
  return dueProblem(f.dueOn, today);
}

/** A due day is a calendar day, and never before today. */
export function dueProblem(dueOn: string, today: string): 'due' | 'past' | null {
  if (!isDay(dueOn)) return 'due';
  return dueOn < today ? 'past' : null;
}

/** A reason that must be stated: trimmed, 1 to 500 characters. */
export function reasonOk(reason: string): boolean {
  const n = chars(reason.trim());
  return n >= 1 && n <= REASON_MAX;
}

/** A reason or note that may be none: '' is null, otherwise trimmed and within 500. */
export function optionalReason(reason: string): string | null | false {
  const r = reason.trim();
  if (r === '') return null;
  return chars(r) <= REASON_MAX ? r : false;
}

/** The body a request is raised with: where it is written from, never a raiser. */
export function raiseBody(ids: { decision_id: string; request_id: string }, f: {
  facilityId: string | null; title: string; body: string; ownerId: string; dueOn: string; about: string | null;
}): RaiseRequestInput {
  const about = aboutOf(f.about);
  return {
    facility_id: f.facilityId, decision_id: ids.decision_id, request_id: ids.request_id,
    title: f.title.trim(), body: f.body.trim() === '' ? null : f.body.trim(),
    owner_id: f.ownerId, due_on: f.dueOn,
    about_screen: about?.about_screen ?? null, about_path: about?.about_path ?? null,
  };
}

export type StepName = RequestStep['step'];

/** The steps offered on a request to the person reading it (R1), as 0091 takes them. */
export function stepsOffered(r: RequestRow, me: string, rights: RequestRights): ReadonlySet<StepName> {
  const steps = new Set<StepName>();
  if (!rights.writes) return steps;
  const owner = r.owner_id === me;
  const raiser = r.raised_by === me;
  if (r.status === 'open') {
    if (owner || raiser) {
      steps.add('reassign');
      steps.add('due');
    }
    if (owner) steps.add('done');
    if (raiser) steps.add('cancel');
  }
  if (r.status === 'done' && raiser) steps.add('reopen');
  return steps;
}

/** Who a request may be handed on to: active people but its owner now. */
export function handOnTo(people: readonly PersonChoice[], r: RequestRow): PersonChoice[] {
  return people.filter((p) => p.person_id !== r.owner_id);
}

/** Whether a lost step is known to have landed: it is in the request's history. */
export function requestDecisionRecorded(seen: RequestDetail, decisionId: string): boolean {
  return seen.history.some((d) => d.decision_id === decisionId);
}

/** Whether a lost raise is known to have landed: the request is among those the person asked. */
export function requestRaised(seen: RequestLists, requestId: string): boolean {
  return seen.asked.some((r) => r.request_id === requestId) || seen.mine.some((r) => r.request_id === requestId);
}

/** Whether a page named by a request is one the console opens: 0091's pattern, and a route it knows. */
export function aboutLink(r: { about_path: string | null }): string | null {
  if (r.about_path === null) return null;
  const route = parseRoute(r.about_path);
  return route.screen === 'unknown' || route.screen === 'home' ? null : formatRoute(route);
}

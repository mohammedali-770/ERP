/**
 * The schedule builder (0325, ADR-0326): the Spicy Meal ERP's schedbuild.js, read into this
 * system's words. It makes a DRAFT schedule for the next period from the last schedule, the
 * recorded scheduling facts (0322) and the rules. A draft is not in use until the administrator has
 * checked it and pressed "Start using it"; it can be changed day by day like any schedule.
 *
 * Where a fact is not recorded it uses what the last schedule shows for that person and says so;
 * where neither says anything the shift is left open and listed. Nothing is guessed. The builder
 * runs here, in the browser, and is deterministic: the same choices always give the same draft, so
 * the database keeps only what was built and how (the report), never the working.
 *
 * No branch or person is named in this code: everything comes from the data.
 */
import type {
  SchedulingPerson, SchedulingPlace, SchedulingRules, StaffSchedule, StaffSchedulePlan, StaffScheduleJob, StaffShift,
  StaffShiftKind,
} from './api.ts';
import { DAYS } from './scheduling.ts';
import { MAX_NAME } from './schedules.ts';

export const MAX_WEEKS = 8;
export const MAX_AGENTS = 200;
type Kind = 'day' | 'evening' | 'full';
type Wd = number;

const wdOf = (day: string): Wd => new Date(`${day}T00:00:00Z`).getUTCDay();
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length <= 400; d = addDays(d, 1)) out.push(d);
  return out;
}
const FROM_SHIFT: Readonly<Record<string, readonly Kind[]>> = { day: ['day'], evening: ['evening'], full: ['day', 'evening', 'full'] };
const FROM_KIND: Readonly<Partial<Record<StaffShiftKind, readonly Kind[]>>> = {
  day: ['day'], evening: ['evening'], full: ['day', 'evening', 'full'], as_support: ['evening'],
};
const clash = (a: string, b: string): boolean => a === 'full' || b === 'full' || a === b;
const mins = (v: string): number => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
const dayIndexOf = (d: string | null): Wd | null => (d !== null && (DAYS as readonly string[]).includes(d) ? DAYS.indexOf(d as typeof DAYS[number]) : null);

/** A small, fixed random-number generator (his mulberry): the same seed always gives the same draft. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
export function seedOf(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function commonest<T>(list: readonly T[]): T | null {
  const m = new Map<T, number>();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Largest remainder: `total` shared over weekdays by weight. */
export function distribute(total: number, weights: readonly (readonly [Wd, number])[]): Map<Wd, number> {
  const sum = weights.reduce((a, [, w]) => a + w, 0);
  const out = new Map<Wd, number>();
  if (!sum || total <= 0) return out;
  const raw = weights.map(([d, w]) => [d, (total * w) / sum] as const);
  let given = 0;
  for (const [d, v] of raw) { out.set(d, Math.floor(v)); given += Math.floor(v); }
  for (const [d] of raw.slice().sort((a, b) => (b[1] % 1) - (a[1] % 1) || b[1] - a[1]).slice(0, total - given)) out.set(d, out.get(d)! + 1);
  return out;
}

// ───────────────────────── what goes in, and what comes out ─────────────────────────

/** Who someone is in a report: enough to find their name in the console's list. */
export interface Who { readonly person_id: string; readonly employee_number: string }

export interface BuildContext {
  readonly people: readonly SchedulingPerson[];
  readonly places: readonly SchedulingPlace[];
  readonly rules: SchedulingRules;
  /** Each person's last day, from the staff list. */
  readonly lastDays: ReadonlyMap<string, string | null>;
  /** The note a cover carries, in the builder's language. */
  readonly say: { readonly covers: (employeeNumber: string) => string; readonly open: string; readonly needsSupport: string };
}

export interface AgentChoice { readonly person_id: string; readonly min_day: number | null }

export interface BuildChoices {
  readonly kind: 'branch' | 'call_centre';
  readonly name: string;
  readonly base: StaffSchedule | null;
  readonly start: string;
  readonly weeks: number;
  /** Call centre: the agents chosen, and how many work the day shift each day. */
  readonly agents: readonly AgentChoice[];
  readonly day_need: number | null;
  /** Branches: the days relief cashiers with nothing to cover stand by as support services. */
  readonly standby_days: readonly string[];
}

export type BuildError =
  | { readonly code: 'no_agents' | 'no_day_need' | 'need_over_agents' | 'no_off_per_week' | 'no_off_day_allowed' | 'days_off_impossible' | 'no_places' | 'bad_weeks' | 'bad_start' | 'bad_need' | 'too_many' }
  | { readonly code: 'agent_twice' | 'agent_left' | 'agent_unknown' | 'bad_min_day'; readonly employee_number: string };

/** How a draft was built: his report, keyed by this system's ids. It only points. */
export interface BuildReport {
  kind: 'branch' | 'call_centre';
  base: { schedule_id: string; name: string; version: number; start_on: string; end_on: string } | null;
  overlaps_base: boolean;
  dropped: (Who & { why: 'left' | 'office' | 'leave'; on: string | null })[];
  moved: (Who & { to: string; from: string[] })[];
  added: Who[];
  not_placed: (Who & { missing: ('home' | 'shift' | 'day_off')[] })[];
  not_used: (Who & { why: 'no_shifts' | 'not_evenings' | 'no_branches' | 'no_day_off' })[];
  cannot: Who[];
  closed: string[];
  closed_shifts: Who[];
  fallback: (Who & { what: ('shifts' | 'branches' | 'day_off')[] })[];
  notes: (Who & { note: string })[];
  covers: (Who & { covers: number; kitchen: boolean })[];
  open: { day: string; place: string; shift: Kind; whose: string | null }[];
  few_offs: (Who & { week: number })[];
  long_runs: (Who & { days: number })[];
  rule_gaps: ('kitchen_as_cashier' | 'double_shift')[];
  notes_cc: ('busy_not_recorded' | 'same_weekday_as_last_week')[];
  cc_fixed_blocked: (Who & { day: string })[];
  places: { ranks_from: 'facts' | 'last' | null; unknown_two: string[]; from_last: number } | null;
  as_support: number;
  cc: {
    agents: (Who & {
      days_off: string[][]; day_shifts: number; min_day: number | null; min_met: boolean; fixed_off: string | null;
      before_off: number; back_to_back: number; same_weekday: number; longest_run: number; until: string | null;
    })[];
    need: number; short: string[]; busy_ranked: boolean; max_days_in_row: number | null; too_long: string[];
  } | null;
}

export interface BuildSummary {
  readonly people: Readonly<Record<StaffScheduleJob, number>>;
  readonly shifts: number;
  readonly by_kind: Readonly<Partial<Record<StaffShiftKind, number>>>;
  readonly places: number;
}

export interface BuildResult {
  readonly ready: boolean;
  readonly errors: readonly BuildError[];
  readonly start: string;
  readonly end: string;
  readonly plan: StaffSchedulePlan | null;
  readonly report: BuildReport;
  readonly summary: BuildSummary | null;
}

/** What is kept with a draft (0325's `build`): the choices, the report and the summary. */
export interface BuildRecord {
  readonly made_at: string;
  readonly base: BuildReport['base'];
  readonly weeks: number;
  readonly options: { readonly day_need: number | null; readonly agents: readonly AgentChoice[] } | { readonly standby_days: readonly string[] };
  readonly summary: BuildSummary;
  readonly report: BuildReport;
}

interface Shift { kind: StaffShiftKind; place: string | null; from: string | null; to: string | null; note: string | null }
interface BaseShift extends Shift { job: StaffScheduleJob; person_id: string; day: string }

function baseShifts(s: StaffSchedule | null): BaseShift[] {
  if (s === null) return [];
  const out: BaseShift[] = [];
  for (const d of s.days) for (const x of d.shifts) out.push({ ...x, job: d.job, person_id: d.person_id, day: d.day });
  return out;
}

class Staff {
  readonly by = new Map<string, SchedulingPerson>();
  readonly ctx: BuildContext;
  constructor(ctx: BuildContext) { this.ctx = ctx; for (const p of ctx.people) this.by.set(p.person_id, p); }
  get(id: string): SchedulingPerson | undefined { return this.by.get(id); }
  lastDay(id: string): string | null { return this.ctx.lastDays.get(id) ?? null; }
  /** Gone by a day: switched off with no last day, or past their last day. */
  goneBy(id: string, day: string): boolean {
    const p = this.by.get(id);
    const last = this.lastDay(id);
    if (last !== null) return last < day;
    return p === undefined || p.status !== 'active';
  }
  /** Gone on a day of the schedule: only past a last day stated. */
  goneOn(id: string, day: string): boolean { const last = this.lastDay(id); return last !== null && day > last; }
  who(id: string): Who { return { person_id: id, employee_number: this.by.get(id)?.employee_number ?? '' }; }
}

const offFact = (f: SchedulingPerson): Wd | null => dayIndexOf(f.day_off);
const cannotOf = (f: SchedulingPerson): Set<Wd> => new Set(f.cannot_days.map(dayIndexOf).filter((x): x is Wd => x !== null));
const hoursOf = (f: SchedulingPerson | undefined): number | null => {
  if (f === undefined || f.daily_hours === null) return null;
  const n = Number(f.daily_hours);
  return Number.isFinite(n) && n > 0 && n <= 24 && Math.round(n * 10) === n * 10 ? n : null;
};

// ───────────────────────── what the build form starts from ─────────────────────────

/** The schedule a build carries on from: the latest in use of the kind, not a draft, else any in use. */
export function defaultBase<T extends { kind: string; status: string; draft: boolean; end_on: string; schedule_id: string }>(
  rows: readonly T[], kind: 'branch' | 'call_centre',
): T | null {
  const mine = rows.filter((r) => r.kind === kind && r.status === 'active')
    .sort((a, b) => (a.draft === b.draft ? 0 : a.draft ? 1 : -1) || b.end_on.localeCompare(a.end_on) || b.schedule_id.localeCompare(a.schedule_id));
  return mine.find((r) => !r.draft) ?? mine[0] ?? null;
}

/** First day and weeks, from the base: the day after it ends, and its whole weeks (1 to 8), else 4. */
export function startFrom(base: Pick<StaffSchedule, 'start_on' | 'end_on'> | null): { start: string | null; weeks: number } {
  if (base === null) return { start: null, weeks: 4 };
  return { start: addDays(base.end_on, 1), weeks: Math.min(MAX_WEEKS, Math.max(1, Math.floor(daysBetween(base.start_on, base.end_on).length / 7))) };
}

export interface AgentCandidate extends Who {
  readonly in_base: boolean; readonly left: boolean; readonly last_day: string | null;
  readonly day_shifts_last: number | null; readonly ticked: boolean; readonly min_day: number | null;
}

/** The agents offered: the last schedule's, then those recorded as agents. */
export function agentCandidates(ctx: BuildContext, base: StaffSchedule | null, start: string | null): AgentCandidate[] {
  const staff = new Staff(ctx);
  const raw: Omit<AgentCandidate, 'ticked' | 'min_day'>[] = [];
  const seen = new Set<string>();
  if (base !== null) {
    const dayCount = new Map<string, number>();
    for (const d of base.days) if (d.job === 'agent' && d.shifts.some((x) => x.kind === 'day')) dayCount.set(d.person_id, (dayCount.get(d.person_id) ?? 0) + 1);
    for (const p of base.people.filter((x) => x.job === 'agent')) {
      if (seen.has(p.person_id)) continue;
      seen.add(p.person_id);
      raw.push({ person_id: p.person_id, employee_number: p.employee_number, in_base: true,
        left: staff.goneBy(p.person_id, start ?? base.end_on), last_day: staff.lastDay(p.person_id), day_shifts_last: dayCount.get(p.person_id) ?? 0 });
    }
  }
  const fromFacts = ctx.people.filter((p) => p.status === 'active' && p.roles.includes('agent') && (p.scheduling === null || p.scheduling === 'scheduled'))
    .sort((a, b) => a.employee_number.localeCompare(b.employee_number));
  for (const p of fromFacts) {
    if (seen.has(p.person_id)) continue;
    seen.add(p.person_id);
    raw.push({ person_id: p.person_id, employee_number: p.employee_number, in_base: false, left: false, last_day: staff.lastDay(p.person_id), day_shifts_last: null });
  }
  const stay = raw.filter((a) => a.in_base && !a.left);
  const most = stay.length ? Math.max(...stay.map((a) => a.day_shifts_last ?? 0)) : 0;
  return raw.map((a) => ({
    ...a,
    ticked: base !== null ? a.in_base && !a.left : true,
    // his carry-over: whoever had fewer day shifts than the others last time gets one more this time
    min_day: a.in_base && !a.left && (a.day_shifts_last ?? 0) < most ? (a.day_shifts_last ?? 0) + 1 : null,
  }));
}

function ccPlace(ctx: BuildContext, ids: readonly string[]): SchedulingPlace | null {
  const staff = new Staff(ctx);
  const home = commonest(ids.map((i) => staff.get(i)?.home_ref ?? null).filter((x): x is string => x !== null));
  return home === null ? null : ctx.places.find((p) => p.place_ref === home) ?? null;
}

/** How many agents work the day shift: the facts, else what the last schedule did most days. */
export function dayNeed(ctx: BuildContext, base: StaffSchedule | null, ids: readonly string[]): { need: number | null; from: 'facts' | 'last' | null } {
  const pf = ccPlace(ctx, ids);
  const fact = pf?.needs['agent_day'];
  if (typeof fact === 'number') return { need: fact, from: 'facts' };
  if (base === null) return { need: null, from: null };
  const per = new Map<string, number>();
  for (const d of base.days) for (const x of d.shifts) if (x.kind === 'day') per.set(d.day, (per.get(d.day) ?? 0) + 1);
  const need = commonest([...per.values()]);
  return { need, from: need === null ? null : 'last' };
}

// ───────────────────────── call centre ─────────────────────────

function buildCallCenter(ctx: BuildContext, ch: BuildChoices, days: readonly string[], errors: BuildError[], rep: BuildReport) {
  const staff = new Staff(ctx);
  const rules = ctx.rules;
  const base = ch.base;
  if (!ch.agents.length) errors.push({ code: 'no_agents' });
  if (ch.agents.length > MAX_AGENTS) { errors.push({ code: 'too_many' }); return null; }
  const last = days[days.length - 1]!;
  const agents: { id: string; f: SchedulingPerson; min: number | null; until: string | null }[] = [];
  const seen = new Set<string>();
  for (const a of ch.agents) {
    const f = staff.get(a.person_id);
    if (f === undefined) { errors.push({ code: 'agent_unknown', employee_number: '' }); continue; }
    if (seen.has(f.person_id)) { errors.push({ code: 'agent_twice', employee_number: f.employee_number }); continue; }
    seen.add(f.person_id);
    if (staff.goneBy(f.person_id, days[0]!)) { errors.push({ code: 'agent_left', employee_number: f.employee_number }); continue; }
    if (a.min_day !== null && (!Number.isInteger(a.min_day) || a.min_day < 0 || a.min_day > days.length)) {
      errors.push({ code: 'bad_min_day', employee_number: f.employee_number }); continue;
    }
    const ld = staff.lastDay(f.person_id);
    agents.push({ id: f.person_id, f, min: a.min_day, until: ld !== null && ld < last ? ld : null });
  }
  const need = ch.day_need;
  if (need === null) errors.push({ code: 'no_day_need' });
  else if (!Number.isInteger(need) || need < 0 || need > MAX_AGENTS) errors.push({ code: 'bad_need' });
  else if (agents.length && need > agents.length) errors.push({ code: 'need_over_agents' });
  const k = rules.off_per_week;
  if (k === null) errors.push({ code: 'no_off_per_week' });
  const blocked = new Set(rules.no_off_days.map(dayIndexOf).filter((x): x is Wd => x !== null));
  const allowed = [0, 1, 2, 3, 4, 5, 6].filter((d) => !blocked.has(d));
  if (k !== null && k > 0 && !allowed.length) errors.push({ code: 'no_off_day_allowed' });
  if (errors.length || need === null) return null;

  const A = agents.length, W = days.length / 7, N = days.length;
  const pf = ccPlace(ctx, agents.map((a) => a.id));
  const busy = pf?.busy ?? {};
  const ranked = allowed.every((d) => Number.isInteger(busy[DAYS[d]!]));
  if (!ranked) rep.notes_cc.push('busy_not_recorded');
  // the last schedule's final week, so the new one carries on fairly from it
  const prev = new Map<string, { offs: Set<Wd>; run: number; lastDay: boolean }>();
  if (base !== null) {
    const bd = daysBetween(base.start_on, base.end_on), tail = bd.slice(-7);
    const by = new Map<string, StaffShiftKind>();
    for (const d of base.days) if (d.job === 'agent' && d.shifts[0] !== undefined) by.set(`${d.person_id}|${d.day}`, d.shifts[0].kind);
    for (const a of agents) {
      if (!base.people.some((p) => p.job === 'agent' && p.person_id === a.id)) continue;
      let run = 0;
      for (let i = bd.length - 1; i >= 0 && by.has(`${a.id}|${bd[i]!}`); i--) run += 1;
      prev.set(a.id, { offs: new Set(tail.filter((x) => !by.has(`${a.id}|${x}`)).map(wdOf)), run, lastDay: by.get(`${a.id}|${bd[bd.length - 1]!}`) === 'day' });
    }
  }
  // each agent's fixed days off (recorded day off, days they cannot work) and how many more each week needs
  const fixed = agents.map((a) => { const s = cannotOf(a.f); const o = offFact(a.f); if (o !== null) s.add(o); return s; });
  const extra = agents.map((_, i) => Math.max(0, (k ?? 0) - fixed[i]!.size));
  for (const a of agents) { const o = offFact(a.f); if (o !== null && blocked.has(o)) rep.cc_fixed_blocked.push({ ...staff.who(a.id), day: DAYS[o]! }); }
  // how many days off fall on each weekday: more on the quiet days, none on the days the rules block
  const weights = allowed.map((d) => [d, ranked ? busy[DAYS[d]!]! : 1] as const);
  const target = distribute(A * (k ?? 0), weights);
  for (const s of fixed) for (const d of s) if (target.has(d) && target.get(d)! > 0) target.set(d, target.get(d)! - 1);
  const units = extra.reduce((a, b) => a + b, 0);
  const slotsBase: Wd[] = [];
  for (const [d, n] of target) for (let j = 0; j < n; j++) slotsBase.push(d);
  const countIn = (d: Wd) => slotsBase.filter((s) => s === d).length;
  while (slotsBase.length < units && weights.length) {
    slotsBase.push(weights.slice().sort((x, y) => y[1] / (1 + countIn(y[0])) - x[1] / (1 + countIn(x[0])))[0]![0]);
  }
  while (slotsBase.length > units) {
    const worst = weights.slice().sort((x, y) => x[1] - y[1]).find(([d]) => slotsBase.includes(d))![0];
    slotsBase.splice(slotsBase.indexOf(worst), 1);
  }
  const R = rng(seedOf(`${days[0]!}|${agents.map((a) => a.id).join(',')}|${need}`));
  const shuffle = <T>(l: T[]): T[] => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [l[i], l[j]] = [l[j]!, l[i]!]; } return l; };

  // try many arrangements of the rotating days off; keep the one with the shortest stretch of working days
  const tryOnce = (strict: boolean): Set<number>[] | null => {
    const offs = agents.map(() => new Set<number>());
    const lastW = agents.map((a) => new Set(prev.get(a.id)?.offs ?? []));
    for (let w = 0; w < W; w++) {
      const slots = shuffle(slotsBase.slice()), taken = new Map<number, number>(), mine = agents.map((_, i) => new Set(fixed[i]));
      const list = shuffle(agents.flatMap((_, i) => Array<number>(extra[i]!).fill(i)));
      const ok = (i: number, j: number) => !mine[i]!.has(slots[j]!) && (!strict || !lastW[i]!.has(slots[j]!));
      const aug = (i: number, seenJ: Set<number>): boolean => {
        for (const j of shuffle([...slots.keys()])) {
          if (seenJ.has(j) || !ok(i, j)) continue;
          seenJ.add(j);
          const h = taken.get(j);
          if (h === undefined) { taken.set(j, i); mine[i]!.add(slots[j]!); return true; }
          mine[h]!.delete(slots[j]!); mine[i]!.add(slots[j]!); taken.set(j, i);
          if (aug(h, seenJ)) return true;
          mine[i]!.delete(slots[j]!); mine[h]!.add(slots[j]!); taken.set(j, h);
        }
        return false;
      };
      for (const i of list) if (!aug(i, new Set())) return null;
      agents.forEach((_, i) => {
        for (const d of mine[i]!) offs[i]!.add(w * 7 + days.slice(w * 7, w * 7 + 7).findIndex((x) => wdOf(x) === d));
        lastW[i] = mine[i]!;
      });
    }
    return offs;
  };
  const score = (offs: Set<number>[]): [number, number, number] => {
    let worst = 0, repeats = 0, sq = 0;
    agents.forEach((a, i) => {
      const p = [...offs[i]!].sort((x, y) => x - y);
      if (!p.length) { worst = Math.max(worst, (prev.get(a.id)?.run ?? 0) + N); return; }
      const runs = [(prev.get(a.id)?.run ?? 0) + p[0]!, ...p.slice(1).map((x, j) => x - p[j]! - 1)];
      worst = Math.max(worst, ...runs);
      sq += runs.reduce((s, r) => s + r * r, 0);
      repeats += p.length - new Set(p.map((x) => wdOf(days[x]!))).size;
    });
    return [worst, repeats, sq];
  };
  let best: { o: Set<number>[]; sc: [number, number, number] } | null = null, strict = true;
  for (const mode of [true, false]) {
    for (let tr = 0; tr < 1500; tr++) {
      const o = tryOnce(mode);
      if (!o) continue;
      const sc = score(o);
      if (!best || sc[0] < best.sc[0] || (sc[0] === best.sc[0] && (sc[1] < best.sc[1] || (sc[1] === best.sc[1] && sc[2] < best.sc[2])))) best = { o, sc };
    }
    if (best) { strict = mode; break; }
  }
  if (!best) { errors.push({ code: 'days_off_impossible' }); return null; }
  if (!strict) rep.notes_cc.push('same_weekday_as_last_week');
  const off = best.o;
  agents.forEach((a, i) => { if (a.until !== null) for (let x = 0; x < N; x++) if (days[x]! > a.until) off[i]!.add(x); });
  const works = (i: number, x: number) => x >= 0 && x < N && !off[i]!.has(x);

  // the day shift: shared out fairly under the rules
  const noDayBeforeOff = rules.day_before_off === 'no', fair = rules.fair_day === 'yes';
  const working = days.map((_, x) => agents.map((_a, i) => i).filter((i) => works(i, x)));
  const needOn = days.map((_, x) => Math.min(need, working[x]!.length));
  const short = days.filter((_, x) => needOn[x]! < need);
  const total = needOn.reduce((a, b) => a + b, 0), mean = A ? total / A : 0;
  const pick: number[][] = days.map(() => []);
  const cnt = agents.map(() => 0);
  const b2n = (b: boolean) => (b ? 1 : 0);
  for (let x = 0; x < N; x++) {
    const prevSet = new Set(x ? pick[x - 1]! : agents.map((_, i) => i).filter((i) => prev.get(agents[i]!.id)?.lastDay));
    const beforeOff = (i: number) => b2n(noDayBeforeOff && !works(i, x + 1) && x + 1 < N);
    const el = working[x]!.slice().sort((i, j) => (beforeOff(i) - beforeOff(j)) || cnt[i]! - cnt[j]! || b2n(prevSet.has(i)) - b2n(prevSet.has(j))
      || ((i - 2 * x) % A + A) % A - ((j - 2 * x) % A + A) % A);
    pick[x] = el.slice(0, needOn[x]!);
    for (const i of pick[x]!) cnt[i]! += 1;
  }
  const dayIdx: number[][] = agents.map(() => []);
  const rebuildIdx = () => {
    for (const l of dayIdx) l.length = 0;
    pick.forEach((l, x) => { for (const i of l) dayIdx[i]!.push(x); });
    for (const l of dayIdx) l.sort((a, b) => a - b);
  };
  const costOf = (i: number): number => {
    const idx = dayIdx[i]!, n = idx.length, a = agents[i]!;
    let c = 0;
    if (a.min !== null) c += 1000 * Math.max(0, a.min - n);
    c += 100 * (n - mean) * (n - mean);
    const byWd = new Map<number, number>(), byWk = new Map<number, number>();
    for (const x of idx) {
      const d = wdOf(days[x]!);
      byWd.set(d, (byWd.get(d) ?? 0) + 1);
      byWk.set(Math.floor(x / 7), (byWk.get(Math.floor(x / 7)) ?? 0) + 1);
      if (noDayBeforeOff && x + 1 < N && !works(i, x + 1)) c += 5000;
    }
    if (fair) {
      for (const v of byWd.values()) if (v > 1) c += 300 * (v - 1);
      for (const v of byWk.values()) { if (v > 1) c += 40 * (v - 1); if (v > 2) c += 400 * (v - 2); }
      for (let w = 0; w < W; w++) if (!byWk.get(w) && [0, 1, 2, 3, 4, 5, 6].some((j) => works(i, w * 7 + j))) c += 25;
      for (let j = 1; j < n; j++) if (idx[j]! - idx[j - 1]! === 1) c += 600;
      if (n && idx[0] === 0 && prev.get(a.id)?.lastDay) c += 600;
    }
    return c;
  };
  rebuildIdx();
  const cost = agents.map((_, i) => costOf(i));
  let cur = cost.reduce((s, v) => s + v, 0), bestCost = cur, bestPick = pick.map((l) => l.slice());
  const movable = days.map((_, x) => x).filter((x) => working[x]!.length > needOn[x]! && needOn[x]! > 0);
  let T = 50;
  const setOf = (i: number, x: number, on: boolean) => {
    const l = dayIdx[i]!;
    if (on) { let p = 0; while (p < l.length && l[p]! < x) p++; l.splice(p, 0, x); } else l.splice(l.indexOf(x), 1);
  };
  for (let it = 0; movable.length && it < 120000; it++) {
    const x = movable[Math.floor(R() * movable.length)]!, s = Math.floor(R() * pick[x]!.length);
    const out = working[x]!.filter((i) => !pick[x]!.includes(i)), old = pick[x]![s]!, nw = out[Math.floor(R() * out.length)]!;
    setOf(old, x, false); setOf(nw, x, true);
    const c1 = costOf(old), c2 = costOf(nw), delta = c1 + c2 - cost[old]! - cost[nw]!;
    if (delta <= 0 || R() < Math.exp(-delta / T)) {
      pick[x]![s] = nw; cost[old] = c1; cost[nw] = c2; cur += delta;
      if (cur < bestCost) { bestCost = cur; bestPick = pick.map((l) => l.slice()); }
    } else { setOf(nw, x, false); setOf(old, x, true); }
    T = Math.max(0.5, T * 0.99996);
  }
  for (let x = 0; x < N; x++) pick[x] = bestPick[x]!;
  rebuildIdx();

  // the result, and a check of every rule against it
  const times: Record<'day' | 'evening', [string, string] | null> = {
    day: pf?.day_start && pf.day_end ? [pf.day_start, pf.day_end] : null,
    evening: pf?.eve_start && pf.eve_end ? [pf.eve_start, pf.eve_end] : null,
  };
  const out: Cells = new Map();
  const perAgent: NonNullable<BuildReport['cc']>['agents'] = [];
  agents.forEach((a, i) => {
    const mine = new Set(dayIdx[i]);
    for (let x = 0; x < N; x++) {
      if (!works(i, x)) continue;
      const kd = mine.has(x) ? 'day' : 'evening';
      putCell(out, 'agent', a.id, x, { kind: kd, place: null, from: times[kd]?.[0] ?? null, to: times[kd]?.[1] ?? null, note: null });
    }
    const idx = dayIdx[i]!, wds = idx.map((x) => wdOf(days[x]!));
    const offDays = [...off[i]!].sort((p, q) => p - q);
    const offWeek: string[][] = [];
    for (let w = 0; w < W; w++) offWeek.push(offDays.filter((x) => Math.floor(x / 7) === w && (a.until === null || days[x]! <= a.until)).map((x) => DAYS[wdOf(days[x]!)]!));
    let run = prev.get(a.id)?.run ?? 0, longest = 0;
    for (let x = 0; x < N; x++) {
      if (works(i, x)) { run += 1; longest = Math.max(longest, run); } else if (a.until === null || days[x]! <= a.until) run = 0;
    }
    const fo = offFact(a.f);
    perAgent.push({ ...staff.who(a.id), days_off: offWeek, day_shifts: idx.length, min_day: a.min, min_met: a.min === null || idx.length >= a.min,
      fixed_off: fo !== null ? DAYS[fo]! : null,
      before_off: noDayBeforeOff ? idx.filter((x) => x + 1 < N && !works(i, x + 1)).length : 0,
      back_to_back: idx.filter((x, j) => j && x - idx[j - 1]! === 1).length + (idx[0] === 0 && prev.get(a.id)?.lastDay ? 1 : 0),
      same_weekday: wds.length - new Set(wds).size, longest_run: longest, until: a.until });
  });
  rep.cc = { agents: perAgent, need, short, busy_ranked: ranked, max_days_in_row: rules.max_days_in_row,
    too_long: rules.max_days_in_row ? perAgent.filter((p) => p.longest_run > rules.max_days_in_row!).map((p) => p.employee_number) : [] };
  for (const a of agents) if (a.f.note) rep.notes.push({ ...staff.who(a.id), note: a.f.note });
  return {
    places: [] as { place: string; two_shifts: boolean | null }[],
    support: [] as string[],
    people: agents.map((a) => ({ job: 'agent' as const, person_id: a.id, hours: hoursOf(a.f), label: null })),
    cells: out,
    order: agents.map((a) => `agent|${a.id}`),
  };
}

type Cells = Map<string, Map<number, Shift[]>>;
function putCell(cells: Cells, job: StaffScheduleJob, id: string, i: number, sh: Shift): void {
  const k = `${job}|${id}`;
  if (!cells.has(k)) cells.set(k, new Map());
  const m = cells.get(k)!;
  const l = (m.get(i) ?? []).filter((x) => x.kind !== 'standby');
  l.push(sh);
  l.sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''));
  m.set(i, l);
}

// ───────────────────────── cashiers and support services ─────────────────────────

interface Place { ref: string; label: string; two: boolean | null; two_from: 'facts' | 'last' | null; rank: number | null }
interface PoolEntry {
  sid: string; kitchen: boolean; relief: boolean; standby: boolean; covers: number;
  kinds: Set<string>; pref: string[]; cover: string[] | null; off: Wd | null; cannot: Set<Wd>;
}

function buildBranch(ctx: BuildContext, ch: BuildChoices, days: readonly string[], errors: BuildError[], rep: BuildReport) {
  const staff = new Staff(ctx);
  const rules = ctx.rules;
  const base = ch.base;
  const N = days.length, d0 = days[0]!;
  const Bshifts = baseShifts(base);
  const Bpeople = base?.people ?? [];
  const baseDays = base !== null ? daysBetween(base.start_on, base.end_on) : [];
  const winLen = Math.floor(baseDays.length / 7) * 7, win = baseDays.slice(baseDays.length - winLen);
  const shiftAt = (i: number): string | null => (winLen ? win[(i + (wdOf(d0) - wdOf(win[0]!) + 7) % 7) % winLen]! : null);
  const baseBy = new Map<string, BaseShift[]>();
  for (const sh of Bshifts) {
    const k = `${sh.job}|${sh.person_id}|${sh.day}`;
    if (!baseBy.has(k)) baseBy.set(k, []);
    baseBy.get(k)!.push(sh);
  }
  const standbyDays = new Set(ch.standby_days.map(dayIndexOf).filter((x): x is Wd => x !== null));

  // the branches: shifts and support priority from the facts, else from the last schedule
  const branches = new Map(ctx.places.filter((p) => p.is_facility && p.facility_type === 'branch').map((p) => [p.place_ref, p]));
  const factRanks = [...branches.values()].some((r) => r.support_rank !== null);
  const places: Place[] = [], placeOf = new Map<string, Place>();
  const baseRank = (ref: string): number | null => { const i = base?.support.indexOf(ref) ?? -1; return i >= 0 ? i + 1 : null; };
  const addPlace = (ref: string, fromBase: { two_shifts: boolean | null; label: string } | null) => {
    if (placeOf.has(ref)) return;
    const f = branches.get(ref);
    if (f === undefined) { if (fromBase !== null) rep.closed.push(fromBase.label); return; }
    const two = f.shift_pattern !== null ? f.shift_pattern === 'two' : fromBase !== null ? fromBase.two_shifts : null;
    const rank = factRanks ? f.support_rank : fromBase !== null ? baseRank(ref) : null;
    const p: Place = { ref, label: f.label_en, two, two_from: f.shift_pattern !== null ? 'facts' : two !== null ? 'last' : null, rank };
    placeOf.set(ref, p);
    places.push(p);
  };
  for (const p of base?.places ?? []) if (p.is_facility) addPlace(p.place_ref, { two_shifts: p.two_shifts, label: p.label_en });
  for (const f of [...branches.values()].sort((a, b) => a.label_en.localeCompare(b.label_en))) {
    if (f.shift_pattern !== null || f.support_rank !== null) addPlace(f.place_ref, null);
  }
  rep.places = { ranks_from: factRanks ? 'facts' : places.some((p) => p.rank !== null) ? 'last' : null,
    unknown_two: places.filter((p) => p.two === null).map((p) => p.ref), from_last: places.filter((p) => p.two_from === 'last').length };
  if (!places.length) { errors.push({ code: 'no_places' }); return null; }

  // shift times: the branch's own, else the rules, else what the last schedule used most
  const usual: Record<string, [string, string] | null> = {};
  for (const k of ['day', 'evening', 'full'] as const) {
    const tm = commonest(Bshifts.filter((s) => s.kind === k && s.from !== null && s.to !== null).map((s) => `${s.from!}-${s.to!}`));
    usual[k] = tm !== null ? tm.split('-') as [string, string] : null;
  }
  const timesFor = (ref: string, k: StaffShiftKind): [string, string] | null => {
    const f = branches.get(ref);
    if (k === 'day') return f?.day_start && f.day_end ? [f.day_start, f.day_end] : rules.day_start && rules.day_end ? [rules.day_start, rules.day_end] : usual['day']!;
    if (k === 'evening' || k === 'as_support') return f?.eve_start && f.eve_end ? [f.eve_start, f.eve_end] : rules.eve_start && rules.eve_end ? [rules.eve_start, rules.eve_end] : usual['evening']!;
    return f?.day_start && f.eve_end ? [f.day_start, f.eve_end] : rules.full_start && rules.full_end ? [rules.full_start, rules.full_end] : usual['full']!;
  };

  // each person's facts; a fact that is not recorded is taken from the last schedule, and listed
  const F = (sid: string): SchedulingPerson | undefined => staff.get(sid);
  const fallback = new Map<string, Who & { what: ('shifts' | 'branches' | 'day_off')[] }>();
  const noteFallback = (sid: string, what: 'shifts' | 'branches' | 'day_off') => {
    if (!fallback.has(sid)) fallback.set(sid, { ...staff.who(sid), what: [] });
    if (!fallback.get(sid)!.what.includes(what)) fallback.get(sid)!.what.push(what);
  };
  const baseOf = (sid: string) => Bshifts.filter((s) => s.person_id === sid && s.kind !== 'standby');
  const eff = (sid: string, guessOff = true) => {
    const f = F(sid)!, mine = baseOf(sid);
    let kinds = new Set<string>(f.shifts.flatMap((s) => FROM_SHIFT[s] ?? []));
    if (!kinds.size && mine.length) {
      kinds = new Set(mine.flatMap((s) => (s.job === 'support' ? ['evening' as const] : FROM_KIND[s.kind] ?? [])));
      if (kinds.size) noteFallback(sid, 'shifts');
    }
    let pref = f.preferred.filter((p) => placeOf.has(p));
    if (!f.preferred.length && mine.length) {
      const cnt = new Map<string, number>();
      for (const s of mine) if (s.place !== null && placeOf.has(s.place)) cnt.set(s.place, (cnt.get(s.place) ?? 0) + 1);
      pref = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b);
      if (pref.length) noteFallback(sid, 'branches');
    }
    const cover = f.covers.length ? f.covers.filter((p) => placeOf.has(p)) : null;
    let off = offFact(f);
    if (off === null && guessOff && f.day_off !== 'rotating' && winLen && mine.length) {
      const has = new Set(Bshifts.filter((s) => s.person_id === sid && win.includes(s.day)).map((s) => s.day));
      const free = [0, 1, 2, 3, 4, 5, 6].filter((w) => win.every((x) => wdOf(x) !== w || !has.has(x)));
      if (free.length === 1) { off = free[0]!; noteFallback(sid, 'day_off'); }
    }
    return { kinds, pref, cover, off, cannot: cannotOf(f) };
  };
  const awayAll = (f: SchedulingPerson) => f.scheduling === 'office' || f.scheduling === 'leave';
  const cells: Cells = new Map();
  const on = (job: StaffScheduleJob, sid: string, i: number): Shift[] => cells.get(`${job}|${sid}`)?.get(i) ?? [];
  const put = (job: StaffScheduleJob, sid: string, i: number, sh: Shift) => putCell(cells, job, sid, i, sh);
  const order: Record<'cashier' | 'support', string[]> = { cashier: [], support: [] };
  const gone = (sid: string, i: number) => staff.goneOn(sid, days[i]!);
  const dropLeft = (sid: string) => ({ ...staff.who(sid), why: 'left' as const, on: staff.lastDay(sid) });

  // 1. the regular cashiers keep their own shifts from the last schedule (a shift with no note is the
  //    person's own; a shift with a note is a cover and is worked out again), with the recorded day off
  const regular = new Set<string>();
  for (const p of Bpeople.filter((x) => x.job === 'cashier')) {
    const sid = p.person_id, f = F(sid);
    if (f === undefined) continue;
    if (staff.goneBy(sid, d0)) { if (baseOf(sid).some((s) => s.job === 'cashier' && s.note === null)) rep.dropped.push(dropLeft(sid)); continue; }
    if (awayAll(f)) { rep.dropped.push({ ...staff.who(sid), why: f.scheduling as 'office' | 'leave', on: null }); continue; }
    const own = new Map<number, Shift[]>();
    let lostClosed = false;
    for (let i = 0; i < N; i++) {
      const src = shiftAt(i);
      if (src === null) continue;
      const mine = (baseBy.get(`cashier|${sid}|${src}`) ?? []).filter((s) => (s.kind === 'day' || s.kind === 'evening' || s.kind === 'full') && s.note === null && s.place !== null && s.place.startsWith('f:'));
      const keep = mine.filter((s) => placeOf.has(s.place!));
      if (keep.length < mine.length) lostClosed = true;
      if (keep.length) own.set(i, keep.map((s) => ({ kind: s.kind, place: s.place, from: s.from, to: s.to, note: null })));
    }
    if (!own.size) continue; // covers only: a relief or kitchen worker, planned from their facts below
    if (lostClosed) rep.closed_shifts.push(staff.who(sid));
    const sig = (l: Shift[]) => JSON.stringify(l.map((s) => [s.kind, s.place, s.from, s.to]));
    const slot = (JSON.parse(commonest([...own.values()].map(sig))!) as [StaffShiftKind, string, string | null, string | null][])
      .map(([kind, place, from, to]): Shift => ({ kind, place, from, to, note: null }));
    const offWd = offFact(f);
    if (offWd !== null) {
      let moved: (Who & { to: string; from: string[] }) | null = null;
      for (let w = 0; w * 7 < N; w++) {
        const wk = [...Array(7).keys()].map((j) => w * 7 + j).filter((i) => i < N), target = wk.find((i) => wdOf(days[i]!) === offWd);
        if (target === undefined) continue;
        const offs = wk.filter((i) => !own.has(i));
        if (offs.length === 1 && offs[0] === target) continue;
        for (const i of offs) if (i !== target) own.set(i, slot.map((s) => ({ ...s })));
        own.delete(target);
        if (!moved) moved = { ...staff.who(sid), to: DAYS[offWd]!, from: [...new Set(offs.filter((i) => i !== target).map((i) => DAYS[wdOf(days[i]!)]!))] };
      }
      if (moved) rep.moved.push(moved);
    }
    const cannot = cannotOf(f);
    let cut = false;
    for (const i of [...own.keys()]) {
      if (cannot.has(wdOf(days[i]!)) || gone(sid, i)) { own.delete(i); if (cannot.has(wdOf(days[i]!))) cut = true; }
    }
    if (cut) rep.cannot.push(staff.who(sid));
    for (const [i, l] of own) for (const s of l) put('cashier', sid, i, s);
    regular.add(sid);
    order.cashier.push(sid);
  }
  // people recorded as regular cashiers who were not in the last schedule: placed from their facts when complete
  const actives = ctx.people.filter((p) => { const ld = staff.lastDay(p.person_id); return ld !== null ? ld >= d0 : p.status === 'active'; })
    .sort((a, b) => a.employee_number.localeCompare(b.employee_number)).map((p) => p.person_id);
  const inBase = new Set(Bpeople.map((p) => p.person_id));
  for (const sid of actives) {
    if (regular.has(sid) || inBase.has(sid)) continue;
    const f = F(sid)!;
    if (!f.roles.includes('cashier') || f.roles.includes('kitchen') || f.relief === 'yes' || f.relief === 'only' || f.scheduling !== 'scheduled') continue;
    const kind = f.shifts.length === 1 ? ({ day: 'day', evening: 'evening', full: 'full' } as const)[f.shifts[0] as Kind] ?? null : null;
    const off = offFact(f);
    const home = f.home_ref !== null && placeOf.has(f.home_ref) ? f.home_ref : null;
    const missing = [home === null ? 'home' : null, kind === null ? 'shift' : null, off === null ? 'day_off' : null]
      .filter((x): x is 'home' | 'shift' | 'day_off' => x !== null);
    if (missing.length || home === null || kind === null) { rep.not_placed.push({ ...staff.who(sid), missing }); continue; }
    const tm = timesFor(home, kind), cannot = cannotOf(f);
    for (let i = 0; i < N; i++) {
      if (wdOf(days[i]!) !== off && !cannot.has(wdOf(days[i]!)) && !gone(sid, i)) put('cashier', sid, i, { kind, place: home, from: tm?.[0] ?? null, to: tm?.[1] ?? null, note: null });
    }
    regular.add(sid);
    order.cashier.push(sid);
    rep.added.push(staff.who(sid));
  }

  // 2. who can cover: relief cashiers, and kitchen workers when the rules allow them as cashier
  const kwOk = rules.kitchen_as_cashier === 'yes' || rules.kitchen_as_cashier === 'need_support', kwNeedSS = rules.kitchen_as_cashier === 'need_support';
  if (rules.kitchen_as_cashier === null) rep.rule_gaps.push('kitchen_as_cashier');
  if (rules.double_shift === null) rep.rule_gaps.push('double_shift');
  const pool: PoolEntry[] = [];
  for (const sid of [...new Set([...Bpeople.filter((p) => p.job === 'cashier').map((p) => p.person_id), ...actives])]) {
    const f = F(sid);
    if (f === undefined || staff.goneBy(sid, d0)) continue;
    const kitchen = f.roles.includes('kitchen') && f.roles.includes('cashier');
    const relief = (f.relief === 'yes' || f.relief === 'only') && (f.roles.includes('cashier') || !f.roles.length) && !f.roles.includes('kitchen');
    if (!kitchen && !relief) continue;
    if (awayAll(f)) { rep.dropped.push({ ...staff.who(sid), why: f.scheduling as 'office' | 'leave', on: null }); continue; }
    if (kitchen && !kwOk) continue;
    const e = eff(sid, !kitchen);
    if (!e.kinds.size) { rep.not_used.push({ ...staff.who(sid), why: 'no_shifts' }); continue; }
    pool.push({ sid, kitchen, relief, standby: relief && !regular.has(sid), covers: 0, ...e });
  }
  const restOk = (sid: string, i: number, tm: [string, string] | null) => {
    const h = rules.min_rest_hours;
    if (h === null || tm === null) return true;
    const s = mins(tm[0]) + 1440 * i, e = mins(tm[1]) + 1440 * i + (mins(tm[1]) <= mins(tm[0]) ? 1440 : 0);
    for (const j of [i - 1, i + 1]) {
      for (const x of [...on('cashier', sid, j), ...on('support', sid, j)]) {
        if (x.kind === 'standby' || x.from === null || x.to === null) continue;
        const xs = mins(x.from) + 1440 * j, xe = mins(x.to) + 1440 * j + (mins(x.to) <= mins(x.from) ? 1440 : 0);
        if (j < i && s - xe < h * 60) return false;
        if (j > i && xs - e < h * 60) return false;
      }
    }
    return true;
  };
  type Key4 = [number, number, number, string];
  const free = (c: PoolEntry, i: number, b: string, k: Kind): Key4 | null => {
    if (gone(c.sid, i) || c.off === wdOf(days[i]!) || c.cannot.has(wdOf(days[i]!)) || !c.kinds.has(k)) return null;
    const now = on('cashier', c.sid, i).filter((x) => x.kind !== 'standby');
    if (now.length) {
      if (now.some((x) => clash(x.kind, k))) return null;
      if (!(rules.double_shift === 'yes' || (rules.double_shift === 'same' && now.every((x) => x.place === b)))) return null;
    }
    if (!restOk(c.sid, i, timesFor(b, k))) return null;
    const pi = c.pref.indexOf(b), tier = pi >= 0 ? 'pref' : c.cover !== null ? (c.cover.includes(b) ? 'cover' : null) : 'any';
    if (tier === null) return null;
    const busyToday = now.length > 0;
    let group: number;
    if (c.kitchen) group = tier === 'pref' ? 4 : 5;
    else if (!c.standby) { if (!busyToday || tier !== 'pref') return null; group = 2; } // a regular cashier: only after their own shift, never on a day off
    else if (busyToday) { if (tier !== 'pref') return null; group = 2; }
    else group = tier === 'pref' ? 1 : 3;
    return [group, pi >= 0 ? pi : 99, c.covers, staff.get(c.sid)!.employee_number];
  };
  const better = (a: Key4, b: Key4) => { for (let j = 0; j < 4; j++) { if (a[j]! < b[j]!) return true; if (a[j]! > b[j]!) return false; } return false; };
  const covered = (i: number, b: string, k: Kind) => [...cells.entries()].some(([key, m]) => key.startsWith('cashier|') && (m.get(i) ?? []).some((x) => x.place === b && (x.kind === k || x.kind === 'full')));
  const offOf = (i: number, b: string, k: Kind): string | null => { // whose day off this is: a regular cashier who works this branch and shift that week but not today
    const w = Math.floor(i / 7);
    for (const sid of regular) {
      if (on('cashier', sid, i).length) continue;
      for (let j = w * 7; j < Math.min(N, w * 7 + 7); j++) {
        if (on('cashier', sid, j).some((x) => x.place === b && x.note === null && (x.kind === k || x.kind === 'full'))) return staff.get(sid)!.employee_number;
      }
    }
    return null;
  };
  interface Gap { p: Place; k: Kind; c: PoolEntry[] }
  for (let i = 0; i < N; i++) {
    const gaps: Gap[] = [];
    for (const p of places) {
      if (!covered(i, p.ref, 'evening')) gaps.push({ p, k: 'evening', c: [] });
      if (p.two && !covered(i, p.ref, 'day')) gaps.push({ p, k: 'day', c: [] });
    }
    for (const g of gaps) {
      g.c = pool.map((c) => [c, free(c, i, g.p.ref, g.k)] as const).filter((x): x is readonly [PoolEntry, Key4] => x[1] !== null)
        .sort((a, b) => (better(a[1], b[1]) ? -1 : better(b[1], a[1]) ? 1 : 0)).map(([c]) => c);
    }
    gaps.sort((a, b) => a.c.length - b.c.length || (a.p.rank ?? 99) - (b.p.rank ?? 99) || a.p.label.localeCompare(b.p.label) || a.k.localeCompare(b.k));
    // the whole day at once: someone already given a shift today is only moved if another person can take it over
    const held = new Map<Gap, PoolEntry>();
    const mine = (c: PoolEntry) => [...held.entries()].filter(([, x]) => x === c).map(([g]) => g);
    const fits = (c: PoolEntry, g: Gap, without: Gap | null) => {
      for (const h of mine(c)) {
        if (h === without) continue;
        if (clash(h.k, g.k) || !(rules.double_shift === 'yes' || (rules.double_shift === 'same' && h.p.ref === g.p.ref)) || !c.pref.includes(g.p.ref)) return false;
      }
      return true;
    };
    const take = (g: Gap, seen: Set<PoolEntry>): boolean => {
      for (const c of g.c) if (!seen.has(c) && fits(c, g, null)) { seen.add(c); held.set(g, c); return true; } // someone free first
      for (const c of g.c) {
        if (seen.has(c)) continue;
        seen.add(c);
        for (const h of mine(c)) {
          if (!fits(c, g, h)) continue;
          held.delete(h); held.set(g, c);
          if (take(h, seen)) return true;
          held.delete(g); held.set(h, c);
        }
      }
      return false;
    };
    for (const g of gaps) take(g, new Set());
    // then let people swap when that puts more of them at branches they prefer (nothing is left open by it)
    const keyOf = (c: PoolEntry, g: Gap) => (g.c.includes(c) ? free(c, i, g.p.ref, g.k) : null);
    for (let guard = 0, changed = true; changed && guard < 300; guard++) {
      changed = false;
      const list = [...held.entries()];
      outer: for (const [g1, c1] of list) {
        for (const c of g1.c) { // a better person who is still free today
          if (c === c1) break;
          if (!mine(c).length && fits(c, g1, null)) { held.set(g1, c); changed = true; break outer; }
        }
        for (const [g2, c2] of list) {
          if (g1 === g2 || c1 === c2) continue;
          const k12 = keyOf(c1, g2), k21 = keyOf(c2, g1);
          if (!k12 || !k21) continue;
          const k11 = keyOf(c1, g1), k22 = keyOf(c2, g2);
          if (!k11 || !k22) continue;
          const now = [k11[0] + k22[0], k11[1] + k22[1]] as const, sw = [k12[0] + k21[0], k12[1] + k21[1]] as const;
          if (!(sw[0] < now[0] || (sw[0] === now[0] && sw[1] < now[1]))) continue;
          held.set(g1, c2); held.set(g2, c1);
          if (fits(c2, g1, g1) && fits(c1, g2, g2)) { changed = true; break outer; }
          held.set(g1, c1); held.set(g2, c2);
        }
      }
    }
    for (const g of gaps) {
      const bestC = held.get(g) ?? null, whose = offOf(i, g.p.ref, g.k);
      if (bestC === null) { rep.open.push({ day: days[i]!, place: g.p.ref, shift: g.k, whose }); continue; }
      const tm = timesFor(g.p.ref, g.k);
      const note = (whose !== null ? ctx.say.covers(whose) : ctx.say.open) + (bestC.kitchen && kwNeedSS && g.k === 'evening' ? ` ${ctx.say.needsSupport}` : '');
      put('cashier', bestC.sid, i, { kind: g.k, place: g.p.ref, from: tm?.[0] ?? null, to: tm?.[1] ?? null, note: note.slice(0, 300) });
      bestC.covers += 1;
    }
  }
  // reliefs with nothing to cover that day stand by
  for (const c of pool) {
    if (!c.standby) continue;
    for (let i = 0; i < N; i++) {
      if (!gone(c.sid, i) && c.off !== wdOf(days[i]!) && !c.cannot.has(wdOf(days[i]!)) && !on('cashier', c.sid, i).length) {
        if (!cells.has(`cashier|${c.sid}`)) cells.set(`cashier|${c.sid}`, new Map());
        cells.get(`cashier|${c.sid}`)!.set(i, [{ kind: 'standby', place: null, from: null, to: null, note: null }]);
      }
    }
  }
  const num = (sid: string) => staff.get(sid)!.employee_number;
  for (const c of pool.slice().sort((a, b) => num(a.sid).localeCompare(num(b.sid)))) {
    if (!order.cashier.includes(c.sid) && cells.get(`cashier|${c.sid}`)?.size) order.cashier.push(c.sid);
  }
  rep.covers = pool.filter((c) => c.covers).map((c) => ({ ...staff.who(c.sid), covers: c.covers, kitchen: c.kitchen })).sort((a, b) => b.covers - a.covers);

  // 3. support services, night by night: the ranked branches in order, then branches where a kitchen
  //    worker is the cashier; each person only at branches on their own list
  const ranked = places.filter((p) => p.rank !== null).sort((a, b) => a.rank! - b.rank!);
  const ss: NightPerson[] = [];
  const supportIds = new Set([...actives.filter((sid) => F(sid)!.roles.includes('support')),
    ...Bpeople.filter((p) => p.job === 'support' && F(p.person_id) !== undefined && !F(p.person_id)!.roles.length).map((p) => p.person_id)]);
  for (const sid of supportIds) {
    if (staff.goneBy(sid, d0) || pool.some((c) => c.sid === sid) || regular.has(sid)) continue;
    const f = F(sid)!;
    if (awayAll(f)) { rep.dropped.push({ ...staff.who(sid), why: f.scheduling as 'office' | 'leave', on: null }); continue; }
    const e = eff(sid), list = [...e.pref, ...(e.cover ?? []).filter((b) => !e.pref.includes(b))];
    if (!e.kinds.has('evening')) { rep.not_used.push({ ...staff.who(sid), why: e.kinds.size ? 'not_evenings' : 'no_shifts' }); continue; }
    if (!list.length) { rep.not_used.push({ ...staff.who(sid), why: 'no_branches' }); continue; }
    if (e.off === null && (rules.off_per_week ?? 0) > 0) { rep.not_used.push({ ...staff.who(sid), why: 'no_day_off' }); continue; }
    ss.push({ sid, no: num(sid), list, off: e.off, cannot: e.cannot });
  }
  ss.sort((a, b) => a.no.localeCompare(b.no));
  const kwNight = (i: number) => {
    const out = new Set<string>();
    for (const c of pool) if (c.kitchen) for (const x of on('cashier', c.sid, i)) if ((x.kind === 'evening' || x.kind === 'full') && x.place !== null) out.add(x.place);
    return out;
  };
  for (let i = 0; i < N; i++) {
    const avail = ss.filter((p) => p.off !== wdOf(days[i]!) && !p.cannot.has(wdOf(days[i]!)) && !gone(p.sid, i));
    const kw = kwNeedSS ? [...kwNight(i)].filter((b) => !ranked.some((p) => p.ref === b)).sort((a, b) => placeOf.get(a)!.label.localeCompare(placeOf.get(b)!.label)) : [];
    const need = [...ranked.map((p) => p.ref), ...kw];
    for (const [b, p] of matchNight(avail, need)) {
      const tm = timesFor(b, 'evening');
      put('support', p.sid, i, { kind: 'evening', place: b, from: tm?.[0] ?? null, to: tm?.[1] ?? null, note: null });
    }
  }
  for (const p of ss) if (cells.get(`support|${p.sid}`)?.size) order.support.push(p.sid);

  // 4. on the chosen days, reliefs who are only standing by work as support services at the
  //    highest-ranked branches that have none that night
  let asSupport = 0;
  for (let i = 0; i < N; i++) {
    if (!standbyDays.has(wdOf(days[i]!))) continue;
    const have = new Set<string>();
    for (const [key, m] of cells) if (key.startsWith('support|')) for (const x of m.get(i) ?? []) if (x.place !== null) have.add(x.place);
    const missing = ranked.filter((p) => !have.has(p.ref));
    for (const c of pool.filter((x) => x.standby && x.kinds.has('evening'))) {
      const l = on('cashier', c.sid, i);
      if (!missing.length || l.length !== 1 || l[0]!.kind !== 'standby') continue;
      const p = missing.shift()!, tm = timesFor(p.ref, 'as_support');
      cells.get(`cashier|${c.sid}`)!.set(i, [{ kind: 'as_support', place: p.ref, from: tm?.[0] ?? null, to: tm?.[1] ?? null, note: null }]);
      asSupport += 1;
    }
  }
  rep.as_support = asSupport;

  // 5. the rules checked against the draft (only pointed at; nothing is changed)
  const k = rules.off_per_week, maxRun = rules.max_days_in_row;
  for (const [key, m] of cells) {
    const [job, sid] = key.split('|') as [StaffScheduleJob, string];
    const c = pool.find((x) => x.sid === sid);
    if (c?.kitchen) continue;
    if (k !== null) {
      for (let w = 0; w * 7 + 6 < N; w++) {
        let offs = 0;
        for (let j = w * 7; j < w * 7 + 7; j++) if (!(m.get(j) ?? []).length && !(job === 'cashier' && on('support', sid, j).length)) offs += 1;
        if (offs < k) { rep.few_offs.push({ ...staff.who(sid), week: w + 1 }); break; }
      }
    }
    if (maxRun) {
      let run = 0, top = 0;
      for (let j = 0; j < N; j++) { if ((m.get(j) ?? []).some((x) => x.kind !== 'standby')) { run += 1; top = Math.max(top, run); } else run = 0; }
      if (top > maxRun) rep.long_runs.push({ ...staff.who(sid), days: top });
    }
  }
  rep.fallback = [...fallback.values()];
  for (const sid of new Set([...order.cashier, ...order.support])) { const n = F(sid)!.note; if (n) rep.notes.push({ ...staff.who(sid), note: n }); }

  const people: { job: StaffScheduleJob; person_id: string; hours: number | null; label: null }[] = [];
  for (const job of ['cashier', 'support'] as const) for (const sid of order[job]) people.push({ job, person_id: sid, hours: hoursOf(F(sid)), label: null });
  return {
    places: places.map((p) => ({ place: p.ref, two_shifts: p.two })),
    support: ranked.map((p) => p.ref),
    people,
    cells,
    order: people.map((p) => `${p.job}|${p.person_id}`),
  };
}

interface NightPerson { sid: string; no: string; list: string[]; off: Wd | null; cannot: Set<Wd> }

/**
 * One night of support services: fill the branches in order without ever taking away the last
 * person a branch higher up needs; then let each person go as high on their own list as possible.
 */
export function matchNight<P extends { no: string; list: readonly string[] }>(avail: readonly P[], need: readonly string[]): Map<string, P> {
  const assign = new Map<string, P>();
  const holder = (p: P): string | null => { for (const [b, q] of assign) if (q === p) return b; return null; };
  const cands = (b: string, not?: P) => avail.filter((p) => p !== not && p.list.includes(b))
    .sort((x, y) => x.list.indexOf(b) - y.list.indexOf(b) || x.no.localeCompare(y.no));
  const refill = (b: string, seen: Set<P>): boolean => { // someone else takes branch b so its person can move
    for (const p of cands(b, assign.get(b))) {
      if (seen.has(p)) continue;
      seen.add(p);
      const h = holder(p);
      if (h === null || refill(h, seen)) { assign.set(b, p); return true; }
    }
    return false;
  };
  const place = (b: string, seen: Set<P>): boolean => {
    for (const p of cands(b)) {
      if (seen.has(p)) continue;
      seen.add(p);
      const h = holder(p);
      if (h === null || refill(h, seen)) { assign.set(b, p); return true; }
    }
    return false;
  };
  for (const b of need) if (!assign.has(b)) place(b, new Set());
  for (let guard = 0, changed = true; changed && guard < 500; guard++) {
    changed = false;
    outer: for (const b1 of [...assign.keys()]) {
      for (const b2 of [...assign.keys()]) {
        if (b1 === b2) continue;
        const p1 = assign.get(b1)!, p2 = assign.get(b2)!, l1 = p1.list, l2 = p2.list;
        if (!l1.includes(b2) || !l2.includes(b1)) continue;
        if (l1.indexOf(b2) + l2.indexOf(b1) < l1.indexOf(b1) + l2.indexOf(b2)) { assign.set(b1, p2); assign.set(b2, p1); changed = true; break outer; }
      }
    }
  }
  for (let round = 0; round < 3; round++) {
    const used = new Set(assign.values());
    for (const p of avail.filter((x) => !used.has(x))) {
      for (const b of p.list) {
        const q = assign.get(b);
        if (!q) continue;
        const rank = (x: string) => (need.includes(x) ? 0 : 1);
        const alt = q.list.filter((x) => !assign.has(x))
          .sort((x, y) => rank(x) - rank(y) || (need.includes(x) ? need.indexOf(x) - need.indexOf(y) : 0) || q.list.indexOf(x) - q.list.indexOf(y));
        if (alt.length) { assign.set(alt[0]!, q); assign.set(b, p); used.add(p); break; }
      }
    }
  }
  const used = new Set(assign.values());
  for (const p of avail) {
    if (used.has(p)) continue;
    const b = p.list.find((x) => !assign.has(x));
    if (b !== undefined) { assign.set(b, p); used.add(p); }
  }
  return assign;
}

// ───────────────────────── build ─────────────────────────

function emptyReport(kind: 'branch' | 'call_centre', base: StaffSchedule | null): BuildReport {
  return {
    kind, base: base !== null ? { schedule_id: base.schedule_id, name: base.name, version: base.version, start_on: base.start_on, end_on: base.end_on } : null,
    overlaps_base: false, dropped: [], moved: [], added: [], not_placed: [], not_used: [], cannot: [], closed: [], closed_shifts: [], fallback: [],
    notes: [], covers: [], open: [], few_offs: [], long_runs: [], rule_gaps: [], notes_cc: [], cc_fixed_blocked: [], places: null, as_support: 0, cc: null,
  };
}

/** Build a draft. Nothing is saved: the result is shown, and saved only when the administrator says so. */
export function buildSchedule(ctx: BuildContext, ch: BuildChoices): BuildResult {
  const report = emptyReport(ch.kind, ch.base);
  const errors: BuildError[] = [];
  const okStart = /^\d{4}-\d{2}-\d{2}$/.test(ch.start) && !Number.isNaN(Date.parse(`${ch.start}T00:00:00Z`)) && addDays(ch.start, 0) === ch.start;
  const okWeeks = Number.isInteger(ch.weeks) && ch.weeks >= 1 && ch.weeks <= MAX_WEEKS;
  if (!okStart) errors.push({ code: 'bad_start' });
  if (!okWeeks) errors.push({ code: 'bad_weeks' });
  if (!okStart || !okWeeks) return { ready: false, errors, start: ch.start, end: ch.start, plan: null, report, summary: null };
  const days = Array.from({ length: ch.weeks * 7 }, (_, i) => addDays(ch.start, i));
  const end = days[days.length - 1]!;
  if (ch.base !== null && ch.base.end_on >= ch.start) report.overlaps_base = true;
  const built = ch.kind === 'call_centre' ? buildCallCenter(ctx, ch, days, errors, report) : buildBranch(ctx, ch, days, errors, report);
  if (built === null || errors.length) return { ready: false, errors, start: ch.start, end, plan: null, report, summary: null };
  const planDays: { job: StaffScheduleJob; person_id: string; day: string; shifts: StaffShift[] }[] = [];
  const byKind: Partial<Record<StaffShiftKind, number>> = {};
  let shifts = 0;
  for (const key of built.order) {
    const [job, pid] = key.split('|') as [StaffScheduleJob, string];
    for (const [i, l] of [...(built.cells.get(key) ?? new Map<number, Shift[]>()).entries()].sort((a, b) => a[0] - b[0])) {
      if (!l.length) continue;
      planDays.push({ job, person_id: pid, day: days[i]!, shifts: l.map((x) => ({ kind: x.kind, place: x.place, from: x.from, to: x.to, note: x.note })) });
      for (const x of l) { byKind[x.kind] = (byKind[x.kind] ?? 0) + 1; shifts += 1; }
    }
  }
  const name = ch.name.trim().slice(0, MAX_NAME);
  const plan: StaffSchedulePlan = {
    name, kind: ch.kind, file_name: null, source_updated: null, version: 1, start_on: ch.start, end_on: end,
    places: built.places, support: built.support, people: built.people, days: planDays, changes: [],
  };
  const count = (j: StaffScheduleJob) => built.people.filter((p) => p.job === j).length;
  const summary: BuildSummary = { people: { cashier: count('cashier'), support: count('support'), agent: count('agent') }, shifts, by_kind: byKind, places: built.places.length };
  return { ready: name.length > 0, errors, start: ch.start, end, plan, report, summary };
}

/** What is kept with the draft: the choices it was built from, its summary and its report. */
export function buildRecord(ch: BuildChoices, r: BuildResult, madeAt: string): BuildRecord {
  return {
    made_at: madeAt, base: r.report.base, weeks: ch.weeks,
    options: ch.kind === 'call_centre' ? { day_need: ch.day_need, agents: ch.agents.map((a) => ({ person_id: a.person_id, min_day: a.min_day })) } : { standby_days: [...ch.standby_days] },
    summary: r.summary!, report: r.report,
  };
}

/** The draft as a schedule, so "what deserves a look" reads it as it reads any schedule. */
export function planAsSchedule(plan: StaffSchedulePlan, ctx: BuildContext): StaffSchedule {
  const staff = new Staff(ctx);
  const known = new Map(ctx.places.map((p) => [p.place_ref, p]));
  return {
    schedule_id: '', name: plan.name, kind: plan.kind, start_on: plan.start_on, end_on: plan.end_on, version: 1, status: 'active', draft: true,
    source_file: null, source_updated: null, support: plan.support, hide_off: [], created_at: '', as_of_decision_id: '',
    places: plan.places.map((p) => ({ place_ref: p.place, two_shifts: p.two_shifts, label_en: known.get(p.place)?.label_en ?? p.place,
      label_ar: known.get(p.place)?.label_ar ?? p.place, is_facility: p.place.startsWith('f:') })),
    people: plan.people.map((p) => {
      const f = staff.get(p.person_id);
      return { job: p.job, person_id: p.person_id, employee_number: f?.employee_number ?? '', full_name_en: f?.full_name_en ?? '', full_name_ar: f?.full_name_ar ?? '',
        status: f?.status ?? 'active', last_day: staff.lastDay(p.person_id), hours: p.hours === null ? null : String(p.hours), label: p.label, roles: f?.roles ?? [] };
    }),
    days: plan.days,
  };
}

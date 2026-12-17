// The schedule builder: his schedbuild.js read into 0322's facts and 0324's plan, and the draft it saves (0325, ADR-0326).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SchedulingPerson, SchedulingPlace, SchedulingRules, StaffSchedule } from '../src/api.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import {
  addDays, agentCandidates, buildRecord, buildSchedule, dayNeed, defaultBase, distribute, matchNight, planAsSchedule, rng, seedOf,
  startFrom, type BuildChoices, type BuildContext,
} from '../src/schedule-builder.ts';
import { lookAt, weekday } from '../src/schedules.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502500_staff_schedule_builder.sql');
const SCREEN = read('apps/console/src/screens/ScheduleBuilder.tsx');
const VIEW = read('apps/console/src/screens/Schedules.tsx');
const LOGIC = read('apps/console/src/schedule-builder.ts');

const person = (over: Partial<SchedulingPerson> = {}): SchedulingPerson => ({
  person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', status: 'active', home_ref: null,
  job_title: null, scheduling: 'scheduled', status_note: null, roles: [], shifts: [], daily_hours: null, day_off: null, cannot_days: [],
  relief: null, preferred: [], covers: [], note: null, checked: false, checked_at: null, as_of_decision_id: null, ...over,
} as SchedulingPerson);
const place = (over: Partial<SchedulingPlace> = {}): SchedulingPlace => ({
  place_ref: 'f:a', facility_code: 'B01', label_en: 'Olaya', label_ar: 'العليا', is_facility: true, facility_type: 'branch',
  active_staff: 3, shift_pattern: null, day_start: null, day_end: null, eve_start: null, eve_end: null, hours: {}, needs: {}, busy: {},
  support_rank: null, note: null, as_of_decision_id: null, ...over,
});
const RULES: SchedulingRules = {
  off_per_week: 1, no_off_days: [], min_rest_hours: null, max_days_in_row: null, day_before_off: null, fair_day: null,
  double_shift: 'no', kitchen_as_cashier: 'no', day_start: null, day_end: null, eve_start: '16:00', eve_end: '23:59', full_start: null,
  full_end: null, cover_order: null, ramadan: null, other: null, as_of_decision_id: null,
};
const ctxOf = (people: SchedulingPerson[], places: SchedulingPlace[], rules: Partial<SchedulingRules> = {}, last: Record<string, string> = {}): BuildContext => ({
  people, places, rules: { ...RULES, ...rules }, lastDays: new Map(people.map((p) => [p.person_id, last[p.person_id] ?? null])),
  say: { covers: (no) => `covers ${no}'s day off`, open: 'covers an open shift', needsSupport: '(needs support)' },
});
const choices = (over: Partial<BuildChoices> = {}): BuildChoices => ({
  kind: 'branch', name: 'Next', base: null, start: '2027-01-02', weeks: 2, agents: [], day_need: null, standby_days: [], ...over,
});
const schedule = (over: Partial<StaffSchedule> = {}): StaffSchedule => ({
  schedule_id: 's0', name: 'Last', kind: 'branch', start_on: '2026-12-19', end_on: '2027-01-01', version: 3, status: 'active', draft: false,
  source_file: null, source_updated: null, support: [], hide_off: [], created_at: '', as_of_decision_id: 'd0', places: [], people: [], days: [],
  ...over,
});

test('distribute shares by largest remainder, and the generator is fixed by its seed', () => {
  assert.deepEqual([...distribute(5, [[0, 1], [1, 1], [2, 2]]).entries()], [[0, 1], [1, 1], [2, 3]]);
  assert.equal([...distribute(7, [[3, 2], [4, 3], [5, 5]]).values()].reduce((a, b) => a + b, 0), 7);
  assert.equal(distribute(3, []).size, 0);
  const a = rng(seedOf('x')), b = rng(seedOf('x'));
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.notEqual(seedOf('x'), seedOf('y'));
});

test('one night of support services fills the branches in rank order and never strands a higher one', () => {
  const p1 = { no: '1', list: ['A', 'B'] }, p2 = { no: '2', list: ['A'] };
  const m = matchNight([p1, p2], ['A', 'B']);
  assert.equal(m.get('A'), p2, 'the only person for A keeps A');
  assert.equal(m.get('B'), p1, 'and the other moves to B');
  assert.equal(matchNight([{ no: '1', list: ['C'] }], ['A']).get('C')?.no, '1', 'someone left over goes to a branch on their list');
});

test('the build form starts from the latest schedule in use, the day after it, for its whole weeks', () => {
  const rows = [
    { schedule_id: 'a', kind: 'branch', status: 'active', draft: false, end_on: '2026-12-01' },
    { schedule_id: 'b', kind: 'branch', status: 'active', draft: false, end_on: '2027-01-01' },
    { schedule_id: 'c', kind: 'branch', status: 'active', draft: true, end_on: '2027-02-01' },
    { schedule_id: 'd', kind: 'branch', status: 'put_away', draft: false, end_on: '2027-03-01' },
  ];
  assert.equal(defaultBase(rows, 'branch')?.schedule_id, 'b');
  assert.equal(defaultBase(rows, 'call_centre'), null);
  assert.deepEqual(startFrom(schedule()), { start: '2027-01-02', weeks: 2 });
  assert.deepEqual(startFrom(null), { start: null, weeks: 4 });
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
});

test('a call centre draft gives every agent the rules\' days off, never on a blocked day, and the day shift its number', () => {
  const agents = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id, i) => person({ person_id: id, employee_number: `20${i}`, roles: ['agent'] }));
  const ctx = ctxOf(agents, [], { off_per_week: 2, no_off_days: ['fri'] });
  const ch = choices({ kind: 'call_centre', agents: agents.map((a) => ({ person_id: a.person_id, min_day: null })), day_need: 2 });
  const r = buildSchedule(ctx, ch);
  assert.deepEqual(r.errors, []);
  assert.ok(r.ready && r.plan !== null);
  assert.equal(r.plan.days.length, 5 * 10, 'five working days a week each, for two weeks');
  for (const d of r.plan.days) {
    assert.equal(d.job, 'agent');
    assert.equal(d.shifts.length, 1);
    assert.equal(d.shifts[0]!.place, null);
  }
  const fridays = r.plan.days.filter((d) => weekday(d.day) === 5);
  assert.equal(fridays.length, 10, 'every agent works both Fridays');
  const all = r.plan.days;
  for (const day of new Set(all.map((d) => d.day))) {
    const on: typeof all = all.filter((d) => d.day === day);
    assert.equal(on.filter((d) => d.shifts[0]!.kind === 'day').length, Math.min(2, on.length), `${day}: the day shift's number`);
  }
  assert.deepEqual(buildSchedule(ctx, ch).plan, r.plan, 'the same choices give the same draft');
  assert.equal(r.report.cc?.agents.length, 5);
  assert.ok(r.report.notes_cc.includes('busy_not_recorded'));
});

test('a call centre draft says what is missing, and builds nothing until it is there', () => {
  const ctx = ctxOf([person({ roles: ['agent'] })], [], { off_per_week: null });
  const r = buildSchedule(ctx, choices({ kind: 'call_centre', day_need: null }));
  assert.equal(r.ready, false);
  assert.equal(r.plan, null);
  assert.deepEqual(r.errors.map((e) => e.code).sort(), ['no_agents', 'no_day_need', 'no_off_per_week']);
  const over = buildSchedule(ctxOf([person({ roles: ['agent'] })], []), choices({ kind: 'call_centre', agents: [{ person_id: 'p1', min_day: null }], day_need: 3 }));
  assert.deepEqual(over.errors.map((e) => e.code), ['need_over_agents']);
  assert.deepEqual(buildSchedule(ctxOf([], []), choices({ weeks: 9 })).errors.map((e) => e.code), ['bad_weeks']);
});

test('agents offered are the last schedule\'s, then those recorded; whoever had fewer day shifts gets one more', () => {
  const people = [person({ person_id: 'a1', employee_number: '1', roles: ['agent'] }), person({ person_id: 'a2', employee_number: '2', roles: ['agent'] }),
    person({ person_id: 'a3', employee_number: '3', roles: ['agent'] })];
  const base = schedule({ kind: 'call_centre', start_on: '2026-12-26', end_on: '2027-01-01',
    people: ['a1', 'a2'].map((id, i) => ({ job: 'agent' as const, person_id: id, employee_number: String(i + 1), full_name_en: '', full_name_ar: '', status: 'active' as const, last_day: null, hours: null, label: null, roles: ['agent'] })),
    days: [
      { job: 'agent', person_id: 'a1', day: '2026-12-26', shifts: [{ kind: 'day', place: null, from: null, to: null, note: null }] },
      { job: 'agent', person_id: 'a1', day: '2026-12-27', shifts: [{ kind: 'day', place: null, from: null, to: null, note: null }] },
      { job: 'agent', person_id: 'a2', day: '2026-12-26', shifts: [{ kind: 'evening', place: null, from: null, to: null, note: null }] },
    ] });
  const c = agentCandidates(ctxOf(people, []), base, '2027-01-02');
  assert.deepEqual(c.map((x) => [x.person_id, x.in_base, x.ticked, x.min_day]), [['a1', true, true, null], ['a2', true, true, 1], ['a3', false, false, null]]);
  assert.deepEqual(dayNeed(ctxOf(people, []), base, ['a1']), { need: 1, from: 'last' });
});

test('a branch draft keeps the regular cashier\'s own shifts, and a relief covers their day off with a note saying whose', () => {
  const A = place({ place_ref: 'f:a', shift_pattern: 'evening', support_rank: null });
  const reg = person({ person_id: 'r', employee_number: '100', roles: ['cashier'], day_off: 'mon', preferred: ['f:a'] });
  const rel = person({ person_id: 'x', employee_number: '200', roles: ['cashier'], relief: 'yes', shifts: ['evening'], day_off: 'fri', preferred: ['f:a'] });
  const base = schedule({
    places: [{ place_ref: 'f:a', two_shifts: false, label_en: 'Olaya', label_ar: 'العليا', is_facility: true }],
    people: [{ job: 'cashier', person_id: 'r', employee_number: '100', full_name_en: '', full_name_ar: '', status: 'active', last_day: null, hours: null, label: null, roles: ['cashier'] }],
    days: [...Array(14).keys()].map((i) => addDays('2026-12-19', i)).filter((d) => weekday(d) !== 1)
      .map((d) => ({ job: 'cashier' as const, person_id: 'r', day: d, shifts: [{ kind: 'evening' as const, place: 'f:a', from: '16:00', to: '23:59', note: null }] })),
  });
  const ctx = ctxOf([reg, rel], [A]);
  const r = buildSchedule(ctx, choices({ base }));
  assert.deepEqual(r.errors, []);
  assert.ok(r.plan !== null);
  const mondays = r.plan.days.filter((d) => weekday(d.day) === 1);
  assert.ok(mondays.every((d) => d.person_id === 'x' && d.shifts[0]!.note === "covers 100's day off" && d.shifts[0]!.place === 'f:a'));
  assert.equal(r.plan.days.filter((d) => d.person_id === 'r').length, 12, 'the regular works every day but Monday');
  const standby = r.plan.days.filter((d) => d.person_id === 'x' && d.shifts[0]!.kind === 'standby');
  assert.ok(standby.every((d) => weekday(d.day) !== 5 && weekday(d.day) !== 1), 'the relief stands by on the days nobody needs covering, never on their day off');
  assert.deepEqual(r.plan.places, [{ place: 'f:a', two_shifts: false }]);
  assert.deepEqual(r.report.covers.map((c) => [c.employee_number, c.covers]), [['200', 2]]);
  assert.equal(lookAt(planAsSchedule(r.plan, ctx)).gaps.length, 0, 'nothing is left open');
});

test('a branch with nobody to cover is left open and listed, never guessed at', () => {
  const A = place({ place_ref: 'f:a', shift_pattern: 'two' });
  const r = buildSchedule(ctxOf([], [A]), choices());
  assert.ok(r.plan !== null);
  assert.equal(r.report.open.length, 28, 'a day and an evening every day for two weeks');
  assert.ok(r.report.rule_gaps.length === 0);
  assert.deepEqual(buildSchedule(ctxOf([], []), choices()).errors.map((e) => e.code), ['no_places']);
});

test('support services follow the ranks, and a closed branch of the last schedule is left out and said', () => {
  const A = place({ place_ref: 'f:a', label_en: 'A', support_rank: 1, shift_pattern: 'evening' });
  const s = person({ person_id: 's', employee_number: '300', roles: ['support'], shifts: ['evening'], day_off: 'sat', preferred: ['f:a'] });
  const base = schedule({ places: [{ place_ref: 'f:gone', two_shifts: false, label_en: 'Gone', label_ar: 'مغلق', is_facility: true }] });
  const r = buildSchedule(ctxOf([s], [A]), choices({ base }));
  assert.ok(r.plan !== null);
  assert.deepEqual(r.plan.support, ['f:a']);
  assert.equal(r.plan.days.filter((d) => d.job === 'support').length, 12);
  assert.deepEqual(r.report.closed, ['Gone']);
});

test('the draft is 0324\'s plan, version 1, with no file, and its record holds the choices and the report', () => {
  const r = buildSchedule(ctxOf([], [place({ shift_pattern: 'evening' })]), choices());
  const fields = /erp\.sched_stated\(p_plan, array\[([^\]]+)\]/.exec(MIGRATION)![1]!
    .split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual(Object.keys(r.plan!).sort(), [...fields].sort());
  assert.equal(r.plan!.version, 1);
  assert.equal(r.plan!.file_name, null);
  const rec = buildRecord(choices(), r, '2027-01-01T00:00:00.000Z');
  assert.deepEqual(rec.options, { standby_days: [] });
  assert.ok(JSON.stringify(rec).length < 512 * 1024, '0325 keeps a record of at most 512 KiB');
  assert.match(MIGRATION, /512 \* 1024|524288/);
});

test('the builder runs in the browser and saves only when asked; a draft is started by its own form', () => {
  assert.doesNotMatch(LOGIC, /\bapi\.\w+\(|fetch\(|Date\.now|new Date\(\)/, 'the builder is pure: nothing read or sent, no clock');
  assert.match(SCREEN, /api\.buildStaffSchedule\(body\)/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout\([^,]+, [1-9]\d{3,}/, 'no timer of its own beyond letting "Building…" show');
  assert.match(VIEW, /void w\.run\(\(\) => api\.startStaffSchedule\(scheduleId, body\)\);/);
  assert.match(VIEW, /const changing = sets && s\.status === 'active';/, 'a draft is changed day by day like any schedule');
});

test('every word the builder shows, and its refusals, are in both languages', () => {
  const keys = new Set([...SCREEN.matchAll(/'(sb_[a-z_]+)'/g)].map((m) => m[1]!));
  for (const code of ['no_agents', 'no_day_need', 'need_over_agents', 'no_off_per_week', 'no_off_day_allowed', 'days_off_impossible', 'no_places',
    'bad_weeks', 'bad_start', 'bad_need', 'too_many', 'agent_twice', 'agent_left', 'agent_unknown', 'bad_min_day']) keys.add(`sb_err_${code}`);
  for (const k of ['left', 'office', 'leave']) keys.add(`sb_rep_dropped_${k}`);
  for (const k of ['no_shifts', 'not_evenings', 'no_branches', 'no_day_off']) keys.add(`sb_rep_not_used_${k}`);
  for (const k of ['facts', 'last', 'none']) keys.add(`sb_rep_ranks_${k}`);
  for (const k of ['kitchen_as_cashier', 'double_shift']) keys.add(`sb_rep_rule_gap_${k}`);
  for (const k of ['busy_not_recorded', 'same_weekday_as_last_week']) keys.add(`sb_rep_${k}`);
  for (const k of ['home', 'shift', 'day_off']) keys.add(`sb_missing_${k}`);
  for (const k of ['shifts', 'branches', 'day_off']) keys.add(`sb_fb_${k}`);
  for (const k of ['facts', 'last']) keys.add(`sb_day_need_from_${k}`);
  keys.add('sb_rep_note');
  for (const k of ['ss_tab_built', 'ss_change_built', 'ss_change_started', 'ss_start_do', 'ss_draft_notice', 'ss_draft_notice_built']) keys.add(k);
  for (const k of keys) {
    assert.notEqual(t('en', k as Key), k, `${k} in English`);
    assert.notEqual(t('ar', k as Key), k, `${k} in Arabic`);
    if (k !== 'sb_rep_note') assert.notEqual(t('ar', k as Key), t('en', k as Key), `${k} translated`);
  }
  for (const lang of ['en', 'ar'] as const) {
    const m = failureMessage(lang, { ok: false, field: null, http: 422, status: 'refused', constraint: 'staff_schedule_in_use', message: 'x', detail: null });
    assert.equal(m.text, t(lang, 'rule_ss_in_use'));
  }
});

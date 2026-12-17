// Staff schedules: his plan file read into 0324's plan, the views, the print and what deserves a look (0324, ADR-0325).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SchedulingPerson, SchedulingPlace, StaffSchedule } from '../src/api.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';
import {
  dayShifts, daysOf, KINDS_OF, lookAt, MAX_DAY_SHIFTS, MAX_DAYS, MAX_NOTE, MAX_REASON, placeKey, readPlan, scheduleHolds,
  placesOf, schedulePrint, suggestAgent, usualTimes, weeksOf, workplaceRef,
} from '../src/schedules.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502400_staff_schedules.sql');
const SCREEN = read('apps/console/src/screens/Schedules.tsx');
const LOGIC = read('apps/console/src/schedules.ts');

const person = (over: Partial<SchedulingPerson> = {}): SchedulingPerson => ({
  person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', status: 'active', home_ref: null,
  job_title: null, scheduling: null, status_note: null, roles: [], shifts: [], daily_hours: null, day_off: null, cannot_days: [],
  relief: null, preferred: [], covers: [], note: null, checked: false, checked_at: null, as_of_decision_id: null, ...over,
} as SchedulingPerson);
const place = (over: Partial<SchedulingPlace> = {}): SchedulingPlace => ({
  place_ref: 'f:f1', facility_code: 'B01', label_en: 'Olaya', label_ar: 'العليا', is_facility: true, facility_type: 'branch',
  active_staff: 3, shift_pattern: null, day_start: null, day_end: null, eve_start: null, eve_end: null, hours: {}, needs: {}, busy: {},
  support_rank: null, note: null, as_of_decision_id: null, ...over,
});
const PEOPLE = [person(), person({ person_id: 'p2', employee_number: '1002', full_name_en: 'Omar Saleh', full_name_ar: 'عمر صالح' })];
const PLACES = [place(), place({ place_ref: 'f:f2', facility_code: 'B02', label_en: 'Malqa', label_ar: 'الملقا' })];
const none = { places: {}, agents: {} };

const branchFile = (over: Record<string, unknown> = {}) => JSON.stringify({
  days: ['2027-01-02', '2027-01-03'],
  branches: [{ name: 'Olaya', two: true }, { name: 'Malqa', two: false }],
  jobs: {
    cashier: {
      people: [{ no: '1001', hours: 9, branch: 'Olaya' }],
      cells: { 1001: { '2027-01-02': [['D', 'Olaya', '08:00-16:00', ''], ['N', 'Malqa', '', 'late']], '2027-01-03': [['SB', '', '', '']] } },
    },
    supportservices: { people: [{ no: '1002' }], cells: { 1002: { '2027-01-02': [['N', 'olaya!', '', '']] } }, needed: ['Malqa', 'Olaya'] },
  },
  changes: [{ v: 3, when: '1 Jan', text: 'Swapped two days', cells: 2 }],
  updated: '1 Jan 2027',
  ...over,
});

test('the words, bounds and kinds are 0324\'s, read from the migration', () => {
  assert.match(MIGRATION, /when 'cashier' then array\['day', 'evening', 'full', 'standby', 'as_support'\]/);
  assert.deepEqual([...KINDS_OF.cashier], ['day', 'evening', 'full', 'standby', 'as_support']);
  assert.match(MIGRATION, /when 'support' then array\['day', 'evening', 'full'\]/);
  assert.deepEqual([...KINDS_OF.support], ['day', 'evening', 'full']);
  assert.match(MIGRATION, /when 'agent' then array\['day', 'evening'\]/);
  assert.deepEqual([...KINDS_OF.agent], ['day', 'evening']);
  assert.match(MIGRATION, new RegExp(`end_on - start_on < ${MAX_DAYS}`));
  assert.match(MIGRATION, new RegExp(`erp\\.staff_schedule_segments\\(p_shifts, p_job, 0, ${MAX_DAY_SHIFTS}, c\\)`));
  assert.match(MIGRATION, new RegExp(`erp\\.sched_text\\(e, 'note', ${MAX_NOTE}, p_constraint\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(v_reason\\) > ${MAX_REASON}`));
});

test('a branch plan file is read as it is: people by number, places by name, his letters as 0324\'s kinds', () => {
  const r = readPlan(branchFile(), 'plan.json', '', PEOPLE, PLACES, none, { branch: 'B', call_centre: 'C' });
  assert.deepEqual(r.problems, []);
  assert.equal(r.kind, 'branch');
  const plan = r.plan!;
  assert.equal(plan.name, 'B', 'an empty name is its kind\'s');
  assert.deepEqual([plan.start_on, plan.end_on, plan.version, plan.source_updated, plan.file_name], ['2027-01-02', '2027-01-03', 3, '1 Jan 2027', 'plan.json']);
  assert.deepEqual(plan.places, [{ place: 'f:f1', two_shifts: true }, { place: 'f:f2', two_shifts: false }]);
  assert.deepEqual(plan.support, ['f:f2', 'f:f1'], 'the support order is the file\'s');
  assert.deepEqual(plan.people, [
    { job: 'cashier', person_id: 'p1', hours: 9, label: 'Olaya' },
    { job: 'support', person_id: 'p2', hours: null, label: null },
  ]);
  assert.deepEqual(plan.days, [
    { job: 'cashier', person_id: 'p1', day: '2027-01-02', shifts: [
      { kind: 'day', place: 'f:f1', from: '08:00', to: '16:00', note: null },
      { kind: 'evening', place: 'f:f2', from: null, to: null, note: 'late' },
    ] },
    { job: 'cashier', person_id: 'p1', day: '2027-01-03', shifts: [{ kind: 'standby', place: null, from: null, to: null, note: null }] },
    { job: 'support', person_id: 'p2', day: '2027-01-02', shifts: [{ kind: 'evening', place: 'f:f1', from: null, to: null, note: null }] },
  ], 'a name matches by its letters and digits alone, as his key() does');
  assert.deepEqual(plan.changes, [{ version: 3, when: '1 Jan', text: 'Swapped two days', cells: 2 }]);
  assert.deepEqual(r.summary.byKind, { day: 1, evening: 2, standby: 1 });
});

test('nothing is filled in: every problem is named and no plan is built', () => {
  const codes = (text: string) => readPlan(text, 'f', '', PEOPLE, PLACES, none).problems.map((p) => p.code);
  assert.deepEqual(codes('{'), ['not_json']);
  assert.deepEqual(codes('{"x":1}'), ['not_schedule']);
  assert.deepEqual(codes(branchFile({ days: ['2027-01-02', '2027-01-04'] })).slice(0, 1), ['days_apart']);
  assert.deepEqual(codes(branchFile({ days: ['2027-02-30'] })).slice(0, 1), ['not_a_day']);
  const many = daysOf('2027-01-01', '2027-06-01');
  assert.deepEqual(codes(branchFile({ days: many })).slice(0, 1), ['too_many_days']);
  const bad = JSON.parse(branchFile());
  bad.jobs.cashier.people.push({ no: '9999' }, { no: '1001' });
  bad.jobs.cashier.cells['1001']['2027-01-03'] = [['X', 'Olaya', '', ''], ['D', 'Olaya', '8-16', ''], ['D', '', '', '']];
  bad.jobs.cashier.cells['1001']['2027-02-01'] = [['D', 'Olaya', '', '']];
  bad.jobs.cleaner = { people: [] };
  const r = readPlan(JSON.stringify(bad), 'f', '', PEOPLE, PLACES, none);
  assert.deepEqual(r.problems.map((p) => p.code).sort(),
    ['day_outside', 'job_unknown', 'kind_unknown', 'no_place', 'person_twice', 'person_unknown', 'time_unclear']);
  assert.equal(r.plan, null);
  // A support shift is a day, an evening or a full day only.
  const sp = JSON.parse(branchFile());
  sp.jobs.supportservices.cells['1002']['2027-01-03'] = [['SB', '', '', '']];
  assert.deepEqual(readPlan(JSON.stringify(sp), 'f', '', PEOPLE, PLACES, none).problems.map((p) => p.code), ['kind_unknown']);
});

test('a place not known is the administrator\'s to name: a facility, or a workplace of its own', () => {
  const file = branchFile({ branches: [{ name: 'Olaya', two: true }, { name: 'Malqa', two: false }, { name: 'Head Office' }] });
  const r = readPlan(file, 'f', '', PEOPLE, PLACES, none);
  assert.deepEqual(r.unknownPlaces, [{ key: placeKey('Head Office'), name: 'Head Office', rows: 1 }]);
  assert.equal(r.plan, null, 'not ready until it is named');
  const named = readPlan(file, 'f', '', PEOPLE, PLACES, { places: { headoffice: workplaceRef('Head  Office') }, agents: {} });
  assert.deepEqual(named.plan!.places.map((p) => p.place), ['f:f1', 'f:f2', 'w:Head Office']);
  const support = JSON.parse(file);
  support.jobs.supportservices.needed = ['Head Office'];
  const r2 = readPlan(JSON.stringify(support), 'f', '', PEOPLE, PLACES, { places: { headoffice: 'w:Head Office' }, agents: {} });
  assert.deepEqual(r2.problems.map((p) => p.code), ['support_not_branch'], 'only a branch needs support (0324)');
  assert.equal(placeKey('Al-Olaya 2'), 'alolaya2');
});

test('a call centre file waits until the administrator says who every name is', () => {
  const file = JSON.stringify({ days: ['2027-01-02'], agents: ['Sara', 'Omar Saleh'], plan: { Sara: { '2027-01-02': 'D' }, 'Omar Saleh': { '2027-01-02': 'N' } } });
  const r = readPlan(file, 'cc.json', '', PEOPLE, PLACES, none, { branch: 'B', call_centre: 'Calls' });
  assert.equal(r.kind, 'call_centre');
  assert.deepEqual(r.agents, [{ name: 'Sara', personId: null, suggested: 'p1' }, { name: 'Omar Saleh', personId: null, suggested: 'p2' }]);
  assert.equal(r.plan, null, 'a suggestion is never taken by itself');
  const chosen = readPlan(file, 'cc.json', '', PEOPLE, PLACES, { places: {}, agents: { Sara: 'p1', 'Omar Saleh': 'p2' } }, { branch: 'B', call_centre: 'Calls' });
  assert.deepEqual(chosen.plan, {
    name: 'Calls', kind: 'call_centre', file_name: 'cc.json', source_updated: null, version: 1, start_on: '2027-01-02', end_on: '2027-01-02',
    places: [], support: [], changes: [],
    people: [{ job: 'agent', person_id: 'p1', hours: null, label: 'Sara' }, { job: 'agent', person_id: 'p2', hours: null, label: 'Omar Saleh' }],
    days: [
      { job: 'agent', person_id: 'p1', day: '2027-01-02', shifts: [{ kind: 'day', place: null, from: null, to: null, note: null }] },
      { job: 'agent', person_id: 'p2', day: '2027-01-02', shifts: [{ kind: 'evening', place: null, from: null, to: null, note: null }] },
    ],
  });
  const twice = readPlan(file, 'cc.json', '', PEOPLE, PLACES, { places: {}, agents: { Sara: 'p1', 'Omar Saleh': 'p1' } });
  assert.deepEqual(twice.problems.map((p) => p.code), ['agent_chosen_twice']);
  assert.equal(suggestAgent('Ali', [person({ full_name_en: 'Ali One' }), person({ person_id: 'x', full_name_en: 'Ali Two' })]), null, 'two fit: no suggestion');
  assert.equal(suggestAgent('Sara', [person({ status: 'terminated' })]), null, 'only someone working now');
});

const schedule = (over: Partial<StaffSchedule> = {}): StaffSchedule => ({
  schedule_id: 's1', name: 'January', kind: 'branch', start_on: '2027-01-02', end_on: '2027-01-03', version: 4, status: 'active', draft: false,
  source_file: 'plan.json', source_updated: null, support: ['f:f2'], hide_off: [], created_at: '2027-01-01T00:00:00Z', as_of_decision_id: 'd4',
  places: [
    { place_ref: 'f:f1', two_shifts: true, label_en: 'Olaya', label_ar: 'العليا', is_facility: true },
    { place_ref: 'f:f2', two_shifts: false, label_en: 'Malqa', label_ar: 'الملقا', is_facility: true },
  ],
  people: [
    { job: 'cashier', person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', status: 'active',
      last_day: '2027-01-02', hours: '9.0', label: null, roles: ['cashier', 'kitchen'] },
    { job: 'cashier', person_id: 'p2', employee_number: '1002', full_name_en: 'Omar Saleh', full_name_ar: 'عمر صالح', status: 'active',
      last_day: null, hours: null, label: null, roles: [] },
  ],
  days: [
    { job: 'cashier', person_id: 'p1', day: '2027-01-02', shifts: [{ kind: 'full', place: 'f:f1', from: '10:00', to: '22:00', note: null }] },
    { job: 'cashier', person_id: 'p1', day: '2027-01-03', shifts: [{ kind: 'evening', place: 'f:f2', from: '16:00', to: '23:00', note: null }] },
    { job: 'cashier', person_id: 'p2', day: '2027-01-02', shifts: [{ kind: 'evening', place: 'f:f2', from: '16:00', to: '23:00', note: null }] },
  ],
  ...over,
});

test('what deserves a look only points, as his lookAt does', () => {
  const look = lookAt(schedule());
  assert.deepEqual(look.gaps, [
    { day: '2027-01-03', place: 'f:f1', shift: 'evening' },
    { day: '2027-01-03', place: 'f:f1', shift: 'day' },
  ]);
  assert.deepEqual(look.supportOpen, [{ day: '2027-01-02', place: 'f:f2', rank: 1 }, { day: '2027-01-03', place: 'f:f2', rank: 1 }]);
  assert.deepEqual(look.kitchenNights, [
    { day: '2027-01-02', place: 'f:f1', personId: 'p1' }, { day: '2027-01-03', place: 'f:f2', personId: 'p1' },
  ]);
  assert.deepEqual(look.afterLastDay, [{ day: '2027-01-03', personId: 'p1', job: 'cashier' }]);
  assert.equal(look.rolesUnknown, 1);
  assert.deepEqual(lookAt(schedule({ kind: 'call_centre' })).gaps, [], 'a call centre has no places to fill');
  assert.deepEqual(usualTimes(schedule(), 'cashier', 'evening'), { from: '16:00', to: '23:00' });
  assert.equal(usualTimes(schedule(), 'cashier', 'day'), null, 'nothing is assumed where none is used');
});

test('a day shift is no night support, and a place a change named is shown, checked and printed', () => {
  const withSupport = (kind: 'day' | 'evening') => schedule({
    people: [...schedule().people, { job: 'support', person_id: 'p3', employee_number: '1003', full_name_en: 'Ali', full_name_ar: 'علي',
      status: 'active', last_day: null, hours: null, label: null, roles: [] }],
    days: [...schedule().days, { job: 'support', person_id: 'p3', day: '2027-01-03', shifts: [{ kind, place: 'f:f2', from: null, to: null, note: null }] }],
  });
  assert.ok(lookAt(withSupport('day')).kitchenNights.some((k) => k.day === '2027-01-03' && k.place === 'f:f2'),
    'a support day shift leaves a kitchen cashier\'s night unsupported');
  assert.ok(!lookAt(withSupport('evening')).kitchenNights.some((k) => k.day === '2027-01-03' && k.place === 'f:f2'));
  const moved = schedule({
    days: [...schedule().days, { job: 'cashier', person_id: 'p2', day: '2027-01-03', shifts: [{ kind: 'evening', place: 'f:f9', from: null, to: null, note: null }] }],
  });
  const known = [{ place_ref: 'f:f9', facility_code: 'B9', label_en: 'Nakheel', label_ar: 'النخيل', is_facility: true, facility_type: 'branch',
    active_staff: 0, shift_pattern: 'evening' } as unknown as SchedulingPlace];
  assert.deepEqual(placesOf(moved, known).map((p) => [p.place_ref, p.label_en, p.two_shifts]),
    [['f:f1', 'Olaya', true], ['f:f2', 'Malqa', false], ['f:f9', 'Nakheel', false]]);
  assert.ok(lookAt(moved, known).gaps.some((g) => g.place === 'f:f9' && g.day === '2027-01-02'), 'its gaps are checked too');
  assert.equal(schedulePrint('branch', 'en', moved, known, '2027-01-01T00:00:00Z').length, 3, 'and it is printed');
});

test('a day is stated whole and checked by 0324\'s rules before sending', () => {
  const s = (kind: string, place = 'f:f1', from = '', to = '', note = '') => ({ kind: kind as never, place, from, to, note });
  assert.deepEqual(dayShifts('cashier', [], ''), { ok: true, shifts: [], reason: null }, 'a day off is []');
  assert.deepEqual(dayShifts('cashier', [s('standby', 'f:f1')], ' why '),
    { ok: true, shifts: [{ kind: 'standby', place: null, from: null, to: null, note: null }], reason: 'why' }, 'standby has no place');
  assert.deepEqual(dayShifts('cashier', [s('day'), s('evening'), s('full')], ''), { ok: false, problem: 'too_many' });
  assert.deepEqual(dayShifts('support', [s('standby')], ''), { ok: false, problem: 'kind' });
  assert.deepEqual(dayShifts('cashier', [s('day', '')], ''), { ok: false, problem: 'place' });
  assert.deepEqual(dayShifts('cashier', [s('day', 'f:f1', '8:00', '16:00')], ''), { ok: false, problem: 'time' });
  assert.deepEqual(dayShifts('cashier', [s('day', 'f:f1', '08:00')], ''), { ok: false, problem: 'both_times' });
  assert.deepEqual(dayShifts('cashier', [s('day'), s('day', 'F:F1')], ''), { ok: false, problem: 'same' });
  assert.deepEqual(dayShifts('agent', [s('day', 'f:f1')], ''),
    { ok: true, shifts: [{ kind: 'day', place: null, from: null, to: null, note: null }], reason: null }, 'an agent never has a place');
  assert.deepEqual(dayShifts('cashier', [s('day', 'f:f1', '', '', 'x'.repeat(MAX_NOTE + 1))], ''), { ok: false, problem: 'note' });
  assert.equal(scheduleHolds({ as_of_decision_id: 'd9' }, 'd9'), true);
  assert.equal(scheduleHolds({ as_of_decision_id: 'd8' }, 'd9'), false);
});

test('print: a page per person, per branch, or week by week, in either language', () => {
  const now = '2027-01-01T09:00:00Z';
  const byPerson = schedulePrint('person', 'en', schedule({ hide_off: ['p2'] }), [], now);
  assert.equal(byPerson.length, 2);
  assert.equal(byPerson[0]!.kind, 'staff_schedule');
  assert.deepEqual(byPerson[0]!.rows.map((r) => r[2]!.map((x) => x.text).join('')), ['Full day · Olaya · 10:00–22:00', 'Evening · Malqa · 16:00–23:00']);
  assert.deepEqual(byPerson[1]!.rows.map((r) => r[2]!.length), [1, 0], 'a day off left off the sheet for whoever is hidden');
  const branch = schedulePrint('branch', 'ar', schedule(), [], now);
  assert.equal(branch.length, 2);
  assert.equal(branch[0]!.title, t('ar', 'ss_print_branch'));
  assert.deepEqual(branch[1]!.rows[0]!.slice(2).map((c) => c.map((x) => x.text).join('')), ['', '1002 عمر صالح', '']);
  assert.deepEqual(weeksOf('2027-01-01', '2027-01-09'), [['2027-01-01'], ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'], ['2027-01-09']],
    'Saturday starts a week, as his sheets do');
  const weeks = schedulePrint('week', 'en', schedule(), [], now);
  assert.deepEqual(weeks.map((w) => w.number), ['1']);
  assert.deepEqual(weeks[0]!.rows[1]!.slice(2).map((c) => c.map((x) => x.text).join('')), ['N Malqa 16:00-23:00', 'Off']);
});

test('every 0324 refusal and every problem has words in both languages', () => {
  for (const c of ['staff_schedule_shape', 'staff_schedule_stale', 'staff_schedule_put_away', 'staff_schedule_exists', 'staff_schedule_overlaps',
    'staff_schedule_person_missing', 'staff_schedule_person_present', 'staff_schedule_person_inactive', 'staff_schedule_person_has_shifts',
    'staff_schedule_person_has_history']) {
    assert.match(MIGRATION, new RegExp(`'${c}'`), `${c} is 0324's`);
    for (const lang of ['en', 'ar'] as const) {
      const f = (constraint: string) => failureMessage(lang, { ok: false, field: null, http: 422, status: 'refused', constraint, message: 'x', detail: null } as never).text;
      assert.notEqual(f(c), f('nothing_known'), `${c} in ${lang}`);
      assert.doesNotMatch(f(c), /^x$/);
    }
  }
  const codes = new Set([...LOGIC.matchAll(/code: '([a-z_]+)'/g)].map((m) => m[1]!));
  codes.add('too_big');
  for (const c of codes) for (const lang of ['en', 'ar'] as const) assert.ok(t(lang, `ss_problem_${c}` as Key).length > 0, `${c} in ${lang}`);
  for (const k of ['person_added', 'person_removed', 'loaded', 'settings_changed', 'put_away', 'brought_back']) {
    assert.match(MIGRATION, new RegExp(`'${k}'`));
    for (const lang of ['en', 'ar'] as const) assert.ok(t(lang, `ss_change_${k}` as Key).length > 0);
  }
});

test('the page sits in the staff app on scheduling\'s right, and holds no timer', () => {
  const staff = NAVIGATION.find((g) => g.id === 'staff')!;
  const entry = staff.items.find((i) => i.id === 'staff_schedules')!;
  assert.deepEqual([entry.capability, entry.action, entry.planned ?? false], ['hr.scheduling', 'read', false]);
  assert.deepEqual(parseRoute('#staff_schedules'), { screen: 'staff_schedules' });
  const id = '01936f00-0000-7000-8000-000000000001';
  assert.deepEqual(parseRoute(`#staff_schedules/${id}`), { screen: 'staff_schedule', staffScheduleId: id });
  assert.equal(formatRoute({ screen: 'staff_schedule', staffScheduleId: id }), `#staff_schedules/${id}`);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /expected_decision_id: s\.as_of_decision_id/, 'every change states the stamp read');
});

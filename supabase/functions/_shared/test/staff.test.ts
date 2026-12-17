import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { StaffDb } from '../staff-db.ts';
import { staff } from '../staff.ts';
import { Refusal } from '../refusal.ts';

// The staff list over HTTP (0321, ADR-0322).

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000fe321';
const STAMP = '01936f00-0000-7000-8000-0000000fe322';
const IMPORT = '01936f00-0000-7000-8000-0000000fe323';
const WH = '01936f00-0000-7000-8000-000000000403';

type Call = { method: string; person: string; args: unknown[] };

/** A database holding only the session and the staff routes: any other route is a TypeError. */
function fakeDb(person: string | null, override: Partial<StaffDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof StaffDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    if (method === 'staffList' || method === 'staffHistory' || method === 'staffImports') return [];
    if (method === 'importStaffProfiles') return { changed: 1, unchanged: 0 };
    if (method === 'schedulingPeople' || method === 'schedulingPlaces' || method === 'schedulingCheck') return [];
    if (method === 'schedulingRules' || method === 'staffSchedule') return {};
    if (method === 'staffSchedules' || method === 'staffScheduleChanges') return [];
    if (method === 'loadStaffSchedule' || method === 'setStaffScheduleDay' || method === 'setStaffSchedulePerson') return 4;
    if (method === 'buildStaffSchedule') return 1;
    if (method === 'startStaffSchedule') return 2;
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  return {
    calls,
    resolveSession: async () => session,
    staffList: record('staffList'),
    staffHistory: record('staffHistory'),
    staffImports: record('staffImports'),
    setStaffProfile: record('setStaffProfile'),
    importStaffProfiles: record('importStaffProfiles'),
    schedulingPeople: record('schedulingPeople'),
    schedulingPlaces: record('schedulingPlaces'),
    schedulingRules: record('schedulingRules'),
    schedulingCheck: record('schedulingCheck'),
    setStaffFacts: record('setStaffFacts'),
    setWorkplaceFacts: record('setWorkplaceFacts'),
    setSchedulingRules: record('setSchedulingRules'),
    staffSchedules: record('staffSchedules'),
    staffSchedule: record('staffSchedule'),
    staffScheduleChanges: record('staffScheduleChanges'),
    loadStaffSchedule: record('loadStaffSchedule'),
    setStaffScheduleDay: record('setStaffScheduleDay'),
    setStaffSchedulePerson: record('setStaffSchedulePerson'),
    setStaffScheduleSettings: record('setStaffScheduleSettings'),
    setStaffScheduleStatus: record('setStaffScheduleStatus'),
    buildStaffSchedule: record('buildStaffSchedule'),
    startStaffSchedule: record('startStaffSchedule'),
  } as unknown as Db & { calls: Call[] };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (path: string) => `https://edge.example.test/functions/v1/staff${path}`;
const get = (path: string, headers: Record<string, string> = auth) => new Request(url(path), { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(path), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const SET = {
  decision_id: D1, job_title: 'Cashier', department: 'Sales', workplace: null, note: null, last_day: null, expected_decision_id: null,
};
const ROW = { line: 2, employee_number: '1001', job_title: 'Supervisor', department: null, workplace: null, note: null };

test('CONTROL: a person\'s details are set by the signed-in person, whatever the request names, and the person is the path', async () => {
  const db = fakeDb(ADMIN);
  const forged = { ...SET, actor_id: CASHIER, person_id: STAMP, facility_id: WH, salary_minor: 500000 };
  const response = await staff(post(`/${CASHIER}?actor_id=${ADMIN}`, forged, { ...auth, 'x-person-id': STAMP }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{
    method: 'setStaffProfile', person: ADMIN,
    args: [{ decisionId: D1, personId: CASHIER, jobTitle: 'Cashier', department: 'Sales', workplace: null, note: null,
             lastDay: null, expectedDecisionId: null }],
  }]);
});

test('every detail and the stamp are stated, null for none; a last day is calendar text', async () => {
  for (const field of ['job_title', 'department', 'workplace', 'note', 'last_day', 'expected_decision_id']) {
    const db = fakeDb(ADMIN);
    const body: Record<string, unknown> = { ...SET };
    delete body[field];
    assert.equal((await staff(post(`/${CASHIER}`, body), deps(db))).status, 400, field);
    assert.deepEqual(db.calls, []);
  }
  for (const lastDay of ['2026-02-30', '2026-12-31T00:00:00Z', 20261231]) {
    const db = fakeDb(ADMIN);
    assert.equal((await staff(post(`/${CASHIER}`, { ...SET, last_day: lastDay }), deps(db))).status, 400, String(lastDay));
  }
  const db = fakeDb(ADMIN);
  assert.equal((await staff(post(`/${CASHIER}`, { ...SET, last_day: '2026-12-31', expected_decision_id: STAMP }), deps(db))).status, 200);
  assert.deepEqual((db.calls[0]!.args[0] as Record<string, unknown>)['lastDay'], '2026-12-31');
});

test('the reads are asked as the signed-in person', async () => {
  const db = fakeDb(ADMIN);
  assert.equal((await staff(get(`?actor_id=${CASHIER}`), deps(db))).status, 200);
  assert.equal((await staff(get('/imports'), deps(db))).status, 200);
  assert.equal((await staff(get(`/${CASHIER}/history`), deps(db))).status, 200);
  assert.deepEqual(db.calls, [
    { method: 'staffList', person: ADMIN, args: [] },
    { method: 'staffImports', person: ADMIN, args: [] },
    { method: 'staffHistory', person: ADMIN, args: [CASHIER] },
  ]);
  assert.equal((await staff(get('', {}), deps(fakeDb(null)))).status, 401);
});

test('a staff file carries on only each row\'s line, number and four details, each stated', async () => {
  const db = fakeDb(ADMIN);
  const response = await staff(post(`/imports/${IMPORT}`, {
    file_name: 'staff.csv', rows: [{ ...ROW, salary_minor: 9, person_id: CASHIER }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', import_id: IMPORT, changed: 1, unchanged: 0 });
  assert.deepEqual(db.calls[0], {
    method: 'importStaffProfiles', person: ADMIN, args: [{ importId: IMPORT, fileName: 'staff.csv', rows: [ROW] }],
  });
  const bads: unknown[] = [
    [],
    [{ ...ROW, line: '2' }],
    [{ ...ROW, line: 2.5 }],
    [{ ...ROW, employee_number: 1001 }],
    [(({ note: _n, ...r }) => r)(ROW)],
    [{ ...ROW, department: 5 }],
    Array.from({ length: 2001 }, (_, i) => ({ ...ROW, line: i + 1 })),
  ];
  for (const rows of bads) {
    const bad = fakeDb(ADMIN);
    assert.equal((await staff(post(`/imports/${IMPORT}`, { file_name: 'staff.csv', rows }), deps(bad))).status, 400);
    assert.deepEqual(bad.calls, []);
  }
});

test('a file of 2000 full rows fits the import\'s body; one past it is refused before the database', async () => {
  const full = { ...ROW, job_title: 'و'.repeat(80), department: 'د'.repeat(80), workplace: 'م'.repeat(80), note: 'n'.repeat(200) };
  const rows = Array.from({ length: 2000 }, (_, i) => ({ ...full, line: i + 2, employee_number: String(100000 + i) }));
  const db = fakeDb(ADMIN);
  assert.equal((await staff(post(`/imports/${IMPORT}`, { file_name: 'staff.csv', rows }), deps(db))).status, 200);
  assert.equal(db.calls.length, 1);
});

test('a retry is already_recorded, a moved stamp is stale, and a refused file names its lines', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'staff_profile_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this person\'s details have changed since they were read', 'staff_profile_stale', null, null), 409, 'stale'],
    [new Refusal('23001', 'not permitted', null, null, null), 403, 'forbidden'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { setStaffProfile: async () => { throw refusal; } });
    const response = await staff(post(`/${CASHIER}`, SET), deps(db));
    assert.equal(response.status, http, status);
    assert.equal((await json(response))['status'], status);
  }
  const db = fakeDb(ADMIN, { importStaffProfiles: async () => { throw new Refusal('23505', 'import is already recorded', 'staff_import_log_pkey', null, null); } });
  assert.equal((await staff(post(`/imports/${IMPORT}`, { file_name: 'staff.csv', rows: [ROW] }), deps(db))).status, 409);
});

// Scheduling facts (0322, ADR-0323).
const FACTS = {
  scheduling: 'scheduled', status_note: null, roles: ['cashier'], shifts: ['evening'], daily_hours: 9, day_off: 'fri',
  cannot_days: [], relief: 'no', preferred: [], covers: [], note: null, checked: false,
};
const PLACE = {
  shift_pattern: 'two', day_start: '08:00', day_end: '16:00', eve_start: '16:00', eve_end: '23:59', hours: {}, needs: {}, busy: {},
  support_rank: null, note: null,
};

test('CONTROL: a person\'s facts are set by the signed-in person, carry on only their own fields, and the person is the path', async () => {
  const db = fakeDb(ADMIN);
  const response = await staff(post(`/scheduling/people/${CASHIER}`, {
    decision_id: D1, expected_decision_id: null, actor_id: CASHIER, person_id: STAMP, facts: { ...FACTS, salary_minor: 9 },
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{ method: 'setStaffFacts', person: ADMIN, args: [CASHIER, { decisionId: D1, expectedDecisionId: null, facts: FACTS }] }]);
});

test('every field of the facts and the stamp are stated; absent is a 400 naming it', async () => {
  for (const field of Object.keys(FACTS)) {
    const db = fakeDb(ADMIN);
    const facts: Record<string, unknown> = { ...FACTS };
    delete facts[field];
    const response = await staff(post(`/scheduling/people/${CASHIER}`, { decision_id: D1, expected_decision_id: null, facts }), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], `facts.${field}`);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(ADMIN);
  assert.equal((await staff(post(`/scheduling/people/${CASHIER}`, { decision_id: D1, facts: FACTS }), deps(db))).status, 400);
  assert.equal((await staff(post('/scheduling/rules', { decision_id: D1, expected_decision_id: null, facts: [] }), deps(db))).status, 400);
  assert.deepEqual(db.calls, []);
});

test('a workplace is named in the path, a facility by its id or another workplace by its name', async () => {
  const db = fakeDb(ADMIN);
  const body = { decision_id: D1, expected_decision_id: STAMP, facts: PLACE };
  assert.equal((await staff(post(`/scheduling/places/f:${WH}`, body), deps(db))).status, 200);
  assert.equal((await staff(post(`/scheduling/places/${encodeURIComponent('w:Call centre')}`, body), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => c.args[0]), [`f:${WH}`, 'w:Call centre']);
  for (const bad of ['x:1', 'f:nope', 'w:', encodeURIComponent('w:' + 'a'.repeat(81)), '%E0%A4%A']) {
    const none = fakeDb(ADMIN);
    assert.equal((await staff(post(`/scheduling/places/${bad}`, body), deps(none))).status, 400, bad);
    assert.deepEqual(none.calls, []);
  }
});

test('the scheduling reads are asked as the signed-in person, and a refusal is answered by name', async () => {
  const db = fakeDb(ADMIN);
  for (const r of ['people', 'places', 'rules', 'check']) assert.equal((await staff(get(`/scheduling/${r}`), deps(db))).status, 200, r);
  assert.deepEqual(db.calls.map((c) => [c.method, c.person]),
    [['schedulingPeople', ADMIN], ['schedulingPlaces', ADMIN], ['schedulingRules', ADMIN], ['schedulingCheck', ADMIN]]);
  assert.equal((await staff(get('/scheduling/nothing'), deps(db))).status, 404);
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'already', 'scheduling_rules_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'moved', 'scheduling_rules_stale', null, null), 409, 'stale'],
  ];
  const rules = Object.fromEntries(['off_per_week', 'no_off_days', 'min_rest_hours', 'max_days_in_row', 'day_before_off', 'fair_day',
    'double_shift', 'kitchen_as_cashier', 'day_start', 'day_end', 'eve_start', 'eve_end', 'full_start', 'full_end', 'cover_order',
    'ramadan', 'other'].map((k) => [k, null]));
  for (const [refusal, http, status] of cases) {
    const bad = fakeDb(ADMIN, { setSchedulingRules: async () => { throw refusal; } });
    const response = await staff(post('/scheduling/rules', { decision_id: D1, expected_decision_id: null, facts: rules }), deps(bad));
    assert.equal(response.status, http, status);
  }
});

// Staff schedules (0324, ADR-0325).
const SCHEDULE = '01936f00-0000-7000-8000-0000000fe324';
const PLAN = {
  name: 'Week 1', kind: 'branch', file_name: 'plan.json', source_updated: null, version: 3, start_on: '2027-01-03',
  end_on: '2027-01-09', places: [], support: [], people: [], days: [], changes: [],
};

test('CONTROL: a plan file is loaded by the signed-in person, the schedule its path, carrying on only the plan\'s fields', async () => {
  const db = fakeDb(ADMIN);
  const r = await staff(post(`/schedules/${SCHEDULE}`, { decision_id: D1, actor_id: CASHIER, plan: { ...PLAN, schedule_id: STAMP, actor_id: CASHIER } }), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(await json(r), { status: 'ok', decision_id: D1, version: 4 });
  assert.deepEqual(db.calls, [{ method: 'loadStaffSchedule', person: ADMIN, args: [{ decisionId: D1, scheduleId: SCHEDULE, plan: PLAN }] }]);
});

test('a plan missing any field is a 400 naming it, and nothing reaches the database', async () => {
  for (const k of Object.keys(PLAN)) {
    const db = fakeDb(ADMIN);
    const plan: Record<string, unknown> = { ...PLAN };
    delete plan[k];
    const r = await staff(post(`/schedules/${SCHEDULE}`, { decision_id: D1, plan }), deps(db));
    assert.equal(r.status, 400, k);
    assert.equal((await json(r))['field'], `plan.${k}`);
    assert.equal(db.calls.length, 0);
  }
});

test('a day states its job, person, day, shifts, reason and the stamp read, and answers the version after', async () => {
  const db = fakeDb(ADMIN);
  const body = { decision_id: D1, expected_decision_id: STAMP, job: 'cashier', person_id: CASHIER, day: '2027-01-04', shifts: [], reason: null };
  const r = await staff(post(`/schedules/${SCHEDULE}/day`, body), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(await json(r), { status: 'ok', decision_id: D1, version: 4 });
  assert.deepEqual(db.calls[0]!.args, [{ decisionId: D1, scheduleId: SCHEDULE, expectedDecisionId: STAMP, job: 'cashier',
    personId: CASHIER, day: '2027-01-04', shifts: [], reason: null }]);
  for (const [field, bad] of [['job', 'cook'], ['day', '2027-02-30'], ['shifts', null], ['expected_decision_id', null], ['reason', undefined]] as const) {
    const d = fakeDb(ADMIN);
    const x = await staff(post(`/schedules/${SCHEDULE}/day`, { ...body, [field]: bad }), deps(d));
    assert.equal(x.status, 400, field);
    assert.equal(d.calls.length, 0);
  }
});

test('a person, the settings and the status each state their own fields, and a boolean is a JSON boolean', async () => {
  const db = fakeDb(ADMIN);
  const base = { decision_id: D1, expected_decision_id: STAMP };
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/people`, { ...base, job: 'support', person_id: CASHIER, on: true }), deps(db))).status, 200);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/people`, { ...base, job: 'support', person_id: CASHIER, on: 'true' }), deps(db))).status, 400);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/settings`, { ...base, settings: { name: 'W', support: [], hide_off: [], extra: 1 } }), deps(db))).status, 200);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/settings`, { ...base, settings: { name: 'W', support: [] } }), deps(db))).status, 400);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/status`, { ...base, put_away: true, reason: null }), deps(db))).status, 200);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/status`, { ...base, put_away: 1, reason: null }), deps(db))).status, 400);
  assert.deepEqual(db.calls.map((c) => c.method), ['setStaffSchedulePerson', 'setStaffScheduleSettings', 'setStaffScheduleStatus']);
  assert.deepEqual(db.calls[1]!.args, [{ decisionId: D1, scheduleId: SCHEDULE, expectedDecisionId: STAMP, settings: { name: 'W', support: [], hide_off: [] } }]);
});

test('schedules are read whole, filtered by a person only where one is named, and a stale change is a 409', async () => {
  const db = fakeDb(ADMIN, {
    setStaffScheduleDay: async () => { throw new Refusal('23001', 'moved', 'staff_schedule_stale', null, null); },
  });
  assert.equal((await staff(get('/schedules'), deps(db))).status, 200);
  assert.equal((await staff(get(`/schedules?person_id=${CASHIER}`), deps(db))).status, 200);
  assert.equal((await staff(get(`/schedules/${SCHEDULE}`), deps(db))).status, 200);
  assert.equal((await staff(get(`/schedules/${SCHEDULE}/changes`), deps(db))).status, 200);
  assert.equal((await staff(get('/schedules?person_id=me'), deps(db))).status, 400);
  assert.deepEqual(db.calls.slice(0, 4).map((c) => [c.method, ...c.args]),
    [['staffSchedules', null], ['staffSchedules', CASHIER], ['staffSchedule', SCHEDULE], ['staffScheduleChanges', SCHEDULE]]);
  const r = await staff(post(`/schedules/${SCHEDULE}/day`, { decision_id: D1, expected_decision_id: STAMP, job: 'cashier',
    person_id: CASHIER, day: '2027-01-04', shifts: [], reason: null }), deps(db));
  assert.equal(r.status, 409);
});

// The schedule builder's draft and "Start using it" (0325, ADR-0326).
test('CONTROL: a draft states its plan in 0324\'s fields and the builder\'s report as sent; start states the stamp read', async () => {
  const db = fakeDb(ADMIN);
  const build = { open: [{ day: '2027-01-03' }], notes: [] };
  const r = await staff(post(`/schedules/${SCHEDULE}/draft`, { decision_id: D1, actor_id: CASHIER, plan: { ...PLAN, version: 1, extra: 1 }, build }), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(await json(r), { status: 'ok', decision_id: D1, version: 1 });
  assert.deepEqual(db.calls[0], { method: 'buildStaffSchedule', person: ADMIN, args: [{ decisionId: D1, scheduleId: SCHEDULE, plan: { ...PLAN, version: 1 }, build }] });
  for (const bad of [{ plan: PLAN }, { plan: PLAN, build: [] }, { plan: { name: 'x' }, build }]) {
    const d = fakeDb(ADMIN);
    assert.equal((await staff(post(`/schedules/${SCHEDULE}/draft`, { decision_id: D1, ...bad }), deps(d))).status, 400);
    assert.equal(d.calls.length, 0);
  }
  const started = await staff(post(`/schedules/${SCHEDULE}/start`, { decision_id: D1, expected_decision_id: STAMP }), deps(db));
  assert.deepEqual(await json(started), { status: 'ok', decision_id: D1, version: 2 });
  assert.deepEqual(db.calls[1]!.args, [{ decisionId: D1, scheduleId: SCHEDULE, expectedDecisionId: STAMP }]);
  const d = fakeDb(ADMIN);
  assert.equal((await staff(post(`/schedules/${SCHEDULE}/start`, { decision_id: D1 }), deps(d))).status, 400);
  assert.equal(d.calls.length, 0);
});

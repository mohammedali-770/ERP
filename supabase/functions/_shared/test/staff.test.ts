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

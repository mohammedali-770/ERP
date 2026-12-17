import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { BooksDb, GlAccountRow } from '../books-db.ts';
import { books } from '../books.ts';
import { Refusal } from '../refusal.ts';

// The chart of accounts over HTTP (0313, ADR-0313).

const TOKEN = 'ab'.repeat(32);
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000fe131';
const STAMP = '01936f00-0000-7000-8000-0000000fe132';
const ACCOUNT = '01936f00-0000-7000-8000-0000000fe133';
const WH = '01936f00-0000-7000-8000-000000000403';

const ROW: GlAccountRow = {
  gl_account_id: ACCOUNT, code: '6995', sys_key: null, account_type: 'expense', statement_group: 'operating',
  name_en: 'Staff meals', name_ar: 'وجبات الموظفين', active: true, as_of_decision_id: STAMP,
};

type Call = { method: string; person: string; args: unknown[] };

/** A database holding only the session and the books routes: any other route is a TypeError. */
function fakeDb(person: string | null, override: Partial<BooksDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof BooksDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    if (method === 'glAccounts') return [ROW];
    if (method === 'glAccountHistory' || method === 'glTrialBalance' || method === 'glAccountLines') return [];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  return {
    calls,
    resolveSession: async () => session,
    glAccounts: record('glAccounts'),
    glAccountHistory: record('glAccountHistory'),
    setGlAccount: record('setGlAccount'),
    switchGlAccount: record('switchGlAccount'),
    glTrialBalance: record('glTrialBalance'),
    glAccountLines: record('glAccountLines'),
  } as unknown as Db & { calls: Call[] };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (path: string) => `https://edge.example.test/functions/v1/books${path}`;
const get = (path: string, headers: Record<string, string> = auth) => new Request(url(path), { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(path), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const SET = {
  decision_id: D1, code: '6995', account_type: 'expense', statement_group: 'operating', name_en: 'Staff meals',
  name_ar: 'وجبات الموظفين', expected_decision_id: null, reason: null,
};
const SWITCH = { decision_id: D1, active: false, expected_decision_id: STAMP, reason: 'Booked to other expenses.' };

test('CONTROL: an account is set by the signed-in person, whatever the request names, and is the path', async () => {
  const db = fakeDb(ACCOUNTANT);
  const forged = { ...SET, actor_id: CASHIER, gl_account_id: STAMP, facility_id: WH, sys_key: 'AP' };
  const response = await books(post(`/accounts/${ACCOUNT}?actor_id=${CASHIER}`, forged, { ...auth, 'x-person-id': CASHIER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{
    method: 'setGlAccount', person: ACCOUNTANT,
    args: [{ decisionId: D1, glAccountId: ACCOUNT, code: '6995', accountType: 'expense', statementGroup: 'operating',
             nameEn: 'Staff meals', nameAr: 'وجبات الموظفين', expectedDecisionId: null, reason: null }],
  }]);
  assert.equal((await json(response))['decision_id'], D1);
});

test('a switch states on or off as a JSON boolean, its stamp and why', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, SWITCH), deps(db))).status, 200);
  assert.deepEqual(db.calls[0], {
    method: 'switchGlAccount', person: ACCOUNTANT,
    args: [{ decisionId: D1, glAccountId: ACCOUNT, active: false, expectedDecisionId: STAMP, reason: 'Booked to other expenses.' }],
  });
  for (const value of ['false', 0, null]) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, { ...SWITCH, active: value }), deps(bad))).status, 400, String(value));
    assert.deepEqual(bad.calls, []);
  }
  const noStamp = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, { ...SWITCH, expected_decision_id: null }), deps(noStamp))).status, 400,
    'a switch always names the decision it read');
});

test('the reads are asked as the signed-in person', async () => {
  const db = fakeDb(ACCOUNTANT);
  const list = await books(get(`/accounts?actor_id=${CASHIER}`), deps(db));
  assert.equal(list.status, 200);
  assert.deepEqual((await json(list))['accounts'], [ROW]);
  assert.equal((await books(get(`/accounts/${ACCOUNT}/history`), deps(db))).status, 200);
  assert.deepEqual(db.calls, [
    { method: 'glAccounts', person: ACCOUNTANT, args: [] },
    { method: 'glAccountHistory', person: ACCOUNTANT, args: [ACCOUNT] },
  ]);
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await books(post(`/accounts/${ACCOUNT}`, SET, {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

test('against what and why are stated: a stamp or null, a reason or null, never left out', async () => {
  for (const field of ['expected_decision_id', 'reason', 'decision_id', 'code', 'account_type', 'statement_group', 'name_en', 'name_ar']) {
    const db = fakeDb(ACCOUNTANT);
    const body: Record<string, unknown> = { ...SET };
    delete body[field];
    assert.equal((await books(post(`/accounts/${ACCOUNT}`, body), deps(db))).status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
  for (const [field, value] of [['code', 6995], ['expected_decision_id', 'x'], ['reason', 7]] as const) {
    const db = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/accounts/${ACCOUNT}`, { ...SET, [field]: value }), deps(db))).status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('an account that is not a uuid is 400, an unknown path 404', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post('/accounts/6995', SET), deps(db))).status, 400);
  assert.equal((await books(get('/accounts/6995/history'), deps(db))).status, 400);
  assert.deepEqual(db.calls, []);
  assert.equal((await books(get('/journals'), deps(fakeDb(ACCOUNTANT)))).status, 404);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/delete`, SET), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('a retry is already_recorded, a moved stamp is stale, and a rule is refused in the route\'s words', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'gl_account_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this account has changed since it was read', 'gl_account_stale', null, null), 409, 'stale'],
    [new Refusal('23001', 'an account the books book to is never switched off', 'gl_account_is_the_books_own', null, null), 422, 'refused'],
    [new Refusal('23001', 'not permitted', null, null, null), 403, 'forbidden'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { setGlAccount: async () => { throw refusal; } });
    const response = await books(post(`/accounts/${ACCOUNT}`, SET), deps(db));
    assert.equal(response.status, http, status);
    const body = await json(response);
    assert.equal(body['status'], status);
    assert.equal(body['message'], refusal.message);
  }
});

test('the trial balance and an account\'s lines state their period as two calendar days, never defaulted (0314)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const ok1 = await books(get('/trial-balance?from=2026-12-01&to=2027-01-01'), deps(db));
  assert.equal(ok1.status, 200);
  assert.deepEqual((await json(ok1))['accounts'], []);
  const ok2 = await books(get(`/accounts/${ACCOUNT}/lines?from=2026-12-01&to=2027-01-01&facility_id=${WH}`), deps(db));
  assert.equal(ok2.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.person, c.args]), [
    ['glTrialBalance', ACCOUNTANT, [{ from: '2026-12-01', to: '2027-01-01' }]],
    ['glAccountLines', ACCOUNTANT, [ACCOUNT, { from: '2026-12-01', to: '2027-01-01' }]],
  ]);
  for (const bad of ['', '?from=2026-12-01', '?from=2026-02-30&to=2026-03-01', '?from=2026-12-01T00:00:00Z&to=2027-01-01']) {
    const r = await books(get(`/trial-balance${bad}`), deps(db));
    assert.equal(r.status, 400, bad);
  }
  assert.equal(db.calls.length, 2, 'nothing malformed reaches the database');
  const nope = await books(get(`/accounts/not-a-uuid/lines?from=2026-12-01&to=2027-01-01`), deps(db));
  assert.equal(nope.status, 400);
});

test('a period too long is 0314\'s refusal, answered in its words', async () => {
  const db = fakeDb(ACCOUNTANT, {
    glTrialBalance: async () => { throw new Refusal('23514', 'a period is 1 to 366 days', 'gl_period_is_bounded', null, null); },
  } as Partial<BooksDb>);
  const r = await books(get('/trial-balance?from=2026-01-01&to=2027-06-01'), deps(db));
  assert.equal(r.status, 422);
  assert.equal((await json(r))['constraint'], 'gl_period_is_bounded');
});

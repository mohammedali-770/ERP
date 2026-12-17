import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { CapabilitiesAnswer, CapabilitiesDb } from '../capabilities-db.ts';
import { capabilities } from '../capabilities.ts';
import { Refusal } from '../refusal.ts';

// The capability switches over HTTP (0172, ADR-0130 §6).

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000fe001';
const STAMP = '01936f00-0000-7000-8000-0000000fe002';
const WH = '01936f00-0000-7000-8000-000000000403';

const LIST: CapabilitiesAnswer = {
  capabilities: [{ capability_key: 'inventory.items', state: 'hidden', decision_id: null, facilities: [] }],
  facilities: [{ facility_id: WH, code: 'WH-001' }],
};

type Call = { method: string; person: string; args: unknown[] };

/** A database holding only the session and the capability routes: any other route is a TypeError. */
function fakeDb(person: string | null, override: Partial<CapabilitiesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof CapabilitiesDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    if (method === 'listCapabilities') return LIST;
    if (method === 'capabilityHistory') return [];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  return {
    calls,
    resolveSession: async () => session,
    listCapabilities: record('listCapabilities'),
    capabilityHistory: record('capabilityHistory'),
    setCapabilityState: record('setCapabilityState'),
  } as unknown as Db & { calls: Call[] };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (path: string) => `https://edge.example.test/functions/v1/capabilities${path}`;
const get = (path: string, headers: Record<string, string> = auth) => new Request(url(path), { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(path), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const BODY = { decision_id: D1, facility_id: null, state: 'pilot', expected_decision_id: null, reason: 'Release 1.' };

test('CONTROL: a switch is made by the signed-in person, whatever the request names', async () => {
  const db = fakeDb(ADMIN);
  const forged = { ...BODY, actor_id: CASHIER, p_actor_id: CASHIER, capability_key: 'platform.capability_admin' };
  const response = await capabilities(post(`/inventory.items/state?actor_id=${CASHIER}`, forged,
    { ...auth, 'x-person-id': CASHIER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{
    method: 'setCapabilityState', person: ADMIN,
    args: [{ decisionId: D1, capabilityKey: 'inventory.items', facilityId: null, state: 'pilot', expectedDecisionId: null,
             reason: 'Release 1.' }],
  }]);
  assert.deepEqual((await json(response))['decision_id'], D1);
});

test('the reads are asked as the signed-in person', async () => {
  const db = fakeDb(ADMIN);
  const list = await capabilities(get(`?actor_id=${CASHIER}`), deps(db));
  assert.equal(list.status, 200);
  const body = await json(list);
  assert.deepEqual(body['capabilities'], LIST.capabilities);
  assert.deepEqual(body['facilities'], LIST.facilities);
  assert.equal((await capabilities(get('/inventory.items/history'), deps(db))).status, 200);
  assert.deepEqual(db.calls, [
    { method: 'listCapabilities', person: ADMIN, args: [] },
    { method: 'capabilityHistory', person: ADMIN, args: ['inventory.items'] },
  ]);
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await capabilities(post('/inventory.items/state', BODY, {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

test('where and against what are stated: a facility or null, a stamp or null, never left out', async () => {
  for (const field of ['facility_id', 'expected_decision_id', 'decision_id', 'state', 'reason']) {
    const db = fakeDb(ADMIN);
    const body: Record<string, unknown> = { ...BODY };
    delete body[field];
    const response = await capabilities(post('/inventory.items/state', body), deps(db));
    assert.equal(response.status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
  for (const [field, value] of [['facility_id', ''], ['expected_decision_id', 'x'], ['state', 7]] as const) {
    const db = fakeDb(ADMIN);
    const response = await capabilities(post('/inventory.items/state', { ...BODY, [field]: value }), deps(db));
    assert.equal(response.status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
  const db = fakeDb(ADMIN);
  await capabilities(post('/inventory.stock/state', { ...BODY, facility_id: WH, expected_decision_id: STAMP }), deps(db));
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, capabilityKey: 'inventory.stock', facilityId: WH, state: 'pilot', expectedDecisionId: STAMP, reason: 'Release 1.',
  }]);
});

test('a key that is not a capability key\'s shape is 400, an unknown path 404', async () => {
  for (const key of ['INVENTORY.items', 'inventory', 'inventory.items.x', '.items']) {
    const db = fakeDb(ADMIN);
    assert.equal((await capabilities(post(`/${encodeURIComponent(key)}/state`, BODY), deps(db))).status, 400, key);
    assert.deepEqual(db.calls, []);
  }
  assert.equal((await capabilities(post('/inventory.items/open', BODY), deps(fakeDb(ADMIN)))).status, 404);
  assert.equal((await capabilities(get('/inventory.items'), deps(fakeDb(ADMIN)))).status, 404);
});

test('a retry is already_recorded, a moved stamp is stale, and a rule is refused in the route\'s words', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'capability_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'capability inventory.items has changed here since it was read', 'capability_stale', null, null), 409, 'stale'],
    [new Refusal('23001', 'capability factory.production needs inventory.stock open here first',
      'capability_needs_its_dependencies', null, null), 422, 'refused'],
    [new Refusal('23001', 'not permitted', null, null, null), 403, 'forbidden'],
    [new Refusal('P0002', 'no capability no.such', 'capability_exists', null, null), 404, 'not_found'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { setCapabilityState: async () => { throw refusal; } });
    const response = await capabilities(post('/inventory.items/state', BODY), deps(db));
    assert.equal(response.status, http, status);
    const body = await json(response);
    assert.equal(body['status'], status);
    assert.equal(body['message'], refusal.message);
  }
});

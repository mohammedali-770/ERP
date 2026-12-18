import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { LazywaitDb, LazywaitStatusRow, PullDay, PullTarget } from '../lazywait-db.ts';
import {
  lazywait, pullBrand, riyadhYesterday, sameSecret, syncMenuBrand, syncRawMaterialsBrand, syncStaffBrand, syncSuppliersBrand, uuidv7,
  type LazywaitConfig,
} from '../lazywait.ts';
import { employeeOf, halalas, menuItemOf, menuPrice, ONLY_TOOLS, rawMaterialOf, supplierOf, termsDays, type Fetch } from '../lazywait-mcp.ts';
import { open, seal, sealKey } from '../lazywait-seal.ts';
import { Refusal } from '../refusal.ts';

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const BRAND = '01936f00-0000-7000-8000-000000000201';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const D1 = '01936f00-0000-7000-8000-0000000fc001';
const CONNECTION = '01936f00-0000-7000-8000-0000000fc002';
const SECRET = 'n'.repeat(48);
const ORIGIN = 'https://console.example.test';
const KEY_TEXT = Buffer.alloc(32, 7).toString('base64');
const NOW = new Date('2026-12-17T02:00:00Z');

type Call = { method: string; args: unknown[] };

/** A session-only main Db: the lazywait function asks it nothing but who the token is. */
function sessionDb(person: string | null): Db {
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  return new Proxy({} as Db, {
    get: (_t, name) => {
      if (name === 'resolveSession') return async () => session;
      if (name === 'then') return undefined;
      return () => { throw new Error(`main Db ${String(name)} not used`); };
    },
  });
}

/** A LazywaitDb that records every call. */
function fakeDb(targets: PullTarget[], override: Partial<LazywaitDb> = {}): LazywaitDb & { calls: Call[] } {
  const calls: Call[] = [];
  const answer: Record<string, unknown> = {
    lazywaitStatus: [], lazywaitBranches: [], lazywaitPulls: [], lazywaitPullTargets: targets,
    pullLazywaitDay: { outcome: 'imported', import_decision_id: D1 },
    syncLazywaitStaff: { outcome: 'synced', added: 0, linked: 0, switched_off: 0, switched_on: 0, skipped: 0 },
    lazywaitStaffSyncs: [], lazywaitStaffLines: [],
    syncLazywaitSuppliers: { outcome: 'synced', added: 0, linked: 0, retired: 0, reinstated: 0, skipped: 0 },
    lazywaitSupplierSyncs: [], lazywaitSupplierLines: [],
    syncLazywaitRawMaterials: { outcome: 'synced', new: 0, changed: 0, gone: 0, back: 0 },
    lazywaitRawMaterialSyncs: [], lazywaitRawMaterials: [],
    syncLazywaitMenu: { outcome: 'synced', new: 0, changed: 0, products_added: 0 },
    lazywaitMenuSyncs: [],
  };
  return new Proxy({ calls } as LazywaitDb & { calls: Call[] }, {
    get: (t, name) => {
      if (name === 'calls') return t.calls;
      if (name === 'then') return undefined;
      return async (...args: unknown[]) => {
        calls.push({ method: String(name), args });
        const o = (override as Record<string, (...a: unknown[]) => unknown>)[String(name)];
        if (o !== undefined) return o(...args);
        return answer[String(name)];
      };
    },
  });
}

interface Lazywait {
  fetch: Fetch;
  tools: string[];
  tokenForms: URLSearchParams[];
  bearer: string[];
}

/** Lazywait's MCP and OAuth, as the evaluation saw them answer (ADR-0120). */
function fakeLazywait(items: Record<string, unknown[]>,
                      opts: { tokenStatus?: number; mcpStatus?: number; staff?: unknown[]; suppliers?: unknown[];
                              stock?: unknown[]; menu?: (args: Record<string, unknown>) => unknown } = {}): Lazywait {
  const tools: string[] = [];
  const tokenForms: URLSearchParams[] = [];
  const bearer: string[] = [];
  const fetch: Fetch = async (url, init) => {
    if (url === 'https://apiv2.lazywait.com/oauth/register') {
      return Response.json({ client_id: 'lwmcpc_test' }, { status: 201 });
    }
    if (url === 'https://apiv2.lazywait.com/oauth/token') {
      tokenForms.push(new URLSearchParams(String(init?.body)));
      if (opts.tokenStatus !== undefined) return new Response('{}', { status: opts.tokenStatus });
      return Response.json({ access_token: `access-${tokenForms.length}`, refresh_token: `refresh-${tokenForms.length}`,
        expires_in: 3600, token_type: 'Bearer' });
    }
    if (url === 'https://apiv2.lazywait.com/mcp') {
      bearer.push(new Headers(init?.headers).get('authorization') ?? '');
      if (opts.mcpStatus !== undefined) return new Response('', { status: opts.mcpStatus });
      const m = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: Record<string, unknown> };
      if (m.id === undefined) return new Response(null, { status: 202 });
      if (m.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18' } },
          { headers: { 'mcp-session-id': 'sess-1' } });
      }
      const name = m.params!['name'] as string;
      tools.push(name);
      const args = m.params!['arguments'] as Record<string, string>;
      // search_employees: pages of opts.staff, the cursor naming the page; the default is one page of none.
      if (name === 'search_employees') {
        const pages = (opts.staff ?? [{ employees: [], next_cursor: null }]) as unknown[];
        const page = (m.params!['arguments'] as Record<string, unknown>)['cursor'];
        const structured = pages[page === undefined ? 0 : Number(page)];
        return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } });
      }
      // list_suppliers: the same, from opts.suppliers; it must ask for active suppliers only.
      if (name === 'list_suppliers') {
        if ((m.params!['arguments'] as Record<string, unknown>)['approval_status'] !== 'active') throw new Error('not active');
        const pages = (opts.suppliers ?? [{ suppliers: [], next_cursor: null }]) as unknown[];
        const page = (m.params!['arguments'] as Record<string, unknown>)['cursor'];
        const structured = pages[page === undefined ? 0 : Number(page)];
        return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } });
      }
      // get_stock_levels: pages of opts.stock; it must ask for raw materials only.
      if (name === 'get_stock_levels') {
        if ((m.params!['arguments'] as Record<string, unknown>)['level'] !== 'raw_material') throw new Error('not raw');
        const pages = (opts.stock ?? [{ stock_levels: [], next_cursor: null }]) as unknown[];
        const page = (m.params!['arguments'] as Record<string, unknown>)['cursor'];
        const structured = pages[page === undefined ? 0 : Number(page)];
        return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } });
      }
      // search_menu_items: opts.menu, given what was asked; the default is an empty menu.
      if (name === 'search_menu_items') {
        const structured = (opts.menu ?? (() => ({ items: [] })))(m.params!['arguments'] as Record<string, unknown>);
        return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } });
      }
      const structured = name === 'list_branches'
        ? { branches: [{ branch_id: 'lwA', name: 'Al Jesh', name_en: 'Al Jesh', name_ar: 'الجش' },
                       { branch_id: 'lwB', name: 'Nasserah', name_en: 'Nasserah', name_ar: 'الناصرة' }], truncated: false }
        : { from: args['from'], to: args['to'], branch_id: args['branch_id'], currency: 'SAR',
            items: items[args['branch_id']!] ?? [] };
      return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } })}\n\n`,
        { headers: { 'content-type': 'text/event-stream' } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetch, tools, tokenForms, bearer };
}

async function config(db: LazywaitDb, lw: Lazywait, pullSecret: string | null = SECRET): Promise<LazywaitConfig> {
  let n = 0;
  return {
    db, fetch: lw.fetch, key: await sealKey(KEY_TEXT), pullSecret, now: () => NOW,
    mint: () => `01936f00-0000-7000-8000-0000000fc1${String(++n).padStart(2, '0')}`,
    wait: async () => {},
  };
}

async function target(expiresAt: string): Promise<PullTarget> {
  const key = await sealKey(KEY_TEXT);
  return {
    brand_id: BRAND, connection_decision_id: CONNECTION, client_id: 'lwmcpc_test', access_expires_at: expiresAt,
    token_sealed: await seal(key, BRAND, { access_token: 'stored-access', refresh_token: 'stored-refresh', access_expires_at: expiresAt }),
  };
}

const deps = (person: string | null = ADMIN): Deps => ({ db: sessionDb(person), allowedOrigins: new Set([ORIGIN]) });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/lazywait';
const auth = { authorization: `Bearer ${TOKEN}` };
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
const get = (path: string) => new Request(`${base}${path}`, { method: 'GET', headers: auth });

const FRESH = '2026-12-17T03:00:00.000Z';
const STALE = '2026-12-17T02:03:00.000Z';
const ITEM = { menu_item_id: 'mi_strips', name: 'Strips meal', units: 3, refunded_units: 0, net_sales: 104.35 };

// --- the day and the secret ----------------------------------------------------------

test('the night pulls yesterday in Riyadh, whatever the UTC date says', () => {
  assert.equal(riyadhYesterday(new Date('2026-12-17T02:00:00Z')), '2026-12-16');
  // 22:30 UTC on the 16th is already 01:30 on the 17th in Riyadh.
  assert.equal(riyadhYesterday(new Date('2026-12-16T22:30:00Z')), '2026-12-16');
  assert.equal(riyadhYesterday(new Date('2026-12-16T20:59:00Z')), '2026-12-15');
  assert.equal(riyadhYesterday(new Date('2027-03-01T03:00:00Z')), '2027-02-28');
});

test('the secret is compared whole: a prefix, a longer string or another is not it', () => {
  assert.equal(sameSecret(SECRET, SECRET), true);
  assert.equal(sameSecret(SECRET.slice(1), SECRET), false);
  assert.equal(sameSecret(`${SECRET}x`, SECRET), false);
  assert.equal(sameSecret('', SECRET), false);
});

test('the night route answers 404 with no secret set, 401 without the right header, and asks nothing', async () => {
  const lw = fakeLazywait({});
  let db = fakeDb([await target(FRESH)]);
  let r = await lazywait(await config(db, lw, null))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 404);
  for (const header of [{}, { 'x-lazywait-pull-secret': 'wrong' }, auth]) {
    db = fakeDb([await target(FRESH)]);
    r = await lazywait(await config(db, lw))(post('/pull', {}, header), deps(null));
    assert.equal(r.status, 401, JSON.stringify(header));
    assert.equal(db.calls.length, 0);
  }
  assert.equal(lw.tools.length, 0);
});

// --- the pull --------------------------------------------------------------------------

test('a pull reads every branch of yesterday and hands 0120 halalas, decimal text and the connection', async () => {
  const lw = fakeLazywait({ lwA: [ITEM, { ...ITEM, menu_item_id: 'mi_fries', units: -1, net_sales: -5.65 }] });
  const db = fakeDb([await target(FRESH)]);
  const r = await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 200);
  const body = await json(r);
  assert.equal(body['sales_day'], '2026-12-16');
  assert.deepEqual(body['pulls'], [{ brand_id: BRAND, outcome: 'imported', import_decision_id: D1 }]);
  const day = db.calls.find((c) => c.method === 'pullLazywaitDay')!.args[0] as PullDay;
  assert.equal(day.salesDay, '2026-12-16');
  assert.equal(day.connectionDecisionId, CONNECTION);
  assert.deepEqual(day.branches, [{ lazywait_branch_id: 'lwA', name_en: 'Al Jesh' }, { lazywait_branch_id: 'lwB', name_en: 'Nasserah' }]);
  assert.deepEqual(day.items, [
    { lazywait_branch_id: 'lwA', code: 'mi_strips', name: 'Strips meal', quantity: '3', amount_minor: 10435 },
    { lazywait_branch_id: 'lwA', code: 'mi_fries', name: 'Strips meal', quantity: '-1', amount_minor: -565 },
  ]);
  assert.notEqual(day.pullId, day.importDecisionId);
  // A fresh token is used as stored; nothing is refreshed or stored again.
  assert.equal(lw.tokenForms.length, 0);
  assert.ok(lw.bearer.every((b) => b === 'Bearer stored-access'));
  assert.equal(db.calls.some((c) => c.method === 'storeLazywaitTokens'), false);
});

test('CONTROL: only read-only tools are ever called', async () => {
  const lw = fakeLazywait({ lwA: [ITEM], lwB: [ITEM] });
  const db = fakeDb([await target(FRESH)]);
  await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.ok(lw.tools.length >= 3);
  for (const t of lw.tools) assert.ok((ONLY_TOOLS as readonly string[]).includes(t), t);
});

test('a token about to run out is refreshed, and the new pair stored sealed BEFORE it is used', async () => {
  const lw = fakeLazywait({});
  const order: string[] = [];
  const db = fakeDb([await target(STALE)], {
    storeLazywaitTokens: async () => { order.push(`stored after ${lw.bearer.length} MCP calls`); },
  });
  const c = await config(db, lw);
  await pullBrand(c, await target(STALE), '2026-12-16');
  assert.equal(lw.tokenForms.length, 1);
  assert.equal(lw.tokenForms[0]!.get('grant_type'), 'refresh_token');
  assert.equal(lw.tokenForms[0]!.get('refresh_token'), 'stored-refresh');
  assert.deepEqual(order, ['stored after 0 MCP calls']);
  const stored = db.calls.find((x) => x.method === 'storeLazywaitTokens')!.args[0] as { tokenSealed: string };
  assert.doesNotMatch(stored.tokenSealed, /access-1|refresh-1/, 'stored sealed, never in the clear');
  const opened = await open(c.key, BRAND, stored.tokenSealed);
  assert.equal(opened.refresh_token, 'refresh-1');
  assert.ok(lw.bearer.every((b) => b === 'Bearer access-1'));
});

test('a refresh refused is signed_out, recorded, and no MCP call is made', async () => {
  const lw = fakeLazywait({}, { tokenStatus: 400 });
  const db = fakeDb([]);
  const result = await pullBrand(await config(db, lw), await target(STALE), '2026-12-16');
  assert.deepEqual(result, { brand_id: BRAND, outcome: 'failed', reason: 'signed_out' });
  const failed = db.calls.find((c) => c.method === 'recordLazywaitPullFailure')!.args[0] as Record<string, string>;
  assert.equal(failed['reason'], 'signed_out');
  assert.equal(failed['salesDay'], '2026-12-16');
  assert.equal(lw.bearer.length, 0);
});

test('a refresh lost to another request reads the pair that request stored, and the night goes on', async () => {
  const lw = fakeLazywait({ lwA: [ITEM] }, { tokenStatus: 400 });
  const key = await sealKey(KEY_TEXT);
  const theirs = {
    ...(await target(STALE)), access_expires_at: FRESH,
    token_sealed: await seal(key, BRAND, { access_token: 'their-access', refresh_token: 'their-refresh', access_expires_at: FRESH }),
  };
  const mine = await target(STALE);
  let reads = 0;
  const db = fakeDb([], { lazywaitPullTargets: async () => (++reads === 1 ? [mine] : [theirs]) });
  const result = await pullBrand(await config(db, lw), mine, '2026-12-16');
  assert.equal(result.outcome, 'imported');
  assert.equal(db.calls.some((c) => c.method === 'storeLazywaitTokens'), false, 'the loser stores nothing');
  assert.ok(lw.bearer.length > 0 && lw.bearer.every((b) => b === 'Bearer their-access'));

  // CONTROL: nothing newer was stored, so the refusal stands.
  const alone = fakeDb([], { lazywaitPullTargets: async () => [mine] });
  const failed = await pullBrand(await config(alone, fakeLazywait({}, { tokenStatus: 400 })), mine, '2026-12-16');
  assert.equal(failed.reason, 'signed_out');
});

test('fifty items may be fifty of more: the day is refused as too_many_items, never imported short', async () => {
  const lw = fakeLazywait({ lwA: Array.from({ length: 50 }, (_, i) => ({ ...ITEM, menu_item_id: `mi_${i}` })) });
  const db = fakeDb([]);
  const result = await pullBrand(await config(db, lw), await target(FRESH), '2026-12-16');
  assert.equal(result.reason, 'too_many_items');
  assert.equal(db.calls.some((c) => c.method === 'pullLazywaitDay'), false);
});

test('Lazywait down or refusing is recorded in 0120\'s words', async () => {
  for (const [status, reason] of [[401, 'signed_out'], [500, 'lazywait_refused']] as const) {
    const db = fakeDb([]);
    const result = await pullBrand(await config(db, fakeLazywait({}, { mcpStatus: status })), await target(FRESH), '2026-12-16');
    assert.equal(result.reason, reason);
  }
  const db = fakeDb([]);
  const down: Fetch = async () => { throw new TypeError('network'); };
  const c = { ...await config(db, fakeLazywait({})), fetch: down };
  assert.equal((await pullBrand(c, await target(FRESH), '2026-12-16')).reason, 'lazywait_unreachable');
});

test('a day already pulled is said so and records no failure; an import refused is recorded', async () => {
  const lw = fakeLazywait({});
  let db = fakeDb([], { pullLazywaitDay: async () => { throw new Refusal('23505', 'pulled', 'ux_lazywait_pull_day_once', null, null, true); } });
  assert.deepEqual(await pullBrand(await config(db, lw), await target(FRESH), '2026-12-16'),
    { brand_id: BRAND, outcome: 'already_pulled' });
  assert.equal(db.calls.some((c) => c.method === 'recordLazywaitPullFailure'), false);
  db = fakeDb([], { pullLazywaitDay: async () => { throw new Refusal('23514', 'no', 'till_sales_row_is_canonical', null, null, true); } });
  assert.equal((await pullBrand(await config(db, lw), await target(FRESH), '2026-12-16')).reason, 'refused_by_import');
  assert.equal(db.calls.some((c) => c.method === 'recordLazywaitPullFailure'), true);
});

test('halalas are read through their two-place text, never multiplied as floats', () => {
  assert.equal(halalas(0.29), 29);
  assert.equal(halalas(104.35), 10435);
  assert.equal(halalas(-5.65), -565);
  assert.throws(() => halalas(1.234));
  assert.throws(() => halalas('1.00'));
});

// --- the console's routes ---------------------------------------------------------------

test('CONTROL: every console route acts as the token\'s person, whatever the body names', async () => {
  const lw = fakeLazywait({});
  const writes: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
    ['disconnectLazywait', '/disconnect', { decision_id: D1, brand_id: BRAND }],
    ['setLazywaitBranch', '/branches/lwA', { decision_id: D1, brand_id: BRAND, name_en: 'Al Jesh', name_ar: null,
      facility_id: BRANCH, expected_decision_id: null }],
  ];
  for (const [method, path, body] of writes) {
    const db = fakeDb([]);
    const r = await lazywait(await config(db, lw))(post(path, { ...body, actor_id: ADMIN }), deps(ACCOUNTANT));
    assert.equal(r.status, 200, path);
    const call = db.calls.find((c) => c.method === method)!;
    assert.equal(call.args[0], ACCOUNTANT, path);
    assert.doesNotMatch(JSON.stringify(call.args.slice(1)), new RegExp(ADMIN));
  }
  const db = fakeDb([]);
  const r = await lazywait(await config(db, lw))(get('/status'), deps(null));
  assert.equal(r.status, 401);
  assert.equal(db.calls.length, 0);
});

test('a branch decision states its facility and stamp: absent is a 400, null says none', async () => {
  const lw = fakeLazywait({});
  const body = { decision_id: D1, brand_id: BRAND, name_en: 'Al Jesh', name_ar: 'الجش', facility_id: null,
    expected_decision_id: null };
  for (const field of ['facility_id', 'expected_decision_id', 'name_ar']) {
    const db = fakeDb([]);
    const partial = Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));
    const r = await lazywait(await config(db, lw))(post('/branches/lwA', partial), deps(ACCOUNTANT));
    assert.equal(r.status, 400, field);
    assert.equal(db.calls.length, 0);
  }
  const db = fakeDb([]);
  const r = await lazywait(await config(db, lw))(post('/branches/lwA', body), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  const sent = db.calls[0]!.args[1] as Record<string, unknown>;
  assert.equal(sent['facilityId'], null, 'left out on purpose');
  assert.equal(sent['lazywaitBranchId'], 'lwA', 'named in the path');
  const bad = await lazywait(await config(fakeDb([]), lw))(post('/branches/lw%20A', body), deps(ACCOUNTANT));
  assert.equal(bad.status, 400);
});

test('connecting registers with an admitted redirect, exchanges the code, proves it and keeps it sealed', async () => {
  const lw = fakeLazywait({});
  const db = fakeDb([]);
  const c = await config(db, lw);
  const start = await lazywait(c)(post('/connect/start', {
    redirect_uri: `${ORIGIN}/lazywait/callback`, state: 's'.repeat(22), code_challenge: 'c'.repeat(43),
  }), deps(ADMIN));
  assert.equal(start.status, 200);
  const started = await json(start);
  assert.equal(started['client_id'], 'lwmcpc_test');
  const url = new URL(started['authorize_url'] as string);
  assert.equal(url.origin, 'https://apiv2.lazywait.com');
  assert.equal(url.searchParams.get('scope'), 'read');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');

  const elsewhere = await lazywait(c)(post('/connect/start', {
    redirect_uri: 'https://evil.example.test/cb', state: 's'.repeat(22), code_challenge: 'c'.repeat(43),
  }), deps(ADMIN));
  assert.equal(elsewhere.status, 400, 'a redirect to an origin not admitted is refused');

  const done = await lazywait(c)(post('/connect', {
    decision_id: D1, brand_id: BRAND, client_id: 'lwmcpc_test', code: 'lwmcp_code_x', code_verifier: 'v'.repeat(43),
    redirect_uri: `${ORIGIN}/lazywait/callback`,
  }), deps(ADMIN));
  assert.equal(done.status, 200);
  const answered = await json(done);
  assert.equal(answered['branch_count'], 2);
  assert.equal(lw.tokenForms[0]!.get('code_verifier'), 'v'.repeat(43));
  const call = db.calls.find((x) => x.method === 'connectLazywait')!;
  assert.equal(call.args[0], ADMIN);
  const input = call.args[1] as Record<string, string>;
  assert.doesNotMatch(JSON.stringify(input), /access-1|refresh-1/);
  assert.equal((await open(c.key, BRAND, input['tokenSealed']!)).access_token, 'access-1');
  assert.doesNotMatch(JSON.stringify(answered), /access-1|refresh-1/, 'no answer carries a token');
});

/** A connected brand's status row, made by the decision named. */
function statusRow(decision: string): LazywaitStatusRow {
  return {
    brand_id: BRAND, brand_name_en: 'Spicy Meal', brand_name_ar: 'سبايسي ميل', status: 'connected',
    client_id: 'lwmcpc_test', connected_by: ADMIN, connected_by_name_en: 'Admin', connected_by_name_ar: 'المدير',
    connected_at: '2026-12-17T01:00:00+00:00', as_of_decision_id: decision,
  };
}

test('a connect retried after a lost answer is already_recorded, and its code is not spent again', async () => {
  const body = {
    decision_id: D1, brand_id: BRAND, client_id: 'lwmcpc_test', code: 'lwmcp_code_x', code_verifier: 'v'.repeat(43),
    redirect_uri: `${ORIGIN}/lazywait/callback`,
  };
  const lw = fakeLazywait({});
  const recorded = fakeDb([], { lazywaitStatus: async () => [statusRow(D1)] });
  const retry = await lazywait(await config(recorded, lw))(post('/connect', body), deps(ADMIN));
  assert.equal(retry.status, 409);
  assert.equal((await json(retry))['status'], 'already_recorded');
  assert.equal(lw.tokenForms.length, 0, 'the code is not exchanged again');
  assert.equal(recorded.calls.some((x) => x.method === 'connectLazywait'), false);

  // CONTROL: another decision in force is no retry, and the code is exchanged.
  const other = fakeDb([], { lazywaitStatus: async () => [statusRow(CONNECTION)] });
  const fresh = await lazywait(await config(other, lw))(post('/connect', body), deps(ADMIN));
  assert.equal(fresh.status, 200);
  assert.equal(lw.tokenForms.length, 1);
});

test('a seal opened for another brand, or with another key, is refused', async () => {
  const c = await config(fakeDb([]), fakeLazywait({}));
  const sealed = await seal(c.key, BRAND, { access_token: 'a', refresh_token: 'r', access_expires_at: FRESH });
  await assert.rejects(open(c.key, BRANCH, sealed));
  await assert.rejects(open(await sealKey(Buffer.alloc(32, 8).toString('base64')), BRAND, sealed));
  await assert.rejects(sealKey(undefined));
  await assert.rejects(sealKey('short'));
});

test('ids minted for a pull are UUIDv7', () => {
  assert.match(uuidv7(NOW.getTime()), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

// --- the staff sync (ADR-0121) --------------------------------------------------------

const EMPLOYEE = { employee_id: 'emp_7', employee_number: '2001', name: 'Ali Cook', name_ar: 'علي',
                   branch_id: 'lwA', position: 'Cook', phone: '+966500000000', salary: 4000 };

test('the night syncs the staff list after the pulls, page by page, sending ids and names only', async () => {
  const lw = fakeLazywait({}, { staff: [
    { employees: [EMPLOYEE], next_cursor: '1' },
    { employees: [{ id: 8, employee_number: 2002, name_en: 'Sara', name_ar: null, branch_id: null }], next_cursor: null },
  ] });
  const db = fakeDb([await target(FRESH)]);
  const r = await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 200);
  const body = await json(r);
  assert.equal(body['staff'][0]['outcome'], 'synced');
  const methods = db.calls.map((c) => c.method);
  assert.ok(methods.lastIndexOf('pullLazywaitDay') < methods.indexOf('syncLazywaitStaff'), 'sales first, then staff');
  const sent = db.calls.find((c) => c.method === 'syncLazywaitStaff')!.args[0] as Record<string, unknown>;
  assert.equal(sent['connectionDecisionId'], CONNECTION);
  assert.deepEqual(sent['staff'], [
    { lazywait_employee_id: 'emp_7', employee_number: '2001', name_en: 'Ali Cook', name_ar: 'علي', lazywait_branch_id: 'lwA' },
    { lazywait_employee_id: '8', employee_number: '2002', name_en: 'Sara', name_ar: null, lazywait_branch_id: null },
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /966|4000/, 'no phone or salary crosses');
  assert.equal(lw.tools.filter((t) => t === 'search_employees').length, 2);
});

test('CONTROL: a page that cannot be read sends nothing, so nobody is switched off for it', async () => {
  const lw = fakeLazywait({}, { staff: [{ employees: [EMPLOYEE], next_cursor: '1' }, { nothing: true }] });
  const db = fakeDb([]);
  const result = await syncStaffBrand(await config(db, lw), await target(FRESH));
  assert.deepEqual(result, { brand_id: BRAND, outcome: 'failed', reason: 'lazywait_answer_unreadable' });
  assert.ok(!db.calls.some((c) => c.method === 'syncLazywaitStaff'));
  const failed = db.calls.find((c) => c.method === 'recordLazywaitStaffFailure')!.args[0] as Record<string, string>;
  assert.equal(failed['reason'], 'lazywait_answer_unreadable');
});

test('a list that never ends is too_many_staff, and a refusal by 0160 is recorded in its words', async () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ employee_id: `e${i}`, employee_number: String(i), name: 'x' }));
  const pages = Array.from({ length: 51 }, (_, p) => ({ employees: many.map((e) => ({ ...e, employee_id: `${e.employee_id}p${p}` })),
                                                       next_cursor: String(p + 1) }));
  let db = fakeDb([]);
  let result = await syncStaffBrand(await config(db, fakeLazywait({}, { staff: pages })), await target(FRESH));
  assert.equal(result.reason, 'too_many_staff');
  db = fakeDb([], { syncLazywaitStaff: async () => { throw new Refusal('23001', 'no', null, null, null); } });
  result = await syncStaffBrand(await config(db, fakeLazywait({})), await target(FRESH));
  assert.equal(result.reason, 'refused_by_identity');
});

test('an employee is read by its id, and one with no readable id is an answer this edge cannot read', () => {
  assert.equal(employeeOf({ employee_id: 'a-1', employee_number: ' 0042 ' }).employee_number, '0042');
  assert.equal(employeeOf({ employee_id: 'a-1', branch_id: 'not ok!' }).lazywait_branch_id, null);
  assert.throws(() => employeeOf({ name: 'no id' }));
  assert.throws(() => employeeOf({ employee_id: 'has space' }));
});

test('the staff syncs and their lines are read as the token\'s person', async () => {
  const db = fakeDb([]);
  const lw = fakeLazywait({});
  let r = await lazywait(await config(db, lw))(get(`/staff-syncs?brand_id=${BRAND}&actor_id=${ADMIN}`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  r = await lazywait(await config(db, lw))(get(`/staff-syncs/${D1}/lines`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]),
    [['lazywaitStaffSyncs', ACCOUNTANT], ['lazywaitStaffLines', ACCOUNTANT]]);
  assert.equal((db.calls[1]!.args[1]), D1);
  r = await lazywait(await config(db, lw))(get('/staff-syncs/not-a-uuid/lines'), deps(ACCOUNTANT));
  assert.equal(r.status, 400);
});

// --- the supplier sync (ADR-0140) -----------------------------------------------------

const SUPPLIER = { supplier_id: 'sup_3', name: 'Fresh Farms', name_ar: 'مزارع طازجة', approval_status: 'active',
                   payment_terms: 'Net 45', rating: 4, contact_name: 'Khalid', phone: '+966511111111',
                   email: 'k@example.test' };

test('the night syncs the active suppliers after the staff, page by page, sending ids, names and terms only', async () => {
  const lw = fakeLazywait({}, { suppliers: [
    { suppliers: [SUPPLIER], next_cursor: '1' },
    { suppliers: [{ id: 9, name_en: 'Gulf Pack', payment_terms_days: 30 },
                  { id: 'gone', name: 'Pending one', approval_status: 'pending_approval' }], next_cursor: null },
  ] });
  const db = fakeDb([await target(FRESH)]);
  const r = await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 200);
  const body = await json(r);
  assert.equal(body['suppliers'][0]['outcome'], 'synced');
  const methods = db.calls.map((c) => c.method);
  assert.ok(methods.indexOf('syncLazywaitStaff') < methods.indexOf('syncLazywaitSuppliers'), 'staff first, then suppliers');
  const sent = db.calls.find((c) => c.method === 'syncLazywaitSuppliers')!.args[0] as Record<string, unknown>;
  assert.equal(sent['connectionDecisionId'], CONNECTION);
  assert.deepEqual(sent['suppliers'], [
    { lazywait_supplier_id: 'sup_3', name_en: 'Fresh Farms', name_ar: 'مزارع طازجة', payment_terms_days: 45 },
    { lazywait_supplier_id: '9', name_en: 'Gulf Pack', name_ar: null, payment_terms_days: 30 },
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /Khalid|966|example/, 'no contact crosses');
  assert.equal(lw.tools.filter((t) => t === 'list_suppliers').length, 2);
});

test('CONTROL: a supplier page that cannot be read sends nothing, so nothing is retired for it', async () => {
  const lw = fakeLazywait({}, { suppliers: [{ suppliers: [SUPPLIER], next_cursor: '1' }, { nothing: true }] });
  const db = fakeDb([]);
  const result = await syncSuppliersBrand(await config(db, lw), await target(FRESH));
  assert.deepEqual(result, { brand_id: BRAND, outcome: 'failed', reason: 'lazywait_answer_unreadable' });
  assert.ok(!db.calls.some((c) => c.method === 'syncLazywaitSuppliers'));
  const failed = db.calls.find((c) => c.method === 'recordLazywaitSupplierFailure')!.args[0] as Record<string, string>;
  assert.equal(failed['reason'], 'lazywait_answer_unreadable');
});

test('a supplier list that never ends is too_many_suppliers, and a refusal by 0200 is recorded in its words', async () => {
  const pages = Array.from({ length: 21 }, (_, p) => ({
    suppliers: Array.from({ length: 100 }, (_, i) => ({ supplier_id: `s${i}p${p}`, name: 'x' })), next_cursor: String(p + 1) }));
  let db = fakeDb([]);
  let result = await syncSuppliersBrand(await config(db, fakeLazywait({}, { suppliers: pages })), await target(FRESH));
  assert.equal(result.reason, 'too_many_suppliers');
  db = fakeDb([], { syncLazywaitSuppliers: async () => { throw new Refusal('23001', 'no', null, null, null); } });
  result = await syncSuppliersBrand(await config(db, fakeLazywait({})), await target(FRESH));
  assert.equal(result.reason, 'refused_by_suppliers');
});

test('a supplier is read by its id, its terms only as whole days, and one not active is left out', () => {
  assert.equal(supplierOf({ supplier_id: 'a-1', payment_terms: '30 days' })!.payment_terms_days, 30);
  assert.equal(supplierOf({ supplier_id: 'a-1', payment_terms: 'Net 30 (EOM)' })!.payment_terms_days, null);
  assert.equal(supplierOf({ supplier_id: 'a-1', payment_terms_days: 30.5 })!.payment_terms_days, null);
  assert.equal(supplierOf({ supplier_id: 'a-1', payment_terms_days: 400 })!.payment_terms_days, null);
  assert.equal(supplierOf({ supplier_id: 'a-1', status: 'rejected' }), null);
  assert.equal(termsDays(0), 0);
  assert.throws(() => supplierOf({ name: 'no id' }));
  assert.throws(() => supplierOf({ supplier_id: 'has space' }));
});

test('the supplier syncs and their lines are read as the token\'s person', async () => {
  const db = fakeDb([]);
  const lw = fakeLazywait({});
  let r = await lazywait(await config(db, lw))(get(`/supplier-syncs?brand_id=${BRAND}&actor_id=${ADMIN}`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  r = await lazywait(await config(db, lw))(get(`/supplier-syncs/${D1}/lines`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]),
    [['lazywaitSupplierSyncs', ACCOUNTANT], ['lazywaitSupplierLines', ACCOUNTANT]]);
  r = await lazywait(await config(db, lw))(get('/supplier-syncs/not-a-uuid/lines'), deps(ACCOUNTANT));
  assert.equal(r.status, 400);
});

// --- the raw-material review list (ADR-0141) --------------------------------------------

const FLOUR_AT_A = { raw_material_id: 'rm_flour', name: 'Flour', name_ar: 'طحين', unit: 'kg', level: 'raw_material',
                     branch_id: 'lwA', quantity: 12.5, alert_level: 5 };
const FLOUR_AT_B = { ...FLOUR_AT_A, branch_id: 'lwB', quantity: 3 };

test('the night reads the raw materials last, page by page, one row per raw material, ids, names and unit only', async () => {
  const lw = fakeLazywait({}, { stock: [
    { stock_levels: [FLOUR_AT_A, { source_id: 7, name_en: 'Oil', unit: { name: 'L' }, quantity: 1 }], next_cursor: '1' },
    { stock_levels: [FLOUR_AT_B, { id: 'x', level: 'addon', name: 'Cheese' }], next_cursor: null },
  ] });
  const db = fakeDb([await target(FRESH)]);
  const r = await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 200);
  const body = await json(r);
  assert.equal(body['raw_materials'][0]['outcome'], 'synced');
  const methods = db.calls.map((c) => c.method);
  assert.ok(methods.indexOf('syncLazywaitSuppliers') < methods.indexOf('syncLazywaitRawMaterials'), 'suppliers, then raw materials');
  const sent = db.calls.find((c) => c.method === 'syncLazywaitRawMaterials')!.args[0] as Record<string, unknown>;
  assert.deepEqual(sent['materials'], [
    { lazywait_raw_material_id: 'rm_flour', name_en: 'Flour', name_ar: 'طحين', unit_name: 'kg' },
    { lazywait_raw_material_id: '7', name_en: 'Oil', name_ar: null, unit_name: 'L' },
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /quantity|12\.5|lwA/, 'no quantity or place crosses');
  assert.equal(lw.tools.filter((t) => t === 'get_stock_levels').length, 2);
});

test('CONTROL: a raw-material page that cannot be read sends nothing, and the night is recorded failed', async () => {
  const lw = fakeLazywait({}, { stock: [{ stock_levels: [FLOUR_AT_A], next_cursor: '1' }, { nothing: true }] });
  const db = fakeDb([]);
  const result = await syncRawMaterialsBrand(await config(db, lw), await target(FRESH));
  assert.deepEqual(result, { brand_id: BRAND, outcome: 'failed', reason: 'lazywait_answer_unreadable' });
  assert.ok(!db.calls.some((c) => c.method === 'syncLazywaitRawMaterials'));
  const failed = db.calls.find((c) => c.method === 'recordLazywaitRawMaterialFailure')!.args[0] as Record<string, string>;
  assert.equal(failed['reason'], 'lazywait_answer_unreadable');
});

test('a raw-material list past 200 pages is too_many_raw_materials', async () => {
  const pages = Array.from({ length: 201 }, (_, p) => ({
    stock_levels: [{ raw_material_id: `r${p}`, name: 'x' }], next_cursor: String(p + 1) }));
  const db = fakeDb([]);
  const result = await syncRawMaterialsBrand(await config(db, fakeLazywait({}, { stock: pages })), await target(FRESH));
  assert.equal(result.reason, 'too_many_raw_materials');
});

test('a raw material is read by its id, and a row of another level is left out', () => {
  assert.deepEqual(rawMaterialOf({ source_id: 'a-1', name: '  Salt ', uom: 'g' }),
    { lazywait_raw_material_id: 'a-1', name_en: 'Salt', name_ar: null, unit_name: 'g' });
  assert.equal(rawMaterialOf({ id: 'a-1', level: 'item' }), null);
  assert.throws(() => rawMaterialOf({ name: 'no id' }));
  assert.throws(() => rawMaterialOf({ raw_material_id: 'has space' }));
});

const REVIEW = '01936f00-0000-7000-8000-0000000fc010';
const ITEM_ID = '01936f00-0000-7000-8000-0000000fc011';

test('a review is the token\'s person\'s; only an added item\'s fields pass, and only a link or an addition names an item', async () => {
  const db = fakeDb([]);
  const lw = fakeLazywait({});
  const added = {
    decision_id: REVIEW, brand_id: BRAND, expected_decision_id: null, outcome: 'added', item_id: ITEM_ID,
    code: 'LW-FLOUR', item_kind: 'raw_ingredient', base_unit_key: 'kg', name_en: 'Flour', name_ar: 'طحين',
    pack_unit_key: 'sack', pack_factor: '25', reason: null, actor_id: ACCOUNTANT,
  };
  let r = await lazywait(await config(db, lw))(post('/raw-materials/rm_flour/review', added), deps(ADMIN));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls[0], { method: 'reviewLazywaitRawMaterial', args: [ADMIN, {
    decisionId: REVIEW, brandId: BRAND, lazywaitRawMaterialId: 'rm_flour', expectedDecisionId: null, outcome: 'added',
    itemId: ITEM_ID, reason: null,
    item: { code: 'LW-FLOUR', itemKind: 'raw_ingredient', baseUnitKey: 'kg', nameEn: 'Flour', nameAr: 'طحين',
            packUnitKey: 'sack', packFactor: '25' },
  }] });
  r = await lazywait(await config(db, lw))(post('/raw-materials/rm_flour/review',
    { ...added, outcome: 'skipped', expected_decision_id: D1 }), deps(ADMIN));
  assert.equal(r.status, 200);
  const skipped = db.calls[1]!.args[1] as Record<string, unknown>;
  assert.equal(skipped['itemId'], null);
  assert.equal(skipped['item'], null);
  assert.equal(skipped['expectedDecisionId'], D1);
});

test('CONTROL: a review missing its stamp or reason, a factor as a number or an unknown outcome is a 400', async () => {
  const db = fakeDb([]);
  const lw = fakeLazywait({});
  const body = { decision_id: REVIEW, brand_id: BRAND, expected_decision_id: null, outcome: 'skipped', reason: null };
  const { expected_decision_id: _e, ...noStamp } = body;
  const { reason: _r, ...noReason } = body;
  for (const b of [noStamp, noReason, { ...body, outcome: 'deleted' },
                   { ...body, outcome: 'added', item_id: ITEM_ID, code: 'A', item_kind: 'raw_ingredient',
                     base_unit_key: 'kg', name_en: 'A', name_ar: 'ا', pack_unit_key: 'sack', pack_factor: 25 }]) {
    const r = await lazywait(await config(db, lw))(post('/raw-materials/rm_flour/review', b), deps(ADMIN));
    assert.equal(r.status, 400, JSON.stringify(b));
  }
  const r = await lazywait(await config(db, lw))(post('/raw-materials/has%20space/review', body), deps(ADMIN));
  assert.equal(r.status, 400);
  assert.equal(db.calls.length, 0);
});

test('the review list and the raw-material syncs are read as the token\'s person', async () => {
  const db = fakeDb([]);
  const lw = fakeLazywait({});
  let r = await lazywait(await config(db, lw))(get(`/raw-materials?brand_id=${BRAND}`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  r = await lazywait(await config(db, lw))(get(`/raw-material-syncs?brand_id=${BRAND}`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]),
    [['lazywaitRawMaterials', ACCOUNTANT], ['lazywaitRawMaterialSyncs', ACCOUNTANT]]);
});

// --- the menu, ready for mapping (ADR-0146) ---------------------------------------------

test('the night reads the menu last; only an item\'s id, names, category and price cross, the price in halalas', async () => {
  const asked: Record<string, unknown>[] = [];
  const lw = fakeLazywait({}, { menu: (args) => {
    asked.push(args);
    return { items: [
      { menu_item_id: 'mi_strips', name: 'Strips meal', name_ar: 'وجبة ستربس', category: { id: 'c1', name: 'Meals' },
        price: '23.00', sizes: [{ name: 'L', price: 26 }], image_url: 'https://x/y.png' },
      { id: 42, name_en: 'Tea', category_name: 'Drinks', category_id: 'c2', price: 4.5 },
      { id: 'mi_box', name: 'Family box', sizes: [{ name: 'S', price: 50 }] },
      { name: 'no id' },
    ] };
  } });
  const db = fakeDb([await target(FRESH)]);
  const r = await lazywait(await config(db, lw))(post('/pull', {}, { 'x-lazywait-pull-secret': SECRET }), deps(null));
  assert.equal(r.status, 200);
  const body = await json(r);
  assert.equal(body['menu'][0]['outcome'], 'synced');
  assert.equal(body['menu'][0]['capped'], false);
  const methods = db.calls.map((c) => c.method);
  assert.ok(methods.indexOf('syncLazywaitRawMaterials') < methods.indexOf('syncLazywaitMenu'), 'raw materials, then the menu');
  const sent = db.calls.find((c) => c.method === 'syncLazywaitMenu')!.args[0] as Record<string, unknown>;
  assert.deepEqual(sent['items'], [
    { menu_item_id: 'mi_strips', name_en: 'Strips meal', name_ar: 'وجبة ستربس', category_name: 'Meals', price_minor: 2300 },
    { menu_item_id: '42', name_en: 'Tea', name_ar: null, category_name: 'Drinks', price_minor: 450 },
    { menu_item_id: 'mi_box', name_en: 'Family box', name_ar: null, category_name: null, price_minor: null },
  ]);
  assert.equal(sent['capped'], false);
  assert.doesNotMatch(JSON.stringify(sent), /sizes|image|png/, 'no size or picture crosses');
  assert.deepEqual(asked, [{ limit: 100 }], 'one search, unfiltered, when it is not full');
});

test('CONTROL: a full answer is followed by one search per category, and a full one there says capped', async () => {
  const full = (prefix: string, category: string) =>
    Array.from({ length: 100 }, (_, n) => ({ id: `${prefix}${n}`, name: `Dish ${n}`, category_id: category }));
  const asked: Record<string, unknown>[] = [];
  const lw = fakeLazywait({}, { menu: (args) => {
    asked.push(args);
    if (args['category_id'] === undefined) return { items: [...full('a', 'c1').slice(0, 60), ...full('b', 'c2').slice(0, 40)] };
    if (args['category_id'] === 'c1') return { items: full('a', 'c1') };
    return { items: full('b', 'c2').slice(0, 70) };
  } });
  const db = fakeDb([]);
  const result = await syncMenuBrand(await config(db, lw), await target(FRESH));
  assert.equal(result.outcome, 'synced');
  assert.equal(result.capped, true, 'the first answer was full, so the menu may hold more than was read');
  assert.deepEqual(asked.map((a) => a['category_id'] ?? '-'), ['-', 'c1', 'c2']);
  const sent = db.calls.find((c) => c.method === 'syncLazywaitMenu')!.args[0] as Record<string, unknown>;
  assert.equal((sent['items'] as unknown[]).length, 170, 'each item once');
  assert.equal(sent['capped'], true);
});

test('CONTROL: a menu answer that cannot be read sends nothing, and the night is recorded failed', async () => {
  const db = fakeDb([]);
  const result = await syncMenuBrand(await config(db, fakeLazywait({}, { menu: () => ({ nothing: true }) })),
    await target(FRESH));
  assert.deepEqual(result, { brand_id: BRAND, outcome: 'failed', reason: 'lazywait_answer_unreadable' });
  assert.ok(!db.calls.some((c) => c.method === 'syncLazywaitMenu'));
  const failed = db.calls.find((c) => c.method === 'recordLazywaitMenuFailure')!.args[0] as Record<string, string>;
  assert.equal(failed['reason'], 'lazywait_answer_unreadable');
});

test('a menu price is read by its digits, and one that is not a plain price is left out, never guessed', () => {
  assert.equal(menuPrice(23), 2300);
  assert.equal(menuPrice(0.29), 29);
  assert.equal(menuPrice('18.5'), 1850);
  assert.equal(menuPrice(' 7 '), 700);
  for (const v of [-1, 1.234, '1,50', 'SAR 5', '', null, undefined, { amount: 5 }, 2_000_000]) {
    assert.equal(menuPrice(v), null, JSON.stringify(v));
  }
  assert.equal(menuItemOf({ id: 'has space', name: 'x' }), null);
  assert.deepEqual(menuItemOf({ item_id: 'm-1', name: '  Fries ', category: 'Sides', base_price: '9' }),
    { item: { menu_item_id: 'm-1', name_en: 'Fries', name_ar: null, category_name: 'Sides', price_minor: 900 }, category_id: null });
});

test('a menu item as Lazywait states it: both names under names, and the price of its one size', () => {
  const row = (prices: unknown) => ({ menu_item_id: '0R6N4RyIRurvqwePjNpS', name: 'Hummus', names: { ar: 'حمص', en: 'Hummus' },
    category_id: 'b7JNTMOlV50VrdtDJwyS', category: 'Side dishes', is_active: true, prices, branch_ids: ['b1'] });
  assert.deepEqual(menuItemOf(row([{ price_id: 'p1', size: 'Plate', price: 6.09 }])),
    { item: { menu_item_id: '0R6N4RyIRurvqwePjNpS', name_en: 'Hummus', name_ar: 'حمص', category_name: 'Side dishes', price_minor: 609 },
      category_id: 'b7JNTMOlV50VrdtDJwyS' });
  assert.equal(menuItemOf(row([{ size: 'S', price: 5 }, { size: 'L', price: 8 }]))!.item.price_minor, null,
    'CONTROL: two sizes are two prices, and neither is the item\'s');
  assert.equal(menuItemOf(row([]))!.item.price_minor, null);
});

test('the menu syncs are read as the token\'s person', async () => {
  const db = fakeDb([]);
  const r = await lazywait(await config(db, fakeLazywait({})))(get(`/menu-syncs?brand_id=${BRAND}`), deps(ACCOUNTANT));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [['lazywaitMenuSyncs', ACCOUNTANT]]);
});

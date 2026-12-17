/**
 * The roles and people functions end to end: the real routers, the real driver, 0060's routes and
 * reads, as the signed-in administrator makes a role, changes what it may do, gives it to a
 * cashier at WH-001 and takes it back, then retires it (ADR-0070).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK. A cashier, who holds no
 * identity administration, is refused every route. The rollback is checked.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb } from '../db.ts';
import { roles } from '../../_shared/roles.ts';
import { people } from '../../_shared/people.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const WH = '01936f00-0000-7000-8000-000000000403';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const adminUrl = Deno.env.get('ERP_TEST_ADMIN_URL');
if (adminUrl === undefined) throw new Error('ERP_TEST_ADMIN_URL is not set: point it at a local stack');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(adminUrl).hostname)) {
  throw new Error('refusing a database that is not on this machine');
}

const call = (fn: string, token: string, method: string, path: string, body?: unknown) =>
  new Request(`http://edge.test/functions/v1/${fn}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** erp_edge's connection string, with a password set for the run and cleared after it. */
async function asErpEdge<T>(run: (url: string) => Promise<T>): Promise<T> {
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  const password = crypto.randomUUID();
  await owner.unsafe(`alter role erp_edge password '${password}'`);
  const edgeUrl = new URL(adminUrl!);
  edgeUrl.username = 'erp_edge';
  edgeUrl.password = password;
  try {
    return await run(edgeUrl.toString());
  } finally {
    await owner.unsafe('alter role erp_edge password null');
    await owner.end();
  }
}

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

class Rollback extends Error {}

Deno.test('every roles and people route, as erp_edge, through the routers and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const id = () => crypto.randomUUID();
  const key = 'deno_check_role';
  try {
    await edge.begin(async (tx) => {
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      // The seed gives the administrator no PIN (0015): one is set inside the rolled-back transaction.
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the seeded administrator signs in');
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the seeded cashier signs in');
      const through = async (token: string, fn: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const router = fn === 'roles' ? roles : people;
            const response = await router(call(fn, token, method, path, body), { ...deps, db: makeDb(sp) });
            const answer = { http: response.status, body: await response.json() as Row };
            if (answer.http >= 400) throw Object.assign(new Error('refused'), { answer });
            return answer;
          });
        } catch (error) {
          const answer = (error as { answer?: { http: number; body: Row } }).answer;
          if (answer !== undefined) return answer;
          throw error;
        }
      };
      const as = (token: string) => ({
        roles: (method: string, path: string, body?: unknown) => through(token, 'roles', method, path, body),
        people: (method: string, path: string, body?: unknown) => through(token, 'people', method, path, body),
      });
      const a = as(admin.token);
      const role = async () => ((await a.roles('GET', '')).body.roles as Row[]).find((r) => r.role_key === key);

      const created = id();
      await t.step('a role is made with what it starts with', async () => {
        const made = await a.roles('POST', '', {
          decision_id: created, role_key: key, name_en: 'Deno check', name_ar: 'فحص دينو', reason: 'testing',
          permissions: [{ capability_key: 'inventory.items', action: 'read' }],
        });
        equal([made.http, made.body.decision_id], [200, created], 'made');
        const r = await role();
        equal([r?.name_en, r?.status, r?.permissions], ['Deno check', 'active', [{ action: 'read', capability_key: 'inventory.items' }]], 'listed (jsonb orders keys by length)');
        const again = await a.roles('POST', '', {
          decision_id: created, role_key: key, name_en: 'Deno check', name_ar: 'فحص دينو', reason: 'testing', permissions: [],
        });
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'role_decision_pkey'], 'a retry');
      });

      await t.step('what it may do changes, grants and revokes in one decision', async () => {
        const changed = await a.roles('POST', `/${key}/permissions`, {
          decision_id: id(), reason: 'testing',
          granted: [{ capability_key: 'inventory.items', action: 'write' }], revoked: [{ capability_key: 'inventory.items', action: 'read' }],
        });
        equal(changed.http, 200, 'changed');
        equal((await role())?.permissions, [{ action: 'write', capability_key: 'inventory.items' }], 'as changed');
        const same = await a.roles('POST', `/${key}/permissions`, {
          decision_id: id(), reason: 'testing', granted: [{ capability_key: 'inventory.items', action: 'write' }], revoked: [],
        });
        equal([same.http, same.body.constraint], [422, 'role_permission_unchanged'], 'already held');
        const history = await a.roles('GET', `/${key}/history`);
        equal((history.body.decisions as Row[]).map((d) => d.kind), ['permissions_changed', 'role_created'], 'newest first');
        const admin_ = await a.roles('POST', '/administrator/permissions', {
          decision_id: id(), reason: 'testing', granted: [], revoked: [{ capability_key: 'platform.identity_admin', action: 'write' }],
        });
        equal([admin_.http, admin_.body.constraint], [422, 'role_keeps_its_administration'], 'the Administrator keeps its administration');
      });

      await t.step('it is given to a person at a facility, and taken back', async () => {
        const grant = id();
        const given = await a.people('POST', `/${CASHIER}/roles/grant`, { decision_id: grant, role_key: key, facility_id: WH, reason: 'testing' });
        equal(given.http, 200, 'given');
        const person = ((await a.people('GET', '')).body.people as Row[]).find((p) => p.person_id === CASHIER);
        equal((person?.roles as Row[]).filter((r) => r.role_key === key).map((r) => r.facility_id), [WH], 'held at WH-001');
        const again = await a.people('POST', `/${CASHIER}/roles/grant`, { decision_id: grant, role_key: key, facility_id: WH, reason: 'testing' });
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'identity_decision_pkey'], 'a retry');
        const retire = await a.roles('POST', `/${key}/retire`, { decision_id: id(), reason: 'testing' });
        equal([retire.http, retire.body.constraint], [422, 'role_is_held'], 'not retired while held');
        const taken = await a.people('POST', `/${CASHIER}/roles/revoke`, { decision_id: id(), role_key: key, facility_id: WH, reason: 'testing' });
        equal(taken.http, 200, 'taken back');
      });

      await t.step('once nobody holds it, it is retired, and given to nobody again', async () => {
        equal((await a.roles('POST', `/${key}/retire`, { decision_id: id(), reason: 'testing' })).http, 200, 'retired');
        equal((await role())?.status, 'retired', 'listed retired');
        const given = await a.people('POST', `/${CASHIER}/roles/grant`, { decision_id: id(), role_key: key, facility_id: null, reason: 'testing' });
        equal([given.http, given.body.constraint], [422, 'role_is_retired'], 'refused');
      });

      await t.step('someone without identity administration is refused every route', async () => {
        const c = as(cashier.token);
        for (const answer of [
          await c.roles('GET', ''), await c.people('GET', ''),
          await c.roles('POST', '', { decision_id: id(), role_key: 'x_role', name_en: 'x', name_ar: 'x', reason: 'r', permissions: [] }),
          await c.people('POST', `/${CASHIER}/roles/grant`, { decision_id: id(), role_key: 'accountant', facility_id: null, reason: 'r' }),
        ]) {
          equal([answer.http, answer.body.status], [403, 'forbidden'], 'forbidden');
        }
      });

      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await edge.end();
  }
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  try {
    const [left] = await owner`select count(*)::int as n from erp.role where role_key = ${key}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

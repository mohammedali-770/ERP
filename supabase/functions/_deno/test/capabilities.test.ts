/**
 * The capabilities function end to end: the real router, the real driver, 0172's routes, as the
 * signed-in administrator opens a capability nobody decided, is told a stale form and a retry
 * apart, and reads the decision back with their name on it (ADR-0130 §6).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK. A cashier, who holds no
 * capability administration, is refused every route. The rollback is checked.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb } from '../db.ts';
import { capabilities } from '../../_shared/capabilities.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const KEY = 'hr.payroll';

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

const call = (token: string, method: string, path: string, body?: unknown) =>
  new Request(`http://edge.test/functions/v1/capabilities${path}`, {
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

Deno.test('every capabilities route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const id = () => crypto.randomUUID();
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
      const through = async (token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await capabilities(call(token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const a = (method: string, path: string, body?: unknown) => through(admin.token, method, path, body);
      const decision = id();

      await t.step('the list shows a capability nobody decided as hidden, with no stamp', async () => {
        const list = await a('GET', '');
        equal(list.http, 200, 'listed');
        const row = (list.body['capabilities'] as Row[]).find((c) => c['capability_key'] === KEY);
        equal([row?.['state'], row?.['decision_id']], ['hidden', null], KEY);
        assert((list.body['facilities'] as Row[]).length > 0, 'and the open facilities a state may be set at');
      });

      await t.step('opened organisation-wide against no stamp, and a retry is a retry', async () => {
        const body = { decision_id: decision, facility_id: null, state: 'pilot', expected_decision_id: null, reason: 'Release 1.' };
        equal((await a('POST', `/${KEY}/state`, body)).http, 200, 'opened');
        const again = await a('POST', `/${KEY}/state`, body);
        equal([again.http, again.body['status']], [409, 'already_recorded'], 'the same request again');
      });

      await t.step('a form that read no decision is now stale, and a state in force is refused by name', async () => {
        const stale = await a('POST', `/${KEY}/state`,
          { decision_id: id(), facility_id: null, state: 'enabled', expected_decision_id: null, reason: 'Late.' });
        equal([stale.http, stale.body['status']], [409, 'stale'], 'stale');
        const same = await a('POST', `/${KEY}/state`,
          { decision_id: id(), facility_id: null, state: 'pilot', expected_decision_id: decision, reason: 'Again.' });
        equal([same.http, same.body['constraint']], [422, 'capability_state_unchanged'], 'unchanged');
      });

      await t.step('its history names the administrator', async () => {
        const history = await a('GET', `/${KEY}/history`);
        const first = (history.body['decisions'] as Row[])[0];
        equal([first?.['decision_id'], first?.['state'], first?.['actor_type']], [decision, 'pilot', 'administrator'], 'history');
      });

      await t.step('the cashier is refused every route', async () => {
        for (const answer of [
          await through(cashier.token, 'GET', ''),
          await through(cashier.token, 'GET', `/${KEY}/history`),
          await through(cashier.token, 'POST', `/${KEY}/state`,
            { decision_id: id(), facility_id: null, state: 'hidden', expected_decision_id: decision, reason: 'r' }),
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
    const [left] = await owner`select count(*)::int as n from erp.capability_decision where capability_key = ${KEY}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

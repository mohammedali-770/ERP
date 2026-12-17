/**
 * The preferences function end to end: the real router, the real driver, 0035's route and
 * read, as a signed-in BR-001 cashier saves their own language and favourite screens.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the cashier, who holds
 * no capability that touches this, reads nothing saved, sets English, stars two screens and
 * unstars one; a retry is a retry, a change that changes nothing is refused by name, and a
 * body naming the administrator changes only the cashier's own. The rollback is checked.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb } from '../db.ts';
import { preferences } from '../../_shared/preferences.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';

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
  new Request(`http://edge.test/functions/v1/preferences${path}`, {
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

Deno.test('every preferences route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the seeded cashier signs in');
      const through = async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await preferences(call(cashier.token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const read = async () => (await through('GET', '')).body.preferences as Row;

      await t.step('nothing saved reads as no language and no favourites', async () => {
        equal(await read(), { language: null, favourites: [], as_of_decision_id: null }, 'empty');
      });

      const english = id();
      await t.step('a language and favourites are saved, for the token\'s person alone', async () => {
        const set = await through('POST', '/language', { decision_id: english, language: 'en', person_id: ADMIN });
        equal([set.http, set.body.decision_id], [200, english], 'English');
        equal((await through('POST', '/favourites/items', { decision_id: id(), starred: true })).http, 200, 'items starred');
        equal((await through('POST', '/favourites/current_stock', { decision_id: id(), starred: true })).http, 200, 'stock starred');
        equal((await through('POST', '/favourites/items', { decision_id: id(), starred: false })).http, 200, 'items unstarred');
        const p = await read();
        equal([p.language, p.favourites], ['en', ['current_stock']], 'the cashier\'s own');
        const [admin] = await tx`select count(*)::int as n from erp.person_preference where person_id = ${ADMIN}::uuid`;
        equal(admin?.['n'], 0, 'and nobody else\'s');
        const [mine] = await tx`select count(*)::int as n from erp.person_preference where person_id = ${CASHIER}::uuid`;
        equal(mine?.['n'], 1, 'one row, the cashier\'s');
      });

      await t.step('a retry is a retry, and a change that changes nothing is refused by name', async () => {
        const again = await through('POST', '/language', { decision_id: english, language: 'en' });
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'person_preference_decision_pkey'], 'retry');
        const same = await through('POST', '/language', { decision_id: id(), language: 'en' });
        equal([same.http, same.body.constraint], [422, 'person_preference_unchanged'], 'already English');
        const unstar = await through('POST', '/favourites/payroll', { decision_id: id(), starred: false });
        equal([unstar.http, unstar.body.constraint], [422, 'person_preference_unchanged'], 'not a favourite');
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
    const [left] = await owner`select count(*)::int as n from erp.person_preference_decision where person_id = ${CASHIER}::uuid`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

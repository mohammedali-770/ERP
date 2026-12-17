/**
 * The requests function end to end: the real router, the real driver, 0091's routes and reads
 * (ADR-0101).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As messages.test.ts, two parts, against the synthetic seed (0092):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads the seed's request,
 *      given to them, from their branch.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the cashier asks the
 *      administrator for something, is answered a retry as one; the administrator marks it done;
 *      the cashier reopens it and cancels it, and it takes no more. The rollback is checked
 *      afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { requests } from '../../_shared/requests.ts';
import { notifications } from '../../_shared/notifications.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
/** The seed's request: the warehouse manager asks Cashier One to count the freezer (0092). */
const SEEDED = '01936f00-0000-7000-8000-0000000e9940';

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
  new Request(`http://edge.test/functions/v1/requests${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads the request given to them', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const list = await requests(call(signedIn.token, 'GET', `?facility_id=${BRANCH_ONE}`), deps);
    const body = await list.json() as Row;
    equal(list.status, 200, 'read');
    equal((body.mine as Row[]).map((r) => r.request_id), [SEEDED], 'the seed\'s request is theirs');
    const one = await requests(call(signedIn.token, 'GET', `/${SEEDED}?facility_id=${BRANCH_ONE}`), deps);
    const request = (await one.json() as Row).request as Row;
    equal([request.status, request.about_path], ['open', '#stock'], 'open, about the stock page');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('requests, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const title = `Integration ${crypto.randomUUID().slice(0, 8)}`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the administrator signs in');
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the cashier signs in');
      const through = async (token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await requests(call(token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const request = id();

      await t.step('the cashier asks the administrator, and a retry is answered as one', async () => {
        const raise = { facility_id: BRANCH_ONE, decision_id: id(), request_id: request, title, owner_id: ADMIN,
                        due_on: '2099-01-01', about_screen: 'stock', about_path: '#stock' };
        equal((await through(cashier.token, 'POST', '', raise)).http, 200, 'raised');
        const again = await through(cashier.token, 'POST', '', raise);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'request_decision_pkey'], 'retry');
      });

      await t.step('the bell tells the administrator, by the request\'s id and title, with no facility (0092)', async () => {
        const response = await notifications(new Request('http://edge.test/functions/v1/notifications', {
          method: 'GET', headers: { authorization: `Bearer ${admin.token}` },
        }), { ...deps, db: makeDb(tx) });
        const rows = ((await response.json()) as Row).notifications as Row[];
        const given = rows.find((n) => n.kind === 'request_given' && n.request?.request_id === request);
        assert(given !== undefined, 'request_given is on the bell');
        equal([given.facility_id, given.request.title], [null, title], 'no facility; its title read now');
      });

      await t.step('only its owner marks it done', async () => {
        const notOwner = await through(cashier.token, 'POST', `/${request}/done`, { facility_id: BRANCH_ONE, decision_id: id(), note: null });
        equal([notOwner.http, notOwner.body.constraint], [422, 'request_done_by_its_owner'], 'the raiser may not');
        equal((await through(admin.token, 'POST', `/${request}/done`, { facility_id: null, decision_id: id(), note: 'Synthetic: done.' })).http,
          200, 'the owner marks it done');
      });

      await t.step('its raiser reopens and cancels it, and it takes no more', async () => {
        equal((await through(cashier.token, 'POST', `/${request}/reopen`,
          { facility_id: BRANCH_ONE, decision_id: id(), reason: 'Synthetic: not yet.' })).http, 200, 'reopened');
        equal((await through(cashier.token, 'POST', `/${request}/cancel`,
          { facility_id: BRANCH_ONE, decision_id: id(), reason: 'Synthetic: no longer needed.' })).http, 200, 'cancelled');
        const late = await through(admin.token, 'POST', `/${request}/done`, { facility_id: null, decision_id: id(), note: null });
        equal([late.http, late.body.constraint], [422, 'request_is_open'], 'refused by name');
        const read = await through(cashier.token, 'GET', `/${request}?facility_id=${BRANCH_ONE}`);
        equal((read.body.request.history as Row[]).length, 4, 'raised, done, reopened, cancelled');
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
    const [left] = await owner`select count(*)::int as n from erp.request where title = ${title}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

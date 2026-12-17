/**
 * The deliveries function end to end: the real router, the real driver, 0080's routes and reads.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As maintenance.test.ts, two parts, against the synthetic seed (0098):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no delivery board and
 *      gives no order to a driver.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the warehouse
 *      manager approves BR-001's pending order, gives it to driver one at the place their usual
 *      route holds, and is answered a retry as one; the board and the picking sheet hold it. A
 *      route set against a stamp no longer in force is stale. The order is dispatched; driver one
 *      reads it among their own stops, loads it, is refused Delivered from far away, and is
 *      delivered from inside BR-001's area. Driver two is told it does not exist. The
 *      performance read counts it. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { deliveries } from '../../_shared/deliveries.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const PENDING_ORDER = '01936f00-0000-7000-8000-000000006402';
const PENDING_LINES = '01936f00-0000-7000-8000-000000006303';
const DRIVER_ONE = '01936f00-0000-7000-8000-0000000e8001';
const DRIVER_TWO = '01936f00-0000-7000-8000-0000000e8002';
const ROUTE_STAMP = '01936f00-0000-7000-8000-0000000e8031';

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
  new Request(`http://edge.test/functions/v1/deliveries${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads no delivery board and gives no order to a driver', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const board = await deliveries(call(signedIn.token, 'GET', `/board?run_date=2026-12-18`), deps);
    equal([board.status, (await board.json()).status], [403, 'forbidden'], 'no board');
    const give = await deliveries(call(signedIn.token, 'POST', `/orders/${PENDING_ORDER}/assign`, {
      decision_id: crypto.randomUUID(), facility_id: null, driver_id: DRIVER_ONE, run_date: '2026-12-18', stop_no: null,
      note: null,
    }), deps);
    equal([give.status, (await give.json()).status], [403, 'forbidden'], 'a cashier gives no order out');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('an order given to a driver, loaded and delivered, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const note = `Integration test ${crypto.randomUUID().slice(0, 8)}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      for (const [person, pin] of [[DRIVER_ONE, '120000'], [DRIVER_TWO, '120100'], [MANAGER, '100904']] as const) {
        await tx`select erp.set_pin(${id()}::uuid, ${person}::uuid, ${pin}, 'Integration test.', ${ADMIN}::uuid, now())`;
      }
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const token = async (number: string, pin: string) => {
        const answer = await db.signIn(number, pin, testSource());
        assert(answer.status === 'ok', `${number} signs in`);
        return answer.token;
      };
      const [manager, one, two] = [await token('1004', '100904'), await token('1200', '120000'), await token('1201', '120100')];
      const through = async (who: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await deliveries(call(who, method, path, body), { ...deps, db: makeDb(sp) });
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
      const [today] = await tx`select ((now() at time zone 'Asia/Riyadh')::date)::text as d`;
      const day = today!['d'] as string;
      await tx`select erp.approve_branch_order(${id()}::uuid, ${WAREHOUSE}::uuid, ${PENDING_ORDER}::uuid,
        ${PENDING_LINES}::uuid, null, null, ${MANAGER}::uuid, now())`;
      const assign = { decision_id: id(), facility_id: WAREHOUSE, driver_id: DRIVER_ONE, run_date: day, stop_no: null, note };

      await t.step('the manager gives the order to driver one at their usual stop, and a retry is answered as one', async () => {
        equal((await through(manager, 'POST', `/orders/${PENDING_ORDER}/assign`, assign)).http, 200, 'given');
        const again = await through(manager, 'POST', `/orders/${PENDING_ORDER}/assign`, assign);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const board = await through(manager, 'GET', `/board?facility_id=${WAREHOUSE}&run_date=${day}`);
        const row = (board.body.orders as Row[]).find((o) => o.branch_order_id === PENDING_ORDER)!;
        equal([row.driver_id, row.stop_no, row.run_date, row.delivery_state], [DRIVER_ONE, 1, day, 'assigned'],
          'on the board, at BR-001\'s place on the usual route, its day as calendar text');
        const picking = await through(manager, 'GET', `/picking?facility_id=${WAREHOUSE}&driver_id=${DRIVER_ONE}&run_date=${day}`);
        const lines = picking.body.lines as Row[];
        assert(lines.length > 0 && lines.every((l) => typeof l.quantity === 'string' && typeof l.orders === 'string'),
          'a picking sheet of quantities and counts as text');
      });

      await t.step('a route set against a stamp no longer in force is stale; one never set is set against null', async () => {
        const stale = await through(manager, 'POST', `/routes/${DRIVER_ONE}`, {
          decision_id: id(), expected_decision_id: null, branch_ids: [BRANCH_TWO], note: null });
        equal([stale.http, stale.body.status], [409, 'stale'], 'driver one has a route');
        equal((await through(manager, 'POST', `/routes/${DRIVER_TWO}`, {
          decision_id: id(), expected_decision_id: null, branch_ids: [BRANCH_TWO, BRANCH_ONE], note })).http, 200, 'set');
        const routes = await through(manager, 'GET', '/routes');
        const drivers = routes.body.drivers as Row[];
        equal(drivers.find((d) => d.driver_id === DRIVER_ONE)!.route_decision_id, ROUTE_STAMP, 'driver one\'s stands');
        equal((drivers.find((d) => d.driver_id === DRIVER_TWO)!.stops as Row[]).map((s) => s.branch_id),
          [BRANCH_TWO, BRANCH_ONE], 'driver two\'s in visiting order');
      });

      await t.step('driver one loads what was sent and is delivered only from inside BR-001; driver two sees none of it', async () => {
        const early = await through(one, 'POST', `/orders/${PENDING_ORDER}/loaded`, { decision_id: id() });
        equal(early.http, 422, 'nothing is loaded before it is sent');
        await tx`select erp.dispatch_branch_order(${id()}::uuid, ${WAREHOUSE}::uuid, ${PENDING_ORDER}::uuid, null, null,
          ${MANAGER}::uuid, now())`;
        const mine = await through(one, 'GET', `/mine?run_date=${day}`);
        const stop = (mine.body.stops as Row[]).find((s) => s.branch_order_id === PENDING_ORDER)!;
        equal([stop.stop_no, stop.delivery_state, stop.order_state], [1, 'assigned', 'dispatched'], 'among their own stops');
        assert((stop.lines as Row[]).every((l) => typeof l.quantity === 'string'), 'its lines\' quantities as text');
        const theirs = await through(two, 'POST', `/orders/${PENDING_ORDER}/loaded`, { decision_id: id() });
        equal([theirs.http, theirs.body.status], [404, 'not_found'], 'not another driver\'s');
        equal((await through(two, 'GET', `/mine?run_date=${day}`)).body.stops, [], 'nor read');
        equal((await through(one, 'POST', `/orders/${PENDING_ORDER}/loaded`, { decision_id: id() })).http, 200, 'loaded');
        const far = await through(one, 'POST', `/orders/${PENDING_ORDER}/delivered`, { decision_id: id(),
          position: { latitude: '24.7316', longitude: '46.6753', accuracy_m: '20' } });
        equal([far.http, far.body.constraint], [422, 'position_outside_facility'], 'not from two kilometres away');
        const here = await through(one, 'POST', `/orders/${PENDING_ORDER}/delivered`, { decision_id: id(),
          position: { latitude: '24.7137', longitude: '46.6753', accuracy_m: '20' } });
        equal(here.http, 200, 'delivered at the branch');
        const after = await through(one, 'GET', `/mine?run_date=${day}`);
        const done = (after.body.stops as Row[]).find((s) => s.branch_order_id === PENDING_ORDER)!;
        assert(done.delivery_state === 'delivered' && typeof done.delivered_at === 'string' && /[+-]\d\d(:\d\d)?$/.test(done.delivered_at),
          'delivered, its moment as text with its offset');
      });

      await t.step('the performance read counts the stop as decimal text', async () => {
        const [next] = await tx`select ((now() at time zone 'Asia/Riyadh')::date + 1)::text as d`;
        const read = await through(manager, 'GET', `/performance?from=${day}&to=${next!['d']}`);
        const row = (read.body.drivers as Row[]).find((d) => d.driver_id === DRIVER_ONE)!;
        equal([row.stops, row.loaded, row.delivered], ['1', '1', '1'], 'one stop, loaded and delivered');
        const long = await through(manager, 'GET', `/performance?from=2020-01-01&to=2026-01-01`);
        equal([long.http, long.body.constraint], [422, 'delivery_period'], 'a period is 1 to 366 days');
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
    const [left] = await owner`select count(*)::int as n from erp.delivery_decision where note = ${note}`;
    equal(left!['n'], 0, 'the rollback left nothing behind');
    const [order] = await owner`select state from erp.branch_order where branch_order_id = ${PENDING_ORDER}::uuid`;
    equal(order!['state'], 'pending', 'the seed\'s order is as it was');
  } finally {
    await owner.end();
  }
}));

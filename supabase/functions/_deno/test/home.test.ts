/**
 * The home function end to end: the real router, the real driver, 0037's cards over the
 * synthetic seed.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * Two parts, as branch-order-reports.test.ts:
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier is shown their branch's
 *      orders at BR-001, and nothing at the warehouse or organisation-wide.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the warehouse
 *      manager is shown WH-001's cards, amounts as halalas, and the refusals come back by
 *      name. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { home } from '../../_shared/home.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';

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

const call = (token: string, query: string) =>
  new Request(`http://edge.test/functions/v1/home${query}`, { method: 'GET', headers: { authorization: `Bearer ${token}` } });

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

Deno.test('as erp_edge, a branch cashier is shown their branch\'s orders, and nothing elsewhere', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const atBranch = await home(call(signedIn.token, `?facility_id=${BRANCH_ONE}`), deps);
    equal(atBranch.status, 200, 'at BR-001');
    equal(((await atBranch.json()).cards as Row[]).map((c) => [c.card, c.total, c.value_minor]),
      [['branch_orders_pending', 1, 42000], ['branch_orders_approved', 0, 0], ['branch_orders_dispatched', 0, 0],
        ['branch_orders_placed_today', 0, 0]],
      'BR-001\'s own orders, the amount a whole number of halalas');
    for (const where of [`?facility_id=${WAREHOUSE}`, '']) {
      const elsewhere = await home(call(signedIn.token, where), deps);
      equal([elsewhere.status, (await elsewhere.json()).cards], [200, []], `nothing shown at '${where}', and nothing refused`);
    }
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('the warehouse manager\'s home, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${crypto.randomUUID()}::uuid, ${MANAGER}::uuid, '100904', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const manager = await db.signIn('1004', '100904', testSource());
      assert(manager.status === 'ok', 'the warehouse manager signs in');
      const ask = async (query: string) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await home(call(manager.token, query), { ...deps, db: makeDb(sp) });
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
      const [{ month }] = await tx`
        select date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date::text as month`;

      await t.step('at WH-001, every card a warehouse has, in 0037\'s order', async () => {
        const answer = await ask(`?facility_id=${WAREHOUSE}&month=${month}`);
        equal(answer.http, 200, 'the home');
        equal((answer.body.cards as Row[]).map((c) => [c.card, c.total, c.value_minor]), [
          ['branch_orders_pending', 1, 42000], ['branch_orders_approved', 1, 38000], ['branch_orders_dispatched', 0, 0],
          ['branch_orders_placed_today', 0, 0], ['purchase_orders_pending', 1, 750000], ['purchase_orders_approved', 2, 726000], ['stock_low', 1, null],
          ['lots_due', 0, null], ['lots_expired', 0, null], ['branch_orders_received', 0, 0], ['items_unorderable', 3, null],
        ], 'counts as the lists hold them, amounts as halalas or null');
        const oldest = (answer.body.cards as Row[])[0]!.oldest_at as string;
        equal(new Date(oldest).toISOString(), '2026-10-05T05:00:00.000Z', 'the oldest waiting is a moment');
      });

      await t.step('organisation-wide, no month: what is read there, and no receipts', async () => {
        const answer = await ask('');
        equal((answer.body.cards as Row[]).map((c) => c.card),
          ['branch_orders_pending', 'branch_orders_approved', 'branch_orders_dispatched', 'branch_orders_placed_today',
            'items_unorderable', 'items_unsupplied'],
          'nothing held at one facility, and the month left out');
      });

      await t.step('0044: the dashboard shows only the figures the manager may open, as numbers', async () => {
        const [{ today }] = await tx`select max((now() at time zone f.tz_name)::date)::text as today from erp.facility f`;
        const answer = await ask(`/figures?day=${today}`);
        equal(answer.http, 200, 'the figures');
        equal((answer.body.figures as Row[]).map((f) => [f.figure, typeof f.this_minor, typeof f.last_minor]),
          [['branch_orders_received', 'number', 'number']],
          'no costing and no till sales right: those figures are left out, never nought');
        equal((answer.body.figures as Row[])[0]!.this_from, `${(today as string).slice(0, 8)}01`, 'this month from its first day, as text');
        const ahead = await ask('/figures?day=2099-01-01');
        equal([ahead.http, ahead.body.constraint], [422, 'management_day'], 'a day no facility has reached');
      });

      await t.step('refusals come back by name', async () => {
        const notFirst = await ask(`?month=${month.slice(0, 8)}16`);
        equal([notFirst.http, notFirst.body.constraint], [422, 'home_month'], 'a month is stated by its first day');
        const nowhere = await ask('?facility_id=01936f00-0000-7000-8000-0000000f0000');
        equal([nowhere.http, nowhere.body.constraint], [404, 'facility_exists'], 'a facility that does not exist');
        const malformed = await ask('?month=2026-02-30');
        equal([malformed.http, malformed.body], [400, { status: 'malformed', field: 'month' }], 'a day off the calendar is the edge\'s');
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
    const [left] = await owner`select count(*)::int as pins from erp.person_credential where person_id = ${MANAGER}::uuid`;
    equal(left?.['pins'], 0, 'after the rollback, the manager holds no PIN');
  } finally {
    await owner.end();
  }
}));

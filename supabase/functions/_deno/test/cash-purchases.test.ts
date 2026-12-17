/**
 * The cash-purchases function end to end: the real router, the real driver, 0034's routes, as
 * the warehouse manager buys rice for cash at WH-001, reads it back and the day, and reverses it.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As lots.test.ts, two parts, against the synthetic seed: WH-001 holds 100 kg of rice, and
 * SUP-LOCAL sells for cash.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no cash purchase at
 *      WH-001, and buys nothing there.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK:
 *      the administrator buys 5 kg and two bags of rice — retried, then a retired supplier
 *      refused — lists and reads it, reads the day, and reverses it, twice. The rollback is
 *      checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { cashPurchases } from '../../_shared/cash-purchases.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
/** RM-RICE, by the kilogram and by the 5 kg bag (0040). */
const RICE = '01936f00-0000-7000-8000-000000004111';
const KG = '01936f00-0000-7000-8000-000000004225';
const BAG = '01936f00-0000-7000-8000-000000004226';
/** SUP-LOCAL, active; SUP-OLD, retired (0050). */
const LOCAL = '01936f00-0000-7000-8000-000000005103';
const OLD = '01936f00-0000-7000-8000-000000005104';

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

/** Today at WH-001, 'YYYY-MM-DD', and the day after, as the console works them out. */
function riyadhDay(offsetDays = 0): string {
  const at = new Date(Date.now() + 3 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return at.toISOString().slice(0, 10);
}

Deno.test('as erp_edge, a branch cashier reads no cash purchase at the warehouse and buys nothing', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await cashPurchases(call('cash-purchases', signedIn.token, 'GET',
      `?facility_id=${WAREHOUSE}&from=${riyadhDay()}&to=${riyadhDay(1)}`), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a BR-001 cashier reads no WH-001 purchase');
    const buy = await cashPurchases(call('cash-purchases', signedIn.token, 'POST', '', {
      decision_id: crypto.randomUUID(), facility_id: WAREHOUSE, supplier_id: LOCAL, bought_at: null, slip_number: null,
      lines: [{ item_unit_id: KG, quantity: '1', amount_minor: 450, vat_included: false }],
    }), deps);
    equal([buy.status, (await buy.json()).status], [403, 'forbidden'], 'and buys nothing');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every cash purchases route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const slip = `IT-${suffix}`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the administrator signs in');
      const via = async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await cashPurchases(call('cash-purchases', admin.token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const rice = async () => {
        const day = await via('GET', `/day?facility_id=${WAREHOUSE}&day=${riyadhDay()}`);
        return (day.body.items as Row[]).find((r) => r.item_id === RICE);
      };

      const bought = id();
      const buy = {
        decision_id: bought, facility_id: WAREHOUSE, supplier_id: LOCAL, bought_at: null, slip_number: slip,
        lines: [{ item_unit_id: KG, quantity: '5', amount_minor: 2250, vat_included: false }, { item_unit_id: BAG, quantity: '2', amount_minor: 4400, vat_included: true }],
      };

      await t.step('rice is bought for cash, a retry is a retry, and a retired supplier is refused', async () => {
        const before = await rice();
        equal([before?.opening, before?.closing], ['100', '100'], 'the day before buying');
        const done = await via('POST', '', buy);
        equal([done.http, done.body.decision_id], [200, bought], 'bought');
        const again = await via('POST', '', buy);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'stock_decision_pkey'], 'retry');
        const retired = await via('POST', '', { ...buy, decision_id: id(), supplier_id: OLD });
        equal([retired.http, retired.body.constraint], [422, 'supplier_admits_no_new_work'], 'a retired supplier');
        const text = await via('POST', '', { ...buy, decision_id: id(), lines: [{ item_unit_id: KG, quantity: '1', amount_minor: '450', vat_included: false }] });
        equal([text.http, text.body.field], [400, 'lines[0].amount_minor'], 'an amount as text never reaches the database');
      });

      await t.step('the purchase is listed and read whole, in halalas and decimal text, and the day shows it', async () => {
        const list = await via('GET', `?facility_id=${WAREHOUSE}&from=${riyadhDay()}&to=${riyadhDay(1)}`);
        const row = (list.body.purchases as Row[]).find((p) => p.decision_id === bought);
        equal([row?.total_minor, row?.line_count, row?.supplier_code, row?.slip_number, row?.business_date],
          [6650, 2, 'SUP-LOCAL', slip, riyadhDay()], 'listed');
        const one = await via('GET', `/${bought}?facility_id=${WAREHOUSE}`);
        equal((one.body.purchase.lines as Row[]).map((l) => [l.unit_key, l.quantity, l.base_quantity, l.amount_minor, l.vat_included]),
          [['kg', '5', '5', 2250, false], ['bag', '2', '10', 4400, true]], 'its lines, and whether each slip showed VAT');
        const day = await rice();
        equal([day?.opening, day?.closing, day?.moved], ['100', '115', [{ kind: 'receipt', direction: 'in', base_quantity: '15' }]], 'the day');
        const organisation = await via('GET', `/${bought}`);
        equal(organisation.http >= 400, true, 'never organisation-wide');
      });

      await t.step('it is reversed through its own route, once', async () => {
        const reversal = id();
        const undo = await via('POST', `/${bought}/reverse`, { decision_id: reversal, facility_id: WAREHOUSE, reason: note, override_reason: null });
        equal([undo.http, undo.body.decision_id], [200, reversal], 'reversed');
        const twice = await via('POST', `/${bought}/reverse`, { decision_id: id(), facility_id: WAREHOUSE, reason: note, override_reason: null });
        equal([twice.http, twice.body.constraint], [409, 'stock_already_reversed'], 'once');
        equal((await rice())?.closing, '100', 'the day closes where it opened');
        const one = await via('GET', `/${bought}?facility_id=${WAREHOUSE}`);
        equal(one.body.purchase.reversed_by_decision_id, reversal, 'and the purchase says so');
      });

      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await edge.end();
  }
  // The rollback is checked, not assumed, against what the transaction did change.
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  try {
    const [left] = await owner`select
        (select count(*)::int from erp.cash_purchase where slip_number = ${slip}) as purchases,
        (select count(*)::int from erp.stock_decision where reason = ${note}) as stock,
        (select on_hand::text from erp.stock_balance where facility_id = ${WAREHOUSE}::uuid and item_id = ${RICE}::uuid) as on_hand`;
    equal([left?.['purchases'], left?.['stock'], left?.['on_hand']], [0, 0, '100'], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

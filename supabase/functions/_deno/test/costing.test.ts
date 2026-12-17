/**
 * The costing function end to end: the real router, the real driver, 0033's routes, as the
 * accountant values WH-001's stock, sets the rice's cost, and reads its cost card.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As lots.test.ts, two parts, against the synthetic seed, whose stock has no price (C3):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no value at WH-001,
 *      and sets no cost.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the
 *      accountant reads WH-001's valuation (the rice has no cost), sets 40.00 a bag — retried,
 *      then refused stale — reads the rice at 8.00 a kg, wastes 30 kg through the stock
 *      function as the warehouse manager, and reads the cost card: the waste at the average,
 *      the cost set. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { costing } from '../../_shared/costing.ts';
import { stock } from '../../_shared/stock.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
/** SF-CHK-STRIPS, made at FA-001 by recipe …6602 (0088). */
const STRIPS = '01936f00-0000-7000-8000-000000004102';
/** RM-RICE, by the kilogram and the 5 kg bag (0040). */
const RICE = '01936f00-0000-7000-8000-000000004111';
const KG = '01936f00-0000-7000-8000-000000004225';
const BAG = '01936f00-0000-7000-8000-000000004226';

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

Deno.test('as erp_edge, a branch cashier reads no value at the warehouse and sets no cost', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await costing(call('costing', signedIn.token, 'GET', `?facility_id=${WAREHOUSE}`), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a BR-001 cashier reads no WH-001 value');
    const set = await costing(call('costing', signedIn.token, 'POST', '/costs', {
      decision_id: crypto.randomUUID(), facility_id: WAREHOUSE, item_unit_id: BAG, price_minor: 4000,
      expected_decision_id: null, reason: 'Integration test.',
    }), deps);
    equal([set.status, (await set.json()).status], [403, 'forbidden'], 'and sets no cost');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every costing route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.set_pin(${id()}::uuid, ${MANAGER}::uuid, '100904', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(accountant.status === 'ok', 'the accountant signs in');
      const manager = await db.signIn('1004', '100904', testSource());
      assert(manager.status === 'ok', 'the warehouse manager signs in');
      const through = async (fn: typeof costing, name: string, token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await fn(call(name, token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const viaCosting = (method: string, path: string, body?: unknown) =>
        through(costing, 'costing', accountant.token, method, path, body);
      const rice = async () => {
        const read = await viaCosting('GET', `?facility_id=${WAREHOUSE}`);
        equal(read.http, 200, 'valuation read');
        return (read.body.values as Row[]).find((v) => v.item_id === RICE);
      };

      await t.step('WH-001\'s rice has no cost: it counts at nothing and says so', async () => {
        const r = await rice();
        equal([r?.on_hand, r?.value_minor, r?.unit_cost, r?.has_cost, r?.cost_decision_id], ['100', 0, null, false, null],
          'the seed\'s rice');
        const organisation = await viaCosting('GET', '');
        equal(organisation.http, 200, 'and organisation-wide');
        equal((organisation.body.values as Row[]).some((v) => v.facility_code === 'FA-001'), true, 'the factory too');
      });

      const costDecision = id();
      const cost = { decision_id: costDecision, facility_id: WAREHOUSE, item_unit_id: BAG, price_minor: 4000,
                     expected_decision_id: null, reason: note };

      await t.step('a cost is set per bag, a retry is a retry, and a stamp that moved is stale', async () => {
        const set = await viaCosting('POST', '/costs', cost);
        equal([set.http, set.body.decision_id], [200, costDecision], 'set');
        const again = await viaCosting('POST', '/costs', cost);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'stock_cost_decision_pkey'], 'retry');
        const stale = await viaCosting('POST', '/costs', { ...cost, decision_id: id(), price_minor: 4100 });
        equal([stale.http, stale.body.status, stale.body.constraint], [409, 'stale', 'stock_cost_stale'],
          'null said none was ever set; one is now');
        const r = await rice();
        equal([r?.value_minor, r?.unit_cost, r?.has_cost, r?.cost_decision_id], [80000, '800', true, costDecision],
          '40.00 a bag is 8.00 a kg, and the valuation names the cost as its stamp');
      });

      await t.step('stock going out takes the average, and the cost card says so', async () => {
        const wasted = id();
        const waste = await through(stock, 'stock', manager.token, 'POST', '/adjustments', {
          decision_id: wasted, facility_id: WAREHOUSE, kind: 'waste', lines: [{ item_unit_id: KG, quantity: '30' }], reason: note,
        });
        equal([waste.http, waste.body.decision_id], [200, wasted], 'wasted');
        const card = await viaCosting('GET', `/items/${RICE}?facility_id=${WAREHOUSE}&limit=2`);
        equal(card.http, 200, 'cost card read');
        equal((card.body.entries as Row[]).map((e) => [e.movement, e.basis, e.value_minor, e.value_after_minor, e.unit_cost_after]),
          [['out', 'average', 24000, 56000, '800'], ['cost_set', 'cost_set', 0, 80000, '800']], 'newest first');
        const page = await viaCosting('GET',
          `/items/${RICE}?facility_id=${WAREHOUSE}&limit=1&before=${(card.body.entries as Row[])[1]!.cost_entry_id}`);
        equal((page.body.entries as Row[]).map((e) => [e.movement, e.basis]), [['in', 'none']], 'and the page before it');
        const unnamed = await viaCosting('GET', `/items/${RICE}`);
        equal([unnamed.http, unnamed.body.constraint], [422, 'stock_facility_required'], 'a cost card is one facility\'s');
      });

      await t.step('0040: the waste is a loss at its average, and today\'s value is the valuation', async () => {
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
        const next = new Date(`${today}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        const losses = await viaCosting('GET', `/losses?facility_id=${WAREHOUSE}&from=${today}&to=${next.toISOString().slice(0, 10)}`);
        equal(losses.http, 200, 'losses read');
        equal((losses.body.losses as Row[]).filter((l) => l.item_id === RICE).map((l) => [l.reason, l.base_quantity, l.value_minor]),
          [['waste', '30', 24000]], '30 kg at 8.00, as text and halalas');
        const on = await viaCosting('GET', `/on?facility_id=${WAREHOUSE}&day=${today}`);
        equal(on.http, 200, 'value on today read');
        equal((on.body.values as Row[]).filter((v) => v.item_id === RICE).map((v) => [v.value_minor, v.has_cost]),
          [[56000, true]], 'what the cost card left');
        const bad = await viaCosting('GET', `/on?facility_id=${WAREHOUSE}&day=${today}T00:00`);
        equal([bad.http, bad.body.field], [400, 'day'], 'a moment is not a day');
      });

      await t.step('0130: the strips\' recipe cost at the factory, uncosted as the seed leaves it, and usage', async () => {
        const recipes = await viaCosting('GET', `/recipes?facility_id=${FACTORY}`);
        equal(recipes.http, 200, 'recipe costs read');
        equal((recipes.body.recipes as Row[]).filter((r) => r.item_id === STRIPS)
          .map((r) => [r.line_count, r.lines_without_cost, r.batch_cost_minor, r.unit_cost, r.food_cost_percent]),
          [[2, 2, null, null, null]], 'neither ingredient has a cost at FA-001, so the recipe has none (C3)');
        const atWarehouse = await viaCosting('GET', `/recipes?facility_id=${WAREHOUSE}`);
        equal([atWarehouse.http, atWarehouse.body.constraint], [422, 'production_at_a_factory'], 'a recipe is costed at a factory');
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
        const usage = await viaCosting('GET', `/usage?facility_id=${FACTORY}&from=${today}&to=${today}`);
        equal([usage.http, usage.body.constraint], [422, 'production_period'], 'a period is at least a day');
        const none = await viaCosting('GET', `/usage?facility_id=${FACTORY}&from=2026-01-01&to=2026-02-01`);
        equal([none.http, none.body.usage], [200, []], 'no batch was made then');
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
        (select count(*)::int from erp.stock_cost_decision where reason = ${note}) as costs,
        (select count(*)::int from erp.stock_decision where reason = ${note}) as stock`;
    equal([left?.['costs'], left?.['stock']], [0, 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

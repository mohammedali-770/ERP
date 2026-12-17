/**
 * The lots function end to end: the real router, the real driver, 0029's routes, as the
 * administrator reads WH-001's lots, writes off from one by name, and sets and clears a rule.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As production.test.ts, two parts, against the synthetic seed (0089): WH-001's opening lots,
 * of unknown expiry, and one rule, the strips'.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no lot at WH-001,
 *      and sets no rule.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK:
 *      the administrator lists WH-001's lots, writes off 1.5 kg of chicken through the stock
 *      function naming its lot, reads the lot's story, sets a rule on the chicken — retried,
 *      then refused stale — refuses a shelf life for what is bought, reads the rule's history
 *      and clears it. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { lots } from '../../_shared/lots.ts';
import { stock } from '../../_shared/stock.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
/** RM-CHK-BREAST, by the kilogram, and its opening lot at WH-001 (0089). */
const CHICKEN = '01936f00-0000-7000-8000-000000004101';
const KG = '01936f00-0000-7000-8000-000000004201';
const CHICKEN_LOT = '01936f00-0000-7000-8000-000000006804';
/** SF-CHK-STRIPS and the rule 0089 set on it. */
const STRIPS = '01936f00-0000-7000-8000-000000004102';
const STRIPS_RULE = '01936f00-0000-7000-8000-000000006701';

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

Deno.test('as erp_edge, a branch cashier reads no lot at the warehouse and sets no rule', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await lots(call('lots', signedIn.token, 'GET', `?facility_id=${WAREHOUSE}`), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a BR-001 cashier reads no WH-001 lot');
    const set = await lots(call('lots', signedIn.token, 'POST', `/rules/${CHICKEN}`, {
      decision_id: crypto.randomUUID(), warning_days: 2, shelf_life_days: null, expected_decision_id: null,
      reason: 'Integration test.',
    }), deps);
    equal([set.status, (await set.json()).status], [403, 'forbidden'], 'and sets no rule');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every lots route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the administrator signs in');
      const through = async (fn: typeof lots, name: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await fn(call(name, admin.token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const viaLots = (method: string, path: string, body?: unknown) => through(lots, 'lots', method, path, body);
      const chickenLot = async () => {
        const read = await viaLots('GET', `?facility_id=${WAREHOUSE}&item_id=${CHICKEN}`);
        return (read.body.lots as Row[]).find((l) => l.lot_id === CHICKEN_LOT);
      };

      await t.step('WH-001 lists its opening lots, as text, of unknown expiry', async () => {
        const all = await viaLots('GET', `?facility_id=${WAREHOUSE}`);
        equal(all.http, 200, 'read');
        const lot = (all.body.lots as Row[]).find((l) => l.lot_id === CHICKEN_LOT);
        equal([lot?.code, lot?.on_hand, lot?.begun_on, lot?.expires_on, lot?.expiry_state, lot?.begun_kind],
          ['RM-CHK-BREAST-260926-1', '121.5', '2026-09-26', null, 'unknown', 'opening'], 'the chicken\'s opening lot');
        const organisation = await viaLots('GET', '');
        equal(organisation.http >= 400, true, 'never organisation-wide');
      });

      await t.step('a write-off names its lot through the stock function, and the lot tells it', async () => {
        const wasted = id();
        const waste = await through(stock, 'stock', 'POST', '/adjustments', {
          decision_id: wasted, facility_id: WAREHOUSE, kind: 'waste',
          lines: [{ item_unit_id: KG, quantity: '1.5', lot_id: CHICKEN_LOT }], reason: note,
        });
        equal([waste.http, waste.body.decision_id], [200, wasted], 'written off');
        equal((await chickenLot())?.on_hand, '120', '1.5 kg out of the lot named');
        const story = await viaLots('GET', `/${CHICKEN_LOT}/trace?facility_id=${WAREHOUSE}`);
        equal((story.body.trace as Row[]).filter((r) => r.decision_id === wasted).map((r) => [r.relation, r.direction, r.base_quantity, r.kind]),
          [['movement', 'out', '1.5', 'waste']], 'its story holds the write-off');
        const missing = await viaLots('GET', `/${id()}/trace?facility_id=${WAREHOUSE}`);
        equal([missing.http, missing.body.constraint], [404, 'stock_lot_exists'], 'a lot not here is missing');
      });

      const ruleDecision = id();
      const rule = { decision_id: ruleDecision, warning_days: 2, shelf_life_days: null, expected_decision_id: null, reason: note };

      await t.step('a rule is set on the chicken, a retry is a retry, and a stamp that moved is stale', async () => {
        const set = await viaLots('POST', `/rules/${CHICKEN}`, rule);
        equal([set.http, set.body.decision_id], [200, ruleDecision], 'set');
        const again = await viaLots('POST', `/rules/${CHICKEN}`, rule);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'lot_rule_decision_pkey'], 'retry');
        const stale = await viaLots('POST', `/rules/${CHICKEN}`, { ...rule, decision_id: id(), warning_days: 3 });
        equal([stale.http, stale.body.status, stale.body.constraint], [409, 'stale', 'lot_rule_stale'],
          'null said it never had one; it has now');
        const shelf = await viaLots('POST', `/rules/${CHICKEN}`,
          { ...rule, decision_id: id(), shelf_life_days: 5, expected_decision_id: ruleDecision });
        equal([shelf.http, shelf.body.constraint], [422, 'lot_rule_shelf_life_is_for_what_is_made'], 'bought: its expiry is on its label');
      });

      await t.step('the rules and a rule\'s history are read, and the rule is cleared against its stamp', async () => {
        const rules = await viaLots('GET', `/rules?facility_id=${WAREHOUSE}`);
        const byItem = new Map((rules.body.rules as Row[]).map((r) => [r.item_id, r]));
        equal([byItem.get(CHICKEN)?.warning_days, byItem.get(CHICKEN)?.shelf_life_days], [2, null], 'the chicken\'s');
        equal(byItem.get(STRIPS)?.as_of_decision_id, STRIPS_RULE, 'and the strips\' from the seed');
        const cleared = id();
        const clear = await viaLots('POST', `/rules/${CHICKEN}/clear`, { decision_id: cleared, expected_decision_id: ruleDecision, reason: note });
        equal([clear.http, clear.body.decision_id], [200, cleared], 'cleared');
        const history = await viaLots('GET', `/rules/${CHICKEN}?facility_id=${WAREHOUSE}`);
        equal((history.body.decisions as Row[]).map((d) => d.decision_id), [cleared, ruleDecision], 'newest first');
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
        (select count(*)::int from erp.lot_rule_decision where reason = ${note}) as rules,
        (select count(*)::int from erp.stock_decision where reason = ${note}) as stock,
        (select on_hand::text from erp.stock_lot where lot_id = ${CHICKEN_LOT}::uuid) as on_hand`;
    equal([left?.['rules'], left?.['stock'], left?.['on_hand']], [0, 0, '121.5'], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

/**
 * The production function end to end: the real router, the real driver, 0028's routes, as
 * the factory sets recipes and records batches.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As branch-order-reports.test.ts, two parts, against the synthetic seed, which opens
 * factory.production as `pilot` (0028 alone leaves it hidden), lets the factory manager
 * write at FA-001 and the warehouse manager read, and nobody at a branch.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no recipe, for the
 *      organisation, at the factory, or at their own branch.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK:
 *      the factory manager reads what two trays of strips need, records them — refused
 *      below zero, then with an override — retries, reads the batch, sets a version for
 *      tomorrow and withdraws it, and reverses the batch. Its yield check (0036) is read
 *      beside it. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { production } from '../../_shared/production.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const FACTORY_MANAGER = '01936f00-0000-7000-8000-000000000908';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
/** SF-CHK-STRIPS, by the tray of 40, and its version in force since 1 November (0088). */
const STRIPS = '01936f00-0000-7000-8000-000000004102';
const TRAY = '01936f00-0000-7000-8000-000000004207';
const KG = '01936f00-0000-7000-8000-000000004201';
const LITRE = '01936f00-0000-7000-8000-000000004223';
const NOVEMBER = '01936f00-0000-7000-8000-000000006602';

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
  new Request(`http://edge.test/functions/v1/production${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads no recipe, not even at their branch', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    for (const where of ['', `?facility_id=${FACTORY}`]) {
      const read = await production(call(signedIn.token, 'GET', `/recipes${where}`), deps);
      equal([read.status, (await read.json()).status], [403, 'forbidden'], `a BR-001 cashier reads nothing at '${where}'`);
    }
    const branch = await production(call(signedIn.token, 'GET', `/recipes?facility_id=${BRANCH_ONE}`), deps);
    equal([branch.status, (await branch.json()).constraint], [422, 'recipe_at_a_factory'],
      'and a branch is refused by name, before any permission is asked');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every production route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${FACTORY_MANAGER}::uuid, '100908', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const manager = await db.signIn('1008', '100908', testSource());
      assert(manager.status === 'ok', 'the factory manager signs in');
      const through = async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await production(call(manager.token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const [{ today, tomorrow }] = await tx`
        select (now() at time zone 'Asia/Riyadh')::date::text as today,
               ((now() at time zone 'Asia/Riyadh')::date + 1)::text as tomorrow`;
      const batchId = id();
      const recordDecision = id();
      const batch = {
        decision_id: recordDecision, facility_id: FACTORY, batch_id: batchId, item_unit_id: TRAY, quantity: '2',
        lines: [{ item_unit_id: KG, quantity: '9.2' }, { item_unit_id: LITRE, quantity: '1' }],
        produced_at: null, note, override_reason: null,
      };

      await t.step('the factory reads its recipes and what two trays need, as text', async () => {
        const recipes = await through('GET', `/recipes?facility_id=${FACTORY}`);
        const strips = (recipes.body.recipes as Row[]).find((r) => r.item_id === STRIPS);
        equal([strips?.recipe_id, strips?.unit_key, strips?.yield_quantity, strips?.line_count], [NOVEMBER, 'tray', '1', 2],
          'strips by November\'s version, a tray at a time');
        const needs = await through('GET', `/requirements?facility_id=${FACTORY}&item_unit_id=${TRAY}&quantity=2`);
        equal((needs.body.requirements as Row[]).map((r) => [r.code, r.expected_base]),
          [['RM-CHK-BREAST', '9'], ['RM-FRYING-OIL', '1']], 'two trays need 9 kg and 1 l');
        const october = await through('GET',
          `/requirements?facility_id=${FACTORY}&item_unit_id=${TRAY}&quantity=2&at=${encodeURIComponent('2026-10-15T09:00:00+03:00')}`);
        equal((october.body.requirements as Row[]).map((r) => r.expected_base), ['8', '1'], 'and by October\'s, for a batch made then');
      });

      await t.step('0041: the plan for a day nobody ordered for lists nothing, as text arrays', async () => {
        const plan = await through('GET', `/plan?facility_id=${FACTORY}&day=${tomorrow}`);
        equal([plan.http, plan.body.products, plan.body.ingredients], [200, [], []], 'nothing ordered from FA-001 for tomorrow');
        const bad = await through('GET', `/plan?facility_id=${FACTORY}`);
        equal([bad.http, bad.body.field], [400, 'day'], 'a plan states its day');
      });

      await t.step('a batch is refused below zero, then recorded with an override, and a retry is a retry', async () => {
        const short = await through('POST', '/batches', batch);
        equal([short.http, short.body.constraint], [422, 'stock_would_go_negative'], 'FA-001 holds -10 kg of chicken');
        const made = await through('POST', '/batches', { ...batch, override_reason: note });
        equal([made.http, made.body.batch_id], [200, batchId], 'recorded with a reason');
        const again = await through('POST', '/batches', { ...batch, override_reason: note });
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'production_decision_pkey'],
          'the retry is answered on the batch\'s log, not the stock log\'s');
      });

      await t.step('the batch is read with what its recipe expected beside what was used', async () => {
        const list = await through('GET', `/batches?facility_id=${FACTORY}&from=${today}&to=${tomorrow}`);
        const row = (list.body.batches as Row[]).find((b) => b.batch_id === batchId);
        equal([row?.state, row?.quantity, row?.base_quantity, row?.recipe_id, row?.business_date],
          ['recorded', '2', '80', NOVEMBER, today], 'today\'s batch, as text');
        const one = await through('GET', `/batches/${batchId}?facility_id=${FACTORY}`);
        equal((one.body.batch.lines as Row[]).map((l) => [l.base_quantity, l.expected_base_quantity]),
          [['9.2', '9'], ['1', '1']], 'MFG-006: expected beside actual');
        const checked = await through('GET', `/yield?facility_id=${FACTORY}&from=${today}&to=${tomorrow}`);
        const y = (checked.body.batches as Row[]).find((b) => b.batch_id === batchId);
        equal([y?.worst_item_code, y?.worst_percent, y?.lines_off, y?.tolerance_percent, y?.flagged],
          ['RM-CHK-BREAST', '2.2', 0, '5', false], '0036: 2.2% over on chicken, within 5%, as text');
      });

      await t.step('a version is set for tomorrow and withdrawn; one backdated is refused', async () => {
        const recipeId = id();
        const lines = [{ item_unit_id: KG, quantity: '4' }, { item_unit_id: LITRE, quantity: '0.4' }];
        const set = await through('POST', '/recipes', {
          decision_id: id(), facility_id: FACTORY, recipe_id: recipeId, yield_unit_id: TRAY, yield_quantity: '1', lines,
          effective_from: `${tomorrow}T06:00:00+03:00`, reason: note,
        });
        equal([set.http, set.body.recipe_id], [200, recipeId], 'set ahead');
        const versions = await through('GET', `/recipes/${STRIPS}?facility_id=${FACTORY}`);
        equal((versions.body.versions as Row[]).some((v) => v.recipe_id === recipeId && v.in_force === false), true,
          'listed, not yet in force');
        const withdrawn = await through('POST', `/recipes/${recipeId}/withdraw`, { decision_id: id(), facility_id: FACTORY, reason: note });
        equal(withdrawn.http, 200, 'withdrawn before its moment');
        const backdated = await through('POST', '/recipes', {
          decision_id: id(), facility_id: FACTORY, recipe_id: id(), yield_unit_id: TRAY, yield_quantity: '1', lines,
          effective_from: '2026-11-15T06:00:00+03:00', reason: note,
        });
        equal([backdated.http, backdated.body.constraint], [422, 'recipe_not_backdated'], 'never before it was set');
      });

      await t.step('the batch is reversed through its own route', async () => {
        const reversed = await through('POST', `/batches/${batchId}/reverse`,
          { decision_id: id(), facility_id: FACTORY, note, override_reason: null });
        equal(reversed.http, 200, 'reversed with a reason');
        const one = await through('GET', `/batches/${batchId}?facility_id=${FACTORY}`);
        equal(one.body.batch.state, 'reversed', 'and reads as reversed');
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
        (select count(*)::int from erp.production_decision where note = ${note}) as batches,
        (select count(*)::int from erp.recipe_decision where reason = ${note}) as recipes,
        (select count(*)::int from erp.person_credential where person_id = ${FACTORY_MANAGER}::uuid) as pins`;
    equal([left?.['batches'], left?.['recipes'], left?.['pins']], [0, 0, 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

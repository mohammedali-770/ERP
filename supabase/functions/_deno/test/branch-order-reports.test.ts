/**
 * The branch-order-reports function end to end: the real router, the real driver, 0027's two
 * reports, read over orders 0026's own routes receive.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As branch-orders.test.ts, two parts, against the synthetic seed, which opens the reports as
 * `pilot` (0027 alone leaves them hidden) and lets the accountant, the general manager and the
 * two managers read them, and nobody at a branch.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no report, for the
 *      organisation, at the warehouse, or at their own branch.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK:
 *      the warehouse manager sends and receives the seed's two orders through the
 *      branch-orders function, and the accountant reads what each branch received, today in
 *      Riyadh. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { branchOrderReports } from '../../_shared/branch-order-reports.ts';
import { branchOrders } from '../../_shared/branch-orders.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
/** BR-001's order waiting at WH-001, placed by decision …6303; BR-002's approved one. */
const WAITING = '01936f00-0000-7000-8000-000000006402';
const WAITING_PLACED = '01936f00-0000-7000-8000-000000006303';
const APPROVED = '01936f00-0000-7000-8000-000000006403';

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

Deno.test('as erp_edge, a branch cashier reads no report, not even at their branch', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    for (const where of ['', `&facility_id=${WAREHOUSE}`, `&facility_id=${BRANCH_ONE}`]) {
      const report = await branchOrderReports(
        call('branch-order-reports', signedIn.token, 'GET', `/totals?from=2026-12-01&to=2027-01-01${where}`), deps);
      equal([report.status, (await report.json()).status], [403, 'forbidden'], `a BR-001 cashier reads nothing at '${where}'`);
    }
    const scorecard = await branchOrderReports(
      call('branch-order-reports', signedIn.token, 'GET', '/scorecard?from=2026-12-01&to=2027-01-01'), deps);
    equal([scorecard.status, (await scorecard.json()).status], [403, 'forbidden'], 'nor the branch scorecard (W3-I)');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('both reports and the scorecard, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${MANAGER}::uuid, '100904', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const manager = await db.signIn('1004', '100904', testSource());
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(manager.status === 'ok' && accountant.status === 'ok', 'the warehouse manager and the accountant sign in');
      const routers = { 'branch-orders': branchOrders, 'branch-order-reports': branchOrderReports } as const;
      const through = async (fn: keyof typeof routers, method: string, path: string, body: unknown, token: string) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await routers[fn](call(fn, token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const order = (path: string, body: Row) => through('branch-orders', 'POST', path, body, manager.token);
      const [{ today, tomorrow }] = await tx`
        select (now() at time zone 'Asia/Riyadh')::date::text as today,
               ((now() at time zone 'Asia/Riyadh')::date + 1)::text as tomorrow`;
      const period = `from=${today}&to=${tomorrow}`;
      const report = (path: string, token = accountant.token) =>
        through('branch-order-reports', 'GET', path, undefined, token);

      await t.step('the warehouse sends and receives both seeded orders, organisation-wide', async () => {
        const steps: Array<[string, Row]> = [
          [`/${WAITING}/approve`, { decision_id: id(), facility_id: null, expected_decision_id: WAITING_PLACED, lines: null, note }],
          [`/${WAITING}/dispatch`, { decision_id: id(), facility_id: WAREHOUSE, note, override_reason: null }],
          [`/${WAITING}/receive`, {
            decision_id: id(), facility_id: null, note, position: null,
            lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '0.25' }, { line_no: 2, short_quantity: '0', damaged_quantity: '0' }],
          }],
          [`/${APPROVED}/dispatch`, { decision_id: id(), facility_id: WAREHOUSE, note, override_reason: null }],
          [`/${APPROVED}/receive`, {
            decision_id: id(), facility_id: null, note, position: null,
            lines: [{ line_no: 1, short_quantity: '0', damaged_quantity: '0.333333' }, { line_no: 2, short_quantity: '0', damaged_quantity: '0' }],
          }],
        ];
        for (const [path, body] of steps) equal((await order(path, body)).http, 200, path);
      });

      await t.step('the accountant reads what arrived usable, at each line\'s price, quantities as text and amounts as halalas', async () => {
        const summary = await report(`/summary?${period}`);
        equal(summary.http, 200, 'the summary');
        equal((summary.body.summary as Row[]).map((r) =>
          [r.branch_code, r.supplier_code, r.unit_key, r.received_quantity, r.received_base_quantity, r.order_count, r.value_minor]),
        [
          ['BR-001', 'WH-001', 'carton', '1', '200', 1, 4000],
          ['BR-001', 'WH-001', 'carton', '1.25', '12.5', 1, 23750],
          ['BR-002', 'WH-001', 'piece', '50', '50', 1, 0],
          ['BR-002', 'WH-001', 'carton', '1.666667', '16.66667', 1, 31667],
        ], 'sent less short less damaged (R2), rounded half away from zero');
        const totals = await report(`/totals?${period}`);
        equal((totals.body.totals as Row[]).map((r) =>
          [r.branch_code, r.order_count, r.line_count, r.unpriced_line_count, r.value_minor, r.currency]),
        [['BR-001', 1, 2, 0, 27750, 'SAR'], ['BR-002', 1, 2, 1, 31667, 'SAR']], 'and per branch');
        const one = await report(`/summary?${period}&branch_id=${BRANCH_TWO}`);
        equal((one.body.summary as Row[]).map((r) => r.branch_code), ['BR-002', 'BR-002'], 'one branch, when asked');
      });

      await t.step('the day is the receipt\'s, and the period is the database\'s to bound', async () => {
        const before = await report(`/totals?from=2026-01-01&to=${today}`);
        equal([before.http, before.body.totals], [200, []], 'nothing received today counts before today');
        const decade = await report(`/totals?from=2020-01-01&to=${tomorrow}`);
        equal([decade.http, decade.body.constraint], [422, 'branch_order_report_period'], 'a period past a year is 0027\'s refusal');
        const malformed = await report(`/totals?from=2026-02-30&to=${tomorrow}`);
        equal([malformed.http, malformed.body], [400, { status: 'malformed', field: 'from' }], 'a day off the calendar is the edge\'s');
      });

      await t.step('read at the supplier, never at a branch (R3)', async () => {
        const supplier = await report(`/totals?${period}&facility_id=${WAREHOUSE}`, manager.token);
        equal((supplier.body.totals as Row[]).map((r) => r.branch_code), ['BR-001', 'BR-002'], 'WH-001 reads what it supplied');
        const factory = await report(`/totals?${period}&facility_id=${FACTORY}`);
        equal([factory.http, factory.body.totals], [200, []], 'FA-001 supplied none of it');
        const branch = await report(`/totals?${period}&facility_id=${BRANCH_ONE}`, manager.token);
        equal([branch.http, branch.body.constraint], [422, 'branch_order_report_scope'], 'a branch is refused by name');
      });

      await t.step('the scorecard sets every branch side by side, shortfalls at each line\'s price (0077)', async () => {
        const [{ before, after }] = await tx`
          select ((now() at time zone 'Asia/Riyadh')::date - 1)::text as before,
                 ((now() at time zone 'Asia/Riyadh')::date + 2)::text as after`;
        const card = await report(`/scorecard?from=${before}&to=${after}&facility_id=${WAREHOUSE}`);
        equal(card.http, 200, 'the scorecard');
        equal((card.body.scorecard as Row[]).map((r) =>
          [r.code, r.written_off_minor, r.unexplained_minor, r.shortfall_minor, r.unpriced_items, r.currency]),
        [['BR-001', 0, 0, 14250, 0, 'SAR'], ['BR-002', 0, 0, 6333, 0, 'SAR']],
        'short and damaged, as halalas: 0.75 and 0.333333 of a 190.00 carton');
        const decade = await report(`/scorecard?from=2020-01-01&to=${after}`);
        equal([decade.http, decade.body.constraint], [422, 'branch_order_report_period'], 'its period is 0027\'s');
      });

      await t.step('each branch is scored out of 100, its points lost said apart (0310)', async () => {
        const [{ before, after }] = await tx`
          select ((now() at time zone 'Asia/Riyadh')::date - 1)::text as before,
                 ((now() at time zone 'Asia/Riyadh')::date + 2)::text as after`;
        const scores = await report(`/scores?from=${before}&to=${after}`);
        equal(scores.http, 200, 'the scores');
        for (const r of scores.body.scores as Row[]) {
          equal(typeof r.received_minor, 'number', `${r.code} received as a number`);
          if (r.score !== null) {
            equal(r.score, Math.max(0, 100 - (r.lost_waste as number) - (r.lost_differences as number)
              - (r.lost_no_count as number) - (r.lost_rejected as number)), `${r.code} is 100 less what it lost`);
          }
        }
        equal((scores.body.scores as Row[]).some((r) => (r.deliveries_with_difference as number) > 0), true,
          'a delivery reported short is counted');
        equal((await report('/scores?from=2026-12-01')).http, 400, 'a period is stated whole');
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
        (select count(*)::int from erp.branch_order_decision where note = ${note}) as decisions,
        (select count(*)::int from erp.branch_order where state = 'received') as received,
        (select count(*)::int from erp.person_credential
          where person_id in (${MANAGER}::uuid, ${ACCOUNTANT}::uuid)) as pins`;
    equal([left?.['decisions'], left?.['received'], left?.['pins']], [0, 0, 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

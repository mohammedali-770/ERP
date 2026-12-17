/**
 * The till-sales function end to end: the real router, the real driver, 0031's routes, as
 * the accountant imports a day of a branch's tills, imports it again, maps a product and
 * reads what the branch should have used.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As production.test.ts, two parts, against the synthetic seed, which opens
 * sales.till_sales as `pilot` (0031 alone leaves it hidden) and lets the accountant import,
 * map and read, organisation-wide, and nobody at a branch.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no till sales, not
 *      even their own branch's.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK:
 *      the accountant imports two days ago at BR-001, retries, reads the import, imports the
 *      day again, finds the new product unmapped, maps it from that day, reads what the
 *      sales should have used, clears the mapping from the next day, and is refused a
 *      warehouse's row and a period past a year. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { tillSales } from '../../_shared/till-sales.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
/** SF-CHK-STRIPS by the piece. */
const STRIP = '01936f00-0000-7000-8000-000000004205';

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
  new Request(`http://edge.test/functions/v1/till-sales${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads no till sales, not even their own branch\'s', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    for (const path of ['/branches?from=2026-11-30&to=2026-12-02', `/branches/${BRANCH_ONE}/products?from=2026-11-30&to=2026-12-02`,
      '/imports', '/products']) {
      const read = await tillSales(call(signedIn.token, 'GET', path), deps);
      equal([read.status, (await read.json()).status], [403, 'forbidden'], `a BR-001 cashier reads nothing at ${path}`);
    }
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every till-sales route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const code = `IT-${suffix}`.toUpperCase();
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(accountant.status === 'ok', 'the accountant signs in');
      const through = async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await tillSales(call(accountant.token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const [{ day, next }] = await tx`
        select ((now() at time zone 'Asia/Riyadh')::date - 2)::text as day,
               ((now() at time zone 'Asia/Riyadh')::date - 1)::text as next`;
      const period = `from=${day}&to=${next}`;
      const row = (line: number, quantity: string, amount: number, branch = BRANCH_ONE) =>
        ({ line, branch_id: branch, day, code, name: 'Integration sandwich', quantity, amount_minor: amount });
      const first = {
        decision_id: id(), file_name: `it-${suffix}.csv`, amounts_vat_bp: 1500,
        rows: [row(2, '3', 6900), row(3, '-1', -2300)], left_out: [{ label: 'Old Mall', rows: 4 }], note,
      };

      await t.step('a file is imported with its VAT and its left-out branch, and a retry is a retry', async () => {
        const imported = await through('POST', '/imports', first);
        equal(imported.http, 200, 'imported');
        const s = imported.body.summary as Row;
        equal([s.rows, s.lines, s.days, s.replaced_days, s.new_products, s.first_day, s.left_out_rows],
          [2, 1, 1, 0, 1, day, 4], 'two rows of one product are one line, on a new product');
        const again = await through('POST', '/imports', first);
        equal([again.http, again.body.status, again.body.constraint],
          [409, 'already_recorded', 'till_sales_import_decision_pkey'], 'the retry is answered on the import\'s log');
        const read = await through('GET', `/imports/${first.decision_id}`);
        equal([read.body.import.amount_minor, (read.body.import.left_out as Row[]).map((l) => [l.label, l.rows]),
          read.body.import.standing_day_count], [4000, [['Old Mall', 4]], 1], '4600 with 15% VAT is 4000 without, in halalas');
        assert(typeof read.body.import.seq === 'string', 'a seq crosses as text');
      });

      await t.step('the day imported again stands on the later file, and the earlier is kept', async () => {
        const second = { ...first, decision_id: id(), rows: [row(2, '5', 11500)] };
        const again = await through('POST', '/imports', second);
        equal([again.body.summary?.replaced_days, again.body.summary?.new_products], [1, 0], 'replaced, the product known');
        const list = await through('GET', '/imports?limit=2');
        equal((list.body.imports as Row[]).map((i) => [i.decision_id, i.standing_day_count]),
          [[second.decision_id, 1], [first.decision_id, 0]], 'newest first; the earlier file stands for nothing now');
        const branches = await through('GET', `/branches?${period}`);
        const one = (branches.body.branches as Row[]).find((b) => b.branch_id === BRANCH_ONE);
        equal([one?.amount_minor, one?.unmapped_amount_minor], [10000, 10000], 'the later figures, all unmapped yet');
      });

      let productId: string | undefined;

      await t.step('the new product is listed unmapped, and mapped from the sale day', async () => {
        const unmapped = await through('GET', `/products?on=${day}&unmapped_only=true&limit=500`);
        const listed = (unmapped.body.products as Row[]).find((p) => p.code === code);
        assert(listed !== undefined, 'listed as unmapped on its day');
        productId = listed.till_product_id as string;
        const mapped = await through('POST', `/products/${productId}/mapping`,
          { decision_id: id(), effective_from: day, lines: [{ item_unit_id: STRIP, quantity: '2' }], reason: note });
        equal(mapped.http, 200, 'mapped');
        const mappings = await through('GET', `/products/${productId}/mappings`);
        equal((mappings.body.mappings as Row[]).map((m) => [m.kind, m.effective_from]), [['mapping_set', day]], 'its history');
      });

      await t.step('what the day\'s sales should have used is read beside what arrived, as text', async () => {
        const usage = await through('GET', `/branches/${BRANCH_ONE}/usage?${period}`);
        const strips = (usage.body.usage as Row[]).find((u) => u.code === 'SF-CHK-STRIPS');
        equal(strips?.expected_base_quantity, '10', 'five sold, two strips each');
        const sold = await through('GET', `/branches/${BRANCH_ONE}/products?${period}`);
        const mine = (sold.body.products as Row[]).find((p) => p.code === code);
        equal([mine?.quantity, mine?.amount_minor, mine?.unmapped_quantity], ['5', 10000, '0'], 'mapped on its day');
      });

      await t.step('a mapping is cleared from a later day; the earlier day keeps it', async () => {
        const cleared = await through('POST', `/products/${productId}/mapping/clear`,
          { decision_id: id(), effective_from: next, reason: note });
        equal(cleared.http, 200, 'cleared from the next day');
        const onDay = await through('GET', `/products?on=${day}&unmapped_only=true&limit=500`);
        equal((onDay.body.products as Row[]).some((p) => p.code === code), false, 'still mapped on the sale day');
      });

      await t.step('a warehouse\'s row and a period past a year are 0031\'s refusals, by name', async () => {
        const warehouse = await through('POST', '/imports', { ...first, decision_id: id(), rows: [row(2, '1', 2300, WAREHOUSE)] });
        equal([warehouse.http, warehouse.body.constraint], [422, 'till_sales_at_a_branch'], 'a warehouse has no tills');
        const long = await through('GET', '/branches?from=2020-01-01&to=2026-01-01');
        equal([long.http, long.body.constraint], [422, 'till_sales_period'], 'a period is at most 366 days');
        const amount = await through('POST', '/imports', { ...first, decision_id: id(), rows: [{ ...row(2, '1', 0), amount_minor: '23.00' }] });
        equal([amount.http, amount.body.field], [400, 'rows[0].amount_minor'], 'an amount as text never reaches the database');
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
        (select count(*)::int from erp.till_sales_import_decision where note = ${note}) as imports,
        (select count(*)::int from erp.till_mapping_decision where reason = ${note}) as mappings,
        (select count(*)::int from erp.till_product where code = ${code}) as products,
        (select count(*)::int from erp.person_credential where person_id = ${ACCOUNTANT}::uuid) as pins`;
    equal([left?.['imports'], left?.['mappings'], left?.['products'], left?.['pins']], [0, 0, 0, 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

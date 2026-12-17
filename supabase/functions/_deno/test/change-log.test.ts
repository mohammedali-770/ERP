/**
 * The change-log function end to end: the real router, the real driver, 0037's read, as the
 * administrator writes off stock and then finds it in the change log.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As lots.test.ts, two parts, against the synthetic seed:
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no stock change at
 *      WH-001, as the stock pages would refuse them.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the administrator
 *      writes off twice at WH-001 through the stock function, finds both by their reason, pages
 *      through them one at a time by the cursor, and reads the item changes organisation-wide.
 *      The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { changeLog } from '../../_shared/change-log.ts';
import { stock } from '../../_shared/stock.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
/** RM-CHK-BREAST by the kilogram (0040). */
const KG = '01936f00-0000-7000-8000-000000004201';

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

/** Riyadh's calendar day, `days` from today, as 0037 reads a period. */
function riyadhDay(days: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + days * 86_400_000));
}
const PERIOD = `from=${riyadhDay(-1)}&to=${riyadhDay(2)}`;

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

Deno.test('as erp_edge, a branch cashier reads no stock change at the warehouse', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await changeLog(call('change-log', signedIn.token, 'GET', `?source=stock&${PERIOD}&facility_id=${WAREHOUSE}`), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a BR-001 cashier reads no WH-001 stock change');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('the change log, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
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
      const through = async (fn: typeof stock, name: string, method: string, path: string, body?: unknown) => {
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
      const log = (query: string) => through(changeLog, 'change-log', 'GET', `?${query}`);

      const first = id();
      const second = id();
      await t.step('two write-offs at WH-001 are found by their reason, newest first, by the person who made them', async () => {
        for (const decision of [first, second]) {
          const waste = await through(stock, 'stock', 'POST', '/adjustments', {
            decision_id: decision, facility_id: WAREHOUSE, kind: 'waste',
            lines: [{ item_unit_id: KG, quantity: '0.5' }], reason: note,
          });
          equal(waste.http, 200, 'written off');
        }
        const found = await log(`source=stock&${PERIOD}&facility_id=${WAREHOUSE}&search=${encodeURIComponent(suffix)}`);
        equal(found.http, 200, 'read');
        const rows = found.body.changes as Row[];
        equal(rows.map((r) => r.decision_id).sort(), [first, second].sort(), 'both, and only these');
        equal(rows.map((r) => [r.source, r.kind, r.actor_id, r.facility_id, r.reason]),
          [0, 1].map(() => ['stock', 'waste', ADMIN, WAREHOUSE, note]), 'each as recorded');
        assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(rows[0]!.cursor_at), 'the cursor to the microsecond');
        const mine = await log(`source=stock&${PERIOD}&facility_id=${WAREHOUSE}&search=${encodeURIComponent(suffix)}&mine=true`);
        equal((mine.body.changes as Row[]).length, 2, 'both are the administrator\'s own');
      });

      await t.step('a page of one resumes after its cursor, and no row is read twice', async () => {
        const q = `source=stock&${PERIOD}&facility_id=${WAREHOUSE}&search=${encodeURIComponent(suffix)}&limit=1`;
        const one = await log(q);
        const [top] = one.body.changes as Row[];
        assert(top !== undefined, 'a first page');
        const two = await log(`${q}&before_at=${encodeURIComponent(top.cursor_at)}&before_id=${top.decision_id}`);
        const [next] = two.body.changes as Row[];
        assert(next !== undefined && next.decision_id !== top.decision_id, 'a second page, another row');
        const three = await log(`${q}&before_at=${encodeURIComponent(next.cursor_at)}&before_id=${next.decision_id}`);
        equal(three.body.changes, [], 'and nothing after');
      });

      await t.step('stock is read only at a facility, and items organisation-wide', async () => {
        const organisation = await log(`source=stock&${PERIOD}`);
        equal(organisation.http >= 400, true, 'never organisation-wide');
        const items = await log('source=item&from=2026-01-01&to=2026-12-31');
        equal(items.http, 200, 'items read');
        assert((items.body.changes as Row[]).every((r) => r.source === 'item'), 'items only');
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
    const [left] = await owner`select count(*)::int as n from erp.stock_decision where reason = ${note}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

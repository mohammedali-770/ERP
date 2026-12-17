/**
 * The staff function end to end: the real router, the real driver, 0321's routes, as the
 * signed-in administrator sets a person's details, is told a stale form and a retry apart,
 * imports a file, and reads the history back; a cashier is refused every route (ADR-0322).
 *
 * AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK. The rollback is checked.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb } from '../db.ts';
import { staff } from '../../_shared/staff.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER_TWO = '01936f00-0000-7000-8000-000000000902';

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
  new Request(`http://edge.test/functions/v1/staff${path}`, {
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

class Rollback extends Error {}

Deno.test('every staff route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const id = () => crypto.randomUUID();
  const first = id();
  try {
    await edge.begin(async (tx) => {
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the seeded administrator signs in');
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the seeded cashier signs in');
      const through = async (token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await staff(call(token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const a = (method: string, path: string, body?: unknown) => through(admin.token, method, path, body);

      await t.step('the list is every employee', async () => {
        const list = await a('GET', '');
        const rows = list.body['staff'] as Row[];
        equal([list.http, rows.length > 3, rows.some((r) => r['employee_number'] === '1002')], [200, true, true], 'listed');
      });

      await t.step('details are set against no stamp, and a retry and a stale form are told apart', async () => {
        const body = { decision_id: first, job_title: 'Cashier', department: 'Sales', workplace: null, note: null,
          last_day: '2026-12-31', expected_decision_id: null };
        equal((await a('POST', `/${CASHIER_TWO}`, body)).http, 200, 'set');
        const again = await a('POST', `/${CASHIER_TWO}`, body);
        equal([again.http, again.body['status']], [409, 'already_recorded'], 'the same request again');
        const late = await a('POST', `/${CASHIER_TWO}`, { ...body, decision_id: id(), job_title: 'Lead' });
        equal([late.http, late.body['status']], [409, 'stale'], 'a form that read nothing is stale');
        const row = ((await a('GET', '')).body['staff'] as Row[]).find((r) => r['person_id'] === CASHIER_TWO)!;
        equal([row['job_title'], row['last_day'], row['as_of_decision_id']], ['Cashier', '2026-12-31', first], 'read back');
      });

      await t.step('a file is imported, and the history names it', async () => {
        const imported = await a('POST', `/imports/${id()}`, { file_name: 'staff.csv', rows: [
          { line: 2, employee_number: '1002', job_title: 'Supervisor', department: null, workplace: null, note: null },
          { line: 3, employee_number: '1003', job_title: null, department: null, workplace: null, note: null },
        ] });
        equal([imported.http, imported.body['changed'], imported.body['unchanged']], [200, 1, 1], 'imported');
        const refused = await a('POST', `/imports/${id()}`, { file_name: 'staff.csv', rows: [
          { line: 2, employee_number: '999999', job_title: 'Ghost', department: null, workplace: null, note: null },
        ] });
        equal([refused.http, refused.body['status']], [422, 'invalid'], 'an unknown number refuses the file');
        const history = (await a('GET', `/${CASHIER_TWO}/history`)).body['decisions'] as Row[];
        equal([history[0]?.['kind'], history[0]?.['file_name'], history[1]?.['kind']], ['profile_imported', 'staff.csv', 'profile_set'],
          'history');
        equal(((await a('GET', '/imports')).body['imports'] as Row[]).length, 1, 'the import is listed');
      });

      await t.step('the cashier is refused every route', async () => {
        for (const answer of [
          await through(cashier.token, 'GET', ''),
          await through(cashier.token, 'GET', '/imports'),
          await through(cashier.token, 'GET', `/${CASHIER_TWO}/history`),
          await through(cashier.token, 'POST', `/${CASHIER_TWO}`, { decision_id: id(), job_title: 'x', department: null,
            workplace: null, note: null, last_day: null, expected_decision_id: null }),
        ]) {
          equal([answer.http, answer.body.status], [403, 'forbidden'], 'forbidden');
        }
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
    const [left] = await owner`select count(*)::int as n from erp.staff_profile_decision where decision_id = ${first}::uuid`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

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

      await t.step('scheduling facts, a workplace\'s, the rules and the check (0322)', async () => {
        const facts = { scheduling: 'scheduled', status_note: null, roles: ['support'], shifts: [], daily_hours: 8.5, day_off: 'fri',
          cannot_days: ['fri'], relief: null, preferred: [], covers: [], note: null, checked: true };
        const d = id();
        equal((await a('POST', `/scheduling/people/${CASHIER_TWO}`, { decision_id: d, expected_decision_id: null, facts })).http, 200, 'facts set');
        const late = await a('POST', `/scheduling/people/${CASHIER_TWO}`, { decision_id: id(), expected_decision_id: null, facts });
        equal([late.http, late.body['status']], [409, 'stale'], 'a form that read nothing is stale');
        const bad = await a('POST', `/scheduling/people/${CASHIER_TWO}`, { decision_id: id(), expected_decision_id: d,
          facts: { ...facts, roles: ['chef'] } });
        equal([bad.http, bad.body['status']], [422, 'invalid'], 'a job not on the list');
        const person = ((await a('GET', '/scheduling/people')).body['people'] as Row[]).find((r) => r['person_id'] === CASHIER_TWO)!;
        equal([person['roles'], person['daily_hours'], person['checked'], person['as_of_decision_id']], [['support'], '8.5', true, d], 'read back');
        const place = { shift_pattern: 'evening', day_start: null, day_end: null, eve_start: '16:00', eve_end: '23:59',
          hours: { fri: { closed: true } }, needs: { cashier_eve: 2 }, busy: {}, support_rank: 3, note: null };
        equal((await a('POST', `/scheduling/places/${encodeURIComponent('w:Call centre')}`,
          { decision_id: id(), expected_decision_id: null, facts: place })).http, 200, 'workplace set');
        const read = ((await a('GET', '/scheduling/places')).body['places'] as Row[]).find((r) => r['place_ref'] === 'w:Call centre')!;
        equal([read['eve_start'], read['needs'], read['support_rank']], ['16:00', { cashier_eve: 2 }, 3], 'workplace read back');
        const rules = await a('GET', '/scheduling/rules');
        equal([rules.http, rules.body['rules']['as_of_decision_id']], [200, null], 'no rules yet');
        const findings = (await a('GET', '/scheduling/check')).body['findings'] as Row[];
        equal(findings.filter((f) => f['person_id'] === CASHIER_TWO).map((f) => f['kind']).sort(),
          ['missing', 'off_also_cannot', 'support_no_places'], 'the check points at what does not fit');
        const refused = await through(cashier.token, 'GET', '/scheduling/people');
        equal([refused.http, refused.body.status], [403, 'forbidden'], 'the cashier reads no facts');
      });

      await t.step('a schedule is loaded, read whole, a day changed against its stamp, and its history read (0324)', async () => {
        const sid = id();
        const plan = { name: 'Week 1', kind: 'call_centre', file_name: 'plan.json', source_updated: null, version: 2,
          start_on: '2031-01-05', end_on: '2031-01-11', places: [], support: [],
          people: [{ job: 'agent', person_id: CASHIER_TWO, hours: null, label: 'Two' }],
          days: [{ job: 'agent', person_id: CASHIER_TWO, day: '2031-01-05',
                   shifts: [{ kind: 'day', place: null, from: '08:00', to: '16:00', note: null }] }],
          changes: [{ version: 2, when: null, text: 'From the file', cells: null }] };
        const loaded = await a('POST', `/schedules/${sid}`, { decision_id: id(), plan });
        equal([loaded.http, loaded.body['version']], [200, 2], 'loaded at the file\'s version');
        const again = await a('POST', `/schedules/${id()}`, { decision_id: id(), plan });
        equal([again.http >= 400, again.body['constraint'] ?? again.body['rule']], [true, 'staff_schedule_overlaps'],
          'a second schedule for the same days is refused by name');
        const s = (await a('GET', `/schedules/${sid}`)).body['schedule'];
        equal([s['version'], s['days'].length, s['days'][0]['shifts'][0]['from']], [2, 1, '08:00'], 'read whole');
        const changed = await a('POST', `/schedules/${sid}/day`, { decision_id: id(), expected_decision_id: s['as_of_decision_id'],
          job: 'agent', person_id: CASHIER_TWO, day: '2031-01-05', shifts: [], reason: 'swap' });
        equal([changed.http, changed.body['version']], [200, 3], 'a day changed raises the version');
        const late = await a('POST', `/schedules/${sid}/day`, { decision_id: id(), expected_decision_id: s['as_of_decision_id'],
          job: 'agent', person_id: CASHIER_TWO, day: '2031-01-06', shifts: [], reason: null });
        equal([late.http, late.body['status']], [409, 'stale'], 'a change against an old stamp is stale');
        const changes = (await a('GET', `/schedules/${sid}/changes`)).body['changes'] as Row[];
        equal(changes.map((c) => c['kind']), ['day_changed', 'loaded', 'from_file'], 'the history, newest first');
        const list = (await a('GET', `/schedules?person_id=${CASHIER_TWO}`)).body['schedules'] as Row[];
        equal(list.some((r) => r['schedule_id'] === sid), true, 'listed for its person');
        const refused = await through(cashier.token, 'GET', '/schedules');
        equal([refused.http, refused.body.status], [403, 'forbidden'], 'the cashier reads no schedule');
      });

      await t.step('the builder\'s draft is saved with how it was built, blocks nothing, and is started against its stamp (0325)', async () => {
        const sid = id();
        const plan = { name: 'Built', kind: 'call_centre', file_name: null, source_updated: null, version: 1,
          start_on: '2031-01-05', end_on: '2031-01-11', places: [], support: [],
          people: [{ job: 'agent', person_id: CASHIER_TWO, hours: null, label: null }],
          days: [{ job: 'agent', person_id: CASHIER_TWO, day: '2031-01-06',
                   shifts: [{ kind: 'evening', place: null, from: null, to: null, note: null }] }],
          changes: [] };
        const build = { made_at: '2031-01-01T00:00:00Z', weeks: 1, report: { kind: 'call_centre' } };
        const drafted = await a('POST', `/schedules/${sid}/draft`, { decision_id: id(), plan, build });
        equal([drafted.http, drafted.body['version']], [200, 1], 'a draft is saved over days another schedule covers');
        const s = (await a('GET', `/schedules/${sid}`)).body['schedule'];
        equal([s['draft'], s['build']['weeks']], [true, 1], 'read with how it was built');
        const blocked = await a('POST', `/schedules/${sid}/start`, { decision_id: id(), expected_decision_id: s['as_of_decision_id'] });
        equal([blocked.http >= 400, blocked.body['constraint'] ?? blocked.body['rule']], [true, 'staff_schedule_overlaps'],
          'it cannot start while the loaded schedule covers its days');
        const noBuild = await a('POST', `/schedules/${id()}/draft`, { decision_id: id(), plan });
        equal([noBuild.http, noBuild.body['field']], [400, 'build'], 'how it was built is stated');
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

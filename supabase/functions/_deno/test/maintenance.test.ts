/**
 * The maintenance function end to end: the real router, the real driver, 0100's routes and reads.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As branch-stock.test.ts, two parts, against the synthetic seed (0091):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads their own branch's jobs,
 *      is refused the warehouse's, and gives no job to anyone.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the cashier reports a
 *      problem and is answered a retry as one; the maintenance supervisor gives it to technician
 *      one, who reads it among their own, starts it and marks it done; the supervisor closes it.
 *      Technician two is told it does not exist. The rollback is checked afterwards.
 *
 *   3. In the same transaction: the supervisor sets a schedule at BR-001 due today; the cashier
 *      reading their branch's schedules raises its job, which the supervisor's list then holds
 *      (0102, ADR-0111); a stale change is answered stale, and the schedule is retired. A license
 *      running out within its renewal days raises its renewal once, as the branch reads (0103),
 *      and takes a scanned PDF, read back whole by the branch (0105).
 *      The supervisor registers a fryer at BR-001; the cashier reports a problem about it, and its
 *      page lists that job; reported about at BR-002, it is missing (0104).
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { maintenance } from '../../_shared/maintenance.ts';
import { supplierInvoices } from '../../_shared/supplier-invoices.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const SUPERVISOR = '01936f00-0000-7000-8000-0000000ea001';
const TECH_ONE = '01936f00-0000-7000-8000-0000000ea002';
const TECH_TWO = '01936f00-0000-7000-8000-0000000ea003';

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
  new Request(`http://edge.test/functions/v1/maintenance${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads their branch\'s jobs and gives none out', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await maintenance(call(signedIn.token, 'GET', `/jobs?facility_id=${BRANCH_ONE}`), deps);
    const body = await read.json() as Row;
    equal(read.status, 200, 'read');
    equal((body.jobs as Row[]).map((j) => [j.title, j.state, typeof j.job_no]), [['Fryer two does not heat', 'reported', 'string']],
      'their own branch\'s job, numbered as text');
    const other = await maintenance(call(signedIn.token, 'GET', `/jobs?facility_id=${WAREHOUSE}`), deps);
    equal([other.status, (await other.json()).status], [403, 'forbidden'], 'not the warehouse\'s');
    const give = await maintenance(call(signedIn.token, 'POST', `/jobs/01936f00-0000-7000-8000-0000000ea051/assign`, {
      decision_id: crypto.randomUUID(), technician_id: TECH_ONE, priority: 'high', due_on: '2099-01-01', reason: null,
    }), deps);
    equal([give.status, (await give.json()).status], [403, 'forbidden'], 'a cashier gives no job out');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('a job reported, given out, done and closed, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const note = `Integration test ${crypto.randomUUID().slice(0, 8)}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      for (const [person, pin] of [[SUPERVISOR, '101100'], [TECH_ONE, '101101'], [TECH_TWO, '101102'], ['01936f00-0000-7000-8000-000000000904', '100904'], ['01936f00-0000-7000-8000-000000000907', '100907'], [ADMIN, '100900']] as const) {
        await tx`select erp.set_pin(${id()}::uuid, ${person}::uuid, ${pin}, 'Integration test.', ${ADMIN}::uuid, now())`;
      }
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const token = async (number: string, pin: string) => {
        const answer = await db.signIn(number, pin, testSource());
        assert(answer.status === 'ok', `${number} signs in`);
        return answer.token;
      };
      const [cashier, supervisor, one, two] = [await token('1001', '100001'), await token('1100', '101100'),
        await token('1101', '101101'), await token('1102', '101102')];
      const through = async (who: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await maintenance(call(who, method, path, body), { ...deps, db: makeDb(sp) });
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
      const job = id();
      const report = { decision_id: id(), maintenance_job_id: job, facility_id: BRANCH_ONE, title: 'Door hinge broken',
        description: note, category: 'building', priority: 'normal' };

      await t.step('the cashier reports a problem at their branch, and a retry is answered as one', async () => {
        equal((await through(cashier, 'POST', '/jobs', report)).http, 200, 'reported');
        const again = await through(cashier, 'POST', '/jobs', report);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const elsewhere = await through(cashier, 'POST', '/jobs', { ...report, decision_id: id(), maintenance_job_id: id(),
          facility_id: BRANCH_TWO });
        equal([elsewhere.http, elsewhere.body.status], [403, 'forbidden'], 'not at another branch');
      });

      await t.step('the supervisor gives it to technician one, never by a day gone', async () => {
        const past = await through(supervisor, 'POST', `/jobs/${job}/assign`, {
          decision_id: id(), technician_id: TECH_ONE, priority: 'high', due_on: '2020-01-01', reason: null });
        equal([past.http, past.body.constraint], [422, 'maintenance_job_due_on_is_stated'], 'a day gone');
        const given = await through(supervisor, 'POST', `/jobs/${job}/assign`, {
          decision_id: id(), technician_id: TECH_ONE, priority: 'high', due_on: '2099-01-01', reason: null });
        equal(given.http, 200, 'given');
        const technicians = await through(supervisor, 'GET', '/technicians');
        equal((technicians.body.technicians as Row[]).map((p) => p.employee_number), ['1101', '1102'], 'who may take it');
      });

      await t.step('technician one works it; technician two is told it does not exist', async () => {
        const mine = await through(one, 'GET', '/jobs/mine?state=assigned');
        assert((mine.body.jobs as Row[]).some((j) => j.maintenance_job_id === job && j.due_on === '2099-01-01'),
          'among their own, its day as calendar text');
        const theirs = await through(two, 'POST', `/jobs/${job}/start`, { decision_id: id() });
        equal([theirs.http, theirs.body.status], [404, 'not_found'], 'not another technician\'s');
        const seen = await through(two, 'GET', `/jobs/${job}`);
        equal(seen.http, 404, 'nor read');
        equal((await through(one, 'POST', `/jobs/${job}/start`, { decision_id: id() })).http, 200, 'started');
        equal((await through(one, 'POST', `/jobs/${job}/done`, { decision_id: id(), resolution: 'New hinge.' })).http, 200,
          'done');
      });

      await t.step('the supervisor closes it, and its history says every step', async () => {
        equal((await through(supervisor, 'POST', `/jobs/${job}/close`, { decision_id: id(), reason: null })).http, 200, 'closed');
        const read = await through(cashier, 'GET', `/jobs/${job}`);
        equal([read.body.job.state, read.body.job.resolution], ['closed', 'New hinge.'], 'the reporter reads it closed');
        equal((read.body.job.history as Row[]).map((h) => h.kind),
          ['job_reported', 'job_assigned', 'job_started', 'job_done', 'job_closed'], 'every step');
      });

      await t.step('a schedule due today raises its job when its branch reads, and is retired against its stamp', async () => {
        const [today] = await tx`select ((now() at time zone 'Asia/Riyadh')::date)::text as d`;
        const schedule = id();
        const set = { decision_id: id(), facility_id: BRANCH_ONE, title: 'Clean the fryers', description: note,
          category: 'equipment', priority: 'normal', every_days: 30, lead_days: 0, next_due: today!['d'],
          expected_decision_id: null, reason: null };
        equal((await through(supervisor, 'POST', `/schedules/${schedule}`, set)).http, 200, 'set');
        const again = await through(supervisor, 'POST', `/schedules/${schedule}`, set);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const theirs = await through(cashier, 'POST', `/schedules/${id()}`, { ...set, decision_id: id() });
        equal([theirs.http, theirs.body.status], [403, 'forbidden'], 'a cashier sets no schedule');
        const listed = await through(cashier, 'GET', `/schedules?facility_id=${BRANCH_ONE}`);
        const row = (listed.body.schedules as Row[]).find((r) => r.maintenance_schedule_id === schedule)!;
        equal([row.last_job_state, row.last_raised_for, row.every_days], ['reported', today!['d'], 30],
          'the read raised its job, waiting, for the day it was due');
        const jobs = await through(supervisor, 'GET', `/jobs?facility_id=${BRANCH_ONE}&state=reported`);
        assert((jobs.body.jobs as Row[]).some((j) => j.maintenance_job_id === row.last_job_id), 'the supervisor lists it');
        const stale = await through(supervisor, 'POST', `/schedules/${schedule}`, { ...set, decision_id: id(),
          expected_decision_id: set.decision_id });
        equal([stale.http, stale.body.status], [409, 'stale'], 'a change against the set it read, since raised, is stale');
        const one = await through(supervisor, 'GET', `/schedules/${schedule}`);
        equal((one.body.schedule.history as Row[]).map((h) => h.kind), ['schedule_set', 'schedule_raised'], 'its history');
        equal((await through(supervisor, 'POST', `/schedules/${schedule}/retire`, { decision_id: id(),
          expected_decision_id: one.body.schedule.as_of_decision_id, reason: 'Fryers replaced.' })).http, 200, 'retired');
      });

      await t.step('a license close to running out raises its renewal when its branch reads, once', async () => {
        const [today] = await tx`select ((now() at time zone 'Asia/Riyadh')::date + 10)::text as d`;
        const license = id();
        const set = { decision_id: id(), facility_id: BRANCH_ONE, license_kind: 'trade', title: note.slice(0, 60),
          license_number: null, issuer: 'Municipality', issued_on: null, expires_on: today!['d'], renew_lead_days: 30,
          expected_decision_id: null, reason: null };
        equal((await through(supervisor, 'POST', `/licenses/${license}`, set)).http, 200, 'recorded');
        const again = await through(supervisor, 'POST', `/licenses/${license}`, set);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const listed = await through(cashier, 'GET', `/licenses?facility_id=${BRANCH_ONE}`);
        const row = (listed.body.licenses as Row[]).find((r) => r.maintenance_license_id === license)!;
        equal([row.renewal_job_state, row.renewal_raised_for, row.expired, row.renew_lead_days], ['reported', today!['d'], false, 30],
          'its renewal is raised, waiting, for its expiry');
        await through(cashier, 'GET', `/licenses?facility_id=${BRANCH_ONE}`);
        let one = await through(supervisor, 'GET', `/licenses/${license}`);
        // 0105: a scanned copy, optional, added against the stamp read and read back whole.
        const copy = id();
        const add = { copy_id: copy, expected_decision_id: one.body.license.as_of_decision_id, content_type: 'application/pdf',
          content_base64: btoa('%PDF-1.7 deno') };
        equal((await through(supervisor, 'POST', `/licenses/${license}/copies`, add)).http, 200, 'a copy is added');
        const twice = await through(supervisor, 'POST', `/licenses/${license}/copies`, add);
        equal([twice.http, twice.body.status], [409, 'already_recorded'], 'the copy\'s retry');
        const lied = await through(supervisor, 'POST', `/licenses/${license}/copies`,
          { ...add, copy_id: id(), content_type: 'image/jpeg' });
        equal([lied.http, lied.body.constraint], [422, 'maintenance_license_copy_is_a_scan'], 'a PDF is no JPEG');
        const copies = await through(cashier, 'GET', `/licenses/${license}/copies`);
        equal((copies.body.copies as Row[]).map((c) => [c.seq, c.content_type, c.current]), [[1, 'application/pdf', true]], 'listed');
        const whole = await through(cashier, 'GET', `/licenses/${license}/copies/${copy}`);
        equal(atob(whole.body.copy.content_base64), '%PDF-1.7 deno', 'read back whole');
        one = await through(supervisor, 'GET', `/licenses/${license}`);
        equal((one.body.license.history as Row[]).map((h) => h.kind), ['license_set', 'license_renewal_raised'], 'raised once');
        equal((await through(supervisor, 'POST', `/licenses/${license}/retire`, { decision_id: id(),
          expected_decision_id: one.body.license.as_of_decision_id, reason: 'Closed.' })).http, 200, 'retired');
      });

      await t.step('a problem is reported about a fryer where it is kept, and its page lists the job', async () => {
        const asset = id();
        const code = `FRY-${asset.slice(-8).toUpperCase()}`;
        const set = { decision_id: id(), facility_id: BRANCH_ONE, asset_kind: 'equipment', code, name: 'Fryer one',
          plate_number: null, make_model: 'Frymaster', serial_number: null, in_service_on: null, driver_id: null,
          expected_decision_id: null, reason: null };
        equal((await through(supervisor, 'POST', `/assets/${asset}`, set)).http, 200, 'registered');
        const again = await through(supervisor, 'POST', `/assets/${asset}`, set);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const job = id();
        equal((await through(cashier, 'POST', '/jobs', { decision_id: id(), maintenance_job_id: job, facility_id: BRANCH_ONE,
          maintenance_asset_id: asset, title: 'Fryer will not heat', description: note, category: 'equipment',
          priority: 'high' })).http, 200, 'reported about it');
        const one = await through(cashier, 'GET', `/assets/${asset}`);
        equal([one.body.asset.code, (one.body.asset.jobs as Row[]).map((j) => j.maintenance_job_id)], [code, [job]],
          'its page lists the job');
        const listed = await through(cashier, 'GET', `/assets?facility_id=${BRANCH_ONE}`);
        equal((listed.body.assets as Row[]).find((r) => r.maintenance_asset_id === asset)!.open_jobs, 1, 'one open');
        const drivers = await through(supervisor, 'GET', `/asset-drivers?facility_id=${BRANCH_ONE}`);
        equal([drivers.http, (drivers.body.drivers as Row[]).length > 0], [200, true], 'the drivers a vehicle may be given to');
        const wrong = await through(supervisor, 'POST', '/jobs', { decision_id: id(), maintenance_job_id: id(),
          facility_id: BRANCH_TWO, maintenance_asset_id: asset, title: 'x', description: note, category: 'equipment',
          priority: 'low' });
        equal([wrong.http, wrong.body.status], [404, 'not_found'], 'not where it is kept');
      });

      await t.step('the storekeeper hands a part over for the chiller job, and its technician reads it', async () => {
        const keeper = await token('1004', '100904');
        const chiller = '01936f00-0000-7000-8000-0000000ea052';
        const parts = { decision_id: id(), lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '0.5' }],
          override_reason: null };
        equal((await through(keeper, 'POST', `/jobs/${chiller}/parts`, parts)).http, 200, 'issued');
        const again = await through(keeper, 'POST', `/jobs/${chiller}/parts`, parts);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const read = await through(one, 'GET', `/jobs/${chiller}/parts`);
        equal((read.body.parts as Row[]).map((p) => [p.quantity, p.reversed]), [['0.5', false]], 'its technician reads it');
        const refused = await through(supervisor, 'POST', `/jobs/${chiller}/parts`, { ...parts, decision_id: id() });
        equal([refused.http, refused.body.status], [403, 'forbidden'], 'the supervisor keeps no stock');
      });

      await t.step('the supervisor records a contractor\'s bill on the fryer job with its copy, and voids it', async () => {
        const fryer = '01936f00-0000-7000-8000-0000000ea051';
        const contractors = await through(supervisor, 'GET', '/contractors');
        const local = (contractors.body.contractors as Row[]).find((c) => c.code === 'SUP-LOCAL')!;
        const bill = id();
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const body = { bill_id: bill, supplier_id: local.supplier_id, bill_number: `T-${bill.slice(-6)}`, billed_on: today,
          amount_minor: 57500, work_done: note, copy_type: 'application/pdf', copy_base64: btoa('%PDF-1.7 bill') };
        equal((await through(supervisor, 'POST', `/jobs/${fryer}/bills`, body)).http, 200, 'recorded');
        const again = await through(supervisor, 'POST', `/jobs/${fryer}/bills`, body);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const twice = await through(supervisor, 'POST', `/jobs/${fryer}/bills`, { ...body, bill_id: id() });
        equal([twice.http, twice.body.status], [409, 'conflict'], 'the same number again');
        const read = await through(cashier, 'GET', `/jobs/${fryer}/bills`);
        equal((read.body.bills as Row[]).map((b) => [b.amount_minor, b.copy_bytes, b.voided]), [[57500, 13, false]], 'the cashier reads it');
        const copy = await through(cashier, 'GET', `/bills/${bill}/copy`);
        equal(atob(copy.body.copy.content_base64), '%PDF-1.7 bill', 'and opens its copy');
        equal((await through(supervisor, 'POST', `/bills/${bill}/void`, { reason: 'Entered on the wrong job.' })).http, 200, 'voided');
        const refused = await through(one, 'POST', `/jobs/${fryer}/bills`, { ...body, bill_id: id() });
        equal([refused.http, refused.body.status], [403, 'forbidden'], 'a technician records no bill');
      });

      await t.step('the accountant records a supplier invoice on a contractor\'s bill, and the bill waits no more (0108)', async () => {
        const fryer = '01936f00-0000-7000-8000-0000000ea051';
        const accountant = await token('1007', '100907');
        const finance = async (method: string, path: string, body?: unknown) => {
          try {
            return await tx.savepoint(async (sp) => {
              const response = await supplierInvoices(
                new Request(`https://edge.example.test/functions/v1/supplier-invoices${path}`, {
                  method, headers: { authorization: `Bearer ${accountant}`, 'content-type': 'application/json' },
                  body: body === undefined ? undefined : JSON.stringify(body),
                }), { ...deps, db: makeDb(sp) });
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
        const contractors = await through(supervisor, 'GET', '/contractors');
        const local = (contractors.body.contractors as Row[]).find((c) => c.code === 'SUP-LOCAL')!;
        const bill = id();
        const number = `T-${bill.slice(-6)}`;
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        equal((await through(supervisor, 'POST', `/jobs/${fryer}/bills`, { bill_id: bill, supplier_id: local.supplier_id,
          bill_number: number, billed_on: today, amount_minor: 57500, work_done: note, copy_type: 'application/pdf',
          copy_base64: btoa('%PDF-1.7 bill') })).http, 200, 'the bill');
        const waiting = await finance('GET', '/bills');
        const row = (waiting.body.bills as Row[]).find((b) => b.bill_id === bill)!;
        equal([row.bill_number, row.amount_minor, row.facility_code, row.copy_type], [number, 57500, 'BR-001', 'application/pdf'],
          'the bill waits for an invoice, its amount a number');
        const copy = await through(accountant, 'GET', `/bills/${bill}/copy`);
        equal(atob(copy.body.copy.content_base64), '%PDF-1.7 bill', 'the accountant opens its copy');
        const invoice = id();
        const body = { decision_id: id(), supplier_invoice_id: invoice, due_date: null, vat_rate_bp: 1500, vat_minor: 7500,
          total_minor: 57500, reason: 'The contractor\'s bill, as printed.' };
        equal((await finance('POST', `/bills/${bill}`, body)).http, 200, 'recorded');
        const again = await finance('POST', `/bills/${bill}`, body);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const read = await finance('GET', `/${invoice}`);
        const i = read.body.invoice as Row;
        equal([i.state, i.number, i.purchase_order_id, i.maintenance_contractor_bill_id, i.bill_amount_minor, i.bill_differs,
               i.lines], ['matched', number, null, bill, 57500, false, []], 'matched, on its bill, with no order and no lines');
        const after = await finance('GET', '/bills');
        equal((after.body.bills as Row[]).some((b) => b.bill_id === bill), false, 'the bill waits no more');
        const refused = await through(supervisor, 'POST', `/bills/${bill}/void`, { reason: 'Entered on the wrong job.' });
        equal([refused.http, refused.body.constraint], [422, 'maintenance_bill_is_invoiced'], 'and is not voided under its invoice');
      });

      await t.step('the administrator reads what maintenance cost; the supervisor, who holds no costs, is refused (0109)', async () => {
        const admin = await token('1000', '100900');
        const fryer = '01936f00-0000-7000-8000-0000000ea051';
        const contractors = await through(supervisor, 'GET', '/contractors');
        const local = (contractors.body.contractors as Row[]).find((c) => c.code === 'SUP-LOCAL')!;
        const bill = id();
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const tomorrow = new Date(Date.now() + 27 * 3600_000).toISOString().slice(0, 10);
        equal((await through(supervisor, 'POST', `/jobs/${fryer}/bills`, { bill_id: bill, supplier_id: local.supplier_id,
          bill_number: `C-${bill.slice(-6)}`, billed_on: today, amount_minor: 23000, work_done: note, copy_type: null,
          copy_base64: null })).http, 200, 'a bill');
        const read = await through(admin, 'GET', `/costs?from=${today}&to=${tomorrow}&facility_id=${BRANCH_ONE}`);
        equal(read.http, 200, 'read');
        const row = (read.body.costs as Row[]).find((c) => c.maintenance_job_id === fryer)!;
        equal([typeof row.job_no, row.facility_code, row.bills_minor >= 23000, typeof row.total_minor, row.parts_unpriced],
          ['string', 'BR-001', true, 'number', false], 'the fryer job, its money as numbers and its number as text');
        const refused = await through(supervisor, 'GET', `/costs?from=${today}&to=${tomorrow}`);
        equal([refused.http, refused.body.status], [403, 'forbidden'], 'the supervisor holds no stock costs');
        const long = await through(admin, 'GET', `/costs?from=2020-01-01&to=${tomorrow}`);
        equal([long.http, long.body.constraint], [422, 'maintenance_costs_period'], 'a period past 366 days is refused by name');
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
    const [left] = await owner`select count(*)::int as n from erp.maintenance_job_decision where description = ${note}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

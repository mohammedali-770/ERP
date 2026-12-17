/**
 * The branch-stock function end to end: the real router, the real driver, 0070's closing time
 * route and read, and a branch's stock through the stock function once it has a closing time.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As change-log.test.ts, two parts, against the synthetic seed (0076):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads their own branch's
 *      closing time and the day it is in, and may not set one.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the administrator
 *      gives BR-002 its first closing time, is answered a retry as one, a stale stamp as stale and
 *      '24:00' by 0070's own refusal, then takes stock in at BR-002 through the stock function;
 *      reads BR-001's closing count due, and is refused one at BR-002, whose day closed with none
 *      (0071). BR-002 then sends a kilogram to BR-001, which receives 0.6 of it; the rest goes
 *      back (0073, W3-C). BR-001's usage between closing counts is read for a stated month, and
 *      refused at WH-001 and for a period too long (0075, W3-E).
 *      The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { branchStock } from '../../_shared/branch-stock.ts';
import { stock } from '../../_shared/stock.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
/** BR-001's closing time, as 0076 seeds it. */
const SEEDED = '01936f00-0000-7000-8000-0000000e7900';
/** RM-RICE by the kilogram (0040). */
const KG = '01936f00-0000-7000-8000-000000004225';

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

Deno.test('as erp_edge, a branch cashier reads their branch\'s closing time and sets none', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await branchStock(call('branch-stock', signedIn.token, 'GET', `/closings?facility_id=${BRANCH_ONE}`), deps);
    const body = await read.json() as Row;
    equal(read.status, 200, 'read');
    equal((body.closings as Row[]).map((c) => [c.code, c.closing, c.as_of_decision_id]), [['BR-001', '02:00', SEEDED]],
      'their own branch, and only it');
    assert(/^\d{4}-\d{2}-\d{2}$/.test((body.closings as Row[])[0]!.business_day), 'the day it is in, as calendar text');
    const set = await branchStock(call('branch-stock', signedIn.token, 'POST', `/closings/${BRANCH_TWO}`, {
      decision_id: crypto.randomUUID(), closing: '23:00', expected_decision_id: null, reason: 'Integration test.',
    }), deps);
    equal([set.status, (await set.json()).status], [403, 'forbidden'], 'a cashier sets no closing time');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('closing times and branch stock, as erp_edge, through the routers and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const note = `Integration test ${crypto.randomUUID().slice(0, 8)}.`;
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
      const first = id();
      const set = (decision: string, closing: string, expected: string | null) =>
        through(branchStock, 'branch-stock', 'POST', `/closings/${BRANCH_TWO}`,
          { decision_id: decision, closing, expected_decision_id: expected, reason: note });

      await t.step('BR-002 is given its first closing time, and a retry is answered as one', async () => {
        equal((await set(first, '23:00', null)).http, 200, 'set');
        const again = await set(first, '23:00', null);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const list = await through(branchStock, 'branch-stock', 'GET', '/closings');
        const two = (list.body.closings as Row[]).find((c) => c.facility_id === BRANCH_TWO);
        equal([two?.closing, two?.as_of_decision_id], ['23:00', first], 'the list holds it');
      });

      await t.step('a stale stamp is stale, and 24:00 is 0070\'s refusal', async () => {
        const stale = await set(id(), '22:00', SEEDED);
        equal([stale.http, stale.body.status, stale.body.constraint], [409, 'stale', 'branch_closing_stale'], 'stale');
        const late = await set(id(), '24:00', first);
        equal([late.http, late.body.constraint], [422, 'branch_closing_is_valid'], '24:00');
      });

      await t.step('stock is then taken in at BR-002 through the stock function', async () => {
        const decision = id();
        const taken = await through(stock, 'stock', 'POST', '/adjustments', {
          decision_id: decision, facility_id: BRANCH_TWO, kind: 'adjustment',
          lines: [{ item_unit_id: KG, quantity: '2', direction: 'in' }], reason: note,
        });
        equal(taken.http, 200, 'taken in');
        const read = await through(stock, 'stock', 'GET', `/decisions/${decision}?facility_id=${BRANCH_TWO}`);
        const list = await through(branchStock, 'branch-stock', 'GET', `/closings?facility_id=${BRANCH_TWO}`);
        equal(read.body.decision.business_date, (list.body.closings as Row[])[0]!.business_day,
          'dated the business day BR-002 is in, by its closing time');
      });

      await t.step('a closing count: BR-001\'s day due is read, and BR-002, given a closing time only now, has no day to close', async () => {
        const due = await through(branchStock, 'branch-stock', 'GET', `/closing-counts/${BRANCH_ONE}`);
        equal(due.http, 200, 'read');
        assert(/^\d{4}-\d{2}-\d{2}$/.test(due.body.due.business_day), 'the last day it closed, as calendar text');
        assert(Date.parse(due.body.due.open_until) - Date.parse(due.body.due.closes_at) === 6 * 3600 * 1000, 'open six hours (W3-A)');
        const counted = await through(branchStock, 'branch-stock', 'POST', `/closing-counts/${BRANCH_TWO}`, {
          decision_id: id(), lines: [{ item_unit_id: KG, quantity: '1' }], reason: note,
        });
        equal([counted.http, counted.body.constraint], [422, 'branch_closing_time_unset'], '0071\'s refusal, by name');
      });

      await t.step('a waste at BR-002 needs its photo: the stock function refuses it, and branch stock takes it with one', async () => {
        const waste = { kind: 'waste', lines: [{ item_unit_id: KG, quantity: '0.5' }], reason: note };
        const bare = await through(stock, 'stock', 'POST', '/adjustments', { ...waste, decision_id: id(), facility_id: BRANCH_TWO });
        equal([bare.http, bare.body.constraint], [422, 'branch_waste_needs_a_photo'], 'no photo, refused by name');
        const decision = id();
        const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46));
        const taken = await through(branchStock, 'branch-stock', 'POST', `/waste/${BRANCH_TWO}`, {
          ...waste, decision_id: decision, occurred_at: null, override_reason: null,
          photos: [{ content_type: 'image/jpeg', content_base64: jpeg }],
        });
        equal(taken.http, 200, 'with a photo');
        const again = await through(branchStock, 'branch-stock', 'POST', `/waste/${BRANCH_TWO}`, {
          ...waste, decision_id: decision, occurred_at: null, override_reason: null,
          photos: [{ content_type: 'image/jpeg', content_base64: jpeg }],
        });
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const photos = await through(branchStock, 'branch-stock', 'GET', `/waste/${BRANCH_TWO}/${decision}/photos`);
        equal((photos.body.photos as Row[]).map((p) => [p.seq, p.content_type, p.byte_size]), [[1, 'image/jpeg', 10]], 'listed');
        const one = await through(branchStock, 'branch-stock', 'GET', `/waste/${BRANCH_TWO}/${decision}/photos/1`);
        equal(one.body.photo.content_base64, jpeg, 'and read whole, byte for byte');
        const fake = await through(branchStock, 'branch-stock', 'POST', `/waste/${BRANCH_TWO}`, {
          ...waste, decision_id: id(), occurred_at: null, override_reason: null,
          photos: [{ content_type: 'image/png', content_base64: jpeg }],
        });
        equal([fake.http, fake.body.constraint], [422, 'branch_waste_photo_is_an_image'], 'a JPEG called a PNG is refused');
      });

      await t.step('a transfer: BR-002 sends to BR-001, which receives part, and the rest goes back (W3-C)', async () => {
        const offered = await through(branchStock, 'branch-stock', 'GET', `/transfer-branches/${BRANCH_TWO}`);
        assert((offered.body.branches as Row[]).some((b) => b.facility_id === BRANCH_ONE), 'BR-001 is offered');
        const transfer = id();
        const sent = await through(branchStock, 'branch-stock', 'POST', `/transfers/${BRANCH_TWO}`, {
          decision_id: transfer, to_facility_id: BRANCH_ONE, lines: [{ item_unit_id: KG, quantity: '1' }], reason: note,
        });
        equal(sent.http, 200, 'sent');
        const incoming = await through(branchStock, 'branch-stock', 'GET', `/transfers/${BRANCH_ONE}`);
        const row = (incoming.body.transfers as Row[]).find((x) => x.transfer_id === transfer);
        equal([row?.direction, row?.state, row?.other_facility_id], ['in', 'sent', BRANCH_TWO], 'listed as on its way in');
        const receipt = id();
        const receive = () => through(branchStock, 'branch-stock', 'POST', `/transfers/${BRANCH_ONE}/${transfer}/receive`, {
          decision_id: receipt, lines: [{ line_no: 1, received: '0.6' }],
        });
        equal((await receive()).http, 200, 'received');
        const again = await receive();
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const lines = await through(branchStock, 'branch-stock', 'GET', `/transfers/${BRANCH_TWO}/${transfer}`);
        equal((lines.body.lines as Row[]).map((l) => [l.sent, l.received, l.returned]), [['1', '0.6', '0.4']],
          'what was sent, what arrived and what went back');
        const cancel = await through(branchStock, 'branch-stock', 'POST', `/transfers/${BRANCH_TWO}/${transfer}/cancel`, {
          decision_id: id(), reason: note,
        });
        equal([cancel.http, cancel.body.constraint], [422, 'branch_transfer_ended'], 'never cancelled once received');
      });

      await t.step('usage between closing counts is read at a branch for two stated days, and refused at a warehouse (0075)', async () => {
        const read = await through(branchStock, 'branch-stock', 'GET', `/usage/${BRANCH_ONE}?from=2026-11-01&to=2026-11-30`);
        equal([read.http, Array.isArray(read.body.usage)], [200, true], 'read');
        const warehouse = await through(branchStock, 'branch-stock', 'GET', `/usage/${WAREHOUSE}?from=2026-11-01&to=2026-11-30`);
        equal([warehouse.http, warehouse.body.constraint], [422, 'branch_usage_at_a_branch'], 'a warehouse, refused by name');
        const long = await through(branchStock, 'branch-stock', 'GET', `/usage/${BRANCH_ONE}?from=2026-01-01&to=2026-11-30`);
        equal([long.http, long.body.constraint], [422, 'branch_usage_period'], 'more than 92 days, 0075\'s refusal');
        const unstated = await through(branchStock, 'branch-stock', 'GET', `/usage/${BRANCH_ONE}?from=2026-11-01`);
        equal(unstated.http, 400, 'a period with no end is never defaulted');
        const row = (read.body.usage as Row[])[0];
        if (row !== undefined) equal([typeof row.sold, typeof row.unaccounted], ['string', 'string'], 'sold and unaccounted as text');
      });

      await t.step('BR-001\'s till sales switch is set from its business day, stopped, and a retry answered as one (0076)', async () => {
        const list = await through(branchStock, 'branch-stock', 'GET', `/closings?facility_id=${BRANCH_ONE}`);
        const today = (list.body.closings as Row[])[0]!.business_day as string;
        const decision = id();
        const on = { decision_id: decision, starts_on: today, expected_decision_id: null, reason: note };
        equal((await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${BRANCH_ONE}`, on)).http, 200, 'on');
        const again = await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${BRANCH_ONE}`, on);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'the retry');
        const read = await through(branchStock, 'branch-stock', 'GET', `/till-deductions?facility_id=${BRANCH_ONE}`);
        const one = (read.body.deductions as Row[]).find((r) => r.facility_id === BRANCH_ONE);
        equal([one?.starts_on, one?.as_of_decision_id], [today, decision], 'read back as calendar text');
        const earlier = await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${BRANCH_ONE}`,
          { decision_id: id(), starts_on: '2026-01-01', expected_decision_id: decision, reason: note });
        equal([earlier.http, earlier.body.constraint], [422, 'till_deduction_starts_ahead'], 'no day before the branch\'s own');
        const stale = await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${BRANCH_ONE}`,
          { decision_id: id(), starts_on: today, expected_decision_id: null, reason: note });
        equal([stale.http, stale.body.status, stale.body.constraint], [409, 'stale', 'till_deduction_stale'], 'a stale stamp');
        const off = await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${BRANCH_ONE}`,
          { decision_id: id(), starts_on: null, expected_decision_id: decision, reason: note });
        equal(off.http, 200, 'stopped');
        const warehouse = await through(branchStock, 'branch-stock', 'POST', `/till-deductions/${WAREHOUSE}`,
          { decision_id: id(), starts_on: today, expected_decision_id: null, reason: note });
        equal([warehouse.http, warehouse.body.constraint], [422, 'till_deduction_is_a_branchs'], 'a warehouse, refused by name');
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
    const [left] = await owner`select count(*)::int as n from erp.branch_closing_decision where reason = ${note}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

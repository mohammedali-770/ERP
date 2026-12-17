/**
 * The branch-orders function end to end: the real router, the real driver, 0026's routes,
 * and the stock a dispatch and a receipt move, read through the stock function.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As purchase-orders.test.ts, two parts, against the synthetic seed, which opens branch
 * orders as `pilot` (0026 alone leaves them hidden), lets the branch workers place and
 * receive, the warehouse manager approve, send and reverse, and the accountant nothing,
 * and seeds three orders to WH-001 (0087): BR-001's rejected and waiting ones, and
 * BR-002's approved one.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no orders at the
 *      warehouse, none for the organisation, and places none for BR-002.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK,
 *      each request in its own savepoint, the rollback checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { branchOrders } from '../../_shared/branch-orders.ts';
import { stock } from '../../_shared/stock.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const WORKER = '01936f00-0000-7000-8000-000000000901';
const COLLEAGUE = '01936f00-0000-7000-8000-000000000902';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const CHICKEN = '01936f00-0000-7000-8000-000000004101';
/** Chicken in cartons of 10 kg, at 190.00 a carton. */
const CARTON = '01936f00-0000-7000-8000-000000004203';
/** BR-001's order waiting at WH-001, placed by decision …6303; BR-002's approved one. */
const WAITING = '01936f00-0000-7000-8000-000000006402';
const WAITING_PLACED = '01936f00-0000-7000-8000-000000006303';
const APPROVED = '01936f00-0000-7000-8000-000000006403';
/** Inside BR-001's area of 150 m, read to within 20 m; and two kilometres north of it. */
const HERE = { latitude: '24.713700', longitude: '46.675300', accuracy_m: '20' };
const FAR = { latitude: '24.731600', longitude: '46.675300', accuracy_m: '20' };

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

Deno.test('as erp_edge, a branch cashier acts only at their branch', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    for (const path of ['', `?facility_id=${WAREHOUSE}`, `?facility_id=${BRANCH_TWO}`]) {
      const list = await branchOrders(call('branch-orders', signedIn.token, 'GET', path), deps);
      equal([list.status, (await list.json()).status], [403, 'forbidden'], `a BR-001 cashier reads nothing at '${path}'`);
    }
    const place = await branchOrders(call('branch-orders', signedIn.token, 'POST', '', {
      decision_id: crypto.randomUUID(), branch_order_id: crypto.randomUUID(), facility_id: BRANCH_TWO, branch_id: BRANCH_TWO,
      supplier_id: WAREHOUSE, lines: [{ item_unit_id: CARTON, quantity: '1' }], note: null, position: null,
    }), deps);
    equal([place.status, (await place.json()).status], [403, 'forbidden'], 'nor places an order at another branch');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every branch-orders route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8);
  const note = `Integration test ${suffix}.`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${MANAGER}::uuid, '100904', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const worker = await db.signIn('1001', '100001', testSource());
      const colleague = await db.signIn('1002', '100002', testSource());
      const manager = await db.signIn('1004', '100904', testSource());
      assert(worker.status === 'ok' && colleague.status === 'ok' && manager.status === 'ok',
        'two of BR-001\'s workers and the warehouse manager sign in');
      class Refused extends Error {
        constructor(readonly answer: { http: number; body: Row }) { super('refused'); }
      }
      const routers = { 'branch-orders': branchOrders, stock } as const;
      const through = async (fn: keyof typeof routers, method: string, path: string, body: unknown, token: string) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await routers[fn](call(fn, token, method, path, body), { ...deps, db: makeDb(sp) });
            const answer = { http: response.status, body: await response.json() as Row };
            if (answer.http >= 400) throw new Refused(answer);
            return answer;
          });
        } catch (error) {
          if (error instanceof Refused) return error.answer;
          throw error;
        }
      };
      const send = (method: string, path: string, body: unknown, token: string) =>
        through('branch-orders', method, path, body, token);
      const order = async (orderId: string, facility = WAREHOUSE, token = manager.token): Promise<Row> => {
        const r = await send('GET', `/${orderId}?facility_id=${facility}`, undefined, token);
        equal(r.http, 200, `the order ${orderId}`);
        return r.body.order as Row;
      };
      const chickenAtWarehouse = async (): Promise<string | undefined> => {
        const page = await through('stock', 'GET', `?facility_id=${WAREHOUSE}&search=RM-CHK-BREAST`, undefined, manager.token);
        return (page.body.balances as Row[]).find((b) => b.item_id === CHICKEN)?.on_hand;
      };

      await t.step('the whole branch reads its orders; the supplier reads every one sent to it', async () => {
        const branch = await send('GET', `?facility_id=${BRANCH_ONE}`, undefined, colleague.token);
        const orders = branch.body.orders as Row[];
        equal(orders.map((o) => [o.number, o.state]),
          [['WH-001-BO-20261005-0001', 'pending'], ['WH-001-BO-20261004-0001', 'rejected']],
          'BR-001\'s two orders, newest first, to a worker who placed neither (B4)');
        const waiting = orders[0]!;
        equal([waiting.total_minor, typeof waiting.seq, waiting.business_date, waiting.for_date, waiting.line_count],
          [42000, 'string', '2026-10-05', '2026-10-05', 2], 'an amount as a number, a seq and the days as text');
        const supplier = await send('GET', `?facility_id=${WAREHOUSE}`, undefined, manager.token);
        equal((supplier.body.orders as Row[]).length, 3, 'WH-001 reads all three');
        const elsewhere = await send('GET', `/${APPROVED}?facility_id=${BRANCH_ONE}`, undefined, worker.token);
        equal([elsewhere.http, elsewhere.body.constraint], [404, 'branch_order_exists'],
          'BR-002\'s order asked for at BR-001 answers as a missing one');
        const other = await send('GET', `?facility_id=${BRANCH_TWO}`, undefined, worker.token);
        equal(other.http, 403, 'nor does a BR-001 worker read at BR-002');
      });

      await t.step('0041: a quick fill from the last order BR-001 placed, never the rejected one', async () => {
        const r = await send('GET', `/quick-fill?facility_id=${BRANCH_ONE}&supplier_id=${WAREHOUSE}&basis=last`, undefined, colleague.token);
        equal(r.http, 200, 'quick fill read');
        equal((r.body.lines as Row[]).map((l) => [l.code, l.unit_key, l.quantity, l.orders_read]),
          [['PK-MEAL-BOX-M', 'carton', '1', 1], ['RM-CHK-BREAST', 'carton', '2', 1]], 'the pending order\'s lines, as text');
      });

      await t.step('the order form lists what the supplier supplies, priced now, with the par', async () => {
        const form = await send('GET', `/catalogue?facility_id=${BRANCH_ONE}&branch_id=${BRANCH_ONE}&supplier_id=${WAREHOUSE}`,
          undefined, worker.token);
        const carton = (form.body.catalogue as Row[]).find((c) => c.item_unit_id === CARTON);
        equal([carton?.factor, carton?.price_minor, carton?.par], ['10', 19000, '30'],
          'a factor and a par as text, a price as a number');
      });

      await t.step('one order reads whole: quantities as text, prices as numbers', async () => {
        const o = await order(APPROVED);
        equal([o.state, o.for_date, o.total_minor], ['approved', '2026-10-06', 38000], 'approved, for the next day');
        equal((o.lines as Row[]).map((l) => [l.unit_key, l.quantity, l.price_minor, l.amount_minor]),
          [['carton', '2', 19000, 38000], ['piece', '50', 0, 0]], 'the lines its approval stated');
      });

      const placed = id();
      const fresh = id();
      await t.step('a worker at the branch places an order, from inside its area; a retry is a retry', async () => {
        const withdraw = await send('POST', `/${WAITING}/cancel`,
          { decision_id: id(), facility_id: BRANCH_ONE, note, position: HERE }, worker.token);
        equal(withdraw.http, 200, 'the waiting order withdrawn, at the branch');
        const body = {
          decision_id: placed, branch_order_id: fresh, facility_id: BRANCH_ONE, branch_id: BRANCH_ONE, supplier_id: WAREHOUSE,
          lines: [{ item_unit_id: CARTON, quantity: '1' }], note, position: HERE,
        };
        const nowhere = await send('POST', '', { ...body, position: null }, worker.token);
        equal([nowhere.http, nowhere.body.constraint], [422, 'position_required'], 'at the branch, the phone says where it is (B5)');
        const far = await send('POST', '', { ...body, position: FAR }, worker.token);
        equal([far.http, far.body.constraint], [422, 'position_outside_facility'], 'and is refused two kilometres away');
        const numeric = await send('POST', '', { ...body, lines: [{ item_unit_id: CARTON, quantity: 1 }] }, worker.token);
        equal([numeric.http, numeric.body], [400, { status: 'malformed', field: 'lines[0].quantity' }], 'a quantity is decimal text');
        equal(await send('POST', '', body, worker.token),
          { http: 200, body: { status: 'ok', decision_id: placed, branch_order_id: fresh } }, 'placed');
        const retry = await send('POST', '', body, worker.token);
        equal([retry.http, retry.body.status, retry.body.constraint], [409, 'already_recorded', 'branch_order_decision_pkey'], 'a retry');
        const o = await order(fresh, BRANCH_ONE, colleague.token);
        equal([o.state, o.total_minor, (o.decisions as Row[]).map((d) => d.decision_id)], ['pending', 19000, [placed]],
          'which the order confirms, to the branch\'s other worker');
        assert(/^WH-001-BO-\d{8}-\d{4}$/.test(o.number), `numbered in the supplier's day: ${o.number}`);
        const second = await send('POST', '', { ...body, decision_id: id(), branch_order_id: id() }, worker.token);
        equal([second.http, second.body.constraint], [422, 'branch_order_one_pending'], 'one waiting order per branch and supplier');
      });

      const changed = id();
      await t.step('the branch changes its waiting order against the stamp it read', async () => {
        const body = {
          decision_id: changed, facility_id: BRANCH_ONE, expected_decision_id: WAITING_PLACED,
          lines: [{ item_unit_id: CARTON, quantity: '3' }], note: null, position: HERE,
        };
        const stale = await send('POST', `/${fresh}/change`, body, worker.token);
        equal([stale.http, stale.body.status], [409, 'stale'], 'a stamp from another order is stale');
        equal((await send('POST', `/${fresh}/change`, { ...body, expected_decision_id: placed }, colleague.token)).http, 200,
          'changed by the other worker');
        equal((await order(fresh)).total_minor, 57000, 'three cartons, at the price of the order\'s moment');
      });

      const approval = id();
      await t.step('the warehouse approves it, raised (B7); the branch does not approve its own', async () => {
        const body = {
          decision_id: approval, facility_id: WAREHOUSE, expected_decision_id: changed,
          lines: [{ item_unit_id: CARTON, quantity: '4' }], note: null,
        };
        const own = await send('POST', `/${fresh}/approve`, { ...body, facility_id: BRANCH_ONE }, worker.token);
        assert(own.http === 403 || own.http === 422, `a branch worker does not approve: ${own.http}`);
        equal((await send('POST', `/${fresh}/approve`, body, manager.token)).http, 200, 'approved, raised to four cartons');
        const retry = await send('POST', `/${fresh}/approve`, body, manager.token);
        equal([retry.http, retry.body.status], [409, 'already_recorded'], 'an approval retried');
        const o = await order(fresh);
        equal([o.state, o.total_minor, o.lines_decision_id], ['approved', 76000, approval], 'its approval\'s lines in force');
      });

      const sent = id();
      await t.step('stock leaves the warehouse when the order is sent (B1), and only through its order comes back', async () => {
        equal(await chickenAtWarehouse(), '121.5', 'before');
        const body = { decision_id: sent, facility_id: WAREHOUSE, note: null, override_reason: null };
        equal(await send('POST', `/${fresh}/dispatch`, body, manager.token), { http: 200, body: { status: 'ok', decision_id: sent } },
          'sent');
        equal(await chickenAtWarehouse(), '81.5', 'forty kilograms out');
        const retry = await send('POST', `/${fresh}/dispatch`, body, manager.token);
        equal([retry.http, retry.body.constraint], [409, 'branch_order_decision_pkey'], 'a dispatch retried, on the order\'s log');
        equal(await chickenAtWarehouse(), '81.5', 'and nothing more left');
        const viaStock = await through('stock', 'POST', `/decisions/${sent}/reverse`, {
          decision_id: id(), facility_id: WAREHOUSE, reason: note,
        }, manager.token);
        equal([viaStock.http, viaStock.body.constraint], [422, 'stock_dispatch_reversed_through_its_order'], 'the stock route refuses');
        const cancel = await send('POST', `/${fresh}/cancel`, { decision_id: id(), facility_id: WAREHOUSE, note, position: null },
          manager.token);
        equal([cancel.http, cancel.body.constraint], [422, 'branch_order_is_sent'], 'nothing is cancelled once sent (B3)');
      });

      const received = id();
      await t.step('the branch says what arrived: the short goes back, the damaged stays out (B2)', async () => {
        const body = {
          decision_id: received, facility_id: BRANCH_ONE, note: null, position: HERE,
          lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '1' }],
        };
        const over = await send('POST', `/${fresh}/receive`, {
          ...body, decision_id: id(), lines: [{ line_no: 1, short_quantity: '3', damaged_quantity: '2' }],
        }, colleague.token);
        equal([over.http, over.body.constraint], [422, 'branch_order_receipt_not_more_than_sent'], 'never more than was sent');
        equal((await send('POST', `/${fresh}/receive`, body, colleague.token)).http, 200, 'received');
        equal(await chickenAtWarehouse(), '86.5', 'half a carton returned to the warehouse');
        const o = await order(fresh, BRANCH_ONE, worker.token);
        equal([o.state, (o.receipts as Row[]).map((r) => (r.lines as Row[])[0]?.received_quantity)], ['received', ['2.5']],
          'two and a half cartons arrived whole');
      });

      await t.step('0045: the branch adds a photo of the damage; both sides read it back, byte for byte', async () => {
        const photo = id();
        const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46));
        const body = { photo_id: photo, facility_id: BRANCH_ONE, receipt_decision_id: received, content_type: 'image/jpeg', content_base64: jpeg };
        equal((await send('POST', `/${fresh}/photos`, body, colleague.token)).http, 200, 'added');
        const again = await send('POST', `/${fresh}/photos`, body, colleague.token);
        equal([again.http, again.body.status], [409, 'already_recorded'], 'a retry is a retry');
        const notImage = await send('POST', `/${fresh}/photos`, { ...body, photo_id: id(), content_type: 'image/png' }, colleague.token);
        equal([notImage.http, notImage.body.constraint], [422, 'delivery_photo_is_an_image'], 'a JPEG is not a PNG');
        const listed = await send('GET', `/${fresh}/photos?facility_id=${WAREHOUSE}`, undefined, manager.token);
        equal((listed.body.photos as Row[]).map((p) => [p.seq, p.content_type, p.byte_size]), [[1, 'image/jpeg', 8]], 'the supplier sees it');
        const one = await send('GET', `/${fresh}/photos/${photo}?facility_id=${WAREHOUSE}`, undefined, manager.token);
        equal((one.body.photo as Row).content_base64, jpeg, 'its bytes, as sent');
      });

      await t.step('a receipt and a dispatch are reversed, in that order, with the stock they moved', async () => {
        const early = await send('POST', `/${fresh}/dispatch/reverse`,
          { decision_id: id(), facility_id: WAREHOUSE, note, override_reason: null }, manager.token);
        equal([early.http, early.body.constraint], [422, 'branch_order_is_received'], 'the receipt first');
        const unreceive = id();
        equal((await send('POST', `/${fresh}/receipt/reverse`,
          { decision_id: unreceive, facility_id: WAREHOUSE, note, override_reason: null }, manager.token)).http, 200, 'receipt reversed');
        equal([(await order(fresh)).state, await chickenAtWarehouse()], ['dispatched', '81.5'], 'sent again, the return gone back out');
        const retry = await send('POST', `/${fresh}/receipt/reverse`,
          { decision_id: unreceive, facility_id: WAREHOUSE, note, override_reason: null }, manager.token);
        equal([retry.http, retry.body.status], [409, 'already_recorded'], 'a reversal retried');
        equal((await send('POST', `/${fresh}/dispatch/reverse`,
          { decision_id: id(), facility_id: WAREHOUSE, note, override_reason: null }, manager.token)).http, 200, 'dispatch reversed');
        equal([(await order(fresh)).state, await chickenAtWarehouse()], ['approved', '121.5'], 'approved again, the stock back');
      });

      await t.step('the supplier rejects a waiting order and cancels an approved one, saying why', async () => {
        const noNote = await send('POST', `/${APPROVED}/cancel`, { decision_id: id(), facility_id: WAREHOUSE, note: '  ', position: null },
          manager.token);
        equal([noNote.http, noNote.body.constraint], [422, 'branch_order_note_is_stated'], 'a cancellation says why');
        equal((await send('POST', `/${APPROVED}/cancel`, { decision_id: id(), facility_id: WAREHOUSE, note, position: null },
          manager.token)).http, 200, 'cancelled at the supplier');
        equal((await order(APPROVED)).state, 'cancelled', 'cancelled');
        const placedAgain = id();
        equal((await send('POST', '', {
          decision_id: id(), branch_order_id: placedAgain, facility_id: null, branch_id: BRANCH_TWO, supplier_id: WAREHOUSE,
          lines: [{ item_unit_id: CARTON, quantity: '1' }], note, position: null,
        }, manager.token)).http, 200, 'placed for BR-002 by someone acting for the organisation, with no position (B5)');
        equal((await send('POST', `/${placedAgain}/reject`, { decision_id: id(), facility_id: WAREHOUSE, note }, manager.token)).http,
          200, 'rejected');
        equal((await order(placedAgain)).state, 'rejected', 'rejected');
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
        (select count(*)::int from erp.branch_order) as orders,
        (select on_hand::text from erp.stock_balance where facility_id = ${WAREHOUSE}::uuid and item_id = ${CHICKEN}::uuid) as chicken,
        (select count(*)::int from erp.person_credential
          where person_id = ${MANAGER}::uuid) as pins`;
    equal([left?.['decisions'], left?.['orders'], left?.['chicken'], left?.['pins']], [0, 3, '121.5', 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));

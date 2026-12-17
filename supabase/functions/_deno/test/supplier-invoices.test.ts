/**
 * The supplier-invoices function end to end: the real router, the real driver, 0050's routes,
 * as the accountant bills an order received at WH-001 and the administrator approves what
 * differs.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As cash-purchases.test.ts, two parts, against the synthetic seed: WH-001-PO-20261001-0001
 * (…5903) is approved, from SUP-PACK, for meal boxes at 400.00 riyals a carton and 15% VAT.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no invoice and records
 *      none.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: ten
 *      cartons are received; the accountant finds the order, bills it — matched, retried, a
 *      number repeated in another spelling refused — and bills two more cartons, which differ
 *      and wait; the accountant may not approve, the administrator does; the list and the
 *      invoice read whole, in halalas; the first is voided. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { supplierInvoices } from '../../_shared/supplier-invoices.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ORDER = '01936f00-0000-7000-8000-000000005903';
const ORDER_NUMBER = 'WH-001-PO-20261001-0001';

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
  new Request(`http://edge.test/functions/v1/supplier-invoices${path}`, {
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

/** Today at WH-001, 'YYYY-MM-DD', as the console works it out. */
function riyadhDay(): string {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

Deno.test('as erp_edge, a branch cashier reads no supplier invoice and records none', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await supplierInvoices(call(signedIn.token, 'GET', ''), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a cashier reads no invoice');
    const record = await supplierInvoices(call(signedIn.token, 'POST', '', {
      decision_id: crypto.randomUUID(), supplier_invoice_id: crypto.randomUUID(), purchase_order_id: ORDER,
      number: 'INV-X', invoice_date: riyadhDay(), due_date: null, vat_minor: 0, total_minor: 0,
      lines: [{ line_no: 1, quantity: '1', price_minor: 40000 }], reason: 'Integration test.',
    }), deps);
    equal([record.status, (await record.json()).status], [403, 'forbidden'], 'and records none');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every supplier invoices route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
  const number = `IT-${suffix}`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.receive_purchase_order(${id()}::uuid, ${WAREHOUSE}::uuid, ${ORDER}::uuid, null,
                 '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, ${MANAGER}::uuid, now())`;
      const db = makeDb(tx);
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the administrator signs in');
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(accountant.status === 'ok', 'the accountant signs in');
      const as = (token: string) => async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await supplierInvoices(call(token, method, path, body),
              { db: makeDb(sp), allowedOrigins: new Set<string>() });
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
      const byAccountant = as(accountant.token);
      const byAdmin = as(admin.token);

      const first = id();
      const bill = {
        decision_id: id(), supplier_invoice_id: first, purchase_order_id: ORDER, number, invoice_date: riyadhDay(),
        due_date: null, vat_minor: 60000, total_minor: 460000,
        lines: [{ line_no: 1, quantity: '10', price_minor: 40000 }], reason: 'Delivered with the goods.',
      };
      const second = id();

      await t.step('the order is found, billed whole and matched; a retry is a retry; a number repeated is refused', async () => {
        const orders = await byAccountant('GET', '/orders');
        assert((orders.body.orders as Row[]).some((o) => o.number === ORDER_NUMBER), 'the order is offered');
        const order = await byAccountant('GET', `/orders/${ORDER}`);
        equal(((order.body.order as Row).lines as Row[]).map((l) => [l.line_no, l.received, l.invoiced, l.price_minor]),
          [[1, '10', '0', 40000]], 'what it received and what is billed');
        const done = await byAccountant('POST', '', bill);
        equal([done.http, done.body.supplier_invoice_id], [200, first], 'recorded');
        const again = await byAccountant('POST', '', bill);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'supplier_invoice_decision_pkey'], 'retry');
        const repeated = await byAccountant('POST', '', {
          ...bill, decision_id: id(), supplier_invoice_id: id(), number: ` ${number.toLowerCase().replace('-', ' ')} `,
        });
        equal([repeated.http, repeated.body.constraint], [409, 'supplier_invoice_number_once'], 'the same number, spelled otherwise');
        const text = await byAccountant('POST', '', { ...bill, decision_id: id(), total_minor: '460000' });
        equal([text.http, text.body.field], [400, 'total_minor'], 'an amount as text never reaches the database');
      });

      await t.step('two more cartons differ and wait for someone else to approve', async () => {
        const more = await byAccountant('POST', '', {
          ...bill, decision_id: id(), supplier_invoice_id: second, number: `${number}-2`, vat_minor: 12000, total_minor: 92000,
          lines: [{ line_no: 1, quantity: '2', price_minor: 40000 }],
        });
        equal(more.http, 200, 'recorded');
        const own = await byAccountant('POST', `/${second}/approve`, { decision_id: id(), reason: 'Checked.' });
        equal(own.http, 403, 'the accountant holds no approve');
        const approved = await byAdmin('POST', `/${second}/approve`, { decision_id: id(), reason: 'Two cartons came later.' });
        equal(approved.http, 200, 'the administrator approves');
      });

      await t.step('the list and the invoice read whole, in halalas', async () => {
        const list = await byAccountant('GET', `?supplier_id=${(await byAccountant('GET', `/orders/${ORDER}`)).body.order.supplier_id}`);
        const mine = (list.body.invoices as Row[]).filter((i) => i.number.startsWith(number));
        equal(mine.map((i) => [i.number, i.state, i.total_minor, i.purchase_order_number]).sort(),
          [[number, 'matched', 460000, ORDER_NUMBER], [`${number}-2`, 'approved', 92000, ORDER_NUMBER]], 'listed');
        const one = await byAccountant('GET', `/${second}`);
        const invoice = one.body.invoice as Row;
        equal([invoice.state, invoice.subtotal_minor, invoice.vat_minor, invoice.expected_vat_minor, invoice.invoice_date],
          ['approved', 80000, 12000, 12000, riyadhDay()], 'its header');
        equal((invoice.lines as Row[]).map((l) => [l.quantity, l.available_quantity, l.quantity_differs, l.price_differs]),
          [['2', '0', true, false]], 'its line');
        equal((invoice.history as Row[]).map((h) => h.kind), ['invoice_recorded', 'invoice_approved'], 'its history');
      });

      await t.step('the accountant adds the invoice\'s scanned copies, up to three, read whole only when asked (0057)', async () => {
        const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10));
        const copies = [id(), id(), id()];
        for (const copyId of copies) {
          const added = await byAccountant('POST', `/${first}/copies`, { copy_id: copyId, content_type: 'image/jpeg', content_base64: jpeg });
          equal([added.http, added.body.copy_id], [200, copyId], 'added');
        }
        const again = await byAccountant('POST', `/${first}/copies`, { copy_id: copies[0], content_type: 'image/jpeg', content_base64: jpeg });
        equal([again.http, again.body.constraint], [409, 'supplier_invoice_copy_pkey'], 'retry');
        const fourth = await byAccountant('POST', `/${first}/copies`, { copy_id: id(), content_type: 'image/jpeg', content_base64: jpeg });
        equal([fourth.http, fourth.body.constraint], [422, 'supplier_invoice_copy_at_most_three'], 'a fourth is refused');
        const listed = await byAdmin('GET', `/${first}/copies`);
        equal((listed.body.copies as Row[]).map((c) => [c.copy_id, c.seq, c.content_type, c.byte_size]),
          copies.map((c, i) => [c, i + 1, 'image/jpeg', 6]), 'listed without their bytes');
        const whole = await byAdmin('GET', `/${first}/copies/${copies[1]}`);
        equal([whole.http, (whole.body.copy as Row).content_base64], [200, jpeg], 'read whole');
        const elsewhere = await byAdmin('GET', `/${second}/copies/${copies[1]}`);
        equal(elsewhere.http, 404, 'never under another invoice');
      });

      await t.step('the matched invoice is voided, once', async () => {
        const voided = await byAccountant('POST', `/${first}/void`, { decision_id: id(), reason: 'Sent twice by the supplier.' });
        equal(voided.http, 200, 'voided');
        const twice = await byAccountant('POST', `/${first}/void`, { decision_id: id(), reason: 'Again.' });
        equal([twice.http, twice.body.constraint], [422, 'supplier_invoice_is_finished'], 'once');
        const late = await byAccountant('POST', `/${second}/copies`, {
          copy_id: id(), content_type: 'application/pdf', content_base64: btoa('%PDF-1.7'),
        });
        equal(late.http, 200, 'an approved invoice still takes a copy');
        const onVoided = await byAccountant('POST', `/${first}/copies`, {
          copy_id: id(), content_type: 'application/pdf', content_base64: btoa('%PDF-1.7'),
        });
        equal([onVoided.http, onVoided.body.constraint], [422, 'supplier_invoice_copy_invoice_stands'], 'a voided one takes none');
        const unknown = await byAccountant('POST', `/${first}/pay`, { decision_id: id(), reason: 'No.' });
        equal(unknown.http, 404, 'nothing here pays');
      });

      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await edge.end();
  }
  // The rollback is checked, not assumed.
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  try {
    const [left] = await owner`select
        (select count(*)::int from erp.supplier_invoice where number like ${number + '%'}) as invoices`;
    equal(left?.['invoices'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

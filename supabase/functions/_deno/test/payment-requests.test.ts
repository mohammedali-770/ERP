/**
 * The payment-requests function end to end: the real router, the real driver, 0051's routes,
 * as the accountant asks for an invoice to be paid, the CFO approves, and the accountant marks
 * it paid by hand.
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As supplier-invoices.test.ts, two parts, against the synthetic seed: WH-001-PO-20261001-0001
 * (…5903) is approved, from SUP-PACK, for meal boxes at 400.00 riyals a carton and 15% VAT.
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads no payment request and
 *      raises none.
 *
 *   2. EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: ten
 *      cartons are received and billed, matched; the accountant finds the invoice to pay and
 *      asks for 3,000.00 of it — retried, then too much refused; the accountant may not approve,
 *      the CFO does; the accountant marks it paid by hand; the list and the request read whole,
 *      in halalas; the rest is asked for and cancelled; a discount and the payment taken back are
 *      asked and approved by the CFO (0052); a supplier's statement is typed in and checked line
 *      by line (0054). The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { paymentRequests } from '../../_shared/payment-requests.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const CFO = '01936f00-0000-7000-8000-000000000950';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ORDER = '01936f00-0000-7000-8000-000000005903';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const BRANCH = '01936f00-0000-7000-8000-000000000401';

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
  new Request(`http://edge.test/functions/v1/payment-requests${path}`, {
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

/** Today in Riyadh, 'YYYY-MM-DD', as the console works it out. */
function riyadhDay(): string {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 0094_payables_lists' RENT category and the organisation's CC-HQ (0056). */
const RENT_CATEGORY = '01936f00-0000-7000-8000-0000000c5621';
const HQ_CENTRE = '01936f00-0000-7000-8000-0000000c5641';

Deno.test('as erp_edge, a branch cashier reads no payment request and raises none', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const read = await paymentRequests(call(signedIn.token, 'GET', ''), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a cashier reads no request');
    const raise = await paymentRequests(call(signedIn.token, 'POST', '', {
      decision_id: crypto.randomUUID(), payment_request_id: crypto.randomUUID(), supplier_invoice_id: crypto.randomUUID(),
      amount_minor: 100, pay_by: null, reason: 'Integration test.', expense_category_id: crypto.randomUUID(),
      cost_centre_id: crypto.randomUUID(),
    }), deps);
    equal([raise.status, (await raise.json()).status], [403, 'forbidden'], 'and raises none');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('every payment requests route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const number = `PR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const id = () => crypto.randomUUID();
  const invoice = id();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${CFO}::uuid, '100950', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.receive_purchase_order(${id()}::uuid, ${WAREHOUSE}::uuid, ${ORDER}::uuid, null,
                 '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, ${MANAGER}::uuid, now())`;
      await tx`select erp.record_supplier_invoice(${id()}::uuid, ${invoice}::uuid, ${ORDER}::uuid, ${number}::text,
                 ${riyadhDay()}::date, null, 60000, 460000,
                 '[{"line_no": 1, "quantity": "10", "price_minor": 40000}]'::jsonb, 'Integration test.',
                 ${ACCOUNTANT}::uuid, now())`;
      const db = makeDb(tx);
      const cfo = await db.signIn('1050', '100950', testSource());
      assert(cfo.status === 'ok', 'the CFO signs in');
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(accountant.status === 'ok', 'the accountant signs in');
      const as = (token: string) => async (method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await paymentRequests(call(token, method, path, body),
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
      const byCfo = as(cfo.token);

      const first = id();
      const raise = {
        decision_id: id(), payment_request_id: first, supplier_invoice_id: invoice, amount_minor: 300000, pay_by: null,
        reason: 'First part, as agreed.', expense_category_id: RENT_CATEGORY, cost_centre_id: HQ_CENTRE,
      };
      const rest = id();

      await t.step('the invoice is offered, part of it asked for; a retry is a retry; too much is refused', async () => {
        const offered = await byAccountant('GET', '/invoices');
        const mine = (offered.body.invoices as Row[]).find((i) => i.supplier_invoice_id === invoice);
        equal([mine?.number, mine?.total_minor, mine?.left_minor], [number, 460000, 460000], 'offered whole');
        equal(JSON.stringify(mine?.possible_repeats), '[]', 'and it repeats no other invoice (0053)');
        const done = await byAccountant('POST', '', raise);
        equal([done.http, done.body.payment_request_id], [200, first], 'raised');
        const again = await byAccountant('POST', '', raise);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'payment_request_decision_pkey'], 'retry');
        const much = await byAccountant('POST', '', { ...raise, decision_id: id(), payment_request_id: id(), amount_minor: 160001 });
        equal([much.http, much.body.constraint], [422, 'payment_request_more_than_left'], 'no more than is left');
        const text = await byAccountant('POST', '', { ...raise, decision_id: id(), amount_minor: '300000' });
        equal([text.http, text.body.field], [400, 'amount_minor'], 'an amount as text never reaches the database');
      });

      await t.step('the accountant may not approve; the CFO does, and the accountant marks it paid by hand', async () => {
        const own = await byAccountant('POST', `/${first}/approve`, { decision_id: id(), repeat_checked: false, reason: 'Checked.' });
        equal(own.http, 403, 'the accountant holds no approve');
        const early = await byAccountant('POST', `/${first}/paid`, {
          decision_id: id(), paid_on: riyadhDay(), method: 'bank_transfer', reference: 'TRX-1', reason: 'Sent.',
        });
        equal([early.http, early.body.constraint], [422, 'payment_request_not_approved'], 'not before the CFO approves');
        const unstated = await byCfo('POST', `/${first}/approve`, { decision_id: id(), reason: 'Within budget.' });
        equal([unstated.http, unstated.body.field], [400, 'repeat_checked'], 'an approval states whether a repeat was checked (0053)');
        const read = await byCfo('GET', `/${first}`);
        equal(JSON.stringify((read.body.request as Row).possible_repeats), '[]', 'no other invoice of this supplier and total: nothing to check');
        const approved = await byCfo('POST', `/${first}/approve`, { decision_id: id(), repeat_checked: false, reason: 'Within budget.' });
        equal(approved.http, 200, 'the CFO approves');
        const paid = await byAccountant('POST', `/${first}/paid`, {
          decision_id: id(), paid_on: riyadhDay(), method: 'bank_transfer', reference: ' TRX-1 ', reason: 'Sent from the bank.',
        });
        equal(paid.http, 200, 'marked paid');
        const send = await byAccountant('POST', `/${first}/send`, { decision_id: id(), reason: 'No.' });
        equal(send.http, 404, 'nothing here sends money');
      });

      await t.step('the list and the request read whole, in halalas', async () => {
        const list = await byCfo('GET', '?state=paid');
        const mine = (list.body.requests as Row[]).filter((r) => r.invoice_number === number);
        equal(mine.map((r) => [r.amount_minor, r.state, r.paid_on]), [[300000, 'paid', riyadhDay()]], 'listed');
        const one = await byCfo('GET', `/${first}`);
        const request = one.body.request as Row;
        equal([request.state, request.amount_minor, request.invoice_total_minor, request.invoice_number],
          ['paid', 300000, 460000, number], 'its header');
        equal((request.history as Row[]).map((h) => [h.kind, h.method, h.reference]),
          [['request_raised', null, null], ['request_approved', null, null], ['request_paid', 'bank_transfer', 'TRX-1']],
          'its history');
      });

      await t.step('the accountant adds the payment\'s proof against its stamp; the CFO reads it whole (0057)', async () => {
        const stamp = ((await byCfo('GET', `/${first}`)).body.request as Row).as_of_decision_id as string;
        const proof = id();
        const slip = { copy_id: proof, expected_decision_id: stamp, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7 slip') };
        const cfoAdds = await byCfo('POST', `/${first}/proofs`, { ...slip, copy_id: id() });
        equal(cfoAdds.http, 403, 'the CFO holds no write');
        equal((await byAccountant('POST', `/${first}/proofs`, slip)).http, 200, 'the accountant adds it');
        const again = await byAccountant('POST', `/${first}/proofs`, slip);
        equal([again.http, again.body.constraint], [409, 'payment_proof_pkey'], 'retry');
        const lying = await byAccountant('POST', `/${first}/proofs`, { ...slip, copy_id: id(), content_type: 'image/png' });
        equal([lying.http, lying.body.constraint], [422, 'payment_proof_is_a_scan'], 'a PDF sent as a PNG is refused');
        const stale = await byAccountant('POST', `/${first}/proofs`, { ...slip, copy_id: id(), expected_decision_id: id() });
        equal([stale.http, stale.body.constraint], [422, 'payment_proof_stale'], 'against another stamp, refused');
        const listed = await byCfo('GET', `/${first}/proofs`);
        equal((listed.body.proofs as Row[]).map((p) => [p.copy_id, p.seq, p.byte_size, p.current, p.paid_decision_id]),
          [[proof, 1, 13, true, stamp]], 'listed without its bytes');
        const whole = await byCfo('GET', `/${first}/proofs/${proof}`);
        equal([whole.http, atob((whole.body.proof as Row).content_base64 as string)], [200, '%PDF-1.7 slip'], 'read whole');
        const unpaid = await byAccountant('POST', `/${rest}/proofs`, { ...slip, copy_id: id() });
        equal(unpaid.http, 404, 'a request not raised yet is missing');
      });

      await t.step('the rest is asked for, then cancelled; the CFO cancels nothing', async () => {
        const asked = await byAccountant('POST', '', {
          ...raise, decision_id: id(), payment_request_id: rest, amount_minor: 160000, pay_by: riyadhDay(),
        });
        equal(asked.http, 200, 'the rest asked for');
        const cfoCancel = await byCfo('POST', `/${rest}/cancel`, { decision_id: id(), reason: 'No.' });
        equal(cfoCancel.http, 403, 'the CFO holds no write');
        const cancelled = await byAccountant('POST', `/${rest}/cancel`, { decision_id: id(), reason: 'Asked twice.' });
        equal(cancelled.http, 200, 'cancelled');
        const offered = await byAccountant('GET', '/invoices');
        const mine = (offered.body.invoices as Row[]).find((i) => i.supplier_invoice_id === invoice);
        equal([mine?.requested_minor, mine?.left_minor], [300000, 160000], 'a cancelled request frees what it asked for');
      });

      await t.step('a waiting request is split across two cost centres, read back, and cleared (0303)', async () => {
        const split = id();
        equal((await byAccountant('POST', '', {
          ...raise, decision_id: id(), payment_request_id: split, amount_minor: 1000, pay_by: riyadhDay(),
        })).http, 200, 'raised');
        const foh = '01936f00-0000-7000-8000-000000000601';
        const body = { decision_id: id(), expected_decision_id: null, reason: 'Shared with the front of house.',
          shares: [{ cost_centre_id: HQ_CENTRE, amount_minor: 600 }, { cost_centre_id: foh, amount_minor: 400 }] };
        const short = await byAccountant('POST', `/${split}/split`, { ...body, decision_id: id(),
          shares: [{ cost_centre_id: HQ_CENTRE, amount_minor: 600 }, { cost_centre_id: foh, amount_minor: 399 }] });
        equal([short.http, short.body.constraint], [422, 'payment_split_adds_up'], 'the parts add up to the payment');
        equal((await byCfo('POST', `/${split}/split`, body)).http, 403, 'the CFO holds no write');
        equal((await byAccountant('POST', `/${split}/split`, body)).http, 200, 'split');
        const again = await byAccountant('POST', `/${split}/split`, body);
        equal([again.http, again.body.constraint], [409, 'payment_split_decision_pkey'], 'retry');
        const read = await byCfo('GET', `/${split}/split`);
        const shares = read.body.shares as Row[];
        equal(shares.map((r) => [r.line_no, r.cost_centre_id, r.amount_minor, r.split_decision_id]),
          [[1, HQ_CENTRE, 600, body.decision_id], [2, foh, 400, body.decision_id]], 'read back in its order, in halalas');
        const cleared = await byAccountant('POST', `/${split}/split`, { decision_id: id(), shares: [],
          expected_decision_id: body.decision_id, reason: null });
        equal(cleared.http, 200, 'cleared');
        equal(((await byCfo('GET', `/${split}/split`)).body.shares as Row[]).length, 0, 'no parts left');
        equal((await byAccountant('POST', `/${split}/cancel`, { decision_id: id(), reason: 'A test.' })).http, 200, 'cancelled');
      });

      await t.step('a discount and a payment taken back are asked by the accountant and approved by the CFO (0052)', async () => {
        const discount = id();
        const ask = { decision_id: id(), payment_change_id: discount, change_kind: 'invoice_adjustment',
          supplier_invoice_id: invoice, adjustment: 'discount', amount_minor: 10000, reason: 'Agreed on the phone.' };
        equal((await byAccountant('POST', '/changes', ask)).http, 200, 'a discount asked');
        const again = await byAccountant('POST', '/changes', ask);
        equal([again.http, again.body.constraint], [409, 'payment_change_decision_pkey'], 'retry');
        const own = await byAccountant('POST', `/changes/${discount}/approve`, { decision_id: id(), reason: 'Mine.' });
        equal(own.http, 403, 'the accountant holds no approve');
        equal((await byCfo('POST', `/changes/${discount}/approve`, { decision_id: id(), reason: 'Agreed.' })).http, 200,
          'the CFO approves');
        const offered = await byAccountant('GET', '/invoices');
        const mine = (offered.body.invoices as Row[]).find((i) => i.supplier_invoice_id === invoice);
        equal([mine?.total_minor, mine?.left_minor], [460000, 150000], 'the total stays; what is left comes off');
        const card = await byCfo('GET', `/changes/${discount}`);
        equal([card.body.change.state, card.body.change.invoice_payable_minor, card.body.change.amount_minor],
          ['approved', 450000, 10000], 'the change reads whole, in halalas');

        const back = id();
        equal((await byAccountant('POST', '/changes', { decision_id: id(), payment_change_id: back,
          change_kind: 'payment_reversal', payment_request_id: first, reason: 'Marked paid by mistake.' })).http, 200,
          'taking the payment back asked');
        equal((await byCfo('POST', `/changes/${back}/approve`, { decision_id: id(), reason: 'The bank returned it.' })).http,
          200, 'and approved');
        const request = (await byCfo('GET', `/${first}`)).body.request as Row;
        equal([request.state, (request.history as Row[]).at(-1)?.kind], ['approved', 'request_unpaid'],
          'the request is approved again, in its own log');
        const listed = await byCfo('GET', `/changes?invoice=${invoice}`);
        equal((listed.body.changes as Row[]).map((c) => c.change_kind), ['payment_reversal', 'invoice_adjustment'],
          'the invoice\'s changes, newest first');
      });

      await t.step('a supplier\'s statement is typed in by the accountant and checked line by line (0054)', async () => {
        const statement = id();
        const from = new Date(Date.now() + 3 * 3600 * 1000 - 30 * 86400 * 1000).toISOString().slice(0, 10);
        const typed = {
          decision_id: id(), supplier_statement_id: statement, supplier_id: '01936f00-0000-7000-8000-000000005102',
          statement_date: riyadhDay(), period_from: from, period_to: riyadhDay(), closing_balance_minor: 461000,
          lines: [{ number: ` ${number.toLowerCase()} `, amount_minor: 460000 }, { number: 'NOT-HERE-1', amount_minor: 1000 }],
          reason: 'Emailed by the supplier.',
        };
        const cfoTyped = await byCfo('POST', '/statements', typed);
        equal(cfoTyped.http, 403, 'the CFO, who holds no write on invoices, types none');
        const text = await byAccountant('POST', '/statements', { ...typed, lines: [{ number: 'A', amount_minor: '1' }] });
        equal([text.http, text.body.field], [400, 'lines[0].amount_minor'], 'an amount as text never reaches the database');
        const done = await byAccountant('POST', '/statements', typed);
        equal([done.http, done.body.supplier_statement_id], [200, statement], 'recorded');
        const again = await byAccountant('POST', '/statements', typed);
        equal([again.http, again.body.constraint], [409, 'supplier_statement_decision_pkey'], 'retry');
        const twice = await byAccountant('POST', '/statements', { ...typed, decision_id: id(), supplier_statement_id: id(),
          lines: [{ number: 'A-1', amount_minor: 1 }, { number: 'a 1', amount_minor: 2 }] });
        equal([twice.http, twice.body.constraint], [422, 'supplier_statement_line_repeated'], 'one number twice is named');
        const read = (await byCfo('GET', `/statements/${statement}`)).body.statement as Row;
        equal([read.statement_total_minor, read.closing_balance_minor, typeof read.erp_balance_minor],
          [461000, 461000, 'number'], 'its totals, in halalas');
        equal((read.lines as Row[]).filter((l) => l.line_no !== null).map((l) => [l.line_no, l.result, l.invoice_number, l.payable_minor]),
          [[1, 'agrees', number, 450000], [2, 'not_recorded', null, null]], 'each line checked');
        const listed = await byCfo('GET', '/statements?supplier=01936f00-0000-7000-8000-000000005102');
        equal((listed.body.statements as Row[]).filter((x) => x.supplier_statement_id === statement).map((x) => x.line_count),
          [2], 'listed');
      });

      await t.step('a recurring payment set up by the accountant raises its own request 60 days ahead of its due day (0055, 0323)', async () => {
        const rent = id();
        const set = {
          decision_id: id(), recurring_payment_id: rent, supplier_id: '01936f00-0000-7000-8000-000000005102',
          title: 'Shop rent', amount_minor: 500000, every_months: 12, next_due: riyadhDay(), ends_on: null,
          expected_decision_id: null, reason: null, expense_category_id: RENT_CATEGORY, cost_centre_id: HQ_CENTRE,
        };
        const cfoSet = await byCfo('POST', '/recurring', set);
        equal(cfoSet.http, 403, 'the CFO, holding approve without write, sets none up');
        const months = await byAccountant('POST', '/recurring', { ...set, every_months: '12' });
        equal([months.http, months.body.field], [400, 'every_months'], 'months as text never reach the database');
        const done = await byAccountant('POST', '/recurring', set);
        equal([done.http, done.body.recurring_payment_id], [200, rent], 'set up, with no approval of its own');
        const again = await byAccountant('POST', '/recurring', set);
        equal([again.http, again.body.constraint], [409, 'recurring_payment_decision_pkey'], 'retry');
        const requests = (await byCfo('GET', '?state=requested')).body.requests as Row[];
        const raised = requests.filter((r) => r.recurring_payment_id === rent);
        equal(raised.map((r) => [r.amount_minor, r.recurring_title, r.due_on, r.supplier_invoice_id]),
          [[500000, 'Shop rent', riyadhDay(), null]], 'reading the requests raised today\'s, with no invoice');
        const listed = ((await byCfo('GET', '/recurring')).body.recurring as Row[]).find((r) => r.recurring_payment_id === rent);
        equal([listed?.last_request_state, listed?.next_due === riyadhDay()], ['requested', false], 'and moved it on a year, past the 60 days ahead (0323)');
        const approve = await byCfo('POST', `/${raised[0]!.payment_request_id}/approve`,
          { decision_id: id(), repeat_checked: false, reason: 'Rent due.' });
        equal(approve.http, 200, 'the CFO approves it as any request');
        const calendar = await byCfo('GET', `/calendar?from=${riyadhDay()}&to=${listed?.next_due}`);
        equal((calendar.body.lines as Row[]).filter((l) => l.recurring_payment_id === rent).map((l) => [l.line_kind, l.request_state]),
          [['request', 'approved']], 'the calendar shows it until it is paid');
        const retire = await byAccountant('POST', `/recurring/${rent}/retire`,
          { decision_id: id(), expected_decision_id: listed?.as_of_decision_id, reason: 'Lease ended.' });
        equal(retire.http, 200, 'retired against the stamp read');
      });

      await t.step('the accountant keeps the categories and cost centres every payment names (0056)', async () => {
        const cfoSet = await byCfo('POST', '/categories', {
          decision_id: id(), expense_category_id: id(), code: 'TRAVEL', name_en: 'Travel', name_ar: 'سفر',
          expected_decision_id: null, reason: null,
        });
        equal(cfoSet.http, 403, 'the CFO, holding approve without write, keeps no list');
        const travel = id();
        const set = {
          decision_id: id(), expense_category_id: travel, code: ' travel ', name_en: 'Travel', name_ar: 'سفر',
          expected_decision_id: null, reason: null,
        };
        const done = await byAccountant('POST', '/categories', set);
        equal(done.http, 200, 'added');
        equal((await byAccountant('POST', '/categories', set)).body.constraint, 'expense_category_decision_pkey', 'retry');
        const listed = ((await byCfo('GET', '/categories')).body.categories as Row[]).find((c) => c.expense_category_id === travel);
        equal([listed?.code, listed?.status], ['TRAVEL', 'active'], 'its code canonical, read by the CFO');
        const branch = ((await byAccountant('GET', '/cost-centres/departments')).body.departments as Row[])[0];
        const centre = id();
        const placed = await byAccountant('POST', '/cost-centres', {
          decision_id: id(), cost_centre_id: centre, cost_centre_facility_id: branch?.facility_id,
          department_id: branch?.department_id, code: 'CC-TEST', name_en: 'Test', name_ar: 'اختبار',
          expected_decision_id: null, reason: null,
        });
        equal(placed.http, 200, 'a cost centre at a facility, in its department');
        const centres = (await byCfo('GET', '/cost-centres')).body.cost_centres as Row[];
        equal(centres.find((c) => c.cost_centre_id === centre)?.facility_id, branch?.facility_id, 'listed where it sits');
        const retired = await byAccountant('POST', `/categories/${travel}/retire`,
          { decision_id: id(), expected_decision_id: listed?.as_of_decision_id, reason: 'No longer used.' });
        equal(retired.http, 200, 'retired against the stamp read');
        const spent = await byAccountant('POST', '', {
          decision_id: id(), payment_request_id: id(), supplier_invoice_id: invoice, amount_minor: 1, pay_by: null,
          reason: 'On a retired category.', expense_category_id: travel, cost_centre_id: HQ_CENTRE,
        });
        equal([spent.http, spent.body.constraint], [422, 'expense_category_is_active'], 'a retired category names no payment');
      });

      await t.step('a cost centre file is imported whole, its failing lines named, and listed (0304)', async () => {
        const file = {
          import_id: id(), file_name: 'centres.csv', reason: null,
          rows: [{ line: 2, code: 'CC-HQ', name_en: 'Head office', name_ar: 'المكتب الرئيسي', facility_code: null, department_code: null },
                 { line: 3, code: 'cc-import', name_en: 'Imported', name_ar: 'مستورد', facility_code: null, department_code: null }],
        };
        equal((await byCfo('POST', '/cost-centres/import', file)).http, 403, 'the CFO keeps no list');
        const bad = await byAccountant('POST', '/cost-centres/import', { ...file, import_id: id(),
          rows: [...file.rows, { line: 4, code: 'CC-X', name_en: 'X', name_ar: 'س', facility_code: 'NOPE', department_code: null }] });
        equal([bad.http, bad.body.constraint, bad.body.detail], [422, 'cost_centre_import_refused', 'line 4: there is no facility NOPE'],
          'a failing line is named, and nothing is saved');
        const done = await byAccountant('POST', '/cost-centres/import', file);
        equal([done.http, done.body.added, done.body.unchanged], [200, 1, 1], 'one added, one the same');
        const again = await byAccountant('POST', '/cost-centres/import', file);
        equal([again.http, again.body.constraint], [409, 'cost_centre_import_log_pkey'], 'retry');
        const listed = (await byCfo('GET', '/cost-centres/imports')).body.imports as Row[];
        equal(listed[0]?.import_id, file.import_id, 'listed newest first, read by the CFO');
      });

      await t.step('the accountant proposes a monthly budget, the CFO approves it, and over budget is said, never refused (0059)', async () => {
        const before = (await byCfo('GET', `/${first}/budget`)).body.budget as Row;
        const month = before.month as string;
        equal([before.amount_minor, before.over_minor], [300000, null], 'a request set against a month with no budget');
        const budget = id();
        const proposal = {
          decision_id: id(), budget_id: budget, month, expense_category_id: RENT_CATEGORY, cost_centre_id: HQ_CENTRE,
          amount_minor: 100000, expected_decision_id: null, reason: null,
        };
        const cfoProposes = await byCfo('POST', '/budgets', { ...proposal, decision_id: id() });
        equal(cfoProposes.http, 403, 'the CFO, holding approve without write, proposes none');
        const proposed = await byAccountant('POST', '/budgets', proposal);
        equal([proposed.http, proposed.body.budget_id], [200, budget], 'proposed');
        equal((await byAccountant('POST', '/budgets', proposal)).body.constraint, 'budget_decision_pkey', 'retry');
        const own = await byAccountant('POST', `/budgets/${budget}/approve`,
          { decision_id: id(), expected_decision_id: proposal.decision_id, reason: null });
        equal(own.http, 403, 'the accountant holds no approve');
        const unsaid = await byCfo('POST', `/budgets/${budget}/reject`,
          { decision_id: id(), expected_decision_id: proposal.decision_id, reason: null });
        equal(unsaid.http, 422, 'a rejection says why');
        const approved = await byCfo('POST', `/budgets/${budget}/approve`,
          { decision_id: id(), expected_decision_id: proposal.decision_id, reason: null });
        equal(approved.http, 200, 'the CFO approves');
        const line = ((await byAccountant('GET', `/budgets?month=${month}`)).body.budgets as Row[])
          .find((b) => b.budget_id === budget);
        equal([line?.approved_minor, line?.proposed_minor, typeof line?.spent_minor], [100000, null, 'number'], 'listed in halalas');
        const after = (await byCfo('GET', `/${first}/budget`)).body.budget as Row;
        equal([after.budget_id, after.approved_minor, after.over_minor],
          [budget, 100000, (after.spent_minor as number) + 300000 - 100000], 'how far over, for the CFO to read');
        const history = ((await byCfo('GET', `/budgets/${budget}`)).body.budget as Row).history as Row[];
        equal(history.map((h) => h.kind), ['budget_proposed', 'budget_approved'], 'its history');
        const unmonthly = await byAccountant('GET', '/budgets');
        equal([unmonthly.http, unmonthly.body.field], [400, 'month'], 'a month read is stated, never defaulted');
      });

      await t.step('a petty cash box: proposed, approved, spent from by its keeper with a receipt, topped back up (0220)', async () => {
        const keeper = await db.signIn('1001', '100001', testSource());
        assert(keeper.status === 'ok', 'the BR-001 cashier signs in');
        const byKeeper = as(keeper.token);
        const box = id();
        const proposal = {
          decision_id: id(), box_id: box, box_facility_id: BRANCH, code: 'PC-T1', name: 'Test box', keeper_id: CASHIER,
          float_minor: 50000, cap_minor: 5000, expected_decision_id: null, reason: null,
        };
        const keepers = (await byAccountant('GET', `/petty-cash/keepers/${BRANCH}`)).body.keepers as Row[];
        assert(keepers.some((k) => k.person_id === CASHIER), 'the BR-001 cashier is offered as its keeper');
        const proposed = await byAccountant('POST', '/petty-cash/boxes', proposal);
        equal([proposed.http, proposed.body.box_id], [200, box], 'proposed');
        equal((await byAccountant('POST', '/petty-cash/boxes', proposal)).body.constraint, 'petty_cash_box_decision_pkey', 'retry');
        const stamp = ((await byCfo('GET', '/petty-cash/boxes')).body.boxes as Row[]).find((b) => b.box_id === box)!;
        const own = await byAccountant('POST', `/petty-cash/boxes/${box}/approve`,
          { decision_id: id(), expected_decision_id: stamp.as_of_decision_id, reason: null });
        equal(own.http, 403, 'the accountant approves no box');
        const approved = await byCfo('POST', `/petty-cash/boxes/${box}/approve`,
          { decision_id: id(), expected_decision_id: stamp.as_of_decision_id, reason: null });
        equal(approved.http, 200, 'the CFO approves its keeper, float and cap');
        const empty = await byAccountant('POST', '/petty-cash/top-ups', { decision_id: id(), top_up_id: id(), box_id: box });
        equal(empty.http, 200, 'an empty box is topped up to its float');
        const waiting = ((await byCfo('GET', '/petty-cash/top-ups')).body.top_ups as Row[]).find((u) => u.box_id === box)!;
        equal(waiting.amount_minor, 50000, 'the whole float, in halalas');
        equal((await byCfo('POST', `/petty-cash/top-ups/${waiting.top_up_id}/approve`, { decision_id: id(), reason: null })).http,
          200, 'approved by the CFO');
        const handed = await byAccountant('POST', `/petty-cash/top-ups/${waiting.top_up_id}/handed-over`,
          { decision_id: id(), handed_on: riyadhDay(), way: 'cash', reference: null, reason: null });
        equal(handed.http, 200, 'handed over in cash');
        const lists = (await byKeeper('GET', `/petty-cash/boxes/${box}/spend-lists`)).body.lists as Row[];
        assert(lists.some((l) => l.id === RENT_CATEGORY) && lists.some((l) => l.id === HQ_CENTRE), 'its keeper reads what a spend names');
        const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46));
        const spend = id();
        const spent = {
          spend_id: spend, box_id: box, amount_minor: 1500, spent_on: riyadhDay(), expense_category_id: RENT_CATEGORY,
          cost_centre_id: HQ_CENTRE, description: 'Cleaning cloths', photos: [{ content_type: 'image/jpeg', content_base64: jpeg }],
        };
        equal((await byAccountant('POST', '/petty-cash/spends', spent)).body.constraint, 'petty_cash_spend_by_its_keeper',
          'only its keeper spends');
        equal((await byKeeper('POST', '/petty-cash/spends', spent)).http, 200, 'its keeper spends, with a receipt');
        equal((await byKeeper('POST', '/petty-cash/spends', spent)).body.constraint, 'petty_cash_spend_pkey', 'retry');
        const over = await byKeeper('POST', '/petty-cash/spends', { ...spent, spend_id: id(), amount_minor: 5001 });
        equal(over.body.constraint, 'petty_cash_spend_over_cap', 'within its cap');
        const mine = ((await byKeeper('GET', `/petty-cash/boxes/at/${BRANCH}`)).body.boxes as Row[]).find((b) => b.box_id === box)!;
        equal([mine.balance_minor, mine.keeper_id], [48500, CASHIER], 'read at its facility, what is left in it');
        const read = (await byKeeper('GET', `/petty-cash/boxes/${box}?from=${riyadhDay()}`)).body.box as Row;
        equal((read.spends as Row[]).map((x) => [x.spend_id, x.photos]), [[spend, 1]], 'its spend and its receipt');
        const photo = (await byCfo('GET', `/petty-cash/spends/${spend}/photos/1`)).body.photo as Row;
        equal([photo.content_type, photo.content_base64], ['image/jpeg', jpeg], 'the receipt, byte for byte');
        equal((await byKeeper('POST', `/petty-cash/spends/${spend}/void`, { reason: 'Typed twice.' })).http, 403,
          'the keeper voids nothing');
        equal((await byAccountant('POST', `/petty-cash/spends/${spend}/void`, { reason: 'Typed twice.' })).http, 200,
          'the accountant voids it, saying why');
      });

      await t.step('an approved request is paid in parts, never more than is left, the last part marking it paid (0305)', async () => {
        const parted = id();
        equal((await byAccountant('POST', '', {
          ...raise, decision_id: id(), payment_request_id: parted, amount_minor: 1000, pay_by: riyadhDay(),
        })).http, 200, 'raised');
        equal((await byCfo('POST', `/${parted}/approve`, { decision_id: id(), repeat_checked: true, reason: 'Fine.' })).http, 200, 'approved');
        const part = { part_id: id(), amount_minor: 400, paid_on: riyadhDay(), method: 'cash', reference: null, reason: null };
        equal((await byCfo('POST', `/${parted}/parts`, part)).http, 403, 'the CFO holds no write');
        const first = await byAccountant('POST', `/${parted}/parts`, part);
        equal([first.http, first.body.paid_minor, first.body.left_minor, first.body.state], [200, 400, 600, 'approved'], 'a part');
        const again = await byAccountant('POST', `/${parted}/parts`, part);
        equal([again.http, again.body.constraint], [409, 'payment_part_pkey'], 'retry');
        const over = await byAccountant('POST', `/${parted}/parts`, { ...part, part_id: id(), amount_minor: 601 });
        equal([over.http, over.body.constraint], [422, 'payment_part_more_than_left'], 'never more than is left');
        const rest = await byAccountant('POST', `/${parted}/parts`, { ...part, part_id: id(), amount_minor: 600, method: 'bank_transfer', reference: 'TRX-9' });
        equal([rest.http, rest.body.state], [200, 'paid'], 'the rest marks it paid');
        const parts = (await byCfo('GET', `/${parted}/parts`)).body.parts as Row[];
        equal(parts.map((r) => [r.amount_minor, r.paid_on, r.counts]), [[400, riyadhDay(), true], [600, riyadhDay(), true]], 'read back');
        const late = await byAccountant('POST', `/${parted}/parts/${part.part_id}/void`, { reason: 'Typed twice.' });
        equal([late.http, late.body.constraint], [422, 'payment_part_still_open'], 'a paid request\'s part is not voided');
      });

      await t.step('the payments dashboard, a report and the alerts are read from the records (0306)', async () => {
        const overview = (await byCfo('GET', '/dashboard')).body.overview as Row;
        equal(overview.today, riyadhDay(), 'Riyadh\'s today');
        equal(typeof overview.month_paid_minor, 'number', 'amounts as JSON numbers');
        const day = riyadhDay();
        const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
        const report = await byCfo('GET', `/report?from=${day}&to=${next}&by=category`);
        equal(report.http, 200, 'a day by category');
        const paid = (report.body.rows as Row[]).reduce((n, r) => n + (r.paid_minor as number), 0);
        equal(paid >= 1000, true, 'the parts paid today are paid in it');
        const centres = (await byCfo('GET', `/report?from=${day}&to=${next}&by=cost_centre`)).body.rows as Row[];
        equal(centres.every((r) => r.paid_minor === null), true, 'a cost centre says what fell due only');
        equal((await byCfo('GET', `/report?from=${day}&to=${day}&by=category`)).body.constraint, 'payments_report_period',
          'a period of no days is refused in the database\'s words');
        const alerts = await byCfo('GET', '/alerts');
        equal(alerts.http, 200, 'the alerts');
        equal(Array.isArray(alerts.body.alerts), true, 'a list');
      });

      await t.step('what else waits for the CFO is counted beside the dashboard (0350)', async () => {
        const waiting = await byCfo('GET', '/dashboard/waiting');
        equal(waiting.http, 200, 'read');
        const w = waiting.body.waiting as Row;
        equal(typeof w.changes_waiting, 'number', 'counts as JSON numbers');
        equal(typeof w.top_ups_waiting_minor, 'number', 'the CFO reads petty cash, in halalas');
        equal((await byCfo('GET', '/dashboard/waiting/more')).http, 404, 'nothing below it');
      });

      await t.step('a payment due in two days reminds at three, and each reader marks their own read (0307)', async () => {
        const soon = id();
        const due = new Date(Date.parse(`${riyadhDay()}T00:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
        equal((await byAccountant('POST', '', {
          ...raise, decision_id: id(), payment_request_id: soon, amount_minor: 700, pay_by: due,
        })).http, 200, 'raised');
        const mine = async () => ((await byCfo('GET', '/reminders')).body.reminders as Row[]).find((r) => r.subject_id === soon);
        const before = await mine();
        equal([before?.stage, before?.days, before?.amount_minor, before?.due_on, before?.seen], ['d3', 2, 700, due, false], 'reminded');
        const marked = await byCfo('POST', '/reminders/read', { items: [{ subject_id: soon, stage: 'd3' }] });
        equal([marked.http, marked.body.marked], [200, 1], 'marked');
        equal((await mine())?.seen, true, 'seen');
        equal((await byCfo('POST', '/reminders/read', { items: [{ subject_id: soon, stage: 'd3' }] })).body.marked, 0, 'once');
        const theirs = ((await byAccountant('GET', '/reminders')).body.reminders as Row[]).find((r) => r.subject_id === soon);
        equal(theirs?.seen, false, 'the accountant\'s own marks');
        equal((await byCfo('POST', '/reminders/read', { items: [] })).http, 400, 'nothing to mark');
      });

      await t.step('above the administrator\'s limit, an approved payment waits for a second approval before it is paid (0308)', async () => {
        await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '101000', 'Integration test.', ${ADMIN}::uuid, now())`;
        const admin = await makeDb(tx).signIn('1000', '101000', testSource());
        assert(admin.status === 'ok', 'the administrator signs in');
        const byAdmin = as(admin.token);
        const before = (await byAdmin('GET', '/second-approval-limit')).body.limit as Row | null;
        const limit = id();
        equal((await byAccountant('POST', '/second-approval-limit', {
          decision_id: limit, limit_minor: 1000, expected_decision_id: before?.decision_id ?? null, reason: null,
        })).http, 403, 'the accountant sets no limit');
        equal((await byAdmin('POST', '/second-approval-limit', {
          decision_id: limit, limit_minor: 1000, expected_decision_id: before?.decision_id ?? null, reason: 'Test.',
        })).http, 200, 'the administrator sets it');
        equal(((await byCfo('GET', '/second-approval-limit')).body.limit as Row).limit_minor, 1000, 'read back as a number');
        const big = id();
        equal((await byAccountant('POST', '', {
          ...raise, decision_id: id(), payment_request_id: big, amount_minor: 1500, pay_by: riyadhDay(),
        })).http, 200, 'raised');
        equal((await byCfo('POST', `/${big}/approve`, { decision_id: id(), repeat_checked: true, reason: 'Fine.' })).http, 200, 'approved');
        const waiting = (await byCfo('GET', `/${big}/second-approval`)).body.second_approval as Row;
        equal([waiting.state, waiting.amount_minor, waiting.limit_minor], ['waiting', 1500, 1000], 'it waits');
        const part = { part_id: id(), amount_minor: 500, paid_on: riyadhDay(), method: 'cash', reference: null, reason: null };
        const held = await byAccountant('POST', `/${big}/parts`, part);
        equal(held.body.constraint, 'payment_second_approval_waiting', 'no part is paid while it waits');
        equal((await byCfo('POST', `/${big}/second-approval/give`, { decision_id: id(), reason: null })).http, 403,
          'the CFO holds no second approval');
        const listed = (await byAdmin('GET', '/second-approvals')).body.requests as Row[];
        equal(listed.some((r) => r.payment_request_id === big), true, 'listed for the administrator');
        const given = id();
        equal((await byAdmin('POST', `/${big}/second-approval/give`, { decision_id: given, reason: null })).http, 200, 'given');
        const again = await byAdmin('POST', `/${big}/second-approval/give`, { decision_id: given, reason: null });
        equal([again.http, again.body.constraint], [409, 'payment_second_approval_decision_pkey'], 'retry');
        equal((await byAccountant('POST', `/${big}/parts`, part)).http, 200, 'then it is paid');
        equal((await byAdmin('POST', '/second-approval-limit', {
          decision_id: id(), limit_minor: null, expected_decision_id: limit, reason: null,
        })).http, 200, 'switched off');
      });

      await t.step('a purchase budget is set by the CFO against the one read, and read back with what is left (0309)', async () => {
        const month = `${riyadhDay().slice(0, 7)}-01`;
        const read = async () => (await byCfo('GET', `/purchase-budgets?month=${month}`)).body.budgets as Row[];
        const before = (await read()).find((r) => r.area === 'factory')!;
        const set = { decision_id: id(), month, area: 'factory', amount_minor: 250000,
                      expected_decision_id: before.decision_id ?? null, reason: null };
        equal((await byAccountant('POST', '/purchase-budgets', set)).http, 403, 'the accountant sets none');
        equal((await byCfo('POST', '/purchase-budgets', set)).http, 200, 'the CFO sets it');
        const after = (await read()).find((r) => r.area === 'factory')!;
        equal([after.decision_id, after.budget_minor, typeof after.spent_minor, after.budget_month],
              [set.decision_id, 250000, 'number', month], 'read back, its figures numbers');
        equal(after.left_minor, 250000 - (after.spent_minor as number) - ((after.on_order_minor as number | null) ?? 0), 'left');
        const again = await byCfo('POST', '/purchase-budgets', set);
        equal([again.http, again.body.constraint], [409, 'purchase_budget_decision_pkey'], 'retry');
        const stale = await byCfo('POST', '/purchase-budgets', { ...set, decision_id: id(), amount_minor: 1 });
        equal(stale.body.constraint, 'purchase_budget_stale', 'set against the one read');
        equal((await byCfo('GET', '/purchase-budgets')).http, 400, 'a month is stated');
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
        (select count(*)::int from erp.payment_request where supplier_invoice_id = ${invoice}::uuid) as requests`;
    equal(left?.['requests'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

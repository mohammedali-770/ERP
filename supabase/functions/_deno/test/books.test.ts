/**
 * The books function end to end: the real router, the real driver, 0313's routes, as the
 * signed-in accountant adds an account to the chart, is told a stale form and a retry apart,
 * switches it off, and reads its history back; the CFO recodes a system account and is refused
 * switching it off; a cashier is refused every route (ADR-0313).
 *
 * AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK. The rollback is checked.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb } from '../db.ts';
import { books } from '../../_shared/books.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const AP = '01936f31-3001-7000-8000-000000002110';
const AP_STAMP = '01936f31-3000-7000-8000-000000002110';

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
  new Request(`http://edge.test/functions/v1/books${path}`, {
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

Deno.test('every books route, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const id = () => crypto.randomUUID();
  const account = id();
  try {
    await edge.begin(async (tx) => {
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      for (const [person, pin] of [['01936f00-0000-7000-8000-000000000907', '100907'], ['01936f00-0000-7000-8000-000000000950', '100950']]) {
        await tx`select erp.set_pin(${id()}::uuid, ${person}::uuid, ${pin}, 'Integration test.', ${ADMIN}::uuid, now())`;
      }
      const accountant = await db.signIn('1007', '100907', testSource());
      assert(accountant.status === 'ok', 'the seeded accountant signs in');
      const cfo = await db.signIn('1050', '100950', testSource());
      assert(cfo.status === 'ok', 'the seeded CFO signs in');
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the seeded cashier signs in');
      const through = async (token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await books(call(token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const a = (method: string, path: string, body?: unknown) => through(accountant.token, method, path, body);
      const added = id();

      await t.step('the chart is his standard chart, by code', async () => {
        const list = await a('GET', '/accounts');
        const rows = list.body['accounts'] as Row[];
        // A stock account per warehouse or factory is made the first time the books are read (0314).
        const standard = rows.filter((r) => !String(r['sys_key'] ?? '').startsWith('INV:'));
        equal([list.http, standard.length, rows[0]?.['code'], rows.find((r) => r['sys_key'] === 'AP')?.['code']],
          [200, 52, '1110', '2110'], 'listed');
      });

      await t.step('an account is added against no stamp, and a retry is a retry', async () => {
        const body = { decision_id: added, code: '6995', account_type: 'expense', statement_group: 'operating',
          name_en: 'Staff meals', name_ar: 'وجبات الموظفين', expected_decision_id: null, reason: null };
        equal((await a('POST', `/accounts/${account}`, body)).http, 200, 'added');
        const again = await a('POST', `/accounts/${account}`, body);
        equal([again.http, again.body['status']], [409, 'already_recorded'], 'the same request again');
        const late = await a('POST', `/accounts/${account}`, { ...body, decision_id: id(), name_en: 'Meals' });
        equal([late.http, late.body['status']], [409, 'stale'], 'a form that read nothing is stale');
      });

      await t.step('it is switched off, saying why, and its history names the accountant', async () => {
        const off = await a('POST', `/accounts/${account}/switch`,
          { decision_id: id(), active: false, expected_decision_id: added, reason: 'Booked to other expenses.' });
        equal(off.http, 200, 'switched off');
        const history = await a('GET', `/accounts/${account}/history`);
        const kinds = (history.body['decisions'] as Row[]).map((d) => d['kind']);
        equal(kinds, ['account_switched_off', 'account_set'], 'history');
      });

      await t.step('the CFO recodes a system account and may not switch it off', async () => {
        const recoded = await through(cfo.token, 'POST', `/accounts/${AP}`, { decision_id: id(), code: '2111', account_type: 'liability',
          statement_group: 'payable', name_en: 'Suppliers', name_ar: 'الموردون', expected_decision_id: AP_STAMP, reason: null });
        equal(recoded.http, 200, 'recoded');
        const list = await a('GET', '/accounts');
        const ap = (list.body['accounts'] as Row[]).find((r) => r['sys_key'] === 'AP');
        equal(ap?.['code'], '2111', 'keeping its key');
        const off = await through(cfo.token, 'POST', `/accounts/${AP}/switch`,
          { decision_id: id(), active: false, expected_decision_id: ap?.['as_of_decision_id'], reason: 'Not used.' });
        equal([off.http, off.body['constraint']], [422, 'gl_account_is_the_books_own'], 'never off');
      });

      await t.step('the trial balance balances, and an account\'s lines are read for a period (0314)', async () => {
        const tb = await a('GET', '/trial-balance?from=2026-01-01&to=2027-01-01');
        equal(tb.http, 200, 'read');
        const rows = tb.body['accounts'] as Row[];
        const debit = rows.reduce((n, r) => n + Number(r['debit_minor']), 0);
        const credit = rows.reduce((n, r) => n + Number(r['credit_minor']), 0);
        equal(debit, credit, 'debits equal credits');
        equal(typeof rows[0]?.['closing_minor'], 'number', 'halalas as JSON numbers');
        const lines = await a('GET', `/accounts/${AP}/lines?from=2026-01-01&to=2027-01-01`);
        equal(lines.http, 200, 'lines read');
        const long = await a('GET', '/trial-balance?from=2026-01-01&to=2027-06-01');
        equal([long.http, long.body['constraint']], [422, 'gl_period_is_bounded'], 'too long');
      });

      await t.step('a journal written by the accountant waits for the CFO, who posts and reverses it (0317)', async () => {
        const rows = (await a('GET', '/accounts')).body['accounts'] as Row[];
        const key = (k: string) => rows.find((r) => r['sys_key'] === k)?.['gl_account_id'] as string;
        const journal = id();
        const line = (acc: string, dr: number, cr: number) =>
          ({ gl_account_id: acc, debit_minor: dr, credit_minor: cr, branch_id: null, supplier_id: null, cost_centre_id: null, memo: null });
        const body = { decision_id: id(), entry_date: '2026-12-10', memo: 'Accrued rent',
          lines: [line(key('CASH_HQ'), 0, 50000), line(AP, 50000, 0)] };
        const written = await a('POST', `/journals/${journal}`, body);
        equal([written.http, typeof written.body['number']], [200, 'string'], 'written');
        const again = await a('POST', `/journals/${journal}`, body);
        equal([again.http, again.body['status']], [409, 'already_recorded'], 'a retry');
        const own = await a('POST', `/journals/${journal}/post`, { decision_id: id(), reason: null });
        equal(own.http, 403, 'the accountant posts nothing');
        const waiting = await a('GET', '/journals?state=written');
        equal((waiting.body['journals'] as Row[]).some((j) => j['journal_id'] === journal), true, 'waiting');
        const posted = await through(cfo.token, 'POST', `/journals/${journal}/post`, { decision_id: id(), reason: null });
        equal(posted.http, 200, 'posted by the CFO');
        const lines = await a('GET', `/journals/${journal}/lines`);
        equal((lines.body['lines'] as Row[]).map((l) => l['amount_minor']), [-50000, 50000], 'lines as halalas');
        const reversed = await through(cfo.token, 'POST', `/journals/${journal}/reverse`,
          { decision_id: id(), reversal_id: id(), entry_date: '2026-12-11', reason: 'Booked twice.' });
        equal([reversed.http, typeof reversed.body['number']], [200, 'string'], 'reversed by a new journal');
        const unbalanced = await a('POST', `/journals/${id()}`, { ...body, decision_id: id(),
          lines: [line(key('CASH_HQ'), 0, 100), line(AP, 90, 0)] });
        equal([unbalanced.http, unbalanced.body['constraint']], [422, 'gl_journal_balances'], 'must balance');
      });

      await t.step('a month is closed and opened again saying why (0317)', async () => {
        const list = await a('GET', '/periods');
        equal([list.http, (list.body['periods'] as Row[]).length >= 12], [200, true], 'twelve months');
        equal((await a('POST', '/periods/2026-11-01/close', { decision_id: id(), reason: null })).http, 200, 'closed');
        const late = await a('POST', `/journals/${id()}`, { decision_id: id(), entry_date: '2026-11-15', memo: 'Late',
          lines: [{ gl_account_id: AP, debit_minor: 1, credit_minor: 0, branch_id: null, supplier_id: null, cost_centre_id: null, memo: null },
            { gl_account_id: AP, debit_minor: 0, credit_minor: 1, branch_id: null, supplier_id: null, cost_centre_id: null, memo: null }] });
        equal([late.http, late.body['constraint']], [422, 'gl_month_closed'], 'nothing written in a closed month');
        const bare = await a('POST', '/periods/2026-11-01/reopen', { decision_id: id(), reason: null });
        equal([bare.http, bare.body['constraint']], [422, 'gl_period_reopened_says_why'], 'a reopen says why');
        equal((await a('POST', '/periods/2026-11-01/reopen', { decision_id: id(), reason: 'Invoice found.' })).http, 200, 'reopened');
      });

      await t.step('a fixed asset is added, depreciated when read, and cancelled by the CFO (0318)', async () => {
        const asset = id();
        const chart = (await a('GET', '/accounts')).body['accounts'] as Row[];
        const key = (k: string) => chart.find((r) => r['sys_key'] === k)?.['gl_account_id'] as string;
        const add = { decision_id: id(), name: 'Oven', category: 'kitchen', facility_id: null, acquired_on: '2026-09-01',
          cost_minor: 120000, vat_minor: 18000, salvage_minor: 0, life_months: 12, funding: 'paid',
          paid_account_id: key('CASH_HQ'), supplier_id: null, opening_accum_minor: 0, maintenance_asset_id: null,
          invoice_no: null, notes: null };
        const added = await a('POST', `/fixed-assets/${asset}`, add);
        equal([added.http, String(added.body['code']).startsWith('FA-')], [200, true], 'added and numbered');
        equal((await a('POST', `/fixed-assets/${asset}`, add)).body['status'], 'already_recorded', 'a retry');
        const list = await a('GET', '/fixed-assets');
        const row = (list.body['assets'] as Row[]).find((r) => r['fixed_asset_id'] === asset)!;
        equal([typeof row['depreciated_minor'], (row['depreciated_minor'] as number) >= 30000, row['cost_minor']],
          ['number', true, 120000], 'depreciated month by month, in halalas');
        const stale = await through(cfo.token, 'POST', `/fixed-assets/${asset}/cancel`,
          { decision_id: id(), reason: 'Twice', expected_decision_id: id() });
        equal([stale.http, stale.body['status']], [409, 'stale'], 'against a moved stamp');
        const own = await a('POST', `/fixed-assets/${asset}/cancel`,
          { decision_id: id(), reason: 'Twice', expected_decision_id: row['as_of_decision_id'] });
        equal(own.http, 403, 'the accountant cancels nothing');
        const cancelled = await through(cfo.token, 'POST', `/fixed-assets/${asset}/cancel`,
          { decision_id: id(), reason: 'Twice', expected_decision_id: row['as_of_decision_id'] });
        equal(cancelled.http, 200, 'cancelled by the CFO');
        const history = await a('GET', `/fixed-assets/${asset}/history`);
        equal((history.body['decisions'] as Row[]).map((d) => d['kind']), ['asset_cancelled', 'asset_added'], 'its history');
      });

      await t.step('a bank statement is imported, read, set aside and reconciled (0319)', async () => {
        const bankAccount = id();
        equal((await a('POST', `/accounts/${bankAccount}`, { decision_id: id(), code: '1121', account_type: 'asset',
          statement_group: 'cash', name_en: 'Test bank', name_ar: 'بنك تجريبي', expected_decision_id: null, reason: null })).http,
          200, 'a bank account in the cash group');
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const row = (line: number, amount: number, description: string) => ({ line, date: today, direction: 'out',
          amount_minor: amount, description, reference: null, beneficiary: null, balance_minor: null, keep: false });
        const imp = id();
        const statement = { gl_account_id: bankAccount, file_name: 'dec.csv', file_sha256: 'cd'.repeat(32), kept_reason: null,
          rows: [row(1, 1500, 'Bank fee'), row(2, 900000, 'Transfer')] };
        const done = await a('POST', `/bank/imports/${imp}`, statement);
        equal([done.http, done.body['imported'], done.body['left_out']], [200, 2, 0], 'imported');
        equal((await a('POST', `/bank/imports/${imp}`, statement)).body['status'], 'already_recorded', 'a retry');
        const again = await a('POST', `/bank/imports/${id()}`, { ...statement, rows: [...statement.rows, row(3, 700, 'Card fee')] });
        equal([again.http, again.body['imported'], again.body['left_out']], [200, 1, 2], 'repeats left out');
        const bad = await a('POST', `/bank/imports/${id()}`, { ...statement, rows: [{ ...row(1, 5, 'x'), date: '2026-02-30' }] });
        equal([bad.http, bad.body['constraint'], bad.body['detail']], [422, 'bank_statement_rows_are_valid', 'line 1: date'],
          'a row that cannot be read is named');
        const next = new Date(Date.parse(today) + 86400_000).toISOString().slice(0, 10);
        const lines = await a('GET', `/bank/lines?account=${bankAccount}&from=${today}&to=${next}`);
        const fee = (lines.body['lines'] as Row[]).find((l) => l['description'] === 'Bank fee')!;
        equal([lines.http, fee['status'], fee['amount_minor']], [200, 'to_match', 1500], 'a line to match, in halalas');
        equal((await a('GET', `/bank/lines/${fee['line_id']}/suggestions`)).http, 200, 'suggestions read');
        equal((await a('POST', `/bank/lines/${fee['line_id']}/aside`, { decision_id: id(), aside: true, reason: 'Bank fee' })).http,
          200, 'set aside');
        const month = today.slice(0, 8) + '01';
        const rec = await a('GET', `/bank/reconciliation?account=${bankAccount}&month=${month}`);
        const r = rec.body['reconciliation'] as Row;
        equal([rec.http, r['lines'], r['money_out_minor'], r['aside_minor'], r['to_match']], [200, 3, 902200, 1500, 2],
          'the month reconciled');
        const own = await a('POST', `/bank/lines/${fee['line_id']}/void`, { decision_id: id(), reason: 'Wrong' });
        equal(own.http, 403, 'the accountant voids nothing');
      });

      await t.step('a bank line is booked to an account, taken back, and booked again by a rule (0327)', async () => {
        const chart = (await a('GET', '/accounts')).body['accounts'] as Row[];
        const charges = chart.find((r) => r['sys_key'] === 'BANK_CHARGES')!['gl_account_id'] as string;
        const bank = chart.find((r) => r['code'] === '1121')!['gl_account_id'] as string;
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const next = new Date(Date.parse(today) + 86400_000).toISOString().slice(0, 10);
        const read = async () => ((await a('GET', `/bank/lines?account=${bank}&from=${today}&to=${next}`)).body['lines'] as Row[])
          .find((l) => l['description'] === 'Card fee')!;
        const card = await read();
        const booking = id();
        equal((await a('POST', `/bank/lines/${card['line_id']}/book`, { decision_id: booking, gl_account_id: charges, note: null })).http,
          200, 'booked');
        equal((await a('POST', `/bank/lines/${card['line_id']}/book`, { decision_id: booking, gl_account_id: charges, note: null }))
          .body['status'], 'already_recorded', 'a retry');
        const booked = await read();
        equal([booked['status'], booked['booked_account_code'], booked['rest_minor']], ['booked', '6830', 0], 'the line reads booked');
        const own = await a('POST', `/bank/lines/${card['line_id']}/book`, { decision_id: id(), gl_account_id: bank, note: null });
        equal([own.http, own.body['constraint']], [422, 'bank_line_is_booked'], 'booked once');
        equal((await a('POST', `/bank/bookings/${booking}/undo`, { decision_id: id(), reason: 'Card, not bank' })).http, 200, 'taken back');
        equal((await a('GET', `/bank/lines/${card['line_id']}/bookings`)).body['bookings'][0]['undone'], true, 'its history says so');
        const rule = id();
        equal((await a('POST', `/bank/rules/${rule}`, { decision_id: id(), contains: 'transfer', direction: 'out',
          gl_account_id: charges, active: true, expected_decision_id: null })).http, 200, 'a rule set');
        const rules = (await a('GET', '/bank/rules')).body['rules'] as Row[];
        equal([rules.length, rules[0]?.['lines_booked']], [1, 1], 'the rule booked the transfer when the books were read');
        equal((await read())['status'], 'to_match', 'a line taken back out is left for a person');
      });

      await t.step('a VAT return is read, filed by the CFO, paid and listed (0328)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const first = today.slice(0, 8) + '01';
        const back = (n: number) => { const d = new Date(Date.parse(first)); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
        const from = back(6);
        const to = back(5);
        const fig = await a('GET', `/vat/figures?from=${from}&to=${to}`);
        equal([fig.http, (fig.body['figures'] as Row)['net_minor']], [200, 0], 'a quiet month owes nothing');
        const own = await a('POST', `/vat/returns/${id()}`, { decision_id: id(), from, to, filed_on: today, reference: null });
        equal(own.http, 403, 'the accountant files nothing');
        const ret = id();
        const c = (method: string, path: string, body?: unknown) => through(cfo.token, method, path, body);
        const filed = await c('POST', `/vat/returns/${ret}`, { decision_id: id(), from, to, filed_on: today, reference: 'Z-1' });
        equal(filed.http, 200, 'the CFO records it as filed');
        const list = (await a('GET', '/vat/returns')).body['returns'] as Row[];
        equal([list.length, list[0]?.['status']], [1, 'filed'], 'listed, nothing to pay');
        const pay = await c('POST', `/vat/returns/${ret}/pay`, { decision_id: id(), paid_on: today,
          gl_account_id: (((await a('GET', '/accounts')).body['accounts'] as Row[]).find((r) => r['sys_key'] === 'CASH_HQ')!)['gl_account_id'],
          reference: null });
        equal([pay.http, pay.body['constraint']], [422, 'vat_return_has_vat_to_pay'], 'nothing to pay is not paid');
        equal((await c('POST', `/vat/returns/${ret}/cancel`, { decision_id: id(), reason: 'Test' })).http, 200, 'cancelled');
      });

      await t.step('the books check reads a month, each check in his order (0329)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const month = today.slice(0, 8) + '01';
        const out = await a('GET', `/check?month=${month}`);
        const checks = out.body['checks'] as Row[];
        equal([out.http, checks.map((r) => r['check_key']).join(' ')],
          [200, 'closed journals petty_cash bank clearing invoices branch_counts costs stock_value opening vat'], 'eleven checks');
        equal(typeof checks.find((r) => r['check_key'] === 'clearing')?.['amount_minor'], 'number', 'amounts in halalas');
        equal((await a('GET', `/check?month=${today.slice(0, 8)}02`)).body['constraint'], 'books_check_month_is_bounded', 'a first day');
      });

      await t.step('results by branch, the cash flow and suppliers\' balances are read in halalas (0330)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const from = new Date(Date.parse(today) - 300 * 86400_000).toISOString().slice(0, 10);
        const next = new Date(Date.parse(today) + 86400_000).toISOString().slice(0, 10);
        const branches = await a('GET', `/branch-results?from=${from}&to=${next}`);
        equal([branches.http, typeof (branches.body['branches'] as Row[])[0]?.['sales_minor']], [200, 'number'], 'branches in halalas');
        const flows = (await a('GET', `/cash-flow?from=${from}&to=${next}`)).body['flows'] as Row[];
        equal([flows[0]?.['flow_key'], flows.at(-1)?.['flow_key'], flows.length], ['cash_opening', 'cash_closing', 14], 'his classes, cash at each end');
        const sum = (k: (r: Row) => boolean) => flows.filter(k).reduce((s, r) => s + (r['amount_minor'] as number), 0);
        equal(sum((r) => r['flow_key'] !== 'cash_closing'), sum((r) => r['flow_key'] === 'cash_closing'), 'they add up');
        const suppliers = await a('GET', `/supplier-balances?on=${today}`);
        equal([suppliers.http, Array.isArray(suppliers.body['suppliers'])], [200, true], 'supplier balances');
        equal((await a('GET', `/cash-flow?from=${next}&to=${from}`)).body['constraint'], 'gl_period_is_bounded', 'a period in order');
      });

      await t.step('the dashboard\'s months are read in halalas, one row a month (0332)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const next = new Date(Date.parse(today) + 86400_000).toISOString().slice(0, 10);
        const from = `${today.slice(0, 7)}-01`;
        const out = await a('GET', `/month-results?from=${from}&to=${next}`);
        const months = out.body['months'] as Row[];
        equal([out.http, months.length, months[0]?.['month'], typeof months[0]?.['sales_minor']], [200, 1, from, 'number'], 'this month');
        equal((await a('GET', `/month-results?from=${next}&to=${from}`)).body['constraint'], 'gl_period_is_bounded', 'a period in order');
      });

      await t.step('the profit plan is set by the CFO alone, against the decision read, beside the books (0331)', async () => {
        const c = (method: string, path: string, body?: unknown) => through(cfo.token, method, path, body);
        const chart = (await a('GET', '/accounts')).body['accounts'] as Row[];
        const waste = chart.find((r) => r['sys_key'] === 'WASTE')?.['gl_account_id'] as string;
        const year = Number(new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 4)) + 2;
        const months = [5000, null, null, null, null, null, null, null, null, null, null, 0];
        const body = { decision_id: id(), branch_id: null, months, expected_decision_id: null, reason: null };
        equal((await a('POST', `/budgets/${year}/accounts/${waste}`, body)).http, 403, 'the accountant sets none');
        equal((await c('POST', `/budgets/${year}/accounts/${waste}`, body)).http, 200, 'the CFO sets it');
        equal((await c('POST', `/budgets/${year}/accounts/${waste}`, body)).body['constraint'], 'gl_budget_decision_pkey', 'a retry');
        equal((await c('POST', `/budgets/${year}/accounts/${waste}`, { ...body, decision_id: id() })).body['constraint'],
          'gl_budget_stale', 'against the decision read');
        const rows = (await a('GET', `/budgets/${year}`)).body['accounts'] as Row[];
        const row = rows.find((r) => r['gl_account_id'] === waste)!;
        equal([row['decision_id'], row['budget'], (row['actual'] as unknown[]).length], [body.decision_id, months, 12], 'read back beside twelve actuals');
      });

      await t.step('every line of a period is read for the auditor, and balances (0320)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const from = new Date(Date.parse(today) - 300 * 86400_000).toISOString().slice(0, 10);
        const next = new Date(Date.parse(today) + 86400_000).toISOString().slice(0, 10);
        const out = await a('GET', `/export?from=${from}&to=${next}`);
        const lines = out.body['lines'] as Row[];
        equal([out.http, lines.length > 0, typeof lines[0]?.['amount_minor']], [200, true, 'number'], 'lines in halalas');
        equal(lines.reduce((s, l) => s + (l['amount_minor'] as number), 0), 0, 'they balance');
      });

      await t.step('a customer is invoiced, credited, paid and a receipt cancelled by the CFO (0326)', async () => {
        const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const chart = (await a('GET', '/accounts')).body['accounts'] as Row[];
        const cash = chart.find((r) => r['sys_key'] === 'CASH_HQ')?.['gl_account_id'] as string;
        const customer = id();
        const set = { decision_id: id(), name: 'Deno Catering Co', vat_number: '300000000000003', cr_number: null, address: null,
          credit_days: 30, credit_limit_minor: null, active: true, expected_decision_id: null };
        equal((await a('POST', `/customers/${customer}`, set)).http, 200, 'a customer added');
        equal((await a('POST', `/customers/${customer}`, set)).body['status'], 'already_recorded', 'a retry');
        const stale = await a('POST', `/customers/${customer}`, { ...set, decision_id: id() });
        equal([stale.http, stale.body['status']], [409, 'stale'], 'a change states the decision it read');
        const invoice = id();
        const recorded = await a('POST', `/customer-invoices/${invoice}`, { customer_id: customer, invoice_date: today,
          due_date: null, branch_id: null, gl_account_id: null, einvoice_no: null, notes: null,
          lines: [{ description: 'Lunch boxes', quantity: '2', unit_price_minor: 10000, vat_rate_bp: 1500 }] });
        equal([recorded.http, String(recorded.body['number']).startsWith('CI-')], [200, true], 'an invoice numbered');
        const credit = await a('POST', `/customer-invoices/${invoice}/credits/${id()}`, { credit_date: today, einvoice_no: null,
          reason: 'Short', lines: [{ description: 'Short', quantity: '1', unit_price_minor: 3000, vat_rate_bp: 0 }] });
        equal(credit.http, 200, 'a credit note');
        const receipt = id();
        const paid = await a('POST', `/customer-receipts/${receipt}`, { customer_id: customer, receipt_date: today, amount_minor: 10000,
          gl_account_id: cash, reference: null, notes: null, allocations: [] });
        equal(paid.http, 200, 'money received');
        const row = () => a('GET', `/customer-invoices?customer=${customer}`).then((r) =>
          (r.body['invoices'] as Row[]).find((i) => i['customer_invoice_id'] === invoice)!);
        equal([(await row())['total_minor'], (await row())['open_minor']], [23000, 10000], 'owed what is left, in halalas');
        const list = (await a('GET', `/customers?day=${today}`)).body['customers'] as Row[];
        equal(list.find((c) => c['customer_id'] === customer)?.['owed_minor'], 10000, 'the customer owes it');
        equal((await a('POST', `/customer-receipts/${receipt}/cancel`, { decision_id: id(), reason: 'Bounced' })).http, 403,
          'the accountant cancels nothing');
        equal((await through(cfo.token, 'POST', `/customer-receipts/${receipt}/cancel`, { decision_id: id(), reason: 'Bounced' })).http,
          200, 'the CFO cancels the receipt');
        equal((await row())['open_minor'], 20000, 'owed again');
        const lines = await a('GET', `/customer-invoices/${invoice}/lines`);
        equal((lines.body['lines'] as Row[]).map((l) => [l['quantity'], l['amount_minor'], l['vat_minor']]), [['2', 20000, 3000]],
          'its lines as recorded');
      });

      await t.step('the cashier is refused every route', async () => {
        for (const answer of [
          await through(cashier.token, 'GET', '/accounts'),
          await through(cashier.token, 'GET', `/accounts/${account}/history`),
          await through(cashier.token, 'GET', '/fixed-assets'),
          await through(cashier.token, 'GET', '/bank/imports'),
          await through(cashier.token, 'GET', '/export?from=2026-12-01&to=2027-01-01'),
          await through(cashier.token, 'GET', '/customers?day=2026-12-17'),
          await through(cashier.token, 'POST', `/accounts/${id()}`, { decision_id: id(), code: '6996', account_type: 'expense',
            statement_group: 'operating', name_en: 'x', name_ar: 'x', expected_decision_id: null, reason: null }),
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
    const [left] = await owner`select count(*)::int as n from erp.gl_account_decision where gl_account_id = ${account}::uuid`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));

// Customers who buy on credit (0326, ADR-0327).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CustomerInvoiceRow, CustomerReceiptRow } from '../src/api.ts';
import {
  aging, bucketOf, creditBody, customerBody, customerRights, invoiceActions, invoiceBody, lineFigures, linesBody, linesTotals,
  MAX_CANCEL_REASON, MAX_CREDIT_DAYS, MAX_CUSTOMER_ADDRESS, MAX_CUSTOMER_CR, MAX_CUSTOMER_NAME, MAX_EINVOICE_NO, MAX_INVOICE_LINES,
  MAX_INVOICE_NOTES, MAX_LINE_DESCRIPTION, MAX_RECEIPT_NOTES, MAX_RECEIPT_REFERENCE, QUANTITY, receiptBody, statement, vatRateInput,
  type CustomerDraft, type LineDraft,
} from '../src/customers.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, type Viewer } from '../src/navigation.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502600_customers.sql');
const SCREEN = read('apps/console/src/screens/Customers.tsx');

const draft = (over: Partial<CustomerDraft> = {}): CustomerDraft => ({
  name: ' Gulf Catering ', vatNumber: '٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣', crNumber: '', address: '', creditDays: '30', creditLimit: '50,000'.replace(',', ''),
  active: true, ...over,
});
const line = (over: Partial<LineDraft> = {}): LineDraft => ({ description: 'Lunch boxes', quantity: '2', price: '100', vatPercent: '15', ...over });

const invoice = (over: Partial<CustomerInvoiceRow> = {}): CustomerInvoiceRow => ({
  customer_invoice_id: 'i1', number: 'CI-2026-0001', kind: 'invoice', credit_of: null, credit_of_number: null, einvoice_no: null,
  customer_id: 'c1', customer_name: 'Gulf', invoice_date: '2026-10-01', due_date: '2026-10-31', branch_id: null, branch_code: null,
  gl_account_id: 'g', account_code: '4120', account_en: 'Catering', account_ar: 'تموين', subtotal_minor: 25000, vat_minor: 3000,
  total_minor: 28000, credited_minor: 0, received_minor: 0, open_minor: 28000, notes: null, status: 'issued', created_en: 'A',
  created_ar: 'A', created_at: '2026-10-01T00:00:00Z', cancel_reason: null, cancelled_at: null, ...over,
});
const receipt = (over: Partial<CustomerReceiptRow> = {}): CustomerReceiptRow => ({
  customer_receipt_id: 'r1', number: 'RV-2026-0001', customer_id: 'c1', customer_name: 'Gulf', receipt_date: '2026-11-05',
  amount_minor: 20000, gl_account_id: 'cash', account_code: '1110', account_en: 'Cash', account_ar: 'نقد', reference: null, notes: null,
  status: 'posted', unapplied_minor: 0, created_en: 'A', created_ar: 'A', created_at: '2026-11-05T00:00:00Z', cancel_reason: null,
  cancelled_at: null, ...over,
});

test('the bounds are 0326\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`length\\(name\\) between 1 and ${MAX_CUSTOMER_NAME}`));
  assert.match(MIGRATION, new RegExp(`length\\(cr_number\\) between 1 and ${MAX_CUSTOMER_CR}`));
  assert.match(MIGRATION, new RegExp(`length\\(address\\) between 1 and ${MAX_CUSTOMER_ADDRESS}`));
  assert.match(MIGRATION, new RegExp(`credit_days between 0 and ${MAX_CREDIT_DAYS}`));
  assert.match(MIGRATION, new RegExp(`not between 1 and ${MAX_INVOICE_LINES}`));
  assert.match(MIGRATION, new RegExp(`length\\(description\\) between 1 and ${MAX_LINE_DESCRIPTION}`));
  assert.match(MIGRATION, new RegExp(`length\\(einvoice_no\\) between 1 and ${MAX_EINVOICE_NO}`));
  assert.match(MIGRATION, new RegExp(`length\\(notes\\) between 1 and ${MAX_INVOICE_NOTES}`));
  assert.match(MIGRATION, new RegExp(`length\\(reference\\) between 1 and ${MAX_RECEIPT_REFERENCE}`));
  assert.match(MIGRATION, new RegExp(`length\\(notes\\) between 1 and ${MAX_RECEIPT_NOTES}`));
  assert.match(MIGRATION, new RegExp(`length\\(reason\\) between 1 and ${MAX_CANCEL_REASON}`));
  assert.ok(MIGRATION.includes(`!~ '${QUANTITY.source}'`), 'the quantity pattern is 0326\'s own');
});

test('a customer is stated whole: digits read in either script, none sent as null, the limit in halalas', () => {
  const b = customerBody('d', draft(), null);
  assert.deepEqual(b, { ok: true, body: { decision_id: 'd', name: 'Gulf Catering', vat_number: '300000000000003', cr_number: null,
    address: null, credit_days: 30, credit_limit_minor: 5000000, active: true, expected_decision_id: null } });
  assert.deepEqual(customerBody('d', draft({ vatNumber: '30000000000000' }), null), { ok: false, problem: 'vat' });
  assert.deepEqual(customerBody('d', draft({ creditDays: '366' }), null), { ok: false, problem: 'days' });
  assert.deepEqual(customerBody('d', draft({ name: '  ' }), null), { ok: false, problem: 'name' });
  const none = customerBody('d', draft({ vatNumber: '', creditDays: '', creditLimit: '' }), 's');
  assert.ok(none.ok && none.body.vat_number === null && none.body.credit_days === null && none.body.credit_limit_minor === null
    && none.body.expected_decision_id === 's');
  assert.doesNotMatch(JSON.stringify(b), /phone|email|contact/, 'no contact crosses');
});

test('CONTROL: a line comes to what 0326 records, rounded half up in BigInt, never a float', () => {
  assert.deepEqual(lineFigures({ description: 'x', quantity: '0.333', unit_price_minor: 1050, vat_rate_bp: 1500 }), { amount: 350n, vat: 53n });
  assert.deepEqual(lineFigures({ description: 'x', quantity: '3', unit_price_minor: 29, vat_rate_bp: 1500 }), { amount: 87n, vat: 13n });
  const b = linesBody([line(), line({ description: 'Water', quantity: '1', price: '50', vatPercent: '0' })]);
  assert.ok(b.ok);
  assert.deepEqual(linesTotals(b.body), { subtotal: 25000n, vat: 3000n, total: 28000n });
  assert.equal(vatRateInput('5.5'), 550);
  assert.equal(vatRateInput('101'), null);
  assert.deepEqual(linesBody([line({ quantity: '0' })]), { ok: false, problem: 'quantity', line: 1 });
  assert.deepEqual(linesBody([line(), line({ price: '1.234' })]), { ok: false, problem: 'price', line: 2 });
  assert.deepEqual(linesBody([line({ description: '', quantity: '', price: '' })]), { ok: false, problem: 'lines' });
});

test('an invoice states every none as null; a due day left empty is the customer\'s credit days', () => {
  const b = invoiceBody({ customerId: 'c1', invoiceDate: '2026-12-01', dueDate: '', branchId: '', glAccountId: '', einvoiceNo: ' ',
    notes: '', lines: [line()] });
  assert.deepEqual(b, { ok: true, body: { customer_id: 'c1', invoice_date: '2026-12-01', due_date: null, branch_id: null,
    gl_account_id: null, einvoice_no: null, notes: null,
    lines: [{ description: 'Lunch boxes', quantity: '2', unit_price_minor: 10000, vat_rate_bp: 1500 }] } });
  assert.deepEqual(invoiceBody({ customerId: 'c1', invoiceDate: '2026-12-01', dueDate: '2026-11-30', branchId: '', glAccountId: '',
    einvoiceNo: '', notes: '', lines: [line()] }), { ok: false, problem: 'due' });
});

test('a credit note is no more than is owed and says why; money received is set within what is owed and received', () => {
  assert.deepEqual(creditBody(invoice({ open_minor: 8000 }), '2026-12-01', '', 'Short', [line({ quantity: '1', price: '80.01', vatPercent: '0' })]),
    { ok: false, problem: 'over_open' });
  assert.ok(creditBody(invoice({ open_minor: 8000 }), '2026-12-01', '', 'Short', [line({ quantity: '1', price: '80', vatPercent: '0' })]).ok);
  assert.deepEqual(creditBody(invoice(), '2026-09-30', '', 'x', [line()]), { ok: false, problem: 'day' });
  assert.deepEqual(creditBody(invoice(), '2026-12-01', '', ' ', [line()]), { ok: false, problem: 'reason' });
  const base = { customerId: 'c1', receiptDate: '2026-12-01', amount: '200', glAccountId: 'cash', reference: '', notes: '', against: {} };
  assert.deepEqual(receiptBody(base, [invoice()], '2026-12-17'), { ok: true, body: { customer_id: 'c1', receipt_date: '2026-12-01',
    amount_minor: 20000, gl_account_id: 'cash', reference: null, notes: null, allocations: [] } });
  assert.deepEqual(receiptBody({ ...base, receiptDate: '2026-12-18' }, [], '2026-12-17'), { ok: false, problem: 'day' });
  assert.deepEqual(receiptBody({ ...base, against: { i1: '280.01' } }, [invoice()], '2026-12-17'), { ok: false, problem: 'over_open' });
  assert.deepEqual(receiptBody({ ...base, against: { i1: '250' } }, [invoice()], '2026-12-17'), { ok: false, problem: 'over_receipt' });
  const set = receiptBody({ ...base, against: { i1: '150' } }, [invoice()], '2026-12-17');
  assert.ok(set.ok && set.body.allocations[0]?.amount_minor === 15000);
});

test('accounts record, the CFO cancels only what nothing was set against, and nothing is offered at a facility or in a preview', () => {
  const viewer = (actions: string[], preview = false): Viewer => ({
    states: new Map([['finance.customers', 'pilot']]),
    permissions: new Set(actions.map((a) => `finance.customers:${a}`)), preview,
  }) as Viewer;
  assert.deepEqual(customerRights(null, viewer(['read', 'write'])), { reads: true, writes: true, cancels: false });
  assert.deepEqual(customerRights(null, viewer(['read', 'approve'])), { reads: true, writes: false, cancels: true });
  assert.deepEqual(customerRights('wh', viewer(['read', 'write'])), { reads: false, writes: false, cancels: false });
  assert.deepEqual(customerRights(null, viewer(['read', 'write'], true)).writes, false);
  const cfo = { reads: true, writes: false, cancels: true };
  const acc = { reads: true, writes: true, cancels: false };
  assert.deepEqual(invoiceActions(invoice(), acc, []), ['credit']);
  assert.deepEqual(invoiceActions(invoice(), cfo, []), ['cancel']);
  assert.deepEqual(invoiceActions(invoice({ received_minor: 1 }), cfo, []), []);
  assert.deepEqual(invoiceActions(invoice(), cfo, [invoice({ customer_invoice_id: 'c', kind: 'credit', credit_of: 'i1' })]), []);
  assert.deepEqual(invoiceActions(invoice({ status: 'cancelled' }), acc, []), []);
});

test('the aging buckets what is owed by how late it is on the day; the statement runs its balance from what came before', () => {
  assert.equal(bucketOf('2026-10-31', '2026-10-31'), 'current');
  assert.equal(bucketOf('2026-10-31', '2026-11-30'), 'd30');
  assert.equal(bucketOf('2026-10-31', '2026-12-01'), 'd60');
  assert.equal(bucketOf('2026-01-01', '2026-12-01'), 'older');
  const rows = aging([invoice({ open_minor: 8000 }), invoice({ customer_invoice_id: 'i2', due_date: '2026-12-31', open_minor: 100 }),
    invoice({ customer_invoice_id: 'i3', open_minor: 0 })], [receipt({ unapplied_minor: 500 })], '2026-12-01');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]!.buckets.d60, rows[0]!.buckets.current, rows[0]!.total, rows[0]!.unapplied], [8000n, 100n, 8100n, 500n]);
  const s = statement('c1', [invoice(), invoice({ customer_invoice_id: 'x', kind: 'credit', number: 'CN-2026-0001', invoice_date: '2026-11-10',
    total_minor: 3000 }), invoice({ customer_invoice_id: 'y', number: 'CI-2026-0009', status: 'cancelled' })],
    [receipt(), receipt({ customer_receipt_id: 'r2', status: 'cancelled' })], '2026-11-01', '2026-12-31');
  assert.equal(s.opening, 28000n);
  assert.deepEqual(s.moves.map((m) => [m.ref, m.amount, m.balance]), [['RV-2026-0001', -20000n, 8000n], ['CN-2026-0001', -3000n, 5000n]]);
  assert.equal(s.closing, 5000n);
});

test('every refusal 0326 raises by name is worded in both languages, as is every word the page uses', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!));
  const silent = new Set(['customer_decision_pkey', 'customer_invoice_pkey', 'customer_receipt_pkey', 'customer_cancel_log_pkey',
    'gl_month_closed']);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      if (silent.has(c)) continue;
      const text = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(text, generic, `${lang} ${c}`);
    }
  }
  const keys = new Set([...SCREEN.matchAll(/'(cu_[a-z0-9_]+)'/g)].map((m) => m[1]!));
  for (const k of ['customers', 'invoices', 'receipts', 'aging', 'statement']) keys.add(`cu_tab_${k}`);
  for (const k of ['current', 'd30', 'd60', 'd90', 'older']) keys.add(`cu_aging_${k}`);
  for (const k of ['invoice', 'credit', 'receipt']) keys.add(`cu_kind_${k}`);
  for (const k of keys) assert.notEqual(t('ar', k as Key), t('en', k as Key), k);
});

test('the page is built, organisation-wide on finance.customers, and holds no timer', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'customers');
  assert.ok(entry !== undefined && entry.planned !== true && entry.capability === 'finance.customers');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
});

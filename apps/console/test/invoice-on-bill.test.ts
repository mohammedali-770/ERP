import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { onBillBody, previewOnBill, ON_BILL_REFUSALS } from '../src/invoice-on-bill.ts';
import { expectedVat } from '../src/supplier-invoices.ts';

/**
 * A supplier invoice on a contractor's bill (0108, ADR-0116): the console sends the bill only in
 * the path, never its supplier, number or day; works out 0108's check as 0108 does; and words
 * every refusal 0108 raises in both languages.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216010800_supplier_invoice_on_a_bill.sql');
const SCREEN = read('apps/console/src/screens/InvoiceOnBill.tsx');
const APP = read('apps/console/src/App.tsx');

const BILL = '01936f00-0000-7000-8000-0000000fa101';
const INVOICE = '01936f00-0000-7000-8000-0000000fa102';
const D = '01936f00-0000-7000-8000-0000000fa103';

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', bills: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

test('CONTROL: an invoice on a bill names its bill only in the path, and sends nothing the bill decides', async () => {
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.billsToInvoice();
  await api.recordInvoiceOnBill(BILL, onBillBody({ decision_id: D, supplier_invoice_id: INVOICE }, {
    dueDate: ' ', vatRateBp: 1500, vatMinor: 7500, totalMinor: 57500, reason: " The contractor's bill. ",
  }));
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`),
    ['GET /supplier-invoices/bills', `POST /supplier-invoices/bills/${BILL}`]);
  assert.deepEqual(f.sent[1]!.body, {
    decision_id: D, supplier_invoice_id: INVOICE, due_date: null, vat_rate_bp: 1500, vat_minor: 7500, total_minor: 57500,
    reason: "The contractor's bill.",
  }, 'a due day left empty is null, for the contractor\'s terms');
  const k = keys(f.sent[1]!.body);
  for (const banned of ['actor_id', 'facility_id', 'bill_id', 'supplier_id', 'number', 'invoice_date', 'purchase_order_id', 'lines']) {
    assert.ok(!k.includes(banned), `carries ${banned}`);
  }
});

test('the preview is 0108\'s check: the VAT against the total less the VAT at the rate, and the total against the bill', () => {
  // 0108: v_subtotal := total - vat; v_expected := round(v_subtotal * rate / 10000.0).
  assert.match(MIGRATION, /v_subtotal  := p_total_minor - p_vat_minor;/);
  assert.match(MIGRATION, /v_expected  := round\(v_subtotal \* p_vat_rate_bp \/ 10000\.0\)::bigint;/);
  assert.match(MIGRATION, /v_bill_diff := p_total_minor <> b\.amount_minor;/);
  assert.deepEqual(previewOnBill(57500, 1500, 7500, 57500),
    { subtotal: 50000n, expectedVat: 7500n, vatDiffers: false, billDiffers: false, impossible: false });
  assert.equal(previewOnBill(57500, 1500, 7650, 58650).billDiffers, true, 'CONTROL: a total that is not the bill\'s');
  assert.equal(previewOnBill(57500, 1500, 8000, 57500).vatDiffers, true, 'CONTROL: VAT not at the rate');
  assert.equal(previewOnBill(57500, 1500, 8000, 57500).expectedVat, 7425n);
  assert.equal(previewOnBill(11500, 0, 0, 11500).vatDiffers, false, 'no VAT at 0%');
  assert.equal(previewOnBill(100, 1500, 200, 100).impossible, true, 'a total below its VAT is refused before sending');
  // Half up, as PostgreSQL's round() on a positive numeric: 3 × 1500 / 10000 = 0.45 → 0; 5 → 0.75 → 1.
  assert.equal(expectedVat(3n, 1500), 0n);
  assert.equal(expectedVat(5n, 1500), 1n);
  assert.equal(previewOnBill(2 ** 52, 1500, 0, 2 ** 52).subtotal, BigInt(2 ** 52), 'no float on the way');
});

test('every refusal 0108 raises for a person to act on is worded in both languages', () => {
  const owners = new Set(['supplier_invoice_pkey', 'supplier_invoice_decision_pkey', 'supplier_invoice_recorded_once',
    'supplier_invoice_fixed', 'supplier_invoice_never_deleted', 'supplier_invoice_state_moves_forward',
    'maintenance_contractor_bill_void_pkey', 'maintenance_job_exists']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  for (const c of ON_BILL_REFUSALS) assert.ok(raised.includes(c), `${c} is 0108's`);
  assert.ok(raised.length >= 10, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised.filter((x) => x !== 'maintenance_bill_exists')) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
});

test('the page is finance\'s: offered only to whoever records invoices, organisation-wide, and the copy read only when asked', () => {
  assert.match(SCREEN, /if \(!ctx\.supplierInvoices\.records\) return <Notice/g);
  assert.equal([...SCREEN.matchAll(/if \(!ctx\.supplierInvoices\.records\) return/g)].length, 2, 'both the list and the form');
  assert.doesNotMatch(SCREEN, /facilityId|facility_id/, 'nothing names a facility');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/, 'nothing on a timer');
  assert.match(SCREEN, /async function toggleCopy\(\) \{\s+if \(shown !== null\) return setShown\(null\);\s+const answer = await api\.maintenanceBillCopy\(billId\);/,
    'the copy is asked for on a press, never on load');
  assert.match(APP, /case 'invoice_bills': return <BillsToInvoice ctx=\{ctx\} \/>;/);
  assert.match(APP, /case 'invoice_on_bill': return <InvoiceOnBill ctx=\{ctx\} billId=\{route\.billId\} \/>;/);
});

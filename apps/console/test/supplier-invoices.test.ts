import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type InvoiceOrder } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, type Viewer } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  decideInvoiceBody, expectedVat, INVOICE_DECISIONS, INVOICE_STATES, invoiceActions, invoiceHoldsDecision, invoiceLines,
  MAX_INVOICE_LINES, MAX_NUMBER, NO_SUPPLIER_INVOICE_RIGHTS, openLines, previewInvoice, recordInvoiceBody, supplierInvoiceRights,
  SUPPLIER_INVOICES,
} from '../src/supplier-invoices.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005000_supplier_invoices.sql');
const EDGE = read('supabase/functions/_shared/supplier-invoices.ts');
const SCREEN = read('apps/console/src/screens/SupplierInvoices.tsx');
const LOGIC = read('apps/console/src/supplier-invoices.ts');
const APP = read('apps/console/src/App.tsx');

const ORDER = '01936f00-0000-7000-8000-000000005903';
const INVOICE = '01936f00-0000-7000-8000-0000000f5001';
const D = '01936f00-0000-7000-8000-0000000f5002';
const ME = '01936f00-0000-7000-8000-000000000907';
const OTHER = '01936f00-0000-7000-8000-000000000900';
const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'supplier_invoices')!;

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', invoices: [], next_before: null, orders: [], order: {}, invoice: {} }),
      { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

function viewer(actions: readonly string[], state = 'pilot', preview = false): Viewer {
  const states = new Map<string, string>();
  const permissions = new Set<string>();
  for (const c of [SUPPLIER_INVOICES, 'procurement.purchase_orders', 'procurement.suppliers', 'inventory.items']) {
    states.set(c, c === SUPPLIER_INVOICES ? state : 'enabled');
    permissions.add(`${c}:read`);
  }
  for (const a of actions) permissions.add(`${SUPPLIER_INVOICES}:${a}`);
  return { states, permissions, preview } as unknown as Viewer;
}

// --- the client ----------------------------------------------------------------

test('CONTROL: no invoice call names an actor, a facility, a kind or a state; what is decided is the path', async () => {
  const f = fake();
  const a = api(f);
  const lines = invoiceLines([{ lineNo: 1, quantity: '10', price: '400' }]);
  assert.ok(lines.ok);
  await a.recordSupplierInvoice(recordInvoiceBody({ decision_id: D, supplier_invoice_id: INVOICE }, {
    purchaseOrderId: ORDER, number: ' INV-001 ', invoiceDate: '2026-12-16', dueDate: '', vatMinor: 60000, totalMinor: 460000,
    lines: lines.value, reason: ' Delivered with the goods. ',
  }));
  const decided = decideInvoiceBody({ decision_id: D }, { reason: ' Checked. ' });
  await a.approveSupplierInvoice(INVOICE, decided);
  await a.rejectSupplierInvoice(INVOICE, decided);
  await a.voidSupplierInvoice(INVOICE, decided);
  for (const s of f.sent) {
    const k = keys(s.body);
    for (const banned of ['actor_id', 'person_id', 'facility_id', 'kind', 'state', 'subtotal_minor', 'vat_rate_bp', 'supplier_id']) {
      assert.ok(!k.includes(banned), `${s.url} carries ${banned}`);
    }
    assert.equal(s.method, 'POST');
  }
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, supplier_invoice_id: INVOICE, purchase_order_id: ORDER, number: 'INV-001', invoice_date: '2026-12-16',
    due_date: null, vat_minor: 60000, total_minor: 460000, lines: [{ line_no: 1, quantity: '10', price_minor: 40000 }],
    reason: 'Delivered with the goods.',
  }, 'a due day left empty is stated as null, the terms');
  assert.deepEqual(f.sent.slice(1).map((s) => s.url.replace('https://edge.test/functions/v1', '')),
    INVOICE_DECISIONS.map((d) => `/supplier-invoices/${INVOICE}/${d}`));
  assert.deepEqual(f.sent[1]!.body, { decision_id: D, reason: 'Checked.' });
});

test('every read is organisation-wide: no facility crosses', async () => {
  const f = fake();
  const a = api(f);
  await a.supplierInvoices({ state: 'pending', supplierId: null, before: '42', limit: 100 });
  await a.getSupplierInvoice(INVOICE);
  await a.ordersToInvoice(null);
  await a.orderForInvoice(ORDER);
  assert.deepEqual(f.sent.map((s) => s.url.replace('https://edge.test/functions/v1', '')), [
    '/supplier-invoices?state=pending&before=42&limit=100', `/supplier-invoices/${INVOICE}`, '/supplier-invoices/orders',
    `/supplier-invoices/orders/${ORDER}`,
  ]);
  assert.doesNotMatch(SCREEN, /facilityId|facility_id/, 'the screens name no facility');
  assert.doesNotMatch(LOGIC, /facility_id/, 'no body names a facility');
  // The edge reads what the client sends: the paths match.
  for (const p of ["'orders'", 'approve', 'reject', 'void']) assert.ok(EDGE.includes(p), p);
});

// --- money ----------------------------------------------------------------------

test('a line is round(quantity × price) and the VAT expected round(subtotal × rate / 10000), half up in BigInt, as 0050', () => {
  assert.match(MIGRATION, /v_amount := round\(v_qty \* v_price\);/);
  assert.match(MIGRATION, /v_expected := round\(v_subtotal \* o\.vat_rate_bp \/ 10000\.0\);/);
  const one = invoiceLines([{ lineNo: 1, quantity: '0.333333', price: '0.03' }]);
  assert.ok(one.ok);
  assert.equal(one.subtotal, 1n, '0.333333 × 3 = 0.999999 → 1');
  assert.equal(expectedVat(1n, 1500), 0n, '0.15 → 0');
  assert.equal(expectedVat(10n, 1500), 2n, '1.5 → 2, half up');
  assert.equal(expectedVat(400000n, 1500), 60000n);
  const big = invoiceLines([{ lineNo: 1, quantity: '999999999999', price: '1000000000000' }]);
  assert.ok(big.ok);
  assert.equal(big.subtotal, 999_999_999_999n * 100_000_000_000_000n, 'never through a float');
  assert.deepEqual(invoiceLines([{ lineNo: 2, quantity: '1', price: '0.295' }]), { ok: false, problem: { kind: 'price', line: 2 } }, 'three places');
  assert.deepEqual(invoiceLines([{ lineNo: 3, quantity: '0', price: '1' }]), { ok: false, problem: { kind: 'quantity', line: 3 } }, 'nothing');
  assert.deepEqual(invoiceLines([{ lineNo: 1, quantity: '', price: '' }]), { ok: false, problem: { kind: 'no_lines' } }, 'an empty line is not billed');
  const skip = invoiceLines([{ lineNo: 1, quantity: '', price: '' }, { lineNo: 2, quantity: '٢', price: '١٠٫٥' }]);
  assert.ok(skip.ok);
  assert.deepEqual(skip.value, [{ line_no: 2, quantity: '2', price_minor: 1050 }], 'Arabic digits are read');
  assert.equal(MAX_INVOICE_LINES, 200);
  assert.match(MIGRATION, /jsonb_array_length\(p_lines\) > 200/);
  assert.equal(MAX_NUMBER, 64);
  assert.match(MIGRATION, /length\(v_number\) not between 1 and 64/);
});

test('the preview finds the differences 0050 will, against the order as read; quantities compared as text', () => {
  const order = {
    vat_rate_bp: 1500,
    lines: [{ line_no: 1, received: '10', invoiced: '7.5', price_minor: 40000 }, { line_no: 2, received: '3', invoiced: '0', price_minor: 100 }],
  } as unknown as InvoiceOrder;
  const ok = invoiceLines([{ lineNo: 1, quantity: '2.5', price: '400' }]);
  assert.ok(ok.ok);
  assert.equal(previewInvoice(order, ok.value, ok.subtotal, 15000, 115000).differs, false, 'matched');
  assert.equal(previewInvoice(order, ok.value, ok.subtotal, 15001, 115001).vatDiffers, true);
  assert.equal(previewInvoice(order, ok.value, ok.subtotal, 15000, 115001).totalDiffers, true);
  const more = invoiceLines([{ lineNo: 1, quantity: '2.500001', price: '400' }]);
  assert.ok(more.ok);
  assert.equal(previewInvoice(order, more.value, more.subtotal, 0, 0).lines[0]!.quantityDiffers, true, 'a millionth past');
  const dear = invoiceLines([{ lineNo: 2, quantity: '1', price: '1.01' }]);
  assert.ok(dear.ok);
  assert.equal(previewInvoice(order, dear.value, dear.subtotal, 15, 116).lines[0]!.priceDiffers, true);
  assert.deepEqual(openLines(order.lines).map((l) => l.line_no), [1, 2]);
  assert.deepEqual(openLines([{ received: '3', invoiced: '3' }]), [], 'nothing left to bill');
  assert.doesNotMatch(LOGIC, /parseFloat|Number\(q|Math\.round/);
});

// --- who and where ----------------------------------------------------------------

test('CONTROL: invoices are read and recorded only organisation-wide, with every read 0050 asks', () => {
  assert.deepEqual(ENTRY.alsoReads, ['procurement.purchase_orders', 'procurement.suppliers', 'inventory.items']);
  for (const c of ENTRY.alsoReads!) assert.ok(MIGRATION.includes(`'${c}', 'read', null`), `${c} is asked by 0050`);
  const all = viewer(['write', 'approve']);
  assert.deepEqual(supplierInvoiceRights(null, all, ENTRY, itemIsVisible), { holds: true, sees: true, records: true, approves: true });
  assert.deepEqual(supplierInvoiceRights('01936f00-0000-7000-8000-000000000403', all, ENTRY, itemIsVisible),
    { holds: true, sees: false, records: false, approves: false }, 'at a facility, nothing');
  assert.deepEqual(supplierInvoiceRights(null, viewer([]), ENTRY, itemIsVisible), { holds: true, sees: true, records: false, approves: false });
  assert.deepEqual(supplierInvoiceRights(null, viewer(['write', 'approve'], 'read_only'), ENTRY, itemIsVisible).records, false);
  assert.deepEqual(supplierInvoiceRights(null, viewer(['write', 'approve'], 'pilot', true), ENTRY, itemIsVisible).approves, false, 'preview');
  assert.deepEqual(supplierInvoiceRights(null, viewer(['write'], 'hidden'), ENTRY, itemIsVisible), NO_SUPPLIER_INVOICE_RIGHTS);
  assert.match(APP, /supplierInvoices: supplierInvoiceRights\(facilityId, viewer, SUPPLIER_INVOICES, itemIsVisible\),/);
});

test('CONTROL: approve and reject are never offered to the person who recorded the invoice; void until it is finished', () => {
  const rights = { holds: true, sees: true, records: true, approves: true };
  assert.deepEqual(invoiceActions({ state: 'pending', recorded_by: OTHER }, ME, rights), ['approve', 'reject', 'void']);
  assert.deepEqual(invoiceActions({ state: 'pending', recorded_by: ME }, ME, rights), ['void'], 'F5: not one\'s own');
  assert.deepEqual(invoiceActions({ state: 'matched', recorded_by: OTHER }, ME, rights), ['void']);
  assert.deepEqual(invoiceActions({ state: 'approved', recorded_by: OTHER }, ME, rights), ['void']);
  for (const s of ['rejected', 'voided']) assert.deepEqual(invoiceActions({ state: s, recorded_by: OTHER }, ME, rights), [], s);
  assert.deepEqual(invoiceActions({ state: 'pending', recorded_by: OTHER }, ME, { ...rights, records: false }), ['approve', 'reject']);
  assert.deepEqual(invoiceActions({ state: 'pending', recorded_by: OTHER }, ME, { ...rights, approves: false }), ['void']);
  assert.match(MIGRATION, /constraint = 'supplier_invoice_self_approval'/);
});

test('a lost decision is known by its own id in the invoice\'s history', () => {
  assert.equal(invoiceHoldsDecision({ history: [{ decision_id: 'a' }, { decision_id: D }] }, D), true);
  assert.equal(invoiceHoldsDecision({ history: [{ decision_id: 'a' }] }, D), false);
  assert.equal(invoiceHoldsDecision(null, D), false);
  assert.match(SCREEN, /\(seen\) => invoiceHoldsDecision\(seen, ids\.decision_id\)/);
  assert.match(SCREEN, /api\.getSupplierInvoice\(ids\.supplier_invoice_id\)/, 'a lost invoice is looked for by its own id');
});

test('the states and decision kinds are 0050\'s, and each is worded in both languages', () => {
  assert.match(MIGRATION, new RegExp(`state in \\(${INVOICE_STATES.map((s) => `'${s}'`).join(', ')}\\)`));
  const kinds = /kind in \(('invoice_\w+'(?:, )?)+\)/.exec(MIGRATION)![0].match(/invoice_\w+/g)!;
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of [...INVOICE_STATES.map((s) => `si_state_${s}`), ...kinds.map((k) => `si_kind_${k}`),
    ...INVOICE_DECISIONS.flatMap((d) => [`si_${d}`, `si_${d}_hint`])]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
});

test('every constraint 0050 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['supplier_invoice_fixed', 'supplier_invoice_never_deleted', 'supplier_invoice_state_moves_forward',
    'supplier_invoice_recorded_once', 'supplier_invoice_pkey', 'supplier_invoice_decision_pkey']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 20, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /supplier_invoice_decision_pkey:|supplier_invoice_pkey:/, 'a native collision is no "already saved"');
  // supplier_invoice_has_payment_requests is 0051's, raised on the invoice (test/payment-requests.test.ts).
  // supplier_invoice_bill_* are 0108's, raised for an invoice on a contractor's bill (test/invoice-on-bill.test.ts).
  const requests = read('supabase/migrations/20261216005100_payment_requests.sql');
  const onBill = read('supabase/migrations/20261216010800_supplier_invoice_on_a_bill.sql');
  // supplier_invoice_copy_* are 0057's, an invoice's scanned copy (test/payables-documents.test.ts).
  const documents = read('supabase/migrations/20261216005700_payables_documents.sql');
  for (const c of [...messages.matchAll(/^\s+(supplier_invoice_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok([MIGRATION, requests, onBill, documents].some((m) => m.includes(`constraint = '${c}'`)),
      `${c} is one 0050, 0051, 0057 or 0108 raises`);
  }
});

test('the routes round-trip and belong to the entry', () => {
  const id = INVOICE;
  for (const r of [{ screen: 'invoices' }, { screen: 'invoice_new' }, { screen: 'invoice', supplierInvoiceId: id },
                   { screen: 'invoice_bills' }, { screen: 'invoice_on_bill', billId: id }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'supplier_invoices');
  }
  assert.equal(parseRoute('#supplier_invoices/not-an-id').screen, 'unknown');
});

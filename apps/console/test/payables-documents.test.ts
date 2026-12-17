import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type PayablesDocumentRow } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { COPY_MAX_BYTES, COPY_TYPES, prepareCopy } from '../src/maintenance.ts';
import {
  DOCUMENTS_PER_RECORD, holdsDocument, invoiceCopyAdmitted, invoiceCopyBody, proofAdmitted, proofBody,
} from '../src/payables-documents.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005700_payables_documents.sql');
const SCREEN = read('apps/console/src/screens/PayablesDocuments.tsx');
const INVOICE_PAGE = read('apps/console/src/screens/SupplierInvoices.tsx');
const REQUEST_PAGE = read('apps/console/src/screens/PaymentRequests.tsx');

const ID = '01936f00-0000-7000-8000-0000000f5721';
const INVOICE = '01936f00-0000-7000-8000-0000000f5791';
const REQUEST = '01936f00-0000-7000-8000-0000000f5761';
const PAID = '01936f00-0000-7000-8000-0000000f5713';

const doc = (over: Partial<PayablesDocumentRow> = {}): PayablesDocumentRow => ({
  copy_id: ID, seq: 1, content_type: 'application/pdf', byte_size: 10, sha256: 'ab'.repeat(32), added_by: ID,
  added_at: '2026-12-17T08:00:00+00:00', ...over,
});

test('the count, the size and the types are 0057\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`check \\(seq between 1 and ${DOCUMENTS_PER_RECORD}\\)`));
  assert.match(MIGRATION, new RegExp(`octet_length\\(content\\) between 1 and ${COPY_MAX_BYTES}`));
  for (const type of COPY_TYPES) assert.match(MIGRATION, new RegExp(`'${type.replace('/', '\\/')}'`), type);
  assert.equal(prepareCopy(new TextEncoder().encode('<html>')).ok, false, 'a page is no scan');
});

test('a copy is offered to whoever records invoices, on one that stands, with fewer than three', () => {
  assert.equal(invoiceCopyAdmitted(true, 'matched', []), true);
  assert.equal(invoiceCopyAdmitted(true, 'approved', [doc(), doc()]), true);
  assert.equal(invoiceCopyAdmitted(true, 'pending', [doc(), doc(), doc()]), false, 'three are kept');
  assert.equal(invoiceCopyAdmitted(false, 'matched', []), false, 'the CFO, holding no write, adds none');
  for (const state of ['rejected', 'voided']) assert.equal(invoiceCopyAdmitted(true, state, []), false, state);
  for (const state of ['rejected', 'voided']) assert.match(MIGRATION, new RegExp(`'${state}'`), `0057 refuses ${state}`);
});

test('CONTROL: a proof is offered only on a paid request, counting this payment\'s alone', () => {
  assert.equal(proofAdmitted(true, 'paid', []), true);
  assert.equal(proofAdmitted(true, 'approved', []), false, 'not before it is paid, nor once taken back');
  assert.equal(proofAdmitted(false, 'paid', []), false, 'the CFO adds none');
  const earlier = [doc({ current: false }), doc({ current: false }), doc({ current: false })];
  assert.equal(proofAdmitted(true, 'paid', earlier), true, 'a payment paid again starts afresh');
  assert.equal(proofAdmitted(true, 'paid', [doc({ current: true }), doc({ current: true }), doc({ current: true })]), false);
});

test('a request carries the form\'s id, the bytes as checked and, for a proof, the paid decision the page read', () => {
  const copy = prepareCopy(new TextEncoder().encode('%PDF-1.7'));
  assert.ok(copy.ok);
  assert.deepEqual(invoiceCopyBody({ copy_id: ID }, copy), { copy_id: ID, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7') });
  assert.deepEqual(proofBody({ copy_id: ID }, PAID, copy),
    { copy_id: ID, expected_decision_id: PAID, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7') });
  assert.equal(holdsDocument([doc()], ID), true, 'a lost add is known by its own id');
  assert.equal(holdsDocument([doc({ copy_id: PAID })], ID), false);
  assert.equal(holdsDocument(null, ID), false);
});

test('the calls are the edge\'s paths, the record named only in the path', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${new URL(String(url)).pathname.replace('/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', copies: [], proofs: [], copy: {}, proof: {}, copy_id: ID }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const body = { copy_id: ID, content_type: 'application/pdf', content_base64: 'JVBERi0=' };
  await api.supplierInvoiceCopies(INVOICE);
  await api.supplierInvoiceCopy(INVOICE, ID);
  await api.addSupplierInvoiceCopy(INVOICE, body);
  await api.paymentProofs(REQUEST);
  await api.paymentProof(REQUEST, ID);
  await api.addPaymentProof(REQUEST, { ...body, expected_decision_id: PAID });
  assert.deepEqual(sent, [
    `GET /supplier-invoices/${INVOICE}/copies`, `GET /supplier-invoices/${INVOICE}/copies/${ID}`, `POST /supplier-invoices/${INVOICE}/copies`,
    `GET /payment-requests/${REQUEST}/proofs`, `GET /payment-requests/${REQUEST}/proofs/${ID}`, `POST /payment-requests/${REQUEST}/proofs`,
  ]);
});

test('every refusal 0057 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const retries = new Set(['supplier_invoice_copy_pkey', 'payment_proof_pkey']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))]
    .filter((c) => !retries.has(c) && c !== 'supplier_invoice_exists' && c !== 'payment_request_exists');
  assert.ok(raised.length >= 10, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /supplier_invoice_copy_pkey:|payment_proof_pkey:/);
});

test('the invoice page lists its copies, and a request its proofs once it has been paid; nothing is read on a timer', () => {
  assert.match(INVOICE_PAGE, /<InvoiceCopies ctx=\{ctx\} invoice=\{invoice\} onDone=\{onDone\} \/>/);
  assert.match(REQUEST_PAGE, /request\.state === 'paid' \|\| request\.history\.some\(\(h\) => h\.kind === 'request_paid'\)\s+\? <PaymentProofs/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /ctx\.supplierInvoices\.records/, 'a copy is offered by the invoice right');
  assert.match(SCREEN, /ctx\.paymentRequests\.raises/, 'a proof by the request right');
  assert.match(SCREEN, /expected: request\.as_of_decision_id/, 'against the stamp the page read');
});

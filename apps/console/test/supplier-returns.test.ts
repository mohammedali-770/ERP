import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { returnBody, returnCredit, returnLines, returnsOwed } from '../src/purchase-orders.ts';
import { reversible, STOCK_KINDS } from '../src/stock.ts';

/**
 * Returns to a supplier (0042, ADR-0052): goods go back against the receipt they came in on,
 * in its pack, never more than it has left. The console sends the text typed, compares it as
 * decimal text, names the receipt only in the path, and words every refusal 0042 raises.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216004200_supplier_returns.sql');
const SCREEN = read('apps/console/src/screens/PurchaseOrders.tsx');

const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const RECEIPT = '01936f00-0000-7000-8000-0000000e4201';
const D1 = '01936f00-0000-7000-8000-0000000e4202';

const LINES = [
  { receipt_line_no: 1, returnable: '4', price_minor: 4500 },
  { receipt_line_no: 2, returnable: '0.5', price_minor: 3600 },
];

test('a return sends only lines typed, as the text typed, and never more than a line has left', () => {
  assert.deepEqual(returnLines(LINES, { 1: ' ٢ ', 2: '' }), { ok: true, value: [{ receipt_line_no: 1, quantity: '2' }] },
    'Arabic-Indic digits read as stock reads them; a blank line is not sent');
  assert.deepEqual(returnLines(LINES, { 2: '0.5' }), { ok: true, value: [{ receipt_line_no: 2, quantity: '0.5' }] },
    'exactly what is left is allowed');
  assert.deepEqual(returnLines(LINES, { 2: '0.500001' }), { ok: false, problem: { kind: 'exceeds', line: 2 } },
    'CONTROL: compared as decimal text, a millionth past is past');
  assert.deepEqual(returnLines(LINES, { 1: '0' }), { ok: false, problem: { kind: 'quantity', line: 1 } }, 'more than nothing');
  assert.deepEqual(returnLines(LINES, { 1: '1,5' }), { ok: false, problem: { kind: 'quantity', line: 1 } }, 'a comma is not guessed at');
  assert.deepEqual(returnLines(LINES, {}), { ok: false, problem: { kind: 'no_lines' } });
});

test('what is owed back is worked out as 0042 records it, in BigInt, and a reversed return owes nothing', () => {
  assert.match(MIGRATION, /sum\(round\(l\.quantity \* ol\.price_minor\)\)/, 'the rule mirrored here');
  assert.equal(returnCredit(LINES, [{ receipt_line_no: 1, quantity: '2' }, { receipt_line_no: 2, quantity: '0.333333' }]),
    2n * 4500n + 1200n, '0.333333 × 36.00 rounds half up to 12.00');
  assert.equal(returnsOwed([{ credit_minor: 9000, reversed: false }, { credit_minor: 4500, reversed: true },
    { credit_minor: 1, reversed: false }]), 9001n);
});

test('the request names its receipt only in the path, carries no pack, price or actor, and blank override is none', async () => {
  const body = returnBody({ decision_id: D1 }, {
    facilityId: WAREHOUSE, lines: [{ receipt_line_no: 1, quantity: '2' }], reason: '  Torn bags. ', overrideReason: ' ',
  });
  assert.deepEqual(body, {
    decision_id: D1, facility_id: WAREHOUSE, lines: [{ receipt_line_no: 1, quantity: '2' }], reason: 'Torn bags.', override_reason: null,
  });
  const sent: { url: string; body: string | null }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url: url.replace('https://edge.test/functions/v1', ''), body: (init?.body as string | undefined) ?? null });
    return new Response(JSON.stringify({ status: 'ok', decision_id: D1, lines: [], returns: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.returnToSupplier(RECEIPT, body);
  await api.supplierReturnable(WAREHOUSE, RECEIPT);
  await api.supplierReturns(WAREHOUSE, '2026-12-01', '2027-01-01');
  assert.deepEqual(sent.map((s) => s.url), [
    `/purchase-orders/receipts/${RECEIPT}/return`,
    `/purchase-orders/receipts/${RECEIPT}/returnable?facility_id=${WAREHOUSE}`,
    `/purchase-orders/returns?facility_id=${WAREHOUSE}&from=2026-12-01&to=2027-01-01`,
  ]);
  assert.doesNotMatch(sent[0]!.body!, /receipt_decision_id|item_unit_id|price|actor|person/);
});

test('a return is a stock kind the screens label, and the stock route offers to reverse it', () => {
  assert.ok((STOCK_KINDS as readonly string[]).includes('supplier_return'));
  assert.equal(reversible({ kind: 'supplier_return', reversed_by_decision_id: null }), true);
  assert.equal(reversible({ kind: 'supplier_return', reversed_by_decision_id: D1 }), false, 'once');
  assert.equal(reversible({ kind: 'receipt', reversed_by_decision_id: null }), false, 'CONTROL: a receipt is still its order\'s');
});

test('every refusal 0042 raises by name is worded in both languages', () => {
  const raised = [...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!);
  const own = ['supplier_return_within_receipt', 'supplier_return_of_a_reversed_receipt', 'purchase_receipt_has_supplier_returns',
    'purchase_receipt_line_exists', 'supplier_return_period'];
  for (const c of own) assert.ok(raised.includes(c), `${c} is raised by 0042`);
  for (const c of own) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, status: 'refused', http: 422, message: 'x', constraint: c } as never);
      assert.notEqual(m.text, failureMessage(lang, { ok: false, status: 'refused', http: 422, message: 'x', constraint: 'zz' } as never).text,
        `${c} in ${lang} has its own sentence`);
    }
  }
});

test('the screen sends a return only from a receipt it may reverse, and confirms a lost one by its own id', () => {
  assert.match(SCREEN, /receiptReversible\(r, ctx\.purchase, status !== 'closed'\) \? \(\s*<>\s*<ReturnToSupplier/);
  assert.match(SCREEN, /some\(\(r\) => r\.decision_id === ids\.decision_id\)/);
  assert.doesNotMatch(SCREEN.slice(SCREEN.indexOf('function ReturnToSupplier')), /Number\(/, 'no float on a quantity');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type PaymentPartRow } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { mayPayPart, mayVoidPart, partBody, partsHold, partsLeft, partsPaid } from '../src/payment-parts.ts';
import { NO_PAYMENT_REQUEST_RIGHTS } from '../src/payment-requests.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500500_payment_parts.sql');
const SCREEN = read('apps/console/src/screens/PaymentRequests.tsx');

const P = '01936f00-0000-7000-8000-0000000f3051';
const Q = '01936f00-0000-7000-8000-0000000f3052';
const R = '01936f00-0000-7000-8000-0000000f3061';
const ACCOUNTS = { ...NO_PAYMENT_REQUEST_RIGHTS, holds: true, sees: true, raises: true };
const CFO = { ...NO_PAYMENT_REQUEST_RIGHTS, holds: true, sees: true, approves: true };

function part(id: string, amount: number, over: Partial<PaymentPartRow> = {}): PaymentPartRow {
  return {
    part_id: id, amount_minor: amount, paid_on: '2026-12-15', method: 'bank_transfer', reference: null, reason: null,
    actor_id: R, decided_at: '2026-12-15T09:00:00+03:00', voided: false, void_reason: null, counts: true, ...over,
  };
}

test('CONTROL: what was paid and what is left are added in BigInt, a voided or taken-back part not counted', () => {
  const parts = [part(P, 2_000_000_000_000_001), part(Q, 2_000_000_000_000_001, { counts: false, voided: true })];
  assert.equal(partsPaid(parts), 2_000_000_000_000_001n);
  assert.equal(partsLeft(4_000_000_000_000_003, parts), 2_000_000_000_000_002n);
  assert.equal(partsLeft(100, [part(P, 150)]), 0n, 'never below nothing');
  assert.equal(partsPaid([]), 0n);
});

test('a part is paid only on an approved request, by whoever marks payments paid; the CFO pays none', () => {
  assert.equal(mayPayPart({ state: 'approved' }, ACCOUNTS), true);
  for (const state of ['requested', 'paid', 'rejected', 'cancelled']) assert.equal(mayPayPart({ state }, ACCOUNTS), false, state);
  assert.equal(mayPayPart({ state: 'approved' }, CFO), false);
  assert.equal(mayVoidPart({ state: 'approved' }, part(P, 1), ACCOUNTS), true);
  assert.equal(mayVoidPart({ state: 'paid' }, part(P, 1), ACCOUNTS), false, 'once paid, a payment is taken back, not a part');
  assert.equal(mayVoidPart({ state: 'approved' }, part(P, 1, { counts: false }), ACCOUNTS), false);
});

test('a part\'s body carries its id, amount, day, way, and a reference and note null when empty', () => {
  assert.deepEqual(partBody({ part_id: P }, { amountMinor: 500, paidOn: '2026-12-16', method: 'cash', reference: '  ', reason: '' }),
    { part_id: P, amount_minor: 500, paid_on: '2026-12-16', method: 'cash', reference: null, reason: null });
  assert.deepEqual(partBody({ part_id: P }, { amountMinor: 1, paidOn: '2026-12-16', method: 'cheque', reference: ' CH-7 ', reason: ' first ' }),
    { part_id: P, amount_minor: 1, paid_on: '2026-12-16', method: 'cheque', reference: 'CH-7', reason: 'first' });
  assert.equal(partsHold([part(P, 1)], P), true, 'a lost part is known by its own id');
  assert.equal(partsHold([part(P, 1)], Q), false);
  assert.equal(partsHold([part(P, 1)], P, true), false, 'a lost void only once the part reads voided');
  assert.equal(partsHold([part(P, 1, { voided: true, counts: false })], P, true), true);
  assert.equal(partsHold(null, P), false);
});

test('the screen checks the part against what is left before sending, and holds no timer', () => {
  const panel = SCREEN.slice(SCREEN.indexOf('function PartsPanel'), SCREEN.indexOf('function TakeBack'));
  assert.match(panel, /requestAmount\(amount, Number\(left\)\)/);
  assert.match(panel, /isDay\(paidOn\)/);
  assert.doesNotMatch(panel, /setInterval|setTimeout/);
  assert.match(SCREEN, /partsCounting > 0 \? null : <MarkPaid/, 'once parts are paid, the rest is paid as a part');
});

test('parts are read, paid and voided under their request\'s path, naming no actor', async () => {
  const sent: Array<[string, unknown]> = [];
  const fetch: Fetch = async (url, init) => {
    sent.push([`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`,
      init?.body === undefined ? undefined : JSON.parse(String(init.body))]);
    return new Response(JSON.stringify({ status: 'ok', part_id: P, parts: [], paid_minor: 1, left_minor: 0, state: 'paid' }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.paymentRequestParts(R);
  await api.recordPaymentPart(R, partBody({ part_id: P }, { amountMinor: 1, paidOn: '2026-12-16', method: 'cash', reference: '', reason: '' }));
  await api.voidPaymentPart(R, P, { reason: 'Typed twice.' });
  assert.deepEqual(sent.map(([s]) => s),
    [`GET /payment-requests/${R}/parts`, `POST /payment-requests/${R}/parts`, `POST /payment-requests/${R}/parts/${P}/void`]);
  assert.deepEqual(Object.keys(sent[1]![1] as object).sort(), ['amount_minor', 'method', 'paid_on', 'part_id', 'reason', 'reference']);
  assert.deepEqual(sent[2]![1], { reason: 'Typed twice.' });
});

test('every constraint 0305 raises is worded in both languages, and its retry keys are not', () => {
  const owners = new Set(['payment_part_pkey', 'payment_part_void_pkey', 'payment_part_is_kept', 'payment_part_is_fixed']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 10, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /payment_part_pkey:|payment_part_void_pkey:/);
});

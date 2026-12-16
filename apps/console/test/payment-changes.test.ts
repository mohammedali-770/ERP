import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  ADJUSTMENTS, adjustmentAmount, adjustmentBody, CHANGE_DECISIONS, CHANGE_KINDS, CHANGE_STATES, changeActions,
  changeHoldsDecision, decideChangeBody, mayTakeBack, signedAdjustment, takeBackBody,
} from '../src/payment-changes.ts';
import { NO_PAYMENT_REQUEST_RIGHTS, type PaymentRequestRights } from '../src/payment-requests.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005200_payment_changes.sql');
const SCREEN = read('apps/console/src/screens/PaymentChanges.tsx');
const REQUESTS = read('apps/console/src/screens/PaymentRequests.tsx');
const LOGIC = read('apps/console/src/payment-changes.ts');

const INVOICE = '01936f00-0000-7000-8000-0000000f5191';
const REQUEST = '01936f00-0000-7000-8000-0000000f5161';
const CHANGE = '01936f00-0000-7000-8000-0000000f5251';
const D = '01936f00-0000-7000-8000-0000000f5101';
const ME = '01936f00-0000-7000-8000-000000000907';
const OTHER = '01936f00-0000-7000-8000-000000000950';

const ACCOUNTANT: PaymentRequestRights = { holds: true, sees: true, raises: true, approves: false };
const CFO: PaymentRequestRights = { holds: true, sees: true, raises: false, approves: true };

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', changes: [], next_before: null, change: {} }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
const path = (url: string) => url.replace('https://edge.test/functions/v1', '');

test('CONTROL: no payment change call names an actor, a facility or a state; what is decided is the path', async () => {
  const f = fake();
  const a = api(f);
  const ids = { decision_id: D, payment_change_id: CHANGE };
  await a.requestPaymentChange(adjustmentBody(ids, { supplierInvoiceId: INVOICE, adjustment: 'discount', amountMinor: 10000, reason: ' Agreed. ' }));
  await a.requestPaymentChange(takeBackBody(ids, { paymentRequestId: REQUEST, reason: 'Mistake.' }));
  await a.approvePaymentChange(CHANGE, decideChangeBody({ decision_id: D }, { reason: 'Yes.' }));
  await a.rejectPaymentChange(CHANGE, decideChangeBody({ decision_id: D }, { reason: 'No.' }));
  await a.cancelPaymentChange(CHANGE, decideChangeBody({ decision_id: D }, { reason: 'Withdrawn.' }));
  await a.paymentChanges({ state: 'requested', supplierInvoiceId: INVOICE, before: '7', limit: 100 });
  for (const s of f.sent) {
    for (const k of keys(s.body)) assert.doesNotMatch(k, /actor|person|facility|state|^kind$/, `${s.url}: ${k}`);
  }
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    'POST /payment-requests/changes', 'POST /payment-requests/changes',
    `POST /payment-requests/changes/${CHANGE}/approve`, `POST /payment-requests/changes/${CHANGE}/reject`,
    `POST /payment-requests/changes/${CHANGE}/cancel`,
    `GET /payment-requests/changes?state=requested&invoice=${INVOICE}&before=7&limit=100`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, payment_change_id: CHANGE, change_kind: 'invoice_adjustment', supplier_invoice_id: INVOICE,
    adjustment: 'discount', amount_minor: 10000, reason: 'Agreed.',
  });
  assert.deepEqual(f.sent[1]!.body, {
    decision_id: D, payment_change_id: CHANGE, change_kind: 'payment_reversal', payment_request_id: REQUEST, reason: 'Mistake.',
  }, 'a payment taken back names its request and nothing else');
  assert.match(SCREEN, /api\.getPaymentChange\(ids\.payment_change_id\)/, 'a lost change is looked for by its own id');
  assert.match(REQUESTS, /api\.getPaymentChange\(ids\.payment_change_id\)/, 'and so is a lost one taken back');
});

test('an amount is typed in riyals and read into whole halalas by its digits, more than nothing', () => {
  assert.deepEqual(adjustmentAmount('0.29'), { ok: true, value: 29 });
  assert.deepEqual(adjustmentAmount('100'), { ok: true, value: 10000 });
  assert.deepEqual(adjustmentAmount('0'), { ok: false });
  assert.deepEqual(adjustmentAmount('1.234'), { ok: false });
  assert.deepEqual(adjustmentAmount('abc'), { ok: false });
  assert.equal(signedAdjustment('extra_charge', 500), 500, 'only an extra charge adds');
  for (const a of ['credit_note', 'discount', 'penalty']) assert.equal(signedAdjustment(a, 500), -500, a);
});

test('CONTROL: the CFO approves and rejects only what someone else asked; whoever asks may cancel while it waits', () => {
  const waiting = { state: 'requested', requested_by: ME };
  assert.deepEqual(changeActions(waiting, OTHER, CFO), ['approve', 'reject'], 'the CFO, on the accountant\'s change');
  assert.deepEqual(changeActions(waiting, ME, ACCOUNTANT), ['cancel'], 'the accountant only cancels');
  const both: PaymentRequestRights = { holds: true, sees: true, raises: true, approves: true };
  assert.deepEqual(changeActions(waiting, ME, both), ['cancel'], 'the administrator never approves what they asked');
  assert.deepEqual(changeActions(waiting, OTHER, both), ['approve', 'reject', 'cancel']);
  for (const state of ['approved', 'rejected', 'cancelled']) {
    assert.deepEqual(changeActions({ state, requested_by: ME }, OTHER, both), [], `nothing once ${state}`);
  }
  assert.deepEqual(changeActions(waiting, OTHER, NO_PAYMENT_REQUEST_RIGHTS), []);
  assert.equal(mayTakeBack({ state: 'paid' }, ACCOUNTANT), true);
  assert.equal(mayTakeBack({ state: 'approved' }, ACCOUNTANT), false, 'only a paid request is taken back');
  assert.equal(mayTakeBack({ state: 'paid' }, CFO), false, 'the CFO asks for nothing');
});

test('a lost decision is known by its own id in the change\'s history', () => {
  assert.equal(changeHoldsDecision({ history: [{ decision_id: D }] }, D), true);
  assert.equal(changeHoldsDecision({ history: [] }, D), false);
  assert.equal(changeHoldsDecision(null, D), false);
});

test('the states, kinds and adjustments are 0052\'s, and each is worded in both languages', () => {
  assert.match(MIGRATION, new RegExp(`state in \\(${CHANGE_STATES.map((s) => `'${s}'`).join(', ')}\\)`));
  assert.match(MIGRATION, new RegExp(`change_kind in \\(${CHANGE_KINDS.map((s) => `'${s}'`).join(', ')}\\)`));
  assert.match(MIGRATION, new RegExp(`adjustment in \\(${ADJUSTMENTS.map((s) => `'${s}'`).join(', ')}\\)`));
  const decisions = /kind in \(('change_\w+'(?:, )?)+\)/.exec(MIGRATION)![0].match(/change_\w+/g)!;
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of [...CHANGE_STATES.map((s) => `pch_state_${s}`), ...CHANGE_KINDS.map((k) => `pch_kind_${k}`),
    ...ADJUSTMENTS.map((a) => `pch_adjustment_${a}`), ...decisions.map((d) => `pch_decision_${d}`),
    ...CHANGE_DECISIONS.flatMap((d) => [`pch_${d}`, `pch_${d}_hint`]), 'pay_kind_request_unpaid', 'pch_take_back', 'pch_title']) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
});

test('every constraint 0052 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['payment_change_fixed', 'payment_change_never_deleted', 'payment_change_state_moves_forward',
    'payment_change_pkey', 'payment_change_decision_pkey', 'payment_request_fixed', 'payment_request_never_deleted',
    'payment_request_state_moves_forward', 'payment_request_pkey', 'payment_request_decision_pkey']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 15, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /payment_change_decision_pkey:|payment_change_pkey:/);
});

test('nothing on the change screens refunds or sends money anywhere', () => {
  assert.doesNotMatch(SCREEN + LOGIC, /iban|https?:\/\/|bank_api|provider|refund\(/i);
});

test('the routes round-trip and belong to the payment requests entry', () => {
  for (const r of [{ screen: 'payment_changes' }, { screen: 'payment_change_new', supplierInvoiceId: null },
    { screen: 'payment_change_new', supplierInvoiceId: INVOICE }, { screen: 'payment_change', paymentChangeId: CHANGE }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'payment_requests');
  }
  assert.equal(parseRoute('#payment_requests/changes/not-an-id').screen, 'unknown');
  assert.equal(parseRoute('#payment_requests/changes/new/x').screen, 'unknown');
});

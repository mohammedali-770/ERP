import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, type Viewer } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  decideRequestBody, MAX_REFERENCE, needsRepeatCheck, NO_PAYMENT_REQUEST_RIGHTS, paidBody, PAYMENT_METHODS, PAYMENT_REQUESTS, paymentRequestRights,
  raiseRequestBody, REQUEST_DECISIONS, REQUEST_STATES, requestActions, requestAmount, requestHoldsDecision, riyalsOf,
} from '../src/payment-requests.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005100_payment_requests.sql');
const PARTS = read('supabase/migrations/20261219500500_payment_parts.sql');
const REPEATS = read('supabase/migrations/20261216005300_payment_repeat_check.sql');
const EDGE = read('supabase/functions/_shared/payment-requests.ts');
const SCREEN = read('apps/console/src/screens/PaymentRequests.tsx');
const LOGIC = read('apps/console/src/payment-requests.ts');
const APP = read('apps/console/src/App.tsx');

const INVOICE = '01936f00-0000-7000-8000-0000000f5191';
const REQUEST = '01936f00-0000-7000-8000-0000000f5161';
const D = '01936f00-0000-7000-8000-0000000f5101';
const ME = '01936f00-0000-7000-8000-000000000907';
const OTHER = '01936f00-0000-7000-8000-000000000950';
const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'payment_requests')!;

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', requests: [], next_before: null, invoices: [], request: {} }),
      { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
const path = (url: string) => url.replace('https://edge.test/functions/v1', '');

function viewer(actions: readonly string[], state = 'pilot', preview = false): Viewer {
  const states = new Map<string, string>();
  const permissions = new Set<string>();
  for (const c of [PAYMENT_REQUESTS, 'finance.supplier_invoices', 'procurement.suppliers']) {
    states.set(c, c === PAYMENT_REQUESTS ? state : 'enabled');
    permissions.add(`${c}:read`);
  }
  for (const a of actions) permissions.add(`${PAYMENT_REQUESTS}:${a}`);
  return { states, permissions, preview } as unknown as Viewer;
}

// --- the client ----------------------------------------------------------------

test('CONTROL: no payment call names an actor, a facility, a kind or a state; what is decided is the path', async () => {
  const f = fake();
  const a = api(f);
  await a.raisePaymentRequest(raiseRequestBody({ decision_id: D, payment_request_id: REQUEST }, {
    supplierInvoiceId: INVOICE, amountMinor: 300000, payBy: ' ', reason: ' First part. ', expenseCategoryId: INVOICE,
    costCentreId: INVOICE,
  }));
  const decided = decideRequestBody({ decision_id: D }, { reason: ' Within budget. ', repeatChecked: false }, 'approve');
  await a.approvePaymentRequest(REQUEST, decided);
  await a.rejectPaymentRequest(REQUEST, decided);
  await a.cancelPaymentRequest(REQUEST, decided);
  await a.markPaymentRequestPaid(REQUEST, paidBody({ decision_id: D },
    { paidOn: '2026-12-16', method: 'cheque', reference: ' CHQ-9 ', reason: ' Handed over. ' }));
  for (const s of f.sent) {
    const k = keys(s.body);
    for (const banned of ['actor_id', 'person_id', 'facility_id', 'kind', 'state', 'supplier_id', 'requested_by']) {
      assert.ok(!k.includes(banned), `${s.url} carries ${banned}`);
    }
    assert.equal(s.method, 'POST');
  }
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, payment_request_id: REQUEST, supplier_invoice_id: INVOICE, amount_minor: 300000, pay_by: null,
    reason: 'First part.', expense_category_id: INVOICE, cost_centre_id: INVOICE,
  }, 'a pay-by day left empty is stated as null, the invoice\'s due day');
  assert.deepEqual(f.sent.slice(1).map((s) => path(s.url)),
    [...REQUEST_DECISIONS, 'paid'].map((d) => `/payment-requests/${REQUEST}/${d}`));
  assert.deepEqual(f.sent[1]!.body, { decision_id: D, repeat_checked: false, reason: 'Within budget.' });
  assert.deepEqual(f.sent[4]!.body, { decision_id: D, paid_on: '2026-12-16', method: 'cheque', reference: 'CHQ-9', reason: 'Handed over.' });
  assert.equal(paidBody({ decision_id: D }, { paidOn: '2026-12-16', method: 'cash', reference: '  ', reason: 'x' }).reference, null,
    'no reference typed is stated as null');
});

test('every read is organisation-wide: no facility crosses, and the edge reads the paths sent', async () => {
  const f = fake();
  const a = api(f);
  await a.paymentRequests({ state: 'requested', before: '42', limit: 100 });
  await a.getPaymentRequest(REQUEST);
  await a.invoicesToPay();
  assert.deepEqual(f.sent.map((s) => path(s.url)), [
    '/payment-requests?state=requested&before=42&limit=100', `/payment-requests/${REQUEST}`, '/payment-requests/invoices',
  ]);
  assert.doesNotMatch(SCREEN, /facilityId|facility_id/, 'the screens name no facility');
  assert.doesNotMatch(LOGIC, /facility_id/, 'no body names a facility');
  for (const p of ["'invoices'", 'approve', 'reject', 'cancel', "'paid'"]) assert.ok(EDGE.includes(p), p);
});

// --- money ----------------------------------------------------------------------

test('CONTROL: an amount is whole halalas by its digits, more than nothing and no more than is left', () => {
  assert.deepEqual(requestAmount('3000', 460000), { ok: true, value: 300000 });
  assert.deepEqual(requestAmount('0.29', 460000), { ok: true, value: 29 }, 'never 28');
  assert.deepEqual(requestAmount('١٠٫٥', 460000), { ok: true, value: 1050 }, 'Arabic digits are read');
  assert.deepEqual(requestAmount('4600.01', 460000), { ok: false, problem: 'more_than_left' });
  assert.deepEqual(requestAmount('0', 460000), { ok: false, problem: 'amount' });
  assert.deepEqual(requestAmount('1.005', 460000), { ok: false, problem: 'amount' }, 'three places');
  assert.deepEqual(requestAmount('', 460000), { ok: false, problem: 'amount' });
  assert.equal(riyalsOf(160000), '1600.00');
  assert.equal(riyalsOf(5), '0.05');
  assert.match(MIGRATION, /if p_amount_minor > v_left then/);
  assert.doesNotMatch(LOGIC, /parseFloat|Math\.round/);
});

// --- who and where ----------------------------------------------------------------

test('CONTROL: requests are read and raised only organisation-wide, with every read 0051 asks', () => {
  assert.deepEqual(ENTRY.alsoReads, ['finance.supplier_invoices', 'procurement.suppliers']);
  for (const c of ENTRY.alsoReads!) assert.ok(MIGRATION.includes(`'${c}', 'read', null`), `${c} is asked by 0051`);
  const all = viewer(['write', 'approve']);
  assert.deepEqual(paymentRequestRights(null, all, ENTRY, itemIsVisible), { holds: true, sees: true, raises: true, approves: true });
  assert.deepEqual(paymentRequestRights('01936f00-0000-7000-8000-000000000403', all, ENTRY, itemIsVisible),
    { holds: true, sees: false, raises: false, approves: false }, 'at a facility, nothing');
  assert.deepEqual(paymentRequestRights(null, viewer(['approve']), ENTRY, itemIsVisible),
    { holds: true, sees: true, raises: false, approves: true }, 'the CFO approves and raises nothing');
  assert.equal(paymentRequestRights(null, viewer(['write', 'approve'], 'read_only'), ENTRY, itemIsVisible).raises, false);
  assert.equal(paymentRequestRights(null, viewer(['write', 'approve'], 'pilot', true), ENTRY, itemIsVisible).approves, false, 'preview');
  assert.deepEqual(paymentRequestRights(null, viewer(['write'], 'hidden'), ENTRY, itemIsVisible), NO_PAYMENT_REQUEST_RIGHTS);
  assert.match(APP, /paymentRequests: paymentRequestRights\(facilityId, viewer, PAYMENT_REQUESTS, itemIsVisible\),/);
});

test('CONTROL: approve and reject are never offered to whoever raised the request; paid only once approved', () => {
  const rights = { holds: true, sees: true, raises: true, approves: true };
  assert.deepEqual(requestActions({ state: 'requested', requested_by: OTHER }, ME, rights), ['approve', 'reject', 'cancel']);
  assert.deepEqual(requestActions({ state: 'requested', requested_by: ME }, ME, rights), ['cancel'], 'F5: not one\'s own');
  assert.deepEqual(requestActions({ state: 'approved', requested_by: OTHER }, ME, rights), ['paid', 'cancel']);
  for (const s of ['rejected', 'cancelled', 'paid']) assert.deepEqual(requestActions({ state: s, requested_by: OTHER }, ME, rights), [], s);
  const cfo = { ...rights, raises: false };
  assert.deepEqual(requestActions({ state: 'requested', requested_by: ME }, OTHER, cfo), ['approve', 'reject']);
  assert.deepEqual(requestActions({ state: 'approved', requested_by: ME }, OTHER, cfo), [], 'the CFO marks nothing paid');
  assert.match(MIGRATION, /constraint = 'payment_request_self_approval'/);
});

test('a lost decision or request is known by its own id', () => {
  assert.equal(requestHoldsDecision({ history: [{ decision_id: 'a' }, { decision_id: D }] }, D), true);
  assert.equal(requestHoldsDecision({ history: [{ decision_id: 'a' }] }, D), false);
  assert.equal(requestHoldsDecision(null, D), false);
  assert.equal([...SCREEN.matchAll(/\(seen\) => requestHoldsDecision\(seen, ids\.decision_id\)/g)].length, 2);
  assert.match(SCREEN, /api\.getPaymentRequest\(ids\.payment_request_id\)/, 'a lost request is looked for by its own id');
});

test('the states, kinds, ways of paying and the reference are 0051\'s, and each is worded in both languages', () => {
  assert.match(MIGRATION, new RegExp(`state in \\(${REQUEST_STATES.map((s) => `'${s}'`).join(', ')}\\)`));
  assert.match(MIGRATION, new RegExp(`method in \\(${PAYMENT_METHODS.map((s) => `'${s}'`).join(', ')}\\)`));
  assert.equal(MAX_REFERENCE, 64);
  assert.match(MIGRATION, /length\(reference\) between 1 and 64/);
  const kinds = /kind in \(('request_\w+'(?:, )?)+\)/.exec(MIGRATION)![0].match(/request_\w+/g)!;
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of [...REQUEST_STATES.map((s) => `pay_state_${s}`), ...kinds.map((k) => `pay_kind_${k}`),
    ...PAYMENT_METHODS.map((m) => `pay_method_${m}`), ...REQUEST_DECISIONS.flatMap((d) => [`pay_${d}`, `pay_${d}_hint`]),
    'pay_mark_paid', 'pay_mark_paid_hint', 'payment_requests', 'pay_choose_org']) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
});

test('every constraint 0051 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['payment_request_fixed', 'payment_request_never_deleted', 'payment_request_state_moves_forward',
    'payment_request_pkey', 'payment_request_decision_pkey']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 15, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /payment_request_decision_pkey:|payment_request_pkey:/, 'a native collision is no "already saved"');
  for (const c of [...messages.matchAll(/^\s+(payment_request_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`) || REPEATS.includes(`constraint = '${c}'`) || PARTS.includes(`constraint = '${c}'`),
      `${c} is one 0051, 0053 or 0305 raises`);
  }
});

test('nothing on the screens sends money anywhere: paid is a record of a payment made by hand', () => {
  assert.doesNotMatch(SCREEN + LOGIC, /iban|https?:\/\/|bank_api|provider/i);
  const paths = [...read('apps/console/src/api.ts').matchAll(/`\/payment-requests[^`]*`|'\/payment-requests[^']*'/g)].map((m) => m[0]);
  for (const p of paths) assert.match(p, /payment-requests(\/\$\{encodeURIComponent\(id\)\}\/(approve|reject|cancel|paid))?(\$\{query|\/invoices|\/\$\{encodeURIComponent\(id\)\})?/, p);
});

test('the routes round-trip and belong to the entry', () => {
  for (const r of [{ screen: 'payment_requests' }, { screen: 'payment_request_new' },
    { screen: 'payment_request', paymentRequestId: REQUEST }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'payment_requests');
  }
  assert.equal(parseRoute('#payment_requests/not-an-id').screen, 'unknown');
});

test('an approval says whether a possible repeat was checked; only an approval can say yes, and only where there is one (0053)', () => {
  const ids = { decision_id: D };
  assert.deepEqual(decideRequestBody(ids, { reason: ' Checked. ', repeatChecked: true }, 'approve'),
    { decision_id: D, repeat_checked: true, reason: 'Checked.' });
  assert.equal(decideRequestBody(ids, { reason: 'x', repeatChecked: true }, 'reject').repeat_checked, false, 'a rejection never says yes');
  assert.equal(decideRequestBody(ids, { reason: 'x', repeatChecked: true }, 'cancel').repeat_checked, false, 'nor a cancellation');
  const repeat = { supplier_invoice_id: INVOICE, number: 'INV-002', invoice_date: '2026-12-06', state: 'matched' };
  assert.equal(needsRepeatCheck({ possible_repeats: [repeat] }, 'approve'), true);
  assert.equal(needsRepeatCheck({ possible_repeats: [] }, 'approve'), false, 'CONTROL: nothing to check, no tick asked');
  assert.equal(needsRepeatCheck({ possible_repeats: [repeat] }, 'reject'), false, 'a rejection is never stopped');
  // The tick is sent only where one was asked, so an approval never claims a check it did not show.
  assert.match(SCREEN, /decideRequestBody\(ids, \{ reason, repeatChecked: mustCheck && checked \}, 'approve'\)/);
  assert.match(SCREEN, /<input type="checkbox" required checked=\{checked\}/);
  assert.match(REPEATS, /o\.invoice_date between i\.invoice_date - 30 and i\.invoice_date \+ 30/, 'the owner\'s 30 days');
  for (const c of ['payment_request_possible_repeat', 'payment_request_repeat_check_is_stated']) {
    assert.match(REPEATS, new RegExp(`constraint = '${c}'`));
    for (const lang of ['en', 'ar'] as const) {
      const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(m, generic, `${c} in ${lang}`);
    }
  }
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of ['pay_repeat_tag', 'pay_possible_repeat', 'pay_repeat_checked', 'pay_repeats_checked']) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
});

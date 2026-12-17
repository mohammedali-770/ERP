import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type PaymentSplitRow } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import {
  distribute, leftToSplit, maySplit, percentBp, percentPlaced, splitBody, splitHolds, splitShares, splitStamp,
  SPLIT_MAX_PARTS, SPLIT_MIN_PARTS,
} from '../src/payment-split.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500300_payment_split.sql');
const SCREEN = read('apps/console/src/screens/PaymentRequests.tsx');

const D = '01936f00-0000-7000-8000-0000000f3031';
const R = '01936f00-0000-7000-8000-0000000f3061';
const HQ = '01936f00-0000-7000-8000-0000000c5641';
const FOH = '01936f00-0000-7000-8000-000000000601';
const OPS = '01936f00-0000-7000-8000-0000000c5642';

test('0303\'s bounds are the console\'s: 2 to 30 parts', () => {
  assert.match(MIGRATION, new RegExp(`v_n < ${SPLIT_MIN_PARTS} or v_n > ${SPLIT_MAX_PARTS}`));
  assert.match(MIGRATION, new RegExp(`line_no between 1 and ${SPLIT_MAX_PARTS}`));
});

test('a percentage is read by its digits into basis points, up to two decimals, never past 100', () => {
  assert.equal(percentBp('60'), 6000);
  assert.equal(percentBp(' 33.33 % '), 3333);
  assert.equal(percentBp('0.5'), 50);
  assert.equal(percentBp('١٢٫٥'), 1250, 'Arabic-Indic digits and separator');
  assert.equal(percentBp('100'), 10000);
  for (const bad of ['', '100.01', '-5', '1,5', '12.345', 'abc', '1e2']) assert.equal(percentBp(bad), null, bad);
});

test('CONTROL: halalas are shared out by largest remainder in BigInt, always adding up to the payment exactly', () => {
  assert.deepEqual(distribute(1000, [3333, 3333, 3334]), [333, 333, 334]);
  assert.deepEqual(distribute(100, [3333, 3333, 3334]), [33, 33, 34]);
  assert.deepEqual(distribute(10, [1, 1, 1]), [4, 3, 3], 'the earlier line takes a tie');
  // A float would lose halalas here: 0.1 + 0.2 style rounding is never used.
  const big = 9_007_199_254_740_991;
  const parts = distribute(big, [3333, 3333, 3334]);
  assert.equal(parts.reduce((a, p) => a + BigInt(p), 0n), BigInt(big));
  for (const total of [1, 7, 99, 1001, 123457]) {
    for (const w of [[5000, 5000], [1, 9999], [2500, 2500, 2500, 2500], [3000, 3000, 4000]]) {
      assert.equal(distribute(total, w).reduce((a, b) => a + b, 0), total, `${total} by ${w.join('/')}`);
    }
  }
});

test('a split by percentage adds up to 100 and becomes halalas; by amount it adds up to the payment', () => {
  assert.deepEqual(splitShares([{ costCentreId: HQ, value: '60' }, { costCentreId: FOH, value: '40%' }], 'percent', 1001),
    { ok: true, shares: [{ cost_centre_id: HQ, amount_minor: 601 }, { cost_centre_id: FOH, amount_minor: 400 }] });
  assert.deepEqual(splitShares([{ costCentreId: HQ, value: '6.01' }, { costCentreId: FOH, value: '4' }], 'amount', 1001),
    { ok: true, shares: [{ cost_centre_id: HQ, amount_minor: 601 }, { cost_centre_id: FOH, amount_minor: 400 }] });
  const p = (lines: Array<[string, string]>, mode: 'percent' | 'amount', total = 1000) =>
    splitShares(lines.map(([costCentreId, value]) => ({ costCentreId, value })), mode, total);
  assert.deepEqual(p([[HQ, '100']], 'percent'), { ok: false, problem: 'split_parts' }, 'one cost centre is no split');
  assert.deepEqual(p(Array.from({ length: 31 }, () => [HQ, '1'] as [string, string]), 'percent'), { ok: false, problem: 'split_parts' });
  assert.deepEqual(p([[HQ, '50'], ['', '50']], 'percent'), { ok: false, problem: 'split_centre', line: 2 });
  assert.deepEqual(p([[HQ, '50'], [HQ, '50']], 'percent'), { ok: false, problem: 'split_centre_twice', line: 2 });
  assert.deepEqual(p([[HQ, '50'], [FOH, '0']], 'percent'), { ok: false, problem: 'split_value', line: 2 });
  assert.deepEqual(p([[HQ, '50'], [FOH, '49.99']], 'percent'), { ok: false, problem: 'split_not_100' });
  assert.deepEqual(p([[HQ, '5'], [FOH, '4.99']], 'amount'), { ok: false, problem: 'split_not_total' });
  assert.deepEqual(p([[HQ, '5'], [FOH, '5.001']], 'amount'), { ok: false, problem: 'split_value', line: 2 });
  assert.deepEqual(p([[HQ, '99.99'], [FOH, '0.01']], 'percent', 1), { ok: false, problem: 'split_value', line: 2 },
    'a part a percentage would leave at nothing is refused before sending, as 0303 would');
  assert.deepEqual(p([[HQ, '50'], [FOH, '25'], [OPS, '25']], 'percent', 3), { ok: true, shares: [
    { cost_centre_id: HQ, amount_minor: 1 }, { cost_centre_id: FOH, amount_minor: 1 }, { cost_centre_id: OPS, amount_minor: 1 },
  ] });
  assert.deepEqual(p([[HQ, '50'], [FOH, '25'], [OPS, '25']], 'percent', 2), { ok: false, problem: 'split_value', line: 3 });
});

test('what is left to place, and the percentage placed, read only what is readable', () => {
  assert.equal(leftToSplit([{ costCentreId: HQ, value: '6' }, { costCentreId: FOH, value: 'x' }], 1000), 400);
  assert.equal(leftToSplit([{ costCentreId: HQ, value: '11' }], 1000), -100, 'more than the payment says so');
  assert.equal(percentPlaced([{ costCentreId: HQ, value: '60' }, { costCentreId: FOH, value: '33.5' }]), 9350);
});

test('a split is sent against the split read, null where none; a clearing is an empty list; a reason empty is null', () => {
  const shares = [{ cost_centre_id: HQ, amount_minor: 600 }, { cost_centre_id: FOH, amount_minor: 400 }];
  assert.deepEqual(splitBody({ decision_id: D }, shares, null, '  '), { decision_id: D, shares, expected_decision_id: null, reason: null });
  assert.deepEqual(splitBody({ decision_id: D }, [], D, ' One centre. '), { decision_id: D, shares: [], expected_decision_id: D, reason: 'One centre.' });
  const rows: PaymentSplitRow[] = shares.map((s, i) => ({
    split_decision_id: D, line_no: i + 1, cost_centre_id: s.cost_centre_id, cost_centre_code: 'X', cost_centre_name_en: 'x',
    cost_centre_name_ar: 'x', amount_minor: s.amount_minor,
  }));
  assert.equal(splitStamp(rows), D);
  assert.equal(splitStamp([]), null);
  assert.equal(splitHolds(rows, D, false), true, 'a lost set is known by its own decision');
  assert.equal(splitHolds(rows, R, false), false);
  assert.equal(splitHolds([], D, true), true, 'a lost clearing, by there being no parts');
  assert.equal(splitHolds(rows, D, true), false);
  assert.equal(splitHolds(null, D, false), false);
});

test('a split is offered only while the request waits, to whoever raises requests, and never on a timer', () => {
  assert.equal(maySplit({ state: 'requested' }, { raises: true }), true);
  for (const state of ['approved', 'paid', 'rejected', 'cancelled']) assert.equal(maySplit({ state }, { raises: true }), false, state);
  assert.equal(maySplit({ state: 'requested' }, { raises: false }), false, 'the CFO, holding no write, splits nothing');
  assert.match(SCREEN, /const editable = maySplit\(request, ctx\.paymentRequests\);/);
  const panel = SCREEN.slice(SCREEN.indexOf('function SplitPanel'), SCREEN.indexOf('function RepeatNotice'));
  assert.doesNotMatch(panel, /setInterval|setTimeout/);
  assert.match(panel, /splitShares\(lines, mode, request\.amount_minor\)/, 'checked before sending');
});

test('the split is read and set under its request\'s path, naming no actor', async () => {
  const sent: Array<[string, unknown]> = [];
  const fetch: Fetch = async (url, init) => {
    sent.push([`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`,
      init?.body === undefined ? undefined : JSON.parse(String(init.body))]);
    return new Response(JSON.stringify({ status: 'ok', decision_id: D, shares: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.paymentRequestSplit(R);
  const body = splitBody({ decision_id: D }, [{ cost_centre_id: HQ, amount_minor: 1 }, { cost_centre_id: FOH, amount_minor: 1 }], null, '');
  await api.setPaymentSplit(R, body);
  assert.deepEqual(sent.map(([s]) => s), [`GET /payment-requests/${R}/split`, `POST /payment-requests/${R}/split`]);
  assert.deepEqual(Object.keys(sent[1]![1] as object).sort(), ['decision_id', 'expected_decision_id', 'reason', 'shares']);
});

test('every constraint 0303 raises is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['payment_split_decision_pkey', 'payment_split_share_written_once']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 10, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /payment_split_decision_pkey:/);
});

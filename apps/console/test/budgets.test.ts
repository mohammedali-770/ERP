import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BudgetRow, type Fetch } from '../src/api.ts';
import {
  budgetActions, budgetAmountInput, budgetHoldsDecision, budgetLeft, budgetRights, budgetTotals, budgetWarning,
  decideBudgetBody, MAX_BUDGET_MINOR, monthFirst, proposeBody,
} from '../src/budgets.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { NO_PAYMENT_REQUEST_RIGHTS } from '../src/payment-requests.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005900_budgets.sql');
const SCREEN = read('apps/console/src/screens/Budgets.tsx');
const REQUEST = read('apps/console/src/screens/PaymentRequests.tsx');

const D = '01936f00-0000-7000-8000-0000000f5901';
const B = '01936f00-0000-7000-8000-0000000f5951';
const CAT = '01936f00-0000-7000-8000-0000000f5621';
const CC = '01936f00-0000-7000-8000-0000000f5641';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const CFO = '01936f00-0000-7000-8000-000000000950';

const row = (over: Partial<BudgetRow> = {}): BudgetRow => ({
  budget_id: B, month: '2027-01-01', expense_category_id: CAT, expense_category_code: 'RENT', expense_category_name_en: 'Rent',
  expense_category_name_ar: 'إيجار', cost_centre_id: CC, cost_centre_code: 'CC-HQ', cost_centre_name_en: 'Head office',
  cost_centre_name_ar: 'المكتب الرئيسي', approved_minor: 1_500_000, proposed_minor: null, proposed_by: null, spent_minor: 400_000,
  as_of_decision_id: D, ...over,
});

test('a figure is typed in riyals and read by its digits into whole halalas, nothing or more, within 0059\'s cap', () => {
  assert.match(MIGRATION, new RegExp(`amount_minor between 0 and ${MAX_BUDGET_MINOR}`), '0059\'s own cap');
  assert.deepEqual(budgetAmountInput(' 15000 '), { ok: true, value: 1_500_000 });
  assert.deepEqual(budgetAmountInput('0.29'), { ok: true, value: 29 }, 'never 28, as a float would');
  assert.deepEqual(budgetAmountInput('0'), { ok: true, value: 0 }, 'a budget of nothing is a figure');
  assert.deepEqual(budgetAmountInput('١٥٠٠٠٫٥'), { ok: true, value: 1_500_050 }, 'Arabic-Indic digits and separator');
  for (const bad of ['', '-1', '1,500', '1.234', '1e3', 'abc', '100000000000.01']) {
    assert.deepEqual(budgetAmountInput(bad), { ok: false }, bad);
  }
  assert.deepEqual(budgetAmountInput('100000000000'), { ok: true, value: Number(MAX_BUDGET_MINOR) }, 'the cap itself');
});

test('the accountant proposes and withdraws, the CFO approves and rejects, never a figure they proposed', () => {
  const accountant = budgetRights({ ...NO_PAYMENT_REQUEST_RIGHTS, holds: true, sees: true, raises: true });
  const cfo = budgetRights({ ...NO_PAYMENT_REQUEST_RIGHTS, holds: true, sees: true, approves: true });
  const admin = budgetRights({ holds: true, sees: true, raises: true, approves: true });
  assert.deepEqual(budgetRights(NO_PAYMENT_REQUEST_RIGHTS), { reads: false, proposes: false, decides: false });
  const waiting = row({ proposed_minor: 2_000_000, proposed_by: ACCOUNTANT });
  assert.deepEqual(budgetActions(row(), ACCOUNTANT, accountant), ['propose'], 'nothing waiting: a new figure only');
  assert.deepEqual(budgetActions(row(), CFO, cfo), [], 'the CFO proposes nothing');
  assert.deepEqual(budgetActions(waiting, ACCOUNTANT, accountant), ['propose', 'withdraw']);
  assert.deepEqual(budgetActions(waiting, CFO, cfo), ['approve', 'reject']);
  assert.deepEqual(budgetActions(waiting, ACCOUNTANT, admin), ['propose', 'withdraw'], 'never approve what you proposed');
});

test('left, totals and the request\'s warning are added in BigInt, and over budget only warns', () => {
  assert.equal(budgetLeft(row()), 1_100_000);
  assert.equal(budgetLeft(row({ spent_minor: 1_600_000 })), -100_000, 'over is negative');
  assert.equal(budgetLeft(row({ budget_id: null, approved_minor: null, as_of_decision_id: null })), null, 'no budget, nothing left');
  assert.deepEqual(budgetTotals([row(), row({ budget_id: null, approved_minor: null, spent_minor: 250_000 })]),
    { approved: 1_500_000, spent: 650_000, unbudgeted: 250_000 });
  const against = { month: '2027-01-01', budget_id: B, approved_minor: 1_000_000, spent_minor: 900_000, amount_minor: 300_000, over_minor: 200_000 };
  assert.equal(budgetWarning(against), 'over');
  assert.equal(budgetWarning({ ...against, over_minor: 0 }), 'within');
  assert.equal(budgetWarning({ ...against, budget_id: null, approved_minor: null, over_minor: null }), 'none');
  // The owner (2026-12-17): warn the CFO, still allowed. The warning offers no button and holds no approval back.
  const notice = REQUEST.slice(REQUEST.indexOf('function BudgetNotice'), REQUEST.indexOf('function DecideRequest'));
  assert.doesNotMatch(notice, /<button|disabled|setInterval|setTimeout/, 'the warning stops nothing, and polls nothing');
  assert.match(REQUEST, /request\.state === 'requested' \? <BudgetNotice/, 'shown on a request waiting for the CFO');
});

test('a proposal and a decision state their stamp; a reason left empty is null', () => {
  assert.deepEqual(proposeBody({ decision_id: D, budget_id: B }, {
    month: '2027-01-01', expenseCategoryId: CAT, costCentreId: CC, amountMinor: 0, reason: '  ',
  }, null), {
    decision_id: D, budget_id: B, month: '2027-01-01', expense_category_id: CAT, cost_centre_id: CC, amount_minor: 0,
    expected_decision_id: null, reason: null,
  });
  assert.deepEqual(decideBudgetBody({ decision_id: D }, ' Too high. ', B), { decision_id: D, expected_decision_id: B, reason: 'Too high.' });
  assert.equal(monthFirst('2027-01'), '2027-01-01');
  assert.equal(budgetHoldsDecision([row()], B, D), true);
  assert.equal(budgetHoldsDecision([row()], B, CAT), false);
  assert.doesNotMatch(SCREEN, /actor_id|facility_id|setInterval|setTimeout/, 'no body names an actor or a facility, and no timer');
  assert.match(SCREEN, /useState\(\(\) => monthOf\(new Date\(\)\)\)/, 'this month is Riyadh\'s, read once');
});

test('the page is a payment requests sub-page, and the calls go to their own paths', async () => {
  const r = { screen: 'budgets' } as const;
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(navIdOf(r), 'payment_requests');
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'payment_requests');
  assert.ok(entry?.subs?.some((s) => s.hash === '#payment_requests/budgets'), 'under payment requests');
  assert.equal(NAVIGATION.flatMap((g) => g.items).some((i) => i.id === 'budgets'), false, 'no longer a planned entry');
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', budgets: [], budget: {} }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const decide = { decision_id: D, expected_decision_id: D, reason: null };
  await api.budgets('2027-01-01');
  await api.paymentRequestBudget(D);
  await api.decideBudget(B, 'approve', decide);
  await api.decideBudget(B, 'reject', decide);
  await api.decideBudget(B, 'withdraw', decide);
  assert.deepEqual(sent, [
    'GET /payment-requests/budgets?month=2027-01-01', `GET /payment-requests/${D}/budget`,
    `POST /payment-requests/budgets/${B}/approve`, `POST /payment-requests/budgets/${B}/reject`,
    `POST /payment-requests/budgets/${B}/withdraw`,
  ]);
});

test('every constraint 0059 raises is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['budget_decision_pkey', 'budget_never_deleted']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(budget\w*)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 10, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /budget_decision_pkey:/, 'a native collision is no "already saved"');
});

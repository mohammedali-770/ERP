// Purchase budgets (0309, ADR-0309): what the console offers and sends, and how it sets the
// figures side by side. The database decides; these hold the console to what it will take.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PurchaseBudgetRow } from '../src/api.ts';
import {
  budgetBand, PURCHASE_BUDGET_AREAS, purchaseBudgetBody, purchaseBudgetHolds, purchaseBudgetInput, purchaseBudgetRights,
  purchaseBudgetTotals, usedPercent,
} from '../src/purchase-budgets.ts';
import { formatRoute, parseRoute } from '../src/route.ts';

const migration = readFileSync(new URL('../../../supabase/migrations/20261219500900_purchase_budgets.sql', import.meta.url), 'utf8');

function row(over: Partial<PurchaseBudgetRow>): PurchaseBudgetRow {
  return { area: 'warehouse', decision_id: null, budget_minor: null, budget_month: null, set_by: null, set_by_en: null,
           set_by_ar: null, set_at: null, spent_minor: 0, on_order_minor: null, left_minor: null, ...over };
}

test('the areas are 0309\'s', () => {
  const m = /area in \(([^)]*)\)/.exec(migration);
  assert.deepEqual(m![1]!.split(',').map((a) => a.trim().replace(/'/g, '')), [...PURCHASE_BUDGET_AREAS]);
});

test('read with payment requests; set only with their approve', () => {
  assert.deepEqual(purchaseBudgetRights({ holds: true, sees: true, raises: true, approves: false }), { reads: true, sets: false });
  assert.deepEqual(purchaseBudgetRights({ holds: true, sees: true, raises: false, approves: true }), { reads: true, sets: true });
  assert.deepEqual(purchaseBudgetRights({ holds: true, sees: false, raises: false, approves: true }), { reads: false, sets: false });
});

test('a figure is riyals read by their digits; empty clears this month\'s own', () => {
  assert.deepEqual(purchaseBudgetInput('1500.29'), { ok: true, value: 150029 });
  assert.deepEqual(purchaseBudgetInput('0'), { ok: true, value: 0 });
  assert.deepEqual(purchaseBudgetInput('  '), { ok: true, value: null });
  assert.equal(purchaseBudgetInput('1.234').ok, false);
  assert.equal(purchaseBudgetInput('-5').ok, false);
});

test('the body names its month, area, figure and this month\'s own stamp, never an actor', () => {
  const body = purchaseBudgetBody({ decision_id: 'd' }, '2027-01-01', 'factory', null, 'e', '  ');
  assert.deepEqual(body, { decision_id: 'd', month: '2027-01-01', area: 'factory', amount_minor: null,
                           expected_decision_id: 'e', reason: null });
});

test('used is spent and on order against the figure, in whole percent; over below nothing left, near from 90%', () => {
  assert.equal(usedPercent(row({ budget_minor: 1000, spent_minor: 333, on_order_minor: 300 })), 63);
  assert.equal(usedPercent(row({})), null);
  assert.equal(budgetBand(row({})), 'none');
  assert.equal(budgetBand(row({ budget_minor: 1000, spent_minor: 500, left_minor: 500 })), 'within');
  assert.equal(budgetBand(row({ budget_minor: 1000, spent_minor: 850, on_order_minor: 50, left_minor: 100 })), 'near');
  assert.equal(budgetBand(row({ budget_minor: 1000, spent_minor: 1200, left_minor: -200 })), 'over');
  const t = purchaseBudgetTotals([row({ budget_minor: 9_000_000_000_000, spent_minor: 1 }),
                                  row({ area: 'factory', budget_minor: 9_000_000_000_000, on_order_minor: 2 })]);
  assert.deepEqual(t, { budget: 18_000_000_000_000n, spent: 1n, onOrder: 2n });
});

test('a lost decision is known by its own id in the month read', () => {
  assert.equal(purchaseBudgetHolds([row({ decision_id: 'x' })], 'x'), true);
  assert.equal(purchaseBudgetHolds([row({ decision_id: 'y' })], 'x'), false);
  assert.equal(purchaseBudgetHolds(null, 'x'), false);
});

test('the page has its own route, and holds no timer', () => {
  assert.deepEqual(parseRoute('#payment_requests/purchase-budgets'), { screen: 'purchase_budgets' });
  assert.equal(formatRoute({ screen: 'purchase_budgets' }), '#payment_requests/purchase-budgets');
  const screen = readFileSync(new URL('../src/screens/PurchaseBudgets.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /setInterval|setTimeout/);
});

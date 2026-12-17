// The profit plan (0331, ADR-0332): each income, cost and expense account's budget beside the books.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GlBudgetRow } from '../src/api.ts';
import { t, type Key } from '../src/i18n.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { monthsInput, monthText, planHolds, planToMonth } from '../src/profit-plan.ts';
import { formatRoute, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const SCREEN = readFileSync(new URL('apps/console/src/screens/ProfitPlan.tsx', root), 'utf8');
const MIGRATION = readFileSync(new URL('supabase/migrations/20261219503100_profit_plan.sql', root), 'utf8');
const nulls = () => Array.from({ length: 12 }, () => null as number | null);

function row(type: GlBudgetRow['account_type'], budget: (number | null)[], actual: number[]): GlBudgetRow {
  return { gl_account_id: `${type}-${budget[0]}`, code: '4110', account_type: type, statement_group: 'sales', name_en: 'A', name_ar: 'ح',
    active: true, decision_id: null, budget, actual };
}

test('twelve months are read by their digits, an empty month is no figure, and nothing unreadable is sent', () => {
  const typed = ['1,000', '', '22.5', '0', '', '', '', '', '', '', '', '٣'];
  assert.deepEqual(monthsInput(typed), { ok: false, bad: [0] }, 'a thousands comma is not guessed at');
  const ok = monthsInput(['1000', '', '22.5', '0', '', '', '', '', '', '', '', '٣']);
  assert.deepEqual(ok, { ok: true, months: [100000, null, 2250, 0, null, null, null, null, null, null, null, 300] });
  assert.deepEqual(monthsInput(['1.234', ...Array(11).fill('')]), { ok: false, bad: [0] }, 'a third decimal place is refused');
  assert.equal(monthText(2250), '22.50');
  assert.equal(monthText(100000), '1000');
  assert.equal(monthText(null), '');
});

test('the year to the month chosen is summed in BigInt, and a difference goes against the plan by the account\'s kind', () => {
  const budget = nulls();
  budget[0] = 1000; budget[1] = 1000; budget[5] = 9999;
  const actual = Array(12).fill(0);
  actual[0] = 800; actual[1] = 900;
  const p = planToMonth([row('income', budget, actual), row('expense', [500, 500, ...Array(10).fill(null)], [700, 0, ...Array(10).fill(0)])], 2);
  assert.deepEqual(p.lines.map((l) => [l.budget, l.actual, l.difference, l.against]), [[2000n, 1700n, -300n, true], [1000n, 700n, -300n, false]]);
  assert.deepEqual(p.profit, { budget: 1000n, actual: 1000n });
  assert.equal(planToMonth([row('income', budget, actual)], 12).lines[0]!.budget, 11999n, 'CONTROL: the whole year counts June');
});

test('a list read after a lost answer holds the setting only when an account\'s stamp is the decision sent', () => {
  assert.equal(planHolds([{ decision_id: 'a' }, { decision_id: null }], 'a'), true);
  assert.equal(planHolds([{ decision_id: 'b' }], 'a'), false);
});

test('the page is the books\' own entry, its words in both languages, its cap no looser than 0331\'s, and no timer', () => {
  assert.ok(NAVIGATION.some((g) => g.items.some((i) => i.id === 'profit_plan' && i.capability === 'finance.ledger')));
  assert.equal(formatRoute(parseRoute('#profit_plan')), '#profit_plan');
  assert.match(MIGRATION, /1000000000000000 >= all/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /expected_decision_id: row\.decision_id/, 'set against the stamp the list read');
  assert.equal([...SCREEN.matchAll(/disabled=\{open !== null\}/g)].length, 3,
    'the year and the place hold still while a form is open, so it is sent for the year and place it read');
  for (const k of ['nav_profit_plan', 'pp_hint', 'pp_budget', 'pp_actual', 'pp_difference', 'pp_profit', 'pp_bad_months', 'pp_company'] as Key[]) {
    assert.notEqual(t('en', k), t('ar', k), k);
  }
});

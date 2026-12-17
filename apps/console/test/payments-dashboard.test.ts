import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BudgetRow, type Fetch, type PaymentsDashboard } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { budgetsByPressure, dashboardFigures } from '../src/payments-dashboard.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261218002100_payments_dashboard.sql');
const SCREEN = read('apps/console/src/screens/PaymentsDashboard.tsx');

const D: PaymentsDashboard = {
  requests_waiting: 2, requests_waiting_minor: 30_000, changes_waiting: 0, budgets_waiting: 1, overdue: 1, overdue_minor: 20_000,
  due_week: 0, due_week_minor: 0, due_month: 3, due_month_minor: 90_000, paid_month: 4, paid_month_minor: 120_029,
  boxes_waiting: 0, top_ups_waiting: 1, top_ups_waiting_minor: 5_000, boxes_low: 2,
};

test('every figure 0221 answers is shown, in its order, and opens the page that lists it', () => {
  const figures = dashboardFigures(D);
  const block = MIGRATION.slice(MIGRATION.indexOf('returns table ('), MIGRATION.indexOf('language plpgsql'));
  const answered = [...block.matchAll(/(\w+) bigint/g)].map((m) => m[1]!).filter((c) => !c.endsWith('_minor'));
  assert.ok(answered.length >= 10, answered.join(','));
  assert.deepEqual(new Set(figures.map((f) => f.key.replace(/^pdash_/, ''))), new Set(answered), 'one line per count 0221 answers');
  assert.equal(figures[0]!.key, 'pdash_requests_waiting', 'what waits for the CFO first');
  assert.equal(figures.find((f) => f.key === 'pdash_paid_month')!.minor, 120_029);
  assert.equal(figures.find((f) => f.key === 'pdash_overdue')!.alert, true);
  assert.equal(figures.find((f) => f.key === 'pdash_due_week')!.alert, false);
  for (const f of figures) assert.match(f.href, /^#(payment_requests|petty_cash)(\/\w+)?$/, f.key);
});

test('petty cash figures 0221 answers null are left out, never shown as nought', () => {
  const keys = dashboardFigures({ ...D, boxes_waiting: null, top_ups_waiting: null, top_ups_waiting_minor: null, boxes_low: null })
    .map((f) => f.key);
  assert.equal(keys.some((k) => /boxes|top_ups/.test(k)), false);
  assert.match(MIGRATION, /case when v_petty then/, 'null where petty cash is not read');
});

test('budgets are listed over budget first, then by least left, in BigInt; a pair with no budget is not', () => {
  const row = (cc: string, approved: number | null, spent: number) =>
    ({ cost_centre_id: cc, expense_category_id: 'c', approved_minor: approved, spent_minor: spent } as unknown as BudgetRow);
  const sorted = budgetsByPressure([row('a', 1_000, 100), row('b', 1_000, 1_500), row('c', null, 50), row('d', 1_000, 900)]);
  assert.deepEqual(sorted.map((r) => r.cost_centre_id), ['b', 'd', 'a']);
});

test('the page reads Riyadh\'s day, holds no timer, names no actor, and every line is worded in both languages', async () => {
  assert.match(SCREEN, /useState\(\(\) => riyadhToday\(new Date\(\)\)\)/, 'today is Riyadh\'s, read once');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|actor_id|facility_id/);
  for (const lang of ['en', 'ar'] as const) {
    for (const f of dashboardFigures(D)) assert.ok((STRINGS[lang] as Record<string, string>)[f.key], `${lang}: ${f.key}`);
  }
  const r = { screen: 'payments_dashboard' } as const;
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(navIdOf(r), 'payment_requests');
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'payment_requests');
  assert.ok(entry?.subs?.some((s) => s.hash === '#payment_requests/dashboard'));
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url.replace('https://edge.test/functions/v1', ''));
    return new Response(JSON.stringify({ status: 'ok', dashboard: D }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const a = await api.paymentsDashboard('2026-12-17');
  assert.ok(a.ok);
  assert.deepEqual(sent, ['/payment-requests/dashboard?day=2026-12-17']);
});

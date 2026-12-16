import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type CatalogueRow, type Fetch, type QuickFillRow, type SuggestionRow } from '../src/api.ts';
import { isPositive, orderDayFor, planDay, planDayDefault, quickFillDrafts, SUGGESTION_DAYS, suggestionsShown } from '../src/ordering-help.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';

/**
 * Ordering help (0041, ADR-0051): quick fill, suggested purchase orders and the production plan
 * only suggest. The console asks with stated days, names no actor, and sends nothing on a fill.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216004100_ordering_help.sql');
const ORDERS = read('apps/console/src/screens/BranchOrders.tsx');
const PURCHASES = read('apps/console/src/screens/PurchaseOrders.tsx');
const PRODUCTION = read('apps/console/src/screens/Production.tsx');
const CUTOFFS = read('supabase/migrations/20261008000100_ordering_setup.sql');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';

function fake() {
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url.replace('https://edge.test/functions/v1', ''));
    return new Response(JSON.stringify({ status: 'ok', lines: [], suggestions: [], products: [], ingredients: [] }), { status: 200 });
  };
  return { sent, api: createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) }) };
}

test('each read asks with what it is given, its day stated, and names no actor', async () => {
  const f = fake();
  await f.api.branchOrderQuickFill(BRANCH, WAREHOUSE, 'weekday', '2026-12-17');
  await f.api.branchOrderQuickFill(BRANCH, WAREHOUSE, 'last', null);
  await f.api.purchaseSuggestions(WAREHOUSE, 28);
  const plan = await f.api.productionPlan(FACTORY, '2026-12-17');
  assert.deepEqual(f.sent, [
    `/branch-orders/quick-fill?facility_id=${BRANCH}&supplier_id=${WAREHOUSE}&basis=weekday&for_date=2026-12-17`,
    `/branch-orders/quick-fill?facility_id=${BRANCH}&supplier_id=${WAREHOUSE}&basis=last`,
    `/purchase-orders/suggestions?facility_id=${WAREHOUSE}&days=28`,
    `/production/plan?facility_id=${FACTORY}&day=2026-12-17`,
  ]);
  assert.deepEqual(plan, { ok: true, value: { products: [], ingredients: [] } });
  for (const u of f.sent) assert.doesNotMatch(u, /actor|person/);
});

test('the day an order is for follows 0024\'s rule: the supplier\'s day, the next one from its cut-off on', () => {
  assert.match(CUTOFFS, /\(p_at at time zone p_tz_name\)::time >= p_cutoff then 1 else 0/, 'the rule mirrored here');
  const at = (iso: string) => new Date(iso);
  assert.equal(orderDayFor(at('2026-12-16T07:59:59Z'), 'Asia/Riyadh', '11:00'), '2026-12-16', '10:59:59 in Riyadh, before 11:00');
  assert.equal(orderDayFor(at('2026-12-16T08:00:00Z'), 'Asia/Riyadh', '11:00:00'), '2026-12-17', '11:00 exactly is past it');
  assert.equal(orderDayFor(at('2026-12-16T22:30:00Z'), 'Asia/Riyadh', null), '2026-12-17', '01:30 in Riyadh is already the 17th, never UTC\'s');
  assert.equal(planDayDefault(at('2026-12-16T22:30:00Z')), '2026-12-18', 'the plan is for Riyadh\'s tomorrow');
  assert.equal(planDay('٢٠٢٦-١٢-١٧'), '2026-12-17');
  assert.equal(planDay('2026-02-30'), null);
});

test('a quick fill keeps only packs priced now, as the text 0041 answered, and counts the rest', () => {
  const row = (unit: string, quantity: string): QuickFillRow => ({
    item_unit_id: unit, item_id: 'i', code: 'C', name_en: 'n', name_ar: 'ن', unit_key: 'carton', factor: '10', quantity, orders_read: 4,
  });
  const pack = (unit: string, price: number | null): CatalogueRow => ({
    item_id: 'i', code: 'C', item_kind: 'raw', base_unit_key: 'kg', name_en: 'n', name_ar: 'ن', item_unit_id: unit, unit_key: 'carton',
    factor: '10', price_minor: price, par: null,
  });
  const { lines, dropped } = quickFillDrafts([row('a', '2.375'), row('b', '1'), row('c', '3')], [pack('a', 100), pack('b', null)]);
  assert.deepEqual(lines, [{ itemUnitId: 'a', quantity: '2.375' }]);
  assert.equal(dropped, 2, 'a pack with no price, and one no longer supplied');
  assert.match(ORDERS, /window\.confirm\(t\(lang, 'qf_replace_confirm'\)\)/, 'typed lines are replaced only when the person says so');
  assert.doesNotMatch(ORDERS.slice(ORDERS.indexOf('function QuickFill'), ORDERS.indexOf('export function BranchOrderNew')), /placeBranchOrder/,
    'a fill places nothing');
  // Codex review of #131: an answer arriving after the person typed lines or changed supplier
  // overwrote them. The form is held from the request to its answer.
  assert.match(ORDERS, /<fieldset className="plain" disabled=\{locked \|\| locating \|\| filling\}>/, 'the order form is held while a fill is out');
  const fill = ORDERS.slice(ORDERS.indexOf('async function fill'), ORDERS.indexOf('return (', ORDERS.indexOf('async function fill')));
  assert.ok(fill.indexOf('onPending(true)') < fill.indexOf('branchOrderQuickFill') && fill.indexOf('branchOrderQuickFill') < fill.indexOf('onPending(false)'),
    'held before the request, freed only once it is answered');
  assert.match(ORDERS, /onPending=\{setFilling\}/);
});

test('suggestions: something to buy is decimal text above nothing; the days offered are 0041\'s range', () => {
  for (const [v, want] of [['0', false], ['0.000', false], ['0.5', true], ['310', true], ['-1', false], ['', false]] as const) {
    assert.equal(isPositive(v), want, v);
  }
  const s = (suggested: string) => ({ suggested } as SuggestionRow);
  assert.deepEqual(suggestionsShown([s('0'), s('4.2')], true).map((r) => r.suggested), ['4.2']);
  assert.equal(suggestionsShown([s('0'), s('4.2')], false).length, 2);
  assert.match(MIGRATION, /p_days not between 7 and 91/);
  for (const d of SUGGESTION_DAYS) assert.ok(d >= 7 && d <= 91, String(d));
  assert.match(PURCHASES, /api\.purchaseSuggestions\(facilityId, days\)/);
});

test('the plan has its own page under production, asked on the person\'s doing', () => {
  const route = parseRoute('#production/plan');
  assert.deepEqual(route, { screen: 'production_plan' });
  assert.equal(formatRoute(route), '#production/plan');
  assert.equal(navIdOf(route), 'production');
  assert.notEqual(parseRoute('#production/plan/x').screen, 'production_plan');
  for (const src of [ORDERS, PURCHASES, PRODUCTION]) assert.doesNotMatch(src, /setInterval/);
});

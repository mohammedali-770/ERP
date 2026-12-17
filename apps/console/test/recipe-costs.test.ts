import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type RecipeCostRow, type UsageCostRow } from '../src/api.ts';
import { costingViews, foodCostBand, uncostedRecipes, usageTotals } from '../src/costing.ts';
import { t } from '../src/i18n.ts';

/**
 * Recipe costs, food cost and usage in money (0130, ADR-0042's step 1b addendum): offered only at
 * a factory, asked at the factory named, never naming an actor; food cost bands compared as
 * tenths in BigInt; usage totalled in BigInt halalas, an uncosted ingredient counted apart.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const SCREEN = read('apps/console/src/screens/Costing.tsx');
const FACTORY = '01936f00-0000-7000-8000-000000000404';

const recipe = (over: Partial<RecipeCostRow>): RecipeCostRow => ({
  item_id: 'strips', code: 'SF-CHK-STRIPS', name_en: 'Strips', name_ar: 'شرائح', item_kind: 'semi_finished',
  base_unit_key: 'piece', recipe_id: 'r', yield_unit_key: 'tray', yield_quantity: '1', yield_base: '40',
  line_count: 2, lines_without_cost: 0, batch_cost_minor: 9250, unit_cost: '231.25', price_unit_id: 'tray',
  price_unit_key: 'tray', price_factor: '40', price_minor: 12000, pack_cost_minor: 9250, food_cost_percent: '77.1', ...over,
});

const usage = (over: Partial<UsageCostRow>): UsageCostRow => ({
  item_id: 'chicken', code: 'RM-CHK-BREAST', name_en: 'Chicken', name_ar: 'دجاج', base_unit_key: 'kg', batch_count: 2,
  expected: '9', used: '9.5', difference: '0.5', unit_cost: '2000', expected_value_minor: 18000, used_value_minor: 19000,
  difference_value_minor: 1000, ...over,
});

test('recipe costs and usage are asked at the factory named, usage for two stated days, naming no actor', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url);
    return new Response(JSON.stringify({ status: 'ok', recipes: [], usage: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  assert.ok((await api.recipeCosts(FACTORY)).ok);
  assert.ok((await api.productionUsageCost(FACTORY, '2026-12-01', '2027-01-01')).ok);
  assert.deepEqual(sent, [
    `https://edge.test/functions/v1/costing/recipes?facility_id=${FACTORY}`,
    `https://edge.test/functions/v1/costing/usage?facility_id=${FACTORY}&from=2026-12-01&to=2027-01-01`,
  ]);
  assert.doesNotMatch(sent.join(' '), /actor/);
});

test('the two views are a factory\'s alone, as 0130 reads them nowhere else', () => {
  assert.deepEqual(costingViews('factory'), ['now', 'day', 'losses', 'recipes', 'usage']);
  for (const type of ['warehouse', null]) assert.deepEqual(costingViews(type), ['now', 'day', 'losses']);
  assert.match(SCREEN, /view === 'recipes' && facilityId !== null/);
  assert.match(SCREEN, /view === 'usage' && facilityId !== null/);
});

test('food cost bands are the warehouse\'s: up to 30% healthy, up to 40% worth a look, past it high', () => {
  assert.equal(foodCostBand('0'), 'ok');
  assert.equal(foodCostBand('30.0'), 'ok');
  assert.equal(foodCostBand('30.1'), 'watch');
  assert.equal(foodCostBand('40'), 'watch');
  assert.equal(foodCostBand('40.1'), 'high');
  assert.equal(foodCostBand('77.1'), 'high');
  assert.equal(foodCostBand('1e2'), null, 'anything but 0130\'s decimal text is not banded');
});

test('an uncosted recipe is counted once however many packs it is priced in', () => {
  assert.equal(uncostedRecipes([recipe({}), recipe({ batch_cost_minor: null, price_unit_id: 'a' }),
    recipe({ batch_cost_minor: null, price_unit_id: 'b' })]), 1);
});

test('usage totals in BigInt halalas past 2^53, and an ingredient with no cost is counted, never as nothing', () => {
  const big = Number.MAX_SAFE_INTEGER;
  const totals = usageTotals([usage({ difference_value_minor: big }), usage({ difference_value_minor: big }),
    usage({ difference_value_minor: -250 }), usage({ difference_value_minor: null })]);
  assert.equal(totals.difference, 2n * BigInt(big) - 250n);
  assert.equal(totals.uncosted, 1);
});

test('every new word is in both languages, and the screens ask on the person\'s doing, never on a timer', () => {
  for (const key of ['costing_view_recipes', 'costing_view_usage', 'recipe_costs_hint', 'recipe_costs_uncosted',
    'recipe_costs_empty', 'recipe_batch', 'recipe_batch_cost', 'recipe_lines_uncosted', 'recipe_price_pack',
    'recipe_no_price', 'recipe_pack_cost', 'food_cost', 'food_cost_ok', 'food_cost_watch', 'food_cost_high',
    'usage_cost_hint', 'usage_cost_uncosted', 'usage_cost_empty', 'usage_batches', 'usage_expected', 'usage_used',
    'usage_difference', 'usage_difference_value', 'usage_total'] as const) {
    assert.notEqual(t('en', key), t('ar', key), key);
  }
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /api\.recipeCosts\(facilityId\)/);
  assert.match(SCREEN, /api\.productionUsageCost\(facilityId, p\.from, p\.to\)/);
});

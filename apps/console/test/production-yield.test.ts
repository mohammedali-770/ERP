import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ProductionBatchRow, type YieldRow } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import { batchesShown, signedPercent, toleranceOf, yieldByBatch, yieldCell } from '../src/production-yield.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const FACTORY = '01936f00-0000-7000-8000-000000000404';

function y(batch: string, over: Partial<YieldRow> = {}): YieldRow {
  return {
    batch_id: batch, business_date: '2026-12-16', produced_at: '2026-12-16T06:00:00Z', state: 'recorded',
    item_id: 'i', code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج', base_unit_key: 'piece',
    base_quantity: '40', line_count: 2, lines_off: 0, unplanned_lines: 0, worst_line_no: 1, worst_item_code: 'RM-CHK-BREAST',
    worst_percent: '0.0', tolerance_percent: '5', flagged: false, ...over,
  };
}
function b(batch: string): ProductionBatchRow {
  return {
    batch_id: batch, business_date: '2026-12-16', produced_at: '2026-12-16T06:00:00Z', state: 'recorded', item_id: 'i',
    code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج', base_unit_key: 'piece', item_unit_id: 'u',
    unit_key: 'tray', quantity: '1', base_quantity: '40', recipe_id: 'r', line_count: 2, recorded_by: 'p', as_of_decision_id: 'd',
  } as ProductionBatchRow;
}

test('a percentage is shown signed, as the text 0035 answered, never re-rounded', () => {
  assert.equal(signedPercent('6.7'), '+6.7%');
  assert.equal(signedPercent('-10.0'), '-10.0%');
  assert.equal(signedPercent('0.0'), '0.0%');
  assert.equal(signedPercent('123456.7'), '+123456.7%');
});

test('the column says the worst line, its percentage or that the recipe does not name it, and the flag as told', () => {
  assert.deepEqual(yieldCell(undefined), { kind: 'none' });
  assert.deepEqual(yieldCell(y('a', { worst_item_code: null, worst_percent: null, worst_line_no: null })), { kind: 'none' });
  assert.deepEqual(yieldCell(y('a', { worst_percent: '6.7', flagged: true })),
    { kind: 'percent', code: 'RM-CHK-BREAST', percent: '+6.7%', flagged: true });
  assert.deepEqual(yieldCell(y('a', { worst_item_code: 'PK-MEAL-BOX-M', worst_percent: null, flagged: true })),
    { kind: 'unplanned', code: 'PK-MEAL-BOX-M', flagged: true });
  // A reversed batch past the tolerance is not flagged: the database said so, and the console does not overrule it.
  assert.equal((yieldCell(y('a', { state: 'reversed', worst_percent: '9.0', flagged: false })) as { flagged: boolean }).flagged, false);
});

test('flagged only shows the batches the database flagged, and every batch otherwise', () => {
  const batches = [b('a'), b('b'), b('c')];
  const yields = yieldByBatch([y('a'), y('b', { flagged: true }), y('c')]);
  assert.deepEqual(batchesShown(batches, yields, true).map((x) => x.batch_id), ['b']);
  assert.deepEqual(batchesShown(batches, yields, false).map((x) => x.batch_id), ['a', 'b', 'c']);
  assert.deepEqual(batchesShown(batches, null, true).map((x) => x.batch_id), ['a', 'b', 'c'], 'without a check, nothing is hidden');
});

test('the tolerance shown is the one the database stated', () => {
  assert.equal(toleranceOf([y('a', { tolerance_percent: '5' })]), '5');
  assert.equal(toleranceOf([]), null);
  const MIGRATION = read('supabase/migrations/20261216002100_production_yield.sql');
  assert.match(MIGRATION, /as \$\$ select 5::numeric \$\$/, '0035 holds 5%');
});

test('nothing in the console works out a deviation or a flag', () => {
  const LOGIC = read('apps/console/src/production-yield.ts');
  assert.doesNotMatch(LOGIC, /Number\(|parseFloat|Math\.|\s\/\s|\*\s*100/);
  const SCREEN = read('apps/console/src/screens/Production.tsx');
  const list = SCREEN.slice(SCREEN.indexOf('export function BatchesList'), SCREEN.indexOf('const BATCH_IDS'));
  assert.doesNotMatch(list, /expected_base_quantity|variance|> 5|5%/);
});

test('the check is read through GET /production/yield, with the period and factory and nothing else', async () => {
  const calls: string[] = [];
  const fetch: Fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ status: 'ok', batches: [y('a')] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const answer = await api.productionYield({ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' });
  assert.ok(answer.ok);
  assert.equal(calls[0], `https://edge.test/functions/v1/production/yield?facility_id=${FACTORY}&from=2026-12-01&to=2027-01-01`);
});

test('the list reads batches and their check together, and a failed check leaves the batches shown', () => {
  const SCREEN = read('apps/console/src/screens/Production.tsx');
  const list = SCREEN.slice(SCREEN.indexOf('export function BatchesList'), SCREEN.indexOf('const BATCH_IDS'));
  assert.match(list, /Promise\.all\(\[api\.productionBatches\(q\), api\.productionYield\(q\)\]\)/);
  assert.match(list, /setYields\(checked\.ok \? checked\.value : null\)/);
});

test('every yield check string is in both languages', () => {
  for (const key of ['pr_check', 'pr_check_hint', 'pr_check_flagged_only', 'pr_check_none_flagged', 'pr_check_unplanned', 'pr_check_flag']) {
    assert.ok((STRINGS.en as Record<string, string>)[key]?.length, key);
    assert.ok((STRINGS.ar as Record<string, string>)[key]?.length, key);
  }
});

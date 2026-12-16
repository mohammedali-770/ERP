import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ItemUnit, type ValuationRow } from '../src/api.ts';
import {
  bigMinorText, COST_BASES, costInput, formatUnitCost, costPacks, costStamp, MAX_COST_MINOR, setCostBody, totalValue, unitCostRiyals,
  valuationRows,
} from '../src/costing.ts';
import { asKey, t } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216001600_costing.sql');
const SCREEN = read('apps/console/src/screens/Costing.tsx');
const APP = read('apps/console/src/App.tsx');

const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ITEM = '01936f00-0000-7000-8000-000000004111';
const BAG = '01936f00-0000-7000-8000-000000004226';
const SET = '01936f00-0000-7000-8000-0000000e3402';
const D = '01936f00-0000-7000-8000-0000000b1601';

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', values: [], entries: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

const row = (over: Partial<ValuationRow>): ValuationRow => ({
  facility_id: WAREHOUSE, facility_code: 'WH-001', item_id: ITEM, code: 'RM-RICE', item_kind: 'raw', base_unit_key: 'kg',
  name_en: 'Rice', name_ar: 'أرز', item_status: 'active', on_hand: '100', value_minor: 80000, unit_cost: '800.000000',
  has_cost: true, cost_decision_id: SET, as_of_cost_entry_id: '7', updated_at: '2026-12-16T08:00:00Z', ...over,
});

// --- the client ----------------------------------------------------------------

test('CONTROL: no costing call names an actor; a set states its stamp, null included, and a price as whole halalas', async () => {
  const f = fake();
  const a = api(f);
  await a.setStockCost(setCostBody({ decision_id: D }, {
    facilityId: WAREHOUSE, itemUnitId: BAG, priceMinor: 4000, expectedDecisionId: SET, reason: ' Supplier invoice. ',
  }));
  await a.setStockCost(setCostBody({ decision_id: D }, {
    facilityId: WAREHOUSE, itemUnitId: BAG, priceMinor: 4000, expectedDecisionId: null, reason: 'First.',
  }));
  await a.stockValuation(WAREHOUSE);
  await a.stockValuation(null);
  await a.stockCostHistory(WAREHOUSE, ITEM, '42', 50);
  for (const s of f.sent) {
    assert.doesNotMatch(s.url, /actor|person/);
    for (const k of keys(s.body)) assert.doesNotMatch(k, /actor|person/, `${s.url}: ${k}`);
  }
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /costing/costs',
    'POST /costing/costs',
    `GET /costing?facility_id=${WAREHOUSE}`,
    'GET /costing',
    `GET /costing/items/${ITEM}?facility_id=${WAREHOUSE}&before=42&limit=50`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, facility_id: WAREHOUSE, item_unit_id: BAG, price_minor: 4000, expected_decision_id: SET, reason: 'Supplier invoice.',
  });
  const first = f.sent[1]!.body as Record<string, unknown>;
  assert.ok(Object.hasOwn(first, 'expected_decision_id') && first['expected_decision_id'] === null,
    'a first cost states null, never leaves it out (the edge refuses a set without it)');
  assert.equal(typeof first['price_minor'], 'number');
});

// --- money ---------------------------------------------------------------------

test('a cost per pack is typed in riyals and sent as whole halalas, without a float, within 0033\'s cap', () => {
  assert.deepEqual(costInput('40'), { ok: true, value: 4000 });
  assert.deepEqual(costInput('0.29'), { ok: true, value: 29 }, '0.29 riyals is 29 halalas, not 28');
  assert.deepEqual(costInput('١٢٫٥'), { ok: true, value: 1250 });
  assert.deepEqual(costInput('0'), { ok: true, value: 0 }, 'a cost of nothing is a cost (0033 allows it)');
  for (const bad of ['', '-1', '1.234', '1,5', 'abc', '1e3']) assert.equal(costInput(bad).ok, false, bad);
  assert.deepEqual(costInput('1000000000'), { ok: true, value: MAX_COST_MINOR });
  assert.equal(costInput('1000000000.01').ok, false, 'past the cap is refused before sending');
  assert.match(MIGRATION, new RegExp(`price_minor between 0 and ${MAX_COST_MINOR}`), 'the cap is 0033\'s');
});

test('a cost per base unit is shown in riyals from its decimal text, rounded half up in BigInt', () => {
  assert.equal(unitCostRiyals('800.000000'), '8.00');
  assert.equal(unitCostRiyals('816.666667'), '8.1667');
  assert.equal(unitCostRiyals('2955.156951'), '29.5516');
  assert.equal(unitCostRiyals('0.005000'), '0.0001', 'half a ten-thousandth rounds up');
  assert.equal(unitCostRiyals('0.004999'), '0.00');
  assert.equal(unitCostRiyals('243.396226'), '2.434');
  assert.equal(unitCostRiyals('99999999999.999999'), '1000000000.00', 'beyond a float\'s exact range');
  assert.equal(unitCostRiyals('12'), '0.12');
  assert.equal(unitCostRiyals('not a number'), null);
  assert.equal(formatUnitCost('en', '8.1667', 'kg'), 'SAR 8.1667 / kg');
  assert.equal(formatUnitCost('ar', '8.00', 'كيلوغرام'), '8.00 ر.س / كيلوغرام');
});

test('a total is BigInt, and written from BigInt', () => {
  const big = Number.MAX_SAFE_INTEGER;
  assert.equal(totalValue([{ value_minor: big }, { value_minor: big }]), 2n * BigInt(big),
    'two safe values sum past the float range exactly');
  assert.equal(bigMinorText(123456789n), '1,234,567.89');
  assert.equal(bigMinorText(5n), '0.05');
  assert.equal(bigMinorText(-1050n), '-10.50');
});

// --- the list and the stamp -----------------------------------------------------

test('C3: "No cost only" lists the rows with no cost, and the stamp is the valuation\'s last cost set, never a history\'s', () => {
  const rows = [row({}), row({ item_id: 'b', has_cost: false, unit_cost: null, cost_decision_id: null, value_minor: 0 })];
  assert.deepEqual(valuationRows(rows, true).map((r) => r.item_id), ['b']);
  assert.equal(valuationRows(rows, false).length, 2);
  assert.equal(costStamp(rows, WAREHOUSE, ITEM), SET);
  assert.equal(costStamp(rows, WAREHOUSE, 'b'), null, 'never set here: null');
  assert.equal(costStamp(rows, FACTORY, ITEM), null, 'another facility\'s cost is not this one\'s stamp');
  assert.equal(costStamp([], WAREHOUSE, ITEM), null, 'never held here: null');
  const units: ItemUnit[] = [
    { item_unit_id: 'kg', unit_key: 'kg', factor: 1, status: 'active', as_of_decision_id: 'x' },
    { item_unit_id: 'old', unit_key: 'sack', factor: 50, status: 'retired', as_of_decision_id: 'x' },
  ];
  assert.deepEqual(costPacks(units).map((u) => u.item_unit_id), ['kg'], 'a retired pack takes no cost (0033)');
});

// --- the screens ----------------------------------------------------------------

test('the screen reads the stamp from the valuation, sends only the body built at Save, and does no float arithmetic on money', () => {
  assert.match(SCREEN, /setStamp\(costStamp\(v\.value, facilityId, itemId\)\);/);
  assert.match(SCREEN, /expectedDecisionId: stamp/);
  assert.doesNotMatch(SCREEN, /parseFloat|Number\(|\* 100|\/ 100/, 'no money passes through a float on the screen');
  assert.doesNotMatch(SCREEN, /ctx\.facilityId/, 'the place is the reportPlace, never the raw facility');
  // A cost card and a set only at a warehouse or factory; organisation-wide, the list links nothing.
  assert.match(SCREEN, /org \? <bdi dir="ltr">\{r\.code\}<\/bdi> : <a href=\{`#costing\/items\/\$\{r\.item_id\}`\}/);
  assert.match(SCREEN, /if \(place\.kind !== 'supplier'\) \{/);
});

test('the entry is 0033\'s right with read on items, and a cost is offered only at a warehouse or factory', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'costing');
  assert.deepEqual(entry && { capability: entry.capability, action: entry.action, alsoReads: entry.alsoReads },
    { capability: 'inventory.costing', action: 'read', alsoReads: ['inventory.items'] });
  assert.match(MIGRATION, /'inventory\.costing'/);
  assert.match(APP, /costingWritable: itemIsVisible\(COSTING, viewer\)\s+&& stockWritable\(workingFacility\(data\.facilities, facilityId\), viewer, \(v\) => itemIsWritable\(COSTING, v\)\),/);
  for (const r of [{ screen: 'costing' }, { screen: 'costing_item', itemId: ITEM }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'costing');
  }
  assert.deepEqual(parseRoute('#costing/items/not-an-id'), { screen: 'unknown', id: 'costing/items/not-an-id' });
});

test('every basis 0033 records and every costing refusal is worded in both languages', () => {
  const check = MIGRATION.match(/basis in \(([^)]*)\)/)![1]!.split(',').map((s) => s.trim().replace(/'/g, ''));
  assert.deepEqual([...check].sort(), [...COST_BASES].sort(), 'the bases are 0033\'s');
  for (const b of COST_BASES) assert.notEqual(asKey(`basis_${b}`), null, b);
  for (const m of ['in', 'out', 'cost_set']) assert.notEqual(asKey(`movement_${m}`), null, m);
  for (const c of ['stock_cost_stale', 'stock_cost_decision_price_is_minor_units', 'stock_cost_decision_reason_is_stated']) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 409, status: 'stale', message: 'x', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, t(lang, 'refusal_stale'), `${c} has its own words in ${lang}`);
    }
  }
});

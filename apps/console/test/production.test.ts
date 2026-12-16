import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ViewerFacility } from '../src/api.ts';
import { asKey } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible } from '../src/navigation.ts';
import {
  batchHoldsDecision, batchLines, divideExact, expectedInPack, holdsVersion, holdsWithdrawal, INPUT_KINDS, MAX_PRODUCTION_LINES,
  NO_PRODUCTION_RIGHTS, OUTPUT_KINDS, productionPlace, productionQuantity, productionRights, recipeLines, recordBatchBody,
  reverseBatchBody, setRecipeBody, versionState, withdrawable, withdrawRecipeBody, type DraftProductionLine,
} from '../src/production.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261215000300_recipes_and_production.sql');
const EDGE = read('supabase/functions/_shared/production.ts');
const SCREEN = read('apps/console/src/screens/Production.tsx');
const LOGIC = read('apps/console/src/production.ts');
const APP = read('apps/console/src/App.tsx');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const STRIPS = '01936f00-0000-7000-8000-000000004102';
const TRAY = '01936f00-0000-7000-8000-000000004207';
const KG = '01936f00-0000-7000-8000-000000004201';
const OIL = '01936f00-0000-7000-8000-000000004223';
const CHICKEN = '01936f00-0000-7000-8000-000000004101';
const OIL_ITEM = '01936f00-0000-7000-8000-000000004120';
const RECIPE = '01936f00-0000-7000-8000-000000006602';
const BATCH = '01936f00-0000-7000-8000-000000006701';
const D = '01936f00-0000-7000-8000-0000000c0001';

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', recipes: [], versions: [], requirements: [], batches: [], batch: {} }),
      { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

// --- the client ----------------------------------------------------------------

test('CONTROL: no production call names an actor, a kind, a state or what the recipe expected; what is withdrawn or reversed is the path', async () => {
  const f = fake();
  const a = api(f);
  const lines = [{ item_unit_id: KG, quantity: '4.5' }, { item_unit_id: OIL, quantity: '0' }];
  await a.setRecipe(setRecipeBody({ decision_id: D, recipe_id: RECIPE }, {
    facilityId: null, yieldUnitId: TRAY, yieldQuantity: '1', lines, effectiveFrom: null, reason: ' New oil. ',
  }));
  await a.withdrawRecipe(RECIPE, withdrawRecipeBody({ decision_id: D }, { facilityId: FACTORY, reason: 'Not yet.' }));
  await a.recordProductionBatch(recordBatchBody({ decision_id: D, batch_id: BATCH }, {
    facilityId: FACTORY, itemUnitId: TRAY, quantity: '10', lines, producedAt: '2026-12-16T08:00:00+03:00', note: '  ', overrideReason: '',
  }));
  await a.reverseProductionBatch(BATCH, reverseBatchBody({ decision_id: D }, { facilityId: FACTORY, note: ' Wrong tray. ', overrideReason: ' ' }));
  for (const s of f.sent) {
    const k = keys(s.body);
    for (const banned of ['actor_id', 'person_id', 'actor', 'kind', 'state', 'expected_base', 'expected_base_quantity', 'recipe_id_expected', 'price_minor']) {
      assert.ok(!k.includes(banned), `${s.url} carries ${banned}`);
    }
    assert.equal(s.method, 'POST');
  }
  assert.deepEqual(f.sent.map((s) => s.url.replace('https://edge.test/functions/v1', '')), [
    '/production/recipes', `/production/recipes/${RECIPE}/withdraw`, '/production/batches', `/production/batches/${BATCH}/reverse`,
  ]);
  const [set, withdraw, record, reverse] = f.sent.map((s) => s.body as Record<string, unknown>);
  assert.deepEqual(set, {
    decision_id: D, facility_id: null, recipe_id: RECIPE, yield_unit_id: TRAY, yield_quantity: '1', lines, effective_from: null, reason: 'New oil.',
  }, 'organisation-wide is null, stated; a line is its pack and its quantity as text');
  assert.deepEqual(withdraw, { decision_id: D, facility_id: FACTORY, reason: 'Not yet.' }, 'the version is named only in the path');
  assert.deepEqual(record, {
    decision_id: D, facility_id: FACTORY, batch_id: BATCH, item_unit_id: TRAY, quantity: '10', lines,
    produced_at: '2026-12-16T08:00:00+03:00', note: null, override_reason: null,
  }, 'a batch names its factory; a blank note and override are null');
  assert.deepEqual(reverse, { decision_id: D, facility_id: FACTORY, note: 'Wrong tray.', override_reason: null }, 'the batch is named only in the path');
  // Every quantity the console sends is text, never a number.
  for (const s of f.sent) {
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (typeof v === 'object' && v !== null) {
        for (const [k, x] of Object.entries(v)) {
          if (/quantity/.test(k)) assert.equal(typeof x, 'string', `${s.url}: ${k}`);
          walk(x);
        }
      }
    };
    walk(s.body);
  }
});

test('the reads ask where the person works, a period as two calendar days and a moment with its offset', async () => {
  const f = fake();
  const a = api(f);
  await a.recipes(null);
  await a.recipes(FACTORY);
  await a.itemRecipes(FACTORY, STRIPS);
  await a.productionRequirements({ facilityId: FACTORY, itemUnitId: TRAY, quantity: '10', at: '2026-12-16T08:00:00+03:00' });
  await a.productionBatches({ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' });
  await a.getProductionBatch(FACTORY, BATCH);
  const urls = f.sent.map((s) => s.url.replace('https://edge.test/functions/v1', ''));
  assert.deepEqual(urls, [
    '/production/recipes',
    `/production/recipes?facility_id=${FACTORY}`,
    `/production/recipes/${STRIPS}?facility_id=${FACTORY}`,
    `/production/requirements?facility_id=${FACTORY}&item_unit_id=${TRAY}&quantity=10&at=2026-12-16T08%3A00%3A00%2B03%3A00`,
    `/production/batches?facility_id=${FACTORY}&from=2026-12-01&to=2027-01-01`,
    `/production/batches/${BATCH}?facility_id=${FACTORY}`,
  ]);
  for (const s of f.sent) assert.equal(s.method, 'GET');
  // The edge's own paths, read from its source: the console asks nothing it does not serve.
  for (const p of ["path[0] === 'recipes'", "path[0] === 'requirements'", "path[0] === 'batches'", "path[2] === 'withdraw'", "path[2] === 'reverse'"]) {
    assert.ok(EDGE.includes(p), p);
  }
});

// --- who and where -----------------------------------------------------------------

const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'production')!;

function viewerWith(perms: string[], state = 'pilot', preview = false) {
  const v = toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: false, facilities: [],
    permissions: perms, states: { 'factory.production': state, 'inventory.items': 'enabled', 'inventory.stock': 'enabled' },
    brands: [], units: [],
  } as never);
  return { ...v, preview };
}

const fac = (id: string, type: string): ViewerFacility => ({ facility_id: id, code: 'X', facility_type: type, name_en: 'x', name_ar: 'س', brand_id: 'b' });
const AT_FACTORY = productionPlace(FACTORY, fac(FACTORY, 'factory'));
const ORG = productionPlace(null, undefined);
const MANAGER = ['factory.production:read', 'factory.production:write', 'inventory.items:read', 'inventory.stock:read', 'inventory.stock:write'];

test('CONTROL: recipes are read at a factory or organisation-wide, batches only at a factory; a warehouse, a branch or an office is no place', () => {
  assert.equal(ENTRY.capability, 'factory.production');
  assert.deepEqual(ENTRY.alsoReads, ['inventory.items'], 'every 0028 read asks read on items too');
  assert.match(MIGRATION, /perform erp\.assert_permitted\(p_actor_id, 'factory\.production', 'read', f\.facility_id\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.items', 'read', f\.facility_id\);/);
  assert.match(MIGRATION, /if f\.facility_type <> 'factory' then\s+raise exception 'recipes are set and read at a factory, or for the organisation'/);
  assert.equal(ORG.kind, 'org');
  assert.equal(AT_FACTORY.kind, 'factory');
  for (const type of ['warehouse', 'branch', 'office']) {
    assert.equal(productionPlace(WAREHOUSE, fac(WAREHOUSE, type)).kind, 'none', type);
    assert.deepEqual(productionRights(productionPlace(WAREHOUSE, fac(WAREHOUSE, type)), viewerWith(MANAGER), ENTRY, itemIsVisible), NO_PRODUCTION_RIGHTS, type);
  }
  assert.equal(productionPlace(FACTORY, undefined).kind, 'none', 'never organisation-wide for an unknown facility');
  // The factory manager (0035's seed): everything at the factory; recipes alone organisation-wide.
  assert.deepEqual(productionRights(AT_FACTORY, viewerWith(MANAGER), ENTRY, itemIsVisible),
    { seesRecipes: true, setsRecipes: true, seesBatches: true, recordsBatches: true });
  assert.deepEqual(productionRights(ORG, viewerWith(MANAGER), ENTRY, itemIsVisible),
    { seesRecipes: true, setsRecipes: true, seesBatches: false, recordsBatches: false }, 'a batch names its factory');
  // Without read on items, nothing: 0028 asks both.
  assert.deepEqual(productionRights(AT_FACTORY, viewerWith(MANAGER.filter((p) => p !== 'inventory.items:read')), ENTRY, itemIsVisible), NO_PRODUCTION_RIGHTS);
  // A batch is a stock movement: without write on stock, recipes yes, batches read only.
  assert.deepEqual(productionRights(AT_FACTORY, viewerWith(MANAGER.filter((p) => p !== 'inventory.stock:write')), ENTRY, itemIsVisible),
    { seesRecipes: true, setsRecipes: true, seesBatches: true, recordsBatches: false });
  assert.match(MIGRATION, /perform erp\.assert_permitted\(p_actor_id, 'factory\.production', 'write', p_facility_id\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.stock', 'write', p_facility_id\);/);
  // The warehouse manager reads (0035's seed): no write anywhere.
  assert.deepEqual(productionRights(AT_FACTORY, viewerWith(['factory.production:read', 'inventory.items:read', 'inventory.stock:read']), ENTRY, itemIsVisible),
    { seesRecipes: true, setsRecipes: false, seesBatches: true, recordsBatches: false });
  // Read-only and withdrawn read, and admit nothing new; nor does a preview.
  for (const state of ['read_only', 'withdrawn']) {
    assert.deepEqual(productionRights(AT_FACTORY, viewerWith(MANAGER, state), ENTRY, itemIsVisible),
      { seesRecipes: true, setsRecipes: false, seesBatches: true, recordsBatches: false }, state);
  }
  assert.deepEqual(productionRights(AT_FACTORY, viewerWith(MANAGER, 'pilot', true), ENTRY, itemIsVisible),
    { seesRecipes: true, setsRecipes: false, seesBatches: true, recordsBatches: false });
  assert.match(APP, /productionPlace: producesAt,\s+production: productionRights\(producesAt, viewer, PRODUCTION, itemIsVisible\),/);
});

test('the routes round-trip, belong to the production entry, and never name a facility', () => {
  const routes: Route[] = [
    { screen: 'production' }, { screen: 'production_recipe', itemId: STRIPS }, { screen: 'production_batches' },
    { screen: 'production_batch_new' }, { screen: 'production_batch', batchId: BATCH },
  ];
  for (const r of routes) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'production');
    assert.ok(!formatRoute(r).includes(FACTORY));
  }
  assert.deepEqual(parseRoute(`#production/recipes/${STRIPS.toUpperCase()}`), { screen: 'production_recipe', itemId: STRIPS });
  assert.equal(parseRoute('#production/recipes').screen, 'unknown');
  assert.equal(parseRoute('#production/batches/B-1').screen, 'unknown');
  assert.equal(parseRoute(`#production/batches/${BATCH}/x`).screen, 'unknown');
});

// --- quantities and lines --------------------------------------------------------

test('a quantity is 0028\'s rule, read from the migration, typed in either digits, and never a float', () => {
  const rule = /\(p_value #>> '\{\}'\) !~ '([^']+)'/.exec(MIGRATION)![1]!;
  assert.equal(rule, '^[0-9]{1,12}(\\.[0-9]{1,6})?$', '0028 reads twelve digits and six places');
  const pattern = new RegExp(rule);
  for (const v of ['1', '4.5', '123456789012', '1.123456', '1234567890123', '1.1234567', '1.', '.5', '1,5', '-1', '1e3', ' 1']) {
    // The console trims what was typed; past that, it takes exactly what 0028 takes.
    assert.equal(productionQuantity(v, true).ok, pattern.test(v.trim()), v);
  }
  assert.deepEqual(productionQuantity('4.5', false), { ok: true, value: '4.5' });
  assert.deepEqual(productionQuantity('٤٫٥', false), { ok: true, value: '4.5' });
  assert.deepEqual(productionQuantity('0', true), { ok: true, value: '0' });
  for (const bad of ['0', '0.000', '', '1,5', '-1', '1e3', '1.1234567', '1234567890123']) assert.equal(productionQuantity(bad, false).ok, false, bad);
  // What a recipe expects, in its pack: exact in BigInt, or left for the person.
  assert.equal(divideExact('4.5', '0.3'), '15', 'never 14.999999999999998');
  assert.equal(divideExact('180', '40'), '4.5');
  assert.equal(divideExact('1', '3'), null, 'never rounded behind the person');
  assert.equal(divideExact('1', '0'), null);
  assert.equal(divideExact('0.0000005', '1'), null, 'past six places');
  assert.equal(expectedInPack('45', '1'), '45');
  assert.equal(expectedInPack('10', '3'), '');
  assert.doesNotMatch(LOGIC, /parseFloat|Number\(\s*(d|l|q|r)\.(quantity|expected_base|factor)/, 'no quantity passes through a number');
  assert.doesNotMatch(SCREEN, /parseFloat|Number\([^)]*quantity/, 'no screen does arithmetic on a quantity');
});

const line = (itemId: string, itemUnitId: string, quantity: string): DraftProductionLine => ({ itemId, itemUnitId, quantity });

test('lines are one per item, never the item made, 1 to 100; a recipe line is more than nothing, and a batch states a recipe item as "0"', () => {
  assert.equal(MAX_PRODUCTION_LINES, 100);
  assert.match(MIGRATION, /jsonb_array_length\(p_lines\) > 100 then\s+raise exception 'a recipe has 1 to 100 lines'/);
  assert.deepEqual(recipeLines([line(CHICKEN, KG, '4.5'), line(OIL_ITEM, OIL, '0.5')], STRIPS),
    { ok: true, value: [{ item_unit_id: KG, quantity: '4.5' }, { item_unit_id: OIL, quantity: '0.5' }] });
  assert.deepEqual(recipeLines([], STRIPS), { ok: false, problem: { kind: 'no_lines' } });
  assert.deepEqual(recipeLines([line(STRIPS, TRAY, '1')], STRIPS), { ok: false, problem: { kind: 'output', line: 1 } });
  assert.deepEqual(recipeLines([line(CHICKEN, KG, '1'), line(CHICKEN, '01936f00-0000-7000-8000-000000004203', '1')], STRIPS),
    { ok: false, problem: { kind: 'repeat', line: 2, first: 1 } }, 'one line per item, whatever its pack');
  assert.deepEqual(recipeLines([line(CHICKEN, '', '1')], STRIPS), { ok: false, problem: { kind: 'pack', line: 1 } });
  assert.deepEqual(recipeLines([line(CHICKEN, KG, '0')], STRIPS), { ok: false, problem: { kind: 'quantity', line: 1 } });
  assert.equal(recipeLines(Array.from({ length: 101 }, (_, i) => line(`i${i}`, KG, '1')), STRIPS).ok, false);
  const recipe = new Set([CHICKEN, OIL_ITEM]);
  assert.deepEqual(batchLines([line(CHICKEN, KG, '45'), line(OIL_ITEM, OIL, '0')], STRIPS, recipe),
    { ok: true, value: [{ item_unit_id: KG, quantity: '45' }, { item_unit_id: OIL, quantity: '0' }] }, 'a recipe item used none of');
  assert.deepEqual(batchLines([line(CHICKEN, KG, '45'), line('extra', KG, '0')], STRIPS, recipe),
    { ok: false, problem: { kind: 'quantity', line: 2 } }, 'anything else is more than nothing, or left out');
  assert.match(MIGRATION, /is not in the recipe; leave it out if none was used/);
  assert.match(MIGRATION, /the recipe uses %: say how much was used, "0" if none/);
});

test('what a recipe makes and uses are 0028\'s kinds, read from the migration', () => {
  assert.match(MIGRATION, /erp\.assert_item_active\(u\.item_id, array\['semi_finished', 'finished_product'\]\)/);
  assert.deepEqual([...OUTPUT_KINDS], ['semi_finished', 'finished_product']);
  assert.match(MIGRATION, /item_kind not in \('raw_ingredient', 'semi_finished', 'packaging'\)/);
  assert.deepEqual([...INPUT_KINDS], ['raw_ingredient', 'semi_finished', 'packaging']);
  for (const k of [...OUTPUT_KINDS, ...INPUT_KINDS]) assert.notEqual(asKey(`kind_${k}`), null, k);
});

// --- versions and doubt -----------------------------------------------------------

test('only a version set ahead is offered for withdrawal; one in effect is replaced by a new one', () => {
  const now = Date.parse('2026-12-16T09:00:00+03:00');
  const v = (status: 'active' | 'withdrawn', in_force: boolean, effective_from: string) => ({ status, in_force, effective_from });
  assert.equal(versionState(v('active', true, '2026-11-01T00:00:00+03:00'), now), 'in_force');
  assert.equal(versionState(v('active', false, '2026-10-01T00:00:00+03:00'), now), 'superseded');
  assert.equal(versionState(v('active', false, '2027-01-01T00:00:00+03:00'), now), 'ahead');
  assert.equal(versionState(v('withdrawn', false, '2027-01-01T00:00:00+03:00'), now), 'withdrawn');
  assert.equal(withdrawable(v('active', false, '2027-01-01T00:00:00+03:00'), now), true);
  assert.equal(withdrawable(v('active', true, '2026-11-01T00:00:00+03:00'), now), false);
  assert.equal(withdrawable(v('active', false, '2026-10-01T00:00:00+03:00'), now), false);
  assert.equal(withdrawable(v('withdrawn', false, '2027-01-01T00:00:00+03:00'), now), false, 'a withdrawal is final');
  assert.match(MIGRATION, /constraint = 'recipe_in_effect'/);
  for (const s of ['in_force', 'ahead', 'superseded', 'withdrawn']) assert.notEqual(asKey(`pr_state_${s}`), null, s);
});

test('Start over knows a lost write by its own id: a version by its id, a withdrawal by its stamp, a batch decision by its id', () => {
  const versions = [
    { recipe_id: RECIPE, status: 'active', as_of_decision_id: 'set' },
    { recipe_id: 'w', status: 'withdrawn', as_of_decision_id: D },
  ];
  assert.equal(holdsVersion(versions, RECIPE), true);
  assert.equal(holdsVersion(versions, 'other'), false);
  assert.equal(holdsVersion(null, RECIPE), false);
  assert.equal(holdsWithdrawal(versions, D), true);
  assert.equal(holdsWithdrawal(versions, 'set'), false, 'the decision that set a version is no withdrawal');
  assert.equal(batchHoldsDecision({ decisions: [{ decision_id: D }] }, D), true);
  assert.equal(batchHoldsDecision({ decisions: [{ decision_id: D }] }, 'other'), false);
  assert.equal(batchHoldsDecision({}, D), false);
  // The recorded batch is the one the form minted; the new-batch form's Start over reads it by that id.
  assert.match(SCREEN, /const found = await api\.getProductionBatch\(factory, ids\.batch_id\);/);
  assert.match(SCREEN, /\(seen\) => holdsVersion\(seen, ids\.recipe_id\)/);
  assert.match(SCREEN, /\(seen\) => holdsWithdrawal\(seen, ids\.decision_id\)/);
  assert.match(SCREEN, /\(seen\) => batchHoldsDecision\(seen, ids\.decision_id\)/);
});

test('the screens read and write only where 0028 takes them, and never send what the recipe expected', () => {
  // A batch's facility is the factory worked at, never the organisation; a recipe's is where the person works.
  assert.match(SCREEN, /ctx\.productionPlace\.kind === 'factory' && ctx\.production\.seesBatches \? ctx\.productionPlace\.facilityId : null/);
  assert.equal([...SCREEN.matchAll(/ctx\.facilityId\b/g)].length, 1, 'the facility worked at is read past its place only to find items there');
  assert.doesNotMatch(LOGIC, /expected_base(_quantity)?:/, 'no body carries what was expected');
  // A batch's lines start from the recipe in force, read at the moment it was made.
  assert.match(SCREEN, /api\.productionRequirements\(\{ facilityId: factory, itemUnitId, quantity: made\.value, at: moment\.value \}\)/);
  // The override is offered only to one who holds it.
  assert.match(SCREEN, /overrideReason: ctx\.stockOverride \? override : ''/);
});

test('CONTROL: a recipe read answered after what was made or when changed is dropped, and a recipe line offers every pack its item is kept in', () => {
  // Found in review: changing 1 tray to 10 while the read was out let 10 be sent with use filled in for 1.
  const unread = /function unread\(\) \{([\s\S]*?)\n  \}/.exec(SCREEN)?.[1] ?? '';
  assert.match(unread, /readSeq\.current\+\+/, 'every change to what was made, or when, makes a read in flight stale');
  const read = /async function readRecipe\(\) \{([\s\S]*?)\n  \}\n/.exec(SCREEN)?.[1] ?? '';
  assert.match(read, /const mine = \+\+readSeq\.current;/);
  const checks = [...read.matchAll(/if \(mine !== readSeq\.current\) return;/g)].length;
  assert.equal(checks, 2, 'both answers, the recipe\'s and its items\', are checked as current');
  assert.ok(read.indexOf('setLines(') > read.lastIndexOf('if (mine !== readSeq.current) return;'), 'nothing is filled in before the last check');
  // Found in review: 1 kg of a 3 kg pack could not be stated, and a recipe line is never removed.
  assert.match(read, /api\.getItem\(factory, id\)/);
  assert.doesNotMatch(read, /packs: \[\{ item_unit_id: r\.item_unit_id/, 'a recipe line is not held to its recipe\'s pack alone');
});

test('every constraint 0028 raises for a person to act on is worded in both languages, and its retry keys are not', () => {
  const unreachable = new Set([
    // The retry keys: a route's is already_recorded; PostgreSQL's own is no "already saved".
    'recipe_decision_pkey', 'production_decision_pkey',
    // Ids the console always mints, and a batch or version id it never reuses.
    'recipe_id_is_stated', 'production_batch_id_is_stated', 'recipe_pkey', 'production_batch_pkey',
    // Answered as missing (404), which reads as such.
    'recipe_exists', 'production_batch_exists',
    // Guards no route reaches: a delete, a change of what is fixed, a reversal reversed.
    'recipe_never_deleted', 'recipe_fixed', 'recipe_withdrawal_final', 'production_batch_never_deleted', 'production_batch_fixed',
    'production_batch_reversal_final',
  ]);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '((recipe|production)_\w+)'/g)].map((m) => m[1]!))]
    .filter((c) => !unreachable.has(c) && !c.endsWith('_fixed') && !c.startsWith('stock_'));
  assert.ok(raised.length >= 18, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of [...raised, 'recipe_yield_quantity_is_exact', 'recipe_line_quantity_is_exact', 'production_quantity_is_exact',
      'production_line_quantity_is_exact', 'item_kind_not_allowed', 'stock_would_go_negative', 'stock_production_reversed_through_its_batch']) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /(recipe|production)_decision_pkey:/, 'a native collision is no "already saved"');
  for (const c of [...messages.matchAll(/^\s+((recipe|production)_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`) || MIGRATION.includes(`'${c.replace(/_(quantity|base)_is_exact$/, '')}')`),
      `${c} is one 0028 raises`);
  }
  for (const k of ['kind_batch_recorded', 'kind_batch_reversed', 'production']) assert.notEqual(asKey(k), null, k);
  assert.match(MIGRATION, /constraint production_decision_kind_is_known check \(kind in \('batch_recorded', 'batch_reversed'\)\)/);
});

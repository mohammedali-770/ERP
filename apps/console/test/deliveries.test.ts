import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type DeliveryBoardRow, type Fetch, type MyDeliveryRow, type ViewerFacility } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, type Viewer } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  addStop, assignBody, boardActions, boardHoldsDecision, boardOrder, boardPlace, branchesToAdd, deliveredBody, deliveredShare, unloadReasonOf,
  DELIVERIES, DELIVERY_STATES, deliveryRights, DRIVER_ROUTES, loadedBody, MAX_NOTE, MAX_ROUTE_STOPS, MAX_STOP_NO, moveStop,
  NO_DELIVERY_RIGHTS, removeStop, routeBody, routeHoldsDecision, sameRoute, setsRoutes, stopOf, stopOrder, stopSteps,
  stopsHoldStep, unassignBody, type DeliveryRights,
} from '../src/deliveries.ts';
import { pickingSheetDoc } from '../src/print.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216008000_drivers_and_deliveries.sql');
const UNLOADING = read('supabase/migrations/20261216008100_take_back_a_loaded_delivery.sql');
const EDGE = read('supabase/functions/_shared/deliveries.ts');
const SCREEN = read('apps/console/src/screens/Deliveries.tsx');
const LOGIC = read('apps/console/src/deliveries.ts');
const APP = read('apps/console/src/App.tsx');
const I18N = read('apps/console/src/i18n.ts');

const D = '01936f00-0000-7000-8000-0000000f8001';
const ORDER = '01936f00-0000-7000-8000-0000000f8011';
const DRIVER = '01936f00-0000-7000-8000-0000000e8001';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const STAMP = '01936f00-0000-7000-8000-0000000e8031';
const ENTRIES = {
  routes: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'deliveries')!,
  mine: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'my_deliveries')!,
};
const facility = (id: string, type: string, code: string): ViewerFacility =>
  ({ facility_id: id, code, facility_type: type, name_en: code, name_ar: code, brand_id: 'b' });

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', drivers: [], orders: [], lines: [], stops: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
const path = (url: string) => url.replace('https://edge.test/functions/v1', '');

function viewer(routes: readonly string[], deliveries: readonly string[], state = 'pilot', preview = false): Viewer {
  const states = new Map<string, string>([[DRIVER_ROUTES, state], [DELIVERIES, state]]);
  const permissions = new Set<string>([...routes.map((a) => `${DRIVER_ROUTES}:${a}`), ...deliveries.map((a) => `${DELIVERIES}:${a}`)]);
  return { states, permissions, preview } as unknown as Viewer;
}
const rights = (v: Viewer) => deliveryRights(v, ENTRIES, itemIsVisible);
const DISPATCHER: DeliveryRights = { holdsRoutes: true, dispatches: true, holdsDeliveries: false, drives: false };
const DRIVES: DeliveryRights = { holdsRoutes: false, dispatches: false, holdsDeliveries: true, drives: true };

const row = (over: Partial<DeliveryBoardRow> = {}): DeliveryBoardRow => ({
  branch_order_id: ORDER, number: 'WH-1', order_state: 'approved', for_date: '2026-12-18', supplier_id: WAREHOUSE,
  supplier_code: 'WH-001', branch_id: BRANCH_ONE, branch_code: 'BR-001', branch_name_en: 'One', branch_name_ar: 'One',
  driver_id: null, driver_name_en: null, driver_name_ar: null, run_date: null, stop_no: null, delivery_state: null,
  loaded_at: null, delivered_at: null, as_of_decision_id: null, ...over,
});
const stop = (over: Partial<MyDeliveryRow> = {}): MyDeliveryRow => ({
  branch_order_id: ORDER, number: 'WH-1', order_state: 'dispatched', supplier_id: WAREHOUSE, supplier_code: 'WH-001',
  supplier_name_en: 'W', supplier_name_ar: 'W', branch_id: BRANCH_ONE, branch_code: 'BR-001', branch_name_en: 'One',
  branch_name_ar: 'One', address_en: null, address_ar: null, stop_no: 1, delivery_state: 'assigned', loaded_at: null,
  delivered_at: null, lines: [], ...over,
});

// --- the client ----------------------------------------------------------------

test('CONTROL: no deliveries call names an actor, a kind or a state; the order, the driver and the step are the path', async () => {
  const f = fake();
  const a = api(f);
  const place = { kind: 'supplier', facilityId: WAREHOUSE } as const;
  await a.setDriverRoute(DRIVER, routeBody({ decision_id: D }, { route_decision_id: STAMP }, [BRANCH_ONE, BRANCH_TWO], ' '));
  await a.assignDelivery(ORDER, assignBody({ decision_id: D }, { place, driverId: DRIVER, runDate: '2026-12-18', stopNo: null, note: ' Back door. ' }));
  await a.unassignDelivery(ORDER, unassignBody({ decision_id: D }, { place: { kind: 'organisation' }, note: '' }));
  await a.markLoaded(ORDER, loadedBody({ decision_id: D }));
  await a.markDelivered(ORDER, deliveredBody({ decision_id: D }, { latitude: '24.7137', longitude: '46.6753', accuracy_m: '12.5' }));
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `POST /deliveries/routes/${DRIVER}`, `POST /deliveries/orders/${ORDER}/assign`, `POST /deliveries/orders/${ORDER}/unassign`,
    `POST /deliveries/orders/${ORDER}/loaded`, `POST /deliveries/orders/${ORDER}/delivered`,
  ]);
  for (const s of f.sent) {
    for (const k of keys(s.body)) assert.doesNotMatch(k, /actor|person_id|^kind$|^state$|branch_order_id/, k);
  }
  assert.deepEqual(f.sent.map((s) => s.body), [
    { decision_id: D, expected_decision_id: STAMP, branch_ids: [BRANCH_ONE, BRANCH_TWO], note: null },
    { decision_id: D, facility_id: WAREHOUSE, driver_id: DRIVER, run_date: '2026-12-18', stop_no: null, note: 'Back door.' },
    { decision_id: D, facility_id: null, note: null },
    { decision_id: D },
    { decision_id: D, position: { latitude: '24.7137', longitude: '46.6753', accuracy_m: '12.5' } },
  ]);
});

test('every read states its day, and the driver\'s own stops name no facility and no driver', async () => {
  const f = fake();
  const a = api(f);
  await a.driverRoutes(null);
  await a.driverRoutes(WAREHOUSE);
  await a.deliveryBoard(WAREHOUSE, '2026-12-18');
  await a.deliveryBoard(null, '2026-12-18');
  await a.pickingSheet(null, DRIVER, '2026-12-18');
  await a.myDeliveries('2026-12-18');
  await a.driverPerformance('2026-12-01', '2027-01-01');
  assert.deepEqual(f.sent.map((s) => path(s.url)), [
    '/deliveries/routes', `/deliveries/routes?facility_id=${WAREHOUSE}`, `/deliveries/board?facility_id=${WAREHOUSE}&run_date=2026-12-18`, '/deliveries/board?run_date=2026-12-18',
    `/deliveries/picking?driver_id=${DRIVER}&run_date=2026-12-18`, '/deliveries/mine?run_date=2026-12-18',
    '/deliveries/performance?from=2026-12-01&to=2027-01-01',
  ]);
});

test('the console\'s bounds and states are 0080\'s, and its paths the edge\'s', () => {
  assert.match(MIGRATION, new RegExp(`driver_route_stop_count check \\(stop_count between 0 and ${MAX_ROUTE_STOPS}\\)`));
  assert.match(MIGRATION, new RegExp(`delivery_stop_no_is_positive check \\(stop_no between 1 and ${MAX_STOP_NO}\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(v\\) > ${MAX_NOTE}`));
  for (const s of DELIVERY_STATES) assert.match(MIGRATION, new RegExp(`'${s}'`), s);
  for (const p of ['routes', 'board', 'picking', 'mine', 'performance', 'assign', 'unassign', 'loaded', 'delivered']) {
    assert.match(EDGE, new RegExp(`'${p}'`), p);
  }
});

// --- rights and where -----------------------------------------------------------------

test('each door is its own right, and a write is offered only where the capability admits new work', () => {
  assert.deepEqual(rights(viewer(['read', 'write'], [])), DISPATCHER);
  assert.deepEqual(rights(viewer([], ['read', 'write'])), DRIVES);
  assert.equal(rights(viewer(['read'], [])).dispatches, false);
  assert.equal(rights(viewer(['read', 'write'], [], 'read_only')).dispatches, false);
  assert.equal(rights(viewer([], ['read', 'write'], 'pilot', true)).drives, false, 'a preview writes nothing');
  assert.deepEqual(rights(viewer(['read', 'write'], ['read', 'write'], 'hidden')), NO_DELIVERY_RIGHTS);
});

test('the board is read at a warehouse or factory, or organisation-wide; never at a branch or an office', () => {
  assert.deepEqual(boardPlace(null, undefined), { kind: 'organisation' });
  assert.deepEqual(boardPlace(WAREHOUSE, facility(WAREHOUSE, 'warehouse', 'WH-001')), { kind: 'supplier', facilityId: WAREHOUSE });
  assert.deepEqual(boardPlace('f', facility('f', 'factory', 'FC-001')), { kind: 'supplier', facilityId: 'f' });
  assert.deepEqual(boardPlace(BRANCH_ONE, facility(BRANCH_ONE, 'branch', 'BR-001')), { kind: 'none' });
  assert.deepEqual(boardPlace('o', facility('o', 'office', 'HQ')), { kind: 'none' });
  assert.equal(setsRoutes(DISPATCHER, null), true);
  assert.equal(setsRoutes(DISPATCHER, WAREHOUSE), false, '0080 sets a route organisation-wide only');
  assert.equal(setsRoutes(NO_DELIVERY_RIGHTS, null), false);
});

test('an order is given out while approved or sent and not yet loaded; taken back only while given out', () => {
  const org = { kind: 'organisation' } as const;
  assert.deepEqual(boardActions(row(), DISPATCHER, org), { assign: true, unassign: false, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'dispatched', delivery_state: 'assigned' }), DISPATCHER, org), { assign: true, unassign: true, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'dispatched', delivery_state: 'unassigned' }), DISPATCHER, org), { assign: true, unassign: false, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'dispatched', delivery_state: 'loaded' }), DISPATCHER, org), { assign: false, unassign: false, unload: true });
  // 0081 (W5): a loaded order is taken back only while it is still on its way.
  assert.deepEqual(boardActions(row({ order_state: 'received', delivery_state: 'loaded' }), DISPATCHER, org), { assign: false, unassign: false, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'dispatched', delivery_state: 'loaded' }), { ...DISPATCHER, dispatches: false }, org), { assign: false, unassign: false, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'received', delivery_state: 'delivered' }), DISPATCHER, org), { assign: false, unassign: false, unload: false });
  assert.deepEqual(boardActions(row({ order_state: 'pending' }), DISPATCHER, org), { assign: false, unassign: false, unload: false });
  assert.deepEqual(boardActions(row(), DISPATCHER, { kind: 'none' }), { assign: false, unassign: false, unload: false });
  assert.deepEqual(boardActions(row(), { ...DISPATCHER, dispatches: false }, org), { assign: false, unassign: false, unload: false });
});

test('a stop is empty for the usual route, or a whole number from 1 to 999; never a float', () => {
  assert.deepEqual(stopOf('  '), { ok: true, value: null });
  assert.deepEqual(stopOf(' 3 '), { ok: true, value: 3 });
  assert.deepEqual(stopOf('999'), { ok: true, value: 999 });
  for (const bad of ['0', '1000', '2.5', '-1', 'two', '1e2', '٣']) assert.deepEqual(stopOf(bad), { ok: false }, bad);
});

test('a lost assignment is known by its own decision on the board', () => {
  const seen = [row({ as_of_decision_id: D })];
  assert.equal(boardHoldsDecision(seen, ORDER, D), true);
  assert.equal(boardHoldsDecision(seen, ORDER, STAMP), false);
  assert.equal(boardHoldsDecision(seen, BRANCH_ONE, D), false);
  assert.equal(boardHoldsDecision({}, ORDER, D), false);
});

test('the board reads by driver, then stop; orders nobody carries come last', () => {
  const rows = [
    row({ branch_order_id: 'a', branch_code: 'BR-009' }),
    row({ branch_order_id: 'b', driver_id: DRIVER, driver_name_en: 'Zed', delivery_state: 'assigned', stop_no: 2 }),
    row({ branch_order_id: 'c', driver_id: DRIVER, driver_name_en: 'Zed', delivery_state: 'assigned', stop_no: 1 }),
    row({ branch_order_id: 'd', driver_id: DRIVER, driver_name_en: 'Amal', delivery_state: 'unassigned', stop_no: 1 }),
  ];
  assert.deepEqual(boardOrder(rows).map((r) => r.branch_order_id), ['c', 'b', 'a', 'd']);
});

// --- a usual route -------------------------------------------------------------------

test('a route is edited as a list of branches, each once, at most fifty, and sent whole against its stamp', () => {
  assert.deepEqual(moveStop(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moveStop(['a', 'b'], 0, -1), ['a', 'b'], 'nothing moves past the top');
  assert.deepEqual(removeStop(['a', 'b', 'c'], 1), ['a', 'c']);
  assert.deepEqual(addStop(['a'], 'a'), ['a'], 'a branch once');
  assert.deepEqual(addStop(['a'], ''), ['a']);
  const fifty = Array.from({ length: MAX_ROUTE_STOPS }, (_, i) => `b${i}`);
  assert.equal(addStop(fifty, 'x').length, MAX_ROUTE_STOPS);
  const facilities = [facility(BRANCH_ONE, 'branch', 'BR-001'), facility(BRANCH_TWO, 'branch', 'BR-002'), facility(WAREHOUSE, 'warehouse', 'WH-001')];
  assert.deepEqual(branchesToAdd(facilities, [BRANCH_ONE]).map((f) => f.code), ['BR-002'], 'branches only, not those on it');
  assert.deepEqual(routeBody({ decision_id: D }, { route_decision_id: null }, [], ''),
    { decision_id: D, expected_decision_id: null, branch_ids: [], note: null }, 'empty clears; null for a driver who never had one');
  const current = { stops: [{ stop_no: 1, branch_id: BRANCH_ONE, code: 'BR-001', name_en: '', name_ar: '' }] };
  assert.equal(sameRoute(current, [BRANCH_ONE]), true);
  assert.equal(sameRoute(current, [BRANCH_TWO]), false);
  assert.equal(routeHoldsDecision([{ driver_id: DRIVER, route_decision_id: D }], DRIVER, D), true);
  assert.equal(routeHoldsDecision([{ driver_id: DRIVER, route_decision_id: STAMP }], DRIVER, D), false);
});

// --- the driver's own day ----------------------------------------------------------------

test('a driver loads what was sent, and is offered Delivered only once loaded', () => {
  assert.deepEqual(stopSteps(stop(), DRIVES), ['loaded']);
  assert.deepEqual(stopSteps(stop({ order_state: 'approved' }), DRIVES), [], 'nothing is loaded before it is sent');
  assert.deepEqual(stopSteps(stop({ delivery_state: 'loaded' }), DRIVES), ['delivered']);
  assert.deepEqual(stopSteps(stop({ delivery_state: 'loaded', order_state: 'received' }), DRIVES), ['delivered']);
  assert.deepEqual(stopSteps(stop({ delivery_state: 'delivered' }), DRIVES), []);
  assert.deepEqual(stopSteps(stop(), { ...DRIVES, drives: false }), []);
  assert.equal(stopsHoldStep([stop({ delivery_state: 'loaded' })], ORDER, 'loaded'), true);
  assert.equal(stopsHoldStep([stop({ delivery_state: 'delivered' })], ORDER, 'loaded'), true);
  assert.equal(stopsHoldStep([stop({ delivery_state: 'loaded' })], ORDER, 'delivered'), false);
  assert.deepEqual(stopOrder([stop({ branch_order_id: 'b', stop_no: 2 }), stop({ branch_order_id: 'a', stop_no: 1 })]).map((s) => s.branch_order_id), ['a', 'b']);
});

test('Delivered reads the position on the press, never on a timer or a watch, and keeps nothing', () => {
  assert.doesNotMatch(SCREEN + LOGIC, /setInterval|setTimeout|watchPosition|localStorage|sessionStorage/);
  assert.match(SCREEN, /const where = await readPosition\(\);/);
  assert.doesNotMatch(SCREEN, /where\.value\.(latitude|longitude)/, 'a position is never shown');
  assert.doesNotMatch(SCREEN, /actor_id:|person_id:|kind:/);
});

test('performance shows delivered as a whole percent in BigInt, and says nothing when nothing was given', () => {
  assert.equal(deliveredShare({ stops: '3', delivered: '2' }), 66);
  assert.equal(deliveredShare({ stops: '0', delivered: '0' }), null);
});

// --- the picking sheet -------------------------------------------------------------------

test('a picking sheet prints the driver, the day and each pack as 0080 totals it', () => {
  const doc = pickingSheetDoc({ lang: 'en', units: [], now: '2026-12-18T05:00:00+03:00' }, { employee_number: '1200', name: 'Driver' },
    '2026-12-18', [{ item_id: 'i', item_code: 'RICE-01', item_name_en: 'Rice', item_name_ar: 'أرز', item_unit_id: 'u', unit_key: 'carton',
      quantity: '2.500', orders: '2' }], null);
  assert.equal(doc.kind, 'picking_sheet');
  assert.equal(doc.number, '1200-2026-12-18');
  assert.equal(doc.rows.length, 1);
  assert.deepEqual(doc.rows[0]![3], [{ text: '2', ltr: true }]);
});

// --- words, routes and the shell ------------------------------------------------------------

test('every word the screens use, and every 0080 refusal a person can act on, is in both languages', () => {
  for (const k of [...DELIVERY_STATES.map((s) => `dlv_state_${s}`), 'deliveries', 'my_deliveries', 'dlv_mark_loaded', 'dlv_mark_delivered',
    'dlv_assign', 'dlv_reassign', 'dlv_unload', 'dlv_unload_reason', 'dlv_unload_reason_needed', 'dlv_board', 'dlv_routes', 'dlv_picking', 'dlv_performance', 'print_picking_sheet', 'print_driver',
    'print_run_date', 'print_picking_note', ...[...SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...I18N.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
  const owners = new Set(['delivery_fixed', 'delivery_never_deleted', 'delivery_state_moves_forward', 'delivery_run_fixed',
    'delivery_decision_kind_is_known', 'delivery_decision_pkey', 'driver_route_fixed', 'driver_route_never_deleted',
    'driver_route_stop_is_fixed', 'driver_route_decision_pkey', 'branch_order_exists']);
  const raised = [...new Set([...(MIGRATION + UNLOADING).matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 18, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /delivery_decision_pkey:|driver_route_decision_pkey:/, 'a native collision is no "already saved"');
});

test('the routes round-trip and belong to their entries, and the shell refuses each door without its right', () => {
  for (const r of [{ screen: 'delivery_board' }, { screen: 'delivery_routes' }, { screen: 'picking_sheet' }, { screen: 'driver_performance' }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'deliveries');
  }
  assert.deepEqual(parseRoute(formatRoute({ screen: 'my_deliveries' })), { screen: 'my_deliveries' });
  assert.equal(navIdOf({ screen: 'my_deliveries' }), 'my_deliveries');
  assert.equal(parseRoute(`#my_deliveries/${ORDER}`).screen, 'unknown', 'no driver is named in a path');
  assert.equal(parseRoute('#deliveries/new').screen, 'unknown');
  assert.match(APP, /if \(!ctx\.deliveries\.holdsRoutes\) return <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;/);
  assert.match(APP, /return ctx\.deliveries\.holdsDeliveries \? <MyDeliveries ctx=\{ctx\} \/> : <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;/);
  assert.deepEqual([ENTRIES.routes.capability, ENTRIES.mine.capability], [DRIVER_ROUTES, DELIVERIES]);
});

test('a loaded order is taken back only with a reason, sent as typed and trimmed (0081, W5)', () => {
  assert.deepEqual(unloadReasonOf('  the van broke down '), { ok: true, value: 'the van broke down' });
  assert.deepEqual(unloadReasonOf('   '), { ok: false });
  assert.deepEqual(unloadReasonOf('x'.repeat(MAX_NOTE)), { ok: true, value: 'x'.repeat(MAX_NOTE) });
  assert.deepEqual(unloadReasonOf('x'.repeat(MAX_NOTE + 1)), { ok: false });
  assert.match(UNLOADING, /constraint = 'delivery_unload_reason_is_stated'/);
  assert.match(UNLOADING, /'delivery_unloaded'/);
  assert.deepEqual(unassignBody({ decision_id: 'd' }, { place: { kind: 'organisation' }, note: 'the van broke down' }),
    { decision_id: 'd', facility_id: null, note: 'the van broke down' });
  assert.match(SCREEN, /function UnloadDelivery[\s\S]*?unloadReasonOf\(reason\)[\s\S]*?api\.unassignDelivery\(id, body\)/);
});

test('the board and the picking sheet read the drivers where they read; refresh reads Riyadh\'s today again (0081)', () => {
  assert.match(SCREEN, /export function DeliveryBoard[\s\S]*?useDrivers\(ctx, facility\)/);
  assert.match(SCREEN, /export function DriverRoutes[\s\S]*?useDrivers\(ctx, null\)/);
  assert.match(SCREEN, /export function PickingSheet[\s\S]*?useDrivers\(ctx, boardFacility\(place\)\)/);
  assert.match(SCREEN, /export function DeliveryBoard[\s\S]*?driversFailure \? <FailureNotice/);
  assert.match(SCREEN, /function refresh\(\) \{[\s\S]*?dayIn\(new Date\(\)\)[\s\S]*?setDay\(today\)/);
  assert.match(UNLOADING, /create or replace function erp\.driver_routes\(p_actor_id uuid, p_facility_id uuid\)/);
});

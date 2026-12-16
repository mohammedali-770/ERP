import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BranchOrder, type CatalogueRow, type Fetch, type ViewerFacility } from '../src/api.ts';
import {
  ACCURACY, approveBody, asksPosition, BRANCH_ORDER_KINDS, BRANCH_ORDER_STATES, branchOrderLines, branchOrderRights, branchReceiptLines,
  cancelBody, changeBody, COORDINATE, dispatchBody, draftsOf, estimate, holdsDecision, NO_ACTIONS, NO_BRANCH_ORDER_RIGHTS,
  orderablePacks, orderActions, orderPlace, placeBody, placesOrders, positionOf, receiveBody, rejectBody, reverseBody, sameLines,
  standingReceipt, STATE_MOVED, stateMoved, type BranchOrderRights, type OrderPlace,
} from '../src/branch-orders.ts';
import { asKey } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261215000100_branch_orders.sql');
const EDGE = read('supabase/functions/_shared/branch-orders.ts');
const SCREEN = read('apps/console/src/screens/BranchOrders.tsx');
const APP = read('apps/console/src/App.tsx');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const OTHER_BRANCH = '01936f00-0000-7000-8000-000000000402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ORDER = '01936f00-0000-7000-8000-000000006402';
const CARTON = '01936f00-0000-7000-8000-000000004203';
const BOX = '01936f00-0000-7000-8000-000000004212';
const STAMP = '01936f00-0000-7000-8000-000000006303';
const D = '01936f00-0000-7000-8000-0000000c0001';
const HERE = { latitude: '24.7136', longitude: '46.6753', accuracy_m: '12.5' };

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', orders: [], order: {}, catalogue: [], next_before: null }),
      { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

// --- the client ----------------------------------------------------------------

test('CONTROL: no branch-orders call names an actor, a kind, a state or a price; the decision and the order are the path', async () => {
  const f = fake();
  const a = api(f);
  const lines = [{ item_unit_id: CARTON, quantity: '2.5' }];
  await a.placeBranchOrder(placeBody({ decision_id: D, branch_order_id: ORDER }, {
    facilityId: BRANCH, branchId: BRANCH, supplierId: WAREHOUSE, lines, note: '  ', position: HERE,
  }));
  await a.changeBranchOrder(ORDER, changeBody({ decision_id: D }, { facilityId: BRANCH, expectedDecisionId: STAMP, lines, note: ' More. ', position: HERE }));
  await a.approveBranchOrder(ORDER, approveBody({ decision_id: D }, { facilityId: WAREHOUSE, expectedDecisionId: STAMP, lines: null, note: '' }));
  await a.rejectBranchOrder(ORDER, rejectBody({ decision_id: D }, { facilityId: WAREHOUSE, note: ' No stock. ' }));
  await a.cancelBranchOrder(ORDER, cancelBody({ decision_id: D }, { facilityId: null, note: 'Wrong day.', position: null }));
  await a.dispatchBranchOrder(ORDER, dispatchBody({ decision_id: D }, { facilityId: WAREHOUSE, note: '', overrideReason: '' }));
  await a.receiveBranchOrder(ORDER, receiveBody({ decision_id: D }, {
    facilityId: BRANCH, lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '0' }], note: '', position: HERE,
  }));
  await a.reverseBranchOrderDispatch(ORDER, reverseBody({ decision_id: D }, { facilityId: WAREHOUSE, note: 'Wrong van.', overrideReason: '' }));
  await a.reverseBranchOrderReceipt(ORDER, reverseBody({ decision_id: D }, { facilityId: WAREHOUSE, note: 'Miscounted.', overrideReason: ' Counted. ' }));
  await a.branchOrders({ facilityId: BRANCH, state: 'pending', before: '42', limit: 5 });
  await a.branchOrders({ facilityId: null });
  await a.getBranchOrder(null, ORDER);
  await a.getBranchOrder(WAREHOUSE, ORDER);
  await a.branchOrderCatalogue({ facilityId: BRANCH, branchId: BRANCH, supplierId: WAREHOUSE });
  for (const s of f.sent) {
    assert.doesNotMatch(s.url, /actor|person/);
    for (const k of keys(s.body)) assert.doesNotMatch(k, /actor|person|kind|state|price|amount/, `${s.url}: ${k}`);
  }
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /branch-orders',
    `POST /branch-orders/${ORDER}/change`,
    `POST /branch-orders/${ORDER}/approve`,
    `POST /branch-orders/${ORDER}/reject`,
    `POST /branch-orders/${ORDER}/cancel`,
    `POST /branch-orders/${ORDER}/dispatch`,
    `POST /branch-orders/${ORDER}/receive`,
    `POST /branch-orders/${ORDER}/dispatch/reverse`,
    `POST /branch-orders/${ORDER}/receipt/reverse`,
    `GET /branch-orders?facility_id=${BRANCH}&state=pending&before=42&limit=5`,
    'GET /branch-orders',
    `GET /branch-orders/${ORDER}`,
    `GET /branch-orders/${ORDER}?facility_id=${WAREHOUSE}`,
    `GET /branch-orders/catalogue?facility_id=${BRANCH}&branch_id=${BRANCH}&supplier_id=${WAREHOUSE}`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, branch_order_id: ORDER, facility_id: BRANCH, branch_id: BRANCH, supplier_id: WAREHOUSE,
    lines: [{ item_unit_id: CARTON, quantity: '2.5' }], note: null, position: HERE,
  }, 'a blank note is none; the order\'s own id is minted with its decision');
  assert.deepEqual(f.sent[1]!.body, { decision_id: D, facility_id: BRANCH, expected_decision_id: STAMP, lines, note: 'More.', position: HERE });
  const approval = f.sent[2]!.body as Record<string, unknown>;
  assert.deepEqual(approval, { decision_id: D, facility_id: WAREHOUSE, expected_decision_id: STAMP, lines: null, note: null });
  assert.ok(Object.hasOwn(approval, 'lines'), 'approved as it stands says so: the edge refuses lines left out');
  assert.deepEqual(f.sent[3]!.body, { decision_id: D, facility_id: WAREHOUSE, note: 'No stock.' });
  const cancel = f.sent[4]!.body as Record<string, unknown>;
  assert.deepEqual(cancel, { decision_id: D, facility_id: null, note: 'Wrong day.', position: null });
  assert.ok(Object.hasOwn(cancel, 'facility_id') && Object.hasOwn(cancel, 'position'),
    'organisation-wide states null for both: the edge refuses either left out');
  assert.deepEqual(f.sent[5]!.body, { decision_id: D, facility_id: WAREHOUSE, note: null, override_reason: null });
  assert.deepEqual(f.sent[6]!.body, {
    decision_id: D, facility_id: BRANCH, lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '0' }], note: null, position: HERE,
  });
  assert.deepEqual(f.sent[8]!.body, { decision_id: D, facility_id: WAREHOUSE, note: 'Miscounted.', override_reason: 'Counted.' });
  // The edge's own routes, which the client's paths must be.
  for (const route of ['POST  /branch-orders/{branch_order_id}/dispatch/reverse', 'POST  /branch-orders/{branch_order_id}/receipt/reverse',
    'GET   /branch-orders/catalogue ', 'POST  /branch-orders  ']) {
    assert.ok(EDGE.includes(route), route);
  }
});

// --- the position ---------------------------------------------------------------

test('CONTROL: a position the browser reads as numbers is sent as decimal text the edge\'s own patterns take', () => {
  // The patterns are the edge's, read from its source, so a drift fails here.
  assert.ok(EDGE.includes(`const COORDINATE = /${COORDINATE.source}/;`), 'COORDINATE is the edge\'s');
  assert.ok(EDGE.includes(`const ACCURACY = /${ACCURACY.source}/;`), 'ACCURACY is the edge\'s');
  assert.deepEqual(positionOf({ latitude: 24.7136, longitude: 46.6753, accuracy: 12.5 }), HERE);
  assert.deepEqual(positionOf({ latitude: -33.8688197, longitude: 151.2092955, accuracy: 30 }),
    { latitude: '-33.8688197', longitude: '151.2092955', accuracy_m: '30' });
  // A tiny number prints with an exponent: String() would send "1e-7", which the edge refuses.
  assert.equal(String(0.0000001), '1e-7');
  assert.deepEqual(positionOf({ latitude: 0.0000001, longitude: -0.00000004, accuracy: 0.04 }),
    { latitude: '0.0000001', longitude: '-0', accuracy_m: '0' });
  for (const p of [positionOf({ latitude: 0.0000001, longitude: 1e-7, accuracy: 3 })!]) {
    assert.match(p.latitude, COORDINATE);
    assert.match(p.longitude, COORDINATE);
  }
  for (const bad of [
    { latitude: Number.NaN, longitude: 46, accuracy: 5 }, { latitude: 24, longitude: Infinity, accuracy: 5 },
    { latitude: 91, longitude: 46, accuracy: 5 }, { latitude: 24, longitude: 181, accuracy: 5 }, { latitude: 24, longitude: 46, accuracy: -1 },
    { latitude: 24, longitude: 46, accuracy: 1e12 },
  ]) assert.equal(positionOf(bad), null, JSON.stringify(bad));
});

test('CONTROL: the position is asked only when acting at the branch (B5), and organisation-wide or at the supplier is null', () => {
  const facility = (id: string, type: string): ViewerFacility => ({ facility_id: id, code: 'X', facility_type: type, name_en: 'x', name_ar: 'س', brand_id: 'b' });
  assert.equal(asksPosition(orderPlace(BRANCH, facility(BRANCH, 'branch'))), true);
  assert.equal(asksPosition(orderPlace(WAREHOUSE, facility(WAREHOUSE, 'warehouse'))), false);
  assert.equal(asksPosition(orderPlace(null, undefined)), false);
  // Every position the screens send comes from locate(), which asks the place first.
  assert.match(SCREEN, /function locate\(place: OrderPlace\): Promise<Located> \{\s+if \(!asksPosition\(place\)\) return Promise\.resolve\(\{ ok: true, value: null \}\);/);
  assert.equal([...SCREEN.matchAll(/position: where\.value/g)].length, 4, 'place, change, cancel and receive');
  assert.doesNotMatch(SCREEN, /watchPosition|localStorage|sessionStorage/, 'a position is read once, when asked, and kept nowhere (B6)');
  // A cancellation reads it only while the order waits: an approved one is the supplier's to cancel.
  assert.match(SCREEN, /const where = order\.state === 'pending' \? await locate\(ctx\.orderPlace\) : \{ ok: true as const, value: null \};/);
});

// --- lines -------------------------------------------------------------------------

test('the lines of an order: a pack once each and a quantity above nothing, never a price; a problem names its line', () => {
  assert.deepEqual(branchOrderLines([]), { ok: false, problem: { kind: 'no_lines' } });
  assert.deepEqual(branchOrderLines([{ itemUnitId: '', quantity: '1' }]), { ok: false, problem: { kind: 'pack', line: 1 } });
  assert.deepEqual(branchOrderLines([{ itemUnitId: CARTON, quantity: '0' }]), { ok: false, problem: { kind: 'quantity', line: 1 } });
  assert.deepEqual(branchOrderLines([{ itemUnitId: CARTON, quantity: '1,5' }]), { ok: false, problem: { kind: 'quantity', line: 1 } });
  assert.deepEqual(branchOrderLines([{ itemUnitId: CARTON, quantity: '1' }, { itemUnitId: BOX, quantity: '2' }, { itemUnitId: CARTON, quantity: '3' }]),
    { ok: false, problem: { kind: 'repeat', line: 3, first: 1 } });
  assert.deepEqual(branchOrderLines(Array.from({ length: 201 }, () => ({ itemUnitId: CARTON, quantity: '1' }))),
    { ok: false, problem: { kind: 'too_many' } });
  // Arabic-Indic digits and the Arabic decimal separator are read, and sent as typed text.
  assert.deepEqual(branchOrderLines([{ itemUnitId: CARTON, quantity: '٢٫٥' }]), { ok: true, value: [{ item_unit_id: CARTON, quantity: '2.5' }] });
  const ok = branchOrderLines([{ itemUnitId: CARTON, quantity: '0.000001' }]);
  assert.ok(ok.ok);
  assert.deepEqual(Object.keys(ok.value[0]!), ['item_unit_id', 'quantity'], 'a pack and a quantity, nothing else');
});

const row = (id: string, price: number | null, par: string | null = null): CatalogueRow => ({
  item_id: 'i', code: 'RM-CHK-BREAST', item_kind: 'raw_ingredient', base_unit_key: 'kg', name_en: 'Chicken', name_ar: 'دجاج',
  item_unit_id: id, unit_key: 'carton', factor: '10', price_minor: price, par,
});

test('a pack without a price is not offered, and the estimate is the catalogue\'s now, in BigInt halalas', () => {
  const catalogue = [row(CARTON, 19000, '30'), row(BOX, null)];
  assert.deepEqual(orderablePacks(catalogue).map((c) => c.item_unit_id), [CARTON]);
  assert.equal(estimate([{ itemUnitId: CARTON, quantity: '2.5' }], catalogue), 47500n);
  // Half a halala rounds up, as 0026's round() does.
  assert.equal(estimate([{ itemUnitId: CARTON, quantity: '0.000025' }], [row(CARTON, 20000)]), 1n);
  assert.equal(estimate([{ itemUnitId: CARTON, quantity: '0.000025' }], [row(CARTON, 19999)]), 0n);
  assert.equal(estimate([{ itemUnitId: BOX, quantity: '1' }], catalogue), null, 'no price, no estimate');
  assert.equal(estimate([{ itemUnitId: CARTON, quantity: 'x' }], catalogue), null);
  assert.equal(estimate([], catalogue), 0n);
});

const ORDER_READ: BranchOrder = {
  branch_order_id: ORDER, number: 'WH-001-BO-20261006-0001', business_date: '2026-10-06', for_date: '2026-10-07', cutoff_decision_id: null,
  state: 'dispatched', branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'b', branch_name_ar: 'ب',
  supplier_id: WAREHOUSE, supplier_code: 'WH-001', supplier_name_en: 'w', supplier_name_ar: 'م', total_minor: 42000, currency: 'SAR',
  placed_by: 'p', placed_at: '2026-10-06T08:00:00Z', lines_decision_id: STAMP, as_of_decision_id: STAMP,
  lines: [
    { line_no: 1, item_id: 'i', code: 'RM-CHK-BREAST', name_en: 'c', name_ar: 'د', base_unit_key: 'kg', item_unit_id: CARTON, unit_key: 'carton',
      factor: '10', quantity: '2', base_quantity: '20', price_minor: 19000, amount_minor: 38000 },
    { line_no: 2, item_id: 'j', code: 'PK-BOX', name_en: 'b', name_ar: 'ع', base_unit_key: 'piece', item_unit_id: BOX, unit_key: 'carton',
      factor: '200', quantity: '0.3', base_quantity: '60', price_minor: 4000, amount_minor: 1200 },
  ],
  decisions: [{ decision_id: STAMP, seq: 1, kind: 'order_placed', state: 'pending', lines_stated: true, stock_decision_id: null,
    reverses_decision_id: null, note: null, actor_id: 'p', decided_at: '2026-10-06T08:00:00Z', recorded_at: '2026-10-06T08:00:00Z' }],
  receipts: [],
};

test('CONTROL: a receipt states every line sent, blank as nothing, and never more than was sent, compared as decimal text', () => {
  const r = branchReceiptLines(ORDER_READ, { 1: { short: '0.5', damaged: '' } });
  assert.deepEqual(r, { ok: true, value: [
    { line_no: 1, short_quantity: '0.5', damaged_quantity: '0' },
    { line_no: 2, short_quantity: '0', damaged_quantity: '0' },
  ] }, 'a line left blank is stated, as all arrived');
  // 0.1 + 0.2 is 0.30000000000000004 as floats: more than the 0.3 sent. As decimal text it is exactly what was sent.
  assert.ok(0.1 + 0.2 > 0.3);
  assert.equal(branchReceiptLines(ORDER_READ, { 2: { short: '0.1', damaged: '0.2' } }).ok, true);
  assert.deepEqual(branchReceiptLines(ORDER_READ, { 2: { short: '0.1', damaged: '0.200001' } }),
    { ok: false, problem: { kind: 'more_than_sent', line: 2 } });
  assert.deepEqual(branchReceiptLines(ORDER_READ, { 1: { short: '-1', damaged: '' } }), { ok: false, problem: { kind: 'short', line: 1 } });
  assert.deepEqual(branchReceiptLines(ORDER_READ, { 1: { short: '', damaged: 'x' } }), { ok: false, problem: { kind: 'damaged', line: 1 } });
  assert.deepEqual(branchReceiptLines(ORDER_READ, { 1: { short: '2', damaged: '0' } }).ok, true, 'nothing arrived is still a receipt');
});

test('a change or an approval starts from the lines in force; unchanged, an approval is sent as it stands (null)', () => {
  const drafts = draftsOf(ORDER_READ);
  assert.deepEqual(drafts, [{ itemUnitId: CARTON, quantity: '2' }, { itemUnitId: BOX, quantity: '0.3' }]);
  const same = branchOrderLines(drafts);
  assert.ok(same.ok);
  assert.equal(sameLines(ORDER_READ, same.value), true);
  assert.equal(sameLines(ORDER_READ, [{ item_unit_id: CARTON, quantity: '2.0' }, { item_unit_id: BOX, quantity: '0.30' }]), true, 'compared as quantities');
  assert.equal(sameLines(ORDER_READ, [{ item_unit_id: CARTON, quantity: '3' }, { item_unit_id: BOX, quantity: '0.3' }]), false, 'raised');
  assert.equal(sameLines(ORDER_READ, [{ item_unit_id: CARTON, quantity: '2' }]), false, 'reduced');
  assert.match(SCREEN, /lines: sameLines\(order, built\.value\) \? null : built\.value/);
});

test('the receipt standing is the newest not reversed; Start over finds a decision by its id', () => {
  const receipt = (id: string, reversed: string | null) => ({
    decision_id: id, actor_id: 'p', decided_at: '2026-10-07T08:00:00Z', stock_decision_id: null, note: null,
    reversed_by_decision_id: reversed, reversed_by: null, reversed_at: null, lines: [],
  });
  assert.equal(standingReceipt({ receipts: [] }), null);
  assert.equal(standingReceipt({ receipts: [receipt('a', 'r'), receipt('b', null)] })?.decision_id, 'b');
  assert.equal(standingReceipt({ receipts: [receipt('a', 'r')] }), null);
  assert.equal(holdsDecision(ORDER_READ, STAMP), true);
  assert.equal(holdsDecision(ORDER_READ, D), false);
});

// --- who and where -----------------------------------------------------------------

const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_orders')!;

function viewerWith(perms: string[], state = 'enabled', preview = false) {
  const v = toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: false, facilities: [],
    permissions: perms, states: { 'ordering.branch_orders': state, 'inventory.items': 'enabled', 'inventory.stock': 'enabled' },
    brands: [], units: [],
  } as never);
  return { ...v, preview };
}

const fac = (id: string, type: string): ViewerFacility => ({ facility_id: id, code: 'X', facility_type: type, name_en: 'x', name_ar: 'س', brand_id: 'b' });
const AT_BRANCH = orderPlace(BRANCH, fac(BRANCH, 'branch'));
const AT_WAREHOUSE = orderPlace(WAREHOUSE, fac(WAREHOUSE, 'warehouse'));
const AT_FACTORY = orderPlace(FACTORY, fac(FACTORY, 'factory'));
const ORG = orderPlace(null, undefined);

test('CONTROL: orders are read where 0026\'s reads are held; an office, or a facility not in the session, is no place', () => {
  assert.equal(ENTRY.capability, 'ordering.branch_orders');
  assert.deepEqual(ENTRY.alsoReads, ['inventory.items'], 'every 0026 read asks read on items too');
  assert.match(MIGRATION, /\('ordering\.branch_orders', 'Branch orders', 'طلبات الفروع'/);
  assert.equal(orderPlace(null, undefined).kind, 'org');
  assert.equal(orderPlace(BRANCH, undefined).kind, 'none', 'never organisation-wide for an unknown facility');
  assert.equal(orderPlace(BRANCH, fac(BRANCH, 'office')).kind, 'none');
  assert.equal(AT_FACTORY.kind, 'supplier');
  const all = ['ordering.branch_orders:read', 'ordering.branch_orders:write', 'ordering.branch_orders:approve', 'inventory.items:read', 'inventory.stock:write'];
  assert.deepEqual(branchOrderRights(orderPlace(BRANCH, fac(BRANCH, 'office')), viewerWith(all), ENTRY, itemIsVisible), NO_BRANCH_ORDER_RIGHTS);
  assert.deepEqual(branchOrderRights(AT_WAREHOUSE, viewerWith(all), ENTRY, itemIsVisible), { sees: true, writes: true, approves: true, movesStock: true });
  // Without read on items, nothing: 0026 asks both.
  assert.deepEqual(branchOrderRights(AT_WAREHOUSE, viewerWith(all.filter((p) => p !== 'inventory.items:read')), ENTRY, itemIsVisible), NO_BRANCH_ORDER_RIGHTS);
  // Read-only and withdrawn read, and admit nothing new; nor does a preview.
  for (const state of ['read_only', 'withdrawn']) {
    assert.deepEqual(branchOrderRights(AT_WAREHOUSE, viewerWith(all, state), ENTRY, itemIsVisible), { sees: true, writes: false, approves: false, movesStock: true }, state);
  }
  assert.deepEqual(branchOrderRights(AT_WAREHOUSE, viewerWith(all, 'enabled', true), ENTRY, itemIsVisible), { sees: true, writes: false, approves: false, movesStock: false });
  // A branch worker (0035's seed: read and write) places, but approves nothing.
  const worker = branchOrderRights(AT_BRANCH, viewerWith(['ordering.branch_orders:read', 'ordering.branch_orders:write', 'inventory.items:read']), ENTRY, itemIsVisible);
  assert.deepEqual(worker, { sees: true, writes: true, approves: false, movesStock: false });
  assert.equal(placesOrders(AT_BRANCH, worker), true);
  assert.equal(placesOrders(ORG, worker), true);
  assert.equal(placesOrders(AT_WAREHOUSE, worker), false, 'an order is placed on its branch side');
  assert.match(APP, /orderPlace: place,\s+branchOrders: branchOrderRights\(place, viewer, BRANCH_ORDERS, itemIsVisible\),/);
});

const ALL: BranchOrderRights = { sees: true, writes: true, approves: true, movesStock: true };

function offered(state: BranchOrder['state'], place: OrderPlace, rights: BranchOrderRights = ALL, open = true): string[] {
  const a = orderActions({ state, branch_id: BRANCH, supplier_id: WAREHOUSE }, place, rights, open);
  return Object.entries(a).filter(([, v]) => v).map(([k]) => k);
}

test('CONTROL: each decision is offered only on the side 0026 takes it from, in the state it takes it in', () => {
  assert.deepEqual(offered('pending', AT_BRANCH), ['change', 'cancel']);
  assert.deepEqual(offered('pending', AT_WAREHOUSE), ['approve', 'reject']);
  assert.deepEqual(offered('approved', AT_BRANCH), [], 'an approved order is the supplier\'s to cancel');
  assert.deepEqual(offered('approved', AT_WAREHOUSE), ['cancel', 'dispatch']);
  assert.deepEqual(offered('dispatched', AT_BRANCH), ['receive']);
  assert.deepEqual(offered('dispatched', AT_WAREHOUSE), ['reverseDispatch']);
  assert.deepEqual(offered('received', AT_BRANCH), []);
  assert.deepEqual(offered('received', AT_WAREHOUSE), ['reverseReceipt']);
  for (const s of ['rejected', 'cancelled'] as const) {
    assert.deepEqual(offered(s, AT_BRANCH), [], s);
    assert.deepEqual(offered(s, AT_WAREHOUSE), [], s);
    assert.deepEqual(offered(s, ORG), [], s);
  }
  // Organisation-wide is either side.
  assert.deepEqual(offered('pending', ORG), ['change', 'approve', 'reject', 'cancel']);
  assert.deepEqual(offered('approved', ORG), ['cancel', 'dispatch']);
  assert.deepEqual(offered('dispatched', ORG), ['receive', 'reverseDispatch']);
  // Another branch's order, or another supplier's, is no side of this place's.
  assert.deepEqual(offered('pending', orderPlace(OTHER_BRANCH, fac(OTHER_BRANCH, 'branch'))), []);
  assert.deepEqual(offered('pending', AT_FACTORY), []);
  // What each needs.
  assert.deepEqual(offered('approved', AT_WAREHOUSE, { ...ALL, movesStock: false }), ['cancel'], 'sending moves stock');
  assert.deepEqual(offered('approved', AT_WAREHOUSE, { ...ALL, writes: false }), ['cancel']);
  assert.deepEqual(offered('pending', AT_WAREHOUSE, { ...ALL, approves: false }), []);
  assert.deepEqual(offered('pending', AT_BRANCH, { ...ALL, writes: false }), []);
  assert.deepEqual(offered('received', AT_WAREHOUSE, { ...ALL, movesStock: false }), []);
  assert.deepEqual(orderActions({ state: 'pending', branch_id: BRANCH, supplier_id: WAREHOUSE }, AT_BRANCH, ALL, false), NO_ACTIONS,
    'a closed place takes no new work');
  // The screen offers each form only where orderActions says.
  for (const [action, form] of [['change', 'ChangeOrder'], ['approve', 'ApproveOrder'], ['reject', 'RejectOrder'], ['cancel', 'CancelOrder'],
    ['dispatch', 'DispatchOrder'], ['reverseDispatch', 'ReverseDispatch'], ['reverseReceipt', 'ReverseReceipt']]) {
    assert.match(SCREEN, new RegExp(`\\{actions\\.${action} \\? <${form} \\{\\.\\.\\.forms\\} /> : null\\}`), form);
  }
  assert.match(SCREEN, /\{!reloading && actions\.receive \? <ReceiveOrder \{\.\.\.forms\} \/> : null\}/);
  assert.match(SCREEN, /const actions = orderActions\(order, place, ctx\.branchOrders, open\);/);
});

// --- the screens ---------------------------------------------------------------

test('every write states where it acts from, and is built once; Start over finds the decision it lost', () => {
  assert.doesNotMatch(SCREEN, /ctx\.facilityId|data\.facility_id/, 'where the person acts is orderPlace\'s, never read raw');
  assert.match(SCREEN, /const forms = \{ ctx, order, facilityId: at, page, onDone: done \};/);
  assert.match(SCREEN, /const at = place\.facilityId;/);
  assert.equal([...SCREEN.matchAll(/\}, \(seen\) => holdsDecision\(seen, ids\.decision_id\), undefined, page\);/g)].length, 8,
    'every sub-form asks its own lost id, and holds the page while out');
  assert.equal([...SCREEN.matchAll(/void w\.run\(\(\) => api\.(change|approve|reject|cancel|dispatch|receive)BranchOrder\(id, body\)\)/g)].length, 6);
  assert.equal([...SCREEN.matchAll(/void w\.run\(\(\) => api\.reverseBranchOrder(Dispatch|Receipt)\(id, body\)\)/g)].length, 2);
  // Every change and approval is made against the stamp the page read.
  assert.equal([...SCREEN.matchAll(/expectedDecisionId: order\.as_of_decision_id/g)].length, 2);
  // The new order: sent as built, Retry resends that, Start over looks for the order before minting new ids.
  assert.match(SCREEN, /formIds\(\['decision_id', 'branch_order_id'\] as const\)/, 'an order\'s id is minted with its decision (I-1)');
  assert.match(SCREEN, /onRetry=\{\(\) => void send\(sent\.current!\)\}/);
  assert.match(SCREEN, /async function send\(body: PlaceBranchOrderInput\) \{\s+sent\.current = body;/);
  assert.match(SCREEN, /const found = await api\.getBranchOrder\(facilityId, ids\.branch_order_id\);/);
  assert.match(SCREEN, /setLeaveGuard\(\(\) => lines\.length > 0 \|\| supplierId !== ''\);/, 'a chosen supplier is work too');
  // While the position is read, the fields wait too: what is sent is what was on screen.
  assert.equal([...SCREEN.matchAll(/<fieldset className="plain" disabled=\{locating\}>/g)].length, 3, 'change, cancel and receive');
  assert.match(SCREEN, /<fieldset className="plain" disabled=\{locked \|\| locating \|\| filling\}>/, 'a quick fill out holds the new order too (ADR-0051, 0043)');
  // Only an open supplier, from the cut-offs a branch may read.
  assert.match(SCREEN, /api\.orderCutoffs\(\{ facilityId: atBranch, limit: 500 \}\)/);
  assert.match(SCREEN, /answer\.value\.cutoffs\.filter\(\(c\) => c\.status === 'open'\)/);
  assert.match(SCREEN, /\{!reloading \? \(\s+<div className="actions order-decisions">/, 'after a write the decisions wait for the reload');
});

test('branch-order routes parse and format both ways, name no facility, and mark their own entry current', () => {
  const routes: Route[] = [{ screen: 'branch_orders' }, { screen: 'branch_order_new' }, { screen: 'branch_order', branchOrderId: ORDER }];
  for (const r of routes) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'branch_orders', r.screen);
    assert.doesNotMatch(formatRoute(r), new RegExp(`${BRANCH}|${WAREHOUSE}`));
  }
  assert.equal(parseRoute(`#branch_orders/${ORDER}/x`).screen, 'unknown');
  assert.equal(parseRoute('#branch_orders/nope').screen, 'unknown');
  assert.equal(parseRoute('#branch_orders/catalogue').screen, 'unknown', 'not an order: no order id is "catalogue"');
  assert.equal(parseRoute(`#branch_orders/${ORDER.toUpperCase()}`).screen, 'branch_order');
});

// --- words -----------------------------------------------------------------------

test('CONTROL: no screen says an approval changed the lines, which the read cannot tell', () => {
  // 0026 copies the lines in force into an approval made as it stands, so every approval
  // states lines: shown as "changed", it said so of every one (found writing the staff pack).
  assert.match(MIGRATION, /coalesce\(p_lines, erp\.branch_order_lines_as_stated\(o\)\)/);
  assert.doesNotMatch(SCREEN, /lines_stated/);
  assert.equal(asKey('bo_approved_changed'), null);
});

test('CONTROL: a refusal saying the order moved on reads it again, and no other does', () => {
  // Each is a state check 0026 raises from a route, before the stamp, so it is no `stale`.
  for (const c of STATE_MOVED) assert.match(MIGRATION, new RegExp(`constraint = '${c}'`), c);
  const refusal = (constraint: string | null) => ({ constraint });
  for (const c of STATE_MOVED) assert.ok(stateMoved(refusal(c)), c);
  // Controls: a refusal the person settles on the form, or none named, reads nothing again.
  for (const c of ['branch_order_note_is_stated', 'position_outside_facility', 'stock_would_go_negative', null]) {
    assert.ok(!stateMoved(refusal(c)), String(c));
  }
  // The page's hook does it, and keeps the refusal above the order it read again.
  const hook = SCREEN.slice(SCREEN.indexOf('const page: PageHooks'), SCREEN.indexOf('doubt:', SCREEN.indexOf('const page: PageHooks')));
  assert.match(hook, /refused: \(f\) => \{\s+if \(!stateMoved\(f\)\) return;\s+setRefusal\(f\);\s+setReloading\(true\);\s+void load\(\);/);
  assert.match(SCREEN, /\{refusal \? <FailureNotice lang=\{lang\} failure=\{refusal\} \/> : banner/);
});

test('every constraint 0026 raises for a person to act on is worded, and its retry key is not', () => {
  const unreachable = new Set([
    // The retry key: a route's is already_recorded; PostgreSQL's own is no "already saved".
    'branch_order_decision_pkey',
    // Guards no route reaches: a delete, a change of what is fixed, a state moved off its lifecycle.
    'branch_order_fixed', 'branch_order_never_deleted', 'branch_order_lines_fixed', 'branch_order_state_moves_by_its_lifecycle',
    // What the console never sends: an unknown state, an odd page size, no order id.
    'branch_order_state_is_known', 'branch_order_page_size', 'branch_order_id_is_stated',
    // Answered as missing (404), which reads as such.
    'branch_order_exists',
  ]);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(branch_order_\w+)'/g)].map((m) => m[1]!))].filter((c) => !unreachable.has(c));
  assert.ok(raised.length >= 25, raised.join(', '));
  const generic = failureMessage('en', { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  // And the seams 0026 calls, whose refusals reach the same forms.
  for (const c of [...raised, 'position_required', 'position_outside_facility', 'position_too_vague', 'facility_has_no_area',
    'stock_dispatch_reversed_through_its_order', 'stock_would_go_negative', 'stock_reversal_counted_since', 'transfer_price_exists',
    'facility_admits_no_new_work', 'ordering_facility_supplies_nothing']) {
    const m = failureMessage('en', { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
    assert.notEqual(m.text, generic, c);
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /branch_order_decision_pkey:/, 'a native collision is no "already saved"');
  // 0027's report refusals are held by test/branch-order-reports.test.ts, against 0027.
  for (const c of [...messages.matchAll(/^\s+(branch_order_(?!report_)\w+): '/gm)].map((m) => m[1]!)) {
    assert.match(MIGRATION, new RegExp(`constraint = '${c}'`), `${c} is one 0026 raises`);
  }
  // The position's words are 0019's, which 0026 asks through erp.assert_at_facility().
  const facilities = read('supabase/migrations/20261005000100_facilities.sql');
  for (const c of ['position_required', 'position_outside_facility', 'position_too_vague', 'facility_has_no_area']) {
    assert.match(facilities, new RegExp(`constraint = '${c}'`), c);
  }
});

test('the states and decision kinds are 0026\'s, and each has a label in both languages', () => {
  const list = (re: RegExp) => re.exec(MIGRATION)![1]!.match(/'(\w+)'/g)!.map((k) => k.slice(1, -1));
  assert.deepEqual([...BRANCH_ORDER_STATES], list(/check \(state in \(([^)]+)\)\)/));
  assert.deepEqual([...BRANCH_ORDER_KINDS], list(/check \(kind in \(('order_placed'[^)]+)\)\)/));
  const labels = [...BRANCH_ORDER_STATES.map((s) => `bo_state_${s}`), ...BRANCH_ORDER_KINDS.map((k) => `kind_${k}`), 'branch_orders'];
  for (const l of labels) assert.notEqual(asKey(l), null, l);
});

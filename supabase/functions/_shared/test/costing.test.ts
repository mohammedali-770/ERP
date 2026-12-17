import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { ItemsDb } from '../items-db.ts';
import type { SuppliersDb } from '../suppliers-db.ts';
import type { TransferPricesDb } from '../transfer-prices-db.ts';
import type { FacilitiesDb } from '../facilities-db.ts';
import type { StockDb } from '../stock-db.ts';
import type { NotificationsDb } from '../notifications-db.ts';
import type { StockAlertsDb } from '../stock-alerts-db.ts';
import type { PurchaseOrdersDb } from '../purchase-orders-db.ts';
import type { OrderingSetupDb } from '../ordering-setup-db.ts';
import type { BranchOrdersDb } from '../branch-orders-db.ts';
import type { BranchOrderReportsDb } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { CostingDb, LossRow, ValuationRow, ValueOnRow } from '../costing-db.ts';
import { costing } from '../costing.ts';
import { Refusal } from '../refusal.ts';
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { SupplierInvoicesDb } from '../supplier-invoices-db.ts';
import type { PaymentRequestsDb } from '../payment-requests-db.ts';
import { notUsed } from './not-used.ts';
import { messagesNotUsed } from './messages-not-used.ts';
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', { branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true });
const supplierInvoicesNotUsed = notUsed<SupplierInvoicesDb>('supplier invoices', {
  supplierInvoices: true, getSupplierInvoice: true, purchaseOrdersToInvoice: true, purchaseOrderForInvoice: true,
  recordSupplierInvoice: true, decideSupplierInvoice: true,
  supplierInvoiceCopies: true, supplierInvoiceCopyContent: true, addSupplierInvoiceCopy: true,
});
const paymentRequestsNotUsed = notUsed<PaymentRequestsDb>('payment requests', {
  paymentRequests: true, getPaymentRequest: true, supplierInvoicesToPay: true, raisePaymentRequest: true,
  decidePaymentRequest: true, markPaymentRequestPaid: true, paymentChanges: true, getPaymentChange: true,
  requestPaymentChange: true, decidePaymentChange: true,
  supplierStatements: true, getSupplierStatement: true, recordSupplierStatement: true,
  recurringPayments: true, getRecurringPayment: true, setRecurringPayment: true, retireRecurringPayment: true,
  payablesCalendar: true,
  expenseCategories: true, setExpenseCategory: true, retireExpenseCategory: true, costCentres: true,
  costCentreDepartments: true, setCostCentre: true, retireCostCentre: true,
  paymentProofs: true, paymentProofContent: true, addPaymentProof: true,
  budgets: true, getBudget: true, paymentRequestBudget: true, paymentRequestSplit: true, setPaymentSplit: true, importCostCentres: true, costCentreImports: true, recordPaymentPart: true, voidPaymentPart: true, paymentRequestParts: true, paymentsOverview: true, paymentsApprovalsWaiting: true, paymentsBreakdown: true, expenseAlerts: true, paymentReminders: true, markPaymentRemindersRead: true, secondApprovalLimit: true, setSecondApprovalLimit: true, paymentSecondApprovals: true, decideSecondApproval: true, purchaseBudgets: true, setPurchaseBudget: true, proposeBudget: true, decideBudget: true,
  pettyCashBoxes: true, getPettyCashBox: true, proposePettyCashBox: true, decidePettyCashBox: true, recordPettyCashSpend: true,
  voidPettyCashSpend: true, pettyCashReceipts: true, pettyCashReceiptContent: true, pettyCashTopUps: true,
  raisePettyCashTopUp: true, decidePettyCashTopUp: true, pettyCashKeepers: true, pettyCashSpendLists: true,
});

const TOKEN = 'ef'.repeat(32);
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ITEM = '01936f00-0000-7000-8000-000000004111';
const BAG = '01936f00-0000-7000-8000-000000004226';
const STAMP = '01936f00-0000-7000-8000-0000000f1601';
const D1 = '01936f00-0000-7000-8000-0000000f1602';

const VALUE_ROW: ValuationRow = {
  facility_id: WAREHOUSE, facility_code: 'WH-001', item_id: ITEM, code: 'RM-RICE', item_kind: 'raw_ingredient',
  base_unit_key: 'kg', name_en: 'Rice', name_ar: 'أرز', item_status: 'active', on_hand: '120', value_minor: 98000,
  unit_cost: '816.666667', has_cost: true, cost_decision_id: STAMP, as_of_cost_entry_id: '42',
  updated_at: '2026-12-16T08:00:00+00:00',
};

const LOSS_ROW: LossRow = {
  facility_id: WAREHOUSE, facility_code: 'WH-001', item_id: ITEM, code: 'RM-RICE', name_en: 'Rice', name_ar: 'أرز',
  base_unit_key: 'kg', reason: 'waste', entries: 2, base_quantity: '2.5', value_minor: 1250, unpriced_base_quantity: '0',
};
const VALUE_ON_ROW: ValueOnRow = {
  facility_id: WAREHOUSE, facility_code: 'WH-001', item_id: ITEM, code: 'RM-RICE', item_kind: 'raw_ingredient',
  name_en: 'Rice', name_ar: 'أرز', base_unit_key: 'kg', on_hand: '98', value_minor: 49000, has_cost: true,
};

type Call = { method: string; actor: string; args: unknown[] };

const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});

const preferencesNotUsed = notUsed<PreferencesDb>('preferences', { myPreferences: true, saveMyPreference: true });
const capabilitiesNotUsed = notUsed<CapabilitiesDb>('capabilities', {
  listCapabilities: true, capabilityHistory: true, setCapabilityState: true,
});
const rolesNotUsed = notUsed<RolesDb>('roles', {
  listRoles: true, roleHistory: true, createRole: true, renameRole: true, changeRolePermissions: true,
  retireRole: true, listPeople: true, grantRole: true, revokeRole: true,
});
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
const itemsNotUsed = notUsed<ItemsDb>('items', {
  listItems: true, getItem: true, itemHistory: true, createItem: true, amendItem: true,
  changeItemStatus: true, addItemUnit: true, retireItemUnit: true, importItems: true,
  itemBarcodeHistory: true, setItemBarcode: true, clearItemBarcode: true, findItemByScan: true,
});
const suppliersNotUsed = notUsed<SuppliersDb>('suppliers', {
  listSuppliers: true, getSupplier: true, supplierHistory: true, itemSuppliers: true, createSupplier: true,
  amendSupplier: true, changeSupplierStatus: true, setSupplierContact: true, addSupplierItem: true,
  amendSupplierItem: true, retireSupplierItem: true, importSuppliers: true,
});
const transferPricesNotUsed = notUsed<TransferPricesDb>('transfer prices', {
  listTransferPrices: true, itemTransferPrices: true, transferPriceHistory: true, setTransferPrice: true,
  withdrawTransferPrice: true,
});
const facilitiesNotUsed = notUsed<FacilitiesDb>('facilities', {
  listFacilities: true, getFacility: true, facilityHistory: true, createFacility: true, amendFacility: true,
  setFacilityArea: true, changeFacilityStatus: true,
});
const stockNotUsed = notUsed<StockDb>('stock', {
  stockOnHand: true, stockHistory: true, getStockDecision: true, recordStockAdjustment: true, recordStockCount: true,
  reverseStockDecision: true, importOpeningStock: true, openingStockImports: true,
});
const notificationsNotUsed = notUsed<NotificationsDb>('notifications', {
  listNotifications: true, countUnreadNotifications: true, markNotificationsRead: true,
});
const purchaseOrdersNotUsed = notUsed<PurchaseOrdersDb>('purchase orders', {
  purchaseOrders: true, getPurchaseOrder: true, purchaseLimitHistory: true, purchaseSuggestions: true, raisePurchaseOrder: true,
  decidePurchaseOrder: true, receivePurchaseOrder: true, reversePurchaseReceipt: true,
  supplierReturnable: true, supplierReturns: true, returnToSupplier: true, setPurchaseLimit: true,
  clearPurchaseLimit: true,
});
const orderingSetupNotUsed = notUsed<OrderingSetupDb>('ordering setup', {
  replenishmentSources: true, replenishmentSourceHistory: true, orderCutoffs: true, orderCutoffHistory: true,
  parLevels: true, parLevelHistory: true, setReplenishmentSource: true, clearReplenishmentSource: true,
  setOrderCutoff: true, clearOrderCutoff: true, setParLevel: true, clearParLevel: true,
});
const branchOrdersNotUsed = notUsed<BranchOrdersDb>('branch orders', {
  branchOrders: true, getBranchOrder: true, branchOrderCatalogue: true, branchOrderQuickFill: true, placeBranchOrder: true, changeBranchOrder: true,
  approveBranchOrder: true, rejectBranchOrder: true, cancelBranchOrder: true, dispatchBranchOrder: true,
  receiveBranchOrder: true, reverseBranchOrderDispatch: true, reverseBranchOrderReceipt: true, addDeliveryPhoto: true, deliveryPhotos: true, deliveryPhotoContent: true,
});
const branchOrderReportsNotUsed = notUsed<BranchOrderReportsDb>('branch order reports', {
  branchOrderItemSummary: true, branchOrderBranchTotals: true, branchScorecard: true, branchScores: true,
});
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
});
const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});

/** A costing database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<CostingDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof CostingDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'stockValuation') return [VALUE_ROW];
    if (method === 'stockCostHistory') return [];
    if (method === 'stockLosses') return [LOSS_ROW];
    if (method === 'stockValueOn') return [VALUE_ON_ROW];
    if (method === 'recipeCosts' || method === 'productionUsageCost') return [];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  return {
    calls,
    signIn: async () => { throw new Error('not used'); },
    signOut: async () => { throw new Error('not used'); },
    resolveSession: async () => session,
    viewer: async () => { throw new Error('not used'); },
    ...maintenanceNotUsed,
    ...booksNotUsed,
    ...staffNotUsed,
    ...deliveriesNotUsed,
    ...cashPurchasesNotUsed,
    ...itemsNotUsed,
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...suppliersNotUsed,
    ...transferPricesNotUsed,
    ...facilitiesNotUsed,
    ...stockNotUsed,
    ...notificationsNotUsed,
    ...stockAlertsNotUsed,
    ...purchaseOrdersNotUsed,
    ...orderingSetupNotUsed,
    ...branchOrdersNotUsed,
    ...branchOrderReportsNotUsed,
    ...productionNotUsed,
    ...lotsNotUsed,
    ...tillSalesNotUsed,
    ...homeNotUsed,
    stockValuation: record('stockValuation') as CostingDb['stockValuation'],
    stockCostHistory: record('stockCostHistory') as CostingDb['stockCostHistory'],
    setStockCost: record('setStockCost') as CostingDb['setStockCost'],
    stockLosses: record('stockLosses') as CostingDb['stockLosses'],
    stockValueOn: record('stockValueOn') as CostingDb['stockValueOn'],
    recipeCosts: record('recipeCosts') as CostingDb['recipeCosts'],
    productionUsageCost: record('productionUsageCost') as CostingDb['productionUsageCost'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/costing';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const SET = {
  decision_id: D1, facility_id: WAREHOUSE, item_unit_id: BAG, price_minor: 4000, expected_decision_id: STAMP,
  reason: 'Supplier price list, December.',
};

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor ---------------------------------------------------------------

test('CONTROL: a cost is set as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(ACCOUNTANT);
  const forged = { ...SET, actor_id: MANAGER, p_actor_id: MANAGER, actor: MANAGER, person_id: MANAGER };
  const response = await costing(post('/costs', forged, { ...auth, 'x-actor-id': MANAGER }), deps(db));
  assert.equal(response.status, 200);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0]!.method, 'setStockCost');
  assert.equal(db.calls[0]!.actor, ACCOUNTANT, 'acted as the token\'s person');
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(MANAGER), 'passed no forged id');
});

test('every costing read asks as the signed-in person, at the facility asked', async () => {
  for (const [method, path] of [['stockValuation', ''], ['stockCostHistory', `/items/${ITEM}`],
    ['stockLosses', '/losses?from=2026-12-01&to=2027-01-01&'], ['stockValueOn', '/on?day=2026-12-15&'],
    ['recipeCosts', '/recipes'], ['productionUsageCost', '/usage?from=2026-12-01&to=2027-01-01&']] as const) {
    const db = fakeDb(ACCOUNTANT);
    const response = await costing(get(`${path}${path.endsWith('&') ? '' : '?'}facility_id=${WAREHOUSE}&actor_id=${MANAGER}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(MANAGER), path);
    assert.match(JSON.stringify(db.calls[0]!.args), new RegExp(WAREHOUSE), `${path} passed the facility`);
  }
});

test('without a session nothing reaches a costing route', async () => {
  for (const request of [get('', {}), get(`/items/${ITEM}`, {}), post('/costs', SET, {})]) {
    const db = fakeDb(null);
    const response = await costing(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('a cost calls its route with the request\'s fields, each in its place', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await costing(post('/costs', { ...SET, item_id: ITEM, value_minor: 1 }), deps(db));
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, facilityId: WAREHOUSE, itemUnitId: BAG, priceMinor: 4000, expectedDecisionId: STAMP,
    reason: 'Supplier price list, December.',
  }], 'nothing else on the body travels');
  assert.deepEqual(await response.json(), { status: 'ok', decision_id: D1 });
});

test('a first cost states that the form read none, and a cost of nothing is a cost', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await costing(post('/costs', { ...SET, expected_decision_id: null, price_minor: 0 }), deps(db));
  assert.equal(response.status, 200);
  const args = db.calls[0]!.args[0] as { expectedDecisionId: unknown; priceMinor: unknown };
  assert.deepEqual([args.expectedDecisionId, args.priceMinor], [null, 0]);
});

test('the valuation is read at a facility or organisation-wide; the cost card pages by its entry', async () => {
  const here = fakeDb(ACCOUNTANT);
  const answer = await json(await costing(get(`?facility_id=${WAREHOUSE}`), deps(here)));
  assert.deepEqual(here.calls[0]!.args, [WAREHOUSE]);
  const row = answer['values'][0];
  assert.deepEqual([row.on_hand, row.value_minor, row.unit_cost], ['120', 98000, '816.666667'],
    'a quantity and a unit cost come back as text, a value as whole halalas');

  const everywhere = fakeDb(ACCOUNTANT);
  await costing(get(''), deps(everywhere));
  assert.deepEqual(everywhere.calls[0]!.args, [null], 'with no facility the valuation is asked organisation-wide');

  const card = fakeDb(ACCOUNTANT);
  await costing(get(`/items/${ITEM}?facility_id=${WAREHOUSE}&before=42&limit=20`), deps(card));
  assert.deepEqual(card.calls[0]!.args, [{ facilityId: WAREHOUSE, itemId: ITEM, beforeEntryId: '42', limit: 20 }]);

  const first = fakeDb(ACCOUNTANT);
  await costing(get(`/items/${ITEM}`), deps(first));
  assert.deepEqual(first.calls[0]!.args, [{ facilityId: null, itemId: ITEM, beforeEntryId: null, limit: 100 }],
    'with no facility the edge asks with none, and 0033 refuses it');
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  for (const request of [
    get('/x'), get('/items'), get(`/items/${ITEM}/x`), get('/costs'), get(`/${ITEM}`),
    post('', SET), post('/costs/x', SET), post(`/items/${ITEM}`, SET), post('/cost', SET),
  ]) {
    const db = fakeDb(ACCOUNTANT);
    const response = await costing(request, deps(db));
    assert.equal(response.status, 404, `${request.method} ${new URL(request.url).pathname}`);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  const del = await costing(new Request(`${base}/costs`, { method: 'DELETE', headers: auth }), deps(fakeDb(ACCOUNTANT)));
  assert.equal(del.status, 405, 'there is no delete: a cost is set again');
});

// --- shape -------------------------------------------------------------------

test('a malformed costing field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[Request, string]> = [
    [get('?facility_id=nope'), 'facility_id'],
    [get('/items/not-a-uuid'), 'item_id'],
    [get(`/items/${ITEM}?before=0`), 'before'],
    [get(`/items/${ITEM}?before=x`), 'before'],
    [get(`/items/${ITEM}?before=99999999999999999999`), 'before'],
    [get(`/items/${ITEM}?limit=501`), 'limit'],
    [post('/costs', { ...SET, decision_id: 'x' }), 'decision_id'],
    // A cost names its facility: never null, never left out.
    [post('/costs', without(SET, 'facility_id')), 'facility_id'],
    [post('/costs', { ...SET, facility_id: null }), 'facility_id'],
    [post('/costs', without(SET, 'item_unit_id')), 'item_unit_id'],
    // Money is whole halalas: not text, not a fraction, not missing.
    [post('/costs', without(SET, 'price_minor')), 'price_minor'],
    [post('/costs', { ...SET, price_minor: '4000' }), 'price_minor'],
    [post('/costs', { ...SET, price_minor: 40.5 }), 'price_minor'],
    [post('/costs', { ...SET, price_minor: null }), 'price_minor'],
    [post('/costs', { ...SET, price_minor: 2 ** 53 }), 'price_minor'],
    // Empty is not none: a stamp field never filled must not pass for a read absence.
    [post('/costs', without(SET, 'expected_decision_id')), 'expected_decision_id'],
    [post('/costs', { ...SET, expected_decision_id: '' }), 'expected_decision_id'],
    [post('/costs', without(SET, 'reason')), 'reason'],
    [post('/costs', { ...SET, reason: 'x'.repeat(501) }), 'reason'],
    [post('/costs', 'not json'), 'body'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ACCOUNTANT);
    const response = await costing(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('a cost is a form: past 8 KiB is 413', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await costing(post('/costs', { ...SET, reason: 'x'.repeat(9000) }), deps(db));
  assert.equal(response.status, 413);
  assert.deepEqual(db.calls, []);
});

// --- refusals ------------------------------------------------------------------

test('each kind of costing refusal is answered as the person can act on it', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'stock_cost_decision_pkey', null, 'Read erp.stock_cost_history() to confirm.'), 409, 'already_recorded'],
    [new Refusal('23001', 'the cost of RM-RICE here has been set since it was read', 'stock_cost_stale', null, 'Reload it and set the cost again.'), 409, 'stale'],
    [new Refusal('23001', 'person may not write on capability inventory.costing here', null, null, null), 403, 'forbidden'],
    [new Refusal('23001', 'facility BR-001 is a branch, and holds no stock to cost', 'stock_facility_holds_no_stock', null, null), 422, 'refused'],
    [new Refusal('23514', 'a cost is a whole number of halalas', 'stock_cost_decision_price_is_minor_units', null, null), 422, 'invalid'],
    [new Refusal('23514', 'a cost states why it was set', 'stock_cost_decision_reason_is_stated', null, null), 422, 'invalid'],
    [new Refusal('P0002', `no conversion ${BAG}`, 'item_unit_exists', null, null), 404, 'not_found'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { setStockCost: async () => { throw refusal; } });
    const response = await costing(post('/costs', SET), deps(db));
    assert.equal(response.status, http, refusal.message);
    const answer = await json(response);
    assert.equal(answer['status'], status, refusal.message);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    if (refusal.hint !== null) assert.equal(answer['hint'], refusal.hint);
  }
});

test('CONTROL: only the route\'s own retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "stock_cost_decision_pkey"',
    'stock_cost_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  const db = fakeDb(ACCOUNTANT, { setStockCost: async () => { throw native; } });
  const response = await costing(post('/costs', SET), deps(db));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    status: 'conflict', message: 'a value that must be unique is already in use', constraint: 'stock_cost_decision_pkey',
  }, 'a native collision is a conflict, in the edge\'s words, with no row printed');
});

test('a cost card without a facility says so; an error says nothing', async () => {
  const unnamed = new Refusal('22023', 'stock is held at a facility: choose one', 'stock_facility_required', null, null);
  const none = await costing(get(`/items/${ITEM}`), deps(fakeDb(ACCOUNTANT, { stockCostHistory: async () => { throw unnamed; } })));
  assert.equal(none.status, 422);
  assert.equal((await json(none))['constraint'], 'stock_facility_required');

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.stock_value" does not exist');
    const response = await costing(get(`?facility_id=${WAREHOUSE}`),
      deps(fakeDb(ACCOUNTANT, { stockValuation: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

// --- losses and the value on a day (0040, ADR-0050) ----------------------------

test('losses pass their period and facility, organisation-wide with none, and answer halalas as numbers', async () => {
  const here = fakeDb(ACCOUNTANT);
  const answer = await json(await costing(get(`/losses?from=2026-12-01&to=2027-01-01&facility_id=${WAREHOUSE}`), deps(here)));
  assert.deepEqual(here.calls.map((c) => [c.method, c.args]),
    [['stockLosses', [{ facilityId: WAREHOUSE, from: '2026-12-01', to: '2027-01-01' }]]]);
  assert.deepEqual(answer, { status: 'ok', losses: [LOSS_ROW] });
  assert.equal(typeof answer['losses'][0]!['value_minor'], 'number');
  assert.equal(answer['losses'][0]!['base_quantity'], '2.5', 'a quantity is decimal text');
  const everywhere = fakeDb(ACCOUNTANT);
  await costing(get('/losses?from=2026-12-01&to=2027-01-01'), deps(everywhere));
  assert.deepEqual(everywhere.calls[0]!.args, [{ facilityId: null, from: '2026-12-01', to: '2027-01-01' }]);
});

test('the value on a day passes its day as calendar text and its facility, and never defaults the day', async () => {
  const db = fakeDb(ACCOUNTANT);
  const answer = await json(await costing(get(`/on?day=2026-12-15&facility_id=${WAREHOUSE}`), deps(db)));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['stockValueOn', [WAREHOUSE, '2026-12-15']]]);
  assert.deepEqual(answer, { status: 'ok', values: [VALUE_ON_ROW] });
  for (const [path, field] of [
    ['/on', 'day'], ['/on?day=', 'day'], ['/on?day=2026-02-30', 'day'], ['/on?day=2026-12-15T00:00:00Z', 'day'],
    ['/losses?to=2027-01-01', 'from'], ['/losses?from=2026-12-01', 'to'], ['/losses?from=2026-12-01&to=2026-13-01', 'to'],
  ] as const) {
    const none = fakeDb(ACCOUNTANT);
    const r = await costing(get(path), deps(none));
    assert.equal(r.status, 400, path);
    assert.equal((await json(r))['field'], field, path);
    assert.equal(none.calls.length, 0, `${path}: nothing reached the database`);
  }
  const extra = await costing(get('/losses/x?from=2026-12-01&to=2027-01-01'), deps(fakeDb(ACCOUNTANT)));
  assert.equal(extra.status, 404);
});

// --- recipe costs and usage in money (0130) ----------------------------------

test('recipe costs and usage are asked at the facility named, and usage for the two days stated', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await costing(get(`/recipes?facility_id=${WAREHOUSE}`), deps(db))).status, 200);
  assert.equal((await costing(get(`/usage?facility_id=${WAREHOUSE}&from=2026-12-01&to=2027-01-01`), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['recipeCosts', [WAREHOUSE]],
    ['productionUsageCost', [{ facilityId: WAREHOUSE, from: '2026-12-01', to: '2027-01-01' }]],
  ]);
});

test('a usage period is never defaulted: a missing, moment-shaped or impossible day is a 400 naming it', async () => {
  for (const [query, field] of [['from=2026-12-01', 'to'], ['to=2027-01-01', 'from'],
    ['from=2026-12-01T00:00:00Z&to=2027-01-01', 'from'], ['from=2026-12-01&to=2026-02-30', 'to']] as const) {
    const db = fakeDb(ACCOUNTANT);
    const response = await costing(get(`/usage?facility_id=${WAREHOUSE}&${query}`), deps(db));
    assert.equal(response.status, 400, query);
    assert.match(JSON.stringify(await json(response)), new RegExp(field), query);
    assert.equal(db.calls.length, 0, `${query} reached the database`);
  }
});

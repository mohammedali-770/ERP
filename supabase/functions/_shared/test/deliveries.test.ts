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
import type { ChangeLogDb } from '../change-log-db.ts';
import type { PurchaseOrdersDb } from '../purchase-orders-db.ts';
import type { OrderingSetupDb } from '../ordering-setup-db.ts';
import type { BranchOrdersDb } from '../branch-orders-db.ts';
import type { BranchOrderReportsDb } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import { deliveries } from '../deliveries.ts';
import { Refusal } from '../refusal.ts';
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { SupplierInvoicesDb } from '../supplier-invoices-db.ts';
import type { PaymentRequestsDb } from '../payment-requests-db.ts';
import { notUsed } from './not-used.ts';
import { messagesNotUsed } from './messages-not-used.ts';
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
import type {
  DeliveriesDb, DeliveryBoardRow, DriverPerformanceRow, DriverRouteRow, MyDeliveryRow, PickingLine,
} from '../deliveries-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', {
  branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true,
});
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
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
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WORKER = '01936f00-0000-7000-8000-000000000901';
type Call = { method: string; actor: string; args: unknown[] };

const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});
const preferencesNotUsed = notUsed<PreferencesDb>('preferences', { myPreferences: true, saveMyPreference: true });
const capabilitiesNotUsed = notUsed<CapabilitiesDb>('capabilities', {
  listCapabilities: true, capabilityHistory: true, setCapabilityState: true,
});
const rolesNotUsed = notUsed<RolesDb>('roles', {
  listRoles: true, roleHistory: true, createRole: true, renameRole: true, changeRolePermissions: true,
  retireRole: true, listPeople: true, grantRole: true, revokeRole: true,
});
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
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});


const D1 = '01936f00-0000-7000-8000-0000000f8001';
const ORDER = '01936f00-0000-7000-8000-0000000f8011';
const OTHER_ORDER = '01936f00-0000-7000-8000-0000000f8012';
const DRIVER = '01936f00-0000-7000-8000-0000000e8001';
const DISPATCHER = MANAGER;
const WAREHOUSE = '01936f00-0000-7000-8000-000000000301';
const BRANCH_TWO = '01936f00-0000-7000-8000-000000000402';
const STAMP = '01936f00-0000-7000-8000-0000000f8021';

const ROUTE_ROW: DriverRouteRow = {
  driver_id: DRIVER, employee_number: '1200', full_name_en: 'Test Driver One', full_name_ar: 'سائق', route_decision_id: STAMP,
  stops: [{ stop_no: 1, branch_id: BRANCH, code: 'BR-001', name_en: 'Branch one', name_ar: 'الفرع الأول' }],
};
const BOARD_ROW: DeliveryBoardRow = {
  branch_order_id: ORDER, number: 'WH-0001', order_state: 'approved', for_date: '2026-12-18', supplier_id: WAREHOUSE,
  supplier_code: 'WH-001', branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Branch one', branch_name_ar: 'الفرع الأول',
  driver_id: DRIVER, driver_name_en: 'Test Driver One', driver_name_ar: 'سائق', run_date: '2026-12-18', stop_no: 1,
  delivery_state: 'assigned', loaded_at: null, delivered_at: null, as_of_decision_id: STAMP,
};
const PICK_ROW: PickingLine = {
  item_id: ORDER, item_code: 'RICE-01', item_name_en: 'Rice', item_name_ar: 'أرز', item_unit_id: STAMP, unit_key: 'carton',
  quantity: '2.5', orders: '2',
};
const MINE_ROW: MyDeliveryRow = {
  branch_order_id: ORDER, number: 'WH-0001', order_state: 'dispatched', supplier_id: WAREHOUSE, supplier_code: 'WH-001',
  supplier_name_en: 'Warehouse', supplier_name_ar: 'المستودع', branch_id: BRANCH, branch_code: 'BR-001',
  branch_name_en: 'Branch one', branch_name_ar: 'الفرع الأول', address_en: null, address_ar: null, stop_no: 1,
  delivery_state: 'loaded', loaded_at: '2026-12-18T06:10:00+03:00', delivered_at: null, lines: [],
};
const PERFORMANCE_ROW: DriverPerformanceRow = {
  driver_id: DRIVER, full_name_en: 'Test Driver One', full_name_ar: 'سائق', stops: '4', loaded: '4', delivered: '3',
  with_differences: '1', average_minutes: 42,
};

/** A deliveries database that records every call, signed in as `person`. */
function fakeDb(person: string | null, fail: Error | null = null): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  const record = (method: string) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (fail !== null) throw fail;
  };
  const read = <T>(method: string, answer: T) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (fail !== null) throw fail;
    return answer;
  };
  const d: DeliveriesDb = {
    driverRoutes: read('driverRoutes', [ROUTE_ROW]),
    deliveryBoard: read('deliveryBoard', [BOARD_ROW]),
    pickingSheet: read('pickingSheet', [PICK_ROW]),
    myDeliveries: read('myDeliveries', [MINE_ROW]),
    driverPerformance: read('driverPerformance', [PERFORMANCE_ROW]),
    setDriverRoute: record('setDriverRoute'),
    assignDelivery: record('assignDelivery'),
    unassignDelivery: record('unassignDelivery'),
    markDelivery: record('markDelivery'),
  };
  return {
    calls,
    signIn: async () => { throw new Error('not used'); },
    signOut: async () => { throw new Error('not used'); },
    resolveSession: async () => session,
    viewer: async () => { throw new Error('not used'); },
    ...itemsNotUsed,
    ...messagesNotUsed,
    ...maintenanceNotUsed,
    ...booksNotUsed,
    ...staffNotUsed,
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    ...changeLogNotUsed,
    ...costingNotUsed,
    ...homeNotUsed,
    ...tillSalesNotUsed,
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
    ...cashPurchasesNotUsed,
    ...branchStockNotUsed,
    ...d,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/deliveries';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (path: string, query = '', headers: Record<string, string> = auth) =>
  new Request(`${base}${path}${query === '' ? '' : `?${query}`}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

const POSITION = { latitude: '24.7136', longitude: '46.6753', accuracy_m: '12.5' };
const ROUTE = { decision_id: D1, expected_decision_id: STAMP, branch_ids: [BRANCH, BRANCH_TWO], note: null };
const ASSIGN = { decision_id: D1, facility_id: WAREHOUSE, driver_id: DRIVER, run_date: '2026-12-18', stop_no: null, note: null };
const WRITES: Array<[string, string, Record<string, unknown>]> = [
  ['setDriverRoute', `/routes/${DRIVER}`, ROUTE],
  ['assignDelivery', `/orders/${ORDER}/assign`, ASSIGN],
  ['unassignDelivery', `/orders/${ORDER}/unassign`, { decision_id: D1, facility_id: null, note: 'Van broke down.' }],
  ['markDelivery', `/orders/${ORDER}/loaded`, { decision_id: D1 }],
  ['markDelivery', `/orders/${ORDER}/delivered`, { decision_id: D1, position: POSITION }],
];

// --- the actor ---------------------------------------------------------------

test('CONTROL: every write is made as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(DRIVER);
    const response = await deliveries(post(path, { ...body, actor_id: ADMIN, person_id: ADMIN, driver: ADMIN },
      { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method, path);
    assert.equal(db.calls[0]!.actor, DRIVER, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), path);
  }
});

test('the driver\'s own stops are the token\'s, whatever the query names', async () => {
  const db = fakeDb(DRIVER);
  const response = await deliveries(get('/mine', `run_date=2026-12-18&driver_id=${ADMIN}&actor_id=${ADMIN}`), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', stops: [MINE_ROW] });
  assert.deepEqual(db.calls, [{ method: 'myDeliveries', actor: DRIVER, args: ['2026-12-18'] }]);
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  for (const path of ['/routes', '/board', '/picking', '/mine', '/performance']) {
    assert.equal((await deliveries(get(path, 'run_date=2026-12-18', {}), deps(db))).status, 401, path);
  }
  for (const [, path, body] of WRITES) assert.equal((await deliveries(post(path, body, {}), deps(db))).status, 401, path);
  assert.deepEqual(db.calls, []);
});

test('an unknown path is 404, and nothing is asked', async () => {
  const db = fakeDb(DISPATCHER);
  for (const path of ['', '/route', `/routes/${DRIVER}`, '/orders', `/orders/${ORDER}`, '/mine/x']) {
    assert.equal((await deliveries(get(path, 'run_date=2026-12-18'), deps(db))).status, 404, path);
  }
  for (const path of ['', '/routes', `/routes/${DRIVER}/clear`, '/orders', `/orders/${ORDER}`, `/orders/${ORDER}/receive`,
    `/orders/${ORDER}/assign/x`, '/mine', '/board']) {
    assert.equal((await deliveries(post(path, ASSIGN), deps(db))).status, 404, path);
  }
  assert.deepEqual(db.calls, []);
});

// --- the reads -----------------------------------------------------------------

test('the reads ask what the query states, at the facility asked or organisation-wide', async () => {
  const db = fakeDb(DISPATCHER);
  assert.deepEqual(await json(await deliveries(get('/routes'), deps(db))), { status: 'ok', drivers: [ROUTE_ROW] });
  await deliveries(get('/routes', `facility_id=${WAREHOUSE}`), deps(db));
  assert.deepEqual(await json(await deliveries(get('/board', `facility_id=${WAREHOUSE}&run_date=2026-12-18`), deps(db))),
    { status: 'ok', orders: [BOARD_ROW] });
  await deliveries(get('/board', 'run_date=2026-12-18'), deps(db));
  assert.deepEqual(await json(await deliveries(get('/picking', `driver_id=${DRIVER}&run_date=2026-12-18`), deps(db))),
    { status: 'ok', lines: [PICK_ROW] });
  assert.deepEqual(await json(await deliveries(get('/performance', 'from=2026-12-01&to=2027-01-01'), deps(db))),
    { status: 'ok', drivers: [PERFORMANCE_ROW] });
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['driverRoutes', [null]],
    ['driverRoutes', [WAREHOUSE]],
    ['deliveryBoard', [WAREHOUSE, '2026-12-18']],
    ['deliveryBoard', [null, '2026-12-18']],
    ['pickingSheet', [null, DRIVER, '2026-12-18']],
    ['driverPerformance', ['2026-12-01', '2027-01-01']],
  ]);
});

test('a day is stated as calendar text, never defaulted to the edge\'s today', async () => {
  const cases: Array<[string, string, string]> = [
    ['/board', '', 'run_date'],
    ['/board', 'run_date=2026-12-18T00:00:00%2B03:00', 'run_date'],
    ['/mine', 'run_date=2026-02-30', 'run_date'],
    ['/picking', `driver_id=${DRIVER}`, 'run_date'],
    ['/picking', 'run_date=2026-12-18', 'driver_id'],
    ['/performance', 'from=2026-12-01', 'to'],
    ['/performance', 'to=2026-12-01', 'from'],
    ['/board', 'run_date=2026-12-18&facility_id=WH-001', 'facility_id'],
  ];
  for (const [path, query, field] of cases) {
    const db = fakeDb(DISPATCHER);
    const response = await deliveries(get(path, query), deps(db));
    assert.equal(response.status, 400, `${path}?${query}`);
    assert.equal((await json(response))['field'], field, `${path}?${query}`);
    assert.deepEqual(db.calls, []);
  }
});

// --- a usual route -------------------------------------------------------------

test('a route is stated whole, its driver named only in the path', async () => {
  const db = fakeDb(DISPATCHER);
  const response = await deliveries(post(`/routes/${DRIVER}`, { ...ROUTE, driver_id: ADMIN }), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, driver_id: DRIVER });
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, driverId: DRIVER, expectedDecisionId: STAMP, branchIds: [BRANCH, BRANCH_TWO], note: null,
  });
  await deliveries(post(`/routes/${DRIVER}`, { decision_id: D1, expected_decision_id: null, branch_ids: [] }), deps(db));
  assert.deepEqual(db.calls[1]!.args[0], { decisionId: D1, driverId: DRIVER, expectedDecisionId: null, branchIds: [], note: null },
    'empty clears it, and null says the driver never had one');
});

test('a route\'s stamp is stated and its branches are 0 to 50 uuids: anything else is a 400', async () => {
  const fiftyOne = Array.from({ length: 51 }, () => BRANCH);
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ decision_id: D1, branch_ids: [BRANCH] }, 'expected_decision_id'],
    [{ ...ROUTE, expected_decision_id: '' }, 'expected_decision_id'],
    [{ ...ROUTE, branch_ids: undefined }, 'branch_ids'],
    [{ ...ROUTE, branch_ids: BRANCH }, 'branch_ids'],
    [{ ...ROUTE, branch_ids: fiftyOne }, 'branch_ids'],
    [{ ...ROUTE, branch_ids: [BRANCH, 'BR-002'] }, 'branch_ids[1]'],
    [{ ...ROUTE, note: 7 }, 'note'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(DISPATCHER);
    const response = await deliveries(post(`/routes/${DRIVER}`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(DISPATCHER);
  assert.equal((await deliveries(post('/routes/1200', ROUTE), deps(db))).status, 400, 'a driver is a uuid, not a number');
  assert.equal((await deliveries(post(`/routes/${DRIVER}`, { ...ROUTE, branch_ids: Array.from({ length: 50 }, () => BRANCH) }), deps(db))).status, 200,
    'fifty stops pass; that they are fifty different branches is 0080\'s');
});

// --- assigning -----------------------------------------------------------------

test('an assignment states where it acts from and its stop; the order is the path', async () => {
  const db = fakeDb(DISPATCHER);
  const response = await deliveries(post(`/orders/${ORDER}/assign`, { ...ASSIGN, branch_order_id: OTHER_ORDER, state: 'loaded' }), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, branch_order_id: ORDER });
  await deliveries(post(`/orders/${ORDER}/assign`, { ...ASSIGN, facility_id: null, stop_no: 3, note: 'Back door.' }), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { decisionId: D1, facilityId: WAREHOUSE, branchOrderId: ORDER, driverId: DRIVER, runDate: '2026-12-18', stopNo: null, note: null },
    { decisionId: D1, facilityId: null, branchOrderId: ORDER, driverId: DRIVER, runDate: '2026-12-18', stopNo: 3, note: 'Back door.' },
  ]);
});

test('a missing facility or stop is a 400, never read as organisation-wide or the usual route', async () => {
  const without = (field: string): Record<string, unknown> => {
    const body: Record<string, unknown> = { ...ASSIGN };
    delete body[field];
    return body;
  };
  const cases: Array<[Record<string, unknown>, string]> = [
    [without('facility_id'), 'facility_id'],
    [{ ...ASSIGN, facility_id: '' }, 'facility_id'],
    [without('stop_no'), 'stop_no'],
    [{ ...ASSIGN, stop_no: '2' }, 'stop_no'],
    [{ ...ASSIGN, stop_no: 2.5 }, 'stop_no'],
    [without('driver_id'), 'driver_id'],
    [without('run_date'), 'run_date'],
    [{ ...ASSIGN, run_date: '2026-12-18T06:00:00+03:00' }, 'run_date'],
    [{ ...ASSIGN, run_date: '2026-02-30' }, 'run_date'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(DISPATCHER);
    const response = await deliveries(post(`/orders/${ORDER}/assign`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  for (const facility_id of [undefined, '']) {
    const db = fakeDb(DISPATCHER);
    const body: Record<string, unknown> = { decision_id: D1, facility_id, note: null };
    if (facility_id === undefined) delete body['facility_id'];
    assert.equal((await deliveries(post(`/orders/${ORDER}/unassign`, body), deps(db))).status, 400);
    assert.deepEqual(db.calls, []);
  }
});

// --- loaded and delivered ---------------------------------------------------------

test('loaded sends no position, whatever the body says; the step is the path', async () => {
  const db = fakeDb(DRIVER);
  await deliveries(post(`/orders/${ORDER}/loaded`, { decision_id: D1, position: POSITION, kind: 'delivery_delivered' }), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], { decisionId: D1, branchOrderId: ORDER, kind: 'delivery_loaded', position: null });
});

test('delivered states the phone\'s position as decimal text, or null for 0080 to refuse', async () => {
  const db = fakeDb(DRIVER);
  await deliveries(post(`/orders/${ORDER}/delivered`, { decision_id: D1, position: POSITION, kind: 'delivery_loaded' }), deps(db));
  await deliveries(post(`/orders/${ORDER}/delivered`, { decision_id: D1, position: null }), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { decisionId: D1, branchOrderId: ORDER, kind: 'delivery_delivered', position: POSITION },
    { decisionId: D1, branchOrderId: ORDER, kind: 'delivery_delivered', position: null },
  ]);
  const cases: Array<[unknown, string]> = [
    [undefined, 'position'],
    [[24.7, 46.6], 'position'],
    [{ ...POSITION, latitude: 24.7136 }, 'position.latitude'],
    [{ ...POSITION, longitude: '46,6753' }, 'position.longitude'],
    [{ latitude: '24.7136', longitude: '46.6753' }, 'position.accuracy_m'],
  ];
  for (const [position, field] of cases) {
    const d = fakeDb(DRIVER);
    const body: Record<string, unknown> = { decision_id: D1, position };
    if (position === undefined) delete body['position'];
    const response = await deliveries(post(`/orders/${ORDER}/delivered`, body), deps(d));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(d.calls, []);
  }
});

// --- refusals --------------------------------------------------------------------

test('each kind of deliveries refusal is answered as the person can act on it', async () => {
  const cases: Array<[number, Refusal, number, string]> = [
    [0, new Refusal('23505', 'decision is already recorded', 'driver_route_decision_pkey', null, null), 409, 'already_recorded'],
    [0, new Refusal('23001', 'this route has changed since it was read: read it again', 'driver_route_stale', null, null), 409, 'stale'],
    [1, new Refusal('23505', 'decision is already recorded', 'delivery_decision_pkey', null, null), 409, 'already_recorded'],
    [3, new Refusal('23505', 'decision is already recorded', 'delivery_decision_pkey', null, null), 409, 'already_recorded'],
    [1, new Refusal('23001', 'person may not write on capability ordering.driver_routes here (IAM-003)', null, null, null), 403, 'forbidden'],
    [4, new Refusal('23001', 'you are not where this branch is', 'position_outside_facility', null, null), 422, 'refused'],
    [3, new Refusal('P0002', `no delivery of ${ORDER} for you`, 'delivery_exists', null, null), 404, 'not_found'],
  ];
  for (const [index, refusal, http, status] of cases) {
    const [, path, body] = WRITES[index]!;
    const response = await deliveries(post(path, body), deps(fakeDb(DRIVER, refusal)));
    assert.equal(response.status, http, refusal.message);
    const answer = await json(response);
    assert.equal(answer['status'], status, refusal.message);
    assert.equal(answer['message'], refusal.message, 'a route\'s own words reach the person');
  }
});

test('anything else from the database is a 500 that says nothing', async () => {
  const response = await deliveries(get('/routes'), deps(fakeDb(DISPATCHER, new Error('connection reset by 10.0.0.7'))));
  assert.equal(response.status, 500);
  assert.doesNotMatch(JSON.stringify(await json(response)), /10\.0\.0\.7|connection/);
});

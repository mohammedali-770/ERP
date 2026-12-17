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
import type { BranchOrderRow, BranchOrdersDb, CatalogueRow } from '../branch-orders-db.ts';
import type { BranchOrderReportsDb } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import { base64Of, branchOrders, photoBytes, PHOTO_BODY_LIMIT } from '../branch-orders.ts';
import { PHOTO_MAX_BYTES } from '../branch-orders-db.ts';
import { Refusal } from '../refusal.ts';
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
import type { TillSalesDb } from '../till-sales-db.ts';

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const WORKER = '01936f00-0000-7000-8000-000000000901';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ORDER = '01936f00-0000-7000-8000-000000006402';
const CARTON = '01936f00-0000-7000-8000-000000004203';
const STAMP = '01936f00-0000-7000-8000-000000006303';
const D1 = '01936f00-0000-7000-8000-0000000f2601';
const HERE = { latitude: '24.71370012345', longitude: '46.6753', accuracy_m: '12.5' };

const ROW: BranchOrderRow = {
  branch_order_id: ORDER, seq: '7', number: 'WH-001-BO-20261005-0001', business_date: '2026-10-05', for_date: '2026-10-05',
  state: 'pending', branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Branch one', branch_name_ar: 'الفرع ١',
  supplier_id: WAREHOUSE, supplier_code: 'WH-001', supplier_name_en: 'Warehouse', supplier_name_ar: 'المستودع',
  line_count: 2, total_minor: 42000, currency: 'SAR', placed_by: WORKER, placed_at: '2026-10-05T05:00:00.000Z',
  as_of_decision_id: STAMP,
};
const PACK: CatalogueRow = {
  item_id: '01936f00-0000-7000-8000-000000004101', code: 'RM-CHICKEN', item_kind: 'raw_material', base_unit_key: 'kg',
  name_en: 'Chicken', name_ar: 'دجاج', item_unit_id: CARTON, unit_key: 'carton', factor: '10', price_minor: 19000, par: '30',
};

type Call = { method: string; actor: string; args: unknown[] };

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
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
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
const branchOrderReportsNotUsed = notUsed<BranchOrderReportsDb>('branch order reports', {
  branchOrderItemSummary: true, branchOrderBranchTotals: true, branchScorecard: true, branchScores: true,
});
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const preferencesNotUsed = notUsed<PreferencesDb>('preferences', {
  myPreferences: true, saveMyPreference: true,
});
const capabilitiesNotUsed = notUsed<CapabilitiesDb>('capabilities', {
  listCapabilities: true, capabilityHistory: true, setCapabilityState: true,
});
const rolesNotUsed = notUsed<RolesDb>('roles', {
  listRoles: true, roleHistory: true, createRole: true, renameRole: true, changeRolePermissions: true,
  retireRole: true, listPeople: true, grantRole: true, revokeRole: true,
});
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});
const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});

const METHODS: readonly (keyof BranchOrdersDb)[] = [
  'branchOrders', 'getBranchOrder', 'branchOrderCatalogue', 'branchOrderQuickFill', 'placeBranchOrder', 'changeBranchOrder', 'approveBranchOrder',
  'rejectBranchOrder', 'cancelBranchOrder', 'dispatchBranchOrder', 'receiveBranchOrder', 'reverseBranchOrderDispatch',
  'reverseBranchOrderReceipt', 'addDeliveryPhoto', 'deliveryPhotos', 'deliveryPhotoContent',
];

/** A branch-orders database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<BranchOrdersDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof BranchOrdersDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'branchOrders') return [ROW];
    if (method === 'getBranchOrder') return { ...ROW, lines: [], decisions: [], receipts: [] };
    if (method === 'branchOrderCatalogue') return [PACK];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-15T20:00:00+00:00' };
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
    ...itemsNotUsed,
    ...suppliersNotUsed,
    ...transferPricesNotUsed,
    ...facilitiesNotUsed,
    ...stockNotUsed,
    ...notificationsNotUsed,
    ...stockAlertsNotUsed,
    ...purchaseOrdersNotUsed,
    ...orderingSetupNotUsed,
    ...Object.fromEntries(METHODS.map((m) => [m, record(m)])) as unknown as BranchOrdersDb,
    ...branchOrderReportsNotUsed,
    ...tillSalesNotUsed,
    ...productionNotUsed,
    ...lotsNotUsed,
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    ...cashPurchasesNotUsed,
    ...homeNotUsed,
    ...costingNotUsed,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/branch-orders';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const LINES = [{ item_unit_id: CARTON, quantity: '2.5' }];
const PLACE = {
  decision_id: D1, branch_order_id: ORDER, facility_id: BRANCH, branch_id: BRANCH, supplier_id: WAREHOUSE,
  lines: LINES, note: 'For the weekend.', position: HERE,
};
const CHANGE = { decision_id: D1, facility_id: BRANCH, expected_decision_id: STAMP, lines: LINES, note: null, position: HERE };
const APPROVE = { decision_id: D1, facility_id: WAREHOUSE, expected_decision_id: STAMP, lines: null, note: null };
const REJECT = { decision_id: D1, facility_id: WAREHOUSE, note: 'Order it from the factory.' };
const CANCEL = { decision_id: D1, facility_id: BRANCH, note: 'Ordered twice.', position: HERE };
const DISPATCH = { decision_id: D1, facility_id: WAREHOUSE, note: null, override_reason: null };
const RECEIVE = {
  decision_id: D1, facility_id: BRANCH, lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '0' }], note: null,
  position: HERE,
};
const REVERSE = { decision_id: D1, facility_id: WAREHOUSE, note: 'Sent to the wrong branch.', override_reason: null };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['placeBranchOrder', '', PLACE],
  ['changeBranchOrder', `/${ORDER}/change`, CHANGE],
  ['approveBranchOrder', `/${ORDER}/approve`, APPROVE],
  ['rejectBranchOrder', `/${ORDER}/reject`, REJECT],
  ['cancelBranchOrder', `/${ORDER}/cancel`, CANCEL],
  ['dispatchBranchOrder', `/${ORDER}/dispatch`, DISPATCH],
  ['receiveBranchOrder', `/${ORDER}/receive`, RECEIVE],
  ['reverseBranchOrderDispatch', `/${ORDER}/dispatch/reverse`, REVERSE],
  ['reverseBranchOrderReceipt', `/${ORDER}/receipt/reverse`, REVERSE],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor ---------------------------------------------------------------

test('CONTROL: every branch-orders write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(WORKER);
    const forged = { ...body, actor_id: ADMIN, p_actor_id: ADMIN, actor: ADMIN, person_id: ADMIN, placed_by: ADMIN };
    const response = await branchOrders(post(path, forged, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, `${method} ${path}`);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, WORKER, `${path} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${path} passed no forged id`);
  }
});

test('every branch-orders read asks as the signed-in person, at the facility asked', async () => {
  for (const [method, path] of [
    ['branchOrders', '?'], ['getBranchOrder', `/${ORDER}?`], ['branchOrderCatalogue', `/catalogue?branch_id=${BRANCH}&supplier_id=${WAREHOUSE}&`],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchOrders(get(`${path}facility_id=${BRANCH}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, WORKER, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), path);
    assert.match(JSON.stringify(db.calls[0]!.args), new RegExp(BRANCH), `${path} passed the facility`);
  }
});

test('without a session nothing reaches a branch-orders route', async () => {
  for (const request of [get('', {}), get(`/${ORDER}`, {}), get(`/catalogue?branch_id=${BRANCH}&supplier_id=${WAREHOUSE}`, {}),
    ...WRITES.map(([, path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await branchOrders(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('each write calls its database route with the request\'s fields, each in its place', async () => {
  const reverse = { decisionId: D1, facilityId: WAREHOUSE, branchOrderId: ORDER, note: REVERSE.note, overrideReason: null };
  const expected: Record<string, unknown> = {
    '': {
      decisionId: D1, branchOrderId: ORDER, facilityId: BRANCH, branchId: BRANCH, supplierId: WAREHOUSE, lines: LINES,
      note: PLACE.note, position: HERE,
    },
    [`/${ORDER}/change`]: {
      decisionId: D1, facilityId: BRANCH, branchOrderId: ORDER, expectedDecisionId: STAMP, lines: LINES, note: null, position: HERE,
    },
    [`/${ORDER}/approve`]: { decisionId: D1, facilityId: WAREHOUSE, branchOrderId: ORDER, expectedDecisionId: STAMP, lines: null, note: null },
    [`/${ORDER}/reject`]: { decisionId: D1, facilityId: WAREHOUSE, branchOrderId: ORDER, note: REJECT.note },
    [`/${ORDER}/cancel`]: { decisionId: D1, facilityId: BRANCH, branchOrderId: ORDER, note: CANCEL.note, position: HERE },
    [`/${ORDER}/dispatch`]: { decisionId: D1, facilityId: WAREHOUSE, branchOrderId: ORDER, note: null, overrideReason: null },
    [`/${ORDER}/receive`]: {
      decisionId: D1, facilityId: BRANCH, branchOrderId: ORDER,
      lines: [{ line_no: 1, short_quantity: '0.5', damaged_quantity: '0' }], note: null, position: HERE,
    },
    [`/${ORDER}/dispatch/reverse`]: reverse,
    [`/${ORDER}/receipt/reverse`]: reverse,
  };
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN);
    const response = await branchOrders(post(path, body), deps(db));
    assert.deepEqual(db.calls[0]!.args, [expected[path]], `${method} ${path}`);
    const answer = await json(response);
    assert.equal(answer['status'], 'ok');
    assert.equal(answer['decision_id'], D1, `${path} answers with its decision id`);
  }
  const placed = await json(await branchOrders(post('', PLACE), deps(fakeDb(ADMIN))));
  assert.equal(placed['branch_order_id'], ORDER, 'a placement answers with the order\'s id too');
});

test('CONTROL: the decision and the order are the path, never the body', async () => {
  const other = '01936f00-0000-7000-8000-000000006403';
  const db = fakeDb(ADMIN);
  await branchOrders(post(`/${ORDER}/cancel`, { ...CANCEL, kind: 'order_dispatched', state: 'dispatched', branch_order_id: other }), deps(db));
  assert.equal(db.calls[0]!.method, 'cancelBranchOrder');
  assert.equal((db.calls[0]!.args[0] as { branchOrderId: string }).branchOrderId, ORDER);
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(other));
});

test('CONTROL: a line carries on only its pack and quantity; a receipt line only its number, short and damaged', async () => {
  const place = fakeDb(ADMIN);
  await branchOrders(post('', {
    ...PLACE, lines: [{ item_unit_id: CARTON, quantity: '2', price_minor: 1, amount_minor: 1, unit_key: 'kg', factor: '1' }],
  }), deps(place));
  assert.deepEqual((place.calls[0]!.args[0] as { lines: unknown }).lines, [{ item_unit_id: CARTON, quantity: '2' }],
    'no line names its own price: 0026 takes the one in force when the order was placed');
  const receive = fakeDb(ADMIN);
  await branchOrders(post(`/${ORDER}/receive`, {
    ...RECEIVE, lines: [{ line_no: 1, short_quantity: '0', damaged_quantity: '1', quantity: '9', item_unit_id: CARTON }],
  }), deps(receive));
  assert.deepEqual((receive.calls[0]!.args[0] as { lines: unknown }).lines, [{ line_no: 1, short_quantity: '0', damaged_quantity: '1' }]);
});

test('a write states where it acts from: null is the organisation, and needs no position', async () => {
  const org = fakeDb(ADMIN);
  assert.equal((await branchOrders(post('', { ...PLACE, facility_id: null, position: null }), deps(org))).status, 200);
  const args = org.calls[0]!.args[0] as { facilityId: unknown; position: unknown };
  assert.deepEqual([args.facilityId, args.position], [null, null]);
  const asStands = fakeDb(ADMIN);
  await branchOrders(post(`/${ORDER}/approve`, { ...APPROVE, lines: [{ item_unit_id: CARTON, quantity: '3' }] }), deps(asStands));
  assert.deepEqual((asStands.calls[0]!.args[0] as { lines: unknown }).lines, [{ item_unit_id: CARTON, quantity: '3' }],
    'an approval may state the lines it approves (B7)');
});

test('a quantity and a position travel as the text sent', async () => {
  for (const q of ['0.1', '0.29', '2.5', '0', '999999999999.999999', '007']) {
    const db = fakeDb(ADMIN);
    await branchOrders(post('', { ...PLACE, lines: [{ item_unit_id: CARTON, quantity: q }] }), deps(db));
    assert.deepEqual((db.calls[0]!.args[0] as { lines: unknown }).lines, [{ item_unit_id: CARTON, quantity: q }], q);
  }
  for (const p of [HERE, { latitude: '-33.8688', longitude: '151.209290000000001', accuracy_m: '0' }]) {
    const db = fakeDb(WORKER);
    await branchOrders(post('', { ...PLACE, position: { ...p, altitude: 600 } }), deps(db));
    assert.deepEqual((db.calls[0]!.args[0] as { position: unknown }).position, p, 'three decimal texts, nothing else');
  }
  const answer = await json(await branchOrders(get(`?facility_id=${BRANCH}`), deps(fakeDb(ADMIN))));
  assert.equal(answer['orders'][0].total_minor, 42000, 'the answer carries an amount as a number');
});

test('the reads pass their ids, state and facility, and page by seq', async () => {
  const rows = [ROW, { ...ROW, branch_order_id: D1, seq: '5' }];
  const paged = fakeDb(ADMIN, { branchOrders: async () => rows });
  const page = await json(await branchOrders(get(`?facility_id=${BRANCH}&state=pending&before=9&limit=2`), deps(paged)));
  assert.deepEqual(paged.calls[0]!.args, [{ facilityId: BRANCH, state: 'pending', beforeSeq: '9', limit: 2 }]);
  assert.equal(page['next_before'], '5', 'a full page names the seq the next one ends before');
  const short = await json(await branchOrders(get(`?facility_id=${BRANCH}&limit=3`),
    deps(fakeDb(ADMIN, { branchOrders: async () => rows }))));
  assert.equal(short['next_before'], null, 'CONTROL: a short page has no older one');

  const org = fakeDb(ADMIN);
  await branchOrders(get(''), deps(org));
  assert.deepEqual(org.calls[0]!.args, [{ facilityId: null, state: null, beforeSeq: null, limit: 100 }],
    'with no facility the list is asked for the organisation, which 0026 gates');

  const one = fakeDb(ADMIN);
  const o = await json(await branchOrders(get(`/${ORDER}?facility_id=${WAREHOUSE}`), deps(one)));
  assert.deepEqual(one.calls[0]!.args, [WAREHOUSE, ORDER]);
  assert.equal(o['order'].branch_order_id, ORDER);

  const form = fakeDb(WORKER);
  const c = await json(await branchOrders(get(`/catalogue?facility_id=${BRANCH}&branch_id=${BRANCH}&supplier_id=${WAREHOUSE}`), deps(form)));
  assert.deepEqual(form.calls[0]!.args, [{ facilityId: BRANCH, branchId: BRANCH, supplierId: WAREHOUSE }]);
  assert.deepEqual(c['catalogue'], [PACK]);
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  for (const request of [
    get(`/${ORDER}/approve`), get(`/${ORDER}/decisions`), get('/catalogue/x'), get(`/${ORDER}/receipt/reverse`),
    post(`/${ORDER}`, PLACE), post(`/${ORDER}/approve/x`, APPROVE), post(`/${ORDER}/pay`, REJECT), post(`/${ORDER}/decide`, REJECT),
    post(`/${ORDER}/reverse`, REVERSE), post(`/${ORDER}/receipt`, REVERSE), post(`/${ORDER}/dispatch/undo`, REVERSE),
    post(`/${ORDER}/order_cancelled`, REJECT), post('/catalogue', PLACE), post('/catalogue/cancel', CANCEL),
  ]) {
    const db = fakeDb(ADMIN);
    const response = await branchOrders(request, deps(db));
    assert.equal(response.status, 404, `${request.method} ${new URL(request.url).pathname}`);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  const del = await branchOrders(new Request(`${base}/${ORDER}`, { method: 'DELETE', headers: auth }), deps(fakeDb(ADMIN)));
  assert.equal(del.status, 405, 'there is no delete: an order is rejected or cancelled, by a decision');
});

// --- shape -------------------------------------------------------------------

test('a malformed branch-orders field is a 400 naming it, and nothing reaches the database', async () => {
  const line = (l: Record<string, unknown>) => ({ ...PLACE, lines: [{ item_unit_id: CARTON, quantity: '1', ...l }] });
  const rline = (l: Record<string, unknown>) => ({ ...RECEIVE, lines: [{ line_no: 1, short_quantity: '0', damaged_quantity: '0', ...l }] });
  const at = (p: unknown) => ({ ...PLACE, position: p });
  const cases: Array<[Request, string]> = [
    [get('?facility_id=nope'), 'facility_id'],
    [get('?limit=0'), 'limit'],
    [get('?before=0'), 'before'],
    [get(`?state=${'x'.repeat(17)}`), 'state'],
    [get('/not-a-uuid'), 'branch_order_id'],
    [get(`/${ORDER}?facility_id=nope`), 'facility_id'],
    [get(`/catalogue?supplier_id=${WAREHOUSE}`), 'branch_id'],
    [get(`/catalogue?branch_id=${BRANCH}`), 'supplier_id'],
    [post('', { ...PLACE, decision_id: 'x' }), 'decision_id'],
    [post('', without(PLACE, 'branch_order_id')), 'branch_order_id'],
    // Where a write acts from is stated: absent or empty is never read as the organisation.
    [post('', without(PLACE, 'facility_id')), 'facility_id'],
    [post('', { ...PLACE, facility_id: '' }), 'facility_id'],
    [post('', without(PLACE, 'branch_id')), 'branch_id'],
    [post('', without(PLACE, 'supplier_id')), 'supplier_id'],
    [post('', { ...PLACE, lines: [] }), 'lines'],
    [post('', { ...PLACE, lines: 'x' }), 'lines'],
    [post('', { ...PLACE, lines: [null] }), 'lines[0]'],
    [post('', line({ item_unit_id: 'carton' })), 'lines[0].item_unit_id'],
    [post('', line({ quantity: 2 })), 'lines[0].quantity'],
    [post('', line({ quantity: '1e3' })), 'lines[0].quantity'],
    [post('', line({ quantity: '-1' })), 'lines[0].quantity'],
    [post('', line({ quantity: '2,5' })), 'lines[0].quantity'],
    [post('', { ...PLACE, note: 7 }), 'note'],
    [post('', { ...PLACE, note: 'x'.repeat(501) }), 'note'],
    // A position is stated whole: present, null or three decimal texts.
    [post('', without(PLACE, 'position')), 'position'],
    [post('', at('24.7,46.6')), 'position'],
    [post('', at([24.7, 46.6, 10])), 'position'],
    [post('', at({ ...HERE, latitude: 24.7137 })), 'position.latitude'],
    [post('', at({ ...HERE, longitude: '46,6753' })), 'position.longitude'],
    [post('', at(without(HERE, 'accuracy_m'))), 'position.accuracy_m'],
    [post('', at({ ...HERE, accuracy_m: '-1' })), 'position.accuracy_m'],
    [post('', at({ ...HERE, accuracy_m: 12 })), 'position.accuracy_m'],
    [post('/not-a-uuid/change', CHANGE), 'branch_order_id'],
    [post(`/${ORDER}/change`, without(CHANGE, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/${ORDER}/change`, { ...CHANGE, expected_decision_id: null }), 'expected_decision_id'],
    [post(`/${ORDER}/change`, without(CHANGE, 'position')), 'position'],
    [post(`/${ORDER}/approve`, without(APPROVE, 'lines')), 'lines'],
    [post(`/${ORDER}/approve`, { ...APPROVE, lines: [] }), 'lines'],
    [post(`/${ORDER}/approve`, without(APPROVE, 'facility_id')), 'facility_id'],
    [post(`/${ORDER}/approve`, without(APPROVE, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/${ORDER}/reject`, without(REJECT, 'note')), 'note'],
    [post(`/${ORDER}/cancel`, without(CANCEL, 'note')), 'note'],
    [post(`/${ORDER}/cancel`, without(CANCEL, 'position')), 'position'],
    [post(`/${ORDER}/dispatch`, { ...DISPATCH, override_reason: 3 }), 'override_reason'],
    [post(`/${ORDER}/dispatch`, without(DISPATCH, 'facility_id')), 'facility_id'],
    [post(`/${ORDER}/receive`, rline({ line_no: '1' })), 'lines[0].line_no'],
    [post(`/${ORDER}/receive`, rline({ line_no: 0 })), 'lines[0].line_no'],
    [post(`/${ORDER}/receive`, rline({ line_no: 2147483648 })), 'lines[0].line_no'],
    [post(`/${ORDER}/receive`, rline({ short_quantity: 0 })), 'lines[0].short_quantity'],
    [post(`/${ORDER}/receive`, rline({ damaged_quantity: undefined })), 'lines[0].damaged_quantity'],
    [post(`/${ORDER}/receive`, without(RECEIVE, 'position')), 'position'],
    [post(`/${ORDER}/dispatch/reverse`, without(REVERSE, 'note')), 'note'],
    [post(`/${ORDER}/receipt/reverse`, without(REVERSE, 'facility_id')), 'facility_id'],
    [post('', 'not json'), 'body'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await branchOrders(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('an order, a change, an approval and a receipt are documents of up to 200 lines; the rest are forms', async () => {
  const full = Array.from({ length: 200 }, (_, i) => ({
    item_unit_id: `01936f00-0000-7000-8000-${String(i).padStart(12, '0')}`, quantity: '999999999999.999999',
  }));
  const received = Array.from({ length: 200 }, (_, i) => ({
    line_no: i + 1, short_quantity: '999999999999.999999', damaged_quantity: '999999999999.999999',
  }));
  const documents: Array<[string, Record<string, unknown>]> = [
    ['', { ...PLACE, lines: full, note: 'ب'.repeat(500) }],
    [`/${ORDER}/change`, { ...CHANGE, lines: full }],
    [`/${ORDER}/approve`, { ...APPROVE, lines: full }],
    [`/${ORDER}/receive`, { ...RECEIVE, lines: received }],
  ];
  for (const [path, body] of documents) {
    assert.ok(JSON.stringify(body).length > 8 * 1024, `${path} is past a form's limit`);
    const db = fakeDb(ADMIN);
    assert.equal((await branchOrders(post(path, body), deps(db))).status, 200, `a full document fits: ${path}`);
    const over = await branchOrders(post(path, { ...body, lines: [...(body['lines'] as unknown[]), full[0]] }), deps(fakeDb(ADMIN)));
    assert.deepEqual([over.status, (await json(over))['field']], [400, 'lines'], `201 lines is too many: ${path}`);
    const big = fakeDb(ADMIN);
    const response = await branchOrders(post(path, { ...body, padding: 'x'.repeat(64 * 1024) }), deps(big));
    assert.equal(response.status, 413, `document ${path}`);
    assert.deepEqual(big.calls, [], path);
  }
  for (const [, path, body] of WRITES.filter(([m]) => ['rejectBranchOrder', 'cancelBranchOrder', 'dispatchBranchOrder',
    'reverseBranchOrderDispatch', 'reverseBranchOrderReceipt'].includes(m))) {
    const big = fakeDb(ADMIN);
    const response = await branchOrders(post(path, { ...body, padding: 'x'.repeat(9000) }), deps(big));
    assert.equal(response.status, 413, path);
    assert.deepEqual(big.calls, [], path);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of branch-orders refusal is answered as the person can act on it', async () => {
  const retry = new Refusal('23505', 'decision is already recorded', 'branch_order_decision_pkey', null,
    'A retry of a call that already succeeded. Read erp.get_branch_order() to confirm.');
  const cases: Array<[string, string, Refusal, number, string]> = [
    ...WRITES.map(([method, path]) => [method, path, retry, 409, 'already_recorded'] as [string, string, Refusal, number, string]),
    ['placeBranchOrder', '', new Refusal('23505', `branch order ${ORDER} is already placed`, 'branch_order_placed_once', null, null), 409, 'conflict'],
    ['changeBranchOrder', `/${ORDER}/change`, new Refusal('23001', 'the order has changed since it was read', 'branch_order_stale', null, null), 409, 'stale'],
    ['approveBranchOrder', `/${ORDER}/approve`, new Refusal('23001', 'the order has changed since it was read', 'branch_order_stale', null, null), 409, 'stale'],
    ['placeBranchOrder', '', new Refusal('23001', 'person may not write on capability ordering.branch_orders here', null, null, null), 403, 'forbidden'],
    ['placeBranchOrder', '', new Refusal('23001', 'BR-001 already has an order waiting at WH-001', 'branch_order_one_pending', null, null), 422, 'refused'],
    ['placeBranchOrder', '', new Refusal('23001', 'you are 2 km from BR-001', 'position_outside_facility', null, null), 422, 'refused'],
    ['placeBranchOrder', '', new Refusal('23001', 'line 1: RM-CHICKEN is supplied by WH-001, not FA-001', 'branch_order_line_not_supplied', null, null), 422, 'refused'],
    ['approveBranchOrder', `/${ORDER}/approve`, new Refusal('23001', 'an order is approved where it is sent from', 'branch_order_acted_at_its_supplier', null, null), 422, 'refused'],
    ['cancelBranchOrder', `/${ORDER}/cancel`, new Refusal('23001', 'the order is sent: reverse its dispatch first', 'branch_order_is_sent', null, null), 422, 'refused'],
    ['dispatchBranchOrder', `/${ORDER}/dispatch`, new Refusal('23001', 'RM-CHICKEN would go below zero', 'stock_would_go_negative', null, null), 422, 'refused'],
    ['receiveBranchOrder', `/${ORDER}/receive`, new Refusal('23001', 'line 1: more short and damaged than was sent', 'branch_order_receipt_not_more_than_sent', null, null), 422, 'refused'],
    ['reverseBranchOrderDispatch', `/${ORDER}/dispatch/reverse`, new Refusal('23001', 'the order is received: reverse its receipt first', 'branch_order_is_received', null, null), 422, 'refused'],
    ['reverseBranchOrderDispatch', `/${ORDER}/dispatch/reverse`, new Refusal('23001', 'RM-CHICKEN was counted since', 'stock_reversal_counted_since', null, null), 422, 'refused'],
    ['placeBranchOrder', '', new Refusal('23514', 'a branch worker says where they are', 'position_required', null, null), 422, 'invalid'],
    ['receiveBranchOrder', `/${ORDER}/receive`, new Refusal('23514', 'a receipt states every line sent', 'branch_order_receipt_lines_are_stated', null, null), 422, 'invalid'],
    ['rejectBranchOrder', `/${ORDER}/reject`, new Refusal('23514', 'say why', 'branch_order_note_is_stated', null, null), 422, 'invalid'],
    ['placeBranchOrder', '', new Refusal('P0002', 'no transfer price', 'transfer_price_exists', null, null), 404, 'not_found'],
    ['dispatchBranchOrder', `/${ORDER}/dispatch`, new Refusal('P0002', `no branch order ${ORDER}`, 'branch_order_exists', null, null), 404, 'not_found'],
  ];
  for (const [method, path, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, , body] = WRITES.find(([, p]) => p === path)!;
    const response = await branchOrders(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    if (refusal.hint !== null) assert.equal(answer['hint'], refusal.hint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  for (const constraint of ['branch_order_decision_pkey', 'stock_decision_pkey']) {
    const native = new Refusal('23505', `duplicate key value violates unique constraint "${constraint}"`, constraint,
      'Key (decision_id)=(…) already exists.', null, false);
    const db = fakeDb(ADMIN, { dispatchBranchOrder: async () => { throw native; } });
    const response = await branchOrders(post(`/${ORDER}/dispatch`, DISPATCH), deps(db));
    assert.equal(response.status, 409, constraint);
    assert.deepEqual(await response.json(), {
      status: 'conflict', message: 'a value that must be unique is already in use', constraint,
    }, `${constraint}: a native collision is a conflict, in the edge's words, with no row printed`);
  }
});

test('a read refused for want of permission says so; an error says nothing', async () => {
  const gate = new Refusal('23001', 'person may not read on capability ordering.branch_orders here', null, null, null);
  const refused = await branchOrders(get(`?facility_id=${BRANCH}`), deps(fakeDb(WORKER, { branchOrders: async () => { throw gate; } })));
  assert.equal(refused.status, 403);
  assert.equal((await json(refused))['status'], 'forbidden');

  const elsewhere = new Refusal('P0002', `no branch order ${ORDER}`, 'branch_order_exists', null, null);
  const missing = await branchOrders(get(`/${ORDER}?facility_id=${BRANCH}`),
    deps(fakeDb(WORKER, { getBranchOrder: async () => { throw elsewhere; } })));
  assert.deepEqual([missing.status, (await json(missing))['constraint']], [404, 'branch_order_exists'],
    'another branch\'s order answers as a missing one');

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.branch_order" does not exist');
    const response = await branchOrders(get(`/${ORDER}?facility_id=${BRANCH}`),
      deps(fakeDb(ADMIN, { getBranchOrder: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

// --- quick fill (0041, ADR-0051 §1) ------------------------------------------------

test('a quick fill passes its supplier, basis and day as stated, and places nothing', async () => {
  const db = fakeDb(WORKER);
  const r = await branchOrders(get(`/quick-fill?facility_id=${BRANCH}&supplier_id=${WAREHOUSE}&basis=weekday&for_date=2026-12-17&actor_id=${ADMIN}`), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.actor, c.args]), [['branchOrderQuickFill', WORKER,
    [{ facilityId: BRANCH, supplierId: WAREHOUSE, basis: 'weekday', forDate: '2026-12-17' }]]]);
  const last = fakeDb(WORKER);
  await branchOrders(get(`/quick-fill?facility_id=${BRANCH}&supplier_id=${WAREHOUSE}&basis=last`), deps(last));
  assert.deepEqual(last.calls[0]!.args, [{ facilityId: BRANCH, supplierId: WAREHOUSE, basis: 'last', forDate: null }]);
  for (const [path, field] of [
    [`/quick-fill?supplier_id=${WAREHOUSE}`, 'basis'], [`/quick-fill?supplier_id=${WAREHOUSE}&basis=usual`, 'basis'],
    [`/quick-fill?basis=last`, 'supplier_id'], [`/quick-fill?supplier_id=${WAREHOUSE}&basis=weekday`, 'for_date'],
    [`/quick-fill?supplier_id=${WAREHOUSE}&basis=weekday&for_date=2026-02-30`, 'for_date'],
  ] as const) {
    const none = fakeDb(WORKER);
    const answer = await branchOrders(get(path), deps(none));
    assert.equal(answer.status, 400, path);
    assert.equal((await json(answer))['field'], field, path);
    assert.equal(none.calls.length, 0, path);
  }
});

// --- delivery photos (0045, ADR-0054) ------------------------------------------------

const PHOTO = '01936f00-0000-7000-8000-0000000f4501';
const RECEIPT = '01936f00-0000-7000-8000-0000000f4502';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const ADD = { photo_id: PHOTO, facility_id: BRANCH, receipt_decision_id: RECEIPT, content_type: 'image/jpeg', content_base64: base64Of(JPEG) };

test('CONTROL: a photo is added as the signed-in person, to the order in the path, with its bytes as sent', async () => {
  const other = '01936f00-0000-7000-8000-000000006403';
  const db = fakeDb(WORKER);
  const response = await branchOrders(post(`/${ORDER}/photos`, { ...ADD, branch_order_id: other, actor_id: ADMIN, seq: 1 }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', photo_id: PHOTO });
  assert.equal(db.calls[0]!.method, 'addDeliveryPhoto');
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args, [{
    photoId: PHOTO, facilityId: BRANCH, branchOrderId: ORDER, receiptDecisionId: RECEIPT, contentType: 'image/jpeg', content: JPEG,
  }], 'no seq, no other order: 0045 numbers it and the path names the order');
});

test('a photo states where it is added from, an image type, and standard base64 of 1 byte to 1 MiB', async () => {
  for (const [patch, field] of [
    [{ facility_id: undefined }, 'facility_id'], [{ content_type: 'image/gif' }, 'content_type'], [{ content_type: undefined }, 'content_type'],
    [{ content_base64: '' }, 'content_base64'], [{ content_base64: '/9j/4A' }, 'content_base64'], [{ content_base64: '/9j_4AAQ' }, 'content_base64'],
    [{ content_base64: 1234 }, 'content_base64'], [{ receipt_decision_id: 'x' }, 'receipt_decision_id'], [{ photo_id: undefined }, 'photo_id'],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchOrders(post(`/${ORDER}/photos`, { ...ADD, ...patch }), deps(db));
    assert.equal(response.status, 400, JSON.stringify(patch));
    assert.equal((await json(response))['field'], field, JSON.stringify(patch));
    assert.deepEqual(db.calls, []);
  }
  assert.equal(photoBytes({ b: base64Of(new Uint8Array(PHOTO_MAX_BYTES)) }, 'b').length, PHOTO_MAX_BYTES, 'exactly 1 MiB passes');
  assert.throws(() => photoBytes({ b: base64Of(new Uint8Array(PHOTO_MAX_BYTES + 1)) }, 'b'), 'one byte more does not');
  assert.ok(base64Of(new Uint8Array(PHOTO_MAX_BYTES)).length + 400 < PHOTO_BODY_LIMIT, 'a whole 1 MiB photo fits in the body limit');
});

test('the photos are listed where the order is read, and one comes back whole, only for its own order', async () => {
  const listed = fakeDb(WORKER);
  await branchOrders(get(`/${ORDER}/photos?facility_id=${BRANCH}`), deps(listed));
  assert.deepEqual(listed.calls.map((c) => [c.method, c.args]), [['deliveryPhotos', [BRANCH, ORDER]]]);
  const content = { photo_id: PHOTO, branch_order_id: ORDER, content_type: 'image/jpeg' as const, content: JPEG, sha256: 'ab'.repeat(32) };
  const one = await branchOrders(get(`/${ORDER}/photos/${PHOTO}?facility_id=${BRANCH}`),
    deps(fakeDb(WORKER, { deliveryPhotoContent: async () => content })));
  assert.deepEqual((await json(one))['photo'], { photo_id: PHOTO, content_type: 'image/jpeg', sha256: 'ab'.repeat(32), content_base64: base64Of(JPEG) });
  const elsewhere = await branchOrders(get(`/01936f00-0000-7000-8000-000000006403/photos/${PHOTO}?facility_id=${BRANCH}`),
    deps(fakeDb(WORKER, { deliveryPhotoContent: async () => content })));
  assert.equal(elsewhere.status, 404, 'CONTROL: a photo of another order is not this order\'s');
  assert.equal((await json(elsewhere))['constraint'], 'delivery_photo_exists');
  const nowhere = await branchOrders(post(`/${ORDER}/photos/${PHOTO}`, ADD), deps(fakeDb(WORKER)));
  assert.equal(nowhere.status, 404, 'a photo is never written to by its own path');
});

test('a photo retried is answered as already recorded; 0045\'s refusals reach the person by name', async () => {
  const retry = new Refusal('23505', 'duplicate key value violates unique constraint "delivery_photo_pkey"', 'delivery_photo_pkey', null, null);
  const again = await branchOrders(post(`/${ORDER}/photos`, ADD), deps(fakeDb(WORKER, { addDeliveryPhoto: async () => { throw retry; } })));
  assert.equal(again.status, 409);
  assert.equal((await json(again))['status'], 'already_recorded');
  const three = new Refusal('23514', 'a receipt has at most three photos', 'delivery_photo_at_most_three', null, null);
  const fourth = await branchOrders(post(`/${ORDER}/photos`, ADD), deps(fakeDb(WORKER, { addDeliveryPhoto: async () => { throw three; } })));
  assert.equal(fourth.status, 422);
  assert.deepEqual([(await json(fourth))['constraint']], ['delivery_photo_at_most_three']);
});

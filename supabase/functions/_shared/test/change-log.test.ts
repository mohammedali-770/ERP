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
import type { ChangeLogDb, ChangeLogQuery, ChangeLogRow } from '../change-log-db.ts';
import type { PurchaseOrdersDb } from '../purchase-orders-db.ts';
import type { OrderingSetupDb } from '../ordering-setup-db.ts';
import type { BranchOrdersDb } from '../branch-orders-db.ts';
import type { BranchOrderReportsDb } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import { changeLog } from '../change-log.ts';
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
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ITEM = '01936f00-0000-7000-8000-000000004111';
const OTHER = '01936f00-0000-7000-8000-000000004102';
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

const D1 = '01936f00-0000-7000-8000-0000000f1601';

const ROW: ChangeLogRow = {
  source: 'item', decision_id: D1, kind: 'item_amended', decided_at: '2026-12-15T09:00:00.123456+00:00',
  cursor_at: '2026-12-15T09:00:00.123456Z', actor_id: ADMIN, record_id: ITEM, record_code: 'RM-RICE',
  record_name_en: 'Rice', record_name_ar: 'أرز', facility_id: null, reason: 'Corrected the name.',
};

/** A change-log database that records every call, signed in as `person`. */
function fakeDb(person: string | null, answer: () => Promise<readonly ChangeLogRow[]> = async () => [ROW]):
    Db & { calls: Call[] } {
  const calls: Call[] = [];
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  const cl: ChangeLogDb = {
    changeLog: async (actor, query) => { calls.push({ method: 'changeLog', actor, args: [query] }); return answer(); },
  };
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
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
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
    ...cl,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/change-log';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (query: string, headers: Record<string, string> = auth, path = '') =>
  new Request(`${base}${path}?${query}`, { method: 'GET', headers });
const PERIOD = 'source=item&from=2026-12-01&to=2026-12-17';
const queryOf = (db: { calls: Call[] }) => db.calls[0]!.args[0] as ChangeLogQuery;

// --- the actor ---------------------------------------------------------------

test('CONTROL: the change log asks as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(MANAGER);
  const response = await changeLog(get(`${PERIOD}&actor_id=${ADMIN}&person_id=${ADMIN}`, { ...auth, 'x-actor-id': ADMIN }), deps(db));
  assert.equal(response.status, 200);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0]!.actor, MANAGER);
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN));
});

test('without a session nothing reaches the change log', async () => {
  const db = fakeDb(null);
  const response = await changeLog(get(PERIOD, {}), deps(db));
  assert.equal(response.status, 401);
  assert.deepEqual(db.calls, []);
});

test('only GET is served, and only at the function\'s root', async () => {
  const db = fakeDb(MANAGER);
  const post = new Request(`${base}?${PERIOD}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' });
  assert.equal((await changeLog(post, deps(db))).status, 405);
  assert.equal((await changeLog(get(PERIOD, auth, `/${ITEM}`), deps(db))).status, 404);
  assert.deepEqual(db.calls, []);
});

// --- the query -----------------------------------------------------------------

test('the query reaches the database whole, each field in its place, with the defaults said', async () => {
  const db = fakeDb(MANAGER);
  const response = await changeLog(get(`${PERIOD}&facility_id=${WAREHOUSE}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', changes: [ROW] });
  assert.deepEqual(queryOf(db), {
    facilityId: WAREHOUSE, source: 'item', from: '2026-12-01', to: '2026-12-17', search: null, mineOnly: false,
    beforeAt: null, beforeId: null, limit: 100,
  });
});

test('a next page, a search, "only mine" and a page size are passed as said', async () => {
  const db = fakeDb(MANAGER);
  const q = `source=stock&from=2026-12-01&to=2026-12-17&facility_id=${WAREHOUSE}&search=${encodeURIComponent('أرز')}`
    + `&mine=true&limit=50&before_at=${encodeURIComponent(ROW.cursor_at)}&before_id=${OTHER}`;
  assert.equal((await changeLog(get(q), deps(db))).status, 200);
  assert.deepEqual(queryOf(db), {
    facilityId: WAREHOUSE, source: 'stock', from: '2026-12-01', to: '2026-12-17', search: 'أرز', mineOnly: true,
    beforeAt: ROW.cursor_at, beforeId: OTHER, limit: 50,
  });
});

test('a blank search is no search', async () => {
  const db = fakeDb(MANAGER);
  assert.equal((await changeLog(get(`${PERIOD}&search=%20%20`), deps(db))).status, 200);
  assert.equal(queryOf(db).search, null);
});

test('every source 0037 knows is accepted', async () => {
  for (const source of ['item', 'supplier', 'transfer_price', 'facility', 'stock', 'stock_minimum', 'purchase_order',
    'purchase_limit', 'production', 'recipe', 'lot_rule', 'replenishment_source', 'order_cutoff']) {
    const db = fakeDb(MANAGER);
    assert.equal((await changeLog(get(`source=${source}&from=2026-12-01&to=2026-12-17`), deps(db))).status, 200, source);
    assert.equal(queryOf(db).source, source);
  }
});

test('CONTROL: a malformed field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['from=2026-12-01&to=2026-12-17', 'source'],
    ['source=&from=2026-12-01&to=2026-12-17', 'source'],
    ['source=all&from=2026-12-01&to=2026-12-17', 'source'],
    ['source=par_level&from=2026-12-01&to=2026-12-17', 'source'],
    ['source=item&to=2026-12-17', 'from'],
    ['source=item&from=2026-12-01', 'to'],
    ['source=item&from=2026-02-30&to=2026-12-17', 'from'],
    ['source=item&from=2026-12-01T00:00:00Z&to=2026-12-17', 'from'],
    [`${PERIOD}&mine=yes`, 'mine'],
    [`${PERIOD}&mine=`, 'mine'],
    [`${PERIOD}&limit=0`, 'limit'],
    [`${PERIOD}&limit=201`, 'limit'],
    [`${PERIOD}&limit=1.5`, 'limit'],
    [`${PERIOD}&limit=-1`, 'limit'],
    [`${PERIOD}&before_at=${encodeURIComponent(ROW.cursor_at)}`, 'before_id'],
    [`${PERIOD}&before_id=${OTHER}`, 'before_at'],
    [`${PERIOD}&before_at=2026-12-15&before_id=${OTHER}`, 'before_at'],
    [`${PERIOD}&before_at=${encodeURIComponent(ROW.cursor_at)}&before_id=nope`, 'before_id'],
    [`${PERIOD}&search=${'x'.repeat(101)}`, 'search'],
    [`${PERIOD}&facility_id=nope`, 'facility_id'],
  ];
  for (const [query, field] of cases) {
    const db = fakeDb(MANAGER);
    const response = await changeLog(get(query), deps(db));
    assert.equal(response.status, 400, query);
    assert.equal((await json(response)).field, field, query);
    assert.deepEqual(db.calls, [], query);
  }
});

// --- refusals ------------------------------------------------------------------------

test('a database refusal is an answer, in the route\'s own words; anything else says nothing', async () => {
  const cases: ReadonlyArray<readonly [Refusal | Error, number, string]> = [
    [new Refusal('23001', 'person may not read on capability inventory.stock here', null, null, null), 403, 'forbidden'],
    [new Refusal('22023', 'a period is 1 to 366 days', 'change_log_period', null, null), 422, 'invalid'],
    [new Refusal('P0002', 'no such facility', null, null, null), 404, 'not_found'],
    [new Error('connection reset'), 500, 'error'],
  ];
  for (const [error, status, word] of cases) {
    const db = fakeDb(MANAGER, async () => { throw error; });
    const response = await changeLog(get(PERIOD), deps(db));
    assert.equal(response.status, status, error.message);
    const body = await json(response);
    assert.equal(body.status, word, error.message);
    if (status === 500) assert.doesNotMatch(JSON.stringify(body), /connection reset/);
    else assert.equal(body.message, error.message);
  }
});

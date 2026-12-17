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
import type { PreferencesDb, PreferencesRow } from '../preferences-db.ts';
import { preferences } from '../preferences.ts';
import { Refusal } from '../refusal.ts';
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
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

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000f3601';

const ROW: PreferencesRow = { language: 'en', favourites: ['items', 'current_stock'], as_of_decision_id: D1 };

type Call = { method: string; person: string; args: unknown[] };

const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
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

const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});

/** A preferences database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<PreferencesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof PreferencesDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    return method === 'myPreferences' ? ROW : undefined;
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
    ...itemsNotUsed,
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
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
    myPreferences: record('myPreferences') as PreferencesDb['myPreferences'],
    saveMyPreference: record('saveMyPreference') as PreferencesDb['saveMyPreference'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/preferences';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const WRITES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['/language', { decision_id: D1, language: 'ar' }],
  ['/favourites/items', { decision_id: D1, starred: true }],
  ['/favourites/items', { decision_id: D1, starred: false }],
];

// --- the person ----------------------------------------------------------------

test('CONTROL: every preference is saved for the signed-in person, whatever the request names', async () => {
  for (const [path, body] of WRITES) {
    const db = fakeDb(CASHIER);
    const forged = { ...body, person_id: ADMIN, actor_id: ADMIN, p_person_id: ADMIN };
    const response = await preferences(post(`${path}?person_id=${ADMIN}`, forged, { ...auth, 'x-person-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.person, CASHIER, `${path} saved the token's person's own`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${path} passed no forged id`);
  }
});

test('the read answers the signed-in person\'s own preferences, and nobody else\'s', async () => {
  const db = fakeDb(CASHIER);
  const response = await preferences(get(`?person_id=${ADMIN}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual((await json(response))['preferences'], ROW);
  assert.deepEqual(db.calls, [{ method: 'myPreferences', person: CASHIER, args: [] }]);
});

test('without a session nothing reaches the database', async () => {
  for (const request of [get('', {}), ...WRITES.map(([path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await preferences(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- shape ---------------------------------------------------------------------

test('each write passes its kind and only its own field', async () => {
  const expected = [
    { decisionId: D1, kind: 'language_set', language: 'ar' },
    { decisionId: D1, kind: 'favourite_added', screenId: 'items' },
    { decisionId: D1, kind: 'favourite_removed', screenId: 'items' },
  ];
  for (const [i, [path, body]] of WRITES.entries()) {
    const db = fakeDb(CASHIER);
    await preferences(post(path, { ...body, screen_id: 'payroll', language: body['language'] ?? 'en' }), deps(db));
    assert.deepEqual(db.calls[0]!.args, [expected[i]], path);
  }
});

test('a malformed field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: ReadonlyArray<readonly [string, unknown, string]> = [
    ['/language', { decision_id: D1, language: 'fr' }, 'language'],
    ['/language', { decision_id: D1, language: 'AR' }, 'language'],
    ['/language', { decision_id: D1 }, 'language'],
    ['/language', { language: 'ar' }, 'decision_id'],
    ['/favourites/items', { decision_id: D1, starred: 'true' }, 'starred'],
    ['/favourites/items', { decision_id: D1 }, 'starred'],
    ['/favourites/Items', { decision_id: D1, starred: true }, 'screen_id'],
    ['/favourites/items%3Bdrop', { decision_id: D1, starred: true }, 'screen_id'],
  ];
  for (const [path, body, field] of cases) {
    const db = fakeDb(CASHIER);
    const response = await preferences(post(path, body), deps(db));
    assert.equal(response.status, 400, `${path} ${JSON.stringify(body)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('an unknown route is a 404, before any field is read', async () => {
  for (const request of [get('/language'), post('/favourites', {}), post('/favourites/items/extra', {}), post('', {})]) {
    const db = fakeDb(CASHIER);
    const response = await preferences(request, deps(db));
    assert.equal(response.status, 404);
    assert.deepEqual(db.calls, []);
  }
});

// --- refusals --------------------------------------------------------------------

test('a database refusal is an answer: a retry, a change that changes nothing, too many favourites', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'person_preference_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'the language is already ar', 'person_preference_unchanged', null, null), 422, 'refused'],
    [new Refusal('23514', 'at most 24 favourite screens', 'person_preference_favourites_are_few', null, null), 422, 'invalid'],
    [new Refusal('23001', 'person is not an active person', 'person_preference_person_is_active', null, null), 422, 'refused'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(CASHIER, { saveMyPreference: async () => { throw refusal; } });
    const response = await preferences(post('/language', { decision_id: D1, language: 'ar' }), deps(db));
    assert.equal(response.status, http, refusal.constraint ?? '');
    const b = await json(response);
    assert.equal(b['status'], status);
    assert.equal(b['constraint'], refusal.constraint);
  }
});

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
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeCard, HomeDb, ManagementFigure } from '../home-db.ts';
import { home } from '../home.ts';
import { Refusal } from '../refusal.ts';
import type { CostingDb } from '../costing-db.ts';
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

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';

const CARDS: readonly HomeCard[] = [
  { card: 'branch_orders_pending', total: 1, oldest_at: '2026-10-05T05:00:00.000Z', value_minor: 42000, currency: 'SAR' },
  { card: 'stock_low', total: 0, oldest_at: null, value_minor: null, currency: null },
];

const FIGURES: readonly ManagementFigure[] = [
  { figure: 'losses', this_minor: 1000, last_minor: 0, partial: false, this_from: '2026-12-01', this_to: '2026-12-17',
    last_from: '2026-11-01', last_to: '2026-11-17', currency: 'SAR' },
];

type Call = { method: string; actor: string; args: unknown[] };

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
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});


/** A home database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<HomeDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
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
    ...costingNotUsed,
    ...tillSalesNotUsed,
    ...lotsNotUsed,
    ...cashPurchasesNotUsed,
    homeCards: async (actor: string, ...args: unknown[]) => {
      calls.push({ method: 'homeCards', actor, args });
      if (override.homeCards) return override.homeCards(actor, args[0] as never);
      return CARDS;
    },
    managementFigures: async (actor: string, ...args: unknown[]) => {
      calls.push({ method: 'managementFigures', actor, args });
      if (override.managementFigures) return override.managementFigures(actor, args[0] as never);
      return FIGURES;
    },
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/home';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (query: string, headers: Record<string, string> = auth, method = 'GET', path = '') =>
  new Request(`${base}${path}${query}`, { method, headers });

// --- the actor ---------------------------------------------------------------

test('CONTROL: the home is asked as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(MANAGER);
  const response = await home(get(`?actor_id=${ADMIN}&person_id=${ADMIN}`, { ...auth, 'x-actor-id': ADMIN }), deps(db));
  assert.equal(response.status, 200);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0]!.actor, MANAGER, 'asked as the token\'s person');
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), 'no forged id passed');
});

test('without a session nothing reaches the home', async () => {
  const db = fakeDb(null);
  const response = await home(get('', {}), deps(db));
  assert.equal(response.status, 401);
  assert.deepEqual(db.calls, []);
});

// --- routing and arguments -----------------------------------------------------

test('the facility and the month are passed in their places, and the cards come back as answered, in order', async () => {
  const db = fakeDb(MANAGER);
  const response = await home(get(`?facility_id=${WAREHOUSE}&month=2026-12-01`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [{ facilityId: WAREHOUSE, month: '2026-12-01' }]);
  assert.deepEqual(await json(response), { status: 'ok', cards: CARDS });
});

test('CONTROL: no month is no month, never the edge\'s UTC one; no facility is the organisation', async () => {
  const db = fakeDb(MANAGER);
  await home(get(''), deps(db));
  await home(get('?facility_id='), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [{ facilityId: null, month: null }, { facilityId: null, month: null }]);
});

test('a month that is not a first day reaches 0037, which refuses it by name', async () => {
  const db = fakeDb(MANAGER);
  const response = await home(get('?month=2026-12-16'), deps(db));
  assert.equal(response.status, 200, 'the shape is a day: which day is the database\'s');
  assert.deepEqual(db.calls[0]!.args[0], { facilityId: null, month: '2026-12-16' });
});

test('a path that is no route is 404, and there is nothing to write', async () => {
  for (const path of ['/x', '/cards', `/${WAREHOUSE}`, '/figures/x', '/figure']) {
    const db = fakeDb(ADMIN);
    const response = await home(get('', auth, 'GET', path), deps(db));
    assert.equal(response.status, 404, path);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  for (const method of ['POST', 'DELETE', 'PUT']) {
    const response = await home(get('', auth, method), deps(fakeDb(ADMIN)));
    assert.equal(response.status, 405, `${method}: a home is read, never written`);
  }
});

// --- shape -------------------------------------------------------------------

test('CONTROL: a month sent is a real calendar day, and a malformed one never reaches the database', async () => {
  for (const [query, field] of [
    ['month=', 'month'], ['month=2026-12', 'month'], ['month=2026-12-1', 'month'], ['month=2026-02-30', 'month'],
    ['month=2026-12-01T00:00:00Z', 'month'], ['month=December', 'month'],
    [`facility_id=${WAREHOUSE.slice(1)}`, 'facility_id'], ['facility_id=WH-001', 'facility_id'],
  ] as const) {
    const db = fakeDb(MANAGER);
    const response = await home(get(`?${query}`), deps(db));
    assert.equal(response.status, 400, query);
    assert.deepEqual(await json(response), { status: 'malformed', field }, query);
    assert.deepEqual(db.calls, [], `${query} reached the database`);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of home refusal is answered as the person can act on it', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('22023', 'a month is stated by its first day', 'home_month', null, null), 422, 'invalid'],
    [new Refusal('P0002', `no facility ${WAREHOUSE}`, 'facility_exists', null, null), 404, 'not_found'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(MANAGER, { homeCards: async () => { throw refusal; } });
    const response = await home(get(`?facility_id=${WAREHOUSE}`), deps(db));
    assert.equal(response.status, http, refusal.message);
    const answer = await json(response);
    assert.equal(answer['status'], status);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    assert.equal(answer['constraint'], refusal.constraint);
  }
});

test('an error says nothing', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('function erp.home_cards does not exist');
    const response = await home(get(''), deps(fakeDb(ADMIN, { homeCards: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /erp\.|exist/);
  } finally {
    console.error = original;
  }
});

// --- the dashboard (0044, ADR-0053) ---------------------------------------------

test('CONTROL: the figures are asked as the signed-in person, for the day stated, and never at a facility', async () => {
  const db = fakeDb(MANAGER);
  const response = await home(get(`?day=2026-12-16&actor_id=${ADMIN}&facility_id=${WAREHOUSE}`, auth, 'GET', '/figures'), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', figures: FIGURES });
  assert.deepEqual(db.calls, [{ method: 'managementFigures', actor: MANAGER, args: ['2026-12-16'] }],
    'the token\'s person, the day as sent, and nothing else');
});

test('CONTROL: the day is stated, a real calendar day, never the edge\'s UTC clock', async () => {
  for (const query of ['', '?day=', '?day=2026-02-30', '?day=2026-12', '?day=2026-12-16T00:00:00Z', '?month=2026-12-01']) {
    const db = fakeDb(ADMIN);
    const response = await home(get(query, auth, 'GET', '/figures'), deps(db));
    assert.equal(response.status, 400, query);
    assert.deepEqual(await json(response), { status: 'malformed', field: 'day' }, query);
    assert.deepEqual(db.calls, [], `${query} reached the database`);
  }
});

test('a day no facility has reached reaches 0044, which refuses it by name', async () => {
  const refusal = new Refusal('22023', 'a day is one that has begun somewhere', 'management_day', null, null);
  const response = await home(get('?day=2027-01-01', auth, 'GET', '/figures'),
    deps(fakeDb(ADMIN, { managementFigures: async () => { throw refusal; } })));
  assert.equal(response.status, 422);
  const answer = await json(response);
  assert.equal(answer['constraint'], 'management_day');
  assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
});

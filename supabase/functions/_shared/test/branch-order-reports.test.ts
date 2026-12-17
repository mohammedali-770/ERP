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
import type { BranchOrderReportsDb, BranchTotalRow, ItemSummaryRow, ScorecardRow } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import { branchOrderReports, day } from '../branch-order-reports.ts';
import { Malformed } from '../fields.ts';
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
const CARTON = '01936f00-0000-7000-8000-000000004203';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';

const SUMMARY: ItemSummaryRow = {
  branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Branch one', branch_name_ar: 'الفرع ١',
  supplier_id: WAREHOUSE, supplier_code: 'WH-001', supplier_name_en: 'Warehouse', supplier_name_ar: 'المستودع',
  item_id: '01936f00-0000-7000-8000-000000004101', item_code: 'RM-CHK-BREAST', item_name_en: 'Chicken',
  item_name_ar: 'دجاج', base_unit_key: 'kg', item_unit_id: CARTON, unit_key: 'carton', factor: '10', order_count: 1,
  received_quantity: '1.666667', received_base_quantity: '16.66667', value_minor: 31667, currency: 'SAR',
};
const TOTAL: BranchTotalRow = {
  branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Branch one', branch_name_ar: 'الفرع ١',
  order_count: 1, line_count: 2, unpriced_line_count: 1, value_minor: 31667, currency: 'SAR',
};
const SCORE: ScorecardRow = {
  branch_id: BRANCH, code: 'BR-001', name_en: 'Branch one', name_ar: 'الفرع ١', status: 'open',
  days_closed: 30, closing_counts: 27, written_off_minor: 9500, unexplained_minor: -1200, shortfall_minor: 19000,
  unpriced_items: 1, currency: 'SAR',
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
const branchOrdersNotUsed = notUsed<BranchOrdersDb>('branch orders', {
  branchOrders: true, getBranchOrder: true, branchOrderCatalogue: true, branchOrderQuickFill: true, placeBranchOrder: true, changeBranchOrder: true,
  approveBranchOrder: true, rejectBranchOrder: true, cancelBranchOrder: true, dispatchBranchOrder: true,
  receiveBranchOrder: true, reverseBranchOrderDispatch: true, reverseBranchOrderReceipt: true, addDeliveryPhoto: true, deliveryPhotos: true, deliveryPhotoContent: true,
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
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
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

const METHODS: readonly (keyof BranchOrderReportsDb)[] = ['branchOrderItemSummary', 'branchOrderBranchTotals', 'branchScorecard', 'branchScores'];

const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});

/** A reports database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<BranchOrderReportsDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof BranchOrderReportsDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    return method === 'branchOrderItemSummary' ? [SUMMARY] : method === 'branchScorecard' ? [SCORE] : method === 'branchScores' ? [] : [TOTAL];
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
    ...branchOrdersNotUsed,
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
    ...tillSalesNotUsed,
    ...homeNotUsed,
    ...costingNotUsed,
    ...Object.fromEntries(METHODS.map((m) => [m, record(m)])) as unknown as BranchOrderReportsDb,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/branch-order-reports';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (path: string, headers: Record<string, string> = auth, method = 'GET') =>
  new Request(`${base}${path}`, { method, headers });

const PERIOD = 'from=2026-12-01&to=2027-01-01';
const READS = [['branchOrderItemSummary', '/summary'], ['branchOrderBranchTotals', '/totals'], ['branchScorecard', '/scorecard'], ['branchScores', '/scores']] as const;

// --- the actor ---------------------------------------------------------------

test('CONTROL: every report asks as the signed-in person, whatever the request names', async () => {
  for (const [method, path] of READS) {
    const db = fakeDb(ACCOUNTANT);
    const response = await branchOrderReports(
      get(`${path}?${PERIOD}&actor_id=${ADMIN}&person_id=${ADMIN}`, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, `${path} asked as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${path} passed no forged id`);
  }
});

test('without a session nothing reaches a report', async () => {
  for (const [, path] of READS) {
    const db = fakeDb(null);
    const response = await branchOrderReports(get(`${path}?${PERIOD}`, {}), deps(db));
    assert.equal(response.status, 401, path);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('the summary passes the facility, the period and the branch, each in its place, and answers its rows', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await branchOrderReports(get(`/summary?${PERIOD}&facility_id=${WAREHOUSE}&branch_id=${BRANCH}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [{ facilityId: WAREHOUSE, from: '2026-12-01', to: '2027-01-01', branchId: BRANCH }]);
  assert.deepEqual(await json(response), { status: 'ok', summary: [SUMMARY] });
});

test('the totals pass the facility and the period, and answer their rows', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await branchOrderReports(get(`/totals?${PERIOD}&facility_id=${FACTORY}&branch_id=${BRANCH}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [{ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' }],
    'the overview is every branch the report reaches: a branch named is not passed');
  assert.deepEqual(await json(response), { status: 'ok', totals: [TOTAL] });
});

test('no facility is the organisation, and no branch is every branch', async () => {
  const db = fakeDb(ACCOUNTANT);
  await branchOrderReports(get(`/summary?${PERIOD}`), deps(db));
  await branchOrderReports(get(`/totals?${PERIOD}&facility_id=`), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { facilityId: null, from: '2026-12-01', to: '2027-01-01', branchId: null },
    { facilityId: null, from: '2026-12-01', to: '2027-01-01' },
  ]);
});

test('the scorecard passes the period alone: it is organisation-wide, whatever facility is named (W3-I)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await branchOrderReports(get(`/scorecard?${PERIOD}&facility_id=${WAREHOUSE}&branch_id=${BRANCH}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [{ from: '2026-12-01', to: '2027-01-01' }]);
  assert.deepEqual(await json(response), { status: 'ok', scorecard: [SCORE] });
});

test('a quantity and an amount reach the person as the database answered them', async () => {
  const response = await branchOrderReports(get(`/summary?${PERIOD}`), deps(fakeDb(ACCOUNTANT)));
  const row = (await json(response))['summary'][0];
  assert.equal(row['received_quantity'], '1.666667', 'decimal text, never a float');
  assert.equal(row['value_minor'], 31667, 'whole halalas');
});

test('a path that is no route is 404 before any field is read, and there is nothing to write', async () => {
  for (const path of ['', '/', '/summary/x', '/total', '/items', `/${BRANCH}`, '/summary/totals']) {
    const db = fakeDb(ADMIN);
    const response = await branchOrderReports(get(`${path}?from=x`), deps(db));
    assert.equal(response.status, 404, path);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  for (const method of ['POST', 'DELETE', 'PUT']) {
    const response = await branchOrderReports(get(`/summary?${PERIOD}`, auth, method), deps(fakeDb(ADMIN)));
    assert.equal(response.status, 405, `${method}: a report is read, never written`);
  }
});

// --- shape -------------------------------------------------------------------

test('CONTROL: a period states both days, as real calendar days, and neither is ever defaulted', async () => {
  const cases: Array<[string, string]> = [
    ['to=2027-01-01', 'from'],
    ['from=2026-12-01', 'to'],
    ['from=&to=2027-01-01', 'from'],
    ['from=2026-12-1&to=2027-01-01', 'from'],
    ['from=2026-12-01T00:00:00Z&to=2027-01-01', 'from'],
    ['from=2026-12-01&to=2027-01-01%2B03:00', 'to'],
    ['from=1 December 2026&to=2027-01-01', 'from'],
    ['from=2026-02-30&to=2027-01-01', 'from'],
    ['from=2026-12-01&to=2026-13-01', 'to'],
    ['from=2026-12-00&to=2027-01-01', 'from'],
    ['from=2027-02-29&to=2027-03-01', 'from'],
    ['from=0000-01-01&to=2027-01-01', 'from'],
    ['from=0099-01-01&to=2027-01-01', 'from'],
  ];
  for (const [path] of READS.map(([, p]) => [p])) {
    for (const [query, field] of cases) {
      const db = fakeDb(ACCOUNTANT);
      const response = await branchOrderReports(get(`${path}?${query}`), deps(db));
      assert.equal(response.status, 400, `${path}?${query}`);
      assert.deepEqual(await json(response), { status: 'malformed', field }, `${path}?${query}`);
      assert.deepEqual(db.calls, [], `${path}?${query} reached the database`);
    }
  }
});

test('a leap day is a day; how long a period may be is the database\'s', async () => {
  assert.equal(day({ d: '2028-02-29' }, 'd'), '2028-02-29');
  assert.equal(day({ d: '0100-01-01' }, 'd'), '0100-01-01');
  assert.throws(() => day({ d: 20261201 }, 'd'), Malformed);
  const db = fakeDb(ACCOUNTANT);
  const response = await branchOrderReports(get('/totals?from=2020-01-01&to=2030-01-01'), deps(db));
  assert.equal(response.status, 200, 'ten years reaches 0027, which refuses it');
  assert.deepEqual(db.calls[0]!.args[0], { facilityId: null, from: '2020-01-01', to: '2030-01-01' });
});

test('a malformed facility or branch is a 400 naming it, and nothing reaches the database', async () => {
  for (const [query, field] of [
    [`facility_id=${WAREHOUSE.slice(1)}`, 'facility_id'], ['facility_id=BR-001', 'facility_id'],
    ['branch_id=x', 'branch_id'], [`branch_id=${BRANCH}x`, 'branch_id'],
  ] as const) {
    const db = fakeDb(ACCOUNTANT);
    const response = await branchOrderReports(get(`/summary?${PERIOD}&${query}`), deps(db));
    assert.equal(response.status, 400, query);
    assert.deepEqual(await json(response), { status: 'malformed', field }, query);
    assert.deepEqual(db.calls, []);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of report refusal is answered as the person can act on it', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('23001', 'person may not read on capability ordering.branch_order_reports here', null, null, null), 403, 'forbidden'],
    [new Refusal('23001', 'capability ordering.branch_order_reports is hidden for this scope (CAP-P02)', null, null, null), 403, 'forbidden'],
    [new Refusal('22023', 'branch order reports are read at the facility that supplied the orders, or for the organisation',
      'branch_order_report_scope', null, null), 422, 'invalid'],
    [new Refusal('22023', 'a report covers 1 to 366 days, from a first day to the day after the last',
      'branch_order_report_period', null, null), 422, 'invalid'],
    [new Refusal('P0002', `no facility ${FACTORY}`, 'facility_exists', null, null), 404, 'not_found'],
  ];
  for (const [method, path] of READS) {
    for (const [refusal, http, status] of cases) {
      const db = fakeDb(WORKER, { [method]: async () => { throw refusal; } });
      const response = await branchOrderReports(get(`${path}?${PERIOD}&facility_id=${BRANCH}`), deps(db));
      assert.equal(response.status, http, `${path}: ${refusal.message}`);
      const answer = await json(response);
      assert.equal(answer['status'], status, `${path}: ${refusal.message}`);
      assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
      if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    }
  }
});

test('an error says nothing', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('function erp.branch_order_item_summary does not exist');
    const response = await branchOrderReports(get(`/summary?${PERIOD}`),
      deps(fakeDb(ADMIN, { branchOrderItemSummary: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /erp\.|exist/);
  } finally {
    console.error = original;
  }
});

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
import type { BatchRow, ProductionDb, RecipeRow, RequirementRow, YieldRow } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import { production } from '../production.ts';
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
const MANAGER = '01936f00-0000-7000-8000-000000000908';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const STRIPS = '01936f00-0000-7000-8000-000000004102';
const TRAY = '01936f00-0000-7000-8000-000000004207';
const KG = '01936f00-0000-7000-8000-000000004201';
const LITRE = '01936f00-0000-7000-8000-000000004223';
const RECIPE = '01936f00-0000-7000-8000-000000006602';
const BATCH = '01936f00-0000-7000-8000-0000000f2802';
const D1 = '01936f00-0000-7000-8000-0000000f2801';

const RECIPE_ROW: RecipeRow = {
  item_id: STRIPS, code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج', item_kind: 'semi_finished',
  base_unit_key: 'piece', item_status: 'active', recipe_id: RECIPE, yield_unit_id: TRAY, unit_key: 'tray', factor: '40',
  yield_quantity: '1', yield_base: '40', effective_from: '2026-11-01T03:00:00.000Z', line_count: 2, next_recipe_id: null,
  next_effective_from: null,
};
const REQUIREMENT: RequirementRow = {
  recipe_id: RECIPE, line_no: 1, item_id: '01936f00-0000-7000-8000-000000004101', code: 'RM-CHK-BREAST',
  name_en: 'Chicken breast', name_ar: 'صدر دجاج', item_kind: 'raw_ingredient', base_unit_key: 'kg', item_unit_id: KG,
  unit_key: 'kg', factor: '1', expected_base: '0.333333', on_hand: '-10',
};
const BATCH_ROW: BatchRow = {
  batch_id: BATCH, business_date: '2026-12-15', produced_at: '2026-12-15T09:00:00.000Z', state: 'recorded',
  item_id: STRIPS, code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج', base_unit_key: 'piece',
  item_unit_id: TRAY, unit_key: 'tray', quantity: '2', base_quantity: '80', recipe_id: RECIPE, line_count: 2,
  recorded_by: MANAGER, as_of_decision_id: D1,
};
const YIELD_ROW: YieldRow = {
  batch_id: BATCH, business_date: '2026-12-15', produced_at: '2026-12-15T09:00:00.000Z', state: 'recorded',
  item_id: STRIPS, code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج', base_unit_key: 'piece',
  base_quantity: '80', line_count: 2, lines_off: 1, unplanned_lines: 0, worst_line_no: 2, worst_item_code: 'RM-FRYING-OIL',
  worst_percent: '-10.0', tolerance_percent: '5', flagged: true,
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
const branchOrderReportsNotUsed = notUsed<BranchOrderReportsDb>('branch order reports', {
  branchOrderItemSummary: true, branchOrderBranchTotals: true, branchScorecard: true, branchScores: true,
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

const METHODS: readonly (keyof ProductionDb)[] = [
  'recipes', 'itemRecipes', 'productionRequirements', 'productionBatches', 'productionYield', 'productionPlan', 'getProductionBatch', 'setRecipe',
  'withdrawRecipe', 'recordProductionBatch', 'reverseProductionBatch',
];

/** A production database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<ProductionDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof ProductionDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'recipes') return [RECIPE_ROW];
    if (method === 'itemRecipes') return [];
    if (method === 'productionRequirements') return [REQUIREMENT];
    if (method === 'productionBatches') return [BATCH_ROW];
    if (method === 'productionYield') return [YIELD_ROW];
    if (method === 'productionPlan') return { products: [], ingredients: [] };
    if (method === 'getProductionBatch') return { ...BATCH_ROW, lines: [], decisions: [] };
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
    ...branchOrdersNotUsed,
    ...branchOrderReportsNotUsed,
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
    ...Object.fromEntries(METHODS.map((m) => [m, record(m)])) as unknown as ProductionDb,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/production';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const LINES = [{ item_unit_id: KG, quantity: '4.5' }, { item_unit_id: LITRE, quantity: '0' }];
const SET = {
  decision_id: D1, facility_id: FACTORY, recipe_id: RECIPE, yield_unit_id: TRAY, yield_quantity: '1', lines: LINES,
  effective_from: '2027-01-01T06:00:00+03:00', reason: 'Less oil from January.',
};
const WITHDRAW = { decision_id: D1, facility_id: FACTORY, reason: 'Set by mistake.' };
const RECORD = {
  decision_id: D1, facility_id: FACTORY, batch_id: BATCH, item_unit_id: TRAY, quantity: '2', lines: LINES,
  produced_at: null, note: null, override_reason: null,
};
const REVERSE = { decision_id: D1, facility_id: FACTORY, note: 'Recorded twice.', override_reason: null };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['setRecipe', '/recipes', SET],
  ['withdrawRecipe', `/recipes/${RECIPE}/withdraw`, WITHDRAW],
  ['recordProductionBatch', '/batches', RECORD],
  ['reverseProductionBatch', `/batches/${BATCH}/reverse`, REVERSE],
];
const PERIOD = 'from=2026-12-01&to=2027-01-01';
const READS: ReadonlyArray<readonly [string, string]> = [
  ['recipes', '/recipes'],
  ['itemRecipes', `/recipes/${STRIPS}`],
  ['productionRequirements', `/requirements?item_unit_id=${TRAY}&quantity=2`],
  ['productionBatches', `/batches?${PERIOD}`],
  ['getProductionBatch', `/batches/${BATCH}`],
  ['productionYield', `/yield?${PERIOD}`],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor ---------------------------------------------------------------

test('CONTROL: every production write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(MANAGER);
    const response = await production(
      post(path, { ...body, actor_id: ADMIN, person_id: ADMIN }, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, `${path} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${path} passed no forged id`);
  }
});

test('every production read asks as the signed-in person, at the facility asked', async () => {
  for (const [method, path] of READS) {
    const db = fakeDb(MANAGER);
    const sep = path.includes('?') ? '&' : '?';
    const response = await production(get(`${path}${sep}facility_id=${FACTORY}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), path);
    assert.match(JSON.stringify(db.calls[0]!.args), new RegExp(FACTORY), `${path} asked at the factory`);
  }
});

test('without a session nothing reaches a production route', async () => {
  for (const [, path, body] of WRITES) {
    const db = fakeDb(null);
    assert.equal((await production(post(path, body, {}), deps(db))).status, 401, path);
    assert.deepEqual(db.calls, []);
  }
  for (const [, path] of READS) {
    const db = fakeDb(null);
    assert.equal((await production(get(path, {}), deps(db))).status, 401, path);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('each write calls its database route with the request\'s fields, each in its place', async () => {
  const expected: Record<string, unknown> = {
    setRecipe: {
      decisionId: D1, facilityId: FACTORY, recipeId: RECIPE, yieldUnitId: TRAY, yieldQuantity: '1', lines: LINES,
      effectiveFrom: '2027-01-01T06:00:00+03:00', reason: 'Less oil from January.',
    },
    withdrawRecipe: { decisionId: D1, facilityId: FACTORY, recipeId: RECIPE, reason: 'Set by mistake.' },
    recordProductionBatch: {
      decisionId: D1, facilityId: FACTORY, batchId: BATCH, itemUnitId: TRAY, quantity: '2', lines: LINES,
      producedAt: null, note: null, overrideReason: null,
    },
    reverseProductionBatch: { decisionId: D1, facilityId: FACTORY, batchId: BATCH, note: 'Recorded twice.', overrideReason: null },
  };
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(MANAGER);
    const response = await production(post(path, body), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args, [expected[method]], method);
    const answer = await json(response);
    assert.equal(answer['decision_id'], D1, method);
  }
  const set = await json(await production(post('/recipes', SET), deps(fakeDb(MANAGER))));
  assert.equal(set['recipe_id'], RECIPE, 'a new version answers its id');
  const made = await json(await production(post('/batches', RECORD), deps(fakeDb(MANAGER))));
  assert.equal(made['batch_id'], BATCH, 'a new batch answers its id');
});

test('CONTROL: the version withdrawn and the batch reversed are the path, never the body', async () => {
  const other = '01936f00-0000-7000-8000-0000000f2899';
  const db = fakeDb(MANAGER);
  await production(post(`/recipes/${RECIPE}/withdraw`, { ...WITHDRAW, recipe_id: other }), deps(db));
  await production(post(`/batches/${BATCH}/reverse`, { ...REVERSE, batch_id: other, kind: 'batch_recorded' }), deps(db));
  assert.equal((db.calls[0]!.args[0] as Record<string, unknown>)['recipeId'], RECIPE);
  assert.equal((db.calls[1]!.args[0] as Record<string, unknown>)['batchId'], BATCH);
  assert.doesNotMatch(JSON.stringify(db.calls.map((c) => c.args)), new RegExp(`${other}|batch_recorded`));
});

test('CONTROL: a line carries on only its pack and quantity; no client states what the recipe expected', async () => {
  const noisy = [{ item_unit_id: KG, quantity: '4.5', expected_base_quantity: '9', item_id: STRIPS, direction: 'in' }];
  for (const [method, path, body] of WRITES.filter(([m]) => m === 'setRecipe' || m === 'recordProductionBatch')) {
    const db = fakeDb(MANAGER);
    assert.equal((await production(post(path, { ...body, lines: noisy }), deps(db))).status, 200, method);
    assert.deepEqual((db.calls[0]!.args[0] as Record<string, unknown>)['lines'], [{ item_unit_id: KG, quantity: '4.5' }], method);
  }
});

test('a recipe states where it is decided from: null is the organisation; a batch always names its factory', async () => {
  const db = fakeDb(ADMIN);
  await production(post('/recipes', { ...SET, facility_id: null }), deps(db));
  await production(post(`/recipes/${RECIPE}/withdraw`, { ...WITHDRAW, facility_id: null }), deps(db));
  assert.deepEqual(db.calls.map((c) => (c.args[0] as Record<string, unknown>)['facilityId']), [null, null]);
  for (const [, path, body] of WRITES.filter(([m]) => m === 'recordProductionBatch' || m === 'reverseProductionBatch')) {
    for (const facility of [null, '', undefined]) {
      const none = fakeDb(ADMIN);
      const b = facility === undefined ? without(body, 'facility_id') : { ...body, facility_id: facility };
      const response = await production(post(path, b), deps(none));
      assert.deepEqual([response.status, (await json(response))['field']], [400, 'facility_id'], `${path} ${String(facility)}`);
      assert.deepEqual(none.calls, []);
    }
  }
  for (const [, path, body] of WRITES.filter(([m]) => m === 'setRecipe' || m === 'withdrawRecipe')) {
    for (const b of [without(body, 'facility_id'), { ...body, facility_id: '' }]) {
      const none = fakeDb(ADMIN);
      const response = await production(post(path, b), deps(none));
      assert.deepEqual([response.status, (await json(response))['field']], [400, 'facility_id'],
        `${path}: never read as organisation-wide`);
      assert.deepEqual(none.calls, []);
    }
  }
});

test('a moment is passed as sent, with its offset, and none is the database\'s clock', async () => {
  const db = fakeDb(MANAGER);
  await production(post('/recipes', without(SET, 'effective_from')), deps(db));
  await production(post('/batches', { ...RECORD, produced_at: '2026-12-14T22:30:00+03:00' }), deps(db));
  await production(get(`/requirements?item_unit_id=${TRAY}&quantity=2&at=2026-10-15T09:00:00%2B03:00`), deps(db));
  assert.equal((db.calls[0]!.args[0] as Record<string, unknown>)['effectiveFrom'], null);
  assert.equal((db.calls[1]!.args[0] as Record<string, unknown>)['producedAt'], '2026-12-14T22:30:00+03:00');
  assert.equal((db.calls[2]!.args[0] as Record<string, unknown>)['at'], '2026-10-15T09:00:00+03:00');
});

test('the reads pass their ids, quantity, moment, period and facility, and answer what the database did', async () => {
  const db = fakeDb(MANAGER);
  const recipes = await json(await production(get('/recipes'), deps(db)));
  const versions = await json(await production(get(`/recipes/${STRIPS}?facility_id=${FACTORY}`), deps(db)));
  const needs = await json(await production(get(`/requirements?item_unit_id=${TRAY}&quantity=0.5`), deps(db)));
  const batches = await json(await production(get(`/batches?${PERIOD}&facility_id=${FACTORY}`), deps(db)));
  const batch = await json(await production(get(`/batches/${BATCH}?facility_id=${FACTORY}`), deps(db)));
  assert.deepEqual(db.calls.map((c) => c.args), [
    [null],
    [FACTORY, STRIPS],
    [{ facilityId: null, itemUnitId: TRAY, quantity: '0.5', at: null }],
    [{ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' }],
    [FACTORY, BATCH],
  ]);
  assert.deepEqual(recipes, { status: 'ok', recipes: [RECIPE_ROW] });
  assert.deepEqual(versions, { status: 'ok', versions: [] });
  assert.equal(needs['requirements'][0]['expected_base'], '0.333333', 'decimal text, never a float');
  assert.equal(needs['requirements'][0]['on_hand'], '-10');
  assert.deepEqual(batches, { status: 'ok', batches: [BATCH_ROW] });
  assert.equal(batch['batch']['quantity'], '2');
});

test('the yield check passes its period and facility, and answers its percentages as text and its flag as said', async () => {
  const db = fakeDb(MANAGER);
  const answer = await json(await production(get(`/yield?${PERIOD}&facility_id=${FACTORY}&tolerance=50`), deps(db)));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]),
    [['productionYield', [{ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' }]]],
    'no tolerance is taken from a client: 0036 holds it');
  assert.deepEqual(answer, { status: 'ok', batches: [YIELD_ROW] });
  assert.equal(answer['batches'][0]!['worst_percent'], '-10.0', 'decimal text, never a float');
  assert.equal(answer['batches'][0]!['tolerance_percent'], '5');
  const extra = await production(get(`/yield/${BATCH}?${PERIOD}`), deps(fakeDb(MANAGER)));
  assert.equal(extra.status, 404, 'a batch\'s own figures are its page, not a yield route');
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  const gets = ['', '/', '/recipe', '/recipes/x/y', `/batches/${BATCH}/lines`, '/requirement', '/plans'];
  for (const path of gets) {
    const db = fakeDb(ADMIN);
    const response = await production(get(path), deps(db));
    assert.equal(response.status, 404, `GET ${path}`);
    assert.deepEqual(db.calls, [], path);
  }
  const posts = ['', '/recipe', `/recipes/${RECIPE}`, `/recipes/${RECIPE}/withdrawn`, `/batches/${BATCH}`,
    `/batches/${BATCH}/reverse/x`, '/requirements', `/recipes/${RECIPE}/reverse`, `/batches/${BATCH}/withdraw`];
  for (const path of posts) {
    const db = fakeDb(ADMIN);
    const response = await production(post(path, { nonsense: true }), deps(db));
    assert.equal(response.status, 404, `POST ${path}`);
    assert.deepEqual(db.calls, [], path);
  }
  for (const method of ['DELETE', 'PUT', 'PATCH']) {
    const db = fakeDb(ADMIN);
    const response = await production(new Request(`${base}/batches/${BATCH}`, { method, headers: auth }), deps(db));
    assert.equal(response.status, 405, method);
    assert.deepEqual(db.calls, []);
  }
});

test('a malformed production field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['/recipes', without(SET, 'decision_id'), 'decision_id'],
    ['/recipes', { ...SET, recipe_id: 'r1' }, 'recipe_id'],
    ['/recipes', { ...SET, yield_unit_id: null }, 'yield_unit_id'],
    ['/recipes', { ...SET, yield_quantity: 1 }, 'yield_quantity'],
    ['/recipes', { ...SET, yield_quantity: '1,5' }, 'yield_quantity'],
    ['/recipes', { ...SET, yield_quantity: '-1' }, 'yield_quantity'],
    ['/recipes', { ...SET, lines: [] }, 'lines'],
    ['/recipes', { ...SET, lines: 'x' }, 'lines'],
    ['/recipes', { ...SET, lines: [null] }, 'lines[0]'],
    ['/recipes', { ...SET, lines: [{ item_unit_id: 'kg', quantity: '1' }] }, 'lines[0].item_unit_id'],
    ['/recipes', { ...SET, lines: [{ item_unit_id: KG, quantity: 4.5 }] }, 'lines[0].quantity'],
    ['/recipes', { ...SET, lines: [{ item_unit_id: KG }] }, 'lines[0].quantity'],
    ['/recipes', { ...SET, effective_from: '2027-01-01' }, 'effective_from'],
    ['/recipes', { ...SET, effective_from: '2027-02-30T06:00:00+03:00' }, 'effective_from'],
    ['/recipes', { ...SET, effective_from: 1798770000000 }, 'effective_from'],
    ['/recipes', without(SET, 'reason'), 'reason'],
    ['/recipes', { ...SET, reason: 'x'.repeat(501) }, 'reason'],
    [`/recipes/${RECIPE}/withdraw`, { ...WITHDRAW, reason: null }, 'reason'],
    ['/recipes/r1/withdraw', WITHDRAW, 'recipe_id'],
    ['/batches', without(RECORD, 'batch_id'), 'batch_id'],
    ['/batches', { ...RECORD, item_unit_id: 'tray' }, 'item_unit_id'],
    ['/batches', { ...RECORD, quantity: 2 }, 'quantity'],
    ['/batches', { ...RECORD, quantity: '' }, 'quantity'],
    ['/batches', { ...RECORD, lines: [{ item_unit_id: KG, quantity: '' }] }, 'lines[0].quantity'],
    ['/batches', { ...RECORD, produced_at: '2026-12-15T09:00:00' }, 'produced_at'],
    ['/batches', { ...RECORD, note: 5 }, 'note'],
    ['/batches', { ...RECORD, override_reason: 'x'.repeat(501) }, 'override_reason'],
    [`/batches/${BATCH}/reverse`, without(REVERSE, 'note'), 'note'],
    ['/batches/b1/reverse', REVERSE, 'batch_id'],
  ];
  for (const [path, body, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await production(post(path, body), deps(db));
    assert.equal(response.status, 400, `${path} ${field}`);
    assert.deepEqual(await json(response), { status: 'malformed', field }, `${path} ${field}`);
    assert.deepEqual(db.calls, [], `${path} ${field}`);
  }
  const reads: Array<[string, string]> = [
    ['/recipes/x', 'item_id'],
    ['/recipes?facility_id=x', 'facility_id'],
    [`/requirements?quantity=1`, 'item_unit_id'],
    [`/requirements?item_unit_id=${TRAY}`, 'quantity'],
    [`/requirements?item_unit_id=${TRAY}&quantity=1.5e3`, 'quantity'],
    [`/requirements?item_unit_id=${TRAY}&quantity=1&at=yesterday`, 'at'],
    ['/batches?to=2027-01-01', 'from'],
    ['/batches?from=2026-12-01', 'to'],
    ['/batches?from=2026-02-30&to=2026-03-01', 'from'],
    ['/batches?from=2026-12-01T00:00:00Z&to=2027-01-01', 'from'],
    ['/batches/x', 'batch_id'],
    ['/yield?to=2027-01-01', 'from'],
    ['/yield?from=2026-12-01', 'to'],
    ['/yield?from=2026-12-01&to=2026-12-32', 'to'],
  ];
  for (const [path, field] of reads) {
    const db = fakeDb(ADMIN);
    const response = await production(get(path), deps(db));
    assert.deepEqual([response.status, await json(response)], [400, { status: 'malformed', field }], path);
    assert.deepEqual(db.calls, [], path);
  }
});

test('a recipe and a batch are documents of up to 100 lines; a withdrawal and a reversal are forms', async () => {
  const full = Array.from({ length: 100 }, (_, i) => ({
    item_unit_id: `01936f00-0000-7000-8000-${String(i).padStart(12, '0')}`, quantity: '999999999999.999999',
  }));
  for (const [path, body] of [['/recipes', { ...SET, lines: full, reason: 'ب'.repeat(500) }], ['/batches', { ...RECORD, lines: full }]] as const) {
    assert.ok(JSON.stringify(body).length > 8 * 1024, `${path} is past a form's limit`);
    assert.equal((await production(post(path, body), deps(fakeDb(ADMIN)))).status, 200, `a full document fits: ${path}`);
    const over = await production(post(path, { ...body, lines: [...full, full[0]] }), deps(fakeDb(ADMIN)));
    assert.deepEqual([over.status, (await json(over))['field']], [400, 'lines'], `101 lines is too many: ${path}`);
    const big = fakeDb(ADMIN);
    const response = await production(post(path, { ...body, padding: 'x'.repeat(32 * 1024) }), deps(big));
    assert.equal(response.status, 413, path);
    assert.deepEqual(big.calls, [], path);
  }
  for (const [, path, body] of WRITES.filter(([m]) => m === 'withdrawRecipe' || m === 'reverseProductionBatch')) {
    const big = fakeDb(ADMIN);
    const response = await production(post(path, { ...body, padding: 'x'.repeat(9000) }), deps(big));
    assert.equal(response.status, 413, path);
    assert.deepEqual(big.calls, [], path);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of production refusal is answered as the person can act on it', async () => {
  const recipeRetry = new Refusal('23505', 'decision is already recorded', 'recipe_decision_pkey', null,
    'A retry of a call that already succeeded. Read erp.item_recipes() to confirm.');
  const batchRetry = new Refusal('23505', 'decision is already recorded', 'production_decision_pkey', null,
    'A retry of a call that already succeeded. Read erp.get_production_batch() to confirm.');
  const R = (state: string, message: string, constraint: string | null) => new Refusal(state, message, constraint, null, null);
  const cases: Array<[string, Refusal, number, string]> = [
    ['setRecipe', recipeRetry, 409, 'already_recorded'],
    ['withdrawRecipe', recipeRetry, 409, 'already_recorded'],
    ['recordProductionBatch', batchRetry, 409, 'already_recorded'],
    ['reverseProductionBatch', batchRetry, 409, 'already_recorded'],
    ['setRecipe', R('23505', 'SF-CHK-STRIPS already has a version from that moment', 'recipe_one_per_moment'), 409, 'conflict'],
    ['recordProductionBatch', R('23505', `batch ${BATCH} is already recorded`, 'production_batch_pkey'), 409, 'conflict'],
    ['setRecipe', R('23001', 'person may not write on capability factory.production here', null), 403, 'forbidden'],
    ['setRecipe', R('23001', 'SF-CHK-STRIPS would contain itself through SF-TEST-BATTER', 'recipe_contains_itself'), 422, 'refused'],
    ['setRecipe', R('23001', 'FP-COLA is a finished product and is not used in production', 'item_kind_not_allowed'), 422, 'refused'],
    ['withdrawRecipe', R('23001', 'the version is in force: set a new one', 'recipe_in_effect'), 422, 'refused'],
    ['recordProductionBatch', R('23001', 'RM-CHK-BREAST would go below zero', 'stock_would_go_negative'), 422, 'refused'],
    ['recordProductionBatch', R('23001', 'SF-CHK-STRIPS took a new recipe as this batch was recorded', 'production_recipe_moved'), 422, 'refused'],
    ['reverseProductionBatch', R('23001', 'RM-CHK-BREAST was counted since', 'stock_reversal_counted_since'), 422, 'refused'],
    ['setRecipe', R('23514', 'a version is in force from now or later', 'recipe_not_backdated'), 422, 'invalid'],
    ['recordProductionBatch', R('23514', 'the recipe uses RM-FRYING-OIL: say how much was used, "0" if none', 'production_recipe_line_stated'), 422, 'invalid'],
    ['recordProductionBatch', R('22023', 'production is recorded at a factory', 'production_at_a_factory'), 422, 'invalid'],
    ['recordProductionBatch', R('P0002', 'SF-CHK-STRIPS has no recipe in force', 'production_recipe_exists'), 404, 'not_found'],
    ['withdrawRecipe', R('P0002', `no recipe ${RECIPE}`, 'recipe_exists'), 404, 'not_found'],
    ['reverseProductionBatch', R('P0002', `no batch ${BATCH}`, 'production_batch_exists'), 404, 'not_found'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await production(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    if (refusal.hint !== null) assert.equal(answer['hint'], refusal.hint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  for (const [method, constraint] of [['setRecipe', 'recipe_decision_pkey'], ['recordProductionBatch', 'production_decision_pkey'],
    ['recordProductionBatch', 'stock_decision_pkey']] as const) {
    const native = new Refusal('23505', `duplicate key value violates unique constraint "${constraint}"`, constraint,
      'Key (decision_id)=(…) already exists.', null, false);
    const db = fakeDb(ADMIN, { [method]: async () => { throw native; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await production(post(path, body), deps(db));
    assert.equal(response.status, 409, constraint);
    assert.deepEqual(await response.json(), {
      status: 'conflict', message: 'a value that must be unique is already in use', constraint,
    }, `${constraint}: a native collision is a conflict, in the edge's words, with no row printed`);
  }
});

test('a read refused for want of permission says so; an error says nothing', async () => {
  const gate = new Refusal('23001', 'person may not read on capability factory.production here', null, null, null);
  const refused = await production(get(`/recipes?facility_id=${BRANCH}`), deps(fakeDb(MANAGER, { recipes: async () => { throw gate; } })));
  assert.deepEqual([refused.status, (await json(refused))['status']], [403, 'forbidden']);

  const scope = new Refusal('22023', 'recipes are read organisation-wide or at a factory', 'recipe_at_a_factory', null, null);
  const branch = await production(get(`/recipes?facility_id=${BRANCH}`), deps(fakeDb(MANAGER, { recipes: async () => { throw scope; } })));
  assert.deepEqual([branch.status, (await json(branch))['constraint']], [422, 'recipe_at_a_factory']);

  const period = new Refusal('22023', 'a period is 1 to 366 days', 'production_period', null, null);
  const long = await production(get('/batches?from=2025-01-01&to=2027-01-01'),
    deps(fakeDb(MANAGER, { productionBatches: async () => { throw period; } })));
  assert.deepEqual([long.status, (await json(long))['constraint']], [422, 'production_period']);

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.production_batch" does not exist');
    const response = await production(get(`/batches/${BATCH}?facility_id=${FACTORY}`),
      deps(fakeDb(ADMIN, { getProductionBatch: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

// --- the production plan (0041, ADR-0051 §4) ------------------------------------------

test('a plan passes its factory and its day as calendar text, and answers products and ingredients', async () => {
  const db = fakeDb(MANAGER);
  const answer = await json(await production(get(`/plan?facility_id=${FACTORY}&day=2026-12-17`), deps(db)));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['productionPlan', [FACTORY, '2026-12-17']]]);
  assert.deepEqual(answer, { status: 'ok', products: [], ingredients: [] });
  for (const path of ['/plan', '/plan?day=tomorrow', '/plan?day=2026-12-17T00:00:00Z']) {
    const none = fakeDb(MANAGER);
    const r = await production(get(path), deps(none));
    assert.equal(r.status, 400, path);
    assert.equal((await json(r))['field'], 'day');
    assert.equal(none.calls.length, 0);
  }
});

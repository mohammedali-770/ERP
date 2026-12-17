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
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { LotRow, LotsDb } from '../lots-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { CostingDb } from '../costing-db.ts';
import { lots } from '../lots.ts';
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

const TOKEN = 'ef'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const MANAGER = '01936f00-0000-7000-8000-000000000904';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ITEM = '01936f00-0000-7000-8000-000000004111';
const OTHER = '01936f00-0000-7000-8000-000000004102';
const LOT = '01936f00-0000-7000-8000-000000006806';
const STAMP = '01936f00-0000-7000-8000-000000006701';
const D1 = '01936f00-0000-7000-8000-0000000f1401';

const LOT_ROW: LotRow = {
  lot_id: LOT, code: 'RM-RICE-260925-1', item_id: ITEM, item_code: 'RM-RICE', name_en: 'Rice', name_ar: 'أرز',
  base_unit_key: 'kg', begun_on: '2026-09-25', expires_on: '2026-12-18', on_hand: '97.5', expiry_state: 'due',
  days_left: 2, warning_days: 2, begun_kind: 'receipt', begun_decision_id: STAMP, as_of_decision_id: STAMP, supplier_lot: 'RB-2611-A7',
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
const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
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
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });

const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});

/** A lots database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<LotsDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof LotsDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'stockLots') return [LOT_ROW];
    if (method === 'lotRuleHistory') return [{ decision_id: STAMP, seq: '3', kind: 'lot_rule_set', is_current: true }];
    if (method === 'lotRules' || method === 'lotTrace') return [];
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
    ...itemsNotUsed,
    ...suppliersNotUsed,
    ...transferPricesNotUsed,
    ...facilitiesNotUsed,
    ...stockNotUsed,
    ...notificationsNotUsed,
    ...stockAlertsNotUsed,
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    ...purchaseOrdersNotUsed,
    ...orderingSetupNotUsed,
    ...branchOrdersNotUsed,
    ...branchOrderReportsNotUsed,
    ...productionNotUsed,
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...cashPurchasesNotUsed,
    ...tillSalesNotUsed,
    ...homeNotUsed,
    ...costingNotUsed,
    stockLots: record('stockLots') as LotsDb['stockLots'],
    lotTrace: record('lotTrace') as LotsDb['lotTrace'],
    lotRules: record('lotRules') as LotsDb['lotRules'],
    lotRuleHistory: record('lotRuleHistory') as LotsDb['lotRuleHistory'],
    setLotRule: record('setLotRule') as LotsDb['setLotRule'],
    clearLotRule: record('clearLotRule') as LotsDb['clearLotRule'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/lots';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const SET = { decision_id: D1, warning_days: 2, shelf_life_days: null, expected_decision_id: STAMP, reason: 'Rice keeps a month.' };
const CLEAR = { decision_id: D1, expected_decision_id: STAMP, reason: 'Rice no longer expires here.' };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['setLotRule', `/rules/${ITEM}`, SET],
  ['clearLotRule', `/rules/${ITEM}/clear`, CLEAR],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor ---------------------------------------------------------------

test('CONTROL: every lots write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(MANAGER);
    const forged = { ...body, actor_id: ADMIN, p_actor_id: ADMIN, actor: ADMIN, person_id: ADMIN };
    const response = await lots(post(path, forged, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, method);
    assert.equal(db.calls.length, 1, method);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, `${method} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${method} passed no forged id`);
  }
});

test('every lots read asks as the signed-in person, at the facility asked', async () => {
  const reads = [['stockLots', ''], ['lotRules', '/rules'], ['lotRuleHistory', `/rules/${ITEM}`], ['lotTrace', `/${LOT}/trace`]] as const;
  for (const [method, path] of reads) {
    const db = fakeDb(MANAGER);
    const response = await lots(get(`${path}?facility_id=${WAREHOUSE}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), path);
    assert.match(JSON.stringify(db.calls[0]!.args), new RegExp(WAREHOUSE), `${path} passed the facility`);
  }
});

test('without a session nothing reaches a lots route', async () => {
  for (const request of [get('', {}), get('/rules', {}), get(`/${LOT}/trace`, {}), ...WRITES.map(([, path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await lots(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('each write calls its database route with the request\'s fields, each in its place, and no facility', async () => {
  const expected: Record<string, unknown> = {
    setLotRule: { decisionId: D1, itemId: ITEM, warningDays: 2, shelfLifeDays: null, expectedDecisionId: STAMP, reason: 'Rice keeps a month.' },
    clearLotRule: { decisionId: D1, itemId: ITEM, expectedDecisionId: STAMP, reason: 'Rice no longer expires here.' },
  };
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN);
    const response = await lots(post(path, { ...body, facility_id: WAREHOUSE }), deps(db));
    assert.deepEqual(db.calls[0]!.args, [expected[method]], `${method}: a rule is the item's, organisation-wide`);
    assert.deepEqual(await response.json(), { status: 'ok', decision_id: D1 }, `${method} answers with its decision id`);
  }
});

test('a shelf life travels as a whole number of days, and a first rule states that the form read none', async () => {
  const db = fakeDb(ADMIN);
  const response = await lots(post(`/rules/${OTHER}`, { ...SET, shelf_life_days: 3, expected_decision_id: null }), deps(db));
  assert.equal(response.status, 200);
  const args = db.calls[0]!.args[0] as { itemId: string; shelfLifeDays: unknown; expectedDecisionId: unknown };
  assert.deepEqual([args.itemId, args.shelfLifeDays, args.expectedDecisionId], [OTHER, 3, null]);
});

test('CONTROL: a stamp or a shelf life left out is malformed, never read as none', async () => {
  for (const field of ['expected_decision_id', 'shelf_life_days']) {
    const db = fakeDb(ADMIN);
    const response = await lots(post(`/rules/${ITEM}`, without(SET, field)), deps(db));
    assert.equal(response.status, 400, field);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('the item a rule is set or cleared for is the one the path names, whatever the body says', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN);
    const response = await lots(post(path, { ...body, item_id: OTHER }), deps(db));
    assert.equal(response.status, 200, method);
    assert.equal((db.calls[0]!.args[0] as { itemId: string }).itemId, ITEM, method);
  }
});

test('the reads pass their ids and facility; lots are held only unless asked', async () => {
  const held = fakeDb(ADMIN);
  const answer = await json(await lots(get(`?facility_id=${WAREHOUSE}`), deps(held)));
  assert.deepEqual(held.calls[0]!.args, [{ facilityId: WAREHOUSE, itemId: null, heldOnly: true }]);
  const row = answer['lots'][0];
  assert.deepEqual([row.on_hand, row.expires_on, row.days_left], ['97.5', '2026-12-18', 2], 'a quantity and a day come back as text');

  const all = fakeDb(ADMIN);
  await lots(get(`?facility_id=${WAREHOUSE}&item_id=${ITEM}&held=false`), deps(all));
  assert.deepEqual(all.calls[0]!.args, [{ facilityId: WAREHOUSE, itemId: ITEM, heldOnly: false }]);

  const none = fakeDb(ADMIN);
  await lots(get(''), deps(none));
  assert.deepEqual(none.calls[0]!.args, [{ facilityId: null, itemId: null, heldOnly: true }],
    'with no facility the edge asks with none, and 0029 refuses it');

  const trace = fakeDb(ADMIN);
  await lots(get(`/${LOT}/trace?facility_id=${WAREHOUSE}`), deps(trace));
  assert.deepEqual(trace.calls[0]!.args, [WAREHOUSE, LOT]);

  const rules = fakeDb(ADMIN);
  await lots(get('/rules'), deps(rules));
  assert.deepEqual(rules.calls[0]!.args, [null], 'rules are read organisation-wide when no facility is named');

  const history = fakeDb(ADMIN);
  const h = await json(await lots(get(`/rules/${ITEM}`), deps(history)));
  assert.deepEqual(history.calls[0]!.args, [null, ITEM]);
  assert.equal(h['decisions'][0].is_current, true);
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  for (const request of [
    get('/x'), get(`/${LOT}`), get(`/${LOT}/trace/x`), get(`/rules/${ITEM}/clear`), get(`/rules/${ITEM}/x`),
    post('', SET), post('/rules', SET), post(`/${LOT}/trace`, SET), post(`/rules/${ITEM}/set`, SET),
    post(`/rules/${ITEM}/clear/x`, CLEAR), post('/clear', CLEAR),
  ]) {
    const db = fakeDb(ADMIN);
    const response = await lots(request, deps(db));
    assert.equal(response.status, 404, `${request.method} ${new URL(request.url).pathname}`);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  const del = await lots(new Request(`${base}/rules/${ITEM}`, { method: 'DELETE', headers: auth }), deps(fakeDb(ADMIN)));
  assert.equal(del.status, 405, 'there is no delete: a rule is cleared, by a decision');
});

// --- shape -------------------------------------------------------------------

test('a malformed lots field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[Request, string]> = [
    [get('?facility_id=nope'), 'facility_id'],
    [get('?item_id=nope'), 'item_id'],
    [get('?item_id='), 'item_id'],
    [get('?held=yes'), 'held'],
    [get('/rules?facility_id=nope'), 'facility_id'],
    [get('/rules/not-a-uuid'), 'item_id'],
    [get('/not-a-uuid/trace'), 'lot_id'],
    [post(`/rules/${ITEM}`, { ...SET, decision_id: 'x' }), 'decision_id'],
    [post('/rules/not-a-uuid', SET), 'item_id'],
    // Days are whole numbers: not text, not a fraction, not missing.
    [post(`/rules/${ITEM}`, without(SET, 'warning_days')), 'warning_days'],
    [post(`/rules/${ITEM}`, { ...SET, warning_days: '2' }), 'warning_days'],
    [post(`/rules/${ITEM}`, { ...SET, warning_days: 2.5 }), 'warning_days'],
    [post(`/rules/${ITEM}`, { ...SET, warning_days: null }), 'warning_days'],
    [post(`/rules/${ITEM}`, { ...SET, shelf_life_days: '3' }), 'shelf_life_days'],
    [post(`/rules/${ITEM}`, { ...SET, shelf_life_days: 1.5 }), 'shelf_life_days'],
    // Empty is not none: a stamp field never filled must not pass for a read absence.
    [post(`/rules/${ITEM}`, { ...SET, expected_decision_id: '' }), 'expected_decision_id'],
    [post(`/rules/${ITEM}`, { ...SET, expected_decision_id: 'x' }), 'expected_decision_id'],
    [post(`/rules/${ITEM}/clear`, { ...CLEAR, expected_decision_id: null }), 'expected_decision_id'],
    [post(`/rules/${ITEM}/clear`, without(CLEAR, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/rules/${ITEM}`, without(SET, 'reason')), 'reason'],
    [post(`/rules/${ITEM}`, { ...SET, reason: 'x'.repeat(501) }), 'reason'],
    [post(`/rules/${ITEM}/clear`, without(CLEAR, 'reason')), 'reason'],
    [post(`/rules/${ITEM}/clear`, without(CLEAR, 'decision_id')), 'decision_id'],
    [post(`/rules/${ITEM}`, 'not json'), 'body'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await lots(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('a write is a form: past 8 KiB is 413', async () => {
  for (const [, path, body] of WRITES) {
    const db = fakeDb(ADMIN);
    const response = await lots(post(path, { ...body, reason: 'x'.repeat(9000) }), deps(db));
    assert.equal(response.status, 413, path);
    assert.deepEqual(db.calls, [], path);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of lots refusal is answered as the person can act on it', async () => {
  const cases: Array<[string, Refusal, number, string]> = [
    ['setLotRule', new Refusal('23505', 'decision is already recorded', 'lot_rule_decision_pkey', null, 'Read erp.lot_rule_history() to confirm.'), 409, 'already_recorded'],
    ['clearLotRule', new Refusal('23505', 'decision is already recorded', 'lot_rule_decision_pkey', null, null), 409, 'already_recorded'],
    ['setLotRule', new Refusal('23001', 'the lot rule of RM-RICE has changed since it was read', 'lot_rule_stale', null, null), 409, 'stale'],
    ['clearLotRule', new Refusal('23001', 'the lot rule of RM-RICE has changed since it was read', 'lot_rule_stale', null, null), 409, 'stale'],
    ['setLotRule', new Refusal('23001', 'person may not write on capability inventory.items here', null, null, null), 403, 'forbidden'],
    ['setLotRule', new Refusal('23001', 'the lot rule of RM-RICE already stands so', 'lot_rule_unchanged', null, null), 422, 'refused'],
    ['clearLotRule', new Refusal('23001', 'RM-RICE has no lot rule', 'lot_rule_not_set', null, null), 422, 'refused'],
    ['setLotRule', new Refusal('23514', 'RM-RICE is a raw_ingredient: its expiry is on its label', 'lot_rule_shelf_life_is_for_what_is_made', null, null), 422, 'invalid'],
    ['setLotRule', new Refusal('23514', 'a warning period is 0 to 365 days', 'lot_rule_warning_days_is_valid', null, '0 tells only on the day it expires.'), 422, 'invalid'],
    ['setLotRule', new Refusal('23514', 'a shelf life is 1 to 3650 days', 'lot_rule_shelf_life_is_valid', null, null), 422, 'invalid'],
    ['clearLotRule', new Refusal('P0002', `no item ${ITEM}`, 'item_exists', null, null), 404, 'not_found'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await lots(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    if (refusal.hint !== null) assert.equal(answer['hint'], refusal.hint);
  }
});

test('CONTROL: only a route\'s own lot-rule retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "lot_rule_decision_pkey"',
    'lot_rule_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw native; } });
    const response = await lots(post(path, body), deps(db));
    assert.equal(response.status, 409, method);
    assert.deepEqual(await response.json(), {
      status: 'conflict', message: 'a value that must be unique is already in use', constraint: 'lot_rule_decision_pkey',
    }, `${method}: a native collision is a conflict, in the edge's words, with no row printed`);
  }
});

test('a lot read without a facility, or of a lot not there, says so; an error says nothing', async () => {
  const unnamed = new Refusal('22023', 'stock is held at a facility: choose one', 'stock_facility_required', null, null);
  const none = await lots(get(''), deps(fakeDb(ADMIN, { stockLots: async () => { throw unnamed; } })));
  assert.equal(none.status, 422);
  assert.equal((await json(none))['constraint'], 'stock_facility_required');

  const missing = new Refusal('P0002', `no lot ${LOT} at this facility`, 'stock_lot_exists', null, null);
  const elsewhere = await lots(get(`/${LOT}/trace?facility_id=${WAREHOUSE}`),
    deps(fakeDb(ADMIN, { lotTrace: async () => { throw missing; } })));
  assert.equal(elsewhere.status, 404);
  assert.equal((await json(elsewhere))['constraint'], 'stock_lot_exists');

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.stock_lot" does not exist');
    const response = await lots(get(`?facility_id=${WAREHOUSE}`),
      deps(fakeDb(ADMIN, { stockLots: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

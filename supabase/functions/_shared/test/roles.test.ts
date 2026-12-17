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
import type { PreferencesDb } from '../preferences-db.ts';
import { roles } from '../roles.ts';
import { people } from '../people.ts';
import { Refusal } from '../refusal.ts';
import type { TillSalesDb } from '../till-sales-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { RolesDb, RolesAnswer } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { PaymentRequestsDb } from '../payment-requests-db.ts';
import type { SupplierInvoicesDb } from '../supplier-invoices-db.ts';
import { notUsed } from './not-used.ts';
import { messagesNotUsed } from './messages-not-used.ts';
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', { branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true });

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000f6001';
const WH = '01936f00-0000-7000-8000-000000000403';

const ROLES: RolesAnswer = { roles: [{ role_key: 'shift_lead', permissions: [] }], capabilities: [{ capability_key: 'inventory.items' }] };

type Call = { method: string; person: string; args: unknown[] };

const paymentRequestsNotUsed = notUsed<PaymentRequestsDb>('payment requests', {
  paymentRequests: true, getPaymentRequest: true, supplierInvoicesToPay: true, raisePaymentRequest: true,
  decidePaymentRequest: true, markPaymentRequestPaid: true,
  paymentChanges: true, getPaymentChange: true, requestPaymentChange: true, decidePaymentChange: true,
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
const supplierInvoicesNotUsed = notUsed<SupplierInvoicesDb>('supplier invoices', {
  supplierInvoices: true, getSupplierInvoice: true, purchaseOrdersToInvoice: true, purchaseOrderForInvoice: true,
  recordSupplierInvoice: true, decideSupplierInvoice: true,
  supplierInvoiceCopies: true, supplierInvoiceCopyContent: true, addSupplierInvoiceCopy: true,
});

const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});
const preferencesNotUsed = notUsed<PreferencesDb>('preferences', { myPreferences: true, saveMyPreference: true });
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
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});
const capabilitiesNotUsed = notUsed<CapabilitiesDb>('capabilities', {
  listCapabilities: true, capabilityHistory: true, setCapabilityState: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});

/** A roles database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<RolesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof RolesDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    if (method === 'listRoles') return ROLES;
    if (method === 'roleHistory' || method === 'listPeople') return [];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  const methods: (keyof RolesDb)[] = ['listRoles', 'roleHistory', 'createRole', 'renameRole', 'changeRolePermissions',
    'retireRole', 'listPeople', 'grantRole', 'revokeRole'];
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
    ...capabilitiesNotUsed,
    ...(Object.fromEntries(methods.map((m) => [m, record(m)])) as unknown as RolesDb),
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (fn: string, path: string) => `https://edge.example.test/functions/v1/${fn}${path}`;
const get = (fn: string, path: string, headers: Record<string, string> = auth) =>
  new Request(url(fn, path), { method: 'GET', headers });
const post = (fn: string, path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(fn, path), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const route = (fn: string) => (fn === 'roles' ? roles : people);

const PERMS = [{ capability_key: 'inventory.items', action: 'read' }];
const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>, string, unknown]> = [
  ['roles', '', { decision_id: D1, role_key: 'shift_lead', name_en: 'Lead', name_ar: 'مشرف', permissions: PERMS, reason: 'r' },
   'createRole', { decisionId: D1, roleKey: 'shift_lead', nameEn: 'Lead', nameAr: 'مشرف', permissions: PERMS, reason: 'r' }],
  ['roles', '/shift_lead/rename', { decision_id: D1, name_en: 'Lead', name_ar: 'مشرف', reason: 'r' },
   'renameRole', { decisionId: D1, roleKey: 'shift_lead', nameEn: 'Lead', nameAr: 'مشرف', reason: 'r' }],
  ['roles', '/shift_lead/permissions', { decision_id: D1, granted: PERMS, revoked: [], reason: 'r' },
   'changeRolePermissions', { decisionId: D1, roleKey: 'shift_lead', granted: PERMS, revoked: [], reason: 'r' }],
  ['roles', '/shift_lead/retire', { decision_id: D1, reason: 'r' },
   'retireRole', { decisionId: D1, roleKey: 'shift_lead', reason: 'r' }],
  ['people', `/${CASHIER}/roles/grant`, { decision_id: D1, role_key: 'shift_lead', facility_id: WH, reason: 'r' },
   'grantRole', { decisionId: D1, personId: CASHIER, roleKey: 'shift_lead', facilityId: WH, reason: 'r' }],
  ['people', `/${CASHIER}/roles/revoke`, { decision_id: D1, role_key: 'shift_lead', facility_id: null, reason: 'r' },
   'revokeRole', { decisionId: D1, personId: CASHIER, roleKey: 'shift_lead', facilityId: null, reason: 'r' }],
];

// --- the actor -----------------------------------------------------------------

test('CONTROL: every write is made by the signed-in person, whatever the request names', async () => {
  for (const [fn, path, body, method, expected] of WRITES) {
    const db = fakeDb(ADMIN);
    const forged = { ...body, actor_id: CASHIER, p_actor_id: CASHIER };
    const response = await route(fn)(post(fn, `${path}?actor_id=${CASHIER}`, forged, { ...auth, 'x-person-id': CASHIER }), deps(db));
    assert.equal(response.status, 200, `${fn}${path}`);
    assert.deepEqual(db.calls, [{ method, person: ADMIN, args: [expected] }], `${fn}${path}`);
  }
});

test('the reads are asked as the signed-in person', async () => {
  const cases: ReadonlyArray<readonly [string, string, string, unknown[]]> = [
    ['roles', '', 'listRoles', []],
    ['roles', '/shift_lead/history', 'roleHistory', ['shift_lead']],
    ['people', '', 'listPeople', []],
  ];
  for (const [fn, path, method, args] of cases) {
    const db = fakeDb(ADMIN);
    const response = await route(fn)(get(fn, `${path}?actor_id=${CASHIER}`), deps(db));
    assert.equal(response.status, 200, `${fn}${path}`);
    assert.deepEqual(db.calls, [{ method, person: ADMIN, args }], `${fn}${path}`);
  }
  const body = await json(await roles(get('roles', ''), deps(fakeDb(ADMIN))));
  assert.deepEqual(body['roles'], ROLES.roles);
  assert.deepEqual(body['capabilities'], ROLES.capabilities);
});

test('without a session nothing reaches the database', async () => {
  for (const [fn, path, body] of WRITES) {
    const db = fakeDb(null);
    assert.equal((await route(fn)(post(fn, path, body, {}), deps(db))).status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- shape ---------------------------------------------------------------------

test('the role changed is the path, and a permission carries on only its capability and action', async () => {
  const db = fakeDb(ADMIN);
  await roles(post('roles', '/shift_lead/permissions', {
    decision_id: D1, role_key: 'administrator', reason: 'r', revoked: [],
    granted: [{ capability_key: 'inventory.items', action: 'write', role_key: 'administrator', facility_id: WH }],
  }), deps(db));
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, roleKey: 'shift_lead', granted: [{ capability_key: 'inventory.items', action: 'write' }], revoked: [], reason: 'r',
  }]);
});

test('a grant or revoke states where: a facility, or null for organisation-wide, never left out', async () => {
  for (const facility of [undefined, '']) {
    const db = fakeDb(ADMIN);
    const body: Record<string, unknown> = { decision_id: D1, role_key: 'shift_lead', reason: 'r' };
    if (facility !== undefined) body['facility_id'] = facility;
    const response = await people(post('people', `/${CASHIER}/roles/grant`, body), deps(db));
    assert.equal(response.status, 400);
    assert.equal((await json(response))['field'], 'facility_id');
    assert.deepEqual(db.calls, []);
  }
});

test('a malformed field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: ReadonlyArray<readonly [string, string, unknown, string]> = [
    ['roles', '', { decision_id: D1, role_key: 'Shift Lead', name_en: 'a', name_ar: 'b', permissions: [], reason: 'r' }, 'role_key'],
    ['roles', '', { decision_id: D1, role_key: 'shift_lead', name_en: 'a', name_ar: 'b', reason: 'r' }, 'permissions'],
    ['roles', '', { decision_id: D1, role_key: 'shift_lead', name_en: 'a', name_ar: 'b', permissions: ['inventory.items:read'], reason: 'r' }, 'permissions'],
    ['roles', '', { decision_id: D1, role_key: 'shift_lead', name_en: 'a', name_ar: 'b', permissions: [{ capability_key: 'x', action: 1 }], reason: 'r' }, 'permissions'],
    ['roles', '', { role_key: 'shift_lead', name_en: 'a', name_ar: 'b', permissions: [], reason: 'r' }, 'decision_id'],
    ['roles', '/shift_lead/rename', { decision_id: D1, name_en: 'a', reason: 'r' }, 'name_ar'],
    ['roles', '/shift_lead/permissions', { decision_id: D1, granted: [], reason: 'r' }, 'revoked'],
    ['roles', '/Shift/retire', { decision_id: D1, reason: 'r' }, 'role_key'],
    ['roles', '/shift_lead/retire', { decision_id: D1 }, 'reason'],
    ['people', '/not-a-person/roles/grant', { decision_id: D1, role_key: 'shift_lead', facility_id: null, reason: 'r' }, 'person_id'],
    ['people', `/${CASHIER}/roles/grant`, { decision_id: D1, facility_id: null, reason: 'r' }, 'role_key'],
  ];
  for (const [fn, path, body, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await route(fn)(post(fn, path, body), deps(db));
    assert.equal(response.status, 400, `${fn}${path} ${JSON.stringify(body)}`);
    assert.equal((await json(response))['field'], field, `${fn}${path}`);
    assert.deepEqual(db.calls, []);
  }
});

test('an unknown path is 404 before any field is read', async () => {
  for (const [fn, path] of [['roles', '/shift_lead/delete'], ['roles', '/a/b/c'], ['people', `/${CASHIER}/roles`], ['people', '/x']]) {
    const db = fakeDb(ADMIN);
    assert.equal((await route(fn!)(post(fn!, path!, 'not json'), deps(db))).status, 404, `${fn}${path}`);
    assert.deepEqual(db.calls, []);
  }
});

// --- refusals --------------------------------------------------------------------

test('a database refusal is an answer: a retry, a permission already held, a role still held, someone not permitted', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'role_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23505', 'role shift_lead already exists', 'role_key_is_taken', null, null), 409, 'conflict'],
    [new Refusal('23001', 'role shift_lead already holds inventory.items read', 'role_permission_unchanged', null, null), 422, 'refused'],
    [new Refusal('23001', 'role keeps its administration', 'role_keeps_its_administration', null, null), 422, 'refused'],
    [new Refusal('23001', 'role is still held', 'role_is_held', null, null), 422, 'refused'],
    [new Refusal('23001', 'person may not write on capability platform.identity_admin here', null, null, null), 403, 'forbidden'],
    [new Refusal('P0002', 'no role shift_lead', 'role_exists', null, null), 404, 'not_found'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { changeRolePermissions: async () => { throw refusal; } });
    const response = await roles(post('roles', '/shift_lead/permissions', { decision_id: D1, granted: PERMS, revoked: [], reason: 'r' }), deps(db));
    assert.equal(response.status, http, refusal.constraint ?? 'forbidden');
    const b = await json(response);
    assert.equal(b['status'], status);
  }
  const db = fakeDb(ADMIN, { grantRole: async () => { throw new Refusal('23505', 'already recorded', 'identity_decision_pkey', null, null); } });
  const response = await people(post('people', `/${CASHIER}/roles/grant`, { decision_id: D1, role_key: 'shift_lead', facility_id: null, reason: 'r' }), deps(db));
  assert.equal(response.status, 409);
  assert.equal((await json(response))['status'], 'already_recorded');
});

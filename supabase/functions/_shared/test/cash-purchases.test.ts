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
import type { TillSalesDb } from '../till-sales-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { CashPurchaseRow, CashPurchasesDb } from '../cash-purchases-db.ts';
import { cashPurchases } from '../cash-purchases.ts';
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
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const SUPPLIER = '01936f00-0000-7000-8000-000000005103';
const KG = '01936f00-0000-7000-8000-000000004225';
const BAG = '01936f00-0000-7000-8000-000000004226';
const D1 = '01936f00-0000-7000-8000-0000000f1501';
const D2 = '01936f00-0000-7000-8000-0000000f1502';

const ROW: CashPurchaseRow = {
  decision_id: D1, business_date: '2026-12-16', occurred_at: '2026-12-16T08:00:00+00:00', supplier_id: SUPPLIER,
  supplier_code: 'SUP-LOCAL', supplier_name_en: 'Corner Grocer', supplier_name_ar: 'بقالة الزاوية', slip_number: '77',
  currency: 'SAR', total_minor: 6650, line_count: 2, bought_by: MANAGER, reversed_by_decision_id: null,
};

type Call = { method: string; actor: string; args: unknown[] };

const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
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
const tillSalesNotUsed = notUsed<TillSalesDb>('till sales', {
  importTillSales: true, setTillProductMapping: true, clearTillProductMapping: true, tillSalesImports: true,
  tillProducts: true, tillProductMappings: true, tillSalesByBranch: true, tillSalesByProduct: true, tillSalesUsage: true,
});
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true, productionYield: true, productionPlan: true,
});
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});

const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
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


/** A cash purchases database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<CashPurchasesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof CashPurchasesDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'cashPurchases') return [ROW];
    if (method === 'getCashPurchase') return { ...ROW, lines: [] };
    if (method === 'stockDay') {
      return [{ item_id: KG, code: 'RM-RICE', name_en: 'Rice', name_ar: 'أرز', item_kind: 'raw_ingredient', base_unit_key: 'kg',
                opening: '100', closing: '103.5', moved: [{ kind: 'receipt', direction: 'in', base_quantity: '3.5' }] }];
    }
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
    ...costingNotUsed,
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
    ...productionNotUsed,
    ...tillSalesNotUsed,
    ...lotsNotUsed,
    ...homeNotUsed,
    ...preferencesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...supplierInvoicesNotUsed,
    ...paymentRequestsNotUsed,
    cashPurchases: record('cashPurchases') as CashPurchasesDb['cashPurchases'],
    getCashPurchase: record('getCashPurchase') as CashPurchasesDb['getCashPurchase'],
    stockDay: record('stockDay') as CashPurchasesDb['stockDay'],
    recordCashPurchase: record('recordCashPurchase') as CashPurchasesDb['recordCashPurchase'],
    reverseCashPurchase: record('reverseCashPurchase') as CashPurchasesDb['reverseCashPurchase'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/cash-purchases';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const BUY = {
  decision_id: D1, facility_id: WAREHOUSE, supplier_id: SUPPLIER, bought_at: null, slip_number: '77',
  lines: [{ item_unit_id: KG, quantity: '5', amount_minor: 2250, vat_included: false }, { item_unit_id: BAG, quantity: '2', amount_minor: 4400, vat_included: true, expiry_date: '2027-01-05' }],
};
const UNDO = { decision_id: D2, facility_id: WAREHOUSE, reason: 'Entered twice.', override_reason: null };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['recordCashPurchase', '', BUY],
  ['reverseCashPurchase', `/${D1}/reverse`, UNDO],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));
const withLine = (line: Record<string, unknown>) => ({ ...BUY, lines: [line] });

// --- the actor ---------------------------------------------------------------

test('CONTROL: every cash purchases write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(MANAGER);
    const forged = { ...body, actor_id: ADMIN, p_actor_id: ADMIN, actor: ADMIN, person_id: ADMIN, bought_by: ADMIN };
    const response = await cashPurchases(post(path, forged, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, method);
    assert.equal(db.calls.length, 1, method);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, `${method} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${method} passed no forged id`);
  }
});

test('every cash purchases read asks as the signed-in person, at the facility asked', async () => {
  const reads = [
    ['cashPurchases', '?from=2026-12-01&to=2027-01-01'], ['stockDay', '/day?day=2026-12-16'], ['getCashPurchase', `/${D1}?`],
  ] as const;
  for (const [method, path] of reads) {
    const db = fakeDb(MANAGER);
    const response = await cashPurchases(get(`${path}&facility_id=${WAREHOUSE}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, MANAGER, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), path);
    assert.match(JSON.stringify(db.calls[0]!.args), new RegExp(WAREHOUSE), `${path} passed the facility`);
  }
});

test('without a session nothing reaches a cash purchases route', async () => {
  for (const request of [get('?from=2026-12-01&to=2027-01-01', {}), get('/day?day=2026-12-16', {}), get(`/${D1}`, {}),
                         ...WRITES.map(([, path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await cashPurchases(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('each write calls its database route with the request\'s fields, each in its place', async () => {
  const expected: Record<string, unknown> = {
    recordCashPurchase: {
      decisionId: D1, facilityId: WAREHOUSE, supplierId: SUPPLIER, boughtAt: null, slipNumber: '77',
      lines: [{ item_unit_id: KG, quantity: '5', amount_minor: 2250, vat_included: false }, { item_unit_id: BAG, quantity: '2', amount_minor: 4400, vat_included: true, expiry_date: '2027-01-05' }],
    },
    reverseCashPurchase: { decisionId: D2, facilityId: WAREHOUSE, purchaseDecisionId: D1, reason: 'Entered twice.', overrideReason: null },
  };
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN);
    const response = await cashPurchases(post(path, body), deps(db));
    assert.deepEqual(db.calls[0]!.args, [expected[method]], method);
    assert.deepEqual(await response.json(), { status: 'ok', decision_id: body['decision_id'] }, `${method} answers with its decision id`);
  }
});

test('a line carries on only its pack, its quantity, what was paid, whether the slip showed VAT and its expiry: anything else is dropped', async () => {
  const db = fakeDb(ADMIN);
  const response = await cashPurchases(post('', withLine({
    item_unit_id: KG, quantity: '1.5', amount_minor: 675, vat_included: true, price_minor: 450, direction: 'out', lot_id: D2, supplier_id: ADMIN,
  })), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual((db.calls[0]!.args[0] as { lines: unknown }).lines, [{ item_unit_id: KG, quantity: '1.5', amount_minor: 675, vat_included: true }]);
});

test('a moment travels with its offset, and an empty slip number is sent as the person typed it', async () => {
  const db = fakeDb(ADMIN);
  await cashPurchases(post('', { ...BUY, bought_at: '2026-12-15T07:30:00+03:00', slip_number: null }), deps(db));
  const args = db.calls[0]!.args[0] as { boughtAt: unknown; slipNumber: unknown };
  assert.deepEqual([args.boughtAt, args.slipNumber], ['2026-12-15T07:30:00+03:00', null]);
});

test('the purchase reversed is the one the path names, whatever the body says', async () => {
  const db = fakeDb(ADMIN);
  const response = await cashPurchases(post(`/${D1}/reverse`, { ...UNDO, purchase_decision_id: ADMIN, target: ADMIN }), deps(db));
  assert.equal(response.status, 200);
  assert.equal((db.calls[0]!.args[0] as { purchaseDecisionId: string }).purchaseDecisionId, D1);
});

test('the reads pass their period, day and id; amounts answer as whole halalas and quantities as text', async () => {
  const list = fakeDb(ADMIN);
  const answer = await json(await cashPurchases(get(`?facility_id=${WAREHOUSE}&from=2026-12-01&to=2027-01-01`), deps(list)));
  assert.deepEqual(list.calls[0]!.args, [{ facilityId: WAREHOUSE, from: '2026-12-01', to: '2027-01-01' }]);
  assert.equal(answer['purchases'][0].total_minor, 6650);

  const day = fakeDb(ADMIN);
  const d = await json(await cashPurchases(get(`/day?facility_id=${FACTORY}&day=2026-12-16`), deps(day)));
  assert.deepEqual(day.calls[0]!.args, [FACTORY, '2026-12-16']);
  assert.deepEqual([d['items'][0].opening, d['items'][0].closing], ['100', '103.5']);

  const one = fakeDb(ADMIN);
  await cashPurchases(get(`/${D1}`), deps(one));
  assert.deepEqual(one.calls[0]!.args, [null, D1], 'with no facility the edge asks with none, and 0034 refuses it');
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  for (const request of [
    get(`/${D1}/x`), get('/day/x'), post('/day', BUY), post(`/${D1}`, BUY), post('/day/reverse', UNDO),
    post(`/${D1}/reverse/x`, UNDO), post(`/${D1}/cancel`, UNDO),
  ]) {
    const db = fakeDb(ADMIN);
    const response = await cashPurchases(request, deps(db));
    assert.equal(response.status, 404, `${request.method} ${new URL(request.url).pathname}`);
    assert.deepEqual(await response.json(), { status: 'no_such_route' });
    assert.deepEqual(db.calls, []);
  }
  const del = await cashPurchases(new Request(`${base}/${D1}`, { method: 'DELETE', headers: auth }), deps(fakeDb(ADMIN)));
  assert.equal(del.status, 405, 'there is no delete: a cash purchase is reversed');
});

// --- shape -------------------------------------------------------------------

test('a malformed cash purchases field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[Request, string]> = [
    [get('?facility_id=nope&from=2026-12-01&to=2027-01-01'), 'facility_id'],
    [get('?to=2027-01-01'), 'from'],
    [get('?from=2026-12-01'), 'to'],
    [get('?from=2026-12-01T00:00:00Z&to=2027-01-01'), 'from'],
    [get('?from=2026-02-30&to=2027-01-01'), 'from'],
    [get('/day'), 'day'],
    [get('/day?day='), 'day'],
    [get('/day?day=2026-12-32'), 'day'],
    [get('/not-a-uuid'), 'decision_id'],
    [post('', without(BUY, 'decision_id')), 'decision_id'],
    // A stock write names its facility: null is not organisation-wide.
    [post('', { ...BUY, facility_id: null }), 'facility_id'],
    [post('', without(BUY, 'facility_id')), 'facility_id'],
    [post('', without(BUY, 'supplier_id')), 'supplier_id'],
    [post('', { ...BUY, bought_at: '2026-12-15T07:30:00' }), 'bought_at'],
    [post('', { ...BUY, bought_at: '2026-02-30T07:30:00+03:00' }), 'bought_at'],
    [post('', { ...BUY, lines: [] }), 'lines'],
    [post('', without(BUY, 'lines')), 'lines'],
    [post('', { ...BUY, lines: ['x'] }), 'lines[0]'],
    [post('', withLine({ quantity: '1', amount_minor: 1 })), 'lines[0].item_unit_id'],
    // A quantity is decimal text: never a number, never a comma.
    [post('', withLine({ item_unit_id: KG, quantity: 1, amount_minor: 1 })), 'lines[0].quantity'],
    [post('', withLine({ item_unit_id: KG, quantity: '1,5', amount_minor: 1 })), 'lines[0].quantity'],
    // An amount is whole halalas as a JSON number: never text, never a fraction, never missing.
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: '450' })), 'lines[0].amount_minor'],
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 4.5 })), 'lines[0].amount_minor'],
    [post('', withLine({ item_unit_id: KG, quantity: '1' })), 'lines[0].amount_minor'],
    // Whether the slip showed VAT is a JSON boolean on every line, never missing, never text (0039).
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 1 })), 'lines[0].vat_included'],
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 1, vat_included: 'yes' })), 'lines[0].vat_included'],
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 1, vat_included: null })), 'lines[0].vat_included'],
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 1, vat_included: false, expiry_date: '2027-02-30' })), 'lines[0].expiry_date'],
    [post('', withLine({ item_unit_id: KG, quantity: '1', amount_minor: 1, vat_included: false, expiry_date: '2027-01-05T00:00:00Z' })), 'lines[0].expiry_date'],
    [post('', { ...BUY, slip_number: 'x'.repeat(65) }), 'slip_number'],
    [post(`/${D1}/reverse`, without(UNDO, 'reason')), 'reason'],
    [post(`/${D1}/reverse`, { ...UNDO, facility_id: null }), 'facility_id'],
    [post('/not-a-uuid/reverse', UNDO), 'decision_id'],
    [post('', 'not json'), 'body'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await cashPurchases(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('a cash purchase is a document up to 64 KiB, and a reversal a form up to 8 KiB', async () => {
  const many = Array.from({ length: 200 }, () => ({ item_unit_id: KG, quantity: '123456.123456', amount_minor: 123456789, vat_included: false }));
  const big = fakeDb(ADMIN);
  assert.equal((await cashPurchases(post('', { ...BUY, lines: many }), deps(big))).status, 200, '200 lines fit');
  const tooBig = fakeDb(ADMIN);
  assert.equal((await cashPurchases(post('', { ...BUY, slip_number: null, note: 'x'.repeat(70000) }), deps(tooBig))).status, 413);
  const undo = fakeDb(ADMIN);
  assert.equal((await cashPurchases(post(`/${D1}/reverse`, { ...UNDO, reason: 'x'.repeat(9000) }), deps(undo))).status, 413);
});

// --- refusals ------------------------------------------------------------------

test('each kind of cash purchases refusal is answered as the person can act on it', async () => {
  const cases: Array<[string, Refusal, number, string]> = [
    ['recordCashPurchase', new Refusal('23505', 'stock decision is already recorded', 'stock_decision_pkey', null, null), 409, 'already_recorded'],
    ['reverseCashPurchase', new Refusal('23505', 'stock decision is already recorded', 'stock_decision_pkey', null, null), 409, 'already_recorded'],
    ['recordCashPurchase', new Refusal('23001', 'person may not write on capability procurement.cash_purchases here', null, null, null), 403, 'forbidden'],
    ['recordCashPurchase', new Refusal('23001', 'supplier SUP-OLD is retired and admits no new work', 'supplier_admits_no_new_work', null, null), 422, 'refused'],
    ['recordCashPurchase', new Refusal('23514', 'line 1: RM-RICE expires: state the expiry on its label', 'lot_expiry_stated_iff_rule', null, null), 422, 'invalid'],
    ['recordCashPurchase', new Refusal('23514', 'line 2: that pack is already on line 1', 'cash_purchase_line_pack_once', null, 'One line per pack.'), 422, 'invalid'],
    ['recordCashPurchase', new Refusal('P0002', `no conversion ${KG}`, 'item_unit_exists', null, null), 404, 'not_found'],
    ['reverseCashPurchase', new Refusal('P0002', `no cash purchase ${D1}`, 'cash_purchase_exists', null, null), 404, 'not_found'],
    ['reverseCashPurchase', new Refusal('23505', `stock decision ${D1} is already reversed`, 'stock_already_reversed', null, null), 409, 'conflict'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await cashPurchases(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    if (status !== 'conflict') assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "stock_decision_pkey"',
    'stock_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw native; } });
    const response = await cashPurchases(post(path, body), deps(db));
    assert.equal(response.status, 409, method);
    assert.equal((await json(response))['status'], 'conflict', `${method}: a native collision is a conflict, not a retry`);
  }
});

test('a read refused says so; an error says nothing', async () => {
  const period = new Refusal('22023', 'a period is 1 to 366 days', 'cash_purchase_period', null, null);
  const r = await cashPurchases(get('?from=2026-01-01&to=2027-06-01'), deps(fakeDb(ADMIN, { cashPurchases: async () => { throw period; } })));
  assert.equal(r.status, 422);
  assert.equal((await json(r))['constraint'], 'cash_purchase_period');

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.cash_purchase" does not exist');
    const response = await cashPurchases(get(`/day?facility_id=${WAREHOUSE}&day=2026-12-16`),
      deps(fakeDb(ADMIN, { stockDay: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

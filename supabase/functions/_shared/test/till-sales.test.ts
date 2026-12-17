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
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { HomeDb } from '../home-db.ts';
import type {
  TillBranchRow, TillMappingRow, TillProductRow, TillProductSalesRow, TillSalesDb, TillSalesImportRow,
  TillSalesImportSummary, TillUsageRow,
} from '../till-sales-db.ts';
import { tillSales } from '../till-sales.ts';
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
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const BRAND = '01936f00-0000-7000-8000-000000000201';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const PRODUCT = '0b9c3c1e-6f0a-3d55-a1f2-6a5e8c1d2b37';
const STRIPS = '01936f00-0000-7000-8000-000000004205';
const BOX = '01936f00-0000-7000-8000-000000004211';
const D1 = '01936f00-0000-7000-8000-0000000f3101';
const IMPORT = '01936f00-0000-7000-8000-000000007101';

const SUMMARY: TillSalesImportSummary = {
  decision_id: D1, rows: 2, lines: 2, days: 1, replaced_days: 0, new_products: 1, first_day: '2026-12-13',
  last_day: '2026-12-13', left_out_rows: 3,
};
const IMPORT_ROW: TillSalesImportRow = {
  decision_id: IMPORT, seq: '9007199254740993', brand_id: BRAND, file_name: 'lazywait-2026-11-30.csv', amounts_vat_bp: 1500,
  first_day: '2026-11-30', last_day: '2026-12-01', row_count: 8, line_count: 7, day_count: 3, standing_day_count: 2,
  amount_minor: 232500, left_out: [{ label: 'Old Mall', rows: 3 }], left_out_row_count: 3, note: null, actor_id: ACCOUNTANT,
  decided_at: '2026-12-02T06:00:00.000Z', currency: 'SAR',
};
const PRODUCT_ROW: TillProductRow = {
  till_product_id: PRODUCT, brand_id: BRAND, code: 'SW-01', name: 'Strips sandwich', first_decision_id: IMPORT,
  first_seen_at: '2026-12-02T06:00:00.000Z', mapping_decision_id: null, mapping_effective_from: null, mapping_line_count: null,
  first_menu_sync_id: null, menu_price_minor: 2300, menu_category_name: 'Sandwiches',
};
const MAPPING_ROW: TillMappingRow = {
  decision_id: D1, seq: '4', kind: 'mapping_set', effective_from: '2026-12-01', in_force_today: true, reason: 'Four strips.',
  actor_id: ACCOUNTANT, decided_at: '2026-12-02T06:00:00.000Z', lines: [],
};
const BRANCH_ROW: TillBranchRow = {
  branch_id: BRANCH, branch_code: 'BR-001', branch_name_en: 'Test Branch One', branch_name_ar: 'الفرع التجريبي الأول',
  day_count: 2, amount_minor: 202173, unmapped_amount_minor: 4500, unmapped_line_count: 1, currency: 'SAR',
};
const PRODUCT_SALES_ROW: TillProductSalesRow = {
  till_product_id: PRODUCT, code: 'FRIES', name: 'Fries', quantity: '-1', amount_minor: -500, unmapped_quantity: '-1',
  currency: 'SAR',
};
const USAGE_ROW: TillUsageRow = {
  item_id: '01936f00-0000-7000-8000-000000004102', code: 'SF-CHK-STRIPS', name_en: 'Chicken strips', name_ar: 'شرائح دجاج',
  item_kind: 'semi_finished', base_unit_key: 'piece', expected_base_quantity: '264', received_base_quantity: '0',
  difference_base_quantity: '-264',
};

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
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const costingNotUsed = notUsed<CostingDb>('costing', {
  stockValuation: true, stockCostHistory: true, setStockCost: true, stockLosses: true, stockValueOn: true, recipeCosts: true, productionUsageCost: true,
});
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
});

const METHODS: readonly (keyof TillSalesDb)[] = [
  'importTillSales', 'setTillProductMapping', 'clearTillProductMapping', 'tillSalesImports', 'tillProducts',
  'tillProductMappings', 'tillSalesByBranch', 'tillSalesByProduct', 'tillSalesUsage',
];

/** A till-sales database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<TillSalesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof TillSalesDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'importTillSales') return SUMMARY;
    if (method === 'tillSalesImports') return [IMPORT_ROW];
    if (method === 'tillProducts') return [PRODUCT_ROW];
    if (method === 'tillProductMappings') return [MAPPING_ROW];
    if (method === 'tillSalesByBranch') return [BRANCH_ROW];
    if (method === 'tillSalesByProduct') return [PRODUCT_SALES_ROW];
    if (method === 'tillSalesUsage') return [USAGE_ROW];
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
    ...costingNotUsed,
    ...homeNotUsed,
    ...notificationsNotUsed,
    ...stockAlertsNotUsed,
    ...purchaseOrdersNotUsed,
    ...orderingSetupNotUsed,
    ...branchOrdersNotUsed,
    ...branchOrderReportsNotUsed,
    ...productionNotUsed,
    ...cashPurchasesNotUsed,
    ...lotsNotUsed,
    ...Object.fromEntries(METHODS.map((m) => [m, record(m)])) as unknown as TillSalesDb,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/till-sales';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const ROWS = [
  { line: 2, branch_id: BRANCH, day: '2026-12-13', code: 'SW-01', name: 'Strips sandwich', quantity: '3', amount_minor: 6900 },
  { line: 3, branch_id: BRANCH, day: '2026-12-13', code: 'FRIES', quantity: '-1', amount_minor: -575 },
];
const IMPORTED = {
  decision_id: D1, file_name: 'lazywait-2026-12-13.csv', amounts_vat_bp: 1500, rows: ROWS,
  left_out: [{ label: 'Old Mall', rows: 3 }], note: null,
};
const LINES = [{ item_unit_id: STRIPS, quantity: '4' }, { item_unit_id: BOX, quantity: '1' }];
const MAPPED = { decision_id: D1, effective_from: '2026-12-01', lines: LINES, reason: 'Four strips from December.' };
const CLEARED = { decision_id: D1, effective_from: '2026-12-01', reason: 'No longer sold.' };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['importTillSales', '/imports', IMPORTED],
  ['setTillProductMapping', `/products/${PRODUCT}/mapping`, MAPPED],
  ['clearTillProductMapping', `/products/${PRODUCT}/mapping/clear`, CLEARED],
];
const PERIOD = 'from=2026-12-01&to=2027-01-01';
const READS: ReadonlyArray<readonly [string, string]> = [
  ['tillSalesImports', '/imports'],
  ['tillSalesImports', `/imports/${IMPORT}`],
  ['tillProducts', '/products'],
  ['tillProductMappings', `/products/${PRODUCT}/mappings`],
  ['tillSalesByBranch', `/branches?${PERIOD}`],
  ['tillSalesByProduct', `/branches/${BRANCH}/products?${PERIOD}`],
  ['tillSalesUsage', `/branches/${BRANCH}/usage?${PERIOD}`],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor and the place ---------------------------------------------------------

test('CONTROL: every till-sales write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ACCOUNTANT);
    const response = await tillSales(
      post(path, { ...body, actor_id: ADMIN, person_id: ADMIN }, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, `${path} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${path} passed no forged id`);
  }
});

test('CONTROL: every read asks as the signed-in person, and no request names a facility', async () => {
  for (const [method, path] of READS) {
    const db = fakeDb(ACCOUNTANT);
    const sep = path.includes('?') ? '&' : '?';
    const response = await tillSales(get(`${path}${sep}facility_id=${WAREHOUSE}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(`${ADMIN}|${WAREHOUSE}`),
      `${path}: organisation-wide, whatever the query says`);
  }
  for (const [, path, body] of WRITES) {
    const db = fakeDb(ACCOUNTANT);
    await tillSales(post(path, { ...body, facility_id: WAREHOUSE }), deps(db));
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(WAREHOUSE), `${path}: no write names a facility`);
  }
});

test('without a session nothing reaches a till-sales route', async () => {
  for (const [, path, body] of WRITES) {
    const db = fakeDb(null);
    assert.equal((await tillSales(post(path, body, {}), deps(db))).status, 401, path);
    assert.deepEqual(db.calls, []);
  }
  for (const [, path] of READS) {
    const db = fakeDb(null);
    assert.equal((await tillSales(get(path, {}), deps(db))).status, 401, path);
    assert.deepEqual(db.calls, []);
  }
});

// --- routing and arguments -----------------------------------------------------

test('each write calls its database route with the request\'s fields, each in its place', async () => {
  const expected: Record<string, unknown> = {
    importTillSales: {
      decisionId: D1, fileName: 'lazywait-2026-12-13.csv', amountsVatBp: 1500, rows: ROWS,
      leftOut: [{ label: 'Old Mall', rows: 3 }], note: null,
    },
    setTillProductMapping: {
      decisionId: D1, tillProductId: PRODUCT, effectiveFrom: '2026-12-01', lines: LINES, reason: 'Four strips from December.',
    },
    clearTillProductMapping: { decisionId: D1, tillProductId: PRODUCT, effectiveFrom: '2026-12-01', reason: 'No longer sold.' },
  };
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ACCOUNTANT);
    const response = await tillSales(post(path, body), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args, [expected[method]], method);
  }
  const imported = await json(await tillSales(post('/imports', IMPORTED), deps(fakeDb(ACCOUNTANT))));
  assert.deepEqual(imported, { status: 'ok', summary: SUMMARY }, 'an import answers what 0031 counted');
  const mapped = await json(await tillSales(post(`/products/${PRODUCT}/mapping`, MAPPED), deps(fakeDb(ACCOUNTANT))));
  assert.deepEqual(mapped, { status: 'ok', decision_id: D1 });
});

test('CONTROL: the product mapped is the path, never the body, and no body names a kind', async () => {
  const other = '01936f00-0000-7000-8000-0000000f3199';
  const db = fakeDb(ACCOUNTANT);
  await tillSales(post(`/products/${PRODUCT}/mapping`, { ...MAPPED, till_product_id: other, kind: 'mapping_cleared' }), deps(db));
  await tillSales(post(`/products/${PRODUCT}/mapping/clear`, { ...CLEARED, till_product_id: other, kind: 'mapping_set' }), deps(db));
  assert.deepEqual(db.calls.map((c) => c.method), ['setTillProductMapping', 'clearTillProductMapping'],
    'the path, not a kind, chose the route');
  for (const call of db.calls) assert.equal((call.args[0] as Record<string, unknown>)['tillProductId'], PRODUCT);
  assert.doesNotMatch(JSON.stringify(db.calls.map((c) => c.args)), new RegExp(`${other}|mapping_`));
});

test('CONTROL: a mapping line carries on only its pack and quantity', async () => {
  const noisy = [{ item_unit_id: STRIPS, quantity: '4', base_quantity: '4', item_id: PRODUCT, factor: '1' }];
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await tillSales(post(`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: noisy }), deps(db))).status, 200);
  assert.deepEqual((db.calls[0]!.args[0] as Record<string, unknown>)['lines'], [{ item_unit_id: STRIPS, quantity: '4' }]);
});

test('a file crosses whole: its rows as sent, a refund\'s negative quantity included, for 0031 to check', async () => {
  const odd = [{ ...ROWS[0], price: 1 }, { line: 9 }];
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await tillSales(post('/imports', { ...IMPORTED, rows: odd }), deps(db))).status, 200,
    'what a row holds is the database\'s to refuse, by its line');
  assert.deepEqual((db.calls[0]!.args[0] as Record<string, unknown>)['rows'], odd);

  const full = Array.from({ length: 50_000 }, (_, i) => ({
    line: i + 2, branch_id: BRANCH, day: '2026-12-13', code: `P-${i}`, name: 'ساندويتش شرائح الدجاج الحار الكبير',
    quantity: '12.5', amount_minor: 999_999,
  }));
  const big = { ...IMPORTED, rows: full };
  assert.ok(JSON.stringify(big).length > 8 * 1024 * 1024, 'past an ordinary import\'s limit');
  assert.equal((await tillSales(post('/imports', big), deps(fakeDb(ACCOUNTANT)))).status, 200, '50,000 rows fit');
  const over = await tillSales(post('/imports', { ...big, rows: [...full, full[0]] }), deps(fakeDb(ACCOUNTANT)));
  assert.deepEqual([over.status, (await json(over))['field']], [400, 'rows'], '50,001 rows is past 0031\'s bound');

  const huge = fakeDb(ACCOUNTANT);
  const response = await tillSales(post('/imports', { ...IMPORTED, padding: 'x'.repeat(16 * 1024 * 1024) }), deps(huge));
  assert.equal(response.status, 413);
  assert.deepEqual(huge.calls, []);
});

test('CONTROL: an amount no float could hold, or sent as text, is refused before the database', async () => {
  for (const amount of ['9007199254740993', '23.00', '2300', 23.5, 2 ** 53, null]) {
    const raw = JSON.stringify({ ...IMPORTED, rows: [{ ...ROWS[0], amount_minor: 0 }] })
      .replace('"amount_minor":0', `"amount_minor":${typeof amount === 'string' ? `"${amount}"` : String(amount)}`);
    const db = fakeDb(ACCOUNTANT);
    const response = await tillSales(post('/imports', raw), deps(db));
    assert.deepEqual([response.status, (await json(response))['field']], [400, 'rows[0].amount_minor'], String(amount));
    assert.deepEqual(db.calls, []);
  }
  // 9007199254740993 written as a bare number: JSON.parse rounds it to 2^53 before anything runs.
  const rounded = JSON.stringify({ ...IMPORTED, rows: [{ ...ROWS[0], amount_minor: 0 }] })
    .replace('"amount_minor":0', '"amount_minor":9007199254740993');
  const db = fakeDb(ACCOUNTANT);
  const response = await tillSales(post('/imports', rounded), deps(db));
  assert.deepEqual([response.status, (await json(response))['field']], [400, 'rows[0].amount_minor'],
    'a rounded amount is never sent as if the file said it');
  assert.deepEqual(db.calls, []);
});

test('the reads pass their ids, pages and periods, and answer what the database did', async () => {
  const db = fakeDb(ACCOUNTANT);
  const imports = await json(await tillSales(get('/imports?before=42&limit=20'), deps(db)));
  const one = await json(await tillSales(get(`/imports/${IMPORT}`), deps(db)));
  const products = await json(await tillSales(
    get(`/products?on=2026-12-01&unmapped_only=true&after_code=COLA&after_id=${PRODUCT}&limit=1`), deps(db)));
  const firstPage = await json(await tillSales(get('/products'), deps(db)));
  const mappings = await json(await tillSales(get(`/products/${PRODUCT}/mappings`), deps(db)));
  const branches = await json(await tillSales(get(`/branches?${PERIOD}`), deps(db)));
  const sold = await json(await tillSales(get(`/branches/${BRANCH}/products?${PERIOD}`), deps(db)));
  const usage = await json(await tillSales(get(`/branches/${BRANCH}/usage?${PERIOD}`), deps(db)));
  assert.deepEqual(db.calls.map((c) => c.args), [
    [{ decisionId: null, beforeSeq: '42', limit: 20 }],
    [{ decisionId: IMPORT, beforeSeq: null, limit: 1 }],
    [{ on: '2026-12-01', unmappedOnly: true, afterCode: 'COLA', afterId: PRODUCT, limit: 1 }],
    [{ on: null, unmappedOnly: false, afterCode: null, afterId: null, limit: 100 }],
    [PRODUCT],
    [{ from: '2026-12-01', to: '2027-01-01' }],
    [{ branchId: BRANCH, from: '2026-12-01', to: '2027-01-01' }],
    [{ branchId: BRANCH, from: '2026-12-01', to: '2027-01-01' }],
  ]);
  assert.deepEqual(imports, { status: 'ok', imports: [IMPORT_ROW], next_before: null }, 'a page short of its limit is the last');
  assert.deepEqual(one, { status: 'ok', import: IMPORT_ROW });
  assert.deepEqual(products['next'], { after_code: 'SW-01', after_id: PRODUCT }, 'a full page names where the next starts');
  assert.equal(firstPage['next'], null);
  assert.deepEqual(mappings, { status: 'ok', mappings: [MAPPING_ROW] });
  assert.deepEqual(branches, { status: 'ok', branches: [BRANCH_ROW] });
  assert.equal(sold['products'][0]['quantity'], '-1', 'a refund is decimal text, never a float');
  assert.equal(usage['usage'][0]['difference_base_quantity'], '-264');

  const full = await json(await tillSales(get('/imports?limit=1'), deps(fakeDb(ACCOUNTANT))));
  assert.equal(full['next_before'], '9007199254740993', 'a seq is the cursor, as text, never rounded');
});

test('an import that is not there is a 404, never an empty answer', async () => {
  const db = fakeDb(ACCOUNTANT, { tillSalesImports: async () => [] });
  const response = await tillSales(get(`/imports/${IMPORT}`), deps(db));
  assert.deepEqual([response.status, await json(response)],
    [404, { status: 'not_found', message: 'no such import', constraint: 'till_sales_import_exists' }]);
});

test('a path that is no route is 404 before any field is read, and nothing is deleted', async () => {
  const gets = ['', '/', '/import', `/imports/${IMPORT}/lines`, `/products/${PRODUCT}`, `/products/${PRODUCT}/mapping`,
    `/branches/${BRANCH}`, `/branches/${BRANCH}/sales`, '/usage'];
  for (const path of gets) {
    const db = fakeDb(ADMIN);
    const response = await tillSales(get(path), deps(db));
    assert.equal(response.status, 404, `GET ${path}`);
    assert.deepEqual(db.calls, [], path);
  }
  const posts = ['', `/imports/${IMPORT}`, '/products', `/products/${PRODUCT}`, `/products/${PRODUCT}/mappings`,
    `/products/${PRODUCT}/mapping/set`, `/products/${PRODUCT}/mapping/clear/x`, '/branches'];
  for (const path of posts) {
    const db = fakeDb(ADMIN);
    const response = await tillSales(post(path, { nonsense: true }), deps(db));
    assert.equal(response.status, 404, `POST ${path}`);
    assert.deepEqual(db.calls, [], path);
  }
  for (const method of ['DELETE', 'PUT', 'PATCH']) {
    const db = fakeDb(ADMIN);
    const response = await tillSales(new Request(`${base}/imports/${IMPORT}`, { method, headers: auth }), deps(db));
    assert.equal(response.status, 405, method);
    assert.deepEqual(db.calls, []);
  }
});

test('a malformed till-sales field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[string, unknown, string]> = [
    ['/imports', without(IMPORTED, 'decision_id'), 'decision_id'],
    ['/imports', without(IMPORTED, 'file_name'), 'file_name'],
    ['/imports', { ...IMPORTED, file_name: 'x'.repeat(256) }, 'file_name'],
    ['/imports', without(IMPORTED, 'amounts_vat_bp'), 'amounts_vat_bp'],
    ['/imports', { ...IMPORTED, amounts_vat_bp: '1500' }, 'amounts_vat_bp'],
    ['/imports', { ...IMPORTED, amounts_vat_bp: 15.5 }, 'amounts_vat_bp'],
    ['/imports', without(IMPORTED, 'rows'), 'rows'],
    ['/imports', { ...IMPORTED, rows: [] }, 'rows'],
    ['/imports', { ...IMPORTED, rows: 'a,b' }, 'rows'],
    ['/imports', { ...IMPORTED, rows: [ROWS[0], null] }, 'rows[1]'],
    ['/imports', { ...IMPORTED, rows: [[1, 2]] }, 'rows[0]'],
    ['/imports', { ...IMPORTED, rows: [{ ...ROWS[0], quantity: 3 }] }, 'rows[0].quantity'],
    ['/imports', without(IMPORTED, 'left_out'), 'left_out'],
    ['/imports', { ...IMPORTED, left_out: null }, 'left_out'],
    ['/imports', { ...IMPORTED, left_out: ['Old Mall'] }, 'left_out[0]'],
    ['/imports', { ...IMPORTED, left_out: [{ label: 5, rows: 3 }] }, 'left_out[0].label'],
    ['/imports', { ...IMPORTED, left_out: [{ label: 'Old Mall', rows: '3' }] }, 'left_out[0].rows'],
    ['/imports', { ...IMPORTED, note: 5 }, 'note'],
    ['/imports', { ...IMPORTED, note: 'x'.repeat(501) }, 'note'],
    [`/products/${PRODUCT}/mapping`, without(MAPPED, 'decision_id'), 'decision_id'],
    [`/products/${PRODUCT}/mapping`, without(MAPPED, 'effective_from'), 'effective_from'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, effective_from: '2026-12-01T00:00:00+03:00' }, 'effective_from'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, effective_from: '2026-02-30' }, 'effective_from'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: [] }, 'lines'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: Array(51).fill(LINES[0]) }, 'lines'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: [null] }, 'lines[0]'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: [{ item_unit_id: 'strips', quantity: '4' }] }, 'lines[0].item_unit_id'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: [{ item_unit_id: STRIPS, quantity: 4 }] }, 'lines[0].quantity'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, lines: [{ item_unit_id: STRIPS, quantity: '-4' }] }, 'lines[0].quantity'],
    [`/products/${PRODUCT}/mapping`, without(MAPPED, 'reason'), 'reason'],
    [`/products/${PRODUCT}/mapping`, { ...MAPPED, reason: 'x'.repeat(501) }, 'reason'],
    ['/products/SW-01/mapping', MAPPED, 'till_product_id'],
    [`/products/${PRODUCT}/mapping/clear`, without(CLEARED, 'effective_from'), 'effective_from'],
    [`/products/${PRODUCT}/mapping/clear`, without(CLEARED, 'reason'), 'reason'],
    ['/products/SW-01/mapping/clear', CLEARED, 'till_product_id'],
  ];
  for (const [path, body, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await tillSales(post(path, body), deps(db));
    assert.equal(response.status, 400, `${path} ${field}`);
    assert.deepEqual(await json(response), { status: 'malformed', field }, `${path} ${field}`);
    assert.deepEqual(db.calls, [], `${path} ${field}`);
  }
  const reads: Array<[string, string]> = [
    ['/imports?before=0', 'before'],
    ['/imports?before=9223372036854775808', 'before'],
    ['/imports?before=2026-12-01', 'before'],
    ['/imports?limit=501', 'limit'],
    ['/imports/7101', 'decision_id'],
    ['/products?on=today', 'on'],
    ['/products?on=2026-02-30', 'on'],
    ['/products?unmapped_only=1', 'unmapped_only'],
    ['/products?after_code=COLA', 'after_id'],
    [`/products?after_id=${PRODUCT}`, 'after_code'],
    [`/products?after_code=COLA&after_id=x`, 'after_id'],
    ['/products?limit=0', 'limit'],
    ['/products/SW-01/mappings', 'till_product_id'],
    ['/branches?to=2027-01-01', 'from'],
    ['/branches?from=2026-12-01', 'to'],
    ['/branches?from=2026-12-01T00:00:00Z&to=2027-01-01', 'from'],
    [`/branches/BR-001/products?${PERIOD}`, 'branch_id'],
    [`/branches/${BRANCH}/usage?from=2026-12-01`, 'to'],
  ];
  for (const [path, field] of reads) {
    const db = fakeDb(ADMIN);
    const response = await tillSales(get(path), deps(db));
    assert.deepEqual([response.status, await json(response)], [400, { status: 'malformed', field }], path);
    assert.deepEqual(db.calls, [], path);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of till-sales refusal is answered as the person can act on it', async () => {
  const importRetry = new Refusal('23505', `import ${D1} is already recorded`, 'till_sales_import_decision_pkey', null,
    'A retry of a call that already succeeded. Read erp.till_sales_imports() to confirm.');
  const mappingRetry = new Refusal('23505', `mapping decision ${D1} is already recorded`, 'till_mapping_decision_pkey', null,
    'A retry of a call that already succeeded. Read erp.till_product_mappings() to confirm.');
  const R = (state: string, message: string, constraint: string | null) => new Refusal(state, message, constraint, null, null);
  const cases: Array<[string, Refusal, number, string]> = [
    ['importTillSales', importRetry, 409, 'already_recorded'],
    ['setTillProductMapping', mappingRetry, 409, 'already_recorded'],
    ['clearTillProductMapping', mappingRetry, 409, 'already_recorded'],
    ['importTillSales', R('23001', 'person may not write on capability sales.till_sales here', null), 403, 'forbidden'],
    ['importTillSales', R('23001', 'row 4: BR-W01 is a warehouse, and has no tills', 'till_sales_at_a_branch'), 422, 'refused'],
    ['importTillSales', R('23001', 'row 9: BR-201 is another brand\'s', 'till_sales_one_brand'), 422, 'refused'],
    ['importTillSales', R('23514', 'row 2: 2026-02-30 is not a day', 'till_sale_day_is_a_date'), 422, 'invalid'],
    ['importTillSales', R('23514', 'row 2: 2026-12-20 is not yet over at BR-001', 'till_sales_not_in_future'), 422, 'invalid'],
    ['importTillSales', R('23514', 'row 5: a quantity is decimal text', 'till_sale_line_quantity_is_exact'), 422, 'invalid'],
    ['importTillSales', R('P0002', 'row 3: no facility 01936f00-…', 'facility_exists'), 404, 'not_found'],
    ['setTillProductMapping', R('P0002', `no till product ${PRODUCT}`, 'till_product_exists'), 404, 'not_found'],
    ['setTillProductMapping', R('23514', 'line 2: that item is already on line 1', 'till_mapping_line_item_once'), 422, 'invalid'],
    ['setTillProductMapping', R('23001', 'line 1: conversion is retired', 'till_mapping_conversion_is_active'), 422, 'refused'],
    ['clearTillProductMapping', R('23001', 'SW-01 has no mapping to clear on 2026-12-01', 'till_mapping_none_to_clear'), 422, 'refused'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await tillSales(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person, naming the file\'s line');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
    if (refusal.hint !== null) assert.equal(answer['hint'], refusal.hint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  for (const [method, constraint] of [['importTillSales', 'till_sales_import_decision_pkey'],
    ['setTillProductMapping', 'till_mapping_decision_pkey'], ['importTillSales', 'till_product_pkey']] as const) {
    const native = new Refusal('23505', `duplicate key value violates unique constraint "${constraint}"`, constraint,
      'Key (decision_id)=(…) already exists.', null, false);
    const db = fakeDb(ACCOUNTANT, { [method]: async () => { throw native; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await tillSales(post(path, body), deps(db));
    assert.equal(response.status, 409, constraint);
    assert.deepEqual(await response.json(), {
      status: 'conflict', message: 'a value that must be unique is already in use', constraint,
    }, `${constraint}: a native collision is a conflict, in the edge's words, with no row printed`);
  }
});

test('a read refused for want of permission says so; an error says nothing', async () => {
  const gate = new Refusal('23001', 'person may not read on capability sales.till_sales here', null, null, null);
  const refused = await tillSales(get(`/branches?${PERIOD}`), deps(fakeDb(ACCOUNTANT, { tillSalesByBranch: async () => { throw gate; } })));
  assert.deepEqual([refused.status, (await json(refused))['status']], [403, 'forbidden']);

  const period = new Refusal('22023', 'a period covers 1 to 366 days', 'till_sales_period', null, null);
  const long = await tillSales(get(`/branches/${BRANCH}/usage?from=2025-01-01&to=2027-01-01`),
    deps(fakeDb(ACCOUNTANT, { tillSalesUsage: async () => { throw period; } })));
  assert.deepEqual([long.status, (await json(long))['constraint']], [422, 'till_sales_period']);

  const cursor = new Refusal('22023', 'a page starts after a product\'s code and id together', 'till_products_cursor', null, null);
  const half = await tillSales(get(`/products?after_code=COLA&after_id=${PRODUCT}`),
    deps(fakeDb(ACCOUNTANT, { tillProducts: async () => { throw cursor; } })));
  assert.deepEqual([half.status, (await json(half))['constraint']], [422, 'till_products_cursor']);

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.till_sales_day" does not exist');
    const response = await tillSales(get(`/branches?${PERIOD}`),
      deps(fakeDb(ACCOUNTANT, { tillSalesByBranch: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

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
import type { ChangeLogDb } from '../change-log-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import { supplierInvoices } from '../supplier-invoices.ts';
import { Refusal } from '../refusal.ts';
import type { SupplierInvoiceRow, SupplierInvoicesDb } from '../supplier-invoices-db.ts';
import type { PaymentRequestsDb } from '../payment-requests-db.ts';
import { notUsed } from './not-used.ts';
import { messagesNotUsed } from './messages-not-used.ts';
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import type { MaintenanceDb } from '../maintenance-db.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', { branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true });

const TOKEN = 'ef'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const SUPPLIER = '01936f00-0000-7000-8000-000000005102';
const ORDER = '01936f00-0000-7000-8000-000000005903';
const INVOICE = '01936f00-0000-7000-8000-0000000f5091';
const D1 = '01936f00-0000-7000-8000-0000000f5001';
const D2 = '01936f00-0000-7000-8000-0000000f5002';

const ROW: SupplierInvoiceRow = {
  supplier_invoice_id: INVOICE, seq: '42', number: 'INV-001', supplier_id: SUPPLIER, supplier_code: 'SUP-PACK',
  supplier_name_en: 'Gulf Packaging', supplier_name_ar: 'الخليج للتغليف', purchase_order_id: ORDER,
  purchase_order_number: 'WH-001-PO-20261001-0001', facility_id: WAREHOUSE, invoice_date: '2026-12-16',
  due_date: '2027-02-14', currency: 'SAR', subtotal_minor: 400000, vat_minor: 60000, total_minor: 460000, differs: false,
  state: 'matched', recorded_by: ACCOUNTANT, recorded_at: '2026-12-16T08:00:00+00:00',
  maintenance_contractor_bill_id: null, maintenance_job_id: null, maintenance_job_title: null,
};
const CONTRACTOR_BILL = '01936f00-0000-7000-8000-0000000fa101';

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
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
});
const stockAlertsNotUsed = notUsed<StockAlertsDb>('stock alerts', {
  stockMinimums: true, stockMinimumHistory: true, setStockMinimum: true, clearStockMinimum: true,
});

const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
const capabilitiesNotUsed = notUsed<CapabilitiesDb>('capabilities', {
  listCapabilities: true, capabilityHistory: true, setCapabilityState: true,
});
const rolesNotUsed = notUsed<RolesDb>('roles', {
  listRoles: true, roleHistory: true, createRole: true, renameRole: true, changeRolePermissions: true,
  retireRole: true, listPeople: true, grantRole: true, revokeRole: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const preferencesNotUsed = notUsed<PreferencesDb>('preferences', { myPreferences: true, saveMyPreference: true });


const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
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

/** A supplier invoices database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<SupplierInvoicesDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof SupplierInvoicesDb | 'maintenanceBillsToInvoice' | 'recordSupplierInvoiceForBill') => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'supplierInvoices') return [ROW];
    if (method === 'getSupplierInvoice') return { ...ROW, lines: [], history: [] };
    if (method === 'purchaseOrdersToInvoice' || method === 'maintenanceBillsToInvoice') return [];
    if (method === 'purchaseOrderForInvoice') return { purchase_order_id: ORDER, lines: [] };
    if (method === 'supplierInvoiceCopies') return [];
    if (method === 'supplierInvoiceCopyContent') {
      return { copy_id: args[0], supplier_invoice_id: INVOICE, content_type: 'image/jpeg', sha256: 'ab'.repeat(32),
               content: new Uint8Array([0xff, 0xd8, 0xff]) };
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
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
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
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...cashPurchasesNotUsed,
    ...paymentRequestsNotUsed,
    supplierInvoices: record('supplierInvoices') as SupplierInvoicesDb['supplierInvoices'],
    getSupplierInvoice: record('getSupplierInvoice') as SupplierInvoicesDb['getSupplierInvoice'],
    purchaseOrdersToInvoice: record('purchaseOrdersToInvoice') as SupplierInvoicesDb['purchaseOrdersToInvoice'],
    purchaseOrderForInvoice: record('purchaseOrderForInvoice') as SupplierInvoicesDb['purchaseOrderForInvoice'],
    recordSupplierInvoice: record('recordSupplierInvoice') as SupplierInvoicesDb['recordSupplierInvoice'],
    decideSupplierInvoice: record('decideSupplierInvoice') as SupplierInvoicesDb['decideSupplierInvoice'],
    supplierInvoiceCopies: record('supplierInvoiceCopies') as SupplierInvoicesDb['supplierInvoiceCopies'],
    supplierInvoiceCopyContent: record('supplierInvoiceCopyContent') as SupplierInvoicesDb['supplierInvoiceCopyContent'],
    addSupplierInvoiceCopy: record('addSupplierInvoiceCopy') as SupplierInvoicesDb['addSupplierInvoiceCopy'],
    maintenanceBillsToInvoice: record('maintenanceBillsToInvoice') as MaintenanceDb['maintenanceBillsToInvoice'],
    recordSupplierInvoiceForBill: record('recordSupplierInvoiceForBill') as MaintenanceDb['recordSupplierInvoiceForBill'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/supplier-invoices';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const BILL = {
  decision_id: D1, supplier_invoice_id: INVOICE, purchase_order_id: ORDER, number: 'INV-001', invoice_date: '2026-12-16',
  due_date: null, vat_minor: 60000, total_minor: 460000, reason: 'Delivered with the goods.',
  lines: [{ line_no: 1, quantity: '10', price_minor: 40000 }],
};
const DECIDE = { decision_id: D2, reason: "The supplier's price was agreed by phone." };
const ON_BILL = {
  decision_id: D1, supplier_invoice_id: INVOICE, due_date: null, vat_rate_bp: 1500, vat_minor: 7500, total_minor: 57500,
  reason: "The contractor's bill, as printed.",
};

const COPY_ID = '01936f00-0000-7000-8000-0000000f5721';
const SCAN = { copy_id: COPY_ID, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7 scan') };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['recordSupplierInvoice', '', BILL],
  ['addSupplierInvoiceCopy', `/${INVOICE}/copies`, SCAN],
  ['decideSupplierInvoice', `/${INVOICE}/approve`, DECIDE],
  ['decideSupplierInvoice', `/${INVOICE}/reject`, DECIDE],
  ['decideSupplierInvoice', `/${INVOICE}/void`, DECIDE],
  ['recordSupplierInvoiceForBill', `/bills/${CONTRACTOR_BILL}`, ON_BILL],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));
const withLine = (line: Record<string, unknown>) => ({ ...BILL, lines: [line] });

// --- the actor ---------------------------------------------------------------

test('CONTROL: every supplier invoices write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ACCOUNTANT);
    const forged = { ...body, actor_id: ADMIN, p_actor_id: ADMIN, actor: ADMIN, person_id: ADMIN, recorded_by: ADMIN };
    const response = await supplierInvoices(post(path, forged, { ...auth, 'x-actor-id': ADMIN }), deps(db));
    assert.equal(response.status, 200, `${method} ${path}`);
    assert.equal(db.calls.length, 1, method);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, `${method} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN), `${method} passed no forged id`);
  }
});

test('every supplier invoices read asks as the signed-in person, and never at a facility (ADR-0060 F4)', async () => {
  const reads = [
    ['supplierInvoices', '?'], ['purchaseOrdersToInvoice', '/orders?'], ['purchaseOrderForInvoice', `/orders/${ORDER}?`],
    ['getSupplierInvoice', `/${INVOICE}?`], ['maintenanceBillsToInvoice', '/bills?'],
    ['supplierInvoiceCopies', `/${INVOICE}/copies?`], ['supplierInvoiceCopyContent', `/${INVOICE}/copies/${COPY_ID}?`],
  ] as const;
  for (const [method, path] of reads) {
    const db = fakeDb(ACCOUNTANT);
    const response = await supplierInvoices(get(`${path}&facility_id=${WAREHOUSE}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(`${ADMIN}|${WAREHOUSE}`), `${path} passed no actor or facility`);
  }
});

test('without a session nothing reaches a supplier invoices route', async () => {
  for (const request of [get('', {}), get('/orders', {}), get(`/${INVOICE}`, {}), get('/bills', {}),
                         ...WRITES.map(([, path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await supplierInvoices(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- each route ------------------------------------------------------------------

test('recording passes every field in its place, and a line carries on only its order line, quantity and price', async () => {
  const db = fakeDb(ACCOUNTANT);
  const line = { line_no: 1, quantity: '10.5', price_minor: 40000, item_unit_id: ADMIN, amount_minor: 1, facility_id: WAREHOUSE };
  const response = await supplierInvoices(post('', { ...withLine(line), due_date: '2027-01-31', facility_id: WAREHOUSE }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, supplier_invoice_id: INVOICE });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, supplierInvoiceId: INVOICE, purchaseOrderId: ORDER, number: 'INV-001', invoiceDate: '2026-12-16',
    dueDate: '2027-01-31', vatMinor: 60000, totalMinor: 460000, reason: 'Delivered with the goods.',
    lines: [{ line_no: 1, quantity: '10.5', price_minor: 40000 }],
  }]);
});

test('a null due date says the supplier\'s terms', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await supplierInvoices(post('', BILL), deps(db))).status, 200);
  assert.equal((db.calls[0]!.args[0] as { dueDate: unknown }).dueDate, null);
});

test('the decision is the path, and the invoice decided is the one the path names, whatever the body says', async () => {
  for (const [path, kind] of [['approve', 'invoice_approved'], ['reject', 'invoice_rejected'], ['void', 'invoice_voided']] as const) {
    const db = fakeDb(ADMIN);
    const response = await supplierInvoices(post(`/${INVOICE}/${path}`,
      { ...DECIDE, kind: 'invoice_approved', supplier_invoice_id: ORDER, state: 'approved' }), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args, [{ decisionId: D2, supplierInvoiceId: INVOICE, kind, reason: DECIDE.reason }], path);
  }
});

test('the reads pass their filters and ids; amounts answer as whole halalas and the next page as a seq', async () => {
  const listed = fakeDb(ACCOUNTANT);
  const r = await supplierInvoices(get(`?state=pending&supplier_id=${SUPPLIER}&before=99&limit=1`), deps(listed));
  assert.equal(r.status, 200);
  assert.deepEqual(listed.calls[0]!.args, [{ state: 'pending', supplierId: SUPPLIER, beforeSeq: '99', limit: 1 }]);
  const body = await json(r);
  assert.equal(body['next_before'], '42', 'a full page has an older one');
  assert.equal(body['invoices'][0]['total_minor'], 460000);

  const orders = fakeDb(ACCOUNTANT);
  assert.equal((await supplierInvoices(get(`/orders?supplier_id=${SUPPLIER}`), deps(orders))).status, 200);
  assert.deepEqual(orders.calls[0]!.args, [SUPPLIER]);
  const all = fakeDb(ACCOUNTANT);
  assert.equal((await supplierInvoices(get('/orders'), deps(all))).status, 200);
  assert.deepEqual(all.calls[0]!.args, [null]);
  const one = fakeDb(ACCOUNTANT);
  assert.equal((await supplierInvoices(get(`/orders/${ORDER}`), deps(one))).status, 200);
  assert.deepEqual(one.calls[0]!.args, [ORDER]);
});

test('a path that is no route is 404 before any field is read', async () => {
  for (const request of [
    post(`/${INVOICE}/pay`, DECIDE), post(`/${INVOICE}`, DECIDE), post('/orders', BILL), post(`/orders/${ORDER}/approve`, DECIDE),
    get(`/${INVOICE}/lines`), get(`/orders/${ORDER}/x`),
    new Request(`${base}/${INVOICE}`, { method: 'DELETE', headers: auth }),
  ]) {
    const db = fakeDb(ADMIN);
    const response = await supplierInvoices(request, deps(db));
    assert.ok([404, 405].includes(response.status), `${request.method} ${new URL(request.url).pathname}: ${response.status}`);
    assert.deepEqual(db.calls, []);
  }
});

test('a malformed supplier invoices field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[Request, string]> = [
    [post('', without(BILL, 'decision_id')), 'decision_id'],
    [post('', without(BILL, 'supplier_invoice_id')), 'supplier_invoice_id'],
    [post('', without(BILL, 'purchase_order_id')), 'purchase_order_id'],
    [post('', without(BILL, 'number')), 'number'],
    [post('', { ...BILL, number: 'x'.repeat(65) }), 'number'],
    [post('', without(BILL, 'invoice_date')), 'invoice_date'],
    [post('', { ...BILL, invoice_date: '2026-02-30' }), 'invoice_date'],
    [post('', { ...BILL, invoice_date: '2026-12-16T00:00:00Z' }), 'invoice_date'],
    // The due date is stated: missing is neither a day nor the supplier's terms.
    [post('', without(BILL, 'due_date')), 'due_date'],
    [post('', { ...BILL, due_date: '' }), 'due_date'],
    // An amount is whole halalas as a JSON number: never text, never a fraction, never negative.
    [post('', { ...BILL, vat_minor: '60000' }), 'vat_minor'],
    [post('', { ...BILL, vat_minor: 600.5 }), 'vat_minor'],
    [post('', { ...BILL, total_minor: -1 }), 'total_minor'],
    [post('', { ...BILL, total_minor: 2 ** 53 }), 'total_minor'],
    [post('', without(BILL, 'reason')), 'reason'],
    [post('', { ...BILL, lines: [] }), 'lines'],
    [post('', withLine({ quantity: '1', price_minor: 1 })), 'lines[0].line_no'],
    [post('', withLine({ line_no: '1', quantity: '1', price_minor: 1 })), 'lines[0].line_no'],
    [post('', withLine({ line_no: 1, quantity: 1, price_minor: 1 })), 'lines[0].quantity'],
    [post('', withLine({ line_no: 1, quantity: '1,5', price_minor: 1 })), 'lines[0].quantity'],
    [post('', withLine({ line_no: 1, quantity: '1', price_minor: '400.00' })), 'lines[0].price_minor'],
    [post('', withLine({ line_no: 1, quantity: '1', price_minor: 400.5 })), 'lines[0].price_minor'],
    [post('', withLine({ line_no: 1, quantity: '1' })), 'lines[0].price_minor'],
    [post(`/${INVOICE}/approve`, without(DECIDE, 'reason')), 'reason'],
    [post(`/${INVOICE}/void`, without(DECIDE, 'decision_id')), 'decision_id'],
    [post('/not-a-uuid/approve', DECIDE), 'supplier_invoice_id'],
    [get('/not-a-uuid'), 'supplier_invoice_id'],
    [get('/orders/not-a-uuid'), 'purchase_order_id'],
    [get('?before=0'), 'before'],
    [get('?limit=501'), 'limit'],
    [get('?supplier_id=x'), 'supplier_id'],
    [post('', 'not json'), 'body'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await supplierInvoices(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

test('an invoice is a document up to 64 KiB, and a decision a form up to 8 KiB', async () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ line_no: i + 1, quantity: '123456.123456', price_minor: 123456789 }));
  const big = fakeDb(ADMIN);
  assert.equal((await supplierInvoices(post('', { ...BILL, lines: many }), deps(big))).status, 200, '200 lines fit');
  const tooBig = fakeDb(ADMIN);
  assert.equal((await supplierInvoices(post('', { ...BILL, note: 'x'.repeat(70000) }), deps(tooBig))).status, 413);
  const decide = fakeDb(ADMIN);
  assert.equal((await supplierInvoices(post(`/${INVOICE}/void`, { ...DECIDE, note: 'x'.repeat(9000) }), deps(decide))).status, 413);
});

// --- refusals ------------------------------------------------------------------

test('each kind of supplier invoices refusal is answered as the person can act on it', async () => {
  const cases: Array<[string, Refusal, number, string]> = [
    ['recordSupplierInvoice', new Refusal('23505', 'decision is already recorded', 'supplier_invoice_decision_pkey', null, null), 409, 'already_recorded'],
    ['decideSupplierInvoice', new Refusal('23505', 'decision is already recorded', 'supplier_invoice_decision_pkey', null, null), 409, 'already_recorded'],
    ['recordSupplierInvoice', new Refusal('23505', 'invoice INV-001 from SUP-PACK is already recorded', 'supplier_invoice_number_once', null, null), 409, 'conflict'],
    ['recordSupplierInvoice', new Refusal('23001', 'person may not write on capability finance.supplier_invoices here', null, null, null), 403, 'forbidden'],
    ['recordSupplierInvoice', new Refusal('23001', 'nothing has been received against purchase order WH-001-PO-20261001-0001', 'supplier_invoice_order_nothing_received', null, null), 422, 'refused'],
    ['decideSupplierInvoice', new Refusal('23001', 'supplier invoice INV-001 was recorded by you', 'supplier_invoice_self_approval', null, 'To withdraw your own invoice, void it.'), 422, 'refused'],
    ['recordSupplierInvoice', new Refusal('23514', 'an invoice is dated, and not after today', 'supplier_invoice_date_is_stated', null, null), 422, 'invalid'],
    ['recordSupplierInvoice', new Refusal('P0002', `no purchase order ${ORDER}`, 'purchase_order_exists', null, null), 404, 'not_found'],
    ['decideSupplierInvoice', new Refusal('P0002', `no supplier invoice ${INVOICE}`, 'supplier_invoice_exists', null, null), 404, 'not_found'],
    ['recordSupplierInvoiceForBill', new Refusal('23505', 'decision is already recorded', 'supplier_invoice_decision_pkey', null, null), 409, 'already_recorded'],
    ['recordSupplierInvoiceForBill', new Refusal('23505', 'contractor bill INV-77 already has an invoice standing on it', 'supplier_invoice_bill_once', null, null), 409, 'conflict'],
    ['recordSupplierInvoiceForBill', new Refusal('23001', 'contractor bill INV-77 is voided: it is not invoiced', 'supplier_invoice_bill_is_voided', null, null), 422, 'refused'],
    ['recordSupplierInvoiceForBill', new Refusal('P0002', `no contractor bill ${CONTRACTOR_BILL}`, 'maintenance_bill_exists', null, null), 404, 'not_found'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await supplierInvoices(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "supplier_invoice_decision_pkey"',
    'supplier_invoice_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw native; } });
    const response = await supplierInvoices(post(path, body), deps(db));
    assert.equal(response.status, 409, method);
    assert.equal((await json(response))['status'], 'conflict', `${method}: a native collision is a conflict, not a retry`);
  }
});

test('a read refused says so; an error says nothing', async () => {
  const hidden = new Refusal('23001', 'capability finance.supplier_invoices is hidden for this scope (CAP-P02)', null, null, null);
  const r = await supplierInvoices(get(''), deps(fakeDb(ADMIN, { supplierInvoices: async () => { throw hidden; } })));
  assert.equal(r.status, 403);

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.supplier_invoice" does not exist');
    const response = await supplierInvoices(get(`/${INVOICE}`),
      deps(fakeDb(ADMIN, { getSupplierInvoice: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

// --- an invoice on a contractor's bill (0108, ADR-0116) ---------------------------

test('an invoice on a bill names its bill only in the path, and carries on nothing the bill decides', async () => {
  const db = fakeDb(ACCOUNTANT);
  const forged = {
    ...ON_BILL, bill_id: INVOICE, supplier_id: SUPPLIER, number: 'FORGED', invoice_date: '2020-01-01',
    purchase_order_id: ORDER, facility_id: WAREHOUSE, lines: [{ line_no: 1, quantity: '1', price_minor: 1 }],
  };
  const response = await supplierInvoices(post(`/bills/${CONTRACTOR_BILL}`, forged), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, supplierInvoiceId: INVOICE, billId: CONTRACTOR_BILL, dueDate: null, vatRateBp: 1500,
    vatMinor: 7500, totalMinor: 57500, reason: "The contractor's bill, as printed.",
  }]);
});

test('CONTROL: an invoice on a bill states its due date, and its rate and amounts as whole JSON numbers', async () => {
  const bad: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['due_date', without(ON_BILL, 'due_date')],
    ['due_date', { ...ON_BILL, due_date: '2026-02-30' }],
    ['vat_rate_bp', without(ON_BILL, 'vat_rate_bp')],
    ['vat_rate_bp', { ...ON_BILL, vat_rate_bp: '1500' }],
    ['vat_rate_bp', { ...ON_BILL, vat_rate_bp: 15.5 }],
    ['vat_rate_bp', { ...ON_BILL, vat_rate_bp: 10001 }],
    ['vat_minor', { ...ON_BILL, vat_minor: '7500' }],
    ['total_minor', { ...ON_BILL, total_minor: 575.5 }],
    ['total_minor', { ...ON_BILL, total_minor: 2 ** 53 }],
    ['reason', without(ON_BILL, 'reason')],
  ];
  for (const [field, body] of bad) {
    const db = fakeDb(ACCOUNTANT);
    const response = await supplierInvoices(post(`/bills/${CONTRACTOR_BILL}`, body), deps(db));
    assert.equal(response.status, 400, `${field}: ${JSON.stringify(body)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await supplierInvoices(post('/bills/not-a-uuid', ON_BILL), deps(db))).status, 400);
  assert.equal((await supplierInvoices(post('/bills/approve', DECIDE), deps(db))).status, 400,
    'bills is never read as an invoice to decide');
  assert.deepEqual(db.calls, []);
});

// --- an invoice's scanned copy (0057) ---------------------------------------------

test('a copy names its invoice only in the path, and carries on only its id, type and bytes', async () => {
  const db = fakeDb(ACCOUNTANT);
  const other = '01936f00-0000-7000-8000-0000000f5092';
  const response = await supplierInvoices(post(`/${INVOICE}/copies`, { ...SCAN, supplier_invoice_id: other, seq: 9, facility_id: WAREHOUSE }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', copy_id: COPY_ID, supplier_invoice_id: INVOICE });
  const [input] = db.calls[0]!.args as [Record<string, unknown>];
  assert.deepEqual(Object.keys(input).sort(), ['content', 'contentType', 'copyId', 'supplierInvoiceId']);
  assert.equal(input['supplierInvoiceId'], INVOICE);
  assert.deepEqual([...(input['content'] as Uint8Array)], [...new TextEncoder().encode('%PDF-1.7 scan')]);
});

test('a copy is read whole as base64 only under its own invoice', async () => {
  const r = await supplierInvoices(get(`/${INVOICE}/copies/${COPY_ID}`), deps(fakeDb(ACCOUNTANT)));
  assert.equal(r.status, 200);
  assert.deepEqual((await json(r))['copy'], { copy_id: COPY_ID, content_type: 'image/jpeg', sha256: 'ab'.repeat(32), content_base64: '/9j/' });
  const other = '01936f00-0000-7000-8000-0000000f5092';
  assert.equal((await supplierInvoices(get(`/${other}/copies/${COPY_ID}`), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('CONTROL: a copy that is not padded base64, empty or past 2 MiB is a 400, and nothing reaches the database', async () => {
  for (const [field, value] of [
    ['content_base64', 'not base64!'], ['content_base64', ''], ['content_base64', 12], ['content_base64', 'QUJD QQ=='],
    ['content_base64', 'A'.repeat(2_796_204)], ['content_type', null], ['copy_id', 'nope'],
  ] as const) {
    const db = fakeDb(ACCOUNTANT);
    const r = await supplierInvoices(post(`/${INVOICE}/copies`, { ...SCAN, [field]: value }), deps(db));
    assert.ok(r.status === 400 || r.status === 413, `${field}: ${String(value).slice(0, 20)} → ${r.status}`);
    assert.deepEqual(db.calls, [], field);
  }
});

test('a copy\'s retry is answered as a retry, and its refusals as the person can act on them', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('23505', 'copy is already recorded', 'supplier_invoice_copy_pkey', null, 'A retry of a recorded request.'), 409, 'already_recorded'],
    [new Refusal('23514', 'this invoice already has three copies', 'supplier_invoice_copy_at_most_three', null, null), 422, 'invalid'],
    [new Refusal('23001', 'a rejected or voided invoice takes no copy', 'supplier_invoice_copy_invoice_stands', null, null), 422, 'refused'],
    [new Refusal('P0002', `no supplier invoice ${INVOICE}`, 'supplier_invoice_exists', null, null), 404, 'not_found'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { addSupplierInvoiceCopy: async () => { throw refusal; } });
    const r = await supplierInvoices(post(`/${INVOICE}/copies`, SCAN), deps(db));
    assert.equal(r.status, http, refusal.message);
    assert.equal((await json(r))['status'], status, refusal.message);
  }
});

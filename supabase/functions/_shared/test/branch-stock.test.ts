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
import type { LotsDb } from '../lots-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import { branchStock, WASTE_BODY_LIMIT } from '../branch-stock.ts';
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
import type {
  BranchClosing, BranchStockDb, BranchTransfer, BranchTransferLine, BranchUsageRow, ClosingCountDue, TillDeduction, WastePhotoRow,
} from '../branch-stock-db.ts';
const changeLogNotUsed = notUsed<ChangeLogDb>('change log', { changeLog: true });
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
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WORKER = '01936f00-0000-7000-8000-000000000901';
type Call = { method: string; actor: string; args: unknown[] };

const USAGE: BranchUsageRow = {
  from_day: '2026-12-16', to_day: '2026-12-16', closing_count_id: '01936f00-0000-7000-8000-0000000f7501',
  item_id: '01936f00-0000-7000-8000-000000004101', code: 'RM-CHK-BREAST', name_en: 'Chicken breast', name_ar: 'صدر دجاج',
  base_unit_key: 'kg', opening: '10', received: '20', sent: '1', written_off: '2', adjusted: '5', closing: '25', used: '7',
  sold: '6', unaccounted: '1',
};

const DEDUCTION: TillDeduction = {
  facility_id: '01936f00-0000-7000-8000-000000000401', code: 'BR-001', name_en: 'Test Branch One',
  name_ar: 'الفرع التجريبي الأول', starts_on: '2026-12-18', as_of_decision_id: '01936f00-0000-7000-8000-0000000f7601',
};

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

const D1 = '01936f00-0000-7000-8000-0000000f7001';
const STAMP = '01936f00-0000-7000-8000-0000000e7900';

const ROW: BranchClosing = {
  facility_id: BRANCH, code: 'BR-001', name_en: 'Test Branch One', name_ar: 'الفرع التجريبي الأول', status: 'open',
  tz_name: 'Asia/Riyadh', closing: '02:00', as_of_decision_id: STAMP, effective_at: '2026-10-01T00:00:00.000Z',
  business_day: '2026-12-16',
};

const DUE: ClosingCountDue = {
  business_day: '2026-12-15', closes_at: '2026-12-15T23:00:00.000Z', open_until: '2026-12-16T05:00:00.000Z', decision_id: null,
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const JPEG_B64 = Buffer.from(JPEG).toString('base64');
const PHOTO_ROW: WastePhotoRow = {
  seq: 1, content_type: 'image/jpeg', byte_size: 6, sha256: 'ab'.repeat(32), added_at: '2026-12-17T03:00:00.000Z',
};

const OTHER = '01936f00-0000-7000-8000-000000000402';
const RECEIVER = '01936f00-0000-7000-8000-000000000903';
const T1 = '01936f00-0000-7000-8000-0000000f7002';
const TRANSFER: BranchTransfer = {
  transfer_id: T1, direction: 'out', other_facility_id: OTHER, other_code: 'BR-002', other_name_en: 'Test Branch Two',
  other_name_ar: 'الفرع التجريبي الثاني', state: 'sent', reason: 'They ran out.', sent_at: '2026-12-17T08:00:00.000Z',
  sent_on: '2026-12-17', line_count: 1, outcome_decision_id: null, ended_at: null, cancel_reason: null,
};
const TRANSFER_LINE: BranchTransferLine = {
  line_no: 1, item_unit_id: '01936f00-0000-7000-8000-000000004225', item_id: '01936f00-0000-7000-8000-000000000e10',
  item_code: 'RM-RICE', item_name_en: 'Rice', item_name_ar: 'أرز', unit_key: 'kg', sent: '4', received: null, returned: null,
};

/** A branch-stock database that records every call, signed in as `person`. */
function fakeDb(person: string | null, fail: Error | null = null): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  const bs: BranchStockDb = {
    branchClosings: async (actor, facilityId) => { calls.push({ method: 'branchClosings', actor, args: [facilityId] }); return [ROW]; },
    setBranchClosing: async (actor, input) => {
      calls.push({ method: 'setBranchClosing', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    closingCountDue: async (actor, facilityId) => { calls.push({ method: 'closingCountDue', actor, args: [facilityId] }); return DUE; },
    recordClosingCount: async (actor, input) => {
      calls.push({ method: 'recordClosingCount', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    recordBranchWaste: async (actor, input) => {
      calls.push({ method: 'recordBranchWaste', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    wastePhotos: async (actor, facilityId, decisionId) => {
      calls.push({ method: 'wastePhotos', actor, args: [facilityId, decisionId] });
      return [PHOTO_ROW];
    },
    wastePhotoContent: async (actor, facilityId, decisionId, seq) => {
      calls.push({ method: 'wastePhotoContent', actor, args: [facilityId, decisionId, seq] });
      if (fail !== null) throw fail;
      return { seq, content_type: 'image/jpeg', sha256: 'ab'.repeat(32), content: JPEG };
    },
    branchTransfers: async (actor, facilityId) => {
      calls.push({ method: 'branchTransfers', actor, args: [facilityId] });
      return [TRANSFER];
    },
    transferBranches: async (actor, facilityId) => {
      calls.push({ method: 'transferBranches', actor, args: [facilityId] });
      return [{ facility_id: OTHER, code: 'BR-002', name_en: 'Test Branch Two', name_ar: 'الفرع التجريبي الثاني' }];
    },
    branchTransferLines: async (actor, facilityId, transferId) => {
      calls.push({ method: 'branchTransferLines', actor, args: [facilityId, transferId] });
      return [TRANSFER_LINE];
    },
    sendBranchTransfer: async (actor, input) => {
      calls.push({ method: 'sendBranchTransfer', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    receiveBranchTransfer: async (actor, input) => {
      calls.push({ method: 'receiveBranchTransfer', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    cancelBranchTransfer: async (actor, input) => {
      calls.push({ method: 'cancelBranchTransfer', actor, args: [input] });
      if (fail !== null) throw fail;
    },
    branchUsage: async (actor, period) => {
      calls.push({ method: 'branchUsage', actor, args: [period] });
      if (fail !== null) throw fail;
      return [USAGE];
    },
    tillDeductions: async (actor, facilityId) => {
      calls.push({ method: 'tillDeductions', actor, args: [facilityId] });
      return [DEDUCTION];
    },
    setTillDeduction: async (actor, input) => {
      calls.push({ method: 'setTillDeduction', actor, args: [input] });
      if (fail !== null) throw fail;
    },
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
    ...changeLogNotUsed,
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
    ...messagesNotUsed,
    ...bs,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/branch-stock';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (path: string, query = '', headers: Record<string, string> = auth) =>
  new Request(`${base}${path}${query === '' ? '' : `?${query}`}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
const SET = { decision_id: D1, closing: '23:00', expected_decision_id: STAMP, reason: 'Closes earlier in winter.' };

// --- the actor ---------------------------------------------------------------

test('CONTROL: a closing time is set as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(ADMIN);
  const response = await branchStock(post(`/closings/${BRANCH}`, { ...SET, actor_id: WORKER, person_id: WORKER },
    { ...auth, 'x-actor-id': WORKER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1 });
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0]!.actor, ADMIN);
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(WORKER));
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await branchStock(get('/closings', '', {}), deps(db))).status, 401);
  assert.equal((await branchStock(post(`/closings/${BRANCH}`, SET, {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

// --- the read --------------------------------------------------------------------

test('the list is read at the facility asked, or organisation-wide', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(get('/closings', `facility_id=${BRANCH}`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', closings: [ROW] });
  await branchStock(get('/closings'), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [BRANCH, null]);
});

test('an unknown path is 404, and nothing is asked', async () => {
  const db = fakeDb(ADMIN);
  assert.equal((await branchStock(get(''), deps(db))).status, 404);
  assert.equal((await branchStock(get(`/closings/${BRANCH}`), deps(db))).status, 404);
  assert.equal((await branchStock(post('/closings', SET), deps(db))).status, 404);
  assert.equal((await branchStock(post(`/closings/${BRANCH}/clear`, SET), deps(db))).status, 404);
  assert.deepEqual(db.calls, []);
});

// --- the write ---------------------------------------------------------------------

test('the branch is the path, whatever the body says', async () => {
  const db = fakeDb(ADMIN);
  await branchStock(post(`/closings/${BRANCH}`, { ...SET, facility_id: STAMP }), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: BRANCH, closing: '23:00', expectedDecisionId: STAMP, reason: 'Closes earlier in winter.',
  });
});

test('a closing time is HH:MM text: a number, a moment or one digit is a 400; 24:00 reaches the database', async () => {
  for (const closing of [2300, '23:00:00', '2:00', '', null, '2026-12-16T23:00:00+03:00']) {
    const db = fakeDb(ADMIN);
    const response = await branchStock(post(`/closings/${BRANCH}`, { ...SET, closing }), deps(db));
    assert.equal(response.status, 400, String(closing));
    assert.equal((await json(response))['field'], 'closing');
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(ADMIN);
  assert.equal((await branchStock(post(`/closings/${BRANCH}`, { ...SET, closing: '24:00' }), deps(db))).status, 200);
  assert.equal(db.calls.length, 1);
});

test('the stamp is stated: null says "none", and absent or empty is a 400, never read as none', async () => {
  const db = fakeDb(ADMIN);
  await branchStock(post(`/closings/${BRANCH}`, { ...SET, expected_decision_id: null }), deps(db));
  assert.equal((db.calls[0]!.args[0] as { expectedDecisionId: unknown }).expectedDecisionId, null);
  for (const body of [{ ...SET, expected_decision_id: '' }, { decision_id: D1, closing: '23:00', reason: 'r' }]) {
    const d = fakeDb(ADMIN);
    const response = await branchStock(post(`/closings/${BRANCH}`, body), deps(d));
    assert.equal(response.status, 400);
    assert.equal((await json(response))['field'], 'expected_decision_id');
    assert.deepEqual(d.calls, []);
  }
});

test('a database refusal is an answer, in the route\'s own words', async () => {
  const db = fakeDb(ADMIN, new Refusal('23001', 'the closing time at BR-001 has changed since it was read', 'branch_closing_stale',
    null, 'Reload it and apply the change again.'));
  const response = await branchStock(post(`/closings/${BRANCH}`, SET), deps(db));
  const body = await json(response);
  assert.equal(response.status, 409);
  assert.equal(body['constraint'], 'branch_closing_stale');
  assert.equal(body['message'], 'the closing time at BR-001 has changed since it was read');
});

test('a retry is answered as one: already recorded, 409', async () => {
  const db = fakeDb(ADMIN, new Refusal('23505', 'decision is already recorded', 'branch_closing_decision_pkey', null, null));
  const response = await branchStock(post(`/closings/${BRANCH}`, SET), deps(db));
  assert.equal(response.status, 409);
  assert.equal((await json(response))['status'], 'already_recorded');
});

// --- the closing count (0071) ----------------------------------------------------------

const COUNT = {
  decision_id: D1, reason: 'After closing.',
  lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '3.5' }],
};

test('CONTROL: a closing count names its branch only in the path, states no day or moment, and is the signed-in person\'s', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(post(`/closing-counts/${BRANCH}`, {
    ...COUNT, facility_id: STAMP, actor_id: ADMIN, business_day: '2026-01-01', counted_at: '2026-01-01T00:00:00+03:00',
    lines: [{ ...COUNT.lines[0], direction: 'in', lot_id: STAMP, factor: '1' }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: BRANCH, reason: 'After closing.',
    lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '3.5' }],
  });
});

test('a closing count\'s quantity is decimal text, and a bad line names itself', async () => {
  for (const [lines, field] of [
    [[{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: 3 }], 'lines[0].quantity'],
    [[{ item_unit_id: 'rice', quantity: '3' }], 'lines[0].item_unit_id'],
    [[], 'lines'],
    ['3', 'lines'],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchStock(post(`/closing-counts/${BRANCH}`, { ...COUNT, lines }), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('the day due is read at the branch the path names', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(get(`/closing-counts/${BRANCH}`, `facility_id=${STAMP}`), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', due: DUE });
  assert.deepEqual(db.calls[0]!.args, [BRANCH]);
});

test('a late closing count is refused in 0071\'s words, and a retry is already recorded on the stock log', async () => {
  const late = fakeDb(WORKER, new Refusal('23001', 'business day 2026-12-15 at BR-001 closed at 2026-12-16 02:00:00: a closing count is taken within 06:00:00 of closing',
    'branch_closing_count_too_late', null, 'Record an ordinary count instead; it is dated now.'));
  const r1 = await branchStock(post(`/closing-counts/${BRANCH}`, COUNT), deps(late));
  assert.equal(r1.status, 422);
  assert.equal((await json(r1))['constraint'], 'branch_closing_count_too_late');
  const retry = fakeDb(WORKER, new Refusal('23505', 'decision is already recorded', 'stock_decision_pkey', null, null));
  const r2 = await branchStock(post(`/closing-counts/${BRANCH}`, COUNT), deps(retry));
  assert.equal(r2.status, 409);
  assert.equal((await json(r2))['status'], 'already_recorded');
});

// --- waste and damage with a photo (0072, W3-B) ------------------------------

const WASTE = {
  decision_id: D1, kind: 'waste', occurred_at: null, reason: 'Dropped on the floor.', override_reason: null,
  lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '1.5' }],
  photos: [{ content_type: 'image/jpeg', content_base64: JPEG_B64 }],
};

test('CONTROL: a waste names its branch only in the path, carries its photos as bytes, and is the signed-in person\'s', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(post(`/waste/${BRANCH}`, {
    ...WASTE, facility_id: STAMP, actor_id: ADMIN,
    lines: [{ ...WASTE.lines[0], lot_id: STAMP, factor: '1' }],
    photos: [{ ...WASTE.photos[0], sha256: 'ab'.repeat(32), seq: 3 }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1 });
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: BRANCH, kind: 'waste', occurredAt: null, reason: 'Dropped on the floor.', overrideReason: null,
    lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '1.5', lot_id: STAMP }],
    photos: [{ contentType: 'image/jpeg', content: new Uint8Array(JPEG) }],
  });
});

test('a waste carries one to three photos, each a known type in standard base64; a bad one names itself', async () => {
  const photo = WASTE.photos[0]!;
  for (const [photos, field] of [
    [[], 'photos'],
    [undefined, 'photos'],
    [[photo, photo, photo, photo], 'photos'],
    ['photo', 'photos'],
    [[{ ...photo, content_type: 'image/gif' }], 'photos[0].content_type'],
    [[photo, { content_type: 'image/png', content_base64: 'not base64!' }], 'photos[1].content_base64'],
    [[{ content_type: 'image/jpeg', content_base64: '' }], 'photos[0].content_base64'],
    [[{ content_type: 'image/jpeg', content_base64: Buffer.alloc(1048577).toString('base64') }], 'photos[0].content_base64'],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchStock(post(`/waste/${BRANCH}`, { ...WASTE, photos }), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('three photos of a full MiB each fit the body a waste may be', async () => {
  const big = Buffer.alloc(1048576, 1).toString('base64');
  const body = JSON.stringify({ ...WASTE, photos: [0, 1, 2].map(() => ({ content_type: 'image/jpeg', content_base64: big })) });
  assert.ok(body.length < WASTE_BODY_LIMIT, `${body.length} >= ${WASTE_BODY_LIMIT}`);
  const db = fakeDb(WORKER);
  const response = await branchStock(post(`/waste/${BRANCH}`, JSON.parse(body)), deps(db));
  assert.equal(response.status, 200);
});

test('a waste\'s quantity is decimal text and its moment has its offset', async () => {
  for (const [patch, field] of [
    [{ lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: 1 }] }, 'lines[0].quantity'],
    [{ occurred_at: '2026-12-16 10:00' }, 'occurred_at'],
    [{ kind: 7 }, 'kind'],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchStock(post(`/waste/${BRANCH}`, { ...WASTE, ...patch }), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('a waste\'s refusal is 0072\'s, and a retry is already recorded on the stock log', async () => {
  const refused = fakeDb(WORKER, new Refusal('23514', 'photo 1 is not a JPEG, PNG or WebP image, or is not what it says it is',
    'branch_waste_photo_is_an_image', null, null));
  const r1 = await branchStock(post(`/waste/${BRANCH}`, WASTE), deps(refused));
  assert.equal(r1.status, 422);
  assert.equal((await json(r1))['constraint'], 'branch_waste_photo_is_an_image');
  const retry = fakeDb(WORKER, new Refusal('23505', 'decision is already recorded', 'stock_decision_pkey', null, null));
  const r2 = await branchStock(post(`/waste/${BRANCH}`, WASTE), deps(retry));
  assert.equal(r2.status, 409);
  assert.equal((await json(r2))['status'], 'already_recorded');
});

test('a write-off\'s photos are read at the branch the path names, and one whole as base64', async () => {
  const db = fakeDb(WORKER);
  const list = await branchStock(get(`/waste/${BRANCH}/${D1}/photos`, `facility_id=${STAMP}`), deps(db));
  assert.deepEqual(await json(list), { status: 'ok', photos: [PHOTO_ROW] });
  assert.deepEqual(db.calls[0]!.args, [BRANCH, D1]);
  const one = await branchStock(get(`/waste/${BRANCH}/${D1}/photos/2`), deps(db));
  assert.deepEqual(await json(one), {
    status: 'ok', photo: { seq: 2, content_type: 'image/jpeg', sha256: 'ab'.repeat(32), content_base64: JPEG_B64 },
  });
  assert.deepEqual(db.calls[1]!.args, [BRANCH, D1, 2]);
  for (const seq of ['0', '4', '1.0', 'one']) {
    const response = await branchStock(get(`/waste/${BRANCH}/${D1}/photos/${seq}`), deps(fakeDb(WORKER)));
    assert.equal(response.status, 400, seq);
  }
});

// --- transfers between branches (0073, W3-C) --------------------------------

const SEND = {
  decision_id: D1, to_facility_id: OTHER, reason: 'They ran out.',
  lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '4' }],
};

test('CONTROL: a sending names its branch in the path, carries on only a conversion and a quantity, and is the signed-in person\'s', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(post(`/transfers/${BRANCH}`, {
    ...SEND, facility_id: STAMP, actor_id: ADMIN, kind: 'transfer_in',
    lines: [{ ...SEND.lines[0], direction: 'in', lot_id: STAMP, returns_from: STAMP }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1 });
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: BRANCH, toFacilityId: OTHER, reason: 'They ran out.',
    lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: '4' }],
  });
});

test('a sending names the branch it goes to, and its quantities are decimal text', async () => {
  for (const [body, field] of [
    [{ ...SEND, to_facility_id: undefined }, 'to_facility_id'],
    [{ ...SEND, to_facility_id: '' }, 'to_facility_id'],
    [{ ...SEND, lines: [{ item_unit_id: '01936f00-0000-7000-8000-000000004225', quantity: 4 }] }, 'lines[0].quantity'],
    [{ ...SEND, lines: [] }, 'lines'],
  ] as const) {
    const db = fakeDb(WORKER);
    const response = await branchStock(post(`/transfers/${BRANCH}`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('CONTROL: a receipt is its transfer\'s path, at the branch named, and carries on only line numbers and what arrived', async () => {
  const db = fakeDb(RECEIVER);
  const response = await branchStock(post(`/transfers/${OTHER}/${T1}/receive`, {
    decision_id: D1, transfer_id: STAMP, facility_id: BRANCH, state: 'cancelled',
    lines: [{ line_no: 1, received: '3', item_unit_id: STAMP, returned: '1' }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.equal(db.calls[0]!.actor, RECEIVER);
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: OTHER, transferId: T1, lines: [{ line_no: 1, received: '3' }],
  });
});

test('what arrived is decimal text and a line number a JSON integer: anything else is a 400 naming it', async () => {
  for (const [lines, field] of [
    [[{ line_no: 1, received: 3 }], 'lines[0].received'],
    [[{ line_no: 1 }], 'lines[0].received'],
    [[{ line_no: '1', received: '3' }], 'lines[0].line_no'],
    [[{ line_no: 1.5, received: '3' }], 'lines[0].line_no'],
    [[], 'lines'],
  ] as const) {
    const db = fakeDb(RECEIVER);
    const response = await branchStock(post(`/transfers/${OTHER}/${T1}/receive`, { decision_id: D1, lines }), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('a cancellation is its transfer\'s path and states why; any other step is 404', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(post(`/transfers/${BRANCH}/${T1}/cancel`, { decision_id: D1, reason: 'Sent by mistake.' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args[0], { decisionId: D1, facilityId: BRANCH, transferId: T1, reason: 'Sent by mistake.' });
  const none = fakeDb(WORKER);
  assert.equal((await branchStock(post(`/transfers/${BRANCH}/${T1}/cancel`, { decision_id: D1 }), deps(none))).status, 400);
  assert.equal((await branchStock(post(`/transfers/${BRANCH}/${T1}/reverse`, { decision_id: D1, reason: 'r' }), deps(none))).status, 404);
  assert.deepEqual(none.calls, []);
});

test('transfers and their lines are read at the branch the path names', async () => {
  const db = fakeDb(WORKER);
  const list = await branchStock(get(`/transfers/${BRANCH}`, `facility_id=${STAMP}`), deps(db));
  assert.deepEqual(await json(list), { status: 'ok', transfers: [TRANSFER] });
  const lines = await branchStock(get(`/transfers/${BRANCH}/${T1}`), deps(db));
  assert.deepEqual(await json(lines), { status: 'ok', lines: [TRANSFER_LINE] });
  const branches = await branchStock(get(`/transfer-branches/${BRANCH}`), deps(db));
  assert.equal(((await json(branches))['branches'] as unknown[]).length, 1);
  assert.deepEqual(db.calls.map((c) => [c.method, ...c.args]),
    [['branchTransfers', BRANCH], ['branchTransferLines', BRANCH, T1], ['transferBranches', BRANCH]]);
});

test('a transfer refused is answered in 0073\'s words, and a retried receipt is already recorded', async () => {
  const ended = fakeDb(RECEIVER, new Refusal('23001', 'that transfer was already received', 'branch_transfer_ended', null, null));
  const r1 = await branchStock(post(`/transfers/${OTHER}/${T1}/receive`, { decision_id: D1, lines: [{ line_no: 1, received: '4' }] }), deps(ended));
  assert.equal(r1.status, 422);
  assert.equal((await json(r1))['constraint'], 'branch_transfer_ended');
  const retry = fakeDb(RECEIVER, new Refusal('23505', 'decision is already recorded', 'branch_transfer_outcome_pkey', null, null));
  const r2 = await branchStock(post(`/transfers/${OTHER}/${T1}/receive`, { decision_id: D1, lines: [{ line_no: 1, received: '4' }] }), deps(retry));
  assert.equal(r2.status, 409);
  assert.equal((await json(r2))['status'], 'already_recorded');
});

test('usage between closing counts is read at the branch the path names, for two stated days, passed as 0075 answers it', async () => {
  const db = fakeDb(WORKER);
  const read = await branchStock(get(`/usage/${BRANCH}`, `from=2026-12-01&to=2026-12-16&facility_id=${ADMIN}`), deps(db));
  assert.equal(read.status, 200);
  assert.deepEqual(await json(read), { status: 'ok', usage: [USAGE] });
  assert.deepEqual(db.calls, [{ method: 'branchUsage', actor: WORKER, args: [{ facilityId: BRANCH, from: '2026-12-01', to: '2026-12-16' }] }]);
});

test('a usage period is never defaulted: a missing, moment-shaped or unreal day is a 400 naming it, before the database', async () => {
  const db = fakeDb(WORKER);
  for (const [query, field] of [
    ['to=2026-12-16', 'from'], ['from=2026-12-01', 'to'], ['from=&to=2026-12-16', 'from'],
    ['from=2026-12-01T00:00:00Z&to=2026-12-16', 'from'], ['from=2026-02-30&to=2026-03-02', 'from'],
  ] as const) {
    const r = await branchStock(get(`/usage/${BRANCH}`, query), deps(db));
    assert.equal(r.status, 400, query);
    assert.equal((await json(r))['field'], field, query);
  }
  assert.equal((await branchStock(get('/usage/not-a-uuid', 'from=2026-12-01&to=2026-12-16'), deps(db))).status, 400);
  assert.deepEqual(db.calls, []);
});

test('a usage period too long, or a warehouse, is answered in 0075\'s words', async () => {
  const long = fakeDb(WORKER, new Refusal('23514', 'a usage period is 1 to 92 business days', 'branch_usage_period', null, null));
  const r1 = await branchStock(get(`/usage/${BRANCH}`, 'from=2026-01-01&to=2026-12-16'), deps(long));
  assert.equal(r1.status, 422);
  assert.equal((await json(r1))['constraint'], 'branch_usage_period');
  const warehouse = fakeDb(WORKER, new Refusal('23001', 'usage between closing counts is a branch\'s', 'branch_usage_at_a_branch', null, null));
  const r2 = await branchStock(get(`/usage/${BRANCH}`, 'from=2026-12-01&to=2026-12-16'), deps(warehouse));
  assert.equal(r2.status, 422);
  assert.equal((await json(r2))['constraint'], 'branch_usage_at_a_branch');
});

// --- the till sales switch (0076, W3-F) -------------------------------------------------

const SWITCH = { decision_id: D1, starts_on: '2026-12-18', expected_decision_id: null, reason: 'Tills mapped.' };

test('CONTROL: a till sales switch names its branch only in the path and is the signed-in person\'s', async () => {
  const db = fakeDb(ADMIN);
  const response = await branchStock(post(`/till-deductions/${BRANCH}`,
    { ...SWITCH, facility_id: OTHER, actor_id: WORKER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1 });
  assert.equal(db.calls[0]!.actor, ADMIN);
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, facilityId: BRANCH, startsOn: '2026-12-18', expectedDecisionId: null, reason: 'Tills mapped.',
  });
});

test('the switches are read at the facility asked, or organisation-wide', async () => {
  const db = fakeDb(WORKER);
  const response = await branchStock(get('/till-deductions', `facility_id=${BRANCH}`), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', deductions: [DEDUCTION] });
  await branchStock(get('/till-deductions'), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [BRANCH, null]);
});

test('starts_on is stated: null stops, a calendar day starts, and absent, a moment or an unreal day is a 400', async () => {
  const db = fakeDb(ADMIN);
  await branchStock(post(`/till-deductions/${BRANCH}`, { ...SWITCH, starts_on: null }), deps(db));
  assert.equal((db.calls[0]!.args[0] as { startsOn: unknown }).startsOn, null);
  const { starts_on: _, ...missing } = SWITCH;
  for (const body of [missing, { ...SWITCH, starts_on: '' }, { ...SWITCH, starts_on: '2026-02-30' },
    { ...SWITCH, starts_on: '2026-12-18T00:00:00+03:00' }, { ...SWITCH, starts_on: 20261218 }]) {
    const d = fakeDb(ADMIN);
    const response = await branchStock(post(`/till-deductions/${BRANCH}`, body), deps(d));
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await json(response))['field'], 'starts_on');
    assert.deepEqual(d.calls, []);
  }
});

test('a switch\'s stamp is stated: absent or empty is a 400', async () => {
  const { expected_decision_id: _, ...missing } = SWITCH;
  for (const body of [missing, { ...SWITCH, expected_decision_id: '' }]) {
    const d = fakeDb(ADMIN);
    const response = await branchStock(post(`/till-deductions/${BRANCH}`, body), deps(d));
    assert.equal(response.status, 400);
    assert.equal((await json(response))['field'], 'expected_decision_id');
    assert.deepEqual(d.calls, []);
  }
});

test('a switch refused, or retried, is answered in 0076\'s words', async () => {
  const ahead = fakeDb(ADMIN, new Refusal('23514', 'till sales start no earlier than the branch\'s business day',
    'till_deduction_starts_ahead', null, null));
  const r1 = await branchStock(post(`/till-deductions/${BRANCH}`, SWITCH), deps(ahead));
  assert.equal(r1.status, 422);
  assert.equal((await json(r1))['constraint'], 'till_deduction_starts_ahead');
  const stale = fakeDb(ADMIN, new Refusal('23001', 'the till sales switch at BR-001 has changed since it was read',
    'till_deduction_stale', null, null));
  const r3 = await branchStock(post(`/till-deductions/${BRANCH}`, SWITCH), deps(stale));
  assert.equal(r3.status, 409);
  assert.equal((await json(r3))['status'], 'stale', 'so the console reads the switches again');
  const retry = fakeDb(ADMIN, new Refusal('23505', 'decision is already recorded', 'till_deduction_decision_pkey', null, null));
  const r2 = await branchStock(post(`/till-deductions/${BRANCH}`, SWITCH), deps(retry));
  assert.equal(r2.status, 409);
  assert.equal((await json(r2))['status'], 'already_recorded');
});

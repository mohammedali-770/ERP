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
import { maintenance } from '../maintenance.ts';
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
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
import type {
  MaintenanceAssetRow, MaintenanceCostRow, MaintenanceDb, MaintenanceJobRow, MaintenanceLicenseRow, MaintenanceScheduleRow,
} from '../maintenance-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', {
  branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true,
});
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

const D1 = '01936f00-0000-7000-8000-0000000fa001';
const JOB = '01936f00-0000-7000-8000-0000000fa051';
const TECH = '01936f00-0000-7000-8000-0000000ea002';
const SUPERVISOR = '01936f00-0000-7000-8000-0000000ea001';

const ROW: MaintenanceJobRow = {
  maintenance_job_id: JOB, job_no: '41', facility_id: BRANCH, facility_code: 'BR-001', facility_name_en: 'Branch one',
  facility_name_ar: 'الفرع الأول', title: 'Fryer two does not heat', category: 'equipment', priority: 'high',
  state: 'assigned', technician_id: TECH, technician_name_en: 'Technician', technician_name_ar: 'فني', due_on: '2026-12-18',
  overdue: false, reported_by: WORKER, reported_at: '2026-12-16T08:00:00.000Z',
};

const SCHEDULE = '01936f00-0000-7000-8000-0000000fa071';
const STAMP = '01936f00-0000-7000-8000-0000000fa081';
const SCHEDULE_ROW: MaintenanceScheduleRow = {
  maintenance_schedule_id: SCHEDULE, facility_id: BRANCH, facility_code: 'BR-001', facility_name_en: 'Branch one',
  facility_name_ar: 'الفرع الأول', title: 'Clean the fryers', category: 'equipment', priority: 'normal', every_days: 30,
  lead_days: 3, next_due: '2026-12-30', status: 'active', last_job_id: null, last_job_state: null, last_raised_for: null,
  as_of_decision_id: STAMP,
};

const LICENSE = '01936f00-0000-7000-8000-0000000fa073';
const LICENSE_ROW: MaintenanceLicenseRow = {
  maintenance_license_id: LICENSE, facility_id: BRANCH, facility_code: 'BR-001', facility_name_en: 'Branch one',
  facility_name_ar: 'الفرع الأول', license_kind: 'trade', title: 'Trade license', license_number: 'TL-77', issuer: 'Municipality',
  expires_on: '2027-06-30', renew_lead_days: 30, status: 'active', expired: false, renewal_raised_for: null, renewal_job_id: null,
  renewal_job_state: null, as_of_decision_id: STAMP,
};

const ASSET = '01936f00-0000-7000-8000-0000000fa074';
const ASSET_ROW: MaintenanceAssetRow = {
  maintenance_asset_id: ASSET, facility_id: BRANCH, facility_code: 'BR-001', facility_name_en: 'Branch one',
  facility_name_ar: 'الفرع الأول', asset_kind: 'vehicle', code: 'VAN-01', name: 'Delivery van one', plate_number: 'ABC 1234',
  make_model: 'Toyota Hiace', status: 'active', driver_id: null, driver_name_en: null, driver_name_ar: null, open_jobs: 0, last_job_id: null, last_job_state: null, last_reported_at: null,
  as_of_decision_id: STAMP,
};

const COST_ROW: MaintenanceCostRow = {
  maintenance_job_id: '01936f00-0000-7000-8000-0000000fa080', job_no: '9007199254740993', facility_id: BRANCH,
  facility_code: 'BR-001', title: 'Fryer two does not heat', state: 'closed', maintenance_asset_id: null, asset_code: null,
  asset_name: null, parts_minor: 1000, parts_unpriced: false, bills_minor: 57500, bill_count: 1, total_minor: 58500,
};

/** A maintenance database that records every call, signed in as `person`. */
function fakeDb(person: string | null, fail: Error | null = null, rows: MaintenanceJobRow[] = [ROW]): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  const record = (method: string) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (fail !== null) throw fail;
  };
  const m: MaintenanceDb = {
    maintenanceJobs: async (actor, q) => { calls.push({ method: 'maintenanceJobs', actor, args: [q] }); return rows; },
    myMaintenanceJobs: async (actor, q) => { calls.push({ method: 'myMaintenanceJobs', actor, args: [q] }); return rows; },
    getMaintenanceJob: async (actor, id) => { calls.push({ method: 'getMaintenanceJob', actor, args: [id] }); return { ...ROW }; },
    maintenanceTechnicians: async (actor) => { calls.push({ method: 'maintenanceTechnicians', actor, args: [] }); return []; },
    reportMaintenanceJob: record('reportMaintenanceJob'),
    assignMaintenanceJob: record('assignMaintenanceJob'),
    workMaintenanceJob: record('workMaintenanceJob'),
    decideMaintenanceJob: record('decideMaintenanceJob'),
    maintenanceSchedules: async (actor, f) => { calls.push({ method: 'maintenanceSchedules', actor, args: [f] }); return [SCHEDULE_ROW]; },
    getMaintenanceSchedule: async (actor, id) => { calls.push({ method: 'getMaintenanceSchedule', actor, args: [id] }); return { ...SCHEDULE_ROW }; },
    setMaintenanceSchedule: record('setMaintenanceSchedule'),
    retireMaintenanceSchedule: record('retireMaintenanceSchedule'),
    maintenanceLicenses: async (actor, f) => { calls.push({ method: 'maintenanceLicenses', actor, args: [f] }); return [LICENSE_ROW]; },
    getMaintenanceLicense: async (actor, id) => { calls.push({ method: 'getMaintenanceLicense', actor, args: [id] }); return { ...LICENSE_ROW }; },
    setMaintenanceLicense: record('setMaintenanceLicense'),
    retireMaintenanceLicense: record('retireMaintenanceLicense'),
    maintenanceAssets: async (actor, f) => { calls.push({ method: 'maintenanceAssets', actor, args: [f] }); return [ASSET_ROW]; },
    maintenanceAssetDrivers: async (actor, f) => { calls.push({ method: 'maintenanceAssetDrivers', actor, args: [f] }); return []; },
    getMaintenanceAsset: async (actor, id) => { calls.push({ method: 'getMaintenanceAsset', actor, args: [id] }); return { ...ASSET_ROW }; },
    setMaintenanceAsset: record('setMaintenanceAsset'),
    retireMaintenanceAsset: record('retireMaintenanceAsset'),
    reportMaintenanceJobAboutAsset: record('reportMaintenanceJobAboutAsset'),
    maintenanceLicenseCopies: async (actor, id) => { calls.push({ method: 'maintenanceLicenseCopies', actor, args: [id] }); return [COPY_ROW]; },
    maintenanceLicenseCopyContent: async (actor, id) => {
      calls.push({ method: 'maintenanceLicenseCopyContent', actor, args: [id] });
      return { copy_id: id, maintenance_license_id: id === OTHER_COPY ? JOB : LICENSE, content_type: 'application/pdf',
               content: PDF, sha256: 'ab'.repeat(32) };
    },
    addMaintenanceLicenseCopy: record('addMaintenanceLicenseCopy'),
    maintenanceJobParts: async (actor, id) => { calls.push({ method: 'maintenanceJobParts', actor, args: [id] }); return [PART_ROW]; },
    issueMaintenanceParts: record('issueMaintenanceParts'),
    maintenanceJobBills: async (actor, id) => { calls.push({ method: 'maintenanceJobBills', actor, args: [id] }); return [BILL_ROW]; },
    maintenanceBillCopy: async (actor, id) => {
      calls.push({ method: 'maintenanceBillCopy', actor, args: [id] });
      return { bill_id: id, maintenance_job_id: JOB, copy_type: 'application/pdf', copy_content: PDF, copy_sha256: 'cd'.repeat(32) };
    },
    maintenanceContractors: async (actor) => { calls.push({ method: 'maintenanceContractors', actor, args: [] }); return []; },
    recordMaintenanceBill: record('recordMaintenanceBill'),
    voidMaintenanceBill: record('voidMaintenanceBill'),
    // 0108's are finance's routes (supplier-invoices.test.ts): the maintenance function reaches neither.
    maintenanceBillsToInvoice: async () => { throw new Error('maintenanceBillsToInvoice is not used'); },
    recordSupplierInvoiceForBill: async () => { throw new Error('recordSupplierInvoiceForBill is not used'); },
    maintenanceCosts: async (actor, p) => {
      calls.push({ method: 'maintenanceCosts', actor, args: [p] });
      if (fail !== null) throw fail;
      return [COST_ROW];
    },
  };
  return {
    calls,
    signIn: async () => { throw new Error('not used'); },
    signOut: async () => { throw new Error('not used'); },
    resolveSession: async () => session,
    viewer: async () => { throw new Error('not used'); },
    ...itemsNotUsed,
    ...messagesNotUsed,
    ...deliveriesNotUsed,
    ...booksNotUsed,
    ...staffNotUsed,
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
    ...branchStockNotUsed,
    ...m,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/maintenance';
const auth = { authorization: `Bearer ${TOKEN}` };
const get = (path: string, query = '', headers: Record<string, string> = auth) =>
  new Request(`${base}${path}${query === '' ? '' : `?${query}`}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
const REPORT = {
  decision_id: D1, maintenance_job_id: JOB, facility_id: BRANCH, title: 'Fryer two does not heat',
  description: 'The left fryer stays cold.', category: 'equipment', priority: 'high',
};
const ASSIGN = { decision_id: D1, technician_id: TECH, priority: 'urgent', due_on: '2026-12-18', reason: null };
const WRITES: Array<[string, string, Record<string, unknown>]> = [
  ['reportMaintenanceJob', '/jobs', REPORT],
  ['assignMaintenanceJob', `/jobs/${JOB}/assign`, ASSIGN],
  ['workMaintenanceJob', `/jobs/${JOB}/start`, { decision_id: D1 }],
  ['workMaintenanceJob', `/jobs/${JOB}/done`, { decision_id: D1, resolution: 'Replaced the thermostat.' }],
  ['decideMaintenanceJob', `/jobs/${JOB}/close`, { decision_id: D1, reason: null }],
  ['decideMaintenanceJob', `/jobs/${JOB}/reopen`, { decision_id: D1, due_on: '2026-12-19', reason: 'Still cold.' }],
  ['decideMaintenanceJob', `/jobs/${JOB}/cancel`, { decision_id: D1, reason: 'Reported twice.' }],
];
const SET = {
  decision_id: D1, facility_id: BRANCH, title: 'Clean the fryers', description: 'Drain, scrub and refill.',
  category: 'equipment', priority: 'normal', every_days: 30, lead_days: 3, next_due: '2026-12-30',
  expected_decision_id: null, reason: null,
};
const RETIRE = { decision_id: D1, expected_decision_id: STAMP, reason: 'Fryers replaced.' };
const SCHEDULE_WRITES: Array<[string, string, Record<string, unknown>]> = [
  ['setMaintenanceSchedule', `/schedules/${SCHEDULE}`, SET],
  ['retireMaintenanceSchedule', `/schedules/${SCHEDULE}/retire`, RETIRE],
];
WRITES.push(...SCHEDULE_WRITES);
const LICENSE_SET = {
  decision_id: D1, facility_id: BRANCH, license_kind: 'trade', title: 'Trade license', license_number: 'TL-77',
  issuer: 'Municipality', issued_on: null, expires_on: '2027-06-30', renew_lead_days: 30, expected_decision_id: null, reason: null,
};
const LICENSE_WRITES: Array<[string, string, Record<string, unknown>]> = [
  ['setMaintenanceLicense', `/licenses/${LICENSE}`, LICENSE_SET],
  ['retireMaintenanceLicense', `/licenses/${LICENSE}/retire`, { decision_id: D1, expected_decision_id: STAMP, reason: 'Branch moved.' }],
];
WRITES.push(...LICENSE_WRITES);
const COPY = '01936f00-0000-7000-8000-0000000fa091';
const OTHER_COPY = '01936f00-0000-7000-8000-0000000fa092';
const PDF = new TextEncoder().encode('%PDF-1.7 scan');
const COPY_ROW = {
  copy_id: COPY, license_decision_id: STAMP, seq: 1, content_type: 'application/pdf', byte_size: PDF.length,
  sha256: 'ab'.repeat(32), added_by: SUPERVISOR, added_at: '2026-12-17T07:00:00+03:00', current: true,
};
const COPY_ADD = { copy_id: COPY, expected_decision_id: STAMP, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7 scan') };
WRITES.push(['addMaintenanceLicenseCopy', `/licenses/${LICENSE}/copies`, COPY_ADD]);
const DRIVER = '01936f00-0000-7000-8000-0000000e8001';
const ASSET_SET = {
  decision_id: D1, facility_id: BRANCH, asset_kind: 'vehicle', code: 'VAN-01', name: 'Delivery van one',
  plate_number: 'ABC 1234', make_model: null, serial_number: null, in_service_on: null, driver_id: DRIVER,
  expected_decision_id: null, reason: null,
};
const ASSET_WRITES: Array<[string, string, Record<string, unknown>]> = [
  ['setMaintenanceAsset', `/assets/${ASSET}`, ASSET_SET],
  ['retireMaintenanceAsset', `/assets/${ASSET}/retire`, { decision_id: D1, expected_decision_id: STAMP, reason: 'Sold.' }],
  ['reportMaintenanceJobAboutAsset', '/jobs', { ...REPORT, maintenance_asset_id: ASSET }],
];
WRITES.push(...ASSET_WRITES);
const PACK = '01936f00-0000-7000-8000-000000004225';
const PARTS = { decision_id: D1, lines: [{ item_unit_id: PACK, quantity: '2.5' }], override_reason: null };
const PART_ROW = {
  stock_decision_id: D1, line_no: 1, item_id: JOB, item_code: 'SEAL-01', item_name_en: 'Door seal', item_name_ar: 'جلدة باب',
  item_unit_id: PACK, unit_key: 'each', quantity: '2.5', issued_by: MANAGER, issued_at: '2026-12-17T07:00:00+03:00', reversed: false,
};
WRITES.push(['issueMaintenanceParts', `/jobs/${JOB}/parts`, PARTS]);
const BILL = '01936f00-0000-7000-8000-0000000fa0a1';
const CONTRACTOR = '01936f00-0000-7000-8000-000000005103';
const BILL_ADD = {
  bill_id: BILL, supplier_id: CONTRACTOR, bill_number: 'INV-77', billed_on: '2026-12-16', amount_minor: 57500,
  work_done: 'Replaced the thermostat.', copy_type: null, copy_base64: null,
};
const BILL_ROW = {
  bill_id: BILL, supplier_id: CONTRACTOR, supplier_code: 'SUP-LOCAL', supplier_name_en: 'Local', supplier_name_ar: 'محلي',
  bill_number: 'INV-77', billed_on: '2026-12-16', amount_minor: 57500, currency: 'SAR', work_done: 'Replaced the thermostat.',
  copy_type: null, copy_bytes: null, recorded_by: SUPERVISOR, recorded_at: '2026-12-17T07:00:00+03:00', voided: false,
  void_reason: null, voided_by: null, voided_at: null,
};
WRITES.push(['recordMaintenanceBill', `/jobs/${JOB}/bills`, BILL_ADD]);
WRITES.push(['voidMaintenanceBill', `/bills/${BILL}/void`, { reason: 'Entered twice.' }]);

// --- the actor ---------------------------------------------------------------

test('CONTROL: every write is made as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(TECH);
    const response = await maintenance(post(path, { ...body, actor_id: SUPERVISOR, person_id: SUPERVISOR, technician: SUPERVISOR },
      { ...auth, 'x-actor-id': SUPERVISOR }), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls.length, 1, path);
    assert.equal(db.calls[0]!.method, method, path);
    assert.equal(db.calls[0]!.actor, TECH, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(SUPERVISOR), path);
  }
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await maintenance(get('/jobs', '', {}), deps(db))).status, 401);
  for (const [, path, body] of WRITES) assert.equal((await maintenance(post(path, body, {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

test('an unknown path is 404, and nothing is asked', async () => {
  const db = fakeDb(SUPERVISOR);
  for (const path of ['', '/job', `/jobs/${JOB}/history`, '/technicians/x', `/jobs/${JOB}/assign/x`]) {
    assert.equal((await maintenance(get(path), deps(db))).status, 404, path);
  }
  for (const path of ['', '/technicians', '/jobs/mine', `/jobs/${JOB}`, `/jobs/${JOB}/approve`, `/jobs/mine/start`]) {
    assert.equal((await maintenance(post(path, REPORT), deps(db))).status, 404, path);
  }
  assert.deepEqual(db.calls, []);
});

// --- the reads -----------------------------------------------------------------

test('the jobs are read at the facility asked, or organisation-wide, and paged by job number', async () => {
  const db = fakeDb(SUPERVISOR);
  const response = await maintenance(get('/jobs', `facility_id=${BRANCH}&state=assigned&limit=1`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', jobs: [ROW], next_before: '41' });
  await maintenance(get('/jobs', 'before=41'), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { facilityId: BRANCH, state: 'assigned', beforeSeq: null, limit: 1 },
    { facilityId: null, state: null, beforeSeq: '41', limit: 100 },
  ]);
  for (const query of ['before=0', 'before=4.1', 'limit=0', 'facility_id=BR-001']) {
    const d = fakeDb(SUPERVISOR);
    assert.equal((await maintenance(get('/jobs', query), deps(d))).status, 400, query);
    assert.deepEqual(d.calls, []);
  }
});

test('a technician reads their own jobs, a job by its id, and the supervisor the technicians', async () => {
  const db = fakeDb(TECH);
  assert.deepEqual((await json(await maintenance(get('/jobs/mine'), deps(db))))['jobs'], [ROW]);
  assert.equal((await json(await maintenance(get(`/jobs/${JOB}`), deps(db))))['job']['title'], ROW.title);
  assert.deepEqual((await json(await maintenance(get('/technicians'), deps(db))))['technicians'], []);
  assert.deepEqual(db.calls.map((c) => c.method), ['myMaintenanceJobs', 'getMaintenanceJob', 'maintenanceTechnicians']);
  assert.deepEqual(db.calls[0]!.args[0], { state: null, beforeSeq: null, limit: 100 });
  assert.equal((await maintenance(get('/jobs/not-a-job'), deps(fakeDb(TECH)))).status, 400);
});

// --- the writes -------------------------------------------------------------------

test('a report names its facility: missing, empty or null is a 400, never organisation-wide', async () => {
  for (const facility of [undefined, '', null, 'BR-001']) {
    const db = fakeDb(WORKER);
    const body: Record<string, unknown> = { ...REPORT, facility_id: facility };
    if (facility === undefined) delete body['facility_id'];
    const response = await maintenance(post('/jobs', body), deps(db));
    assert.equal(response.status, 400, String(facility));
    assert.equal((await json(response))['field'], 'facility_id');
    assert.deepEqual(db.calls, []);
  }
});

test('a report carries on only what it is: anything else is dropped', async () => {
  const db = fakeDb(WORKER);
  const response = await maintenance(post('/jobs', { ...REPORT, state: 'closed', technician_id: TECH, due_on: '2026-12-18' }), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, maintenance_job_id: JOB });
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, maintenanceJobId: JOB, facilityId: BRANCH, title: 'Fryer two does not heat',
    description: 'The left fryer stays cold.', category: 'equipment', priority: 'high',
  });
});

test('the job is the path, whatever the body says, and the step is the path too', async () => {
  const other = '01936f00-0000-7000-8000-0000000fa052';
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/jobs/${JOB}/assign`, { ...ASSIGN, maintenance_job_id: other, kind: 'job_closed' }), deps(db));
  await maintenance(post(`/jobs/${JOB}/start`, { decision_id: D1, resolution: 'ignored', kind: 'job_done' }), deps(db));
  await maintenance(post(`/jobs/${JOB}/reopen`, { decision_id: D1, due_on: '2026-12-19', reason: 'Still cold.', kind: 'job_cancelled' }), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { decisionId: D1, maintenanceJobId: JOB, technicianId: TECH, priority: 'urgent', dueOn: '2026-12-18', reason: null },
    { decisionId: D1, maintenanceJobId: JOB, kind: 'job_started', resolution: null },
    { decisionId: D1, maintenanceJobId: JOB, kind: 'job_reopened', dueOn: '2026-12-19', reason: 'Still cold.' },
  ]);
});

test('a due day is calendar text: a moment, a number or 30 February is a 400', async () => {
  for (const due_on of ['2026-12-18T00:00:00+03:00', 20261218, '2026-02-30', '', null, undefined]) {
    for (const path of [`/jobs/${JOB}/assign`, `/jobs/${JOB}/reopen`]) {
      const db = fakeDb(SUPERVISOR);
      const response = await maintenance(post(path, { ...ASSIGN, reason: 'r', due_on }), deps(db));
      assert.equal(response.status, 400, `${path} ${String(due_on)}`);
      assert.equal((await json(response))['field'], 'due_on');
      assert.deepEqual(db.calls, []);
    }
  }
});

test('a reason is stated where it may be none: missing is a 400, never read as none', async () => {
  for (const [path, body] of [[`/jobs/${JOB}/assign`, { ...ASSIGN }], [`/jobs/${JOB}/close`, { decision_id: D1 }]] as const) {
    const b: Record<string, unknown> = { ...body };
    delete b['reason'];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(path, b), deps(db));
    assert.equal(response.status, 400, path);
    assert.equal((await json(response))['field'], 'reason');
  }
  for (const path of [`/jobs/${JOB}/cancel`, `/jobs/${JOB}/reopen`]) {
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(path, { decision_id: D1, due_on: '2026-12-19', reason: null }), deps(db));
    assert.equal(response.status, 400, path);
    assert.equal((await json(response))['field'], 'reason');
  }
  const db = fakeDb(TECH);
  const response = await maintenance(post(`/jobs/${JOB}/done`, { decision_id: D1 }), deps(db));
  assert.equal((await json(response))['field'], 'resolution');
});

// --- refusals ---------------------------------------------------------------------

test('each kind of maintenance refusal is answered as the person can act on it', async () => {
  const cases: Array<[number, Refusal, number, string]> = [
    [0, new Refusal('23505', 'decision is already recorded', 'maintenance_job_decision_pkey', null, null), 409, 'already_recorded'],
    [1, new Refusal('23505', 'decision is already recorded', 'maintenance_job_decision_pkey', null, null), 409, 'already_recorded'],
    [0, new Refusal('23505', `maintenance job ${JOB} is already reported`, 'maintenance_job_reported_once', null, null), 409, 'conflict'],
    [0, new Refusal('23001', 'person may not write on capability maintenance.jobs here (IAM-003)', null, null, null), 403, 'forbidden'],
    [1, new Refusal('23001', 'a job is given to an active technician', 'maintenance_job_technician_may_work_there', null, null), 422, 'refused'],
    [4, new Refusal('23001', 'you did this job: someone else closes it', 'maintenance_job_self_close', null, null), 422, 'refused'],
    [1, new Refusal('23514', 'a job is due by a day, not before today', 'maintenance_job_due_on_is_stated', null, null), 422, 'invalid'],
    [2, new Refusal('P0002', `no maintenance job ${JOB}`, 'maintenance_job_exists', null, null), 404, 'not_found'],
  ];
  for (const [index, refusal, http, status] of cases) {
    const [, path, body] = WRITES[index]!;
    const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, refusal)));
    assert.equal(response.status, http, refusal.message);
    const answer = await json(response);
    assert.equal(answer['status'], status, refusal.message);
    assert.equal(answer['message'], refusal.message);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "maintenance_job_decision_pkey"',
    'maintenance_job_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  for (const [, path, body] of WRITES) {
    const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, native)));
    assert.equal(response.status, 409, path);
    assert.equal((await json(response))['status'], 'conflict', `${path}: a native collision is a conflict, not a retry`);
  }
});

// --- schedules (0102, ADR-0111) ------------------------------------------------------

test('schedules are read at the facility asked, or organisation-wide, and one by its id', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get('/schedules', `facility_id=${BRANCH}`), deps(db))),
    { status: 'ok', schedules: [SCHEDULE_ROW] });
  await maintenance(get('/schedules'), deps(db));
  assert.equal((await json(await maintenance(get(`/schedules/${SCHEDULE}`), deps(db))))['schedule']['title'], 'Clean the fryers');
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['maintenanceSchedules', BRANCH], ['maintenanceSchedules', null], ['getMaintenanceSchedule', SCHEDULE],
  ]);
  for (const [path, query] of [['/schedules', 'facility_id=BR-001'], ['/schedules/not-one', ''], [`/schedules/${SCHEDULE}/retire`, '']]) {
    const d = fakeDb(SUPERVISOR);
    assert.notEqual((await maintenance(get(path!, query), deps(d))).status, 200, `${path} ${query}`);
    assert.deepEqual(d.calls, []);
  }
});

test('the schedule is the path, and a set carries on only what a schedule is', async () => {
  const other = '01936f00-0000-7000-8000-0000000fa072';
  const db = fakeDb(SUPERVISOR);
  const response = await maintenance(post(`/schedules/${SCHEDULE}`,
    { ...SET, maintenance_schedule_id: other, status: 'retired', set_by: TECH, maintenance_job_id: JOB }), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, maintenance_schedule_id: SCHEDULE });
  await maintenance(post(`/schedules/${SCHEDULE}/retire`, { ...RETIRE, maintenance_schedule_id: other }), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { decisionId: D1, maintenanceScheduleId: SCHEDULE, facilityId: BRANCH, title: 'Clean the fryers',
      description: 'Drain, scrub and refill.', category: 'equipment', priority: 'normal', everyDays: 30, leadDays: 3,
      nextDue: '2026-12-30', expectedDecisionId: null, reason: null },
    { decisionId: D1, maintenanceScheduleId: SCHEDULE, expectedDecisionId: STAMP, reason: 'Fryers replaced.' },
  ]);
  for (const path of ['/schedules', `/schedules/${SCHEDULE}/raise`, `/schedules/${SCHEDULE}/retire/x`, '/schedules/nope']) {
    const d = fakeDb(SUPERVISOR);
    assert.notEqual((await maintenance(post(path, SET), deps(d))).status, 200, path);
    assert.deepEqual(d.calls, []);
  }
});

test('a set names its facility, and its days, due day, stamp and reason are stated in their shapes', async () => {
  const bad: Array<[string, unknown]> = [
    ['facility_id', undefined], ['facility_id', null], ['facility_id', ''],
    ['every_days', '30'], ['every_days', 30.5], ['every_days', undefined], ['lead_days', '3'], ['lead_days', null],
    ['next_due', '2026-02-30'], ['next_due', '2026-12-30T00:00:00+03:00'], ['next_due', 20261230],
    ['expected_decision_id', undefined], ['expected_decision_id', ''], ['reason', undefined],
  ];
  for (const [field, value] of bad) {
    const body: Record<string, unknown> = { ...SET, [field]: value };
    if (value === undefined) delete body[field];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/schedules/${SCHEDULE}`, body), deps(db));
    assert.equal(response.status, 400, `${field} ${String(value)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  for (const [field, value] of [['expected_decision_id', null], ['expected_decision_id', undefined], ['reason', null]] as const) {
    const body: Record<string, unknown> = { ...RETIRE, [field]: value };
    if (value === undefined) delete body[field];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/schedules/${SCHEDULE}/retire`, body), deps(db));
    assert.equal(response.status, 400, `retire ${field}`);
    assert.equal((await json(response))['field'], field);
  }
});

test('a schedule retry, a stale stamp and a schedule that is not there are answered as such', async () => {
  const cases: Array<[number, Refusal, number, string]> = [
    [0, new Refusal('23505', 'decision is already recorded', 'maintenance_schedule_decision_pkey', null, null), 409, 'already_recorded'],
    [1, new Refusal('23505', 'decision is already recorded', 'maintenance_schedule_decision_pkey', null, null), 409, 'already_recorded'],
    [0, new Refusal('23001', 'this schedule has changed since it was read: read it again', 'maintenance_schedule_stale', null, null), 409, 'stale'],
    [1, new Refusal('P0002', `no maintenance schedule ${SCHEDULE}`, 'maintenance_schedule_exists', null, null), 404, 'not_found'],
    [0, new Refusal('23514', 'a schedule next falls due on a day, not before today', 'maintenance_schedule_next_due_is_stated', null, null), 422, 'invalid'],
  ];
  for (const [index, refusal, http, status] of cases) {
    const [, path, body] = SCHEDULE_WRITES[index]!;
    const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, refusal)));
    assert.equal(response.status, http, refusal.message);
    assert.equal((await json(response))['status'], status, refusal.message);
  }
});

// --- licenses (0103, ADR-0112) -------------------------------------------------------------

test('licenses are read at the facility asked, or organisation-wide, and one by its id', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get('/licenses', `facility_id=${BRANCH}`), deps(db))),
    { status: 'ok', licenses: [LICENSE_ROW] });
  assert.equal((await json(await maintenance(get(`/licenses/${LICENSE}`), deps(db))))['license']['title'], 'Trade license');
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [['maintenanceLicenses', BRANCH], ['getMaintenanceLicense', LICENSE]]);
});

test('the license is the path, and a set carries on only what a license is', async () => {
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/licenses/${LICENSE}`, { ...LICENSE_SET, maintenance_license_id: JOB, status: 'retired',
    renewal_job_id: JOB, set_by: TECH }), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, maintenanceLicenseId: LICENSE, facilityId: BRANCH, licenseKind: 'trade', title: 'Trade license',
    licenseNumber: 'TL-77', issuer: 'Municipality', issuedOn: null, expiresOn: '2027-06-30', renewLeadDays: 30,
    expectedDecisionId: null, reason: null,
  });
});

test('a license set states its number, issuer, issue day, stamp and reason; its days are in their shapes', async () => {
  const bad: Array<[string, unknown]> = [
    ['facility_id', null], ['license_number', undefined], ['license_number', 77], ['issuer', undefined],
    ['issued_on', undefined], ['issued_on', '2026-02-30'], ['expires_on', null], ['expires_on', '2027-06-30T00:00:00Z'],
    ['renew_lead_days', '30'], ['renew_lead_days', 1.5], ['expected_decision_id', undefined], ['reason', undefined],
  ];
  for (const [field, value] of bad) {
    const body: Record<string, unknown> = { ...LICENSE_SET, [field]: value };
    if (value === undefined) delete body[field];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/licenses/${LICENSE}`, body), deps(db));
    assert.equal(response.status, 400, `${field} ${String(value)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/licenses/${LICENSE}`, { ...LICENSE_SET, license_number: null, issuer: null, issued_on: '2026-07-01' }), deps(db));
  const sent = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual([sent['licenseNumber'], sent['issuer'], sent['issuedOn']], [null, null, '2026-07-01'], 'null says not known');
});

test('a license retry and a stale stamp are answered as such', async () => {
  for (const [refusal, http, status] of [
    [new Refusal('23505', 'decision is already recorded', 'maintenance_license_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this license has changed since it was read: read it again', 'maintenance_license_stale', null, null), 409, 'stale'],
  ] as const) {
    for (const [, path, body] of LICENSE_WRITES) {
      const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, refusal)));
      assert.equal(response.status, http, path);
      assert.equal((await json(response))['status'], status, path);
    }
  }
});

// --- a license's scanned copy (0105, owner answer Q4) ---------------------------------------

test('a license\'s copies are listed without bytes, and one is read whole as base64 under its own license', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get(`/licenses/${LICENSE}/copies`), deps(db))), { status: 'ok', copies: [COPY_ROW] });
  const one = await json(await maintenance(get(`/licenses/${LICENSE}/copies/${COPY}`), deps(db)));
  assert.equal(atob(one['copy']['content_base64']), '%PDF-1.7 scan');
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [['maintenanceLicenseCopies', LICENSE], ['maintenanceLicenseCopyContent', COPY]]);
  assert.equal((await maintenance(get(`/licenses/${LICENSE}/copies/${OTHER_COPY}`), deps(fakeDb(SUPERVISOR)))).status, 404,
    'CONTROL: a copy of another license is not read under this one');
});

test('a copy carries on only its id, the stamp read, its type and its bytes; the license is the path', async () => {
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/licenses/${LICENSE}/copies`, { ...COPY_ADD, maintenance_license_id: JOB, seq: 3, sha256: 'x' }), deps(db));
  const sent = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(), ['content', 'contentType', 'copyId', 'expectedDecisionId', 'maintenanceLicenseId']);
  assert.equal(sent['maintenanceLicenseId'], LICENSE);
  assert.equal(new TextDecoder().decode(sent['content'] as Uint8Array), '%PDF-1.7 scan');
});

test('a copy states its stamp, and its bytes are base64 of 1 byte to 2 MiB', async () => {
  const big = btoa('A'.repeat(2_097_153));
  const bad: Array<[string, unknown]> = [
    ['copy_id', undefined], ['expected_decision_id', null], ['expected_decision_id', undefined], ['content_type', undefined],
    ['content_base64', ''], ['content_base64', 'not base64!'], ['content_base64', 12], ['content_base64', big],
  ];
  for (const [field, value] of bad) {
    const body: Record<string, unknown> = { ...COPY_ADD, [field]: value };
    if (value === undefined) delete body[field];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/licenses/${LICENSE}/copies`, body), deps(db));
    assert.equal(response.status, 400, `${field}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(SUPERVISOR);
  const response = await maintenance(post(`/licenses/${LICENSE}/copies`, { ...COPY_ADD, content_base64: btoa('A'.repeat(2_097_152)) }), deps(db));
  assert.equal(response.status, 200, 'exactly 2 MiB passes');
});

test('a copy retry, a stale stamp and a fourth copy are answered as such', async () => {
  for (const [refusal, http, status] of [
    [new Refusal('23505', 'copy is already recorded', 'maintenance_license_copy_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this license has changed since it was read: read it again', 'maintenance_license_stale', null, null), 409, 'stale'],
  ] as const) {
    const response = await maintenance(post(`/licenses/${LICENSE}/copies`, COPY_ADD), deps(fakeDb(SUPERVISOR, refusal)));
    assert.equal(response.status, http);
    assert.equal((await json(response))['status'], status);
  }
  const four = new Refusal('23514', 'this license already has three copies', 'maintenance_license_copy_at_most_three', null, null);
  const response = await maintenance(post(`/licenses/${LICENSE}/copies`, COPY_ADD), deps(fakeDb(SUPERVISOR, four)));
  assert.equal(response.status, 422);
  assert.equal((await json(response))['constraint'], 'maintenance_license_copy_at_most_three');
});

// --- vehicles and equipment (0104, ADR-0113) -------------------------------------------------

test('assets are read at the facility asked, or organisation-wide, and one by its id', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get('/assets', `facility_id=${BRANCH}`), deps(db))),
    { status: 'ok', assets: [ASSET_ROW] });
  assert.equal((await json(await maintenance(get(`/assets/${ASSET}`), deps(db))))['asset']['code'], 'VAN-01');
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [['maintenanceAssets', BRANCH], ['getMaintenanceAsset', ASSET]]);
  assert.equal((await maintenance(get(`/assets/${ASSET}/jobs`), deps(fakeDb(SUPERVISOR)))).status, 404);
});

test('the asset is the path, and a set carries on only what an asset is', async () => {
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/assets/${ASSET}`, { ...ASSET_SET, maintenance_asset_id: JOB, status: 'retired', open_jobs: 3 }), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], {
    decisionId: D1, maintenanceAssetId: ASSET, facilityId: BRANCH, assetKind: 'vehicle', code: 'VAN-01', name: 'Delivery van one',
    plateNumber: 'ABC 1234', makeModel: null, serialNumber: null, inServiceOn: null, driverId: DRIVER,
    expectedDecisionId: null, reason: null,
  });
  const none = fakeDb(SUPERVISOR);
  await maintenance(post(`/assets/${ASSET}`, { ...ASSET_SET, driver_id: null }), deps(none));
  assert.equal((none.calls[0]!.args[0] as Record<string, unknown>)['driverId'], null, 'null says no driver');
});

test('the drivers a vehicle may be given to are read where asked, or organisation-wide (0302)', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get('/asset-drivers', `facility_id=${BRANCH}`), deps(db))), { status: 'ok', drivers: [] });
  await maintenance(get('/asset-drivers'), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.actor, c.args[0]]),
    [['maintenanceAssetDrivers', SUPERVISOR, BRANCH], ['maintenanceAssetDrivers', SUPERVISOR, null]]);
});

test('an asset set states its plate, make, serial, day in service, stamp and reason; each in its shape', async () => {
  const bad: Array<[string, unknown]> = [
    ['facility_id', null], ['plate_number', undefined], ['plate_number', 1234], ['make_model', undefined],
    ['serial_number', undefined], ['in_service_on', undefined], ['in_service_on', '2026-02-30'], ['code', null],
    ['asset_kind', undefined], ['expected_decision_id', undefined], ['reason', undefined],
    ['driver_id', undefined], ['driver_id', ''], ['driver_id', 'E8001'],
  ];
  for (const [field, value] of bad) {
    const body: Record<string, unknown> = { ...ASSET_SET, [field]: value };
    if (value === undefined) delete body[field];
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/assets/${ASSET}`, body), deps(db));
    assert.equal(response.status, 400, `${field} ${String(value)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('CONTROL: a report names its asset only where one is stated; absent or null, it is about none', async () => {
  for (const [body, method] of [
    [{ ...REPORT, maintenance_asset_id: ASSET }, 'reportMaintenanceJobAboutAsset'],
    [{ ...REPORT, maintenance_asset_id: null }, 'reportMaintenanceJob'],
    [REPORT, 'reportMaintenanceJob'],
  ] as const) {
    const db = fakeDb(SUPERVISOR);
    assert.equal((await maintenance(post('/jobs', body), deps(db))).status, 200);
    assert.equal(db.calls[0]!.method, method);
    const sent = db.calls[0]!.args[0] as Record<string, unknown>;
    assert.equal(sent['facilityId'], BRANCH, 'the facility is stated either way');
    assert.equal(sent['maintenanceAssetId'], method === 'reportMaintenanceJob' ? undefined : ASSET);
  }
  const db = fakeDb(SUPERVISOR);
  const response = await maintenance(post('/jobs', { ...REPORT, maintenance_asset_id: 'VAN-01' }), deps(db));
  assert.equal(response.status, 400);
  assert.equal((await json(response))['field'], 'maintenance_asset_id');
  assert.deepEqual(db.calls, []);
});

test('an asset retry and a stale stamp are answered as such', async () => {
  for (const [refusal, http, status] of [
    [new Refusal('23505', 'decision is already recorded', 'maintenance_asset_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this asset has changed since it was read: read it again', 'maintenance_asset_stale', null, null), 409, 'stale'],
  ] as const) {
    for (const [, path, body] of ASSET_WRITES.slice(0, 2)) {
      const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, refusal)));
      assert.equal(response.status, http, path);
      assert.equal((await json(response))['status'], status, path);
    }
  }
});

// --- spare parts (0106, owner answers Q5 and Q6) -------------------------------------------

test('a job\'s parts are read under the job', async () => {
  const db = fakeDb(TECH);
  assert.deepEqual(await json(await maintenance(get(`/jobs/${JOB}/parts`), deps(db))), { status: 'ok', parts: [PART_ROW] });
  assert.deepEqual(db.calls.map((c) => [c.method, c.actor, c.args[0]]), [['maintenanceJobParts', TECH, JOB]]);
  assert.equal((await maintenance(get('/jobs/mine/parts'), deps(fakeDb(TECH)))).status, 404);
});

test('CONTROL: a part carries on only its pack and quantity; the job is the path and names the facility', async () => {
  const db = fakeDb(MANAGER);
  const response = await maintenance(post(`/jobs/${JOB}/parts`, {
    ...PARTS, facility_id: BRANCH, maintenance_job_id: SUPERVISOR, kind: 'adjustment',
    lines: [{ item_unit_id: PACK, quantity: '2.5', direction: 'in', lot_id: D1, factor: '1000' }],
  }), deps(db));
  assert.equal(response.status, 200);
  const sent = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(), ['decisionId', 'lines', 'maintenanceJobId', 'overrideReason']);
  assert.equal(sent['maintenanceJobId'], JOB);
  assert.deepEqual(sent['lines'], [{ item_unit_id: PACK, quantity: '2.5' }], 'no direction, lot or factor goes on');
  assert.equal(sent['overrideReason'], null);
});

test('a part\'s quantity is decimal text, and its lines are stated', async () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ['lines', { ...PARTS, lines: [] }],
    ['lines', { decision_id: D1 }],
    ['lines[0].quantity', { ...PARTS, lines: [{ item_unit_id: PACK, quantity: 2.5 }] }],
    ['lines[0].item_unit_id', { ...PARTS, lines: [{ item_unit_id: 'SEAL-01', quantity: '1' }] }],
    ['decision_id', { ...PARTS, decision_id: undefined }],
  ];
  for (const [field, body] of bad) {
    const db = fakeDb(MANAGER);
    const response = await maintenance(post(`/jobs/${JOB}/parts`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

test('a part\'s retry is answered on the stock log, and an issue to a finished job by name', async () => {
  for (const [refusal, http, status] of [
    [new Refusal('23505', 'decision is already recorded', 'stock_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this job is closed: it takes no more parts', 'maintenance_job_part_job_is_open', null, null), 422, 'refused'],
  ] as const) {
    const response = await maintenance(post(`/jobs/${JOB}/parts`, PARTS), deps(fakeDb(MANAGER, refusal)));
    assert.equal(response.status, http);
    assert.equal((await json(response))['status'], status);
  }
});

test('CONTROL: parts are read with the stock document limit, so 500 lines reach the database', async () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    item_unit_id: `01936f00-0000-7000-8000-${String(i).padStart(12, '0')}`, quantity: '1',
  }));
  const db = fakeDb(MANAGER);
  const response = await maintenance(post(`/jobs/${JOB}/parts`, { ...PARTS, lines: many }), deps(db));
  assert.equal(response.status, 200);
  assert.equal((db.calls[0]!.args[0] as { lines: unknown[] }).lines.length, 500);
});

// --- contractor bills (0107, owner answers Q2 and Q7) ----------------------------------------

test('a job\'s bills, a bill\'s copy and the contractors are read as asked', async () => {
  const db = fakeDb(SUPERVISOR);
  assert.deepEqual(await json(await maintenance(get(`/jobs/${JOB}/bills`), deps(db))), { status: 'ok', bills: [BILL_ROW] });
  const copy = await json(await maintenance(get(`/bills/${BILL}/copy`), deps(db)));
  assert.equal(atob(copy['copy']['content_base64']), '%PDF-1.7 scan');
  await maintenance(get('/contractors'), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]),
    [['maintenanceJobBills', JOB], ['maintenanceBillCopy', BILL], ['maintenanceContractors', undefined]]);
});

test('CONTROL: a bill carries on only its own fields; the job is the path, and a copy is both or neither', async () => {
  const db = fakeDb(SUPERVISOR);
  await maintenance(post(`/jobs/${JOB}/bills`, { ...BILL_ADD, maintenance_job_id: SUPERVISOR, facility_id: BRANCH, voided: true }), deps(db));
  const sent = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(),
    ['amountMinor', 'billId', 'billNumber', 'billedOn', 'copyContent', 'copyType', 'maintenanceJobId', 'supplierId', 'workDone']);
  assert.equal(sent['maintenanceJobId'], JOB);
  assert.equal(sent['copyContent'], null);
  const with_ = fakeDb(SUPERVISOR);
  await maintenance(post(`/jobs/${JOB}/bills`, { ...BILL_ADD, copy_type: 'application/pdf', copy_base64: btoa('%PDF-1.7 bill') }), deps(with_));
  assert.equal(new TextDecoder().decode((with_.calls[0]!.args[0] as { copyContent: Uint8Array }).copyContent), '%PDF-1.7 bill');
});

test('a bill\'s amount is whole halalas in a JSON integer, its day calendar text, and its copy stated', async () => {
  const bad: Array<[string, unknown]> = [
    ['amount_minor', '575.00'], ['amount_minor', 575.5], ['amount_minor', 0], ['amount_minor', undefined],
    ['billed_on', '16/12/2026'], ['billed_on', undefined], ['supplier_id', 'SUP-LOCAL'], ['bill_number', undefined],
    ['copy_type', undefined], ['copy_base64', undefined], ['copy_base64', 'not base64!'], ['bill_id', undefined],
  ];
  for (const [field, value] of bad) {
    const body: Record<string, unknown> = { ...BILL_ADD, [field]: value };
    if (value === undefined) delete body[field];
    if (field === 'copy_base64' && value !== undefined) body['copy_type'] = 'application/pdf';
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(post(`/jobs/${JOB}/bills`, body), deps(db));
    assert.equal(response.status, 400, `${field}=${String(value)}`);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
  const db = fakeDb(SUPERVISOR);
  const response = await maintenance(post(`/bills/${BILL}/void`, {}), deps(db));
  assert.equal((await json(response))['field'], 'reason', 'a void states why');
});

test('a bill\'s retry, a repeated number and a void\'s retry are answered as such', async () => {
  for (const [path, body, refusal, http, status] of [
    [`/jobs/${JOB}/bills`, BILL_ADD, new Refusal('23505', 'bill is already recorded', 'maintenance_contractor_bill_pkey', null, null), 409, 'already_recorded'],
    [`/jobs/${JOB}/bills`, BILL_ADD, new Refusal('23505', 'this contractor\'s bill INV-77 is already recorded', 'maintenance_bill_number_once', null, null), 409, 'conflict'],
    [`/bills/${BILL}/void`, { reason: 'Twice.' }, new Refusal('23505', 'bill is already voided', 'maintenance_contractor_bill_void_pkey', null, null), 409, 'already_recorded'],
  ] as const) {
    const response = await maintenance(post(path, body), deps(fakeDb(SUPERVISOR, refusal)));
    assert.equal(response.status, http, refusal.constraint!);
    assert.equal((await json(response))['status'], status, refusal.constraint!);
  }
});

// --- what maintenance cost (0109, ADR-0117) ----------------------------------------------------

test('what maintenance cost is read for a stated period, at a facility or organisation-wide, as the token\'s person', async () => {
  const db = fakeDb(SUPERVISOR);
  const body = await json(await maintenance(
    get('/costs', `from=2026-12-01&to=2027-01-01&facility_id=${BRANCH}&actor_id=${CONTRACTOR}`), deps(db)));
  assert.deepEqual(body, { status: 'ok', costs: [COST_ROW] });
  await maintenance(get('/costs', 'from=2026-12-01&to=2027-01-01'), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.actor, c.args[0]]), [
    ['maintenanceCosts', SUPERVISOR, { facilityId: BRANCH, from: '2026-12-01', to: '2027-01-01' }],
    ['maintenanceCosts', SUPERVISOR, { facilityId: null, from: '2026-12-01', to: '2027-01-01' }],
  ]);
});

test('CONTROL: a period is never defaulted, and a day off the calendar is a 400 naming it', async () => {
  const bad: Array<[string, string]> = [
    ['', 'from'], ['from=2026-12-01', 'to'], ['to=2027-01-01', 'from'], ['from=2026-02-30&to=2026-03-01', 'from'],
    ['from=2026-12-01&to=2027-01-01T00:00:00Z', 'to'], ['from=2026-12-01&to=2027-01-01&facility_id=BR-001', 'facility_id'],
  ];
  for (const [query, field] of bad) {
    const db = fakeDb(SUPERVISOR);
    const response = await maintenance(get('/costs', query), deps(db));
    assert.equal(response.status, 400, query);
    assert.equal((await json(response))['field'], field, query);
    assert.equal(db.calls.length, 0, query);
  }
  assert.equal((await maintenance(get('/costs/x', 'from=2026-12-01&to=2027-01-01'), deps(fakeDb(SUPERVISOR)))).status, 404);
});

test('a period the database refuses, and a right not held, are answers', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('22023', 'a period is 1 to 366 days, from its first day up to the day after its last',
      'maintenance_costs_period', null, null), 422, 'invalid'],
    [new Refusal('23001', 'not permitted', null, null, null), 403, 'forbidden'],
  ];
  for (const [refusal, http, status] of cases) {
    const response = await maintenance(get('/costs', 'from=2026-12-01&to=2028-01-01'), deps(fakeDb(SUPERVISOR, refusal)));
    assert.equal(response.status, http, String(refusal.constraint));
    assert.equal((await json(response))['status'], status, String(refusal.constraint));
  }
});

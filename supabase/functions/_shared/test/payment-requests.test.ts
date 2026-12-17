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
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import { paymentRequests } from '../payment-requests.ts';
import { Refusal } from '../refusal.ts';
import type { SupplierInvoicesDb } from '../supplier-invoices-db.ts';
import type { PaymentRequestRow, PaymentRequestsDb } from '../payment-requests-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import { notUsed } from './not-used.ts';
import { messagesNotUsed } from './messages-not-used.ts';
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', { branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true });

const TOKEN = 'ef'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const SUPPLIER = '01936f00-0000-7000-8000-000000005102';
const CFO = '01936f00-0000-7000-8000-000000000950';
const INVOICE = '01936f00-0000-7000-8000-0000000f5191';
const REQUEST = '01936f00-0000-7000-8000-0000000f5161';
const D1 = '01936f00-0000-7000-8000-0000000f5101';
const D2 = '01936f00-0000-7000-8000-0000000f5102';
const CHANGE = '01936f00-0000-7000-8000-0000000f5251';
const STATEMENT = '01936f00-0000-7000-8000-0000000f5481';
const RECURRING = '01936f00-0000-7000-8000-0000000f5591';
const CATEGORY = '01936f00-0000-7000-8000-0000000f5621';
const CENTRE = '01936f00-0000-7000-8000-0000000f5641';
const DEPARTMENT = '01936f00-0000-7000-8000-000000000501';
const BUDGET = '01936f00-0000-7000-8000-0000000f5951';
const BOX = '01936f00-0000-7000-8000-0000000f2051';
const SPEND = '01936f00-0000-7000-8000-0000000f2061';
const TOP_UP = '01936f00-0000-7000-8000-0000000f2071';
const KEEPER = '01936f00-0000-7000-8000-000000000901';
const BRANCH = '01936f00-0000-7000-8000-000000000401';

const ROW: PaymentRequestRow = {
  payment_request_id: REQUEST, seq: '42', supplier_invoice_id: INVOICE, invoice_number: 'INV-001', supplier_id: SUPPLIER,
  supplier_code: 'SUP-PACK', supplier_name_en: 'Gulf Packaging', supplier_name_ar: 'الخليج للتغليف', currency: 'SAR',
  amount_minor: 460000, pay_by: '2027-02-14', state: 'requested', requested_by: ACCOUNTANT,
  requested_at: '2026-12-16T08:00:00+00:00', paid_on: null, recurring_payment_id: null, recurring_title: null, due_on: null,
  expense_category_id: CATEGORY, expense_category_code: 'RENT', cost_centre_id: CENTRE, cost_centre_code: 'CC-HQ',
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
  decidePurchaseOrder: true, receivePurchaseOrder: true, reversePurchaseReceipt: true, setPurchaseLimit: true,
  clearPurchaseLimit: true, supplierReturnable: true, supplierReturns: true, returnToSupplier: true,
});
const orderingSetupNotUsed = notUsed<OrderingSetupDb>('ordering setup', {
  replenishmentSources: true, replenishmentSourceHistory: true, orderCutoffs: true, orderCutoffHistory: true,
  parLevels: true, parLevelHistory: true, setReplenishmentSource: true, clearReplenishmentSource: true,
  setOrderCutoff: true, clearOrderCutoff: true, setParLevel: true, clearParLevel: true,
});
const branchOrdersNotUsed = notUsed<BranchOrdersDb>('branch orders', {
  branchOrders: true, getBranchOrder: true, branchOrderCatalogue: true, branchOrderQuickFill: true, placeBranchOrder: true, changeBranchOrder: true,
  approveBranchOrder: true, rejectBranchOrder: true, cancelBranchOrder: true, dispatchBranchOrder: true,
  receiveBranchOrder: true, reverseBranchOrderDispatch: true, reverseBranchOrderReceipt: true,
  addDeliveryPhoto: true, deliveryPhotos: true, deliveryPhotoContent: true,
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
  listRoles: true, roleHistory: true, createRole: true, renameRole: true, changeRolePermissions: true, retireRole: true,
  listPeople: true, grantRole: true, revokeRole: true,
});
const lotsNotUsed = notUsed<LotsDb>('lots', {
  stockLots: true, lotTrace: true, lotRules: true, lotRuleHistory: true, setLotRule: true, clearLotRule: true,
});
const homeNotUsed = notUsed<HomeDb>('home', { homeCards: true, managementFigures: true });
const preferencesNotUsed = notUsed<PreferencesDb>('preferences', { myPreferences: true, saveMyPreference: true });


const cashPurchasesNotUsed = notUsed<CashPurchasesDb>('cash purchases', {
  cashPurchases: true, getCashPurchase: true, stockDay: true, recordCashPurchase: true, reverseCashPurchase: true,
});

const supplierInvoicesNotUsed = notUsed<SupplierInvoicesDb>('supplier invoices', {
  supplierInvoices: true, getSupplierInvoice: true, purchaseOrdersToInvoice: true, purchaseOrderForInvoice: true,
  recordSupplierInvoice: true, decideSupplierInvoice: true,
  supplierInvoiceCopies: true, supplierInvoiceCopyContent: true, addSupplierInvoiceCopy: true,
});

/** A payment requests database that records every call, signed in as `person`. */
function fakeDb(person: string | null, override: Partial<PaymentRequestsDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof PaymentRequestsDb) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(actor, ...args);
    if (method === 'paymentRequests') return [ROW];
    if (method === 'getPaymentRequest') return { ...ROW, history: [] };
    if (method === 'supplierInvoicesToPay') return [];
    if (method === 'paymentChanges') return [];
    if (method === 'getPaymentChange') return { payment_change_id: CHANGE, history: [] };
    if (method === 'supplierStatements') return [];
    if (method === 'getSupplierStatement') return { supplier_statement_id: STATEMENT, lines: [] };
    if (method === 'paymentProofs') return [];
    if (method === 'importCostCentres') return { added: 1, renamed: 0, unchanged: 0 };
    if (method === 'recordPaymentPart') return { paid_minor: 400, left_minor: 600, state: 'approved' };
    if (method === 'paymentRequestParts') return [];
    if (method === 'paymentsOverview') return { today: '2026-12-17', overdue_count: 0 };
    if (method === 'paymentsApprovalsWaiting') return { changes_waiting: 0, budgets_waiting: 0 };
    if (method === 'paymentsBreakdown' || method === 'expenseAlerts' || method === 'paymentReminders') return [];
    if (method === 'markPaymentRemindersRead') return 1;
    if (method === 'secondApprovalLimit') return null;
    if (method === 'paymentSecondApprovals' || method === 'purchaseBudgets') return [];
    if (method === 'costCentreImports') return [];
    if (method === 'pettyCashBoxes' || method === 'pettyCashTopUps' || method === 'pettyCashReceipts' || method === 'pettyCashKeepers'
        || method === 'pettyCashSpendLists') return [];
    if (method === 'getPettyCashBox') return { box_id: BOX, spends: [], top_ups: [], history: [] };
    if (method === 'pettyCashReceiptContent') {
      return { content_type: 'image/jpeg', content: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) };
    }
    if (method === 'paymentProofContent') {
      return { copy_id: args[0], payment_request_id: REQUEST, content_type: 'application/pdf', sha256: 'cd'.repeat(32),
               content: new TextEncoder().encode('%PDF-') };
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
    ...changeLogNotUsed,
    ...branchStockNotUsed,
    ...messagesNotUsed,
    ...rolesNotUsed,
    ...capabilitiesNotUsed,
    ...cashPurchasesNotUsed,
    ...supplierInvoicesNotUsed,
    paymentRequests: record('paymentRequests') as PaymentRequestsDb['paymentRequests'],
    getPaymentRequest: record('getPaymentRequest') as PaymentRequestsDb['getPaymentRequest'],
    paymentProofs: record('paymentProofs') as PaymentRequestsDb['paymentProofs'],
    paymentProofContent: record('paymentProofContent') as PaymentRequestsDb['paymentProofContent'],
    addPaymentProof: record('addPaymentProof') as PaymentRequestsDb['addPaymentProof'],
    supplierInvoicesToPay: record('supplierInvoicesToPay') as PaymentRequestsDb['supplierInvoicesToPay'],
    raisePaymentRequest: record('raisePaymentRequest') as PaymentRequestsDb['raisePaymentRequest'],
    decidePaymentRequest: record('decidePaymentRequest') as PaymentRequestsDb['decidePaymentRequest'],
    markPaymentRequestPaid: record('markPaymentRequestPaid') as PaymentRequestsDb['markPaymentRequestPaid'],
    paymentChanges: record('paymentChanges') as PaymentRequestsDb['paymentChanges'],
    getPaymentChange: record('getPaymentChange') as PaymentRequestsDb['getPaymentChange'],
    requestPaymentChange: record('requestPaymentChange') as PaymentRequestsDb['requestPaymentChange'],
    decidePaymentChange: record('decidePaymentChange') as PaymentRequestsDb['decidePaymentChange'],
    supplierStatements: record('supplierStatements') as PaymentRequestsDb['supplierStatements'],
    getSupplierStatement: record('getSupplierStatement') as PaymentRequestsDb['getSupplierStatement'],
    recordSupplierStatement: record('recordSupplierStatement') as PaymentRequestsDb['recordSupplierStatement'],
    recurringPayments: record('recurringPayments') as PaymentRequestsDb['recurringPayments'],
    getRecurringPayment: record('getRecurringPayment') as PaymentRequestsDb['getRecurringPayment'],
    setRecurringPayment: record('setRecurringPayment') as PaymentRequestsDb['setRecurringPayment'],
    retireRecurringPayment: record('retireRecurringPayment') as PaymentRequestsDb['retireRecurringPayment'],
    payablesCalendar: record('payablesCalendar') as PaymentRequestsDb['payablesCalendar'],
    expenseCategories: record('expenseCategories') as PaymentRequestsDb['expenseCategories'],
    setExpenseCategory: record('setExpenseCategory') as PaymentRequestsDb['setExpenseCategory'],
    retireExpenseCategory: record('retireExpenseCategory') as PaymentRequestsDb['retireExpenseCategory'],
    costCentres: record('costCentres') as PaymentRequestsDb['costCentres'],
    costCentreDepartments: record('costCentreDepartments') as PaymentRequestsDb['costCentreDepartments'],
    setCostCentre: record('setCostCentre') as PaymentRequestsDb['setCostCentre'],
    retireCostCentre: record('retireCostCentre') as PaymentRequestsDb['retireCostCentre'],
    budgets: record('budgets') as PaymentRequestsDb['budgets'],
    getBudget: record('getBudget') as PaymentRequestsDb['getBudget'],
    paymentRequestBudget: record('paymentRequestBudget') as PaymentRequestsDb['paymentRequestBudget'],
    paymentRequestSplit: record('paymentRequestSplit') as PaymentRequestsDb['paymentRequestSplit'],
    setPaymentSplit: record('setPaymentSplit') as PaymentRequestsDb['setPaymentSplit'],
    importCostCentres: record('importCostCentres') as PaymentRequestsDb['importCostCentres'],
    recordPaymentPart: record('recordPaymentPart') as PaymentRequestsDb['recordPaymentPart'],
    voidPaymentPart: record('voidPaymentPart') as PaymentRequestsDb['voidPaymentPart'],
    paymentRequestParts: record('paymentRequestParts') as PaymentRequestsDb['paymentRequestParts'],
    paymentsOverview: record('paymentsOverview') as PaymentRequestsDb['paymentsOverview'],
    paymentsApprovalsWaiting: record('paymentsApprovalsWaiting') as PaymentRequestsDb['paymentsApprovalsWaiting'],
    paymentsBreakdown: record('paymentsBreakdown') as PaymentRequestsDb['paymentsBreakdown'],
    expenseAlerts: record('expenseAlerts') as PaymentRequestsDb['expenseAlerts'],
    paymentReminders: record('paymentReminders') as PaymentRequestsDb['paymentReminders'],
    markPaymentRemindersRead: record('markPaymentRemindersRead') as PaymentRequestsDb['markPaymentRemindersRead'],
    secondApprovalLimit: record('secondApprovalLimit') as PaymentRequestsDb['secondApprovalLimit'],
    setSecondApprovalLimit: record('setSecondApprovalLimit') as PaymentRequestsDb['setSecondApprovalLimit'],
    paymentSecondApprovals: record('paymentSecondApprovals') as PaymentRequestsDb['paymentSecondApprovals'],
    decideSecondApproval: record('decideSecondApproval') as PaymentRequestsDb['decideSecondApproval'],
    purchaseBudgets: record('purchaseBudgets') as PaymentRequestsDb['purchaseBudgets'],
    setPurchaseBudget: record('setPurchaseBudget') as PaymentRequestsDb['setPurchaseBudget'],
    costCentreImports: record('costCentreImports') as PaymentRequestsDb['costCentreImports'],
    proposeBudget: record('proposeBudget') as PaymentRequestsDb['proposeBudget'],
    decideBudget: record('decideBudget') as PaymentRequestsDb['decideBudget'],
    pettyCashBoxes: record('pettyCashBoxes') as PaymentRequestsDb['pettyCashBoxes'],
    getPettyCashBox: record('getPettyCashBox') as PaymentRequestsDb['getPettyCashBox'],
    proposePettyCashBox: record('proposePettyCashBox') as PaymentRequestsDb['proposePettyCashBox'],
    decidePettyCashBox: record('decidePettyCashBox') as PaymentRequestsDb['decidePettyCashBox'],
    recordPettyCashSpend: record('recordPettyCashSpend') as PaymentRequestsDb['recordPettyCashSpend'],
    voidPettyCashSpend: record('voidPettyCashSpend') as PaymentRequestsDb['voidPettyCashSpend'],
    pettyCashReceipts: record('pettyCashReceipts') as PaymentRequestsDb['pettyCashReceipts'],
    pettyCashReceiptContent: record('pettyCashReceiptContent') as PaymentRequestsDb['pettyCashReceiptContent'],
    pettyCashTopUps: record('pettyCashTopUps') as PaymentRequestsDb['pettyCashTopUps'],
    raisePettyCashTopUp: record('raisePettyCashTopUp') as PaymentRequestsDb['raisePettyCashTopUp'],
    decidePettyCashTopUp: record('decidePettyCashTopUp') as PaymentRequestsDb['decidePettyCashTopUp'],
    pettyCashKeepers: record('pettyCashKeepers') as PaymentRequestsDb['pettyCashKeepers'],
    pettyCashSpendLists: record('pettyCashSpendLists') as PaymentRequestsDb['pettyCashSpendLists'],
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const base = 'https://edge.example.test/functions/v1/payment-requests';
const auth = { authorization: `Bearer ${TOKEN}` };

const get = (path: string, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const RAISE = {
  decision_id: D1, payment_request_id: REQUEST, supplier_invoice_id: INVOICE, amount_minor: 460000, pay_by: null,
  reason: 'Due at the end of the month.', expense_category_id: CATEGORY, cost_centre_id: CENTRE,
};
const DECIDE = { decision_id: D2, repeat_checked: true, reason: 'Within the month\'s budget.' };
const PAID = {
  decision_id: D2, paid_on: '2026-12-16', method: 'bank_transfer', reference: 'TRX-1', reason: 'Sent from the bank.',
};

const ADJUST = {
  decision_id: D1, payment_change_id: CHANGE, change_kind: 'invoice_adjustment', supplier_invoice_id: INVOICE,
  adjustment: 'discount', amount_minor: 10000, reason: 'Agreed on the phone.',
};
const TAKE_BACK = {
  decision_id: D1, payment_change_id: CHANGE, change_kind: 'payment_reversal', payment_request_id: REQUEST,
  reason: 'Marked paid by mistake.',
};

const STATEMENT_TYPED = {
  decision_id: D1, supplier_statement_id: STATEMENT, supplier_id: SUPPLIER, statement_date: '2026-12-16',
  period_from: '2026-11-01', period_to: '2026-11-30', closing_balance_minor: 368000,
  lines: [{ number: 'INV-001', amount_minor: 322000, invoice_date: '2026-11-04' }, { number: 'INV-002', amount_minor: 46000 }],
  reason: 'Emailed by the supplier.',
};

const RENT = {
  decision_id: D1, recurring_payment_id: RECURRING, supplier_id: SUPPLIER, title: 'Shop rent', amount_minor: 500000,
  every_months: 1, next_due: '2027-01-01', ends_on: null, expected_decision_id: null, reason: null,
  expense_category_id: CATEGORY, cost_centre_id: CENTRE,
};
const RETIRE = { decision_id: D2, expected_decision_id: D1, reason: 'The lease ended.' };
const CATEGORY_SET = {
  decision_id: D1, expense_category_id: CATEGORY, code: 'RENT', name_en: 'Rent', name_ar: 'إيجار',
  expected_decision_id: null, reason: null,
};
const CENTRE_SET = {
  decision_id: D1, cost_centre_id: CENTRE, cost_centre_facility_id: WAREHOUSE, department_id: null, code: 'CC-WH',
  name_en: 'Warehouse', name_ar: 'المستودع', expected_decision_id: null, reason: null,
};

const PROOF_ID = '01936f00-0000-7000-8000-0000000f5731';
const PROOF = { copy_id: PROOF_ID, expected_decision_id: D2, content_type: 'application/pdf', content_base64: btoa('%PDF-1.7 slip') };
const BUDGET_SET = {
  decision_id: D1, budget_id: BUDGET, month: '2027-01-01', expense_category_id: CATEGORY, cost_centre_id: CENTRE,
  amount_minor: 1500000, expected_decision_id: null, reason: null,
};
const BUDGET_DECIDE = { decision_id: D2, expected_decision_id: D1, reason: null };
const BOX_SET = {
  decision_id: D1, box_id: BOX, box_facility_id: BRANCH, code: 'PC-BR1', name: 'Branch 1 till box', keeper_id: KEEPER,
  float_minor: 50000, cap_minor: 5000, expected_decision_id: null, reason: null,
};
const BOX_DECIDE = { decision_id: D2, expected_decision_id: D1, reason: null };
const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10));
const SPEND_SET = {
  spend_id: SPEND, box_id: BOX, amount_minor: 1500, spent_on: '2026-12-17', expense_category_id: CATEGORY,
  cost_centre_id: CENTRE, description: 'Cleaning cloths', photos: [{ content_type: 'image/jpeg', content_base64: JPEG }],
};
const TOP_UP_SET = { decision_id: D1, top_up_id: TOP_UP, box_id: BOX };
const TOP_UP_DECIDE = { decision_id: D2, reason: null };
const HANDED_OVER = { decision_id: D2, handed_on: '2026-12-17', way: 'cash', reference: null, reason: null };

const CENTRE_TWO = '01936f00-0000-7000-8000-000000000601';
const SPLIT = {
  decision_id: D1, shares: [{ cost_centre_id: CENTRE, amount_minor: 600 }, { cost_centre_id: CENTRE_TWO, amount_minor: 400 }],
  expected_decision_id: null, reason: null,
};

const IMPORT_ID = '01936f00-0000-7000-8000-0000000f3048';
const CENTRE_FILE = {
  import_id: IMPORT_ID, file_name: 'centres.csv', reason: null,
  rows: [{ line: 2, code: 'CC-HQ', name_en: 'Head office', name_ar: 'المكتب الرئيسي', facility_code: null, department_code: null },
         { line: 3, code: 'CC-BOH-01', name_en: 'Kitchen', name_ar: 'المطبخ', facility_code: 'BR-001', department_code: 'BOH' }],
};

const PART_ID = '01936f00-0000-7000-8000-0000000f3058';
const PART = { part_id: PART_ID, amount_minor: 400, paid_on: '2026-12-17', method: 'cash', reference: null, reason: null };
const PART_VOID = { reason: 'Typed twice.' };

const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ['raisePaymentRequest', '', RAISE],
  ['markPaymentRemindersRead', '/reminders/read', { items: [{ subject_id: REQUEST, stage: 'd7' }] }],
  ['setSecondApprovalLimit', '/second-approval-limit', { decision_id: D1, limit_minor: 500000, expected_decision_id: null, reason: null }],
  ['decideSecondApproval', `/${REQUEST}/second-approval/give`, { decision_id: D1, reason: null }],
  ['setPurchaseBudget', '/purchase-budgets', { decision_id: D1, month: '2027-01-01', area: 'warehouse', amount_minor: 0,
                                               expected_decision_id: null, reason: null }],
  ['decideSecondApproval', `/${REQUEST}/second-approval/refuse`, { decision_id: D1, reason: 'Too much.' }],
  ['recordPaymentPart', `/${REQUEST}/parts`, PART],
  ['voidPaymentPart', `/${REQUEST}/parts/${PART_ID}/void`, PART_VOID],
  ['importCostCentres', '/cost-centres/import', CENTRE_FILE],
  ['setPaymentSplit', `/${REQUEST}/split`, SPLIT],
  ['addPaymentProof', `/${REQUEST}/proofs`, PROOF],
  ['decidePaymentRequest', `/${REQUEST}/approve`, DECIDE],
  ['decidePaymentRequest', `/${REQUEST}/reject`, DECIDE],
  ['decidePaymentRequest', `/${REQUEST}/cancel`, DECIDE],
  ['markPaymentRequestPaid', `/${REQUEST}/paid`, PAID],
  ['requestPaymentChange', '/changes', ADJUST],
  ['requestPaymentChange', '/changes', TAKE_BACK],
  ['decidePaymentChange', `/changes/${CHANGE}/approve`, DECIDE],
  ['decidePaymentChange', `/changes/${CHANGE}/reject`, DECIDE],
  ['decidePaymentChange', `/changes/${CHANGE}/cancel`, DECIDE],
  ['recordSupplierStatement', '/statements', STATEMENT_TYPED],
  ['setRecurringPayment', '/recurring', RENT],
  ['retireRecurringPayment', `/recurring/${RECURRING}/retire`, RETIRE],
  ['setExpenseCategory', '/categories', CATEGORY_SET],
  ['retireExpenseCategory', `/categories/${CATEGORY}/retire`, RETIRE],
  ['setCostCentre', '/cost-centres', CENTRE_SET],
  ['retireCostCentre', `/cost-centres/${CENTRE}/retire`, RETIRE],
  ['proposeBudget', '/budgets', BUDGET_SET],
  ['decideBudget', `/budgets/${BUDGET}/approve`, BUDGET_DECIDE],
  ['decideBudget', `/budgets/${BUDGET}/reject`, { ...BUDGET_DECIDE, reason: 'Too high for January.' }],
  ['decideBudget', `/budgets/${BUDGET}/withdraw`, BUDGET_DECIDE],
  ['proposePettyCashBox', '/petty-cash/boxes', BOX_SET],
  ['decidePettyCashBox', `/petty-cash/boxes/${BOX}/approve`, BOX_DECIDE],
  ['decidePettyCashBox', `/petty-cash/boxes/${BOX}/reject`, { ...BOX_DECIDE, reason: 'Float too high.' }],
  ['decidePettyCashBox', `/petty-cash/boxes/${BOX}/withdraw`, BOX_DECIDE],
  ['decidePettyCashBox', `/petty-cash/boxes/${BOX}/retire`, { ...BOX_DECIDE, reason: 'Branch closed.' }],
  ['recordPettyCashSpend', '/petty-cash/spends', SPEND_SET],
  ['voidPettyCashSpend', `/petty-cash/spends/${SPEND}/void`, { reason: 'Typed twice.' }],
  ['raisePettyCashTopUp', '/petty-cash/top-ups', TOP_UP_SET],
  ['decidePettyCashTopUp', `/petty-cash/top-ups/${TOP_UP}/approve`, TOP_UP_DECIDE],
  ['decidePettyCashTopUp', `/petty-cash/top-ups/${TOP_UP}/reject`, TOP_UP_DECIDE],
  ['decidePettyCashTopUp', `/petty-cash/top-ups/${TOP_UP}/cancel`, TOP_UP_DECIDE],
  ['decidePettyCashTopUp', `/petty-cash/top-ups/${TOP_UP}/handed-over`, HANDED_OVER],
];

const without = (body: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== field));

// --- the actor ---------------------------------------------------------------

test('CONTROL: every payment requests write acts as the signed-in person, whatever the request names', async () => {
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ACCOUNTANT);
    const forged = { ...body, actor_id: CFO, p_actor_id: CFO, actor: CFO, person_id: CFO, requested_by: CFO };
    const response = await paymentRequests(post(path, forged, { ...auth, 'x-actor-id': CFO }), deps(db));
    assert.equal(response.status, 200, `${method} ${path}`);
    assert.equal(db.calls.length, 1, method);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, ACCOUNTANT, `${method} acted as the token's person`);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(CFO), `${method} passed no forged id`);
  }
});

test('every payment requests read asks as the signed-in person, and never at a facility (ADR-0060 F4)', async () => {
  const reads = [['paymentRequests', '?'], ['supplierInvoicesToPay', '/invoices?'], ['getPaymentRequest', `/${REQUEST}?`],
                 ['paymentChanges', '/changes?'], ['getPaymentChange', `/changes/${CHANGE}?`],
                 ['supplierStatements', '/statements?'], ['getSupplierStatement', `/statements/${STATEMENT}?`],
                 ['recurringPayments', '/recurring?'], ['getRecurringPayment', `/recurring/${RECURRING}?`],
                 ['payablesCalendar', '/calendar?from=2026-12-01&to=2027-01-01'],
                 ['expenseCategories', '/categories?'], ['costCentres', '/cost-centres?'],
                 ['costCentreDepartments', '/cost-centres/departments?'], ['costCentreImports', '/cost-centres/imports?'],
                 ['paymentProofs', `/${REQUEST}/proofs?`], ['paymentProofContent', `/${REQUEST}/proofs/${PROOF_ID}?`],
                 ['budgets', '/budgets?month=2027-01-01'], ['getBudget', `/budgets/${BUDGET}?`],
                 ['paymentRequestBudget', `/${REQUEST}/budget?`], ['paymentRequestSplit', `/${REQUEST}/split?`],
                 ['paymentRequestParts', `/${REQUEST}/parts?`],
                 ['paymentsOverview', '/dashboard?'], ['paymentsApprovalsWaiting', '/dashboard/waiting?'], ['expenseAlerts', '/alerts?'], ['paymentReminders', '/reminders?'],
                 ['secondApprovalLimit', '/second-approval-limit?'], ['paymentSecondApprovals', '/second-approvals?'],
                 ['paymentSecondApprovals', `/${REQUEST}/second-approval?`], ['purchaseBudgets', '/purchase-budgets?month=2027-01-01'],
                 ['paymentsBreakdown', '/report?from=2026-12-01&to=2027-01-01&by=supplier'],
                 ['pettyCashBoxes', '/petty-cash/boxes?'], ['getPettyCashBox', `/petty-cash/boxes/${BOX}?from=2026-12-01`],
                 ['pettyCashTopUps', '/petty-cash/top-ups?'], ['pettyCashSpendLists', `/petty-cash/boxes/${BOX}/spend-lists?`], ['pettyCashReceipts', `/petty-cash/spends/${SPEND}/photos?`],
                 ['pettyCashReceiptContent', `/petty-cash/spends/${SPEND}/photos/1?`]] as const;
  for (const [method, path] of reads) {
    const db = fakeDb(CFO);
    const response = await paymentRequests(get(`${path}&facility_id=${WAREHOUSE}&actor_id=${ADMIN}`), deps(db));
    assert.equal(response.status, 200, path);
    assert.equal(db.calls[0]!.method, method);
    assert.equal(db.calls[0]!.actor, CFO, path);
    assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(`${ADMIN}|${WAREHOUSE}`), `${path} passed no actor or facility`);
  }
});

test('without a session nothing reaches a payment requests route', async () => {
  for (const request of [get('', {}), get('/invoices', {}), get(`/${REQUEST}`, {}), get('/changes', {}), get('/statements', {}),
                         ...WRITES.map(([, path, body]) => post(path, body, {}))]) {
    const db = fakeDb(null);
    const response = await paymentRequests(request, deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(db.calls, []);
  }
});

// --- each route ------------------------------------------------------------------

test('a payments report states its period and names its grouping, never defaulted (ADR-0306)', async () => {
  const db = fakeDb(CFO);
  const response = await paymentRequests(get('/report?from=2026-12-01&to=2027-01-01&by=cost_centre'), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', rows: [] });
  assert.deepEqual(db.calls[0]!.args, ['2026-12-01', '2027-01-01', 'cost_centre']);
  for (const path of ['/report?from=2026-12-01&to=2027-01-01', '/report?from=2026-12-01&to=2027-01-01&by=payee',
                      '/report?to=2027-01-01&by=supplier', '/report?from=2026-02-30&to=2027-01-01&by=supplier',
                      '/dashboard/x', '/alerts/x']) {
    const none = fakeDb(CFO);
    const refused = await paymentRequests(get(path), deps(none));
    assert.ok(refused.status === 400 || refused.status === 404, `${path}: ${refused.status}`);
    assert.deepEqual(none.calls, [], path);
  }
  const posted = fakeDb(CFO);
  assert.equal((await paymentRequests(post('/alerts', {}), deps(posted))).status, 404, 'the alerts are only read');
  assert.deepEqual(posted.calls, []);
});

test('reminders are marked read by subject and stage alone, 1 to 400, never read as every one (ADR-0307)', async () => {
  const db = fakeDb(CFO);
  const response = await paymentRequests(post('/reminders/read', {
    items: [{ subject_id: REQUEST, stage: 'overdue', person_id: ADMIN, facility_id: WAREHOUSE }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', marked: 1 });
  assert.deepEqual(db.calls[0]!.args, [[{ subjectId: REQUEST, stage: 'overdue' }]]);
  const many = Array.from({ length: 401 }, () => ({ subject_id: REQUEST, stage: 'd7' }));
  for (const body of [{}, { items: [] }, { items: many }, { items: 'all' }, { items: [{ subject_id: REQUEST }] },
                      { items: [{ subject_id: REQUEST, stage: 'd5' }] }, { items: [{ subject_id: 'x', stage: 'd7' }] },
                      { items: [[REQUEST, 'd7']] }]) {
    const none = fakeDb(CFO);
    const refused = await paymentRequests(post('/reminders/read', body), deps(none));
    assert.equal(refused.status, 400, JSON.stringify(body).slice(0, 60));
    assert.deepEqual(none.calls, []);
  }
  for (const [path, request] of [['/reminders/x', get('/reminders/x')], ['/reminders', post('/reminders', { items: [] })],
                                 ['/reminders/read/x', post('/reminders/read/x', {})]] as const) {
    const none = fakeDb(CFO);
    assert.equal((await paymentRequests(request, deps(none))).status, 404, path);
    assert.deepEqual(none.calls, []);
  }
});

test('a second approval names its request and answer in the path, and a limit states its stamp (ADR-0308)', async () => {
  const given = fakeDb(ADMIN);
  assert.equal((await paymentRequests(post(`/${REQUEST}/second-approval/give`, { decision_id: D1, reason: null,
    kind: 'refused', payment_request_id: D2 }), deps(given))).status, 200);
  assert.deepEqual(given.calls[0]!.args, [{ decisionId: D1, paymentRequestId: REQUEST, kind: 'given', reason: null }]);
  const set = fakeDb(ADMIN);
  assert.equal((await paymentRequests(post('/second-approval-limit', { decision_id: D1, limit_minor: null,
    expected_decision_id: D2, reason: null }), deps(set))).status, 200);
  assert.deepEqual(set.calls[0]!.args, [{ decisionId: D1, limitMinor: null, expectedDecisionId: D2, reason: null }]);
  for (const [path, body] of [
    [`/${REQUEST}/second-approval/refuse`, { decision_id: D1, reason: null }],
    [`/${REQUEST}/second-approval/give`, { decision_id: D1 }],
    ['/second-approval-limit', { decision_id: D1, limit_minor: 500000, reason: null }],
    ['/second-approval-limit', { decision_id: D1, expected_decision_id: null, reason: null }],
    ['/second-approval-limit', { decision_id: D1, limit_minor: '5000', expected_decision_id: null, reason: null }],
    ['/second-approval-limit', { decision_id: D1, limit_minor: 0, expected_decision_id: null, reason: null }],
  ] as const) {
    const none = fakeDb(ADMIN);
    assert.equal((await paymentRequests(post(path, body), deps(none))).status, 400, `${path} ${JSON.stringify(body)}`);
    assert.deepEqual(none.calls, []);
  }
  for (const path of [`/${REQUEST}/second-approval/maybe`, '/second-approvals', '/second-approval-limit/x']) {
    const none = fakeDb(ADMIN);
    assert.equal((await paymentRequests(post(path, { decision_id: D1, reason: 'x' }), deps(none))).status, 404, path);
  }
});

test('raising passes every field in its place, and nothing else', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('', { ...RAISE, pay_by: '2027-01-31', facility_id: WAREHOUSE,
    supplier_id: ADMIN, state: 'approved' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, payment_request_id: REQUEST });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, paymentRequestId: REQUEST, supplierInvoiceId: INVOICE, amountMinor: 460000, payBy: '2027-01-31',
    reason: 'Due at the end of the month.', expenseCategoryId: CATEGORY, costCentreId: CENTRE,
  }]);
  const due = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post('', RAISE), deps(due))).status, 200);
  assert.equal((due.calls[0]!.args[0] as { payBy: unknown }).payBy, null, 'null says the invoice\'s due date');
});

test('the decision is the path, and the request decided is the one the path names, whatever the body says', async () => {
  for (const [path, kind] of [['approve', 'request_approved'], ['reject', 'request_rejected'], ['cancel', 'request_cancelled']] as const) {
    const db = fakeDb(CFO);
    const response = await paymentRequests(post(`/${REQUEST}/${path}`,
      { ...DECIDE, kind: 'request_approved', payment_request_id: INVOICE, state: 'paid' }), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args,
      [{ decisionId: D2, paymentRequestId: REQUEST, kind, repeatChecked: kind === 'request_approved', reason: DECIDE.reason }], path);
  }
});

test('an approval states whether a possible repeat was checked; a rejection or a cancellation need not (0053)', async () => {
  const db = fakeDb(CFO);
  assert.equal((await paymentRequests(post(`/${REQUEST}/approve`, { ...DECIDE, repeat_checked: false }), deps(db))).status, 200);
  assert.equal((db.calls[0]!.args[0] as { repeatChecked: unknown }).repeatChecked, false, 'false is passed as false');
  for (const path of ['reject', 'cancel']) {
    const other = fakeDb(CFO);
    assert.equal((await paymentRequests(post(`/${REQUEST}/${path}`, without(DECIDE, 'repeat_checked')), deps(other))).status, 200, path);
    assert.equal((other.calls[0]!.args[0] as { repeatChecked: unknown }).repeatChecked, false, path);
  }
});

test('a payment marked paid carries its day, its way and its reference, and nothing is sent anywhere (F3)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post(`/${REQUEST}/paid`, { ...PAID, amount_minor: 1, iban: 'SA00', kind: 'x' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{ method: 'markPaymentRequestPaid', actor: ACCOUNTANT, args: [{
    decisionId: D2, paymentRequestId: REQUEST, paidOn: '2026-12-16', method: 'bank_transfer', reference: 'TRX-1',
    reason: 'Sent from the bank.',
  }] }]);
  const cash = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/${REQUEST}/paid`, { ...PAID, method: 'cash', reference: null }), deps(cash))).status, 200);
  assert.equal((cash.calls[0]!.args[0] as { reference: unknown }).reference, null, 'null says there is none');
});

test('the reads pass their filters and ids; amounts answer as whole halalas and the next page as a seq', async () => {
  const listed = fakeDb(CFO);
  const r = await paymentRequests(get('?state=requested&before=99&limit=1'), deps(listed));
  assert.equal(r.status, 200);
  assert.deepEqual(listed.calls[0]!.args, [{ state: 'requested', beforeSeq: '99', limit: 1 }]);
  const body = await json(r);
  assert.equal(body['next_before'], '42', 'a full page has an older one');
  assert.equal(body['requests'][0]['amount_minor'], 460000);

  const one = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/${REQUEST}`), deps(one))).status, 200);
  assert.deepEqual(one.calls[0]!.args, [REQUEST]);
  const invoices = fakeDb(ACCOUNTANT);
  const answer = await paymentRequests(get('/invoices'), deps(invoices));
  assert.deepEqual(await json(answer), { status: 'ok', invoices: [] });
  assert.deepEqual(invoices.calls[0]!.args, []);
});

test('a change asked passes its own kind\'s fields, and drops the other kind\'s', async () => {
  const adjusted = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/changes', { ...ADJUST, payment_request_id: REQUEST, facility_id: WAREHOUSE,
    state: 'approved' }), deps(adjusted));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, payment_change_id: CHANGE });
  assert.deepEqual(adjusted.calls[0]!.args, [{
    decisionId: D1, paymentChangeId: CHANGE, changeKind: 'invoice_adjustment', supplierInvoiceId: INVOICE,
    adjustment: 'discount', amountMinor: 10000, reason: 'Agreed on the phone.',
  }]);
  const taken = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post('/changes', { ...TAKE_BACK, supplier_invoice_id: INVOICE, amount_minor: 5,
    adjustment: 'discount' }), deps(taken))).status, 200);
  assert.deepEqual(taken.calls[0]!.args, [{
    decisionId: D1, paymentChangeId: CHANGE, changeKind: 'payment_reversal', paymentRequestId: REQUEST,
    reason: 'Marked paid by mistake.',
  }]);
});

test('a change\'s decision is the path, and the change decided is the one the path names', async () => {
  for (const [path, kind] of [['approve', 'change_approved'], ['reject', 'change_rejected'], ['cancel', 'change_cancelled']] as const) {
    const db = fakeDb(CFO);
    const response = await paymentRequests(post(`/changes/${CHANGE}/${path}`,
      { ...DECIDE, kind: 'change_approved', payment_change_id: INVOICE }), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args, [{ decisionId: D2, paymentChangeId: CHANGE, kind, reason: DECIDE.reason }], path);
  }
  const listed = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/changes?state=requested&invoice=${INVOICE}&before=7&limit=5`), deps(listed))).status, 200);
  assert.deepEqual(listed.calls[0]!.args, [{ state: 'requested', supplierInvoiceId: INVOICE, beforeSeq: '7', limit: 5 }]);
});

test('a statement passes its lines as typed, each with only its number, amount and day, null where none is printed', async () => {
  const db = fakeDb(ACCOUNTANT);
  const typed = { ...STATEMENT_TYPED, facility_id: WAREHOUSE, state: 'checked',
    lines: [{ ...STATEMENT_TYPED.lines[0], supplier_invoice_id: INVOICE, result: 'agrees' }, STATEMENT_TYPED.lines[1],
            { number: 'INV-003', amount_minor: 1, invoice_date: null }] };
  const response = await paymentRequests(post('/statements', typed), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, supplier_statement_id: STATEMENT });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, supplierStatementId: STATEMENT, supplierId: SUPPLIER, statementDate: '2026-12-16',
    periodFrom: '2026-11-01', periodTo: '2026-11-30', closingBalanceMinor: 368000,
    lines: [{ number: 'INV-001', amount_minor: 322000, invoice_date: '2026-11-04' },
            { number: 'INV-002', amount_minor: 46000, invoice_date: null },
            { number: 'INV-003', amount_minor: 1, invoice_date: null }],
    reason: 'Emailed by the supplier.',
  }]);
  for (const balance of [null, -5000]) {
    const other = fakeDb(ACCOUNTANT);
    assert.equal((await paymentRequests(post('/statements', { ...STATEMENT_TYPED, closing_balance_minor: balance }), deps(other))).status, 200);
    assert.equal((other.calls[0]!.args[0] as { closingBalanceMinor: unknown }).closingBalanceMinor, balance,
      'null says none is printed, and a credit is negative');
  }
  const listed = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/statements?supplier=${SUPPLIER}&before=7&limit=5`), deps(listed))).status, 200);
  assert.deepEqual(listed.calls[0]!.args, [{ supplierId: SUPPLIER, beforeSeq: '7', limit: 5 }]);
  const one = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/statements/${STATEMENT}`), deps(one))).status, 200);
  assert.deepEqual(one.calls[0]!.args, [STATEMENT]);
});

test('a recurring payment passes every field in its place, and nothing else; none raises a request (0055)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/recurring', { ...RENT, ends_on: '2027-12-31', reason: 'New lease.',
    facility_id: WAREHOUSE, status: 'retired', set_by: CFO, starts_on: '2020-01-01', payment_request_id: REQUEST }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, recurring_payment_id: RECURRING });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, recurringPaymentId: RECURRING, supplierId: SUPPLIER, title: 'Shop rent', amountMinor: 500000,
    everyMonths: 1, nextDue: '2027-01-01', endsOn: '2027-12-31', expectedDecisionId: null, reason: 'New lease.',
    expenseCategoryId: CATEGORY, costCentreId: CENTRE,
  }]);
  const retired = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/recurring/${RECURRING}/retire`, { ...RETIRE, recurring_payment_id: REQUEST }), deps(retired))).status, 200);
  assert.deepEqual(retired.calls[0]!.args, [{
    decisionId: D2, recurringPaymentId: RECURRING, expectedDecisionId: D1, reason: 'The lease ended.',
  }], 'the recurring payment retired is the one the path names');
  const calendar = fakeDb(CFO);
  assert.equal((await paymentRequests(get('/calendar?from=2026-12-01&to=2027-03-01'), deps(calendar))).status, 200);
  assert.deepEqual(calendar.calls[0]!.args, ['2026-12-01', '2027-03-01']);
});

test('the two lists pass every field in their place, and a cost centre\'s place is never read from facility_id (0056)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/categories', { ...CATEGORY_SET, status: 'retired', facility_id: WAREHOUSE }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, expense_category_id: CATEGORY });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, expenseCategoryId: CATEGORY, code: 'RENT', nameEn: 'Rent', nameAr: 'إيجار', expectedDecisionId: null,
    reason: null,
  }]);
  const centre = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post('/cost-centres', { ...CENTRE_SET, cost_centre_facility_id: null,
    facility_id: WAREHOUSE, department_id: DEPARTMENT, expected_decision_id: D2, reason: 'Renamed.' }), deps(centre))).status, 200);
  assert.deepEqual(centre.calls[0]!.args, [{
    decisionId: D1, costCentreId: CENTRE, facilityId: null, departmentId: DEPARTMENT, code: 'CC-WH', nameEn: 'Warehouse',
    nameAr: 'المستودع', expectedDecisionId: D2, reason: 'Renamed.',
  }], 'null says the organisation\'s, whatever facility_id says');
  const retired = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/cost-centres/${CENTRE}/retire`, { ...RETIRE, cost_centre_id: CATEGORY }), deps(retired))).status, 200);
  assert.deepEqual(retired.calls[0]!.args, [{ decisionId: D2, id: CENTRE, expectedDecisionId: D1, reason: 'The lease ended.' }],
    'the cost centre retired is the one the path names');
  const category = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/categories/${CATEGORY}/retire`, RETIRE), deps(category))).status, 200);
  assert.deepEqual(category.calls[0]!.args, [{ decisionId: D2, id: CATEGORY, expectedDecisionId: D1, reason: 'The lease ended.' }]);
});

test('a budget passes every field in its place; its decision is the path, and over budget is only read (0059)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/budgets', { ...BUDGET_SET, amount_minor: 0, approved_minor: 9,
    state: 'approved', facility_id: WAREHOUSE }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, budget_id: BUDGET });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, budgetId: BUDGET, month: '2027-01-01', amountMinor: 0, expenseCategoryId: CATEGORY,
    costCentreId: CENTRE, expectedDecisionId: null, reason: null,
  }], 'a budget of nothing is a figure, and nothing else passes');
  for (const [path, kind] of [['approve', 'budget_approved'], ['reject', 'budget_rejected'], ['withdraw', 'budget_withdrawn']]) {
    const decided = fakeDb(CFO);
    assert.equal((await paymentRequests(post(`/budgets/${BUDGET}/${path}`, { ...BUDGET_DECIDE, budget_id: CATEGORY,
      kind: 'budget_approved', reason: 'Fine.' }), deps(decided))).status, 200);
    assert.deepEqual(decided.calls[0]!.args, [{ decisionId: D2, budgetId: BUDGET, kind, expectedDecisionId: D1, reason: 'Fine.' }],
      `${path}: the budget and the kind are the path's`);
  }
  const read = fakeDb(CFO);
  assert.equal((await paymentRequests(get('/budgets?month=2027-01-01'), deps(read))).status, 200);
  assert.deepEqual(read.calls[0]!.args, ['2027-01-01']);
  const against = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/${REQUEST}/budget`), deps(against))).status, 200);
  assert.deepEqual(against.calls[0]!.args, [REQUEST]);
});

test('a split carries on only its parts, each its cost centre and halalas, and names its request only in the path (0303)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post(`/${REQUEST}/split`, { ...SPLIT, payment_request_id: CENTRE, facility_id: WAREHOUSE,
    shares: [{ ...SPLIT.shares[0], percent: 60, line_no: 9 }, SPLIT.shares[1]] }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1 });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, paymentRequestId: REQUEST, expectedDecisionId: null, reason: null,
    shares: [{ cost_centre_id: CENTRE, amount_minor: 600 }, { cost_centre_id: CENTRE_TWO, amount_minor: 400 }],
  }], 'a percentage or a line number typed on a part is dropped: only halalas pass');
  const cleared = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/${REQUEST}/split`, { ...SPLIT, shares: [], expected_decision_id: D2, reason: 'One centre.' }),
    deps(cleared))).status, 200);
  assert.deepEqual(cleared.calls[0]!.args, [{ decisionId: D1, paymentRequestId: REQUEST, shares: [], expectedDecisionId: D2,
    reason: 'One centre.' }], 'an empty list clears it');
  const read = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/${REQUEST}/split`), deps(read))).status, 200);
  assert.deepEqual(read.calls[0]!.args, [REQUEST]);
});

test('CONTROL: a split part sent as text, a fraction or nothing, or a split missing its stamp, is a 400, and nothing reaches the database', async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [without(SPLIT, 'shares'), 'shares'],
    [{ ...SPLIT, shares: 'all' }, 'shares'],
    [{ ...SPLIT, shares: Array.from({ length: 31 }, () => SPLIT.shares[0]) }, 'shares'],
    [{ ...SPLIT, shares: [SPLIT.shares[0], 'x'] }, 'shares[1]'],
    [{ ...SPLIT, shares: [{ cost_centre_id: CENTRE, amount_minor: '600' }] }, 'shares[0].amount_minor'],
    [{ ...SPLIT, shares: [{ cost_centre_id: CENTRE, amount_minor: 600.5 }] }, 'shares[0].amount_minor'],
    [{ ...SPLIT, shares: [{ cost_centre_id: CENTRE, amount_minor: 0 }] }, 'shares[0].amount_minor'],
    [{ ...SPLIT, shares: [{ cost_centre_id: 'HQ', amount_minor: 600 }] }, 'shares[0].cost_centre_id'],
    [without(SPLIT, 'expected_decision_id'), 'expected_decision_id'],
    [without(SPLIT, 'reason'), 'reason'],
    [without(SPLIT, 'decision_id'), 'decision_id'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(ACCOUNTANT);
    const response = await paymentRequests(post(`/${REQUEST}/split`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('a cost centre file carries on only each row\'s line, codes and names, and answers what it did (0304)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/cost-centres/import', { ...CENTRE_FILE, facility_id: WAREHOUSE,
    rows: [{ ...CENTRE_FILE.rows[0], cost_centre_id: CENTRE, status: 'retired' }, CENTRE_FILE.rows[1]] }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', import_id: IMPORT_ID, added: 1, renamed: 0, unchanged: 0 });
  assert.deepEqual(db.calls[0]!.args, [{ importId: IMPORT_ID, fileName: 'centres.csv', reason: null, rows: CENTRE_FILE.rows }],
    'an id or a state typed on a row is dropped');
  const read = fakeDb(CFO);
  assert.equal((await paymentRequests(get('/cost-centres/imports'), deps(read))).status, 200);
  assert.equal(read.calls[0]!.method, 'costCentreImports');
});

test('CONTROL: a cost centre row whose line is not a whole number, or whose code is not text, is a 400, and nothing reaches the database', async () => {
  const row = CENTRE_FILE.rows[0]!;
  const cases: Array<[Record<string, unknown>, string]> = [
    [without(CENTRE_FILE, 'rows'), 'rows'],
    [{ ...CENTRE_FILE, rows: [] }, 'rows'],
    [{ ...CENTRE_FILE, rows: Array.from({ length: 501 }, () => row) }, 'rows'],
    [{ ...CENTRE_FILE, rows: [row, 'x'] }, 'rows[1]'],
    [{ ...CENTRE_FILE, rows: [{ ...row, line: '2' }] }, 'rows[0].line'],
    [{ ...CENTRE_FILE, rows: [{ ...row, line: 2.5 }] }, 'rows[0].line'],
    [{ ...CENTRE_FILE, rows: [{ ...row, code: 7 }] }, 'rows[0].code'],
    [{ ...CENTRE_FILE, rows: [{ ...row, code: null }] }, 'rows[0].code'],
    [{ ...CENTRE_FILE, rows: [{ ...row, facility_code: 401 }] }, 'rows[0].facility_code'],
    [{ ...CENTRE_FILE, rows: [without(row, 'department_code')] }, 'rows[0].department_code'],
    [without(CENTRE_FILE, 'reason'), 'reason'],
    [without(CENTRE_FILE, 'import_id'), 'import_id'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(ACCOUNTANT);
    const response = await paymentRequests(post('/cost-centres/import', body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('a part paid carries on only its amount, day, way, reference and reason, names its request only in the path, and answers what is left (0305)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post(`/${REQUEST}/parts`, { ...PART, payment_request_id: CENTRE, facility_id: WAREHOUSE, state: 'paid' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', part_id: PART_ID, paid_minor: 400, left_minor: 600, state: 'approved' });
  assert.deepEqual(db.calls[0]!.args, [{ partId: PART_ID, paymentRequestId: REQUEST, amountMinor: 400, paidOn: '2026-12-17',
    method: 'cash', reference: null, reason: null }]);
  const voided = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/${REQUEST}/parts/${PART_ID}/void`, { ...PART_VOID, part_id: CENTRE }), deps(voided))).status, 200);
  assert.deepEqual(voided.calls[0]!.args, [{ partId: PART_ID, reason: 'Typed twice.' }], 'the part voided is its path');
});

test('CONTROL: a part sent as text, a fraction or nothing, or missing its day, reference or reason, is a 400, and nothing reaches the database', async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...PART, amount_minor: '400' }, 'amount_minor'],
    [{ ...PART, amount_minor: 400.5 }, 'amount_minor'],
    [{ ...PART, amount_minor: 0 }, 'amount_minor'],
    [without(PART, 'paid_on'), 'paid_on'],
    [{ ...PART, paid_on: '2026-02-30' }, 'paid_on'],
    [without(PART, 'reference'), 'reference'],
    [without(PART, 'reason'), 'reason'],
    [without(PART, 'part_id'), 'part_id'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(ACCOUNTANT);
    const response = await paymentRequests(post(`/${REQUEST}/parts`, body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('a path that is no route is 404 before any field is read', async () => {
  for (const request of [
    post(`/${REQUEST}/send`, DECIDE), post(`/${REQUEST}/refund`, DECIDE), post(`/${REQUEST}`, DECIDE), post('/invoices', RAISE),
    post(`/invoices/approve`, DECIDE), get(`/${REQUEST}/history`), get('/invoices/x'),
    post(`/changes/${CHANGE}/paid`, DECIDE), post(`/changes/${CHANGE}`, DECIDE), get(`/changes/${CHANGE}/history`),
    post(`/statements/${STATEMENT}`, STATEMENT_TYPED), post(`/statements/${STATEMENT}/approve`, DECIDE),
    get(`/statements/${STATEMENT}/lines`),
    post(`/categories/${CATEGORY}`, CATEGORY_SET), post(`/categories/${CATEGORY}/approve`, DECIDE), get(`/categories/${CATEGORY}`),
    post(`/cost-centres/${CENTRE}`, CENTRE_SET), post('/cost-centres/departments', CENTRE_SET), get(`/cost-centres/${CENTRE}`),
    post(`/recurring/${RECURRING}`, RENT), post(`/recurring/${RECURRING}/raise`, DECIDE), post(`/recurring/${RECURRING}/approve`, DECIDE),
    get(`/recurring/${RECURRING}/requests`), post('/calendar', {}),
    post(`/budgets/${BUDGET}`, BUDGET_SET), post(`/budgets/${BUDGET}/paid`, BUDGET_DECIDE), get(`/budgets/${BUDGET}/history`),
    post(`/${REQUEST}/budget`, BUDGET_DECIDE), get(`/${REQUEST}/budgets`), get('/calendar/x?from=2026-12-01&to=2027-01-01'),
    new Request(`${base}/${REQUEST}`, { method: 'DELETE', headers: auth }),
  ]) {
    const db = fakeDb(ADMIN);
    const response = await paymentRequests(request, deps(db));
    assert.ok([404, 405].includes(response.status), `${request.method} ${new URL(request.url).pathname}: ${response.status}`);
    assert.deepEqual(db.calls, []);
  }
});

test('a malformed payment requests field is a 400 naming it, and nothing reaches the database', async () => {
  const cases: Array<[Request, string]> = [
    [post('', without(RAISE, 'decision_id')), 'decision_id'],
    [post('', without(RAISE, 'payment_request_id')), 'payment_request_id'],
    [post('', without(RAISE, 'supplier_invoice_id')), 'supplier_invoice_id'],
    // An amount is whole halalas as a JSON number, more than nothing: never text, never a fraction.
    [post('', without(RAISE, 'amount_minor')), 'amount_minor'],
    [post('', { ...RAISE, amount_minor: '460000' }), 'amount_minor'],
    [post('', { ...RAISE, amount_minor: 4600.5 }), 'amount_minor'],
    [post('', { ...RAISE, amount_minor: 0 }), 'amount_minor'],
    [post('', { ...RAISE, amount_minor: 2 ** 53 }), 'amount_minor'],
    // The day to pay by is stated: missing is neither a day nor the invoice's due date.
    [post('', without(RAISE, 'pay_by')), 'pay_by'],
    [post('', { ...RAISE, pay_by: '' }), 'pay_by'],
    [post('', { ...RAISE, pay_by: '2027-02-30' }), 'pay_by'],
    [post('', without(RAISE, 'reason')), 'reason'],
    [post(`/${REQUEST}/approve`, without(DECIDE, 'reason')), 'reason'],
    [post(`/${REQUEST}/cancel`, without(DECIDE, 'decision_id')), 'decision_id'],
    [post('/not-a-uuid/approve', DECIDE), 'payment_request_id'],
    // 0053: an approval states it, as a JSON boolean; missing is never read as no.
    [post(`/${REQUEST}/approve`, without(DECIDE, 'repeat_checked')), 'repeat_checked'],
    [post(`/${REQUEST}/approve`, { ...DECIDE, repeat_checked: 'true' }), 'repeat_checked'],
    [post(`/${REQUEST}/approve`, { ...DECIDE, repeat_checked: null }), 'repeat_checked'],
    [post(`/${REQUEST}/paid`, without(PAID, 'paid_on')), 'paid_on'],
    [post(`/${REQUEST}/paid`, { ...PAID, paid_on: '2026-12-16T10:00:00+03:00' }), 'paid_on'],
    [post(`/${REQUEST}/paid`, without(PAID, 'method')), 'method'],
    [post(`/${REQUEST}/paid`, without(PAID, 'reference')), 'reference'],
    [post(`/${REQUEST}/paid`, { ...PAID, reference: 'x'.repeat(65) }), 'reference'],
    [post(`/${REQUEST}/paid`, { ...PAID, reference: 12 }), 'reference'],
    [get('/not-a-uuid'), 'payment_request_id'],
    [get('?before=0'), 'before'],
    [get('?limit=501'), 'limit'],
    [post('', 'not json'), 'body'],
    // A change names its kind, and each kind its own fields.
    [post('/changes', without(ADJUST, 'change_kind')), 'change_kind'],
    [post('/changes', { ...ADJUST, change_kind: 'write_off' }), 'change_kind'],
    [post('/changes', without(ADJUST, 'payment_change_id')), 'payment_change_id'],
    [post('/changes', without(ADJUST, 'supplier_invoice_id')), 'supplier_invoice_id'],
    [post('/changes', without(ADJUST, 'adjustment')), 'adjustment'],
    [post('/changes', { ...ADJUST, amount_minor: '10000' }), 'amount_minor'],
    [post('/changes', { ...ADJUST, amount_minor: -100 }), 'amount_minor'],
    [post('/changes', without(TAKE_BACK, 'payment_request_id')), 'payment_request_id'],
    [post('/changes', without(TAKE_BACK, 'reason')), 'reason'],
    [post('/changes/not-a-uuid/approve', DECIDE), 'payment_change_id'],
    [get('/changes?invoice=x'), 'invoice'],
    [get('/changes/not-a-uuid'), 'payment_change_id'],
    // A statement (0054): its lines as typed, its balance stated, its days calendar text.
    [post('/statements', without(STATEMENT_TYPED, 'supplier_statement_id')), 'supplier_statement_id'],
    [post('/statements', without(STATEMENT_TYPED, 'supplier_id')), 'supplier_id'],
    [post('/statements', { ...STATEMENT_TYPED, statement_date: '2026-11-31' }), 'statement_date'],
    [post('/statements', without(STATEMENT_TYPED, 'period_from')), 'period_from'],
    [post('/statements', { ...STATEMENT_TYPED, period_to: '30/11/2026' }), 'period_to'],
    [post('/statements', without(STATEMENT_TYPED, 'closing_balance_minor')), 'closing_balance_minor'],
    [post('/statements', { ...STATEMENT_TYPED, closing_balance_minor: '368000' }), 'closing_balance_minor'],
    [post('/statements', { ...STATEMENT_TYPED, closing_balance_minor: 3680.5 }), 'closing_balance_minor'],
    [post('/statements', without(STATEMENT_TYPED, 'lines')), 'lines'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [] }), 'lines'],
    [post('/statements', { ...STATEMENT_TYPED, lines: Array.from({ length: 501 }, (_, i) => ({ number: `N-${i}`, amount_minor: 1 })) }), 'lines'],
    [post('/statements', { ...STATEMENT_TYPED, lines: ['INV-001'] }), 'lines[0]'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [{ number: 12, amount_minor: 1 }] }), 'lines[0].number'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [{ number: '  ', amount_minor: 1 }] }), 'lines[0].number'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [{ number: 'A', amount_minor: 1 }, { number: 'B', amount_minor: '2' }] }), 'lines[1].amount_minor'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [{ number: 'A', amount_minor: 0 }] }), 'lines[0].amount_minor'],
    [post('/statements', { ...STATEMENT_TYPED, lines: [{ number: 'A', amount_minor: 1, invoice_date: '2026-02-30' }] }), 'lines[0].invoice_date'],
    [post('/statements', without(STATEMENT_TYPED, 'reason')), 'reason'],
    [get('/statements?supplier=x'), 'supplier'],
    [get('/statements/not-a-uuid'), 'supplier_statement_id'],
    // A recurring payment (0055): set whole, its amount and months JSON numbers, its days calendar text,
    // and its last day, stamp and reason stated, null for none.
    [post('/recurring', without(RENT, 'recurring_payment_id')), 'recurring_payment_id'],
    [post('/recurring', without(RENT, 'expense_category_id')), 'expense_category_id'],
    [post('/recurring', { ...RENT, cost_centre_id: null }), 'cost_centre_id'],
    // Every payment names what it is spent on (0056), and the lists are set whole.
    [post('', without(RAISE, 'expense_category_id')), 'expense_category_id'],
    [post('', { ...RAISE, expense_category_id: 'RENT' }), 'expense_category_id'],
    [post('', without(RAISE, 'cost_centre_id')), 'cost_centre_id'],
    [post('/categories', without(CATEGORY_SET, 'code')), 'code'],
    [post('/categories', { ...CATEGORY_SET, code: 'X'.repeat(21) }), 'code'],
    [post('/categories', without(CATEGORY_SET, 'name_ar')), 'name_ar'],
    [post('/categories', without(CATEGORY_SET, 'expected_decision_id')), 'expected_decision_id'],
    [post('/categories', without(CATEGORY_SET, 'reason')), 'reason'],
    [post('/cost-centres', without(CENTRE_SET, 'cost_centre_facility_id')), 'cost_centre_facility_id'],
    [post('/cost-centres', { ...without(CENTRE_SET, 'cost_centre_facility_id'), facility_id: WAREHOUSE }), 'cost_centre_facility_id'],
    [post('/cost-centres', without(CENTRE_SET, 'department_id')), 'department_id'],
    [post('/cost-centres', { ...CENTRE_SET, department_id: '' }), 'department_id'],
    [post('/cost-centres', without(CENTRE_SET, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/categories/${CATEGORY}/retire`, without(RETIRE, 'reason')), 'reason'],
    [post('/categories/not-a-uuid/retire', RETIRE), 'expense_category_id'],
    [post(`/cost-centres/${CENTRE}/retire`, { ...RETIRE, expected_decision_id: null }), 'expected_decision_id'],
    [post('/cost-centres/not-a-uuid/retire', RETIRE), 'cost_centre_id'],
    [post('/recurring', without(RENT, 'supplier_id')), 'supplier_id'],
    [post('/recurring', without(RENT, 'title')), 'title'],
    [post('/recurring', { ...RENT, title: 'x'.repeat(121) }), 'title'],
    [post('/recurring', { ...RENT, amount_minor: '500000' }), 'amount_minor'],
    [post('/recurring', { ...RENT, amount_minor: 5000.5 }), 'amount_minor'],
    [post('/recurring', { ...RENT, every_months: '1' }), 'every_months'],
    [post('/recurring', { ...RENT, every_months: 1.5 }), 'every_months'],
    [post('/recurring', { ...RENT, every_months: 0 }), 'every_months'],
    [post('/recurring', without(RENT, 'next_due')), 'next_due'],
    [post('/recurring', { ...RENT, next_due: '2027-02-30' }), 'next_due'],
    [post('/recurring', without(RENT, 'ends_on')), 'ends_on'],
    [post('/recurring', { ...RENT, ends_on: '31/12/2027' }), 'ends_on'],
    [post('/recurring', without(RENT, 'expected_decision_id')), 'expected_decision_id'],
    [post('/recurring', { ...RENT, expected_decision_id: '' }), 'expected_decision_id'],
    [post('/recurring', without(RENT, 'reason')), 'reason'],
    [post(`/recurring/${RECURRING}/retire`, without(RETIRE, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/recurring/${RECURRING}/retire`, { ...RETIRE, expected_decision_id: null }), 'expected_decision_id'],
    [post(`/recurring/${RECURRING}/retire`, without(RETIRE, 'reason')), 'reason'],
    [post('/recurring/not-a-uuid/retire', RETIRE), 'recurring_payment_id'],
    [get('/recurring/not-a-uuid'), 'recurring_payment_id'],
    // The calendar's period is two calendar days, never defaulted.
    [get('/calendar'), 'from'],
    [get('/calendar?from=2026-12-01'), 'to'],
    [get('/calendar?from=2026-12-01T00:00:00Z&to=2027-01-01'), 'from'],
    // 0059: a budget's figure is whole halalas as a JSON number, nothing or more; its month is
    // calendar text and never defaulted; its stamp and reason are stated.
    [post('/budgets', without(BUDGET_SET, 'amount_minor')), 'amount_minor'],
    [post('/budgets', { ...BUDGET_SET, amount_minor: '1500000' }), 'amount_minor'],
    [post('/budgets', { ...BUDGET_SET, amount_minor: -1 }), 'amount_minor'],
    [post('/budgets', { ...BUDGET_SET, amount_minor: 15000.5 }), 'amount_minor'],
    [post('/budgets', without(BUDGET_SET, 'month')), 'month'],
    [post('/budgets', { ...BUDGET_SET, month: '2027-01' }), 'month'],
    [post('/budgets', without(BUDGET_SET, 'expense_category_id')), 'expense_category_id'],
    [post('/budgets', without(BUDGET_SET, 'cost_centre_id')), 'cost_centre_id'],
    [post('/budgets', without(BUDGET_SET, 'expected_decision_id')), 'expected_decision_id'],
    [post('/budgets', without(BUDGET_SET, 'reason')), 'reason'],
    [post(`/budgets/${BUDGET}/approve`, without(BUDGET_DECIDE, 'expected_decision_id')), 'expected_decision_id'],
    [post(`/budgets/${BUDGET}/approve`, { ...BUDGET_DECIDE, expected_decision_id: null }), 'expected_decision_id'],
    [post(`/budgets/${BUDGET}/reject`, without(BUDGET_DECIDE, 'reason')), 'reason'],
    [post('/budgets/not-a-uuid/approve', BUDGET_DECIDE), 'budget_id'],
    [get('/budgets'), 'month'],
    [get('/budgets/not-a-uuid'), 'budget_id'],
    [get('/not-a-uuid/budget'), 'payment_request_id'],
  ];
  for (const [request, field] of cases) {
    const db = fakeDb(ADMIN);
    const response = await paymentRequests(request, deps(db));
    assert.equal(response.status, 400, `${field}: ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
    assert.deepEqual(await response.json(), { status: 'malformed', field });
    assert.deepEqual(db.calls, [], field);
  }
});

// --- refusals ------------------------------------------------------------------

test('each kind of payment requests refusal is answered as the person can act on it', async () => {
  const cases: Array<[string, Refusal, number, string]> = [
    ['raisePaymentRequest', new Refusal('23505', 'decision is already recorded', 'payment_request_decision_pkey', null, null), 409, 'already_recorded'],
    ['decidePaymentRequest', new Refusal('23505', 'decision is already recorded', 'payment_request_decision_pkey', null, null), 409, 'already_recorded'],
    ['markPaymentRequestPaid', new Refusal('23505', 'decision is already recorded', 'payment_request_decision_pkey', null, null), 409, 'already_recorded'],
    ['raisePaymentRequest', new Refusal('23505', `payment request ${REQUEST} is already raised`, 'payment_request_raised_once', null, null), 409, 'conflict'],
    ['raisePaymentRequest', new Refusal('23001', 'person may not write on capability finance.payment_requests here', null, null, null), 403, 'forbidden'],
    ['raisePaymentRequest', new Refusal('23001', 'supplier invoice INV-001 has 0 halalas left to request, not 1', 'payment_request_more_than_left', null, null), 422, 'refused'],
    ['decidePaymentRequest', new Refusal('23001', 'you raised this payment request: someone else approves or rejects it', 'payment_request_self_approval', null, 'To withdraw your own request, cancel it.'), 422, 'refused'],
    ['decidePaymentRequest', new Refusal('23001', 'this invoice may repeat INV-002: check it is not paid twice, then approve stating so', 'payment_request_possible_repeat', null, 'Same supplier, same total, dated within 30 days.'), 422, 'refused'],
    ['markPaymentRequestPaid', new Refusal('23001', 'this payment request is requested: only an approved request is paid', 'payment_request_not_approved', null, null), 422, 'refused'],
    ['markPaymentRequestPaid', new Refusal('23514', 'a payment is made by bank transfer, cheque or cash', 'payment_request_method_is_known', null, null), 422, 'invalid'],
    ['raisePaymentRequest', new Refusal('P0002', `no supplier invoice ${INVOICE}`, 'supplier_invoice_exists', null, null), 404, 'not_found'],
    ['decidePaymentRequest', new Refusal('P0002', `no payment request ${REQUEST}`, 'payment_request_exists', null, null), 404, 'not_found'],
    ['requestPaymentChange', new Refusal('23505', 'decision is already recorded', 'payment_change_decision_pkey', null, null), 409, 'already_recorded'],
    ['decidePaymentChange', new Refusal('23505', 'decision is already recorded', 'payment_change_decision_pkey', null, null), 409, 'already_recorded'],
    ['requestPaymentChange', new Refusal('23001', 'supplier invoice INV-001 has 0 halalas not yet asked for, so 1 cannot come off it', 'payment_change_more_than_left', null, 'Cancel a payment request first, or ask for less.'), 422, 'refused'],
    ['decidePaymentChange', new Refusal('23001', 'you asked for this payment change: someone else approves or rejects it', 'payment_change_self_approval', null, null), 422, 'refused'],
    ['decidePaymentChange', new Refusal('P0002', `no payment change ${CHANGE}`, 'payment_change_exists', null, null), 404, 'not_found'],
    ['recordSupplierStatement', new Refusal('23505', 'decision is already recorded', 'supplier_statement_decision_pkey', null, null), 409, 'already_recorded'],
    ['recordSupplierStatement', new Refusal('23514', 'line 2: invoice INV-001 is listed twice', 'supplier_statement_line_repeated', '2', null), 422, 'invalid'],
    ['recordSupplierStatement', new Refusal('P0002', `no supplier ${SUPPLIER}`, 'supplier_statement_supplier_exists', null, null), 404, 'not_found'],
    ['setRecurringPayment', new Refusal('23505', 'decision is already recorded', 'recurring_payment_decision_pkey', null, null), 409, 'already_recorded'],
    ['setRecurringPayment', new Refusal('23001', 'this recurring payment has changed since it was read: read it again', 'recurring_payment_stale', null, null), 422, 'refused'],
    ['setRecurringPayment', new Refusal('23514', 'a recurring payment falls due every 1 to 12 months', 'recurring_payment_every_months_in_range', null, null), 422, 'invalid'],
    ['retireRecurringPayment', new Refusal('23505', 'decision is already recorded', 'recurring_payment_decision_pkey', null, null), 409, 'already_recorded'],
    ['retireRecurringPayment', new Refusal('P0002', `no recurring payment ${RECURRING}`, 'recurring_payment_exists', null, null), 404, 'not_found'],
    ['setPaymentSplit', new Refusal('23505', 'decision is already recorded', 'payment_split_decision_pkey', null, null), 409, 'already_recorded'],
    ['recordPaymentPart', new Refusal('23505', 'payment part is already recorded', 'payment_part_pkey', null, null), 409, 'already_recorded'],
    ['recordPaymentPart', new Refusal('23001', 'only 600 halalas of this payment request are left to pay', 'payment_part_more_than_left', null, null), 422, 'refused'],
    ['voidPaymentPart', new Refusal('23505', 'payment part is already voided', 'payment_part_void_pkey', null, null), 409, 'already_recorded'],
    ['importCostCentres', new Refusal('23505', 'import is already recorded', 'cost_centre_import_log_pkey', null, null), 409, 'already_recorded'],
    ['importCostCentres', new Refusal('23514', 'cost centre import refused: 2 line(s) failed and nothing was saved', 'cost_centre_import_refused', 'line 2: there is no facility NOPE\nline 5: cost centre CC-A is listed twice', null), 422, 'invalid'],
    ['setPaymentSplit', new Refusal('23514', 'the parts add up to 999 halalas, and the payment is 1000', 'payment_split_adds_up', null, null), 422, 'invalid'],
    ['setPaymentSplit', new Refusal('23001', 'this payment request is approved: only one waiting for approval is split', 'payment_split_while_requested', null, null), 422, 'refused'],
    ['proposeBudget', new Refusal('23505', 'decision is already recorded', 'budget_decision_pkey', null, null), 409, 'already_recorded'],
    ['proposeBudget', new Refusal('23001', 'this budget has changed since it was read: read it again', 'budget_stale', null, null), 422, 'refused'],
    ['proposeBudget', new Refusal('23514', 'a budget is for a month, named by its first day', 'budget_month_is_a_first', null, null), 422, 'invalid'],
    ['decideBudget', new Refusal('23505', 'decision is already recorded', 'budget_decision_pkey', null, null), 409, 'already_recorded'],
    ['decideBudget', new Refusal('23001', 'you proposed this budget: someone else approves or rejects it', 'budget_self_approval', null, null), 422, 'refused'],
    ['decideBudget', new Refusal('P0002', `no budget ${BUDGET}`, 'budget_exists', null, null), 404, 'not_found'],
    ['proposePettyCashBox', new Refusal('23505', 'decision is already recorded', 'petty_cash_box_decision_pkey', null, null), 409, 'already_recorded'],
    ['proposePettyCashBox', new Refusal('23001', 'the keeper may not keep petty cash at that facility', 'petty_cash_box_keeper_may_keep_it', null, null), 422, 'refused'],
    ['decidePettyCashBox', new Refusal('23505', 'decision is already recorded', 'petty_cash_box_decision_pkey', null, null), 409, 'already_recorded'],
    ['decidePettyCashBox', new Refusal('23001', 'you proposed this box: someone else approves or rejects it', 'petty_cash_box_self_approval', null, null), 422, 'refused'],
    ['decidePettyCashBox', new Refusal('P0002', `no petty cash box ${BOX}`, 'petty_cash_box_exists', null, null), 404, 'not_found'],
    ['recordPettyCashSpend', new Refusal('23505', 'spend is already recorded', 'petty_cash_spend_pkey', null, null), 409, 'already_recorded'],
    ['recordPettyCashSpend', new Refusal('23001', 'a spend from this box is at most 50.00', 'petty_cash_spend_over_cap', null, null), 422, 'refused'],
    ['voidPettyCashSpend', new Refusal('23505', 'spend is already voided', 'petty_cash_spend_void_pkey', null, null), 409, 'already_recorded'],
    ['raisePettyCashTopUp', new Refusal('23505', 'decision is already recorded', 'petty_cash_top_up_decision_pkey', null, null), 409, 'already_recorded'],
    ['raisePettyCashTopUp', new Refusal('23001', 'the box is at its float', 'petty_cash_box_is_full', null, null), 422, 'refused'],
    ['decidePettyCashTopUp', new Refusal('23505', 'decision is already recorded', 'petty_cash_top_up_decision_pkey', null, null), 409, 'already_recorded'],
  ];
  for (const [method, refusal, http, status] of cases) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw refusal; } });
    const [, path, body] = WRITES.find(([m]) => m === method)!;
    const response = await paymentRequests(post(path, body), deps(db));
    assert.equal(response.status, http, `${method}: ${refusal.message}`);
    const answer = await json(response);
    assert.equal(answer['status'], status, `${method}: ${refusal.message}`);
    assert.equal(answer['message'], refusal.message, 'the route\'s words reach the person');
    if (refusal.constraint !== null) assert.equal(answer['constraint'], refusal.constraint);
  }
});

test('CONTROL: only a route\'s own retry check is answered as a retry', async () => {
  const native = new Refusal('23505', 'duplicate key value violates unique constraint "payment_request_decision_pkey"',
    'payment_request_decision_pkey', 'Key (decision_id)=(…) already exists.', null, false);
  for (const [method, path, body] of WRITES) {
    const db = fakeDb(ADMIN, { [method]: async () => { throw native; } });
    const response = await paymentRequests(post(path, body), deps(db));
    assert.equal(response.status, 409, method);
    assert.equal((await json(response))['status'], 'conflict', `${method}: a native collision is a conflict, not a retry`);
  }
});

test('a read refused says so; an error says nothing', async () => {
  const hidden = new Refusal('23001', 'capability finance.payment_requests is hidden for this scope (CAP-P02)', null, null, null);
  const r = await paymentRequests(get(''), deps(fakeDb(ADMIN, { paymentRequests: async () => { throw hidden; } })));
  assert.equal(r.status, 403);

  const original = console.error;
  console.error = () => {};
  try {
    const broken = new Error('relation "erp.payment_request" does not exist');
    const response = await paymentRequests(get(`/${REQUEST}`),
      deps(fakeDb(ADMIN, { getPaymentRequest: async () => { throw broken; } })));
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /relation|erp\./, 'PostgreSQL\'s words never reach the person');
  } finally {
    console.error = original;
  }
});

// --- a payment's proof (0057) --------------------------------------------------------

test('a proof names its request only in the path, states the stamp it was read with, and carries on nothing else', async () => {
  const db = fakeDb(ACCOUNTANT);
  const other = '01936f00-0000-7000-8000-0000000f5162';
  const response = await paymentRequests(post(`/${REQUEST}/proofs`, { ...PROOF, payment_request_id: other, seq: 9, facility_id: WAREHOUSE }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', copy_id: PROOF_ID, payment_request_id: REQUEST });
  const [input] = db.calls[0]!.args as [Record<string, unknown>];
  assert.deepEqual(Object.keys(input).sort(), ['content', 'contentType', 'copyId', 'expectedDecisionId', 'paymentRequestId']);
  assert.equal(input['paymentRequestId'], REQUEST);
  assert.equal(input['expectedDecisionId'], D2);
});

test('a proof is read whole as base64 only under its own request', async () => {
  const r = await paymentRequests(get(`/${REQUEST}/proofs/${PROOF_ID}`), deps(fakeDb(CFO)));
  assert.equal(r.status, 200);
  assert.deepEqual((await json(r))['proof'], { copy_id: PROOF_ID, content_type: 'application/pdf', sha256: 'cd'.repeat(32), content_base64: btoa('%PDF-') });
  const other = '01936f00-0000-7000-8000-0000000f5162';
  assert.equal((await paymentRequests(get(`/${other}/proofs/${PROOF_ID}`), deps(fakeDb(CFO)))).status, 404);
});

test('CONTROL: a proof with no stamp, or bytes that are not padded base64, is a 400, and nothing reaches the database', async () => {
  for (const [field, value] of [
    ['expected_decision_id', undefined], ['expected_decision_id', null], ['content_base64', 'not base64!'],
    ['content_base64', ''], ['content_type', 5], ['copy_id', 'nope'],
  ] as const) {
    const db = fakeDb(ACCOUNTANT);
    const body = value === undefined ? without(PROOF, field) : { ...PROOF, [field]: value };
    const r = await paymentRequests(post(`/${REQUEST}/proofs`, body), deps(db));
    assert.equal(r.status, 400, `${field}: ${String(value)}`);
    assert.deepEqual(db.calls, [], field);
  }
});

test('a proof\'s retry is answered as a retry, and its refusals as the person can act on them', async () => {
  const cases: Array<[Refusal, number, string]> = [
    [new Refusal('23505', 'proof is already recorded', 'payment_proof_pkey', null, 'A retry of a recorded request.'), 409, 'already_recorded'],
    [new Refusal('23001', 'this payment has changed since it was read: read it again', 'payment_proof_stale', null, null), 422, 'refused'],
    [new Refusal('23001', 'only a payment marked paid takes a proof', 'payment_proof_request_is_paid', null, null), 422, 'refused'],
    [new Refusal('23514', 'this payment already has three proofs', 'payment_proof_at_most_three', null, null), 422, 'invalid'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { addPaymentProof: async () => { throw refusal; } });
    const r = await paymentRequests(post(`/${REQUEST}/proofs`, PROOF), deps(db));
    assert.equal(r.status, http, refusal.message);
    assert.equal((await json(r))['status'], status, refusal.message);
  }
});

// --- petty cash (0220, ADR-0068) ---------------------------------------------------

test('a petty cash box is proposed at the facility it states as box_facility_id, never at a facility_id', async () => {
  const db = fakeDb(ACCOUNTANT);
  const response = await paymentRequests(post('/petty-cash/boxes', { ...BOX_SET, facility_id: WAREHOUSE, balance_minor: 1 }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, box_id: BOX });
  assert.deepEqual(db.calls[0]!.args, [{
    decisionId: D1, boxId: BOX, boxFacilityId: BRANCH, code: 'PC-BR1', name: 'Branch 1 till box', keeperId: KEEPER,
    floatMinor: 50000, capMinor: 5000, expectedDecisionId: null, reason: null,
  }]);
  for (const field of ['box_facility_id', 'expected_decision_id', 'reason', 'keeper_id']) {
    const missing = fakeDb(ACCOUNTANT);
    const answer = await paymentRequests(post('/petty-cash/boxes', without(BOX_SET, field)), deps(missing));
    assert.equal(answer.status, 400, `${field} missing`);
    assert.deepEqual(missing.calls, []);
  }
  for (const [field, value] of [['float_minor', '50000'], ['float_minor', 0.5], ['cap_minor', 0], ['cap_minor', 2 ** 53]] as const) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await paymentRequests(post('/petty-cash/boxes', { ...BOX_SET, [field]: value }), deps(bad))).status, 400,
      `${field} ${String(value)}`);
    assert.deepEqual(bad.calls, []);
  }
});

test('a box decision is its path, and the box decided is the one the path names', async () => {
  for (const [path, kind] of [['approve', 'box_approved'], ['reject', 'box_rejected'], ['withdraw', 'box_withdrawn'],
                              ['retire', 'box_retired']] as const) {
    const db = fakeDb(CFO);
    const response = await paymentRequests(post(`/petty-cash/boxes/${BOX}/${path}`,
      { ...BOX_DECIDE, kind: 'box_approved', box_id: SPEND }), deps(db));
    assert.equal(response.status, 200, path);
    assert.deepEqual(db.calls[0]!.args, [{ decisionId: D2, boxId: BOX, kind, expectedDecisionId: D1, reason: null }]);
  }
  const unknown = fakeDb(CFO);
  assert.equal((await paymentRequests(post(`/petty-cash/boxes/${BOX}/pay`, BOX_DECIDE), deps(unknown))).status, 404);
  const noReason = fakeDb(CFO);
  assert.equal((await paymentRequests(post(`/petty-cash/boxes/${BOX}/approve`, without(BOX_DECIDE, 'reason')), deps(noReason))).status, 400);
  assert.deepEqual([...unknown.calls, ...noReason.calls], []);
});

test('boxes at one facility name it in the path; organisation-wide names none', async () => {
  const at = fakeDb(KEEPER);
  assert.equal((await paymentRequests(get(`/petty-cash/boxes/at/${BRANCH}?facility_id=${WAREHOUSE}`), deps(at))).status, 200);
  assert.deepEqual(at.calls[0]!.args, [BRANCH]);
  const keepers = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(get(`/petty-cash/keepers/${BRANCH}?facility_id=${WAREHOUSE}`), deps(keepers))).status, 200);
  assert.deepEqual(keepers.calls[0]!.args, [BRANCH], 'the keepers of the facility the path names');
  const all = fakeDb(CFO);
  assert.equal((await paymentRequests(get(`/petty-cash/boxes?facility_id=${WAREHOUSE}`), deps(all))).status, 200);
  assert.deepEqual(all.calls[0]!.args, [null]);
  const box = fakeDb(KEEPER);
  assert.equal((await paymentRequests(get(`/petty-cash/boxes/${BOX}`), deps(box))).status, 400, 'from is stated, never defaulted');
  assert.equal((await paymentRequests(get(`/petty-cash/boxes/${BOX}?from=2026-02-30`), deps(box))).status, 400);
  assert.deepEqual(box.calls, []);
});

test('a spend carries on only its fields and one to three photos of a known type, as bytes', async () => {
  const db = fakeDb(KEEPER);
  const response = await paymentRequests(post('/petty-cash/spends', {
    ...SPEND_SET, facility_id: WAREHOUSE, keeper_id: ADMIN,
    photos: [{ content_type: 'image/jpeg', content_base64: JPEG, seq: 9, sha256: 'x' }],
  }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', spend_id: SPEND });
  const args = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(args).sort(),
    ['amountMinor', 'boxId', 'costCentreId', 'description', 'expenseCategoryId', 'photos', 'spendId', 'spentOn']);
  assert.deepEqual(args['photos'], [{ contentType: 'image/jpeg', content: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]) }]);
  const photo = { content_type: 'image/png', content_base64: JPEG };
  for (const [label, photos] of [['none', []], ['four', [photo, photo, photo, photo]], ['not a list', photo],
                                 ['a pdf', [{ content_type: 'application/pdf', content_base64: JPEG }]],
                                 ['not base64', [{ content_type: 'image/png', content_base64: '***' }]],
                                 ['empty', [{ content_type: 'image/png', content_base64: '' }]]] as const) {
    const bad = fakeDb(KEEPER);
    assert.equal((await paymentRequests(post('/petty-cash/spends', { ...SPEND_SET, photos }), deps(bad))).status, 400, label);
    assert.deepEqual(bad.calls, [], label);
  }
  for (const field of ['amount_minor', 'spent_on', 'expense_category_id', 'cost_centre_id', 'description', 'box_id']) {
    const bad = fakeDb(KEEPER);
    assert.equal((await paymentRequests(post('/petty-cash/spends', without(SPEND_SET, field)), deps(bad))).status, 400, field);
    assert.deepEqual(bad.calls, []);
  }
  const text = fakeDb(KEEPER);
  assert.equal((await paymentRequests(post('/petty-cash/spends', { ...SPEND_SET, amount_minor: '1500' }), deps(text))).status, 400);
});

test('a receipt photo is read under its spend as base64, its place 1 to 3', async () => {
  const db = fakeDb(KEEPER);
  const response = await paymentRequests(get(`/petty-cash/spends/${SPEND}/photos/2`), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0]!.args, [SPEND, 2]);
  assert.deepEqual((await json(response))['photo'], { seq: 2, content_type: 'image/jpeg', content_base64: btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0)) });
  for (const seq of ['0', '4', 'one']) {
    const bad = fakeDb(KEEPER);
    assert.equal((await paymentRequests(get(`/petty-cash/spends/${SPEND}/photos/${seq}`), deps(bad))).status, 400, seq);
    assert.deepEqual(bad.calls, []);
  }
});

test('a top-up names only its box; handing it over states its day, way and reference, and nothing else does', async () => {
  const raise = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post('/petty-cash/top-ups', { ...TOP_UP_SET, amount_minor: 99 }), deps(raise))).status, 200);
  assert.deepEqual(raise.calls[0]!.args, [{ decisionId: D1, topUpId: TOP_UP, boxId: BOX }]);
  const approve = fakeDb(CFO);
  assert.equal((await paymentRequests(post(`/petty-cash/top-ups/${TOP_UP}/approve`,
    { ...TOP_UP_DECIDE, handed_on: '2026-12-17', way: 'cash', reference: 'X' }), deps(approve))).status, 200);
  assert.deepEqual(approve.calls[0]!.args, [{
    decisionId: D2, topUpId: TOP_UP, kind: 'top_up_approved', handedOn: null, way: null, reference: null, reason: null,
  }]);
  const handed = fakeDb(ACCOUNTANT);
  assert.equal((await paymentRequests(post(`/petty-cash/top-ups/${TOP_UP}/handed-over`,
    { ...HANDED_OVER, way: 'bank_transfer', reference: 'TRX-9' }), deps(handed))).status, 200);
  assert.deepEqual(handed.calls[0]!.args, [{
    decisionId: D2, topUpId: TOP_UP, kind: 'top_up_handed_over', handedOn: '2026-12-17', way: 'bank_transfer',
    reference: 'TRX-9', reason: null,
  }]);
  for (const [label, body] of [['no way', without(HANDED_OVER, 'way')], ['a cheque', { ...HANDED_OVER, way: 'cheque' }],
                               ['no reference', without(HANDED_OVER, 'reference')], ['no day', without(HANDED_OVER, 'handed_on')]] as const) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await paymentRequests(post(`/petty-cash/top-ups/${TOP_UP}/handed-over`, body), deps(bad))).status, 400, label);
    assert.deepEqual(bad.calls, [], label);
  }
});

test('a purchase budget names its month, area and stamp, and a month read is stated (ADR-0309)', async () => {
  const set = fakeDb(CFO);
  assert.equal((await paymentRequests(post('/purchase-budgets', { decision_id: D1, month: '2027-01-01', area: 'factory',
    amount_minor: null, expected_decision_id: D2, reason: 'Season over.', facility_id: WAREHOUSE }), deps(set))).status, 200);
  assert.deepEqual(set.calls[0]!.args, [{ decisionId: D1, month: '2027-01-01', area: 'factory', amountMinor: null,
                                          expectedDecisionId: D2, reason: 'Season over.' }]);
  for (const body of [
    { decision_id: D1, month: '2027-01-01', area: 'branch', amount_minor: 1, expected_decision_id: null, reason: null },
    { decision_id: D1, month: '2027-01-01', area: 'warehouse', amount_minor: '100', expected_decision_id: null, reason: null },
    { decision_id: D1, month: '2027-01-01', area: 'warehouse', amount_minor: -1, expected_decision_id: null, reason: null },
    { decision_id: D1, month: '2027-01-01', area: 'warehouse', expected_decision_id: null, reason: null },
    { decision_id: D1, month: '2027-01-01', area: 'warehouse', amount_minor: 1, reason: null },
    { decision_id: D1, area: 'warehouse', amount_minor: 1, expected_decision_id: null, reason: null },
  ]) {
    const none = fakeDb(CFO);
    assert.equal((await paymentRequests(post('/purchase-budgets', body), deps(none))).status, 400, JSON.stringify(body));
    assert.deepEqual(none.calls, []);
  }
  const unstated = fakeDb(CFO);
  assert.equal((await paymentRequests(get('/purchase-budgets?'), deps(unstated))).status, 400);
  assert.deepEqual(unstated.calls, []);
  const deeper = fakeDb(CFO);
  assert.equal((await paymentRequests(post('/purchase-budgets/x', {}), deps(deeper))).status, 404);
});

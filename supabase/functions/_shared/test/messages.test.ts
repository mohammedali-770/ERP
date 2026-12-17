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
import { messages } from '../messages.ts';
import { teams } from '../teams.ts';
import { requests } from '../requests.ts';
import { calendar } from '../calendar.ts';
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
import { maintenanceNotUsed } from './maintenance-not-used.ts';
import { booksNotUsed } from './books-not-used.ts';
import { staffNotUsed } from './staff-not-used.ts';
import { deliveriesNotUsed } from './deliveries-not-used.ts';
import type { BranchStockDb } from '../branch-stock-db.ts';
import type { MessagesDb } from '../messages-db.ts';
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
const branchStockNotUsed = notUsed<BranchStockDb>('branch stock', { branchClosings: true, setBranchClosing: true, closingCountDue: true, recordClosingCount: true, recordBranchWaste: true, wastePhotos: true, wastePhotoContent: true, branchTransfers: true, transferBranches: true, branchTransferLines: true, branchUsage: true, tillDeductions: true, setTillDeduction: true,
  sendBranchTransfer: true, receiveBranchTransfer: true, cancelBranchTransfer: true });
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


const D1 = '01936f00-0000-7000-8000-0000000f9001';
const TEAM = '01936f00-0000-7000-8000-0000000f9002';
const CONV = '01936f00-0000-7000-8000-0000000f9003';
const MSG = '01936f00-0000-7000-8000-0000000f9004';
const OTHER = '01936f00-0000-7000-8000-000000000903';

/** A database that records every 0090 call, signed in as `person`. */
function fakeDb(person: string | null, fail: Error | null = null): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-16T20:00:00+00:00' };
  const record = (method: string) => async (actor: string, ...args: unknown[]) => {
    calls.push({ method, actor, args });
    if (fail !== null) throw fail;
    return {} as never;
  };
  const m: MessagesDb = {
    teams: async (actor) => { calls.push({ method: 'teams', actor, args: [] }); return [{ team_id: TEAM }]; },
    getTeam: async (actor, teamId) => { calls.push({ method: 'getTeam', actor, args: [teamId] }); return { team_id: teamId }; },
    teamPeople: async (actor) => { calls.push({ method: 'teamPeople', actor, args: [] }); return [{ person_id: WORKER }]; },
    createTeam: record('createTeam'),
    renameTeam: record('renameTeam'),
    changeTeamMember: record('changeTeamMember'),
    retireTeam: record('retireTeam'),
    messageRecipients: async (actor, facilityId) => {
      calls.push({ method: 'messageRecipients', actor, args: [facilityId] });
      return { people: [], teams: [] };
    },
    myConversations: async (actor, q) => {
      calls.push({ method: 'myConversations', actor, args: [q] });
      return { unread: 2, conversations: [] };
    },
    getConversation: async (actor, q) => {
      calls.push({ method: 'getConversation', actor, args: [q] });
      return { conversation_id: q.conversationId, messages: [] };
    },
    startConversation: record('startConversation'),
    sendMessage: record('sendMessage'),
    markConversationRead: record('markConversationRead'),
    myRequests: async (actor, q) => { calls.push({ method: 'myRequests', actor, args: [q] }); return { mine: [], asked: [] }; },
    getRequest: async (actor, q) => { calls.push({ method: 'getRequest', actor, args: [q] }); return { request_id: q.requestId }; },
    requestOwners: async (actor, facilityId) => { calls.push({ method: 'requestOwners', actor, args: [facilityId] }); return []; },
    raiseRequest: record('raiseRequest'),
    reassignRequest: record('reassignRequest'),
    changeRequestDue: record('changeRequestDue'),
    finishRequest: record('finishRequest'),
    closeOrReopenRequest: record('closeOrReopenRequest'),
    myCalendar: async (actor, q) => { calls.push({ method: 'myCalendar', actor, args: [q] }); return { entries: [] }; },
    getCalendarEntry: async (actor, q) => { calls.push({ method: 'getCalendarEntry', actor, args: [q] }); return { entry_id: q.entryId }; },
    calendarPeople: async (actor, facilityId) => {
      calls.push({ method: 'calendarPeople', actor, args: [facilityId] });
      return { people: [], teams: [] };
    },
    makeCalendarEntry: record('makeCalendarEntry'),
    changeCalendarEntry: record('changeCalendarEntry'),
    inviteToCalendarEntry: record('inviteToCalendarEntry'),
    answerCalendarInvitation: record('answerCalendarInvitation'),
    cancelCalendarEntry: record('cancelCalendarEntry'),
    notificationChoices: record('notificationChoices'),
    setNotificationChoice: record('setNotificationChoice'),
  };
  return {
    calls,
    signIn: async () => { throw new Error('not used'); },
    signOut: async () => { throw new Error('not used'); },
    resolveSession: async () => session,
    viewer: async () => { throw new Error('not used'); },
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
    ...branchStockNotUsed,
    ...maintenanceNotUsed,
    ...booksNotUsed,
    ...staffNotUsed,
    ...deliveriesNotUsed,
    ...m,
  };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (fn: string, path: string, query = '') =>
  `https://edge.example.test/functions/v1/${fn}${path}${query === '' ? '' : `?${query}`}`;
const get = (fn: string, path: string, query = '', headers: Record<string, string> = auth) =>
  new Request(url(fn, path, query), { method: 'GET', headers });
const post = (fn: string, path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(fn, path), {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

const TO_PEOPLE = {
  facility_id: BRANCH, conversation_id: CONV, message_id: MSG, kind: 'people', person_ids: [OTHER],
  subject: 'Delivery', body: 'It leaves at seven.',
};
const TO_TEAM = {
  facility_id: null, conversation_id: CONV, message_id: MSG, kind: 'team', team_id: TEAM,
  subject: 'Delivery', body: 'It leaves at seven.',
};

// --- the actor ---------------------------------------------------------------

test('CONTROL: a message is sent as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(WORKER);
  const response = await messages(post('messages', '', { ...TO_PEOPLE, actor_id: ADMIN, sender_id: ADMIN },
    { ...auth, 'x-actor-id': ADMIN }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', conversation_id: CONV, message_id: MSG });
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.doesNotMatch(JSON.stringify(db.calls[0]!.args), new RegExp(ADMIN));
});

test('CONTROL: a team is made as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(ADMIN);
  await teams(post('teams', '', { decision_id: D1, team_id: TEAM, name_en: 'Kitchen', name_ar: 'المطبخ', actor_id: WORKER }), deps(db));
  assert.equal(db.calls[0]!.actor, ADMIN);
  assert.deepEqual(db.calls[0]!.args[0], { decisionId: D1, teamId: TEAM, nameEn: 'Kitchen', nameAr: 'المطبخ' });
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await messages(get('messages', '', '', {}), deps(db))).status, 401);
  assert.equal((await messages(post('messages', '', TO_PEOPLE, {}), deps(db))).status, 401);
  assert.equal((await teams(get('teams', '', '', {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

// --- teams -----------------------------------------------------------------------

test('the team changed is the path, and adding or removing is the path too', async () => {
  const db = fakeDb(ADMIN);
  for (const [route, body] of [
    ['rename', { decision_id: D1, name_en: 'Stores', name_ar: 'المخازن' }],
    ['add', { decision_id: D1, person_id: WORKER, kind: 'member_removed', team_id: CONV }],
    ['remove', { decision_id: D1, person_id: WORKER, kind: 'member_added' }],
    ['retire', { decision_id: D1, team_id: CONV }],
  ] as const) {
    assert.equal((await teams(post('teams', `/${TEAM}/${route}`, body), deps(db))).status, 200, route);
  }
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['renameTeam', { decisionId: D1, teamId: TEAM, nameEn: 'Stores', nameAr: 'المخازن' }],
    ['changeTeamMember', { decisionId: D1, teamId: TEAM, personId: WORKER, kind: 'member_added' }],
    ['changeTeamMember', { decisionId: D1, teamId: TEAM, personId: WORKER, kind: 'member_removed' }],
    ['retireTeam', { decisionId: D1, teamId: TEAM }],
  ]);
});

test('teams are read whole, and one by its id; an unknown path is 404 and asks nothing', async () => {
  const db = fakeDb(ADMIN);
  assert.deepEqual(await json(await teams(get('teams', ''), deps(db))), { status: 'ok', teams: [{ team_id: TEAM }] });
  assert.deepEqual(await json(await teams(get('teams', `/${TEAM}`), deps(db))), { status: 'ok', team: { team_id: TEAM } });
  assert.deepEqual(await json(await teams(get('teams', '/people'), deps(db))), { status: 'ok', people: [{ person_id: WORKER }] });
  const d = fakeDb(ADMIN);
  assert.equal((await teams(get('teams', `/${TEAM}/members`), deps(d))).status, 404);
  assert.equal((await teams(post('teams', `/${TEAM}/delete`, { decision_id: D1 }), deps(d))).status, 404);
  assert.equal((await teams(get('teams', '/kitchen'), deps(d))).status, 400);
  assert.deepEqual(d.calls, []);
});

test('a team decision is named by its id: absent is a 400 naming it', async () => {
  const db = fakeDb(ADMIN);
  const response = await teams(post('teams', `/${TEAM}/retire`, {}), deps(db));
  assert.equal(response.status, 400);
  assert.equal((await json(response))['field'], 'decision_id');
  assert.deepEqual(db.calls, []);
});

// --- starting a conversation -----------------------------------------------------

test('a conversation between people carries on only its people, never a team', async () => {
  const db = fakeDb(WORKER);
  await messages(post('messages', '', { ...TO_PEOPLE, team_id: null, extra: 'dropped' }), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], {
    facilityId: BRANCH, conversationId: CONV, messageId: MSG, kind: 'people', teamId: null, personIds: [OTHER],
    subject: 'Delivery', body: 'It leaves at seven.',
  });
  const d = fakeDb(WORKER);
  const response = await messages(post('messages', '', { ...TO_PEOPLE, team_id: TEAM }), deps(d));
  assert.equal(response.status, 400);
  assert.equal((await json(response))['field'], 'team_id');
  assert.deepEqual(d.calls, []);
});

test('a conversation to a team names the team and nobody else', async () => {
  const db = fakeDb(ADMIN);
  await messages(post('messages', '', TO_TEAM), deps(db));
  assert.deepEqual(db.calls[0]!.args[0], {
    facilityId: null, conversationId: CONV, messageId: MSG, kind: 'team', teamId: TEAM, personIds: null,
    subject: 'Delivery', body: 'It leaves at seven.',
  });
  const d = fakeDb(ADMIN);
  const response = await messages(post('messages', '', { ...TO_TEAM, person_ids: [OTHER] }), deps(d));
  assert.equal(response.status, 400);
  assert.equal((await json(response))['field'], 'person_ids');
});

test('a kind, the people and the facility are stated; a wrong shape is a 400 naming its field', async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...TO_PEOPLE, kind: 'group' }, 'kind'],
    [{ ...TO_PEOPLE, kind: undefined }, 'kind'],
    [{ ...TO_PEOPLE, person_ids: [] }, 'person_ids'],
    [{ ...TO_PEOPLE, person_ids: OTHER }, 'person_ids'],
    [{ ...TO_PEOPLE, person_ids: Array(51).fill(OTHER) }, 'person_ids'],
    [{ ...TO_PEOPLE, person_ids: [OTHER, 'x'] }, 'person_ids[1]'],
    [{ ...TO_PEOPLE, facility_id: undefined }, 'facility_id'],
    [{ ...TO_PEOPLE, facility_id: '' }, 'facility_id'],
    [{ ...TO_PEOPLE, body: 42 }, 'body'],
    [{ ...TO_PEOPLE, subject: undefined }, 'subject'],
    [{ ...TO_TEAM, team_id: undefined }, 'team_id'],
    [{ ...TO_PEOPLE, message_id: undefined }, 'message_id'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(WORKER);
    const response = await messages(post('messages', '', body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, []);
  }
});

// --- replies, reads ---------------------------------------------------------------

test('the conversation replied in, or marked read, is the path', async () => {
  const db = fakeDb(WORKER);
  await messages(post('messages', `/${CONV}/reply`, { facility_id: BRANCH, message_id: MSG, body: 'Yes.', conversation_id: TEAM }), deps(db));
  await messages(post('messages', `/${CONV}/read`, { facility_id: BRANCH, message_id: MSG, conversation_id: TEAM }), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['sendMessage', { facilityId: BRANCH, conversationId: CONV, messageId: MSG, body: 'Yes.' }],
    ['markConversationRead', { facilityId: BRANCH, conversationId: CONV, messageId: MSG }],
  ]);
});

test('a reply states where it is written from: absent is a 400, null is the organisation', async () => {
  const db = fakeDb(WORKER);
  const response = await messages(post('messages', `/${CONV}/reply`, { message_id: MSG, body: 'Yes.' }), deps(db));
  assert.equal(response.status, 400);
  assert.equal((await json(response))['field'], 'facility_id');
  await messages(post('messages', `/${CONV}/reply`, { facility_id: null, message_id: MSG, body: 'Yes.' }), deps(db));
  assert.equal((db.calls[0]!.args[0] as { facilityId: unknown }).facilityId, null);
});

test('the list pages by a seq sent as text, never a moment, and is asked where the person works', async () => {
  const db = fakeDb(WORKER);
  const response = await messages(get('messages', '', `facility_id=${BRANCH}&before=42&limit=10`), deps(db));
  assert.deepEqual(await json(response), { status: 'ok', unread: 2, conversations: [] });
  await messages(get('messages', ''), deps(db));
  assert.deepEqual(db.calls.map((c) => c.args[0]), [
    { facilityId: BRANCH, before: '42', limit: 10 }, { facilityId: null, before: null, limit: 30 },
  ]);
  for (const query of ['before=2026-12-16T10:00:00Z', 'before=0', 'before=-1', 'limit=0', 'limit=101']) {
    const d = fakeDb(WORKER);
    assert.equal((await messages(get('messages', '', query), deps(d))).status, 400, query);
    assert.deepEqual(d.calls, []);
  }
});

test('a conversation and the recipients are read by their paths', async () => {
  const db = fakeDb(WORKER);
  const one = await json(await messages(get('messages', `/${CONV}`, `facility_id=${BRANCH}`), deps(db)));
  assert.deepEqual(one, { status: 'ok', conversation: { conversation_id: CONV, messages: [] } });
  const who = await json(await messages(get('messages', '/recipients', `facility_id=${BRANCH}`), deps(db)));
  assert.deepEqual(who, { status: 'ok', people: [], teams: [] });
  assert.deepEqual(db.calls.map((c) => c.method), ['getConversation', 'messageRecipients']);
  const d = fakeDb(WORKER);
  assert.equal((await messages(get('messages', '/not-an-id'), deps(d))).status, 400);
  assert.equal((await messages(post('messages', `/${CONV}/delete`, {}), deps(d))).status, 404);
  assert.deepEqual(d.calls, []);
});

// --- refusals ------------------------------------------------------------------------

test('a retry is answered already_recorded on its own key; a refusal reaches the person in its route\'s words', async () => {
  for (const constraint of ['conversation_pkey', 'message_pkey', 'team_decision_pkey']) {
    const db = fakeDb(WORKER, new Refusal('23505', 'already sent', constraint, null, null, true));
    const response = await messages(post('messages', '', TO_PEOPLE), deps(db));
    assert.equal(response.status, 409);
    assert.equal((await json(response))['status'], 'already_recorded');
  }
  const db = fakeDb(WORKER, new Refusal('23001', 'team Kitchen is retired', 'team_is_retired', null, null, true));
  const response = await messages(post('messages', `/${CONV}/reply`, { facility_id: null, message_id: MSG, body: 'x' }), deps(db));
  assert.equal(response.status, 422);
  assert.deepEqual(await json(response), { status: 'refused', message: 'team Kitchen is retired', constraint: 'team_is_retired' });
  const missing = fakeDb(WORKER, new Refusal('P0002', 'no conversation', 'conversation_exists', null, null, true));
  assert.equal((await messages(post('messages', `/${CONV}/read`, { facility_id: null, message_id: MSG }), deps(missing))).status, 404);
});


// --- requests (0091, ADR-0101) -----------------------------------------------------

const REQ = '01936f00-0000-7000-8000-0000000f9010';
const RAISE = {
  facility_id: BRANCH, decision_id: D1, request_id: REQ, title: 'Count the freezer', body: null,
  owner_id: OTHER, due_on: '2026-12-20', about_screen: 'stock', about_path: '#stock',
};

test('CONTROL: a request is raised as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(WORKER);
  const response = await requests(post('requests', '', { ...RAISE, actor_id: ADMIN, raised_by: ADMIN, status: 'done' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, request_id: REQ });
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args[0], {
    facilityId: BRANCH, decisionId: D1, requestId: REQ, title: 'Count the freezer', body: null, ownerId: OTHER,
    dueOn: '2026-12-20', aboutScreen: 'stock', aboutPath: '#stock',
  });
});

test('a request\'s day is calendar text and its facility is stated; a wrong shape is a 400 naming its field', async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...RAISE, due_on: '2026-02-30' }, 'due_on'],
    [{ ...RAISE, due_on: '2026-12-20T00:00:00+03:00' }, 'due_on'],
    [{ ...RAISE, due_on: undefined }, 'due_on'],
    [{ ...RAISE, facility_id: undefined }, 'facility_id'],
    [{ ...RAISE, owner_id: 'someone' }, 'owner_id'],
    [{ ...RAISE, title: 7 }, 'title'],
    [{ ...RAISE, request_id: undefined }, 'request_id'],
  ];
  for (const [body, field] of cases) {
    const db = fakeDb(WORKER);
    const response = await requests(post('requests', '', body), deps(db));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('the request and its step are the path; a reason or note is stated, null for none', async () => {
  const db = fakeDb(WORKER);
  for (const [step, body] of [
    ['reassign', { facility_id: null, decision_id: D1, owner_id: ADMIN, reason: null, request_id: CONV }],
    ['due', { facility_id: null, decision_id: D1, due_on: '2026-12-21', kind: 'done' }],
    ['done', { facility_id: null, decision_id: D1, note: 'Counted' }],
    ['reopen', { facility_id: null, decision_id: D1, reason: 'Top shelf too' }],
    ['cancel', { facility_id: null, decision_id: D1, reason: 'Not needed' }],
  ] as const) {
    assert.equal((await requests(post('requests', `/${REQ}/${step}`, body), deps(db))).status, 200, step);
  }
  const common = { facilityId: null, decisionId: D1, requestId: REQ };
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['reassignRequest', { ...common, ownerId: ADMIN, reason: null }],
    ['changeRequestDue', { ...common, dueOn: '2026-12-21' }],
    ['finishRequest', { ...common, note: 'Counted' }],
    ['closeOrReopenRequest', { ...common, step: 'reopen', reason: 'Top shelf too' }],
    ['closeOrReopenRequest', { ...common, step: 'cancel', reason: 'Not needed' }],
  ]);
  for (const [step, body, field] of [
    ['reassign', { facility_id: null, decision_id: D1, owner_id: ADMIN }, 'reason'],
    ['done', { facility_id: null, decision_id: D1 }, 'note'],
    ['cancel', { facility_id: null, decision_id: D1, reason: null }, 'reason'],
  ] as const) {
    const d = fakeDb(WORKER);
    const response = await requests(post('requests', `/${REQ}/${step}`, body), deps(d));
    assert.equal(response.status, 400, step);
    assert.equal((await json(response))['field'], field, step);
    assert.deepEqual(d.calls, []);
  }
  const d = fakeDb(WORKER);
  assert.equal((await requests(post('requests', `/${REQ}/delete`, { decision_id: D1 }), deps(d))).status, 404);
  assert.deepEqual(d.calls, []);
});

test('requests are read where the person works; closed ones only when asked', async () => {
  const db = fakeDb(WORKER);
  await requests(get('requests', '', `facility_id=${BRANCH}`), deps(db));
  await requests(get('requests', '', 'closed=true'), deps(db));
  await requests(get('requests', `/${REQ}`), deps(db));
  await requests(get('requests', '/owners'), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['myRequests', { facilityId: BRANCH, closed: false }],
    ['myRequests', { facilityId: null, closed: true }],
    ['getRequest', { facilityId: null, requestId: REQ }],
    ['requestOwners', null],
  ]);
  const d = fakeDb(WORKER);
  assert.equal((await requests(get('requests', '', 'closed=yes'), deps(d))).status, 400);
  assert.deepEqual(d.calls, []);
});

test('a request retried is answered as already recorded, on its log\'s key', async () => {
  const db = fakeDb(WORKER, new Refusal('23505', 'decision is already recorded', 'request_decision_pkey', null, null, true));
  const response = await requests(post('requests', '', RAISE), deps(db));
  assert.equal(response.status, 409);
  assert.equal((await json(response))['status'], 'already_recorded');
});


// --- calendar (0095, ADR-0104) -----------------------------------------------------

const ENTRY = '01936f00-0000-7000-8000-0000000f9501';
const STAMP = '01936f00-0000-7000-8000-0000000f9502';
const TIMED = {
  title: 'Supplier visit', notes: null, place: 'Office', all_day: false,
  starts_at: '2026-12-20T09:00:00+03:00', ends_at: '2026-12-20T10:00:00+03:00',
};
const MAKE = { facility_id: BRANCH, decision_id: D1, entry_id: ENTRY, ...TIMED, team_id: null, company: false, people: [OTHER] };

test('CONTROL: an entry is made as the signed-in person, whatever the request names', async () => {
  const db = fakeDb(WORKER);
  const response = await calendar(post('calendar', '', { ...MAKE, actor_id: ADMIN, owner_id: ADMIN, status: 'cancelled' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, entry_id: ENTRY });
  assert.equal(db.calls[0]!.actor, WORKER);
  assert.deepEqual(db.calls[0]!.args[0], {
    facilityId: BRANCH, decisionId: D1, entryId: ENTRY, title: 'Supplier visit', notes: null, place: 'Office',
    allDay: false, startsAt: '2026-12-20T09:00:00+03:00', endsAt: '2026-12-20T10:00:00+03:00', firstDay: null, lastDay: null,
    teamId: null, company: false, invitees: [OTHER],
  });
});

test('a new entry states whether it is company-wide as a JSON boolean, never read from its absence (0231, C1)', async () => {
  const db = fakeDb(WORKER);
  assert.equal((await calendar(post('calendar', '', { ...MAKE, company: true }), deps(db))).status, 200);
  assert.equal((db.calls[0]!.args[0] as { company: boolean }).company, true);
  for (const company of [undefined, null, 'true', 1]) {
    const d = fakeDb(WORKER);
    const response = await calendar(post('calendar', '', { ...MAKE, company }), deps(d));
    assert.equal(response.status, 400, String(company));
    assert.match(JSON.stringify(await json(response)), /company/);
    assert.equal(d.calls.length, 0);
  }
});

test('an all-day entry states its two days and no moment; a timed one its two moments with their offsets', async () => {
  const db = fakeDb(WORKER);
  const allDay = { ...MAKE, all_day: true, starts_at: null, ends_at: undefined, first_day: '2026-12-20', last_day: '2026-12-21', people: [] };
  assert.equal((await calendar(post('calendar', '', allDay), deps(db))).status, 200);
  const args = db.calls[0]!.args[0] as Record<string, unknown>;
  assert.deepEqual([args['allDay'], args['startsAt'], args['endsAt'], args['firstDay'], args['lastDay'], args['invitees']],
    [true, null, null, '2026-12-20', '2026-12-21', []]);
  const cases: [Record<string, unknown>, string][] = [
    [{ ...MAKE, all_day: 'false' }, 'all_day'],
    [{ ...MAKE, all_day: undefined }, 'all_day'],
    [{ ...MAKE, starts_at: '2026-12-20T09:00:00' }, 'starts_at'],
    [{ ...MAKE, ends_at: undefined }, 'ends_at'],
    [{ ...MAKE, first_day: '2026-12-20' }, 'first_day'],
    [{ ...allDay, first_day: '2026-02-30' }, 'first_day'],
    [{ ...allDay, starts_at: '2026-12-20T09:00:00+03:00' }, 'starts_at'],
    [{ ...MAKE, notes: undefined }, 'notes'],
    [{ ...MAKE, place: undefined }, 'place'],
    [{ ...MAKE, team_id: undefined }, 'team_id'],
    [{ ...MAKE, facility_id: undefined }, 'facility_id'],
    [{ ...MAKE, people: undefined }, 'people'],
    [{ ...MAKE, people: ['someone'] }, 'people[0]'],
    [{ ...MAKE, people: Array.from({ length: 51 }, () => OTHER) }, 'people'],
  ];
  for (const [body, field] of cases) {
    const d = fakeDb(WORKER);
    const response = await calendar(post('calendar', '', body), deps(d));
    assert.equal(response.status, 400, field);
    assert.equal((await json(response))['field'], field);
    assert.deepEqual(d.calls, [], field);
  }
});

test('the entry and its step are the path; a change states its stamp, a cancel its reason, null for none', async () => {
  const db = fakeDb(WORKER);
  for (const [step, body] of [
    ['change', { facility_id: null, decision_id: D1, expected_decision_id: STAMP, ...TIMED, entry_id: CONV }],
    ['invite', { facility_id: null, decision_id: D1, people: [ADMIN] }],
    ['uninvite', { facility_id: null, decision_id: D1, people: [ADMIN] }],
    ['answer', { facility_id: BRANCH, decision_id: D1, answer: 'declined', kind: 'made' }],
    ['cancel', { facility_id: null, decision_id: D1, reason: null }],
  ] as const) {
    assert.equal((await calendar(post('calendar', `/${ENTRY}/${step}`, body), deps(db))).status, 200, step);
  }
  const common = { facilityId: null, decisionId: D1, entryId: ENTRY };
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['changeCalendarEntry', { ...common, expectedDecisionId: STAMP, title: 'Supplier visit', notes: null, place: 'Office',
      allDay: false, startsAt: '2026-12-20T09:00:00+03:00', endsAt: '2026-12-20T10:00:00+03:00', firstDay: null, lastDay: null }],
    ['inviteToCalendarEntry', { ...common, step: 'invite', people: [ADMIN] }],
    ['inviteToCalendarEntry', { ...common, step: 'uninvite', people: [ADMIN] }],
    ['answerCalendarInvitation', { ...common, facilityId: BRANCH, answer: 'declined' }],
    ['cancelCalendarEntry', { ...common, reason: null }],
  ]);
  for (const [step, body, field] of [
    ['change', { facility_id: null, decision_id: D1, expected_decision_id: null, ...TIMED }, 'expected_decision_id'],
    ['invite', { facility_id: null, decision_id: D1, people: [] }, 'people'],
    ['answer', { facility_id: null, decision_id: D1, answer: 'maybe' }, 'answer'],
    ['cancel', { facility_id: null, decision_id: D1 }, 'reason'],
  ] as const) {
    const d = fakeDb(WORKER);
    const response = await calendar(post('calendar', `/${ENTRY}/${step}`, body), deps(d));
    assert.equal(response.status, 400, step);
    assert.equal((await json(response))['field'], field, step);
    assert.deepEqual(d.calls, []);
  }
  const d = fakeDb(WORKER);
  assert.equal((await calendar(post('calendar', `/${ENTRY}/delete`, { decision_id: D1 }), deps(d))).status, 404);
  assert.deepEqual(d.calls, []);
});

test('a calendar is read for two calendar days stated, never defaulted, where the person works', async () => {
  const db = fakeDb(WORKER);
  await calendar(get('calendar', '', `facility_id=${BRANCH}&from=2026-12-01&to=2027-01-01`), deps(db));
  await calendar(get('calendar', `/${ENTRY}`), deps(db));
  await calendar(get('calendar', '/people'), deps(db));
  assert.deepEqual(db.calls.map((c) => [c.method, c.args[0]]), [
    ['myCalendar', { facilityId: BRANCH, from: '2026-12-01', to: '2027-01-01' }],
    ['getCalendarEntry', { facilityId: null, entryId: ENTRY }],
    ['calendarPeople', null],
  ]);
  for (const q of ['from=2026-12-01', 'to=2026-12-02', 'from=2026-12-01T00:00:00Z&to=2026-12-02', 'from=2026-02-30&to=2026-03-02']) {
    const d = fakeDb(WORKER);
    assert.equal((await calendar(get('calendar', '', q), deps(d))).status, 400, q);
    assert.deepEqual(d.calls, [], q);
  }
});

test('a calendar decision retried is already recorded, and a change against a moved stamp is stale', async () => {
  const retried = fakeDb(WORKER, new Refusal('23505', 'decision is already recorded', 'calendar_decision_pkey', null, null, true));
  const r1 = await calendar(post('calendar', '', MAKE), deps(retried));
  assert.equal(r1.status, 409);
  assert.equal((await json(r1))['status'], 'already_recorded');
  const stale = fakeDb(WORKER, new Refusal('23001', 'the entry changed since it was read', 'calendar_entry_stale', null, null, true));
  const r2 = await calendar(post('calendar', `/${ENTRY}/change`, { facility_id: null, decision_id: D1, expected_decision_id: STAMP, ...TIMED }), deps(stale));
  assert.equal(r2.status, 409);
  assert.equal((await json(r2))['status'], 'stale');
});

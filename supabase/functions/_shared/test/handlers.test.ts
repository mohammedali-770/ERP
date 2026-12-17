import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asSessionAnswer, asSignInAnswer, asSignOutAnswer, asViewerAnswer, UnexpectedAnswer,
  type Db, type SessionAnswer, type SignInAnswer, type SignOutAnswer, type ViewerAnswer,
} from '../db.ts';
import { bearerToken, endpoint, parseAllowedOrigins, requestAddress, signInSourceHasher, type Deps } from '../http.ts';
import type { ItemsDb } from '../items-db.ts';
import type { SuppliersDb } from '../suppliers-db.ts';
import type { TransferPricesDb } from '../transfer-prices-db.ts';
import type { StockDb } from '../stock-db.ts';
import type { NotificationsDb } from '../notifications-db.ts';
import type { StockAlertsDb } from '../stock-alerts-db.ts';
import type { PurchaseOrdersDb } from '../purchase-orders-db.ts';
import type { OrderingSetupDb } from '../ordering-setup-db.ts';
import type { BranchOrdersDb } from '../branch-orders-db.ts';
import type { BranchOrderReportsDb } from '../branch-order-reports-db.ts';
import type { ProductionDb } from '../production-db.ts';
import type { LotsDb } from '../lots-db.ts';
import type { PreferencesDb } from '../preferences-db.ts';
import type { RolesDb } from '../roles-db.ts';
import type { CapabilitiesDb } from '../capabilities-db.ts';
import type { ChangeLogDb } from '../change-log-db.ts';
import type { CashPurchasesDb } from '../cash-purchases-db.ts';
import type { HomeDb } from '../home-db.ts';
import type { CostingDb } from '../costing-db.ts';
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
import { session, signIn, signOut, withSession, type Session } from '../handlers.ts';
import type { FacilitiesDb } from '../facilities-db.ts';
import type { TillSalesDb } from '../till-sales-db.ts';

const TOKEN = 'ab'.repeat(32);
const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const ORIGIN = 'https://console.example.test';
const FACILITY = '01936f00-0000-7000-8000-000000000401';
const VIEWER: ViewerAnswer = {
  person: { person_id: CASHIER }, facility_id: null, org_wide: false, facilities: [],
  permissions: ['inventory.items:read'], states: { 'inventory.items': 'pilot' }, brands: [], units: [],
};

/** The items routes, which these tests never reach. */
const itemsNotUsed = notUsed<ItemsDb>('items', {
  listItems: true, getItem: true, itemHistory: true, createItem: true, amendItem: true,
  changeItemStatus: true, addItemUnit: true, retireItemUnit: true, importItems: true,
  itemBarcodeHistory: true, setItemBarcode: true, clearItemBarcode: true, findItemByScan: true,
});

/** The suppliers routes, which these tests never reach either. */
const suppliersNotUsed = notUsed<SuppliersDb>('suppliers', {
  listSuppliers: true, getSupplier: true, supplierHistory: true, itemSuppliers: true, createSupplier: true,
  amendSupplier: true, changeSupplierStatus: true, setSupplierContact: true, addSupplierItem: true,
  amendSupplierItem: true, retireSupplierItem: true, importSuppliers: true,
});

/** The transfer-price routes, which these tests never reach either. */
const transferPricesNotUsed = notUsed<TransferPricesDb>('transfer prices', {
  listTransferPrices: true, itemTransferPrices: true, transferPriceHistory: true, setTransferPrice: true,
  withdrawTransferPrice: true,
});

/** The facilities routes, which these tests never reach either. */
const facilitiesNotUsed = notUsed<FacilitiesDb>('facilities', {
  listFacilities: true, getFacility: true, facilityHistory: true, createFacility: true, amendFacility: true,
  setFacilityArea: true, changeFacilityStatus: true,
});

/** The stock routes, which these tests never reach either. */
const stockNotUsed = notUsed<StockDb>('stock', {
  stockOnHand: true, stockHistory: true, getStockDecision: true, recordStockAdjustment: true,
  recordStockCount: true, reverseStockDecision: true, importOpeningStock: true,
  openingStockImports: true,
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
const productionNotUsed = notUsed<ProductionDb>('production', {
  recipes: true, itemRecipes: true, productionRequirements: true, productionBatches: true, productionYield: true, productionPlan: true, getProductionBatch: true,
  setRecipe: true, withdrawRecipe: true, recordProductionBatch: true, reverseProductionBatch: true,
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

/** A database that records what it was asked and answers what it is told to. */
function fakeDb(answers: {
  signIn?: SignInAnswer;
  session?: SessionAnswer;
  signOut?: SignOutAnswer;
} = {}): Db & { calls: string[]; sources: string[] } {
  const calls: string[] = [];
  const sources: string[] = [];
  return {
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
    ...tillSalesNotUsed,
    ...productionNotUsed,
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
    ...homeNotUsed,
    ...costingNotUsed,
    calls,
    sources,
    async signIn(n, p, source) {
      calls.push(`signIn ${n} ${p}`);
      sources.push(source);
      return answers.signIn ?? { status: 'wrong', attempts_left: 4 };
    },
    async resolveSession(t) {
      calls.push(`resolveSession ${t}`);
      return answers.session ?? { status: 'invalid' };
    },
    async signOut(t) {
      calls.push(`signOut ${t}`);
      return answers.signOut ?? { status: 'invalid' };
    },
    async viewer(person, facility) {
      calls.push(`viewer ${person} ${facility}`);
      return VIEWER;
    },
  };
}

/** What the fake source hasher answers: a fixed 64-hex value, so a test can see it was passed on. */
const SOURCE = 'ab'.repeat(32);
const deps = (db: Db, origins: string[] = [ORIGIN]): Deps => ({
  db, allowedOrigins: new Set(origins), signInSource: async () => SOURCE,
});

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://edge.example.test/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function get(headers: Record<string, string> = {}): Request {
  return new Request('https://edge.example.test/session', { method: 'GET', headers });
}

const bearer = { authorization: `Bearer ${TOKEN}` };

// --- sign-in ---------------------------------------------------------------

test('a correct sign-in returns the database answer, token included, uncached', async () => {
  const answer: SignInAnswer = { status: 'ok', person_id: CASHIER, token: TOKEN, expires_at: '2026-10-03T20:00:00+00:00' };
  const db = fakeDb({ signIn: answer });
  const response = await signIn(post({ employee_number: '1001', pin: '100001' }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), answer);
  assert.equal(response.headers.get('cache-control'), 'no-store', 'a response carrying a token is never cached');
  assert.deepEqual(db.calls, ['signIn 1001 100001']);
});

test('each refusal maps to its own HTTP status, with the database answer unchanged', async () => {
  const cases: Array<[SignInAnswer, number]> = [
    [{ status: 'wrong', attempts_left: 3 }, 401],
    [{ status: 'locked', locked_until: '2026-10-03T08:15:00+00:00' }, 423],
    [{ status: 'disabled' }, 403],
  ];
  for (const [answer, http] of cases) {
    const response = await signIn(post({ employee_number: '1001', pin: '000000' }), deps(fakeDb({ signIn: answer })));
    assert.equal(response.status, http, answer.status);
    assert.deepEqual(await response.json(), answer);
  }
});

test('a throttled source is answered 429, as the database said it', async () => {
  const response = await signIn(post({ employee_number: '1001', pin: '000000' }), deps(fakeDb({ signIn: { status: 'throttled' } })));
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { status: 'throttled' });
});

test('the source handed to the database is the keyed hash, never the address', async () => {
  const db = fakeDb();
  await signIn(post({ employee_number: '1001', pin: '100001' }, { 'x-forwarded-for': '203.0.113.7' }), deps(db));
  assert.deepEqual(db.sources, [SOURCE]);
});

test('CONTROL: with no SIGN_IN_SOURCE_KEY, sign-in answers 503 and asks the database nothing', async () => {
  // Signing in without a source would step round the limit (0171, Q-24).
  const db = fakeDb();
  const response = await signIn(post({ employee_number: '1001', pin: '100001' }), { db, allowedOrigins: new Set([ORIGIN]) });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'not_configured' });
  assert.deepEqual(db.calls, []);
});

test('the source hasher: none without a key of 32 characters; one address, one hash; the first forwarded entry', async () => {
  assert.equal(await signInSourceHasher(undefined), undefined);
  assert.equal(await signInSourceHasher('k'.repeat(31)), undefined);
  const hash = await signInSourceHasher('k'.repeat(32));
  assert.ok(hash !== undefined);
  const from = (headers: Record<string, string>) => hash(new Request('https://edge.example.test/sign-in', { headers }));
  const a = await from({ 'x-forwarded-for': '203.0.113.7' });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(await from({ 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' }), a, 'the first entry, trimmed, is the address');
  assert.notEqual(await from({ 'x-forwarded-for': '203.0.113.8' }), a);
  assert.equal(await from({}), await from({ 'x-forwarded-for': '' }), 'no header shares the empty bucket');
  const other = await signInSourceHasher('j'.repeat(32));
  assert.notEqual(await other!(new Request('https://e.test', { headers: { 'x-forwarded-for': '203.0.113.7' } })), a,
    'another key gives another hash, so the address cannot be read back without the key');
  assert.equal(requestAddress(new Request('https://e.test', { headers: { 'x-forwarded-for': '198.51.100.1, 10.0.0.2' } })), '198.51.100.1');
});

test('a malformed format still reaches the database, which records the attempt', async () => {
  // IAM-008: refusing "12ab" here would answer it without recording it.
  const db = fakeDb();
  const response = await signIn(post({ employee_number: '12ab', pin: '1' }), deps(db));
  assert.equal(response.status, 401);
  assert.deepEqual(db.calls, ['signIn 12ab 1']);
});

test('a body that is not two short strings is refused before the database', async () => {
  for (const body of [
    'not json', '[]', '', { employee_number: 1001, pin: '100001' }, { employee_number: '1001' },
    { employee_number: '1'.repeat(33), pin: '100001' }, 'x'.repeat(2000),
  ]) {
    const db = fakeDb();
    const response = await signIn(post(body), deps(db));
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 40));
    assert.deepEqual(await response.json(), { status: 'malformed' });
    assert.deepEqual(db.calls, []);
  }
});

test('CONTROL: an endless body is abandoned at the limit, not buffered', async () => {
  // Sign-in needs no credential, so a body read whole before its size is checked lets
  // anyone make every call hold the platform's largest body (Codex, PR #31).
  let pulled = 0;
  const chunk = new TextEncoder().encode('x'.repeat(256));
  // Endless as far as a reader that does not stop can tell: it fails only past 64 KiB, so a
  // reader that buffers everything gets an error (a 500) instead of hanging the suite.
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= 64 * 1024) return controller.error(new Error('read past 64 KiB'));
      pulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const db = fakeDb();
  const request = new Request('https://edge.example.test/sign-in', {
    method: 'POST', body: endless, duplex: 'half',
  } as RequestInit);
  const response = await signIn(request, deps(db));
  assert.equal(response.status, 400);
  assert.deepEqual(db.calls, []);
  // At most the limit plus the chunk that crossed it, and what the stream pulled ahead.
  assert.ok(pulled <= 1024 + 4 * chunk.byteLength, `read ${pulled} bytes of an endless body`);
});

test('a declared length over the limit is refused without reading the body', async () => {
  // The body itself is a valid sign-in, so only the declared length can refuse it.
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('{"employee_number":"1001","pin":"100001"}'));
      controller.close();
    },
  });
  const db = fakeDb();
  const request = new Request('https://edge.example.test/sign-in', {
    method: 'POST', body, duplex: 'half', headers: { 'content-length': '5000' },
  } as RequestInit);
  const response = await signIn(request, deps(db));
  assert.equal(response.status, 400);
  assert.deepEqual(db.calls, [], 'the database is never asked');
});

test('a body that is not UTF-8 is malformed', async () => {
  const request = new Request('https://edge.example.test/sign-in', {
    method: 'POST', body: new Uint8Array([0x7b, 0xff, 0x7d]),
  });
  const response = await signIn(request, deps(fakeDb()));
  assert.equal(response.status, 400);
});

test('sign-in takes POST only', async () => {
  const response = await signIn(get(), deps(fakeDb()));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST, OPTIONS');
});

// --- withSession: the actor comes from the session, never the request ---------

test('no bearer token, or a malformed one, is refused without asking the database', async () => {
  for (const headers of [{}, { authorization: 'Basic abc' }, { authorization: 'Bearer short' },
    { authorization: `Bearer ${TOKEN.toUpperCase()}` }, { authorization: `Bearer ${TOKEN} extra` }]) {
    const db = fakeDb();
    const response = await session(get(headers), deps(db));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { status: 'unauthenticated' });
    assert.deepEqual(db.calls, []);
  }
});

test('each refusal the database gives is passed on, and the handler never runs', async () => {
  for (const status of ['invalid', 'ended', 'expired', 'idle', 'disabled'] as const) {
    let ran = false;
    const handler = endpoint(['POST'], withSession(async () => {
      ran = true;
      return { http: 200, body: {} };
    }));
    const response = await handler(post({}, bearer), deps(fakeDb({ session: { status } })));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { status });
    assert.equal(ran, false, status);
  }
});

test('CONTROL: the actor is the person the session names, whatever the body says', async () => {
  // A module handler records decisions with session.personId as the actor. If
  // withSession ever read an actor from the request, a branch worker could name the
  // administrator and act as them.
  let seen: Session | undefined;
  const handler = endpoint(['POST'], withSession(async (_request, s) => {
    seen = s;
    return { http: 200, body: { actor: s.personId } };
  }));
  const db = fakeDb({ session: { status: 'ok', person_id: CASHIER, expires_at: '2026-10-03T20:00:00+00:00' } });
  const response = await handler(
    post({ actor_id: ADMIN, person_id: ADMIN, personId: ADMIN }, { ...bearer, 'x-actor-id': ADMIN }),
    deps(db),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { actor: CASHIER });
  assert.equal(seen?.personId, CASHIER);
  assert.ok(Object.isFrozen(seen), 'a handler cannot swap the person it was given');
  assert.deepEqual(db.calls, [`resolveSession ${TOKEN}`]);
});

test('the session endpoint names the signed-in person, and what the console should show them', async () => {
  const db = fakeDb({ session: { status: 'ok', person_id: CASHIER, expires_at: '2026-10-03T20:00:00+00:00' } });
  const response = await session(get(bearer), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'ok', person_id: CASHIER, expires_at: '2026-10-03T20:00:00+00:00', viewer: VIEWER,
  });
  assert.deepEqual(db.calls, [`resolveSession ${TOKEN}`, `viewer ${CASHIER} null`], 'organisation-wide when no facility is named');
});

test('CONTROL: the viewer is always the session\'s person, at the facility the query names', async () => {
  const db = fakeDb({ session: { status: 'ok', person_id: CASHIER, expires_at: '2026-10-03T20:00:00+00:00' } });
  const request = new Request(`https://edge.example.test/session?facility_id=${FACILITY}&person_id=${ADMIN}`, {
    headers: { ...bearer, 'x-person-id': ADMIN },
  });
  const response = await session(request, deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls.at(-1), `viewer ${CASHIER} ${FACILITY}`);
});

test('a malformed facility is refused before the database is asked for a viewer', async () => {
  const db = fakeDb({ session: { status: 'ok', person_id: CASHIER, expires_at: '2026-10-03T20:00:00+00:00' } });
  const response = await session(new Request('https://edge.example.test/session?facility_id=BR-001', { headers: bearer }), deps(db));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: 'malformed', field: 'facility_id' });
  assert.equal(db.calls.some((c) => c.startsWith('viewer')), false);
});

test('a viewer of the wrong shape is an error, not a menu', () => {
  assert.deepEqual(asViewerAnswer(VIEWER), VIEWER);
  assert.throws(() => asViewerAnswer({ ...VIEWER, permissions: [1] }), UnexpectedAnswer);
  assert.throws(() => asViewerAnswer({ ...VIEWER, states: [] }), UnexpectedAnswer);
  assert.throws(() => asViewerAnswer(null), UnexpectedAnswer);
});

// --- sign-out --------------------------------------------------------------

test('sign-out ends the caller\'s own session, and needs its token', async () => {
  const db = fakeDb({ signOut: { status: 'ok' } });
  const ok = await signOut(post({}, bearer), deps(db));
  assert.equal(ok.status, 200);
  assert.deepEqual(db.calls, [`signOut ${TOKEN}`]);

  const none = await signOut(post({}), deps(fakeDb()));
  assert.equal(none.status, 401);
  const unknown = await signOut(post({}, bearer), deps(fakeDb({ signOut: { status: 'invalid' } })));
  assert.equal(unknown.status, 401);
});

// --- origins ---------------------------------------------------------------

test('an origin not on the list is refused before anything runs', async () => {
  const db = fakeDb();
  const response = await signIn(post({ employee_number: '1001', pin: '100001' }, { origin: 'https://evil.example.test' }), deps(db));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { status: 'origin_refused' });
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.deepEqual(db.calls, [], 'the database is never asked for a refused origin');
});

test('a listed origin is echoed exactly, never as a wildcard, and preflight is answered', async () => {
  const preflight = await signIn(new Request('https://edge.example.test/sign-in', {
    method: 'OPTIONS', headers: { origin: ORIGIN },
  }), deps(fakeDb()));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'authorization, content-type');

  const response = await signIn(post({ employee_number: '1001', pin: '0' }, { origin: ORIGIN }), deps(fakeDb()));
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(response.headers.get('vary'), 'Origin');
});

test('a caller that sends no origin is not a browser and is not refused for it', async () => {
  const response = await signIn(post({ employee_number: '1001', pin: '0' }), deps(fakeDb(), []));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('the allowlist admits exact origins only', () => {
  assert.deepEqual([...parseAllowedOrigins(' https://a.example.test, http://localhost:5173 ,')],
    ['https://a.example.test', 'http://localhost:5173']);
  assert.equal(parseAllowedOrigins(undefined).size, 0);
  assert.equal(parseAllowedOrigins('').size, 0);
  for (const bad of ['*', 'https://a.example.test/', 'https://a.example.test/path', 'a.example.test', 'null']) {
    assert.throws(() => parseAllowedOrigins(bad), /ERP_ALLOWED_ORIGINS/, bad);
  }
});

// --- failures say nothing --------------------------------------------------

test('a database failure is a 500 that names nothing', async () => {
  const db = fakeDb();
  db.signIn = async () => {
    throw Object.assign(new Error('relation "erp.person_credential" does not exist'), { code: '42P01' });
  };
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args.join(' ')); };
  try {
    const response = await signIn(post({ employee_number: '1001', pin: '100001' }), deps(db));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { status: 'error' });
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.doesNotMatch(String(logged[0]), /100001/, 'the PIN is never logged');
});

test('bearerToken reads the scheme case-insensitively and nothing else', () => {
  const r = (h: string) => new Request('https://edge.example.test/', { headers: { authorization: h } });
  assert.equal(bearerToken(r(`bearer ${TOKEN}`)), TOKEN);
  assert.equal(bearerToken(r(`Bearer  ${TOKEN}`)), TOKEN);
  assert.equal(bearerToken(r(`Token ${TOKEN}`)), null);
});

// --- answers from the database are checked ---------------------------------

test('an answer the edge does not know is an error, not a response', () => {
  assert.throws(() => asSignInAnswer({ status: 'ok', person_id: CASHIER }), UnexpectedAnswer, 'ok without a token');
  assert.throws(() => asSignInAnswer({ status: 'maybe' }), UnexpectedAnswer);
  assert.throws(() => asSignInAnswer(null), UnexpectedAnswer);
  assert.throws(() => asSessionAnswer({ status: 'ok' }), UnexpectedAnswer, 'ok without a person');
  assert.throws(() => asSessionAnswer({ status: 'revoked' }), UnexpectedAnswer);
  assert.throws(() => asSignOutAnswer({ status: 'ended' }), UnexpectedAnswer);
});

test('a known answer is passed on with only the fields the edge knows', () => {
  assert.deepEqual(
    asSignInAnswer({ status: 'ok', person_id: CASHIER, token: TOKEN, expires_at: 'x', session_id: 'leak' }),
    { status: 'ok', person_id: CASHIER, token: TOKEN, expires_at: 'x' },
  );
  assert.deepEqual(asSignInAnswer({ status: 'wrong' }), { status: 'wrong' });
  assert.deepEqual(asSignInAnswer({ status: 'wrong', attempts_left: 2 }), { status: 'wrong', attempts_left: 2 });
  assert.deepEqual(asSessionAnswer({ status: 'idle' }), { status: 'idle' });
  assert.deepEqual(asSignOutAnswer({ status: 'ok' }), { status: 'ok' });
});

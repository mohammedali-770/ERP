import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, SessionAnswer } from '../db.ts';
import type { Deps } from '../http.ts';
import type { BooksDb, GlAccountRow } from '../books-db.ts';
import { books } from '../books.ts';
import { Refusal } from '../refusal.ts';

// The chart of accounts over HTTP (0313, ADR-0313).

const TOKEN = 'ab'.repeat(32);
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const D1 = '01936f00-0000-7000-8000-0000000fe131';
const STAMP = '01936f00-0000-7000-8000-0000000fe132';
const ACCOUNT = '01936f00-0000-7000-8000-0000000fe133';
const WH = '01936f00-0000-7000-8000-000000000403';

const ROW: GlAccountRow = {
  gl_account_id: ACCOUNT, code: '6995', sys_key: null, account_type: 'expense', statement_group: 'operating',
  name_en: 'Staff meals', name_ar: 'وجبات الموظفين', active: true, as_of_decision_id: STAMP,
};

type Call = { method: string; person: string; args: unknown[] };

/** A database holding only the session and the books routes: any other route is a TypeError. */
function fakeDb(person: string | null, override: Partial<BooksDb> = {}): Db & { calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: keyof BooksDb) => async (p: string, ...args: unknown[]) => {
    calls.push({ method, person: p, args });
    if (method in override) return (override as Record<string, (...a: unknown[]) => unknown>)[method]!(p, ...args);
    if (method === 'glAccounts') return [ROW];
    if (method === 'glAccountHistory' || method === 'glTrialBalance' || method === 'glAccountLines') return [];
    if (method === 'glJournals' || method === 'glJournalLines' || method === 'glPeriods') return [];
    if (method === 'writeGlJournal' || method === 'reverseGlJournal') return 'JV-2026-0001';
    if (method === 'fixedAssets' || method === 'fixedAssetHistory') return [];
    if (method === 'addFixedAsset') return 'FA-0001';
    if (method === 'bankLines' || method === 'bankLineMatches' || method === 'bankLineSuggestions' || method === 'bankImports') return [];
    if (method === 'bankReconciliation') return null;
    if (method === 'bankLineBookings' || method === 'bankRules') return [];
    if (method === 'vatReturnEntries' || method === 'vatReturns' || method === 'booksCheck'
      || method === 'glBudgets' || method === 'glBranchResults' || method === 'glCashFlow' || method === 'glSupplierBalances' || method === 'glMonthResults') return [];
    if (method === 'vatReturnFigures') return null;
    if (method === 'glExportLines') return [];
    if (method === 'importBankStatement') return { imported: 1, left_out: 0, rows: [{ line: 1, outcome: 'imported' }] };
    if (method === 'recordCustomerInvoice') return 'CI-2026-0001';
    if (method === 'recordCustomerCredit') return 'CN-2026-0001';
    if (method === 'recordCustomerReceipt') return 'RV-2026-0001';
    if (method === 'customers' || method === 'customerHistory' || method === 'customerInvoices' || method === 'customerInvoiceLines'
        || method === 'customerReceipts' || method === 'customerAllocations') return [];
    return undefined;
  };
  const session: SessionAnswer = person === null
    ? { status: 'invalid' }
    : { status: 'ok', person_id: person, expires_at: '2026-12-17T20:00:00+00:00' };
  return {
    calls,
    resolveSession: async () => session,
    glAccounts: record('glAccounts'),
    glAccountHistory: record('glAccountHistory'),
    setGlAccount: record('setGlAccount'),
    switchGlAccount: record('switchGlAccount'),
    glTrialBalance: record('glTrialBalance'),
    glAccountLines: record('glAccountLines'),
    glJournals: record('glJournals'),
    glJournalLines: record('glJournalLines'),
    writeGlJournal: record('writeGlJournal'),
    decideGlJournal: record('decideGlJournal'),
    reverseGlJournal: record('reverseGlJournal'),
    glPeriods: record('glPeriods'),
    decideGlPeriod: record('decideGlPeriod'),
    fixedAssets: record('fixedAssets'),
    fixedAssetHistory: record('fixedAssetHistory'),
    addFixedAsset: record('addFixedAsset'),
    changeFixedAsset: record('changeFixedAsset'),
    disposeFixedAsset: record('disposeFixedAsset'),
    cancelFixedAsset: record('cancelFixedAsset'),
    glExportLines: record('glExportLines'),
    bankLines: record('bankLines'),
    bankLineMatches: record('bankLineMatches'),
    bankLineSuggestions: record('bankLineSuggestions'),
    bankReconciliation: record('bankReconciliation'),
    bankImports: record('bankImports'),
    importBankStatement: record('importBankStatement'),
    matchBankLine: record('matchBankLine'),
    undoBankMatch: record('undoBankMatch'),
    setBankLineAside: record('setBankLineAside'),
    voidBankLine: record('voidBankLine'),
    bankLineBookings: record('bankLineBookings'),
    bankRules: record('bankRules'),
    bookBankLine: record('bookBankLine'),
    unbookBankLine: record('unbookBankLine'),
    setBankRule: record('setBankRule'),
    vatReturnFigures: record('vatReturnFigures'),
    vatReturnEntries: record('vatReturnEntries'),
    vatReturns: record('vatReturns'),
    booksCheck: record('booksCheck'),
    glBudgets: record('glBudgets'),
    setGlBudget: record('setGlBudget'),
    glBranchResults: record('glBranchResults'),
    glMonthResults: record('glMonthResults'),
    glCashFlow: record('glCashFlow'),
    glSupplierBalances: record('glSupplierBalances'),
    fileVatReturn: record('fileVatReturn'),
    payVatReturn: record('payVatReturn'),
    cancelVatReturn: record('cancelVatReturn'),
    customers: record('customers'),
    customerHistory: record('customerHistory'),
    setCustomer: record('setCustomer'),
    customerInvoices: record('customerInvoices'),
    customerInvoiceLines: record('customerInvoiceLines'),
    customerReceipts: record('customerReceipts'),
    customerAllocations: record('customerAllocations'),
    recordCustomerInvoice: record('recordCustomerInvoice'),
    recordCustomerCredit: record('recordCustomerCredit'),
    recordCustomerReceipt: record('recordCustomerReceipt'),
    cancelCustomerRecord: record('cancelCustomerRecord'),
  } as unknown as Db & { calls: Call[] };
}

const deps = (db: Db): Deps => ({ db, allowedOrigins: new Set() });
// deno-lint-ignore no-explicit-any
const json = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
const auth = { authorization: `Bearer ${TOKEN}` };
const url = (path: string) => `https://edge.example.test/functions/v1/books${path}`;
const get = (path: string, headers: Record<string, string> = auth) => new Request(url(path), { method: 'GET', headers });
const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
  new Request(url(path), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const SET = {
  decision_id: D1, code: '6995', account_type: 'expense', statement_group: 'operating', name_en: 'Staff meals',
  name_ar: 'وجبات الموظفين', expected_decision_id: null, reason: null,
};
const SWITCH = { decision_id: D1, active: false, expected_decision_id: STAMP, reason: 'Booked to other expenses.' };

test('CONTROL: an account is set by the signed-in person, whatever the request names, and is the path', async () => {
  const db = fakeDb(ACCOUNTANT);
  const forged = { ...SET, actor_id: CASHIER, gl_account_id: STAMP, facility_id: WH, sys_key: 'AP' };
  const response = await books(post(`/accounts/${ACCOUNT}?actor_id=${CASHIER}`, forged, { ...auth, 'x-person-id': CASHIER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{
    method: 'setGlAccount', person: ACCOUNTANT,
    args: [{ decisionId: D1, glAccountId: ACCOUNT, code: '6995', accountType: 'expense', statementGroup: 'operating',
             nameEn: 'Staff meals', nameAr: 'وجبات الموظفين', expectedDecisionId: null, reason: null }],
  }]);
  assert.equal((await json(response))['decision_id'], D1);
});

test('a switch states on or off as a JSON boolean, its stamp and why', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, SWITCH), deps(db))).status, 200);
  assert.deepEqual(db.calls[0], {
    method: 'switchGlAccount', person: ACCOUNTANT,
    args: [{ decisionId: D1, glAccountId: ACCOUNT, active: false, expectedDecisionId: STAMP, reason: 'Booked to other expenses.' }],
  });
  for (const value of ['false', 0, null]) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, { ...SWITCH, active: value }), deps(bad))).status, 400, String(value));
    assert.deepEqual(bad.calls, []);
  }
  const noStamp = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/switch`, { ...SWITCH, expected_decision_id: null }), deps(noStamp))).status, 400,
    'a switch always names the decision it read');
});

test('the reads are asked as the signed-in person', async () => {
  const db = fakeDb(ACCOUNTANT);
  const list = await books(get(`/accounts?actor_id=${CASHIER}`), deps(db));
  assert.equal(list.status, 200);
  assert.deepEqual((await json(list))['accounts'], [ROW]);
  assert.equal((await books(get(`/accounts/${ACCOUNT}/history`), deps(db))).status, 200);
  assert.deepEqual(db.calls, [
    { method: 'glAccounts', person: ACCOUNTANT, args: [] },
    { method: 'glAccountHistory', person: ACCOUNTANT, args: [ACCOUNT] },
  ]);
});

test('without a session nothing reaches the database', async () => {
  const db = fakeDb(null);
  assert.equal((await books(post(`/accounts/${ACCOUNT}`, SET, {}), deps(db))).status, 401);
  assert.deepEqual(db.calls, []);
});

test('against what and why are stated: a stamp or null, a reason or null, never left out', async () => {
  for (const field of ['expected_decision_id', 'reason', 'decision_id', 'code', 'account_type', 'statement_group', 'name_en', 'name_ar']) {
    const db = fakeDb(ACCOUNTANT);
    const body: Record<string, unknown> = { ...SET };
    delete body[field];
    assert.equal((await books(post(`/accounts/${ACCOUNT}`, body), deps(db))).status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
  for (const [field, value] of [['code', 6995], ['expected_decision_id', 'x'], ['reason', 7]] as const) {
    const db = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/accounts/${ACCOUNT}`, { ...SET, [field]: value }), deps(db))).status, 400, field);
    assert.deepEqual(db.calls, [], field);
  }
});

test('an account that is not a uuid is 400, an unknown path 404', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post('/accounts/6995', SET), deps(db))).status, 400);
  assert.equal((await books(get('/accounts/6995/history'), deps(db))).status, 400);
  assert.deepEqual(db.calls, []);
  assert.equal((await books(get('/ledgers'), deps(fakeDb(ACCOUNTANT)))).status, 404);
  assert.equal((await books(post(`/accounts/${ACCOUNT}/delete`, SET), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('a retry is already_recorded, a moved stamp is stale, and a rule is refused in the route\'s words', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'gl_account_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'this account has changed since it was read', 'gl_account_stale', null, null), 409, 'stale'],
    [new Refusal('23001', 'an account the books book to is never switched off', 'gl_account_is_the_books_own', null, null), 422, 'refused'],
    [new Refusal('23001', 'not permitted', null, null, null), 403, 'forbidden'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { setGlAccount: async () => { throw refusal; } });
    const response = await books(post(`/accounts/${ACCOUNT}`, SET), deps(db));
    assert.equal(response.status, http, status);
    const body = await json(response);
    assert.equal(body['status'], status);
    assert.equal(body['message'], refusal.message);
  }
});

test('the trial balance and an account\'s lines state their period as two calendar days, never defaulted (0314)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const ok1 = await books(get('/trial-balance?from=2026-12-01&to=2027-01-01'), deps(db));
  assert.equal(ok1.status, 200);
  assert.deepEqual((await json(ok1))['accounts'], []);
  const ok2 = await books(get(`/accounts/${ACCOUNT}/lines?from=2026-12-01&to=2027-01-01&facility_id=${WH}`), deps(db));
  assert.equal(ok2.status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.person, c.args]), [
    ['glTrialBalance', ACCOUNTANT, [{ from: '2026-12-01', to: '2027-01-01' }]],
    ['glAccountLines', ACCOUNTANT, [ACCOUNT, { from: '2026-12-01', to: '2027-01-01' }]],
  ]);
  for (const bad of ['', '?from=2026-12-01', '?from=2026-02-30&to=2026-03-01', '?from=2026-12-01T00:00:00Z&to=2027-01-01']) {
    const r = await books(get(`/trial-balance${bad}`), deps(db));
    assert.equal(r.status, 400, bad);
  }
  assert.equal(db.calls.length, 2, 'nothing malformed reaches the database');
  const nope = await books(get(`/accounts/not-a-uuid/lines?from=2026-12-01&to=2027-01-01`), deps(db));
  assert.equal(nope.status, 400);
});

test('a period too long is 0314\'s refusal, answered in its words', async () => {
  const db = fakeDb(ACCOUNTANT, {
    glTrialBalance: async () => { throw new Refusal('23514', 'a period is 1 to 366 days', 'gl_period_is_bounded', null, null); },
  } as Partial<BooksDb>);
  const r = await books(get('/trial-balance?from=2026-01-01&to=2027-06-01'), deps(db));
  assert.equal(r.status, 422);
  assert.equal((await json(r))['constraint'], 'gl_period_is_bounded');
});

// Journals and month close (0317, ADR-0317).

const JOURNAL = '01936f00-0000-7000-8000-0000000fe134';
const REVERSAL = '01936f00-0000-7000-8000-0000000fe135';
const BR = '01936f00-0000-7000-8000-000000000401';
const LINE = { gl_account_id: ACCOUNT, debit_minor: 500, credit_minor: 0, branch_id: BR, supplier_id: null, cost_centre_id: null, memo: null };
const WRITE = {
  decision_id: D1, entry_date: '2026-12-10', memo: 'Accrued rent',
  lines: [LINE, { ...LINE, debit_minor: 0, credit_minor: 500, branch_id: null, memo: 'Rent' }],
};

test('CONTROL: a journal is written by the signed-in person, its lines carrying on only their own fields', async () => {
  const db = fakeDb(ACCOUNTANT);
  const forged = { ...WRITE, actor_id: CASHIER, state: 'posted', facility_id: WH,
    lines: WRITE.lines.map((l) => ({ ...l, amount_minor: 1, line_no: 9, actor_id: CASHIER })) };
  const response = await books(post(`/journals/${JOURNAL}`, forged, { ...auth, 'x-person-id': CASHIER }), deps(db));
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls, [{
    method: 'writeGlJournal', person: ACCOUNTANT,
    args: [{ decisionId: D1, journalId: JOURNAL, entryDate: '2026-12-10', memo: 'Accrued rent', lines: WRITE.lines }],
  }]);
  assert.deepEqual(await json(response), { status: 'ok', decision_id: D1, number: 'JV-2026-0001' });
});

test('a journal line states its halalas as whole JSON numbers and its uuids or null, never left out', async () => {
  const bad: ReadonlyArray<readonly [string, unknown]> = [
    ['debit_minor', '500'], ['debit_minor', 5.5], ['debit_minor', -1], ['credit_minor', undefined],
    ['branch_id', undefined], ['supplier_id', 'x'], ['cost_centre_id', undefined], ['memo', undefined], ['memo', 7],
    ['gl_account_id', null],
  ];
  for (const [field, value] of bad) {
    const db = fakeDb(ACCOUNTANT);
    const line: Record<string, unknown> = { ...LINE, [field]: value };
    if (value === undefined) delete line[field];
    const r = await books(post(`/journals/${JOURNAL}`, { ...WRITE, lines: [line, WRITE.lines[1]] }), deps(db));
    assert.equal(r.status, 400, `${field} ${String(value)}`);
    assert.equal((await json(r))['field'] ?? `lines[0].${field}`, `lines[0].${field}`);
    assert.deepEqual(db.calls, []);
  }
  for (const body of [{ ...WRITE, lines: [] }, { ...WRITE, lines: 'x' }, { ...WRITE, entry_date: '2026-02-30' }, { ...WRITE, memo: 5 }]) {
    const db = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/journals/${JOURNAL}`, body), deps(db))).status, 400);
    assert.deepEqual(db.calls, []);
  }
});

test('a journal\'s step is its path, its reason stated, null for none', async () => {
  for (const [step, kind] of [['post', 'journal_posted'], ['return', 'journal_returned'], ['withdraw', 'journal_withdrawn']] as const) {
    const db = fakeDb(ACCOUNTANT);
    const r = await books(post(`/journals/${JOURNAL}/${step}`, { decision_id: D1, reason: null, kind: 'posted' }), deps(db));
    assert.equal(r.status, 200, step);
    assert.deepEqual(db.calls[0]?.args, [{ decisionId: D1, journalId: JOURNAL, kind, reason: null }]);
    const missing = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/journals/${JOURNAL}/${step}`, { decision_id: D1 }), deps(missing))).status, 400, `${step} no reason`);
    assert.deepEqual(missing.calls, []);
  }
  assert.equal((await books(post(`/journals/${JOURNAL}/approve`, { decision_id: D1, reason: null }), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('a journal is reversed by a new one, named, dated and saying why', async () => {
  const db = fakeDb(ACCOUNTANT);
  const body = { decision_id: D1, reversal_id: REVERSAL, entry_date: '2026-12-11', reason: 'Booked twice.' };
  const r = await books(post(`/journals/${JOURNAL}/reverse`, body), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls[0]?.args, [{ decisionId: D1, journalId: JOURNAL, reversalId: REVERSAL, entryDate: '2026-12-11', reason: 'Booked twice.' }]);
  for (const field of ['reversal_id', 'entry_date', 'reason']) {
    const bad = fakeDb(ACCOUNTANT);
    const b: Record<string, unknown> = { ...body };
    delete b[field];
    assert.equal((await books(post(`/journals/${JOURNAL}/reverse`, b), deps(bad))).status, 400, field);
    assert.deepEqual(bad.calls, []);
  }
});

test('journals are listed by a known state or all, and their lines by the journal in the path', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(get('/journals?state=written'), deps(db))).status, 200);
  assert.equal((await books(get('/journals'), deps(db))).status, 200);
  assert.equal((await books(get(`/journals/${JOURNAL}/lines`), deps(db))).status, 200);
  assert.equal((await books(get('/journals?state=paid'), deps(db))).status, 400);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['glJournals', ['written']], ['glJournals', [null]], ['glJournalLines', [JOURNAL]],
  ]);
});

test('a month is closed or reopened by its first day in the path, its reason stated', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post('/periods/2026-11-01/close', { decision_id: D1, reason: null }), deps(db))).status, 200);
  assert.equal((await books(post('/periods/2026-11-01/reopen', { decision_id: D1, reason: 'Invoice found.' }), deps(db))).status, 200);
  assert.equal((await books(get('/periods'), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['decideGlPeriod', [{ decisionId: D1, month: '2026-11-01', close: true, reason: null }]],
    ['decideGlPeriod', [{ decisionId: D1, month: '2026-11-01', close: false, reason: 'Invoice found.' }]],
    ['glPeriods', []],
  ]);
  for (const path of ['/periods/2026-11-15/close', '/periods/2026-11/close', '/periods/2026-13-01/close']) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(path, { decision_id: D1, reason: null }), deps(bad))).status, 400, path);
    assert.deepEqual(bad.calls, []);
  }
  const noReason = fakeDb(ACCOUNTANT);
  assert.equal((await books(post('/periods/2026-11-01/close', { decision_id: D1 }), deps(noReason))).status, 400);
  assert.equal((await books(post('/periods/2026-11-01/lock', { decision_id: D1, reason: null }), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('a journal retry is already_recorded and a closed month is refused in 0317\'s words', async () => {
  const cases: ReadonlyArray<readonly [Refusal, number, string]> = [
    [new Refusal('23505', 'decision is already recorded', 'gl_journal_decision_pkey', null, null), 409, 'already_recorded'],
    [new Refusal('23001', 'the month of 2026-11-15 is closed', 'gl_month_closed', null, null), 422, 'refused'],
    [new Refusal('23514', 'debits and credits differ by 10 halalas', 'gl_journal_balances', null, null), 422, 'invalid'],
  ];
  for (const [refusal, http, status] of cases) {
    const db = fakeDb(ACCOUNTANT, { writeGlJournal: async () => { throw refusal; } });
    const r = await books(post(`/journals/${JOURNAL}`, WRITE), deps(db));
    assert.equal(r.status, http, status);
    assert.equal((await json(r))['status'], status);
  }
  const period = fakeDb(ACCOUNTANT, { decideGlPeriod: async () => {
    throw new Refusal('23505', 'decision is already recorded', 'gl_period_decision_pkey', null, null); } });
  assert.equal((await books(post('/periods/2026-11-01/close', { decision_id: D1, reason: null }), deps(period))).status, 409);
});

// The fixed asset register (0318, ADR-0319).

const ASSET = '01936f00-0000-7000-8000-0000000fe134';
const FA = '01936f00-0000-7000-8000-000000000404';
const CASH = '01936f00-0000-7000-8000-0000000fe135';
const ADD = {
  decision_id: D1, name: 'Oven', category: 'kitchen', facility_id: FA, acquired_on: '2026-10-01', cost_minor: 120000,
  vat_minor: 18000, salvage_minor: 0, life_months: 60, funding: 'paid', paid_account_id: CASH, supplier_id: null,
  opening_accum_minor: 0, maintenance_asset_id: null, invoice_no: 'INV-9', notes: null,
};

test('CONTROL: an asset is added by the signed-in person, whatever the request names, and is the path', async () => {
  const db = fakeDb(ACCOUNTANT);
  const r = await books(post(`/fixed-assets/${ASSET}`, { ...ADD, actor_id: CASHIER, fixed_asset_id: STAMP, status: 'disposed' }), deps(db));
  assert.equal(r.status, 200);
  assert.equal((await json(r))['code'], 'FA-0001');
  assert.deepEqual(db.calls, [{ method: 'addFixedAsset', person: ACCOUNTANT, args: [{
    decisionId: D1, fixedAssetId: ASSET, name: 'Oven', category: 'kitchen', facilityId: FA, acquiredOn: '2026-10-01',
    costMinor: 120000, vatMinor: 18000, salvageMinor: 0, lifeMonths: 60, funding: 'paid', paidAccountId: CASH, supplierId: null,
    openingAccumMinor: 0, maintenanceAssetId: null, invoiceNo: 'INV-9', notes: null,
  }] }]);
});

test('an asset\'s money is whole JSON numbers, its life a JSON integer, and every none is stated', async () => {
  const bad: ReadonlyArray<Record<string, unknown>> = [
    { cost_minor: '120000' }, { cost_minor: 1200.5 }, { vat_minor: -1 }, { life_months: '60' }, { life_months: 6.5 },
    { acquired_on: '2026-02-30' }, { facility_id: undefined }, { supplier_id: undefined }, { notes: undefined },
    { paid_account_id: 'cash' },
  ];
  for (const change of bad) {
    const db = fakeDb(ACCOUNTANT);
    const body = { ...ADD, ...change };
    const r = await books(post(`/fixed-assets/${ASSET}`, JSON.stringify(body)), deps(db));
    assert.equal(r.status, 400, JSON.stringify(change));
    assert.deepEqual(db.calls, []);
  }
});

test('a change, a disposal and a cancellation are paths, each stating its stamp', async () => {
  const db = fakeDb(ACCOUNTANT);
  const change = { decision_id: D1, name: 'Big oven', facility_id: null, salvage_minor: 1000, life_months: 48,
    maintenance_asset_id: null, invoice_no: null, notes: null, expected_decision_id: STAMP };
  const dispose = { decision_id: D1, disposed_on: '2026-12-01', proceeds_minor: 0, proceeds_account_id: null,
    reason: 'Scrapped', expected_decision_id: STAMP };
  assert.equal((await books(post(`/fixed-assets/${ASSET}/change`, change), deps(db))).status, 200);
  assert.equal((await books(post(`/fixed-assets/${ASSET}/dispose`, dispose), deps(db))).status, 200);
  assert.equal((await books(post(`/fixed-assets/${ASSET}/cancel`, { decision_id: D1, reason: 'Twice', expected_decision_id: STAMP }), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => c.method), ['changeFixedAsset', 'disposeFixedAsset', 'cancelFixedAsset']);
  assert.deepEqual(db.calls[1]!.args, [{ decisionId: D1, fixedAssetId: ASSET, expectedDecisionId: STAMP, disposedOn: '2026-12-01',
    proceedsMinor: 0, proceedsAccountId: null, reason: 'Scrapped' }]);
  const noStamp = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/fixed-assets/${ASSET}/cancel`, { decision_id: D1, reason: 'Twice' }), deps(noStamp))).status, 400);
  assert.deepEqual(noStamp.calls, []);
  assert.equal((await books(post(`/fixed-assets/${ASSET}/sell`, dispose), deps(fakeDb(ACCOUNTANT)))).status, 404);
});

test('the register and an asset\'s history are read; a retry and a stale stamp answer as such', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(get('/fixed-assets'), deps(db))).status, 200);
  assert.equal((await books(get(`/fixed-assets/${ASSET}/history`), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['fixedAssets', []], ['fixedAssetHistory', [ASSET]]]);
  const retry = fakeDb(ACCOUNTANT, { addFixedAsset: async () => {
    throw new Refusal('23505', 'decision is already recorded', 'fixed_asset_decision_pkey', null, null); } });
  const r = await books(post(`/fixed-assets/${ASSET}`, ADD), deps(retry));
  assert.equal(r.status, 409);
  assert.equal((await json(r))['status'], 'already_recorded');
  const stale = fakeDb(ACCOUNTANT, { cancelFixedAsset: async () => {
    throw new Refusal('23001', 'this asset has changed since it was read', 'fixed_asset_stale', null, null); } });
  const s = await books(post(`/fixed-assets/${ASSET}/cancel`, { decision_id: D1, reason: 'x', expected_decision_id: STAMP }), deps(stale));
  assert.equal(s.status, 409);
  assert.equal((await json(s))['status'], 'stale');
});

// The bank statement (0319, ADR-0320).

const IMPORT = '01936f00-0000-7000-8000-0000000fe136';
const BANK_LINE = '01936f00-0000-7000-8000-0000000fe137';
const PAYMENT = '01936f00-0000-7000-8000-0000000fe138';
const BANK_ROW = {
  line: 1, date: '2026-12-10', direction: 'out', amount_minor: 460000, description: 'Transfer', reference: 'TRF-1',
  beneficiary: null, balance_minor: -2500, keep: false,
};
const STATEMENT = { gl_account_id: ACCOUNT, file_name: 'dec.csv', file_sha256: 'ab'.repeat(32), kept_reason: null, rows: [BANK_ROW] };

test('CONTROL: a statement is imported by the signed-in person, each row carrying on only its own fields', async () => {
  const db = fakeDb(ACCOUNTANT);
  const r = await books(post(`/bank/imports/${IMPORT}`,
    { ...STATEMENT, actor_id: CASHIER, rows: [{ ...BANK_ROW, line_id: STAMP, kept: true }] }), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(await json(r), { status: 'ok', import_id: IMPORT, imported: 1, left_out: 0, rows: [{ line: 1, outcome: 'imported' }] });
  assert.deepEqual(db.calls, [{ method: 'importBankStatement', person: ACCOUNTANT, args: [{
    importId: IMPORT, glAccountId: ACCOUNT, fileName: 'dec.csv', fileSha256: 'ab'.repeat(32), keptReason: null, rows: [BANK_ROW],
  }] }]);
});

test('a row\'s amounts are whole JSON numbers and every none is stated; the file is named by its SHA-256', async () => {
  const bad: ReadonlyArray<Record<string, unknown>> = [
    { rows: [] }, { rows: [{ ...BANK_ROW, amount_minor: '460000' }] }, { rows: [{ ...BANK_ROW, amount_minor: 4600.5 }] },
    { rows: [{ ...BANK_ROW, balance_minor: undefined }] }, { rows: [{ ...BANK_ROW, reference: undefined }] },
    { rows: [{ ...BANK_ROW, keep: 'false' }] }, { rows: [{ ...BANK_ROW, line: '1' }] }, { rows: [{ ...BANK_ROW, date: 20261210 }] },
    { file_sha256: 'AB'.repeat(32) }, { kept_reason: undefined }, { gl_account_id: 'bank' },
  ];
  for (const change of bad) {
    const db = fakeDb(ACCOUNTANT);
    const r = await books(post(`/bank/imports/${IMPORT}`, JSON.stringify({ ...STATEMENT, ...change })), deps(db));
    assert.equal(r.status, 400, JSON.stringify(change));
    assert.deepEqual(db.calls, []);
  }
});

test('the rows that cannot be read reach the person by their lines', async () => {
  const db = fakeDb(ACCOUNTANT, { importBankStatement: async () => {
    throw new Refusal('23514', 'the statement has rows that cannot be read', 'bank_statement_rows_are_valid',
      'line 1: date; line 2: amount', null, true); } });
  const r = await books(post(`/bank/imports/${IMPORT}`, STATEMENT), deps(db));
  assert.equal(r.status, 422);
  assert.equal((await json(r))['detail'], 'line 1: date; line 2: amount');
});

test('a match, an undoing, setting aside and voiding are paths; a retry answers as one', async () => {
  const db = fakeDb(ACCOUNTANT);
  const ok = async (path: string, body: unknown) => (await books(post(path, body), deps(db))).status;
  assert.equal(await ok(`/bank/lines/${BANK_LINE}/match`, { decision_id: D1, payment_kind: 'request_paid', payment_id: PAYMENT }), 200);
  assert.equal(await ok(`/bank/matches/${STAMP}/undo`, { decision_id: D1, reason: 'Wrong supplier' }), 200);
  assert.equal(await ok(`/bank/lines/${BANK_LINE}/aside`, { decision_id: D1, aside: true, reason: 'Bank fee' }), 200);
  assert.equal(await ok(`/bank/lines/${BANK_LINE}/void`, { decision_id: D1, reason: 'Wrong account' }), 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['matchBankLine', [{ decisionId: D1, lineId: BANK_LINE, paymentKind: 'request_paid', paymentId: PAYMENT }]],
    ['undoBankMatch', [{ decisionId: D1, matchId: STAMP, reason: 'Wrong supplier' }]],
    ['setBankLineAside', [{ decisionId: D1, lineId: BANK_LINE, aside: true, reason: 'Bank fee' }]],
    ['voidBankLine', [{ decisionId: D1, lineId: BANK_LINE, reason: 'Wrong account' }]],
  ]);
  const strict = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/bank/lines/${BANK_LINE}/aside`, { decision_id: D1, aside: 'yes', reason: null }), deps(strict))).status, 400);
  assert.equal((await books(post(`/bank/lines/${BANK_LINE}/aside`, { decision_id: D1, aside: false }), deps(strict))).status, 400);
  assert.equal((await books(post(`/bank/lines/${BANK_LINE}/delete`, { decision_id: D1 }), deps(strict))).status, 404);
  assert.deepEqual(strict.calls, []);
  const retry = fakeDb(ACCOUNTANT, { matchBankLine: async () => {
    throw new Refusal('23505', 'decision is already recorded', 'bank_line_decision_pkey', null, null); } });
  const r = await books(post(`/bank/lines/${BANK_LINE}/match`, { decision_id: D1, payment_kind: 'request_paid', payment_id: PAYMENT }), deps(retry));
  assert.equal(r.status, 409);
  assert.equal((await json(r))['status'], 'already_recorded');
});

test('lines, a month\'s reconciliation, matches, suggestions and imports are read, their periods stated', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string) => (await books(get(path), deps(db))).status;
  assert.equal(await status(`/bank/lines?account=${ACCOUNT}&from=2026-12-01&to=2027-01-01`), 200);
  assert.equal(await status(`/bank/reconciliation?account=${ACCOUNT}&month=2026-12-01`), 200);
  assert.equal(await status(`/bank/lines/${BANK_LINE}/matches`), 200);
  assert.equal(await status(`/bank/lines/${BANK_LINE}/suggestions`), 200);
  assert.equal(await status('/bank/imports'), 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['bankLines', [ACCOUNT, { from: '2026-12-01', to: '2027-01-01' }]],
    ['bankReconciliation', [ACCOUNT, '2026-12-01']],
    ['bankLineMatches', [BANK_LINE]],
    ['bankLineSuggestions', [BANK_LINE]],
    ['bankImports', []],
  ]);
  const strict = fakeDb(ACCOUNTANT);
  for (const path of [`/bank/lines?account=${ACCOUNT}&from=2026-12-01`, `/bank/lines?from=2026-12-01&to=2027-01-01`,
    `/bank/reconciliation?account=${ACCOUNT}&month=2026-12-05`, `/bank/reconciliation?account=${ACCOUNT}`]) {
    assert.equal((await books(get(path), deps(strict))).status, 400, path);
  }
  assert.deepEqual(strict.calls, []);
});

// Bank lines booked to an account, and rules (0327, ADR-0328).

test('a line booked, a booking taken back and a rule set are paths, each field stated; a retry answers as one', async () => {
  const db = fakeDb(ACCOUNTANT);
  const ok = async (path: string, body: unknown) => (await books(post(path, body), deps(db))).status;
  assert.equal(await ok(`/bank/lines/${BANK_LINE}/book`, { decision_id: D1, gl_account_id: ACCOUNT, note: null, actor_id: CASHIER }), 200);
  assert.equal(await ok(`/bank/bookings/${STAMP}/undo`, { decision_id: D1, reason: 'Not a fee' }), 200);
  assert.equal(await ok(`/bank/rules/${STAMP}`, {
    decision_id: D1, contains: 'Transfer fee', direction: 'out', gl_account_id: ACCOUNT, active: true, expected_decision_id: null,
  }), 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.person, c.args]), [
    ['bookBankLine', ACCOUNTANT, [{ decisionId: D1, lineId: BANK_LINE, glAccountId: ACCOUNT, note: null }]],
    ['unbookBankLine', ACCOUNTANT, [{ decisionId: D1, bookingId: STAMP, reason: 'Not a fee' }]],
    ['setBankRule', ACCOUNTANT, [{
      decisionId: D1, ruleId: STAMP, contains: 'Transfer fee', direction: 'out', glAccountId: ACCOUNT, active: true,
      expectedDecisionId: null,
    }]],
  ]);
  const strict = fakeDb(ACCOUNTANT);
  const bad = async (path: string, body: unknown) => (await books(post(path, body), deps(strict))).status;
  assert.equal(await bad(`/bank/lines/${BANK_LINE}/book`, { decision_id: D1, gl_account_id: ACCOUNT }), 400, 'a note is stated');
  assert.equal(await bad(`/bank/rules/${STAMP}`, {
    decision_id: D1, contains: 'fee', direction: 'out', gl_account_id: ACCOUNT, active: 'yes', expected_decision_id: null,
  }), 400, 'on or off is a JSON boolean');
  assert.equal(await bad(`/bank/rules/${STAMP}`, {
    decision_id: D1, contains: 'fee', direction: 'out', gl_account_id: ACCOUNT, active: true,
  }), 400, 'the stamp is stated, null for a new rule');
  assert.deepEqual(strict.calls, []);
  const retry = fakeDb(ACCOUNTANT, { bookBankLine: async () => {
    throw new Refusal('23505', 'decision is already recorded', 'bank_booking_decision_pkey', null, null); } });
  const r = await books(post(`/bank/lines/${BANK_LINE}/book`, { decision_id: D1, gl_account_id: ACCOUNT, note: 'fee' }), deps(retry));
  assert.equal(r.status, 409);
  assert.equal((await json(r))['status'], 'already_recorded');
  const stale = fakeDb(ACCOUNTANT, { setBankRule: async () => {
    throw new Refusal('23001', 'the rule changed since it was read', 'bank_rule_stale', null, null); } });
  const s2 = await books(post(`/bank/rules/${STAMP}`, {
    decision_id: D1, contains: 'fee', direction: 'any', gl_account_id: ACCOUNT, active: false, expected_decision_id: D1,
  }), deps(stale));
  assert.equal((await json(s2))['status'], 'stale');
});

test('the rules and a line\'s bookings are read', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(get('/bank/rules'), deps(db))).status, 200);
  assert.equal((await books(get(`/bank/lines/${BANK_LINE}/bookings`), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['bankRules', []], ['bankLineBookings', [BANK_LINE]]]);
});

// The VAT return recorded as filed and paid (0328, ADR-0329).

test('a return is filed, paid and cancelled by its path, each day calendar text and each reference stated', async () => {
  const db = fakeDb(ACCOUNTANT);
  const ok = async (path: string, body: unknown) => (await books(post(path, body), deps(db))).status;
  assert.equal(await ok(`/vat/returns/${STAMP}`, { decision_id: D1, from: '2026-10-01', to: '2027-01-01', filed_on: '2027-01-20', reference: null }), 200);
  assert.equal(await ok(`/vat/returns/${STAMP}/pay`, { decision_id: D1, paid_on: '2027-01-25', gl_account_id: ACCOUNT, reference: 'SADAD-1' }), 200);
  assert.equal(await ok(`/vat/returns/${STAMP}/cancel`, { decision_id: D1, reason: 'Filed again' }), 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['fileVatReturn', [{ decisionId: D1, vatReturnId: STAMP, from: '2026-10-01', to: '2027-01-01', filedOn: '2027-01-20', reference: null }]],
    ['payVatReturn', [{ decisionId: D1, vatReturnId: STAMP, paidOn: '2027-01-25', glAccountId: ACCOUNT, reference: 'SADAD-1' }]],
    ['cancelVatReturn', [{ decisionId: D1, vatReturnId: STAMP, reason: 'Filed again' }]],
  ]);
  const strict = fakeDb(ACCOUNTANT);
  const bad = async (path: string, body: unknown) => (await books(post(path, body), deps(strict))).status;
  assert.equal(await bad(`/vat/returns/${STAMP}`, { decision_id: D1, from: '2026-10-01', to: '2027-01-01', filed_on: '2027-01-20' }), 400,
    'a reference is stated, null for none');
  assert.equal(await bad(`/vat/returns/${STAMP}`, { decision_id: D1, from: '2026-10-01', to: '2027-01-01', reference: null }), 400,
    'the day filed is stated, never today');
  assert.equal(await bad(`/vat/returns/${STAMP}/pay`, { decision_id: D1, paid_on: '2027-02-30', gl_account_id: ACCOUNT, reference: null }), 400);
  assert.equal(await bad(`/vat/returns/${STAMP}/send`, { decision_id: D1 }), 404, 'nothing is sent to ZATCA');
  assert.deepEqual(strict.calls, []);
  const retry = fakeDb(ACCOUNTANT, { fileVatReturn: async () => {
    throw new Refusal('23505', 'decision is already recorded', 'vat_return_decision_pkey', null, null); } });
  const r = await books(post(`/vat/returns/${STAMP}`, { decision_id: D1, from: '2026-10-01', to: '2027-01-01', filed_on: '2027-01-20', reference: null }),
    deps(retry));
  assert.equal((await json(r))['status'], 'already_recorded');
});

test('a period\'s VAT figures and entries are read for stated days, and the returns', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string) => (await books(get(path), deps(db))).status;
  assert.equal(await status('/vat/figures?from=2026-10-01&to=2027-01-01'), 200);
  assert.equal(await status('/vat/entries?from=2026-10-01&to=2027-01-01'), 200);
  assert.equal(await status('/vat/returns'), 200);
  assert.equal(await status('/vat/figures?from=2026-10-01'), 400);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['vatReturnFigures', [{ from: '2026-10-01', to: '2027-01-01' }]],
    ['vatReturnEntries', [{ from: '2026-10-01', to: '2027-01-01' }]],
    ['vatReturns', []],
  ]);
});

test('the books check reads a month stated by its first day as calendar text, never defaulted (0329)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string) => (await books(get(path), deps(db))).status;
  assert.equal(await status('/check?month=2026-11-01'), 200);
  assert.equal(await status('/check'), 400);
  assert.equal(await status('/check?month=2026-11'), 400);
  assert.equal(await status('/check?month=2026-02-30'), 400);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['booksCheck', ['2026-11-01']]]);
});

test('results by branch, the cash flow and suppliers\' balances read a stated period or day, never defaulted (0330)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string) => (await books(get(path), deps(db))).status;
  assert.equal(await status('/branch-results?from=2026-11-01&to=2026-12-01'), 200);
  assert.equal(await status('/cash-flow?from=2026-11-01&to=2026-12-01'), 200);
  assert.equal(await status('/supplier-balances?on=2026-11-30'), 200);
  assert.equal(await status('/branch-results?from=2026-11-01'), 400);
  assert.equal(await status('/cash-flow?to=2026-12-01'), 400);
  assert.equal(await status('/supplier-balances'), 400);
  assert.equal(await status('/supplier-balances?on=2026-02-30'), 400);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['glBranchResults', [{ from: '2026-11-01', to: '2026-12-01' }]],
    ['glCashFlow', [{ from: '2026-11-01', to: '2026-12-01' }]],
    ['glSupplierBalances', ['2026-11-30']],
  ]);
});

test('the dashboard\'s months read a stated period, never defaulted (0332)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string) => (await books(get(path), deps(db))).status;
  assert.equal(await status('/month-results?from=2026-01-01&to=2026-12-18'), 200);
  assert.equal(await status('/month-results?from=2026-01-01'), 400);
  assert.equal(await status('/month-results?from=2026-01-01&to=2026-02-30'), 400);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['glMonthResults', [{ from: '2026-01-01', to: '2026-12-18' }]]]);
});

test('the profit plan reads a year from its path and sets twelve months stated whole (0331)', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (r: Request) => (await books(r, deps(db))).status;
  const months = [100000, null, 0, null, null, null, null, null, null, null, null, 5];
  const body = { decision_id: ACCOUNT, branch_id: null, months, expected_decision_id: null, reason: null };
  assert.equal(await status(get('/budgets/2027')), 200);
  assert.equal(await status(get(`/budgets/2027/branches/${ACCOUNT}`)), 200);
  assert.equal(await status(get('/budgets/27')), 400);
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, body)), 200);
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, { ...body, months: months.slice(1) })), 400, 'eleven months');
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, { ...body, months: ['100', ...months.slice(1)] })), 400, 'text');
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, { ...body, months: [1.5, ...months.slice(1)] })), 400, 'a fraction');
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, { ...body, months: [-1, ...months.slice(1)] })), 400, 'less than nothing');
  const { branch_id: _b, ...noBranch } = body;
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, noBranch)), 400, 'the place is stated, never read as the company');
  const { expected_decision_id: _e, ...noStamp } = body;
  assert.equal(await status(post(`/budgets/2027/accounts/${ACCOUNT}`, noStamp)), 400, 'the stamp is stated');
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['glBudgets', [2027, null]],
    ['glBudgets', [2027, ACCOUNT]],
    ['setGlBudget', [{ decisionId: ACCOUNT, year: 2027, glAccountId: ACCOUNT, branchId: null, months, expectedDecisionId: null, reason: null }]],
  ]);
});

// Every line of a period, for the auditor (0320, ADR-0321).

test('the export reads a stated period as the signed-in person, never the edge\'s today', async () => {
  const db = fakeDb(ACCOUNTANT);
  const r = await books(get('/export?from=2026-12-01&to=2027-01-01&actor_id=' + CASHIER), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls, [{ method: 'glExportLines', person: ACCOUNTANT, args: [{ from: '2026-12-01', to: '2027-01-01' }] }]);
  const strict = fakeDb(ACCOUNTANT);
  for (const q of ['?from=2026-12-01', '?to=2027-01-01', '?from=2026-02-30&to=2026-03-01']) {
    assert.equal((await books(get('/export' + q), deps(strict))).status, 400, q);
  }
  assert.equal((await books(post('/export', {}), deps(strict))).status, 404);
  assert.deepEqual(strict.calls, []);
});

test('a statement of 3000 full rows, and a journal of 200 full lines, fit their bodies: never the 8 KiB a form is', async () => {
  const full = { ...BANK_ROW, description: 'و'.repeat(200), reference: 'R'.repeat(60), beneficiary: 'ب'.repeat(80) };
  const rows = Array.from({ length: 3000 }, (_, i) => ({ ...full, line: i + 1 }));
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/bank/imports/${IMPORT}`, { ...STATEMENT, rows }), deps(db))).status, 200);
  const lines = Array.from({ length: 200 }, (_, i) => ({ ...LINE, debit_minor: i % 2 === 0 ? 500 : 0, credit_minor: i % 2 === 0 ? 0 : 500,
    memo: 'م'.repeat(100) }));
  const journal = fakeDb(ACCOUNTANT);
  assert.equal((await books(post(`/journals/${JOURNAL}`, { ...WRITE, lines }), deps(journal))).status, 200);
});

// Customers who buy on credit (0326, ADR-0327).

const CUSTOMER = '01936f00-0000-7000-8000-0000000fe140';
const INVOICE = '01936f00-0000-7000-8000-0000000fe141';
const CREDIT = '01936f00-0000-7000-8000-0000000fe142';
const RECEIPT = '01936f00-0000-7000-8000-0000000fe143';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const CUSTOMER_SET = {
  decision_id: D1, name: 'Gulf Catering Co', vat_number: '300000000000003', cr_number: null, address: null, credit_days: 30,
  credit_limit_minor: 5000000, active: true, expected_decision_id: null,
};
const CLINE = { description: 'Lunch boxes', quantity: '2', unit_price_minor: 10000, vat_rate_bp: 1500 };
const INVOICE_BODY = {
  customer_id: CUSTOMER, invoice_date: '2026-12-10', due_date: null, branch_id: BRANCH, gl_account_id: null, einvoice_no: 'EI-1',
  notes: null, lines: [CLINE],
};
const RECEIPT_BODY = {
  customer_id: CUSTOMER, receipt_date: '2026-12-15', amount_minor: 20000, gl_account_id: ACCOUNT, reference: 'TRF-1', notes: null,
  allocations: [{ invoice_id: INVOICE, amount_minor: 20000 }],
};

test('CONTROL: a customer is set by the signed-in person, stated whole, and no contact crosses', async () => {
  const db = fakeDb(ACCOUNTANT);
  const r = await books(post(`/customers/${CUSTOMER}`,
    { ...CUSTOMER_SET, actor_id: CASHIER, phone: '0500000000', email: 'a@b.test', contact_name: 'Sara' }), deps(db));
  assert.equal(r.status, 200);
  assert.deepEqual(db.calls, [{ method: 'setCustomer', person: ACCOUNTANT, args: [{
    decisionId: D1, customerId: CUSTOMER, name: 'Gulf Catering Co', vatNumber: '300000000000003', crNumber: null, address: null,
    creditDays: 30, creditLimitMinor: 5000000, active: true, expectedDecisionId: null,
  }] }]);
  for (const change of [{ credit_days: '30' }, { credit_limit_minor: 50.5 }, { active: 'true' }, { vat_number: undefined },
                        { expected_decision_id: undefined }, { credit_days: undefined }]) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/customers/${CUSTOMER}`, JSON.stringify({ ...CUSTOMER_SET, ...change })), deps(bad))).status,
      400, JSON.stringify(change));
    assert.deepEqual(bad.calls, []);
  }
});

test('the customer list states its day, never the edge\'s today', async () => {
  const db = fakeDb(ACCOUNTANT);
  assert.equal((await books(get('/customers'), deps(db))).status, 400);
  assert.equal((await books(get('/customers?day=2026-12-17'), deps(db))).status, 200);
  assert.equal((await books(get(`/customers/${CUSTOMER}/history`), deps(db))).status, 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [['customers', ['2026-12-17']], ['customerHistory', [CUSTOMER]]]);
});

test('an invoice\'s lines carry on only their four fields, quantities as text; every none is stated', async () => {
  const db = fakeDb(ACCOUNTANT);
  const r = await books(post(`/customer-invoices/${INVOICE}`,
    { ...INVOICE_BODY, lines: [{ ...CLINE, amount_minor: 1, vat_minor: 999 }], total_minor: 1 }), deps(db));
  assert.equal(r.status, 200);
  assert.equal((await json(r))['number'], 'CI-2026-0001');
  assert.deepEqual(db.calls[0]!.args, [{
    invoiceId: INVOICE, customerId: CUSTOMER, invoiceDate: '2026-12-10', dueDate: null, branchId: BRANCH, glAccountId: null,
    einvoiceNo: 'EI-1', notes: null, lines: [CLINE],
  }]);
  for (const change of [{ lines: [{ ...CLINE, quantity: 2 }] }, { lines: [{ ...CLINE, unit_price_minor: '10000' }] }, { lines: [] },
                        { due_date: undefined }, { branch_id: undefined }, { einvoice_no: undefined }, { invoice_date: '2026-02-30' }]) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/customer-invoices/${INVOICE}`, JSON.stringify({ ...INVOICE_BODY, ...change })), deps(bad))).status,
      400, JSON.stringify(change));
    assert.deepEqual(bad.calls, []);
  }
});

test('a credit note, money received and cancelling are paths, each saying what it states', async () => {
  const db = fakeDb(ACCOUNTANT);
  const status = async (path: string, body: unknown) => (await books(post(path, body), deps(db))).status;
  assert.equal(await status(`/customer-invoices/${INVOICE}/credits/${CREDIT}`,
    { credit_date: '2026-12-16', einvoice_no: null, reason: 'Short delivered', lines: [CLINE] }), 200);
  assert.equal(await status(`/customer-receipts/${RECEIPT}`, { ...RECEIPT_BODY, allocations: [{ invoice_id: INVOICE, amount_minor: 20000, x: 1 }] }), 200);
  assert.equal(await status(`/customer-invoices/${INVOICE}/cancel`, { decision_id: D1, reason: 'Entered twice' }), 200);
  assert.equal(await status(`/customer-receipts/${RECEIPT}/cancel`, { decision_id: D1, reason: 'Bounced' }), 200);
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['recordCustomerCredit', [{ creditId: CREDIT, invoiceId: INVOICE, creditDate: '2026-12-16', einvoiceNo: null,
                                reason: 'Short delivered', lines: [CLINE] }]],
    ['recordCustomerReceipt', [{ receiptId: RECEIPT, customerId: CUSTOMER, receiptDate: '2026-12-15', amountMinor: 20000,
                                 glAccountId: ACCOUNT, reference: 'TRF-1', notes: null,
                                 allocations: [{ invoice_id: INVOICE, amount_minor: 20000 }] }]],
    ['cancelCustomerRecord', [{ decisionId: D1, invoiceId: INVOICE, receiptId: null, reason: 'Entered twice' }]],
    ['cancelCustomerRecord', [{ decisionId: D1, invoiceId: null, receiptId: RECEIPT, reason: 'Bounced' }]],
  ]);
  for (const change of [{ allocations: undefined }, { amount_minor: '20000' }, { reference: undefined },
                        { allocations: [{ invoice_id: 'x', amount_minor: 1 }] }]) {
    const bad = fakeDb(ACCOUNTANT);
    assert.equal((await books(post(`/customer-receipts/${RECEIPT}`, JSON.stringify({ ...RECEIPT_BODY, ...change })), deps(bad))).status,
      400, JSON.stringify(change));
    assert.deepEqual(bad.calls, []);
  }
});

test('invoices and receipts are read of one customer or all; a retry and a refusal answer in 0326\'s words', async () => {
  const db = fakeDb(ACCOUNTANT);
  for (const path of ['/customer-invoices', `/customer-invoices?customer=${CUSTOMER}`, `/customer-invoices/${INVOICE}/lines`,
                      `/customer-invoices/${INVOICE}/allocations`, `/customer-receipts`, `/customer-receipts/${RECEIPT}/allocations`]) {
    assert.equal((await books(get(path), deps(db))).status, 200, path);
  }
  assert.deepEqual(db.calls.map((c) => [c.method, c.args]), [
    ['customerInvoices', [null]], ['customerInvoices', [CUSTOMER]], ['customerInvoiceLines', [INVOICE]],
    ['customerAllocations', [{ invoiceId: INVOICE, receiptId: null }]], ['customerReceipts', [null]],
    ['customerAllocations', [{ invoiceId: null, receiptId: RECEIPT }]],
  ]);
  const retry = fakeDb(ACCOUNTANT, { recordCustomerInvoice: async () => {
    throw new Refusal('23505', 'invoice is already recorded', 'customer_invoice_pkey', null, null); } });
  const r = await books(post(`/customer-invoices/${INVOICE}`, INVOICE_BODY), deps(retry));
  assert.equal(r.status, 409);
  assert.equal((await json(r))['status'], 'already_recorded');
  const over = fakeDb(ACCOUNTANT, { recordCustomerCredit: async () => {
    throw new Refusal('23001', 'the credit note is more than is still owed', 'customer_credit_within_open', null, null); } });
  const o = await books(post(`/customer-invoices/${INVOICE}/credits/${CREDIT}`,
    { credit_date: '2026-12-16', einvoice_no: null, reason: 'x', lines: [CLINE] }), deps(over));
  assert.equal((await json(o))['constraint'], 'customer_credit_within_open');
});

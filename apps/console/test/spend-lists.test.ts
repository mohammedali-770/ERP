import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type CostCentreDepartmentRow, type CostCentreRow, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { NO_PAYMENT_REQUEST_RIGHTS } from '../src/payment-requests.ts';
import {
  activeOnly, categoryBody, CODE_PATTERN, codeInput, costCentreBody, costCentreProblems, departmentsOf, listProblems, MAX_NAME,
  nameInput, spendChosen, spendRights, type CostCentreDraft,
} from '../src/spend-lists.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005600_expense_categories_and_cost_centres.sql');
const SCREEN = read('apps/console/src/screens/SpendLists.tsx');
const RAISE = read('apps/console/src/screens/PaymentRequests.tsx');
const RECURRING = read('apps/console/src/screens/RecurringPayments.tsx');

const D = '01936f00-0000-7000-8000-0000000f5601';
const CAT = '01936f00-0000-7000-8000-0000000f5621';
const CC = '01936f00-0000-7000-8000-0000000f5641';
const WH = '01936f00-0000-7000-8000-000000000403';
const BR = '01936f00-0000-7000-8000-000000000401';
const DEPT = '01936f00-0000-7000-8000-000000000501';

const DEPARTMENTS: CostCentreDepartmentRow[] = [
  { department_id: DEPT, facility_id: BR, code: 'KITCHEN', name_en: 'Kitchen', name_ar: 'المطبخ' },
];

test('a code and a name are checked as 0056 checks them before anything is sent', () => {
  assert.match(MIGRATION, new RegExp(`code ~ '${CODE_PATTERN.source.replace(/[\\[\]{}^$]/g, (c) => `\\${c}`)}'`), '0056\'s own pattern');
  assert.match(MIGRATION, new RegExp(`length\\(name_en\\) between 1 and ${MAX_NAME}`), '0056\'s name bound');
  assert.deepEqual(codeInput(' cc-hq '), { ok: true, value: 'CC-HQ' }, 'trimmed and upper-cased, as 0056 reads it');
  assert.equal(codeInput('-RENT').ok, false);
  assert.equal(codeInput('X'.repeat(21)).ok, false);
  assert.equal(codeInput('RENT 2').ok, false);
  assert.equal(nameInput('🏠'.repeat(MAX_NAME)).ok, true, 'counted by code point');
  assert.equal(nameInput('x'.repeat(MAX_NAME + 1)).ok, false);
  assert.deepEqual(listProblems({ code: '', nameEn: ' ', nameAr: 'إيجار', reason: '' }), ['code', 'name_en']);
});

test('a cost centre names a department only at a facility, and only one of that facility\'s', () => {
  const base: CostCentreDraft = { code: 'CC-BR', nameEn: 'Branch', nameAr: 'الفرع', reason: '', facilityId: BR, departmentId: DEPT };
  assert.deepEqual(costCentreProblems(base, DEPARTMENTS), []);
  assert.deepEqual(costCentreProblems({ ...base, facilityId: WH }, DEPARTMENTS), ['department'], 'another facility\'s department');
  assert.deepEqual(costCentreProblems({ ...base, facilityId: '' }, DEPARTMENTS), ['department'], 'the organisation names none');
  assert.deepEqual(costCentreProblems({ ...base, departmentId: '' }, DEPARTMENTS), [], 'a department is optional');
  assert.deepEqual(departmentsOf(DEPARTMENTS, WH), []);
  assert.deepEqual(departmentsOf(DEPARTMENTS, ''), []);
});

test('CONTROL: a list body names no actor, states its stamp, and a cost centre\'s place is never facility_id', () => {
  const cat = categoryBody({ decision_id: D, expense_category_id: CAT }, { code: ' rent', nameEn: ' Rent ', nameAr: 'إيجار', reason: ' ' }, null);
  assert.deepEqual(cat, {
    decision_id: D, expense_category_id: CAT, code: 'RENT', name_en: 'Rent', name_ar: 'إيجار', expected_decision_id: null, reason: null,
  });
  const org = costCentreBody({ decision_id: D, cost_centre_id: CC },
    { code: 'cc-hq', nameEn: 'Head office', nameAr: 'المكتب', reason: 'New.', facilityId: '', departmentId: '' }, D);
  assert.deepEqual(org, {
    decision_id: D, cost_centre_id: CC, cost_centre_facility_id: null, department_id: null, code: 'CC-HQ', name_en: 'Head office',
    name_ar: 'المكتب', expected_decision_id: D, reason: 'New.',
  }, 'the organisation and no department are stated as null');
  for (const body of [cat, org]) {
    for (const banned of ['actor_id', 'person_id', 'facility_id', 'status', 'kind']) {
      assert.ok(!(banned in body), banned);
    }
  }
  assert.throws(() => categoryBody({ decision_id: D, expense_category_id: CAT }, { code: '', nameEn: 'x', nameAr: 'x', reason: '' }, null));
});

test('a payment offers only active entries, and is not sent until both are chosen', () => {
  const rows = [
    { cost_centre_id: '2', code: 'CC-Z', status: 'active' }, { cost_centre_id: '1', code: 'CC-A', status: 'active' },
    { cost_centre_id: '3', code: 'CC-OLD', status: 'retired' },
  ] as unknown as CostCentreRow[];
  assert.deepEqual(activeOnly(rows).map((r) => r.code), ['CC-A', 'CC-Z']);
  assert.equal(spendChosen(CAT, ''), false);
  assert.equal(spendChosen(CAT, CC), true);
  assert.match(RAISE, /if \(!spendChosen\(categoryId, costCentreId\)\) return setProblem/, 'the raise checks before sending');
  assert.match(RAISE, /<SpendPicker /);
  assert.match(RECURRING, /<SpendPicker /);
});

test('the lists are kept by whoever raises requests, with no approval; the CFO reads them', () => {
  assert.deepEqual(spendRights(NO_PAYMENT_REQUEST_RIGHTS), { reads: false, keeps: false });
  assert.deepEqual(spendRights({ ...NO_PAYMENT_REQUEST_RIGHTS, sees: true, approves: true }), { reads: true, keeps: false });
  assert.deepEqual(spendRights({ ...NO_PAYMENT_REQUEST_RIGHTS, sees: true, raises: true }), { reads: true, keeps: true });
  assert.match(SCREEN, /rights\.keeps && c\.status === 'active' && open === null/);
  assert.doesNotMatch(SCREEN, /actor_id|facility_id:/, 'no body names an actor or the facility worked at');
});

test('the routes round-trip, belong to payment requests, and the calls go to their own paths', async () => {
  const r = { screen: 'spend_lists' } as const;
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(navIdOf(r), 'payment_requests');
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', categories: [], cost_centres: [], departments: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const retire = { decision_id: D, expected_decision_id: D, reason: 'Unused.' };
  await api.expenseCategories();
  await api.retireExpenseCategory(CAT, retire);
  await api.costCentres();
  await api.costCentreDepartments();
  await api.retireCostCentre(CC, retire);
  assert.deepEqual(sent, [
    'GET /payment-requests/categories', `POST /payment-requests/categories/${CAT}/retire`, 'GET /payment-requests/cost-centres',
    'GET /payment-requests/cost-centres/departments', `POST /payment-requests/cost-centres/${CC}/retire`,
  ]);
});

test('every constraint 0056 raises for the lists is worded in both languages, and its retry keys are not', () => {
  const owners = new Set(['expense_category_decision_pkey', 'cost_centre_decision_pkey', 'expense_category_never_deleted',
    'cost_centre_never_deleted']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '((expense_category|cost_centre)\w*)'/g)].map((m) => m[1]!))]
    .filter((c) => !owners.has(c));
  assert.ok(raised.length >= 20, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /(expense_category|cost_centre)_decision_pkey:/, 'a native collision is no "already saved"');
});

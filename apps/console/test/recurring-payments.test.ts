import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type PayablesCalendarLine } from '../src/api.ts';
import { t } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import { NO_PAYMENT_REQUEST_RIGHTS, requestSubject } from '../src/payment-requests.ts';
import {
  CALENDAR_KINDS, calendarDays, calendarHref, calendarPeriodProblem, calendarTotals, defaultCalendarPeriod, EVERY_OFFERED,
  everyInput, MAX_CALENDAR_DAYS, MAX_EVERY_MONTHS, MAX_TITLE, MIN_EVERY_MONTHS, occurrences, RECURRING_KINDS, recurringBody,
  recurringProblems, recurringRights, titleInput, type RecurringDraft,
} from '../src/recurring-payments.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005500_recurring_payments.sql');
const LIST = read('apps/console/src/screens/RecurringPayments.tsx');
const CALENDAR = read('apps/console/src/screens/PayablesCalendar.tsx');
const I18N = read('apps/console/src/i18n.ts');

const SUPPLIER = '01936f00-0000-7000-8000-000000005102';
const RECURRING = '01936f00-0000-7000-8000-0000000f5581';
const REQUEST = '01936f00-0000-7000-8000-0000000f5582';
const INVOICE = '01936f00-0000-7000-8000-0000000f5583';
const D = '01936f00-0000-7000-8000-0000000f5501';

const DRAFT: RecurringDraft = {
  supplierId: SUPPLIER, title: ' Warehouse rent ', amount: '12,500.00', every: '1', nextDue: '2026-12-31', endsOn: '', reason: '  ',
  expenseCategoryId: '01936f00-0000-7000-8000-0000000c5621', costCentreId: '01936f00-0000-7000-8000-0000000c5641',
};

test('a recurring payment is checked as 0055 checks it before anything is sent', () => {
  assert.deepEqual(recurringProblems({ ...DRAFT, amount: '12500.00' }, '2026-12-17'), []);
  assert.deepEqual(recurringProblems({ ...DRAFT, amount: '12500', title: ' ', every: '13', nextDue: '2026-12-16', endsOn: '2026-12-01' },
    '2026-12-17'), ['title', 'every', 'next_due', 'ends_on'], 'each named; yesterday is not a next due day');
  assert.deepEqual(recurringProblems({ ...DRAFT, amount: '0' }, '2026-12-17'), ['amount'], 'nothing is no amount');
  assert.deepEqual(recurringProblems({ ...DRAFT, amount: '1', costCentreId: '' }, '2026-12-17'), ['spend'], 'both named (0056)');
  assert.ok(recurringProblems({ ...DRAFT, amount: '3,22' }, '2026-12-17').includes('amount'), 'a decimal comma is never guessed at');
  assert.ok(recurringProblems({ ...DRAFT, nextDue: '2026-02-30' }, '2026-01-01').includes('next_due'), 'off the calendar');
  assert.deepEqual(recurringProblems({ ...DRAFT, amount: '1', endsOn: '2026-12-31' }, '2026-12-17'), [], 'the last day may be the first');
  assert.equal(titleInput('x'.repeat(MAX_TITLE)).ok, true);
  assert.equal(titleInput('x'.repeat(MAX_TITLE + 1)).ok, false);
  assert.equal(titleInput('🏠'.repeat(MAX_TITLE)).ok, true, 'counted by code point, as PostgreSQL counts');
  assert.deepEqual(everyInput('١٢'), { ok: true, value: 12 });
  assert.equal(everyInput('0').ok, false);
  assert.match(MIGRATION, new RegExp(`every_months between ${MIN_EVERY_MONTHS} and ${MAX_EVERY_MONTHS}`), '0055\'s bounds');
  assert.match(MIGRATION, new RegExp(`length\\(title\\) between 1 and ${MAX_TITLE}`), '0055\'s title bound');
  for (const n of EVERY_OFFERED) assert.equal([...I18N.matchAll(new RegExp(`^  rec_every_${n}: `, 'gm'))].length, 2, `every ${n} in both languages`);
});

test('CONTROL: a recurring payment\'s body names no actor, facility or kind, states its stamp, and goes to its own path', async () => {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', recurring: [], lines: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const body = recurringBody({ decision_id: D, recurring_payment_id: RECURRING }, { ...DRAFT, amount: '12500.00' }, null);
  await api.setRecurringPayment(body);
  await api.recurringPayments();
  await api.getRecurringPayment(RECURRING);
  await api.retireRecurringPayment(RECURRING, { decision_id: D, expected_decision_id: D, reason: 'Moved out.' });
  await api.payablesCalendar('2026-12-17', '2027-01-17');
  assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /payment-requests/recurring', 'GET /payment-requests/recurring', `GET /payment-requests/recurring/${RECURRING}`,
    `POST /payment-requests/recurring/${RECURRING}/retire`, 'GET /payment-requests/calendar?from=2026-12-17&to=2027-01-17',
  ]);
  assert.deepEqual(sent[0]!.body, {
    decision_id: D, recurring_payment_id: RECURRING, supplier_id: SUPPLIER, title: 'Warehouse rent', amount_minor: 1250000,
    every_months: 1, next_due: '2026-12-31', ends_on: null, expected_decision_id: null, reason: null,
    expense_category_id: '01936f00-0000-7000-8000-0000000c5621', cost_centre_id: '01936f00-0000-7000-8000-0000000c5641',
  }, 'null states no last day, no note and a new one, never left out');
  assert.throws(() => recurringBody({ decision_id: D, recurring_payment_id: RECURRING }, { ...DRAFT, every: 'x' }, null));
});

test('occurrences count from the start, as 0055 counts, so a month-end never drifts', () => {
  assert.deepEqual(occurrences('2027-01-31', 1, 4), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(occurrences('2027-11-15', 3, 3), ['2027-11-15', '2028-02-15', '2028-05-15']);
  assert.deepEqual(occurrences('2027-01-31', 12, 3, '2028-06-01'), ['2027-01-31', '2028-01-31']);
  assert.match(MIGRATION, /make_interval\(months => n \* p\.every_months\)/, '0055 counts each from the start');
});

test('the calendar\'s period is two calendar days, the second after the first, at most 366 apart; Riyadh\'s month ahead by default', () => {
  assert.equal(calendarPeriodProblem('2026-12-17', '2027-01-17'), false);
  assert.equal(calendarPeriodProblem('2026-12-17', '2026-12-17'), true);
  assert.equal(calendarPeriodProblem('2026-01-01', '2027-01-02'), false, '366 days');
  assert.equal(calendarPeriodProblem('2026-01-01', '2027-01-03'), true);
  assert.equal(calendarPeriodProblem('2026-02-30', '2026-03-03'), true);
  assert.deepEqual(defaultCalendarPeriod('2026-12-17'), { from: '2026-12-17', to: '2027-01-17' });
  assert.match(MIGRATION, new RegExp(`p_to - p_from > ${MAX_CALENDAR_DAYS}`), '0055\'s bound');
  assert.match(CALENDAR, /addDays\(last, 1\)/, 'the last day chosen is counted, sent as the day after');
  assert.doesNotMatch(CALENDAR, /setInterval|setTimeout/, 'asked on the person\'s doing');
});

test('the calendar groups by day and adds in BigInt, and each line opens its request, invoice or recurring payment', () => {
  const line = (over: Partial<PayablesCalendarLine>): PayablesCalendarLine => ({
    due_on: '2026-12-20', line_kind: 'request', supplier_id: SUPPLIER, supplier_code: 'S', supplier_name_en: 'S', supplier_name_ar: 'S',
    currency: 'SAR', amount_minor: 1, supplier_invoice_id: null, invoice_number: null, payment_request_id: null, request_state: null,
    recurring_payment_id: null, recurring_title: null, overdue: false, ...over,
  });
  const big = 2 ** 52;
  const lines = [
    line({ due_on: '2026-12-15', amount_minor: 29, overdue: true, line_kind: 'invoice', supplier_invoice_id: INVOICE }),
    line({ amount_minor: big, payment_request_id: REQUEST }),
    line({ amount_minor: big, line_kind: 'recurring', recurring_payment_id: RECURRING }),
  ];
  const days = calendarDays(lines);
  assert.deepEqual(days.map((d) => [d.day, d.lines.length, d.total]), [['2026-12-15', 1, 29], ['2026-12-20', 2, big * 2]]);
  assert.deepEqual(calendarTotals(lines), { total: big * 2 + 29, overdue: 29 });
  assert.deepEqual(lines.map(calendarHref), [
    `#supplier_invoices/${INVOICE}`, `#payment_requests/${REQUEST}`, `#payment_requests/recurring/${RECURRING}`,
  ]);
  for (const k of CALENDAR_KINDS) {
    assert.match(MIGRATION, new RegExp(`select [a-z._ ]+, '${k}'(::text as line_kind)?,`), `${k} is a line 0055 answers`);
    assert.equal([...I18N.matchAll(new RegExp(`^  paycal_line_${k}: `, 'gm'))].length, 2, `${k} in both languages`);
  }
  for (const k of RECURRING_KINDS) {
    assert.match(MIGRATION, new RegExp(`'${k}'`), `${k} is a kind 0055 records`);
    assert.equal([...I18N.matchAll(new RegExp(`^  rec_kind_${k}: `, 'gm'))].length, 2, `${k} in both languages`);
  }
});

test('a request is known by its invoice\'s number, or its recurring payment\'s title', () => {
  assert.equal(requestSubject({ invoice_number: 'INV-1', recurring_title: null }), 'INV-1');
  assert.equal(requestSubject({ invoice_number: null, recurring_title: 'Warehouse rent' }), 'Warehouse rent');
});

test('who reads payment requests reads recurring payments; who raises them sets one up, with no approval of its own', () => {
  const payments = { holds: true, sees: true, raises: true, approves: false };
  assert.deepEqual(recurringRights(payments), { reads: true, sets: true });
  assert.deepEqual(recurringRights({ ...payments, raises: false, approves: true }), { reads: true, sets: false }, 'the CFO reads');
  assert.deepEqual(recurringRights(NO_PAYMENT_REQUEST_RIGHTS), { reads: false, sets: false });
  assert.match(LIST, /if \(!rights\.sets\) return <Notice/);
  assert.match(LIST, /rights\.sets && active && !editing \? \(\s+<RetireForm/);
  assert.doesNotMatch(LIST, /facility_id|actor_id:/, 'no body names a facility or an actor');
});

test('every constraint 0055 raises for recurring payments and the calendar is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['recurring_payment_decision_pkey', 'recurring_payment_never_deleted']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '((recurring_payment|payables_calendar)\w*)'/g)].map((m) => m[1]!))]
    .filter((c) => !owners.has(c));
  assert.ok(raised.length >= 12, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /recurring_payment_decision_pkey:/, 'a native collision is no "already saved"');
  for (const c of [...messages.matchAll(/^\s+((recurring_payment|payables_calendar)\w*): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`), `${c} is one 0055 raises`);
  }
});

test('the routes round-trip and belong to the payment requests entry', () => {
  for (const r of [{ screen: 'recurring_payments' }, { screen: 'recurring_payment_new' },
    { screen: 'recurring_payment', recurringPaymentId: RECURRING }, { screen: 'payables_calendar' }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'payment_requests');
  }
  assert.equal(parseRoute('#payment_requests/recurring/not-an-id').screen, 'unknown');
});

test('the page says a request is raised as many days ahead as 0323 raises it (ADR-0324)', () => {
  const ahead = read('supabase/migrations/20261219502300_recurring_payments_raised_ahead.sql');
  const days = /function erp\.recurring_payment_lead_days\(\)[\s\S]*?as \$\$ select (\d+) \$\$/.exec(ahead)?.[1];
  assert.equal(days, '60');
  assert.match(t('en', 'rec_hint'), new RegExp(`\\b${days} days before each due day`));
  assert.match(t('en', 'rec_requests_none'), new RegExp(`\\b${days} days before`));
  assert.match(t('ar', 'rec_hint'), /بستين يومًا/);
  assert.match(t('ar', 'rec_requests_none'), /بستين يومًا/);
});

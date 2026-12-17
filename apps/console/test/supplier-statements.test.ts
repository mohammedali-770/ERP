import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import { NO_PAYMENT_REQUEST_RIGHTS } from '../src/payment-requests.ts';
import { NO_SUPPLIER_INVOICE_RIGHTS } from '../src/supplier-invoices.ts';
import {
  balanceDifference, closingBalanceInput, differencesFirst, linesTotal, MAX_STATEMENT_LINES, numberKey, periodProblem,
  readStatementLines, RESULTS, resultCounts, statementAmount, statementBody, statementDay, statementRights,
} from '../src/supplier-statements.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216005400_supplier_statements.sql');
const SCREEN = read('apps/console/src/screens/SupplierStatements.tsx');

const SUPPLIER = '01936f00-0000-7000-8000-000000005102';
const STATEMENT = '01936f00-0000-7000-8000-0000000f5481';
const D = '01936f00-0000-7000-8000-0000000f5401';

test('a pasted statement is read line by line: a tab, a semicolon or spaces, the amount last, a day where printed', () => {
  const text = [
    'INV-1042\t04/11/2026\t3,220.00',
    '',
    'INV-1043;2026-11-09;460',
    'INV 1044   12.5',
    '  ',
    'INV-1045\tMeal boxes\t2026-11-20\t١٠٠',
  ].join('\n');
  const r = readStatementLines(text);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.lines, [
    { number: 'INV-1042', amount_minor: 322000, invoice_date: '2026-11-04' },
    { number: 'INV-1043', amount_minor: 46000, invoice_date: '2026-11-09' },
    { number: 'INV 1044', amount_minor: 1250, invoice_date: null },
    { number: 'INV-1045', amount_minor: 10000, invoice_date: '2026-11-20' },
  ]);
  assert.equal(linesTotal(r.lines), 379250);
});

test('CONTROL: every line that cannot be read is named by its line in the text, and nothing is guessed', () => {
  const r = readStatementLines(['Invoice\tDate\tAmount', 'A-1\t31/02/2026\t10', 'A-2\t3,22', 'A-3\t0', 'a 1\t5', '\t5'].join('\n'));
  assert.ok(!r.ok && 'problems' in r);
  assert.deepEqual(r.problems, [
    { row: 1, problem: 'amount' }, { row: 2, problem: 'date' }, { row: 3, problem: 'amount' }, { row: 4, problem: 'amount' },
    { row: 6, problem: 'number' },
  ], 'a header, 31 February, a decimal comma, nothing, no number');
  const reference = readStatementLines('INV-1\t123\t12,5');
  assert.ok(!reference.ok && 'problems' in reference);
  assert.deepEqual(reference.problems, [{ row: 1, problem: 'amount' }], 'an earlier number is never taken for the amount');
  const twice = readStatementLines('A-1\t5\na 1\t6');
  assert.ok(!twice.ok && 'problems' in twice);
  assert.deepEqual(twice.problems, [{ row: 2, problem: 'repeated' }], 'numbered as 0050 compares numbers');
  assert.deepEqual(readStatementLines(' \n '), { ok: false, count: 'none' });
  const many = Array.from({ length: MAX_STATEMENT_LINES + 1 }, (_, i) => `N-${i}\t1`).join('\n');
  assert.deepEqual(readStatementLines(many), { ok: false, count: 'too_many' });
  assert.equal(MAX_STATEMENT_LINES, Number(/line_count between 1 and (\d+)/.exec(MIGRATION)![1]), '0054\'s bound');
  assert.ok(readStatementLines(`${'x'.repeat(65)}\t1`).ok === false, 'a number is at most 64 characters');
});

test('amounts are riyals read by their digits, a thousands comma allowed; days are calendar days, day first', () => {
  assert.deepEqual(statementAmount('0.29'), { ok: true, value: 29 });
  assert.deepEqual(statementAmount('1,234,567.80'), { ok: true, value: 123456780 });
  assert.deepEqual(statementAmount('SAR 15'), { ok: true, value: 1500 });
  assert.deepEqual(statementAmount('12,5'), { ok: false }, 'a decimal comma is never guessed at');
  assert.deepEqual(statementAmount('1.234'), { ok: false });
  assert.equal(statementDay('4/11/2026'), '2026-11-04');
  assert.equal(statementDay('2026-11-04'), '2026-11-04');
  assert.equal(statementDay('30/02/2026'), null);
  assert.equal(statementDay('11/31/2026'), null, 'month first is not read');
  assert.deepEqual(closingBalanceInput(''), { ok: true, value: null }, 'empty says none is printed');
  assert.deepEqual(closingBalanceInput('-1,000.50'), { ok: true, value: -100050 }, 'a credit');
  assert.deepEqual(closingBalanceInput('abc'), { ok: false });
});

test('the invoice number is compared as 0050 compares it', () => {
  assert.equal(numberKey(' INV/١٠-42 '), 'inv1042');
  assert.match(read('supabase/migrations/20261216005000_supplier_invoices.sql'), /regexp_replace\(\s+translate\(lower\(p_number\)/);
});

test('a period is checked as 0054 checks it before anything is sent', () => {
  const today = '2026-12-17';
  assert.equal(periodProblem({ statementDate: '2026-12-16', periodFrom: '2026-11-01', periodTo: '2026-11-30', today }), false);
  assert.equal(periodProblem({ statementDate: '2026-12-18', periodFrom: '2026-11-01', periodTo: '2026-11-30', today }), true, 'after today');
  assert.equal(periodProblem({ statementDate: '2026-12-16', periodFrom: '2026-12-01', periodTo: '2026-11-30', today }), true, 'reversed');
  assert.equal(periodProblem({ statementDate: '2026-11-29', periodFrom: '2026-11-01', periodTo: '2026-11-30', today }), true, 'ends after it is printed');
  assert.equal(periodProblem({ statementDate: '2026-12-16', periodFrom: '2025-11-29', periodTo: '2026-11-30', today }), true, '367 days, counting both ends');
  assert.equal(periodProblem({ statementDate: '2026-12-16', periodFrom: '2025-11-30', periodTo: '2026-11-30', today }), false, '366 days, counting both ends');
});

test('CONTROL: a statement\'s body names no actor, facility or result, and goes to its own path', async () => {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', statements: [], next_before: null, statement: {} }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const r = readStatementLines('INV-1\t04/11/2026\t10\nINV-2\t5');
  assert.ok(r.ok);
  const body = statementBody({ decision_id: D, supplier_statement_id: STATEMENT }, {
    supplierId: SUPPLIER, statementDate: '2026-12-16', periodFrom: '2026-11-01', periodTo: '2026-11-30',
    closingBalanceMinor: null, lines: r.lines, reason: ' Emailed. ',
  });
  await api.recordSupplierStatement(body);
  await api.supplierStatements({ supplierId: SUPPLIER, before: '7', limit: 100 });
  await api.getSupplierStatement(STATEMENT);
  assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /payment-requests/statements', `GET /payment-requests/statements?supplier=${SUPPLIER}&before=7&limit=100`,
    `GET /payment-requests/statements/${STATEMENT}`,
  ]);
  assert.deepEqual(sent[0]!.body, {
    decision_id: D, supplier_statement_id: STATEMENT, supplier_id: SUPPLIER, statement_date: '2026-12-16',
    period_from: '2026-11-01', period_to: '2026-11-30', closing_balance_minor: null,
    lines: [{ number: 'INV-1', amount_minor: 1000, invoice_date: '2026-11-04' }, { number: 'INV-2', amount_minor: 500, invoice_date: null }],
    reason: 'Emailed.',
  }, 'null states that no balance is printed, and a line with no day states null');
});

test('the check lists differences first, counts each result, and sets the balances side by side in BigInt', () => {
  const lines = [{ result: 'agrees' }, { result: 'not_on_statement' }, { result: 'amount_differs' }, { result: 'agrees' }] as const;
  assert.deepEqual(differencesFirst(lines).map((l) => l.result), ['amount_differs', 'not_on_statement', 'agrees', 'agrees']);
  assert.deepEqual(resultCounts(lines), { amount_differs: 1, not_recorded: 0, rejected_here: 0, not_on_statement: 1, agrees: 2 });
  assert.equal(balanceDifference({ closing_balance_minor: 461000, erp_balance_minor: 450000 }), 11000);
  assert.equal(balanceDifference({ closing_balance_minor: null, erp_balance_minor: 450000 }), null);
  for (const r of RESULTS) assert.match(MIGRATION, new RegExp(`'${r}'`), `${r} is one 0054 answers`);
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of [...RESULTS.map((r) => `stm_result_${r}`), 'stm_row_number', 'stm_row_amount', 'stm_row_date', 'stm_row_repeated']) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, `${k} in both languages`);
  }
});

test('only who reads invoices and payment requests reads statements, and only who records invoices types one', () => {
  const invoices = { holds: true, sees: true, records: true, approves: false };
  const payments = { holds: true, sees: true, raises: true, approves: false };
  assert.deepEqual(statementRights(invoices, payments), { reads: true, records: true });
  assert.deepEqual(statementRights({ ...invoices, records: false }, payments), { reads: true, records: false }, 'the CFO reads');
  assert.deepEqual(statementRights(invoices, NO_PAYMENT_REQUEST_RIGHTS), { reads: false, records: false });
  assert.deepEqual(statementRights(NO_SUPPLIER_INVOICE_RIGHTS, payments), { reads: false, records: false });
  assert.match(SCREEN, /if \(!rights\.records\) return <Notice/);
});

test('every constraint 0054 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['supplier_statement_decision_pkey']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 12, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /supplier_statement_decision_pkey:/, 'a native collision is no "already saved"');
  for (const c of [...messages.matchAll(/^\s+(supplier_statement_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`), `${c} is one 0054 raises`);
  }
});

test('the routes round-trip and belong to the payment requests entry', () => {
  for (const r of [{ screen: 'supplier_statements' }, { screen: 'supplier_statement_new' },
    { screen: 'supplier_statement', supplierStatementId: STATEMENT }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'payment_requests');
  }
  assert.equal(parseRoute('#payment_requests/statements/not-an-id').screen, 'unknown');
});

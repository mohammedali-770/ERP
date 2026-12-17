// The bank statement (0319, ADR-0320).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BANK_FIELDS, BANK_ROW_REASONS, BANK_RULE_DIRECTIONS, bankHolds, bankImportBody, bankLineActions, bookingHolds, decimalMark,
  guessLayout, guessMapping, guessOrder, MAX_BANK_BENEFICIARY, MAX_BANK_DESCRIPTION, MAX_BANK_REASON, MAX_BANK_REFERENCE,
  MAX_BANK_ROWS, MAX_BANK_RULE, MIN_BANK_RULE, monthPeriod, parseAmount, parseDate, readStatement, rowFailures, ruleFits,
  ruleHolds, ruleText, unbookingHolds,
} from '../src/bank.ts';
import { parseCsv } from '../src/csv.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219501900_bank_statements.sql');
const SCREEN = read('apps/console/src/screens/BankReconciliation.tsx');
const BANK = read('apps/console/src/bank.ts');

test('the bounds are 0319\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`between 1 and ${MAX_BANK_ROWS}`));
  assert.match(MIGRATION, new RegExp(`length\\(description\\) between 1 and ${MAX_BANK_DESCRIPTION}`));
  assert.match(MIGRATION, new RegExp(`length\\(reference\\) between 1 and ${MAX_BANK_REFERENCE}`));
  assert.match(MIGRATION, new RegExp(`length\\(beneficiary\\) between 1 and ${MAX_BANK_BENEFICIARY}`));
  assert.match(MIGRATION, new RegExp(`length\\(reason\\) between 1 and ${MAX_BANK_REASON}`));
});

test('an amount is read by its digits as whole halalas, its decimal mark the file\'s', () => {
  assert.deepEqual(parseAmount('1,234.50', null), { minor: 123450, negative: false });
  assert.deepEqual(parseAmount('(1,234.50)', null), { minor: 123450, negative: true });
  assert.deepEqual(parseAmount('1.234,50', null), { minor: 123450, negative: false });
  assert.deepEqual(parseAmount('-0.29', null), { minor: 29, negative: true });
  assert.deepEqual(parseAmount('SAR 1 234.50 DR', null), { minor: 123450, negative: true });
  assert.deepEqual(parseAmount('١٢٣٫٤٥', null), { minor: 12345, negative: false });
  assert.deepEqual(parseAmount('12,5', null), { minor: 1250, negative: false });
  assert.deepEqual(parseAmount('1.250', null), { error: 'ambiguous' }, 'CONTROL: never guessed');
  assert.deepEqual(parseAmount('1.250', '.'), { minor: 125, negative: false });
  assert.deepEqual(parseAmount('1.250', ','), { minor: 125000, negative: false });
  assert.deepEqual(parseAmount('1.255', ','), { minor: 125500, negative: false });
  assert.deepEqual(parseAmount('2.555', '.'), { error: 'decimals' });
  assert.deepEqual(parseAmount('abc', null), { error: 'invalid' });
  assert.deepEqual(parseAmount('', null), { error: 'empty' });
  assert.equal(decimalMark(['2,875.50', '1.250', '']), '.');
  assert.equal(decimalMark(['2.875,50', '12,5']), ',');
  assert.equal(decimalMark(['2,875.50', '12,5']), null);
});

test('a day is read as a statement writes it, day first unless the file shows month first', () => {
  assert.equal(parseDate('03/04/2026', 'DMY'), '2026-04-03');
  assert.equal(parseDate('03/04/2026', 'MDY'), '2026-03-04');
  assert.equal(parseDate('2026-04-03', 'MDY'), '2026-04-03');
  assert.equal(parseDate('20260403', 'DMY'), '2026-04-03');
  assert.equal(parseDate('3 April 2026', 'DMY'), '2026-04-03');
  assert.equal(parseDate('Apr 3, 2026', 'DMY'), '2026-04-03');
  assert.equal(parseDate('٠٣/٠٤/٢٠٢٦', 'DMY'), '2026-04-03');
  assert.equal(parseDate('30/02/2026', 'DMY'), null, 'off the calendar');
  assert.equal(guessOrder(['25/03/2026', '01/04/2026']), 'DMY');
  assert.equal(guessOrder(['03/25/2026']), 'MDY');
  assert.equal(guessOrder(['01/02/2026']), 'DMY');
});

test('the columns are guessed from a bank\'s own words, English or Arabic', () => {
  const m = guessMapping(['Transaction Date', 'Description', 'Debit', 'Credit', 'Balance', 'Ref No']);
  assert.deepEqual(m, { date: 0, description: 1, debit: 2, credit: 3, amount: null, reference: 5, beneficiary: null, balance: 4 });
  assert.equal(guessLayout(m), 'separate');
  const ar = guessMapping(['التاريخ', 'البيان', 'المبلغ', 'الرصيد']);
  assert.deepEqual([ar.date, ar.description, ar.amount, ar.balance], [0, 1, 2, 3]);
  assert.equal(guessLayout(ar), 'signed');
  assert.deepEqual(BANK_FIELDS.length, 8);
});

test('a statement is read whole or not at all, every problem named by its line', () => {
  const csv = 'Date,Description,Debit,Credit,Balance\n03/12/2026,Transfer,"4,600.00",,"25,400.00"\n04/12/2026,Deposit,,1000.00,"26,400.00"\n';
  const records = parseCsv(csv);
  const m = guessMapping(records[0]!.fields);
  const ok = readStatement(records, m, 'separate', 'DMY');
  assert.ok(ok.ok);
  assert.deepEqual(ok.rows, [
    { line: 2, date: '2026-12-03', direction: 'out', amount_minor: 460000, description: 'Transfer', reference: null, beneficiary: null,
      balance_minor: 2540000 },
    { line: 3, date: '2026-12-04', direction: 'in', amount_minor: 100000, description: 'Deposit', reference: null, beneficiary: null,
      balance_minor: 2640000 },
  ]);
  const bad = readStatement(parseCsv('Date,Description,Debit,Credit\n31/02/2026,X,1,\n01/12/2026,,1,2\n01/12/2026,Y,,\n'), m, 'separate', 'DMY');
  assert.ok(!bad.ok && 'problems' in bad);
  assert.deepEqual(bad.problems, [
    { line: 2, problem: 'date_unread' }, { line: 3, problem: 'amount_both' }, { line: 3, problem: 'description_missing' },
    { line: 4, problem: 'amount_missing' },
  ]);
  const signed = readStatement(parseCsv('Date,Details,Amount\n2026-12-01,Fee,-15.00\n'), guessMapping(['Date', 'Details', 'Amount']), 'signed', 'DMY');
  assert.ok(signed.ok);
  assert.deepEqual([signed.rows[0]!.direction, signed.rows[0]!.amount_minor], ['out', 1500]);
  const none = readStatement(parseCsv('Date,Details,Amount\n'), m, 'separate', 'DMY');
  assert.deepEqual(none, { ok: false, file: 'empty' });
  const noDate = readStatement(records, { ...m, date: null }, 'separate', 'DMY');
  assert.deepEqual(noDate, { ok: false, file: 'no_date' });
});

test('the import states every row whole, keep only on the lines chosen, and a reason only with them', () => {
  const rows = [{ line: 2, date: '2026-12-03', direction: 'out' as const, amount_minor: 1, description: 'x', reference: null,
    beneficiary: null, balance_minor: null }];
  assert.deepEqual(bankImportBody(' dec.csv ', 'ab', 'acc', rows, new Set(), 'ignored'), {
    gl_account_id: 'acc', file_name: 'dec.csv', file_sha256: 'ab', kept_reason: null, rows: [{ ...rows[0]!, keep: false }],
  });
  const kept = bankImportBody('dec.csv', 'ab', 'acc', rows, new Set([2]), ' twice ');
  assert.deepEqual([kept.kept_reason, kept.rows[0]!.keep], ['twice', true]);
  const day = (line: number, date: string) => ({ ...rows[0]!, line, date, balance_minor: line });
  assert.deepEqual(bankImportBody('d.csv', 'ab', 'acc', [day(2, '2026-12-05'), day(3, '2026-12-05'), day(4, '2026-12-01')], new Set(), '')
    .rows.map((r) => r.line), [4, 3, 2], 'a statement written newest first is sent oldest first, so a day closes on its last line');
  assert.deepEqual(bankImportBody('d.csv', 'ab', 'acc', [day(2, '2026-12-01'), day(3, '2026-12-05')], new Set(), '')
    .rows.map((r) => r.line), [2, 3], 'oldest first is sent as it is');
});

test('a file whose every row is already held offers its repeats to whoever may keep them', () => {
  const screen = readFileSync(new URL('../src/screens/BankReconciliation.tsx', import.meta.url), 'utf8');
  assert.match(screen, /answer\.constraint === 'bank_import_has_something_new' && mayKeep/);
});

test('0319\'s failing rows are read back in the reader\'s language, every reason it raises worded', () => {
  const reasons = new Set([...MIGRATION.matchAll(/'line %s: (\w+)'|'a row: (\w+)'/g)].map((m) => m[1] ?? m[2]!));
  assert.ok(reasons.size >= 9);
  for (const r of reasons) assert.ok(r in BANK_ROW_REASONS, r);
  assert.deepEqual(rowFailures('line 3: date; line 4: amount'), [
    { line: 3, reason: 'date', key: 'bank_row_date' }, { line: 4, reason: 'amount', key: 'bank_row_amount' },
  ]);
  for (const lang of ['en', 'ar'] as const) {
    const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: 'bank_statement_rows_are_valid',
      detail: 'line 3: date; line 4: amount', field: null });
    assert.equal(m.lines?.length, 2);
    assert.match(m.lines![0]!, /3/);
  }
});

test('each step is offered only to whom 0319 takes it from', () => {
  const line = (status: Parameters<typeof bankLineActions>[0]['status'], matched_minor = 0) => ({ status, matched_minor });
  assert.deepEqual(bankLineActions(line('to_match'), { writes: true, posts: false }), ['match', 'aside', 'book']);
  assert.deepEqual(bankLineActions(line('partly', 5), { writes: true, posts: true }), ['match', 'aside']);
  assert.deepEqual(bankLineActions(line('aside'), { writes: true, posts: false }), ['bring_back', 'book']);
  assert.deepEqual(bankLineActions(line('money_in'), { writes: true, posts: true }), ['book', 'void']);
  assert.deepEqual(bankLineActions(line('voided'), { writes: true, posts: true }), []);
  // 0327: a booked line is matched, set aside and voided by nothing until it is taken back out.
  assert.deepEqual(bankLineActions(line('booked'), { writes: true, posts: true }), []);
  assert.deepEqual(bankLineActions(line('to_match'), { writes: false, posts: false }), []);
  assert.match(MIGRATION, /function erp\.void_bank_line[\s\S]*?'finance\.ledger', 'approve'/);
  assert.match(MIGRATION, /function erp\.match_bank_line[\s\S]*?'finance\.ledger', 'write'/);
  assert.equal(bankHolds([{ last_decision_id: 'd' }], 'd'), true);
  assert.equal(bankHolds([{ last_decision_id: 'x' }], 'd'), false);
  assert.deepEqual(monthPeriod('2026-12-01'), { from: '2026-12-01', to: '2027-01-01' });
});

test('the page is a real entry on the books\' right, routed, worded in both languages, with no timer', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'bank_reconciliation')!;
  assert.deepEqual([entry.capability, entry.planned ?? false], ['finance.ledger', false]);
  assert.equal(formatRoute(parseRoute('#bank_reconciliation')), '#bank_reconciliation');
  assert.doesNotMatch(SCREEN + BANK, /setInterval|setTimeout|actor/);
  for (const lang of ['en', 'ar'] as const) {
    for (const key of SCREEN.matchAll(/t\(lang, '([a-z_]+)'/g)) assert.notEqual(t(lang, key[1] as Key), key[1], key[1]);
    for (const k of Object.values(BANK_ROW_REASONS)) assert.notEqual(t(lang, k), k);
    for (const f of BANK_FIELDS) assert.notEqual(t(lang, `bank_column_${f}` as Key), `bank_column_${f}`);
    for (const s of ['to_match', 'partly', 'matched', 'aside', 'money_in', 'voided']) {
      assert.notEqual(t(lang, `bank_status_${s}` as Key), `bank_status_${s}`);
    }
    for (const p of [...BANK.matchAll(/'(date_missing|date_unread|amount_\w+|description_\w+|reference_long|beneficiary_long|balance_unread|width|quote)'/g)]) {
      assert.notEqual(t(lang, `bank_problem_${p[1]}` as Key), `bank_problem_${p[1]}`, p[1]);
    }
    for (const f of ['empty', 'too_many', 'no_date', 'no_amount', 'no_description']) {
      assert.notEqual(t(lang, `bank_file_${f}` as Key), `bank_file_${f}`);
    }
  }
});

test('every refusal 0319 raises by name is worded in both languages', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '(bank_[a-z0-9_]+)'/g)].map((m) => m[1]!));
  const silent = new Set(['bank_import_log_pkey', 'bank_line_decision_pkey', 'bank_line_exists', 'bank_match_exists']);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      if (silent.has(c)) continue;
      const text = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(text, generic, `${lang} ${c}`);
    }
  }
});

// 0327 (ADR-0328): bank lines booked to an account, and rules.

const BOOKED = read('supabase/migrations/20261219502700_bank_lines_booked.sql');

test('a rule\'s letters are 0327\'s bounds, kept as 0327 keeps them, and fit a line as its sweep reads it', () => {
  assert.match(BOOKED, new RegExp(`length\\(contains\\) between ${MIN_BANK_RULE} and ${MAX_BANK_RULE}`));
  assert.match(BOOKED, /direction in \('in', 'out', 'any'\)/);
  assert.deepEqual([...BANK_RULE_DIRECTIONS].sort(), ['any', 'in', 'out']);
  assert.equal(ruleText('  card   fee '), 'card fee');
  assert.equal(ruleText('fe'), null);
  assert.equal(ruleText('x'.repeat(81)), null);
  assert.equal(ruleText('رسم'), 'رسم', 'three Arabic letters are three');
  const rule = { contains: 'FEE', direction: 'out' as const, active: true };
  assert.equal(ruleFits(rule, { description: 'Transfer  fee', direction: 'out' }), true);
  assert.equal(ruleFits(rule, { description: 'Transfer fee', direction: 'in' }), false, 'money in is not money out');
  assert.equal(ruleFits({ ...rule, active: false }, { description: 'fee', direction: 'out' }), false, 'a rule off fits nothing');
  assert.equal(ruleFits({ ...rule, direction: 'any' }, { description: 'card fee', direction: 'in' }), true);
});

test('a lost booking, taking back or rule is known by its own id in what is read again', () => {
  assert.equal(bookingHolds([{ booking_id: 'd' }], 'd'), true);
  assert.equal(bookingHolds([{ booking_id: null }], 'd'), false);
  assert.equal(unbookingHolds([{ undo_decision_id: 'd' }], 'd'), true);
  assert.equal(unbookingHolds([{ undo_decision_id: null }], 'd'), false);
  assert.equal(ruleHolds([{ as_of_decision_id: 'd' }], 'd'), true);
  assert.equal(ruleHolds([{ as_of_decision_id: 'x' }], 'd'), false);
  assert.match(BOOKED, /function erp\.book_bank_line[\s\S]*?'finance\.ledger', 'write'/);
  assert.match(BOOKED, /function erp\.set_bank_rule[\s\S]*?'finance\.ledger', 'write'/);
});

test('every 0327 refusal is worded in both languages', () => {
  const names = [...new Set([...BOOKED.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!))]
    .filter((n) => n.startsWith('bank_') && n !== 'bank_line_exists' && n !== 'bank_booking_exists' && n !== 'bank_rule_is_named'
      && !n.endsWith('_pkey') && n !== 'bank_rule_active_is_stated');
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const n of names) {
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: n, detail: null, field: null }).text,
        generic, `${lang} ${n}`);
    }
  }
});

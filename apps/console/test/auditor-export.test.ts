// The auditor export (0320, ADR-0321).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GlAccountRow, GlExportLineRow } from '../src/api.ts';
import { chartCsv, exportFileName, exportPeriod, exportTotals, lineWhat, linesCsv } from '../src/auditor-export.ts';
import { MAX_GL_PERIOD_DAYS } from '../src/general-ledger.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502000_books_export.sql');
const SCREEN = read('apps/console/src/screens/AuditorExport.tsx');

const line = (over: Partial<GlExportLineRow>): GlExportLineRow => ({
  entry_seq: 1, entry_id: 'e1', entry_date: '2026-03-05', source_kind: 'journal', source_id: 's1', about: 'journal',
  reverses_kind: null, reference: 'JV-0001', line_no: 1, account_code: '1110', account_en: 'Cash', account_ar: 'النقد',
  account_type: 'asset', amount_minor: 0, facility_code: null, branch_code: null, supplier_code: null, cost_centre_code: null,
  ...over,
});

test('a period is whole months, both counted, sent as the first day and the day after the last', () => {
  assert.deepEqual(exportPeriod('2026-01', '2026-03'), { ok: true, from: '2026-01-01', to: '2026-04-01' });
  assert.deepEqual(exportPeriod('2026-12', '2026-12'), { ok: true, from: '2026-12-01', to: '2027-01-01' });
  assert.deepEqual(exportPeriod('٢٠٢٦-٠١', '2026-01'), { ok: true, from: '2026-01-01', to: '2026-02-01' });
  assert.deepEqual(exportPeriod('2026-03', '2026-01'), { ok: false, problem: 'reversed' });
  assert.deepEqual(exportPeriod('', '2026-01'), { ok: false, problem: 'month' });
  assert.deepEqual(exportPeriod('2026-13', '2026-13'), { ok: false, problem: 'month' });
});

test('twelve months fit 0320\'s 366 days, thirteen do not', () => {
  assert.equal(MAX_GL_PERIOD_DAYS, 366);
  assert.match(MIGRATION, /erp\.assert_gl_period\(p_from, p_to\)/);
  assert.equal(exportPeriod('2028-01', '2028-12').ok, true);
  assert.deepEqual(exportPeriod('2026-01', '2027-01'), { ok: false, problem: 'too_long' });
});

test('the totals are BigInt and say whether the file balances', () => {
  const big = 2 ** 52;
  const t = exportTotals([
    line({ entry_id: 'a', line_no: 1, amount_minor: big }), line({ entry_id: 'a', line_no: 2, amount_minor: -big }),
    line({ entry_id: 'b', line_no: 1, amount_minor: 29 }), line({ entry_id: 'b', line_no: 2, amount_minor: -29 }),
  ]);
  assert.deepEqual(t, { entries: 2, lines: 4, debit: BigInt(big) + 29n, credit: BigInt(big) + 29n });
});

test('the lines CSV puts debits and credits apart in riyals, quotes what would split and defuses a formula', () => {
  const csv = linesCsv('en', [
    line({ amount_minor: 12345, supplier_code: '=CMD()' }),
    line({ line_no: 2, account_code: '2110', account_en: 'Payables, trade', amount_minor: -12345 }),
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  const rows = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(rows.length, 4);
  assert.match(rows[0]!, /^Entry no\.,Date,What,Reference,Line,Account code,Account,Type,Debit \(SAR\),Credit \(SAR\)/);
  assert.match(rows[1]!, /,123\.45,,/);
  assert.match(rows[1]!, /'=CMD\(\)/);
  assert.match(rows[2]!, /"Payables, trade"/);
  assert.match(rows[2]!, /,,123\.45,/);
  assert.match(rows[3]!, /Total,.*123\.45,123\.45/);
});

test('a line is worded as the general ledger words it, a reversal naming what it reverses', () => {
  assert.equal(lineWhat('en', line({ about: 'reversal', reverses_kind: 'journal' })).length > 0, true);
  assert.equal(lineWhat('en', line({ about: 'something_new' })), 'something_new');
});

test('the chart CSV lists every account in code order, in both names', () => {
  const acc = (code: string, en: string): GlAccountRow => ({
    gl_account_id: code, code, sys_key: code === '1110' ? 'CASH_HQ' : null, account_type: 'asset', statement_group: 'cash',
    name_en: en, name_ar: 'حساب', active: true, as_of_decision_id: 'd',
  });
  const rows = chartCsv('ar', [acc('1120', 'Bank'), acc('1110', 'Cash')]).slice(1).trimEnd().split('\r\n');
  assert.equal(rows.length, 3);
  assert.match(rows[1]!, /^1110,Cash,حساب,.*,CASH_HQ,/);
  assert.match(rows[2]!, /^1120,Bank,/);
});

test('the file names say what and when', () => {
  assert.equal(exportFileName('lines', '2026-01', '2026-03'), 'books-lines-2026-01-to-2026-03.csv');
  assert.equal(exportFileName('chart', '2026-01', '2026-03'), 'chart-of-accounts.csv');
});

test('the page is built, on read on the books, and holds no timer and no write', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'auditor_export');
  assert.ok(entry);
  assert.equal(entry.capability, 'finance.ledger');
  assert.equal(entry.action, 'read');
  assert.equal(entry.planned, undefined);
  assert.deepEqual(parseRoute('#auditor_export'), { screen: 'auditor_export' });
  assert.equal(formatRoute({ screen: 'auditor_export' }), '#auditor_export');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|useWrite/);
});

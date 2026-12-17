// The general ledger (0314, ADR-0314).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GlLineRow, TrialBalanceRow } from '../src/api.ts';
import { aboutKeys, balances, BOOKED_KINDS, MAX_GL_PERIOD_DAYS, runningLines, trialByType, trialTotals } from '../src/general-ledger.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219501400_books_keep_stock.sql');
const SCREEN = read('apps/console/src/screens/GeneralLedger.tsx');

const row = (over: Partial<TrialBalanceRow> = {}): TrialBalanceRow => ({
  gl_account_id: 'a', code: '1311', account_type: 'asset', statement_group: 'inventory', name_en: 'Stock', name_ar: 'المخزون',
  active: true, opening_minor: 0, debit_minor: 0, credit_minor: 0, closing_minor: 0, ...over,
});

const line = (over: Partial<GlLineRow> = {}): GlLineRow => ({
  entry_id: 'e', seq: '1', entry_date: '2026-12-17', source_kind: 'stock', source_id: 's', about: 'receipt', reverses_kind: null,
  line_no: 1, amount_minor: 100, facility_id: null, facility_code: null, facility_en: null, facility_ar: null, branch_id: null,
  branch_code: null, branch_en: null, branch_ar: null, supplier_id: null, supplier_code: null, supplier_en: null, supplier_ar: null,
  cost_centre_id: null, cost_centre_code: null, cost_centre_en: null, cost_centre_ar: null,
  ...over,
});

test('the period bound is 0314\'s', () => {
  assert.match(MIGRATION, new RegExp(`p_to - p_from > ${MAX_GL_PERIOD_DAYS}`));
});

test('the trial balance is added up in BigInt and balances only when debits equal credits', () => {
  const rows = [
    row({ gl_account_id: '1', debit_minor: 99000, closing_minor: 99000 }),
    row({ gl_account_id: '2', code: '2110', account_type: 'liability', credit_minor: 9000, closing_minor: -9000 }),
    row({ gl_account_id: '3', code: '5330', account_type: 'cost', credit_minor: 90000, closing_minor: -90000 }),
    row({ gl_account_id: '4', code: '6990', account_type: 'expense' }),
  ];
  const totals = trialTotals(rows);
  assert.deepEqual(totals, { opening: 0n, debit: 99000n, credit: 99000n, closing: 0n });
  assert.equal(balances(totals), true);
  assert.equal(balances({ ...totals, credit: 1n }), false);
  assert.deepEqual(trialByType(rows, false).map((g) => [g.type, g.rows.map((r) => r.code)]),
    [['asset', ['1311']], ['liability', ['2110']], ['cost', ['5330']]]);
  assert.equal(trialByType(rows, true).length, 4, 'an account with nothing is shown when asked');
  const big = trialTotals([row({ debit_minor: Number.MAX_SAFE_INTEGER }), row({ debit_minor: Number.MAX_SAFE_INTEGER })]);
  assert.equal(big.debit, 2n * BigInt(Number.MAX_SAFE_INTEGER), 'no float rounds a total');
});

test('an account\'s lines carry the balance after each, from what it held before', () => {
  assert.deepEqual(runningLines(500, [line({ amount_minor: 100 }), line({ line_no: 2, amount_minor: -700 })]).map((l) => l.after), [600n, -100n]);
});

test('every kind 0314 books is worded in both languages, and a reversal names what it reverses', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const k of BOOKED_KINDS) {
      if (k === 'reversal') continue;
      assert.ok(t(lang, `gl_about_${k}` as Key).length > 0, k);
    }
    assert.match(t(lang, 'gl_about_reversal', { what: 'X' }), /X/);
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: 'gl_period_is_bounded', detail: null, field: null }).text, generic);
  }
  assert.deepEqual(aboutKeys({ about: 'waste', reverses_kind: null }), { key: 'gl_about_waste', reverses: null });
  assert.deepEqual(aboutKeys({ about: 'reversal', reverses_kind: 'dispatch' }), { key: 'gl_about_reversal', reverses: 'gl_about_dispatch' });
  assert.deepEqual(aboutKeys({ about: 'mystery', reverses_kind: null }), { key: null, reverses: null });
  assert.deepEqual(aboutKeys({ about: '01936f00-0000-7000-8000-000000000001', reverses_kind: null, source_kind: 'fixed_asset_depreciation' }),
    { key: 'gl_about_fixed_asset_depreciation', reverses: null });
  assert.deepEqual(aboutKeys({ about: 'credit', reverses_kind: null, source_kind: 'customer_invoice' }),
    { key: 'gl_about_customer_credit', reverses: null }, 'a customer credit note is no supplier invoice');
  assert.deepEqual(aboutKeys({ about: 'invoice', reverses_kind: null, source_kind: 'customer_invoice' }),
    { key: 'gl_about_customer_invoice', reverses: null });
  assert.deepEqual(aboutKeys({ about: 'reversal', reverses_kind: 'bank_booking' }), { key: 'gl_about_reversal', reverses: 'gl_about_bank_booking' });
  for (const k of BOOKED_KINDS) if (k !== 'cost_set') assert.match(MIGRATION + read('supabase/migrations/20261219501100_stock_below_zero_with_a_warning.sql') + PAYABLES, new RegExp(`'${k}'`), k);
});

test('the page writes nothing, holds no timer and names no actor', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|useWrite|actor/);
});

const PAYABLES = read('supabase/migrations/20261219501500_books_keep_payables.sql')
  + read('supabase/migrations/20261219501600_books_keep_branches.sql')
  + read('supabase/migrations/20261219501700_journals_and_month_close.sql')
  + read('supabase/migrations/20261219501800_fixed_assets.sql')
  + read('supabase/migrations/20261219501900_bank_statements.sql')
  + read('supabase/migrations/20261219502600_customers.sql')
  + read('supabase/migrations/20261219502700_bank_lines_booked.sql')
  + read('supabase/migrations/20261219502800_vat_returns_filed_and_paid.sql');

test('every entry 0315 and 0316 book is worded: what erp.gl_book() and erp.gl_book_mirror() are told it is about', () => {
  const abouts = new Set<string>();
  for (const m of PAYABLES.matchAll(/perform erp\.gl_book(?:_mirror)?\('[a-z_]+', [a-z_.]+, '([a-z_]+)', (?:'([a-z_]+)'|null|[a-z_.]+)/g)) {
    abouts.add(m[1]!);
    if (m[2] !== undefined) abouts.add(m[2]);
  }
  assert.ok(abouts.size >= 9, [...abouts].join(' '));
  for (const k of abouts) assert.ok((BOOKED_KINDS as readonly string[]).includes(k), k);
});

test('a line names its cost centre where it has one', () => {
  assert.match(read('apps/console/src/screens/GeneralLedger.tsx'), /l\.cost_centre_code !== null/);
});

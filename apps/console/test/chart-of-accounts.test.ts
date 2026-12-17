// The chart of accounts (0313, ADR-0313).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GlAccountRow } from '../src/api.ts';
import {
  ACCOUNT_TYPES, accountHolds, chartByType, CODE_PATTERN, codeInput, GROUPS_OF, LEDGER, ledgerRights, MAX_ACCOUNT_NAME,
  MAX_ACCOUNT_REASON, maySwitchOff, nameInput, setAccountBody, switchAccountBody, typeOfCode,
} from '../src/chart-of-accounts.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import type { Viewer } from '../src/navigation.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219501300_chart_of_accounts.sql');
const SCREEN = read('apps/console/src/screens/ChartOfAccounts.tsx');

function viewer(actions: readonly string[], state = 'pilot', preview = false): Viewer {
  const permissions = new Set(actions.map((a) => `${LEDGER}:${a}`));
  return { states: new Map([[LEDGER, state]]), permissions, preview } as unknown as Viewer;
}

const row = (over: Partial<GlAccountRow> = {}): GlAccountRow => ({
  gl_account_id: 'a', code: '6110', sys_key: null, account_type: 'expense', statement_group: 'operating',
  name_en: 'Rent', name_ar: 'الإيجار', active: true, as_of_decision_id: 'd', ...over,
});

test('the types, groups, code pattern and bounds are 0313\'s', () => {
  assert.match(MIGRATION, new RegExp(`account_type in \\(${ACCOUNT_TYPES.map((k) => `'${k}'`).join(', ')}\\)`));
  for (const [type, groups] of Object.entries(GROUPS_OF)) {
    const list = groups.map((g) => `'${g}'`).join(', ');
    // 0313 writes the last type, expense, as its else.
    const head = type === 'expense' ? 'else' : `when '${type}'\\s+then`;
    assert.match(MIGRATION, new RegExp(`${head}\\s+statement_group in \\(${list}\\)`), type);
  }
  assert.match(MIGRATION, /check \(code ~ '\^\[1-9\]\[0-9\]\{2,5\}\$'\)/);
  assert.equal(CODE_PATTERN.source, '^[1-9][0-9]{2,5}$');
  assert.match(MIGRATION, new RegExp(`length\\(name_en\\) between 1 and ${MAX_ACCOUNT_NAME}`));
  assert.match(MIGRATION, new RegExp(`length\\(reason\\) between 1 and ${MAX_ACCOUNT_REASON}`));
  assert.match(MIGRATION, /'finance\.ledger', 'write'/);
});

test('read and set only organisation-wide, where the capability is open, outside a preview', () => {
  assert.deepEqual(ledgerRights(null, viewer(['read', 'write'])), { reads: true, sets: true });
  assert.deepEqual(ledgerRights('f', viewer(['read', 'write'])), { reads: false, sets: false });
  assert.deepEqual(ledgerRights(null, viewer(['read', 'write'], 'hidden')), { reads: false, sets: false });
  assert.deepEqual(ledgerRights(null, viewer(['read', 'write'], 'read_only')), { reads: true, sets: false });
  assert.deepEqual(ledgerRights(null, viewer(['read', 'write'], 'pilot', true)), { reads: true, sets: false });
  assert.deepEqual(ledgerRights(null, viewer(['read'])), { reads: true, sets: false });
});

test('a code is 3 to 6 digits not starting with 0, and a name 1 to 120 code points', () => {
  assert.equal(codeInput(' 6110 '), '6110');
  for (const bad of ['0110', '61', '1234567', '61a0', '']) assert.equal(codeInput(bad), null, bad);
  assert.equal(nameInput('  Rent '), 'Rent');
  assert.equal(nameInput(' '), null);
  assert.equal(nameInput('ب'.repeat(120)), 'ب'.repeat(120));
  assert.equal(nameInput('x'.repeat(121)), null);
  assert.equal(typeOfCode('1110'), 'asset');
  assert.equal(typeOfCode('5100'), 'cost');
  assert.equal(typeOfCode('9100'), 'expense');
});

test('a set states every field and the stamp; a switch states on or off and the stamp', () => {
  assert.deepEqual(setAccountBody({ decision_id: 'x' }, { code: '6110', account_type: 'expense', statement_group: 'operating',
    name_en: 'Rent', name_ar: 'الإيجار', expected_decision_id: null, reason: ' ' }), {
    decision_id: 'x', code: '6110', account_type: 'expense', statement_group: 'operating', name_en: 'Rent', name_ar: 'الإيجار',
    expected_decision_id: null, reason: null,
  });
  assert.deepEqual(switchAccountBody({ decision_id: 'x' }, false, 'd', ' No longer used. '),
    { decision_id: 'x', active: false, expected_decision_id: 'd', reason: 'No longer used.' });
});

test('a system account is never offered a switch off; the chart groups by type in order, each by code', () => {
  const rights = { reads: true, sets: true };
  assert.equal(maySwitchOff(row(), rights), true);
  assert.equal(maySwitchOff(row({ sys_key: 'EXP:RENT' }), rights), false);
  assert.equal(maySwitchOff(row({ active: false }), rights), false);
  const rows = [row({ gl_account_id: '1', code: '6120' }), row({ gl_account_id: '2', code: '1110', account_type: 'asset', statement_group: 'cash', name_en: 'Cash' }),
    row({ gl_account_id: '3', code: '6110', active: false })];
  assert.deepEqual(chartByType(rows, '', false).map((g) => [g.type, g.rows.map((r) => r.code)]), [['asset', ['1110']], ['expense', ['6120']]]);
  assert.deepEqual(chartByType(rows, '', true).map((g) => g.rows.map((r) => r.code)), [['1110'], ['6110', '6120']]);
  assert.deepEqual(chartByType(rows, 'cash', true).map((g) => g.rows.map((r) => r.code)), [['1110']]);
  assert.equal(accountHolds([row()], 'd'), true);
  assert.equal(accountHolds(null, 'd'), false);
  assert.equal(accountHolds([row({ as_of_decision_id: 'later' })], 'd', row().gl_account_id), true,
    'a new account someone changed before Start over was still added');
  assert.equal(accountHolds([row({ as_of_decision_id: 'later' })], 'd'), false, 'a change is held by its own decision only');
});

test('every type, group and 0313 refusal is worded in both languages', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const k of ACCOUNT_TYPES) assert.notEqual(t(lang, `coa_type_${k}` as Key), undefined, k);
    for (const g of Object.values(GROUPS_OF).flat()) assert.notEqual(t(lang, `coa_group_${g}` as Key), undefined, g);
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    const named = new Set([...MIGRATION.matchAll(/constraint = '(gl_account_[a-z_]+)'/g)].map((m) => m[1]!));
    assert.ok(named.size >= 10);
    for (const c of named) {
      if (c === 'gl_account_decision_pkey' || c === 'gl_account_pkey' || c === 'gl_account_never_deleted') continue;
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${c} in ${lang}`);
    }
  }
});

test('the page holds no timer and names no actor', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.doesNotMatch(SCREEN, /actor|person_id/);
});

// A second approval for large payments (0308, ADR-0308).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SecondApprovalRow } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import type { Viewer } from '../src/navigation.ts';
import {
  limitBody, limitInput, MAX_SECOND_REASON, mayAnswer, SECOND_APPROVAL, secondApprovalRights, secondBody, secondHolds,
} from '../src/second-approval.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500800_payment_second_approval.sql');
const SCREEN = read('apps/console/src/screens/SecondApproval.tsx');

function viewer(actions: readonly string[], state = 'pilot', preview = false): Viewer {
  const permissions = new Set(actions.map((a) => `${SECOND_APPROVAL}:${a}`));
  return { states: new Map([[SECOND_APPROVAL, state]]), permissions, preview } as unknown as Viewer;
}

const row = (over: Partial<SecondApprovalRow> = {}): SecondApprovalRow => ({
  payment_request_id: 'r', state: 'waiting', supplier_id: 's', supplier_code: 'SUP', supplier_name_en: 'S', supplier_name_ar: 'س',
  invoice_number: null, amount_minor: 300000, pay_by: '2026-12-20', limit_minor: 200000, total_minor: 300000,
  approved_by: 'cfo', approved_by_name_en: 'C', approved_by_name_ar: 'م', needed_at: '', answered_by: null,
  answered_by_name_en: null, answered_by_name_ar: null, answered_at: null, reason: null, ...over,
});

test('the capability, its actions and its reason bound are 0308\'s', () => {
  assert.match(MIGRATION, new RegExp(`'${SECOND_APPROVAL.replace('.', '\\.')}', 'write'`));
  assert.match(MIGRATION, new RegExp(`'${SECOND_APPROVAL.replace('.', '\\.')}', 'approve'`));
  assert.match(MIGRATION, new RegExp(`length\\(reason\\) between 1 and ${MAX_SECOND_REASON}`));
});

test('set and answered only organisation-wide, where the capability is open, outside a preview', () => {
  assert.deepEqual(secondApprovalRights(null, viewer(['write', 'approve'])), { setsLimit: true, gives: true });
  assert.deepEqual(secondApprovalRights('f', viewer(['write', 'approve'])), { setsLimit: false, gives: false });
  assert.deepEqual(secondApprovalRights(null, viewer(['write', 'approve'], 'hidden')), { setsLimit: false, gives: false });
  assert.deepEqual(secondApprovalRights(null, viewer(['write', 'approve'], 'pilot', true)), { setsLimit: false, gives: false });
  assert.deepEqual(secondApprovalRights(null, viewer(['approve'])), { setsLimit: false, gives: true });
});

test('a limit is riyals read by their digits, and empty switches it off', () => {
  assert.deepEqual(limitInput('2000.29'), { ok: true, value: 200029 });
  assert.deepEqual(limitInput('  '), { ok: true, value: null });
  assert.deepEqual(limitInput('0'), { ok: false });
  assert.deepEqual(limitInput('1.234'), { ok: false });
  assert.deepEqual(limitBody({ decision_id: 'd' }, null, null, ' '), { decision_id: 'd', limit_minor: null, expected_decision_id: null, reason: null });
  assert.deepEqual(secondBody({ decision_id: 'd' }, ' Too much. '), { decision_id: 'd', reason: 'Too much.' });
});

test('CONTROL: never offered to whoever raised or first approved the payment, nor once answered', () => {
  const rights = { setsLimit: false, gives: true };
  assert.equal(mayAnswer(row(), 'acc', 'admin', rights), true);
  assert.equal(mayAnswer(row(), 'admin', 'admin', rights), false, 'raised it');
  assert.equal(mayAnswer(row(), 'acc', 'cfo', rights), false, 'approved it first');
  assert.equal(mayAnswer(row({ state: 'given' }), 'acc', 'admin', rights), false);
  assert.equal(mayAnswer(null, 'acc', 'admin', rights), false);
  assert.equal(mayAnswer(row(), 'acc', 'admin', { setsLimit: true, gives: false }), false);
  assert.equal(secondHolds(row({ state: 'given' }), row()), true);
  assert.equal(secondHolds(row(), row()), false);
});

test('every refusal 0308 raises is worded in both languages', () => {
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))]
    .filter((c) => !c.endsWith('_pkey') && c !== 'payment_request_exists');
  assert.ok(raised.length >= 8);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
});

test('the page holds no timer', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
});

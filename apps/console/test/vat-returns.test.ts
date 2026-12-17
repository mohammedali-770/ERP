// The VAT return recorded as filed and paid (0328, ADR-0329).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOOKED_KINDS } from '../src/general-ledger.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { parseRoute, formatRoute } from '../src/route.ts';
import { filingDue, lastDay, MAX_VAT_REFERENCE, mayFile, vatHolds, vatPeriod, vatReturnActions } from '../src/vat-returns.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502800_vat_returns_filed_and_paid.sql');
const SCREEN = read('apps/console/src/screens/VatReturns.tsx');
const APP = read('apps/console/src/App.tsx');

test('the reference bound is 0328\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`length\\(reference\\) between 1 and ${MAX_VAT_REFERENCE}`));
});

test('a period is a whole month or its quarter, sent as its first day and the day after its last', () => {
  assert.deepEqual(vatPeriod('2026-12', 'month'), { from: '2026-12-01', to: '2027-01-01' });
  assert.deepEqual(vatPeriod('2026-11', 'quarter'), { from: '2026-10-01', to: '2027-01-01' });
  assert.deepEqual(vatPeriod('2026-02', 'quarter'), { from: '2026-01-01', to: '2026-04-01' });
  assert.deepEqual(vatPeriod('2026-08', 'month'), { from: '2026-08-01', to: '2026-09-01' });
  assert.equal(lastDay('2027-01-01'), '2026-12-31');
  assert.equal(lastDay('2026-03-01'), '2026-02-28');
});

test('filing is due by the end of the month after the period, and is offered only once it has ended and nothing covers it', () => {
  assert.equal(filingDue('2026-12-01'), '2026-12-31');
  assert.equal(filingDue('2027-01-01'), '2027-01-31');
  assert.equal(filingDue('2026-03-01'), '2026-03-31');
  const nov = vatPeriod('2026-11', 'month');
  assert.equal(mayFile(nov, '2026-12-01', null), true);
  assert.equal(mayFile(nov, '2026-11-30', null), false, 'the last day has not ended');
  assert.equal(mayFile(nov, '2026-12-17', 'r1'), false, 'a standing return covers it');
});

test('a return is paid once while it has VAT to pay, cancelled while unpaid, and nothing is offered without the right', () => {
  assert.deepEqual(vatReturnActions({ status: 'to_pay' }, true), ['pay', 'cancel']);
  assert.deepEqual(vatReturnActions({ status: 'filed' }, true), ['cancel']);
  assert.deepEqual(vatReturnActions({ status: 'paid' }, true), []);
  assert.deepEqual(vatReturnActions({ status: 'cancelled' }, true), []);
  assert.deepEqual(vatReturnActions({ status: 'to_pay' }, false), []);
});

test('a lost decision is known by its own id in the returns read', () => {
  assert.equal(vatHolds([{ last_decision_id: 'a' }, { last_decision_id: 'b' }], 'b'), true);
  assert.equal(vatHolds([{ last_decision_id: 'a' }], 'b'), false);
  assert.equal(vatHolds(null, 'b'), false);
});

test('the books read the return\'s entries as their own kinds', () => {
  for (const k of ['vat_return_filed', 'vat_return_paid']) assert.ok((BOOKED_KINDS as readonly string[]).includes(k), k);
  for (const lang of ['en', 'ar'] as const) {
    for (const k of ['gl_about_vat_return_filed', 'gl_about_vat_return_paid']) assert.notEqual(t(lang, k as Key), k, `${lang} ${k}`);
  }
});

test('every refusal 0328 raises by name is worded in both languages, as is every word the page uses', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!));
  const silent = new Set(['vat_return_decision_pkey', 'gl_month_closed']);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      if (silent.has(c)) continue;
      const text = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(text, generic, `${lang} ${c}`);
    }
  }
  const keys = new Set([...SCREEN.matchAll(/'(vr_[a-z0-9_]+)'/g)].map((m) => m[1]!));
  assert.ok(keys.size > 10);
  for (const k of keys) {
    assert.notEqual(t('en', k as Key), k, k);
    assert.notEqual(t('ar', k as Key), t('en', k as Key), k);
  }
});

test('the page is routed, on the books\' own right, opened by the vat_return entry and holds no timer', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'vat_return');
  assert.ok(entry !== undefined && entry.planned !== true && entry.capability === 'finance.ledger');
  assert.deepEqual(parseRoute(formatRoute({ screen: 'vat_return' } as never)), { screen: 'vat_return' });
  assert.match(APP, /<VatReturns ctx=\{ctx\} \/>/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
});

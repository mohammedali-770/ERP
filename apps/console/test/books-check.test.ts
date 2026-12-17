// The books check before a month is closed (0329, ADR-0330).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOOKS_CHECKS, CHECK_PAGE, checkKey, checkState, defaultMonth, monthFirst, openChecks } from '../src/books-check.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { parseRoute, formatRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502900_books_check.sql');
const SCREEN = read('apps/console/src/screens/BooksCheck.tsx');

test('the checks are 0329\'s, in its order, read from the migration', () => {
  const answered = [...MIGRATION.matchAll(/check_key := '([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(answered, [...BOOKS_CHECKS]);
});

test('each check links a page the console has, and is worded both ways in both languages', () => {
  const ids = new Set(NAVIGATION.flatMap((g) => g.items).map((i) => i.id));
  for (const k of BOOKS_CHECKS) {
    assert.ok(ids.has(CHECK_PAGE[k]), `${k} -> ${CHECK_PAGE[k]}`);
    if (k === 'closed') continue;
    for (const ok of [true, false]) {
      const key = checkKey({ check_key: k, ok }) as Key;
      for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, key), key, `${lang} ${key}`);
      assert.notEqual(t('ar', key), t('en', key), key);
    }
  }
});

test('the page opens on last month, and asks only a whole month by its first day', () => {
  assert.equal(defaultMonth('2026-12'), '2026-11');
  assert.equal(defaultMonth('2027-01'), '2026-12');
  assert.equal(monthFirst('2026-11'), '2026-11-01');
  for (const bad of ['', '2026-1', '2026-13', '2026-11-01', 'x']) assert.equal(monthFirst(bad), null, bad);
});

test('information never counts as open, nor does the month being closed', () => {
  assert.equal(checkState({ ok: true, info: false }), 'ok');
  assert.equal(checkState({ ok: false, info: true }), 'info');
  assert.equal(checkState({ ok: false, info: false }), 'open');
  assert.equal(openChecks([
    { check_key: 'closed', ok: false, info: true },
    { check_key: 'journals', ok: false, info: false },
    { check_key: 'opening', ok: false, info: true },
    { check_key: 'bank', ok: true, info: false },
    { check_key: 'vat', ok: false, info: false },
  ]), 2);
});

test('every refusal 0329 raises by name is worded in both languages, as is every word the page uses', () => {
  const raised = [...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!);
  assert.ok(raised.length > 0);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const text = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(text, generic, `${lang} ${c}`);
    }
  }
  const keys = new Set([...SCREEN.matchAll(/'(bc_[a-z_]+)'/g)].map((m) => m[1]!));
  for (const s of ['ok', 'open', 'info']) keys.add(`bc_state_${s}`);
  for (const k of keys) assert.notEqual(t('ar', k as Key), t('en', k as Key), k);
});

test('the page is routed, on the books\' own right, writes nothing and holds no timer', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'books_check');
  assert.ok(entry !== undefined && entry.planned !== true && entry.capability === 'finance.ledger' && entry.action === 'read');
  assert.deepEqual(parseRoute(formatRoute({ screen: 'books_check' } as never)), { screen: 'books_check' });
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|useWrite/);
});

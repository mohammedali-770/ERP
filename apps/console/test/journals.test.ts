// Journals and month close (0317, ADR-0317).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GlJournalRow } from '../src/api.ts';
import { BOOKED_KINDS } from '../src/general-ledger.ts';
import { t, type Key } from '../src/i18n.ts';
import {
  emptyLine, journalActions, journalBody, journalHolds, journalRights, journalTotals, MAX_JOURNAL_LINE_MEMO, MAX_JOURNAL_LINES, MAX_JOURNAL_MEMO,
  MAX_JOURNAL_REASON, MAX_LINE_MINOR, MIN_JOURNAL_LINES, periodAction, periodHolds, riyalsInput,
} from '../src/journals.ts';
import { failureMessage } from '../src/messages.ts';
import type { Viewer } from '../src/navigation.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { parseRoute, formatRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219501700_journals_and_month_close.sql');
const JOURNALS = read('apps/console/src/screens/Journals.tsx');
const MONTH = read('apps/console/src/screens/MonthClose.tsx');

function viewer(actions: readonly string[], state = 'pilot', preview = false): Viewer {
  const permissions = new Set(actions.map((a) => `finance.ledger:${a}`));
  return { states: new Map([['finance.ledger', state]]), permissions, preview } as unknown as Viewer;
}

const ACC = 'acc-1';
const line = (debit: string, credit: string, accountId = ACC) => ({ ...emptyLine(), accountId, debit, credit });

const journal = (over: Partial<GlJournalRow> = {}): GlJournalRow => ({
  journal_id: 'j', number: 'JV-2026-0001', entry_date: '2026-12-10', memo: 'Rent', state: 'written', total_minor: 100,
  written_by: 'me', written_by_en: 'Me', written_by_ar: 'أنا', written_at: '', reverses_journal_id: null, reverses_number: null,
  reversed_by_journal_id: null, reversed_by_number: null, as_of_decision_id: 'd', decided_by: 'me', decided_by_en: 'Me',
  decided_by_ar: 'أنا', decided_at: '', reason: null, ...over,
});

test('the bounds are 0317\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`jsonb_array_length\\(p_lines\\) not between ${MIN_JOURNAL_LINES} and ${MAX_JOURNAL_LINES}`));
  assert.match(MIGRATION, new RegExp(`length\\(v_memo\\) not between 1 and ${MAX_JOURNAL_MEMO}`));
  assert.match(MIGRATION, new RegExp(`length\\(v_reason\\) > ${MAX_JOURNAL_REASON}`));
  assert.match(MIGRATION, new RegExp(`gl_journal_line_memo_is_canonical\\s+check \\(memo is null or \\(memo = btrim\\(memo\\) and length\\(memo\\) between 1 and ${MAX_JOURNAL_LINE_MEMO}\\)\\)`));
  assert.match(MIGRATION, new RegExp(`v_dr > ${MAX_LINE_MINOR}`));
});

test('riyals are read by their digits into whole halalas, never through a float', () => {
  assert.equal(riyalsInput('0.29'), 29n);
  assert.equal(riyalsInput('22.5'), 2250n);
  assert.equal(riyalsInput('١٠٠'), 10000n);
  assert.equal(riyalsInput(''), 0n);
  for (const bad of ['1,000', '1.234', '-5', 'x', '100000000000']) assert.equal(riyalsInput(bad), null, bad);
});

test('a journal is sent only balanced, each line a debit or a credit, named by its line when not', () => {
  const ok = journalBody('d', '2026-12-10', ' Rent ', [line('500', ''), line('', '500'), emptyLine()]);
  assert.ok(ok.ok);
  assert.deepEqual(ok.body, {
    decision_id: 'd', entry_date: '2026-12-10', memo: 'Rent',
    lines: [
      { gl_account_id: ACC, debit_minor: 50000, credit_minor: 0, branch_id: null, supplier_id: null, cost_centre_id: null, memo: null },
      { gl_account_id: ACC, debit_minor: 0, credit_minor: 50000, branch_id: null, supplier_id: null, cost_centre_id: null, memo: null },
    ],
  }, 'an empty line is left out');
  const bad = (lines: ReturnType<typeof line>[], memo = 'Rent', day = '2026-12-10') => {
    const r = journalBody('d', day, memo, lines);
    return r.ok ? null : r.problem;
  };
  assert.deepEqual(bad([line('1', ''), line('', '0.9')]), { kind: 'unbalanced', difference: 10n });
  assert.deepEqual(bad([line('1', ''), line('1', '1')]), { kind: 'line', line: 2, problem: 'one_side' });
  assert.deepEqual(bad([line('1', ''), line('', '1', '')]), { kind: 'line', line: 2, problem: 'account' });
  assert.deepEqual(bad([line('1.234', ''), line('', '1')]), { kind: 'line', line: 1, problem: 'amount' });
  assert.deepEqual(bad([line('1', ''), { ...line('', '1'), memo: 'x'.repeat(MAX_JOURNAL_LINE_MEMO + 1) }]),
    { kind: 'line', line: 2, problem: 'memo' }, 'a line note past 0317\'s 200 is named before sending');
  assert.deepEqual(bad([line('1', '')]), { kind: 'lines' });
  assert.deepEqual(bad([line('1', ''), line('', '1')], '  '), { kind: 'memo' });
  assert.deepEqual(bad([line('1', ''), line('', '1')], 'Rent', ''), { kind: 'day' });
  assert.deepEqual(journalTotals([line('1.5', ''), line('', '1'), line('x', '')]), { debit: 150n, credit: 100n });
});

test('each step is offered only to whom 0317 takes it from', () => {
  const poster = journalRights(null, viewer(['read', 'write', 'approve']));
  const writer = journalRights(null, viewer(['read', 'write']));
  assert.deepEqual(journalActions(journal({ written_by: 'other' }), 'me', poster), ['post', 'return']);
  assert.deepEqual(journalActions(journal(), 'me', poster), ['withdraw'], 'never one\'s own post');
  assert.deepEqual(journalActions(journal({ written_by: 'other' }), 'me', writer), [], 'write alone posts nothing');
  assert.deepEqual(journalActions(journal({ state: 'posted' }), 'me', poster), ['reverse']);
  assert.deepEqual(journalActions(journal({ state: 'posted', reversed_by_journal_id: 'x' }), 'me', poster), []);
  assert.deepEqual(journalActions(journal({ state: 'posted', reverses_journal_id: 'x' }), 'me', poster), [], 'a reversal is not reversed');
  assert.deepEqual(journalActions(journal({ state: 'posted' }), 'me', writer), []);
  assert.match(MIGRATION, /case when p_kind = 'journal_withdrawn' then 'write' else 'approve' end/);
  assert.match(MIGRATION, /erp\.reverse_gl_journal[\s\S]*?assert_permitted\(p_actor_id, 'finance\.ledger', 'approve', null\)/);
});

test('the books are the organisation\'s: nothing at a facility, nothing written in a preview or while hidden', () => {
  assert.deepEqual(journalRights('fac', viewer(['read', 'write', 'approve'])), { reads: false, writes: false, posts: false });
  assert.deepEqual(journalRights(null, viewer(['read', 'write', 'approve'], 'pilot', true)), { reads: true, writes: false, posts: false });
  assert.deepEqual(journalRights(null, viewer(['read', 'write', 'approve'], 'hidden')), { reads: false, writes: false, posts: false });
});

test('a month is closed when not to come, reopened when closed, only with write', () => {
  const r = journalRights(null, viewer(['read', 'write']));
  assert.equal(periodAction({ month: '2026-12-01', closed: false }, '2026-12-01', r), 'close');
  assert.equal(periodAction({ month: '2027-01-01', closed: false }, '2026-12-01', r), null);
  assert.equal(periodAction({ month: '2026-11-01', closed: true }, '2026-12-01', r), 'reopen');
  assert.equal(periodAction({ month: '2026-11-01', closed: false }, '2026-12-01', journalRights(null, viewer(['read']))), null);
  assert.match(MIGRATION, /erp\.close_gl_month[\s\S]*?assert_permitted\(p_actor_id, 'finance\.ledger', 'write', null\)/);
});

test('a lost write is known by its own decision or its own journal', () => {
  assert.ok(journalHolds([journal({ as_of_decision_id: 'd2' })], 'd2', null));
  assert.ok(journalHolds([journal({ journal_id: 'new' })], 'x', 'new'));
  assert.ok(!journalHolds([journal()], 'x', null));
  assert.ok(periodHolds([{ as_of_decision_id: 'p' }], 'p'));
});

test('every refusal 0317 names is worded in both languages', () => {
  const named = new Set([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!));
  const owners = new Set(['gl_journal_is_fixed', 'gl_journal_is_kept', 'gl_journal_line_is_written_once',
    'gl_journal_decision_pkey', 'gl_period_decision_pkey']);
  for (const c of named) {
    if (owners.has(c)) continue;
    for (const lang of ['en', 'ar'] as const) {
      const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${c} ${lang}`);
    }
  }
});

test('the pages are on the books\' own right, routed, worded and never on a timer', () => {
  const items = NAVIGATION.flatMap((g) => g.items);
  for (const id of ['journals', 'month_end']) {
    const item = items.find((i) => i.id === id);
    assert.equal(item?.capability, 'finance.ledger', id);
    assert.ok(!item?.planned, `${id} is built`);
    assert.deepEqual(parseRoute(formatRoute({ screen: id } as never)), { screen: id });
  }
  for (const src of [JOURNALS, MONTH]) assert.doesNotMatch(src, /setInterval|setTimeout/);
  for (const kind of ['journal', 'journal_reversal']) {
    assert.ok((BOOKED_KINDS as readonly string[]).includes(kind));
    for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, `gl_about_${kind}` as Key), `gl_about_${kind}`);
  }
  assert.match(MIGRATION, /case when j\.reverses_journal_id is null then 'journal' else 'journal_reversal' end/);
});

/**
 * Journals written by hand and the months closed (0317, ADR-0317), the Spicy Meal ERP's
 * journal vouchers and month lock.
 *
 * THIS IS NOT A CONTROL. erp.write_gl_journal() checks the lines balance, each account is on and
 * the month is open; erp.decide_gl_journal() that someone other than the writer posts or returns
 * and only the writer withdraws; erp.reverse_gl_journal() that only a posted journal is reversed;
 * erp.close_gl_month() the rest. This file reads riyals by their digits into whole halalas, adds
 * a journal up in BigInt and offers each step only to whom 0317 takes it from.
 */
import type { GlJournalRow, GlPeriodRow } from './api.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';
import { latinDigits } from './format.ts';

const LEDGER = 'finance.ledger';

/** 0317's bounds, read by test/journals.test.ts from the migration. */
export const MIN_JOURNAL_LINES = 2;
export const MAX_JOURNAL_LINES = 200;
export const MAX_JOURNAL_MEMO = 300;
/** A line's own note, 0317's gl_journal_line_memo_is_canonical. */
export const MAX_JOURNAL_LINE_MEMO = 200;
export const MAX_JOURNAL_REASON = 500;
/** 0317's cap on one line, in halalas. */
export const MAX_LINE_MINOR = 10_000_000_000_000n;

export const JOURNAL_STATES = ['written', 'posted', 'returned', 'withdrawn'] as const;
export type JournalState = (typeof JOURNAL_STATES)[number];

export interface JournalRights {
  /** Read on the books, organisation-wide. */
  readonly reads: boolean;
  /** Write: writes a journal, withdraws one's own, closes and reopens a month. */
  readonly writes: boolean;
  /** Approve: posts or returns another's journal, reverses a posted one; one's own is posted at once. */
  readonly posts: boolean;
}

/** The books are the organisation's: nothing is read or written at a facility, nor in a preview. */
export function journalRights(facilityId: string | null, viewer: Viewer): JournalRights {
  const state = stateOf(viewer, LEDGER);
  const shown = facilityId === null && state !== 'hidden';
  const open = shown && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return {
    reads: shown && holds(viewer, LEDGER, 'read'),
    writes: open && holds(viewer, LEDGER, 'write'),
    posts: open && holds(viewer, LEDGER, 'approve'),
  };
}

/** Riyals typed as whole halalas, by their digits: "22.5" is 2250; empty is nothing; null when unreadable. */
export function riyalsInput(raw: string): bigint | null {
  const v = latinDigits(raw).trim();
  if (v === '') return 0n;
  const m = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return null;
  const halalas = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  return halalas > MAX_LINE_MINOR ? null : halalas;
}

/** One line as the form holds it. */
export interface DraftJournalLine {
  readonly accountId: string;
  /** In riyals, as typed; one of the two is filled. */
  readonly debit: string;
  readonly credit: string;
  /** '' for none. */
  readonly costCentreId: string;
  readonly memo: string;
}

export const emptyLine = (): DraftJournalLine => ({ accountId: '', debit: '', credit: '', costCentreId: '', memo: '' });

export interface JournalLineBody {
  readonly gl_account_id: string;
  readonly debit_minor: number;
  readonly credit_minor: number;
  readonly branch_id: null;
  readonly supplier_id: null;
  readonly cost_centre_id: string | null;
  readonly memo: string | null;
}

export type LineProblem = 'account' | 'amount' | 'one_side' | 'memo';

export type JournalProblem =
  | { readonly kind: 'memo' }
  | { readonly kind: 'day' }
  | { readonly kind: 'lines' }
  | { readonly kind: 'line'; readonly line: number; readonly problem: LineProblem }
  | { readonly kind: 'unbalanced'; readonly difference: bigint };

/** A journal's debits and credits, in BigInt; a line not yet readable counts as nothing. */
export function journalTotals(lines: readonly DraftJournalLine[]): { debit: bigint; credit: bigint } {
  let debit = 0n;
  let credit = 0n;
  for (const l of lines) {
    debit += riyalsInput(l.debit) ?? 0n;
    credit += riyalsInput(l.credit) ?? 0n;
  }
  return { debit, credit };
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The body 0317 is sent, or the first thing wrong with the form, named by its line. */
export function journalBody(decisionId: string, entryDate: string, memo: string, lines: readonly DraftJournalLine[]):
    { ok: true; body: { decision_id: string; entry_date: string; memo: string; lines: JournalLineBody[] } }
    | { ok: false; problem: JournalProblem } {
  const m = memo.trim();
  if (m === '' || [...m].length > MAX_JOURNAL_MEMO) return { ok: false, problem: { kind: 'memo' } };
  if (!isDay(entryDate)) return { ok: false, problem: { kind: 'day' } };
  const kept = lines.filter((l) => l.accountId !== '' || l.debit.trim() !== '' || l.credit.trim() !== '');
  if (kept.length < MIN_JOURNAL_LINES || kept.length > MAX_JOURNAL_LINES) return { ok: false, problem: { kind: 'lines' } };
  const out: JournalLineBody[] = [];
  let sum = 0n;
  for (const l of kept) {
    const line = lines.indexOf(l) + 1;
    if (l.accountId === '') return { ok: false, problem: { kind: 'line', line, problem: 'account' } };
    const dr = riyalsInput(l.debit);
    const cr = riyalsInput(l.credit);
    if (dr === null || cr === null) return { ok: false, problem: { kind: 'line', line, problem: 'amount' } };
    if ((dr > 0n) === (cr > 0n)) return { ok: false, problem: { kind: 'line', line, problem: 'one_side' } };
    sum += dr - cr;
    const note = l.memo.trim();
    if ([...note].length > MAX_JOURNAL_LINE_MEMO) return { ok: false, problem: { kind: 'line', line, problem: 'memo' } };
    out.push({
      gl_account_id: l.accountId, debit_minor: Number(dr), credit_minor: Number(cr), branch_id: null, supplier_id: null,
      cost_centre_id: l.costCentreId === '' ? null : l.costCentreId, memo: note === '' ? null : note,
    });
  }
  if (sum !== 0n) return { ok: false, problem: { kind: 'unbalanced', difference: sum < 0n ? -sum : sum } };
  return { ok: true, body: { decision_id: decisionId, entry_date: entryDate, memo: m, lines: out } };
}

export type JournalAction = 'post' | 'return' | 'withdraw' | 'reverse';

/** The steps 0317 takes from this person on this journal. */
export function journalActions(j: Pick<GlJournalRow, 'state' | 'written_by' | 'reverses_journal_id' | 'reversed_by_journal_id'>,
    personId: string, rights: JournalRights): JournalAction[] {
  const out: JournalAction[] = [];
  if (j.state === 'written') {
    if (rights.posts && j.written_by !== personId) out.push('post', 'return');
    if (rights.writes && j.written_by === personId) out.push('withdraw');
  }
  if (j.state === 'posted' && rights.posts && j.reverses_journal_id === null && j.reversed_by_journal_id === null) out.push('reverse');
  return out;
}

/** Whether what was read holds the lost journal decision: a journal stands on it, or it wrote one. */
export function journalHolds(seen: unknown, decisionId: string, journalId: string | null): boolean {
  const rows = seen as readonly GlJournalRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId || (journalId !== null && r.journal_id === journalId));
}

/** Whether what was read holds the lost month decision. */
export function periodHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly GlPeriodRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId);
}

/** A month offered to be closed: one not closed and not to come; to be reopened: one closed. */
export function periodAction(p: Pick<GlPeriodRow, 'month' | 'closed'>, thisMonth: string, rights: JournalRights): 'close' | 'reopen' | null {
  if (!rights.writes) return null;
  if (p.closed) return 'reopen';
  return p.month <= thisMonth ? 'close' : null;
}

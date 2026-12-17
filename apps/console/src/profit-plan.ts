/**
 * The profit plan (0331, ADR-0332), the Spicy Meal ERP's budgets: a year's twelve monthly figures
 * for each income, cost and expense account, for the company or one branch, beside the books.
 *
 * THIS IS NOT A CONTROL. erp.set_gl_budget() asks approve on the books, checks the account, the
 * year, the branch and the twelve months, and refuses a setting against a decision no longer in
 * force. This file reads riyals by their digits into whole halalas, adds the plan up in BigInt,
 * and offers the change only to whom 0331 takes it from.
 */
import type { GlBudgetRow } from './api.ts';
import { journalRights, riyalsInput } from './journals.ts';
import type { Viewer } from './navigation.ts';

export const MONTHS = 12;

export interface PlanRights {
  readonly reads: boolean;
  /** Approve on the books: his CFO alone sets budgets. */
  readonly sets: boolean;
}

export function planRights(facilityId: string | null, viewer: Viewer): PlanRights {
  const r = journalRights(facilityId, viewer);
  return { reads: r.reads, sets: r.posts };
}

/** Whether a list read after a lost answer holds the setting: its account's stamp is the decision sent. */
export function planHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { decision_id: string | null }[] | null;
  return rows !== null && rows.some((r) => r.decision_id === decisionId);
}

/**
 * Twelve months as typed, in riyals: an empty month has no figure (null), anything else is read
 * by its digits into halalas. `null` with the months that cannot be read, never a guess.
 */
export function monthsInput(raw: readonly string[]): { ok: true; months: (number | null)[] } | { ok: false; bad: number[] } {
  const bad: number[] = [];
  const months = raw.map((v, i) => {
    if (v.trim() === '') return null;
    const h = riyalsInput(v);
    if (h === null) {
      bad.push(i);
      return null;
    }
    return Number(h);
  });
  return bad.length === 0 && raw.length === MONTHS ? { ok: true, months } : { ok: false, bad };
}

/** Halalas as riyals typed back into a field: 2250 is "22.50", null is empty. */
export function monthText(v: number | null): string {
  if (v === null) return '';
  const h = BigInt(v);
  const frac = h % 100n;
  return frac === 0n ? String(h / 100n) : `${h / 100n}.${String(frac).padStart(2, '0')}`;
}

export interface PlanLine {
  readonly row: GlBudgetRow;
  readonly budget: bigint;
  readonly actual: bigint;
  /** Actual less budget: more than planned for income is good, for a cost it is not. */
  readonly difference: bigint;
  /** Whether the difference goes against the plan: income short of it, a cost over it. */
  readonly against: boolean;
}

/**
 * Each account's year to the month chosen (1 to 12): its budget and the books' actual summed in
 * BigInt, months with no figure counting as nothing. Income and costs are totalled apart, and
 * the plan's profit is income less costs.
 */
export function planToMonth(rows: readonly GlBudgetRow[], through: number) {
  const upTo = (xs: readonly (number | null)[]) => xs.slice(0, through).reduce<bigint>((n, v) => n + BigInt(v ?? 0), 0n);
  const lines: PlanLine[] = rows.map((row) => {
    const budget = upTo(row.budget);
    const actual = upTo(row.actual);
    const difference = actual - budget;
    const income = row.account_type === 'income';
    return { row, budget, actual, difference, against: income ? difference < 0n : difference > 0n };
  });
  const sum = (income: boolean, k: 'budget' | 'actual') =>
    lines.filter((l) => (l.row.account_type === 'income') === income).reduce((n, l) => n + l[k], 0n);
  const income = { budget: sum(true, 'budget'), actual: sum(true, 'actual') };
  const costs = { budget: sum(false, 'budget'), actual: sum(false, 'actual') };
  return {
    lines, income, costs,
    profit: { budget: income.budget - costs.budget, actual: income.actual - costs.actual },
  };
}

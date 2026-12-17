/**
 * Monthly budgets (module 21, gap 46, ADR-0067), kept out of .tsx so test/budgets.test.ts can
 * read it.
 *
 * A BUDGET IS A MONTH'S FIGURE FOR ONE COST CENTRE AND ONE EXPENSE CATEGORY (the owner,
 * 2026-12-17). The month is named by its first day, and the console's month is Riyadh's.
 *
 * THE ACCOUNTANT PROPOSES, THE CFO APPROVES (the owner, 2026-12-17): whoever raises payment
 * requests proposes a figure, or withdraws one waiting; whoever approves them approves or
 * rejects it, never one they proposed. Only an approved figure counts.
 *
 * OVER BUDGET WARNS, NEVER BLOCKS (the owner, 2026-12-17): the request page tells the CFO how
 * far over a request would take its month's budget, and still offers approve.
 *
 * SPENT IS WHAT IS APPROVED OR PAID, BY THE MONTH OF ITS DAY TO PAY BY (the owner, 2026-12-17):
 * 0059 counts it; the console only shows it.
 *
 * MONEY IS NEVER A FLOAT (F1): a figure is typed in riyals and read into whole halalas by its
 * digits, nothing or more, within 0059's cap; totals are added in BigInt.
 *
 * Requirements: FIN-009 · PRG-014
 */
import type { BudgetDecision, BudgetRow, DecideBudgetInput, PaymentRequestBudget, ProposeBudgetInput } from './api.ts';
import { latinDigits } from './format.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** 0059's cap on a figure: 100 billion riyals, in halalas. */
export const MAX_BUDGET_MINOR = 10_000_000_000_000n;

/** What the person may do: read with the requests; propose and withdraw with write; approve and reject with approve. */
export function budgetRights(payments: PaymentRequestRights): { reads: boolean; proposes: boolean; decides: boolean } {
  return { reads: payments.sees, proposes: payments.sees && payments.raises, decides: payments.sees && payments.approves };
}

/** A figure typed in riyals as whole halalas: "1500" → 150000; nothing is a figure too. At most two decimals. */
export function budgetAmountInput(raw: string): { ok: true; value: number } | { ok: false } {
  const v = latinDigits(raw).trim();
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return { ok: false };
  const halalas = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  if (halalas > MAX_BUDGET_MINOR) return { ok: false };
  return { ok: true, value: Number(halalas) };
}

/** The month as the edge takes it: a month picked as "YYYY-MM" is named by its first day. */
export function monthFirst(month: string): string {
  return `${month}-01`;
}

/** What is offered on one line: propose, and on a figure waiting, approve and reject to whoever did not propose it, withdraw to whoever proposes. */
export function budgetActions(row: Pick<BudgetRow, 'proposed_minor' | 'proposed_by'>, personId: string,
                              rights: { proposes: boolean; decides: boolean }): readonly ('propose' | BudgetDecision)[] {
  const out: ('propose' | BudgetDecision)[] = [];
  const waiting = row.proposed_minor !== null;
  if (waiting && rights.decides && row.proposed_by !== personId) out.push('approve', 'reject');
  if (rights.proposes) out.push('propose');
  if (waiting && rights.proposes) out.push('withdraw');
  return out;
}

/** What is left of an approved figure: negative when over; null where none is approved. */
export function budgetLeft(row: Pick<BudgetRow, 'approved_minor' | 'spent_minor'>): number | null {
  return row.approved_minor === null ? null : Number(BigInt(row.approved_minor) - BigInt(row.spent_minor));
}

/** The month's totals, in BigInt: what is approved, and what is spent, with a budget or without. */
export function budgetTotals(rows: readonly BudgetRow[]): { approved: number; spent: number; unbudgeted: number } {
  let approved = 0n;
  let spent = 0n;
  let unbudgeted = 0n;
  for (const r of rows) {
    spent += BigInt(r.spent_minor);
    if (r.approved_minor === null) unbudgeted += BigInt(r.spent_minor);
    else approved += BigInt(r.approved_minor);
  }
  return { approved: Number(approved), spent: Number(spent), unbudgeted: Number(unbudgeted) };
}

/** What the request page says to the CFO: over by how much, within, or no budget approved. */
export function budgetWarning(b: PaymentRequestBudget): 'over' | 'within' | 'none' {
  if (b.approved_minor === null || b.over_minor === null) return 'none';
  return b.over_minor > 0 ? 'over' : 'within';
}

/** A proposal: against the decision read, null for a budget not yet set; a reason left empty is null. */
export function proposeBody(ids: { decision_id: string; budget_id: string }, f: {
  month: string; expenseCategoryId: string; costCentreId: string; amountMinor: number; reason: string;
}, expected: string | null): ProposeBudgetInput {
  const reason = f.reason.trim();
  return {
    decision_id: ids.decision_id, budget_id: ids.budget_id, month: f.month, expense_category_id: f.expenseCategoryId,
    cost_centre_id: f.costCentreId, amount_minor: f.amountMinor, expected_decision_id: expected,
    reason: reason === '' ? null : reason,
  };
}

/** A decision: against the stamp read; a reason left empty is null, and a rejection needs one (0059). */
export function decideBudgetBody(ids: { decision_id: string }, reason: string, expected: string): DecideBudgetInput {
  const r = reason.trim();
  return { decision_id: ids.decision_id, expected_decision_id: expected, reason: r === '' ? null : r };
}

/** Did the month's list take the lost decision? Then it was recorded. */
export function budgetHoldsDecision(rows: readonly BudgetRow[], budgetId: string, decisionId: string): boolean {
  return rows.some((r) => r.budget_id === budgetId && r.as_of_decision_id === decisionId);
}

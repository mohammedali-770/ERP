/**
 * Purchase budgets: spent, on order and left (0309, ADR-0309).
 *
 * THIS IS NOT A CONTROL. erp.set_purchase_budget() asks approve on finance.payment_requests and
 * erp.purchase_budgets() works out what was spent and what is on order. This file only offers
 * what those will take, builds what is sent, and sets the figures side by side in BigInt.
 */
import type { PurchaseBudgetRow } from './api.ts';
import { budgetAmountInput } from './budgets.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

export const PURCHASE_BUDGET_AREAS = ['warehouse', 'factory', 'maintenance'] as const;
export type PurchaseBudgetArea = typeof PURCHASE_BUDGET_AREAS[number];

/** 0309's reason bound. */
export const MAX_PURCHASE_BUDGET_REASON = 500;

/** Read with payment requests; set with their approve, which only the CFO and the administrator hold. */
export function purchaseBudgetRights(payments: PaymentRequestRights): { reads: boolean; sets: boolean } {
  return { reads: payments.sees, sets: payments.sees && payments.approves };
}

/** A figure typed in riyals, read by its digits; empty clears this month's own figure. */
export function purchaseBudgetInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  if (raw.trim() === '') return { ok: true, value: null };
  return budgetAmountInput(raw);
}

/** The body: the month by its first day, the area, the figure or null, and this month's own stamp. */
export function purchaseBudgetBody(ids: { decision_id: string }, month: string, area: PurchaseBudgetArea,
                                   amountMinor: number | null, expectedDecisionId: string | null, reason: string) {
  return { decision_id: ids.decision_id, month, area, amount_minor: amountMinor, expected_decision_id: expectedDecisionId,
           reason: reason.trim() === '' ? null : reason.trim() };
}

export type BudgetBand = 'none' | 'within' | 'near' | 'over';

/** How much of the figure is used, spent and on order together, as whole percent in BigInt; null with no figure. */
export function usedPercent(row: Pick<PurchaseBudgetRow, 'budget_minor' | 'spent_minor' | 'on_order_minor'>): number | null {
  if (row.budget_minor === null) return null;
  const used = BigInt(row.spent_minor) + BigInt(row.on_order_minor ?? 0);
  if (row.budget_minor === 0) return used === 0n ? 0 : null;
  return Number((used * 100n) / BigInt(row.budget_minor));
}

/** Over once left is below nothing; near from 90% used, as his page warns. */
export function budgetBand(row: Pick<PurchaseBudgetRow, 'budget_minor' | 'spent_minor' | 'on_order_minor' | 'left_minor'>): BudgetBand {
  if (row.budget_minor === null || row.left_minor === null) return 'none';
  if (row.left_minor < 0) return 'over';
  const pct = usedPercent(row);
  return pct !== null && pct >= 90 ? 'near' : 'within';
}

/** Whether what was read holds the lost decision. */
export function purchaseBudgetHolds(rows: readonly PurchaseBudgetRow[] | null, decisionId: string): boolean {
  return rows !== null && rows.some((r) => r.decision_id === decisionId);
}

/** The month's totals across the areas that have a figure, in BigInt. */
export function purchaseBudgetTotals(rows: readonly PurchaseBudgetRow[]): { budget: bigint; spent: bigint; onOrder: bigint } {
  let budget = 0n;
  let spent = 0n;
  let onOrder = 0n;
  for (const r of rows) {
    budget += BigInt(r.budget_minor ?? 0);
    spent += BigInt(r.spent_minor);
    onOrder += BigInt(r.on_order_minor ?? 0);
  }
  return { budget, spent, onOrder };
}

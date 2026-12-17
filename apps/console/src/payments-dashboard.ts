/**
 * The payments dashboard (0221, ADR-0069): what waits for the CFO, what is due, what was paid,
 * and this month's budgets. Read on the person's doing, for Riyadh's today, never on a timer.
 */
import type { BudgetRow, PaymentsDashboard } from './api.ts';
import type { Key } from './i18n.ts';
import { budgetLeft } from './budgets.ts';

export interface Figure {
  readonly key: Key;
  readonly count: number;
  /** Whole halalas, or null where the figure is a count alone. */
  readonly minor: number | null;
  /** The page that lists what the figure counts. */
  readonly href: string;
  /** Needs attention: something overdue, waiting or running low. */
  readonly alert: boolean;
}

/**
 * The figures in the order the CFO reads them. A figure 0221 answered null (petty cash, to
 * whoever does not read it) is left out, never shown as nought.
 */
export function dashboardFigures(d: PaymentsDashboard): readonly Figure[] {
  const all: Array<Figure | null> = [
    { key: 'pdash_requests_waiting', count: d.requests_waiting, minor: d.requests_waiting_minor, href: '#payment_requests', alert: d.requests_waiting > 0 },
    { key: 'pdash_overdue', count: d.overdue, minor: d.overdue_minor, href: '#payment_requests', alert: d.overdue > 0 },
    { key: 'pdash_due_week', count: d.due_week, minor: d.due_week_minor, href: '#payment_requests/calendar', alert: false },
    { key: 'pdash_due_month', count: d.due_month, minor: d.due_month_minor, href: '#payment_requests/calendar', alert: false },
    { key: 'pdash_paid_month', count: d.paid_month, minor: d.paid_month_minor, href: '#payment_requests', alert: false },
    { key: 'pdash_changes_waiting', count: d.changes_waiting, minor: null, href: '#payment_requests/changes', alert: d.changes_waiting > 0 },
    { key: 'pdash_budgets_waiting', count: d.budgets_waiting, minor: null, href: '#payment_requests/budgets', alert: d.budgets_waiting > 0 },
    d.boxes_waiting === null ? null
      : { key: 'pdash_boxes_waiting', count: d.boxes_waiting, minor: null, href: '#petty_cash', alert: d.boxes_waiting > 0 },
    d.top_ups_waiting === null ? null
      : { key: 'pdash_top_ups_waiting', count: d.top_ups_waiting, minor: d.top_ups_waiting_minor, href: '#petty_cash', alert: d.top_ups_waiting > 0 },
    d.boxes_low === null ? null
      : { key: 'pdash_boxes_low', count: d.boxes_low, minor: null, href: '#petty_cash', alert: d.boxes_low > 0 },
  ];
  return all.filter((f): f is Figure => f !== null);
}

/** This month's budgets that have a figure, over budget first, then by least left, in BigInt. */
export function budgetsByPressure(rows: readonly BudgetRow[]): readonly BudgetRow[] {
  return rows.filter((r) => r.approved_minor !== null).slice().sort((a, b) => {
    const la = BigInt(budgetLeft(a)!);
    const lb = BigInt(budgetLeft(b)!);
    return la < lb ? -1 : la > lb ? 1 : 0;
  });
}

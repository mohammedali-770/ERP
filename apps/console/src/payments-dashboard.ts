/**
 * The payments dashboard, its reports and the expense alerts (0306, ADR-0306): the Spicy Meal
 * ERP's Payments Dashboard, Payment Reports (a month, a week, or any two periods side by side)
 * and Expense Alerts. Every figure is the database's, read when asked; the console adds rows up
 * in BigInt and sets two periods beside each other, and never works out a figure of its own.
 *
 * Plain TypeScript, so the Node tests drive it.
 */
import type { BudgetRow, ExpenseAlertRow, PaymentsApprovalsWaiting, PaymentsBreakdownRow, PaymentsReportGroup } from './api.ts';
import { addDays, daysBetween, type Period } from './branch-order-reports.ts';
import { budgetLeft } from './budgets.ts';
import type { Key } from './i18n.ts';

export const REPORT_GROUPS: readonly PaymentsReportGroup[] = ['category', 'cost_centre', 'supplier'];

/** The alert kinds 0306 answers, in its order: facts first. */
export const ALERT_KINDS = ['not_paid', 'not_requested', 'possible_repeat', 'above_usual', 'cost_centre_high'] as const;

/** The period just before another, of the same number of days: a month set beside the days before it. */
export function previousPeriod(p: Period): Period {
  const days = daysBetween(p.from, p.to);
  return { from: addDays(p.from, -days), to: p.from };
}

/** The week of seven days that holds `day`, starting on Saturday, as Saudi weeks do. */
export function weekOf(day: string): Period {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  const from = addDays(day, -((dow - 6 + 7) % 7));
  return { from, to: addDays(from, 7) };
}

export interface SideBySideRow {
  readonly group_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly due: bigint;
  readonly before_due: bigint;
  /** null where the report says none (a cost centre's). */
  readonly paid: bigint | null;
  readonly before_paid: bigint | null;
  /** What fell due, this period less the one before. */
  readonly change: bigint;
}

/** Two periods' rows beside each other, by group; a group in only one reads nothing in the other. */
export function sideBySide(now: readonly PaymentsBreakdownRow[], before: readonly PaymentsBreakdownRow[]): SideBySideRow[] {
  const rows = new Map<string, SideBySideRow>();
  const paidOf = (v: number | null): bigint | null => (v === null ? null : BigInt(v));
  for (const r of now) {
    rows.set(r.group_id, { group_id: r.group_id, code: r.code, name_en: r.name_en, name_ar: r.name_ar,
      due: BigInt(r.due_minor), before_due: 0n, paid: paidOf(r.paid_minor), before_paid: r.paid_minor === null ? null : 0n,
      change: BigInt(r.due_minor) });
  }
  for (const r of before) {
    const was = rows.get(r.group_id);
    const due = was?.due ?? 0n;
    rows.set(r.group_id, {
      group_id: r.group_id, code: r.code, name_en: r.name_en, name_ar: r.name_ar,
      due, before_due: BigInt(r.due_minor),
      paid: was?.paid ?? (r.paid_minor === null ? null : 0n),
      before_paid: paidOf(r.paid_minor),
      change: due - BigInt(r.due_minor),
    });
  }
  return [...rows.values()].sort((a, b) => {
    const x = a.due + a.before_due;
    const y = b.due + b.before_due;
    return x === y ? a.code.localeCompare(b.code) : y > x ? 1 : -1;
  });
}

/** A column of a side-by-side report added up in BigInt; null where no row has it. */
export function columnTotal(rows: readonly SideBySideRow[], key: 'due' | 'before_due' | 'paid' | 'before_paid' | 'change'): bigint | null {
  let any = false;
  let sum = 0n;
  for (const r of rows) {
    const v = r[key];
    if (v === null) continue;
    any = true;
    sum += v;
  }
  return any ? sum : null;
}

/** How far a figure is above what it is compared with, in whole percent, BigInt; null with nothing to compare. */
export function percentAbove(amount: number, compare: number | null): bigint | null {
  if (compare === null || compare <= 0) return null;
  return ((BigInt(amount) - BigInt(compare)) * 100n) / BigInt(compare);
}

/** Where an alert opens: its request, else its invoice, else the budgets of its cost centre's month. */
export function alertHref(a: Pick<ExpenseAlertRow, 'payment_request_id' | 'supplier_invoice_id' | 'cost_centre_id'>): string | null {
  if (a.payment_request_id !== null) return `#payment_requests/${a.payment_request_id}`;
  if (a.supplier_invoice_id !== null) return `#supplier_invoices/${a.supplier_invoice_id}`;
  if (a.cost_centre_id !== null) return '#payment_requests/budgets';
  return null;
}

/** The facts and the possibles, counted apart. */
export function alertCounts(alerts: readonly Pick<ExpenseAlertRow, 'certainty'>[]): { facts: number; possibles: number } {
  let facts = 0;
  for (const a of alerts) if (a.certainty === 'fact') facts++;
  return { facts, possibles: alerts.length - facts };
}

/** One count of what else waits for the CFO (0350), with the page that lists it. */
export interface WaitingFigure {
  readonly key: Key;
  readonly count: number;
  /** Whole halalas, or null where the figure is a count alone. */
  readonly minor: number | null;
  readonly href: string;
}

/**
 * What else waits for the CFO, in the order it is read: payment changes, budgets, petty cash
 * boxes, top-ups, then boxes running low. A figure 0350 answered null (petty cash, to whoever does
 * not read it) is left out, never shown as nought.
 */
export function waitingFigures(w: PaymentsApprovalsWaiting): readonly WaitingFigure[] {
  const all: Array<WaitingFigure | null> = [
    { key: 'pdash_changes_waiting', count: w.changes_waiting, minor: null, href: '#payment_requests/changes' },
    { key: 'pdash_budgets_waiting', count: w.budgets_waiting, minor: null, href: '#payment_requests/budgets' },
    w.boxes_waiting === null ? null : { key: 'pdash_boxes_waiting', count: w.boxes_waiting, minor: null, href: '#petty_cash' },
    w.top_ups_waiting === null ? null
      : { key: 'pdash_top_ups_waiting', count: w.top_ups_waiting, minor: w.top_ups_waiting_minor, href: '#petty_cash' },
    w.boxes_low === null ? null : { key: 'pdash_boxes_low', count: w.boxes_low, minor: null, href: '#petty_cash' },
  ];
  return all.filter((f): f is WaitingFigure => f !== null);
}

/**
 * The month's approved budgets with the least left first, over budget leading, compared in
 * BigInt; at most `limit` of them. A budget with no approved figure has nothing to be over.
 */
export function budgetsByPressure(rows: readonly BudgetRow[], limit = 5): readonly BudgetRow[] {
  return rows.filter((r) => r.approved_minor !== null).slice().sort((a, b) => {
    const la = BigInt(budgetLeft(a)!);
    const lb = BigInt(budgetLeft(b)!);
    return la < lb ? -1 : la > lb ? 1 : 0;
  }).slice(0, limit);
}

/**
 * The VAT return recorded as filed and paid (0328, ADR-0329), the Spicy Meal ERP's VAT page.
 *
 * THIS IS NOT A CONTROL. erp.file_vat_return(), erp.pay_vat_return() and erp.cancel_vat_return()
 * ask approve on finance.ledger and judge every period and day. This file only offers what they
 * would take, and names a period the way the reads do: its first day and the day after its last.
 */
import type { VatReturnRow } from './api.ts';

/** 0328's reference bound. */
export const MAX_VAT_REFERENCE = 80;

/** A whole month or quarter, from a month chosen ('YYYY-MM'): its first day and the first after it. */
export function vatPeriod(month: string, span: 'month' | 'quarter'): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = span === 'quarter' ? Math.floor((m - 1) / 3) * 3 + 1 : m;
  const len = span === 'quarter' ? 3 : 1;
  const at = (yy: number, mm: number) => `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-01`;
  const endM = first - 1 + len;
  return { from: at(y, first), to: at(y + Math.floor(endM / 12), (endM % 12) + 1) };
}

/** The period's last day, as people read it. */
export function lastDay(to: string): string {
  const d = new Date(`${to}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Filing is due by the last day of the month after the period ends, as his ERP says. */
export function filingDue(to: string): string {
  const [y, m] = to.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Whether a period may be recorded as filed today: it has ended and nothing standing covers it. */
export function mayFile(period: { from: string; to: string }, today: string, standing: string | null): boolean {
  return standing === null && lastDay(period.to) < today;
}

/** What may be done to a return: paid once if it has VAT to pay, cancelled while unpaid. */
export function vatReturnActions(r: Pick<VatReturnRow, 'status'>, posts: boolean): Array<'pay' | 'cancel'> {
  if (!posts) return [];
  if (r.status === 'to_pay') return ['pay', 'cancel'];
  if (r.status === 'filed') return ['cancel'];
  return [];
}

/** Whether the returns read hold the lost decision. */
export function vatHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { last_decision_id: string }[] | null;
  return rows !== null && rows.some((r) => r.last_decision_id === decisionId);
}

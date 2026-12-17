# ADR-0306 — The payments dashboard, its reports and the expense alerts

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with payment requests.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004
- **Related:** ADR-0061 · ADR-0065 · ADR-0066 · ADR-0303 · ADR-0305 ·
  `supabase/migrations/20261219500600_payments_dashboard.sql` ·
  `supabase/tests/3060_payments_dashboard_test.sql` · `apps/console/src/payments-dashboard.ts`

## Context

The Spicy Meal ERP has a Payments Dashboard (overdue, due in 7, 15 and 30 days, due and paid this
month), Payment Reports (weekly, monthly and any two periods side by side, by category, cost
centre or payee) and Expense Alerts (late payments, missing invoices, amounts well above their
usual level). It adds every figure up from its records when asked. Ours had the payables calendar
and budgets, but no single view of the money.

## Decision

1. **Three reads, nothing kept**, organisation-wide, by whoever reads payment requests:
   `erp.payments_overview()`, `erp.payments_breakdown(from, to, by)` and `erp.expense_alerts()`.
   The overview and the alerts read Riyadh's today in the database, as the payables calendar's
   overdue does, and sweep recurring payments first as every payables read does.
2. **Due is by the day to pay by**, every request not cancelled or rejected. **Paid is by the day
   it was paid**: 0305's parts on their own days, a request paid whole the rest on the day it was
   marked paid (`erp.payment_request_paid()`, the same rule as supplier statements).
3. **A report is a stated period of 1 to 366 days**, grouped by expense category, cost centre or
   supplier. Two periods side by side are two reads; the console sets them beside each other and
   adds them up in BigInt. A month is set beside the same number of days just before it, a week
   (Saturday to Friday) beside the week before.
4. **A cost centre's row says what fell due only.** A split (0303) shares what falls due; a
   payment is not split when paid, so paid by cost centre would be a guess.
5. **The alerts.** Facts: a payment past its day to pay by and not paid (what is left after its
   parts); an invoice past its due day with something still to request. Possibles, unusual next
   to their own history and never wrong in themselves: a payment 25% and 100 riyals above the
   average of its last two to six (its recurring payment's, or its supplier's invoices'); a cost
   centre whose month is 50% and 500 riyals above the average of its last three months that had
   any; a request waiting for approval whose invoice may repeat another (0053). His thresholds.
6. **Not built:** his "missing invoice" and "differs from fixed" (a recurring payment here raises
   its request at its own amount, with no invoice to wait for) and "split mismatch" (0303's parts
   always add up). His in-system reminders 7, 3 and 1 days before are a separate step.

## Consequences

- pgTAP `3060_payments_dashboard_test.sql`; `db:check` finds the three definer reads gated.
- Edge: `GET /payment-requests/dashboard`, `GET /payment-requests/report?from=&to=&by=` (period
  stated, never defaulted; `by` named, anything else a 400), `GET /payment-requests/alerts`.
- Console: Payments → Dashboard and Expense alerts, read when opened, never on a timer; the
  planned "Payments dashboard" entry is gone.

## Addendum, 2026-12-17: what else waits for the CFO, and the month's budgets (0350)

The CFO approves more than payment requests: payment changes (ADR-0062), monthly budgets
(ADR-0067), and petty cash boxes and their top-ups (ADR-0068). The overview counted none of them,
and the dashboard said nothing about budgets. This addendum replaces the payables thread's draft
ADR-0069 (PR 202), which was built before this dashboard arrived from the merge and is closed.

1. **One more read, nothing kept**: `erp.payments_approvals_waiting(actor)` counts payment changes
   asked, budgets proposed, petty cash boxes proposed, top-ups requested (with their amount), and
   active boxes holding less than a quarter of their float. Same right as the overview: whoever
   reads payment requests, organisation-wide.
2. **Petty cash figures follow petty cash's own right.** To whoever does not read petty cash
   organisation-wide they are null, never 0, and the console leaves them out.
3. **Budgets are the month's existing read** (`GET /payment-requests/budgets?month=`), for the
   month of the overview's `today` (the database's Riyadh day, never the browser's clock). The
   dashboard lists the approved ones with the least left first, over budget leading, compared in
   BigInt, at most five, and links the budgets page for the rest.

Consequences: migration `20261219600000` (header 0350); pgTAP `3600_payments_approvals_waiting_test.sql`;
edge `GET /payment-requests/dashboard/waiting`; console "Also waiting for the CFO" cards and a
budgets table on Payments → Dashboard, read when opened, never on a timer
(`apps/console/test/payments-dashboard.test.ts`).

# ADR-0069 — The payments dashboard

- **Status:** Proposed. Built on the recommended answer to the owner's card of 2026-12-17
  ("due and waiting, plus budgets"), not yet answered; a different answer changes the page,
  not the records, since the dashboard keeps nothing
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0065 · ADR-0067 · ADR-0068 ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 6, gap 48)

## Context

Gap 48 is the payments dashboard, its reports, its calendar and its reminders. The payables
calendar (ADR-0065) and the bell's approval lines (ADR-0103) already exist. What is missing is one
page where the CFO sees, at a glance, what money is waiting, what is due, and where the month
stands against its budgets.

Everything it needs is already recorded: payment requests and their states and pay-by days
(0051), recurring payments (0055), budgets (0059) and petty cash boxes and top-ups (0220).

## Decision

1. **A read, never a record.** `erp.payments_dashboard(actor, day)` adds up what is recorded, for
   a day stated by the caller (Riyadh's today in the console, never the edge's UTC clock). It
   keeps nothing, so nothing can drift.
2. **Who reads it.** Whoever reads payment requests, organisation-wide (the accountant, the CFO,
   the administrator). A figure whose own page the person may not open is left out, never shown
   as nothing.
3. **The figures**, each in whole halalas with its count:
   - waiting for approval: payment requests, payment changes, budgets and petty cash boxes and
     top-ups waiting for the CFO;
   - due: approved and not paid, by pay-by day, as overdue, this week and this month;
   - paid this month;
   - petty cash boxes holding less than a quarter of their float;
   - this month's budgets: approved against spent, by cost centre, over budget first.
4. **Every figure opens its page**, where the rows behind it are listed.
5. **No timer.** The page is read on the person's doing, as the home is (0037).

## As built (2026-12-17)

- **Database:** `20261218002100_payments_dashboard.sql` (0221), `erp.payments_dashboard(actor, day)`;
  pgTAP `2210_payments_dashboard_test.sql`. Budgets are read through 0059's own `erp.budgets()`,
  not repeated here.
- **Edge:** `GET /payment-requests/dashboard?day=`, the day stated, never defaulted.
- **Console:** Payment requests › Payments dashboard (`#payment_requests/dashboard`,
  `screens/PaymentsDashboard.tsx`, logic in `src/payments-dashboard.ts`). Riyadh's today and
  month, read once and on "Read again"; every line opens its list; budgets most pressed first.

## Open

- The owner's answer on what the dashboard shows first.
- Reports, a calendar file and reminders (the rest of gap 48) follow, one question at a time.

# ADR-0333 — The books dashboard

- **Status:** Proposed. Built from the Spicy Meal ERP's finance dashboard (`glreports.js`:
  `dashboard()`), whose rules the owner chose over earlier answers (Q4, 2026-12-17). It lives under
  `finance.ledger`, hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0314 · ADR-0317 · ADR-0318 · ADR-0330 · ADR-0331 ·
  `supabase/migrations/20261219503200_books_dashboard.sql` · `supabase/tests/3310_books_dashboard_test.sql` ·
  `supabase/functions/_shared/books.ts` · `apps/console/src/books-dashboard.ts` · `apps/console/src/screens/BooksDashboard.tsx`

## Context

His finance dashboard opens the books: eight balances (cash, CLEARING, receivables, payables, VAT
owed, stock, fixed assets, equity with profit to date), this month against last, twelve months of
sales, other income, cost, expenses and profit, the month's eight biggest costs, the cash accounts,
the journals and petty cash waiting, and last month's books check. Every piece but the twelve months
can already be read: the trial balance (ADR-0314), the chart, journals (ADR-0317), petty cash top-ups
(ADR-0068) and the books check (ADR-0330).

## Decision

1. **`erp.gl_month_results(actor, from, to)`** reads, on read on `finance.ledger` and after the books
   are brought up to date, one row for each month the period touches, even one with nothing booked:
   sales (the `sales` group's income), other income, cost (the `cost` type) and expenses (the
   `expense` type), income turned round. A period is the books' own, 1 to 366 days. It writes nothing.
2. Over the edge, `GET /books/month-results?from&to`, both stated as calendar text, never defaulted.
3. The console's **Books dashboard** page in Finance asks, for Riyadh's today: the trial balance from
   the month's first day to today (balances are its closing figures; the month's costs its movement),
   the twelve months to today, last month's books check, journals written and not yet posted, and the
   petty cash top-ups requested. Top-ups are payables' own right: where it is not held, the card is
   left out, never shown as nought. Everything is added up in BigInt; profit is the console's
   subtraction. Read when the page opens and on **Read again**, never on a timer.

## Consequences

- His "sales link" flag (whether till sales feed the books) is not shown: here till days are always
  booked (ADR-0316).
- Twelve months back from a month's first day to today is never more than 366 days.

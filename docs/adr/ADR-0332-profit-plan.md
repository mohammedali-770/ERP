# ADR-0332 — The profit plan: a budget for each income, cost and expense account

- **Status:** Proposed. Built from the Spicy Meal ERP's budgets (`glreports.js`: `budgets()`,
  `setBudgets()`), whose rules the owner chose over earlier answers (Q4, 2026-12-17). It lives under
  `finance.ledger`, hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · FIN-009 · CAP-P02 · PRG-014
- **Related:** ADR-0067 · ADR-0309 · ADR-0313 · ADR-0314 · ADR-0331 ·
  `supabase/migrations/20261219503100_profit_plan.sql` · `supabase/tests/3300_profit_plan_test.sql` ·
  `supabase/functions/_shared/books.ts` · `apps/console/src/profit-plan.ts` · `apps/console/src/screens/ProfitPlan.tsx`

## Context

The ERP already holds two kinds of budget: ADR-0067's per expense category and cost centre, counting
payment requests, and ADR-0309's purchase budgets per area. His ERP has a third, the books' own: for
a year, a figure per month for every income, cost and expense account, for the company or a branch,
set by its CFO and read beside the books.

## Decision

1. **`erp.gl_budget_decision`** keeps one row each time an account's twelve months are set for a
   year and place (a branch, or the company), against the last decision read for them. The latest is
   in force; a month with null has no figure, and twelve nulls clear it. Written once; nothing else
   is stored.
2. **`erp.set_gl_budget()`** asks approve on `finance.ledger` (the CFO and the administrator), as his
   lets only its CFO. The account is income, cost or expense; the year 2000 to 2100; the place a
   branch or none; each month whole halalas, nothing or more, or null. A retry is answered on
   `gl_budget_decision_pkey`, a moved stamp is `gl_budget_stale`, and a setting that changes nothing
   is `gl_budget_unchanged`.
3. **`erp.gl_budgets(actor, year, branch)`** reads, on read on `finance.ledger` and after the books are
   brought up to date, each account's twelve figures beside the books' movement in each month,
   income turned round; for a branch, only the lines naming it, as his.
4. Over the edge, `GET /books/budgets/{year}` and `/books/budgets/{year}/branches/{id}` read, and
   `POST /books/budgets/{year}/accounts/{id}` sets, stating `branch_id`, `months` (twelve JSON numbers
   or nulls), `expected_decision_id` and `reason`, `null` for none.
5. The console's **Profit plan** page shows the year to the month chosen in BigInt, the difference
   red where it goes against the plan, and offers **Change budget** to the CFO alone. No timer.

## Consequences

- His per-branch budgets for the company are not summed from branches: a company budget is its own,
  as in his.

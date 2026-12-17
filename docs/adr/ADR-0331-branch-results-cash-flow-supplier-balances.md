# ADR-0331 — Results by branch, the cash flow and suppliers' balances

- **Status:** Proposed. Built from the Spicy Meal ERP's statements (`glreports.js`: `branchResults()`,
  `cashFlow()`, `partyBalances()`), whose rules the owner chose over earlier answers (Q4, 2026-12-17).
  They live under `finance.ledger`, hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0314 · ADR-0315 · ADR-0316 · ADR-0318 ·
  `supabase/migrations/20261219503000_branch_results_cash_flow.sql` ·
  `supabase/tests/3290_branch_results_cash_flow_test.sql` · `supabase/functions/_shared/books.ts` ·
  `apps/console/src/statements.ts` · `apps/console/src/screens/FinancialStatements.tsx`

## Context

ADR-0318 drew profit and loss and the balance sheet from the trial balance. His ERP has three more
statements our books can now answer: what each branch earned, where cash came from and went, and
what each supplier is owed. The trial balance alone cannot answer them: they need each line's branch,
supplier and the other side of each cash entry.

## Decision

1. **`erp.gl_branch_results(actor, from, to)`** sums every income, cost and expense line of the period
   by the branch it names, in his columns: sales, food sent (`COGS_FOOD`), the change in the branch's
   stock, waste, short deliveries, maintenance, depreciation and other costs. Lines naming no branch
   are one row. Other income is a column of its own; his left it out of the result.
2. **`erp.gl_cash_flow(actor, from, to)`**: cash is every account in the `cash` group, CLEARING
   included. Each entry of the period that moves cash is set against its other lines, each classed as
   his `cfKey()` classes it, in his order and his three sections. An entry touching OPENING is an
   opening balance, shown apart, never a flow. Cash at the start and the end are rows too, so the
   page says what does not add up instead of hiding it.
3. **`erp.gl_supplier_balances(actor, on)`** sums every line naming a supplier on or before a stated
   day. A balance below nothing is what we owe. Customers' balances stay on the customers page
   (ADR-0327), which already reads them from their invoices and receipts.
4. All three are reads on `finance.ledger`, organisation-wide, after the books are brought up to
   date; a period is the books' own (two calendar days, 1 to 366, the last sent as the day after),
   and a day is stated, never the edge's today.
5. The console adds them as three more views of the financial statements page: the cash flow and
   results by branch over the month, its quarter or the year to date, and supplier balances at the
   month's end. Food cost's share of sales is tenths of a percent in BigInt, rounded half up. No timer.

## Consequences

- His supplier ledger per party is not built: the general ledger's account lines already name each
  line's supplier.
- A budget against actual (his profit plan) needs figures kept by a person, so it is its own step.

## Addendum — profit and loss set beside an earlier period (2026-12-17)

His `profitLoss()` sets a period beside the one before it or the same one last year. The console
does the same from two trial balances (no new route): the month, quarter or year to date chosen,
beside the period just before it of the same months, or twelve months back (the year to date always
against last year's same months). Each account in either period is shown once with both amounts,
and the change is whole percent of the earlier amount in BigInt, never divided by nothing.

## Addendum, 2026-12-17: corrections found in review (0333)

- **The cash flow.** An entry moving cash whose accounts all carry no system key (a cash account
  added by hand, paid to an expense added by hand) was read as neither an opening balance nor a
  flow, since `bool_or(sys_key = 'OPENING')` is null there, and its cash fell into "what the
  movements do not explain". 0333 reads it as false, so the entry is a flow (pgTAP 3320).
- **The total row of results by branch** carried noughts in the columns the table reads from the
  row (waste, short, maintenance, depreciation and other); it now holds each column's sum.
- **The profit plan's form** is bound to the year and place it was opened for: the year and place
  hold still while it is open, so a figure is never sent for a year it did not read.

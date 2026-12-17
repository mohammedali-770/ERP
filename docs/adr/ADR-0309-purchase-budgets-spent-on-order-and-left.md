# ADR-0309 — Purchase budgets: spent, on order and left

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E). The owner chose the
  Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17), this one among them.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-001
- **Related:** ADR-0067 · ADR-0032 · ADR-0041 · ADR-0115 ·
  `supabase/migrations/20261219500900_purchase_budgets.sql` ·
  `supabase/tests/3090_purchase_budgets_test.sql` · `apps/console/src/purchase-budgets.ts`

## Context

The Spicy Meal ERP keeps a monthly purchase budget for three areas: the warehouse, the factory
and maintenance. A month with no figure of its own uses the latest earlier one. Against it, the
page shows what was spent that month before VAT and, for the month in progress, what approved
orders still have to deliver, then what is left and how much is used. Only the CFO sets the
figures.

Ours had budgets (ADR-0067), but per expense category and cost centre, counting payment
requests, proposed by the accountant and approved by the CFO. Those stay. These are a second
kind: they count goods and work bought, where and when they arrived.

## Decision

1. **One log, no projection.** `erp.purchase_budget_decision` holds one row per figure set or
   cleared for a month (named by its first day) and an area (`warehouse`, `factory`,
   `maintenance`), against the last decision read for that month and area. The latest one is in
   force. A cleared figure (`null`) means the month has none of its own. Written once.
2. **Carried.** A month's figure is its own latest decision if that holds a figure, otherwise the
   latest earlier month's that does. The read says which month the figure came from.
3. **What counts, read when asked.** Warehouse and factory: order receipts not reversed at
   facilities of that type, on their business day in the month, each line at its order line's
   price before VAT; and cash purchases not reversed, what was paid before VAT. Maintenance:
   contractors' bills not voided, billed in the month, as billed (a bill is recorded with its VAT
   only, ADR-0115). On order, the month in progress alone (Riyadh's): what approved orders at
   that area's facilities still have to deliver at their price. Left is the figure less spent
   less on order. A return to a supplier is not taken off, as in his system.
4. **Who.** Setting asks approve on `finance.payment_requests`, held by the CFO and the
   administrator, as his system lets only its CFO. Reading asks read on payment requests. No new
   capability: purchase budgets are as hidden as payment requests are.
5. **Nothing is refused.** Going over warns on the page (90% used is "nearly used", below nothing
   left is "over"); no order or purchase is held back, as in his system.

## Consequences

- The console page `#payment_requests/purchase-budgets` (and a Settings row) shows a month's three
  areas, moved a month at a time, totals in BigInt, and sets one area's figure against its stamp.
- A warning on the purchase order form when an order would take its area over is a later step.

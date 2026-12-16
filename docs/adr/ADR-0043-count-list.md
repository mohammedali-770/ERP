# ADR-0043 — Today's count list: the items longest without a count, read from what stock already answers

- **Status:** Proposed. Console only: no migration, no edge change, no new right
- **Date:** 2026-12-16
- **Requirements:** INV-009
- **Related:** ADR-0029 · `apps/console/src/count-list.ts` · `apps/console/src/screens/StockList.tsx`

## Context

The warehouse offered stock-takers a "Today's list": the items least recently counted, so a few
are counted each day and every item comes round (a cycle count, INV-009). The ERP records each
item's latest count on its balance (`stock_balance.last_counted_at`, written by the seam) and
0020's `erp.stock_on_hand()` already answers it, but nothing ordered by it. Gap 6 of the feature
comparison; Phase 1 item 3 of the plan.

## Decision

1. **A second view of Current stock, not a new screen or route.** "Today's count list" beside
   "All items", at the warehouse or factory worked at, for whoever reads stock there.
2. **Nothing new is asked of the database.** The console reads every page of
   `erp.stock_on_hand()` (500 a page, at most 20 pages) and orders the balances itself: never
   counted first, then the oldest count, then by item code in byte order, as 0020 orders codes.
   A facility holds hundreds of items, so this is one or two reads; a read route ordered by
   `last_counted_at` can replace it if a facility ever outgrows that.
3. **What is listed.** Items whose balance is not nothing, above or below zero; one below zero
   needs a count most. 10, 20 or 50 shown. Days since the count are whole days elapsed.
4. **Read when opened and when asked again, never on a timer**, as every console list.

## Consequences

- Recording a count moves an item to the bottom of the list the next time it is read.
- No quantity is parsed: a balance is compared with nothing by its text.

# ADR-0316 — The books book branch shelves, branch waste and till sales

- **Status:** Proposed. The fourth step of the books (the Spicy Meal merge plan, Phase F2c). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · INV-019
- **Related:** ADR-0314 · ADR-0315 · ADR-0039 · ADR-0080 ·
  `supabase/migrations/20261219501600_books_keep_branches.sql` ·
  `supabase/tests/3160_books_keep_branches_test.sql`

## Context

ADR-0314 books what a branch is sent as food cost on the day it leaves. The Spicy Meal ERP
then books what the branches did with it:

- **Waste.** Waste at a branch moves its cost out of food cost and into waste.
- **Shelves.** For each ended month, the branch's last count is valued at cost. The change from
  the month before is booked between stock at branches and the change in branch stock. A month
  with no count keeps the earlier figure.

His ERP books no sales. Ours imports each branch's till sales for each day (ADR-0039).

## Decision

1. **Waste, damage and expiry at a branch**, and their reversals, are each booked once:
   - Debit waste, for the branch.
   - Credit food sent to branches, for the branch.
   - The amount is the moved quantity valued at cost.
2. **The shelves at month end.** For each month that has been over for two days, the branch's
   last closing count (ADR-0080) is valued at cost. Waiting two days means the month's last
   closing count is in. The entry is dated the month's last day:
   - It books stock at branches against the change in branch stock.
   - The amount is the difference from what was booked for the branch before.
   - The month in progress is never booked.
3. **At cost.** A branch keeps no cost of its own. An item is valued at the latest unit cost a
   warehouse or factory held on or before the day, which is his "cost on the day". If the day
   is before the item's first cost, the first cost is used, as 0033 does for stock held before
   its first price.
4. **Till sales**, from each branch's standing import of a day:
   - CLEARING is debited with what the file says was taken.
   - Restaurant sales are credited with the amount without VAT.
   - VAT charged on sales is credited with the difference.

   When a day is imported again, the day as first booked is mirrored, then the new import is
   booked.
5. **One sweep for the reads.** `erp.book_books()` runs the stock, payables and branch sweeps in
   order. Both reads call it, and it is granted to nobody.

## Not yet

- Transfers between branches.
- Till sales taken off branch stock.
- Branch counts that are not closing counts. Each of these is left to the month-end figure.
- Banking the till takings out of CLEARING, which arrives with bank lines.

## Addendum, 2026-12-17: corrections found in review (0333)

- A reversal of branch waste already booked mirrors the entry it reverses. It was priced again at
  the cost of its own sweep, so a warehouse cost changed in between left WASTE holding the
  difference (pgTAP 3320, its CONTROL seen failing without the change).
- `erp.gl_cost_at()` reads a cost worked out from a movement as holding from the moment the stock
  moved, not from when the sweep costed it, as the costing history already does; a person's cost
  holds from when it was set.

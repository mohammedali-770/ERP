# Process mapping — branch order reports

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 12 ([consolidation plan](../program/consolidation-plan.md)).
  Module 11, branch delivery confirmation, is module 10's receipt and needs nothing of its own
  ([ADR-0035](../adr/ADR-0035-branch-order-reports.md), Context)
- **Decided by:** [ADR-0035](../adr/ADR-0035-branch-order-reports.md) (proposed), with the
  owner's decisions R1 to R4 of 2026-12-15
- **Built in:** `supabase/migrations/20261215000200_branch_order_reports.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of the migration that promotes
  `ordering.branch_order_reports` ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the reports: `report_item_summary()` and `report_branch_totals()`
  (`20260929210000_receipts_counts_prices_reports.sql`, revised in
  `20260930090000_dispatch_receipt_cutoffs_par.sql`);
- the screens: `src/components/Accountant/AccountantDashboard.tsx` (the monthly summary) and
  `CustomerOverview.tsx`; and `src/components/Customer/BranchDeliveries.tsx`, the delivery
  confirmation module 11 named;
- `docs/SYSTEM.md` §8.7, "Monitoring and reporting".

**Nothing is migrated here:** a report holds nothing of its own.

---

## The two reports

| | Warehouse | ERP |
|---|---|---|
| Counted | completed orders | orders with a **receipt that stands**: one reversed no longer counts (ADR-0034 B3) |
| Day | the Riyadh day it was completed | the day it was received, in the **supplier's** time zone (R1) |
| Quantity | sent less short less damaged | the same (R2): damage is the sender's loss (B2) |
| Value | quantity × the line's own price, in riyals as `numeric` | the same, in **halalas**, rounded half away from zero as 0026 rounds |
| Grouped by | branch and item, in its sale unit; warehouse and factory tabs | branch, **supplier**, item and **pack**, with the base quantity alongside |
| Per branch | completed orders and value; a warning when every price was zero | orders, lines, **lines priced at nothing**, and value |
| Period | a month, or any range | 1 to 366 days, from a first day to the day after the last |
| Who reads | any signed-in user, under row security | holders of `ordering.branch_order_reports`, organisation-wide or at the supplier; **never a branch** (R3) |
| Export | CSV of what is shown | the same, written by the console (R4) |

## What changes for the people who use it

- **The accountant reads the same two pages.** Rows are per pack, not per item, and amounts
  are exact.
- **A warehouse or factory manager reads their own facility's figures** at that facility,
  and nobody else's.
- **A branch's staff do not read these reports.** They read their own orders (ADR-0034 B4).
- **A late receipt counts on the day it was made.** A receipt reversed comes out of its
  month, and the reversal says who and why.

## Delivery confirmation (module 11)

| | Warehouse (`BranchDeliveries.tsx`) | ERP |
|---|---|---|
| Lists | the branch's dispatched orders, and its last 7 days | the branch's orders, filtered by state (module 10's screens) |
| Records | short and damaged per line, defaulting to 0, with a note | short and damaged per line, **every line stated**, with a note |
| Where | the position chose the branch | the person is assigned to the branch; the position only confirms they are there (B5) |

Nothing is left for a module of its own.

## For operations to confirm

1. **Rows per pack.** Is one row per pack, rather than per item, what the accountant wants
   to reconcile?
2. **The period.** Is a year at a time enough?
3. **Priced at nothing.** Should a branch's total warn when any of its lines was priced at
   nothing?

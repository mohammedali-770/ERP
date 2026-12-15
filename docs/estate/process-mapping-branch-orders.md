# Process mapping — branch orders

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 10 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0034](../adr/ADR-0034-branch-orders.md) (proposed), with the owner's
  decisions B1 to B7 of 2026-12-15
- **Built in:** `supabase/migrations/20261215000100_branch_orders.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of the migration that promotes
  `ordering.branch_orders` ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the order's states and stock: `orders`, `order_items`, `apply_order_stock()` and
  `move_order_line_stock()` (`20260928210000_order_stock_follows_status.sql`);
- dispatch, receipt and the branch's position: `guard_order_changes()`,
  `branch_at()`, `branch_orders()` and `confirm_order_receipt()`
  (`20260930090000_dispatch_receipt_cutoffs_par.sql`);
- numbering and one waiting order (`20260927100000_fix_order_numbers_and_tighten_writes.sql`,
  `20261012090000_one_pending_order_per_branch.sql`);
- the screens: `src/components/Customer/NewOrder.tsx`, `MyOrders.tsx`, `BranchDeliveries.tsx`
  and `src/components/Orders/`.

**Nothing is migrated here:** the warehouse holds demo data only. Open orders at cut-over
are a decision of module 17's opening data.

---

## An order's life

| | Warehouse | ERP |
|---|---|---|
| States | pending, approved, dispatched, completed, cancelled | pending, approved, rejected, cancelled, dispatched, received |
| Kept per | branch and category | branch and **supplying facility** (ADR-0033 O1) |
| One waiting order | per branch and category | per branch and supplier: a second is a change to the first |
| Number | category prefix and a daily sequence | `<supplier>-BO-YYYYMMDD-####`, in the supplier's day, under a lock |
| Day it is for | fixed when first saved, by the cut-off | the same, through `erp.order_day()`, with the cut-off decision named (ADR-0033 §6) |
| Rejected | cancelled, with no reason kept | **rejected**, saying why |
| Approved by | a manager of the category, in two levels | the supplying facility, asked there |
| Changed at approval | quantities edited in place | the lines stated again whole: reduced, raised or added to (B7) |
| Back to an earlier state | completed → pending or cancelled, cancelled → pending | **never**: a later decision reverses an earlier one (B3) |
| Deleted | by an administrator | never: rejected or cancelled |
| History | `order_history`, overwritable by an administrator | every decision, append-only, with who, when and why |

## Stock

| | Warehouse | ERP |
|---|---|---|
| Leaves the supplier | **on approval**, by a trigger on the order's status | **on dispatch** (B1), a stock decision of kind `dispatch` |
| Put back | when the status went back to pending or cancelled | only by reversing the dispatch, before a receipt |
| An edit to an approved order | moved stock by the difference | none: nothing changes after approval but its state (B3) |
| Unit | warehouse: sale units; factory: its own column | the line's pack, kept in the base unit too (I-7) |
| Below zero | allowed | refused, or overridden with approve on stock, saying why (ADR-0029 D1) |
| At the branch | nothing | nothing: a branch keeps no stock record until Q-06 is answered |

Approving an order took the warehouse's stock out of its count straight away. An order
approved on Monday and sent on Wednesday showed two days of stock the shelf still held.
Under B1 the stock leaves when the van does.

## Receipt

| | Warehouse | ERP |
|---|---|---|
| Who confirms | the branch, or the accountant from anywhere | the branch, at the branch, or someone acting for the organisation |
| Where | the position chose the branch | the person is assigned to the branch; the position only confirms they are there (B5) |
| Distance | `order_distance_m` stored | **not kept** (B6) |
| What is said | short and damaged per line, defaulting to 0 | short and damaged per line, **every line stated** |
| Short | back into stock | back into the supplier's stock, a stock decision of kind `return` (B2) |
| Damaged | "arrived and is waste", nothing moved | the sender's loss, nothing moved (B2) |
| Quantities | whole numbers | decimal text, up to six places |
| Undone | completed → cancelled or pending | the receipt reversed: the return goes back out and the order is dispatched again (B3) |

## Who sees what

| | Warehouse | ERP |
|---|---|---|
| A branch's orders | the person who placed them | **the whole branch** (B4) |
| A supplier's orders | every order of its category | every order to it |
| The accountant | every order, and completes them | nothing here (IAM-003) |

## Behaviours kept

- **One waiting order per branch and supplier.**
- **An order's day is fixed when it is first placed,** and kept when it is changed.
- **Short goods go back into stock; damaged goods do not.**
- **A branch worker confirms what arrived from the branch,** within its area.

## Behaviours changed

- **Stock leaves on dispatch,** not on approval.
- **Rejected is a state of its own,** and a rejection says why.
- **Nothing moves backwards.** A dispatch or a receipt is reversed by a later decision that
  names it, saying why.
- **An approval states the lines it approves,** and may raise or add to them.
- **Every line is priced** at the transfer price in force when the order was placed
  (ADR-0027 §8), and a pack with no price is not ordered.
- **No order is deleted,** and none is kept by the accountant.
- **No position or distance is kept.**

## For operations to confirm

1. **Stock on dispatch.** Does the warehouse send the same day it approves, or is an
   approved order sometimes held?
2. **Damaged goods.** Should a damaged line ever come back to the supplier to be counted?
3. **Partial dispatch.** Is an approved order ever sent in two vans? This module sends it
   whole.
4. **Who receives.** Does any branch receive at a back door outside its area?

## Open

[ADR-0034](../adr/ADR-0034-branch-orders.md) lists what is deferred.

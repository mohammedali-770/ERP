# ADR-0068 — Petty cash boxes: one keeper, a fixed float, receipts that count against budgets

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). Who keeps a box, how it is
  topped up, what a spend records and who sets a box up are the owner's (2026-12-17, on cards)
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0066 · ADR-0067 · invariants I-6, I-7 ·
  `supabase/migrations/20261218002000_petty_cash.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 6, gap 62)

## Context

Gap 62 is "petty cash boxes". The warehouse had none: its account map named "Cash / petty cash"
and nothing recorded what left a box or why. Staff at branches, factories and warehouses still
pay for small things in cash, and since ADR-0067 the CFO reads a month's spending against its
budget, which cash spent from a drawer never reached.

The owner answered on cards, one at a time, on 2026-12-17:

1. **Who holds a box and spends from it?** **One keeper per box at a facility** (P1).
2. **How is a box topped up?** **Back to a fixed float, by request**: the receipts spent add up,
   and a top-up the CFO approves brings the box back to its float (P2).
3. **What does a spend record?** **Amount, category, cost centre, photo**: every spend names its
   expense category and cost centre, so it counts against budgets, with 1 to 3 photos of its
   receipt (P3).
4. **Who sets up a box, its keeper and its float?** **Accountant sets, CFO approves**, as budgets
   (P4).
5. **Should a single spend have a maximum?** **Yes, a cap set on each box**, set and approved
   with its float; a bigger spend goes through a payment request instead (P5).

## Decision

### 1. A box is a record of decisions (P1, P4)

`erp.petty_cash_box_decision` (kinds `box_proposed`, `box_approved`, `box_rejected`,
`box_withdrawn`, `box_retired`) and its projection `erp.petty_cash_box`, stamped. A box is at one
facility, for good, and has a code and a name. Its keeper and its float are proposed by whoever
holds write on `finance.payment_requests` (the accountant) and put in force only when someone
holding approve who did not propose them approves (the CFO), as budgets (ADR-0067 §1). Until its
first approval a box holds no cash and takes no spend; a change waiting leaves the keeper and
float in force as they are. A box is retired, never deleted, and only with nothing in it.

Each box also carries a most-per-spend figure, its cap (P5): whole halalas, more than nothing
and no more than the float, proposed and approved with the keeper and float.

The keeper is one person, assigned to the box's facility through a role holding write on
`finance.petty_cash` there. A float is whole halalas, more than nothing, within 0050's cap (F1).

### 2. What is in a box is read from its movements, never kept

Cash enters a box only by a top-up marked handed over, and leaves only by a spend not voided.
`erp.petty_cash_balance(box)` is the first less the second; nothing stores it, so a voided spend
is back in the box as soon as it is voided.

### 3. A spend (P3)

`erp.record_petty_cash_spend()` is the keeper's alone, at the box's facility, from an approved,
active box: an amount (whole halalas, more than nothing, never more than the box's cap nor more than is in the box), the day
it was spent (not after the facility's today), an active expense category and cost centre (0056's
`assert_spend_is_named`), what was bought, and 1 to 3 receipt photos in the same transaction —
each a JPEG, PNG or WebP its bytes bear out, at most 2 MiB, as 0057's documents. A spend and its
photos are written once and kept for good. The accountant voids a mistaken spend saying why; a
spend already covered by a top-up handed over is voided all the same, and the next top-up is
smaller by it.

### 4. A top-up (P2)

`erp.petty_cash_top_up` is its own record, not a payment request: a payment request pays a
supplier, and a top-up pays the box's keeper. It moves `requested` → `approved` → `handed_over`,
or ends `rejected` or `cancelled`, as a payment request does (ADR-0061): raised by the accountant,
approved or rejected by the CFO who did not raise it, cancelled by the accountant before it is
handed over, and marked handed over by the accountant with its day, its way (cash or transfer) and
a reference. Its amount is fixed when raised: the float less what is in the box. Nothing is raised
when the box is full, and one top-up stands per box at a time. A box's first top-up is its whole
float. No route sends money anywhere.

### 5. Budgets count spends (P3)

`erp.budget_spent()` (0059) adds every spend not voided, by the month of the day it was spent, to
the payment requests it already counts. A top-up counts in no budget: its spends already have.

### 6. Who

A new capability, `finance.petty_cash`, hidden as every finance module (F6). Write at a facility
lets a keeper record spends in their own box; read lets them read it. The accountant and the CFO
act through `finance.payment_requests`, organisation-wide (F4). A box is read by its keeper, and
organisation-wide by whoever reads payment requests.

## Consequences

- The payments dashboard (gap 48) can read boxes, balances and top-ups waiting.
- A shortfall found when cash is counted is not yet a record; it waits for a question of its own.

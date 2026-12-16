# Process mapping — costing and stock valuation

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 16 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0041](../adr/ADR-0041-costing-and-valuation.md) (proposed), with the
  owner's decisions C1 to C3 of 2026-12-16
- **Built in:** `supabase/migrations/20261216001600_costing.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of switching the module on
  ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the costs: `avg_cost` on `warehouse_stock`, `factory_stock` and `raw_materials`,
  `private.apply_stock_cost()`, `private.recipe_unit_cost()`, `private.cost_daily_supply()`
  and `public.set_stock_cost()` (`20261002090000_costing.sql`), its guard moved in
  `20261002091000_cost_guard.sql`;
- the reports: `public.stock_valuation()`, `public.recipe_costs()` and
  `public.usage_variance()` (the same migration);
- the screen: `src/components/Accountant/Costing.tsx` (511 lines).

**Nothing is migrated here.** No stock in the ERP has a price history, so everything held on
the first day has no cost until a purchase or the accountant gives it one (C3).

---

## How a cost is kept

| | Warehouse | ERP |
|---|---|---|
| Method | Moving average | **The same** (C1), per warehouse or factory and item |
| What is kept | A unit cost in SAR (`numeric`) on the stock counter, re-averaged in place | **A value in whole halalas** per facility and item, and every change to it in an append-only cost ledger. The average is the value over the quantity |
| How it learns why stock moved | A session setting read by a BEFORE trigger on the counter | **From the stock record itself**: each decision's kind and its receipt, batch or branch order. No session setting, no trigger on the stock tables |
| When | As the counter changes | **When costs are read**: a sweep costs every decision not yet costed, in the order the decisions were made (ADR-0041 §4) |

## What stock coming in is worth

| | Warehouse | ERP |
|---|---|---|
| A purchase receipt | The PO line prices of that receipt, excluding VAT | **The same**: the order line's price per pack, before VAT |
| Production | The recipe's cost at today's raw-material costs | **What the batch used** (C2), at the averages it took them out at. What the recipe expected stays beside it on the batch |
| The daily sheet's purchases | Its supply entries | Module 15's, when it is built |
| A count gain, an adjustment in | Kept the average | **The average held**; with none held, the last average |
| An item never costed | Its first price became its cost for everything held | **The same**, recorded as an adjustment on that cost entry |
| A shortage back from a branch | Kept the average | **What its dispatch took** for that line, so it comes back at what it left at |
| A reversal | No reversals | **What the entry it undoes carried** |

## What stock going out takes

| | Warehouse | ERP |
|---|---|---|
| Any movement out | Kept the average (the value fell with the quantity) | **The same**, in halalas, rounded half away from zero |
| Below zero | The average stayed; the value could go negative with the counter | **Nothing held is worth nothing**; the last average stays. Stock that comes in fills the shortfall first |

## Stock with no price

| | Warehouse | ERP |
|---|---|---|
| Opening costs | The latest price paid; factory items from their recipe | **None** (C3): nothing is migrated. Listed as "no cost" until a purchase or the accountant prices it |
| A cost correction | `set_stock_cost` per stock kind, the accountant or administrator, with a reason in `cost_changes` | **A cost per pack**, in halalas, at one warehouse or factory, with a reason, stated against the last cost set there. It revalues what is held |

## Who

| | Warehouse | ERP |
|---|---|---|
| Reads costs | Accountant, administrator, general manager | **The same** (C4, as recommended): a capability of its own, `inventory.costing` |
| Sets costs | Accountant, administrator | **The same** |
| Managers | Saw quantities only | **The same** |

## Not yet

- Recipe cost, food cost % and usage variance in money: step 1b of this module.
- Charging a branch, and the journal: frozen (CLAUDE.md §6).

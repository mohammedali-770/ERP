# Process mapping — the daily factory sheet

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 15 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0041](../adr/ADR-0041-cash-purchases-and-the-day.md) (proposed), with
  the owner's decisions D1 to D3 of 2026-12-16
- **Built in:** `supabase/migrations/20261216001500_cash_purchases.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of switching the module on
  ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the screen: `src/components/Factory/DailyFactoryOperation.tsx` (1,276 lines);
- the tables `daily_factory_operations`, `daily_raw_material_snapshots`,
  `daily_item_snapshots`, `daily_supply_entries`, `daily_process_entries`,
  `daily_production_entries`, `daily_withdrawal_entries`, `daily_employee_meal_entries`;
- `open_daily_operation()` and `save_daily_operation()`, last revised in
  `20261006090000_phase4_workflow_and_atomic_saves.sql` and
  `20261007090000_phase4_followup_daily_po_mark.sql`;
- `docs/SYSTEM.md` §8.4.

**Nothing is migrated here.** Past sheets stay in the warehouse system.

---

## The day

| | Warehouse | ERP |
|---|---|---|
| What a day is | A row per date, opened with snapshots of every raw material and factory item, `draft` until submitted | **Not stored.** The day is read from the ledger, per item: what was held when it began, what moved by kind, what was held when it ended (`erp.stock_day()`) |
| When stock moves | On submit, for the whole day at once | **As each thing is recorded**, by its own module |
| Closing stock | A formula, clamped at zero, that could disagree with live stock after counts or approvals | **The balance.** The sheet's closing is the sum of the ledger, so it cannot disagree |
| Below zero | Hidden by the clamp | **Shown**, as the balance is |
| A day caught up late | Opened up to 31 days back, opening worked back from the ledger | **Any day can be read.** A movement entered late states its moment and counts on its day (ADR-0029 D3) |
| Closing a day | `submitted`, then read-only | **Nothing to close.** Nothing on the day is a draft |

## Each section

| Warehouse section | ERP |
|---|---|
| Opening stock | `erp.stock_day()`'s opening |
| **Today's supply** (supplier, raw material, quantity, total price) | **A cash purchase** (D1): recorded on its own, into stock at once, with what was paid per line |
| Today's process (raw material consumed) | A production batch's lines (ADR-0036): what was used, beside what the recipe expected |
| Production and distribution | A production batch (made) and branch orders (sent, ADR-0034) |
| Withdrawals | Waste, damage or expiry through the stock route; a lot's write-off (ADR-0037) |
| Employee meals | Waste, with the reason. No kind of its own until one is asked for |
| Closing stock | `erp.stock_day()`'s closing |

## Cash purchases

| | Warehouse | ERP |
|---|---|---|
| What is recorded | A supply line, and a raw-material purchase order generated from it, `pending` while the day was a draft and `received` on submit | **One stock receipt with no order** (ADR-0041 §2). No purchase order, no approval |
| Supplier | Of type `raw_material` or `both` | **An active supplier** (D2). No supply list is needed for the pack |
| What is bought | A raw material, in its one free-text unit | **Any pack of an active item** of the facility's brand (I-7), quantity as decimal text |
| Price | Total price per line, a unit price derived | **What was paid per line**, in whole halalas (question 1 of ADR-0041) |
| Where | The factory | **Any warehouse or factory** (D3) |
| Expiry | None on the supply; lots began only for production | **The label's expiry** for an item with a lot rule, as a purchase receipt states it (ADR-0037) |
| Paid how | Cash, outside supplier invoices (`INVOICE_PO_DAILY`) | **Recorded only**: nothing pays or reconciles (CLAUDE.md §6) |
| A mistake | Edit the draft; nothing after submit | **Reversed whole, once, through its own route**, before a count has covered it |
| Cost | Moving average updated from supply prices | Module 16's |

## Who

| | Warehouse | ERP |
|---|---|---|
| Records | `factory_manager`, `admin` | Whoever holds **`procurement.cash_purchases` write and `inventory.stock` write** at the facility; the seed gives the factory manager the factory and the warehouse manager the warehouse |
| Reads | The same | Read on cash purchases, suppliers and items; the day needs read on stock and items |

## Kept out, deliberately

- **The draft and the submit.** D1.
- **"Fill from recipes"** and the 10% variance check: a production batch keeps what its
  recipe expected beside what was used (ADR-0036 P3).
- **The demand column** (`factory_demand()`): branch orders are module 10's, and the
  production plan is later work.
- **The printed A4 report.** The console's print support may add the day later.

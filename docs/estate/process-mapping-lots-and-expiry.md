# Process mapping — lots and expiry

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 14 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0037](../adr/ADR-0037-lots-and-expiry.md) (proposed), with the
  owner's decisions L1 to L4 of 2026-12-16
- **Built in:** `supabase/migrations/20261216000100_lots_and_expiry.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of switching the module on
  ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the lots: `factory_lots`, `order_line_lots`, `private.create_factory_lot()` and
  `private.reconcile_factory_lots()` (`20260930120000_recipes_plan_lots.sql`), the trigger
  last revised in `20261013090000_test_fixes_orders_stock_factory.sql`;
- the write-off: `public.write_off_factory_lot()` (same first migration);
- the screen: `src/components/Factory/LotsPanel.tsx` (225 lines).

**Nothing is migrated here.** Stock already held when the module is built becomes one
opening lot per facility and item, of unknown expiry (§5).

---

## Which stock has lots

| | Warehouse | ERP |
|---|---|---|
| Where | The factory's items only (`factory_stock`) | **Every warehouse and factory** (L1): lots for what is made and for what is bought |
| What starts a lot | Any rise in the factory counter, read by a trigger from a session setting | **An inward ledger entry**, inside the one seam every movement passes (`erp.post_stock()`). No session setting |
| Its dates | The movement's day; expiry is the day plus the recipe's `shelf_life_days`, only for production | **Production:** the batch's business day plus the item's shelf-life rule (L2). **Purchase:** the expiry typed from the supplier's label on the receipt line. **Anything else:** unknown |
| An item that does not expire | Every factory item had lots; `shelf_life_days` null meant no expiry | **An item without a lot rule** keeps lots of unknown expiry, taken last. An item with a rule must state an expiry on every purchase |
| Below zero | Lots hold only the stock above zero (the 2026-10-13 fix) | **The same.** What fills a shortfall gets no lot, so the lots always add up to the stock above zero |

## Where a shelf life is kept

| | Warehouse | ERP |
|---|---|---|
| The rule | `recipes.shelf_life_days`, edited in place with the recipe | **A lot rule per item** (L2), set and cleared as decisions with their history: a shelf life in days, for what is made, and a warning period in days |
| Who sets it | Whoever edited the recipe | Whoever may change the item master, organisation-wide |
| A made item without a shelf life | Lots of no expiry | **A batch is refused** while the item has a rule with no shelf life: a made item that expires says how long it keeps |

## How stock leaves its lots

| | Warehouse | ERP |
|---|---|---|
| Order | First expiry first out; no-expiry lots last | **The same** (L3): expiry, then the day the lot began, then the order it began in |
| An order to a branch | Took unexpired lots first, then expired ones if nothing else was left | **Never an expired lot** (L3). A dispatch, or a batch's use, that only expired stock could cover is refused until it is written off |
| A write-off | Named a lot; the rest went first expiry first out | **Names its lot** when it is a waste, damage or expiry. More than the lot holds is refused |
| What was taken, recorded | For an order line only (`order_line_lots`), and deleted as goods came back | **For every movement** (MFG-008), append-only. Nothing is deleted: a return is a further entry |
| Goods back from a branch | Returned to the lots they left, last taken first | **The same**, read from the dispatch's own entries |
| A reversal | No reversals | **Mirrors what it undoes**: stock taken returns to the lots it left; a lot begun is emptied first |

## Expiry alerts

| | Warehouse | ERP |
|---|---|---|
| How staff learn | The lots panel coloured a lot "soon" a day before expiry | **The bell** (L4), when a lot reaches its item's warning period and again when it expires, told to whoever reads that facility's stock. Built after the lots themselves (ADR-0037 §7) |

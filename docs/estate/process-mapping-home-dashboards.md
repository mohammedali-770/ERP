# Process mapping — home dashboards

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 19 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0040](../adr/ADR-0040-home-cards.md) (proposed), on the recommendation
  put to the owner as H1 on 2026-12-16
- **Built in:** `supabase/migrations/20261216001900_home_cards.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of switching the home on
  ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the pages: `src/components/Home/AdminHome.tsx`, `WarehouseHome.tsx`, `FactoryHome.tsx`,
  `GeneralManagerHome.tsx`, `AccountantHome.tsx` and their shared `HomeParts.tsx` (1,184
  lines), wired in `src/navigation.tsx`;
- `docs/SYSTEM.md` §8.8, "Home pages", and its menu table, which lands every role but the
  branch worker on its home.

**Nothing is migrated here:** a home holds nothing of its own.

---

## The five homes, and the cards that replace them

| Warehouse home | Showed | ERP card, at the facility worked at |
|---|---|---|
| Administrator | users, branches, items, orders created today; the 6 latest orders; setup checks: warehouse items with no units, items with no price, raw materials with no supplier | `branch_orders_*` organisation-wide; `items_unorderable` for the setup check that still means something. The other counts have their own pages and are not work waiting |
| Warehouse manager | pending orders with the oldest waiting; low stock; approved or partly received POs to receive (SAR); POs awaiting the GM (SAR) | at WH-001: `branch_orders_pending` with its oldest, `branch_orders_approved` (to send), `stock_low`, `purchase_orders_approved`, `purchase_orders_pending` |
| Factory manager | pending factory orders; today's demand; low stock (raw and items); manual RM POs pending (SAR); the daily sheet's status | at FA-001: the same cards, and `production_today`. Today's demand is the approved orders card; the daily sheet is module 15, not built |
| General manager | POs waiting (SAR); low stock across three lists; orders created today; pending branch orders | `purchase_orders_pending` at each facility, `branch_orders_pending` organisation-wide. Low stock is read per facility (ADR-0029 §8) |
| Accountant | dispatched orders the branch has not confirmed; completed this month and their value; RM POs needing attention | `branch_orders_received` for the month, as module 12 counts it. The accountant holds no branch order (ADR-0035), so is not shown the dispatched ones; who should be is the owner's (ADR-0040, question 3) |

| | Warehouse | ERP |
|---|---|---|
| Which home | one per role, chosen by the role's name | one home; a card is shown to whoever may open what it counts there (H1) |
| What a card asks | whatever its query read under row security | exactly what the page it links to asks, at the same scope |
| A card the person may not read | not on that role's page by design | left out, never shown as nought |
| Lists | the oldest few beside each count | a count, its oldest moment and its value; the card opens the list (H2) |
| Money | riyals as `numeric` | halalas; a purchase order before VAT, as its limit is compared |
| "Today", "this month" | Riyadh, in the browser | a facility's own time zone for today; the month stated by the console, Riyadh's |
| When read | once, when the page opened | when the page opens and when asked again, never on a timer (0014) |

## What changes for the people who use it

- **Everyone lands on the same page, and sees only their own work.** A warehouse manager at
  WH-001 sees WH-001's orders, purchase orders, stock and lots; switching to FA-001 shows
  FA-001's, if they may act there.
- **A branch worker lands on a home too**, showing their branch's orders waiting, approved
  and on their way. The warehouse sent them straight to New Order.
- **Nothing on the home is a name.** Each card opens its list, and the list says what is
  waiting.
- **The general manager reads low stock one facility at a time.** The warehouse added three
  lists together; here each facility's stock is its own (ADR-0029 §8).

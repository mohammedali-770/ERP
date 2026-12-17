# ADR-0042 — Costing and valuation: what each item's stock is worth, at its moving average

- **Status:** Proposed. The owner decided C1 to C3 (§1) on 2026-12-16, and module 16's
  database layer was built under them the same day (step 1 addendum). C4, who reads and sets
  costs, was answered the same day as built: the accountant corrects, the general manager
  reads. The questions below are decided before the module is switched on
- **Date:** 2026-12-16
- **Requirements:** INV-019 · INV-006 · INV-007 · MFG-006 · IAM-006 · IAM-008 · CAP-P02 ·
  CAP-P04 · PRG-014 · INV-P11 (proposed)
- **Related:** ADR-0029 · ADR-0032 · ADR-0034 · ADR-0036 · ADR-0037 · ADR-0039 · invariants
  I-6, I-7, I-8 · `supabase/migrations/20261216001600_costing.sql` ·
  [`../estate/process-mapping-costing.md`](../estate/process-mapping-costing.md)

## Context

The warehouse kept a moving-average cost in a column beside each stock counter
(`warehouse_stock.avg_cost`, `factory_stock.avg_cost`, `raw_materials.avg_cost`). A BEFORE
trigger on the counter re-averaged it when stock came in with a price, learning why stock
moved from a session setting: a goods receipt at its purchase order's line prices, the daily
sheet's supply entries, and production at the recipe's cost "now". Stock going out kept the
average. The accountant could overwrite any cost with a reason, kept in `cost_changes`. The
costing page showed stock value, recipe cost and food cost %, and theoretical against actual
raw-material use (`Accountant/Costing.tsx`, 511 lines).

INV-019 asks for inventory valuation "using the approved costing policy". No policy had been
approved. Module 18 left food cost in money to this module (ADR-0039 S7). The ERP's stock is a
ledger (ADR-0029), posted through one seam that module 14 owns and has replaced three times;
nothing is migrated, so no stock here has a price history.

## Decision

### 1. The owner's decisions (2026-12-16)

- **C1 — Moving average, per warehouse or factory and item.** Stock coming in with a price is
  averaged in; stock going out takes the average. As the warehouse does.
- **C2 — A batch costs what it used.** The value its ingredients took out, at their averages,
  is the value of what it made. What the recipe expected stays beside it (ADR-0036), so a
  usage variance can still be read. The warehouse priced a batch at its recipe.
- **C3 — Stock with no price is flagged until the accountant sets a cost.** Opening stock, or a
  count gain of an item never costed, counts at nothing and is listed as having no cost. The
  accountant sets a cost per pack, with a reason, which revalues what is on hand.
- **C4 — Who** (owner, 2026-12-16: as built): the accountant reads and sets costs, the general
  manager reads them, as in the warehouse. Warehouse and factory managers see quantities only.
  It is a capability of its own, `inventory.costing`, so the answer is a grant, not code.

### 2. Value, not unit cost

Each warehouse or factory and item holds a **value in whole halalas** (`erp.stock_value`), and
its average is the value over the quantity. The average is kept to six places per base unit
only to price stock that comes in while none is held. Money stays in minor units, the ERP's
convention; every amount rounds half away from zero, as a purchase order line's does.

### 3. The rules, entry by entry

Every stock entry gets one cost entry (`erp.stock_cost_ledger`), in the order of its decisions.
Within a decision, outs come first, so a batch's output can carry what its ingredients took.

| Entry | Its value |
|---|---|
| Purchase receipt | The order line's price per pack, before VAT, for the packs received |
| Batch output (C2) | What the batch's outs took, split over its outputs by quantity |
| Branch shortage returned | What its dispatch took for that line, pro rata: back at what it left at, not at a cost set since |
| Reversal | What the entry it reverses carried, never more than is held |
| Any other in (adjustment, count gain) | The average held; with none held, the last average; never costed here, nothing (C3) |
| Any out (waste, dispatch, use, count loss) | The average; all of the value when it takes everything held, and the last average for anything past it |
| A cost set (C3) | Revalues what is held at the cost per pack; with nothing held, sets the average for what comes in |

Two edge cases follow the warehouse:

- **A first price is taken by stock that had none.** When priced stock arrives for an item with
  no cost here, the whole quantity held after it takes that price, as the warehouse's trigger
  did ("the price itself when there was no cost yet"). The difference is recorded as the cost
  entry's adjustment.
- **Below zero, nothing is worth anything.** An override can take stock below zero
  (ADR-0029 D1). Nothing held is worth nothing; the last average stays. Stock that comes in
  fills the shortfall first, and only what is left over carries value. Every such difference is
  an adjustment on the cost entry, so the cost card says where each halala came from.

A batch made from an ingredient with no cost has no cost either (`none`), rather than a cost of
nothing. A shortage returned or a reversal whose original had none has none.

### 4. Pulled, not pushed

Costs are worked out by a sweep, `erp.cost_stock()`, which costs every stock decision not yet
costed, oldest seq first, under one lock. Every costing read and the one costing write call it
first, as the bell sweeps for expiry when it is read (ADR-0037 §7). Nothing is added to 0020's
tables and `erp.post_stock()` is not replaced, so module 14's seam stays its own.

Why seq order is each item's own order: `erp.post_stock()` draws a decision's seq while it holds
`erp.lock_stock()`'s key for every item it moves, and holds it to commit. No later decision
about the same facility and item can be drawn, let alone committed, before an earlier one
commits. A decision committed late is therefore always the newest of its items, wherever its
seq falls among other items'. A cost set takes the item's stock key before it sweeps, so it
prices exactly what every decision so far left (db:check's two-session probe).

The cost is a consequence of the stock record, not a second record of it: reading the cost
tables straight (as `erp_read` may) shows only what has been costed so far. The sweep scans for
decisions not yet costed on every read; that is cheap at this business's volume, and an index
or a watermark can be added without changing what is recorded.

### 5. What is read

- `erp.stock_valuation(actor, facility)`: per warehouse or factory and item, on hand, value,
  unit cost, whether it has one, and the latest cost set as a set's stamp; at one facility, or
  organisation-wide.
- `erp.stock_cost_history(actor, facility, item, before, limit)`: the cost card, newest first.
- `erp.set_stock_cost(...)`: a cost per pack, in halalas, at a warehouse or factory, stated
  against the latest cost set for the item there (`null` where none was).

### 6. Not here

- **Charging a branch** for what it was sent: payment-adjacent, under the freeze (CLAUDE.md §6,
  ADR-0035).
- **Recipe cost, food cost % and usage variance in money**, including module 18's till sales
  (ADR-0039 S7): step 1b, on these values.
- **The journal** (INV-019's "integrate with native accounting"): module 20 and native
  accounting, frozen.
- **Branch stock** has no value because it has no record (Q-06).

## Consequences

- Every halala of stock value can be traced to a receipt's price, a batch's ingredients, a
  person's cost, or an adjustment named on its cost entry.
- A cost is the facility's own: an item can be worth a different amount at the warehouse and at
  the factory, as in the warehouse system, where each counter had its own average.
- Nothing migrated has a price, so the "no cost" list is long on the first day until the
  accountant works through it, or a purchase prices each item (C3).
- A costing read writes: the first one after a busy day costs the day's movements.

## Questions before switch-on

1. **C4**, who reads and sets costs: answered 2026-12-16, the accountant corrects and the
   general manager reads (as built).
2. Does the "no cost" list need a bulk entry (a file), or one at a time?
3. Should a cost set be refused while stock is below zero, or allowed (it is allowed now and
   only sets the average)?

## Verification

pgTAP 290 (39 cases) and db:check: `stock-value-guard-triggers-exist`,
`stock-values-match-their-cost-ledger` (asked of the seed and again after the probes, costed
first), the three logs found by name, a retry probe on `set_stock_cost`, and a two-session probe:
a cost set while a waste of its item is held open must wait and price what the waste left.
Without the stock key in the route the probe fails (checked by hand, 2026-12-16).

## Step 1 addendum (2026-12-16): the database layer

Migration 0033 (`20261216001600_costing.sql`): `erp.stock_cost_decision`,
`erp.stock_costing_log`, `erp.stock_cost_ledger` (all append-only) and the projection
`erp.stock_value`; the sweep and its rules; the route and the two reads; the capability
`inventory.costing`, hidden, the administrator's in a real database. The seed grants the
accountant read and write and the general manager read (C4 as recommended), and records the
module's synthetic pilot. The seed's stock has no price, so its valuation is the "no cost"
list until pgTAP or a person sets one.

**Found in review (2026-12-16).** A batch that used something with no cost brings in what it
made at nothing, recorded as `none`, even where the item made already had a cost: taking that
item's average would invent what the batch was worth. And a shortage comes back at what the
dispatch in force when it was received took, even if that dispatch was reversed before the
sweep reached it. pgTAP 290 holds both, with the rule undone each case fails.

## Step 2 addendum (2026-12-16): the edge

0033's reads and route are served by an eighteenth edge function, `costing`:

| Route | Calls |
|---|---|
| `GET /costing[?facility_id]` | `erp.stock_valuation()` |
| `GET /costing/items/{item_id}?facility_id[&before][&limit]` | `erp.stock_cost_history()` |
| `POST /costing/costs` | `erp.set_stock_cost()` |

As every module's function: the actor is the token's person (ADR-0025), the edge checks shape
only, and a database refusal reaches the person in 0033's words.

Four rules are the function's own:

- **A price is whole halalas in a JSON integer.** `price_minor` sent as text, a fraction or
  beyond a safe integer is refused, never guessed at; its range is 0033's. Values answer as
  whole halalas too, a unit cost and a quantity as decimal text.
- **A cost set names its facility.** `facility_id` absent, empty or `null` is a 400, never read
  as organisation-wide: a value is a warehouse's or a factory's (C1).
- **The stamp is stated.** `expected_decision_id` is present: the cost decision the form read,
  or `null` where the item never had one there. Absent or empty is a 400. A retry is 409
  `already_recorded` on `stock_cost_decision_pkey`; a cost that moved is 409 `stale` on
  `stock_cost_stale`.
- **A cost card names its facility and item.** The item is the path; the facility is
  required, and its absence is 0033's `stock_facility_required`. A page goes back from
  `before`, a cost entry's id sent as text; the limit is 1 to 500.

**Verification.**
- Node: `supabase/functions/_shared/test/costing.test.ts`.
- Deno: `supabase/functions/_deno/test/costing.test.ts`, against a scratch database: a cashier
  is refused both; the accountant sets a cost, a retry and a stale stamp are 409, a waste
  through the `stock` function is costed at the average on the card.

## Step 3 addendum (2026-12-16): the screens

One menu entry, **Stock value**, under Finance: 0033's right with read on items (C4).

- **The list** reads the valuation where the person works: a warehouse or factory, or
  organisation-wide (one column more, the facility), as reports are read; nothing at a branch
  or an office. Each item's balance, its cost per base unit in riyals, and its value; an item
  with no cost is marked "No cost" (C3), counted, and listable alone; the total is summed in
  BigInt. Organisation-wide it links no cost card, which 0033 reads only at a facility.
- **The cost card** shows what is held and worth there, and every cost entry newest first:
  in or out and its stock kind, where its value came from (its basis), the quantity, the value,
  any revaluation, and what was held and worth after. Older entries page back from the last
  entry's id.
- **Set cost** is offered at a warehouse or factory that is open, to one who may write costs,
  for an active item, in any current pack. The cost per pack is typed in riyals and sent as
  whole halalas (as transfer prices are), with a reason, against the last cost set there as
  the valuation names it, `null` where none was. A retry resends what was sent (ADR-0024's
  addendum); a stale stamp reads the item again.

**Verification.** `apps/console/test/costing.test.ts`, and `write.test.ts` holds the form to the
shared write lifecycle.

## Addendum — step 5, the staff testing pack (2026-12-16)

[`docs/lab/uat/costing.md`](../lab/uat/costing.md), with an Arabic copy, is run by the
accountant with the warehouse manager. It evidences INV-P11 on what a session can show: a
first cost set per pack and what is held revalued, stock going out at the average, a purchase
at its order's price before VAT, a cost set meanwhile refused as stale, a lost answer retried,
and the page never offered to a manager. A batch, a returned shortage and a reversal are left
to pgTAP 290. Every figure in it was run in a browser before it was written. It asks the owner
five questions: who reads and sets (C4), before VAT, revaluing on a set, valuing module 15's
cash buys at what was paid, and the menu's name.

**The owner's answers to the pack (2026-12-16).** A (C4): the accountant corrects costs and
the general manager reads them, as built. B: every cost is before VAT, as built. C: a cost set
revalues what is held at once, as built. D: a cash buy recorded on module 15's daily sheet is
valued at its amount paid before VAT; to be built once module 15's and this module's database
layers are both merged, whichever merges second. E: the page stays "Stock value" under
Finance, as built.

## Addendum — a cash purchase at what was paid (2026-12-16)

The owner's answer D is built in 0033 now that 0034 is merged: a stock receipt that is a cash
purchase, with no order behind it, comes in at its line's `amount_minor` under a basis of its
own, `cash` ("Amount paid"), never at the average. The amount is as 0034 records it: ADR-0041
records what was paid, VAT included where the slip showed any, and whether it should hold VAT
is that ADR's question 1. If it is answered "before VAT and a rate", costing reads the amount
before VAT with no change here. `db:check`'s `stock-values-match-their-cost-ledger` asks every
cash purchase entry to be worth what was paid; pgTAP 290 holds it, and fails with it undone
(the purchase came in at the average, 80.00, not 95.00).

## Addendum — VAT on a cash purchase (2026-12-16)

The cash-purchase addendum above valued a line at what was paid, which 0034 records VAT
included where the slip showed any. That broke the owner's B (every cost before VAT), so the
owner was asked, and chose on 2026-12-16 that each line states whether its slip showed VAT and
costing takes the standard 15% out of only those lines; a blanket 15% would under-cost buys
from sellers who charge none. 0039 (`20261216003900_cash_purchase_vat.sql`) adds
`cash_purchase_line.vat_included` (false for every line recorded before it), takes it in
`erp.record_cash_purchase()` as an optional JSON boolean and answers it in
`erp.get_cash_purchase()`, and costs a line at `erp.cash_purchase_net_minor()`: what was paid,
less 15% where ticked, rounded half up. The edge requires the flag on every line; the console
offers a "Slip shows VAT" tick per line. pgTAP 290 holds 95.00 paid with VAT as 82.61, and a
flag sent as text refused; `db:check`'s cost-ledger check asks every cash entry to be worth
its net amount.

## Addendum — step 1b: recipe cost, food cost and usage in money (2026-12-17)

0130 (`20261217002000_recipe_cost_and_usage.sql`) adds two reads over 0033's values, and no
table, capability or write; `erp.post_stock()` is untouched.

- `erp.recipe_costs(actor, factory)`: for each item with a recipe in force now, a batch's cost
  at that factory's moving averages, each line's base quantity times its item's
  `stock_value.unit_cost`; any line whose item has no cost there leaves the recipe uncosted and
  counted (C3), never costed at nothing. A semi-finished line is costed as its own stock is,
  at what its batches used (C2). One row per active pack with a transfer price in force, with
  the pack's cost and its **food cost %**: that cost over the transfer price, to one place. The
  owner chose on 2026-12-17 that food cost is a percentage of the **branch transfer price**, the
  warehouse's rule, over the till's selling price; a menu-price figure can be added later from
  module 18's mapping.
- `erp.production_usage_cost(actor, factory, from, to)`: per ingredient, what the factory's
  standing batches in the period expected and used (0028's `production_batch_line`, MFG-006),
  and the difference at today's moving average; a reversed batch is not counted. This is the
  factory's side; a branch's usage between closing counts is ADR-0080's step 3b.

Both are valued at **today's** averages, as the warehouse's were; what each batch took at its
own moment stays on the item's cost card. Both are read with 0033's valuation gates (read on
`inventory.costing` and on items, at the factory: the accountant and the general manager, C4)
and run 0033's sweep first. The edge adds `GET /costing/recipes` and `GET /costing/usage` (two
calendar days, never defaulted); the console adds "Recipe costs" and "Usage in money" to the
Stock value page at a factory only, food cost banded at the warehouse's 30% and 40%. pgTAP 1300
holds both, its controls failing if an uncosted line or a reversed batch were counted at
nothing.


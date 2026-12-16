# ADR-0051 — Ordering help: quick fill, suggested purchase orders, the production plan

- **Status:** Proposed. Four read routes; no table, no capability, no write
- **Date:** 2026-12-16
- **Requirements:** INV-015 · INV-006 · MFG-003 · IAM-006 · PRG-014
- **Related:** ADR-0029 · ADR-0032 · ADR-0033 · ADR-0034 · ADR-0036 ·
  `supabase/migrations/20261216004100_ordering_help.sql` (0041) · `supabase/tests/410_ordering_help_test.sql` ·
  `apps/console/src/ordering-help.ts`

## Context

The warehouse filled a branch's order from its last one or its usual for the weekday, suggested
what to buy from four weeks of use, and gave the factory a list of what to make for tomorrow's
orders. Gaps 19, 52 and 43 of the feature comparison; Wave 2 of
`docs/program/feature-gap-plan.md`, which asks that the three share one reading of what has been
used and ordered. Everything they need is recorded already: branch orders and their lines
(0026), every stock movement (0020), open purchase orders (0023) and the recipe in force (0028).

## Decision

1. **Quick fill** — `erp.branch_order_quick_fill(actor, facility, supplier, basis, for_date)`,
   read with 0026's gates at the branch that places the order and nowhere else. `last` is the
   lines in force of the branch's latest order to that supplier that was not rejected or
   cancelled; `weekday` is, per pack, the average of its last four such orders for the same
   weekday (a pack absent from one counts as none there), in whole packs where every one stated
   it whole, otherwise to three places. The console works out the day the order will be for as
   0024's `erp.order_day_for()` does, puts the lines in the form, drops packs with no price now
   and says how many, and sends nothing: the person still places the order.
2. **Suggested purchases** — `erp.purchase_suggestions(actor, facility, days)`, read with
   purchase orders, stock and items read at a warehouse or factory. **Use** is what left stock
   for any reason but coming in — dispatches less returned shortages, ingredients used, write-offs,
   count differences and adjustments — over the `days` whole days before today (7 to 91, 28 by
   default); receipts and what a batch made are supply. A reversal counts as the kind it
   reverses. **A suggestion** is the average day's use times the cover days, less what is held and
   still to come on pending or approved purchase orders, never below nothing, then in whole packs
   of the preferred active supply.
3. **The cover days are a constant** (`erp.purchase_suggestion_cover_days()`, 7), returned on
   every row so the console states the figure the database used. A figure per item or facility
   would be the owner's decision, recorded as one.
4. **The production plan** — `erp.production_plan()` and `erp.production_plan_ingredients()`,
   read with production, stock, items and branch orders read at the factory. What branches
   ordered from the factory for a day on orders still pending or approved, per product, less
   what is held, is still to make; its ingredients are the recipe in force at the start of that
   day, scaled to what is still to make, beside what is held. An ingredient made at the factory
   is listed like any other; its own making is not planned recursively.
5. **Nothing here writes.** Each suggestion is checked again by the route that acts on it.

## Questions for the owner

- **Q1. How many days should a suggested purchase order cover?** Answered by the owner
  2026-12-16: 7 days, as built. Nothing changes.

## Consequences

- No new right: who may read the list a suggestion fills may read the suggestion.
- Suggestions improve as history builds: a new item has no use to average.
- Branch use (Wave 3) will be read the same way once branches hold stock.

## Addendum: 0043, from review (2026-12-16)

- **Quick fill "last" copies the order exactly.** Only the weekday's average is rounded (whole
  packs stay whole, others to three places). 0041 rounded the last order too, so 0.0004 became
  a line of nothing.
- **Suggested packs are worked from use itself, not a rounded daily use.** The suggestion is
  `used × cover ÷ days − on hand − on order`, and packs are the ceiling of that, unrounded, over
  the pack's factor; the daily use is still shown rounded to six places. 212 kg over 28 days is
  65 kg short at a 7-day cover, which is 13 bags of 5 kg, not 14.
- **The console holds the order form while a fill is out**, so an answer can never overwrite
  lines typed, or a supplier chosen, after it was asked.

pgTAP 410 holds the first two as controls; `apps/console/test/ordering-help.test.ts` the third.

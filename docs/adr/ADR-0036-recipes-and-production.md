# ADR-0036 — Recipes and production: what a factory item is made of, and what a batch made and used

- **Status:** Proposed. Built as module 13's database layer on 2026-12-15. The owner
  decided P1 to P4 (§1) the same day; the questions below are decided before the module
  is switched on
- **Date:** 2026-12-15
- **Requirements:** MFG-003 · MFG-005 · MFG-006 (in part) · MNU-011 · INV-005 · INV-006 ·
  IAM-006 · IAM-008 · CAP-P02 · CAP-P04 · CAP-P07 · PRG-014
- **Related:** ADR-0005 · ADR-0012 · ADR-0029 · invariants I-6, I-7, I-8, I-10 ·
  `supabase/migrations/20261215000300_recipes_and_production.sql` ·
  [`../estate/process-mapping-recipes-and-production.md`](../estate/process-mapping-recipes-and-production.md)

## Context

The warehouse kept one recipe per factory item, edited in place, of raw materials alone. A
batch made last month could not say which recipe it was made by. A manual batch recorded a
date, the raw materials the manager typed and the items made; triggers took the inputs out
of stock and put the outputs in. The recipe was read by the production plan and by costing,
never by the batch. A batch could not be undone.

The PRD asks for more. Bills of material are multi-level, over raw, semi-finished and
finished products (MFG-003). A batch records its material issue and output by quantity, unit
and responsible person (MFG-005), and its actual against its expected yield (MFG-006). Every
recipe change keeps its history and who made it (MNU-011).

## Decision

### 1. The owner's four decisions (2026-12-15)

| | Question | Decided |
|---|---|---|
| P1 | How does a recipe change? | **By a new version, fixed once set**, in force from a moment: now, or later when set ahead, never before it was set. A version set ahead may be withdrawn until its moment. A batch names the version it was made by |
| P2 | One level or many? | **Many.** A line is a raw ingredient, a semi-finished item or packaging. No recipe contains its own item, directly or through another |
| P3 | What does a batch state it used? | **Recipe, then actual.** The form is filled from the recipe scaled to what was made; the manager corrects it to what was used. Expected and actual are both kept |
| P4 | Ordered or recorded? | **Recorded**, as the warehouse does. Production orders with approval (MFG-002) come later |

### 2. A recipe is a version

`erp.recipe` holds versions, each a projection of `erp.recipe_decision`. A version names the
item it makes, its yield in one of the item's packs with the base quantity, the moment it is
in force from, and its lines in `erp.recipe_line`: one per item, each in one of its packs,
with its base quantity. Lines are written once with the version and never change.

The version in force at a moment is the latest active one whose moment has come. Two active
versions of one item never share a moment (`recipe_one_per_moment`). A version is never
backdated (`recipe_not_backdated`), so a batch keeps the recipe it was made by.

A version may be withdrawn only before its moment (`recipe_in_effect`); once in force it is
history, and a change is a new version. Withdrawal is final.

### 3. Recipes nest, and never loop

A recipe is for a semi-finished item or a finished product of a factory's brand. A line is a
raw ingredient, a semi-finished item or packaging of the same brand; a finished product is
never an ingredient. A line is never its own output.

A loop is refused (`recipe_contains_itself`) over every version still standing, set ahead
ones included, so a version set for next month cannot close a loop today's would not. Two
people setting recipes that would together make a loop are serialised by an advisory lock on
the brand's recipe graph; the second is checked with the first in. `db:check` races two
real sessions to prove it.

### 4. A batch states what it used, against what its recipe says

`erp.record_production_batch()` records one item made, in one of its packs, at a factory, by
the version of its recipe in force when it was made: now, or a past moment entered late. An
item with no recipe in force is refused (`production_recipe_exists`).

The lines are what was used. Every item the recipe names is stated, `0` where none was used
(`production_recipe_line_stated`), and anything else used besides. Beside each line the
route keeps what the recipe expected: the line's base quantity scaled by what was made over
the yield, to six places. A line used that the recipe does not name expects nothing.

Production loss, rework and waste (the rest of MFG-006) are read from expected against
actual. Waste recorded on its own stays 0020's.

### 5. Stock moves through 0020's seam

A batch is one stock decision of kind `production` at its factory, under the batch decision's
own id: every quantity used out, what was made in. So everything 0020 holds of a movement
holds of it: nothing below zero without an override with a reason, nothing dated at or before
a count, every balance the sum of its ledger.

A batch is reversed with a reason through `erp.reverse_production_batch()`, which reverses
its stock decision. 0020's stock route refuses it
(`stock_production_reversed_through_its_batch`), so a batch never believes it made stock that
was taken back out.

If the version in force at the batch's stock moment is not the one the batch was checked
against, the batch is refused (`production_recipe_moved`), and the person asks again.

### 6. Routes and reads

| Route | Needs |
|---|---|
| `erp.set_recipe()` · `erp.withdraw_recipe()` | `factory.production` write, organisation-wide or at a factory |
| `erp.record_production_batch()` · `erp.reverse_production_batch()` | `factory.production` write and `inventory.stock` write, at the factory |
| `erp.recipes()` · `erp.item_recipes()` · `erp.production_requirements()` | `factory.production` read |
| `erp.production_batches()` · `erp.get_production_batch()` | `factory.production` read, at a factory, for a period of 1 to 366 days |

Every route asks `erp.assert_permitted()` and answers a retry as a retry. A branch or an
office is refused: a recipe is set organisation-wide or at a factory, a batch only at a
factory.

### 7. Hidden, as every module ships

`factory.production` was a fixture in 0030's seed. It is registered here, hidden. The
synthetic seed keeps its `pilot` decision and the grants it had: the factory manager writes
at FA-001, the warehouse manager reads, the general manager reads and approves.

### 8. Kept out, deliberately

- **Lots, production and expiry dates, shelf life, FEFO.** Module 14.
- **The daily sheet.** Module 15.
- **Costing.** Module 16.
- **The production plan.** `erp.production_requirements()` answers what a quantity needs by
  the version in force; the plan against orders and minimums is later work.
- **Production orders with approval** (MFG-002, MFG-004). P4.

## Consequences

- A recipe has a history, and a batch names the version it was made by. Nothing is edited in
  place.
- A batch cannot be recorded for an item with no recipe. The factory types each recipe as its
  first version before recording batches of it.
- Expected and actual sit side by side per line, so a yield or a loss is a query, not a
  report built later.
- Stock made by production follows every rule other stock does, and is reversed only with
  its batch.

## Questions before switch-on

1. **Who sets recipes, in a real database.** The factory manager at the factory, and the
   administrator organisation-wide, as in the warehouse? Should a version need a second
   person's approval (MNU-011 says "the approving user")?
2. **Reading recipes.** The warehouse let the general manager, the accountant and the
   warehouse manager read them. Which roles hold `factory.production` read?
3. **A batch far from its recipe.** Should a batch whose actual use differs from expected by
   more than some share need a note, or the general manager's approval?
4. **Late entry.** How far back may a batch be entered? Today it is any moment after the
   item's last count, as for any movement.

## Verification

- pgTAP `220_recipes_and_production_test.sql`, 90 cases. The CONTROL cases include:
  - a backdated version, a loop through two recipes, a finished product as an ingredient;
  - a batch with no recipe in force, a recipe line left unstated, a line that is its output;
  - every line keeping what the recipe expected beside what was used;
  - a batch entered late made by the version in force then, not today's;
  - using what is not there refused without an override;
  - 0020's route refusing to reverse a batch's stock;
  - the accountant reading no recipe and no batch.
- `db:check`: `recipe-and-production-guard-triggers-exist`, `recipes-match-their-decisions`,
  `production-matches-its-decisions`; retry probes on all four write routes; and two real
  sessions racing recipes that would together loop.

# Process mapping — recipes and production

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 13 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0036](../adr/ADR-0036-recipes-and-production.md) (proposed), with the
  owner's decisions P1 to P4 of 2026-12-15
- **Built in:** `supabase/migrations/20261215000300_recipes_and_production.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of the migration that promotes
  `factory.production` ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the recipes: `recipes` and `recipe_lines`, and `check_recipe_item()`
  (`20260930120000_recipes_plan_lots.sql`);
- the manual batch: `production_batches`, `production_inputs` and `production_outputs`
  (`20251012122409_create_inventory_management_system.sql`), `create_production_batch()`
  (last revised in `20261013090000_test_fixes_orders_stock_factory.sql`) and
  `apply_production_output()`;
- the screens: `src/components/Factory/Recipes.tsx` (275 lines),
  `ProductionBatches.tsx` (369) and `ProductionPlan.tsx` (181).

**Nothing is migrated here.** The warehouse's recipes are typed again, at the factory, as the
first version of each (§4).

---

## Recipes

| | Warehouse | ERP |
|---|---|---|
| How many per item | One row per factory item, keyed by the item | **Versions** (P1). Each is in force from a moment; the one in force is the latest whose moment has come |
| A change | Edited in place; the old recipe is gone | **A new version.** A version is fixed once set. One set ahead may be withdrawn before its moment; one in force or past is history |
| Backdating | Not a question: nothing was dated | **Refused** (`recipe_not_backdated`): a version is in force from now or later, never before it was set. A batch made last month keeps the version it was made by (MNU-011) |
| What it makes | `yield_quantity` units of the item, in no named unit | **A yield in one of the item's packs**, kept with its base quantity, so a recipe for 4 trays and a batch of 160 pieces are compared exactly |
| What goes in | Raw materials only (`raw_material_id`) | **A raw ingredient, a semi-finished item or packaging** (P2), each in one of its own packs. A semi-finished item has a recipe of its own (MFG-003) |
| A recipe in itself | Not possible: lines were raw materials | **Refused** (`recipe_contains_itself`), directly or through another recipe, checked over every version still standing, under a lock on the brand's recipe graph |
| What it is for | Factory items (`category = 'factory'`) | **A semi-finished item or a finished product** of the factory's brand. A finished product is never an ingredient (`item_kind_not_allowed`) |
| Shelf life | `shelf_life_days` on the recipe | **Not here**: module 14's, with lots |
| Notes | Free text on the recipe | **A reason on each decision**, kept with it |
| Who sets one | `factory_manager` or `admin`, anywhere | **`factory.production` write**, at a factory or organisation-wide. Branches and offices are refused (`recipe_at_a_factory`) |
| Who reads them | Factory manager, admin, general manager, accountant, warehouse manager | **`factory.production` read**, granted per person and facility (IAM-006) |

## A production batch

| | Warehouse | ERP |
|---|---|---|
| What it records | A date, raw materials typed by the manager, items made | **One item made, in one of its packs** (P4), by the version of its recipe in force when it was made |
| What was used | Typed freely; the recipe was not consulted | **Recipe, then actual** (P3): the form is filled from the recipe scaled to what was made; the manager states what was used, every recipe item included, `0` where none was, and anything else used besides. Expected and actual are both kept, per line (MFG-006) |
| An item with no recipe | Allowed | **Refused** (`production_recipe_exists`): a batch is made by a recipe, so what it should have used can be said |
| Stock | Triggers took inputs out of `raw_materials` and put outputs into `factory_stock` | **One stock decision of kind `production`** through 0020's seam, under the batch's own id: inputs out, output in. Nothing goes below zero without an override with a reason; nothing is dated before a count (ADR-0029, D1 to D4) |
| More than is in stock | Refused (`BATCH_STOCK`) | **Refused, unless overridden** by someone holding `inventory.stock` approve, with a reason — 0020's rule, as for any movement |
| Late entry | A production date up to today | **A past moment**, entered late; the clock when none is given. The version used is the one in force then |
| A mistake | Not possible: a batch could not be undone | **Reversed, with a reason**, through the batch alone. 0020's stock route refuses it (`stock_production_reversed_through_its_batch`), so stock and batch never disagree |
| Who records one | `factory_manager` or `admin` | **`factory.production` write and `inventory.stock` write**, at the factory |

## Kept out, deliberately

- **Lots, production and expiry dates, FEFO, write-off.** Module 14's. A batch here makes stock,
  not a lot.
- **The daily sheet.** Module 15's. The warehouse's `save_daily_operation()` also records
  production; it is mapped there.
- **Costing.** Module 16's, and the freeze's where money is concerned.
- **The production plan** (`production_plan()`), which reads branch orders and minimums against
  the recipes. `erp.production_requirements()` answers the half of it that is the recipe's:
  what a quantity of an item needs, by the version in force. The plan itself is later work.
- **Production orders with approval** (MFG-002). P4: batches are recorded, as today.

## §4 — Moving the recipes across

No recipe is copied. The factory manager types each recipe at the factory as its first
version, in force from that moment, after the items and their packs exist (module 1). The
warehouse's recipe is the reference: its yield names no unit, so the manager states which pack
it was in, and its raw materials are items here, each in one of its packs.

## For review

The owner decided P1 to P4. What operations should check before this is switched on is in
[ADR-0036](../adr/ADR-0036-recipes-and-production.md), "Questions before switch-on".

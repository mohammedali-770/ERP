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

- pgTAP `220_recipes_and_production_test.sql`, 91 cases. The CONTROL cases include:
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

## Addendum — 2026-12-15: the data layer (module 13, step 2)

0028's nine routes are served by a fifteenth edge function, `production`:

| Route | Calls |
|---|---|
| `GET /production/recipes[?facility_id]` | `erp.recipes()` |
| `GET /production/recipes/{item_id}[?facility_id]` | `erp.item_recipes()` |
| `GET /production/requirements?item_unit_id&quantity[&at][&facility_id]` | `erp.production_requirements()` |
| `GET /production/batches?from&to[&facility_id]` | `erp.production_batches()` |
| `GET /production/batches/{batch_id}[?facility_id]` | `erp.get_production_batch()` |
| `POST /production/recipes` | `erp.set_recipe()` |
| `POST /production/recipes/{recipe_id}/withdraw` | `erp.withdraw_recipe()` |
| `POST /production/batches` | `erp.record_production_batch()` |
| `POST /production/batches/{batch_id}/reverse` | `erp.reverse_production_batch()` |

As every module's function:

- **The actor is the token's person**, through `withSession` (ADR-0025). No body or query
  field is read as one.
- **The edge checks shape only.** Loops, backdating, an unstated recipe item, stock below
  zero are 0028's and 0020's rules, and reach the person in their words.
- **The decision is the path.** Withdraw and reverse are paths; the version withdrawn and
  the batch reversed are named only there, whatever the body says.
- **A retry is 409 `already_recorded`** on `recipe_decision_pkey` or
  `production_decision_pkey`. 0028 asks its own log before the stock log, so a batch's
  retry is never answered on `stock_decision_pkey`.

Three rules are the function's own:

- **Where a write acts from is stated.** A recipe's `facility_id` is always present: a
  factory, or `null` for the organisation. Absent or empty is a 400, never read as
  organisation-wide. A batch is a stock movement, so its `facility_id` is always a factory:
  `null` is a 400 too, as for every stock write.
- **A line carries on only its pack and its quantity**, as decimal text, never a number.
  What the recipe expected is 0028's to work out; a client's is dropped.
- **A moment carries its offset**, or is `null` for the database's clock: a version's
  `effective_from`, a batch's `produced_at`, a requirement's `at`. A period of batches is
  two calendar days, `from` and the day after the last, never defaulted, as the reports'.

Verification:

- **Node tests** (`supabase/functions/_shared/test/production.test.ts`, 15) cover:
  - the actor, on every write and every read;
  - no session;
  - each write's arguments, and the ids a new version and a new batch answer;
  - the path, never the body, naming what is withdrawn or reversed;
  - a line's extra fields dropped;
  - where a write acts from;
  - moments passed as sent;
  - 404 and 405 paths;
  - forty malformed fields;
  - document and form limits;
  - each refusal, and only a route's own retry answered as one;
  - an error that says nothing.
- **The Deno test** (`_deno/test/production.test.ts`) runs as `erp_edge`:
  - a BR-001 cashier reads no recipe for the organisation or the factory, and a branch is
    refused by name;
  - in a rolled-back transaction, the factory manager reads what two trays need by today's
    and October's versions, records the batch — refused below zero, then with an override —
    retries it, reads expected beside actual, sets a version for tomorrow and withdraws it,
    is refused a backdated one, and reverses the batch.

## Addendum — 2026-12-16: the console (module 13, step 3)

The console's **Production** entry, under Factory, opens five pages:

| Page | Route | Where |
|---|---|---|
| Recipes: every item with one, its version in force and the next set ahead | `#production` | a factory, or organisation-wide |
| One item's recipe: every version, a new one, a withdrawal | `#production/recipes/{item_id}` | a factory, or organisation-wide |
| Batches of a month, by the factory's business day | `#production/batches` | a factory |
| Record a batch | `#production/batches/new` | a factory |
| One batch: what was used beside what was expected, and its reversal | `#production/batches/{batch_id}` | a factory |

Its rules:

- **Where production is.** Recipes are offered at a factory or organisation-wide; batches
  only at a factory, named on every call. A warehouse, a branch or an office is told to choose
  a factory, since 0028 refuses them (`recipe_at_a_factory`). The entry asks read on items as
  well as production, as every 0028 read does. Recording a batch asks write on production
  and on stock, and read on stock, which the form's first figures read.
- **A version is never edited.** A new one starts from the version in force, from now or a
  Riyadh moment ahead. Only a version set ahead is offered for withdrawal.
- **A batch starts from the recipe in force at its moment** (P3). Once the item, pack,
  quantity and moment are stated, the console reads what the recipe uses. Each recipe line
  is filled with what was expected, in the recipe's own pack, when that division is exact to
  six places in BigInt; otherwise it is left blank, with the expectation shown in the base
  unit beside what the factory holds. A recipe line may be `0` and is never removed. Any other
  line is more than nothing. What the recipe expected is never sent. Changing the item, pack,
  quantity or moment clears the lines, so they are read again, and drops a read still out:
  its answer would fill the lines in for figures no longer on the form. A recipe line offers
  every pack its item is kept in, as a line added by hand does, since what was used may not
  be exact in the recipe's pack (both found in review, PR #89).
- **Quantities are decimal text, by 0028's own pattern** (read from the migration by the
  test). No screen does arithmetic on a quantity.
- **Below zero only with the override and its reason**, offered to whoever holds approve on
  stock, as on every stock form.
- **Lost answers** follow the shared write lifecycle:
  - **The version forms and the reversal** use `useWrite`. Start over knows a lost version
    by its own id, a lost withdrawal by the version's stamp, and a lost reversal by the
    batch's decisions.
  - **The new-batch form** keeps the request it sent. Its Start over reads the batch by the
    id the form minted.

Verification:

- **`npm run verify`** is green: 788 tests. `apps/console/test/production.test.ts` covers
  the client's paths and bodies, rights by place, routes, the quantity rule, exact division,
  lines, version states, doubt, and every 0028 refusal worded in both languages.
  `write.test.ts` holds the page's three sub-forms and its full-page form.
- **A browser run against a scratch database** passed:
  - **Factory manager at FA-001:** set a version ahead, then withdrew it. Recorded a batch
    of 2 trays with 9.2 kg used against 9 expected; it was refused below zero, then saved
    with the override and its reason. The batch page showed +0.2 kg. Reversing it left the
    batch marked reversed, with two stock movements.
  - **Arabic on a phone:** the same pages.

## Addendum — 2026-12-16: the staff testing pack (module 13, step 5)

[`docs/lab/uat/production.md`](../lab/uat/production.md), and its Arabic copy, is run by
the factory manager, the person who keeps the recipes and records what the factory makes.
The warehouse manager works a second computer, and a branch worker joins for a few
minutes. It has ten parts:

1. Production is found under Factory, at the factory.
2. The recipe list: the strips, 1 tray, 2 lines, in force from 1 November 2026.
3. The strips' history: in force, superseded and withdrawn, and who set each.
4. A change set ahead, after three refusals: a moment yesterday, the strips as their own
   line, and chicken on two lines.
5. That change withdrawn, which is final.
6. A batch of 2 trays: 9 kg and 1 litre expected, checked by hand; every pack offered on a
   recipe line; 9.2 kg used, refused below zero, then saved with the override and its
   reason.
7. The batch, +0.2 kg beside what was expected, and stock after it: chicken −19.2 kg, oil
   −1 litre, strips 252 pieces.
8. Its stock movement, which offers no reversal, then the batch reversed from its page,
   and stock back where it started.
9. Read organisation-wide without batches, refused at a warehouse, read at the factory
   without recording, and absent for a cashier.
10. The other language.

Every figure and every quotation was run first in a browser against a freshly built
scratch database. Before the session the owner answers eight questions: this ADR's four
(A to D), and four the session's staff will meet (E to H):
- E: whether a version set ahead should be editable;
- F: whether a batch's use is filled in from the recipe;
- G: another person shown by the start of their id;
- H: where production is switched on.

The pack evidences MFG-005, which now names it. It exercises MFG-003, MFG-006 and MNU-011
without evidencing them, and says so.

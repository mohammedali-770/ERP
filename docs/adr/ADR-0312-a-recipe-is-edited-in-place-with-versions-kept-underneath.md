# ADR-0312 — A recipe is edited in place, with its versions kept underneath

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E). The owner chose the
  Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17), this one among them, with
  the plan's note that versions are kept underneath.
- **Date:** 2026-12-17
- **Requirements:** MNU-011 · MFG-006
- **Related:** ADR-0036 (P1) · `apps/console/src/screens/Production.tsx`

## Context

The Spicy Meal ERP edits an item's recipe in place: one recipe per item, changed by saving it
again. Ours sets a new version each time (0028), from now or a moment ahead, and shows every
version on the item's page. Editing a recipe in place in the database would lose what each batch
was made by, which ADR-0036 (P1) exists to keep.

## Decision

1. **The database is unchanged.** Saving an edit sets a new version through 0028's
   `erp.set_recipe()`, from now by default; a version is still never changed, and every batch
   keeps the version it was made by.
2. **The console reads as one recipe.** The item's page offers **Edit recipe**, starting from the
   recipe in force, and **Save recipe**. It shows the recipe in force and any set ahead; the
   versions they replaced, and any withdrawn, are kept underneath under **Earlier versions**,
   folded away. Setting a change for a later moment stays available.

## Consequences

- No migration; console wording in both languages and a help tip on the production chapter.

# ADR-0044 — Production yield check: each batch's use beside its recipe, flagged past 5%

- **Status:** Proposed. One read route; no table, no capability, no write
- **Date:** 2026-12-16
- **Requirements:** MFG-006 · INV-011 · IAM-006 · PRG-014
- **Related:** ADR-0036 · `supabase/migrations/20261216002100_production_yield.sql` (0035) ·
  `supabase/tests/310_production_yield_test.sql` · `apps/console/src/production-yield.ts`

## Context

The warehouse showed the factory manager how far each batch's ingredients strayed from the
recipe, and flagged a batch past 5%. 0028 already keeps what each batch line used beside what
its recipe expected (`production_batch_line.expected_base_quantity`, MFG-006), and the batch
page shows both, but nothing compared them across batches or said which strayed. Gap 7 of the
feature comparison; Phase 1 item 3 of the plan.

## Decision

1. **One read, `erp.production_yield(actor, facility, from, to)`, with 0028's gates** — read on
   production and items, at a factory, over 1 to 366 days — exactly as `erp.production_batches()`.
   Who may read batches may read their yield; nobody else. No capability of its own.
2. **A line's deviation** is (used − expected) ÷ expected. **A batch is flagged** when any line
   strays by more than 5% either way, or uses an item its recipe does not name (expected 0, used
   more). Exactly 5% is within. Over-use costs money; under-use changes the product.
3. **What is answered per batch:** how many lines are off, how many are not in the recipe, the
   worst line (an unnamed item first, then the largest deviation either way) and its percentage
   as signed decimal text to one place, the tolerance used, and the flag. A reversed batch is
   listed with its figures and never flagged: it made nothing.
4. **The tolerance is a constant in the database** (`erp.production_yield_tolerance_percent()`,
   5), returned on every row so the console states the figure used and keeps none of its own. A
   tolerance per item or factory would be an owner's decision, recorded as one.
5. **The console** shows a "Yield check" column on the factory's batches list, with "Flagged
   only", read together with the list. If the check cannot be read, the batches still are.
   `GET /production/yield` on the production function carries it.

## Consequences

- No new right to grant: whoever reads batches sees their yield.
- A recipe changed mid-month is honoured: each batch is compared with the version it was made
  by, which 0028 recorded when the batch was.

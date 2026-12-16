# ADR-0039 — Till sales: what each branch sold, and what it should have used

- **Status:** Proposed. Built as module 18's database layer on 2026-12-16, on the eight
  recommendations put to the owner that day (S1 to S8, §1). The owner's answers, and a
  sample of the tills' export, are awaited; a different answer changes a route, not the
  history
- **Date:** 2026-12-16
- **Requirements:** INV-010 · RPT-010 · IAM-003 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 ·
  PRG-014 · POS-P01
- **Related:** ADR-0005 · ADR-0012 · ADR-0027 · ADR-0029 · ADR-0035 · invariants I-7, I-8 ·
  `supabase/migrations/20261216001800_till_sales.sql` ·
  [`../estate/process-mapping-till-sales.md`](../estate/process-mapping-till-sales.md)

## Context

The branches sell on Lazywait's tills ([`lazywait-surface.md`](../estate/lazywait-surface.md)).
The warehouse's accountant uploaded the tills' sales export, a CSV or Excel file with one row
per date, branch and product, on its Branch sales page (`docs/SYSTEM.md` §8.16):

- **The upload** matched each row's branch by code, then by name, and **skipped every row
  whose branch it did not know**, listing the names. It added the till products it had not
  seen, and **deleted** the sales already held for every branch and day in the file before
  inserting the new ones (`import_pos_sales()`).
- **Each till product was mapped once, in place,** to what one sale uses of our items
  (`pos_product_components`). A mapping changed today changed last year's figures too.
- **Food cost** compared, per branch, the sales with what it was charged and what those
  goods cost, and per item what the sales should have used with what arrived, at the
  warehouse's average cost.

This module brings the upload and the mapping across, and the comparison in quantities.
Costing is module 16; what a branch is charged is the freeze's (`CLAUDE.md` §6).

`erp.orders` is already the projection of the ERP's own POS (0006), which replaces Lazywait
later (OMS-002). Imported sales are not orders and are kept apart from it.

## Decision

### 1. Eight recommendations (2026-12-16)

The owner was asked for a sample export and these eight. The module is built on the
recommended answer to each.

| | Question | Recommended, and built |
|---|---|---|
| S1 | Where do sales come from? | **Lazywait's export, uploaded by the accountant by hand.** Nothing talks to Lazywait |
| S2 | VAT? | **Kept without VAT, in whole halalas.** An import states the rate its amounts include, 0 when net |
| S3 | A day imported again? | **The new file's figures replace it; the earlier import is kept** |
| S4 | Do sales move stock? | **No.** No branch holds a stock record until Q-06 is answered |
| S5 | How is a till product mapped? | **A recorded decision in force from a sale day**, in packs of our items |
| S6 | A branch the file names that we do not know? | **Matched by the person, or deliberately left out and recorded.** Never skipped unseen |
| S7 | Food cost? | **In quantities for now:** what sales should have used beside what arrived. Valued by module 16 |
| S8 | Who? | **A right of its own, organisation-wide:** the accountant imports and maps, the general manager reads |

### 2. An import is a decision, and the day stands on the latest

`erp.import_till_sales()` records one `till_sales_import_decision` per file, minted by the
console (I-1), with the file's name, the VAT its amounts include, the days it covers, its row
count, the branches left out and who imported it. Its rows are added up per branch, day and
product into `till_sale_line`, each keeping the amount the file stated and the amount without
VAT, rounded half away from zero once per line.

`till_sales_day` is the projection (I-8): per branch and day, the import standing for it,
stamped through a composite key that names a day that import covered. A later import of the
day takes it over; nothing goes back to a replaced file, and nothing is deleted. So "what did
the 30 November file say?" has an answer after the 1 December file replaced it.

One import of a brand runs at a time, under the brand's lock, so two files naming one new
product make it once, and two files for one day stand in the order they were recorded.

### 3. Rows, as the file has them

- **A row names its branch by id**, matched in the console: the file's names are not ours,
  and a name like "Old Mall" may be a branch that closed. A branch the person leaves out is
  listed on the import with its row count (S6). A row naming no branch refuses the file.
- **One brand's tills a file.** A till product belongs to its brand; its id is derived from
  the brand and its code, compared without case, so a retried import cannot mint a second.
- **A day is `YYYY-MM-DD`, from 2000, never after today at its branch**, and a file covers at
  most 366 days. 30 February is refused, never read as 2 March.
- **A quantity is decimal text and may be negative**: a refund is a sale less than nothing.
  An amount is a whole number of halalas.
- **The branch's day is the till's.** A branch has no business day in this system yet (Q-06).

### 4. A mapping is in force from a sale day

`set_till_product_mapping()` records what one sale uses: 1 to 50 lines, each a raw
ingredient, a semi-finished item, a finished product or packaging of the product's brand, in
one of its active packs (0012's four-column seam, I-7). `clear_till_product_mapping()` says
it uses nothing of ours from a day. The mapping in force on a day is the latest decision from
that day or before.

**A mapping may be dated back,** unlike a price (ADR-0027) or a recipe (ADR-0036): a new
product's sales are imported before anyone maps it, and they should count. Dating one back
changes past figures, so who did it, when and why is recorded, and the history shows it.

### 5. What sales should have used

`till_sales_usage()` reads, for one branch and period, each item's expected use — each sale's
quantity times its mapping on its day, in the item's base unit, to six places — beside what
arrived usable, as module 12 counts it (ADR-0035 R1, R2): on the day its standing receipt was
made, in the supplier's time zone. It names receipts, so it asks module 12's report right
too; and items, so the items' read.

`till_sales_by_branch()` and `till_sales_by_product()` read what sold, without VAT, and how
much of it had no mapping on its day: a figure for "what should have been used" says less
than it seems to while products are unmapped.

### 6. Who

A right of its own, `sales.till_sales`, registered hidden. A real database grants it to the
administrator alone; the seed gives the accountant read and write and the general manager
read. Everything is read and written organisation-wide: the figures are finance's, not a
branch's (as module 12's, ADR-0035 R3).

## Consequences

- An import holds every file ever imported, in full. A year of one brand's tills is in the
  order of a hundred thousand lines, which the indexes carry.
- A day replaced is still on record, so an auditor can ask what a file said; the reads count
  only the standing import.
- Nothing here is money owed or a cost. Module 16 values the comparison; the freeze keeps
  charging and reconciliation out.
- When the ERP's own POS replaces Lazywait (OMS-002), its sales are orders; this module's
  history stays readable, and the import is retired branch by branch.

## Verification

- **db:check** — `till-sales-guard-triggers-exist`; `till-sales-match-their-imports` and
  `till-mappings-match-their-decisions`, asked of the seed and again after the probes; the two
  logs found by name as append-only; a retry overlapping its original on all three routes;
  and two imports at once of a new product and one day, which collided on
  `till_product_pkey` without the brand's lock. Each assertion was shown to fail on a broken
  copy of the seed.
- **pgTAP 260** — the seed read by day and mapping, VAT taken out and rounded once, a refund,
  a day imported again, a product created once, every refusal of a row, a mapping dated back
  and cleared, the guards, and the right (S8 controls).

## Open

- The answers to S1 to S8, and a sample export, which fix the console's column matching.
- Whether a branch's manager should read their own branch's sales (S8 says no).
- A branch's business day (Q-06), which decides whether a till's day stays the file's.

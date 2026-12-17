# ADR-0039 — Till sales: what each branch sold, and what it should have used

- **Status:** Proposed. Built as module 18's database layer on 2026-12-16, on the eight
  recommendations put to the owner that day (S1 to S8, §1), which the owner answered the
  same day (§1a). A sample of the tills' export is still awaited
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

### 1a. The owner's answers (2026-12-16)

| | Answer |
|---|---|
| S1 | **Uploaded by hand now, pulled from Lazywait automatically later.** The pull, once Lazywait's access is confirmed, feeds the same import route, so an automatic file is recorded and replaced exactly as an uploaded one |
| S2 | **Both kept:** the amount as the file stated it and the amount without VAT, as built |
| S3 | **Replaced, history kept**, as recommended |
| S4 | **Designed for, kept off.** Sales move no stock now; deducting a branch's stock later is a switch, not a rebuild (§7) |
| S5 | **A mapping in force from a sale day**, as recommended |
| S6 | **Matched or left out, recorded**, as recommended |
| S7 | **Quantities now, money later** through module 16, as recommended |
| S8 | **The accountant imports and maps, the general manager reads**, as recommended |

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

### 7. Deducting branch stock later (S4: designed for, off)

Nothing here posts stock. When the owner turns deduction on, it is added without changing
what is recorded:

- **What to deduct is already worked out.** `till_sales_usage()`'s expected use, per branch,
  day and item, from the standing import and the mapping in force on each day, is exactly
  the quantity to take out.
- **One stock decision per standing branch day**, posted through 0020's stock route (as
  amended by module 14's lots) with a kind of its own, naming the import it came from. A day
  imported again reverses the earlier day's decision and posts the new one, so the stock
  ledger follows the projection `till_sales_day` the way the reads already do.
- **A switch, off by default:** a recorded setting per branch, with the day it starts from;
  days before it are never posted, so turning it on does not rewrite history.
- **It waits on** a branch holding a stock record at all (Q-06, ADR-0029 §7) and on module
  14's change to the stock route merging. Until then the switch cannot be turned on.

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

- A sample export, which fixes the console's column matching.
- Lazywait's access for the automatic pull (S1).
- Turning on branch stock deduction (§7), after Q-06.
- A branch's business day (Q-06), which decides whether a till's day stays the file's.

## Addendum — 2026-12-16: the data layer (module 18, step 2)

0031's nine routes are served by a sixteenth edge function, `till-sales`:

| Route | Calls |
|---|---|
| `GET /till-sales/imports[?before][&limit]` | `erp.till_sales_imports()` |
| `GET /till-sales/imports/{decision_id}` | `erp.till_sales_imports()`, one; 404 when there is none |
| `POST /till-sales/imports` | `erp.import_till_sales()` |
| `GET /till-sales/products[?on][&unmapped_only][&after_code&after_id][&limit]` | `erp.till_products()` |
| `GET /till-sales/products/{till_product_id}/mappings` | `erp.till_product_mappings()` |
| `POST /till-sales/products/{till_product_id}/mapping` | `erp.set_till_product_mapping()` |
| `POST /till-sales/products/{till_product_id}/mapping/clear` | `erp.clear_till_product_mapping()` |
| `GET /till-sales/branches?from&to` | `erp.till_sales_by_branch()` |
| `GET /till-sales/branches/{branch_id}/products?from&to` | `erp.till_sales_by_product()` |
| `GET /till-sales/branches/{branch_id}/usage?from&to` | `erp.till_sales_usage()` |

As every module's function:

- **The actor is the token's person**, through `withSession` (ADR-0025). No body or query
  field is read as one.
- **The edge checks shape only.** A row's branch, brand, day and code, a mapping's pack and
  brand are 0031's rules, and reach the person in their words, naming the file's line.
- **The decision is the path.** Clearing a mapping is a path; the product mapped and the
  branch read are named only there, whatever the body says.
- **A retry is 409 `already_recorded`** on `till_sales_import_decision_pkey` or
  `till_mapping_decision_pkey`. The console confirms an import by reading
  `/imports/{decision_id}`, and a mapping by reading its product's mappings.

Three rules are the function's own:

- **Nothing names a facility.** Every route is organisation-wide (§6); a `facility_id`
  sent in a body or a query is ignored, never passed on.
- **A file crosses whole**, 1 to 50,000 rows (0031's bound) in a body of up to 16 MiB. A
  row's `amount_minor` is a whole number no float has rounded — a number past 2^53, which
  `JSON.parse` has already rounded, is a 400 naming the row, never sent as if the file said
  it — and its `quantity` is text, a refund's negative included. Anything else a row holds
  is passed as sent, for 0031 to refuse by its line.
- **A day is calendar text**, `'YYYY-MM-DD'`: a period is `from` and the day after the
  last, never defaulted; a mapping's `effective_from` is the first sale day it counts for;
  a product list's `on` is the day whose mapping is shown, or today in Riyadh. Products
  page by `next: {after_code, after_id}`, both or neither, and imports by `next_before`, a
  seq as text.

Verification:

- **Node tests** (`supabase/functions/_shared/test/till-sales.test.ts`, 15) cover the
  actor on every write and read; no facility passed; no session; each write's arguments;
  the path, never the body, naming the product; a mapping line's extra fields dropped; a
  file of 50,000 rows past an ordinary import's limit, 50,001 refused, and 16 MiB a 413; an
  amount past 2^53 or as text refused (a control that fails when the check is removed);
  the reads' arguments and cursors; an import that is not there; 404 and 405 paths; fifty
  malformed fields; each refusal; only a route's own retry answered as one; and an error
  that says nothing.
- **The Deno test** (`_deno/test/till-sales.test.ts`) runs as `erp_edge`: a BR-001 cashier
  reads nothing, not even their branch's; and, in a rolled-back transaction, the accountant
  imports two days ago at BR-001 with a refund and a branch left out, retries, reads 4600
  with VAT as 4000 without, imports the day again and finds the earlier file standing for
  nothing, maps the new product from that day, reads 10 strips expected, clears the mapping
  from the next day, and is refused a warehouse's row, a period of six years and an amount
  sent as text. Run locally against a scratch cluster on 2026-12-16, with every other Deno
  suite: 27 passed.

## Addendum — 2026-12-16: the screens (module 18, step 3)

The console's **Sales** group holds one entry, **Till sales**, on `sales.till_sales` read,
with three tabs: `#till_sales` (sales by branch), `#till_sales/import` (upload a file, and
the imports so far) and `#till_sales/products` (the products and their mappings).

- **Organisation-wide only.** Every 0031 route asks with no facility, so while the person
  works at a facility the page asks them to choose the organisation, and reads nothing.
  Importing is offered on write; a product's mappings are read with items read too, and
  set or cleared with write and items read; a branch's usage is asked only of someone who
  also reads items and branch order reports, as `erp.till_sales_usage()` asks.
- **A file is read here and judged by 0031.** The person says which column is which
  (guessed from the header's known words, in English or Arabic), how days are written
  (year, day or month first, guessed from the first rows; a time a spreadsheet adds is
  dropped, and 30 February is never 2 March), and whether the amounts include VAT and at
  what rate (15% by default; 0 when net). Riyals become halalas digit by digit, so 0.29 is
  29, and a third decimal place is refused, never rounded. A cell that cannot be read is
  refused by its line, at most 20 at a time, before anything is sent.
- **Every branch the file names is matched or left out on purpose** (S6): matched where it
  is a branch's code or either name, exactly, without case; the rest are chosen by the
  person, and Upload refuses while one is undecided. A label left out is sent with its row
  count, and every import lists what it left out.
- **A lost answer is retried as sent.** The import's id is minted with the file; while an
  upload is unanswered the file and its settings lock, and Upload resends exactly what was
  sent. A mapping is set or cleared from a first sale day through the shared write
  lifecycle (`useWrite`), known again by its own id when the product is read.
- **The report** reads a month (Riyadh's) or chosen days, per branch, without VAT, with how
  much was of products not mapped on the day sold; a branch opened shows its products and
  what its sales should have used beside what it received, in base units. Totals are
  BigInt.

Verification: `apps/console/test/till-sales.test.ts` (14 tests) reads 0031 and the edge
for their bounds and patterns; holds every call to no actor and no facility, the product
in the path; the rights, organisation-wide only (a control that fails when the facility
check is removed); the routes; days, quantities, amounts and VAT; column guessing; branch
matching and leaving out (a control that fails when an undecided label is let through);
lines refused by their number; mapping lines; a lost write known by its id; BigInt totals;
and every 0031 refusal worded in both languages. `write.test.ts` holds the two mapping
forms to the shared lifecycle. `npm run verify`: 817 passed.

Not done here: a sample export to confirm the column words and the day format against
Lazywait's own file.

**Later the same day — review fixes and the owner's answer C.** Back from a product's
mappings asks the leave guard (`ctx.mayLeave()`) and waits while a write is out or in
doubt. A blank branch label is never left out, since 0031 records a branch left out by its
name; labels 0031 reads as one name are left out once, their rows together. The owner
answered the pack's question C (2026-12-16): the report downloads as CSV. Sales by branch,
one branch's products and its usage each download what the screen shows, built as module
12's reports are (`toCsv`, `riyals`, `textField` from `branch-order-reports.ts`): a
byte-order mark, CRLF, headers in the reader's language, riyals written from BigInt,
quantities as 0031 answered them, and a typed name never read as a formula. Held by
`apps/console/test/till-sales.test.ts`. The owner also answered B: Lazywait's amounts always
include 15% VAT, as the upload assumes by default.

## Addendum — 2026-12-16: the staff testing pack (module 18, step 5)

[`docs/lab/uat/till-sales.md`](../lab/uat/till-sales.md), with its Arabic version, is
run by the accountant, with the warehouse manager for a few minutes. It evidences
POS-P01 and covers these steps:

- reading November and December by branch;
- the imports so far, one with only 2 of its 3 days still standing;
- a file refused before sending, first for an undecided branch and then for an amount with
  a third decimal place;
- the file uploaded with a branch left out, and the same file sent again: counted once,
  with the earlier import kept;
- a product mapped from a sale day, and the figures after it;
- a mapping cleared ahead, and cleared twice;
- where till sales are not read: at a branch, and by the warehouse manager;
- the other language.

Every figure was first run in a browser, against a scratch database built from the
repository, with every edge function the console calls served on one port. The run found
three wording faults, fixed in step 3's branch:

- counts read "1 rows" and "1 days";
- a mapping's quantity was refused in a count's words;
- the picker's choice was named "Organisation", but the picker reads "Whole organisation".

The pack puts six questions to the owner:

- A: a real export, with names and amounts replaced;
- B: whether the amounts always include 15% VAT;
- C: a CSV download of the report;
- D: who else reads till sales;
- E: a second approver for a mapping;
- F: where till sales are switched on.

## Addendum — 2026-12-16: the owner's answers to the testing pack

The owner answered the pack's questions B to F on 2026-12-16, one at a time:

- **B.** Lazywait's amounts always include 15% VAT, which is the upload's default.
- **C.** The report downloads as CSV, built the same day (the step 3 addendum). Step 2.6 of the pack now checks it.
- **D.** Only the accountant and the general manager read till sales, as 0035's seed grants.
- **E.** A mapping's history is enough, and no second person approves a mapping. The
  accountant sets one alone, and every decision is kept with its actor and reason.
- **F.** Till sales is switched on as a pilot for the whole organisation when real data
  arrives. Like every capability, it starts hidden on a real database, so switching it on
  is that capability decision.

A, a real Lazywait export, is still awaited. It is the first item under Open.

## Addendum — 2026-12-17: the switch is built (ADR-0080 step 4, migration 0076)

§7 is built by [ADR-0080](ADR-0080-branch-business-day-and-branch-stock.md)'s step 4 addendum, with
two changes it records there: a day imported again is **corrected by the difference**, never by
reversing the earlier decision, since D3 refuses a reversal after a count; and a till sale is
**dated when the import is recorded**, not at the sale day, since a closing count of that day
usually stands already. Usage still attributes sales to their sale day. The switch is off at every
branch until someone holding write on `inventory.branch_stock` organisation-wide turns it on.
`import_till_sales()` is untouched: the deduction is a trigger on `till_sales_day`.

# ADR-0038 — Opening stock import: what a warehouse or factory holds on its first day, from a file

- **Status:** Proposed. The owner decided O1 (§1) on 2026-12-16, and module 17's database
  layer was built under it the same day (step 1 addendum). The questions in §6, and the
  staff pack's three, were answered by the owner the same day (answers addendum)
- **Date:** 2026-12-16
- **Requirements:** PRG-013 · INV-006 · INV-007 · IAM-006 · IAM-008 · CAP-P04 · PRG-014
- **Related:** ADR-0011 · ADR-0024 · ADR-0026 · ADR-0029 · ADR-0037 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216001700_opening_stock_import.sql` ·
  [`../estate/process-mapping-opening-stock.md`](../estate/process-mapping-opening-stock.md)

## Context

Nothing is migrated from the warehouse system: its data is demo data, and the consolidation is
a build, not a migration ([consolidation plan](../program/consolidation-plan.md)). So the ERP's
stock begins with what staff count on the first day. Module 17 exists, in the plan's words,
"precisely because nothing is migrated".

Two of the three things a first day needs are already built. Items and their base units come
in from a file through `erp.import_items()` (ADR-0024, module 1), and suppliers through
`erp.import_suppliers()` (ADR-0026, module 2), each all or nothing, every failing line named.
What remains is the stock itself. A store holds hundreds of items; typed one line at a time on
the count form, an opening is a day's work and a day's mistakes.

The warehouse had `import_opening_stock()`, which overwrote its stock counters in place from a
spreadsheet and recorded nothing of the file it came from
([`../estate/process-mapping-stock.md`](../estate/process-mapping-stock.md)). The stock
process mapping already settled the shape here: "Opening stock arrives as a count (module 17's
import posts one)."

ADR-0011 sets the principles for anything brought in from outside: opening balances, not
history (§1); the source kept and checksummed (§2); what was brought in labelled, so an anomaly
can be traced to the import (§4).

Module 14 (ADR-0037) was built the same day. Every movement now begins or takes from lots
inside `erp.post_stock()`, and a count that raises stock begins a lot of **unknown expiry**.

## Decision

### 1. The owner's decision (2026-12-16)

| | Question | Decided |
|---|---|---|
| O1 | How does opening stock treat an item that expires (one with a lot rule)? | **Refused, by name, for now.** A lot of unknown expiry is never told about and goes out last, which for food is a safety risk. Opening stock of an expiring item waits until an opening can state an expiry per lot, which needs `erp.post_stock()` and is done with module 14 |

### 2. An opening is a count

One import is one stock decision of kind `count`, posted through `erp.post_stock()` as it
stands. No new kind, and the seam is not touched. So every rule a count already keeps holds,
in 0020's words: the ledger posts the difference from the book; a moment is not in the future,
not before the facility's record, and not in a movement's minute; an item not in the file is
left as it is; and a second import is a recount of the items it lists.

### 3. The file

- **By code and pack.** A row names an item by its code, the pack it was counted in by its key
  (`kg`, `carton`, `bag`), and the quantity as decimal text. Codes are matched as the items
  import writes them (upper case, Arabic-Indic digits read as Western), in the facility's
  brand. No id is typed into a file.
- **One line per item and pack.** An item counted in two packs is two lines, added together,
  as on the count form.
- **All or nothing.** Every failing line is named at once, by the file's own line number, and
  nothing is saved unless every line passes, as the items and suppliers imports do.
- **At most 500 rows**, a count's limit. A longer file is split; each part counts the items
  it lists.
- **New work.** A retired item, or a pack no longer in use, is refused.

### 4. Where the figures came from (ADR-0011 §2, §4)

`erp.opening_stock_import_log` keeps, against the count's decision id, the file's name as the
person's computer gave it, its **SHA-256**, how many rows it had, and who imported it. It is
append-only, for the owner too. The file itself is kept by whoever imported it; the digest
shows a kept copy to be the one imported.

### 5. Who, and where

- **`inventory.stock` write at the facility, and `inventory.items` read**, as a count's. A
  warehouse manager imports at their warehouse, a factory manager at their factory.
- **A warehouse or factory only.** A branch holds no stock record until Q-06 is answered, and
  is told so before any line is read.
- **Nothing new to switch on.** The capability is stock's.

### 6. Questions before switch-on

- **A.** Should an opening need stock's `approve` right rather than `write`? It sets a whole
  store's book at once. Built as `write`, like a count.
- **B.** Should an import be refused at a facility that already has stock decisions, so that
  "opening" means only the first? Built as a recount, which also lets a corrected file be sent.
- **C.** Opening stock of expiring items (O1): an expiry per line, and more than one line per
  item and pack, one per lot. Needs the seam; agreed with module 14 before it is built.
- **D.** Opening transfer prices and supplier packs from a file. Both are set one at a time
  today; neither blocks a first day.

## Consequences

- **The console gains an import page under Stock**, at a warehouse or factory only, reading the
  file in the browser, computing its SHA-256 there, and sending the rows untouched (step 3).
- **Step 2 adds an `opening-stock` route to the `stock` edge function**, or a function of its
  own. A retry is answered `already_recorded` on `stock_decision_pkey`, confirmed through
  `erp.get_stock_decision()`, as a count's.
- **db:check asks that every import is one count at its facility, of as many lines as its
  file had rows** (`opening-stock-imports-are-counts`), and probes an overlapping retry. O1 is
  held by the import reading each item's lot rule under the rule's key, shared and held to
  commit, as a receipt does, and by a two-session probe: an import while its item's rule is set
  waits, and refuses the item. An assertion ordering a rule against an import by `recorded_at`
  was dropped in review: that is each transaction's start, and does not order them.

## Addendum — step 1, the database layer (2026-12-16)

Built in migration `20261216001700_opening_stock_import.sql` (0030, numbered alongside the lot expiry alerts' 0030), with pgTAP 250 (33 cases,
two of them controls) and db:check's assertion and retry probe. No seed: an import is made by
a person, and the probes and pgTAP make their own.

## Addendum — step 2, the data layer (2026-12-16)

Two routes on the `stock` edge function, rather than a function of its own: an opening is a
count, its retry answers on the stock log's key, and its read is stock's.

- `POST /stock/openings` → `erp.import_opening_stock()`. The body states `decision_id`,
  `facility_id`, `counted_at` (with its offset, or null for now), `file_name` (optional),
  `file_sha256` (64 lower-case hex digits) and `reason`, and 1 to 500 `rows`.
- **A row carries on only `line`, `item_code`, `unit_key` and `quantity`, each as text.**
  Anything else on a row, an id, a factor or an expiry, is dropped, so a file cannot name a
  conversion or a lot. A field sent as anything but text is a 400 naming its row
  (`rows[2].quantity`): a quantity read from JSON as a number has been through a float.
  Whether a code is an item, a pack is in use, or a quantity is exact is the database's to
  say, every failing line at once; that refusal is a 422 `invalid` whose `detail` lists them.
- **A retry** is a 409 `already_recorded` on `stock_decision_pkey`, confirmed as a count's
  through `GET /stock/decisions/{id}`.
- `GET /stock/openings?facility_id=` → `erp.opening_stock_imports()`: the imports there,
  newest first, each `seq` as text and its business day as calendar text.

## Addendum — step 3, the screens (2026-12-16)

One page, **Import opening stock**, under Current stock beside Record a count, offered only at
a warehouse or factory where stock is written (`#current_stock/opening`).

- The file is read in the browser: UTF-8, a header naming `item_code`, `unit_key` and
  `quantity`, at most 500 rows. Its SHA-256 is taken from its bytes before decoding, and
  shown, so a kept copy can be checked against the record. An `expiry` column is refused
  before sending (O1).
- Every cell is sent as the text in the file; nothing on the page turns a quantity into a
  number. The database names each failing line, and the page shows them all, each in the
  reader's language: the owner chose translation (answer E, 2026-12-16), so the console reads
  each of 0030's eleven reasons back from its English into a sentence of either language. The
  rule's name stays under them, for support. A reason the console does not know is shown as
  the database wrote it, and a test counts 0030's reasons, so a new one fails `npm test`.
- The request is built once, at Upload. A lost answer offers Retry, which resends exactly
  it, and Start over, which reads the count by its id. Choosing another file takes a new id,
  and is locked while a request is out or in doubt.
- Below the form, the imports made at the facility, newest first, each linked to its count.

Run in a browser against a local database through the real edge handlers: a refused file
named its three failing lines and saved nothing; a good one opened its count.

## Addendum — step 4, the staff testing pack (2026-12-16)

[`docs/lab/uat/opening-stock.md`](../lab/uat/opening-stock.md), with its Arabic copy, is run by
the warehouse manager, with the factory manager and a branch worker. It evidences **INV-P10**,
proposed from O1: a count sheet made into a file, a file with six failing lines refused whole,
a good file loaded as one count, the SHA-256 checked against a kept copy, a second file
counting only what it lists, a retry after a lost connection, and where opening stock is not
loaded. Every figure in it was replayed against a database rebuilt from the repository. It
adds three questions for the owner to §6's four: whether the failing lines, in the database's
English today, should be translated; where a loaded file is kept; and which roles import.

## Addendum — the owner's answers (2026-12-16)

The owner answered §6's four questions and the pack's three, one at a time, the same day:

- **A.** Kept: whoever may record a count imports (stock `write`), as built.
- **B.** Kept: a second file is a recount of the items it lists, as built.
- **C.** Next, with the lots work: the file gains an optional expiry column, one line per lot,
  built after module 14's remaining steps and agreed with that work before the seam is used.
  O1 stands until then.
- **D.** Not now: transfer prices and supplier packs stay one at a time.
- **E.** Translate: the console reads each of 0030's failing-line reasons back into the
  reader's language (step 3 addendum). The database's words are unchanged.
- **F.** Each loaded file is saved to one agreed shared company folder after it is loaded. The
  system keeps its name and SHA-256 only, as built; the folder is a working rule, not code.
- **G.** In a real database the warehouse manager imports at the warehouse, the factory
  manager at the factory, and the administrator anywhere, as the test data assigns. Nothing
  changes in the capability; it is who holds stock `write` where.

## Addendum — answer C built: an expiry per lot (2026-12-17)

Migration `20261217006300_opening_stock_lots.sql` (0173) builds answer C for the first release,
whose clean start (ADR-0130) holds no stock until opening files are loaded. Module 14 is
complete, so its seam was used as agreed: `erp.post_stock()` is untouched, and
`erp.allocate_stock_lots()` gains one branch.

- **The column.** A file may have `expiry_date`, the expiry on the label, `YYYY-MM-DD`. An item
  with a lot rule states it on every line, one line per lot: the same item and pack may appear
  once per expiry. An item without one leaves it blank, as a receipt's line (ADR-0037 §2).
  The console sends it as typed, only where filled; the edge carries it on as text.
- **Only where none is held.** An item that expires is loaded only at a facility that holds
  none of it. Its count then puts in exactly what the file found, and each stated lot begins at
  its own expiry. Where some is held, the stated lots could not be told from the stock there,
  so the line is refused by name and the item is counted on the count form, as before (B).
  The route reads this to name the line; the lot allocation asks again under the stock lock
  (`opening_lots_item_holds_stock`).
- **Refused by name, every failing line at once:** no expiry for an item that expires, an
  expiry for one that does not, a day off the calendar, a lot twice, a lot of nothing, and a
  lot already expired before the day counted (in date through its expiry day, answer D of
  ADR-0037). Expired stock is thrown away, not loaded.
- **Posting.** Still one count: an item's lots in one pack share a count line, since the seam
  refuses a pack twice. The lots reach the allocation in a transaction-local setting naming the
  decision, and are kept line by line in the append-only `erp.opening_stock_lot_log`. 0029's
  one-lot-per-entry index becomes one lot per entry and expiry (still one of unknown expiry).
- **Checks.** `db:check`'s `opening-stock-imports-are-counts` now counts the rows as the count's
  lines plus the lots that shared one; the new `opening-stock-lots-match-their-lots` holds every
  stated lot to the lot it began, and no count to a dated lot no file stated. pgTAP 1730.
  O1's refusal of every item that expires is replaced by these rules.

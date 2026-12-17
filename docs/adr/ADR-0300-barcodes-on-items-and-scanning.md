# ADR-0300 — Barcodes on items, and finding an item by what is scanned

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: barcodes go with the item list and the stock screens.
- **Date:** 2026-12-17
- **Requirements:** INV-002 · IAM-006 · IAM-008 · CAP-P04 · PRG-014
- **Related:** ADR-0037 · ADR-0021 · ADR-0005 · invariants I-1, I-7, I-8 ·
  `supabase/migrations/20261219500000_item_barcodes.sql` · `docs/program/feature-gap-plan.md` (gap 17)

## Context

The owner asked on 2026-12-17 for every feature of the Spicy Meal system to be brought into the
ERP. That system keeps one optional barcode per item, the one printed on the supplier's carton, and
offers a Scan button beside every item box: a phone reads the barcode with its camera, and a
handheld scanner types it. A scan finds an item by its barcode first and its code second.

The feature gap plan (wave 1, item 4) noted that an item's fields are fixed once created or
amended only by 0012's routes, so a barcode needs a recorded decision of its own.

## Decision

### §1 A barcode is a recorded decision about its item

`erp.item_barcode_decision` is an append-only log of barcodes set and cleared, and
`erp.item_barcode` its projection, one row per item that ever had one, stamped with its latest
decision, as a lot rule is (ADR-0037 §2). 0012's item routes, guards and checks are untouched.
Set and cleared by whoever keeps the item list, organisation-wide; read with items.

- **B1** One barcode per item, optional: 3 to 60 printable characters, no spaces. It is kept as
  typed or scanned, trimmed, in its own case.
- **B2** No two items share one, and none is another item's code (in any case). A barcode cleared,
  or moved, frees it. The route refuses by name under one lock; a unique index holds it as well.
- **B3** A scan is, in order: a barcode on an item, an item code, then a lot code printed on a
  batch label (0029). Each of the brand worked at; every brand organisation-wide. Nothing is
  written.

A set states the stamp it read (`null` where the item never had a barcode); a clear states the
barcode in force. A retry answers on `item_barcode_decision_pkey`.

### §2 Scanning on the console

Every item finder asks `GET /items/scan` first, so a handheld scanner, which types its code and
presses Enter, adds the item at once; nothing matched is searched by name as before. A Scan
button beside the finder opens the phone's camera through the browser's own `BarcodeDetector`,
only while the dialog is open. No picture is kept or sent: only the code read, as if typed.
Where the browser cannot read barcodes, the dialog says so and takes the code typed.

## Consequences

- `db:check` holds the projection to its log (`item-barcodes-match-their-decisions`), its guards
  (`item-barcode-guard-triggers-exist`) and both routes' retries. pgTAP
  `3000_item_barcodes_test.sql` holds B1 to B3.
- Branch order screens enter quantities by category, with no item finder, so they gain no Scan
  button yet.

## Addendum, 2026-12-17 — a new item's code is never a barcode (0312)

Review found the reverse of B2 open: an item could be created with a code that was already
another item's barcode, and a scan or a finder then found the barcode's item. Migration
`20261219501200_item_code_is_no_barcode.sql` adds a row trigger before an item is inserted,
under 0300's own advisory lock, refusing such a code as `item_code_is_no_barcode` (compared as
0300 compares, the barcode upper-cased). Every path that makes an item passes through it; an
item's code never changes, so inserting is enough. pgTAP `3120_item_code_is_no_barcode_test.sql`.

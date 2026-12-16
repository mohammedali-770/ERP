# ADR-0046 — Batch labels: a 60 × 40 mm label per batch, its lot code as a Code 128 barcode

- **Status:** Proposed. Console only: no migration, no edge change, no new right
- **Date:** 2026-12-16
- **Requirements:** MFG-007 · MFG-008 · PRG-014
- **Related:** ADR-0021 · ADR-0036 · ADR-0037 · `apps/console/src/barcode.ts` ·
  `apps/console/src/labels.ts` · `apps/console/src/screens/BatchLabel.tsx`

## Context

The warehouse printed a 60 × 40 mm label for each production batch, to go on its trays and
tubs. The ERP records every batch (ADR-0036) and the lot it begins, with its expiry worked
out from the item's shelf life (ADR-0037 §2), but had nothing to put on the container. Gap 18
of the feature comparison; Phase 1 item 3 of the plan.

## Decision

1. **A label is its lot, as read.** The batch page offers "Print labels" for a recorded batch,
   to someone who reads stock at the factory. On the press, the console reads the item's lots
   there (0029's `erp.stock_lots()`, emptied ones included, through `GET /lots`) and takes the
   one whose `begun_decision_id` is the batch's own recording. The label's code, day made and
   use-by day are that lot's. Nothing is worked out in the console: a label that computed its
   own expiry could disagree with the lot it names.
2. **What a label says.** The item's name in the reader's language and the other beneath it,
   the day made, the use-by day in bold, the lot code as a barcode, and the code in text under
   it. Nobody is named, as no printed document names its printer.
3. **Code 128, drawn by the console.** The lot code is ASCII (`<item code>-<yymmdd>-<n>`), so
   code set B carries it; a run of four or more digits is packed into code set C, which keeps
   the bars wide enough on 60 mm. A code that set B cannot carry is shown as text only, never
   as bars that say something else. No barcode package: the symbology is a table and a
   checksum, and a dependency would be the console's largest for the least
   (`test/labels.test.ts` checks the table's shape and the standard's worked example; the
   drawn label was also decoded back to its lot code with a scanner library on 2026-12-16).
4. **Paper.** Each copy is its own 60 × 40 mm page, a named CSS page (`@page label`), so the
   A4 documents keep theirs. Up to 99 copies per print. Black only, for thermal printers.
5. **A reversed batch is not labelled**: its lot holds nothing.

## Consequences

- A label printer set to 60 × 40 mm prints one label per copy; an office printer puts each on
  its own sheet.
- An item code of up to 12 characters gives bars of 0.2 mm or more, which a 203 dpi printer
  draws in two dots. The longest code the catalogue allows (24) still prints, at about
  0.13 mm, and needs a good scanner.
- A batch recorded before lots were kept has no lot, and the page says so instead of printing.
- Scanning a label to open its lot belongs with item barcodes and scanning (gap 17), later in
  Phase 1.

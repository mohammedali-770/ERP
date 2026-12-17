# ADR-0319 — The fixed asset register, depreciated month by month

- **Status:** Proposed. The seventh step of the books (the Spicy Meal merge plan, Phase F5). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0315 · ADR-0317 ·
  `supabase/migrations/20261219501800_fixed_assets.sql` ·
  `supabase/tests/3180_fixed_assets_test.sql`

## Context

The Spicy Meal ERP keeps a fixed asset register (vehicles, kitchen equipment, furniture, IT,
leasehold improvements, other), depreciates each asset straight line every month into the
standard chart's `FA:*`, `FAD:*` and `DEPRECIATION` accounts, and books a sale or write-off with
its gain or loss. It edits an asset's row in place and re-runs a month's depreciation when asked.
Our books are append-only (ADR-0314): nothing booked is changed.

## Decision

1. **An asset** is added by whoever writes on `finance.ledger` (accounts): a name, a kind, where it
   is (a facility, or the organisation), the day it went into use (not ahead of today), its cost
   and VAT in whole halalas, what it should be worth at the end, and its life in months (1 to 600).
   It was **paid** from an active cash or bank account, is **owed** to a supplier, or was **owned
   before the books started** (no VAT; the depreciation already charged is stated, its day is the
   day the books took it on and its life the months it has left). Numbered `FA-0001` on.
2. **The purchase** is booked once, on its day: the asset's `FA:<kind>` at cost, `VAT_INPUT`, and
   the cash account, `AP` (naming the supplier) or `OPENING` net of what was already charged.
3. **Depreciation** is booked by `erp.book_fixed_assets()`, run by `erp.book_books()` whenever the
   books are read, for every month that has ended, one entry a month on its last day,
   `DEPRECIATION` against `FAD:<kind>`. Each month takes what is left to depreciate over the months
   left, the last month the rest, so the total is exact and a change of life or end value reaches
   only months still to come. Nothing is booked past its life or from the month it left. No timer.
4. **A change** reaches its name, place, end value, life, invoice number, notes and link to a
   vehicle or piece of equipment, against the decision read. Its cost, VAT, day and funding are
   fixed.
5. **Sold or written off** by accounts on a day from when it went into use to today, in an open
   month, with what was received into a cash or bank account, saying why: `FAD` at what was
   depreciated, `FA` off at cost, the money in, and the difference to `ASSET_GAIN` or `ASSET_LOSS`.
6. **Cancelled** by whoever holds approve (the CFO), saying why, for an asset entered by mistake:
   every entry it booked is mirrored once (ADR-0315's mirror), never deleted.
7. The log `erp.fixed_asset_decision` is append-only; `erp.fixed_asset` is its projection, whose
   purchase facts a trigger keeps fixed, binding the owner too. The capability is the books' own,
   `finance.ledger`, hidden until switched on.

## Consequences

- The edge's `books` function gains `/books/fixed-assets` routes; the console's Fixed assets page
  replaces its "Soon" entry. A month's depreciation is known in the general ledger by its source,
  since its `about` carries the asset.
- Revaluation, impairment and a depreciation run for one asset on demand are not built: his
  system's manual re-run is replaced by the books booking each ended month once.

## Addendum, 2026-12-17: a disposal dated back, a life shortened, one sweep at a time (0333)

- **A disposal dated back** into months already depreciated kept that depreciation and put the
  gain or loss on the depreciated value. The disposal's own entry now takes back the depreciation
  booked for the month it left and after, so the gain or loss is on what the asset was worth that
  day.
- **A life shortened below the months already booked** left the asset never depreciated to its
  end, since the sweep stopped at the new life. What is left is now booked in the next month that
  ends.
- **One sweep at a time.** `erp.book_books()` takes the sweep lock for the whole sweep: the fixed
  assets, bank, customers and VAT parts took none, so two reads at once collided on the same entry.
  A read that finds a sweep in flight reads without one, as the stock parts always did.

pgTAP 3320 holds the first two with CONTROLs seen failing without the change.

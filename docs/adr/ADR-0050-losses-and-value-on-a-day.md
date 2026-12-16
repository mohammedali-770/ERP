# ADR-0050 — Losses at cost, and stock value on a day

- **Status:** Proposed. Two read routes; no table, no capability, no write
- **Date:** 2026-12-16
- **Requirements:** INV-019 · INV-006 · INV-007 · IAM-006 · PRG-014
- **Related:** ADR-0042 · `supabase/migrations/20261216004000_losses_and_value_on_a_day.sql` (0040) ·
  `supabase/tests/400_losses_and_value_on_a_day_test.sql` · `apps/console/src/costing.ts`

## Context

The warehouse showed the accountant what was thrown away, by reason and item, at what it cost,
and what stock was worth at the end of any past day. Module 16 (0033, ADR-0042) keeps what every
stock entry was worth in `erp.stock_cost_ledger`, but only the value now could be read. Gaps 40
and 42 of the feature comparison; Wave 2 of `docs/program/feature-gap-plan.md`.

## Decision

1. **Two reads with 0033's gates** — costing read and items read, at a named facility or
   organisation-wide, filtered to its brand — exactly as `erp.stock_valuation()`. Whoever reads
   the valuation reads these; nobody else. No capability of its own.
2. **A loss** is a waste, damage or expiry write-off, and a count that found less than the book
   ("count shortfall"), each kept as its own reason so a shortfall never hides a write-off. A
   count that found more is no loss. A reversal takes its loss back on the loss's own day, which
   0020 makes the reversal's day too, so a reversed write-off nets to nothing in every period.
3. **A loss is worth what its cost entry took out**: the moving average at the time, or nothing
   where the item had no cost (C3). The quantity lost at no cost is answered apart, so the
   console can say a total is incomplete rather than show it as whole.
4. **The value on a day is as known now**: the sum of every value change dated on or before the
   end of that day in the facility's calendar — a stock entry by its business date, a cost set
   by the day it was decided. A movement stated late for an earlier day counts on that day, as its
   quantity does on the stock card; a cost set today does not value the days before it. Summed to
   today it equals 0033's valuation item for item (pgTAP 400's control).
5. **A period is 1 to 366 days**, two calendar days stated by the console; **a day** is stated
   too, and one no facility has reached is refused. Neither is defaulted from the edge's clock.
6. **The console** gives the Stock value page three views: now, on a day (Riyadh's today unless
   another is picked), and losses for a month, totalled per reason and together in BigInt.

## Questions for the owner

- **Q1. Is a count shortfall a loss?** Answered by the owner 2026-12-16: yes, as its own reason
  beside waste, damage and expiry. Built so; nothing changes.

## Consequences

- No new right to grant: whoever reads stock value sees its history and its losses.
- A value "as recorded on that day" (ignoring later late entries) is not offered: the cost ledger
  is ordered by recording, and that view would need a snapshot per day. If month close needs a
  frozen figure, it records one when it closes (Wave 6).

## Addendum: 0043, from review (2026-12-16)

A reversal takes back what its write-off took out, at that write-off's cost entry, not at the
reversal's own. Rice written off before it had a cost counts at nothing; when the write-off is
reversed after a cost was set, the reversal's own entry carries the new average, and subtracting
it showed a negative loss. `erp.stock_losses()` is replaced in 0043 with only that change.
pgTAP 400 holds it as a control.

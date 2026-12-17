# ADR-0311 — Stock may go below zero, with a warning

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E). The owner chose the
  Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17), this one among them. It
  narrows ADR-0029's D1: a movement below zero is no longer refused for want of an override.
- **Date:** 2026-12-17
- **Requirements:** INV-006 · INV-007
- **Related:** ADR-0029 (D1) · ADR-0030 (N2) · ADR-0037 (lots) ·
  `supabase/migrations/20261219501100_stock_below_zero_with_a_warning.sql` ·
  `supabase/tests/3110_stock_below_zero_with_a_warning_test.sql`

## Context

The Spicy Meal ERP lets a movement take stock below zero and warns about it. Ours refused such a
movement (`stock_would_go_negative`) unless someone allowed to approve stock overrides stated a
reason (D1). In practice the kitchen and the warehouse record what physically happened, often
before the delivery that explains it has been entered; refusing it leaves the book wrong for
longer.

## Decision

1. **Recorded with a warning.** `erp.post_stock()` no longer refuses a movement that takes an
   item below zero. With no override reason stated, the decision is recorded under one fixed
   reason, `erp.stock_below_zero_warning()`, and asks no approval.
2. **An override stays an override.** A reason typed by the person is still asked of whoever may
   approve stock overrides, as before; the console's override offer remains for that.
3. **D1 holds as written.** Every decision below zero still carries an override reason, so
   "none went below zero without an override" and `stock-balances-match-their-ledger` are
   unchanged; the reason now says it was a warning. The two-session probe in `db:check` now
   requires the second of two overdrawing withdrawals to wait and be recorded with the warning.
4. **The warning reaches the actor.** `erp.notify_stock_below_zero()` tells whoever did it as
   well, when the fixed reason stands, besides everyone who reads that facility's stock and
   items (N2 otherwise unchanged: a stated override still does not tell its actor).
5. **Nothing else moves.** Lots (first expiry first out, nothing expired dispatched), counts
   (D3), the till sales switch and transfers between branches keep their own rules.

## Consequences

- pgTAP suites that expected `stock_would_go_negative` now expect the movement recorded
  (150, 200, 220, 700, 720, 730, 740, 1060), and suite 3110 holds the new rule.
- The Deno stock and production tests record a movement below zero without an override.
- A help tip on the stock chapter says so in both languages.

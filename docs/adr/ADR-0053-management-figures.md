# ADR-0053 — The administrator and CFO dashboard: this month against the same days last month

- **Status:** Proposed. One read route; no table, no capability, no write
- **Date:** 2026-12-16
- **Requirements:** IAM-004 · RPT-006 · IAM-006 · INV-019 · PRG-014
- **Related:** ADR-0040 · ADR-0042 · ADR-0050 · ADR-0035 · ADR-0039 ·
  `supabase/migrations/20261216004400_management_figures.sql` (0044) ·
  `supabase/tests/440_management_figures_test.sql` · `apps/console/src/home.ts`

## Context

Gap 44 of the feature comparison (Wave 2 of `docs/program/feature-gap-plan.md`): the warehouse's
administrator home counted the day's work, and the owner asked for the month instead: how the
business is doing so far this month, beside the same days of last month. The home's cards
(ADR-0040) count work waiting where a person works; they do not compare periods. Every total the
dashboard needs is already read by a page of its own.

## Decision

1. **One read, organisation-wide: `erp.management_figures(actor, day)`.** Five figures, each
   this month and the same days last month, in whole halalas, on the basis each page already uses:
   - `sales`: till sales without VAT, as the till sales report totals its branches (0031);
   - `branch_orders_received`: what branches received, at each line's price when ordered, as
     module 12's branch totals count it (0027, R2);
   - `purchases`: stock received from suppliers, by order or cash purchase, at what 0033 costed
     it (the order's price before VAT, or what was paid), net of receipts reversed, each
     reversal at its receipt's cost as losses take theirs back (ADR-0050's 0043 addendum);
   - `losses`: write-offs and count shortfalls at cost, as `erp.stock_losses()` totals them;
   - `stock_value`: what stock was worth at the end of the day, against the end of the same
     day last month, as `erp.stock_value_on()` reads it.
   Sales and orders are before VAT. Stock bought for cash is not: 0033 values a cash purchase at
   what was paid, VAT included where the slip included it (module 15's Q4), so purchases, losses
   and stock value carry that basis for cash-bought stock, as the stock value page does. The
   dashboard says so in its hint rather than claim every figure is before VAT; it strips nothing
   itself, so it never disagrees with the page a figure opens (Codex review of #138). If cash
   purchases are later costed before VAT, the figures follow with no change here.
   Returns to a supplier are not netted from purchases: a return is credit owed, read on its own
   page at the order's price (ADR-0052).
2. **M1. Each figure is its page's, asked with its page's right.** A figure whose right is
   refused is left out, never shown as nought (as the home's cards, ADR-0040 H1). Till sales asks
   `sales.till_sales`; received, `ordering.branch_order_reports`; the three costing figures
   `inventory.costing` and `inventory.items`. No capability of its own.
3. **M2. The day is the caller's.** The console states Riyadh's today; a day no facility has
   reached is refused (`management_day`), never read as today. This month runs from its first
   day to that day; last month's from its first day to the same day of the month, or its last
   day where it is shorter (1 to 31 March beside all of February).
4. **M3. A figure that is not whole says so.** `partial` is true where its page would point to
   something left out: received lines with no price, losses or stock with no cost, till lines
   with no product mapping.
5. **The console** shows the figures on the home, organisation-wide only (working at one
   facility, an organisation total would read as that facility's), below the cards: a table of
   this month, last month and the change in whole percent worked out in BigInt; "None last
   month" where there is nothing to divide by. Each figure opens its page. Asked with the cards,
   on the person's doing, never on a timer (0014).
6. **The edge:** `GET /home/figures?day=YYYY-MM-DD`; the day is stated, a real calendar day,
   never the edge's clock; no facility is passed on.

## Questions for the owner

- **Q1. Are these five figures the ones the administrator and CFO should see?** Built as above.
  Others that could be added later from data already kept: production batches, returns to
  suppliers, cash purchases apart from ordered ones.

## Consequences

- No new right: whoever may open a figure's page sees that figure.
- Each figure is checked against its page's own total in pgTAP 440, so the two cannot drift.
- Payables, the ledger and margins (Waves 5 and 6) will add their own figures here.

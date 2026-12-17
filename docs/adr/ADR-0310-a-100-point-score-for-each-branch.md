# ADR-0310 — A 100-point score for each branch

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E). The owner chose the
  Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17), this one among them. It
  overrides owner answer W3-G ("never one score") of ADR-0080's step 5 addendum.
- **Date:** 2026-12-17
- **Requirements:** RPT-003 · INV-016
- **Related:** ADR-0080 (step 5 addendum) · ADR-0035 ·
  `supabase/migrations/20261219501000_branch_scores.sql` · `supabase/tests/3100_branch_scores_test.sql`

## Context

The Spicy Meal ERP scores each branch out of 100 for a period: every branch starts at 100 and
loses points for waste above 2% of what it received (5 points a percent, at most 30), the share
of its deliveries it reported with differences (times 30), not counting its stock at least once
in every 30 days (20), and orders that were rejected (5 each, at most 20). A branch where nothing
happened is not scored. Our 0077 scorecard set the stock figures side by side and, by owner
answer W3-G, never added them into one score.

## Decision

1. **The score is added on top; the figures stay.** `erp.branch_scores(actor, from, to)` reads
   0077's scorecard for what was written off and the closing counts, and adds what was received
   (0027's received lines, at each line's own price), the standing receipts and those with any
   line short or damaged, and the orders placed in the period that now stand rejected. Each
   point lost is returned apart, then the score. Nothing is kept.
2. **His rule, our records.** Waste is our written-off figure (waste, damage and expiry at the
   transfer price, less reversals) over received, in tenths of a percent. "Counted" is a closing
   count of a business day in the period; the number needed is one per 30 days, rounded up.
3. **Who.** The branch order reports' right, organisation-wide, as 0077 is.
4. **The console** shows the scores above the figures on the reports page's scorecard view,
   ranked highest first with the average, each point lost beside its figure.

## Consequences

- The CLAUDE.md row for the scorecard now says the score sits beside the figures.
- Maintenance jobs at a branch, which his page lists, cost no points there either.

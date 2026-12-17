# ADR-0324 — Repeating payments raised 60 days ahead

- **Status:** Proposed. The owner chose the Spicy Meal ERP's rule (decision card, 2026-12-17:
  "60 days ahead, like his system").
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRG-014
- **Related:** ADR-0065 · ADR-0307 · ADR-0309 ·
  `supabase/migrations/20261219502300_recurring_payments_raised_ahead.sql` ·
  `supabase/tests/550_recurring_payments_test.sql`

## Context

ADR-0065 raised a recurring payment's request on its due day, so rent reached the CFO's approval
queue the day it was owed. The Spicy Meal ERP lists every payment due in the next 60 days as a
payment to make, so it is approved, budgeted and reminded about well before its day.

## Decision

1. `erp.sweep_recurring_payments()` raises each occurrence due within
   `erp.recurring_payment_lead_days()` (60) of today in Riyadh, one request per occurrence, as
   before. Nothing else in the sweep changes.
2. A request raised ahead keeps its occurrence's day as its due day and its day to pay by, so
   budgets (by the day to pay by), the 7-3-1 reminders and the payables calendar read it as before.
3. A change to a recurring payment applies from the first occurrence not yet raised
   (`recurring_payment_occurrence_raised`), now up to 60 days on; a request already raised is
   rejected or cancelled as any other if it should not be paid.
4. The console says so on the recurring payments page, its 60 read from the migration by a test.

## Consequences

- A new monthly rent shows two or three requests at once: the CFO approves each as before, and
  nothing is paid until each is marked paid.
- The calendar shows occurrences within 60 days as requests and later ones as not yet raised.

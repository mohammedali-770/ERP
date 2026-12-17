# ADR-0307 — Payment reminders 7, 3 and 1 days before, and the payables calendar file

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with payment requests.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004
- **Related:** ADR-0055 · ADR-0061 · ADR-0065 · ADR-0305 · ADR-0306 ·
  `supabase/migrations/20261219500700_payment_reminders.sql` ·
  `supabase/tests/3070_payment_reminders_test.sql` · `apps/console/src/payment-reminders.ts`

## Context

The Spicy Meal ERP reminds inside the system 7, 3 and 1 day before a payment falls due, on the
day and when overdue, and offers its due payments as a calendar (.ics) file. Ours had the
payables calendar (0055) and, since 0306, the dashboard and the expense alerts, but nothing told a
person a payment was coming.

## Decision

1. **Worked out when asked, never on a timer.** `erp.payment_reminders()` lists, for whoever
   reads payment requests, organisation-wide, every request waiting or approved and every invoice
   with something still to request whose day is within 7 days or past, at its nearest stage:
   `d7`, `d3`, `d1`, `d0` or `overdue` (`erp.payment_reminder_stage()`). A request's amount is
   what is left after its parts (0305). Riyadh's today is read in the database, and recurring
   payments are swept first, as every payables read does. No background job exists to stop.
2. **Inside the system only.** Nothing is sent by e-mail, SMS or WhatsApp; the payment freeze
   and the absence of any messaging provider stand.
3. **Each reader marks their own.** `erp.mark_payment_reminders_read()` takes 1 to 400
   `{subject_id, stage}` marks and records, in `erp.payment_reminder_log` (written once, found by
   name as every log), only those the reader is shown now; a stage not yet reached is not marked,
   and marking twice does nothing. A payment reaching its next stage reminds again. One person's
   marks are never another's.
4. **Not on the bell.** The bell holds what happened; a reminder is what is coming, and is worked
   out afresh. The reminders page and the dashboard's link carry it.
5. **The calendar file** is written by the console from the payables calendar it already shows:
   one all-day event a line, alarms at 9 in the morning 7, 3 and 1 day before and on the day, the
   same UID for the same line so opening the file again updates rather than duplicates. Nothing
   leaves the browser.

## Consequences

- A person who never opens the console is not reminded; that is the Spicy Meal ERP's behaviour
  too, and the calendar file is the way to carry the dates outside.
- The marks grow by at most five rows a payment per reader, kept for good, like every log.

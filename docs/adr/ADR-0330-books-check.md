# ADR-0330 — The books check before a month is closed

- **Status:** Proposed. Built from the Spicy Meal ERP's "Books Check" (`glreports.js`: `health()`),
  whose rules the owner chose over earlier answers (Q4, 2026-12-17). It lives under `finance.ledger`,
  hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0314 · ADR-0317 · ADR-0320 · ADR-0328 · ADR-0329 ·
  `supabase/migrations/20261219502900_books_check.sql` · `supabase/tests/3280_books_check_test.sql` ·
  `supabase/functions/_shared/books.ts` · `apps/console/src/books-check.ts` · `apps/console/src/screens/BooksCheck.tsx`

## Context

ADR-0317 lets accounts close a month, and the books themselves are always up to date. What a month
close can miss is underneath: a journal not posted, a bank line nobody explained, a delivery whose
invoice was never checked, a branch that never counted. His ERP lists those before the close.

## Decision

1. **`erp.books_check(actor, month)`** is a read on `finance.ledger`, organisation-wide, for a month
   stated by its first day and already begun. It brings the books up to date first and writes
   nothing else. One row per check, in one order: whether the month is closed; journals waiting to
   be posted; petty cash top-ups waiting; bank lines not voided, set aside, booked or wholly matched;
   CLEARING's balance at the month's end; order receipts of the month, not reversed, with no matched
   or approved supplier invoice; branches whose stock moved with no closing count; items held with
   no cost price; the books' stock accounts against the stock value (within one riyal, as his);
   OPENING's balance; and the month's VAT, covered by a standing return or none in it.
2. **Information never blocks.** The month being closed and opening balances are information, as
   his. The VAT check is information until its filing falls due at the end of the next month.
3. **It blocks nothing either.** As in his, the close itself is not refused by an open check; the
   page says what is open and links the page that settles each.
4. His checks that our records do not hold are left out: recurring bills booked at an estimate
   (ours are fixed amounts), and cost centres not tied to a branch (ours sit at a facility or the
   organisation by design, ADR-0066).
5. The console's page opens on last month, reads when the month changes or **Read again** is
   pressed, never on a timer, and links **Month end**.

## Consequences

- A check is a count from the records as they stand, never kept, so it changes as they do.

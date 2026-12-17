# ADR-0317 — Journals written by hand, and the month closed

- **Status:** Proposed. The fifth step of the books (the Spicy Meal merge plan, Phase F3). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0315 · ADR-0316 ·
  `supabase/migrations/20261219501700_journals_and_month_close.sql` ·
  `supabase/tests/3170_journals_and_month_close_test.sql`

## Context

ADR-0314 to ADR-0316 book what the ERP's records say on their own. Accounts still need entries
no record makes: accruals, corrections, opening balances. The Spicy Meal ERP keeps these as
journal vouchers, written by accounts and posted by the CFO, and locks a month once its books are
done. A posted voucher is never edited there; it is reversed.

## Decision

1. **A journal** is written by whoever writes on `finance.ledger` (accounts): a day, what it is
   for (1 to 300 characters) and 2 to 200 lines. Each line is a debit or a credit in whole
   halalas, more than nothing, to an active account, and may name a branch, a supplier and a cost
   centre. The lines balance. It is numbered `JV-<year>-<0001>` in the year of its day.
2. **Posting.** A journal waits until someone else who holds approve on `finance.ledger` (the
   CFO) posts it, or returns it saying why. Its writer may withdraw it while it waits. One written
   by someone who may post is posted at once. Posting books it as one entry of the books, source
   `journal`.
3. **Never changed.** A posted journal is reversed by a new journal with every line turned round,
   posted at once on a day the person reversing it states, saying why (`journal_reversal`). A
   reversal is not itself reversed.
4. **A month is closed** by write on `finance.ledger`, the current month or earlier, and opened
   again by the same right, saying why. Closing books every sweep first, so the month holds what
   its records said when it was closed. A closed month takes no journal, and a journal waiting in
   it cannot be posted.
5. **The books keep booking.** What the books book on their own for a day in a closed month is
   booked on the first open day after it, keeping the day it was for (`booked_for`), his
   "correction on the next open day".
6. **Over the edge**, `/books/journals` and `/books/periods`: a line carries on only its own
   fields, halalas as whole JSON numbers and each uuid stated or `null`; a step is the path; a
   reason is stated, `null` for none. A retry is answered on `gl_journal_decision_pkey` or
   `gl_period_decision_pkey`.
7. **The console** offers Journals and Month end under Finance, on the books' own right,
   organisation-wide. Riyals are read by their digits; a line names an account, a debit or a
   credit, a cost centre and a note. It names no branch or supplier yet.

## Not yet

- His lock also refuses stock and payables records dated in a closed month. Here the lock is the
  books' alone: a record still lands on its own day, and its entry moves to the next open day.
- A journal line naming a branch or a supplier from the console.
- Statements (profit and loss, balance sheet, VAT return) are F4.

## Addendum, 2026-12-17: a month closed while an entry is booked into it (0333)

The month's check on every entry (`erp.gl_entry_in_an_open_month()`) read `erp.gl_period` without
waiting for a close in flight, so a journal posted, or anything the books booked, while
`erp.close_gl_month()` was still open landed in the month that close then shut. Since 0333 the
check takes the period lock shared, which the close holds for good: an entry waits for a close in
flight and then reads it, and a close waits for entries in flight. `db:check` holds it with two
real sessions, a journal posted while its month is closed, refused as `gl_month_closed`; its
control, the lock removed, lets the journal through. A journal line's note is 200 characters, and
the console now names a longer one by its line before sending (the form had allowed 300).

A journal's number, and a customer invoice's, credit note's and receipt's (0326), keep every digit
past the fourth since 0333: `lpad(…, 4, '0')` cut the year's 10,000th to four characters.

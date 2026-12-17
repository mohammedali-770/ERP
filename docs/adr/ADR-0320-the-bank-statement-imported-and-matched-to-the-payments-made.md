# ADR-0320 — The bank statement, imported and matched to the payments made

- **Status:** Proposed. The eighth step of the books (the Spicy Meal merge plan, Phase F5). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0315 · ADR-0317 ·
  `supabase/migrations/20261219501900_bank_statements.sql` ·
  `supabase/tests/3190_bank_statements_test.sql`

## Context

The Spicy Meal ERP imports each bank account's statement from the bank's own file, reads its
columns however the bank names them, leaves out a line it already holds (only the CFO keeps one,
saying why), and lets a person match each line to the payments recorded, set aside what no
payment explains, void a line imported by mistake, and close a month per account. It rewrites
rows in place. CLAUDE.md §6 allows "reconciliation against a bank statement imported as a file";
nothing may talk to a bank.

Our payables (ADR-0315) book every payment marked paid, or part paid, by transfer or cheque to
`CLEARING`, "payments not yet tied to a bank account".

## Decision

1. **A bank account** is an active account of the chart's cash group (ADR-0313), other than
   `CLEARING`: the CFO adds one, "1120 Al Rajhi current", as any other account.
2. **A statement** is imported by whoever writes on `finance.ledger`, as the rows the console read
   from the file: 1 to 3000, each a day, money out or in, an amount in whole halalas, a
   description, and a reference, a beneficiary and the running balance where the file has them.
   The console reads the file by his rules (columns chosen and guessed from the header, the
   decimal mark worked out once for the file, day first unless the file shows month first) and
   names every row it cannot read. `erp.import_bank_statement()` checks every row again and saves
   nothing unless all pass, naming each failing line; a day ahead of today, more than about three
   years back, or in a month the books have closed is refused.
3. **A repeat** — the same account, day, direction, amount and reference (or description where
   there is none), already held and not voided, or twice in the file — is left out and said so.
   Whoever holds approve (the CFO) may keep chosen repeats, saying why, as a second import; the
   line is marked kept. A file with nothing new is refused.
4. **A line of money out is matched by a person**, never by the system, to standing payments
   booked to `CLEARING` (a payment request marked paid, or a part), each payment to one line, a
   line to as many as it covers. The page suggests payments within 60 days, best first: the same
   amount, a near day, the payment's reference or its supplier's name in the line.
   `erp.book_bank()`, run by `erp.book_books()`, books each match once on the line's day:
   `CLEARING` debited, the bank account credited. A match is undone saying why, and mirrored.
5. **Set aside**: money out that no payment explains (a bank fee, a transfer between accounts) is
   set aside saying why, and brought back. Money in is listed. **Void**: the CFO voids a line
   imported by mistake, saying why, only with nothing matched to it; it no longer counts as held.
6. **A month reconciled** is read: the statement's money in and out and its last balance, beside
   the bank account's balance in the books at the month's end, and what is still to match.
7. The import log, the statement ledger and the line decisions are append-only, found by name as
   every log. The books' own month lock (ADR-0317) stands for his per-account closing.

## Consequences

- The edge's `books` function gains `/books/bank` routes; the console's Bank reconciliation page
  replaces its "Soon" entry.
- Fees, interest and transfers between accounts set aside are not booked from here: they are
  booked by a journal (ADR-0317). Money in is not matched to till takings or deposits yet.
- His per-account month closing is replaced by the books' month lock.

## Addendum, 2026-12-17: corrections found in review

- A statement written newest first is sent oldest first, since 0319 records lines in the order
  sent and a day's closing balance is read from the last line recorded on it.
- A file whose every row is already held saves nothing and is refused as
  `bank_import_has_something_new`; the console then offers its repeats to whoever may keep them,
  as after a file that brought something new.

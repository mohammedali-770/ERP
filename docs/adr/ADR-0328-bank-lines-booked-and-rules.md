# ADR-0328 — Bank lines booked to an account, and rules that book them next time

- **Status:** Proposed. Built from the Spicy Meal ERP's "Bank lines to book" (`ledger.js`: `bookLine`,
  `unbookLine`, `saveRule`, `applyRules`), whose rules the owner chose over earlier answers (Q4,
  2026-12-17). It lives under `finance.ledger`, hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0317 · ADR-0320 · `supabase/migrations/20261219502700_bank_lines_booked.sql` ·
  `supabase/tests/3260_bank_lines_booked_test.sql` · `supabase/functions/_shared/books.ts` ·
  `apps/console/src/bank.ts` · `apps/console/src/screens/BankReconciliation.tsx`

## Context

ADR-0320 imported a bank statement and let a person match a line of money out to payments the
books already held on CLEARING. What no payment explained (a bank fee, a transfer between
accounts) could only be set aside, and money in was only listed: neither reached the books, so a
bank account's balance in the books drifted from the statement by every fee. His ERP books such a
line to an account, and keeps rules that book similar lines by themselves next time.

## Decision

1. **A whole line is booked to one active account** by whoever writes on `finance.ledger`: money
   out debits the account and credits the bank account, money in the other way round. Only a line
   not voided, with nothing matched to it, in an open month, and never to its own bank account
   (`bank_booking_account_is_the_bank`). A set-aside line may be booked. A note is optional.
2. **A booked line is matched, set aside and voided by nothing** (`bank_line_is_booked`) until it
   is taken back out of the books, saying why, while its month is open. The books then mirror its
   entry on the day it was taken back (or the next open day, as ADR-0317 moves every entry).
3. **A rule** is letters the description contains (3 to 80, any case, spaces run together), money
   in, out or either, and an account; set whole against the decision read (`bank_rule_stale`) and
   switched off, never deleted. Unlike his, which updated a row in place, each change is a decision.
4. **Rules run when the books are brought up to date** (`erp.book_books()`, which every books read
   and route already calls, now also the bank lines and rules reads), granted to nobody: every waiting
   line (not voided, never matched, never booked, in an open month) that an active rule fits is
   booked by the first rule set, as by whoever last set that rule, naming the rule. A line busy in
   another transaction is left for the next sweep. **A line a person took back out is never booked
   by a rule again**: his would book it again on the next rule save; ours leaves it for a person.
5. **The books** book `bank_booking` and mirror `bank_booking_undone`, once each, by their source.
6. **The reconciliation** counts what is booked, leaves booked lines out of what is still to match
   or set aside, and says how many lines of money in still wait to be booked.

## Consequences

- A customer's money received is already booked by ADR-0327 to the bank account chosen on the
  receipt; its line on the statement must not be booked again. The console offers booking for money
  in, and the person leaves such a line as it is. Matching money in to customer receipts is not in
  his ERP either and is not built.
- Nothing talks to a bank (CLAUDE.md §6).

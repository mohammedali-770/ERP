# ADR-0329 — The VAT return recorded as filed and paid

- **Status:** Proposed. Built from the Spicy Meal ERP's VAT page (`vat.js`: a return's figures,
  "mark filed" and "mark paid"), whose rules the owner chose over earlier answers (Q4, 2026-12-17).
  It lives under `finance.ledger`, hidden as every capability until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0317 · ADR-0318 · ADR-0320 ·
  `supabase/migrations/20261219502800_vat_returns_filed_and_paid.sql` · `supabase/tests/3270_vat_returns_test.sql` ·
  `supabase/functions/_shared/books.ts` · `apps/console/src/vat-returns.ts` · `apps/console/src/screens/VatReturns.tsx`

## Context

ADR-0318 drew the VAT return in the console from the trial balance: output VAT less input VAT for
a month or quarter. Nothing recorded that a return was filed or paid, so VAT_DUE stayed empty and
VAT_OUTPUT and VAT_INPUT grew for ever. His ERP marks a return filed, which moves the period's VAT
into what is due to ZATCA, and then paid, which takes it out of the bank.

## Decision

1. **The figures are read, never typed**: `erp.vat_return_figures()` sums VAT_OUTPUT and VAT_INPUT
   over the period from the books, after they are brought up to date, leaving out the return's own
   entries; `erp.vat_return_entries()` lists the entries behind them.
2. **A return is recorded as filed** by whoever holds approve on `finance.ledger` (the CFO): a whole
   month or a run of three months, stated as its first day and the day after its last, only once
   its last day has passed, on a day from that last day to today, with ZATCA's reference or none,
   and only where no standing return covers any of it (under one lock). The figures are kept on the
   decision as they were that day.
3. **The books** move the kept figures on the day filed: VAT_OUTPUT is debited, VAT_INPUT credited,
   and the difference credited to VAT_DUE. VAT booked into the period afterwards stays on the two
   accounts and is caught by the next return, as his does.
4. **Paid** is recorded once, only where VAT is to be paid, on a day from the day filed to today, in
   an open month, from a bank account (`assert_bank_account`): VAT_DUE is debited and the bank
   credited. A refund due from ZATCA is not paid from here.
5. **A return not yet paid is cancelled** by the same right, saying why; the books mirror the filing
   on the day cancelled, and the period is free again. A paid return is never cancelled.
6. Decisions are written once to `erp.vat_return_decision`, append-only; a retry is answered on
   `vat_return_decision_pkey`.
7. The console's VAT page moves from the statements page to its own page, opened by the same entry:
   the figures for a month or its quarter, their entries, the filing due day (the end of the month
   after the period, as his says), and the returns with what each may still have done.

## Consequences

- Nothing is sent to ZATCA or a bank (CLAUDE.md §6). E-invoicing stays a planned entry, as in his.
- A quarter is any three whole months the person states; the console offers calendar quarters.

## Addendum, 2026-12-17: VAT booked late is carried into the next return (0333)

A return's figures were the VAT lines dated in its period, so anything the books booked into a
period after its return was filed (a supplier invoice recorded late, a journal posted late) was in
no return and stayed on the VAT accounts for good. Since 0333 a line booked after the return
standing over its day was filed is left out of that period's figures and carried into the next
return filed after it was booked, as ZATCA takes a correction in the next return; the entries
behind a return list it at its own day. Which came first is read from the clock: an entry's and a
filing's `recorded_at` now default to `clock_timestamp()`. Filing out of order, or cancelling a
return whose late lines a later return already carried, is not handled and would count them twice;
closing a month before filing its return avoids late lines altogether (pgTAP 3320).

# ADR-0313 — The chart of accounts: his standard chart, kept by accounts

- **Status:** Proposed. Built as the first step of the books (the Spicy Meal merge plan, Phase F).
  The owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17) and
  the books after the new look (Q6).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P01 · CAP-P02
- **Related:** ADR-0130 · ADR-0060 · ADR-0061 ·
  `supabase/migrations/20261219501300_chart_of_accounts.sql` ·
  `supabase/tests/3130_chart_of_accounts_test.sql` · `supabase/functions/_shared/books.ts` ·
  `apps/console/src/chart-of-accounts.ts`

## Context

The Spicy Meal ERP keeps full books: a general ledger whose standard chart is made when the
system starts, entries the system books on its own when stock, payments and sales move, journals,
month close and statements. Ours had none: FIN-001 asks for a native accounting system and
FIN-004 for a configurable chart of accounts. The chart is the first step, because every later
step books to it.

In his system accounts add their own accounts and rename or recode any; an account the automatic
entries use (a "system" account) never changes type and is never switched off.

## Decision

1. **A capability of its own.** `finance.ledger`, registered hidden (CAP-P01, CAP-P02). The CFO
   reads, writes and approves; the administrator reads; the seed gives the accountant read and
   write, as role administration may on a real database.
2. **One log, one projection.** `erp.gl_account_decision` holds every account as it stood after
   each decision (standard, set, switched off, switched on), append-only like every log.
   `erp.gl_account` is the chart as its latest decisions state it, stamped by its decision, never
   deleted.
3. **His standard chart, recorded by nobody.** The migration records his 52 accounts with fixed
   ids and moments, so two builds are the same, each with the system key the automatic entries
   will book to (step 2). Only these have no actor.
4. **What may change.** A code is 3 to 6 digits, not starting with 0, and unique; names are 1 to
   120 characters. An account keeps its type, and a system account keeps its key and group. A
   statement group must fit its type (assets, liabilities, equity, income, cost of sales,
   expenses, each with its own groups). A switched-off account is switched on before it is
   changed. A system account is never switched off. Switching off says why.
5. **Against the stamp read.** A set or switch states the decision it read (`null` for a new
   account); a moved stamp is refused as stale, and a retry with the same decision id is answered
   as one. One advisory lock for the chart keeps two codes from racing.
6. **Organisation-wide.** The books are the company's: nothing here names a facility.

## Consequences

- The edge function `books` serves `GET /books/accounts`, `GET /books/accounts/{id}/history`,
  `POST /books/accounts/{id}` and `POST /books/accounts/{id}/switch`.
- The console's Finance app has a Chart of accounts page (`#chart_of_accounts`): the chart by
  type, a filter, add and edit forms and switch off or on, offered only organisation-wide and
  where the capability is open.
- No entry is booked yet. Step 2 (the books keeping themselves) adds the entries and makes the
  accounts that are needed per warehouse, bank, petty cash box and expense category.

## Addendum, 2026-12-17: a new account's lost answer

When the answer to a new account is lost and someone changes the account before Start over, the
account no longer stands on the lost decision; the console now also takes an account of the id it
was added under as proof that it was added, so it is never added twice.

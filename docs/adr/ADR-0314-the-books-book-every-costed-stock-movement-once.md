# ADR-0314 — The books book every costed stock movement once

- **Status:** Proposed. The second step of the books (the Spicy Meal merge plan, Phase F2a). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · INV-019
- **Related:** ADR-0313 · ADR-0042 · ADR-0029 · ADR-0034 ·
  `supabase/migrations/20261219501400_books_keep_stock.sql` ·
  `supabase/tests/3140_books_keep_stock_test.sql` · `apps/console/src/general-ledger.ts`

## Context

The Spicy Meal ERP writes its own entries from its records. On every read it rebuilds each entry
from the records and rewrites what it stored, and it corrects a closed month in the first open
one. Stock is valued at a standard cost on the day. A supplier delivery puts stock in and owes
the supplier. A branch order sends stock to the branch's food cost. A count difference, a
write-off, a return to a supplier and a factory batch each have their accounts. A new cost price
revalues the shelf.

Ours never rewrites a record. It already values every stock movement once, at a moving average,
in 0033's cost ledger (ADR-0042). That ledger is written once.

## Decision

1. **Booked once, from the cost ledger.** Each costed stock decision at a warehouse or factory
   becomes one entry. So does each cost a person set. The entry is written once into
   `erp.gl_entry_ledger` and `erp.gl_line_ledger`, both append-only. A line is signed
   halalas, debit positive. It names its account and where it applies: the facility, the
   branch and the supplier. Every entry balances at commit (a deferred constraint trigger).
2. **Pulled, never pushed.** `erp.book_stock()` costs what is not yet costed, then books what is
   not yet booked, oldest first. It is tried under a lock, and the books' reads call it, as the
   bell's sweep is called. It is granted to nobody, and no trigger is added to the stock tables.
3. **His accounts.** The accounts are his:

   | Movement | Debit | Credit |
   |---|---|---|
   | Receipt on an order | stock | suppliers (the order's supplier) |
   | Cash purchase | stock | cash at head office |
   | Dispatch | food sent to branches (the branch) | stock |
   | Shortage coming back | stock | food sent to branches |
   | Count or adjustment | stock | count differences (or the reverse) |
   | Opening import | stock | opening balances |
   | Spare part issued to a job | maintenance | stock |
   | Waste, damage or expiry | waste | stock |
   | Return to a supplier | returns awaiting credit (the supplier) | stock |
   | Production | stock in and out | production differences |

   A reversal books to the accounts of what it reverses. Value the costing rules add, such as a
   first price or stock taken past zero, goes between stock and stock revalued.
4. **Stock accounts made when needed.** The first time a warehouse or factory is booked to, its
   stock account (his `INV`) is made. It is a chart decision of the new kind `account_made`,
   recorded by nobody, numbered from 1311 to 1349 and then from 9000.
5. **Reads.** The trial balance (`erp.gl_trial_balance`) and one account's lines
   (`erp.gl_account_lines`) are read on `finance.ledger` for a period of 1 to 366 days.

## Consequences

- The console's Finance app has a General ledger page. It shows a month's trial balance, says
  whether it balances, and opens an account's lines with the balance after each.
- Not yet booked: branch shelves (his month-end counts), payables and payments, petty cash,
  sales and VAT. These are the next steps.
- No month is closed yet. A late movement is booked on its own business day. Month close (F3)
  will move what falls in a closed month to the first open one, as his system does.

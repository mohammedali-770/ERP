# ADR-0315 — The books book payables, payments and petty cash once

- **Status:** Proposed. The third step of the books (the Spicy Meal merge plan, Phase F2b). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · FIN-009
- **Related:** ADR-0314 · ADR-0060 · ADR-0061 · ADR-0062 · ADR-0065 · ADR-0066 · ADR-0068 ·
  ADR-0303 · ADR-0305 · `supabase/migrations/20261219501500_books_keep_payables.sql` ·
  `supabase/tests/3150_books_keep_payables_test.sql`

## Context

ADR-0314 booked stock. A delivery already owes its supplier the goods before VAT. The Spicy Meal
ERP books the rest of payables from its records: the VAT on a supplier's invoice, a recurring
bill as its category's expense, a payment against the bank or cash it came from, and petty cash
spends. It rebuilds those entries on every read. Ours never rewrites a record.

## Decision

1. **Each record booked once, by the same sweep.** `erp.book_payables()` runs after
   `erp.book_stock()`, from the books' reads, under 0314's sweep lock. It is granted to nobody.
   It books each record once, in passes ordered so that whatever a record undoes is booked first.
2. **His accounts.**
   - An invoice on an order: VAT paid on purchases / suppliers (AP), naming its supplier.
   - An invoice on a contractor's bill: maintenance at the bill's facility, plus VAT / AP.
   - A recurring payment's request, once approved: its expense category's account, one line per
     cost centre share (ADR-0303) / recurring bills to pay (AP_BILLS).
   - A payment marked paid, or a part of one: AP or AP_BILLS / head office cash when paid in
     cash, otherwise payments not yet tied to a bank account (CLEARING). Marked paid after
     parts, it books only what the parts of its round left.
   - A petty cash spend: its category's expense at its cost centre / the box's cash. A top-up
     handed over: the box's cash / head office cash or CLEARING.
3. **Undone by a mirror, never by a change.** An invoice rejected or voided, a recurring request
   cancelled, a part voided and a spend voided are each booked as a new entry. That entry mirrors
   what it undoes. A payment taken back mirrors the payment and every part of its round still
   standing, in one entry.
4. **Accounts made when first needed**, recorded by nobody, as 0314's stock accounts are. An
   expense category's account (`EXPCAT:`) is an operating expense numbered 6110-6799 in tens. A
   petty cash box's account (`PETTY:`) is cash numbered 1121-1129, then 1600-1699. When a range
   is full, both continue at 9000-9999.
5. **A cost centre on a line.** `erp.gl_line_ledger` gains `cost_centre_id`. An account's lines
   name it.

## Not yet

- A payment change's adjustment of what an invoice is to pay (0052).
- A contractor's bill that was never invoiced.
- Bank accounts (CLEARING stands in until then).
- Branch shelves, sales and VAT returns.

These are later steps of Phase F.

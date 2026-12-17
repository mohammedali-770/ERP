# ADR-0327 — Customers who buy on credit: invoices, credit notes and money received

- **Status:** Proposed. Built from the Spicy Meal ERP's receivables (`receivables.js`), whose rules
  the owner chose over earlier answers (Q4, 2026-12-17). Hidden, as every capability, until switched on.
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0026 · ADR-0313 · ADR-0315 · ADR-0317 · `supabase/migrations/20261219502600_customers.sql` ·
  `supabase/tests/3250_customers_test.sql` · `supabase/functions/_shared/customers.ts` ·
  `apps/console/src/customers.ts` · `apps/console/src/screens/Customers.tsx`

## Context

His ERP keeps customers who buy on credit (catering, companies): their invoices, credit notes, the
money received, an aging and a statement. The official tax invoice comes from the company's
e-invoicing system; his ERP records it, with its e-invoice number, so the books and what is owed are
right. Ours had a "Soon" entry for customers and nothing behind it. It is the one "Soon" entry of
ours his ERP has built; payroll, leave, attendance, e-invoicing and outside reminders are "not built
yet" in his too.

## Decision

1. **A capability of its own, `finance.customers`, hidden.** Accounts hold read and write (the
   seed's and a real database's role administration), the CFO read and approve (cancels), the
   administrator read. Organisation-wide, as the books are.
2. **A customer is a decision log and its projection.** Name (unique in any case), a Saudi VAT
   number of 15 digits, commercial registration, address, credit days 0 to 365 and a credit limit,
   each stated, `null` for none, and active. **No contact person, phone or email** is kept, as for
   suppliers (ADR-0026); the owner is asked one question on this, and the recommended answer is
   what is built. A change states the decision it read (`customer_stale`).
3. **An invoice is written once**, numbered `CI-YYYY-NNNN` by its day's year under a lock, its lines
   (description, quantity as decimal text, price, VAT rate in basis points) worked out by 0326 as
   `round(q × price)` and `round(amount × rate / 10000)`, never by a client. It is due its customer's
   credit days after its day unless a due day is stated; its income account is an active income
   account, else catering sales (4120). An e-invoice number is recorded once. Nothing is sent to
   ZATCA.
4. **A credit note** (`CN-…`) lowers what one invoice is owed, saying why, dated not before it, for
   no more than is still owed.
5. **Money received** (`RV-…`) goes into an active account of the cash group, on a day not ahead of
   today; it is set against the invoices accounts name, within what each is owed and the sum, and
   the rest against the oldest open invoices first, then and whenever a later invoice is recorded.
6. **Nothing is deleted or changed.** The CFO cancels, saying why: an invoice or credit note only
   while no money is set against it and no credit note stands on it (`customer_invoice_cannot_cancel`;
   correct it with a credit note), and money received, after which what it paid is owed again.
7. **The books** book each invoice (customers 1210 owed the total, the income account and VAT out
   credited), a credit note as its mirror, money received (the cash account, customers), and mirror
   whatever is cancelled once booked. `erp.book_customers()` joins `erp.book_books()`, is granted to
   nobody and runs on every read of the books. A closed month moves an entry to the next open day
   (ADR-0317); a write dated in a closed month is refused as `gl_month_closed`.
8. **What is owed is worked out when read**, never kept: an invoice's total less its standing credit
   notes and the money from standing receipts set against it. The aging (his buckets: not yet due,
   1–30, 31–60, 61–90, over 90 days late, on a chosen day) and the statement (opening balance, each
   standing move, running balance, printable) are worked out in the console from the lists, in BigInt.

## Consequences

- His credit limit is shown beside what a customer owes and stops nothing, as in his ERP.
- A customer's contact person, phone and email are not in the ERP unless the owner chooses otherwise.

## Addendum, 2026-12-17: a cancellation and a credit note take the customer's lock (0333)

Money received is set against a customer's invoices under the customer's row lock. A
cancellation and a credit note locked only the invoice, so a receipt in flight read an invoice
being cancelled as issued and set money against it, or set more than a credit note in flight left
owed. Since 0333 both take the customer's lock first, as money received does, and so does a
receipt's cancellation, which sets other money received again. `db:check` holds the cancellation
with two real sessions; its control, the lock removed, left money standing against a cancelled
invoice.

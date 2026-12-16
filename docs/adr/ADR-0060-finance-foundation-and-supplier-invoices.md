# ADR-0060 — Finance: one foundation for payables, and supplier invoices checked three ways

- **Status:** Proposed. The foundation (§1) follows `CLAUDE.md` §6 as the owner narrowed it on
  2026-12-16 (`docs/program/feature-gap-plan.md`, decision 1). The questions at the end are
  the owner's to answer before any finance capability is switched on
- **Date:** 2026-12-16
- **Requirements:** FIN-009 · PRC-001 · PRC-004 · PRC-007 · SEC-004 · IAM-006 · IAM-008 ·
  CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0026 · ADR-0032 · ADR-0041 · ADR-0042 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216005000_supplier_invoices.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5)

## Context

Wave 5 of the feature-gap plan builds payables: supplier invoices on receipts, payment
requests and their approval, duplicate warnings, adjustments and change requests, the
supplier statement check, recurring and due payments, documents and cost centres, budgets,
petty cash and the payments dashboard (gaps 46 to 48, 58, 59, 62, 64, 67, 68, 73). The
consolidation plan calls these module 21. Wave 6 (the books) follows it and posts what Wave 5
records.

The plan's evaluation found that these are one connected system, not ten features, and asked
for one ADR that fixes the shape of finance before any finance code (its "One system, not many
features" finding). This is that ADR. It also records the first step built under it: supplier
invoices, checked against the purchase order and the receipts.

The warehouse kept supplier invoices (`20261004090000_supplier_invoices.sql`, `docs/SYSTEM.md`
§8.14): against either of its two families of purchase order, lines matched to order lines,
a price within a percentage of the order's, a total within an amount of lines plus VAT, and
differences waiting for the general manager. Its money was `numeric(…, 2)` with an implicit
currency; its lines cascaded from the invoice; its invoice number was unique only after
`lower(trim())`; an invoice was voided, decided and paid by rewriting its row; and a payment
was recorded on the invoice itself, with nothing between recording a payment and approving it.

## Decision

### 1. The foundation every finance module follows

| | Rule | Why |
|---|---|---|
| F1 | **Money is whole halalas in `bigint`, with its currency stated (`SAR`).** A rate is basis points. A product is rounded half away from zero to the halala, as PostgreSQL's `round()` does and as purchase orders already round (ADR-0032). An amount crosses the edge as a JSON integer, never text, as every module's does | The warehouse's `numeric(…, 2)` let a rate or a sum carry fractions of a halala into a total |
| F2 | **Every finance record is a decision.** An append-only log; a projection stamped with the decision that produced it (I-8); records such as lines written once and refused every change, the owner's included. Nothing is deleted: an invoice is voided, a payment request withdrawn, by a further decision with a reason | Who billed, accepted, requested or paid what, and why, is the audit trail; Wave 6's books post from it |
| F3 | **Nothing moves money or talks to anything that does** (`CLAUDE.md` §6). No payment provider, no bank connection, no refund. A payment is marked paid by hand, with its method and reference, after it was made outside the system. A bank statement is a file imported in Wave 6 | The freeze, as narrowed on 2026-12-16 |
| F4 | **Finance is organisation-wide.** Every finance route and read is asked at the organisation (a `NULL` facility), and so are the reads of purchase orders, suppliers and items it shows. Only a person whose role is assigned organisation-wide passes | Payables are the company's, not a warehouse's; a facility-scoped manager receives goods but does not see what they cost to pay for |
| F5 | **Whoever records a thing does not approve it** (PRC-004, SEC-004). Checked by person, not by role, so an administrator holding every right still needs a second person | The warehouse let one administrator record, approve and pay |
| F6 | **Every finance capability ships hidden**, and none is switched on for real data before Q-20 is settled (`CLAUDE.md` §6) | The narrowed freeze |

### 2. The order of Wave 5

Each step is a migration, its pgTAP suite and db-check's rules first, then its edge function,
then its screens, then a staff testing pack, as every module's.

1. This ADR, and supplier invoices with the three-way check (gaps 58, 67) — §3.
2. Payment requests with VAT, a due date and a signature print; approval by the CFO, an
   optional second approval above an amount, and marking paid by hand (gap 68). A request is
   against one or more invoices still standing, never for more than they leave unpaid.
3. Duplicate-payment warnings, adjustments and change requests that only the CFO approves
   (gap 64); the supplier statement check, a statement typed or imported as a file and
   compared with the invoices and payments recorded (gap 59).
4. Recurring and due payments, the payables calendar, documents, cost centres and expense
   categories (gaps 47, 73). A payment request for something that is not a supplier invoice —
   rent, a utility — names a category and a cost centre.
5. Budgets per month, category and cost centre (gap 46); petty cash boxes, each a running
   balance of decisions (gap 62); the payments dashboard, its reports, a calendar file and bell
   reminders (gap 48).

### 3. Supplier invoices (step 1, migration 0050)

**One invoice is against one purchase order** that has received goods: approved, or closed
short. Its lines name the order's lines, each at most once, with a quantity of the order
line's pack as decimal text and the supplier's price per pack in halalas. That price is the
delivery's, which may not be the order's (gap 58). The header states the supplier's invoice
number, the invoice date (never after today at the receiving facility), the due date (by
default the supplier's payment terms after the invoice date, never before it), and the VAT and
total as printed. The order's VAT rate is copied.

**The three-way check** (PRC-007) is made when the invoice is recorded, under the order's row
lock, and kept with it, line by line:

| Difference | When |
|---|---|
| quantity | a line bills more than its order line has received (receipts not reversed), less what invoices still standing — matched, pending or approved — already bill of it |
| price | a line's price is not the order's price for that pack |
| VAT | the VAT printed is not the lines' subtotal at the order's rate, rounded |
| total | the total printed is not the subtotal plus the VAT printed |

There is no tolerance yet: any difference is one (question 3). An invoice with none is
**matched**, payable as it stands. One with any is **pending**, recorded with the recorder's
reason, until someone holding `approve` who did not record it **approves** or **rejects** it.
Any standing invoice is **voided**, with a reason, when it was recorded by mistake; it is then
recorded again. A rejected or voided invoice bills nothing.

**A repeated invoice number is stopped** (gap 58). A number is compared after lower-casing,
turning Arabic-Indic digits into ASCII ones and dropping everything that is not a letter or a
digit: `INV-001`, `inv 001` and `INV-٠٠١` are one number. One standing invoice per supplier per
number, held by a partial unique index and by the route under a lock on the supplier and the
number. A rejected or voided invoice frees its number.

Tables: `erp.supplier_invoice_decision` (the log: recorded with the invoice whole, approved,
rejected, voided), `erp.supplier_invoice` (the projection) and `erp.supplier_invoice_line`
(written once with the record). Routes: `erp.record_supplier_invoice()` and
`erp.decide_supplier_invoice()`. Reads: `erp.purchase_orders_to_invoice()`,
`erp.purchase_order_for_invoice()`, `erp.supplier_invoices()` and `erp.get_supplier_invoice()`.

### 4. Two at once

Two invoices recorded at once against one order line each see the other: the route takes the
order's row lock before it reads what is left to bill, so the second waits and records a
quantity difference. Two recorded at once under one number are one after the other: the second
waits on the supplier-and-number lock and is refused by name. A retry of either route is
answered on `supplier_invoice_decision_pkey`, as every module's. db-check proves all three
with two real sessions.

### 5. Who

A new capability, `finance.supplier_invoices`, registered hidden, with `read`, `write` (record
and void) and `approve` (approve and reject). The migration grants the administrator all
three, as every module's; F5 still stops an administrator approving their own invoice, so a
real database needs a second person. The test data gives the accountant read and write, and
the general manager read and approve, as the warehouse did. Every route also asks read on
purchase orders, suppliers and items at the organisation.

## Consequences

- **Costing still values a receipt at the order's price** (ADR-0042). An invoice at another
  price does not revalue the stock it bills (question 4).
- **A receipt reversed after it was invoiced** leaves the invoice as it was checked. The
  invoice keeps what was available when it was recorded, and a later reversal does not undo
  it (question 5).
- **No scanned invoice is attached yet.** Documents come with step 4 (gap 47), in private
  storage.
- **Nothing rings the bell yet.** An invoice waiting for approval is listed; reminders come
  with step 5 (gap 48).
- **Nothing is paid.** Paid status comes from payment requests (step 2). The payment step will
  refuse to void an invoice that a payment request stands on.

## Questions before switch-on

1. **Who approves invoice differences and payments: who is the CFO?** Asked on 2026-12-16 as
   a decision card: a new CFO role (recommended), the general manager, or the administrator.
   **Answered 2026-12-16: a new CFO role**, made by 0051 and approving payment requests
   (ADR-0061). Invoice differences are still approved as built here until the owner moves
   them to the CFO.
2. **Who records invoices?** Built for the test data: the accountant, organisation-wide.
3. **Is there a tolerance?** Built: none, so any difference waits for approval. The warehouse
   allowed 2% on price and 1.00 riyal on the total.
4. **Does an invoice at another price revalue the stock it bills?** Built: no, costing keeps
   the order's price.
5. **May a receipt be reversed once it is invoiced?** Built: yes, as before; the invoice
   keeps its check.
6. **Above what amount does a payment need a second approval?** **Answered 2026-12-16: none.**
   The CFO alone approves every payment request, at any amount (ADR-0061).

## Verification

- pgTAP `500_supplier_invoices_test.sql`: the number's key, recording and every difference,
  repeated numbers, refusals, deciding and self-approval, who may, the reads, and the guards.
- db-check: `supplier-invoice-guard-triggers-exist`, `supplier-invoices-match-their-decisions`
  (asked of the seed and again after the probes), the log under
  `every-decision-log-is-append-only`, the two routes' overlapping retries, and the two
  two-session races of §4.

## Addendum, 2026-12-16: step 2, the supplier-invoices edge function

A new edge function, `supplier-invoices`, puts 0050's routes behind a signed-in
session (ADR-0025):

| Route | 0050 |
|---|---|
| `GET /supplier-invoices?state=&supplier_id=&before=&limit=` | `erp.supplier_invoices()`, newest first, `next_before` a `seq` as text |
| `GET /supplier-invoices/orders?supplier_id=` | `erp.purchase_orders_to_invoice()` |
| `GET /supplier-invoices/orders/{purchase_order_id}` | `erp.purchase_order_for_invoice()` |
| `GET /supplier-invoices/{id}` | `erp.get_supplier_invoice()`, with its lines and history |
| `POST /supplier-invoices` | `erp.record_supplier_invoice()` |
| `POST /supplier-invoices/{id}/approve`, `/reject`, `/void` | `erp.decide_supplier_invoice()` |

- **No facility crosses.** Finance is organisation-wide (F4), so no route reads a
  `facility_id` from the body or the query; one sent is ignored, never passed on.
- **Money is whole halalas in JSON integers** (F1): `vat_minor`, `total_minor` and each line's
  `price_minor` are refused as text, a fraction or past a safe integer, naming the field.
  A quantity is decimal text, as every stock quantity is.
- **A line carries on only `line_no`, `quantity` and `price_minor`.** What the order says, the
  price compared against and what is still to bill are 0050's, read under the order's lock.
- **The due day is stated.** `due_date: null` asks for the supplier's terms; a missing one is a
  400, never read as the terms.
- **The decision is the path**: approve, reject and void are three paths, so no body names a
  kind. Nothing here pays: there is no route that moves money (F3).
- A retry is answered on `supplier_invoice_decision_pkey` as `already_recorded`; a repeated
  number on `supplier_invoice_number_once` as a conflict.

Verified by the Node router tests (`_shared/test/supplier-invoices.test.ts`) and the Deno test
end to end as `erp_edge` (`_deno/test/supplier-invoices.test.ts`): a cashier reads and records
nothing; the accountant bills a received order (matched), retries, repeats a number in another
spelling (refused), bills two more cartons (pending), may not approve; the administrator
approves; the list and the invoice read in halalas; the first invoice is voided once; the
transaction is rolled back and the rollback checked.

## Addendum, 2026-12-16: step 3, the console's supplier invoice screens

Under Finance, **Supplier invoices** (`#supplier_invoices`): the list, newest first and
filtered by state; **Record an invoice**, which offers the orders with something left to bill,
then each open line with what it received, what standing invoices already bill and the order's
price; and one invoice, with what each line was checked against and every decision.

- **Organisation-wide only.** The entry needs read on supplier invoices, purchase orders,
  suppliers and items, as 0050's reads ask; working at a facility, the page says to choose the
  organisation, as till sales' does. No request names a facility.
- **Money is never a float.** A price, the VAT and the total are typed in riyals and read into
  whole halalas by their digits; the subtotal, the VAT expected and the total expected are
  worked out in BigInt as 0050 will, half up. The page says before sending whether the invoice
  matches or will wait for approval; 0050 decides, under the order's lock.
- **A due day left empty is sent as `null`**, the supplier's terms, which the field's hint names.
- **Approve and reject are offered only on a pending invoice someone else recorded**, to one who
  holds approve (F5); void on any standing invoice to one who holds write. The decision is the
  path; a lost one is known by its own id in the invoice's history, a lost invoice by its own id.
- Every 0050 refusal a person can meet is worded in both languages.

Verified by `apps/console/test/supplier-invoices.test.ts` and `write.test.ts`.

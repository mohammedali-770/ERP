# ADR-0116 — A supplier invoice that stands on a contractor's bill

- **Status:** Proposed
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004 · PRC-007 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0062 · ADR-0063 · ADR-0115 ·
  `supabase/migrations/20261216010800_supplier_invoice_on_a_bill.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 65)

## Context

The owner answered Q7 on 2026-12-17. The maintenance supervisor records an outside contractor's
bill on the job (ADR-0115). The accountant raises a payment request from it, and the CFO approves
it as today.

That request could not be raised. A payment request (0051) names a supplier invoice, and a supplier
invoice (0050) had to bill a purchase order. Nobody raises a purchase order for a repair.

The payables module chose on 2026-12-17 that a supplier invoice may stand on a maintenance bill
**instead of** an order. It asked for the widening to be built in this wave's range and reviewed by
the payables thread. Once an invoice exists, payment requests (0051), adjustments (0052) and the
repeat check (0053) apply unchanged.

## Decision

### 1. An invoice stands on exactly one of an order or a bill

`erp.supplier_invoice_decision` and `erp.supplier_invoice` gain `maintenance_contractor_bill_id`
and `bill_differs`. The projection's `purchase_order_id` may now be null.

- **The log:** `supplier_invoice_decision_shape` is replaced so that a recorded invoice names
  exactly one of an order or a bill. Its `bill_differs` is set exactly when it names a bill.
- **The projection:** `supplier_invoice_stands_on_one` makes the same rule.
- **The bill's key:** a composite foreign key ties it to the bill's own supplier and facility, so an
  invoice can't name another contractor's bill.
- **The guard:** 0050's guard is replaced whole, with both new columns among what never changes.

Every invoice recorded before 0108 stands on an order and is unchanged. 0050's files are not
edited. The tables are widened by `ALTER`, and the guard and the two reads are replaced in 0108.

### 2. No lines; the bill decides the supplier, the number and the day

`erp.record_supplier_invoice_for_bill()` takes the bill only. The invoice takes four things from
it:

- the supplier: the bill's contractor
- the number: the bill's number
- the date: the day billed
- the facility: the job's

The accountant states the VAT rate, the VAT and the total as the paper prints them. The due date
is the contractor's payment terms after the day billed unless stated, as 0050 does. The invoice
has no lines, and its subtotal is the total less the VAT.

### 3. Its check: the VAT at the rate stated, and the total against the bill

- **VAT check:** the VAT printed is checked against `round(subtotal × rate / 10000)`, as 0050
  checks an order's.
- **Total check:** the total printed is checked against the amount the supervisor recorded on the
  bill.

The supervisor and the accountant each type the bill from the same paper, so this is a real
second check. Where neither differs, the invoice is matched. Otherwise it is pending, and someone
holding approve who did not record it approves or rejects it, as 0050 decides (F5).

### 4. One standing invoice to a bill, under the bill's lock

- **One standing invoice:** a bill takes one invoice that is not rejected or voided. The partial
  unique index `supplier_invoice_bill_once` backs the route's refusal.
- **0050's number rule still applies:** one standing invoice per supplier per number. An order's
  invoice from the same contractor under the same number is refused, as it always was.
- **Voiding:** `erp.void_maintenance_bill()` (0107) is replaced whole. It now refuses a bill that
  an invoice stands on (`maintenance_bill_is_invoiced`), and finance voids the invoice first. A
  voided bill is not invoiced (`supplier_invoice_bill_is_voided`).
- **The shared lock:** both routes take the bill's own advisory lock, the one 0107's routes take
  for a retry. A voiding that races an invoice therefore waits for it and is refused.

### 5. Finance reads the bills, organisation-wide

Finance is organisation-wide (ADR-0060 F4).

- `erp.maintenance_bills_to_invoice()` lists the bills that are not voided and have no invoice
  standing on them, with their job, facility, contractor and amount. It asks the same rights as
  recording a supplier invoice.
- `erp.maintenance_bill_copy()` also opens a bill's copy to a reader of supplier invoices, at the
  organisation. The accountant reads no maintenance job, and needs to see the paper.
- `erp.supplier_invoices()` and `erp.get_supplier_invoice()` are dropped and recreated with the same
  columns, plus the bill, its job and its amount at the end. They read the order with a left join,
  so an invoice on a bill is listed. A recreated function loses its grants, so 0108 grants both
  again.

## Consequences

- The accountant raises a payment request on a bill's invoice through the payment request pages,
  unchanged. The CFO approves it alone, and nothing is sent to a bank (CLAUDE.md §6).
- Gap 36's costs report can say, of each contractor bill, whether an invoice stands on it and what
  was paid.
- The supplier-invoices edge and console read `purchase_order_id` and `purchase_order_number` as
  nullable. An invoice on a bill shows its job instead, and no lines.

## Verification

- pgTAP `supabase/tests/1080_supplier_invoice_on_a_bill_test.sql`: 30 cases, fixtures `…0ea9NN`.
  0050 to 0053's suites (500, 510, 520, 530) still pass unchanged.
- db:check:
  - `supplier-invoices-match-their-decisions` gains a bill branch. An invoice on a bill must be
    that bill as billed, with no lines, its `bill_differs` matching its total, alone on its bill,
    and its bill not voided under it.
  - A retry probe of `record_supplier_invoice_for_bill`.
  - A two-session race: a bill voided while an invoice is recorded on it waits and is refused.
    Removing the voiding's lock fails both the race and the assertion.
- Edge routes:
  - `GET /supplier-invoices/bills` and `POST /supplier-invoices/bills/{bill_id}`.
  - The bill is named only in the path. `vat_rate_bp` is a JSON integer from 0 to 10000, the VAT
    and the total are whole halalas, and `due_date` is stated (null for the terms).
  - A retry is 409 on `supplier_invoice_decision_pkey`.
  - Tested by Node tests (`supplier-invoices.test.ts`) and the Deno maintenance test.
- Console:
  - Finance > Supplier invoices > "Contractor bills to invoice", in
    `apps/console/src/screens/InvoiceOnBill.tsx`.
  - Tested by `apps/console/test/invoice-on-bill.test.ts` and `write.test.ts`.

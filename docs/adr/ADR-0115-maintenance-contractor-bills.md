# ADR-0115 — Contractor bills: an outside contractor's bill, recorded on the maintenance job

- **Status:** Proposed
- **Date:** 2026-12-17
- **Requirements:** AST-004 · AST-005 · FIN-009 · IAM-003 · IAM-006 · CAP-P02 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0110 · ADR-0112 · ADR-0114 ·
  `supabase/migrations/20261216010700_maintenance_contractor_bills.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 65)

## Context

Outside contractors repair what staff technicians cannot. The warehouse system kept their bills on
paper, so a job could not say what it cost and the accountant re-typed each bill. The owner
answered two questions:

- **Q2 (2026-12-17):** contractors do not sign in. The maintenance supervisor records their work,
  and their bill becomes a payment request (gap 65).
- **Q7 (2026-12-17):** the supervisor records the bill **on the job**: the contractor, the bill's
  number, its amount and a copy. The accountant raises a payment request from it, and the CFO
  approves it as today.

## Decision

### 1. A bill is the job's, written once

`erp.maintenance_contractor_bill` holds the contractor (an existing supplier), the number as the
contractor wrote it, the day billed, the amount in whole halalas with VAT, what was done, and at
most one copy. The copy is a JPEG, PNG or WebP photo or a PDF of up to 2 MiB, checked by its bytes
as ADR-0112's scanned copies are, and kept with its SHA-256. A guard refuses update, delete and
truncate, binding the owner too.

### 2. Recorded by the supervisor, on a job not cancelled

`erp.record_maintenance_bill()` asks for approve on `maintenance.jobs` at the job's facility. A
technician, a cashier and the accountant are refused. A closed job takes a bill, since bills often
arrive after the work is closed. A cancelled job takes none. The contractor must be an active
supplier. `erp.maintenance_contractors()` lists the active suppliers through maintenance's own
right, so the supervisor needs no supplier right.

### 3. One standing bill to a contractor's number

The number is read as 0050 reads a supplier invoice's (`erp.supplier_invoice_number_key()`: case,
Arabic-Indic digits and punctuation ignored). The same number again for the same contractor is
refused with `maintenance_bill_number_once` while the first stands. The check runs under that
number's advisory lock, since a voided bill frees its number and no unique key can say that.

### 4. Voided, never changed

A bill entered wrongly is voided by the supervisor, saying why (`erp.void_maintenance_bill()`,
written once to `erp.maintenance_contractor_bill_void`). A second void of the same bill is
answered as a retry.

### 5. Read with the job

`erp.maintenance_job_bills()` and `erp.maintenance_bill_copy()` serve whoever reads the job, asked
as `erp.get_maintenance_job()` asks: a reader there, through `erp.assert_permitted()` so that a
hidden capability shows nothing, or the job's own technician.

### 6. Paying it is the payables module's flow, widened apart

A payment request (0051) names a supplier invoice, and a supplier invoice (0050) bills one
purchase order. The payables thread chose (2026-12-17) that a supplier invoice may stand on a
maintenance bill instead of an order. Payment requests, adjustments (0052), the repeat check
(0053) and later checks then apply unchanged. That widening is a separate migration in this wave's
range, reviewed by the payables thread. This one leaves payment requests untouched.

**Addendum (0108, 2026-12-17):** built as ADR-0116. A bill that a supplier invoice stands on is
no longer voided: finance voids the invoice first (`maintenance_bill_is_invoiced`).

## Consequences

- Gap 36's costs report can total a job's contractor bills, voided ones left out.
- A bill does not yet say whether it has been paid. The supplier invoice that stands on it will.

## Verification

- pgTAP `supabase/tests/1070_maintenance_contractor_bills_test.sql` (25 cases, fixtures `…0ea8NN`).
- db:check checks:
  - `maintenance-bill-guard-triggers-exist`
  - `maintenance-bills-hold-together`, asked again after the probes
  - retry probes of `record_maintenance_bill` and `void_maintenance_bill`, on the probe job `…da005`
- Edge routes:
  - `GET /maintenance/contractors`, `GET /maintenance/jobs/{id}/bills` and `GET /maintenance/bills/{id}/copy`
  - `POST /maintenance/jobs/{id}/bills` and `POST /maintenance/bills/{id}/void`
  - `amount_minor` is a JSON integer of whole halalas. `copy_type` and `copy_base64` are both stated, or both null.
  - A retry is 409 on `maintenance_contractor_bill_pkey` or `maintenance_contractor_bill_void_pkey`.
  - Tested by Node tests and the Deno maintenance test.
- Console: the job page's "Contractor bills" section (`apps/console/src/screens/Maintenance.tsx`),
  tested by `apps/console/test/maintenance.test.ts` and `write.test.ts`.

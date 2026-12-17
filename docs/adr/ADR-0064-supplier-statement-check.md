# ADR-0064 — Supplier statement check: a statement typed in, checked line by line against the ERP

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). How a statement is
  entered is the owner's (2026-12-17, on a card)
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-007 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0062 · invariants I-6, I-7 ·
  `supabase/migrations/20261216005400_supplier_statements.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 5)

## Context

Wave 5's step 5, gap 59. The old warehouse system had a "supplier statement check": the
accountant set what the supplier says it is owed beside what the books say, and looked for
the differences. A supplier's statement lists invoices by number, with their amounts and
usually their days, and a closing balance.

The owner was asked how a statement reaches the ERP and chose, on 2026-12-17: **the
accountant types or pastes its invoice lines** (number and amount, the day where printed).
No file import, no scanned copy and no parsing of a PDF.

## Decision

### 1. A statement is a fact received, recorded once

`erp.supplier_statement_decision` is the statement: the supplier, the day printed, the period
it covers, the closing balance where printed (`null` where not, negative for a credit), who
typed it in and where it came from. Its lines, `erp.supplier_statement_line`, are written once
with it, 1 to 500, each a number as printed, an amount in whole halalas (F1) and a day or
`null`. Neither is ever changed or deleted, binding the owner too; a statement typed wrongly is
recorded again. One number appears once per statement, compared as 0050 compares invoice
numbers (`erp.supplier_invoice_number_key()`).

`erp.record_supplier_statement()` reads every line before writing anything and names the first
that fails by its place (the refusal's detail is its line number), so a statement is recorded
whole or not at all.

### 2. The check is a read, never kept

`erp.get_supplier_statement()` checks the statement against the ERP **as it stands when read**,
so a statement opened again after an invoice is recorded or paid shows the difference gone.
Line by line, by number within the supplier:

| result | meaning |
|---|---|
| `agrees` | an invoice of that number stands here (matched, pending or approved) at the same total |
| `amount_differs` | one stands here at another total |
| `not_recorded` | none was recorded here |
| `rejected_here` | one was recorded but rejected or voided here, and the supplier still bills it |
| `not_on_statement` | an invoice standing here, dated within the period, that the statement leaves out |

Beside the closing balance it answers the **balance here at the period's end**: what the
supplier's standing invoices dated by then are to pay (0052's amount to pay, after approved
adjustments), less what was marked paid by then (`erp.supplier_invoice_paid()`, by the paid
decision's own day). Each line answers what its invoice is to pay and what has been paid.

### 3. Who

Typing a statement in needs write on supplier invoices; reading one needs read on supplier
invoices and on payment requests, since the check shows payments. No new capability: the
statement lives under both (F6, still hidden). The CFO, who reads both and writes neither,
reads statements and types none.

### 4. Nothing is decided by it

A statement changes no invoice and pays nothing (F3). A difference is for the accountant to
act on through the routes that already exist: record the missing invoice, ask for an
adjustment (ADR-0062), or ask the supplier.

## Consequences

- `db:check` holds the line table's guards (`supplier-statement-guard-triggers-exist`) and
  that each statement has the lines it counts (`supplier-statements-hold-together`, asked again
  after the probes); the log is covered by `every-decision-log-is-append-only`, and the retry
  probe records one statement.
- pgTAP `540_supplier_statements_test.sql`.

### Edge addendum

`GET /payment-requests/statements` (`?supplier=`, `before`, `limit`),
`GET /payment-requests/statements/{id}` and `POST /payment-requests/statements` on the
payment-requests function, which the maintenance thread's widening of supplier invoices does
not touch. A line carries on only `number` (text), `amount_minor` (a whole JSON number, more
than nothing) and `invoice_date` (calendar text, `null` or absent for none); the closing
balance is stated, a whole JSON number or `null`. The body may be 128 KiB, for 500 lines. A
retry is 409 on `supplier_statement_decision_pkey`.

### Console addendum

Payment requests > Supplier statements. The accountant chooses the supplier, the day printed
and the period, the closing balance where printed, and types or pastes the lines into one box:
cells split by a tab (a spreadsheet's copy), a semicolon or spaces, the amount last, a day
written 2026-11-04 or 04/11/2026 (day first). Every line that cannot be read is named before
anything is sent; a thousands comma is read away and a decimal comma is never guessed at. The
check page lists the differences first, then what agrees, with the two balances and their
difference.

# ADR-0117 — What maintenance cost, job by job

- **Status:** Proposed
- **Date:** 2026-12-17
- **Requirements:** AST-004 · AST-007 · RPT-001 · IAM-006 · CAP-P02 · PRG-014
- **Related:** ADR-0042 · ADR-0110 · ADR-0113 · ADR-0114 · ADR-0115 · ADR-0116 ·
  `supabase/migrations/20261216010900_maintenance_costs.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 36)

## Context

The warehouse system could not say what a repair cost. Parts came off a paper list, and
contractors' bills sat in a folder.

Wave 8 now records both against the job:

- the spare parts the storekeeper issued, as stock adjustments out through 0020's seam
  (0106, ADR-0114);
- the outside contractors' bills the supervisor recorded (0107, ADR-0115).

Gap 36 asks for a report that adds them up by job, by vehicle or equipment, and by facility.

## Decision

`erp.maintenance_costs(actor, facility, from, to)` is one read. It returns a line for each job
with any cost in the period.

### K1. Parts count at their stock cost

A part counts at the value the stock cost ledger (0033) gave its issue. A reversal of an issue
takes that value back. Each counts on its own business day, so a part issued in one month and
taken back in the next shows a negative figure in the second month, said as it is.

The read calls `erp.cost_stock()` first, as every costing read does. A part with no cost counts
at nothing, and its line says so (`parts_unpriced`). Stock that left for any other reason, such
as waste, is never a maintenance cost.

### K2. Bills count as billed, with VAT

A contractor's bill counts at its amount as billed, VAT included, on the day it was billed. A
voided bill counts for nothing.

The owner answered Q8 on 2026-12-17 (decision card): bills count as billed, with VAT, as
built. Before VAT once invoiced, and both side by side, were not chosen.

### K3. A line is a job

Each line carries the job's facility and, where the job is about one (0104), its vehicle or
equipment. The console adds lines up by facility and by asset in BigInt. A job about no asset
goes under "not about one", so the asset view still adds up to the whole.

### K4. Who reads it, for how long

The read asks for both rights where it is asked: read on `maintenance.jobs` and read on
`inventory.costing`. It can be asked at one facility or organisation-wide.

With the seed's roles, that is the general manager and the administrator. The supervisor reads
jobs but no stock costs, and the accountant reads costs but no jobs.

A period is 1 to 366 days, stated as two calendar days and never defaulted. A longer period is
refused by name (`maintenance_costs_period`). The console asks for Riyadh's month.

## Edge and console

- **Edge:** `GET /maintenance/costs?from=&to=[&facility_id=]`. Each day is checked as the
  branch-order reports check theirs, and a day off the calendar is a 400 naming it. Amounts
  answer as whole halalas in JSON integers, and the job number as text.
- **Console:** the page `#maintenance/costs` is linked from the jobs list only for someone who
  holds both rights. It shows jobs, facilities or assets for a month. It asks only when the
  person opens it or changes the month, never on a timer.

## Consequences

- No new table and no new log. The report is read from records that already hold together
  (`maintenance-job-parts-match-their-stock`, `stock-values-match-their-cost-ledger`,
  `maintenance-bills-hold-together`), so db:check gains no assertion.
- Labour is not costed. Technicians' time is not recorded in Wave 8.

## Open questions

- Q8 answered 2026-12-17: contractor bills count as billed, with VAT (K2, as built).
- Q9 answered 2026-12-17: management only, as built (both maintenance jobs read and stock costs read); the supervisor and the accountant do not read it.

# ADR-0114 — Spare parts: ordinary stock handed over for a maintenance job

- **Status:** Proposed
- **Date:** 2026-12-17
- **Requirements:** AST-004 · AST-007 · INV-006 · IAM-003 · IAM-006 · PRG-014
- **Related:** ADR-0029 · ADR-0080 · ADR-0110 · ADR-0113 · invariants I-6, I-8 ·
  `supabase/migrations/20261216010600_maintenance_job_parts.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 31)

## Context

The warehouse system kept no record of the parts a repair used: a thermostat or a door seal was
taken off a shelf and nobody could say which job it went to, or that the shelf was now one short.
Gap 31 asks for spare parts, and AST-007 says a part issued reduces stock and links to the job.

The owner answered two questions on 2026-12-17, one card at a time:

- **Q5:** spare parts are **ordinary stock items**, held in the facility's own stock; using one on
  a job takes it out of that stock. No separate parts store, no count of its own.
- **Q6:** the **storekeeper issues** a part: whoever keeps the facility's stock hands it over and
  records it against the job. Technicians record no stock movement.

## Decision

### 1. A part issued is one stock adjustment out, through 0020's seam as it stands

`erp.issue_maintenance_parts()` posts one stock decision of kind `adjustment` at the job's
facility, every line `out` whatever a caller says, through `erp.post_stock()` unchanged. Its reason
names the job by number. So a part's minimum, cost, lots (first expiry first out) and negative-stock
override are 0020's, 0022's, 0029's and 0033's as for any adjustment, and no new stock kind is
added: widening the seam's kinds would have meant redefining `erp.post_stock()`, which Wave 3 copies
whole in later migrations (0070 to 0074), and a copy here could undo theirs.

`erp.maintenance_job_part` links the stock decision to the job, at the same facility (a composite
key to `stock_decision_at_facility`). The link is written once: a guard refuses update, delete and
truncate, binding the owner too.

### 2. Who

The caller must hold read on `maintenance.jobs` at the job's facility and write on that facility's
stock right (`erp.stock_right_at()`: `inventory.stock` at a warehouse or factory,
`inventory.branch_stock` at a branch). No right is granted by this migration: the warehouse
manager and the branch worker already hold what they need; the supervisor and the technicians hold
no stock, and are refused.

### 3. Only to an open job

Under the job's row lock taken for share, a closed or cancelled job is refused with
`maintenance_job_part_job_is_open`, so a close in flight is seen.

### 4. Taken back by a reversal

A part not used goes back by 0020's `erp.reverse_stock_decision()` on the stock screens, as any
adjustment does. The link stays; the job's list says the part was taken back.

### 5. Read with the job

`erp.maintenance_job_parts()` lists a job's parts line by line for whoever reads the job, as
`erp.get_maintenance_job()` asks: a reader of jobs at its facility, or its own technician. Another
technician's job answers as missing.

## Consequences

- Gap 36's costs report can price a job's parts from 0033's cost ledger through the link.
- A part is linked to the job, and through `erp.maintenance_job_asset` to the asset (AST-007).
- The console offers the issue only AT the facility worked at, on a job of that facility, where the
  stock screens offer changes; a job opened organisation-wide or elsewhere shows its parts only.

## Questions before switch-on

None of its own: it rides on `maintenance.jobs` and the stock right, both hidden until switch-on.

## Verification

- pgTAP `supabase/tests/1060_maintenance_job_parts_test.sql` (21 cases, fixtures `…0ea7NN`).
- db:check: `maintenance-job-part-guard-triggers-exist`, `maintenance-job-parts-match-their-stock`
  (asked again after the probes), and a retry probe of `issue_maintenance_parts` on
  `stock_decision_pkey`, against the seed's open chiller job (`…ea052`).
- Edge: `GET` and `POST /maintenance/jobs/{id}/parts`; Node tests
  (`supabase/functions/_shared/test/maintenance.test.ts`) and the Deno maintenance test. A line
  carries on only its pack and quantity as decimal text; `override_reason` is stated or null; a
  retry is 409 on `stock_decision_pkey`.
- Console: the job page's "Spare parts used" section (`apps/console/src/screens/Maintenance.tsx`),
  tested by `apps/console/test/maintenance.test.ts` and `write.test.ts`.

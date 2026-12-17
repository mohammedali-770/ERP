# ADR-0113 — Vehicles and equipment: a register of what is maintained, and the jobs about each

- **Status:** Proposed
- **Date:** 2026-12-17
- **Requirements:** AST-001 · AST-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0110 · ADR-0111 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216010400_maintenance_assets.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 30)

## Context

The warehouse system kept no list of what is maintained. A van's brakes or a fryer's thermostat
was reported as free text, so nobody could say how often one machine broke or what it cost. Gap
30 asks for vehicles and equipment with their jobs and, once gap 36 adds costs, what they cost.

## Decision

### 1. An asset is a record of its own, by decisions

A vehicle or a piece of equipment is registered once, with a code (1 to 32 letters, digits and
dashes, upper-cased) that names it for good: a retired asset keeps its code, and nobody takes it
again. It has a name, where it is kept, and what identifies it: a plate (vehicles only), a make
and model, a serial number, the day it went into service. Every change is a row of
`erp.maintenance_asset_decision` stating the asset whole; `erp.maintenance_asset` is the latest.
Its code and kind never change; an asset is retired, never deleted, and stays retired.

### 2. A vehicle moves

An asset is kept at one facility at a time, and a move is a set at its new facility by someone
holding approve at both. Jobs reported before a move stay where they were reported: a branch that
now keeps the van does not read the warehouse's jobs about it (IAM-006).

### 3. A job names its asset when it is reported

`erp.report_maintenance_job_about_asset()` runs 0100's report unchanged and, in the same
transaction, writes `erp.maintenance_job_asset`, once: the job, the asset, and the asset's
decision in force. The asset is active and kept at the facility reported at, read under its lock
so a move or a retirement in flight is waited for. A job's asset is never changed afterwards; a
problem reported about the wrong machine is cancelled and reported again.

### 4. Who

As schedules (ADR-0111 §2): the maintenance supervisor registers, changes, moves and retires an
asset (`maintenance.jobs` approve at its facility); whoever reads jobs at a facility reads its
assets; whoever may report a problem there may report one about its assets.

## Consequences

- An asset's page lists every job about it that the reader may read, newest first; the list
  counts each asset's open jobs and names its last.
- Gap 36's costs report can total a job's costs by asset through `erp.maintenance_job_asset`.
- A schedule does not name an asset yet: repeating work on a van is set up as text. Linking the
  two is left for when the owner asks for it.

## Questions before switch-on

1. Should a vehicle carry its mileage, read at each job, so servicing can fall due by distance?

## Verification

- pgTAP `supabase/tests/1040_maintenance_assets_test.sql` (34 cases).
- db:check: `maintenance-asset-guard-triggers-exist`, `maintenance-assets-match-their-decisions`
  (seeded and after the probes), the log append-only (found by name), and a retry probe on all
  three write routes.

## Addendum, 2026-12-17: assets on the maintenance edge function

`GET /maintenance/assets` (at `?facility_id=` or organisation-wide), `GET /maintenance/assets/{id}`,
`POST /maintenance/assets/{id}` (register, change or move) and `POST /maintenance/assets/{id}/retire`,
as the licenses' routes (ADR-0112's edge addendum). The asset is the path; a set names its
`facility_id`, a move being a set at another; `plate_number`, `make_model`, `serial_number` and
`in_service_on` are stated, `null` where there is none, and missing is a 400. A retry is 409
`already_recorded` on `maintenance_asset_decision_pkey`; a moved stamp is 409 `stale`.

A problem about an asset is `POST /maintenance/jobs` with `maintenance_asset_id` a uuid, which goes
to `erp.report_maintenance_job_about_asset()`. Absent or `null`, the report is about no asset, as
before 0104, so a report written before this addendum means what it meant. An asset not kept at
the facility reported at is 404.

Verified by `supabase/functions/_shared/test/maintenance.test.ts` and
`supabase/functions/_deno/test/maintenance.test.ts`.

## Addendum, 2026-12-17: assets in the console

`#maintenance/assets` lists the assets where the person works (organisation-wide, every facility's);
`#maintenance/assets/new` registers one and `#maintenance/assets/{id}` shows it, with its jobs and
its history (`apps/console/src/screens/MaintenanceAssets.tsx`). As schedules and licenses, an
asset is registered only by the supervisor AT the facility worked at, and changed, moved and
retired against the stamp its page read. A move takes the asset to the facility worked at, so it
is offered only there and never organisation-wide. A code is upper-cased and checked by 0104's
pattern before sending; a plate is sent only for a vehicle; what is not known is sent as `null`;
a day in service is not after Riyadh's today. Reporting a problem offers the facility's active
assets, none by default, and sends `maintenance_asset_id`, `null` for none. Every 0104 refusal is
worded in both languages.

Verified by `apps/console/test/maintenance.test.ts` and `apps/console/test/write.test.ts`.

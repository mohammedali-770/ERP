# ADR-0111 — Preventive maintenance schedules: repeating work that raises its job when it falls due

- **Status:** Proposed. How a due schedule becomes a job was put to the owner on 2026-12-17 and is
  built on the answer; the questions at the end are the owner's to answer before switch-on
- **Date:** 2026-12-17
- **Requirements:** AST-004 · AST-006 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0037 §7 · ADR-0110 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216010200_maintenance_schedules.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 28)

## Context

The warehouse system kept a list of repeating work — a fryer cleaned every 30 days, a chiller
serviced every 90 — and someone had to remember to turn each into a job. AST-006 asks the ERP to
"generate work orders before due dates". 0100 (ADR-0110) built the jobs; this step builds the
schedules that raise them.

The ERP has no timer: the owner chose on 2026-12-16 that lot alerts are told on the next bell
read, with no `pg_cron` job (ADR-0037 §7), and that pattern is the one to hand.

## Decision

### 1. A due schedule raises its job by itself, when maintenance is read

**The owner's answer (2026-12-17, decision card):** a schedule that falls due raises a job
automatically, reported and waiting for the supervisor to give it out. Nothing runs on a timer:
`erp.sweep_maintenance_schedules()` — granted to nobody — runs inside the reads of maintenance
(`erp.maintenance_jobs()` on its newest page, `erp.maintenance_schedules()`,
`erp.get_maintenance_schedule()`), under an advisory lock it only tries, so a read never waits
on another's sweep. One read anywhere raises every open facility's due work, as one bell read
told every facility's lots.

A schedule's job is raised once its next due day is no more than its lead days from today in
Riyadh. The job is reported at the schedule's facility, with its title, description, category
and priority, by whoever last set the schedule — someone chose that work, and the job says who —
and waits, given to nobody, as any reported problem does. 0100's job list becomes volatile,
since it may write.

### 2. Who

The maintenance supervisor sets and retires schedules: `maintenance.jobs` approve, at the
schedule's facility (held organisation-wide by the supervisor). Whoever reads jobs at a facility
reads its schedules; anyone else is told a schedule does not exist. No new capability: a
schedule is the supervisor's plan for jobs, under 0100's.

### 3. Every step is a decision; missed periods raise one job

A schedule set (made or changed), a job raised for it, and its retirement are rows of
`erp.maintenance_schedule_decision`, each stating the whole schedule as it then stands;
`erp.maintenance_schedule` is the latest, stamped by it (I-8). A change states the decision it
read, `null` for a new schedule, and two first settings of one schedule are answered stale. A
schedule stays at its facility, and a retired one stays retired, binding the owner too.

A raise names its job and the day it was due for, and moves the schedule to its first due day
whose job is not yet to be raised (after today and its lead days). So a schedule nobody read for
a year raises one job, for the day it was first missed, not four; and a late schedule whose next
window is already open is not raised twice by two reads.

A schedule repeats every 1 to 3660 days, its job is raised 0 to 365 days ahead and fewer days
ahead than it repeats, and when set it next falls due today or later.

### 4. Not in this step

- The edge routes and console screens: the next steps.
- The asset a schedule is about (gap 30) and the parts it uses (gap 31) come later, as columns
  and records beside these.
- Telling the supervisor that a job was raised: the bell is Wave 7's.

## Consequences

- No job is raised while nobody reads maintenance; the first read of the day raises the day's.
  The supervisor's list is where raised jobs are seen, so that is enough.
- db:check holds each schedule to its latest decision and each raised job to its schedule
  (`maintenance-schedules-match-their-decisions`), seeded and after the probes.
- Nothing is switched on: 0100's capabilities stay hidden until the staff testing pack is signed.

## Questions before switch-on

1. Should a schedule raise its next job while the last one it raised is still open, as built, or
   wait until that one is closed?
2. Should raised jobs go straight to a technician named on the schedule, rather than waiting for
   the supervisor (as built)?

## Verification

- pgTAP `supabase/tests/1020_maintenance_schedules_test.sql` (47 cases); its controls fail when
  the sweep moves a late schedule only past today.
- db:check: `maintenance-schedule-guard-triggers-exist`, `maintenance-schedules-match-their-decisions`,
  the log append-only (found by name), and a retry probe on both write routes.

## Addendum, 2026-12-17: the schedules on the maintenance edge function

`supabase/functions/maintenance` serves 0102's routes beside 0100's, every one signed in, the
actor the token's person:

- `GET /maintenance/schedules` (at `?facility_id=` or organisation-wide) and
  `GET /maintenance/schedules/{id}`; each read may raise due jobs, as 0102's reads do.
- `POST /maintenance/schedules/{id}` makes or changes a schedule; `POST
  /maintenance/schedules/{id}/retire` retires it. The schedule is named only in the path.
- A set names its `facility_id` (missing, empty or `null` is a 400); `every_days` and
  `lead_days` are JSON integers, never text or a fraction; `next_due` is `'YYYY-MM-DD'`;
  `expected_decision_id` is stated, `null` only for a schedule not yet made; `reason` is stated,
  `null` for none. A retirement states its stamp and a reason.
- A retry is 409 `already_recorded` on `maintenance_schedule_decision_pkey`; a stamp moved is
  409 `stale` on `maintenance_schedule_stale`.

Verified by `supabase/functions/_shared/test/maintenance.test.ts` and
`supabase/functions/_deno/test/maintenance.test.ts`.

## Addendum, 2026-12-17: the console's repeating work

"Maintenance jobs" links **Repeating work** (`#maintenance/schedules`), under the same right:
the schedules where the person works, or organisation-wide, soonest due first, each with the last
job it raised. Opening the page may raise a job now due, as every maintenance read may.

- **Set up repeating work** (`#maintenance/schedules/new`) is offered only to whoever holds
  approve where the capability admits new work, and only AT a facility: 0102 keeps a schedule at
  its facility for good. Its ids are minted when the form opens; Retry resends what was sent, and
  Start over reads the schedule by its id before minting new ones.
- A schedule's page offers **Change** and **Retire** to the supervisor while it is active. A
  change keeps its facility and states the decision the page read; a retirement states it and why.
  The two forms share the console's write lifecycle and hold each other while one is in doubt.
- The days are typed as whole numbers and checked against 0102's bounds, and the next due day
  against Riyadh's today, before anything is sent; they go as JSON integers.

Verified by `apps/console/test/maintenance.test.ts` and `write.test.ts`.

# ADR-0110 — Maintenance jobs: a problem reported where it is, given to a technician, done and closed

- **Status:** Proposed. Who supervises was put to the owner on 2026-12-16 and is built on the
  recommended answer, a role of its own; the questions at the end are the owner's to answer
  before the capabilities are switched on
- **Date:** 2026-12-16
- **Requirements:** AST-004 · AST-005 · EMP-009 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0070 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216010000_maintenance_jobs.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, step 1, gap 27)

## Context

Wave 8 brings the warehouse system's maintenance into the ERP: problems and jobs (gap 27),
repeating schedules (28), licenses and documents (29), vehicles and equipment (30), spare parts
(31), contractor bills (65) and the costs report (36). This is its first step.

In the warehouse system anyone could report a problem, a supervisor handed it to a
technician, and a technician saw only their own jobs. It kept one row per job and rewrote it
at every step, so nobody could say who moved a job, when, or why it came back.

The plan named one question for the owner: who is supervisor and who is technician.

## Decision

### 1. Every step is a decision

A job is a row of `erp.maintenance_job`, and every step is a row of
`erp.maintenance_job_decision`, append-only, keyed by a console-minted UUIDv7 so a retry is
answered as a retry (I-1, ADR-0005).

| Kind | Who | From | To |
| --- | --- | --- | --- |
| `job_reported` | anyone holding `maintenance.jobs` write at the facility | — | reported |
| `job_assigned` | `maintenance.jobs` approve, organisation-wide | reported, assigned, in progress | assigned |
| `job_started` | the technician it is given to | assigned | in progress |
| `job_done` | the technician it is given to, saying what was done | assigned, in progress | done |
| `job_closed` | approve, never whoever marked it done | done | closed |
| `job_reopened` | approve, with a new due day and a reason | done | assigned |
| `job_cancelled` | approve, with a reason | reported, assigned, in progress | cancelled |

A report names its facility (never organisation-wide: a problem is somewhere), a title of up to
120 characters, a description, one of eight kinds (equipment, refrigeration, electrical,
plumbing, building, IT, vehicle, other) and a priority as the reporter sees it (low, normal,
high, urgent). It is fixed for good. An assignment sets the priority, the technician and the
day it is due by, not before today in Riyadh; a job given out may be given again. A job past
its day while assigned or in progress is read as overdue.

### 2. Who

**A maintenance supervisor role of its own** (asked of the owner, 2026-12-16). Two capabilities, both
registered hidden:

- `maintenance.jobs` — write: report a problem at a facility; read: the jobs at a facility;
  approve: the supervisor's, held organisation-wide.
- `maintenance.work` — the technician's: read and write only the jobs given to them. A job
  given to someone else is answered as missing, so a technician cannot learn of it (IAM-006).

The migration makes two roles, `maintenance_supervisor` (jobs read, write, approve) and
`technician` (work read, write), and gives the administrator the jobs. Technicians work
organisation-wide: a job is given only to an active person holding `maintenance.work` write
organisation-wide. Which other roles report problems is the role administrator's (ADR-0070);
the suites' seed lets branch workers report at their branch and the managers at theirs.

Whoever marked a job done does not close it, as PRC-004 keeps an approval from its raiser.

### 3. Not in this step

- Photos of the problem (AST-005's evidence): the delivery photos' design (ADR-0054) fits, and
  is a later step.
- The bell: Wave 7 rebuilds it, so a job given to a technician tells them only once that lands.
- The asset a job is about, schedules that raise jobs, spare parts used and what a job cost come
  with Wave 8's later steps, as new columns and records beside these.

## Consequences

- A job's whole history is kept, and its present state is checked against it by db:check
  (`maintenance-jobs-match-their-decisions`), seeded and after the probes.
- A technician sees nothing but their own work; a branch sees only its own branch's jobs.
- Nothing is switched on: both capabilities stay hidden until the staff testing pack is signed.

## Questions before switch-on

1. Which roles report problems, and where — every branch worker at their branch, as seeded?
2. May a reporter cancel their own report while it waits, or only the supervisor (as built)?
3. Should the reporter be told when their problem is closed (needs Wave 7's bell)?

## Verification

- pgTAP `supabase/tests/1000_maintenance_jobs_test.sql` (50 cases).
- db:check: `maintenance-job-guard-triggers-exist`, `maintenance-jobs-match-their-decisions`,
  every decision log append-only (found by name), and a retry probe on each of the four routes.

## Addendum, 2026-12-16: step 2, the maintenance edge function

`supabase/functions/maintenance` serves 0100's routes, every one signed in, as the
payment-requests function does: the actor is the token's person, shape alone is checked at the
edge, and every rule is 0100's refusal.

- `GET /maintenance/jobs` (at `?facility_id=` or organisation-wide), `GET /maintenance/jobs/mine`,
  `GET /maintenance/jobs/{id}`, `GET /maintenance/technicians`.
- `POST /maintenance/jobs` reports; `/assign`, `/start`, `/done`, `/close`, `/reopen` and
  `/cancel` on `/maintenance/jobs/{id}` are the six steps, so no body names a kind or a state.
- A report's `facility_id` is required: missing, empty or `null` is a 400. A `due_on` is
  `'YYYY-MM-DD'`. On `/assign` and `/close` the reason is stated, `null` for none; on `/reopen`
  and `/cancel` it is text. `/start` and `/done` take no technician: the technician is the token.
- The job number is the report's `seq`, sent as decimal text, and pages the lists.
- A retry is 409 `already_recorded` on `maintenance_job_decision_pkey`.

Verified by `supabase/functions/_shared/test/maintenance.test.ts` and
`supabase/functions/_deno/test/maintenance.test.ts`.

## Addendum, 2026-12-16: step 3, the console's maintenance screens

A "Maintenance" menu group holds two entries, each its own capability's door:

- **Maintenance jobs** (`#maintenance`, `maintenance.jobs` read): the jobs where the person
  works, or organisation-wide, filtered by state; overdue jobs say so. "Report a problem"
  (`#maintenance/new`) is offered only AT a facility, with write, where the capability admits
  new work: 0100 refuses a report with no facility, so organisation-wide the page says to choose
  one. The report's two ids are minted when the form opens; Retry resends the report first sent,
  and Start over reads the job by its id before minting new ones.
- **My jobs** (`#my_jobs`, `maintenance.work` read): only the jobs given to the person. Nothing
  is reported from here.

A job's page offers what 0100 takes from the person in the job's state, and nothing else:
Start and Mark done only to the technician it is given to; Give out (or change technician, day
or priority), Close, Send back and Cancel to whoever holds approve; Close never to whoever
marked it done, who is told so. A close's reason is optional and sent as `null` when empty; a
send-back states its new due day and why; a cancel states why. Every decision form shares the
console's write lifecycle, and a lost answer is settled by the job's history.

Verified by `apps/console/test/maintenance.test.ts` (and `write.test.ts`, which reads the screen).

## Addendum, 2026-12-16: a job given to nobody (0101)

Review of PR #148 found that `erp.get_maintenance_job()` answered a job with no technician to
any technician: `technician_id = actor` is NULL for such a job, and `if not v_seen` never ran.
0101 replaces the function so that a technician without `maintenance.jobs` read opens only a job
given to them; a job waiting or cancelled before it was given out answers as missing. Verified by
pgTAP `1010_maintenance_job_read_test.sql`, whose controls fail against 0100 alone.

## Addendum, 2026-12-17: the owner's answers

- **Who supervises (2026-12-17, decision card):** a maintenance supervisor role of its own, as
  built.
- **Who signs in (2026-12-17, decision card):** staff technicians sign in and see only the jobs
  given to them, as built. Outside contractors do not sign in: the supervisor records their work
  on the job, and their bill becomes a payment request (gap 65, a later step of Wave 8).
- **Repeating work (2026-12-17):** a due schedule raises its job by itself; see ADR-0111.

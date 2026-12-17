# ADR-0326 — The schedule builder makes a draft, started only when asked

- **Status:** Proposed. Built from the Spicy Meal ERP's own schedule builder, whose rules the owner
  chose over earlier answers (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** HR-002 · HR-015 · CAP-P02 · PRG-014
- **Related:** ADR-0323 · ADR-0325 · `supabase/migrations/20261219502500_staff_schedule_builder.sql` ·
  `supabase/tests/3240_staff_schedule_builder_test.sql` · `apps/console/src/schedule-builder.ts` ·
  `apps/console/src/screens/ScheduleBuilder.tsx`

## Context

His staff module's stage 4 (`schedbuild.js`) makes the next period's schedule from the last one,
the recorded staffing facts and the rules, as a draft the administrator checks and changes before
pressing "Start using it". Where a fact is missing it uses what the last schedule shows and says so;
where neither says anything the shift is left open and listed. ADR-0325 left `draft` in place for
this step.

## Decision

1. **The builder runs in the console**, a line-for-line port into 0322's facts and 0324's plan:
   the call centre's days off shared out over the quiet days by an augmenting search tried 1,500
   times (strict about last week's weekday first), the day shift then shared fairly by a fixed-seed
   annealing; the branches' regular cashiers keeping their own shifts with the recorded day off,
   relief and (where the rules allow) kitchen cashiers covering the gaps whole day by whole day,
   support services matched night by night in the branches' rank order, standby reliefs working as
   support services on the chosen days, and every rule checked against the result. It is pure and
   seeded, so the same choices always give the same draft; it reads nothing and sends nothing.
2. **Nothing is saved until asked.** The draft is shown with what deserves a look and his report
   (who was left out and why, whose facts came from the last schedule, what stayed open, who
   covered what). **Save the draft** sends 0325's `erp.build_staff_schedule()`: the plan as 0324
   reads it, at version 1, and how it was built (the choices, the summary and the report), an
   object of at most 512 KiB, recorded as a `built` decision. A draft never blocks a schedule in
   use, and is changed day by day like any schedule.
3. **"Start using it"** is `erp.start_staff_schedule()`, against the decision read: refused as
   `staff_schedule_in_use` for a schedule already in use and as `staff_schedule_overlaps` while
   another of its kind in use covers its days. It raises the version, recorded as `started`.
4. Both routes ask `hr.scheduling` write, the administrator's, and answer a retry on
   `staff_schedule_decision_pkey`.

## Consequences

- The report is kept as the builder wrote it; it points and decides nothing. A note on a cover
  ("covers 1002's day off") is written in the builder's language, as his are.
- His open-questions list and the facts-sheet import remain out of scope (ADR-0323).

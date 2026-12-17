# ADR-0325 — Staff schedules, loaded from the plan file and changed a day at a time

- **Status:** Proposed. Built from the Spicy Meal ERP's own schedules, whose rules the owner chose
  over earlier answers (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** HR-002 · HR-015 · CAP-P02 · PRG-014
- **Related:** ADR-0322 · ADR-0323 · ADR-0021 ·
  `supabase/migrations/20261219502400_staff_schedules.sql` ·
  `supabase/tests/3230_staff_schedules_test.sql` · `apps/console/src/schedules.ts` ·
  `apps/console/src/screens/Schedules.tsx`

## Context

The Spicy Meal ERP keeps "who works where on which day" as schedules loaded from the owner's own
plan file (a `.json` file his planning sheet writes), viewed by person, by branch or one person at
a time, printed in English or Arabic, and changed one person's day at a time with every change
raising the version and logged with its reason. It never deletes a schedule; it puts it away. The
merge plan's Phase G (Wave 9, item 3) brings this in; the schedule builder (his `schedbuild.js`)
follows as a step of its own.

## Decision

1. **A schedule is loaded as the file states it.** The console reads the plan file in the browser
   into 0324's plan: its days (one after the other, at most 120), its places, its people under each
   job (cashiers and support services for the branches, agents for the call centre), every day's
   shifts and the file's own change log. People are matched by employee number; a place by its
   English or Arabic name or code, ignoring everything but letters and digits as his `key()` does;
   an agent only by the administrator's choice, a suggestion offered where exactly one person
   working now has that name. A place not known is named by the administrator: a facility, or a
   workplace of its own (`w:<name>`). Nothing else is filled in or corrected; whatever cannot be
   read is named, and nothing is sent until nothing is.
2. **`erp.load_staff_schedule()` states the plan whole** under `hr.scheduling` write (0322's
   right, the administrator's), refusing any shape it cannot read as `staff_schedule_shape`, an
   employee it does not know as `staff_person_exists`, and a second schedule of the same kind in
   use over the same days as `staff_schedule_overlaps`. His letters D, N, DN, SB and SP are
   `day`, `evening`, `full`, `standby` and `as_support`; a standby shift and an agent's have no
   place, every other names one.
3. **After that one person's day is changed at a time** (`erp.set_staff_schedule_day()`), 0 to 2
   shifts stated whole, `[]` for a day off, against the decision read (`staff_schedule_stale`).
   Each change raises the version and is recorded in `erp.staff_schedule_decision` with what the
   day was before, what it became and why; the same day stated again records nothing. A person is
   added, or taken off only while they have no shifts and no history in it. Its name, the branches
   needing support every night in order and whose days off stay off the printed sheet are its
   settings, which keep the version, as his do.
4. **Nothing is deleted.** A schedule is put away and may be brought back while no other of its
   kind in use covers its days. Every table refuses delete and truncate, binding the owner too; the
   decision log and the file's log are append-only, found by name as every log.
5. **What deserves a look only points**: evenings with no cashier, day shifts missing where a
   branch has two, support missing where it is needed, a kitchen cashier's evening with no
   support, a shift after someone's last day. The console works these out from the schedule read
   and changes nothing.
6. **Print** is the console's: one page per person, one per branch, or everyone week by week
   (Saturday first), in English or Arabic whatever the console's language, through the shared
   print sheet, a page each.

## Consequences

- No pay is stored (HR-015). The schedule builder, the draft and "Start using it" are the next step;
  `draft` exists now so a draft never blocks a schedule in use.
- The plan file travels as JSON of up to 8 MiB; the edge reads its keys stated, as every form.

## Addendum, 2026-12-17: corrections found in review

- A day changed to a known place outside the plan is saved, so the schedule's views now take
  their places from its list and then from every place a shift names (`placesOf`): such a place is
  offered in the branch view, checked for gaps and printed with the rest.
- Night support is counted only from a shift that reaches the night: a support day shift no longer
  marks a branch's night as supported, so a kitchen cashier's evening without support is pointed
  at.

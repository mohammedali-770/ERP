# ADR-0323 — Scheduling facts, workplaces and rules

- **Status:** Proposed. The second step of staff (the Spicy Meal merge plan, Phase G, Wave 9). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** HR-002 · HR-015 · CAP-P02 · PRG-014
- **Related:** ADR-0322 ·
  `supabase/migrations/20261219502200_scheduling_facts.sql` ·
  `supabase/tests/3220_scheduling_facts_test.sql`

## Context

Before the Spicy Meal ERP builds a schedule it asks for facts, and its builder guesses none of them:
for each person, whether they are on branch schedules, which jobs and shifts they can work, their
daily hours, their day off, the days they cannot work, whether they cover others and where; for
each workplace, its shift pattern and times, opening hours, how many people each job needs by day
and evening, its busy days and its support priority; and the company's rules (days off a week, days
nobody is off, rest between shifts, most days in a row, double shifts, kitchen staff as cashiers,
standard shift times, notes for cover order and Ramadan). A "facts check" lists what is missing or
contradicts itself before anyone builds.

## Decision

1. **Three kinds of fact, each a decision.** `erp.staff_facts` (one row per person),
   `erp.workplace_facts` (one per place) and `erp.scheduling_rules` (one for the company) are
   projections of append-only logs (`staff_facts_decision`, `workplace_facts_decision`,
   `scheduling_rules_decision`), each row naming the decision that made it. None is deleted or
   truncated, binding the owner too.
2. **Set whole, nothing guessed.** `erp.set_staff_facts()`, `erp.set_workplace_facts()` and
   `erp.set_scheduling_rules()` take every field stated, `null` for not recorded, against the
   decision read (`null` where none was ever set). A field missing, of the wrong type or outside
   0322's words and bounds is refused as `staff_facts_shape`, `workplace_facts_shape` or
   `scheduling_rules_shape`; a moved stamp as `*_stale`; a retry is answered on the log's pkey.
3. **A place is a facility or a named workplace.** His workplaces include places that are not our
   facilities, so a place is `f:<facility id>` or `w:<name>` (the staff list's workplace text). An
   unknown facility is refused as `scheduling_place_unknown`.
4. **The facts check changes nothing.** `erp.scheduling_facts_check()` reads the facts as they
   stand and names each finding by kind and detail: someone on the schedule missing jobs, shifts,
   day off, place or hours; a day off on a day nobody is off or on a day they cannot work; a day
   worker whose only place works evenings; support or relief staff with no places; an open branch
   with no shifts, hours or needs; places sharing one support priority.
5. **Who:** `hr.scheduling` is a capability of its own, hidden as every capability (CAP-P02),
   granted to the administrator, read and write, as his scheduling screens are the administrator's.
6. **Over the edge** the routes sit in the `staff` function: `GET /staff/scheduling/{people,places,
   rules,check}` and `POST /staff/scheduling/people/{id}`, `/places/{ref}` and `/rules`, each body
   `{decision_id, expected_decision_id, facts}` with every field stated.
7. **The console page "Staff scheduling"** (replacing its "Soon" entry) has four tabs: people,
   workplaces, rules and the facts check, each form checked by 0322's bounds before sending.

Left out: his "open questions" list (the requests module already carries questions to a person) and
his facts-sheet import (a later step if the owner asks for it).

## Consequences

- Schedules (the next step) and the builder read only recorded facts; where one is missing the
  check says so rather than the builder guessing.
- No pay is stored (HR-015); daily hours are a fact about the schedule, not a wage.

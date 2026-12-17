# ADR-0322 — The staff list

- **Status:** Proposed. The first step of staff (the Spicy Meal merge plan, Phase G, Wave 9). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** HR-002 · HR-015 · CAP-P02 · PRG-014
- **Related:** ADR-0121 · ADR-0130 ·
  `supabase/migrations/20261219502100_staff_list.sql` ·
  `supabase/tests/3210_staff_list_test.sql`

## Context

The Spicy Meal ERP's Staff Scheduling app starts from a staff list: each employee's number, name,
job, department and workplace, kept by the administrator and loaded from the company's own staff
file. Its schedules, rules and builder all read that list. Our ERP already keeps people
(`erp.person`, module 0011), added on the People page or by the nightly Lazywait staff sync
(ADR-0121) and switched off there when they leave, but nothing about the work they do.

## Decision

1. **One list of people.** The staff list is `erp.person` with a projection beside it,
   `erp.staff_profile`, holding his details: job title, department and workplace (80 characters
   each), a note (500) and a leaver's last day. A workplace is free text, since his workplaces
   include places that are not our facilities (head office, the call centre); a person's facility
   is still shown where they have one. **No pay is stored** (HR-015). Nobody is added here.
2. **Every change is a decision**, `erp.staff_profile_decision`, written once, with who made it
   and when. `erp.set_staff_profile()` sets a person's details whole, `null` for none, against the
   decision read (`null` where none was ever set); a moved stamp is refused as
   `staff_profile_stale`, and a retry is answered on `staff_profile_decision_pkey`.
3. **An import, all or nothing.** `erp.import_staff_profiles()` takes 1 to 2,000 rows of the
   company's file by employee number. Every failing line is named at once (a number nobody has, a
   number listed twice, a field too long) and nothing is saved. A blank cell keeps what is there,
   so an import never removes anything; a row that changes nothing records nothing. The import is
   logged once (`erp.staff_import_log`), with how many rows changed and how many already said so;
   a retry is answered on `staff_import_log_pkey`.
4. **His rule on who sees it:** the staff screens are the administrator's. `hr.staff` is a
   capability of its own, hidden as every capability (CAP-P02), granted to the administrator, read
   and write. Reads are `erp.staff_list()`, `erp.staff_history()` (the person's details changes and
   their identity decisions, newest first) and `erp.staff_imports()`.
5. **Over the edge** it is the `staff` function: `GET /staff`, `GET /staff/imports`,
   `GET /staff/{id}/history`, `POST /staff/{id}` and `POST /staff/imports/{id}`, every field
   stated, a body up to 4 MiB (2 MiB until 2026-12-17: 2000 rows with every detail full in Arabic
   are about 3.2 MB as UTF-8).
6. **The console page "Staff list"** (Staff Scheduling, replacing its "Soon" entry) lists people
   with filters by status, job, department and place and a search by name or number, counts the
   active by department, edits one person's details, shows their history, downloads the list as
   CSV, and imports a file after a preview of what it would change. Import is held while a line
   names an unknown or doubled number, or when nothing would change.

## Consequences

- Scheduling (the next step) reads one list of people, the same one the Lazywait sync keeps.
- A leaver's last day is a note on the list; switching off their sign-in stays on the People
  page, so one action does not silently do two things.
- Pay, attendance and leave stay later steps, each behind its own capability.

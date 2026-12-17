# UAT — Staff list and schedules

**Run by:** whoever keeps the staff list and makes the branches' schedules today, signed in as
the administrator (only the administrator holds the staff and scheduling screens). With them,
for Part 7, a second browser signed in as the same administrator, worked by the observer.

They sign below.
**Duration:** about an hour and a half.

This pack covers the staff list and the schedules that came with the Spicy Meal merge
(2026-12-17), on the screens under **Staff and payroll** in the sidebar:
- **Staff list** ([ADR-0322](../../adr/ADR-0322-the-staff-list.md)): everyone who works for the
  company, with their job, department and workplace, kept by hand or from the company's staff
  file. Nobody is added here: people come from the People page or the nightly Lazywait staff
  pull. **No pay is kept.**
- **Staff scheduling** ([ADR-0323](../../adr/ADR-0323-scheduling-facts-workplaces-and-rules.md)):
  what a schedule needs to know about each person, each workplace and the company's rules, and a
  facts check that points at what is missing. Nothing is guessed.
- **Schedules** ([ADR-0325](../../adr/ADR-0325-staff-schedules-loaded-from-the-plan-file.md),
  [ADR-0326](../../adr/ADR-0326-the-schedule-builder-makes-a-draft.md)): who works where on which
  day, loaded from the plan file as it is, changed one person's day at a time with every change
  kept, built as a draft for the next period, and printed.

It holds the owner's choice (Q4, 2026-12-17) that the Spicy Meal ERP's rules stand where the two
systems differ, and the owner's choice (2026-12-17, release 1 scope) that staff and schedules join
release 1.

The pack evidences one requirement:
- **`HR-006`, shift templates, branch schedules, split shifts, rest periods, substitutions and
  published rosters.** The rules' standard shift times and each workplace's (Part 3), a branch
  schedule loaded and read by branch (Part 4), two shifts on one day (Parts 4 and 5), the minimum
  rest between shifts recorded in the rules and kept by the builder when it places cover (Parts 3
  and 6), a shift handed to someone else (Part 5), and the schedule printed for the branches
  (Part 8).

It exercises part of another without evidencing it, and signing it does not deliver it:
- **`HR-002`, employee master data.** The staff list holds job, department and workplace. Contact,
  contract, pay, bank and documents are not kept (HR-015), and are later steps.

**Test files** (the observer copies them to the participant's computer before the session):
- [`files/staff-list-test.csv`](files/staff-list-test.csv): five people's job, department and
  workplace.
- [`files/staff-list-test-refused.csv`](files/staff-list-test-refused.csv): the same columns with
  a number nobody has and a number listed twice.
- [`files/staff-schedules-test-plan.json`](files/staff-schedules-test-plan.json): a week's plan,
  2 to 8 January 2027, for Test Branch One (two shifts a day) and Test Branch Two (evenings): three
  cashiers (1001, 1002, 1003) and one support services worker (1006). On 2 January cashier 1003
  has a morning's training at "Head Office" before their evening.

The test data opens the staff list and scheduling for this session. On the real system both
start hidden, and the administrator switches them on from **Modules** once this pack is signed.

---

## Part 1 · The staff list

| # | Task | Passes when |
|---|---|---|
| 1.1 | Open Staff and payroll, then Staff list | Everyone is listed with their number and name. The counts say how many are active and how many left or are suspended. Nothing offers to add a person |
| 1.2 | Choose the status "Left or suspended" | Only Test Suspended Cashier (1005) is listed |
| 1.3 | Back to Active. Search "1003" | Only Test Cashier Three is listed |
| 1.4 | Open them and press Edit. Job title "Cashier", department "Branches", workplace "Test Branch Two", and Save | "Saved." The list shows the job, department and workplace |
| 1.5 | Open their History | "Details changed", with who and when, above their earlier history (added as a person, role given) |
| 1.6 | Edit them again and write a job title of more than 80 characters | Refused before sending: "A job title, department or workplace is at most 80 characters." |
| 1.7 | Look for a field for pay, a bank account or a phone number | **There is none.** Pay is not kept here |

## Part 2 · The staff file

| # | Task | Passes when |
|---|---|---|
| 2.1 | Press Import the staff file and choose `staff-list-test-refused.csv` | Nothing can be imported. Each failing line is named: "Line 3: there is no employee 9999." and "Line 5: employee 1002 is listed twice." |
| 2.2 | Choose `staff-list-test.csv` instead | A preview lists what changes, line by line, and says how many change and how many are already as the file says (1003, from Part 1) |
| 2.3 | Import it | "Imported: … changed, … already as the file says." The list shows each person's job, department and workplace from the file |
| 2.4 | Import the same file again | "This file was already imported." Nothing changes |
| 2.5 | Press Download the list and open the file | One row per person, with the columns shown on the page. Arabic names read correctly |

## Part 3 · Scheduling facts and rules

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open Staff scheduling, the Rules tab | Every rule reads "Not recorded" until set. Nothing is filled in for them |
| 3.2 | Set days off per week 1, minimum rest between shifts 8 hours, most days in a row 6, two shifts in one day "Only at the same branch", day shift 08:00 to 16:00, evening shift 16:00 to 00:00, and save | Saved. The rules read as set |
| 3.3 | The Workplaces tab: open Test Branch One. Shifts "Day and evening", opening hours, one cashier needed by day and one by evening, support priority 2, and save | Saved |
| 3.4 | Open Test Branch Two. Shifts "Evening only", one cashier in the evening, support priority 1, and save | Saved |
| 3.5 | The People tab: open 1006. On the schedule, jobs Cashier and Support services, shifts Evening, day off Tuesday, covers others "Yes", places they can cover both branches, and save | Saved |
| 3.6 | The Facts check tab | It points, in words, at each cashier on the schedule without jobs, shifts or a day off recorded, such as "… is on the schedule without: …". Nothing is changed |
| 3.7 | Record 1001, 1002 and 1003 the same way (cashier; 1001 day shift, Thursday off; 1002 evening, Friday off; 1003 evening, Wednesday off) and open the Facts check again | Those findings are gone |

## Part 4 · A schedule loaded from the plan file

| # | Task | Passes when |
|---|---|---|
| 4.1 | Open Schedules | "No schedule has been loaded yet." (or the schedules loaded before, if any) |
| 4.2 | Load a plan file: choose `staff-schedules-test-plan.json` | A preview: Cashiers and support services, 2 to 8 January 2027, 7 days. Cashier: 3 people. Support services: 1 person. Load is held, and "Head Office" is listed as a place not known here |
| 4.3 | Say that "Head Office" is a workplace of its own, not a branch, and press Load | Loaded. The schedule is listed "In use", version 1 |
| 4.4 | Open it, By person | Each person's week as the file says it: 1001 days at Test Branch One with Thursday off, 1002 evenings there with Friday off, 1003 evenings at Test Branch Two with Wednesday off, 1006 support at Test Branch Two with Tuesday off |
| 4.5 | 1003 on Saturday 2 January | **Two shifts**: a day shift at Head Office, 09:00 to 13:00, "training", then the evening at Test Branch Two |
| 4.6 | By branch, Test Branch One | Who is on the day shift and the evening each day. Thursday has no day cashier and Friday no evening cashier |
| 4.7 | Worth a look | Among what it points at: Thursday 7 January, no day cashier at Test Branch One, which has two shifts; Friday 8 January, no evening cashier at Test Branch One; Wednesday 6 January, no evening cashier at Test Branch Two. Nothing is changed |
| 4.8 | Load the same file again | **Refused**: "A schedule of this kind in use already covers some of these days. Put it away first if this one should replace it." |

## Part 5 · Changing a day, and handing on a shift

| # | Task | Passes when |
|---|---|---|
| 5.1 | One person: 1006, Friday 8 January. Press Change, change the shift to Cashier, evening, at Test Branch One, reason "Covers 1002's day off", and Save the day | Saved. The version is 2. Worth a look no longer names Friday's evening at Test Branch One |
| 5.2 | Open 1003, Monday 4 January, and add two more shifts so the day holds three | Refused before sending: "A day holds at most two shifts." |
| 5.3 | Open 1001, Sunday 3 January, and press Make it a day off, reason "Swapped with Monday", and save | Saved, version 3 |
| 5.4 | History | Each change with who, when, the day before and after, and its reason; "Loaded from the plan file." at the bottom. Nothing offers to undo or delete a change |
| 5.5 | Look for a way to delete the schedule | **There is none.** Settings offers Put it away |

## Part 6 · The next week, built as a draft

| # | Task | Passes when |
|---|---|---|
| 6.1 | Press Build the next schedule. Carry on from the schedule loaded, first day 9 January 2027, 1 week, and press Build the draft | A draft for 9 to 15 January is shown with what deserves a look and a report: what was taken from the last schedule because the facts do not record it, what stayed open, and who covered what. Nothing is saved yet |
| 6.2 | Read the draft | Everyone keeps their recorded day off. Where a cashier is off, the shift is covered by someone who covers others, and is never given to them within 8 hours of their other shift, or it is listed as open |
| 6.3 | Press Save the draft | The schedule is listed as a Draft, "not in use yet". The schedule of 2 to 8 January is still in use |
| 6.4 | Open the draft and press Start using it | It is In use. Both schedules are in use: their days do not overlap |

## Part 7 · Two administrators at once

| # | Task | Passes when |
|---|---|---|
| 7.1 | The observer, in the second browser, opens the January 2 schedule, one person, 1002, Saturday 2 January, and presses Change | The form is open |
| 7.2 | The participant changes 1002's Saturday first, with a reason, and saves | Saved |
| 7.3 | The observer now saves their change | **Refused**: "Someone changed this schedule since you opened it. Open it again to see the change." The participant's change stands |

## Part 8 · Printed for the branches

| # | Task | Passes when |
|---|---|---|
| 8.1 | Open the schedule of 2 to 8 January, Print, One page per branch, in Arabic | One page per branch, in Arabic, whatever the console's language, with each day's shifts |
| 8.2 | Print, One page per person, in English | One page per person |
| 8.3 | Print, Everyone, week by week | The week starts on Saturday |
| 8.4 | Settings: Put it away, then Bring it back | Put away, it is read and printed but offers no change; brought back, it is In use again |

## Part 9 · The other language

| # | Task | Passes when |
|---|---|---|
| 9.1 | On the Staff list, switch the console to the other language | Every label changes and the page mirrors. In Arabic: «قائمة الموظفين»، «المسمى الوظيفي»، «القسم»، «مكان العمل». Numbers and days stay left to right |
| 9.2 | Open Staff scheduling and Schedules | «جدولة الموظفين»: «الأشخاص»، «أماكن العمل»، «القواعد»، «فحص البيانات». «الجداول»: «حسب الشخص»، «حسب الفرع»، «يستحق النظر» |
| 9.3 | Switch back | Every label is back in the participant's own language, and nothing has changed |

---

## Questions for the owner

| # | Question | Answer |
|---|---|---|
| A | Who keeps the staff list and makes schedules: the administrator only (as built), or a role of their own for HR? | |
| B | Should a branch's staff see their own schedule in the console, or is the printed sheet enough for release 1? | |

---

## Sign-off

| Participant | Role | Passed? | Date | Signature |
|---|---|---|---|---|
| | | | | |
| | | | | |

| | |
|---|---|
| Blocking issues | |
| Where the participant hesitated | |
| Does the loaded schedule match the plan file exactly? | |
| Arabic wording that read wrong | |
| Observer | |

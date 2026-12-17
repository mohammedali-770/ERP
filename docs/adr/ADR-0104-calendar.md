# ADR-0104 — Calendar: private and shared entries, and invitations a person answers

- **Status:** Proposed. Built 2026-12-17 as recommended below. The owner answered C1 on
  2026-12-17 the other way: a company-wide calendar, built as 0231 (addendum below); C2 and C3 as
  built
- **Date:** 2026-12-17
- **Requirements:** SUP-007 · IAM-006 · PRG-014
- **Related:** ADR-0100 (teams and messages) · ADR-0101 (requests) · ADR-0102 (people on the bell) ·
  ADR-0030 (the bell) · [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 7, step 4 (gap 32) ·
  `supabase/migrations/20261216009500_calendar.sql` · `supabase/migrations/20261216009600_calendar_on_the_bell.sql` ·
  `supabase/tests/950_calendar_test.sql` · `supabase/tests/960_calendar_on_the_bell_test.sql`

## Context

In the warehouse a meeting, a supplier visit or an inspection was agreed in a WhatsApp group.
Who was asked, and whether they said they would come, was never written down. The feature-gap
plan's Wave 7 closes with a calendar of private and shared entries and invitations (gap 32).

## Decision

### 1. An entry has one owner

Whoever makes an entry owns it. Only the owner changes its words and time, invites people, takes
them off and cancels it. An entry is either **timed**, a start and an end at most 7 days apart, or
**all day**, a first and a last calendar day at most 31 days apart. Days are Riyadh's, as every
report's are (ADR-0035). An entry is never deleted: it is cancelled, and a cancelled entry stays
cancelled. Its log, `erp.calendar_decision`, is append-only; `erp.calendar_entry` and
`erp.calendar_invitation` are its projections, stamped with the decision that last touched them
(I-7, I-8; db:check `calendar-matches-its-decisions`).

### 2. Who reads it (C1)

- **Private:** no team and nobody invited. Its owner alone reads it.
- **Shared with a team:** chosen when the entry is made and never changed, and only a team its
  owner belongs to. The team's members, as they stand, read it, as they read a team conversation
  (ADR-0100). Someone who leaves the team no longer does.
- **Invited:** each person invited reads it and answers it, accepted or declined, and may change
  their answer while it stands. Someone taken off no longer reads it, unless its team lets them,
  and may be invited again, answering afresh.

Anyone else, the administrator included, is told the entry is missing, as for every record a
person may not open. A change leaves every answer as it was; the bell tells whoever is invited.

### 3. Where the right is asked

`people.calendar`, a capability of its own, asked at the facility the person works at, as
messages' and requests' rights are. It ships hidden. The administrator holds read and write; the
test seed gives every signed-in role both.

### 4. The bell (C2)

| Decision | Told | Kind |
|---|---|---|
| made, or people invited | each person invited | `calendar_invited` |
| changed | everyone invited | `calendar_changed` |
| cancelled | everyone invited | `calendar_cancelled` |
| answered | the owner | `calendar_answered` |

Never whoever made the decision. A team an entry is shared with is **not** told: its members find
the entry on their calendars, and a team of thirty told of every entry would turn the topic off.
Someone taken off is not told: they can no longer open the entry. A line holds the decision's id
and no facility; the entry's title and start are read when the bell is read, and the line is shown
only while the person may still read the entry and holds `people.calendar` read where the bell is
read. A new topic, `calendar`, may be turned off as any other (ADR-0102 §4).

### 5. Over HTTP and in the console

The `calendar` function (`supabase/functions/_shared/calendar.ts`) states every field: `all_day`
a JSON boolean, an all-day entry's days as calendar text and a timed one's moments with their
offset, the other pair absent or `null`; notes, place, team and a cancellation's reason stated,
`null` for none; a change states the stamp it read and is answered `stale` on
`calendar_entry_stale`. The console's Calendar page (People menu) lists Riyadh's month, makes an
entry, and offers each step only to whom 0095 takes it from.

## Owner questions

- **C1.** Who reads an entry: as built, private, a team its owner belongs to, or the people
  invited. The alternative is a company-wide shared calendar that everyone reads. **Answered
  2026-12-17: add a company-wide calendar** — built as 0231, below; the three ways stay.
- **C2.** Whether a team an entry is shared with is told on the bell. As built, it is not.
  **Answered 2026-12-17: no, only people invited by name are told, as built; a company-wide entry
  (C1) tells nobody either.**
- **C3.** Whether a change of time should reset everyone's answer to "not answered". As built,
  answers stand and the bell tells everyone invited of the change.
  **Answered 2026-12-17: keep answers and tell them, as built.**

## Consequences

- Every write goes through a definer route that asks `erp.assert_permitted()`; a retry is
  answered on `calendar_decision_pkey`; six routes join db:check's retry probes.
- Recurring entries, reminders before an entry starts and a calendar file to import elsewhere are
  not built. Each would be its own step.

## Addendum 2026-12-17 — a company-wide calendar (C1)

The owner answered C1: add a company-wide calendar. `supabase/migrations/20261218003100_company_calendar.sql`
(0231) keeps 0095's three ways and adds a fourth:

- **Company-wide.** An entry made with `company` true is read by everyone who may read the calendar
  where they work, as their own entries are; anyone who may not read the calendar reads none of it.
- **Who makes one.** Only someone holding the new right `people.company_calendar`'s write,
  organisation-wide, as teams are a right of their own kept organisation-wide (ADR-0100, T1). The
  administrator holds it and may tick it for any role on the roles screen. It depends on
  `people.calendar` (CAP-P07) and ships hidden, as every module's capability does.
- **Fixed when made.** An entry is company-wide from its making and stays so, as its team does; it
  shares with no team, since the company holds every one (`calendar_entry_company_shares_no_team`).
  `make_calendar_entry()` states it on every call (`calendar_entry_company_is_stated`): 0095's
  signature is dropped, so no caller makes an entry without saying.
- **The rest is 0095's.** One owner changes, invites to and cancels it; people may still be invited
  and answer. Being company-wide tells nobody on the bell, as a team an entry is shared with is not
  told (C2, answered 2026-12-17: only people invited by name are told).

Over the edge, a new entry states `company` as a JSON boolean, never read from its absence;
`GET /calendar/people` answers whether the asker may make one. The console offers the choice only
there, hides the team choice while it is ticked, and shows "Company-wide" on the list and the
entry. `db:check`'s `calendar-matches-its-decisions` holds the entry's flag to its making. pgTAP:
`supabase/tests/2310_company_calendar_test.sql`.

# ADR-0121 — Staff kept in step with Lazywait each night, through its MCP server

- **Status:** Proposed. On 2026-12-17 the owner asked for the most use of the Lazywait connection
  before the first release, staff first, and answered E1 (§1). Built hidden, behind 0120's
  connection.
- **Date:** 2026-12-17
- **Requirements:** IAM-001 · IAM-008 · IAM-009 · IAM-P05 · IAM-P06 · CAP-P08 · PRG-014
- **Related:** ADR-0120 · ADR-0005 · ADR-0025 · ADR-0070 · invariants I-1, I-8 ·
  `supabase/migrations/20261217005000_lazywait_staff.sql`

## Context

ADR-0120 connects a brand to Lazywait's MCP server, as the administrator who signs in once, and
pulls its till sales each night. The same server lists the business's current staff through
`search_employees`: name, employee number, position, department, role, status, branch and hire
date, a page at a time. Contact details and salary come only when the business shares them, and
the ERP does not ask for them.

Today nothing outside SQL adds a person to the ERP: `people.ts` leaves adding a person to a users
screen still to come (feature-gap plan, gap 38). Every person for the release would have to be
typed.

## Decision

### §1 The owner's answer

**E1 — nightly and automatic, leavers off** (2026-12-17, decision card). Each night new staff on
Lazywait's list become ERP people, and people no longer on it are switched off. Nobody added can
sign in or act: a person signs in only with a PIN and acts only through a role, and both stay an
administrator's to give (0011, ADR-0070).

### §2 What a night does

For each brand connected, the edge reads Lazywait's whole staff list. If it cannot read the whole
list, it sends nothing and records the night as failed in its own words. Then
`erp.sync_lazywait_staff()` does the following, as by whoever connected Lazywait (ADR-0120 L1).
0011 asks that person for write on identity administration, and 0120 asks them for read on the
connection, so a right taken away stops the sync.

- A Lazywait employee not yet linked is **linked** to the ERP person who has the same employee
  number. If no ERP person has it, they are **added** through 0011's `erp.create_person()`, at the
  branch their Lazywait branch is matched to (ADR-0120 L3), or at none.
- A linked person who is no longer on the list, and is not linked from another brand, is
  **switched off** (suspended) through 0011's `erp.change_person_status()`. A person is one for
  the whole organisation, so someone who moved to another brand's list is that brand's to keep,
  and does not count towards the half that stops a night (found in review).
- A person a sync switched off is **switched on** again when they are back on the list. A person
  an administrator switched off stays switched off: the sync tells them apart by the identity
  decision the person's status stands on.

### §3 What it does not do

- **It never rewrites a name already in the ERP.** A person's name is the administrator's to
  change. Where Lazywait gives only one name, that name serves both languages.
- **It never guesses.** An employee is skipped and listed by line when their employee number is
  not 1 to 10 digits, when that number is already linked to another Lazywait employee, or when
  they have no name at all.
- **It never empties the ERP.** A night that would switch off more than half of the active
  linked people is refused whole and recorded as failed with `too_many_leavers`, so a list cut
  short cannot switch everyone off.
- **It never leaves a protected role unheld.** The last active administrator is not switched
  off: 0011's CAP-P08 guard refuses it, and the line is recorded as skipped with
  `keeps_a_protected_role`.
- **It keeps nothing personal beyond `erp.person`.** The two logs hold ids only. Names are read
  from `erp.person` when the syncs are read.

### §4 Records

- `erp.lazywait_staff_sync_log` is append-only, with one row per brand per night: its connection,
  how many staff Lazywait listed, and why it failed if it failed.
- `erp.lazywait_staff_line_log` is append-only, with one line per employee the night changed or
  skipped: the outcome, the reason, the person, and the 0011 identity decision it made. A line's
  identity decision id comes from the sync and the line, so a retry names the same decision.
- `erp.lazywait_employee` is the link from a Lazywait employee to an ERP person, written once and
  kept, stamped with the sync that made it.

Whoever administers people (`platform.identity_admin`, read) reads the syncs and their lines.

### §5 Hidden

The sync runs only for a brand that 0120 has connected, and 0120's `sales.lazywait` capability
ships hidden. While it stays hidden, nothing pulls.

## Edge addendum (2026-12-17)

The night route `POST /lazywait/pull` pulls yesterday's till sales first and then syncs the staff,
reading the targets again in between, so the staff sync uses any token pair the pull stored.
`search_employees` is the third and last tool in `ONLY_TOOLS`. It is read 100 at a time, following
`next_cursor`, up to 5,000 employees. Only the id, the employee number, the two names and the
branch are kept from each row. Phone, salary, position and the rest are dropped before anything
reaches the database. If a page cannot be read, or the list runs past 5,000, the night is recorded
as `lazywait_answer_unreadable` or `too_many_staff` and nothing is sent. A refusal from 0160 is
recorded as `refused_by_identity`. The console reads `GET /lazywait/staff-syncs?brand_id` and
`GET /lazywait/staff-syncs/{sync_id}/lines` as the token's person.

## Console addendum (2026-12-17)

The Lazywait connection page, which only the administrator opens, shows a "Staff from Lazywait"
history under the brands table for each connected brand. It has one line per night with the time
read, the outcome or the reason it failed, and how many staff were listed, added, switched off,
switched on again and skipped. Details opens that night's lines: each person's name and employee
number as they stand now, and what happened to them, or why they were skipped. The page reads the
history when it opens and when the administrator asks for more, never on a timer. It offers no
write: people change only through the night's sync, and roles and PINs are still given on the
roles page. Every outcome and reason 0160 records is worded in English and Arabic, and the
console's tests read both lists from the migration.

## Consequences

- People for the release come from Lazywait instead of being typed in. Roles and PINs are still
  given by hand, one person at a time.
- What Lazywait's `search_employees` answers has not yet been read from a live account: the tool
  declares no output shape. The edge step must check the real fields (the employee number's form,
  and whether both names come) before the pull is switched on.

## Addendum — employee numbers the ERP gives (2026-12-18)

Lazywait's real staff list, read on 2026-12-18, has an employee number for almost nobody, and the
few it has are not digits. So §3's rule skipped everyone, and a night added nobody. The owner
chose, on a decision card that day, **the ERP gives the next free number**.

Migration `20261219610000_lazywait_staff_numbers.sql` (0360) replaces `erp.sync_lazywait_staff()`:

- A new Lazywait employee whose number is missing, not 1 to 10 digits, or already linked to
  another Lazywait employee of the brand is added under the next number free in **900001 to
  999999**: one above the highest held in that range, by anyone, or 900001. Six digits starting
  9 read apart from the numbers typed by hand.
- The line is `added` with reason `employee_number_given`, so the night's list on the Lazywait page
  says whose number came from the ERP. Once 999999 is held, a line is `skipped` with
  `employee_numbers_used_up`, never guessed past.
- Unchanged: a usable Lazywait number is used as it is; one already an ERP person's, not yet
  linked, links to that person; a link keeps its person, and so its number, for good; an
  employee with no name is still skipped; nobody added holds a role or a PIN.
- The number is read under the sync's own locks, so two syncs never give one number. A person
  typed by hand into the range at that same moment is refused by 0011's unique number, and the
  night fails whole, to run again the next night. `erp.next_lazywait_employee_number()` is
  granted to nobody.

§3's "it never guesses" now reads: it never guesses a number from Lazywait's data. A number
Lazywait does not give is the ERP's to give, from its own range. pgTAP `3700_lazywait_staff_numbers_test.sql`.

# ADR-0112 — Licenses and documents: what a facility must hold, when it runs out, and its renewal job

- **Status:** Proposed. Built on ADR-0111's answer (a due item raises its job when maintenance is
  read); whether a license keeps a scanned copy was put to the owner on 2026-12-17
- **Date:** 2026-12-17
- **Requirements:** AST-004 · AST-006 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0054 · ADR-0110 · ADR-0111 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216010300_maintenance_licenses.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 8, gap 29)

## Context

Each branch, the warehouse and the factory hold papers that run out: a trade or municipality
license, a civil defence certificate, health certificates, insurance. The warehouse system kept
none of them; a lapse was found by an inspector. The plan asks for "licenses and documents with
expiry and a renewal job".

## Decision

### 1. A license is a record at one facility, kept by decisions

`erp.maintenance_license_decision` records each license set (recorded, changed, or renewed with
its new expiry), its renewal raised, and its retirement, each row stating the license whole;
`erp.maintenance_license` is the latest (I-8). A license names its kind (trade, municipality,
civil defence, health, insurance, other), a title, its number and issuer where known, the day it
was issued (not after today, nor after its expiry), the day it runs out, and how many days ahead
(0 to 365) its renewal is raised. It stays at its facility and a retired one stays retired,
binding the owner too. A change states the decision it read, `null` for a new one.

A license already run out may be recorded: its renewal is raised at once, urgent.

### 2. Its renewal is raised as a job, once per expiry, when maintenance is read

0102's sweep (ADR-0111 §1) gains a second loop: an active license at an open facility whose
expiry is within its renewal days, and whose renewal has not been raised for that expiry, raises
a job — "Renew: " and its title, saying its number, issuer and expiry, category other, high
priority (urgent once run out), reported by whoever last set the license and given to nobody.
The license keeps the expiry it raised for and the job. Entering the renewed license's new
expiry counts afresh; a unique index holds one renewal per license and expiry. Whether a renewal was
raised is asked of the log, not of the last expiry raised: an expiry moved from A to B and back
to A has had A's renewal already, and is not raised again (found in review).

### 3. Who

As schedules (ADR-0111 §2): the supervisor records, changes and retires a license at its
facility (`maintenance.jobs` approve); whoever reads jobs at a facility reads its licenses.

### 4. Not in this step

- A scanned copy of the paper: put to the owner on 2026-12-17. A copy would be a record beside
  these, as a delivery photo is (ADR-0054).
- A vehicle's registration and insurance belong to the vehicle (gap 30).
- The edge routes and console screens follow.

## Consequences

- No license lapses unseen while anyone opens maintenance: the renewal waits in the
  supervisor's list from its renewal day on.
- db:check holds each license to its latest decision and each renewal job to its license
  (`maintenance-licenses-match-their-decisions`), seeded and after the probes.

## Questions before switch-on

1. Should a renewal also tell the facility's manager, once the bell carries maintenance?
2. Are 30 days ahead the right default for the console's form?

## Verification

- pgTAP `supabase/tests/1030_maintenance_licenses_test.sql` (35 cases).
- db:check: `maintenance-license-guard-triggers-exist`, `maintenance-licenses-match-their-decisions`,
  the log append-only (found by name), and a retry probe on both write routes.

## Addendum, 2026-12-17: licenses on the maintenance edge function

`GET /maintenance/licenses` (at `?facility_id=` or organisation-wide), `GET
/maintenance/licenses/{id}`, `POST /maintenance/licenses/{id}` (record, change or renew) and
`POST /maintenance/licenses/{id}/retire`, as the schedules' routes (ADR-0111's edge addendum).
The license is the path; a set names its `facility_id`; `license_number`, `issuer` and
`issued_on` are stated, `null` where not known, and missing is a 400; `expires_on` is
`'YYYY-MM-DD'`; `renew_lead_days` is a JSON integer. A retry is 409 `already_recorded` on
`maintenance_license_decision_pkey`; a moved stamp is 409 `stale`.

Verified by `supabase/functions/_shared/test/maintenance.test.ts` and
`supabase/functions/_deno/test/maintenance.test.ts`.

## Addendum, 2026-12-17: the console's licenses

`#maintenance/licenses` lists the licenses where the person works, or organisation-wide,
soonest to run out first, each with its renewal job's state; reading it raises a renewal now
due, as the edge does. `#maintenance/licenses/new` records one only for the supervisor AT the
facility worked at (`setsNewSchedule`, the same gate as repeating work); `#maintenance/licenses/{id}`
shows the license, its history and each renewal job, and offers the supervisor "Change or
renew" and "Retire" against the stamp read, one held while the other is in doubt. A renewal is
a change of its day to run out: the next renewal counts from the new day.

Before sending, the console checks 0103's days (`licenseProblem`): the days ahead a whole
number within 0103's 0 to 365, read from the migration by the tests; the day it runs out a
calendar day; the day issued, where typed, not after today (Riyadh's) or the day it runs out.
A license already run out may be recorded. A number, an issuer or a day issued left empty is
sent as `null`. Every 0103 refusal is worded in both languages.

Verified by `apps/console/test/maintenance.test.ts` and `apps/console/test/write.test.ts`.

## Addendum, 2026-12-17: a license's scanned copy (owner answer Q4)

The owner chose (decision card, 2026-12-17 04:33 UTC): a license **may** keep a scanned copy of its
paper, a photo or a PDF, up to three; none is required. Migration 0105 adds
`erp.maintenance_license_copy`:

- **Per version.** A copy belongs to the license as it stood when it was added: the decision in
  force, which the caller states as the stamp it read (`maintenance_license_stale` otherwise). A
  renewal is new paper, so the license as renewed takes up to three copies of its own; the old ones
  stay with the old version and are still listed, marked not current.
- **Who.** Whoever may set the license (approve on `maintenance.jobs` at its facility), one copy at
  a time, never to a retired license; read by whoever reads jobs at the facility.
- **What.** JPEG, PNG or WebP by their signatures, or a PDF (`%PDF-`), 1 byte to 2 MiB — twice a
  delivery photo's room, since a PDF is sent as scanned. A type the bytes do not bear out is
  `maintenance_license_copy_is_a_scan`.
- **Kept for good.** Unlike a delivery photo's 90 days (ADR-0054), a copy records a legal paper:
  never changed, deleted or truncated, binding the owner too.
- **Edge.** `GET /maintenance/licenses/{id}/copies` lists them without bytes;
  `GET .../copies/{copy_id}` answers one whole as base64, only under its own license;
  `POST .../copies` adds one: `copy_id`, `expected_decision_id`, `content_type`, `content_base64`.
  A retry is 409 `already_recorded` on `maintenance_license_copy_pkey`.

Verified by `supabase/tests/1050_maintenance_license_copies_test.sql`, `db:check`
(`maintenance-license-copy-guard-triggers-exist`, and a retry probe),
`supabase/functions/_shared/test/maintenance.test.ts` and the Deno maintenance test.

The console (`apps/console/src/screens/MaintenanceLicenses.tsx`) lists a license's copies on its
page, every version's, the earlier ones marked, and opens one only when asked for: a photo shown,
a PDF offered as a download. The supervisor adds one at a time to an active license while its
version holds fewer than three, against the stamp the page read; a photo is drawn again at most
1600 pixels on its longest side as JPEG, which leaves behind what the camera wrote into it, and a
PDF is sent as scanned. The bytes are checked by 0105's signatures and 2 MiB before sending, and
every 0105 refusal is worded in both languages (`apps/console/test/maintenance.test.ts`).

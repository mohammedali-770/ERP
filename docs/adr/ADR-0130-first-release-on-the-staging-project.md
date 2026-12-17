# ADR-0130 — The first release runs on the staging project, started once clean and never reset

- **Status:** Accepted by the owner, 2026-12-17, one question at a time (§1).
- **Date:** 2026-12-17
- **Requirements:** SEC-012 · SEC-013 · IAM-008 · CAP-P02
- **Related:** ADR-0018 and its addendum of 2026-10-15 · ADR-0025 · ADR-0120 ·
  [`../program/supabase-deployment.md`](../program/supabase-deployment.md) ·
  [`../program/open-questions.md`](../program/open-questions.md) Q-20, Q-24 ·
  `.github/workflows/staging-deploy.yml` ·
  `supabase/migrations/20261217006000_organisation_set_up.sql`

## Context

On 2026-12-17 the owner asked for the first release. What stood that day, read on `main` at
`9f96c5d`:

- Every module's screens worked on `first-taste-erp-staging`, against the synthetic seed.
- **In a database built without the seed, every capability is hidden.** Only the seed opens
  them, as `pilot`. Each module's switch-on was drafted and held (closed PRs #48, #53, #58, #63,
  #68), and none is merged.
- **No production project exists.** This runbook and ADR-0018 placed it about 6 to 8 weeks
  before launch, after Q-20.
- **Only the seed creates the organisation**: the company, legal entity, brand and operating
  unit. A database built without it can hold no facility, item or person.
- `Deploy to staging` reset the project and loaded the seed on every run. The seed's cashiers'
  PINs are in clear in a public repository.
- Q-24 (how sign-in attempts are limited) was accepted open for staging only.

## 1. The owner's answers

Each was asked on a card with a recommended option.

1. **Scope: core operations only.** Release 1 switches on the item, supplier, facility and
   transfer-price masters; stock and lots at the warehouse and factory; stock alerts and the
   bell; purchase orders, approval limits and cash purchases; ordering setup and par levels;
   branch orders and their reports; production and recipes; costing; till sales with the
   nightly Lazywait pull; the home page; people and roles. Payables (module 21), branch stock
   (Wave 3), drivers (Wave 4), teams, messages, requests and the calendar (Wave 7), and
   maintenance (Wave 8) stay built and hidden for later releases.
2. **Real data lives on the staging project**, `olrqvewevfndvqwwkner`, in `eu-central-1`. The
   owner chose this over the recommended new production project. Its organisation is on
   Supabase's Pro plan (read on 2026-12-17), so it has daily backups and is never paused.
3. **Staging is reset once, with no test data, and never again.** After that, a deploy only
   adds the migrations and edge functions `main` has that the project has not.
4. **Q-24: sign-in attempts are limited per source address at the edge, and a keyed hash of
   the address is recorded** with each attempt, so a burst can be traced without keeping
   addresses.
5. **One brand, Spicy Meal**, under one company. Every branch, the warehouse and the factory
   belong to it.
6. **The staff testing packs are run and signed by the people each pack names**, on staging
   with its synthetic data, before the clean start.

## 2. Decision

**The deploy workflow has two modes** (`.github/workflows/staging-deploy.yml`):

- `update`, the ordinary run: `supabase migration list` and `supabase db push --dry-run` in the
  log, then `supabase db push`, then the edge functions. Never `--include-seed`, never
  `--include-all`. A migration on `main` that sorts before one already applied, or one the
  project holds that `main` does not, is refused by the CLI and nothing changes: that is
  drift, and repair stays forbidden (CLAUDE.md §5).
- `clean-start`, once: `supabase db reset --linked --no-seed`, behind its own typed phrase,
  `erase first-taste-erp-staging`. The pull request that follows its one run removes this mode
  from the workflow, **before any real data is entered.** Until then a second run would erase
  whatever had been entered.

**Order of the release:**

1. The packs in scope are run and signed on staging with the synthetic seed, after a
   `test-reset` brings it to `main` (§7).
2. The switch-on migrations, the organisation set-up and the Q-24 limit reach `main`.
3. The owner runs `clean-start` once. The pull request removing it merges.
4. The owner sets up the organisation and bootstraps the first administrator in `psql`, from
   functions only the owner may run, so no real name, tax number or PIN is in the repository.
5. Branches, people, suppliers, items and opening stock are loaded (the Lazywait thread's pulls,
   and the existing imports), and checked by operations.
6. The administrator connects Lazywait and the nightly pull is scheduled.

## 3. Consequences

- **Staging is now where real data lives.** It is no longer a place to try a change. A change
  is proved on the local stack and in CI (`db:check`, pgTAP, the Deno tests) before it merges,
  and reaches real data only when the owner runs `update`. The runbook's rule of "two
  projects, never one promoted in place" (§1) is set aside by the owner's answer 2; a separate
  testing project can be added later without changing this one.
- **SEC-012 now applies to this project the other way round:** no synthetic or test data is
  loaded into it after the clean start, and its real data is never copied to a local stack
  without masking.
- **SEC-013:** the Pro plan's daily backups exist; a restore has not been exercised. That stays
  open.
- **Migrations must keep sorting after what is applied.** Threads hold timestamps ahead of time,
  so one merged late can sort before one already applied; `update` then refuses. The fix is a
  fresh timestamp on that migration, never `--include-all`.
- **The project sits in the same Supabase organisation as the live `spicy-meal-ordering`.** The
  scoped token reaches this project alone; moving it to an organisation of its own (runbook §1)
  is still the durable separation.
- The seed stays, for the local stack and CI only.

## 4. The organisation set-up (0170)

`erp.set_up_organisation()` makes one company, legal entity, brand and operating unit, on a
database that holds no company, and refuses anywhere else. It is granted to nobody, so only
the owner runs it, from `psql`, as `erp.bootstrap_administrator()` is run; the names and tax
number are typed there, never written in this public repository. `db:check` now builds a
database from the migrations alone and sets it up exactly as the runbook says, so the clean
start is proved on every change, not first tried on the real project.

## 5. The sign-in limit (0171, Q-24)

The owner's answer to Q-24 (2026-12-17): limit sign-in attempts per source address at the edge,
and record a keyed hash of the address in the sign-in log. Built as 0171:

- The sign-in function takes the first `X-Forwarded-For` entry (the address Supabase's gateway
  saw) and sends `erp.sign_in()` its HMAC-SHA-256 under `SIGN_IN_SOURCE_KEY`, as 64 hex
  characters. With the key unset or shorter than 32 characters, sign-in answers 503 and calls
  nothing: a limit that silently fell back to none would be worse than an outage the owner sees.
- `erp.sign_in_log` gains `source_hash` (32 bytes) on every new attempt. The address itself is
  never stored, and the key lives only in the edge's environment.
- `erp.sign_in()` now takes the source. Under an advisory lock on it, 20 attempts that were not
  `ok` from one source in the last 15 minutes make the next one `throttled`: recorded with no
  person, answered 429, and no PIN is checked, so a throttled guess neither proves a PIN nor adds
  to that person's five-miss lockout. The per-person lockout (0014) is unchanged.
- The console says "Too many failed sign-ins from this network. Wait 15 minutes, then try again."
  in both languages.

A shared office address counts all its staff's failures together; 20 in 15 minutes is well above
what people mistyping make. Device recording and log retention, Q-24's other options, stay open.

## 6. Switching modules on from the console (0172)

Every module is registered hidden, and before this only the synthetic seed opened one. The five
switch-on migrations written for modules 5 to 9 (PRs #48, #53, #58, #63, #68, all held and closed)
named a pilot facility by its code, which a migration cannot do on the clean start: it runs before
any facility or administrator exists. **The owner chose (2026-12-17) that the administrator
switches each module on, or off, from the console, logged with their name.**

0172 adds three routes over 0010's `erp.decide_capability()`, whose checks it keeps:
`erp.list_capabilities()`, `erp.capability_history()` and `erp.set_capability_state()`, asked on
`platform.capability_admin` (read, write), which only the administrator holds and which is
protected, so the page can never close itself. A switch is one decision at one scope, the
organisation or one open facility, stated against the decision read at that scope (`null` where
there was none), so two administrators never undo each other unseen. Each refusal has a name:
a stale form, a state already in force, a protected capability closed (CAP-P08), a capability
closed while one needing it is open, or opened while one it needs is closed (CAP-P07, both ways).
The `capabilities` edge function and the console's **Modules** page (Set-up menu) carry it; the
page says before sending what a dependency would refuse.

For release 1, after the clean start, the administrator switches **on**, organisation-wide, the
scope the owner chose (answer 1): facilities, items, suppliers, transfer prices, stock (lots go
with it), stock alerts, the bell, purchase orders, purchase limits, cash purchases, ordering
set-up, par levels, branch orders, branch order reports, production (after stock), costing, till
sales and Lazywait, and, since §8, the staff list (`hr.staff`) and staff scheduling
(`hr.scheduling`). Payables, the books, customers, branch stock, deliveries and driver routes,
messages, requests, teams, calendar, maintenance and payroll stay hidden. Each only after its pack
is signed (answer 5).


## 7. A test reset for the packs (2026-12-17)

Answer 6 has the packs run on staging with the synthetic seed, before the clean start. Staging
was last reset at 7e98d4b. Since then `main` gained migrations that sort before ones staging
already holds (payables 005500-005900, calendar 009500-009600, maintenance 010900, and this
release's 006000-006200), so `update` refuses them, as §2 means it to: applied out of order they
would build a database no other was built as. Repair stays forbidden (CLAUDE.md §5).

So the workflow gains a third mode, `test-reset`: `supabase db reset --linked` with the seed, as
every run before 2026-12-17 was, behind its own phrase, `reset first-taste-erp-staging with test
data`. It is run before the packs, and again whenever a later fix must reach staging before the
packs are signed. It is never run after the clean start, and the pull request that follows the
clean start removes it together with `clean-start`. The order in §2 becomes: `test-reset`, the
packs signed, `clean-start`, the pull request removing both.

## 8. After the Spicy Meal merge (2026-12-17)

The owner chose (11:33 UTC, merge planning thread) that release 1 waits for the merge's new look,
so the packs are signed once, on the screens staff will use. The merge (PRs 200 to 220) took the
Spicy Meal ERP's rules where the two systems differed, and four of them change what core packs
expect: stock below zero is recorded with a warning, not refused (ADR-0311); a purchase limit
counts the day's orders to one supplier together (ADR-0301); a recipe is edited in place, its
versions kept underneath (ADR-0312); and an item may carry a barcode, found by a scan (ADR-0300).
The stock, notifications, production, lots, purchase orders and items packs, in both languages,
are brought in line. The merge's new modules (the books, customers, staff and scheduling, and the
payment additions) start hidden; whether any joins release 1 is the owner's to choose, and the
books, customers and payments are finance records, which wait for Q-20 (CLAUDE.md §6). The owner
chose (2026-12-17, card) core operations plus the staff list and schedules: they join release 1
with a pack of their own (`docs/lab/uat/staff-schedules.md` and its Arabic copy, with test files in
`docs/lab/uat/files/`), run as the administrator, who alone holds both, and are switched on from
the Modules page with the rest once it is signed (§6). The books, customers and the payment
additions stay hidden. The order in §2 and §7 stands: `test-reset`, the packs signed,
`clean-start`.

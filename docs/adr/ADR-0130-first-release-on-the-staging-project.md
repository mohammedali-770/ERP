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

1. The packs in scope are run and signed on staging as it stands, with the synthetic seed.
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

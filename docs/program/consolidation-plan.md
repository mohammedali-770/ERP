# One project — merging the warehouse system into the ERP

- **Decided by:** [ADR-0021](../adr/ADR-0021-one-project.md), which supersedes
  ADR-0020
- **Requirements:** MFG-012 · IAM-003 · IAM-006 · PRG-010 · PRG-011 · CAP-P01..P12
- **Blockers:** B-03 · B-10 and B-11 (both re-scoped down) · [Q-20](./open-questions.md) ·
  [Q-22](./open-questions.md) (answered for stock movements on 2026-10-05) · [Q-23](./open-questions.md) · [Q-24](./open-questions.md)
  (before the first deployment). [Q-21](./open-questions.md) was answered on 2026-10-02 by
  [ADR-0023](../adr/ADR-0023-edge-functions-hold-the-erp-credential.md), and the
  edge-layer foundation it called for was built on 2026-10-03
  ([ADR-0025](../adr/ADR-0025-sessions-and-the-edge-layer.md))
- **Status:** approved by the owner 2026-10-01. Phases 1, 2 and 3 are built; Phase 4 began 2026-10-02 —
  4 of 28 steps done; module 1 has 4 of its 6 sub-steps, module 2 has 4, module 3 has 4, module 4 has 4, module 5 has 4, module 6 has 4, module 7 has 4, module 8 has 4 and module 9 has 4, and the first nine modules' staff-testing packs are written.
  Since 2026-10-22, by the owner's direction, a working website comes first: the
  console goes live on staging before module 10 begins, and features are then added
  one at a time ("Decided 2026-10-22", under Phase 4).

Neither system is in production — verified read-only: seven of eight accounts in the
warehouse database are demo accounts, against 18 items, 5 branches and 6 suppliers. So
there is no cutover, no data migration and no parallel-running period, and the
consolidation is a build rather than a migration.

**The target:** one repository (this one), one database (the `erp` schema with every
invariant intact), one application. The warehouse repository and its Supabase project
become read-only reference and are decommissioned at the end.

---

## What comes across, and in what form

| Asset | Treatment |
|---|---|
| Its `docs/SYSTEM.md`, 1182 lines | **The specification.** The most valuable artefact in either repository |
| ~26,900 lines of React/TSX, 39 pages, 59 menu entries, 6 print templates, PWA | **Carried over** module by module, behind a rewritten data layer |
| Bilingual `LanguageContext`, RTL, per-user language | Carried over largely as-is |
| 99 migrations / 54 `public` tables | **Rewritten** into `erp`. Read as a design, not ported |
| 95 `SECURITY DEFINER` RPCs, 236 RLS policies | **Replaced** — this *is* the incompatible security model |
| 18 items, 7 demo users | Discarded. Re-seeded synthetically, which `db:check` already requires |
| 5 edge functions | Judged individually. The employee-number/PIN worker sign-in is a good design and is kept |

The data layer is the seam: components do not care which schema answers them, and the
data layer is the only part bound to `authenticated`-reaches-`public`.

---

## Phase 1 — Foundations

No decisions needed. Everything here is repairing something that is already wrong or
unenforced, and all of it is needed before an application can land safely.

| | Work |
|---|---|
| 1 | **Correct the record** — supersede ADR-0020, re-scope B-10/B-11, rewrite this plan *(this PR)* |
| 2 | **Fix `tools/boundary-check`'s resolver.** It matches `@firsttaste/<directory>` while workspaces publish prefixed names, so a cross-workspace import written as a package name resolves to null and is silently skipped. Every containment claim resting on it is currently false |
| 3 | **`tools/dep-policy`** — make the two-dependency and no-build-step rules mechanical. Stated in `CLAUDE.md:168-171` and `README.md:77-79` — **not** ADR-0001, which states only the no-emit half and as a consequence of rejecting project references, not as a rule. Enforced nowhere, absent from the enforced table, invisible to `boundary-check`, read by no test. Must assert **lockfile shape**, because npm workspaces hoist into one lockfile and nesting does not isolate a supply chain |
| 4 | **Widen `tsconfig.json` include and the test glob together**, so tests under `apps/*/test` and `services/*/test` are both run *and* typechecked — today the globs disagree |
| 5 | **`apps/console`** as a real Vite + React workspace, empty shell, under ADR-0021 §4 |

**Phase 1 is complete.** Two decisions and one constraint were settled while building it:

- **React 18.3 and Vite 5**, matching the ~26,900 lines being carried from the
  warehouse rather than the estate console's React 19. Nineteen's breaking changes
  would mean touching every component before any of them has a test. **Upgrading is a
  separate decision** and is not taken here.
- **`apps/console` carries its own tsconfig**, because `tsconfig.base.json` has
  `lib: ["ES2023"]` with no DOM and `moduleResolution: NodeNext`. `typecheck` is now
  two `tsc` invocations, and `dep:policy` asserts a workspace holding JSX has a project
  of its own — the root include's globs end in an explicit `.ts`, which TypeScript
  matches literally, so they can never cover `.tsx`.
- **Node cannot load `.tsx` at all.** `Unknown file extension ".tsx"` under both
  `--experimental-strip-types` and `--experimental-transform-types`, on v22.22.2. So
  `npm test` cannot render a component, and **every carried module in Phase 4 needs its
  testable logic in `.ts` files**, with a JSX-transforming runner inside `apps/console`
  if components themselves are to be tested. This shapes Phase 4 more than anything
  else settled here.

---

## Phase 2 — The capability registry

The owner's original request, and the mechanism the rest of the plan runs on.

- `erp.capability` and `erp.capability_state` in `erp`, event-sourced,
  projection-stamped per I-8, following `20260920000400_event_log.sql`'s
  grant-**and**-trigger shape so the protection binds the owner too.

> **Built 2026-10-01, and the first precondition was resolved differently from the
> way this plan proposed.** The plan said to fix `erp.event_log.device_id` being
> `not null`. Reading the event log showed that is not a defect to fix: `device_id`,
> `device_seq`, `prev_hash`, `branch_id` and `business_date` are all `not null`,
> `device_seq` is gapless per device, `prev_hash` is a **per-device hash chain**, and
> `actor_type` admits only `('cashier','system','integration')`. That table is the
> **branch runtime's** log by construction, and its twenty fields are a contract with
> `packages/contracts/src/events/envelope.ts`. A central administrative decision has
> no device, no place in any device's chain, no branch and no fitting actor type;
> putting one there needs a sentinel device and a fabricated hash link, which is a
> fiction inside the system of record.
>
> So central decisions got **their own append-only log**, `erp.capability_decision`,
> with the same double protection, and **`erp.event_log` is untouched** — no
> owner-approved migration to the system of record was needed after all. Because the
> decision log is not partitioned, the projection's stamp is a **real foreign key**,
> which `20260921000100` explains the event-log projections cannot have. That is
> strictly stronger than the convention it replaces.
- States `hidden | pilot | enabled | read_only | withdrawn`, **default-deny**: a
  capability with no recorded state is `hidden`, so exposure is always a recorded
  decision.
- `erp.assert_command_admitted()` before any event is minted, default-deny on an
  unmapped `(aggregate_type, event_type)` so a new event type cannot be born
  ungoverned.
- Register `CAP-P01..P12`.

**Three things to resolve first, each a real defect rather than a registry concern:**

1. **`erp.event_log.device_id` is `not null`.** A capability change is a central
   decision with no device. The ERP's own log cannot currently record one.
2. **Both hardcoded assertion lists** in `tools/db-check/src/assertions.ts` enumerate
   four table names literally — `projection-stamp-is-mandatory` and
   `projection-stamp-resolves-to-a-real-event`. A fifth projection passes both while
   proving nothing. Add the table to both, **plus a `has_column` assertion**, because
   the stamp check tests nullability and not existence.
3. **`tools/db-fixtures`' reset list** needs the new table in the same PR as its pgTAP
   suite, or write fixtures leak between cases.

**The control case is the deliverable, not the feature.** A fixture that sets a
capability `hidden` and proves a write is **refused by the database** — not merely
absent from a menu. A registry whose control passes has proved nothing.

---

## Phase 3 — Identity and the shell

One identity model, `erp`-native, replacing `profiles.role` read through
`private.current_user_role()`. The branch-worker flow — employee number plus a bcrypt
PIN, lockout after five misses, unknown numbers answering identically — is a sound
design and is rebuilt rather than reinvented, behind the ERP's privilege model.

`navigation.tsx`'s six-role, 59-entry menu is carried over and driven by the registry,
so a `hidden` capability simply has no entry — with the database refusal behind it, per
`CAP-P04`.

> **Built 2026-10-02** — [ADR-0022](../adr/ADR-0022-identity-and-authentication.md),
> `supabase/migrations/20261002000100_identity.sql`, `apps/console/src/navigation.ts`.
> Scope as the owner set it: identity in the database and the shell's logic, **no live
> sign-in**, and the PIN flow proposed as `IAM-P01..P08` rather than read into IAM-001.
>
> - **The warehouse design was kept nearly constant for constant** — six-digit PIN,
>   bcrypt at cost 10, five misses lock for fifteen minutes, and unknown numbers
>   counted in their own table so the answer, the countdown, the lock and the time
>   taken all match a wrong PIN. The current warehouse copy was read for this; an older
>   two-commit clone on the same machine has none of it.
> - **Not carried: "View as".** The warehouse's preview changes only the screen and
>   runs actions with the administrator's rights. CAP-P11 forbids that; the console's
>   preview makes nothing writable, and making the *database* refuse a preview's writes
>   waits on sessions, which wait on Q-21 (since answered: ADR-0023).
> - **The menu is one list, not six.** The warehouse keyed 59 entries by role, writing
>   the same page out under several roles. Each entry now names a capability and an
>   action; a role is a set of permissions.
> - **Three things went further than planned**, each because the plan's version would
>   have been decoration: `erp.decide_capability()` now asks whether its actor may
>   administer capabilities; the two protected platform capabilities and the
>   `administrator` role moved from the seed into the migration, because a real
>   database needs them before anyone can decide anything; and the identity log grants
>   the runtime **no** direct INSERT, unlike 0010's. (0025 took 0010's back on
>   2026-10-16: it had stood unused, and no check asked about INSERT.)
> - **Two defects found and closed.** `0002`'s default privileges gave `erp_read`
>   SELECT on every new table, which would have included the PIN hash; and **every
>   `erp` function had been executable by PUBLIC since `0002`**, because a per-schema
>   revoke cannot undo PostgreSQL's global default — so the reporting role could call
>   `erp.decide_capability()`. Both are revoked and both now have a `db:check`
>   assertion.
> - **Q-21 is the open end.** Nothing names what holds the `erp_app` credential, and
>   PostgREST cannot be the ERP's API because `authenticated` reaches nothing in `erp`.
>   Phase 4's data layer cannot be written until that is decided.
>
> *Answered 2026-10-02 by [ADR-0023](../adr/ADR-0023-edge-functions-hold-the-erp-credential.md):
> edge functions hold `erp_app`. The data layer now waits on the edge-layer foundation,
> not on a decision.*
>
> **The foundation, built 2026-10-03** — [ADR-0025](../adr/ADR-0025-sessions-and-the-edge-layer.md),
> `supabase/migrations/20261003000100_sessions.sql`, `supabase/functions/`. Sessions
> issued by `erp.sign_in()` over `verify_pin()`, held only as a hash, ended at twelve
> hours or thirty minutes idle (the owner's numbers); every attempt recorded; revocation
> gated and recorded; the `erp_edge` login role; and sign-in, session and sign-out
> functions in which `withSession` supplies the actor, so a caller cannot name one. CI
> signs in through `erp_edge` with the real driver. **Not done:** nothing is deployed,
> the edge runtime itself and the hosted pooler are first exercised at the first
> approved deployment, and the console has no sign-in screen yet — that belongs to the
> console-layout residual below.

---

## Phase 4 — Modules, in dependency order

> **Re-scoped 2026-10-02, from a complete mapping of the warehouse system.** The list
> this section used to carry had 11 modules. Mapping every table (60), live database
> function (136), page (33) and edge function (5) of the current warehouse copy onto
> modules — each assigned exactly once, checked by script — gives **22**. Nine are not
> in the old list at all, including the warehouse's core workflow, **branch orders**;
> two old modules split in two; raw materials folded into items by the owner's
> decision; and the old order had two dependency errors.

### Decided 2026-10-22: a working website first, then one feature at a time

The owner's direction: get the website working, then add features step by step,
rather than building every module before anything runs. Nine modules have their
database layer, tests, data layer and screens, and none runs anywhere a person can
open it. So, before module 10:

1. **The console goes live on staging first.** The deploy workflow, the console's
   Vercel settings and the owner's setup are in
   [`supabase-deployment.md`](./supabase-deployment.md), "Staging, as built". Once the
   owner has done that setup:
   - `first-taste-erp-staging` is rebuilt from `main` with the synthetic seed;
   - its twelve edge functions are deployed;
   - the console signs in against them from its Vercel address.

   The seed opens the nine built modules' capabilities as `pilot`, organisation-wide,
   so each can be used there with test data. That is what "working" means here:
   signed in at the live address, with every built screen answering.
2. **Then one feature at a time, each checked on the live site before the next.**
   - A step still lands on `main` by pull request, with the checks under
     "Verification" below.
   - It then reaches staging by the owner's run of `Deploy to staging`.
   - After that run, the administrator's PIN is set again: the run's reset erases it
     ("Staging, as built", item 7). Until then only the seeded cashiers can sign in,
     and a branch worker only reads, at their branch.
   - It is tried there before the next step starts.

   The six steps in "Each module, every time" are unchanged. What changes is that
   each step reaches the live site as it lands, not at the end of the programme.
3. **Staging is not real use.** It holds synthetic data only (SEC-012). Before real
   use, at least these are needed:
   - **The production project**, created as ADR-0018 says, and not before ADR-0002 and
     [Q-20](./open-questions.md) are settled.
   - **A way for a real database to get its organisation.** Today only the seed
     creates a company, brand or operating unit, so a real database could hold no
     facility and no item. This is not yet an open question.
   - **Each module's switch-on (step 6)**, items first, since every held pilot needs
     them.
   - **[Q-24](./open-questions.md) answered**, before the sign-in function serves real
     staff.

### Progress

| | Steps | Done |
|---|---|---|
| Phases 1–3 — foundations | 3 | 3 |
| Phase 3 residuals — the API layer and sign-in; the console's layout, Arabic/RTL, print and offline support | 2 | 2 — the API layer and sign-in, 2026-10-03. The console's layout and Arabic/RTL came with module 1's screens on 2026-10-04; print came on 2026-12-16 (a purchase order, its goods received notes, a branch order and its delivery note, in either language, from `apps/console/src/print.ts`); offline support came the same day: every screen says when the browser has no connection, nothing is queued or sent on its own, and a service worker keeps the console's own page and files so a reload without a connection still opens (`apps/console/src/offline.ts`, `apps/console/public/sw.js`; [ADR-0021](../adr/ADR-0021-one-project.md)'s addendum of 2026-12-16) |
| Phase 4 — modules | 22 | 0 — module 1 has 4 of its 6 sub-steps, module 2 has 4 (its database layer, tests, data layer and screens), module 3 has 4 (its database layer, tests, data layer and screens), module 4 has 4 (its database layer, tests, data layer and screens), module 5 has 4 (its database layer, tests, data layer and screens), module 6 has 4 (its database layer, tests, data layer and screens), module 7 has 4 (its database layer, tests, data layer and screens), module 8 has 4 (its database layer, tests, data layer and screens), module 9 has 4 (its database layer, tests, data layer and screens) |
| Phase 5 — decommission | 1 | 0 |
| **Total** | **28** | **5 — about 18%** |

By warehouse functionality actually carried, it is near **0%**: about 23,800 lines of
warehouse application code are still to come across, and 3 of its 60 tables have an
ERP counterpart (Phase 3). Phases 1–3 built what the modules sit on.

### Decided 2026-10-02

- **[ADR-0023](../adr/ADR-0023-edge-functions-hold-the-erp-credential.md): edge
  functions hold the `erp_app` credential.** This answers Q-21, which gated every
  module's data layer, screens, staff testing and promotion. The edge-layer foundation
  — login role, connection, sessions from `erp.verify_pin()`, actor resolution — comes
  before the first module's data layer.
- **One item master with a type** (INV-002), not the warehouse's separate `items` and
  `raw_materials` tables. Raw materials stop being a module of their own.

### The modules

Sizes are the warehouse's own: source lines of its screens and logic, and its tables.

| # | Module | Warehouse size | In the old list? | Notes |
|---|---|---|---|---|
| 1 | **Items and units** — every INV-002 kind, units, conversions | 1,109 lines · 3 tables | Yes | Raw materials fold in here. Sets the conventions every later table copies. **Database layer, tests, data layer and screens built** — [ADR-0024](../adr/ADR-0024-item-master-and-units.md) and its two 2026-10-04 addenda; staff testing (its [UAT pack](../lab/uat/items.md) is written) and switch-on remain, [process mapping](../estate/process-mapping-items-and-units.md) |
| 2 | Suppliers | 367 · 1 | Yes | Same place as before. The item–supplier link — the warehouse's `raw_materials.supplier_id`, now naming a conversion — lives here, not on the master, so items no longer depend on suppliers: the old order's second dependency error. **Database layer, tests, data layer and screens built** — [ADR-0026](../adr/ADR-0026-suppliers.md) and its addenda, [process mapping](../estate/process-mapping-suppliers.md); staff testing (its [UAT pack](../lab/uat/suppliers.md) is written) and switch-on remain |
| 3 | Item pricing — internal transfer prices | 246 · 1 | Split out | Money as integer minor units, with history and an effective date (I-7). **Database layer, tests, data layer and screens built** — a price per pack, from a moment, never backdated, over HTTP as the `transfer-prices` edge function and set from the console; [ADR-0027](../adr/ADR-0027-transfer-prices.md), [process mapping](../estate/process-mapping-transfer-prices.md); the staff-testing pack is written ([`transfer-prices`](../lab/uat/transfer-prices.md), en + ar) and waits on the owner's five answers and a session; switch-on remains |
| 4 | **Branches** — and the geofence that places a branch worker | 468 · 1 | **No** | `erp.facility` made a master. **Database layer, tests, data layer and screens built** — closed, never deleted; an area per branch; and, by the owner's decision of 2026-10-05, a worker is assigned to their branch and the area is a check at order time, not what places them ([ADR-0028](../adr/ADR-0028-facilities-and-branch-areas.md), IAM-P11, [process mapping](../estate/process-mapping-facilities.md)); over HTTP as the `facilities` edge function and kept from the console; the staff-testing pack is written ([`facilities`](../lab/uat/facilities.md), en + ar) and waits on the owner's six answers and a session; switch-on remains |
| 5 | Stock and movements | 1,834 · 4 | Yes | **Moved before purchasing**: receiving a PO writes stock. **Database layer and tests built** — a ledger at each warehouse and factory, the balance its sum, posted through one seam every later module uses; by the owner's decisions of 2026-10-05, negative stock refused unless overridden with a reason, no second approval, a movement's business day the facility's calendar date, stock per facility ([ADR-0029](../adr/ADR-0029-stock-ledger.md), INV-P01, INV-P02, [process mapping](../estate/process-mapping-stock.md)); no branch holds stock until Q-06 is answered. **Data layer built** (2026-10-06): the `stock` edge function, every route naming its facility, quantities as decimal text. **Screens built** (2026-10-06): balances, an item's stock card, a decision with Reverse, and the movement and count forms, at a warehouse or factory only; staff testing (its [UAT pack](../lab/uat/stock.md) is written) remains. **Switch-on drafted and held** (2026-10-06): a pilot at the central warehouse alone, by migration, kept in closed PR #48 and reopened only once the pack is signed, operations signs off the process mapping and module 1 is switched on |
| 6 | **Notifications** — the in-app bell | 302 · 3 | **No** | Web push needs owner approval (`CLAUDE.md` §4) and ships off. **Database layer and tests built** (2026-10-06) — by the owner's decisions of that day, the in-app bell only, no push; a notification goes to whoever can open what it is about at the facility it happened at, decided then and asked again when read; ids and quantities only, never names; read once, kept 90 days, then deleted; and the first producer, stock taken below zero by an override, told to that facility's readers of stock at the balance it left ([ADR-0030](../adr/ADR-0030-notifications.md), SUP-P01 to SUP-P03, [process mapping](../estate/process-mapping-notifications.md)). **Data layer built** (2026-10-06): the `notifications` edge function, a page ending before a `seq` sent as text, and marking all only when the body says so. **Bell built** (2026-10-06): in the console's top bar, its count asked only on the person's own doing (never on a timer, which would hold a session open past its idle end), a page that marks read and opens a notification at the facility it happened at. Staff testing (its [UAT pack](../lab/uat/notifications.md) is written, 2026-10-06) remains. **Switch-on drafted and held** (2026-10-07): a pilot at the central warehouse alone, by migration, kept in closed PR #53 and reopened only once the pack is signed, operations signs off the process mapping, and stock is switched on at the same warehouse first |
| 7 | Stock alerts | 206 · 0 | Split out | **Database layer and tests built** (2026-10-07) — by the owner's decisions of that day, a minimum only, per item per warehouse or factory, a decision with who, when and why, entered in a pack; every item at or below its minimum listed; and the bell's second kind, rung once per drop (from above the minimum to at or below it), told to whoever may read stock alerts at that facility, the person who moved the stock included ([ADR-0031](../adr/ADR-0031-stock-alerts.md), INV-P03, SUP-P04, [process mapping](../estate/process-mapping-stock-alerts.md)). **Data layer built** (2026-10-07): the `stock-alerts` edge function, every route naming its facility, quantities as decimal text, and a set stating the stamp it read, `null` only for an item that never had a minimum. **Screens built** (2026-10-07): a Stock alerts entry listing what is low at the warehouse or factory worked at, an item's minimum and its history with Set and Clear, the bell's second kind, and a link from the stock card. **Staff testing pack written** (2026-10-07): [`stock-alerts`](../lab/uat/stock-alerts.md), en + ar, every figure run in a browser first, waiting on the owner's seven answers and a session. **Switch-on drafted and held** (2026-10-07): a pilot at the central warehouse alone, by migration, kept in closed PR #58, after items organisation-wide and stock and the bell there, and only once the pack is signed and its five preconditions hold (ADR-0031's step 6 addendum) |
| 8 | Purchase orders and receipts | 3,124 · 7 | Yes | Commitments in money, no payment. **Database layer and tests built** (2026-10-07) — by the owner's decisions of that day, one order per receiving warehouse or factory, from one supplier, for packs it supplies; a price per pack in halalas and one VAT rate, a commitment only; approved within a limit per facility compared before VAT, or by someone holding approve who did not raise it; and receipts as stock decisions through module 5's seam, never more than is still to come, reversed whole once through the order ([ADR-0032](../adr/ADR-0032-purchase-orders.md), PRC-P01, PRC-P02, INV-P04, [process mapping](../estate/process-mapping-purchase-orders.md)). **Data layer built** (2026-10-07): the `purchase-orders` edge function, every route naming its facility, the decision named by its path, quantities as decimal text and amounts as whole halalas. **Screens built** (2026-10-07): the list, a new order whose figures before sending are 0023's own, an order's page offering only the decisions 0023 would take — never approval of one's own order — receipts and their reversal from the order, and the facility's approval limit. **Staff testing pack written** (2026-10-07): [`purchase-orders`](../lab/uat/purchase-orders.md), en + ar, every figure run in a browser first, waiting on the owner's thirteen answers and a session. **Switch-on drafted and held** (2026-10-07): a pilot at the central warehouse alone, purchase orders and their approval limit, by migration, kept in closed PR #63, after items and suppliers organisation-wide and stock there, and only once the pack is signed and its six preconditions hold (ADR-0032's step 6 addendum) |
| 9 | **Ordering setup** — cut-off times, par levels | 361 · 2 | **No** | **Database layer and tests built** (2026-10-08) — by the owner's decisions of that day, one supplying warehouse or factory per item, organisation-wide; one cut-off per supplying facility, in its own time zone, that moves an order placed at or after it to the next day, never refusing it, the day fixed when the order is first placed; and a par per branch per item, entered in a pack and kept in the base unit, set from the facility that supplies the item, a branch's staff reading only their own ([ADR-0033](../adr/ADR-0033-ordering-setup.md), INV-P05 to INV-P07, [process mapping](../estate/process-mapping-ordering-setup.md)). Module 10 dates its orders through the seam `erp.order_day()`. The approval limits are module 8's. **The invoice-tolerance section is not built here:** its only reader is supplier-invoice matching, payment-adjacent, so it moves with that matching into frozen module 21 and stays hidden. **Data layer built** (2026-10-08): the `ordering-setup` edge function, what a setting is about named in its path, a cut-off as `'HH:MM'` text, a par as decimal text, and a par write stating where it is set from. **Screens built** (2026-10-08): item sources set organisation-wide, a cut-off changed only at its own facility, and pars set from the facility that supplies the item or organisation-wide, a branch's staff reading only their own. **Staff testing pack written** (2026-10-08): [`ordering-setup`](../lab/uat/ordering-setup.md), en + ar, every figure run in a browser first, waiting on the owner's ten answers and a session. **Switch-on drafted and held** (2026-10-13): a pilot organisation-wide, item sources, cut-offs and par levels together, by migration, since a source is set only organisation-wide and a pilot at named facilities could neither set nor read a par organisation-wide; kept in closed PR #68, after items organisation-wide, and only once the pack is signed, Q-29 and Q-30 are answered, and its seven preconditions hold (ADR-0033's step 6 addendum) |
| 10 | **Branch orders** — branches ordering from the warehouse and factory | 4,128 · 4 | **No** | **The largest module.** `erp.orders` is already the POS sales projection, so it is `erp.branch_order` (INV-014: replenishment). **Database layer and tests built** (2026-12-15) — by the owner's decisions B1 to B7 of that day: stock leaves the supplier on dispatch, not on approval; a shortage on receipt goes back into the supplier's stock and damage is the sender's loss; nothing changes after dispatch, only reversals; the whole branch sees its orders; the position is checked only when acting at the branch, and no distance is kept; the supplier may reduce, raise or add when approving. One waiting order per branch and supplier, numbered in the supplier's day, dated by `erp.order_day()`, every line priced at the moment it was placed; a receipt states every line sent ([ADR-0034](../adr/ADR-0034-branch-orders.md), INV-014, INV-016, [process mapping](../estate/process-mapping-branch-orders.md)). **Not built here:** the bell's producers (waiting on the owner's wording, ADR-0034 question 4), a branch's stock (Q-06), charging the branch (module 16, frozen), suggested and automatic orders (INV-015), and the delivery note's lot lines, which module 14 owns. **Data layer built** (2026-12-15): the `branch-orders` edge function, the decision and the order in the path, every write stating where it acts from, a position stated whole as decimal text or null, and a line carrying only its pack and quantity. **Screens built** (2026-12-15): one list and one order page, which offer each side only what 0026 lets it do in the order's state. Orders are placed at a branch or organisation-wide, from priced packs alone. The phone's position is read only when acting at the branch, and never kept. A receipt asks only what did not arrive and what was damaged, compared exactly. **Staff testing pack written** (2026-12-15): [`branch-orders`](../lab/uat/branch-orders.md), in English and Arabic. Every figure was run in a browser first. It evidences INV-P08 and INV-P09, proposed with it, and IAM-P11 at a branch, and waits on the owner's twelve answers and a session with staff. |
| 11 | **Branch delivery confirmation** — received, short, damaged | 279 · 0 | **No** | INV-016. **Delivered by module 10** (2026-12-15): the warehouse's `BranchDeliveries.tsx` listed a branch's dispatched orders and recorded short and damaged per line from inside its area, which is module 10's receipt — every line stated, at the branch, the position only confirming the person is there (ADR-0034 §6, B2, B5) — and its screens. Nothing is built of its own ([ADR-0035](../adr/ADR-0035-branch-order-reports.md), Context; [process mapping](../estate/process-mapping-branch-order-reports.md)) |
| 12 | **Branch order reports** — monthly summary, customer overview | 514 · 0 | **No** | **Database layer and tests built** (2026-12-15) — by the owner's decisions R1 to R4 of that day: an order counts on the day its standing receipt was made, in its supplier's time zone; what counts is sent less short less damaged, at each line's own price; a report right of its own, read organisation-wide or at the supplying warehouse or factory, never at a branch; and the screens download what they show as CSV. Two routes, a summary per branch, supplier, item and pack and an overview per branch, over 1 to 366 days ([ADR-0035](../adr/ADR-0035-branch-order-reports.md), RPT-P01, [process mapping](../estate/process-mapping-branch-order-reports.md)). **Data layer built** (2026-12-15): the `branch-order-reports` edge function, a period stated as two `'YYYY-MM-DD'` days and never defaulted, quantities as decimal text and values as whole halalas. **Screens built** (2026-12-15): one page, by item or by branch, over a month or chosen days worked out in Riyadh, with totals in BigInt, a notice for lines priced at nothing, and a CSV of what is shown, UTF-8 with a byte-order mark. **Staff testing pack written** (2026-12-15): [`branch-order-reports`](../lab/uat/branch-order-reports.md), run by the accountant with the warehouse manager, every figure run first in a browser; seven questions for the owner. The switch-on remains |
| 13 | **Recipes and production** — versioned, multi-level recipes; batches recorded against them | 825 · 5 | Yes | **Database layer and tests built** (2026-12-15) — by the owner's decisions P1 to P4 of that day: a recipe is a version, fixed once set, in force from a moment and never backdated, withdrawn only before it; recipes nest over raw, semi-finished and packaging items and never contain themselves, even when two are set at once; a batch is recorded at a factory by the version in force when it was made, every recipe item stated as used, `0` where none was, with what the recipe expected kept beside it; and a batch is one stock decision of kind `production`, reversed only through its batch ([ADR-0036](../adr/ADR-0036-recipes-and-production.md), MFG-003, MFG-005, MFG-006, MNU-011, [process mapping](../estate/process-mapping-recipes-and-production.md)). **Not built here:** lots and shelf life (module 14), the daily sheet (module 15), costing (module 16), the production plan, and production orders with approval (MFG-002). **Data layer built** (2026-12-15): the `production` edge function, nine routes; a recipe write states a factory or `null`, a batch always its factory; lines carry only a pack and a quantity as decimal text; a moment carries its offset; a period of batches is two calendar days, never defaulted. **Screens built** (2026-12-16): recipes at a factory or organisation-wide, batches at a factory; a version set from now or ahead and withdrawn only before its moment; a batch started from the recipe in force at its moment, what was used kept beside what was expected, and reversed whole. **Staff testing pack written** (2026-12-16): [`production`](../lab/uat/production.md), run by the factory manager, with an Arabic copy; the module is switched on only once it is signed |
| 14 | **Factory lots** — lots, expiry, FEFO, write-off | 277 · 2 | **No** | **Database layer and tests built** (2026-12-16), under the owner's decisions L1 to L4 of that day ([ADR-0037](../adr/ADR-0037-lots-and-expiry.md), INV-004, INV-012, MFG-007, MFG-008, [process mapping](../estate/process-mapping-lots-and-expiry.md)). Lots are kept at every warehouse and factory, for what is bought and what is made. A purchase receipt line states the expiry on its label. A batch's lot expires on its day plus the item's shelf life, from a lot rule set per item as a recorded decision. Every movement is allocated inside 0020's seam, first expiry first out, and each lot taken is recorded. Nothing expired is dispatched or used in a batch; it is written off from its lot. A return goes back to the lots its dispatch took. The lots hold the stock above zero. **The bell's expiry alerts built** (2026-12-16, step 1b): the bell sweeps when it is read, telling whoever reads a facility's stock and items of a lot due within its warning period and again when it has expired, once per lot and stage. **Data layer built** (2026-12-16, step 2): the `lots` edge function reads a facility's lots and a lot's story, and sets and clears an item's rule, named in the path and stated against its stamp; a write-off line may name its lot, and a purchase receipt line states its expiry as calendar text. **Screens begun** (2026-12-16, step 3a): an item's stock card lists its lots with their history, a write-off may name its lot, a purchase receipt line takes the label's expiry, and the bell words and opens due and expired lots. An item's expiry rule is set, changed and cleared on its page (step 3b). **Staff testing pack written** (2026-12-16, step 5): [`lots`](../lab/uat/lots.md), run by the warehouse manager with the administrator and the factory manager, with an Arabic copy; it evidences INV-004 and INV-012, and the module is switched on only once it is signed. **No switch-on of its own** (owner, 2026-12-17): lots ask stock's and items' rights, so they go on with those, and the stock switch-on now waits on the lots pack too ([ADR-0037](../adr/ADR-0037-lots-and-expiry.md) switch-on addendum) |
| 15 | **The daily factory sheet** — cash purchases, and the day read from the ledger | 1,276 · 8 | Yes | **Database layer and tests built** (2026-12-16), under the owner's decisions D1 to D3 of that day ([ADR-0041](../adr/ADR-0041-cash-purchases-and-the-day.md), PRC-006, INV-006, PRC-P03, [process mapping](../estate/process-mapping-daily-factory-sheet.md)): the sheet is cash purchases and a day summary, not the warehouse's draft submitted once. A cash purchase is a stock receipt with no order, from an active supplier, in any pack of an active item, at any warehouse or factory, with what was paid per line in halalas; it moves stock at once and is reversed only through its own route. The day is read per item from the ledger: opening, what moved by kind, closing. Production, waste and write-offs stay their own modules'. Recording what was paid pays nothing, so the freeze is not touched; ADR-0041 asks the owner to confirm. **Data layer built** (2026-12-16): the `cash-purchases` edge function, five routes; a purchase names its facility, its lines carry a pack, a quantity as decimal text, what was paid in whole halalas and the label's expiry; a period is two calendar days and the day one, never defaulted. **Screens built** (2026-12-16): cash purchases list, record form, purchase page with reverse, and the daily sheet (ADR-0041's step 3 addendum). **Staff testing pack written** (2026-12-16): [`cash-purchases`](../lab/uat/cash-purchases.md) and its Arabic copy, evidencing PRC-P03, with six questions for the owner before the session. **Not done yet:** the owner's answers, the session, and switching it on |
| 16 | **Costing and valuation** — what each item's stock is worth | 511 · 1 | Yes | **Database layer and tests built** (2026-12-16) — by the owner's decisions C1 to C3 of that day: moving average per warehouse or factory and item, kept as a value in whole halalas; a purchase at its order's price before VAT, a batch at what it used, a shortage returned at what its dispatch took; stock with no price listed as having no cost until the accountant sets one per pack, with a reason. Costs are pulled by a sweep when read, so `erp.post_stock()` is untouched ([ADR-0042](../adr/ADR-0042-costing-and-valuation.md), INV-019, INV-P11, [process mapping](../estate/process-mapping-costing.md)). Who reads and sets costs (C4) was answered the same day: the accountant corrects, the general manager reads, as built. **Not built here:** charging a branch and the journal (frozen). **Step 1b built** (2026-12-17): recipe cost at a factory's averages, food cost % against the branch transfer price (the owner's choice that day) and a factory's usage past its recipes in money, two reads in 0130 with their edge routes and two views on Stock value at a factory (ADR-0042's step 1b addendum). **Data layer built** (2026-12-16): the `costing` edge function, three routes; a price per pack crosses as whole halalas in a JSON integer, never text or a fraction; a cost set names its facility and states the cost it read, `null` only where the item never had one; a cost card is read at a named warehouse or factory. **Screens built** (2026-12-16): a stock value page at a warehouse or factory or organisation-wide, with the items that have no cost marked and listed alone, and a total; an item's cost card and the accountant's cost per pack, typed in riyals, only at its warehouse or factory. **Staff testing pack written** (2026-12-16): [`costing`](../lab/uat/costing.md), run by the accountant, with an Arabic copy; every figure was run in a browser first. It evidences INV-P11 and waits on the owner's answers A to E and a session with staff |
| 17 | **Data import** — opening master data and opening stock | 295 · 0 | **No** | Needed precisely because nothing is migrated. Items and suppliers already come in from a file (modules 1 and 2), so the module is **opening stock**. **Database layer and tests built** (2026-12-16) — by the owner's decision O1 of that day, an item that expires is refused by name until an opening can state an expiry per lot, done with module 14. One import is one count through 0020's seam, by item code and pack, every failing line named at once and nothing saved unless all pass, the file's name and SHA-256 kept with it ([ADR-0038](../adr/ADR-0038-opening-stock-import.md), [process mapping](../estate/process-mapping-opening-stock.md)). **Data layer built** (2026-12-16): `POST` and `GET /stock/openings` on the `stock` edge function, a row carrying only its line, code, pack and quantity as text. **Screens built** (2026-12-16): an Import opening stock page under Current stock, the file's SHA-256 taken in the browser, every failing line shown, and the imports made at the facility listed. **Staff testing pack written** (2026-12-16): [`opening-stock`](../lab/uat/opening-stock.md), in English and Arabic, evidencing INV-P10; the import is switched on once it is signed |
| 18 | POS import | 496 · 4 | Yes | **Moved before the frozen three**: it depends on none of them. **Database layer and tests built** (2026-12-16), on the eight recommendations S1 to S8 put to the owner that day, whose answers and a sample export are awaited ([ADR-0039](../adr/ADR-0039-till-sales.md), INV-010, POS-P01, [process mapping](../estate/process-mapping-till-sales.md)). The accountant imports Lazywait's export by hand; every row names a branch the person matched, or its branch is left out and recorded; amounts are kept without VAT in halalas; a day imported again stands on the later file and the earlier is kept; a till product is mapped to our items in packs, from a sale day, so a month keeps its own mapping; and what a branch's sales should have used is read beside what it received, in quantities. **Sales move no stock** (Q-06); the owner answered all eight on 2026-12-16, and asked for deduction to be designed for and kept off (ADR-0039 §7). **Edge routes built** (2026-12-16): the `till-sales` function, step 2. **Screens built** (2026-12-16): sales by branch with each branch's products and usage, a file upload that matches or leaves out every branch the file names, and each product's mappings from a sale day, organisation-wide only. **Staff testing pack written** (2026-12-16): [`till-sales`](../lab/uat/till-sales.md), en + ar, run by the accountant with the warehouse manager, every figure run first in a browser against a scratch database; six questions for the owner. **Not built yet:** the switch-on, a sample Lazywait export to confirm the column matching, and valuing the comparison (module 16) |
| 19 | **Home dashboards** | 1,184 · 0 | **No** | **Database layer and tests built** (2026-12-16), on H1 as the owner chose it that day ([ADR-0040](../adr/ADR-0040-home-cards.md), RPT-P02, [process mapping](../estate/process-mapping-home-dashboards.md)): one home, not five role homes, made of cards, each shown only to someone who may open what it counts at the facility worked at, and asked exactly as the page it links to asks. Branch orders waiting, approved and sent; purchase orders waiting and receiving; stock at or below its minimum; lots due and expired; today's batches; the month's receipts and their value; items a branch cannot order; and, on the owner's answer that day, orders placed today and items no warehouse or factory supplies. Counts only, read when asked, never on a timer; nothing kept, no capability of its own. **Data layer built** (2026-12-16): the `home` edge function, one read, the facility worked at in its query and the month stated as its first day or left out, never the edge's UTC one. **Home built** (2026-12-16): the console lands every signed-in person on it, one card per thing waiting, each a link to its list, read when opened, on a change of facility and on Refresh, never on a timer. **Staff testing pack written** (2026-12-16), in English and Arabic (`docs/lab/uat/home.md`), with the owner's questions A to E; the menu's first entry is now Home, so the home is reached again from every page. The owner answered all five questions on 2026-12-16. **Not done yet:** the session with staff |
| 20 | Month close | 571 · 3 | Yes | **Hidden until Q-20** — to be built in the gap plan's waves 5 and 6; recording and approving only, no provider (`CLAUDE.md` §6, 2026-12-16) |
| 21 | Supplier invoices and payments | 808 · 4 | Yes | **Hidden until Q-20** — to be built in the gap plan's waves 5 and 6; recording and approving only, no provider (`CLAUDE.md` §6, 2026-12-16). **Finance foundation and supplier invoices' database layer built** (2026-12-16): one ADR for all of finance — whole halalas, every record a decision, nothing sent to a bank or provider, organisation-wide, nobody approving what they recorded ([ADR-0060](../adr/ADR-0060-finance-foundation-and-supplier-invoices.md)); an invoice against one order with received goods, checked for quantity, price, VAT and total as it is recorded, a repeated number stopped, differences waiting for a second person (migration 0050, pgTAP 500). Edge function and screens next; who approves is the owner's question 1 |
| 22 | Accounting export | 259 · 1 | Yes | **Frozen** — built, stays hidden. FIN-001 requires native accounting, so this is a bridge at most |

### Each module, every time

1. Schema in `erp`, written fresh from the warehouse's design — through the process
   mapping MFG-012 requires, not copied
2. Data layer, as edge functions (ADR-0023)
3. UI carried over
4. Tests — the module's first, since it arrives with none
5. A UAT pack where real staff touch it
6. **Then** promoted off `hidden`, by a capability decision registered in a migration
   — not by the synthetic seed, which is where `inventory.stock`, `factory.production`
   and `finance.month_close` live today — and only after operations has signed off the
   module's process mapping (MFG-012). Nothing enforces that sign-off yet
   ([Q-23](./open-questions.md)), so the promoting PR states who approved it, and when

Steps 1 and 4 could run ahead of the edge-layer foundation; 2, 3, 5 and 6 could not.
The foundation is built (2026-10-03), so step 2 can now begin: each module's functions
wrap their handlers in `withSession` and pass `session.personId` as the actor
(ADR-0025).

**Payment-adjacent modules stay `hidden`** — supplier invoices, supplier payments,
month close, accounting export, and the supplier-invoice tolerance, which module 9 leaves to
module 21 with the matching that reads it (ADR-0033 §9) — while
Q-20 is open. Since 2026-12-16 `CLAUDE.md` §6 freezes only payment providers, live bank
connections and refund execution, so these modules may be built (waves 5 and 6 of the
gap plan) but are switched on for real data only once Q-20 is settled.

### Carried into every module

- **Money is integer minor units with an explicit currency**, the ERP's convention —
  not the warehouse's `numeric(10,2)`.
- **Disabled, never deleted**, with foreign keys that restrict: the warehouse cascades
  in 51 places (B-11).
- **Bilingual names** (PRG-014) and the ADR-0012 dimensions from the first migration.
- **[Q-22](./open-questions.md) — the business day for warehouse and factory
  operations — must be answered before branch orders and purchasing**, because every
  order, PO, batch and daily sheet is stamped with one.
- **The warehouse's `docs/SYSTEM.md` is the specification but holds a demo password and
  branch-worker PINs in clear** (lines 142–144). Anything quoted from it is redacted
  first; `secret:scan` would rightly refuse it otherwise.
- **Several requirements these modules deliver are F3 in the PRD** — INV-002, INV-005,
  INV-013, INV-014, INV-016 among them. ADR-0021 brought them forward deliberately; the
  roadmap should say so when it is next revised.
- **Per-person language** has no home yet: `erp.person` has no language column, and the
  warehouse's per-user language setting needs one.

### Decided 2026-12-16: the old system's remaining features

The warehouse system's own feature list was compared line by line with the ERP. Of its
100 feature lines the ERP has 21, partly has 21, lacks 56, and differs by design on 2.
The gaps — drivers, branch stock, finance and payments, maintenance, messages, staff
scheduling, and the console's everyday tools — are planned in
[`feature-gap-plan.md`](./feature-gap-plan.md) as **eleven waves**, numbered apart from
this plan's phases. Every wave sits inside Phase 4, before Phase 5, and each module in
it follows "Each module, every time" above.

The owner's six answers of that day:

1. **Finance and payments are planned early, beside operations.** Modules 20, 21 and 22
   are built in waves 5 and 6 rather than kept frozen. `CLAUDE.md` §6 is narrowed by a
   pull request of its own: recording, checking and approving payments inside the ERP
   is permitted; a payment provider, a live bank connection and refund execution stay
   frozen. Until that pull request merges, the freeze stands as written.
2. **A branch's business day ends at the branch's closing time** — the answer to
   [Q-06](./open-questions.md). Each branch gets a closing time, and branch stock
   (wave 3) is unblocked.
3. **Quick wins first, then by dependency.**
4. **Payroll, attendance and ZATCA are included**, as the final wave.
5. **Waiting screens refresh themselves, and an open console stays signed in up to its
   12-hour limit.** This replaces the 30-minute idle end for an open console and the
   bell's never-on-a-timer rule. The wave-1 step that builds it carries the ADR-0025 and
   ADR-0030 addenda and changes their tests; nothing changes before that step.
6. **Reminders stay on the bell first**; WhatsApp, e-mail and SMS come in the final wave,
   each off until the owner connects an account and approves it.

| Wave | Track | Delivers | Starts after |
|---|---|---|---|
| 0 | Operations | Modules 14 to 19 finished and merged | Now |
| 1 | Operations | About 20 small console steps: search, tables, labels, users, refresh | Wave 0 |
| 2 | Operations | Returns, losses, stock value, dashboard, suggested orders, delivery photos | Module 16 |
| 3 | Operations | Branch stock: counts, waste, transfers, usage, scorecard | Wave 2 |
| 4 | Operations | Drivers, routes, picking, driver phone screens | Wave 3 |
| 5 | Finance | Payables: supplier invoices, payment requests, approvals, petty cash, budgets | Module 16 and the §6 change |
| 6 | Finance | The books: ledger, journals, month close, statements, bank, customers, assets, VAT | Wave 5 |
| 7 | People | Teams, messages, requests, calendar, fuller bell | Wave 1 |
| 8 | People | Maintenance | Wave 7 |
| 9 | People | Staff list and scheduling | Wave 7 |
| 10 | Final | Payroll, leave, attendance, ZATCA, outside reminders, production backups | Waves 6 and 9 |

---

## Phase 5 — Decommission

The warehouse repository archived, its Supabase project deleted, `inventory.md` and
`migration-map.md` updated, B-10 and B-11 closed by the systems they describe ceasing
to exist. Only then is "one project" true rather than aspirational.

---

## Still the owner's to decide

1. **Hosting.** ADR-0018 defers the ERP's hosted project to ~April–May 2027. One
   project means one database sooner. Development stays local on Docker for a long
   while, so this is not urgent — but ADR-0018 should be revisited deliberately rather
   than left to drift. A staging project has existed since 2026-10-15 (ADR-0018's
   addendum), holding synthetic data only; production is unchanged.
2. **[Q-20](./open-questions.md)** — `eu-central-1` and the plan tier. Now a
   precondition rather than an open question: it must be settled **before** any real
   data is entered, which is a decision that can be taken calmly precisely because
   there is none today.
3. **B-03.** Unchanged by any of this and still the cheapest win available: one branch
   visit with real iPads and a real printer clears `PRN-014`, `OFF-012`, `OFF-013` and
   `OFF-014` — the entire remaining F0 exit-gate failure.

## Verification

Per PR: `npm run verify` green, `db:check` where migrations change, `db:test` for
pgTAP, `secret:scan` clean, every relative link resolving, and a test that would fail
without the change.

Per module: its UAT pack passes, and a fixture proves its capability cannot be written
to while `hidden`, with a control that fails if the mechanism is absent.

At the end: every feature in the warehouse's `SYSTEM.md` maps onto a promoted
capability, with nothing silently dropped — and the mapping is checked, not asserted.

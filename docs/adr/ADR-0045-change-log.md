# ADR-0045 — Change log: one search over the decision logs, under each page's own rights

- **Status:** Proposed. One read route and one edge function; no table, no capability, no write
- **Date:** 2026-12-16
- **Requirements:** SEC-006 · SEC-007 · SUP-007 · IAM-006 · PRG-014
- **Related:** ADR-0025 · ADR-0029 · ADR-0035 · `supabase/migrations/20261216002200_change_log.sql` (0037) ·
  `supabase/tests/320_change_log_test.sql` · `supabase/functions/_shared/change-log.ts` ·
  `apps/console/src/change-log.ts`

## Context

The warehouse had an audit page: who changed what, and when, searchable. Here every module
already keeps an append-only decision log with an actor, a moment, a kind and a reason, and
each record's page shows its own history; but nothing lets a manager ask "what changed this
month, and who did it?" across records. Gap 16 of the feature comparison; Phase 1 item 3 of
the plan.

The owner decided, on 2026-12-16, who may search it: **anyone, for what they can already
see.** No new right: a person sees the changes to records whose pages they may already open.

## Decision

1. **One read, `erp.change_log(actor, facility, source, from, to, search, mine, before_at,
   before_id, limit)`, one source a call.** A source is a decision log: item, supplier,
   transfer price, facility, stock, stock minimum, purchase order, purchase limit, production
   batch, recipe, lot rule, replenishment source and order cut-off (`erp.change_log_sources()`).
   An unknown source is refused by name (`change_log_source`), never read as "all".
2. **Each source asks exactly what its own page's history read asks,** named beside it in the
   migration: the same `erp.assert_permitted()` calls, at the same scope, with the same brand
   and facility filters. Stock, minimums, orders and limits are read at a warehouse or factory;
   batches at a factory; recipes at a factory or organisation-wide; a cut-off at its own
   facility; at a facility, another brand's items are left out. So the route has no right of
   its own and cannot show what a page would refuse, and `db:check`'s rule that every runtime
   route asks permission holds of it as of any other.
3. **A period is 1 to 366 calendar days**, read in the facility's time zone (Riyadh
   organisation-wide), never defaulted, as the reports' (ADR-0035). **A search** finds a
   record's code, either name, the kind as it reads ("unit added") or the reason, ignoring
   case. **"Only mine"** is a flag, never a person: the actor is always the token's (ADR-0025).
4. **Newest first, by the moment and then the decision; a page is 1 to 200 rows,** resumed
   after the last row's moment and decision together. The moment crosses the edge as text to
   the microsecond (`cursor_at`) and goes back to the database as text: the driver turns a
   timestamptz parameter into a JavaScript `Date`, which keeps milliseconds, so a page resumed
   after a row decided at `.889762` skipped every row decided in that millisecond (found by
   the Deno test before merging).
5. **A row names its record by id, code and names, never its actor's name** (SUP-007): the
   console shows the person's own name and a short id for anyone else, as every history here.
   A batch reversal names its batch's item through the batch, since its own decision names no
   item (found by pgTAP 320).
6. **The console** lists "Change log" under Setup wherever one of the pages it covers is shown
   (`followsAny` in `navigation.ts`); its own capability is never asked. The page asks only the
   sources whose pages are shown at the facility worked at, one call each, merges them newest
   first and cuts the union to a page of 50, so no row is skipped or repeated across pages. A
   batch is one decision in two logs (production and stock) at one moment, so a page never ends
   between the two (found in review).
   Each row links to its record's page; a stock change to the decision itself.

## Not yet included

Par levels, branch orders, capability changes and identity changes keep their own histories
and are not sources yet: each has a scope rule of its own (a par read at its branch or from
its supplier, an order from either side, the capability and identity logs administrator-only)
that deserves its own case and test. Adding one is a new branch in 0037's `case`, a new arm in
the union, and a word for each kind; `apps/console/test/change-log.test.ts` reads the
migrations and fails if a kind has no word.

## Consequences

- No right to grant and none to withdraw: the change log follows the pages.
- A person who works at several facilities sees one facility's stock changes at a time, as on
  the stock pages; switching facility shows another's.
- The query reads every source's log in the period; with today's volumes that is small. If a
  log grows past what a month's scan answers quickly, an index on `decided_at` is the remedy.

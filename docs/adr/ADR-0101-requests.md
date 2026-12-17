# ADR-0101 — Requests: work asked of one person, with a day it is due

- **Status:** Proposed. Step 2's database layer built 2026-12-16 under R1 as recommended; the
  owner answered R1 on 2026-12-17: the owner marks it done, as built
- **Date:** 2026-12-16
- **Requirements:** SUP-007 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0100 (teams and messages) · ADR-0030 (the bell) ·
  [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 7, gaps 11 and 21 ·
  `supabase/migrations/20261216009100_requests.sql` · `supabase/tests/910_requests_test.sql`

## Context

In the warehouse a request was a WhatsApp message: nobody could say later who was asked, by when,
or whether it was done. Drivers' tasks went the same way. The old system's "Ask someone about this
screen" sent a message with no link back to what the asker was looking at. Wave 7's step 2 brings
requests into the ERP; step 3 brings them to the bell.

## Decision

### 1. A request has one owner and a due day

Whoever raises a request names one active person who owns it and the calendar day it is due,
never before the day it is raised (the organisation's day, Riyadh's, as every report's). It has a
title (1 to 120 characters) and may have words (up to 4,000). A request to oneself is allowed: a
note with a day. **A driver's task is a request whose owner is a driver**, with no kind of its own.

### 2. Who moves it (R1)

- its **owner marks it done**, with a note if they wish, and it is closed;
- its **raiser reopens** a done request, with a reason, or **cancels** an open one, with a reason;
  a cancellation is final;
- **either hands it on** to another active person, or **moves its day**, while it is open.

R1 was answered by the owner on 2026-12-17 (decision card): the owner marks it done and it is
closed; the asker is told and may reopen it with a reason. No confirming step is added.

### 3. About a screen

A request may name the console page it is about: a menu id (`^[a-z][a-z0-9_]{0,39}$`) and the page's
address within the console (`^#[a-z0-9_/-]{0,199}$`), so the owner opens what the asker saw. It is
where to look, never data: the owner still reads only what their own rights allow, and a link
anywhere outside the console is refused by name.

### 4. Who reads it

Only its raiser and its owner. Anyone else, the administrator included, is told it is missing, as
for any record a person may not open. Rights (`people.requests`) are asked where the person works,
as messages' are, so a branch worker raises from their branch.

### 5. A record, never deleted

`erp.request_decision` is append-only; `erp.request` is its projection, stamped with the latest
decision (I-8). What was asked, by whom, when and from where is written once; a cancelled request
stays cancelled; nothing is deleted or truncated. db:check's `requests-match-their-decisions` holds
the projection to the log, and that every done was its owner's and every reopening or cancellation
its raiser's.

### Kept out

- The bell: step 3, with each person's choices and references only.
- Requests to a team: a request has one owner. A team is written to by message (ADR-0100).
- Attachments and comments: a request's conversation is a message (ADR-0100).

## Questions for the owner

- **R1** — when a request is finished, who closes it. Answered 2026-12-17: the owner marks it
  done, as built.

## Verification

- **pgTAP** `910_requests_test.sql` — raising, reading, handing on, moving, done, reopened,
  cancelled, the guards; each rule collided with, controls marked.
- **db:check** — `requests-match-their-decisions`, `request-guard-triggers-exist`; the log found by
  name as append-only; a retry overlapping its original on all six write routes.

## Edge addendum (2026-12-16)

The `requests` function (`supabase/functions/_shared/requests.ts`) carries 0091's routes over HTTP,
as every module's function does:

- **The actor** is the person the token resolves to (ADR-0025). The only person a body names is
  the owner a request is given to, on a raise or a hand-on.
- **Where the right is asked** is `facility_id`: absent from a read's query for the organisation;
  stated in a write's body, `null` for the organisation, so a write that lost it is a 400.
- **The request and its step are the path**: reassign, due, done, reopen and cancel are five
  paths, and no body names a kind or a state.
- **A day is calendar text**, `'YYYY-MM-DD'`, never a moment. A hand-on's reason and a done's note
  are **stated**, `null` for none; a reopening's or cancellation's reason is required.
- Who may move a request is 0091's to refuse: a done by anyone but its owner, or a reopening or
  cancellation by anyone but its raiser, is a 422 naming `request_done_by_its_owner` or
  `request_decided_by_its_raiser`, so the console can word it.
- **A retry** is 409 `already_recorded` on `request_decision_pkey`.

Held by the Node tests (`supabase/functions/_shared/test/messages.test.ts`) and the Deno requests
test (`supabase/functions/_deno/test/requests.test.ts`).

## Console addendum (2026-12-16)

The People menu gains **Requests** (`people.requests`, read): what is asked of the person and what
they asked, open ones first, done and cancelled ones on request. A request's page shows its
history newest first and offers each step only to whom 0091 takes it from (R1): **Mark done** to
its owner, **Reopen** and **Cancel** to its raiser, **Hand on** and **Change due day** to either
while it is open. 0091 refuses each again by name, worded in both languages.

**Ask someone about this screen** sits on every page with a menu entry, where requests are
written. It opens a new request carrying that page in its own route (`#requests/new/<page>`), so
it survives a reload; the page is held to 0091's patterns and is never a request page, and the
request links back to it only where the console knows the route.

The due day is checked against the today 0091 answers (Riyadh's), never the browser's clock. A
request sends no raiser; a lost raise or step is known by its own id. No request page asks on a
timer. Held by `apps/console/test/requests.test.ts` and `write.test.ts`.

## Addendum — 2026-12-16: closed requests newest first (0093)

0091 listed closed requests by due day, oldest first, and cut open and closed together at 200, so a
request closed today could fall off the list. Since 0093 each list holds its open requests by due
day (at most 200), then, when asked, its closed requests by the decision that closed them, newest
first (at most 200 more). Held by pgTAP `930_messages_and_requests_review_fixes_test.sql`.

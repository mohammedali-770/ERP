# ADR-0120 — Till sales pulled from Lazywait each night, through its MCP server

- **Status:** Proposed. The owner chose the pull and answered four questions on 2026-12-17
  (§1). Built hidden.
- **Date:** 2026-12-17
- **Requirements:** INV-010 · RPT-010 · IAM-003 · IAM-008 · CAP-P02 · CAP-P04 · PRG-014 ·
  POS-P01
- **Related:** ADR-0005 · ADR-0023 · ADR-0025 · ADR-0039 (S1, S2, S6) · invariants I-1, I-8 ·
  `supabase/migrations/20261217001000_lazywait_pull.sql` ·
  [`../estate/lazywait-surface.md`](../estate/lazywait-surface.md)

## Context

Module 18 (ADR-0039) imports what each branch sold from a Lazywait export that the accountant
uploads by hand. The owner's answer to S1 was "uploaded by hand now, pulled from Lazywait
automatically later", and it said the pull would feed the same import route.

In December 2026 Lazywait opened an MCP server at `https://apiv2.lazywait.com/mcp`. We tested it
on 2026-12-17 with a test client, with the owner signing in once:

- **Access.** It uses standard MCP OAuth: dynamic client registration at `/oauth/register`, PKCE
  (S256), a public client (no secret), and the `authorization_code` and `refresh_token` grants
  only. An access token lasts an hour. **No grant lets a server in without a person signing in
  once.** We asked for scope `read`, and the server granted `read write`.
- **Tools.** It offers 77 tools, every one marked `readOnlyHint`. For till sales:
  `list_branches` gives 17 branches with ids and English and Arabic names. `get_top_items`
  gives, for one branch and day, each menu item's `menu_item_id`, name, `units`,
  `refunded_units` and `net_sales` before VAT, at most 50 items. Item figures are rolled up
  nightly, so today is not included.
- **Fit.** On 13 December every branch sold 22 to 41 distinct items, all under the 50-item
  limit. The items added up to within 0 to 4% of each branch's net sales; 40 orders sampled
  showed add-ons priced at nothing, so the gap is still unexplained (§8).
- **Rollout.** Up to 14 December all 17 branches report. Since then only three do, as the
  branches move to the feature over the coming days.
- **Personal data.** Orders carry customers' names and phone numbers. The pull reads no
  orders.

The evaluation is kept at `/mnt/project-files/lazywait-mcp/evaluation.md` in the project.

## Decision

### 1. The owner's answers (2026-12-17)

| | Question | Answer |
|---|---|---|
| L0 | Pull automatically? | **Yes: each night, hidden at first** |
| L1 | Whose name is on a nightly import? | **Whoever connected Lazywait.** If their right goes, the pull stops until someone connects again |
| L2 | Which days does a pull fetch? | **Yesterday only, at 05:00 Riyadh.** A refund made later reaches the ERP only through an upload of that day |
| L3 | How are Lazywait's branches matched to ours? | **Suggested by name, confirmed once by the accountant.** A branch not matched is left out of every pull and listed (S6) |
| L4 | Who connects and disconnects? | **The administrator only** |

### 2. A pull is an import, through 0031's route

A pull calls `erp.import_till_sales()` unchanged. The pull's import is recorded, replaced and
read exactly as an uploaded file is (S1, S3):

- **The actor** is the connection's: the administrator who connected (L1, L4). 0031 asks them
  for write on `sales.till_sales`, as it asks an uploader, so a right taken away stops the pull.
- **The file name** is `Lazywait <day>`, and **the VAT rate is 0**: Lazywait's `net_sales` is
  before VAT (S2's "0 when net").
- **A row** is one Lazywait branch's item on the day: its branch is the ERP branch it is matched
  to, its code is the `menu_item_id`, its name is Lazywait's name, its quantity is `units` as
  decimal text, and its amount is `net_sales` in halalas, read digit by digit with no float.
- **Left out** lists each Lazywait branch that is left out or not yet decided, under Lazywait's
  English name, with its row count (S6).

Nothing Lazywait sends is stored except what 0031 stores for any import.

### 3. A connection is a decision, and its tokens are a credential

`erp.lazywait_connection_decision` records each connect and disconnect: the brand, the Lazywait
client id the edge registered, who and when. `erp.lazywait_connection` is the latest per brand
(I-8). A brand has one Lazywait account; this business has one brand on Lazywait.

The tokens are kept in `erp.lazywait_credential`, one row per brand, **sealed by the edge** with
AES-GCM under a key held only in the edge's environment (`LAZYWAIT_TOKEN_KEY`). The database never
holds a token it could read. The table is a credential table, so db:check holds every role but the
owner away from it (`credential-tables-are-unreachable`). It is the one table here that is
updated in place: a refresh token is replaced each time it is used, and keeping old ones would
keep live keys for nothing. A row names the connection decision it belongs to, so tokens stored
for a connection that has since been replaced are refused.

### 4. A branch is matched once, by a decision

`erp.lazywait_branch_decision` records, for one Lazywait branch id, that it is a given ERP branch
of the brand, or that it is left out on purpose, with Lazywait's names as they were shown.
`erp.lazywait_branch` is the latest (I-8). One ERP branch is matched by one Lazywait branch at a
time. A Lazywait branch the ERP has not seen is simply undecided: each pull leaves it out and
lists it, so it can be decided before the next.

The console suggests a match where a Lazywait name equals a branch's English or Arabic name,
without case or surrounding spaces. It never records a suggestion on its own (L3).

### 5. Every pull is recorded

`erp.lazywait_pull_log` keeps one row per pull of a brand's day: the connection it ran under, its
outcome — `imported` (naming the import), `nothing_sold`, or `failed` with a reason in our words —
and when. It is append-only, found by name as every log is. **A day is imported by a pull once**:
a second pull of the same day is answered `already_pulled`, and a correction is an upload, which
0031 records like any other (L2).

### 6. Who

A new right, **`sales.lazywait`**, registered hidden and granted to the administrator: write to
connect and disconnect, read to see the connection. Matching branches is part of importing, so it
asks for write on `sales.till_sales`, which the accountant holds (L3). The pulls' history is read
with read on `sales.till_sales`. While `sales.lazywait` is hidden, nothing pulls.

### 7. The edge and the night

A seventeenth-plus edge function, `lazywait`, is the only code that talks to Lazywait, and it only
calls `list_branches` and `get_top_items`. Nothing calls a tool that is not read-only. It serves the
console's routes (connect, disconnect, branches, pulls) under `withSession`, and one more route,
`POST /lazywait/pull`, which takes no session. It is called once a night at 02:00 UTC (05:00 in
Riyadh) by the scheduler, with a secret header compared in constant time against
`LAZYWAIT_PULL_SECRET`. It pulls yesterday in Riyadh for each connected brand.

How the scheduler is set up on a hosted project is the owner's step, one action at a time, as for
any hosted change (`CLAUDE.md` §4, §5). It is recorded with the edge step.

### 8. Open

- **The 0 to 4% gap** between Lazywait's item roll-up and its sales total. It is to be asked of
  Lazywait; the pull records what the items say.
- **`refunded_units`.** Whether `units` already nets refunds is to be asked of Lazywait. Until it
  is answered the pull records `units` as sold.
- **The scope Lazywait grants.** We ask for `read` and receive `read write`. The edge never calls
  a write tool, and Lazywait is to be asked to honour `read`.

## Consequences

- The ERP depends on one person's Lazywait sign-in. If it lapses (they leave, or Lazywait
  revokes it), each pull is recorded as failed with `signed_out`, and the administrator connects
  again.
- A pull is an import, so the reports, mappings and usage of module 18 work unchanged, and an
  upload can always correct a day.
- When the ERP's own POS replaces Lazywait (OMS-002), the connection is disconnected and the
  history stays.

## Verification

Each step adds its own: pgTAP 1200 and db:check for the database, Node and Deno tests for the
edge, and console tests for the screens.

## Edge addendum (step 2, 2026-12-17)

The `lazywait` function is built as §7 says, in `supabase/functions/lazywait/`, with its router in
`_shared/lazywait.ts`, Lazywait's OAuth and MCP in `_shared/lazywait-mcp.ts`, and the seal in
`_shared/lazywait-seal.ts`. It reads two settings of its own besides the edge's usual two:

| Setting | What it is | Unset |
|---|---|---|
| `LAZYWAIT_TOKEN_KEY` | 32 random bytes, base64. Seals the tokens with AES-GCM, the brand bound in as associated data, before 0120 keeps them. | The function does not start. |
| `LAZYWAIT_PULL_SECRET` | At least 32 characters. What the scheduler sends as `x-lazywait-pull-secret`. | `POST /lazywait/pull` answers 404, so nothing can start a pull. |

Both are the owner's to set on a hosted project, each an approved action of its own. A key
changed later opens no token sealed under the old one: every pull is then `signed_out` until the
administrator connects again.

What the edge decides on its own:

- **A token is refreshed five minutes before it runs out**, and the new pair is stored before it
  is used, because Lazywait replaces the refresh token on every refresh.
- **Fifty items is not read as a whole day.** `get_top_items` answers at most fifty, so a branch
  answering fifty is recorded `too_many_items` and the day is not imported short. The busiest
  branch in the evaluation sold 41 items in a day.
- **A day already pulled is answered `already_pulled`** and records no failure; a pull that fails
  for any other reason is recorded in 0120's words and the night moves on to the next brand.
- **The redirect after sign-in** must be an `https` page (or `http` on localhost) of an origin the
  edge already admits (`ERP_ALLOWED_ORIGINS`).

Verified by `_shared/test/lazywait.test.ts` (Node, with Lazywait faked) and
`_deno/test/lazywait.test.ts` (the real drivers against a local database, rolled back), which also
shows that `erp_edge` cannot read `erp.lazywait_credential`.

## Console addendum (step 3, 2026-12-17)

Three pages, in `apps/console/src/screens/Lazywait.tsx`, with their logic in
`apps/console/src/lazywait.ts`:

- **Lazywait** (`#lazywait`, under Sales, read on `sales.lazywait`): whether each brand is
  connected, by whom and when; connect and disconnect are offered only with write on
  `sales.lazywait`, which the pilot gives the administrator alone (L4). Connecting makes a PKCE
  pair in the browser, keeps it in `sessionStorage` for the one sign-in, and sends the person to
  Lazywait; on return the console opens this page, checks the `state` it kept, and asks the
  person to confirm before the code is sent. The pair is removed whatever the answer.
- **Till sales → Lazywait tab** (`#till_sales/lazywait`, read on `sales.till_sales`): each
  Lazywait branch with the ERP branch it counts as, or left out. An undecided branch is offered a
  branch whose English or Arabic name matches exactly, and nothing is saved until the accountant
  confirms it (L3). A decision states the stamp it was set against.
- **Pull history**, under the tab: each night's pull, its day, outcome and reason, in both
  languages, 30 at a time.

No page holds a timer and no page starts a pull; the night's pull is the scheduler's alone.
Verified by `apps/console/test/lazywait.test.ts` and `write.test.ts`, and by a run in a browser
against a local database and a faked Lazywait.

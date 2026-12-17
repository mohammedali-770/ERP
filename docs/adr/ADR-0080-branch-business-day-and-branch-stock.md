# ADR-0080 — Branch stock: a branch's business day ends at its closing time

- **Status:** Proposed. The owner decided the business-day rule on 2026-12-16 (Q-06, feature-gap
  plan decision 2); step 1's database layer was built under it the same day
- **Date:** 2026-12-16
- **Requirements:** INV-003 · INV-006 · INV-007 · INV-008 · INV-009 · CAP-P02 · CAP-P04
- **Related:** ADR-0029 (§8, question 6) · ADR-0039 §7 · ADR-0034 §9 · Q-06 ·
  [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 3 ·
  `supabase/migrations/20261216007000_branch_closing_and_stock.sql` ·
  `supabase/tests/700_branch_stock_test.sql`

## Context

The stock ledger (ADR-0029) dates every movement with a business day, stamped on an append-only
record that can never be re-dated. For a warehouse or a factory that day is the calendar date
of the moment, in the facility's time zone (D3). A branch was refused by name
(`stock_branch_business_day_undecided`): a branch open past midnight does not close its day at
midnight, and the rule was undecided (Q-06). The warehouse's Phase 7 counted, wasted and
transferred stock at branches, and the feature-gap plan's Wave 3 brings that back.

The owner answered Q-06 on 2026-12-16: **a branch's business day ends at the branch's closing
time.**

## Decision

### 1. A closing time per branch

`erp.branch_closing_decision` (append-only) and its projection `erp.branch_closing`, as 0024's
order cut-offs are. A closing time is `'HH:MM'`, 00:00 to 23:59, in the branch's own time zone.
It is set by whoever holds write on `inventory.branch_stock` organisation-wide, against the
decision last read (`branch_closing_stale`), and it is never cleared: once a branch may hold
stock, every moment there needs a day.

Each decision is in force from `effective_at`, the clock when it was recorded. A moment is dated
by the closing time in force **at that moment** (`erp.branch_closing_at()`), never by today's,
so a count stated late is dated as it would have been on the day.

### 2. The rule

`erp.branch_day_for(moment, zone, closing)`:

- **A closing time before noon is after midnight.** Business day D runs to D+1 at the closing
  time: a moment up to and including the closing time belongs to the day before.
- **From noon, the branch closes the same evening.** A moment after the closing time belongs to
  the next day.
- **The closing moment belongs to the day it closes.** A count stated at it closes that day; a
  movement a minute later opens the next. `erp.branch_day_closes_at(day, zone, closing)` is
  that moment.
- Midnight is the calendar, with midnight itself closing the day before.

### 3. A change never moves today

A closing time is refused if, at the moment it is set, the old and the new time give different
business days (`branch_closing_moves_the_day`). Both rules then agree at the switch, and since
each runs forward with time, the day the ledger stamps never runs backwards across a change.
`db:check` (`branch-closings-match-their-decisions`) finds one that got past.

### 4. Stock at a branch

`erp.post_stock()` admits a branch, for **counts, adjustments, waste, damage, expiry and their
reversals** only (`stock_kind_not_at_branch` otherwise; receipts, dispatches, returns and
production stay a warehouse's or a factory's). A branch with no closing time in force at the
moment is refused (`branch_closing_time_unset`). The seam takes the closing time's lock shared
before it reads the clock, and a closing decision takes it exclusively, so a movement in flight
is dated before or after a change, never between (a `db:check` probe, with its control).

### 5. A right of its own

Branch stock is `inventory.branch_stock`, registered **hidden**. The three stock routes ask it
at a branch, and `inventory.stock` everywhere else (`erp.stock_right_at()`); an override of
negative stock at a branch asks its approve. So a branch worker writes their own branch's stock
without holding the warehouse's write, IAM-003's control in suite 070 stands, and branch stock
is switched on apart from the warehouse's. The migration grants the administrator read, write
and approve; the synthetic seed gives the branch worker read and write at their branch and the
general manager read.

No `capability_depends_on` edge on `inventory.stock` is declared: hiding warehouse stock would
then need branch stock withdrawn first, and the stock reads a branch uses already ask
`inventory.stock` read, so a hidden warehouse capability hides them anyway.

### 6. Branches see quantities, never costs

The stock reads carry no cost; 0033's valuation is read under `inventory.costing`, which no
branch role holds (gap 74). `erp.cost_stock()` costs a branch's movements as it does any
facility's, at no basis where none applies, so the valuation's own checks hold.

## Kept out, until the steps that follow

- **The closing count** — how a count after closing names the day it closes. The owner's answer
  is asked on its own (Wave 3, step 2).
- **Transfers between branches**, confirmed by the receiver; **waste with a photo**; and a
  branch order's **receipt putting stock into the branch** (today it records what arrived and
  moves nothing there, ADR-0034 §9).
- **Usage between two counts** (step 3), **till-sales deduction** (step 4, ADR-0039 §7) and the
  **branch scorecard** (step 5).
- Purchase orders, cash purchases, the opening import and stock minimums keep refusing a branch
  by their own checks.

## Consequences

- Every stock movement at a branch carries a day that stays right after the branch changes its
  hours: the day is read from the closing time of the moment, not of the write.
- A branch is refused until it has a closing time, so switching branch stock on is two steps:
  set each branch's closing time, then open the capability.

## Verification

- **pgTAP 700** — the rule at each edge (02:00, 23:00, midnight, the zone), setting a closing
  time and every refusal, the right (a branch worker at their own branch only; the warehouse
  manager at none; the hidden capability, CAP-P04), D1 at a branch, a late count dated by the
  closing time then, a moment before the first closing time, the guards.
- **db:check** — `branch-closing-guard-triggers-exist`; `branch-closings-match-their-decisions`,
  asked of the seed and again after the probes; `stock-ledger-matches-its-decisions` dates a
  branch's decisions by its closing time and refuses other kinds there; a retry overlapping its
  original on `set_branch_closing` and on a branch adjustment; and a branch movement made while
  its first closing time is set, which waits and is dated by it (refused without the lock).

## Addendum — 2026-12-16: the data layer (step 1)

0070's closing time route and read are served by a new edge function, `branch-stock`:

- `GET /branch-stock/closings` → `erp.branch_closings()`, at the query's `facility_id` (a branch
  reads only itself) or organisation-wide.
- `POST /branch-stock/closings/{facility_id}` → `erp.set_branch_closing()`. The branch is the
  path; `closing` is `'HH:MM'` text in shape only, so `'24:00'` reaches 0070 and is refused by
  name; `expected_decision_id` is stated, `null` for a branch that never had one, and absent or
  empty is a 400. A retry answers 409 `already_recorded` on `branch_closing_decision_pkey`, a
  stale stamp 409 `stale`.

A branch's counts, adjustments, write-offs and reversals need no new route: the stock function
already names its facility, and 0070 answers at a branch as at a warehouse. The Deno stock test
now expects `branch_closing_time_unset` at BR-002, which has no closing time.

## Addendum — 2026-12-16: the console (step 1)

- **Branch closing times** (menu: Inventory), read with read on `inventory.branch_stock`: every
  branch with its closing time, whether it is after midnight, and the business day it is in
  now. Organisation-wide, with write and not in a preview, an open branch offers a form: the time
  typed on the 24-hour clock and sent as `'HH:MM'`, checked by 0070's own pattern, against the
  row's `as_of_decision_id`. A lost answer is settled by reading the list again.
- **The stock screens at a branch.** The stock list, a stock card, a decision, the count and
  the adjustment forms now open at a branch too. Movements are offered with write on
  `inventory.branch_stock` there, and the override with its approve, as `erp.stock_right_at()`
  asks. The opening import, purchasing, cash purchases, minimums and costing stay a warehouse's
  or a factory's, and say so at a branch.

## Addendum — 2026-12-16: the closing count (step 2a, migration 0071)

**The owner's answer (W3-A, 2026-12-16):** a count entered after closing closes the last day the
branch closed, automatically, if it is entered within 6 hours of that close; later it is refused.
(The recommended option, staff picking the day, was not chosen.)

- `erp.record_branch_closing_count()` takes the branch, the lines and a reason, and no day or
  moment. Under the branch's closing lock (shared) it reads the clock, finds the last closing
  moment by the closing time in force then (`erp.branch_last_closed()`), refuses one more than
  `erp.branch_closing_count_window()` (6 hours) after it (`branch_closing_count_too_late`), and
  posts an ordinary count at that moment through the seam. The closing moment belongs to the day
  it closes, so the count is dated that day, and 0020's late-count rule (D3) counts it against
  the book as it stood then: what moved after the close stays in the next day.
- One per branch and day (`branch_closing_count_taken`), under an advisory lock on the pair; a
  correction is an ordinary count or adjustment. A day that closed with no closing time in force
  is refused as `branch_closing_time_unset`; a warehouse or factory as
  `branch_closing_count_is_a_branchs`.
- `erp.branch_closing_count_log` records which count closed which day, bound to the count's own
  facility, moment and business date by a foreign key. Its name ends in `_log`, so db-check holds
  it append-only with every other log. Usage between two counts (step 3) reads it.
- `erp.branch_closing_count_due()` answers, at one branch, the last day it closed, when, until
  when a closing count is taken, and the count that closed it.
- Edge: `GET` and `POST /branch-stock/closing-counts/{facility_id}`. A line carries on only its
  pack and quantity as decimal text; a retry is answered on `stock_decision_pkey`.
- Console: at a branch, the count page offers "This count closes business day …" while the
  window is open, sends it without a moment, and says when the day already has one or the time
  has passed.

- **The closing moment is an instant** (found in review). 0020 reads a stated moment as a typed
  minute and refuses a count in a minute with a movement. 0071 copies the seam whole and treats
  the count its route marks, at exactly the last closing moment, as an instant
  (`moment_stated` false), so a sale at 02:00:30 after a 02:00 close neither blocks the count
  nor is held up by it. An ordinary count typed at that minute is still asked which side it was.

**Verification:** pgTAP 710; db-check `branch-closing-counts-match-their-stock` (seed and after
the probes), a retry overlapping its original, and two closing counts of one day at once (the
second waits and is refused by name; without the lock it collided on the count's minute).

## Addendum — 2026-12-17: waste and damage with a photo (step 2b, migration 0072)

**The owner's answer (W3-B, 2026-12-17, decision card):** at a branch, waste and damage are
recorded only with a photo. The recommended option, "Required for waste and damage", was chosen
over an optional photo and none.

- `erp.record_branch_waste()` takes a waste or a damage at a branch with one to three photos and
  posts it through 0071's seam unchanged, keeping the photos in `erp.branch_waste_photo` in the
  same transaction. It asks what 0070's `record_stock_adjustment()` asks, at the branch's own
  right (`inventory.branch_stock`), so D1, D3, lots and the override hold as they do there.
- 0070's `record_stock_adjustment()` now refuses a waste or a damage at a branch
  (`branch_waste_needs_a_photo`), so the old way in cannot skip the photo. An expiry, an
  adjustment, a count and a reversal need none, nor does anything at a warehouse or a factory:
  the answer named waste and damage at a branch.
- A photo follows ADR-0054's rules for a delivery photo: JPEG, PNG or WebP by its first bytes as
  well as its stated type, 1 byte to 1 MiB, never changed, kept 90 days and then purged by the
  owner, never by the runtime. The table's name ends in neither `_log` nor `_decision`, since it
  is deleted past 90 days; db-check names its guard.
- Reads: `erp.branch_waste_photos()` lists a write-off's photos without their bytes, and
  `erp.branch_waste_photo_content()` answers one whole, to whoever reads that branch's stock; a
  write-off at another facility answers as missing.
- Edge: `POST /branch-stock/waste/{facility_id}` carries the write-off and its photos in one
  request (three photos of a full MiB fit its body limit); `GET
  /branch-stock/waste/{facility_id}/{decision_id}/photos[/{seq}]` reads them. A retry is answered
  on `stock_decision_pkey`.
- Console: at a branch, the movement form asks for one to three photos when the kind is waste
  or damage, shrinks and re-draws each as a delivery photo is (so no camera position is kept),
  and refuses to send without one. The decision page lists the photos, each opened on request.

**Verification:** pgTAP 720 (and 700's branch waste now goes through the photo route); db-check
`branch-waste-has-its-photos` (seed and after the probes), `branch-waste-photo-guard-triggers-exist`
and a retry overlapping its original; Node tests (`supabase/functions/_shared/test/branch-stock.test.ts`,
`apps/console/test/branch-stock.test.ts`) and the Deno branch-stock test.

## Addendum — 2026-12-17: transfers between branches (step 2c, migration 0073)

**Owner's answer (W3-C, 2026-12-17, decision card):** when a branch receives less than another
branch sent, what it did not get **goes back to the sender's stock**, as a branch order's
shortage goes back to its supplier (0026). Chosen over keeping it at the receiver as a loss and
over a "missing" holding place.

Migration 0073 (`20261216007300_branch_transfers.sql`):

- Three stock kinds, posted only by 0073's routes and bound to their transfer by key:
  `transfer_out` at the sender (out, first expiry first out, nothing expired — L3 now covers it),
  `transfer_in` at the receiver (in) and `transfer_back` at the sender (in, back into the lots
  its sending took, last taken first, as a branch order's `return` with `returns_from`). What
  arrives begins a lot carrying the earliest expiry its sending took of that item, since what
  arrives is what was taken first; none where none was known. None of the three is reversed by
  0020's route: a transfer is corrected by a count or an adjustment.
- The seam (`erp.post_stock()`, from 0071) and the allocator (`erp.allocate_stock_lots()`, from
  0029) are copied whole with each change marked TRANSFER. A transfer kind is a branch's alone
  (`branch_transfer_is_between_branches`). The receiver's route posts what goes back at the
  sender, where the receiver holds no right; the seam skips its own right check for that one
  decision, which the route marks, after asking the receiver's right at the receiving branch.
- `erp.branch_transfer` (the sending, written once) and `erp.branch_transfer_outcome` (received
  or cancelled, once per transfer), each guarded against any change, TRUNCATE included.
- Routes: `erp.send_branch_transfer()` (from a branch to another open branch of its brand with a
  closing time; lines are a pack and a quantity; no moment, no override), `erp.receive_branch_transfer()`
  (every line sent, with what arrived, 0 to what was sent) and `erp.cancel_branch_transfer()`
  (the sender, before it is received; everything back). A receipt takes both branches' stock
  keys in one `erp.lock_stock()` call before either posting, as 0020 wrote it for a transfer. A
  receipt and a cancellation of one transfer are one after the other under its row lock; the
  second is refused (`branch_transfer_ended`). A sending's retry is answered on
  `stock_decision_pkey`, a receipt's and a cancellation's on `branch_transfer_outcome_pkey`.
- Reads: `erp.branch_transfers()` (what a branch sent and was sent: every one in transit and the
  last 90 days), `erp.branch_transfer_lines()` (sent, arrived, back) and
  `erp.branch_transfer_branches()` (where a branch may send). All ask read on branch stock at the
  branch; another branch's transfer answers as missing. Quantities only, never costs (gap 74).
- Edge: `GET/POST /branch-stock/transfers/{facility_id}`, `GET /branch-stock/transfers/{facility_id}/{transfer_id}`,
  `POST …/{transfer_id}/receive` and `…/cancel`, `GET /branch-stock/transfer-branches/{facility_id}`.
- Console: a "Transfers between branches" page at the branch worked at: the list, a form to send
  (the stock forms' item finder and lines), and one transfer, received at the receiver (each
  line's quantity typed, the sent one to start with) or cancelled at the sender.

Not built here: telling the receiving branch on the bell. Its staff see what is on its way on
the page.

**Verification:** pgTAP 730; db-check `branch-transfers-match-their-stock` (seed and after the
probes), `branch-transfer-guard-triggers-exist`, a branch-kind check in
`stock-ledger-matches-its-decisions`, retries overlapping their originals for all three routes,
and a receipt racing a cancellation; Node tests (`supabase/functions/_shared/test/branch-stock.test.ts`,
`apps/console/test/branch-stock.test.ts`) and the Deno branch-stock test.

## Addendum — 2026-12-17: branch-order deliveries into branch stock (step 3a, migration 0074)

Usage between two counts (gap 74, step 3) is the opening count plus what came in, less what went
out and the closing count. Until 0074 a branch order's receipt moved only its supplier's stock
(0026: out on dispatch, the shortage back on receipt), so a branch's deliveries were in nobody's
book and its usage would have read too low. The owner was asked on 2026-12-17 (W3-D) whether a
receipt should add to branch stock, and answered at 04:33 UTC: **yes, automatically on receipt**
(the recommended option), as built here.

- When a branch records a receipt, **what arrived usable** — each line sent, less short, less
  damaged — goes into its stock as one stock decision of a new kind, `delivery_in`, under an id
  worked out from the receipt's (`erp.branch_delivery_id()`), so a retry names the same one and
  db:check binds the two without a table. Damage stays the sender's loss (0026, B2), in nobody's
  stock. A line that brought nothing usable is left out; a receipt that brought nothing makes no
  delivery.
- A branch with no closing time at the receipt holds no stock (§2): its receipt moves only the
  supplier's, as before. The closing time's own key is taken shared before it is asked, after
  both facilities' stock keys are taken in one `erp.lock_stock()` call.
- The delivery's lot carries the earliest expiry its dispatch took of the item, as a transfer
  received does (step 2c). It is dated by the branch's closing time (Q-06).
- The seam posts a `delivery_in` only for the decision `erp.receive_branch_order()` marks, and
  only at a branch (`branch_delivery_through_its_order`); for it, and for its reversal, it skips
  the branch's own right, the route having asked the branch side's right on branch orders, or
  the supplier side's for a reversal.
- **A delivery is reversed only with its receipt.** The supplier's reversal of the receipt takes
  it back out of the branch, as a stock reversal at its own moment; 0020's stock route refuses it
  (`stock_dispatch_reversed_through_its_order`). Where the branch has counted the item since, or
  used part of it, the seam refuses by its own words (`stock_reversal_counted_since`,
  `stock_would_go_negative`, with no override at the branch): the receipt then stands, and the
  branch corrects its stock by counting.

**Verification:** pgTAP 740; db-check `branch-deliveries-match-their-receipts` (seed and after the
probes, where BR-002's seeded order is sent, received whole, reversed and received again), the
branch-kind and reversal-target lists in `stock-ledger-matches-its-decisions`; Node tests
(`apps/console/test/stock.test.ts`, `apps/console/test/branch-stock.test.ts`) for the kind's words.

## Addendum — 2026-12-17: usage between closing counts (step 3b, migration 0075)

The owner was asked on 2026-12-17 (W3-E) which counts a branch's usage is worked out between, and
answered at 04:37 UTC: **between closing counts, day by day**; days with no closing count join the
next counted day. Branches see quantities, never costs (gap 74).

- `erp.branch_usage(actor, facility, from, to)` is a read and nothing more. It answers one row per
  item a closing count counted, for each closing count whose business day is from `from` to `to`,
  both counted, that has a closing count before it. The row covers the business days from the one
  after that earlier count to the day this one closed.
- Every figure is the ledger's, in the item's base unit, as decimal text: `opening`, the book at
  the earlier count's moment; `received` (branch-order deliveries, transfers received, what came
  back from a transfer); `sent` (transfers sent); `written_off` (waste, damage, expiry);
  `adjusted` (in less out); each of them less what was reversed, since a reversal counts as the
  kind it reverses; `closing`, what the count found; and `used` = opening + received − sent −
  written_off + adjusted − closing. A count between the two is a correction of the book, so what it
  found less is in `used`. More counted than the book accounts for is a negative usage, said as it
  is. An item the closing count did not count has no row: what it holds is not known.
- Until the till-sales deduction (step 4), `used` is what was sold and used together.
- It asks read on branch stock (`erp.stock_right_at()`) and read on items at the branch; any other
  facility is refused as `branch_usage_at_a_branch`, and a period that is not 1 to 92 days as
  `branch_usage_period`.
- The edge reads it as `GET /branch-stock/usage/{facility_id}?from=&to=`, both days calendar text,
  never defaulted. The console's "Branch usage" page reads it at the branch worked at, opening on
  the last seven days to Riyadh's today; it adds nothing up and shows no cost.

**Verification:** pgTAP 750; Node tests (`supabase/functions/_shared/test/branch-stock.test.ts`,
`apps/console/test/branch-stock.test.ts`); the Deno branch-stock test.

## Addendum — 2026-12-17: till sales come off branch stock (step 4, migration 0076)

This builds ADR-0039 §7 (S4, "designed for, kept off"). The owner was asked on 2026-12-17 (W3-F)
what happens when till sales would take a branch below zero, and answered at 04:52 UTC: **take it
off anyway**; the stock page shows the shortfall and the next closing count corrects it.

- **A switch per branch, off by default.** `erp.till_deduction_decision` (append-only) and its
  projection `erp.till_deduction` hold, per branch, the business day till sales start coming off
  from, or none. `erp.set_till_deduction(decision, facility, starts_on, expected_decision_id,
  reason, actor, decided_at)` asks write on `inventory.branch_stock` organisation-wide, takes a
  branch with a closing time (`branch_closing_time_unset` otherwise) and never a day before the
  branch's business day (`till_deduction_starts_ahead`), so turning it on rewrites no history.
  `null` stops it. Refusals: `till_deduction_facility_required`, `till_deduction_is_a_branchs`,
  `till_deduction_reason_is_stated`, `till_deduction_stale`, `till_deduction_unchanged`; a retry is
  answered on `till_deduction_decision_pkey`. `erp.till_deductions(actor, facility)` reads them; a
  branch reads only its own.
- **A stock kind of its own, `till_sale`, posted only by an import.** A trigger on
  `erp.till_sales_day`, after insert or update, works out what the standing import's lines use by
  the mapping in force on the sale day, in each item's base unit, less what earlier imports of
  that branch and day already took, and posts the difference through 0020's seam: out for more, in
  for less, nothing when nothing changed. It runs only while the switch is on for that day, the
  branch is open and has a closing time. `erp.till_sale_stock` binds each such decision to its
  import, branch and day, under `erp.till_sale_stock_id()`; it is written once.
- **Dated now, attributed to the sale day.** The decision is the importer's, at the import's
  moment, dated by the branch's closing time as every branch movement is. A till file usually
  arrives after the day's closing count, and D3 refuses a movement dated before a count, so it
  cannot be dated on the sale day. `erp.branch_usage()` gains `sold`, the net till sales of the
  sale days a row covers, and `unaccounted`, `used` less `sold`.
- **Below zero is allowed (W3-F).** A till sale posts with the seam's override, whose approval it
  does not need under its marker, and raises the usual below-zero notification. The seam refuses
  `till_sale` from anywhere else (`till_sale_through_its_import`), and the stock route reverses
  none: a re-import corrects by the difference.
- A mapping set later for an earlier day does not move stock already taken; the next re-import of
  that day, or the next closing count, corrects it.

**Verification:** pgTAP 760; `db:check` (`till-deduction-guard-triggers-exist`,
`till-deductions-match-their-decisions`, `till-sales-match-their-stock`, `till_sale` in
`stock-ledger-matches-its-decisions`, and the retry probe on `set_till_deduction`); Node tests
(`apps/console/test/stock.test.ts`) for the kind's words. The edge routes, the console's switch
page and the usage page's `sold` column are step 4b.

## Addendum — 2026-12-17: the till sales switch over the edge and in the console (step 4b)

- The branch-stock function serves `GET /branch-stock/till-deductions` (at the query's
  `facility_id`, or organisation-wide) and `POST /branch-stock/till-deductions/{facility_id}`. The
  branch is the path; `starts_on` is stated, calendar text to switch on from or `null` to stop, and
  absent, a moment or a day off the calendar is a 400 naming it; `expected_decision_id` is stated as
  a closing time's is. A retry is answered on `till_deduction_decision_pkey`. The usage read passes
  `sold` and `unaccounted` as decimal text.
- The console sets the switch on the branch closing times page, beside the closing time, for
  whoever sets closing times, at an open branch that has one. The day is typed as a calendar day
  and refused before sending when it is before the business day the list reads; a stop sends
  `null`; each is sent against the stamp the switches list read. Every 0076 refusal is worded in
  both languages. The usage page shows what the tills sold and what is left unexplained.

**Verification:** Node tests (`supabase/functions/_shared/test/branch-stock.test.ts`,
`apps/console/test/branch-stock.test.ts`); the Deno branch-stock test.

## Addendum — 2026-12-17: the branch scorecard (step 5)

The owner answered three questions on 2026-12-17, one card each:

- **W3-G: stock figures side by side, no combined score.** Each branch gets one row: business days
  closed in the period, closing counts done, what was written off (waste, damage and expiry), usage
  the records do not explain (0076's `unaccounted`) and what branch-order deliveries brought short
  or damaged. Nothing is weighted or added into one mark.
- **W3-H: losses across items are added in riyals at the transfer price**, held as whole halalas.
  An item's price per base unit is the price in force at the movement's moment of its smallest
  pack that has one, divided by that pack's factor (`erp.transfer_price_per_base()`). A quantity's
  value is rounded half away from zero entry by entry, as 0026 rounds a line. An item with no
  price counts at nothing and is counted apart (`unpriced_items`), never guessed at. A delivery
  shortfall is valued at its order line's own price, as 0027 values what arrived.
- **W3-I: management only, all branches side by side**, on 0027's right: read on
  `ordering.branch_order_reports`, organisation-wide. No branch reads it. The period is 0027's:
  `[from, to)` in calendar days, 1 to 366.

Migration 0077 builds it as `erp.branch_scorecard(actor, from, to)`. Days are the branch's
business days (Q-06):

- A write-off counts on the business day of its moment. A reversal counts against the kind it
  reverses, on its own day.
- Unexplained usage counts on the day of the closing count that ends its window (W3-E).
- A shortfall counts on the business day its standing receipt was made. Where the branch had no
  closing time then, it counts on the calendar day.
- A day is closed once its closing moment has passed under a closing time in force.

0076's usage window query moved into `erp.branch_usage_figures()`, granted to nobody.
`erp.branch_usage()` was recreated over it with the same columns and refusals, so the scorecard's
unexplained figure is the usage page's, line for line. A read only: no table, log or decision.

**Verification:** pgTAP 770, and 750 and 760 unchanged.

**Over the edge and in the console.** The scorecard is the branch-order-reports function's third
read, `GET /branch-order-reports/scorecard?from=&to=`, since it shares their right and their
period. It names no facility: a `facility_id` sent with it is never passed on. Money answers as
whole halalas. The console shows it as a third view, "Branch scorecard", on the branch order
reports page. The view is offered organisation-wide only and asked only when shown. Each money
column is totalled in BigInt, and nothing is added into one score. Items with no price are
counted and said. The download is what is shown, in riyals from halalas.

**Verification (edge and console):** Node tests
(`supabase/functions/_shared/test/branch-order-reports.test.ts`,
`apps/console/test/branch-order-reports.test.ts`); the Deno branch-order-reports test.

# ADR-0034 — Branch orders: what a branch asks its warehouse or factory for, what is sent, and what arrives

- **Status:** Proposed. Built as module 10's database layer on 2026-12-15. The owner
  decided B1 to B7 (§1) the same day; the questions below are decided before the module
  is switched on
- **Date:** 2026-12-15
- **Requirements:** INV-014 · INV-016 · INV-008 · INV-P05 · INV-P06 · INV-P07 · MFG-001 ·
  MFG-012 · IAM-003 · IAM-006 · IAM-P11 · PRG-014
- **Related:** ADR-0027 · ADR-0028 · ADR-0029 · ADR-0032 · ADR-0033 · invariants I-7, I-8 ·
  `supabase/migrations/20261215000100_branch_orders.sql` ·
  [`../estate/process-mapping-branch-orders.md`](../estate/process-mapping-branch-orders.md)

## Context

The warehouse system is mostly a branch-ordering system. A branch worker placed an order
for a category, a manager approved it, the warehouse or factory sent it, and the branch
confirmed what arrived from inside its area. The process mapping sets out how. Five things
matter here:

- **Stock left on approval.** A trigger on the order's status took stock out when the order
  was approved and put it back if the status went back. An order approved on Monday and
  sent on Wednesday showed two days of stock the shelf still held.
- **States went backwards.** Completed could go back to pending or cancelled, and each step
  moved stock again. History was an overwritable table.
- **The position chose the branch.** The phone's position, not the person's assignment,
  said which branch an order or a receipt was for. The distance was stored on the order.
- **A worker saw only what they had placed,** and the accountant completed orders from
  anywhere.
- **Nothing was priced.** The order carried quantities; the transfer price came later, if at
  all.

INV-014 asks for branch replenishment by manual request first, and INV-016 for a receipt
that records shortage and damage. Module 9 recorded where each item comes from, the cut-off
that dates an order and each branch's par (ADR-0033). This module builds the orders on them.

## Decision

### 1. The owner's seven decisions (2026-12-15)

| | Question | Decided |
|---|---|---|
| B1 | When does stock leave the supplier? | **On dispatch**, not on approval |
| B2 | What happens to damaged and short goods? | **Damaged** is the sender's loss: nothing moves. **Short** goes back into the supplier's stock |
| B3 | What may change after dispatch? | **Nothing.** A mistake is corrected by reversing: a receipt reversed returns the order to dispatched, a dispatch reversed returns it to approved |
| B4 | Who at a branch sees its orders? | **The whole branch** |
| B5 | When is the phone's position checked? | **Only when acting at the branch**: someone acting for the organisation, or at the supplier, is not asked |
| B6 | Is the distance kept? | **No** |
| B7 | May the supplier change an order when approving it? | **Yes: reduce, raise or add** |

### 2. One log, one projection, lines written once

`erp.branch_order_decision` is the seventeenth decision log, append-only like the others. Its
kinds are `order_placed`, `order_changed`, `order_approved`, `order_rejected`,
`order_cancelled`, `order_dispatched`, `dispatch_reversed`, `order_received` and
`receipt_reversed`. A placement carries the order's fixed facts: its number, its business
date and sequence, the day it is for, the cut-off decision that dated it and the moment it
was placed.

`erp.branch_order` is the projection: the fixed facts, the state, the decision whose lines
are in force (`lines_decision_id`) and the decision that put it in its state
(`as_of_decision_id`). A guard trigger binds the owner too:
- the fixed facts never change, and no order is deleted;
- the state moves only along its lifecycle: pending → approved, rejected or cancelled;
  approved → dispatched or cancelled; dispatched → received, or back to approved by a
  reversal; received → dispatched by a reversal;
- the lines in force change only while the order is pending, or by its approval.

`erp.branch_order_line` holds the lines of each decision that states them: placing, a
change and an approval. A line carries the I-7 seam (pack, item, unit, factor), the
quantity, the quantity in the base unit, the price and the amount. Each line is written
once.

`erp.branch_order_receipt_line` holds what a receipt found on each line sent: the short and
damaged quantities and, for a shortage, the ledger line that returned it. Each is written
once.

### 3. Stock moves under the order's own decision

A dispatch is a stock decision of the new kind `dispatch`, outward, at the supplier, under
the order decision's own id. A shortage on receipt is a stock decision of the new kind
`return`, inward, at the supplier. A composite foreign key binds each order decision that
moved stock to its stock decision's id, kind and facility, so neither can claim the other.

`erp.post_stock()` and `erp.reverse_stock_decision()` are replaced whole:
- both new kinds post and reverse;
- the stock route refuses to reverse a `dispatch` or a `return`
  (`stock_dispatch_reversed_through_its_order`), as it refuses a receipt (ADR-0029's module
  8 addendum). Otherwise a branch's order would be left believing goods left that were put
  back.

A dispatch that would take stock below zero is refused (`stock_would_go_negative`, INV-008),
unless it carries an override, which asks approve on stock at the supplier. Reversing a
dispatch a count has covered since is refused (`stock_reversal_counted_since`, ADR-0029 D3).

No branch holds a stock record (Q-06). What arrives at a branch moves nothing there.

### 4. Twelve routes

Every route asks read on branch orders where the person acts. The four routes that read an
order's lines also ask read on items. Then:

| Route | Side | Asks | Position |
|---|---|---|---|
| `place_branch_order` | branch | write | at the branch (B5) |
| `change_branch_order` | branch | write; pending only | at the branch |
| `approve_branch_order` | supplier | approve; lines optional (B7) | never |
| `reject_branch_order` | supplier | approve; a note | never |
| `cancel_branch_order` | branch while pending, with write; supplier once approved, with approve | a note | at the branch |
| `dispatch_branch_order` | supplier | write, and write on stock | never |
| `receive_branch_order` | branch | write; every line stated | at the branch |
| `reverse_branch_order_dispatch` | supplier | approve, and write on stock; a note | never |
| `reverse_branch_order_receipt` | supplier | approve, and write on stock; a note | never |
| `branch_orders`, `get_branch_order`, `branch_order_catalogue` | either | read | never |

"Side" is where the person must act from:
- **The branch side** is the order's branch, or the organisation. Acting at the supplier
  is refused (`branch_order_acted_at_its_branch`).
- **The supplier side** is the order's supplier, or the organisation
  (`branch_order_acted_at_its_supplier`).

Acting at the branch, the route calls `erp.assert_at_facility()`, the same check the POS
will use (ADR-0028 §1). The worker's assignment decides the branch, and the position only
confirms they are there (IAM-P11). Nothing about the position is stored (B6).

Every write is a decision with its own id. A retry is answered on the log's key, under an
advisory lock on the id, as everywhere else. A change and an approval state the decision
they were made against, since each states lines; one that does not match is refused as
`branch_order_stale`. A rejection, a cancellation and the reversals lock the order and
check its state, which is all they depend on.

### 5. Placing and pricing

- **Where to order from.** An order is from a warehouse or factory that supplies something
  (`ordering_facility_supplies_nothing`), to a branch of the same brand
  (`branch_order_for_a_branch`). Every line's item must be supplied by that facility
  (`branch_order_line_not_supplied`). The source is read under its shared lock, so a
  source move in flight waits.
- **One waiting order per branch and supplier** (`branch_order_one_pending`). Placing takes
  an advisory lock on the pair, so two first orders racing are answered by name, not by a
  bare unique violation. A partial unique index stands behind it.
- **The number and the day.** The number is `<supplier code>-BO-YYYYMMDD-####`, in the
  supplier's day. It is taken under the supplier's numbering lock, so two orders placed at
  once are numbered one after the other. The day is asked of `erp.order_day()` once, and
  the cut-off decision that dated the order is kept with it (ADR-0033 §6).
- **Pricing.** Every line, including one added at approval, is priced by
  `erp.transfer_price_at()` at the moment the order was placed (ADR-0027 §8).
  - A retired pack, or one with no price, is not ordered: no order is sent at nothing, as
    the warehouse's were.
  - A quantity is decimal text, more than nothing, and exact to six places in the base unit.
  - Lines carry only a pack and a quantity, one line per pack.

### 6. Receiving

A receipt states every line sent, never "the rest arrived". For each line it gives the short
and damaged quantities: decimal text, together no more than was sent.
- The shortages are returned to the supplier's stock in one `return` decision.
- The damaged quantities move nothing (B2).

What arrived is the line's quantity less both. Reversing the receipt reverses its return, if
it had one, and leaves the order dispatched to be received again.

### 7. Reads

- A branch's staff read all of their branch's orders (B4), and no other branch's: another
  branch's order answers as missing.
- A supplier reads the orders sent to it.
- Organisation-wide, every order is read, by state.
- One order is read whole: its lines in force, every decision and every receipt, with the
  reversed ones marked.
- The catalogue lists, for a branch and a supplier, every current pack of what the supplier
  supplies, with its price now and the branch's par.

### 8. Hidden, as every module ships

`ordering.branch_orders` is registered hidden (CAP-P02). The administrator holds read, write
and approve. The seed grants:
- branch workers read and write;
- the warehouse and factory managers read, write and approve;
- the general manager read;
- the accountant nothing, as the control for IAM-003.

### 9. Kept out, deliberately

- **Notifications.** Telling a supplier an order arrived, or a branch it was sent, is a
  producer on the bell (ADR-0030). It is added with the screens, once the wording is agreed.
- **A branch's stock.** Q-06 decides a branch's business day first. Until then a receipt
  records what arrived and moves nothing at the branch.
- **Charging the branch.** The amounts are recorded at transfer price. Posting them is
  module 16's work, under the payment freeze.
- **Suggested and automatic orders** (INV-015). The catalogue carries the par, so the screen
  can suggest the par less what is on hand, as the warehouse did. Automatic orders wait for
  a branch stock record.
- **Delivery notes with lots.** Module 14 owns lots.
- **Partial dispatch.** An approved order is sent whole.

## Consequences

- **Stock is right while an order waits.** The supplier's balance falls when the van leaves,
  not when a manager approves.
- **Every correction is visible.** A wrong dispatch or receipt is never edited, only
  reversed, with who, when and why. The reversal is refused once a count covers it.
- **An order cannot be priced at nothing.** A pack without a transfer price is refused at
  placing. The price list must be complete before a branch can order.
- **One more decision log.** `db:check` finds it by name, so it is append-only like the
  others, without a new check.
- **The stock route refuses two more kinds.** A dispatch or a return is reversed only through
  its order.

## Questions for the owner

1. **The note on a rejection.** Is a typed reason enough, or should a rejection pick from a
   list?
2. **Who receives at a branch without an area.** BR-002 has none, so its workers cannot
   receive there. Is every branch given an area before the switch-on?
3. **Partial dispatch.** Should a second van ever carry the rest of an order?
4. **The bell's wording.** What should a supplier be told when an order is placed, and a
   branch when it is sent, approved or rejected? The producers wait on it (§9).

## Verification

- **pgTAP `200_branch_orders_test.sql`** (119 tests) covers every refusal named above, the
  full lifecycle at a branch, the reversals, the reads by side, and a control for each rule.
- **`db:check`** adds:
  - `branch-order-guard-triggers-exist`;
  - `branch-orders-match-their-decisions`, which holds every order equal to its placing and
    latest decision;
  - `branch-order-stock-matches-its-decisions`, which holds every dispatch and return equal
    to the lines it moved;
  - retry probes on all nine write routes;
  - four two-session races:
    - two first orders for one branch and supplier;
    - a cancellation racing a dispatch;
    - two orders numbered at once;
    - a change racing its item's source moving away.

## Addendum — 2026-12-15: the data layer (module 10, step 2)

0026's nine write routes and three reads are reachable over HTTP through one edge function,
`branch-orders` (`supabase/functions/_shared/branch-orders.ts`), built as `purchase-orders`
is (ADR-0032's step 2 addendum). Nothing about the routes changed.

- **The routes:**
  - `GET /` lists orders newest first, asked at the query's `facility_id`: a branch, a
    supplier, or the organisation without one. `state` narrows it. A full page of 100, or
    of `limit`, 1 to 500, answers `next_before`, a `seq` as decimal text.
  - `GET /{branch_order_id}` reads one order whole; `GET /catalogue` reads the order form,
    `branch_id` and `supplier_id` in the query.
  - `POST /` places an order: `decision_id`, `branch_order_id`, `facility_id`, `branch_id`,
    `supplier_id`, `lines`, `note` and `position`.
  - `POST /{branch_order_id}/change`, `/approve`, `/reject`, `/cancel`, `/dispatch`,
    `/receive`, `/dispatch/reverse` and `/receipt/reverse` decide about an order. Each
    states `decision_id` and `facility_id`. A change and an approval also state
    `expected_decision_id` and `lines`, a receipt its `lines`. A rejection, a cancellation
    and both reversals state a `note`. A dispatch and both reversals may state an
    `override_reason`.
- **The decision and the order are the path.** No body names a kind or a state, and an
  order named in a body is ignored.
- **The actor is the session's,** through `withSession` (ADR-0025). A Node control test
  forges it in every way a body or header could, on all nine writes.
- **The edge checks shape, the database checks rules.** Three shape rules are this module's
  own:
  - **A write states where it acts from.** `facility_id` is always present: a facility, or
    null for someone acting for the organisation. Absent or empty is a 400. Read as the
    organisation, it would skip the position for an administrator, or ask a worker's
    permission where they hold none.
  - **A position is stated whole** on the four writes a branch makes: place, change,
    cancel and receive. `position` is always present: null, or `latitude`, `longitude`
    and `accuracy_m`, each decimal text. A number is a 400, so nothing passes through a
    float, as for an area (ADR-0028's step 2 addendum). Nothing of it is kept (B6).
  - **A line carries on only what it is.** An order line keeps only its pack and its
    quantity as decimal text, and a receipt line its `line_no`, `short_quantity` and
    `damaged_quantity`. Anything else is dropped, since 0026 refuses a line that names
    more. No line names a price: 0026 takes the one in force when the order was placed.
    An approval's `lines` is null to approve the order as it stands (B7).
- **A retry is answered on the order's log.** Every write's retry is 409
  `already_recorded` on `branch_order_decision_pkey`, a dispatch's and a receipt's
  included: 0026 asks its own log before the stock one. `branch_order_stale` is a 409
  `stale`. The console confirms a retry through the order's decisions.
- **Documents and forms.** A placement, a change, an approval and a receipt carry up to
  200 lines, within 64 KiB, as module 8's. The rest are forms, within 8 KiB.

**Verified:**
- Node tests (`supabase/functions/_shared/test/branch-orders.test.ts`, 15 tests) cover the
  actor, every route's arguments, the paths that are not routes, and every shape refusal,
  with a control for each rule.
- The Deno test (`supabase/functions/_deno/test/branch-orders.test.ts`) runs every route
  as `erp_edge`, rolled back. It covers:
  - placing from inside the area, and refusals for no position and for one 2 km away;
  - a change and an approval against their stamps;
  - a dispatch that moves 40 kg out of WH-001, refused by the stock route;
  - a receipt that returns the short half carton and not the damaged one;
  - both reversals;
  - a cancellation and a rejection;
  - the reads by side.

## Addendum — 2026-12-15: the screens (module 10, step 3)

The console places and decides about branch orders through the `branch-orders` function.
Nothing about the routes changed.

- **One entry, "Branch orders", in the Ordering group.** It shows only where read on branch
  orders and on items is held and nothing is hidden (navigation.ts, `alsoReads`), since
  every order read asks both. A typed URL meets the same answer.
- **Where the person works decides the side** (branch-orders.ts, `orderPlace`):
  - at a branch, the branch side;
  - at a warehouse or factory, the supplier side;
  - organisation-wide, either side, with no position;
  - at an office, nothing.
- **What is offered is 0026's gates, read where the person works** (`branchOrderRights`,
  `orderActions`). Nothing is offered in a preview, where the capability admits no new
  work, or at a facility not open.
  - **Pending:** the branch side may change or cancel the order, and the supplier side may
    approve or reject it.
  - **Approved:** the supplier side may send or cancel it.
  - **Sent:** the branch side may record what arrived, and the supplier side may reverse
    the dispatch.
  - **Received:** the supplier side may reverse the receipt.
  - **Organisation-wide,** each is offered as either side would be.
  - **Writes and stock.** The supplier side's approve, reject and cancel ask approve on
    branch orders. A send and both reversals also ask write on stock, since they are
    stock movements (0026).
- **The list (`#branch_orders`)** shows orders newest first, narrowed by state, a page of
  100 at a time. The columns depend on the side: a branch sees its suppliers, a supplier
  its branches.
- **An order is placed (`#branch_orders/new`)** only at a branch or organisation-wide.
  - **The supplier chooser.** At a branch, it offers the open warehouses and factories,
    read from the cut-off list, which a branch's staff may read. Organisation-wide, it
    offers the brand's warehouses and factories among the session's facilities.
  - **The packs.** Only priced packs are offered (§5). The estimate is worked out in
    BigInt from the text typed, rounded half up as module 8's lines are (`lineAmount`).
  - **The lines.** A repeated pack is named by its line before sending.
- **An order's page (`#branch_orders/{id}`)** shows:
  - the order's facts;
  - its lines, priced at the moment it was placed;
  - its receipts, the one standing marked;
  - every decision.

  Eight forms open from it, each with its own lifecycle (`write.test.ts`).
  - **A change or an approval** starts from the lines in force and states them again
    whole, against the stamp the history marks. An approval that changes nothing sends
    `lines: null` (B7).
  - **A rejection, a cancellation and both reversals** need a note.
  - **A send and both reversals** offer an override reason only to someone who holds the
    stock override. When 0026 refuses them because stock would go below zero, the form says
    whether the override is held.
  - **A receipt** asks only for what did not arrive and what arrived damaged. A blank is
    0. Both are compared to what was sent exactly, in BigInt, never as floats.
- **The position is read only when acting at the branch** (B5, `asksPosition`):
  - on placing, changing, cancelling a waiting order, and receiving;
  - it is read from the browser when the form is sent;
  - it is sent as decimal text the edge's own patterns accept (`positionOf`);
  - it is never shown or kept.

  A refusal for no position, one outside the area, or one too vague says what to do. The
  fields are held while it is read.
- **Start over reads the order again** and says "already saved" when its history holds the
  lost decision (`holdsDecision`). Every write, a send and a receipt included, is a
  decision on the order's log.
- **A refusal saying the order moved on reads it again** (`stateMoved`). If someone else
  approved, sent, cancelled or received the order while its page was open, 0026 refuses
  the write by its state (`branch_order_not_pending` and its three kin). It checks the
  state before the stamp, so this is not `stale`. The page keeps the refusal above the
  order and offers what the new state takes (found in review).
- **Every refusal 0026 can give is worded.** The test reads the migration's constraints,
  as for every module.

**Not built here:** the bell's producers. §9 added them "once the wording is agreed", and it
is not. They are a database change, so they come as their own migration once the owner
agrees the wording (question 4).

**Verified:**
- **Node tests** (`apps/console/test/branch-orders.test.ts`, 14 tests) cover:
  - the client's paths and bodies;
  - the position's text against the edge's patterns, and that it is asked only at a branch;
  - lines, the estimate and receipts, with a float control;
  - rights and actions by side and state;
  - the screens' source rules;
  - the routes;
  - every constraint worded;
  - the states and kinds, read from 0026.
- **`write.test.ts`** holds the page's eight forms.
- **A browser run against a scratch stack** ran the module end to end:
  1. the cashier at BR-001 cancelled the seeded waiting order and placed one for 3 cartons
     of chicken from WH-001, from inside BR-001's area;
  2. the warehouse manager at WH-001 raised it to 4 on approval and sent it;
  3. the cashier recorded half a carton short.

  The history and the receipt read back as recorded, in English and in Arabic at phone
  width, with no page errors.

## Addendum — 2026-12-15: the staff testing pack (module 10, step 5)

[`docs/lab/uat/branch-orders.md`](../lab/uat/branch-orders.md), with its Arabic version,
which needs a native speaker's review before use. In it:
- a worker at BR-001 orders, changes, cancels from 2 km away, and receives;
- the warehouse manager approves with a line reduced, sends, and reverses a receipt and a
  sending;
- a second worker at BR-001, a worker at BR-002 and the accountant each see only what
  they should.

Twelve questions for the owner come before the session: this ADR's four, then eight the
staff will meet.

Every figure in it was first run in a browser against a freshly built scratch database,
by two sessions, and every quotation was checked against the text the screens showed.

The pack evidences two requirements proposed with it, `INV-P08` (an order) and `INV-P09`
(sending and receiving), and `IAM-P11` at a branch.

**Found writing it:**
- **The stock screens did not know 0026's two kinds.** A sending's stock movement was
  headed `stock_kind_dispatch`. The console's test read the kinds from 0023, named as the
  latest, so 0026's widening passed unseen. It now finds the latest definition across
  every migration, and `dispatch` and `return` have labels: "Sent to a branch" and
  "Returned short by a branch".
- **The history said every approval changed the lines.** 0026 copies the lines in force
  into an approval made as it stands, so `lines_stated` is true of every approval, and
  "Lines changed on approval" showed on each one. The label is gone, and a control holds
  that no screen reads `lines_stated`. Saying whether an approval changed anything needs
  the read to compare an approval's lines with those before it, which is a database
  change. It is the owner's question G in the pack.

## Addendum — 2026-12-16: the bell (question 4)

§9 kept the bell's producers out "until the wording is agreed". Migration
`20261216001000_branch_order_alerts.sql` (0032) adds them, built on the recommended answer to
question 4, which was put to the owner on 2026-12-16: **each decision tells the side of the
order that did not make it, and never the person who made it.**

| Told at the supplier | Told at the branch |
|---|---|
| order placed, changed, received; cancelled while it waited | order approved, rejected, sent; cancelled once approved; a dispatch or a receipt reversed |

- **The side is read from the decision.** Every kind but one belongs to one side (§1). A
  cancellation is the branch's while the order waits and the supplier's once it is approved,
  so it is read from the state the decision before it left. Someone acting for the
  organisation is told as the side whose decision they made.
- **Who, at that side:** whoever may open the order there now, by 0026's two reads, branch
  orders and items, capability state and grant alike (ADR-0030, N2). That is the branch's
  whole staff (B4). An organisation-wide reader is told at every facility, as a stock
  notification already tells them.
- **What a row holds:** the decision's id and the order's id. The number and both sides'
  codes are read when the bell is read; the note is not copied, since it may name a person.
- **The producer** is an ordinary `AFTER INSERT` row trigger on `erp.branch_order_decision`,
  with no `WHEN`: one decision is one row, so it fires once, in the route's transaction, and a
  refused route tells nobody. `db:check` requires it, and asks after the probes that every
  branch order notification is of its decision's kind, at the other side, to someone other
  than the actor (`branch-order-notifications-match-their-decisions`, written from this table,
  not from the function).
- **The bell's page** gains a `branch_order` column: the order's id, number and both sides'
  ids and codes, `null` on every other kind. A new column cannot be added by `CREATE OR
  REPLACE`, so `erp.list_notifications()` is dropped and made again, with its grant.
- **The seed's orders tell nobody.** A seed states a position (0087), and a position is not
  news: 0087 holds the producer off for its one insert, so the seed still holds no
  notification and two builds stay identical.

**The words** (English, and Arabic awaiting a native speaker's review):

| Kind | English | Arabic |
|---|---|---|
| placed | New order {number} from {branch} | طلب جديد {number} من {branch} |
| changed | Order {number} from {branch} was changed | عُدّل الطلب {number} من {branch} |
| cancelled | Order {number} from {branch} was cancelled | أُلغي الطلب {number} من {branch} |
| received | Order {number} was received at {branch} | استُلم الطلب {number} في {branch} |
| approved | Order {number} was approved by {supplier} | وافق {supplier} على الطلب {number} |
| rejected | Order {number} was rejected by {supplier} | رفض {supplier} الطلب {number} |
| sent | Order {number} is on its way from {supplier} | الطلب {number} في الطريق من {supplier} |
| sending reversed | The dispatch of order {number} from {supplier} was reversed | أُلغي إرسال الطلب {number} من {supplier} |
| receipt reversed | The receipt of order {number} was reversed by {supplier} | ألغى {supplier} استلام الطلب {number} |

The console opens a branch order notification on the order's page: at its side, or
organisation-wide, where 0026 reads every order, or after switching to its side, as a stock
notification does. Nothing is pushed to a phone (ADR-0030, N1).

**Not here:** lot lines on a branch order belong to module 14. The lot kinds (0030) are
still shown by their key until module 14's console step words them; the console's test now
reads the latest kinds across every migration and names those two as awaiting words, so a
later kind cannot arrive unworded unseen.

**Verified:** pgTAP `205_branch_order_alerts_test.sql` (24 tests, controls marked); `db:check`
(the producer, and the rule above, after the probes); the Deno notifications test (a
rejection through the branch-orders function tells the branch, named, and not the
rejecter); Node tests in `apps/console/test/notifications.test.ts`.

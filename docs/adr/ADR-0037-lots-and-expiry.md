# ADR-0037 — Lots and expiry: which stock expires when, and which lot each movement took

- **Status:** Proposed. The owner decided L1 to L4 (§1) on 2026-12-16, and module 14's
  database layer was built under it the same day (step 1 addendum). The questions below are
  decided before the module is switched on
- **Date:** 2026-12-16
- **Requirements:** INV-004 · INV-012 · MFG-007 · MFG-008 · INV-006 · INV-007 · IAM-006 ·
  IAM-008 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0024 · ADR-0029 · ADR-0032 · ADR-0034 · ADR-0036 · invariants I-6, I-7,
  I-8 · `supabase/migrations/20261216000100_lots_and_expiry.sql` ·
  [`../estate/process-mapping-lots-and-expiry.md`](../estate/process-mapping-lots-and-expiry.md)

## Context

The warehouse kept lots for the factory's items only. A trigger on the factory's stock
counter read a session setting to learn why stock moved. A rise began a lot, dated that day,
and given an expiry only when production made it. A fall took from the lots that expired
first, and recorded which lots an order line took so that a return could put them back.
When the 2026-10-13 fix landed, the lots held only the stock above zero. An order to a
branch could take expired lots when nothing else was left.

The PRD asks for lots across food and factory stock (INV-004), expiry alerts and
first-expiry-first-out picking (INV-012), shelf-life rules for what is made (MFG-007), and
traceability forward and backward between materials, batches and the branches that received
them (MFG-008).

Every movement in this system already passes one seam, `erp.post_stock()` (ADR-0029). That
covers the stock route, purchase receipts (ADR-0032), branch dispatches and returns
(ADR-0034) and production (ADR-0036). Lots are built under it.

## Decision

### 1. The owner's four decisions (2026-12-16)

| | Question | Decided |
|---|---|---|
| L1 | Which stock has lots? | **Every warehouse and factory: what is made and what is bought.** A purchase receipt line states the expiry printed on the supplier's label |
| L2 | Where does a made item's expiry come from? | **A rule per item**, set and changed as a recorded decision: a shelf life in days. A batch's lot expires at its business day plus that shelf life; nobody types another date |
| L3 | Which lots does stock leave? | **First expiry first out, automatically**, each lot taken recorded against the movement (MFG-008). An expired lot is never dispatched to a branch or used in a batch; it is written off, from its lot |
| L4 | How are staff told? | **The bell**, at a warning period set per item and again at expiry, told to whoever reads that facility's stock (§7) |

### 2. A lot rule per item

`erp.lot_rule` is the projection of `erp.lot_rule_decision`, one per item, organisation-wide.
It is set or cleared by whoever may write the item master (`inventory.items`, organisation-
wide), against the stamp of the rule in force (`expected_decision_id`, as every setting
here). A set states:
- **a warning period** in days, 0 to 365, which the bell reads (§7);
- **a shelf life** in days, 1 to 3650, only for a kind a recipe makes: a semi-finished item
  or a finished product. A batch of an item without one is refused. A finished product
  that is bought in, as the cola is, has none; its expiry, like every bought item's, comes
  from its label.

**An item has a rule if and only if it expires.** A purchase of an item with a rule states
an expiry on every line, and a purchase of an item without one states none
(`lot_expiry_stated_iff_rule`). A batch of an item whose rule has no shelf life is refused
(`lot_rule_has_no_shelf_life`). An item without a rule keeps lots of unknown expiry.

### 3. A lot, and what moved it

`erp.stock_lot` holds one row per lot at a warehouse or factory: its item, a code
(`<item code>-<yymmdd>-<n>`), the business day it began, its expiry or none, what began it,
and what it holds now. `erp.stock_lot_ledger` is append-only: one row per lot that a ledger
entry put stock into or took stock out of, with the base quantity. A lot's holding is its
opening quantity, plus what went in, less what came out, and never below nothing.

**The lots hold the stock above zero.** For every facility and item, the lots add up to the
balance when it is positive and to nothing otherwise. A movement into stock first fills any
shortfall, and only the rest begins a lot. A movement out of stock takes from lots only what
they hold; the rest is the shortfall D1's override allows.

### 4. Where a lot begins, and what it takes

Each ledger entry of a decision is allocated in line order, inside `erp.post_stock()`, under
the stock key lock it already holds.

**Into stock.** What is left once any shortfall is filled:
- **a receipt** begins a lot expiring on the line's stated expiry. An expiry before the
  receipt's own day is refused (`lot_expiry_already_passed`);
- **a production output** begins a lot expiring on its business day plus the item's shelf
  life (§2);
- **a return from a branch** goes back to the lots its dispatch took, last taken first. The
  receive route names that dispatch, and nothing already returned to it is returned again;
- **a reversal of a movement out** goes back to the lots that movement took;
- **anything else**, an adjustment in or a count that found more, begins a lot of unknown
  expiry (question 2). So does anything left over from the two before.

**Out of stock.** At most what the lots hold:
- **a waste, damage or expiry naming a lot** takes from that lot. More than it holds is
  refused (`stock_lot_holds_less`);
- **a dispatch, or a batch's use,** takes first expiry first out from the lots in date at
  its business day. If those cannot cover what the lots must give, it is refused
  (`stock_lot_only_expired_left`): the expired lots are written off first (L3);
- **a reversal of a movement in** takes first from the lots that movement put stock into,
  then first expiry first out;
- **anything else**, including a count that found less, takes first expiry first out from
  every lot, expired ones first.

First expiry first out orders by expiry, unknown last, then by the day the lot began, then
by the order lots began in. A lot is in date through its expiry day, as a label's "use by"
reads, and expired from the day after, on the facility's business day.

### 5. Stock already held

The migration begins one opening lot per facility and item holding stock, of unknown expiry,
dated on the business day of the decision that last moved it, and stamped with that decision.
The seed's stock is synthetic; a real database holds none yet.

### 6. What is read

- `erp.stock_lots()`: the lots of one item, or every item, at one facility, with what each
  holds and its expiry state that day. Read with stock (`inventory.stock`, read).
- `erp.lot_trace()`: forward, every movement out of a lot with the branch order or batch it
  belongs to; backward, for a lot a batch began, the lots that batch used (MFG-008).
- `erp.lot_rules()` and `erp.lot_rule_history()`: the rules in force and one item's history.
  Read with items.

### 7. The bell, next

The bell's producers so far fire on writes. An expiry arrives with the calendar, not with a
write. The alert is built as step 1b, before the data layer, by one of two means. The first
is a sweep run when the bell is read, so that a lot that crossed its warning period is told
on the next click, once per lot and stage. The second is a scheduled job, which needs
`pg_cron` on the hosted project. The first changes no hosted configuration, and is
proposed (question 4).

## Consequences

- Every movement says which lots it took or began, so a branch delivery is traced to the
  batches and receipts behind it, and a batch to the lots it used.
- A dispatch can be refused although the balance covers it, when the stock in date does not.
  The warehouse sent expired stock in that case.
- A purchase receipt of an expiring item needs its expiry typed. Module 8's console form
  gains a field in step 3.
- The stock route's write-offs gain an optional lot, in step 2.

## Questions before switch-on

1. **Who sets lot rules?** Today it is whoever writes the item master. Should food safety, or
   the factory manager, set shelf lives instead?
2. **Stock that appears without a label.** An adjustment in, or a count that found more,
   begins a lot of unknown expiry, dispatched last. Should an adjustment in of an expiring
   item state an expiry, and should a count count lot by lot?
3. **A supplier's own lot number.** Should a receipt line keep the supplier's batch number
   from the label, for a recall?
4. **The bell's timing.** Is "told on the next click" enough, or must the factory be told
   at a set hour even when no one is signed in? **Decided by the owner on 2026-12-16: the
   next click is enough.** The sweep when the bell is read (§7, step 1b addendum) is the
   means; no scheduled job is needed.

## Verification

- pgTAP `230_lots_and_expiry_test.sql`.
- `db:check`: guard triggers on the lot tables, `lot-rules-match-their-decisions`,
  `stock-lots-match-their-ledger`, and a retry probe on both rule routes.

## Step 1 addendum (2026-12-16): the database layer

`supabase/migrations/20261216000100_lots_and_expiry.sql` (0029) builds §2 to §6.

- **Lot rules.** `erp.lot_rule_decision` and its projection `erp.lot_rule`, set by
  `erp.set_lot_rule()` and cleared by `erp.clear_lot_rule()`. Each asks write and read on
  items organisation-wide, answers a retry on `lot_rule_decision_pkey`, and checks the stamp
  read (`lot_rule_stale`). A rule set as it stands is refused (`lot_rule_unchanged`); a
  shelf life on any other kind is refused (`lot_rule_shelf_life_is_for_what_is_made`). The
  routes take the rule's advisory key exclusively. The seam takes it shared before reading a
  rule for a receipt or a batch, so a line is judged by the rule before or after a change,
  never half of each. No two-session probe holds this yet.
- **Lots.** `erp.stock_lot` holds what each lot holds, stamped with the decision that last
  moved it. `erp.stock_lot_ledger` records each lot's share of each ledger entry, under
  composite keys to the entry and the lot. Guards bind the owner too: a lot's item, code,
  day, expiry and beginning never change, and a lot is never deleted or truncated.
- **The seam.** `erp.post_stock()` is replaced whole, a third time, with two changes marked
  `LOTS`:
  - It validates three line keys by kind: `expiry_date` on a receipt, `lot_id` on a waste,
    damage or expiry, and `returns_from` on a return. Any of them on another kind is
    refused (`stock_line_lot_not_for_kind`).
  - It calls `erp.allocate_stock_lots()` after the ledger rows and before the balance,
    under the stock key lock it already holds.
- **Receipt routes.** 0023's purchase receipt route now accepts `expiry_date` on a line.
  0026's branch receipt route passes the order's standing dispatch as `returns_from`.
- **Opening lots.** `erp.open_stock_lots()` opens them (§5). The migration calls it.
  Seed `0089_lots.sql` states the seed's opening lots, and the strips' rule (warned a day
  before, 3 days' shelf life), as literal rows, so that two builds are identical.
- **Reads.** `erp.stock_lots()`, `erp.lot_trace()`, `erp.lot_rules()` and
  `erp.lot_rule_history()` (§6). A lot's state is `expired`, `due`, `in_date` or
  `unknown`, by the facility's day.

**Verification.**
- pgTAP `230_lots_and_expiry_test.sql`: 64 cases.
  - pgTAP 220 now sets a lot rule for the items its suite makes.
- `db:check`:
  - `lot-guard-triggers-exist`;
  - `lot-rules-match-their-decisions`;
  - `stock-lots-match-their-ledger`, run on the seed and again after the probes;
  - retry probes on `set_lot_rule` and `clear_lot_rule`.
  - A control that breaks one lot's holding makes `stock-lots-match-their-ledger` report
    both the balance and the lot.

**Not built yet:**
- the bell (step 1b, §7), built in the step 1b addendum below;
- the edge routes: `lot_id` on the stock route's write-offs, `expiry_date` on a purchase
  receipt line, and the lot reads (step 2);
- the screens (step 3);
- the staff testing pack (step 5).

Until step 2, the purchase edge drops `expiry_date`. A purchase of an item that has a rule
is therefore refused by name (`lot_expiry_stated_iff_rule`). Rules are set only by
whoever writes the item master, and the module is not switched on, so no such rule is set
outside the seed's strips.

## Step 1b addendum (2026-12-16): the bell's expiry alerts

`supabase/migrations/20261216000200_lot_expiry_alerts.sql` (0030) builds §7 by its first
means, the sweep when the bell is read. It changes no hosted configuration. The owner
answered question 4 on 2026-12-16: being told on the next click is enough, so no scheduled
job is built.

- **The sweep.** `erp.sweep_lot_alerts()` looks at every lot that holds something and has an
  expiry, at every facility, by that facility's own day. It reads a lot's stage as
  `erp.stock_lots()` does: expired after its expiry day, and due when its expiry is no more
  than the item's warning period away (0 for an item with no rule). A lot not yet recorded
  at the stage it has reached is recorded, and whoever may read that facility's stock and
  items is told. Nobody acted, so the reader is told too.
  - A lot first found expired is told expired only, not warned behind it.
  - A lot that holds nothing is not told.
  - One read anywhere sweeps every facility. What each person is shown stays their own.
- **Once per lot and stage.** `erp.lot_alert_log` is append-only. It records the lot, the
  stage, the day it was found, the expiry and warning period it was judged by, and what the
  lot held. "Once" is asked of the log, not of the notifications. So a lot found when nobody
  could be told is still found once, and someone given access later is not told of the past.
- **Never holding a bell.** The sweep takes its advisory lock with
  `pg_try_advisory_xact_lock()`. A read during another's sweep skips its own sweep, and the
  next read finds whatever is left. A blocking lock would queue every bell in the
  organisation behind one.
- **The bell.** `erp.notification` gains `lot_alert_id` and two kinds, `lot_due` and
  `lot_expired`. Each names its alert, at the alert's facility and of its stage, once per
  person. Its data holds the item, the lot, what it held and its expiry: ids, a quantity and
  a day. `erp.notification_is_open_to()` asks read on stock and items there, as the lot list
  does. `erp.count_unread_notifications()` and `erp.list_notifications()` sweep after their
  gate and are no longer `STABLE`. The page names a lot notification's lot, with its code
  read at that moment and its expiry. Marking read does not sweep.

**Verification.**
- pgTAP `240_lot_expiry_alerts_test.sql`: 23 cases.
- `db:check`:
  - `lot-alerts-match-their-lots`, run on the seed and again after the probes;
  - the alert log under `every-decision-log-is-append-only` and its runtime probe;
  - a two-session probe: a bell read during another's sweep finishes first, and the lot is
    told once. With a blocking lock the probe fails.

**Not built yet:** the console's words for the two kinds, and opening a lot from the bell
(step 3). Until then the console shows the two kinds by their key and offers nothing to open,
as it does for any kind it does not know.

## Step 2 addendum (2026-12-16): the edge

0029's reads and rule routes are served by a sixteenth edge function, `lots`:

| Route | Calls |
|---|---|
| `GET /lots?facility_id[&item_id][&held]` | `erp.stock_lots()` |
| `GET /lots/{lot_id}/trace?facility_id` | `erp.lot_trace()` |
| `GET /lots/rules[?facility_id]` | `erp.lot_rules()` |
| `GET /lots/rules/{item_id}[?facility_id]` | `erp.lot_rule_history()` |
| `POST /lots/rules/{item_id}` | `erp.set_lot_rule()` |
| `POST /lots/rules/{item_id}/clear` | `erp.clear_lot_rule()` |

A lot moves only through the routes that already move stock, so two existing functions carry
the rest of §4:

- **`stock`**: a line may carry `lot_id`, a UUID, or `null` or nothing for none. Only a
  write-off may name one (0029's `stock_line_lot_not_for_kind`); a lot gives no more than it
  holds (`stock_lot_holds_less`).
- **`purchase-orders`**: a receipt line may carry `expiry_date`, as `'YYYY-MM-DD'` text
  checked on the calendar, as a report's day is. Whether it must, or must not, be stated is
  0029's `lot_expiry_stated_iff_rule`. A receipt line naming a `lot_id` has it dropped: a
  receipt begins its lot, it does not choose one.

As every module's function: the actor is the token's person (ADR-0025), the edge checks shape
only, and a database refusal reaches the person in 0029's words.

Three rules are the function's own:

- **A rule's item is the path, and a rule names no facility.** It is the item's,
  organisation-wide (§2). Set and clear read no item and no facility from the body.
- **The stamp is stated.** A set's `expected_decision_id` is present: the rule the form read,
  or `null` where the item never had one. Absent or empty is a 400, never read as "none". A
  clear's is always a decision. A retry is 409 `already_recorded` on
  `lot_rule_decision_pkey`; a stamp that moved is 409 `stale` on `lot_rule_stale`.
- **Days are JSON integers; a shelf life is present.** `warning_days` and `shelf_life_days`
  sent as text or a fraction are refused. `shelf_life_days` absent is a 400; `null` says
  none. Their ranges, and that a shelf life is only for what is made, are 0029's.

What is answered: days as `'YYYY-MM-DD'` text, quantities as decimal text, a ledger entry's id
as text.

**Verification.**
- Node: `supabase/functions/_shared/test/lots.test.ts`, and the new cases in `stock.test.ts`
  and `purchase-orders.test.ts`.
- Deno: `supabase/functions/_deno/test/lots.test.ts`. A cashier reads no warehouse lot. Then,
  rolled back, every route runs as `erp_edge`. A write-off through `stock` names the
  chicken's opening lot, and the lot's story tells it.

**Not built yet:** the console's lot screens, the expiry field on a receipt, the lot picker on
a write-off and the bell's words (step 3).

## Step 3a addendum (2026-12-16): the console's lots, write-offs, receipts and bell

- **An item's stock card lists its lots** at the facility worked at, first expiry first out as
  0029 lists them, each with its expiry and its state by the facility's day. A lot's history
  is read only when the person asks for it, at this facility. A batch's lot names the lots it
  was made from, and a lot used in a batch names the lot it went into (MFG-008).
- **A write-off line may name its lot.** Waste, damage and expiry, 0029's write-offs, offer a
  choice of the lots held here, read once as the line is added, or "First to expire". Nothing
  else names a lot, and a lot chosen before the kind changed is dropped.
- **A purchase receipt line takes the expiry on the label**, as a cash purchase's does. It is
  sent only where it was typed; whether an item must have one is 0029's
  `lot_expiry_stated_iff_rule`, worded in both languages.
- **The bell has words for `lot_due` and `lot_expired`.** Each names its lot and expiry, and
  opens the item's stock card at the lot's facility, after switching there.

Node tests: `apps/console/test/notifications.test.ts`, `stock.test.ts`, `purchase-orders.test.ts`.

**Not built yet:** the staff testing pack (step 5), written in the step 5 addendum below.

## Step 3b addendum (2026-12-16): an item's expiry rule on its page

The item page shows the item's expiry rule: its warning period and, for what a recipe makes,
its shelf life, or that it is not kept by expiry date. Where the page offers item changes,
which is organisation-wide on an active item, as 0029's routes ask, it sets, changes and
clears the rule.

- **The stamp is the history's.** The rule's history is read on the page. A set is stated
  against its newest decision, a clearing included, or `null` where the item never had a
  rule. A clear is stated against the rule in force. The stamp is fixed when the form opens.
- **Days are whole numbers**, sent as JSON numbers within 0029's ranges, read from the
  migration by the test. A shelf life is offered only for what a recipe makes.
- Every 0029 rule refusal is worded in both languages. So is a batch's refusal for an item
  kept by expiry with no shelf life.

Node tests: `apps/console/test/lots.test.ts`.

## Wave 2 addendum (2026-12-16): a return to a supplier draws lots

0042 (ADR-0052) replaces `erp.post_stock()` from 0029's copy with one kind added, `supplier_return`,
and that kind among those the stock route reverses. Nothing about lots changes: a return is an
outward movement, so it is allocated first expiry first out like a waste; it names no lot, as
only a write-off does; it states no expiry, as only a receipt does; and its reversal goes back to
the lots it took. Agreed with the lots thread before it was written. `stock-lots-match-their-ledger`
and pgTAP 230 and 240 pass with it, and pgTAP 420 holds the lots above zero after a return.

## Step 5 addendum (2026-12-16): the staff testing pack

[`docs/lab/uat/lots.md`](../lab/uat/lots.md), with an Arabic copy, is run by the warehouse
manager, with the administrator and the factory manager on a second computer and a branch
worker for a few minutes. On the test data as rebuilt, it sets an expiry rule on rice,
receives rice with its label's expiry and refuses one without it or already passed, reads
the lots on the stock card first to expire first, is told once by the bell, writes off from
a named lot and from the first to expire, dates a batch's lot by the strips' shelf life, and
clears the rule, the lot keeping its expiry.

It evidences INV-004 and INV-012 (`annotations.yaml`), and exercises MFG-007 and MFG-008
without evidencing them: nobody approves a rule (question 1), and nothing in the session is
sent to a branch or made from a lot. Questions 1 to 3 are its owner questions A to C, beside
three the session's staff meet: whether "in date through the expiry day" suits a best-before
date, who the bell tells, and where lots are switched on.

The module is switched on only once the pack is signed.

## Answers addendum (2026-12-16 and 2026-12-17): the pack's questions

The owner answered the staff testing pack's questions A to F, one at a time:

| | Question | Answer |
|---|---|---|
| A | Who sets lot rules (question 1)? | **As built:** whoever writes the item master, alone, with no second approval. MFG-007's "approved" is met by the recorded decision and its reason |
| B | Stock that appears without a label (question 2)? | **As built:** a lot of unknown expiry, dispatched last. No expiry on an adjustment in, and no count by lot |
| C | A supplier's own lot number (question 3)? | **Yes, optional.** A receipt line may keep the supplier's batch number from the label, shown on its lot, for a recall. Not built: a step of its own, database, edge and console |
| D | When is a lot expired? | **As built:** in date through its expiry day, expired the day after, for every item, use-by or best-before |
| E | Whom does the bell tell? | **As built:** whoever reads that facility's stock and items, the person who received the goods included |
| F | Where is the module switched on? | **Everywhere at once,** at every warehouse and factory, for every role that already reads stock, once the pack is signed |

Questions 1 to 3 above are answered by A to C. The module is switched on, as F says, once the
pack is signed; C's batch number follows as its own step and does not hold the switch-on.

## Supplier batch number addendum (2026-12-17): answer C built

The owner answered the pack's question C on 2026-12-17: a receipt line may keep the supplier's
own batch number from the label, for a recall. The owner then chose to build it before the
module is switched on.

`supabase/migrations/20261217000100_supplier_lot_on_receipts.sql` (0110):

- **Kept on the receipt line.** `erp.purchase_receipt_line.supplier_lot` is optional on any line,
  whether or not the item is kept by expiry date. It is stored without its outer spaces, is 1 to 64
  characters on one line (`purchase_receipt_line_supplier_lot_is_canonical`), and is written once
  under 0023's guard, which binds the owner too.
- **Read on the lot.** `erp.stock_lots()` is made again to answer `supplier_lot` for a lot a
  purchase receipt began, through the ledger entry that began it. Nothing changes in 0020's seam,
  in 0029's allocation, or in a lot's own row. A receipt line that only filled a shortfall began no
  lot, so its number stays on the receipt alone.
- **Edge.** A receipt line's `supplier_lot` is text or `null`. A number is a 400; length and spaces
  are 0110's to refuse by name. The lots read answers the number on each lot.
- **Console.** The receive form has a "Supplier batch no." column. A number is sent only where it
  was typed, without its outer spaces, and past 64 characters (counted by code point, as
  PostgreSQL counts) it is refused before sending, naming its line. The stock card shows the
  number under the lot's code.

A cash purchase states none: its slip seldom carries one, and the answer named receipts.

Tests: pgTAP `1100_supplier_lot_on_receipts_test.sql`; Node `apps/console/test/purchase-orders.test.ts`,
`supabase/functions/_shared/test/purchase-orders.test.ts`; the Deno purchase-orders test.


## Switch-on addendum (2026-12-17): lots go on with stock and items

Preparing the switch-on found that lots have no capability of their own. Every lots route
asks `inventory.stock` or `inventory.items` (0029, 0030), and the bell's lot alerts ask
the same two, so lots are open wherever stock and items are open, and nowhere else. On
2026-12-17 the owner chose to keep it that way rather than add a lots capability:

- **No migration switches lots on.** Lots go on with module 5's stock switch-on (held,
  ADR-0029's step 6 addendum) and module 1's items switch-on, wherever and whenever those
  go on.
- **The signed lots pack becomes a precondition of the stock switch-on.** Switching stock
  on at a facility switches lots on there too, so stock does not go on until the lots
  pack is signed, as well as its own.
- **Answer F holds within that.** Lots add no stage of their own: where stock is
  switched on, at one warehouse for a pilot or at every warehouse and factory, lots are
  switched on with it. "Everywhere at once" means no facility gets stock without lots.

A separate capability would let lots be turned off apart from stock, at the cost of a
migration that re-gates every lots route. It was offered and not chosen.

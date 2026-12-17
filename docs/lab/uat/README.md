# User acceptance test packs

Scripts that **representative business users** run, not engineers.

`ACC-006` requires cashier and kitchen user-acceptance testing plus documented
training readiness before executive acceptance. These packs are how that is
evidenced.

---

## How these differ from the acceptance scenarios

[`../test-plan.md`](../test-plan.md) holds `T-01`..`T-10` — system-level scenarios
with fault injection, run by the team, proving the platform behaves correctly
when things break.

These packs are the other half: **can a real cashier do their job on this?** A
system can pass every fault-injection test and still be unusable. Risk `R-09`
names exactly that failure — "management approves features but operational users
cannot perform real workflows".

| | Acceptance scenarios | UAT packs |
|---|---|---|
| Run by | The team | Representative users |
| Proves | The system is correct | People can operate it |
| Fails when | An invariant breaks | A person gets stuck or makes an error |

## The packs

Arabic versions of all twenty-two are in [`ar/`](./ar/) — see the note at the end of
this file before using them.

| Pack | Who runs it | Covers |
|---|---|---|
| [`cashier`](./cashier.md) | Cashiers | Order entry, payment, shifts, cash, corrections |
| [`kitchen`](./kitchen.md) | Kitchen staff | Slips, barcode readiness, changes and cancellations |
| [`menu`](./menu.md) | Head office, branch managers | Menu authoring, publication, availability snooze |
| [`items`](./items.md) | The item master's owner, a branch worker | Items and units, sign-in, bulk upload — module 1's step 5 (ADR-0024) |
| [`suppliers`](./suppliers.md) | The supplier list's owner, the warehouse manager | Suppliers, what they sell, contact erasure, bulk upload — module 2's step 5 (ADR-0026) |
| [`transfer-prices`](./transfer-prices.md) | Whoever sets transfer prices, the warehouse manager, a branch worker | Prices per pack, from now or set ahead, withdrawal, history — module 3's step 5 (ADR-0027) |
| [`facilities`](./facilities.md) | Whoever keeps the branch list, the warehouse manager, a branch worker | Branches and facilities, each branch's ordering area, closing and reopening, history — module 4's step 5 (ADR-0028) |
| [`stock`](./stock.md) | Whoever keeps the warehouse's stock, the factory manager, a branch worker | Balances, write-offs and adjustments, counts stated late, below zero with a warning or a stated reason, reversals, the stock card — module 5's step 5 (ADR-0029) |
| [`notifications`](./notifications.md) | Whoever looks after stock at the warehouse and the factory, the factory manager, the administrator, the accountant | The bell: told on the next click, what a notification says, marking read, opening one at its facility, who is never told, the idle sign-out with the console open — module 6's step 5 (ADR-0030) |
| [`stock-alerts`](./stock-alerts.md) | Whoever looks after the warehouse's stock, the administrator, the factory manager, the accountant, a cashier | What is low, minimums set in a pack and cleared, the bell when stock falls to a minimum, once per drop, the person who moved it told too — module 7's step 5 (ADR-0031) |
| [`purchase-orders`](./purchase-orders.md) | Whoever orders and receives the warehouse's stock, the accountant, the administrator, the factory manager, a cashier | Orders raised from a supplier's packs with their cost shown before sending, approval within a limit before VAT and never of one's own order, receipts into stock and their reversal, closing short and cancelling — module 8's step 5 (ADR-0032) |
| [`ordering-setup`](./ordering-setup.md) | Whoever sets where each item comes from and each facility's cut-off, the warehouse manager, the factory manager, a cashier | Which warehouse or factory supplies each item, each one's order cut-off at its own time, and branches' par levels entered in a pack, set from the facility that supplies the item, and read by a branch for itself alone — module 9's step 5 (ADR-0033) |
| [`branch-orders`](./branch-orders.md) | A worker at a branch, the warehouse manager, a second worker at the branch, a worker at another branch, the accountant | A branch's orders placed from priced packs with their cost shown before sending, changed or cancelled while they wait and only from inside the branch, approved with lines changed or rejected by the warehouse, stock leaving on sending and a shortage coming back on receipt, and a mistaken sending or receipt reversed through its order — module 10's step 5 (ADR-0034) |
| [`branch-order-reports`](./branch-order-reports.md) | The accountant, the warehouse manager, a worker at a branch | What each branch received usable from the warehouse and what it came to, by item or by branch, over a month or chosen days, a reversed receipt no longer counted, a CSV of what is shown opened in a spreadsheet, and never read at a branch — module 12's step 5 (ADR-0035) |
| [`production`](./production.md) | The factory manager, the warehouse manager, a worker at a branch | Recipes read as versions, a change set ahead and withdrawn, a batch recorded from its recipe with what was really used kept beside what was expected, below zero with a stated reason, stock after a batch and after it is reversed, where production is read — module 13's step 5 (ADR-0036) |
| [`lots`](./lots.md) | The warehouse manager, the administrator, the factory manager, a worker at a branch | An item's expiry rule set and cleared, goods received with the expiry on their label and one already passed refused, an item's lots on its stock card first to expire first, the bell's warning told once, a write-off from a named lot or the first to expire, a batch's lot dated by its shelf life, where lots are read — module 14's step 5 (ADR-0037) |
| [`opening-stock`](./opening-stock.md) | The warehouse manager, the factory manager, a worker at a branch | A count sheet made into a file and loaded as one count, every failing line named and nothing saved, an item that expires refused by name, the file named by its SHA-256 and checked against a kept copy, a second file counting only what it lists, where opening stock is loaded — module 17's step 4 (ADR-0038) |
| [`till-sales`](./till-sales.md) | The accountant, the warehouse manager | The tills' export uploaded with every branch matched or left out and recorded, a mistaken amount refused by its line, a day sent again counted once with the earlier file kept, a product mapped and cleared from a sale day, what each branch sold and should have used, and never read at a branch — module 18's step 5 (ADR-0039) |
| [`drivers`](./drivers.md) | The warehouse manager as dispatcher, two drivers, a worker at a branch | Usual routes set, the day's orders given to drivers by route or by a typed stop, a driver's picking sheet printed, Loaded on the phone and Delivered refused away from the branch, the branch told on the bell when its order is loaded and still receiving it, a loaded order taken back with its reason, driver performance — Wave 4's last step (ADR-0090) |
| [`home`](./home.md) | The warehouse manager, a worker at a branch, the factory manager, the accountant | The home every signed-in person lands on: one card per thing waiting, each counted as the list it opens, shown only where that list would open, moved by the work done and read again only when asked, and a way back from every page — module 19's step 5 (ADR-0040) |
| [`cash-purchases`](./cash-purchases.md) | The factory manager, the warehouse manager, a worker at a branch | A cash purchase recorded from an active supplier with what was paid per line, a retired supplier not offered, an item kept by expiry date bought with its label's expiry, a purchase reversed, the daily sheet's opening, moves and closing against current stock, where cash purchases are read — module 15's step 5 (ADR-0041) |
| [`costing`](./costing.md) | The accountant, the warehouse manager | What stock is worth at each warehouse and factory and across them, items with no cost marked and counted at nothing, a cost set per pack with a reason and what is held revalued, a cost set meanwhile by someone else refused, stock going out at the average and a purchase at its order's price before VAT, and never offered to a manager — module 16's step 5 (ADR-0042) |
| [`staff-schedules`](./staff-schedules.md) | Whoever keeps the staff list and makes the branches' schedules, as the administrator | The staff list kept by hand and from the staff file, scheduling facts and rules with the facts check, a week loaded from the plan file, a day changed and a shift handed on, the next week built as a draft and started, two administrators at once, the schedule printed for the branches — the Spicy Meal merge's staff steps, joined to release 1 (ADR-0322, ADR-0323, ADR-0325, ADR-0326, ADR-0130 §8) |
| [`customer-app`](./customer-app.md) | Customers, or staff acting as them | Ordering, tracking, history, notifications |
| [`reporting`](./reporting.md) | Finance, operations | Standard reports reconciling to source |
| [`support`](./support.md) | IT, branch managers | Runbooks, alerts, incident handling |
| [`lab-readiness`](./lab-readiness.md) | The team | The lab can actually run the other packs |
| [`release-gate`](./release-gate.md) | Product Owner | Everything required is present before sign-off |
| [`executive-acceptance`](./executive-acceptance.md) | Owner, executives | The eight executive success conditions |

## Rules

**Users run the pack. Engineers watch and say nothing.** The moment an engineer
explains what to do, that step has passed for the wrong reason.

**Record where people hesitate, not only where they fail.** A cashier who pauses
for four seconds looking for the void button has found something real. Hesitation
is the earliest signal of a workflow that will cause errors under pressure.

**Run at realistic pace.** A cashier taking one order calmly proves little. Three
queued customers and a ringing phone is the condition that matters.

**A pack is not passed until the named user signs it.** Not the team's opinion of
whether they could do it.

---

## Before these are used

> **Arabic versions exist as of 2026-09-21: [`ar/`](./ar/), all nine packs; `items` and `suppliers` added 2026-10-04, `transfer-prices` and `facilities` 2026-10-05, `stock` and `notifications` 2026-10-06, `stock-alerts` and `purchase-orders` 2026-10-07, `ordering-setup` 2026-10-08, `branch-orders` and `branch-order-reports` 2026-12-15, `production`, `opening-stock` and `till-sales` and `home` and `cash-purchases` and `costing` and `lots` 2026-12-16, `drivers` and `staff-schedules` 2026-12-17.**
>
> `PRG-014` requires user-facing material in both languages. The English packs
> here remain the source of truth — they are updated first and the Arabic
> follows.
>
> **The translation has not yet been reviewed by an Arabic speaker who does the
> job**, and that review is still required before a pack is handed to a
> participant. It was produced against the terminology already in
> `docs/requirements/requirements.yaml`, which carries all 387 requirements in
> both languages, so the terms are consistent with the requirement data rather
> than invented — but consistent is not the same as correct in a branch.
>
> A cashier reading formal Arabic nobody uses on the floor is being tested on
> the translation, not on the system. That is the same failure as running the
> pack in English, which is why the review gate stays until someone who works a
> till has read it.
>
> Recorded rather than quietly ignored.

# ADR-0090 — Drivers and deliveries: who carries a branch order, in what order, loaded and delivered

- **Status:** Proposed. The owner decided W1 to W4 (§1) on 2026-12-16, and the database layer
  was built under them on 2026-12-17; the questions at the end are the owner's to answer before
  the capabilities are switched on
- **Date:** 2026-12-17
- **Requirements:** INV-014 · INV-016 · IAM-003 · IAM-006 · IAM-P11 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0028 · ADR-0034 · ADR-0070 · ADR-0110 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216008000_drivers_and_deliveries.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 4, gaps 53 to 55)

## Context

Branch orders (ADR-0034) are placed, approved, dispatched and received, but nothing says who
carries one. The warehouse system kept a driver on each order as a column rewritten by hand,
had no stop order and no load sheet, and let a driver mark an order delivered from anywhere.
The feature-gap plan's Wave 4 asks for drivers with their own sign-in and usual routes,
assigning orders in stop order with a picking sheet per driver, phone screens for the day's
load and stops with Loaded and Delivered times, and each driver's performance.

## Decision

### 1. The owner's answers (2026-12-16)

| | Question | Decided |
|---|---|---|
| W1 | Is the driver's position ever recorded? | **Checked at the branch only.** Delivered is accepted only from inside the branch's area, and the position is forgotten when the call returns, as a branch's own receipt is (ADR-0034 B5, B6) |
| W2 | Who assigns orders to drivers and sets the stop order? | **A right of its own**, `ordering.driver_routes`, apart from dispatch, so it can be given to a dispatcher who does not send stock |
| W3 | Does the driver's Delivered replace the branch's receipt? | **No.** The driver marks Loaded and Delivered; the branch still records what arrived, short and damaged |
| W4 | How does a usual route work? | **One saved stop order per driver**; an order given without a stop takes its branch's place on it, and the day's stops may be changed until loaded |

### 2. Shape

Migration 0080 adds two append-only logs, found by db-check's `%_decision` predicate:

- `erp.driver_route_decision`, each stating a driver's whole usual route, with its stops in
  `erp.driver_route_stop` (written once) and the route in force in `erp.driver_route`.
- `erp.delivery_decision` — `delivery_assigned` (driver, a Riyadh calendar day, a stop),
  `delivery_unassigned`, `delivery_loaded`, `delivery_delivered` — with the delivery in force
  in `erp.delivery`, one per branch order.

Guard triggers bind the owner too: a route's stops never change, a route is cleared and never
deleted, and a delivery moves only assigned → loaded → delivered (or assigned ↔ unassigned);
its driver, day and stop change only by an assignment, before it is loaded.

A **driver** is an active person holding `ordering.deliveries` write organisation-wide, as a
technician is (ADR-0110): no list of drivers apart from the roles. The migration adds two
roles, `dispatcher` (routes read and write) and `driver` (deliveries read and write).

Nothing here moves stock or keeps a position: no column can hold one (pgTAP 800).

### 3. Routes

| Route | Asks | Rule |
|---|---|---|
| `set_driver_route` | routes write, organisation-wide | the whole route, each an open branch once, at most 50; against the stamp read, `null` for none |
| `assign_delivery` | routes write at the order's supplier or organisation-wide | an approved or dispatched order; the day not before today; a stop left `null` taken from the usual route |
| `unassign_delivery` | the same | only before loading |
| `mark_delivery` | deliveries write | the order's own driver only; loaded once dispatched; delivered once loaded, from inside the branch's area |
| `driver_routes`, `delivery_board`, `picking_sheet`, `driver_performance` | routes read | the board and the sheet at a supplier or organisation-wide; performance organisation-wide |
| `my_deliveries` | deliveries read | the driver's own stops, never another's (IAM-006) |

Each write is retry-safe on its log's primary key. Performance counts, per driver over a period
of 1 to 366 days, the stops given, loaded and delivered, those whose standing receipt found
something short or damaged, and the average minutes from loaded to delivered.

## Consequences

- The edge function (step 2, below) and the phone and dispatcher screens (step 3) follow.
- A driver signs in as anyone does (a PIN, ADR-0025); giving someone the `driver` role is
  ADR-0070's people screen.
- Both capabilities ship hidden.

## Questions before switch-on

Both answered by the owner on 2026-12-17:

| | Question | Decided |
|---|---|---|
| W5 | May a dispatcher take back a loaded order (a van breaks down), and with what record? | **Yes, with a reason** kept in the record; the order is then given to another driver (0081, addendum below) |
| W6 | Should a branch be told on the bell when its order is loaded? | **Yes, on loaded** only: whoever may open the branch's orders is told; nothing rings on Delivered (0190, addendum below) |

## Step 2 addendum (2026-12-17): the edge function

`supabase/functions/deliveries` puts 0080's routes over HTTP, every one signed in, the actor the
token's person (ADR-0025):

| Path | Route |
|---|---|
| `GET /deliveries/routes` | `driver_routes` |
| `GET /deliveries/board?run_date=[&facility_id=]` | `delivery_board` |
| `GET /deliveries/picking?driver_id=&run_date=[&facility_id=]` | `picking_sheet` |
| `GET /deliveries/mine?run_date=` | `my_deliveries` |
| `GET /deliveries/performance?from=&to=` | `driver_performance` |
| `POST /deliveries/routes/{driver_id}` | `set_driver_route` |
| `POST /deliveries/orders/{id}/assign` and `/unassign` | `assign_delivery`, `unassign_delivery` |
| `POST /deliveries/orders/{id}/loaded` and `/delivered` | `mark_delivery` |

Only shape is checked at the edge:

- A day is `'YYYY-MM-DD'` text and is never defaulted; which day it is in Riyadh is the console's
  to say, never the edge's UTC clock.
- A route is stated whole: `branch_ids` is 0 to 50 uuids in visiting order, empty clearing it,
  against a stated `expected_decision_id`, `null` only for a driver who never had one.
- An assignment states `facility_id`, `null` for the organisation, and `stop_no`, a JSON integer
  or `null` for the usual route's place (W4); missing either is a 400, never read as either.
- Loaded sends no position whatever the body says. Delivered states `position` as
  branch orders do, three decimal texts or `null` for 0080 to refuse; it is checked at the branch
  and never kept (W1).
- The order, the driver whose route is set and the step are the path, so no body names a kind.
- A retry is 409 `already_recorded` on `driver_route_decision_pkey` or `delivery_decision_pkey`;
  a route set against a stamp no longer in force is 409 `stale` on `driver_route_stale`.

## Step 3 addendum (2026-12-17): the console

`apps/console/src/deliveries.ts` holds the logic, `src/screens/Deliveries.tsx` the pages.

- **Deliveries** (under Ordering, `ordering.driver_routes` read) has four pages: the day's board
  (orders sent or approved, assign a driver and a stop, take one back before it is loaded), usual
  routes (a driver's branches in visiting order, moved up and down and sent whole against the
  stamp the list read), the picking sheet (one driver's day, printable) and driver performance (a
  stated period of calendar days, never defaulted; "last 30 days" is Riyadh's).
- Assigning and routes are offered organisation-wide or at the supplier the order leaves from;
  routes only organisation-wide, as 0080 keeps them. A stop left empty is sent as `null`, so the
  usual route places it.
- **My deliveries** (`ordering.deliveries` read) is the driver's phone page for Riyadh's today:
  stops in order, Loaded on an assigned stop, Delivered on a loaded one. Delivered reads the
  phone's position as branch orders' receipt does, sends it as decimal text, and neither shows nor
  keeps it (W1). Loaded sends none.
- Every write goes through the shared lifecycle (`useWrite`); a lost one is known by its own
  decision id. No page holds a timer. Every 0080 refusal is worded in both languages.

## W5 addendum (2026-12-17): taking back a loaded order

Migration 0081 (`20261216008100_take_back_a_loaded_delivery.sql`) widens
`erp.unassign_delivery()`, keeping its signature, so the edge is unchanged:

- An assigned delivery is taken back as before (`delivery_unassigned`, a note optional).
- A **loaded** one is unloaded (`delivery_unloaded`, a kind of its own): the note is its reason
  and must be stated (`delivery_unload_reason_is_stated`, held by the log's shape check too, so
  it binds the owner), and the moment it was loaded is cleared, so the next driver's Loaded is
  their own. It is unassigned, and the board offers it again.
- Only an order still on its way (dispatched) is unloaded (`delivery_order_not_on_its_way`); a
  delivered one is never taken back. The driver cannot take back their own load: the route asks
  `ordering.driver_routes` write, the dispatcher's.
- `db:check`'s `deliveries-match-their-decisions` counts a load only while no unloading follows
  it; its probes now unload, give again and load again. pgTAP: `810_take_back_a_loaded_delivery_test.sql`.
- The console's board offers **Take back the load** on a loaded row of a dispatched order, with a
  required reason (`apps/console/test/deliveries.test.ts`).

## Review fixes (2026-12-17, in 0081)

- **An overdue assignment stays on the board.** 0080's board dropped an order given for an
  earlier day that was still going out, so a run missed at midnight vanished from sight. The
  board now keeps every approved or dispatched order whatever day it was given for; only a
  delivery already delivered on an earlier day drops off.
- **A dispatcher scoped to a supplier reads the drivers there.** `erp.driver_routes(actor,
  facility)` asks `ordering.driver_routes` read where the board and the picking sheet ask it, so
  a factory's or a warehouse's dispatcher can choose a driver. 0080's one-argument read stands,
  organisation-wide. The edge's `GET /deliveries/routes` takes an optional `facility_id`; the
  console's board and picking sheet send the facility they read at, and the routes page none.
- **My deliveries' Refresh reads Riyadh's today again**, so a phone left open past midnight shows
  the new day's stops.

## W6 addendum (2026-12-17): an order loaded on the bell

Migration 0190 (`20261217009000_delivery_loaded_on_the_bell.sql`) sorts after every migration
that replaces the bell's page (0096's calendar, 0150's recurring payments) and keeps both:

- A new kind, `delivery_loaded`, names its delivery decision in a new column,
  `erp.notification.delivery_decision_id`, held by `notification_names_its_source`, never
  changed (the guard), and told once per person (`notification_once_per_person_per_delivery_decision`).
- The producer `erp.notify_delivery_decision()`, a plain after-insert row trigger on
  `erp.delivery_decision`, tells only on a load: every active person who may open the order at
  its branch (0032's rule: `ordering.branch_orders` and `inventory.items` read there, neither
  hidden), never the driver who marked it. An assignment, a load taken back (W5) and Delivered
  tell nobody; the branch still records its receipt (W3).
- REFERENCES ONLY (ADR-0030, SUP-007): the row holds the order's id and names the branch; no
  driver and no position. The bell's page names the order through its `branch_order` column, read
  now, so the console opens a load as it opens any branch order line. Its topic is
  `branch_orders`, so a person who turned their orders off is not told of a load either; no new
  topic was added.
- `db:check`: `driver-and-delivery-guard-triggers-exist` requires the producer, and
  `deliveries-match-their-decisions` holds every delivery line to a load, at its branch, not its
  actor's, holding the order's id alone. pgTAP: `1900_delivery_loaded_on_the_bell_test.sql`. The
  console's words, in both languages: `apps/console/test/notifications.test.ts`.

## Staff testing pack (2026-12-17)

`docs/lab/uat/drivers.md`, with its Arabic copy, is Wave 4's last step. It evidences a proposed
requirement, `INV-P12` (who carries a branch order), and asks the owner two questions before
switch-on: where and for which roles deliveries are switched on (A), and whether a driver serves
the whole organisation or one warehouse or factory (B). The capabilities stay hidden until the
pack is signed.

Owner's answer B (2026-12-17, card): a driver serves the whole company, as built. The driver
role stays organisation-wide, and any dispatcher may give any driver an order. Nothing changes.

Owner's answer A (2026-12-17, card): once the pack is signed, both rights (driver routes and
deliveries) are switched on everywhere at once, in one step. Until then they stay hidden.

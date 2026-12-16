# ADR-0040 — Home cards: what is waiting for each person, where they work

- **Status:** Proposed. Built as module 19's database layer on 2026-12-16, on the
  recommendation put to the owner as question H1 that day (§1), which the owner chose the
  same day; the other questions below are decided before the module is switched on
- **Date:** 2026-12-16
- **Requirements:** IAM-004 · RPT-006 · IAM-003 · IAM-006 · CAP-P02 · CAP-P06 · RPT-P02
- **Related:** ADR-0027 · ADR-0029 · ADR-0032 · ADR-0034 · ADR-0035 · ADR-0036 · ADR-0037 ·
  invariants I-7, I-8 · `supabase/migrations/20261216001900_home_cards.sql` ·
  [`../estate/process-mapping-home-dashboards.md`](../estate/process-mapping-home-dashboards.md)

## Context

The warehouse gave each of its five roles a home page of its own: the administrator, the
warehouse manager, the factory manager, the general manager and the accountant
(`src/components/Home/`, 1,184 lines; its `docs/SYSTEM.md` §8.8). Each was a few counts and
short lists, read once when the page opened under row security, and every card and row
linked to the page where the work is done. Branch workers landed on New Order instead.

The ERP console lands every person on a welcome line. It has no fixed roles on the page:
what a person may do is a permission at a scope (IAM-003, IAM-006), and the menu already
shows only what the database would let them open.

## Decision

### 1. One home, made of cards (H1)

There is one home page. It is made of cards, and a card is shown only to someone who may
open what it counts, at the facility they are working at.

- **Each card asks exactly what the page it links to asks, at the same scope.** The branch
  orders cards ask `ordering.branch_orders` and `inventory.items`, as `erp.branch_orders()`
  does; the low stock card asks what `erp.stock_minimums()` asks; and so on (the table in
  §3). A figure the list would refuse is never on the home.
- **A card whose question is refused is left out**, not answered with nought. A card that is
  answered with nought says so: "nothing waiting" is news, "you may not know" is not.
- **The warehouse's five homes fall out of this.** Its warehouse manager saw orders to
  approve, purchase orders and low stock; here a person holding those rights at WH-001 is
  shown those cards there. Nobody has to keep a list of roles and their homes, and a role
  the owner makes later has a home the day it is made.

The owner was asked on 2026-12-16 whether the home should be cards by permission, five fixed
role homes, or left as a welcome. Cards by permission was recommended, and is what is built.

### 2. The home counts, it does not list (H2)

Each card is a count, the oldest moment among what it counts where that means something,
and a value in halalas where there is one. What the counted things are is read on the page
the card opens, with that page's own right, and that page's own rules about names and
reasons. The home holds no name, no code and no reason.

### 3. The cards

`erp.home_cards(actor, facility, month)` answers, in this order:

| Card | Counts | Asks, at the facility worked at | Where |
|---|---|---|---|
| `branch_orders_pending` | orders waiting for their supplier's approval, oldest placed, value | `ordering.branch_orders`, `inventory.items` | a branch, its supplier, or the organisation |
| `branch_orders_approved` | approved, not yet sent | same | same |
| `branch_orders_dispatched` | sent, not yet received | same | same |
| `branch_orders_placed_today` | placed on the supplier's today, in any state since, and their value | same | same |
| `purchase_orders_pending` | raised, waiting for approval, oldest raised, subtotal before VAT | `procurement.purchase_orders`, `procurement.suppliers`, `inventory.items` | a warehouse or factory |
| `purchase_orders_approved` | approved, still receiving | same | same |
| `stock_low` | items at or below their minimum | `inventory.stock_alerts`, `inventory.stock`, `inventory.items` | same |
| `lots_due` | lots held, inside their rule's warning period | `inventory.stock`, `inventory.items` | same |
| `lots_expired` | lots held, past their expiry | same | same |
| `production_today` | batches recorded on the factory's today, not reversed | `factory.production`, `inventory.items` | a factory |
| `branch_orders_received` | orders received in the month stated, and their value | `ordering.branch_order_reports` | a warehouse or factory, or the organisation |
| `items_unorderable` | items with a source and no pack priced now | `ordering.setup`, `inventory.transfer_prices`, `inventory.items` | same |
| `items_unsupplied` | active items no warehouse or factory supplies | `ordering.setup`, `inventory.items` | the organisation only |

- **Branch orders** are read at a branch, at its supplier, or organisation-wide, as module
  10 reads them. At a branch the cards are that branch's own orders.
- **What a warehouse or factory holds** — its purchase orders, stock and lots — is read at
  one facility only (ADR-0029 §8), so none of those cards is offered organisation-wide.
- **A lot** is judged as `erp.stock_lots()` judges it: expired once its day has passed in the
  facility's time zone, due once inside its rule's warning period. A lot of unknown expiry
  is neither (ADR-0037).
- **The month's receipts** are counted as module 12 counts them, on the day the standing
  receipt was made, in the supplier's time zone (ADR-0035 R1, R2), and never at a branch
  (R3).
- **An item a branch cannot order** is one with a supplying warehouse or factory but no
  active pack priced now: 0026 refuses a pack with no price (ADR-0027 §8). The warehouse's
  administrator home had its setup checks for the same reason. A cleared source is not
  counted.
- **Orders placed today** count every order placed on its supplier's calendar day, whatever
  has happened to it since, as the branch orders list shows them; the general manager's
  home in the warehouse had the same count. It is not work waiting, so it is never marked.
- **An item no one supplies** is an active item with no source, or one whose source was
  cleared: no branch can order it from anyone. Sources are set for the organisation
  (ADR-0033), so the card is read there only, and counts what the item sources page lists
  with no facility.

The last two cards were added on the owner's answer to question 3, on 2026-12-16.

### 4. The month is the caller's

"This month" is a calendar month in Riyadh, and the database does not choose it from a UTC
clock (ADR-0035's step 3 addendum). The caller states the month's first day; a day that is
not a first is refused (`home_month`). With no month, the receipts card is left out.

### 5. Nothing is kept (H3)

The home reads the projections the modules keep, when it is asked. It writes nothing, so it
adds no log, no projection and no capability. Whoever may read a module reads its card, and
when a module is hidden its cards go with it; when it is withdrawn, its history is still read,
as its list is (CAP-P06).

It is read when the person opens the home and when they ask again, never on a timer: every
request moves a session's idle clock (0014), and a home that polled would keep an unattended
console signed in, as the bell would (ADR-0030's step 3 addendum).

### 6. Kept out, deliberately

- **Short lists on the home.** The warehouse showed the oldest few orders and purchase
  orders beside its counts. Here a card opens its list. Question 2 below.
- **Unread notifications.** The bell already counts them.
- **The daily operation sheet's status.** Module 15, not built.
- **Branch stock.** Waits on Q-06.
- **Anything money owed.** A branch order's value is what it was priced at; a purchase
  order's is its subtotal before VAT, as its approval limit is compared (ADR-0032). Neither
  is a payment, and the freeze is untouched (`CLAUDE.md` §6).

## Consequences

- No new right to manage. A home card can never show more than its page would.
- A new module adds its card to `erp.home_cards()` in its own migration, with the same
  question its list asks; the pgTAP suite holds each card to its list.
- The home costs one round trip, and each card is one indexed count at one facility, or a
  bounded count organisation-wide.

## Questions for the owner

1. **H1 — cards by permission, or five fixed role homes?** **Decided 2026-12-16 by the
   owner: cards by permission, on one home**, as recommended and built.
2. **Short lists.** Should a card also show its oldest few, as the warehouse did, or only
   the count with a link, as built? **Decided 2026-12-16 by the owner: count and link
   only**, as built (H2).
3. **More cards.** Orders placed today across all branches (the general manager's), and
   items with no supplying facility at all: wanted? **Decided 2026-12-16 by the owner: both
   cards**, built as `branch_orders_placed_today` and `items_unsupplied` (§3).

## Verification

- pgTAP `270_home_cards_test.sql`, 30 cases, on the seed and on fixtures made through the
  modules' own routes. The CONTROL cases:
  - organisation-wide, no card held at one facility is shown;
  - a person not assigned where they act is shown nothing, neither refused nor told nought;
  - at a branch, another branch's orders are not counted;
  - an item whose source was cleared is not counted as unorderable;
  - a lot of unknown expiry is neither due nor expired;
  - a hidden capability takes its cards with it, and leaves the rest.
  Every other count is compared with the list its card opens.
- `db:check` and `db:fixtures`, unchanged: the route is discovered and gated, and no table is
  added.

## Addendum, 2026-12-16 — step 2, the data layer

The `home` edge function, the seventeenth, serves `erp.home_cards()` as one read:

- `GET /home?facility_id=…&month=YYYY-MM-DD`. The actor is the person the token resolves to
  (ADR-0025); no field of the query names one.
- **The facility** is the query's `facility_id`, as every read's, or none for the
  organisation.
- **The month is sent or left out.** When sent, it is a calendar day as text, and a day off
  the calendar is a 400 naming `month` before anything reaches the database. Which day it is
  — the first of a month — is 0037's to judge, and its refusal comes back as 422
  `home_month`. When it is not sent, the month's receipts are left out. The edge never
  defaults it: its clock is UTC, and for three hours each month UTC is still in the month
  before Riyadh's.
- **The cards pass as 0037 answered them**, in its order. A card the edge does not know is
  an error, not a card: the Deno test reads the whole list over the seed, so a card added
  to 0037 and not to `HOME_CARDS` fails there. (An edge source may import nothing but
  relative paths, so its Node tests cannot read the migration themselves.)
- Amounts are whole halalas or null; the oldest moment is a moment with its offset.

Verified by `supabase/functions/_shared/test/home.test.ts` (9 cases, the actor and the
month CONTROLs among them) and `_deno/test/home.test.ts`, end to end as
`erp_edge` over the seed: a BR-001 cashier is shown BR-001's orders and nothing at the
warehouse or organisation-wide; the warehouse manager is shown WH-001's ten cards with their
amounts, and the refusals come back by name.

## Addendum, 2026-12-16 — step 3, the console's home

The console's `#` route, where every signed-in person lands, is now the home
(`apps/console/src/screens/Home.tsx`, logic in `src/home.ts`), in place of a welcome line.

- **It shows what 0037 answers, and decides nothing about who sees what.** Each card is
  worded, links to the list it counts, and shows its count, its value in riyals from
  halalas where there is one, and the oldest waiting in Riyadh's time. A card counting work
  is marked when something is waiting; the month's receipts and today's batches are not
  work and never are. When no card comes back, the page says there is nothing here to
  follow and points to the menu and the facility picker.
- **Where each card leads:** branch orders to `#branch_orders`; purchase orders to
  `#purchase_orders`; low stock to `#stock_alerts`; lots to `#current_stock`, until module
  14's lot pages exist; batches to `#production/batches`; the month's receipts to
  `#branch_order_reports`; items branches cannot order to `#transfer_prices`, where a pack
  is priced. Orders placed today open `#branch_orders`, and items no one supplies
  `#replenishment_sources`, where a source is set. Orders placed today are news, not
  work waiting, so that card is never marked.
- **Home is the menu's first entry**, above the groups, marked while it is shown, so the
  home is reached again from every page without typing its address.
- **The month is Riyadh's first day**, read off the clock when the home is asked, as the
  report page reads it.
- **Asked on the person's doing, never on a timer**: when the page opens, when the facility
  worked at changes, and when they press Refresh. A polling home would keep an unattended
  console signed in, as a polling bell would (0014; ADR-0030's step 3 addendum).
- **No new piece of the shared layer.** The page is the lists' own shape — the page
  header, the muted hint, the shared notices and loading line — and the cards are one new
  rule set in `style.css`, written with the theme's own colours and radius. The count is
  in the body face: the display face draws Western digits as Arabic-Indic (HANDOVER,
  module 10's note; Q-31).

Verified by `apps/console/test/home.test.ts` (8 cases), and by eye in both languages
against a local stack: the seed's warehouse manager at WH-001 is shown the ten cards
<<<<<<< HEAD
0037 answers there, with the amounts the lists hold.

## Addendum, 2026-12-16 — step 5, the staff testing pack

`docs/lab/uat/home.md`, and its Arabic copy under `ar/`, evidence RPT-P02 with the
warehouse manager as participant and a branch worker, the factory manager and the
accountant each reading their own home. It checks every card against the list it opens,
the counts moving as branch orders are approved, sent and received, a card left out rather
than shown as nought, and nothing changing while the page is left open. It asks the owner
the three questions below, as A to C, and two of its own: whether a card counting nothing
should be hidden (D), and whether the lot cards may open Current stock until module 14's
lot pages exist (E).

Writing it found that nothing led back to the home once another page was opened. Home is
now the menu's first entry (step 3's addendum), held by `apps/console/test/home.test.ts`.
=======
0037 answers there, with the amounts the lists hold.
>>>>>>> claude/module-19-home-dashboards-screens

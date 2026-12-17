# UAT — Drivers and deliveries

**Run by:** the warehouse manager, who sends branch orders from the central warehouse and,
in this session, acts as the dispatcher who gives them to drivers. With them, on a second
computer that stands in for a driver's phone:
- the first test driver, Driver One (1200), and the second, Driver Two (1201) (Parts 4, 5
  and 7);
- a worker at the first test branch (BR-001), for a few minutes (Part 6).

All are staff in those roles, and each signs below.
**Duration:** about fifty minutes.

This pack covers drivers and deliveries, on the screens built in Wave 4
([ADR-0090](../../adr/ADR-0090-drivers-and-deliveries.md) and its addenda):
- **Deliveries**, under Ordering, has four tabs:
  - **Board:** the day's orders going out, with the driver who carries each and their stop.
  - **Usual routes:** the order in which each driver visits the branches.
  - **Picking sheet:** what one driver loads for their day, printable.
  - **Driver performance:** each driver's stops over the days chosen.
- **My deliveries** is the driver's own screen: their stops for today, in visiting order,
  with **Loaded** and **Delivered**.
- **The bell** tells the branch when a driver has loaded its order.

It holds the owner's decisions of 2026-12-16 and 2026-12-17:
- **W1.** A driver's position is checked at the branch only. Delivered is accepted only from
  inside the branch's area, and the position is then forgotten.
- **W2.** Giving orders to drivers and setting their stop order is a right of its own,
  apart from sending stock.
- **W3.** The driver marks Loaded and Delivered. The branch still records what arrived, short
  and damaged, as it does today.
- **W4.** Each driver has one saved stop order, a list of branches. An order given without a
  stop takes its branch's place on that list.
- **W5.** A dispatcher may take back an order a driver has already loaded, for example when
  a van breaks down. They must say why, the reason is kept, and the order is given to
  another driver.
- **W6.** When a driver marks an order Loaded, whoever may open that branch's orders is told
  on the bell. Nothing rings on Delivered.

The pack evidences one requirement:
- **`INV-P12`, who carries a branch order.** An order going out is given to a driver by
  someone who holds that right, in a stop order (Parts 2 and 3). The driver marks it
  loaded, and delivered only from inside the branch's area, with no position kept (Part 5).
  The branch is told when it is loaded and still records the receipt (Part 6). A loaded
  order taken back keeps its reason (Part 7).

It exercises parts of two others without evidencing them, and signing it does not deliver
them:
- **`INV-014`, branch replenishment.** Orders are placed and approved as module 10's pack
  shows.
- **`INV-016`, branch receipt.** The branch records the receipt as module 10's pack shows.
  Here it is only shown that a driver's Delivered does not replace it.

Some of ADR-0090's rules are not shown here, and the database's tests hold them (pgTAP 800,
810 and 1900, and the edge function's tests):
- **Retries:** a request sent twice is answered once.
- **Two dispatchers at once:** a second dispatcher who changed a route meanwhile is told to
  read it again.
- **A driver cannot mark another driver's stop.** In the session only one driver is signed
  in at a time.

This is the last step of Wave 4. Drivers and deliveries are switched on only after this
pack is signed.

> What is being tested: **can the dispatcher, without help, give the day's orders to drivers
> in the right stop order and print each driver's picking sheet? Can a driver mark Loaded
> and Delivered on their phone? And does the branch trust the notice that its order is on
> its way?**
> If anyone in the session:
> - sees an order given to a driver at a stop other than the one typed or, left empty, other
>   than its branch's place on the driver's usual route;
> - sees Delivered accepted from outside the branch's area, or any position or distance
>   shown or kept;
> - sees a loaded order taken back without a reason, or the reason lost;
> - sees the driver told of their own Loaded, or the branch told of anything but a Loaded;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the system
before it is switched on.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Where, and for which roles, are deliveries switched on? | The test data opens both rights everywhere. A real database ships them hidden | Owner, 2026-12-17: everywhere at once, both rights, once this pack is signed |
| B | Is a driver everyone's driver, or does each warehouse and factory keep its own? | The driver role is given for the whole organisation, so any dispatcher may give any driver an order | Owner, 2026-12-17: the whole company, as built |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live one.
    Every person, facility, order and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so no order has been
    given to a driver yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the warehouse manager (1004), Driver One
    (1200) and Driver Two (1201). The test data holds none for them.
  - The first cashier (1001), a worker at BR-001, signs in with PIN 100001.
  - The warehouse manager and both drivers work for the whole organisation.
  - **Do not use anyone's real employee number.**
- **What is switched on.** Branch orders, deliveries, driver routes, items and stock are
  open everywhere in the test data. A real database ships deliveries hidden (question A).
- **The driver's position.** The second computer works in Chrome, and the team sets its
  position by hand. In the developer tools, More tools → Sensors → Location, they override
  it:
  - **at the branch:** latitude **24.7136**, longitude **46.6753**, the centre of BR-001's
    150-metre area in the test data;
  - **away from it:** latitude **24.7316**, longitude **46.6753**, about 2 km north, for
    step 5.4 only. The observer sets it, and sets it back.

  The first time, the browser asks to read the location; the driver allows it. A phone at a
  real branch is not part of this session: the test data's areas are not real places.
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each person
    works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in the
    top bar after sign-in.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 9 switches the participant's console to the other language.
- **The second computer.** It is placed where the observer can see both screens. Its people
  take turns, each signing out before the next signs in.
- **The start state the parts rely on**, as the test data builds it:
  - **Driver One's usual route:** BR-001, then BR-002. **Driver Two has none.**
  - **Orders to WH-001:**
    - `WH-001-BO-20261005-0001`, from BR-001, **waiting** for approval;
    - `WH-001-BO-20261005-0002`, from BR-002, **approved**.
  - BR-002 has no area in the test data, so nobody can mark Delivered there. Only the BR-001
    order is delivered in this session.

---

## Part 1 · Approving the day's first order

The warehouse manager, at the central warehouse (WH-001).

| # | Task | Passes when |
|---|---|---|
| 1.1 | Open Deliveries, the Board tab. Leave the day as today | One row: `WH-001-BO-20261005-0002`, BR-002, **Not given to a driver**. The waiting order is not on the board: it is not going out |
| 1.2 | Open Branch orders, approve `WH-001-BO-20261005-0001` as it stands, and go back to the board | Two rows. Both are **Not given to a driver**, and each offers **Give to a driver** |

## Part 2 · Usual routes

| # | Task | Passes when |
|---|---|---|
| 2.1 | Open the Usual routes tab while working at WH-001 | Told that usual routes are changed organisation-wide. The routes can be read, and Change route is not offered |
| 2.2 | Switch to organisation-wide, and open Usual routes again | Driver One: **BR-001, BR-002**. Driver Two: **No usual route.** Each offers Change route |
| 2.3 | Change Driver Two's route: add BR-002 and save | "Saved." Driver Two: **BR-002** |
| 2.4 | Change Driver One's route: add BR-001 a second time | Not offered: BR-001 is already on the route |
| 2.5 | Switch back to WH-001 | The board again |

## Part 3 · Giving orders to drivers

| # | Task | Passes when |
|---|---|---|
| 3.1 | On `WH-001-BO-20261005-0002` (BR-002), press Give to a driver. Choose Driver Two and leave the stop empty | Given to Driver Two at **stop 1**: BR-002 is the first branch on Driver Two's route |
| 3.2 | On `WH-001-BO-20261005-0001` (BR-001), Give to a driver. Choose Driver Two and leave the stop empty | **Refused**: "This branch is not on the driver's usual route: type its stop." Nothing is given |
| 3.3 | Choose Driver One instead, the stop still empty | Given to Driver One at **stop 1**: BR-001 is first on their route |
| 3.4 | On the BR-001 row, press Change driver or stop, type stop **0**, and save | Refused before sending: "A stop is a whole number from 1 to 999, or empty." |
| 3.5 | Type stop **3**, and save | Driver One, **stop 3**: a typed stop wins over the route |
| 3.6 | Open the Picking sheet tab and choose Driver One | `WH-001-BO-20261005-0001` for BR-001, with its lines: 2 cartons of chicken and a carton of meal boxes. Driver Two's order is not on it |
| 3.7 | Press Print picking sheet | A printable sheet for Driver One and today, with the same lines |

## Part 4 · Sending

| # | Task | Passes when |
|---|---|---|
| 4.1 | Driver One signs in on the second computer, and opens My deliveries | "Your stops for" today. One stop: BR-001, `WH-001-BO-20261005-0001`, **Given to a driver**. **Loaded is not offered**: the order has not been sent |
| 4.2 | The warehouse manager opens Branch orders and sends both orders | Both are **Sent** |

## Part 5 · Loaded and Delivered

Driver One, on the second computer, at the branch's position.

| # | Task | Passes when |
|---|---|---|
| 5.1 | Press Refresh | The stop now offers **Loaded**. Delivered is not offered yet |
| 5.2 | Press Loaded | "Loaded" with the time. No position was asked |
| 5.3 | Delivered is now offered. Read its note | "Delivered reads your phone's position once, to check you are at the branch. It is not kept." |
| 5.4 | The observer moves the position 2 km away. The driver presses Delivered | **Refused**: "Your phone is not at the branch. Do this from inside the branch." No distance is shown |
| 5.5 | The observer puts the position back at the branch. The driver presses Delivered | "Delivered" with the time. Nothing on the screen shows a position |
| 5.6 | The driver opens the bell | **No notice about the load.** The driver is never told of their own Loaded |
| 5.7 | The warehouse manager reads the board | BR-001: Driver One, stop 3, **Delivered**, with the Loaded and Delivered times. Nothing is offered on it |

## Part 6 · The branch is told, and still receives

The driver signs out; the first cashier signs in at BR-001.

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open the bell | "Order WH-001-BO-20261005-0001 from WH-001 is loaded on the van." It names no driver |
| 6.2 | Open the notice | The order's page opens at BR-001. It is still **Sent**: Delivered did not receive it for the branch |
| 6.3 | Record the receipt: everything arrived | **Received.** The branch's receipt is its own, as before |
| 6.4 | Say how many notices the order's delivery gave the branch | One, on Loaded. Nothing rang on Delivered |

## Part 7 · Taking back a loaded order

The cashier signs out; Driver Two signs in. Then the warehouse manager.

| # | Task | Passes when |
|---|---|---|
| 7.1 | Driver Two opens My deliveries and presses Loaded on BR-002's stop | "Loaded" |
| 7.2 | The warehouse manager reads the board: BR-002 is Loaded. They press **Take back the load** and press it again with the reason empty | Refused before sending: "Say why the loaded order is taken back." |
| 7.3 | Reason "The van broke down.", and take it back | BR-002: **Taken back**, and Give to a driver is offered again |
| 7.4 | Give it to Driver One, the stop empty | Driver One, **stop 2**: BR-002's place on their route |
| 7.5 | Driver Two presses Refresh | BR-002's stop is gone: "No stop for you today." |
| 7.6 | Driver Two signs out; Driver One signs in and opens My deliveries | Two stops, in visiting order: BR-002 at stop 2 offers **Loaded**; BR-001 at stop 3 is Delivered |
| 7.7 | Driver One presses Loaded on BR-002 | "Loaded." Its own time, not Driver Two's |

## Part 8 · Driver performance

The warehouse manager, organisation-wide.

| # | Task | Passes when |
|---|---|---|
| 8.1 | Open the Driver performance tab, choose today as the first and the last day, and press Show | Driver One: **Stops 2, Loaded 2, Delivered 1, Short or damaged 0**, and an average in minutes from Loaded to Delivered. Driver Two has no line: the order taken back is no longer theirs |
| 8.2 | Say whether the figures match what happened | They do: the stop taken back counts once, for the driver who carries it now |

## Part 9 · The other language

| # | Task | Passes when |
|---|---|---|
| 9.1 | On the board, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «اللوحة»; «السائق» «المحطة» «التوصيل»; «محمّل»; «مُسلَّم». Order numbers, codes and times stay as they were, left to right |
| 9.2 | Open the bell at BR-001 as the cashier | «تم تحميل الطلب WH-001-BO-20261005-0001 من WH-001 في المركبة» |
| 9.3 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

---

## Sign-off

| Participant | Role | Passed? | Date | Signature |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |
| | | | | |

| | |
|---|---|
| Blocking issues | |
| Where the participant hesitated | |
| Does the branch trust the "loaded" notice? | |
| Arabic wording that read wrong | |
| Observer | |

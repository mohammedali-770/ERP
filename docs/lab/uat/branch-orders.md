# UAT — Branch orders

**Run by:** a worker at a branch, who orders from the warehouse, changes or cancels an
order while it waits, and records what arrived. With them, on a second computer: the
warehouse manager approving, rejecting, sending and putting right a mistake (Parts 5, 6,
8 to 10), a second worker at the same branch and a worker at another branch (Part 12),
and the accountant for a few minutes (Part 12). All are staff in those roles, and each
signs below.
**Duration:** about two hours.

This pack covers branch orders, on the screens built in module 10 step 3
([ADR-0034](../../adr/ADR-0034-branch-orders.md) and its addenda). They are under
**Branch orders**, in the Ordering group:
- the orders read where the person works: a branch's own, or those placed with the
  warehouse or factory;
- a new order;
- an order's page, with its lines, receipts and history, and what may be decided about
  it there.

It holds the owner's decisions of 2026-12-15:
- **B1.** Stock leaves the warehouse or factory when the order is sent, not when it is
  approved.
- **B2.** What did not arrive goes back into the sender's stock; what arrived damaged is
  the sender's loss.
- **B3.** Nothing changes once an order is sent: a mistake is reversed.
- **B4.** The whole branch sees its orders.
- **B5.** The phone's position is checked only when acting at the branch.
- **B6.** No position or distance is kept.
- **B7.** The warehouse may reduce, raise or add lines when approving.

The pack evidences two proposed requirements and part of a third:
- **`INV-P08`, an order.** Placed by a branch with one warehouse or factory that supplies
  what it orders, in that facility's packs; at most one waiting per branch and supplier;
  numbered and dated by the supplier; priced when placed; read by the branch's whole
  staff and the supplier; changed or cancelled by the branch only while it waits;
  approved, with lines reduced, raised or added, or rejected by the supplier; recorded
  with who, when and why.
- **`INV-P09`, sending and receiving.** Stock leaves the supplier when the order is sent,
  whole. The branch records, for every line sent, what did not arrive and what arrived
  damaged. What did not arrive returns to the supplier's stock, and damage is the
  supplier's loss. A sending or a receipt made in error is reversed only through its
  order, with a reason.
- **`IAM-P11`, the position.** A worker acts for their own branch only while their
  device is inside its area. The position is not kept.

Some of their clauses are not shown here, and the database's tests hold them (pgTAP 200
and `db:check`):
- **a reversal is refused once a count has covered the items.** No count is recorded in
  this session.
- **two first orders for one branch and supplier, placed at once, are answered by name**,
  and **two orders placed at once are numbered one after the other**: races `db:check`
  holds with two real sessions.
- **a cancellation racing a sending moves no stock**, likewise.
- **a pack whose price is withdrawn is not ordered**, and **an order keeps the price it
  was placed at** when a price changes later. No price changes in this session.
- **a position that is too vague is refused**, as one outside the area is. Part 4 shows
  only the second.

It exercises parts of three others without evidencing them, and signing it does not
deliver them:
- **`INV-014`, branch replenishment.** Manual orders only. Suggested and automatic orders
  are not built. The par level is shown beside a line, but nothing is suggested from it.
- **`INV-016`, receipt.** Shortage and damage are recorded. Excess, substitution and
  rejected quantities are not (question K).
- **`INV-017`, transfers.** Sending and receiving are recorded with who and when, but
  nothing tracks an order between the two.

The bell tells each side of an order what the other did, and never the person who did it
(question D, Part 14): the warehouse or factory of an order placed, changed, withdrawn
while it waited, or received; the branch of one approved, rejected, sent, cancelled after
approval, or a sending or receipt reversed. Nothing is pushed to a phone (ADR-0030, N1).

This is step 5 of module 10: the module is switched on only after this pack is signed.

> What is being tested: **can a branch worker order what the branch needs without help,
> see before placing what it will cost, change or withdraw it while it waits, and record
> exactly what arrived; and can the warehouse decide about it and put right a mistake,
> while the stock follows what actually left and came back?** If anyone in the session:
> - places, changes, cancels or receives for the branch from outside its area;
> - sees an order of a branch other than their own, or is offered a decision on the
>   branch's side from the warehouse, or on the warehouse's side from the branch;
> - sees warehouse stock fall on approval rather than on sending, or not fall by what
>   was sent;
> - sees warehouse stock that does not rise by what did not arrive, or rises by what
>   arrived damaged;
> - sees an order changed after it was sent, other than by a reversal;
> - records, on a line, more not arrived and damaged than was sent;
> - sees an order placed twice after pressing Retry once;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the system
before it is switched on. Questions A to D are ADR-0034's four for the owner; E to K are
ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Is a typed reason enough when the warehouse rejects an order, or should it pick from a list? | A typed reason, required, which the branch reads | |
| B | Is every branch given an area before branch orders are switched on? | A branch without one can neither place nor receive: Part 12 shows BR-002 | |
| C | Should a second van ever carry the rest of an order? | An approved order is sent whole | |
| D | Who is told, and of what: an order placed, approved, rejected, sent? In what words? | The other side of each step, by the bell, never the person who did it (Part 14). The words are in Part 14.1 and 14.3 | |
| E | A branch has at most one order waiting at each warehouse or factory, and changes it rather than placing another (3.4). Is that right? | Yes | |
| F | An order placed at or after the supplier's cut-off is for the next day. Is the warehouse's 14:00 right? | 14:00 at the warehouse, Riyadh time, in the test data | |
| G | The history says who approved and when, but not whether the approval changed the lines. The lines shown are the ones approved. Should it say? | It does not: the page shows the order as it now stands | |
| H | May every worker at a branch place, change, cancel and receive its orders? | Yes, every worker assigned to it | |
| I | The accountant sees nothing of branch orders (12.3). Should finance read them, with their amounts at transfer price? | No access. Charging the branch is module 16's | |
| J | A pack with no transfer price cannot be ordered: the form says how many there are (2.1). Is that right? | Yes | |
| K | Should a receipt also record more than was sent, a substitute, or goods refused at the door? | Only what did not arrive and what arrived damaged | |
| L | Where, and for which roles, are branch orders switched on? | The test data opens them everywhere. A real database shows no Branch orders until they are switched on. They need items, stock, transfer prices and the ordering setup switched on where they are | |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live one.
    Every person, facility, item, price and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so every order and
    stock figure is the test data's.
- **The people.**
  - The participant uses the test data's first cashier (1001), a worker at the first test
    branch (BR-001). They sign in with PIN 100001.
  - The second cashier (1002), also at BR-001, signs in with PIN 100002.
  - After the rebuild, the team issues a PIN to the warehouse manager (1004), the third
    cashier (1003, at the second test branch, BR-002) and the accountant (1007). The test
    data holds none for them.
  - The warehouse manager works for the whole organisation, and decides about orders
    from the warehouse.
  - **Do not use anyone's real employee number.**
- **What is switched on.** Branch orders, items, stock, transfer prices and the ordering
  setup are open everywhere in the test data. A real database ships them hidden
  (question L).
- **The participant's position.** The participant works in Chrome on a computer, whose
  position the team sets by hand. In the developer tools, More tools → Sensors →
  Location, they override it:
  - **at the branch:** latitude **24.7136**, longitude **46.6753**, the centre of BR-001's
    150-metre area in the test data;
  - **away from it:** latitude **24.7316**, longitude **46.6753**, about 2 km north, for
    Part 4 only. The observer sets it, and sets it back.

  The first time, the browser asks to read the location; the participant allows it. A
  phone at a real branch is not part of this session: the test data's areas are not real
  places.
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in
    the top bar after sign-in. The browser remembers the last choice.
  - Whoever sits down at the second computer checks its language first.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 13 switches the participant's console to the other language, and
    back.
- **The network** (for Part 11).
  - The test database and its functions run on a machine other than the participant's.
    The second computer will do.
  - Both consoles reach them over the network, not at 127.0.0.1, so that cutting the
    participant's network in Part 11 cuts them off. The team sets
    `VITE_ERP_FUNCTIONS_URL` to that machine's address, and lists in
    `ERP_ALLOWED_ORIGINS` the exact address each console's page is opened at.
  - Each console is served as a built page (`npm run build`, then
    `npm run preview -- --host`, in `apps/console`, with `VITE_ERP_FUNCTIONS_URL` set for
    the build), never by the development server. When the network returns, the
    development server's page reloads itself, and loses the order in doubt and its Retry.
  - The observer works the cut: one unplugged network cable or a switched-off Wi-Fi.
- **The second computer.** It is placed where the observer can see both screens and the
  participant cannot see the second. Its people take turns, each signing out before the
  next signs in. Where the participant acts once a change is saved, the observer tells
  them when.
- **How the screens show things.**
  - **Stock** is read on Current stock, at the warehouse, which gives it in the item's
    storage unit: "121.5 Kilogram", "500 Piece".
  - **Who made each change.** A history names the person signed in; anyone else is shown
    by a short code, and every person in the test data has the same one (Q-25).
  - **An order's number** is the warehouse's code, "BO", the business day it was placed
    as eight digits, and its place in that day's series. The first order placed today
    ends in today's date and 0001. The rows below give only the series number for
    today's orders.
  - **In a page's heading, the order number's digits appear in Arabic-Indic shapes, in
    both languages**: the heading's font draws them so, as on purchase orders. It is
    known (Q-31), not a failure. The same number reads correctly in the list.
  - **"For"** is the day the order is for. Placed before the warehouse's cut-off, 14:00 in
    Riyadh, it is today; placed at or after it, tomorrow (question F). The observer notes
    the time each order is placed.
  - **A refusal.** Where a change is refused, the console's own sentence is what the
    participant is judged on. Beneath it, for the team, the database's sentence is shown
    in English, with its name in square brackets.
  - **Amounts** are shown in riyals with two decimals, "SAR 610.00". Lines are priced at
    the warehouse's transfer prices. A note is optional when placing, changing, approving
    and sending, and required, under "Why", when rejecting, cancelling or reversing.
- **The start state the parts rely on**, as the test data builds it:
  - **BR-001's orders, both with the central warehouse (WH-001):**
    - 4 October (0001), 2 cartons of chicken breast at SAR 190.00 a carton: **rejected**
      by the warehouse manager, "Synthetic: ordered twice; the other order stands.";
    - 5 October (0001), placed by the participant: 2 cartons of chicken breast, and a
      carton of 200 medium meal boxes at SAR 40.00, SAR 420.00 in all: **waiting for
      approval**.
  - **BR-002's order**, 5 October (0002), placed after the cut-off, so for 6 October:
    **approved**, raised by the warehouse manager to 2 cartons of chicken breast with 50
    loose meal boxes added at SAR 0.00, SAR 380.00 in all.
  - **Stock at the warehouse:** chicken breast **121.5 Kilogram**; medium meal boxes
    **500 Piece**.
  - **What the warehouse supplies, priced:** chicken breast by the carton of 10 kg; medium
    meal boxes by the carton of 200 and by the piece. The factory (FA-001) is offered too,
    and is not ordered from in this session.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · The branch's orders

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console keeps the branch's orders | **Branch orders**, under Ordering, found without help |
| 1.2 | Open it | "Branch orders at BR-001 — Test Branch One", and "Every order this branch has placed, whoever placed it." Two orders, newest first: 5 October's, Waiting for approval, 2 lines, SAR 420.00; 4 October's, Rejected, 1 line, SAR 380.00. **BR-002's order is not shown** |
| 1.3 | Open 4 October's | Rejected. Placed by a short code: another worker at the branch placed it. Its history: Placed, then Rejected, with the reason "Synthetic: ordered twice; the other order stands." Nothing is offered |
| 1.4 | Back, and open 5 October's | Waiting for approval. Placed by the participant, under their own name. Two lines: chicken breast, Carton (10 Kilogram), 2 at SAR 190.00, SAR 380.00; meal box medium, Carton (200 Piece), 1 at SAR 40.00. Total SAR 420.00, "Priced at the transfer prices in force when the order was placed." Change the order and Cancel the order are offered; Approve is not |

## Part 2 · Changing an order while it waits

| # | Task | Passes when |
|---|---|---|
| 2.1 | Press Change the order | "State the lines again in full. The order keeps its number, its day and its prices." Both lines, as they stand, with the par level and today's price beside each; a note of how many of the warehouse's packs have no price yet and cannot be ordered (question J) |
| 2.2 | Raise the chicken to 3 cartons | Before anything is sent the line reads SAR 570.00, and "Estimated total: SAR 610.00" |
| 2.3 | Change the order | "Saved." Total **SAR 610.00**. The history adds "Changed" under the participant's own name. The number and the day are unchanged |

## Part 3 · Caught before sending

| # | Task | Passes when |
|---|---|---|
| 3.1 | Back on the list, press Place an order | "Place an order · BR-001", with a note that the phone's position is read once, to confirm the participant is at the branch, and is not kept. "Supplied by" offers the factory (FA-001) and the central warehouse (WH-001) |
| 3.2 | Choose the central warehouse, add a line of 1 carton of chicken breast, and a second line of 2 cartons of chicken breast | Only the warehouse's priced packs are offered. Placed: **refused before sending**, "Line 2: that pack is already on line 1." |
| 3.3 | Remove line 2, and make line 1's quantity 0 | **Refused before sending**: "Line 1: enter a quantity of up to twelve digits and six decimals, more than nothing." |
| 3.4 | Make it 1, and place the order | "Estimated total: SAR 190.00" before sending. Placed: **refused**, "This branch already has an order waiting at this facility: change that one instead." |

## Part 4 · Away from the branch

| # | Task | Passes when |
|---|---|---|
| 4.1 | The observer moves the participant's position 2 km away. The participant opens 5 October's order, presses Cancel the order, gives a reason, and cancels | **Refused**: "Your phone is not at the branch. Do this from inside the branch." and "This is done at the branch: open the console on a phone there, with location on." Nothing on the page shows the distance to the participant except the team's line beneath |
| 4.2 | The observer puts the position back at the branch; the participant reopens the order | Still Waiting for approval, SAR 610.00: nothing was cancelled |

## Part 5 · Approval (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 5.1 | On the second computer, the warehouse manager signs in and opens Branch orders | Working for the whole organisation: "Every branch's orders, with every warehouse and factory." Three, each with its branch and its supplier |
| 5.2 | Choose the central warehouse under "Where you are working" | "Branch orders at WH-001", "Every order branches have placed with this facility." The same three, by branch: BR-002's, Approved, for 6 October, SAR 380.00; BR-001's waiting, SAR 610.00; BR-001's rejected |
| 5.3 | Open BR-001's waiting order | Approve and Reject are offered; Change the order and Cancel the order are not. Placed by a short code, and "Changed" in its history |
| 5.4 | Press Approve, reduce the chicken to 2.5 cartons, and approve | "You may reduce, raise or add lines before approving…" No position is asked. Saved: **Approved**, Total **SAR 515.00**, chicken 2.5 at SAR 190.00, SAR 475.00. Cancel the order and Send are offered |
| 5.5 | The participant opens the order again | Approved, SAR 515.00, approved by a short code. **Nothing is offered**: the branch waits for it to be sent |

## Part 6 · Sending (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open Current stock, at the central warehouse | Chicken breast **121.5 Kilogram**, meal box medium **500 Piece**: approval moved nothing |
| 6.2 | Back on BR-001's order, press Send | "The whole order leaves this facility's stock now. Nothing on it can change afterwards; a mistake is reversed." |
| 6.3 | Send it | "Saved." **Sent**. Only Reverse the sending is offered. The history's "Sent" links "The stock movement" |
| 6.4 | Open Current stock | Chicken breast **96.5 Kilogram** (25 kg out), meal box medium **300 Piece** (200 out) |
| 6.5 | Back on the order, open "The stock movement" | "Sent to a branch", reason "Sent to a branch against its order", under the warehouse manager's name: chicken Carton (10), Out, 2.5, 25 in the base unit; meal boxes Carton (200), Out, 1, 200. **No Reverse is offered here**: a sending is reversed from its order |

## Part 7 · Receiving

| # | Task | Passes when |
|---|---|---|
| 7.1 | The participant opens the order | **Sent**. Under it, for each line, what was sent (2.5 Carton, 1 Carton), with "Did not arrive" and "Damaged" left blank, and "For every line, enter what did not arrive and what arrived damaged; leave both blank where everything arrived. What did not arrive goes back into the supplier's stock; damage is the supplier's loss." |
| 7.2 | On the chicken line, enter 2 not arrived and 1 damaged, and press Record what arrived | **Refused before sending**: "Line 1: what did not arrive and what arrived damaged are together more than was sent." |
| 7.3 | Make the chicken 0.5 not arrived and nothing damaged, the meal boxes 0.25 damaged, and record what arrived | "Saved." **Received**. One receipt, Standing: "1. RM-CHK-BREAST 2 Carton arrived · 0.5 did not arrive · 0 damaged", "2. PK-MEAL-BOX-M 0.75 Carton arrived · 0 did not arrive · 0.25 damaged". Nothing is offered |
| 7.4 | The warehouse manager opens Current stock | Chicken breast **101.5 Kilogram**: the 5 kg that did not arrive came back. Meal box medium **300 Piece**: the 50 damaged did not |

## Part 8 · A receipt made in error

| # | Task | Passes when |
|---|---|---|
| 8.1 | The branch recounts: everything arrived. The warehouse manager opens the order, presses Reverse the receipt, gives the reason, and reverses | "Saved." **Sent** again. The receipt reads "Reversed" with its time. Chicken breast **96.5 Kilogram** |
| 8.2 | The participant opens the order, leaves every line blank, and records what arrived | **Received**. Two receipts: the first Reversed, the second Standing, "2.5 Carton arrived · 0 did not arrive · 0 damaged" and "1 Carton arrived". The history: Placed, Changed, Approved, Sent, Received, Receipt reversed with its reason, Received |

## Part 9 · A sending made in error (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 9.1 | Open BR-002's approved order | 2 cartons of chicken breast at SAR 190.00 and 50 loose meal boxes at SAR 0.00, SAR 380.00. Cancel the order and Send are offered |
| 9.2 | Send it | Sent. Chicken breast **76.5 Kilogram**, meal box medium **250 Piece** |
| 9.3 | It went on the wrong van. Press Reverse the sending, give the reason, and reverse | "Saved." **Approved** again; Cancel the order and Send are offered again. The history: Sent, then "Sending reversed" with its reason. Chicken breast **96.5 Kilogram**, meal box medium **300 Piece** |

## Part 10 · Rejected, and cancelled after approval

| # | Task | Passes when |
|---|---|---|
| 10.1 | The participant places an order with the central warehouse: 1 carton of chicken breast, with the note "For the weekend." | "Order placed." Today's **0001**, Waiting for approval, SAR 190.00. Business day today; For today or tomorrow, by the cut-off. Change the order and Cancel the order are offered |
| 10.2 | The warehouse manager opens 0001, presses Reject, gives a reason, and rejects | Rejected; nothing more is offered to either. The participant, opening it, reads the reason in its history |
| 10.3 | The participant places another: 2 cartons of chicken breast | 0002, Waiting for approval, SAR 380.00 |
| 10.4 | The warehouse manager approves 0002 without changing it | Approved, SAR 380.00, 2 cartons |
| 10.5 | The van is out of service: the warehouse manager presses Cancel the order on it, gives a reason, and cancels | "The approved order will not be sent. Say why: the branch reads it." Saved: **Cancelled**. Nothing more is offered |

## Part 11 · When the connection drops

| # | Task | Passes when |
|---|---|---|
| 11.1 | The participant starts an order with the central warehouse: 3 cartons of chicken breast. The observer cuts the participant's network, and the participant places it | "The server did not answer, so this change may or may not have been saved. Retry sends exactly the same change and cannot record it twice. Start over checks what is saved first." The form is locked |
| 11.2 | The observer restores the network, and the participant presses Retry | "Order placed." 0003, SAR 570.00. On the list: **one** 0003, Waiting for approval |

Cut before the order is sent, the first attempt never reaches the server, so this part
shows the form locking while the answer is in doubt and Retry sending the order, not a
retry of an order already placed. That case, where the server records it and only its
answer is lost, cannot be timed by hand: `db:check` holds it with two real sessions
sending one decision, the edge's tests hold that the second is answered as already
recorded, and Start over then says the order was placed.

## Part 12 · Elsewhere (second computer)

| # | Task | Passes when |
|---|---|---|
| 12.1 | The warehouse manager signs out; the second cashier at BR-001 signs in and opens Branch orders, then today's 0003 | The same five orders the participant sees, whoever placed them. On 0003, placed by a short code, Change the order and Cancel the order are offered: the whole branch acts on its orders |
| 12.2 | The second cashier signs out; the cashier at BR-002 signs in and opens Branch orders | "Branch orders at BR-002": one order, 5 October's (0002), Approved, with "Sent" and "Sending reversed" in its history. None of BR-001's |
| 12.3 | They press Place an order, choose the central warehouse, add 1 carton of chicken breast, and place it | **Refused**: "This branch has no area set, so nothing can be confirmed there yet. Ask for its area to be set." (question B) |
| 12.4 | They sign out; the accountant signs in | No Branch orders in the menu. Typing its address (`#branch_orders`) shows "You are not permitted to do this here." (question I) |

## Part 13 · The other language

| # | Task | Passes when |
|---|---|---|
| 13.1 | On 5 October's order, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: the state «مُستلم», «الإجمالي» 515.00 ر.س, the receipt «قائم» with «وصل 2.5 كرتون · لم يصل 0 · تالف 0»; every amount and quantity in Western digits, read left to right. Dates and times are in Arabic-Indic digits, as on every Arabic page |
| 13.2 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

## Part 14 · The bell

The bell is read when it is pressed, when the screen changes and when the console comes back
into view, never on a timer. Each notification names the order by its number and both sides
by their codes.

| # | Task | Passes when |
|---|---|---|
| 14.1 | The participant presses the bell | Their own notifications, newest first. Among them, today's: "Order WH-001-BO-…-0002 from BR-001 was cancelled" (10.5), "Order …-0002 was approved by WH-001" (10.4), "Order …-0001 was rejected by WH-001" (10.2); and for 5 October's order, "was approved by WH-001" (5.4) and "is on its way from WH-001" (6.3). **None** for an order the branch placed, changed, cancelled or received: the branch did those |
| 14.2 | Open "Order …-0001 was rejected by WH-001" | The order's page at BR-001, Rejected, with the reason in its history. Back on the bell, it is no longer unread |
| 14.3 | The warehouse manager, at the central warehouse, presses the bell | "New order WH-001-BO-…-0001 from BR-001", the same for 0002 and 0003, "Order … from BR-001 was changed" (Part 2) and "Order … was received at BR-001" (Part 7). **None** for an approval, a rejection, a sending, a cancellation after approval or a reversal: the warehouse manager made those |
| 14.4 | The cashier at BR-002 signs in and presses the bell | Nothing about BR-001's orders |
| 14.5 | The accountant signs in and presses the bell | No branch order notification: the accountant cannot open a branch order (question I) |

---

## Sign-off

| Participant | Role | Passed? | Date | Signature |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |
| | | | | |
| | | | | |

| | |
|---|---|
| Blocking issues | |
| Where the participant hesitated | |
| Arabic wording that read wrong | |
| Observer | |

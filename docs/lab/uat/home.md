# UAT — Home

**Run by:** the warehouse manager, who signs in each morning and needs to see what is
waiting for them before anything else. With them, on a second computer, for a few minutes
each (Part 5):
- a worker at a branch;
- the factory manager;
- the accountant.

All are staff in those roles, and each signs below.
**Duration:** about 45 minutes.

This pack covers the home page, built in module 19 step 3
([ADR-0040](../../adr/ADR-0040-home-cards.md) and its addenda). It is the page every
signed-in person lands on, and **Home**, the first entry of the menu. It is made of
cards. Each card counts one thing waiting, shows its value and the oldest waiting where
there is one, and opens the list it counts.

It holds the recommendations put to the owner on 2026-12-16:
- **H1.** One home, made of cards, each shown only to someone who may open what it counts
  where they are working. Not five fixed homes by role, as the warehouse system had.
- **H2.** The home counts; it does not list. Each card is a count with a link.
- **H3.** Nothing is kept. The home is read when it is opened, when the place worked at
  changes, and when Refresh is pressed, never on a timer.

The pack evidences one proposed requirement:
- **`RPT-P02`, the home.** Every signed-in person lands on one home page that shows, for
  the facility they are working at or for the organisation, a card for each thing waiting
  that they may open there:
  - branch orders to approve, send or receive;
  - purchase orders to approve or receive;
  - stock at or below its minimum;
  - lots due or expired;
  - today's production batches;
  - the month's receipts and their value;
  - branch orders placed today;
  - items a branch cannot order;
  - items no warehouse or factory supplies.

  Each is counted exactly as the page it opens lists it, and is left out, never shown as
  nought, where that page would be refused.

Some of its clauses are not shown here, and the database's tests hold them (pgTAP 270 and
the edge function's and console's tests):
- **Lots.** No lot is due or expired in the test data, so both lot cards read 0 here.
  pgTAP 270 counts lots due and expired against the lots page's own rule.
- **Today's batches.** No batch is recorded today in the test data.
- **Orders placed today.** Nobody places an order in this session, so the card reads 0
  throughout. pgTAP 270 places one now and counts it for the organisation, its supplier and
  its branch, by the supplier's calendar, and not for another branch.
- **A capability hidden** takes its cards away and leaves the rest. The test data hides
  none.
- **Never on a timer.** The console's tests fail on any timer in the home: every request
  moves the session's idle clock, so a home that asked by itself would keep an unattended
  console signed in.

It exercises parts of others without evidencing them, and signing it does not deliver
them: the branch orders, purchase orders, stock alerts and branch order reports packs
each hold their own page.

This is step 5 of module 19: the module is switched on only after this pack is signed.

> What is being tested: **can the warehouse manager see at a glance, without help, what
> is waiting for them, go straight to it, and come back, and do they believe the counts?**
> If anyone in the session:
> - sees a card whose count differs from what the list it opens shows for it;
> - sees a card for something they cannot open there, or a card shown as 0 that they
>   should not see at all;
> - sees a branch's orders at another branch;
> - sees a count change by itself, with nobody pressing anything;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The page behaves as below today. Each answer either confirms that or changes the system
before it is switched on. Questions A to C are ADR-0040's three for the owner; D and E are
ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | One home made of cards by permission, or five fixed homes by role, as the warehouse had? | Cards by permission (H1) | **Cards by permission, one home** (owner, 2026-12-16) |
| B | Should a card also list its oldest few, as the warehouse's homes did, or only count and link? | Count and link (H2) | **Count and link only** (owner, 2026-12-16) |
| C | More cards: orders placed today across all branches, for the general manager; items no facility supplies at all? | Neither | **Both cards** (owner, 2026-12-16): built as Branch orders placed today and Items no one supplies |
| D | A card counting nothing is shown, reading "Nothing waiting". Should it be hidden instead? | Shown | **Shown as zero** (owner, 2026-12-16) |
| E | Lots cards open Current stock, until module 14's lot pages are built. Is that enough for now? | Current stock | **Current stock for now** (owner, 2026-12-16), the lots page once module 14 builds it |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live one.
    Every person, facility, item, price and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`).
- **The people.**
  - After the rebuild, the team issues a PIN to the warehouse manager (1004), the factory
    manager (1008) and the accountant (1007). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The warehouse manager and the accountant work for the whole organisation; the factory
    manager at the factory (FA-001).
  - **Do not use anyone's real employee number.**
- **What is switched on.** Branch orders, branch order reports, purchase orders, stock,
  stock alerts, items, transfer prices and the ordering setup are open everywhere in the
  test data. The home has no switch of its own: a card follows its page's.
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in
    the top bar after sign-in.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 6 switches the participant's console to the other language.
- **The second computer.** It is placed where the observer can see both screens. Its
  people take turns, each signing out before the next signs in.
- **How the page shows things.**
  - **A count** is a whole number. A card counting work waiting is marked when it is more
    than 0.
  - **Amounts** are in riyals with two decimals, "SAR 420.00". Purchase orders' are before
    VAT.
  - **The oldest waiting** is when the oldest order was placed or raised, in Riyadh's time:
    "Oldest waiting: 5 Oct 2026, 08:00". In Arabic it reads day/month/year in Arabic-Indic
    digits, «أقدمها ٠٥‏/١٠‏/٢٠٢٦، ٨:٠٠ ص», as every date in the console does.
  - **Received this month** counts by Riyadh's calendar month, as the branch order reports
    do.
- **The start state the parts rely on**, as the test data builds it:
  - **BR-001's order** to the central warehouse (WH-001), placed 5 October at 08:00,
    **waiting for approval**, SAR 420.00.
  - **BR-002's order** to WH-001, placed 5 October at 15:00, **approved**, SAR 380.00.
  - **WH-001's purchase orders:** one waiting for approval, SAR 7,500.00, raised 30
    September at 08:00; two approved and still to arrive, SAR 7,260.00 together, the older
    raised 30 September at 08:30.
  - **FA-001's purchase order:** one waiting for approval, SAR 2,500.00, raised 1 October
    at 09:00.
  - **Low stock:** at WH-001, surface sanitiser, 40 against a minimum of 50. At FA-001,
    chicken breast and chicken strips. WH-001 holds 121.5 kg of chicken breast against a
    minimum of 100.
  - **Items a branch cannot order**, because no pack has a price: basmati rice, cola 330 ml
    and surface sanitiser from WH-001; chicken strips from FA-001.
  - **Items no one supplies:** five, with no warehouse or factory set (the gloves' was
    cleared).
  - **No order has been placed today.**
  - **Nothing has been received**, in any month.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · Landing

| # | Task | Passes when |
|---|---|---|
| 1.1 | The warehouse manager signs in, working for the whole organisation | The home opens by itself: "Home", and "What is waiting for you here. Each card opens the list it counts." **Seven cards**, in this order: |
| | | **Branch orders waiting for approval**: 1, **SAR 420.00**, "Oldest waiting: 5 Oct 2026, 08:00". Marked |
| | | **Branch orders to send**: 1, **SAR 380.00**, "Oldest waiting: 5 Oct 2026, 15:00". Marked |
| | | **Branch orders on their way**: 0, "Nothing waiting". Not marked |
| | | **Branch orders placed today**: 0, "Placed today, whatever has happened to them since." Never marked: it is news, not work |
| | | **Received this month**: 0, "Branch orders received this month, at the price each line was placed at." |
| | | **Items branches cannot order**: **4**. Marked |
| | | **Items no one supplies**: **5**. Marked |
| 1.2 | Say, without looking anywhere else, what needs doing first | They name BR-001's order to approve, and BR-002's to send |
| 1.3 | Open **Items no one supplies**, then press **Home** | Item sources. Five items have no warehouse or factory: the fryer basket, disposable gloves, frying oil, the fryer gasket and the second brand's medium meal box. Back on the home, the same seven cards |
| 1.4 | Where are the purchase orders and the stock? | **Not here**: they are read at one warehouse or factory, never for the whole organisation. The participant finds this out by choosing a place in Part 2 |

## Part 2 · At the warehouse

| # | Task | Passes when |
|---|---|---|
| 2.1 | Under "Where you are working", choose the central warehouse (WH-001) | The home is read again, without pressing anything. **Eleven cards**: the four branch order cards as in 1.1, then: |
| | | **POs awaiting approval**: 1, **SAR 7,500.00**, "Oldest waiting: 30 Sept 2026, 08:00" |
| | | **POs to receive**: **2**, **SAR 7,260.00**, "Oldest waiting: 30 Sept 2026, 08:30" |
| | | **Low stock**: 1. Marked |
| | | **Lots expiring soon**: 0, and **Expired lots**: 0, each "Nothing waiting" |
| | | **Received this month**: 0 |
| | | **Items branches cannot order**: **3**, the warehouse's own. **No Items no one supplies**: where an item comes from is set for the whole organisation |
| 2.2 | Choose BR-002 under "Where you are working" | **Four cards**: waiting for approval **0**, "Nothing waiting"; to send **1**, SAR 380.00; on their way 0; placed today 0. **BR-001's order is not counted**. No purchase order, stock or receipts card |
| 2.3 | Choose WH-001 again | The eleven cards of 2.1 |

## Part 3 · Each card opens what it counts

The participant opens each card, compares the list with the card, and comes back with
**Home**, the first entry of the menu.

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open **Branch orders waiting for approval** | Branch orders, at WH-001. One order waiting for approval: BR-001's, SAR 420.00 |
| 3.2 | Press **Home** in the menu | The home, with the same eleven cards. **Home** is marked in the menu |
| 3.3 | Open **POs awaiting approval**, then come back; open **POs to receive**, then come back | Purchase orders, at WH-001: one waiting for approval at SAR 7,500.00 before VAT, and two approved, together SAR 7,260.00 before VAT |
| 3.4 | Open **Low stock** | Stock alerts, at WH-001: one item at or below its minimum, surface sanitiser, 40 against 50 |
| 3.5 | Open **Items branches cannot order** | Transfer prices. Basmati rice, cola 330 ml and surface sanitiser read "No price — cannot be ordered". So do chicken strips, which the factory supplies, and four that nobody supplies, such as frying oil and gloves: those are counted by Items no one supplies (1.3), not here |
| 3.6 | Open **Lots expiring soon** | Current stock, at WH-001 (question E) |

## Part 4 · Work done moves the counts

| # | Task | Passes when |
|---|---|---|
| 4.1 | At WH-001, open **Branch orders waiting for approval**, open BR-001's order, and approve it as it stands. Press **Home** | Waiting for approval **0**, "Nothing waiting", not marked. To send **2**, **SAR 800.00**, "Oldest waiting: 5 Oct 2026, 08:00", BR-001's placing |
| 4.2 | Open **Branch orders to send**, open BR-001's order, and Send it. Press **Home** | To send **1**, **SAR 380.00**, "Oldest waiting: 5 Oct 2026, 15:00". On their way **1**, **SAR 420.00**, "Oldest waiting: 5 Oct 2026, 08:00", marked. **Low stock** still 1: 101.5 kg of chicken breast is left, above its 100 |
| 4.3 | Send BR-002's order too. Press **Home** | To send **0**. On their way **2**, **SAR 800.00**. **Low stock 2**: chicken breast is now 81.5 kg, under its minimum. Opening it shows sanitiser and chicken breast |
| 4.4 | Choose the whole organisation under "Where you are working". Open BR-001's order, leave every line blank, and record what arrived. Press **Home** | On their way **1**, SAR 380.00. **Received this month: 1, SAR 420.00** |
| 4.5 | Leave the home open for two minutes, then press **Refresh** | Nothing on the page changed while it was left. Refresh reads the same seven cards |

## Part 5 · Each person sees their own

On the second computer, each in turn signs in, reads their home, and signs out. The
participant watches.

| # | Task | Passes when |
|---|---|---|
| 5.1 | The first cashier signs in at BR-001 | **Four cards**: waiting for approval 0, to send 0, on their way **0**, placed today 0: BR-001's order was received in 4.4. Nothing about BR-002, purchase orders, stock, receipts or prices |
| 5.2 | The factory manager signs in, working at the factory (FA-001) | **Twelve cards**: the four branch order cards at **0**, the factory supplies no branch order; **POs awaiting approval 1, SAR 2,500.00**, "Oldest waiting: 1 Oct 2026, 09:00"; POs to receive 0; **Low stock 2**; both lot cards 0; **Batches today 0**, "Production batches recorded today at this factory."; Received this month 0; **Items branches cannot order 1**, chicken strips |
| 5.3 | The accountant signs in, working for the whole organisation | **One card**: **Received this month: 1, SAR 420.00**. The accountant holds no branch order, so none of their cards is shown, not even as 0 |
| 5.4 | The accountant chooses BR-001 under "Where you are working" | "Nothing here is yours to follow yet. Choose another place to work, or open a page from the menu." **No cards** |

## Part 6 · The other language

| # | Task | Passes when |
|---|---|---|
| 6.1 | On the participant's home, working for the whole organisation, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «الرئيسية»; «طلبات فروع في الطريق» 1, «380.00 ر.س»; «المستلم هذا الشهر» 1, «420.00 ر.س». Counts and amounts in Western digits |
| 6.2 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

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
| Did they know what to do first? | |
| Cards they wanted and did not have | |
| Arabic wording that read wrong | |
| Observer | |

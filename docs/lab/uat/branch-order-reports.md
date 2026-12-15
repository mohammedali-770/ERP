# UAT — Branch order reports

**Run by:** the accountant, who reads what each branch received from the warehouse and
what it came to, and takes the figures into a spreadsheet. With them, on a second
computer:
- the warehouse manager, who records receipts and puts one right (Parts 2 and 7) and
  reads the reports from the warehouse (Part 8);
- a worker at a branch, for a few minutes (Part 8).

All are staff in those roles, and each signs below.
**Duration:** about an hour.

This pack covers the branch order reports, on the page built in module 12 step 3
([ADR-0035](../../adr/ADR-0035-branch-order-reports.md) and its addenda). It is
**Branch order reports**, in the Ordering group, and has two views:
- **By item:** what each branch received of each pack, from each warehouse or factory,
  and its value.
- **By branch:** each branch's orders, lines, lines priced at nothing, and value.

Either view covers a month or chosen days, and is downloaded as a CSV file of what is
shown.

It holds the owner's decisions of 2026-12-15:
- **R1.** An order counts on the day its receipt was recorded, by the supplier's calendar.
  A receipt reversed no longer counts.
- **R2.** What counts is what arrived usable: what was sent, less what did not arrive and
  what arrived damaged, at the price each line was placed at.
- **R3.** Reading the reports is a right of its own, read only. It is held for the whole
  organisation, or at a warehouse or factory for the orders it supplied. It is never read
  at a branch.
- **R4.** The screens download what they show as CSV.

The pack evidences one proposed requirement:
- **`RPT-P01`, branch order reports.** For a period of up to a year, it reads:
  - per branch, supplier, item and pack, what arrived usable and its value at each line's
    own price;
  - per branch, its orders, its lines, those priced at nothing, and their total.

  Each order counts on the day its standing receipt was made, in its supplier's time
  zone, and a reversed receipt is left out. It is read for the organisation or at the
  supplying facility, never at a branch, and is downloadable as shown.

Some of its clauses are not shown here, and the database's tests hold them (pgTAP 210 and
the edge function's tests):
- **The day is the supplier's.** A receipt recorded at 00:30 in Riyadh, 21:30 UTC the day
  before, counts on Riyadh's day. Nobody in this session records a receipt after midnight.
- **A factory reads only what it supplied**, and a warehouse likewise. The factory
  supplies nothing in this session.
- **A day off the calendar**, such as 30 February, is refused by the function itself. The
  page's date picker cannot produce one.

It exercises parts of two others without evidencing them, and signing it does not deliver
them:
- **`RPT-001`, standard reports.** Only these two are built. Sales, stock and purchase
  reports are other modules'.
- **`RPT-003`, export.** CSV only. No PDF, and no Excel file of its own.

This is step 5 of module 12: the module is switched on only after this pack is signed.

> What is being tested: **can the accountant read, without help, what each branch
> received from the warehouse in a month and what it came to, find one branch, and take
> exactly those figures into a spreadsheet, and do they believe the numbers?** If anyone
> in the session:
> - sees a total that is not the sum of its rows;
> - sees a quantity counted that did not arrive usable, or a value at a price other than
>   the one the order was placed at;
> - sees a reversed receipt still counted, or a receipt made again counted twice;
> - downloads a file whose figures differ from the screen's, or whose Arabic does not
>   read as Arabic;
> - reads any branch order report at a branch;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The page behaves as below today. Each answer either confirms that or changes the system
before it is switched on. Questions A to C are ADR-0035's three for the owner; D to G are
ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | A report covers at most a year, 366 days. Does anyone need more in one report? | 366 days (6.4) | |
| B | Should the page warn when any line counted was priced at nothing, as now, or only when every line was? | When any was (3.3) | |
| C | In a real database, which roles read the reports: the accountant, the general manager, the warehouse and factory managers? | In a real database only the administrator reads them until roles are set. The test data gives them to all four | |
| D | Is "what arrived usable", sent less what did not arrive and what arrived damaged, the figure finance wants? Or should damaged goods be counted too? | Damaged goods are not counted; they are the sender's loss (module 10's B2) | |
| E | Should the CSV carry both languages' names, or the reader's only? | The reader's only | |
| F | Should a branch see its own figures? | No: never at a branch (R3) | |
| G | Where, and for which roles, are the reports switched on? | The test data opens them everywhere. A real database shows no Branch order reports until they are switched on. They need branch orders switched on to have anything to count | |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live one.
    Every person, facility, item, price and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so no order has been
    received yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the accountant (1007) and the warehouse
    manager (1004). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The accountant and the warehouse manager work for the whole organisation.
  - **Do not use anyone's real employee number.**
- **What is switched on.** Branch order reports, branch orders, items, stock, transfer
  prices and the ordering setup are open everywhere in the test data. A real database
  ships them hidden (question G).
- **A spreadsheet.** The participant's computer has Excel, or whichever spreadsheet
  finance uses, to open the downloaded file.
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in
    the top bar after sign-in.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 9 switches the participant's console to the other language.
- **The second computer.** It is placed where the observer can see both screens. Its
  people take turns, each signing out before the next signs in. Where the participant
  acts once a change is saved, the observer tells them when.
- **How the page shows things.**
  - **The period** opens on this month, by Riyadh's calendar. The line beneath the
    filters says which days are counted, both included. The rows below assume the
    session is held in the same month as its receipts are recorded. Run across midnight
    at the end of a month, the participant presses Next month.
  - **Quantities** are shown as they were recorded, with up to six decimals, never
    rounded: "1.666667".
  - **Amounts** are in riyals with two decimals, "SAR 237.50". A line's value is worked
    out from the quantity and its price and rounded to the halala, half up, as the order
    was. Totals add the rows' values.
  - **Who received** is not shown: the reports count, they do not list receipts.
- **The start state the parts rely on**, as the test data builds it. Both orders are with
  the central warehouse (WH-001):
  - **BR-001's order**, 5 October (0001), **waiting for approval**:
    - 2 cartons of chicken breast at SAR 190.00 a carton, 10 kg each;
    - a carton of 200 medium meal boxes at SAR 40.00.
  - **BR-002's order**, 5 October (0002), **approved**:
    - 2 cartons of chicken breast at SAR 190.00;
    - 50 loose meal boxes at SAR 0.00, a price of nothing.
  - **Nothing has been received**, in any month.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · Finding the reports

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console keeps reports on what branches received | **Branch order reports**, under Ordering, found without help. It is the only entry under Ordering: the accountant holds no branch order |
| 1.2 | Open it | "Branch order reports", and "What every branch received from every warehouse and factory in the period…". By item is chosen, with A month. "From *the first of this month* to *its last day*, both included, by Riyadh's calendar." **"Nothing was received in this period."** Download CSV cannot be pressed |
| 1.3 | Press By branch | The same: "Nothing was received in this period." |

## Part 2 · Receipts recorded (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 2.1 | On the second computer, the warehouse manager signs in, working for the whole organisation, opens Branch orders, and opens BR-001's waiting order | Waiting for approval, SAR 420.00 |
| 2.2 | Approve it as it stands, then Send it | Approved, then **Sent** |
| 2.3 | Under it, on the chicken line enter 0.5 not arrived and 0.25 damaged; leave the meal boxes blank; press Record what arrived | "Saved." **Received**. The receipt, Standing: "1. RM-CHK-BREAST 1.25 Carton arrived · 0.5 did not arrive · 0.25 damaged", "2. PK-MEAL-BOX-M 1 Carton arrived · 0 did not arrive · 0 damaged" |
| 2.4 | Open BR-002's approved order and Send it. On the chicken line enter 0.333333 damaged; leave the rest blank; record what arrived | **Received**: "1. RM-CHK-BREAST 1.666667 Carton arrived · 0 did not arrive · 0.333333 damaged", "2. PK-MEAL-BOX-M 50 Piece arrived · 0 did not arrive · 0 damaged" |

## Part 3 · What the branches received

| # | Task | Passes when |
|---|---|---|
| 3.1 | The participant reloads the page | By item, four rows, by branch then item: |
| | | BR-001, WH-001, meal box medium, Carton ×200: 1 order, 1 received, 200 Piece, **SAR 40.00** |
| | | BR-001, WH-001, chicken breast, Carton ×10: 1 order, **1.25** received, **12.5 Kilogram**, **SAR 237.50** |
| | | BR-002, WH-001, meal box medium, Piece ×1: 1 order, 50 received, 50 Piece, **SAR 0.00** |
| | | BR-002, WH-001, chicken breast, Carton ×10: 1 order, **1.666667** received, **16.66667 Kilogram**, **SAR 316.67** |
| | | **Total SAR 594.17** |
| 3.2 | The participant checks two rows by hand | BR-001's chicken: 2 sent, less 0.5 and 0.25, is 1.25 cartons; at SAR 190.00, SAR 237.50. BR-002's: 2 less 0.333333 is 1.666667; at SAR 190.00, SAR 316.66673, shown as **SAR 316.67**. The total is the sum of the four rows |
| 3.3 | Read the notice above the table | "Lines counted here that were priced at nothing when ordered: 1. Their quantities are counted, but they add nothing to the value." It is BR-002's 50 loose meal boxes (question B) |

## Part 4 · One branch

| # | Task | Passes when |
|---|---|---|
| 4.1 | Under "Every branch", choose BR-002 | Two rows, with no Branch column: the loose meal boxes, SAR 0.00, and the chicken, SAR 316.67. **Total SAR 316.67**. The notice about 1 line priced at nothing stays |
| 4.2 | Choose BR-001 | The carton of meal boxes, SAR 40.00, and the chicken, SAR 237.50. **Total SAR 277.50**. **No notice**: every BR-001 line had a price |
| 4.3 | Choose Every branch again | The four rows of 3.1, SAR 594.17 |

## Part 5 · By branch, and into a spreadsheet

| # | Task | Passes when |
|---|---|---|
| 5.1 | Press By branch | "One row for each branch that received an order in the period." BR-001: 1 order, 2 lines, 0 priced at nothing, **SAR 277.50**. BR-002: 1, 2, **1**, **SAR 316.67**. Total: 2, 4, 1, **SAR 594.17**. The same notice |
| 5.2 | Press Download CSV, and open the file in the spreadsheet | A file named `branch-orders-branches_all_` with the first and last days of the month. Opened, it has the same two rows and a Total row, values 277.50, 316.67 and 594.17, as numbers the spreadsheet can add. Branch names read correctly |
| 5.3 | In the spreadsheet, add up the Value column's two branch rows | 594.17, the file's own Total |
| 5.4 | Back on the page, press By item and download again | A file named `branch-orders-items_all_…`, with thirteen columns: branch code and name, supplier code and name, item code and name, pack, base units per pack, orders, received in packs and in the base unit, base unit, and value. The four rows of 3.1, and a Total of 594.17. 1.666667 and 16.66667 arrive whole, not rounded |

## Part 6 · Other periods

| # | Task | Passes when |
|---|---|---|
| 6.1 | Press Previous month | "From *the first of last month* to *its last day*…" **"Nothing was received in this period."** |
| 6.2 | Choose Chosen days, with today as both the first and the last day, and press Show | "From *today* to *today*, both included…" The four rows of 3.1, SAR 594.17 |
| 6.3 | Make the last day 1 December and the first 10 December, and press Show | **Refused before asking**: "The last day is before the first." |
| 6.4 | Make the first day 1 December 2025 and the last 31 December 2026, and press Show | **Refused before asking**: "A report covers at most 366 days." (question A) |
| 6.5 | Make the first day 1 January 2026 and the last 31 December 2026, and press Show | The whole year: the four rows of 3.1, SAR 594.17 |

While a period is refused, the page keeps showing the last period read, and its line
says which.

## Part 7 · A receipt reversed, and made again

| # | Task | Passes when |
|---|---|---|
| 7.1 | The branch recounts: everything arrived. The warehouse manager opens BR-001's order, presses Reverse the receipt, gives the reason "Recounted: everything arrived.", and reverses | "Saved." **Sent** again |
| 7.2 | The participant chooses A month, and reloads the page | By item: **only BR-002's two rows**, SAR 316.67. The reversed receipt no longer counts |
| 7.3 | The warehouse manager leaves every line blank and records what arrived again | **Received**. A second receipt, Standing; the first reads Reversed |
| 7.4 | The participant reloads | BR-001's chicken now **2** received, **20 Kilogram**, **SAR 380.00**; its meal boxes SAR 40.00, as before. **Total SAR 736.67**. BR-001's order is counted **once**: By branch shows BR-001 with 1 order, 2 lines, SAR 420.00 |

## Part 8 · Where the reports are read

| # | Task | Passes when |
|---|---|---|
| 8.1 | The warehouse manager chooses the central warehouse under "Where you are working", and opens Branch order reports | "Branch order reports at WH-001 — Central Warehouse (synthetic)", and "What branches received from this facility in the period…". **No Supplied by column**. The same four rows, SAR 736.67 |
| 8.2 | They choose BR-001 under "Where you are working" | "Branch order reports are read at a warehouse or factory, for the orders it supplied, or organisation-wide. Choose one under "Where you are working"." **No figures** |
| 8.3 | They sign out; the first cashier signs in at BR-001 | No Branch order reports in the menu. Typing its address (`#branch_order_reports`) shows "You are not permitted to do this here." (question F) |

## Part 9 · The other language

| # | Task | Passes when |
|---|---|---|
| 9.1 | On the participant's page, By branch, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «حسب الفرع»; BR-001 «420.00 ر.س», BR-002 «316.67 ر.س», «الإجمالي» «736.67 ر.س»; the notice «بنود محسوبة هنا كان سعرها صفراً عند الطلب: 1.»; every amount and quantity in Western digits |
| 9.2 | Download CSV, and open it in the spreadsheet | Arabic headings, «الفرع», «الطلبات», «القيمة (SAR)», and Arabic branch names that read as Arabic, not as stray symbols. The same figures |
| 9.3 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

---

## Sign-off

| Participant | Role | Passed? | Date | Signature |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |

| | |
|---|---|
| Blocking issues | |
| Where the participant hesitated | |
| Does finance believe the numbers? | |
| Arabic wording that read wrong | |
| Observer | |

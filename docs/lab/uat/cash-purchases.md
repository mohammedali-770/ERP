# UAT — Cash purchases and the daily sheet

**Run by:** the factory manager, who buys for cash at the factory and keeps its daily
sheet. With them, on a second computer:
- the warehouse manager, who records and reads cash purchases at the warehouse, and is
  told where they are not read (Part 7);
- a worker at a branch, for a few minutes (Part 7).

All are staff in those roles, and each signs below.
**Duration:** about 45 minutes.

This pack covers the daily factory sheet, on the screens built in module 15 step 3
([ADR-0041](../../adr/ADR-0041-cash-purchases-and-the-day.md) and its addenda). It is two
menu entries:
- **Cash purchases**, under Purchasing: what was bought for cash, one supplier and one
  slip at a time. Each purchase goes into stock at once, as a receipt with no purchase
  order. A mistake is reversed, whole, from its purchase.
- **Daily sheet**, under Inventory: for one day, per item, what the place held when the
  business day began, what moved that day by kind, and what it held when it ended. It is
  read from the stock records; nobody types it.

It holds the owner's decisions of 2026-12-16:
- **D1.** The sheet is cash purchases recorded one by one into stock, and a read-only day
  summary. It is not the old system's seven-step draft submitted once.
- **D2.** A cash purchase names a registered, active supplier, and any pack of an active
  item. The supplier need not be set up as selling that pack.
- **D3.** Cash purchases are recorded at any warehouse or factory.

The pack evidences one requirement:
- **`PRC-P03`, cash purchases and the day's stock.** Every cash purchase is recorded with
  its supplier, its lines, what was paid and who bought it, moves stock at once, and is
  reversed whole from its purchase; the day's stock reads opening, moves by kind and
  closing.

Some of ADR-0041's rules are not shown here, and the database's tests hold them (pgTAP
280, `db:check` and the edge function's tests):
- **Two purchases recorded at the same moment** never take stock wrong, and a retried
  purchase is recorded once.
- **The stock screen never reverses a cash purchase.** The database refuses it; Part 5
  shows only that the screen offers no reversal.
- **A purchase past the caps** (more than 1,000,000,000,000.00 riyals on a line) is
  refused. Nobody types one in this session.

> What is being tested: **can the factory manager, without help, record what they bought
> for cash, put a mistaken purchase right, and read the day's stock, and do they trust
> what stock shows after?** If anyone in the session:
> - sees a purchase whose figures differ from what was entered, or a total that is not the
>   sum of its lines;
> - sees stock that does not move by exactly what was bought, or that does not return
>   exactly when the purchase is reversed;
> - sees a daily sheet whose closing figure differs from Current stock;
> - records a cash purchase at a branch or organisation-wide;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the
system before it is switched on. Questions A to D are ADR-0041's four for the owner; E
and F are ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Is what was paid entered as the slip's amount per line, VAT included, or as an amount plus a VAT rate? | The amount per line, VAT included where the slip shows it; no rate is typed (Part 3) | **Answered 2026-12-16:** the amount paid per line, as built |
| B | Recording what was paid pays nothing and moves no money. Does this stay outside the payment freeze? | It records an amount only; no payment, provider or reconciliation is touched | **Answered 2026-12-16:** yes, outside the freeze, as built |
| C | Should a cash purchase over some amount need someone else's approval, as a purchase order does? | Any amount is recorded by whoever may buy; no approval is asked | **Answered 2026-12-16:** no approval, any amount, as built |
| D | Who buys for cash: the factory manager at the factory, the warehouse manager at a warehouse, the administrator anywhere? Who reads: the general manager and the accountant? | As listed; the general manager and the accountant read, and buy nothing | **Answered 2026-12-16:** as listed, as built |
| E | The expiry field is on every line, and the database says by name when an item needs one or takes none (Part 4). Is that acceptable, or should the form know which items expire? | On every line; refused by name when wrong | **Answered 2026-12-16:** keep it on every line for now; revisit with module 14's lots screens |
| F | Where, and for which roles, are cash purchases switched on? | The test data opens them everywhere. A real database shows no Cash purchases until they are switched on | **Answered 2026-12-16:** keep hidden everywhere after the session, until the owner says where |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live
    one. Every person, facility, supplier, item and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so no cash purchase
    has been recorded yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the factory manager (1008) and the
    warehouse manager (1004). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The factory manager works at the central kitchen factory (FA-001) alone. The
    warehouse manager works for the whole organisation.
  - **Do not use anyone's real employee number.**
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 8 switches the participant's console to the other language.
- **The second computer.** It is placed where the observer can see both screens. Its
  people take turns, each signing out before the next signs in.
- **How the screens show things.**
  - **Amounts** are riyals with two decimals: 0.29 is 29 halalas, never 28.
  - **Quantities** are shown as recorded, never rounded, with each line's figure in the
    item's storage unit too: a carton of chicken breast is 10 Kilogram.
  - **Moments and days** are Riyadh's. "Today", "yesterday" and "the day after
    tomorrow" mean by Riyadh's calendar, on the day of the session.
- **The start state the parts rely on**, as the test data builds it:
  - **At the factory (FA-001):** chicken breast **−10 Kilogram**, below zero; chicken
    strips **172 Piece**, kept by expiry date (a tray is 40 Piece); frying oil **none**.
  - **Suppliers:** SUP-LOCAL, Corner Grocer, and SUP-POULTRY, Al Waha Poultry, are
    active. SUP-OLD, Former Oil Trader, is retired.
  - **No cash purchase** has been recorded, in any month.

  Every figure below follows from these and from the purchases the parts script.

---

## Part 1 · Finding cash purchases

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console records what was bought for cash | **Cash purchases**, under Purchasing, found without help. "Where you are working" shows FA-001 — Central Kitchen Factory |
| 1.2 | Open it | "Cash purchases · FA-001", the tabs Cash purchases and Daily sheet, and the month. "No cash purchases in this period." **Record a cash purchase** is offered |

## Part 2 · A supplier that cannot be chosen

| # | Task | Passes when |
|---|---|---|
| 2.1 | Press Record a cash purchase. Under Find a supplier, search "Former" | "No active supplier matches." A retired supplier takes no new purchase |
| 2.2 | Search "Grocer", and choose SUP-LOCAL | "Supplier: SUP-LOCAL — Corner Grocer (synthetic)", with Change supplier |

## Part 3 · A purchase recorded

| # | Task | Passes when |
|---|---|---|
| 3.1 | Under Find an item, search "chicken" and add RM-CHK-BREAST. Pack: Carton = 10 Kilogram; Quantity 2; Paid 380 | One line. Total paid shows **SAR 380.00** |
| 3.2 | Add RM-FRYING-OIL. Pack: Litre; Quantity 5; Paid 42.75 | Two lines. Total paid **SAR 422.75** |
| 3.3 | Add RM-FRYING-OIL again, in Litre, quantity 1, paid 1, and press Record a cash purchase | **Refused before sending**: "Line 3: that pack is already on line 2." Remove line 3 |
| 3.4 | Make line 2's Paid "42,75" and press Record | **Refused before sending**: "Line 2: enter what was paid in riyals, with up to two decimals." Make it 42.75 again |
| 3.5 | Bought: Now. Slip number CG-1182. Press Record a cash purchase | "Saved." The purchase opens |
| 3.6 | Read it | "SUP-LOCAL — Corner Grocer (synthetic) · **Recorded**". Bought today, Business day today, Slip number CG-1182, Total paid **SAR 422.75**, By Test Factory Manager. Lines: chicken **2 Carton**, **20 Kilogram**, SAR 380.00; oil **5 Litre**, **5 Litre**, SAR 42.75. Expiry on label "—" on both |
| 3.7 | Open Current stock | Chicken breast **10 Kilogram** (−10 and 20); frying oil **5 Litre** |

## Part 4 · An item kept by expiry date

| # | Task | Passes when |
|---|---|---|
| 4.1 | Record a cash purchase from SUP-POULTRY: SF-CHK-STRIPS, Tray, 1, paid 60, no expiry. Record | **Refused**: "An item kept by expiry date needs the expiry on its label, and any other item takes none." with "line 1: SF-CHK-STRIPS expires: state the expiry on its label" |
| 4.2 | Expiry on label: **yesterday**. Record | **Refused**: "That expiry is before the day the stock arrived." Nothing is recorded |
| 4.3 | Expiry on label: **the day after tomorrow**. Record | "Saved." The line reads 1 Tray, 40 Piece, SAR 60.00, Expiry on label **the day after tomorrow** |
| 4.4 | Open Current stock | Chicken strips **212 Piece** |

## Part 5 · A purchase reversed

| # | Task | Passes when |
|---|---|---|
| 5.1 | On the strips purchase, open "The stock movement" | "Receipt · *today*". **Nothing offers to reverse it here**: a cash purchase is reversed from its purchase |
| 5.2 | Back on the purchase, press Reverse this purchase | "What came in leaves stock again, in one movement. The purchase stays, marked reversed. To correct it, record it again." A reason is asked |
| 5.3 | Why it was reversed: "Bought twice.", and press Reverse this purchase | "Saved." The purchase reads **Reversed**, with Reversed *today* and the reason, and offers no reversal again. Its figures are unchanged |
| 5.4 | Open Current stock | Chicken strips **172 Piece**, as before the purchase |
| 5.5 | Open Cash purchases | This month: two rows, newest first. SUP-POULTRY, SAR 60.00, **Reversed**; SUP-LOCAL, CG-1182, 2 lines, SAR 422.75, Recorded |

## Part 6 · The daily sheet

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open the Daily sheet tab | "Daily sheet · FA-001", today. Three rows |
| 6.2 | Read chicken breast | Opening **−10 Kilogram**; Moved **Receipt +20 Kilogram**; Closing **10 Kilogram** |
| 6.3 | Read frying oil | Opening **0 Litre**; Moved **Receipt +5 Litre**; Closing **5 Litre** |
| 6.4 | Read chicken strips | Opening **172 Piece**; Moved **Receipt +40 Piece** and **Reversal −40 Piece**; Closing **172 Piece** |
| 6.5 | Compare each Closing with Current stock | The same, for every item |
| 6.6 | Press Previous day | Yesterday: chicken breast −10 and strips 172, opening and closing, nothing moved; no frying oil row |

## Part 7 · Where cash purchases are read

| # | Task | Passes when |
|---|---|---|
| 7.1 | On the second computer, the warehouse manager signs in, working for the whole organisation, and opens Cash purchases | "Cash purchases are recorded and read at a warehouse or a factory. Choose one at the top of the page." No figures |
| 7.2 | They choose FA-001 under "Where you are working", and open Cash purchases | The factory's two purchases. They open the SUP-LOCAL one and read the same figures as Part 3 |
| 7.3 | They choose WH-001, and open Cash purchases | "No cash purchases in this period." **Record a cash purchase** is offered: they buy at the warehouse (question D) |
| 7.4 | They sign out; the first cashier signs in at BR-001 | No Cash purchases in the menu. Typing `#cash_purchases` shows "You are not permitted to do this here." |

## Part 8 · The other language

| # | Task | Passes when |
|---|---|---|
| 8.1 | Open the SUP-LOCAL purchase, and switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «مسجَّل»; «إجمالي المدفوع» «422.75 ر.س»; «رقم الإيصال» «CG-1182». Amounts and quantities in Western digits |
| 8.2 | Open the Daily sheet tab | «الكشف اليومي»; «الافتتاحي»، «الحركة»، «الختامي»; «استلام +20 كيلوغرام» |
| 8.3 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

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
| Does the factory trust stock after a cash purchase? | |
| Arabic wording that read wrong | |
| Observer | |

# UAT — Lots and expiry

**Run by:** the warehouse manager, who receives, writes off and reads stock at the central
warehouse. With them, on a second computer:
- the administrator, who keeps the item list and sets each item's expiry rule (Parts 2 and
  9);
- the factory manager, who records a batch at the factory (Part 7);
- a worker at a branch, for a few minutes (Part 8).

All are staff in those roles, and each signs below.
**Duration:** about an hour.

This pack covers lots and expiry, on the screens built in module 14 steps 3a and 3b
([ADR-0037](../../adr/ADR-0037-lots-and-expiry.md) and its addenda). Nothing has a screen
of its own. Lots appear where stock already is:
- **An item's page** shows its **Expiry rule**: whether it is kept by expiry date, how many
  days before expiry the bell warns, and, for what a recipe makes, how long a batch keeps.
- **A stock card** lists the **Lots** holding the item there, first to expire first, each
  with the day it began, its expiry and what it holds, and the story of each lot.
- **A purchase receipt** asks for the **expiry on the label** of an item kept by expiry
  date.
- **A write-off** (waste, damage or expiry) may name the **lot** it takes from.
- **The bell** tells of a lot close to its expiry, and of one expired.

It holds the owner's decisions of 2026-12-16:
- **L1.** Every warehouse and factory keeps lots, of what is made and of what is bought. A
  purchase receipt line states the expiry printed on the supplier's label.
- **L2.** What is made takes its expiry from a rule per item: a shelf life in days. A
  batch's lot expires its shelf life after the day it was made; nobody types another date.
- **L3.** Stock leaves the lot that expires first, automatically, and each lot taken is
  recorded. An expired lot is never sent to a branch or used in a batch; it is written off,
  from its lot.
- **L4.** The bell tells whoever reads that facility's stock, at a warning period set per
  item and again at expiry. Being told at the next press of the bell is enough (ADR-0037,
  question 4).

The pack evidences two requirements:
- **`INV-004`, batch, production date and expiry date.** Every lot of food and factory
  stock keeps the day it began and its expiry: from the label for what is bought (Part 3),
  from the shelf life for what is made (Part 7).
- **`INV-012`, expiry alerts and first-expiry-first-out picking where configured.** An
  item given an expiry rule (Part 2) is warned of by the bell (Part 5), and a write-off
  that names no lot takes from the lot that expires first (Part 6).

Some of ADR-0037's rules are not shown here, and the database's tests hold them (pgTAP
230 and 240, and the edge function's tests):
- **An expired lot is never sent or used.** A lot expires with the calendar, and the
  session cannot wait for one: an expiry before the day of a receipt is refused (Part 3).
- **A return from a branch goes back to the lots its dispatch took, and a reversal to its
  target's.** Nobody dispatches, returns or reverses in this session.
- **The bell's "expired" notice.** It comes the day after a lot's expiry, once.

It exercises parts of two others without evidencing them, and signing it does not deliver
them:
- **`MFG-007`, expiry dates by approved shelf-life rules.** A batch's lot is dated by its
  rule (Part 7), but nobody approves a rule: whoever keeps the item list sets it alone
  (question A).
- **`MFG-008`, forward and backward traceability to the receiving branches.** A lot's
  history lists every movement into and out of it (Part 6). Nothing in this session is
  sent to a branch, and the batch in Part 7 uses no lot.

This is step 5 of module 14: the module is switched on only after this pack is signed.

> What is being tested: **can the warehouse manager, without help, receive goods with the
> expiry on their label, see which lots hold an item and when each expires, write off from
> the lot they mean, and act on the bell's warning, and do they trust what the lots say?**
> If anyone in the session:
> - sees a receipt of an item kept by expiry date saved without its expiry, or one with an
>   expiry already passed;
> - sees the lots of an item at a facility add up to anything but its stock there, when
>   that stock is above zero;
> - sees a lot's expiry change after it began, or a batch's lot dated other than its day
>   plus the shelf life;
> - sees a write-off take from a lot other than the one named, or, naming none, from a lot
>   other than the first to expire;
> - is told about the same lot at the same stage twice, or sees a lot notice from a
>   facility they do not read;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the
system before it is switched on. Questions A to C are ADR-0037's open questions; D to F
are ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Who sets expiry rules: whoever keeps the item list, or food safety, or the factory manager for what it makes? Should a rule need a second person's approval (MFG-007 says "approved")? | Whoever writes the item list organisation-wide sets a rule alone. In the test data, the administrator (Part 2) | **Decided 2026-12-16: as built.** Whoever keeps the item list sets a rule alone; no second approval |
| B | Stock that appears without a label, from an adjustment in or a count that found more, begins a lot of unknown expiry, which goes out last. Should an adjustment in of an expiring item state an expiry, and should a count count lot by lot? | It begins a lot of unknown expiry | **Decided 2026-12-16: as built.** A lot of unknown expiry, dispatched last |
| C | Should a receipt line keep the supplier's own batch number from the label, for a recall? | Only the expiry is kept (Part 3) | **Decided 2026-12-17: yes, optional.** A receipt line may keep the supplier's batch number, shown on its lot. To be built as its own step; not in this session |
| D | A lot is in date through its expiry day, as a "use by" reads, and expired the day after. Is that right for "best before" too? | One rule for every item | **Decided 2026-12-17: as built.** In date through the expiry day, expired the day after, for every item |
| E | The bell tells everyone who reads the facility's stock and items, the person who received the goods included. Is that the right list? | As built (Part 5) | **Decided 2026-12-17: as built.** Everyone who reads that facility's stock and items |
| F | Where, and for which roles, are lots switched on? | The test data opens stock and items everywhere. A real database shows nothing until module 14 is switched on | **Decided 2026-12-17: everywhere at once.** Every warehouse and factory, for every role that already reads stock, once the pack is signed |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live
    one. Every person, facility, item, lot and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so nothing has been
    received, written off or made yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the warehouse manager (1004), the
    administrator (1000) and the factory manager (1008). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The warehouse manager works for the whole organisation. The factory manager works at
    the central kitchen factory (FA-001) alone.
  - **Do not use anyone's real employee number.**
- **What is switched on.** Stock, items, purchase orders and production are open
  everywhere in the test data. A real database ships them hidden (question F).
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in
    the top bar after sign-in.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 10 switches the participant's console to the other language.
- **The second computer.** It is placed where the observer can see both screens. Its
  people take turns, each signing out before the next signs in.
- **How the screens show things.**
  - **Quantities** are shown as they were recorded, never rounded, in the item's base
    unit on a lot: rice in Kilogram, a bag of rice is 5.
  - **Days** on a lot, its beginning and its expiry, are written year, month, day
    (`2026-09-25`), by Riyadh's calendar. "Today" below means the day of the session, and
    *today+20* the day twenty days after it.
  - **A lot's code** is its item's code, the day it began as year, month, day in six
    digits, and its order that day: the first lot of rice begun on the day of the session
    is `RM-RICE-`*yymmdd*`-1`.
- **The start state the parts rely on**, as the test data builds it:
  - **One expiry rule**, for chicken strips (SF-CHK-STRIPS), made by the factory's
    recipe: warn **1** day before expiry; keeps **3** days after it is made. Set by the
    administrator. **No item that is bought has a rule.**
  - **At the central warehouse (WH-001):** rice (RM-RICE) **100 Kilogram**, in one lot,
    `RM-RICE-260925-1`, begun 2026-09-25, expiry unknown. Cola **1014 Can**, in one lot,
    begun 2026-09-27, expiry unknown. Every item held there has one such
    lot: stock held before lots were kept has an opening lot of unknown expiry.
  - **At the factory (FA-001):** chicken strips **172 Piece**, in one lot,
    `SF-CHK-STRIPS-260929-1`, expiry unknown. Chicken breast **−10 Kilogram**, below zero,
    and frying oil **none**: neither has a lot, since lots hold only stock above zero.
  - **Purchase order** `WH-001-PO-20260930-0002`, approved, nothing received: rice, 20 Bag
    (5 Kilogram); cola, 10 Carton (24 Can).
  - **No lot notice** is in anyone's bell.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · Lots on the stock card

The warehouse manager.

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, choose WH-001 under "Where you are working", open Current stock, and open rice | Rice's stock card, 100 Kilogram on hand. Above the stock card, **Lots**: one row, `RM-RICE-260925-1`, Began `2026-09-25`, Expires **Expiry unknown**, On hand **100** Kilogram. Under it: "The lots holding this item here, first to expire first…" |
| 1.2 | Say what "Expiry unknown" means | The rice was held before lots were kept, and nobody knows its expiry. The participant may need the observer's word: note it |
| 1.3 | Open the item page of rice from Items | Under **Expiry rule**: "Not kept by expiry date." **Nothing offers to set one**: the warehouse manager reads the item list, and does not keep it (question A) |

## Part 2 · An expiry rule set

The administrator, on the second computer.

| # | Task | Passes when |
|---|---|---|
| 2.1 | Sign in, open Items, and open chicken strips (SF-CHK-STRIPS) | Under Expiry rule: "Warn 1 days before expiry. Keeps 3 days after it is made." Buttons **Change expiry rule** and **Clear expiry rule** |
| 2.2 | Press Change expiry rule. Make the shelf life **0**, type a reason, and press Save | **Refused before sending**: "A shelf life is 1 to 3650 days, as a whole number, or left empty." |
| 2.3 | Put the shelf life back to **3**, and press Save | **Refused**: "That is already the expiry rule." Nothing changes. Press Cancel |
| 2.4 | Open rice (RM-RICE) | "Not kept by expiry date." A button **Set expiry rule** |
| 2.5 | Press Set expiry rule | A form: "An item with an expiry rule is kept in lots by expiry date: a purchase states the expiry on its label…". One field, **Warn this many days before expiry**. **No shelf life is asked**: rice is bought, and its expiry is on its label |
| 2.6 | Type **400**, a reason, and press Save | **Refused before sending**: "The warning is 0 to 365 days before expiry, as a whole number." |
| 2.7 | Type **30**, reason "Rice bags carry a best-before date.", and press Save | "Saved." Under Expiry rule: "Warn 30 days before expiry." Change expiry rule and Clear expiry rule are offered |
| 2.8 | Sign out | |

## Part 3 · Goods received with the expiry on their label

The warehouse manager, at WH-001.

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open Purchase orders, and open 30 September's rice and cola order | Approved. Rice, 20 Bag still to come; cola, 10 Carton. **Receive goods** is offered |
| 3.2 | Press Receive goods | Each line has **Arrived now**, **Expiry on label** and **Supplier batch no.**, which may be left empty |
| 3.3 | Type 20 for rice and 10 for cola, leave both expiries empty, and press Receive goods | **Refused**: "An item kept by expiry date needs the expiry on its label, and any other item takes none." Nothing is received |
| 3.4 | Give rice the expiry **yesterday**, and press Receive goods | **Refused**: "That expiry is before the day the stock arrived." |
| 3.5 | Make rice's expiry **today+20**. Give cola one too, any day ahead, and press Receive goods | **Refused**, as in 3.3: cola has no expiry rule, and takes no expiry |
| 3.6 | Clear cola's expiry. Give rice the supplier batch number **RB-2611-A7**, as on its label, and press Receive goods | "Received into stock." Rice 20 received, nothing still to come; cola 10 |
| 3.7 | Open Current stock | Rice **200** Kilogram; cola **1254** Can (1014 and 240) |

## Part 4 · The lots after the receipt

| # | Task | Passes when |
|---|---|---|
| 4.1 | Open rice's stock card | Lots, two rows, **the dated one first**: `RM-RICE-`*yymmdd*`-1`, Began today, Expires *today+20* **Expiring soon**, On hand **100**, and under its code "Supplier batch RB-2611-A7"; `RM-RICE-260925-1`, Expiry unknown, **100**. They add up to the 200 on hand |
| 4.2 | Say why the new lot is "Expiring soon" though it has twenty days left | The rule warns 30 days before expiry (Part 2) |
| 4.3 | Open cola's stock card | Two lots, both **Expiry unknown**: the one begun 2026-09-27, 1014, and a new one begun today, **240**. Cola is not kept by expiry date, and still keeps lots |

## Part 5 · The bell

| # | Task | Passes when |
|---|---|---|
| 5.1 | Open the bell (Notifications) | One new, **unread**: "A lot is close to its expiry at WH-001", with RM-RICE Rice (synthetic): 100 Kilogram · lot `RM-RICE-`*yymmdd*`-1` · expires *today+20* |
| 5.2 | Leave the bell and open it again | **Still one** notice for that lot. The same lot at the same stage is told once |
| 5.3 | Choose "Whole organisation" under "Where you are working", open the bell, and press **Work at WH-001 and open** | The console asks before switching; once agreed, it works at WH-001 and opens rice's stock card, where the lot is listed. The notice reads as read |
| 5.4 | On the second computer, the factory manager signs in at FA-001 and opens the bell | **No rice notice**: they do not read the warehouse's stock |

## Part 6 · Writing off from a lot

The warehouse manager, at WH-001.

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open Current stock, press Record a movement, and choose What happened: **Waste** | The lines have a **Lot** column |
| 6.2 | Find RM-RICE and add it, in Kilogram, 105. Open its Lot | "First to expire", then each lot: `RM-RICE-`*yymmdd*`-1` · *today+20* · 100 Kilogram, and `RM-RICE-260925-1` · Expiry unknown · 100 Kilogram |
| 6.3 | Choose `RM-RICE-260925-1`, type a reason, and press Record a movement | **Refused**: "That lot holds less than this line takes. Write off what it holds, and the rest from another lot." The balance, 200, would cover it: the lot does not |
| 6.4 | Make it **10**, and press Record a movement | "Saved." |
| 6.5 | Record another Waste of rice, **1** Kilogram, leaving the Lot at "First to expire" | "Saved." |
| 6.6 | Start one more movement and choose **Adjustment** | **No Lot column**: only waste, damage and expiry name a lot. Press Back |
| 6.7 | Open rice's stock card | 189 Kilogram on hand. Lots: `RM-RICE-`*yymmdd*`-1` **99**, `RM-RICE-260925-1` **90**. The 1 kilogram came from the dated lot, the first to expire, though the other was older |
| 6.8 | Press History on the dated lot | Two rows: **Receipt**, In 100; **Waste**, Out 1. Each links to its movement |
| 6.9 | Press History on `RM-RICE-260925-1` | One row: **Waste**, Out 10. Its first 100 was there before lots were kept |

## Part 7 · A batch's lot

The factory manager, on the second computer, at FA-001.

| # | Task | Passes when |
|---|---|---|
| 7.1 | Open Production, the Batches tab, and press Record a batch. Choose SF-CHK-STRIPS; 1 Tray (40 Piece); Made at: Now. Press Read what the recipe uses | Chicken breast 4.5 Kilogram and frying oil 0.5 Litre |
| 7.2 | Under Reason for going below zero, type "Opening count was wrong; recount due." Press Record a batch | "Saved." (With no reason it would be saved too, with the warning: ADR-0311) |
| 7.3 | Open Current stock, and chicken strips | 212 Piece on hand. Lots, **the dated one first**: `SF-CHK-STRIPS-`*yymmdd*`-1`, Began today, Expires **today+3**, **In date**, **40**; `SF-CHK-STRIPS-260929-1`, Expiry unknown, 172 |
| 7.4 | Say where the expiry came from | The strips' rule: keeps 3 days after it is made. Nobody typed it. It is "In date", not "Expiring soon": the rule warns 1 day before |
| 7.5 | Press History on the new lot | One row: **Production**, In 40. No "Made from": the chicken and oil were below zero and held no lot |
| 7.6 | Open the bell | No strips notice: three days are left, and the rule warns at one |

## Part 8 · Where lots are read

| # | Task | Passes when |
|---|---|---|
| 8.1 | The factory manager signs out; the first cashier signs in at BR-001, and opens Current stock | Told a branch holds no stock record yet: no lots are shown. The bell holds no lot notice |
| 8.2 | They open Items, and rice | "Warn 30 days before expiry." Nothing offers to change it |

## Part 9 · An expiry rule cleared

The administrator, on the second computer, then the warehouse manager.

| # | Task | Passes when |
|---|---|---|
| 9.1 | The cashier signs out; the administrator signs in and opens rice | "Warn 30 days before expiry." |
| 9.2 | Press Clear expiry rule | "Stock already held keeps its lots and expiry dates. New stock is no longer dated." A reason is asked |
| 9.3 | Reason "Trial over.", and press Clear expiry rule | "Saved." "Not kept by expiry date." Set expiry rule is offered again |
| 9.4 | The warehouse manager opens rice's stock card again | The dated lot **keeps its expiry**, *today+20*, and now reads **In date**: with no rule, there is no warning period |

## Part 10 · The other language

| # | Task | Passes when |
|---|---|---|
| 10.1 | On rice's stock card, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «التشغيلات»; «التشغيلة» «البداية» «الانتهاء» «الرصيد»; «صالحة»; «تاريخ الانتهاء غير معروف». Lot codes, days and quantities stay as they were, left to right |
| 10.2 | Open the bell | «تشغيلة قريبة من تاريخ انتهائها في WH-001», with «التشغيلة» and «تنتهي» before the code and the day |
| 10.3 | Open the item page of chicken strips | «قاعدة الصلاحية»: «التنبيه قبل الانتهاء بـ 1 يوماً. يبقى صالحاً 3 يوماً بعد صنعه.» |
| 10.4 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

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
| Does the warehouse trust which lot a write-off takes? | |
| Arabic wording that read wrong | |
| Observer | |

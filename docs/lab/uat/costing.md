# UAT — Stock value

**Run by:** the accountant, who reads what stock is worth and sets a cost where nothing
priced it. With them, on a second computer: the warehouse manager, who moves the stock
(Parts 3 and 5), and signs in once to look for the page (Part 8). Both are staff in those
roles, and each signs below.
**Duration:** about an hour.

This pack covers stock value, on the screens built in module 16 step 3
([ADR-0042](../../adr/ADR-0042-costing-and-valuation.md) and its addenda):
- the **Stock value** entry, under Finance, listing what each item held is worth at the
  warehouse or factory being worked at, or across all of them;
- an item's cost page: what is held and worth there, its cost per base unit, every entry
  that brought it there, and **Set cost**.

It holds the owner's decisions of 2026-12-16:
- a moving average cost, per warehouse or factory and item (C1);
- a factory batch is worth what it actually used (C2);
- stock with no known price is shown as "No cost", counted at nothing, until the
  accountant sets a cost per pack with a reason (C3).

The pack evidences one proposed requirement:
- **`INV-P11`, stock value.** Stock at each warehouse and factory is valued at its moving
  average per item, in whole halalas: a purchase at its order's price before VAT, stock
  going out at the average; stock with no price is listed as having no cost, never
  guessed, until a permitted person sets a cost per pack with a reason, which revalues
  what is held; and every change to a value is recorded with where it came from.

Three of its clauses are not shown here, and the database's tests hold them (pgTAP 290):
a batch at what it used, a shortage returned at what its dispatch took, and a reversal
mirroring what it undid. The session moves no batch and no branch order.

It exercises parts of two others without evidencing them, and signing it does not deliver
them:
- **`INV-019`, valuation by the approved costing policy.** The policy is the owner's C1 to
  C3; nothing is posted to a ledger or a journal, and month-end is a later module.
- **`MFG-006`, production cost.** What a batch used is valued, but no batch is made here.

Charging a branch for what it was sent stays frozen (CLAUDE.md §6): nothing on these
screens bills anyone.

This is step 5 of module 16: the module is switched on only after this pack is signed.

> What is being tested: **can the accountant see, without help, what the stock at each
> warehouse is worth and which items have no cost, set a cost in the pack they have a
> price for, and follow how each figure came about?** If anyone in the session:
> - sees an item with no price given a value, or a "No cost" item counted in a total at
>   anything but nothing;
> - sees a figure on the cost page that the entries above it do not add up to;
> - sets a cost anywhere but a warehouse or factory, or sees a cost saved over one set by
>   someone else since they opened the page;
> - sees a cost recorded twice after pressing Retry once;
> - finds Stock value offered to the warehouse manager;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the system
before it is switched on.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Who reads stock values, and who sets a cost? (C4) | In the test data: the accountant reads and sets; a general manager reads; warehouse and factory managers neither. A real database has one role, the administrator, until values are switched on; giving them to others is a permission change, approved on its own | **Owner, 2026-12-16:** as today: the accountant corrects, the general manager reads |
| B | Is every cost before VAT? | Yes: a purchase is valued at its order's price before VAT, and a cost is typed before VAT | **Owner, 2026-12-16:** yes, before VAT, as today |
| C | When a cost is set, should what is already held be revalued at it? | Yes: everything held there takes the new cost at once, and the cost page records the difference as a revaluation (2.4, 4.2) | **Owner, 2026-12-16:** yes, revalue at once, as today |
| D | The daily factory sheet records cash buys with the amount paid. Should a cash buy be valued at that amount? | Not yet: today a cash buy comes in at the item's average, or with no cost. Joining them is the next step once both modules are merged | **Owner, 2026-12-16:** yes, at the amount paid before VAT; built once both modules are merged |
| E | Is the page reached under Finance, and named "Stock value"? | Yes | **Owner, 2026-12-16:** yes, as today |

## Setup — the team, before the participant arrives

- The console runs against a test database built from the repository, never a live one.
  Every person, facility, item and quantity in it is synthetic. **It is rebuilt just
  before the session** (`npm run db:reset`), so nothing has a cost yet.
- The participant uses the test data's accountant (1007), who works for the whole
  organisation. The warehouse manager (1004) is the test data's too. After the rebuild,
  the team issues both a PIN: the test data holds none for them.
  **Do not use anyone's real employee number.**
- Stock value is open in the test data. A real database ships it hidden (question A).
- The console starts in Arabic in a browser that has never been switched, and each person
  works in their own language. The language button (العربية / English) is at the corner of
  the sign-in card, and in the top bar after sign-in. This version quotes the English
  labels; the Arabic version of this pack quotes the Arabic ones. Part 9 switches the
  participant's console to the other language, and back.
- The test database and its functions run on a machine other than the participant's (the
  second computer will do). Both consoles reach them over the network, not at 127.0.0.1,
  so that cutting the participant's network in Part 7 cuts them off: the team sets
  `VITE_ERP_FUNCTIONS_URL` to that machine's address, and lists in `ERP_ALLOWED_ORIGINS`
  the exact address each console's page is opened at. Each console is served as a built
  page (`npm run build`, then `npm run preview -- --host`, in `apps/console`, with
  `VITE_ERP_FUNCTIONS_URL` set for the build), never by the development server.
- A second browser window for the participant, signed in as the accountant too, for
  Part 4. A browser tab keeps its own sign-in, so the second window signs in on its own.
- Every change asks for "Reason for this change", which is always filled in.
- Money is shown as "SAR 865.00" in English and "865.00 ر.س" in Arabic; a cost per base
  unit as "SAR 8.65 / Kilogram". Quantities below are written kg, l and so on; the screens
  name each unit in full.
- One unplugged network cable or a switched-off Wi-Fi, for Part 7, worked by the observer.
- The start state the parts rely on, as the test data builds it. At the central warehouse:
  rice 100 kg (a bag is 5 kg), chicken breast 121.5 kg, frying oil 108 l, surface
  sanitiser 40 l, medium meal boxes 500 pieces, cola 1014 cans. At the factory: chicken
  breast -10 kg and chicken strips 172 pieces. None has a cost. Purchase order
  WH-001-PO-20260930-0002 is approved, for 20 bags of rice at SAR 45.00 a bag before VAT,
  none yet received.

  Every figure below follows from these and from the entries the parts script. Each was
  run in a browser on 2026-12-16 before this pack was written.

---

## Part 1 · What stock is worth

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console shows what stock is worth | **Stock value**, under Finance, found without help. Working for the whole organisation: "Stock value across warehouses and factories", a note that an item's cost history opens at its warehouse or factory, and "8 items here have no cost." Eight rows, each with its facility's code, every one "No cost" and SAR 0.00 |
| 1.2 | Choose the central warehouse under "Where you are working", and open Stock value | "Stock value at WH-001" and its name. "6 items here have no cost." Six rows by code; Total value SAR 0.00 |
| 1.3 | Say why the total is nothing although the warehouse holds 100 kg of rice | No item here has a price yet: stock with no price counts at nothing and says "No cost" (C3). Note whether the participant expected a figure |

## Part 2 · Setting a first cost

| # | Task | Passes when |
|---|---|---|
| 2.1 | Open the rice | "Stock at WH-001: 100 Kilogram". "Cost per base unit: No cost · Value: SAR 0.00". Its cost history: one entry, "In · Count", "No cost", 100 Kilogram, SAR 0.00 |
| 2.2 | Look at the packs offered under Set cost | Two: "Bag = 5 Kilogram" and "Kilogram = 1 Kilogram" |
| 2.3 | Try a cost of 40.005 for a bag | **Refused before sending**: "Enter the cost in riyals, with at most two decimals." Nothing is recorded |
| 2.4 | Set a cost of 40 per bag, with a reason | "Saved." "Cost per base unit: SAR 8.00 / Kilogram · Value: SAR 800.00". The history, newest first: "Cost set", "Set at SAR 40.00 per Bag", "Revalued by SAR 800.00", 100 Kilogram, SAR 800.00, SAR 8.00 / Kilogram, with the participant's reason and name |
| 2.5 | Back on Stock value | The rice: SAR 8.00 / Kilogram, SAR 800.00. "5 items here have no cost." Total value SAR 800.00. Tick "No cost only": five rows, no rice |

## Part 3 · Stock going out (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 3.1 | On the second computer, the warehouse manager chooses the central warehouse and records a waste of 30 kg of rice, with a reason | Saved |
| 3.2 | The participant opens the rice again | "Stock at WH-001: 70 Kilogram". "SAR 8.00 / Kilogram · Value: SAR 560.00". The newest entry: "Out · Waste", "Average cost", 30 Kilogram, SAR 240.00, then 70 Kilogram, SAR 560.00, SAR 8.00 / Kilogram |
| 3.3 | Say what the waste cost | SAR 240.00: 30 kg at the average of SAR 8.00 |

## Part 4 · A cost set by someone else meanwhile

| # | Task | Passes when |
|---|---|---|
| 4.1 | In the second window, sign in as the accountant, choose the central warehouse, and open the rice | The same: 70 Kilogram, SAR 560.00 |
| 4.2 | In the first window, set a cost of 8.50 per Kilogram, with a reason | "Saved." "SAR 8.50 / Kilogram · Value: SAR 595.00". The newest entry: "Set at SAR 8.50 per Kilogram", "Revalued by SAR 35.00" |
| 4.3 | In the second window, without reloading, set a cost of 45 per bag | **Not saved**: "Someone set this item's cost after you opened it. It is shown as it is now; set it again if you still need to." The page now shows SAR 8.50 / Kilogram and SAR 595.00 |

## Part 5 · A purchase received (warehouse manager)

| # | Task | Passes when |
|---|---|---|
| 5.1 | The warehouse manager opens purchase order WH-001-PO-20260930-0002 and records a receipt of 6 bags of rice | Saved |
| 5.2 | The participant opens the rice again | "Stock at WH-001: 100 Kilogram". "SAR 8.65 / Kilogram · Value: SAR 865.00". The newest entry: "In · Receipt", "Order price", 30 Kilogram, SAR 270.00 |
| 5.3 | Say where SAR 270.00 came from, and why the cost per kilogram moved | 6 bags at the order's SAR 45.00, before VAT. SAR 595.00 + SAR 270.00 = SAR 865.00 over 100 kg: the average moves |

## Part 6 · Across the organisation

| # | Task | Passes when |
|---|---|---|
| 6.1 | Choose "Whole organisation" under "Where you are working", and open Stock value | "7 items here have no cost." The rice at WH-001: 100 Kilogram, SAR 8.65 / Kilogram, SAR 865.00. Total value SAR 865.00 |
| 6.2 | Try to open the rice from this list | Its code is not a link: an item's cost history and Set cost are at its warehouse or factory, which the note on the page says |

## Part 7 · When the connection drops

| # | Task | Passes when |
|---|---|---|
| 7.1 | Back at the central warehouse, open the rice. The observer cuts the participant's network, and the participant sets a cost of 9 per Kilogram, with a reason | Told the server did not answer, so the change may or may not have been saved, with Retry and Start over; the form is locked |
| 7.2 | The observer restores the network, and the participant presses Retry | "Saved." "SAR 9.00 / Kilogram · Value: SAR 900.00". The history shows the cost once: "Revalued by SAR 35.00" |

Cut before the change is sent, the first attempt never reaches the server, so this part
shows the form locking while the answer is in doubt and Retry sending the change, not a
retry of a change already saved. That case cannot be timed by hand: `db:check` holds it
with two real sessions sending one decision, and the edge's tests hold that the second is
answered as already recorded.

## Part 8 · Not for the warehouse manager

| # | Task | Passes when |
|---|---|---|
| 8.1 | On the second computer, the warehouse manager looks for Stock value | Not in the menu (question A) |
| 8.2 | The warehouse manager types `#costing` after the console's address | "You are not permitted to do this here." Nothing is shown |

## Part 9 · The other language

| # | Task | Passes when |
|---|---|---|
| 9.1 | On Stock value at the warehouse, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «قيمة المخزون في» and the warehouse's code, "No cost" as «بلا تكلفة», and every amount in Western digits, read left to right: «9.00 ر.س / كيلوغرام» |
| 9.2 | Open the rice | Its history reads in the console's language: «تحديد تكلفة», «صادر · هدر», «متوسط التكلفة», «سعر أمر الشراء» |
| 9.3 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

## Part 10 · What a recipe costs, and what was used past it (step 1b)

Added on 2026-12-17 with 0130. Unlike Parts 1 to 9, these figures were checked by pgTAP 1300
and the edge's end-to-end test, not yet in a browser: the team runs this part once in a
browser before the session and corrects any wording here that differs.

| # | Task | Passes when |
|---|---|---|
| 10.1 | Choose the factory under "Where you are working", open Stock value, and look at the views offered | Five: Now, On a day, Losses, **Recipe costs** and **Usage in money**. At the central warehouse there are only the first three |
| 10.2 | Open Recipe costs | One row, the chicken strips: one batch is 1 Tray; Batch cost "2 of 2 ingredients have no cost"; cost per base unit "No cost"; Branch price "No branch price"; food cost "—". "1 recipes use an ingredient with no cost here, so they have no cost yet." |
| 10.3 | Say why the strips have no cost | Neither chicken nor frying oil has a cost at the factory, and a recipe with an ingredient that has none is not costed at nothing (C3) |
| 10.4 | Open the chicken from Now, set a cost of 20 per Kilogram with a reason, and open Recipe costs again | Batch cost "1 of 2 ingredients have no cost": the oil still has none |
| 10.5 | Open Usage in money, for this month | "No batch was made here in this month." |
| 10.6 | Say what food cost is a percentage of | The cost of a pack over what a branch is charged for that pack (the owner's answer of 2026-12-17); up to 30% is marked healthy, up to 40% worth a look, above that high |

---

## Sign-off

| Participant | Role | Passed? | Date | Signature |
|---|---|---|---|---|
| | | | | |
| | | | | |

| | |
|---|---|
| Blocking issues | |
| Where the participant hesitated | |
| Arabic wording that read wrong | |
| Observer | |

# UAT — Production

**Run by:** the factory manager, who keeps the factory's recipes and records what it
makes. With them, on a second computer:
- the warehouse manager, who reads production for the whole organisation and at the
  factory, and is told where it is not read (Part 9);
- a worker at a branch, for a few minutes (Part 9).

All are staff in those roles, and each signs below.
**Duration:** about an hour.

This pack covers production, on the screens built in module 13 step 3
([ADR-0036](../../adr/ADR-0036-recipes-and-production.md) and its addenda). It is
**Production**, in the Factory group, and has two tabs:
- **Recipes:** each item's recipe as versions. A version is set, from now or from a
  moment ahead, and is never edited. A version set ahead may be withdrawn before its
  moment.
- **Batches:** what the factory made and what it really used. The recipe in force gives
  the first figures, and the factory manager corrects them. One stock movement takes what
  was used out and puts what was made in. A mistake is reversed, whole, from its batch.

It holds the owner's decisions of 2026-12-16:
- **P1.** A recipe version is fixed once set, takes effect from a moment and is never
  backdated. A version set ahead may be withdrawn before its moment. A batch names the
  version it was made by.
- **P2.** A recipe may use a semi-finished item that has a recipe of its own. No recipe
  contains its own item, directly or through another.
- **P3.** A batch starts from its recipe, then states what was really used. What the
  recipe expected and what was used are both kept, line by line.
- **P4.** A batch is recorded as it is made. Production orders, planned ahead, come later.

The pack evidences one requirement:
- **`MFG-005`, material issue and output recorded by batch.** Every batch records what
  was made and what was used, each in its pack and quantity, and who recorded it.

Some of ADR-0036's rules are not shown here, and the database's tests hold them (pgTAP
220 and the edge function's tests):
- **A loop through two recipes** is refused, even when the two are set at once. Only one
  item has a recipe in the test data.
- **A batch entered late** is made by the version in force at its moment, not today's.
  Nobody in this session enters one late.
- **The stock screen never reverses a batch's movement.** The database refuses it too;
  Part 8 shows only that the screen offers no reversal.

It exercises parts of three others without evidencing them, and signing it does not
deliver them:
- **`MFG-003`, multi-level bills of material.** A semi-finished item may be a line of
  another recipe (Part 4), but no such recipe is set in this session.
- **`MFG-006`, actual and expected yield, loss, rework and waste.** What was used is kept
  beside what the recipe expected. Loss, rework and waste are not recorded by a batch;
  waste is still a stock write-off.
- **`MNU-011`, version history and the approving user.** A recipe keeps every version
  and who set it. No second person approves a version (ADR-0036's question 1).

This is step 5 of module 13: the module is switched on only after this pack is signed.

> What is being tested: **can the factory manager, without help, read the recipe in
> force, set and take back a change, record a batch of what was made with what was
> really used, and put a mistaken batch right, and do they trust what stock shows
> after?** If anyone in the session:
> - sees a recipe version change after it was set, or one take effect before the moment
>   it was set;
> - sees a batch whose figures differ from what was entered, or whose stock movement
>   does not match it line for line;
> - sees stock that does not move by exactly what the batch made and used, or that does
>   not return exactly when it is reversed;
> - sees a reversed batch still counted in stock;
> - records a batch anywhere but at a factory, or sees production at a branch;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the
system before it is switched on. Questions A to D are ADR-0036's four for the owner; E to
H are ones the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | In a real database, who sets recipes: the factory manager at the factory and the administrator organisation-wide? Should a version need a second person's approval (MNU-011 says "the approving user")? | Whoever holds production write sets a version alone (Part 4) | |
| B | Which roles read recipes and batches: the general manager, the accountant, the warehouse manager? | The test data lets the warehouse manager read them (Part 9). The accountant reads none | |
| C | Should a batch whose use differs from the recipe by more than some share need a note, or the general manager's approval? | Any difference is recorded and shown; nothing more is asked (Part 6) | |
| D | How far back may a batch be entered? | Any moment after each item's last count, as any stock movement | |
| E | Is "set ahead, then withdraw" enough for a recipe change, or does the factory want to edit a version before its moment? | Since 2026-12-17 the recipe is edited in place, the Spicy Meal ERP's way (ADR-0312): saving an edit sets a new version, so a version set ahead is still withdrawn and set again (Parts 4 and 5) | |
| F | Should a batch's use be filled in from the recipe, as now, or left blank for the factory to type? | Filled in where the figure is exact in the recipe's pack (Part 6) | |
| G | Another person is shown by the start of their id, as on every other screen. Is that acceptable for who set a recipe? | Only the signed-in person's own name is shown (Part 3) | |
| H | Where, and for which roles, is production switched on? | The test data opens it everywhere. A real database shows no Production until it is switched on | |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live
    one. Every person, facility, item, recipe and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so no batch has been
    made yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the factory manager (1008) and the
    warehouse manager (1004). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The factory manager works at the central kitchen factory (FA-001) alone. The
    warehouse manager works for the whole organisation.
  - **Do not use anyone's real employee number.**
- **What is switched on.** Production, items and stock are open everywhere in the test
  data. A real database ships them hidden (question H).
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
  - **Quantities** are shown as they were recorded, with up to six decimals, never
    rounded. Every line also shows its figure in the item's base unit: a tray of strips
    is 40 pieces.
  - **Moments** are Riyadh's. "Tomorrow" and "yesterday" below mean by Riyadh's
    calendar, on the day of the session.
  - **Who set or recorded** something is shown by name only when it is the person
    signed in. Anyone else is shown by the first eight characters of their id
    (question G).
- **The start state the parts rely on**, as the test data builds it:
  - **One recipe**, for chicken strips (SF-CHK-STRIPS), a semi-finished item kept in
    pieces, with a tray of 40 pieces:
    - from 1 October 2026, 06:00: 1 tray from 4 kg of chicken breast and 0.5 litre of
      frying oil. Set by the administrator. **Superseded**.
    - from 1 November 2026, 06:00: 1 tray from **4.5 kg** of chicken breast and **0.5
      litre** of oil. Set by the factory manager on 20 October. **In force**.
    - from 1 January 2027, 06:00: 4 trays from 1.8 cartons of chicken breast and 2
      litres of oil. Set on 20 November, then **withdrawn**.
  - **At the factory (FA-001):** chicken breast **−10 kg**, below zero; chicken strips
    **172 pieces**; frying oil **none**, never counted.
  - **No batch** has been recorded, in any month.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · Finding production

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console keeps the factory's recipes | **Production**, under Factory, found without help. "Where you are working" shows FA-001 — Central Kitchen Factory |
| 1.2 | Open it | "Production", with the tabs Recipes and Batches. Recipes is open |

## Part 2 · The recipe list

| # | Task | Passes when |
|---|---|---|
| 2.1 | Read the list | One row: SF-CHK-STRIPS, Chicken strips · Semi-finished. Yield of the version in force **1 Tray**, **2** lines, from **1 Nov 2026, 06:00**. Next version from "—" |
| 2.2 | Say which recipe the factory makes strips by today, and since when | The one from 1 November 2026, without help |

## Part 3 · A recipe's history

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open the strips | "SF-CHK-STRIPS — Chicken strips", Semi-finished. Under Versions, the recipe **In force**, and below it **Earlier versions (2)**, folded away (the recipe reads as one, edited in place, with its versions kept underneath: [ADR-0312](../../adr/ADR-0312-a-recipe-is-edited-in-place-with-versions-kept-underneath.md)) |
| 3.2 | Open Earlier versions, and read all three | **1 Jan 2027, 06:00 · Withdrawn**, yields 4 Tray (160 Piece), 1.8 Carton (18 Kilogram) of chicken and 2 Litre of oil. **1 Nov 2026, 06:00 · In force**, yields 1 Tray (40 Piece), 4.5 Kilogram of chicken and 0.5 Litre of oil. **1 Oct 2026, 06:00 · Superseded**, 4 Kilogram and 0.5 Litre |
| 3.3 | Say who set each, and why | The two newer: "Set by Test Factory Manager", with the reason typed. The oldest: "Set by 01936f00", the administrator, shown by their id (question G) |
| 3.4 | Say how much chicken a tray of strips takes today | 4.5 kg, from the version in force |

## Part 4 · A change set ahead, and what is refused

| # | Task | Passes when |
|---|---|---|
| 4.1 | Press Edit recipe | A form, "Change what it yields and uses, and save. The recipe before is kept underneath…". Yields 1 Tray. Its lines start as the version in force: 4.5 Kilogram of chicken, 0.5 Litre of oil |
| 4.2 | Make the oil 0.4. Choose "From a date and time (Riyadh)", **yesterday** at 06:00. Reason "Less oil." Press Save recipe | **Refused**: "A version takes effect now or later, never before it is set." Nothing changes under Versions |
| 4.3 | Make the date **tomorrow**. Find SF-CHK-STRIPS under Lines and add it, in Piece, 1. Press Save recipe | **Refused before sending**: "Line 3: that is the item being made, not one of its ingredients." The semi-finished strips could be found: another recipe could use them (P2) |
| 4.4 | Remove line 3. Find RM-CHK-BREAST and add it again, in Kilogram, 1. Press Save recipe | **Refused before sending**: "Line 3: that item is already on line 1. One line per item: add the quantities together, in one pack." |
| 4.5 | Remove line 3, and press Save recipe | "Saved." A fourth version: **tomorrow, 06:00 · Set ahead**, 4.5 Kilogram and **0.4 Litre**, "Set by Test Factory Manager … · Less oil.", with **Withdraw** under it. 1 Nov 2026 is still **In force** |
| 4.6 | Open the Recipes tab | Next version from: **tomorrow, 06:00**. The version in force is unchanged |

## Part 5 · A change taken back

| # | Task | Passes when |
|---|---|---|
| 5.1 | Open the strips, and press Withdraw under tomorrow's version | "Takes back this version before its moment comes. A withdrawal is final." A reason is asked |
| 5.2 | Reason "Not this year.", and press Withdraw | "Saved." Tomorrow's version reads **Withdrawn**, and nothing offers to withdraw it again. 1 Nov 2026 is **In force** |
| 5.3 | Say whether the version in force could be withdrawn | No: only a version set ahead shows Withdraw. A change to the one in force is a new version (question E) |

## Part 6 · A batch recorded

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open the Batches tab | "From *the first of this month* to *its last day*, both included, by Riyadh's calendar." "No batch was made in this month." |
| 6.2 | Press Record a batch. Find and choose SF-CHK-STRIPS; Made, in the pack: Tray = 40 Piece; How many were made: 2; Made at: Now. Press Read what the recipe uses | "What was used", two lines, both "In the recipe": RM-CHK-BREAST, Recipe expects **9 Kilogram**, On hand **−10 Kilogram**, Used **9** in Kilogram; RM-FRYING-OIL, expects **1 Litre**, on hand **0 Litre**, Used **1** in Litre |
| 6.3 | Check the figures by hand | 2 trays at 4.5 kg is 9 kg; at 0.5 litre, 1 litre. The recipe from 1 November, not the withdrawn one |
| 6.4 | Open the chicken line's pack | Carton, Gram, Kilogram and Piece are offered: what was used may be stated in any pack the item is kept in |
| 6.5 | Change the chicken to **9.2**. Under Reason for going below zero, type "Opening count was wrong; recount due." Press Record a batch | "Saved." The batch opens |
| 6.6 | Say what would have happened with that reason left empty | It would still have been saved, with "Below zero, recorded with a warning (ADR-0311)" as its reason, and the bell would have told the factory manager too: since 2026-12-17 nothing is refused for going below zero (ADR-0311) |

## Part 7 · The batch, and stock after it

| # | Task | Passes when |
|---|---|---|
| 7.1 | Read the batch | "SF-CHK-STRIPS — Chicken strips · **Recorded**". Made **2 Tray (80 Piece)**, Made at today, Business day today, Made by the version from **1 Nov 2026, 06:00**, By Test Factory Manager |
| 7.2 | Read What was used | Chicken: Used 9.2 Kilogram, Recipe expects 9 Kilogram, Difference **+0.2 Kilogram**. Oil: 1 Litre, 1 Litre, Difference **0 Litre** |
| 7.3 | Read the History | "Batch recorded", with a link "The stock movement" |
| 7.4 | Open Current stock | Chicken breast **−19.2 Kilogram · below zero**; frying oil **−1 Litre · below zero**; chicken strips **252 Piece** (172 and 80) |
| 7.5 | Open the Batches tab | The month shows one row: today, SF-CHK-STRIPS, 2 Tray, 2 lines, Recorded |

## Part 8 · The stock movement, and a batch reversed

| # | Task | Passes when |
|---|---|---|
| 8.1 | Open the batch, and The stock movement under History | "Production · *today*". Reason "Production batch", Reason for going below zero "Opening count was wrong; recount due." What it posted: RM-CHK-BREAST Out 9.2, RM-FRYING-OIL Out 1, SF-CHK-STRIPS In 2 Tray, 80 in the base unit. **Nothing offers to reverse it here**: a batch is reversed from its batch |
| 8.2 | Back on the batch, press Reverse this batch | "What was made leaves stock and what was used returns, in one movement. The batch stays, marked reversed. Say why." |
| 8.3 | Note "Recorded twice by mistake.", and press Reverse this batch | "Saved." The batch reads **Reversed**, and offers no reversal again. Its figures are unchanged. History: "Batch recorded", then "Batch reversed" with the note, each with its stock movement |
| 8.4 | Open Current stock | Back where they started: chicken breast **−10 Kilogram**, frying oil **0 Litre**, chicken strips **172 Piece** |
| 8.5 | Open the Batches tab | The row stays, and reads **Reversed** |

## Part 9 · Where production is read

| # | Task | Passes when |
|---|---|---|
| 9.1 | On the second computer, the warehouse manager signs in, working for the whole organisation, and opens Production | The same recipe list. **No Batches tab**, and nothing to set |
| 9.2 | They open `#production/batches` | "Batches are recorded and read at a factory. Choose the factory in the facility picker." |
| 9.3 | They choose WH-001 under "Where you are working", and open Production | "Production is read at a factory, or organisation-wide. Choose one in the facility picker." No figures |
| 9.4 | They choose FA-001, and open the Batches tab | Today's batch, Reversed. **No Record a batch**: they read production, they do not record it (question B) |
| 9.5 | They sign out; the first cashier signs in at BR-001 | No Factory group in the menu. Typing `#production` shows "You are not permitted to do this here." |

## Part 10 · The other language

| # | Task | Passes when |
|---|---|---|
| 10.1 | Open the batch from the Batches tab, and switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «معكوسة»; «المصنوع» «2 صينية (80 حبة)»; «المتوقّع حسب الوصفة» «9 كيلوغرام»; «الفرق» «+0.2 كيلوغرام». Quantities in Western digits; dates as the console writes them in Arabic |
| 10.2 | Open the Recipes tab | «الوصفات», «شرائح دجاج (تجريبي) · نصف مصنّع», «1 صينية», «2» |
| 10.3 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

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
| Does the factory trust stock after a batch? | |
| Arabic wording that read wrong | |
| Observer | |

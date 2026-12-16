# UAT — Till sales

**Run by:** the accountant, who uploads the tills' sales export and keeps each till
product's mapping to our items. With them, on a second computer, the warehouse manager
for a few minutes (Part 9), who is shown that till sales are not theirs to read.

Both are staff in those roles, and each signs below.
**Duration:** about an hour.

This pack covers till sales, on the screens built in module 18 step 3
([ADR-0039](../../adr/ADR-0039-till-sales.md) and its addenda). The entry is
**Till sales**, in the Sales group, and has three tabs:
- **Sales by branch:** what the tills sold, without VAT, per branch, over a month or
  chosen days. A branch opened shows its products, and what its sales should have used
  beside what it received.
- **Upload a file:** the tills' export, as CSV. The person says which column is which and
  matches every branch the file names, or leaves it out on purpose. Below it, every file
  imported so far.
- **Till products:** every product the tills have sold. Each has a mapping, from a sale
  day, to the items one of it uses.

It holds the owner's decisions of 2026-12-16:
- **S1.** The export is uploaded by hand for now. An automatic pull from Lazywait comes
  later.
- **S2.** Amounts are kept both as the file stated them and without VAT, in halalas.
- **S3.** A day uploaded again replaces the one before, and the one before is kept.
- **S4.** Sales move no stock yet. Deducting a branch's stock is designed for and kept
  off.
- **S5.** A mapping counts from a sale day. A change never rewrites days counted before.
- **S6.** Every branch a file names is matched by the person or left out, and what was
  left out is recorded.
- **S7.** The comparison is in quantities. Money comes later, with module 16.
- **S8.** The accountant uploads and maps. The general manager reads.

The pack evidences one requirement:
- **`POS-P01`, till sales imported and mapped.** A file is imported with every row
  matched or its branch left out and recorded; each import is kept with who made it, when,
  the file and its VAT; a day imported again counts the later file and keeps the earlier;
  and each product is mapped from a sale day, so what a branch's sales should have used is
  read beside what it received.

Some of ADR-0039's rules are not shown here, and the database's tests hold them (pgTAP
260 and the edge function's tests):
- **A file naming two brands' branches** is refused whole. The test data's second brand
  has no branch.
- **A day not yet over at its branch** is refused. Nobody uploads today's sales here.
- **Two files uploaded at the same moment** never make a product twice, and the later
  stands for their day.

This is step 5 of module 18: till sales are switched on only after this pack is signed.

> What is being tested: **can the accountant, without help, upload the tills' file,
> match its branches, put a mistake in it right, send a day again, map a product, and
> read what each branch sold and should have used, and do they trust the figures?** If
> anyone in the session:
> - sees a row imported for a branch nobody matched, or a branch left out that the
>   import does not list;
> - sees an amount differ from the file's, less its VAT, by even a halala;
> - sees a day counted twice after it was sent again, or an earlier file lost;
> - sees a change to a mapping alter a day before the change's first sale day;
> - reads till sales while working at a branch, or as someone who does not hold them;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The screens behave as below today. Each answer either confirms that or changes the
system before it is switched on.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Can the team have one real Lazywait export, with names and amounts replaced, to check the column words and the date format? | The columns are guessed from the header's words and chosen by the person (Part 4) || Awaited (owner asked 2026-12-16) |
| B | Do Lazywait's amounts always include 15% VAT? | "The amounts include VAT" is ticked, at 15%, and may be changed for each file (Part 4) || Yes, always 15% included (owner, 2026-12-16). As built |
| C | Should the sales by branch be downloadable as a CSV file, as the branch order reports are? | Each table has a Download CSV button (2.6) || Yes (owner, 2026-12-16). Built: each table downloads as CSV (2.6) |
| D | Besides the accountant and the general manager, who reads till sales? | Only those two roles hold it. The warehouse manager does not (Part 9) || Only those two (owner, 2026-12-16). As built |
| E | Is a mapping's history enough, or should a second person approve a mapping? | The accountant sets one alone (Part 6) || History is enough, no second approver (owner, 2026-12-16). As built |
| F | Where, and for which roles, are till sales switched on? | The test data opens them as a pilot for the whole organisation. A real database shows no Sales group until they are switched on || A pilot for the whole organisation (owner, 2026-12-16) |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live
    one. Every person, branch, product and amount in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`).
- **The people.**
  - After the rebuild, the team issues a PIN to the accountant (1007) and the warehouse
    manager (1004). The test data holds none for them.
  - Both work for the whole organisation.
  - **Do not use anyone's real employee number.**
- **Two files**, saved on the participant's computer as UTF-8 CSV. Each has these five
  lines; they differ only in the third line's last figure.
  - `till-test-1.csv`, with **57.505** on the third line:

    ```
    Date,Branch,SKU,Product,Qty,Total
    01/12/2026,Test Branch Two,SW-01,Spicy wrap,12,276.00
    01/12/2026,Test Branch Two,FRIES,Fries,8,46.00
    01/12/2026,Test Branch Two,SHAKE,Milkshake,5,57.505
    01/12/2026,Old Mall,SW-01,Spicy wrap,4,92.00
    ```

  - `till-test-2.csv`, the same with **57.50** on the third line.
- **Languages.**
  - The console starts in Arabic in a browser that has never been switched, and each
    person works in their own language.
  - The language button (العربية / English) is at the corner of the sign-in card, and in
    the top bar after sign-in.
  - This version quotes the English labels; the Arabic version of this pack quotes the
    Arabic ones. Part 10 switches the participant's console to the other language.
- **How the screens show things.**
  - **Amounts** are riyals without VAT, to the halala, never rounded further.
  - **Quantities** are shown as recorded. What sales should have used is in each item's
    base unit.
  - **Days** are calendar days, as the tills wrote them.
- **The start state the parts rely on**, as the test data builds it. Two files, both
  uploaded by the accountant, every amount with 15% VAT:
  - **`sales-2026-11-30.csv`, 2 December 2026:** BR-001 and BR-002 on 30 November, and
    BR-001 on 1 December. "Old Mall" was **left out**, with its 3 rows.
  - **`sales-br001-2026-12-01.csv`, 3 December 2026:** BR-001 on 1 December again, with a
    wrap more and a refunded portion of fries. It **replaced** the first file's 1
    December at BR-001.
  - **Three products:**
    - SW-01, the spicy wrap: 3 chicken strips and a meal box from 1 November, then **4
      strips** and a meal box from 1 December.
    - COLA: a can from 1 November, **cleared** from 1 December (sold from a fountain since).
    - FRIES: **never mapped**.

  Every figure below follows from these and from the changes the parts script.

---

## Part 1 · Finding till sales

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, and find where the console keeps the tills' sales | **Till sales**, under Sales, found without help. "Where you are working" shows Whole organisation |
| 1.2 | Open it | "Till sales", with the tabs Sales by branch, Upload a file and Till products. Sales by branch is open, on this month |

## Part 2 · What each branch sold

| # | Task | Passes when |
|---|---|---|
| 2.1 | Show November 2026 | "From 2026-11-01 to 2026-11-30". BR-001 — Test Branch One: 1 day, **SAR 1,075.00**, of products not mapped **SAR 125.00**. BR-002 — Test Branch Two: 1 day, **SAR 450.00**, **SAR 50.00**. Total **SAR 1,525.00** and **SAR 175.00** |
| 2.2 | Say why some of it is "not mapped" | The notice: "SAR 175.00 of these sales were of products with no mapping on the day sold…". The fries were never mapped |
| 2.3 | Show December 2026 | Only BR-001: 1 day, **SAR 815.00**, of products not mapped **SAR 95.00**. The figure is the second file's, not the first's |
| 2.4 | Open BR-001 | By product: COLA 20, SAR 100.00, not mapped 20; FRIES **−1**, **SAR −5.00** (the refund), not mapped −1; SW-01 36, SAR 720.00, not mapped "—" |
| 2.5 | Read "What its sales should have used" | PK-MEAL-BOX-M 36 Piece; SF-CHK-STRIPS **144 Piece** (36 wraps at 4 strips, December's mapping). Received 0 of each, so Received less used −36 and −144, in red |
| 2.6 | Press **Download CSV** above BR-001's products, and open the file in Excel | `till-sales-products_BR-001_2026-12-01_2026-12-31.csv`: the same rows and amounts as the screen, Arabic names readable, and a Total row of **SAR 815.00** |

## Part 3 · The files imported so far

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open the Upload a file tab, and read Imports | Two files, newest first |
| 3.2 | Read the newer | sales-br001-2026-12-01.csv, with its note "Synthetic: the first file missed a late wrap and a refund." Days 2026-12-01, "Days still standing: 1 of 1". 3 rows, SAR 815.00, "15% taken off", nothing left out, 3 Dec 2026, Test Accountant |
| 3.3 | Read the older | sales-2026-11-30.csv, 2026-11-30 – 2026-12-01, "Days still standing: **2 of 3**". 8 rows, SAR 2,325.00, Left out **Old Mall (3)** |
| 3.4 | Say why only 2 of its 3 days still stand | 1 December at BR-001 was sent again in the newer file, which replaced it. The older file is still listed (S3) |

## Part 4 · A file uploaded, and what is refused

| # | Task | Passes when |
|---|---|---|
| 4.1 | Choose `till-test-1.csv` | "File: till-test-1.csv", "Rows ready to upload: 4." Columns: Sale day **Date**, Branch **Branch**, Product code **SKU**, Product name **Product**, Quantity sold **Qty**, Amount **Total** |
| 4.2 | Read how days are written, and the VAT | "Day first (31/12/2026)", "The first row says 01/12/2026." "The amounts include VAT" ticked, VAT rate 15 |
| 4.3 | Read Branches in the file | Test Branch Two, 3 rows, already **BR-002 — Test Branch Two**. Old Mall, 1 row, **Choose…** |
| 4.4 | Press Upload | **Refused before sending**: "Match "Old Mall" to a branch, or leave it out." |
| 4.5 | Choose **Leave out** for Old Mall, and press Upload | **Refused before sending**: "Line 4: "57.505" is not an amount in riyals with at most two decimals." Nothing is added under Imports |
| 4.6 | Choose `till-test-2.csv`. Leave out Old Mall again, and press Upload | "Imported, 2026-12-01 to 2026-12-01. Rows: 3. Product lines: 3. Branch days: 1, of which replaced an earlier import: 0. New products: 1. Rows left out: 1." |
| 4.7 | Read Imports | A third file at the top: till-test-2.csv, 2026-12-01, "Days still standing: 1 of 1", 3 rows, **SAR 330.00**, 15% taken off, Left out **Old Mall (1)**, today, Test Accountant |
| 4.8 | Check the amount by hand | 276.00 + 46.00 + 57.50 is 379.50 with VAT; less 15% VAT, 240.00 + 40.00 + 50.00 is **330.00** |

## Part 5 · A day sent again

| # | Task | Passes when |
|---|---|---|
| 5.1 | Choose `till-test-2.csv` again, leave out Old Mall, Note "Sent again to check.", and press Upload | "… Branch days: 1, of which replaced an earlier import: **1**. New products: **0**. Rows left out: 1." |
| 5.2 | Read Imports | Two till-test-2.csv rows. The newer, with the note: "Days still standing: 1 of 1". The older: "Days still standing: **0 of 1**". Both are kept |
| 5.3 | Open Sales by branch, on December 2026 | BR-001 SAR 815.00 and SAR 95.00; BR-002 **SAR 330.00**, not mapped **SAR 90.00**; total **SAR 1,145.00** and **SAR 185.00**. BR-002's day is counted once, not twice |
| 5.4 | Open BR-002 | FRIES 8, SAR 40.00, not mapped 8; SHAKE 5, SAR 50.00, not mapped 5; SW-01 12, SAR 240.00, "—". Should have used: PK-MEAL-BOX-M 12 Piece, SF-CHK-STRIPS 48 Piece |

## Part 6 · A product mapped

| # | Task | Passes when |
|---|---|---|
| 6.1 | Open the Till products tab | "Only products with no mapping today" is ticked. COLA, FRIES and **SHAKE** (Milkshake, new from Part 4), each "Not mapped" |
| 6.2 | Untick it | SW-01 appears too: "From 2026-12-01 · lines: 2" |
| 6.3 | Open SW-01 | Two mappings, newest first: "From 2026-12-01 · Set · In force today", 4 Piece of SF-CHK-STRIPS and 1 Piece of PK-MEAL-BOX-M; "From 2026-11-01 · Set", 3 Piece and 1 Piece. Each "Set by Test Accountant" with its reason |
| 6.4 | Say why November's figures still use 3 strips | A mapping counts from its first sale day. December's change did not rewrite November (S5) |
| 6.5 | Press Back, and open FRIES | "This product has never been mapped." Map this product |
| 6.6 | Press Map this product. First sale day **1 December 2026**. Find "FRYER" | "No items match.": a fryer basket is equipment, never used by a sale |
| 6.7 | Find RM-FRYING, Add it, choose the pack Litre = 1 Litre, For one sold **0**, Reason "Oil a portion.", and press Save mapping | **Refused before sending**: "Line 1: enter a quantity more than nothing…" |
| 6.8 | Make it **0.05**, and press Save mapping | "Saved." "From 2026-12-01 · Set · In force today", RM-FRYING-OIL 0.05 Litre. Change the mapping and Clear the mapping are offered |

## Part 7 · The figures after the mapping

| # | Task | Passes when |
|---|---|---|
| 7.1 | Open Sales by branch, on December 2026 | BR-001 not mapped **SAR 100.00** (was 95.00: the refunded fries are now mapped); BR-002 not mapped **SAR 50.00** (the milkshakes); total not mapped **SAR 150.00**. Sales unchanged |
| 7.2 | Open BR-002 | FRIES, not mapped "—". Should have used adds **RM-FRYING-OIL 0.4 Litre** (8 portions at 0.05) |
| 7.3 | Show November 2026 | Unchanged from Part 2: the mapping counts from 1 December |

## Part 8 · A mapping cleared

| # | Task | Passes when |
|---|---|---|
| 8.1 | Open FRIES from Till products, and press Clear the mapping | "From the day chosen, this product's sales count as not mapped. Days before keep their mapping." |
| 8.2 | First sale day **1 January 2027**, Reason "Fries from the new fryer.", and press Clear the mapping | "Saved." "From 2027-01-01 · Cleared" at the top. If the session is before that day, 1 December's mapping still reads In force today |
| 8.3 | Press Clear the mapping again, the same day, a reason, and press Clear the mapping | **Refused**: "This product has no mapping in force on that day to clear." Press Cancel |

## Part 9 · Where till sales are read

| # | Task | Passes when |
|---|---|---|
| 9.1 | Choose BR-001 under "Where you are working", and open Till sales | "Till sales are the organisation's. Choose "Whole organisation" in the facility picker." No figures |
| 9.2 | Choose Whole organisation again | The figures are back |
| 9.3 | On the second computer, the warehouse manager signs in | No Sales group in the menu |
| 9.4 | They open `#till_sales` | "You are not permitted to do this here." (question D) |

## Part 10 · The other language

| # | Task | Passes when |
|---|---|---|
| 10.1 | On Sales by branch, December 2026, with BR-002 open, switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «مبيعات نقاط البيع»; «المبيعات دون الضريبة»; «330.00 ر.س»; «ما كان يجب أن تستهلكه مبيعاته»; «0.4 لتر». Amounts in Western digits |
| 10.2 | Switch back | Every label is back in the participant's own language, and nothing on the page has changed |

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
| Does the accountant trust the figures after a day is sent again? | |
| Arabic wording that read wrong | |
| Observer | |

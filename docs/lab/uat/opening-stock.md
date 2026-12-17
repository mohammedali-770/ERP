# UAT — Opening stock

**Run by:** the warehouse manager, who will load the warehouse's opening stock on the first
day. With them, on a second computer:
- the factory manager, who loads the factory's (Part 7);
- a worker at a branch, for a few minutes (Part 8).

All are staff in those roles, and each signs below.
**Duration:** about 45 minutes.

This pack covers the opening stock import, on the page built in module 17 step 3
([ADR-0038](../../adr/ADR-0038-opening-stock-import.md) and its addenda). It is **Import
opening stock**, a button on **Current stock** beside **Record a count**, offered only at a
warehouse or factory. It takes a CSV file of what was found, one line per item and pack, and
saves it as **one count** of the items it lists:
- **All or nothing.** Every failing line is named at once, by its line in the file, and
  nothing is saved unless every line passes.
- **An item not in the file is left as it is.** A second file is a recount of the items it
  lists, so a corrected file can be sent again.
- **The file is named by its SHA-256**, a fingerprint of its bytes. The page shows it, and
  the record keeps it with the file's name, its rows and who imported it. A kept copy of
  the file can be checked against the record; the file itself is kept by whoever imported it.

It holds the owner's decision of 2026-12-16:
- **O1.** An item that expires (one with a lot rule) is **refused by name** in opening stock
  for now. Its opening waits until a file can state an expiry per lot, built with module 14.
  **Superseded 2026-12-17 by answer C, built (0173):** such an item states the expiry on its
  label in an `expiry_date` column, one line per lot, and is loaded only where none of it is
  held yet. Part 10 tests it.

The pack evidences one requirement:
- **`INV-P10`, opening stock loaded from a file as one count.** A permitted person at a
  warehouse or factory loads what was found from a file by item code and pack; every failing
  line is named and nothing is saved unless all pass; the file is named by its SHA-256 and
  recorded with who loaded it.

Some of ADR-0038's rules are not shown here, and the database's tests hold them (pgTAP 250,
db:check and the edge function's tests):
- **A file of more than 500 rows** is refused before sending, and told to be split. Nobody
  in this session has one.
- **A retry that overlaps its original** is answered as a retry, never saved twice. Part 6
  shows the person's side of it only.
- **The record of imports cannot be changed or deleted**, by anyone.

This is step 4 of module 17: the import is switched on only after this pack is signed.

> What is being tested: **can the warehouse manager, without help, turn a count sheet into a
> file, load it, read what is wrong with a file and put it right, and do they trust the
> balances it leaves?** If anyone in the session:
> - sees anything saved from a file that had a failing line;
> - sees a balance that is not exactly what the file said was found, in the item's base unit;
> - sees a balance change for an item the file did not list;
> - sees an item that expires accepted without its expiry, or its lots mixed into stock already held;
> - sees one file saved twice after a lost connection;
> - loads stock anywhere but at a warehouse or factory;
>
> the pack fails outright.

---

## Before the session — answered by the owner

The page behaves as below today. Each answer either confirms that or changes the system
before it is switched on. The owner answered all seven on 2026-12-16. Questions A to D are ADR-0038's four for the owner; E to G are ones
the session's staff will meet.

| # | Question | Today | Answer |
|---|---|---|---|
| A | Should an opening need stock's approve right rather than write? It sets a whole store's book at once | Whoever may record a count may import (Parts 3 and 7) | Keep it: whoever may record a count imports |
| B | Should an import be refused where stock has already been recorded, so that "opening" means only the first? | A second file is a recount of the items it lists (Part 5) | Keep it: a second file is a recount |
| C | Opening stock of expiring items (O1): when, and how should the file state each lot's expiry? | Refused by name (Part 2); built with module 14 | Next, with the lots work: an optional expiry column, one line per lot, agreed with module 14 |
| D | Should opening transfer prices and supplier packs also be loaded from a file? | Both are set one at a time today | Not now: both stay one at a time |
| E | The lines that failed are listed in the database's words, which are English. Should they be translated? | Now in the participant's language (Parts 2 and 9) | Yes, translate them: built |
| F | Where is each file kept once it is loaded, and by whom? The record keeps its fingerprint, not the file | Kept by whoever imported it | In one agreed shared company folder, saved there after each load (Part 4) |
| G | Which roles import in a real database: the warehouse manager at the warehouse and the factory manager at the factory? | The test data lets both, and the administrator | The warehouse manager at the warehouse, the factory manager at the factory, and the administrator |

## Setup — the team, before the participant arrives

- **The test database.**
  - The console runs against a test database built from the repository, never a live one.
    Every person, facility, item and quantity in it is synthetic.
  - **It is rebuilt just before the session** (`npm run db:reset`), so no file has been
    imported yet.
- **The people.**
  - After the rebuild, the team issues a PIN to the warehouse manager (1004) and the
    factory manager (1008). The test data holds none for them.
  - The first cashier (1001), a worker at the first test branch (BR-001), signs in with
    PIN 100001.
  - The warehouse manager works for the whole organisation, and chooses the central
    warehouse (WH-001). The factory manager works at the central kitchen factory (FA-001)
    alone. **Do not use anyone's real employee number.**
- **A printed count sheet** for Part 1, with three lines the team made up: basmati rice
  (RM-RICE) 18 bags and 2.5 kg loose; surface sanitiser (CL-SANITISER) 7 bottles and 1.5 l loose;
  disposable gloves (OP-GLOVES) 4 cartons and 5 boxes.
- **Files on the participant's computer**, in a folder they are shown, typed by the team
  exactly as below (a header line, then one line per item and pack):
  - `opening-wrong.csv`, for Part 2:

    ```
    item_code,unit_key,quantity
    RM-RICE,bag,18
    RM-RICE,kg,2.5
    RM-FRYING-OIL-OLD,l,10
    SF-CHK-STRIPS,tray,3
    B2-PKG-MEAL-BOX-M,piece,100
    CL-SANITISER,crate,4
    OP-GLOVES,carton,"4,5"
    RM-CHK-BREAST,kg,120
    RM-CHK-BREAST,kg,1
    ```
  - `opening-expiry.csv`, for Part 2: the header `item_code,unit_key,quantity,expiry` and
    one line, `RM-RICE,kg,4,2027-06-30`.
  - `opening-rice.csv`, for Part 5: the header and one line, `RM-RICE,kg,95`.
  - `opening-factory.csv`, on the second computer, for Part 7: the header,
    `RM-CHK-BREAST,carton,2` and `RM-FRYING-OIL,bucket,1`.
  - For Part 10, written on the morning of the session, with D the session's date: day D+10,
    D+20 and D−1 written as YYYY-MM-DD.
    `opening-strips.csv`, the header `item_code,unit_key,quantity,expiry_date` and
    `SF-CHK-STRIPS,tray,2,`D+10, `SF-CHK-STRIPS,tray,1,`D+20, `SF-CHK-STRIPS,piece,5,`D+10;
    `opening-strips-wrong.csv`, the same header and `SF-CHK-STRIPS,tray,1,` (no expiry),
    `RM-RICE,kg,4,`D+10, `SF-CHK-STRIPS,tray,1,`D−1. A copy of `opening-strips.csv` is on
    the second computer too.
- **A spreadsheet program** (Excel, as the warehouse uses) on the participant's computer,
  for Part 1.
- **One unplugged network cable or a switched-off Wi-Fi**, for Part 6.
- **The session starts after 09:00**, so the 07:00 stated in Part 3 is earlier the same day.
- **Languages.** The console starts in Arabic in a browser that has never been switched, and
  each person works in their own language. This version quotes the English labels; the
  Arabic version of this pack quotes the Arabic ones. Part 9 switches the participant's
  console to the other language.
- **The start state the parts rely on**, as the test data builds it. At the central
  warehouse (WH-001): chicken breast **121.5 kg**, basmati rice **100 kg**, cola **1,014
  cans**, frying oil **108 l**, medium meal boxes **500 pieces**, surface sanitiser **40 l**,
  disposable gloves **none**, never counted. At the factory (FA-001): chicken breast
  **−10 kg**, below zero; chicken strips **172 pieces**; frying oil **none**. Chicken strips
  are the one item that expires. Every figure below follows from these and from the files.

---

## Part 1 · Making the file

| # | Task | Passes when |
|---|---|---|
| 1.1 | Sign in, open Current stock, choose the central warehouse, and find where opening stock is loaded | Import opening stock is found beside Record a count without help |
| 1.2 | Read the page, and say what the file must hold | The participant names the three columns, `item_code`, `unit_key` and `quantity`, and that one bad line saves nothing |
| 1.3 | In the spreadsheet program, type the printed count sheet as a file of that shape: a header line, then one line per item and pack | Six lines under the header. Rice in bags and rice in kilograms are two lines |
| 1.4 | Save it as "CSV UTF-8" in the folder, as `opening-sheet.csv`, and close the spreadsheet | Saved. Note any hesitation over the file type: a plain "CSV" of English text also works, but one holding Arabic is refused as not UTF-8 |

## Part 2 · A file that fails

| # | Task | Passes when |
|---|---|---|
| 2.1 | Choose `opening-expiry.csv` | **Refused before anything is sent**: the header has a column this upload does not know, "expiry" (its name is `expiry_date`; Part 10) |
| 2.2 | Choose `opening-wrong.csv` | The page shows its name, 9 rows ready to upload, and its SHA-256 |
| 2.3 | Press Upload, leaving When it was counted as now | **Refused, and nothing is saved.** Six lines are named, each by its line in the file, the header being line 1: line 4, RM-FRYING-OIL-OLD is retired; line 5, SF-CHK-STRIPS expires: write the expiry on its label; line 6, no item B2-PKG-MEAL-BOX-M in WH-001's brand; line 7, CL-SANITISER has no pack crate in use, and the packs in use, ml (0.001 l), l and bottle (5 l); line 8, the quantity must be written with a point; line 10, RM-CHK-BREAST in kg is already on line 9: add the quantities together |
| 2.4 | Say, for each named line, what is wrong and what they would do | The participant explains each in their own words. Note any line they cannot explain |
| 2.5 | Go back to Current stock and read the rice and the chicken breast | Still 100 kg and 121.5 kg: lines 2, 3 and 9 passed, and nothing was saved |

## Part 3 · A file that loads

| # | Task | Passes when |
|---|---|---|
| 3.1 | Open Import opening stock again, choose `opening-sheet.csv` from Part 1, and state When it was counted as 07:00 today | The file's name, 6 rows and its SHA-256 are shown |
| 3.2 | Write the reason "Opening stock, first day", and press Upload | Saved as a count, dated 07:00 today, and the count's own page opens |
| 3.3 | Read the count's page | Six lines, each with what was found in its pack and what the count changed |
| 3.4 | Go back to Current stock and read the balances | Rice **92.5 kg** (18 bags of 5 kg and 2.5 kg); sanitiser **36.5 l** (7 bottles of 5 l and 1.5 l); gloves **45 boxes** (4 cartons of 10 and 5) |
| 3.5 | Read the items the file did not list | Chicken breast 121.5 kg, cola 1,014 cans, frying oil 108 l, meal boxes 500: **unchanged** |
| 3.6 | Open the rice's stock card | The import is there as a count at 07:00, with its reason |

## Part 4 · What was loaded, and from which file

| # | Task | Passes when |
|---|---|---|
| 4.1 | Open Import opening stock, and read Imports made here | One import: when it was counted, the file's name, 6 rows, and the start of its SHA-256; pointing at it shows the whole |
| 4.2 | The team computes the SHA-256 of the participant's `opening-sheet.csv` on its own (`certutil -hashfile opening-sheet.csv SHA256` on Windows, `shasum -a 256 opening-sheet.csv` on a Mac) and reads it out | It matches the whole one on the page, character for character |
| 4.3 | The participant opens `opening-sheet.csv`, changes one quantity, saves it, and the team computes it again | It no longer matches. The participant can say what that shows |
| 4.4 | Follow the import to its count | It opens the count from Part 3 |
| 4.5 | Save `opening-sheet.csv` to the company's shared folder for opening files (question F) | The participant knows the folder, and the file there still matches the SHA-256 on the page |

## Part 5 · Loading again

| # | Task | Passes when |
|---|---|---|
| 5.1 | Choose `opening-rice.csv`, state it as counted now, and press Upload | Saved as a count |
| 5.2 | Read the balances | Rice **95 kg**; sanitiser 36.5 l and gloves 45 boxes, **unchanged**: a file counts only the items it lists |
| 5.3 | Read Imports made here | Two imports, the newest first. Note whether the participant expected a second file to be refused (question B) |

## Part 6 · When the connection drops

| # | Task | Passes when |
|---|---|---|
| 6.1 | Choose `opening-rice.csv` again, cut the network, then press Upload | Told it may or may not have been saved; the form locks, and another file cannot be chosen |
| 6.2 | Restore the network and press Retry | Saved once, or told it was already saved; the count opens |
| 6.3 | Read Imports made here | **Three** imports, never four |

## Part 7 · At the factory (factory manager, second computer)

| # | Task | Passes when |
|---|---|---|
| 7.1 | The factory manager signs in, opens Current stock and Import opening stock | They work at the factory alone; the page names FA-001 |
| 7.2 | Load `opening-factory.csv`, counted now | Saved. Chicken breast **20 kg**, from −10 kg below zero; frying oil **18 l**, where there was none |
| 7.3 | Look for the central warehouse under "Where you are working" | **Not offered**: the factory manager works at the factory alone, and reads no other facility's imports |

## Part 8 · Where opening stock is not

| # | Task | Passes when |
|---|---|---|
| 8.1 | The warehouse manager chooses a branch under "Where you are working" and opens Current stock | Told a branch holds no stock record yet; Import opening stock is not offered |
| 8.2 | The branch worker signs in at their branch and opens Current stock | The same; nothing can be loaded |

## Part 9 · The other language

| # | Task | Passes when |
|---|---|---|
| 9.1 | Open Import opening stock and switch the console to the other language | Every label changes, and the page mirrors. In Arabic: «استيراد رصيد افتتاحي», «عمليات الاستيراد هنا», «الملف», «الصفوف». File names, codes and the SHA-256 read left to right |
| 9.2 | Choose `opening-wrong.csv` and press Upload | The refusal and the six lines it names are in Arabic, the codes and packs left to right (question E). Note whether the participant can still act on them |
| 9.3 | Switch back | Every label is back in the participant's own language, and nothing saved has changed |

## Part 10 · Items that expire (answer C)

| # | Task | Passes when |
|---|---|---|
| 10.1 | At the central warehouse, choose `opening-strips-wrong.csv` and press Upload | **Refused, and nothing is saved.** Three lines are named: line 2, SF-CHK-STRIPS expires: write the expiry on its label; line 3, RM-RICE has no expiry rule, so leave its expiry blank; line 4, SF-CHK-STRIPS expired on D−1: expired stock is thrown away, not loaded |
| 10.2 | Choose `opening-strips.csv`, counted now, and press Upload | Saved as a count. Chicken strips at the central warehouse: **125 pieces** (3 trays of 40, and 5) |
| 10.3 | Open the strips' stock card and read their lots | **Two lots**: 85 pieces expiring D+10 (two trays and the five pieces of one day share a lot) and 40 expiring D+20. **No lot of unknown expiry** |
| 10.4 | The factory manager, at the factory, loads `opening-strips.csv` | **Refused, and nothing is saved**: each line names SF-CHK-STRIPS as already held at FA-001, to be counted on the count form instead. The factory's 172 pieces are unchanged |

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
| Could the participant make the file from a count sheet unaided? | |
| Does the warehouse trust the balances an import leaves? | |
| Arabic wording that read wrong | |
| Observer | |

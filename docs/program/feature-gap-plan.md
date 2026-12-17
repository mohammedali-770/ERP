# The old system's remaining features — the gap plan

- **Decided by:** the owner, 2026-12-16 (six answers, below)
- **Extends:** [`consolidation-plan.md`](./consolidation-plan.md), whose Phase 4 modules 1 to 22
  carry the warehouse system's *design*. This plan covers what its feature list,
  `FEATURES.md` of the SpicyMeal warehouse and factory system, does that those 22 modules
  do not
- **Status:** approved as a plan 2026-12-16. Nothing here is built by this document; each
  wave lands by pull request, one module at a time, under "Each module, every time"

The feature list was compared line by line with `main` and the open pull requests on
2026-12-16: of 100 feature lines, the ERP **has 21, partly has 21, lacks 56**, and differs
by design on 2. The 79 lines that are not "has" are numbered in the
[appendix](#appendix--the-gaps), and the waves below cite them by number.

They are built in **eleven waves** on three tracks — operations, finance and people. The
waves are numbered apart from the consolidation plan's Phases 1 to 5 so the two never
collide: every wave sits inside that plan's Phase 4, before its Phase 5 (decommission).

## Decisions this plan rests on

The owner made these six choices on 2026-12-16. Each changes what is built or when.

| # | Question | Decision | What it changes |
| --- | --- | --- | --- |
| 1 | Finance and payments, frozen today | Lift the freeze and plan them early | Finance runs beside operations from Wave 5. Before any finance code, CLAUDE.md §6 is amended by a pull request on the owner's instruction. No payment provider is touched: the system records and approves payments, it never sends money |
| 2 | A branch's business day (Q-06) | The day ends at the branch's closing time | Each branch gets a closing time. A count or sale after midnight belongs to the day that has not closed yet. Branch stock is unblocked |
| 3 | Build order | Quick wins first, then by dependency | Wave 1 is small console work; larger modules follow in the order they depend on each other |
| 4 | Payroll, attendance, ZATCA | Included as final waves | Wave 10, after the ledger and staff records |
| 5 | Screens that refresh themselves | Refresh on a timer, and an open console stays signed in up to 12 hours | Replaces the 30-minute idle sign-out for an open console. Needs an addendum to ADR-0025 and a change to the bell's no-timer rule |
| 6 | Reminders outside the system | Bell first; WhatsApp, e-mail and SMS late | Wave 10, each channel off until the owner connects an account and approves it |

Decision 5 weakens protection on shared computers: a console left open at a warehouse desk stays usable for up to 12 hours. Wave 1 pairs it with a visible "Lock" button and the existing 12-hour hard limit.

## Evaluation of the gaps

The 77 gaps are not 77 equal jobs. About a third are screens over data the ERP already keeps, a third are new modules of ordinary size, and a third are finance, which is one connected system that must be designed whole.

| Finding | Gaps | What it means for the plan |
| --- | --- | --- |
| Already under way | 1, 5, 14, 15, 41 | Merging the open pull requests and finishing modules 14, 15 and 16 closes five gaps with no new design |
| Cheaper than they look | 7, 13, 16, 18, 26 | The data exists: batches keep expected and used, every decision is logged, print pages and lots exist. Each is a read route and a screen |
| Bigger than they look | 17, 35, 38, 51, 74 | Barcodes need a new item decision because item fields are fixed. PIN rules, the users screen and self-refresh change sign-in, which needs the owner's approval each time. Branch stock touches the stock seam, till sales and reports |
| One system, not many features | 58 to 76 | Invoices, payments, bank lines, VAT and statements all post to one ledger. The ledger's shape is decided first (one ADR), then built outward from supplier invoices |
| Should be redesigned, not copied | 33, 53, 62, 67 | The old system approved its own orders with VAT in the limit and kept one editable recipe. Each finance and driver feature goes through process mapping first, as every module has |
| Depends on something else first | 40, 42, 44, 45, 52 | Losses, stock value and dashboards need costing. The scorecard needs branch stock. Suggested orders need usage history, so they improve as data builds up |
| Not planned | 79 | Data stays hosted on Supabase (ADR-0018). Daily backups (34) come with the production project |

## The waves

Waves 0 to 4 are the operations track and run in order. Wave 5 starts as soon as costing (Wave 0) is merged and runs beside Waves 1 to 4; Wave 6 follows it. Waves 7 to 9 are the people track and can start once Wave 1 is done. Wave 10 is last. Size counts modules of the usual six steps (database, edge function, screens, tests, staff testing pack, switch-on).

| Wave | Track | What it delivers | Gaps | Size | Starts after | Needs from the owner |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | Operations | Finish what is open: home, offline, opening stock, till sales, lots screens, cash purchases, costing | 1, 5, 14, 41 | 3 modules to finish | Now | Merge PRs #94 to #108 |
| 1 | Operations | Quick wins in the console | 2, 3, 4, 6, 7, 9, 11, 12, 13, 16, 17, 18, 22, 23, 24, 25, 26, 33, 35, 38, 51 | About 20 small steps | Wave 0 | Approval for each sign-in change (35, 38, 51); brand colours |
| 2 | Operations | Reports and ordering help built on costing | 19, 37, 39, 40, 42, 43, 44, 52 | 4 modules | Costing merged | Photo retention period |
| 3 | Operations | Branch stock: counts, waste, transfers, usage, scorecard | 45, 74 | 3 modules | Wave 2 | A closing time per branch |
| 4 | Operations | Drivers, routes, picking sheet, driver phone screens | 53, 54, 55 | 2 modules | Wave 3 | Whether drivers use their own phones |
| 5 | Finance | Payables: supplier invoices, checks, payment requests, approvals, recurring payments, petty cash, budgets | 46, 47, 48, 58, 59, 62, 64, 67, 68, 73 | 5 modules | Costing merged; freeze lifted by PR | The freeze PR; who is CFO and accountant; approval amounts |
| 6 | Finance | The books: chart of accounts, automatic posting, journals, month close, statements, bank, customers, assets, VAT, auditor export | 60, 61, 63, 69, 70, 71, 72, 75, 76 | 6 modules | Wave 5 | Chart of accounts, financial year, opening balances |
| 7 | People | Teams, messages, requests, calendar, fuller bell | 8, 10, 15, 20, 21, 32 | 3 modules | Wave 1 | Nothing |
| 8 | People | Maintenance: problems, jobs, schedules, licenses, vehicles, spare parts, costs, contractor bills | 27, 28, 29, 30, 31, 36, 65 | 3 modules | Wave 7; contractor bills after Wave 5 | Who is supervisor and technician |
| 9 | People | Staff list and scheduling | 50, 56, 57 | 3 modules | Wave 7 | Who may see staff records; the scheduling rules |
| 10 | Final | Payroll, leave, attendance, ZATCA, outside reminders, production backups | 34, 49, 66, 77, 78 | 4 or more modules | Waves 6 and 9 | ZATCA onboarding; WhatsApp, e-mail and SMS accounts; the production project |

In all, about 36 modules and 20 small steps. The modules built so far took one to two working days each in this project, with the owner's answers and merges setting the pace more than the building. On that record the operations track is weeks, and finance is the long pole because its design questions are larger.

## Wave by wave

### Wave 0: finish what is open

1. Merge the open stacks, each in order: opening stock (#94, #96, #97, #98), till sales (#95, #99, #102, #106), home (#103, #104, #107, #108), cash purchases (#109, #110, #113, #114), costing (#111, #112, #115, #116), and offline support (#101). The branch-order bell (#105) merged on 2026-12-16.
2. Module 14: the lots and expiry screens and their staff testing pack (gap 14).
3. Module 15: cash purchases at the factory, its switch-on.
4. Module 16: costing and stock valuation, moving average per item (gap 41), its switch-on. Waves 2 and 5 both wait on this.

### Wave 1: quick wins

1. **Getting around.** Search for any screen with Ctrl K (2), favourites and recent screens (3), language saved on the person (4), one settings page (9), brand colours and save feedback (12).
2. **Lists everywhere.** One shared table with sorting, find, column choice, totals, Excel export and cards on phones (23, 26); an item opened beside its list (24); charts with the same numbers in a table below (25).
3. **Small screens over existing data.** Least recently counted items (6), yield check with a 5% flag (7), searchable change log (16), batch labels with a barcode (18), help button and manual per role, with "Show me" (11, 22).
4. **Small rule changes, each with its own ADR note.** Read-only General Manager and HR roles (13); the approval limit counting the day's orders to one supplier together (33); barcodes on items as a new recorded decision, with scanning (17).
5. **Sign-in changes, each approved by the owner.** Users screen to add, switch off and reset (38); forced PIN change at first sign-in and refusal of easy PINs (35); self-refreshing lists with the session rule of decision 5, plus a Lock button (51).

### Wave 2: reports and ordering help

1. Returns to a supplier, as a stock decision against the receipt it came from (39).
2. Losses valued at cost, by reason and item (40); stock value on any date and the printable monthly branch statement (42).
3. The administrator and CFO dashboard, this month against the same days last month (44).
4. Quick fill for branch orders (19), then suggested purchase orders from 28 days of usage (52) and tomorrow's production plan (43). These three share one usage calculation.
5. Photos on a short or damaged delivery, up to 3, in private storage (37).

### Wave 3: branch stock

1. A closing time per branch and the business-day rule of decision 2, recorded as the answer to Q-06. **Database layer built 2026-12-16** under [ADR-0080](../adr/ADR-0080-branch-business-day-and-branch-stock.md): counts, adjustments and write-offs at a branch, under a hidden `inventory.branch_stock`.
2. Branch stock ledger through the existing stock seam: closing counts, waste with reason and photo, branch-to-branch transfers confirmed by the receiver. **Closing counts built 2026-12-16** (0071): a count entered within 6 hours after closing closes that day (owner answer W3-A). **Waste and damage with a photo built 2026-12-17** (0072): at a branch, one to three photos are required (owner answer W3-B). **Transfers between branches built 2026-12-17** (0073): the receiver confirms what arrived, and what it does not confirm goes back to the sender's stock (owner answer W3-C).
3. Usage between two counts; branches see quantities, never costs (74). **Branch-order deliveries into branch stock built 2026-12-17** (0074): what arrived usable goes in when the branch records its receipt, and comes out only with the receipt's reversal (owner answer W3-D, 2026-12-17: automatically on receipt). **Usage built 2026-12-17** (0075): between closing counts, day by day, quantities only (owner answer W3-E).
4. Switch on the till-sales stock deduction that module 18 already designed. **Database layer built 2026-12-17** (0076): a switch per branch, off by default; an import takes what its sales use off branch stock, even below zero (owner answer W3-F), and a re-import corrects by the difference. **Switch and usage columns in the console 2026-12-17**: set beside the closing time; usage shows what was sold and what is unexplained.
5. Branch scorecard (45). **Database layer built 2026-12-17** (0077): per branch, side by side with no combined score (owner answer W3-G): days closed and closing counts done, written off, unexplained usage and delivery shortfalls, in riyals at the transfer price (W3-H), read by management on the branch order reports' right, all branches together (W3-I). **In the console 2026-12-17**: a third view, "Branch scorecard", on the branch order reports page, organisation-wide.

### Wave 4: drivers

1. Driver as a role with its own sign-in; usual routes per driver.
2. Assigning dispatched orders to drivers in stop order; a picking sheet per driver (53).
3. Phone screens: today's load with totals per item, stops in order, Loaded and Delivered times (55).
4. Driver performance: stops, deliveries, differences on arrival (54). Driver tasks come with requests in Wave 7.

**Database layer built 2026-12-17** under [ADR-0090](../adr/ADR-0090-drivers-and-deliveries.md) (0080): usual routes, assigning in stop order, the picking sheet, the driver's day, Loaded and Delivered, and performance, under two hidden capabilities. The owner's answers W1 to W4 (2026-12-16): the position is checked at the branch only and never kept; a separate dispatcher right assigns; the driver marks Loaded and Delivered while the branch still receives; one saved stop order per driver.

### Wave 5: payables

1. The freeze pull request and one ADR for the whole of finance: money as whole halalas, every posting a recorded decision, nothing connected to a bank or provider.
2. Supplier invoices on receipts: the delivery's price, a repeated invoice number stopped, and the order, delivery and invoice check with reasons for any difference (58, 67). **Database layer built 2026-12-16** under [ADR-0060](../adr/ADR-0060-finance-foundation-and-supplier-invoices.md), the one finance ADR of step 1 (the freeze PR was #118).
3. Payment requests with VAT, due date and signature print; CFO approval, optional second approval, marking as paid (68). **Database layer built 2026-12-16** under [ADR-0061](../adr/ADR-0061-payment-requests.md): the owner chose a new CFO role, who alone approves at any amount (no second approval).
4. Duplicate-payment warnings, adjustments and change requests that only the CFO approves (64); supplier statement check (59). **Adjustments and payments taken back built 2026-12-16** under [ADR-0062](../adr/ADR-0062-payment-changes.md): the accountant asks, the CFO alone approves. **The repeated-payment check built 2026-12-16** under [ADR-0063](../adr/ADR-0063-possible-repeated-payments.md): same supplier and total within 30 days (the owner's answer), approved only once the CFO states it was checked. **The supplier statement check built 2026-12-17** under [ADR-0064](../adr/ADR-0064-supplier-statement-check.md): the accountant types or pastes the statement's invoice lines (the owner's answer), and the ERP lists each line that agrees, differs, is missing here or was rejected here, what it holds that the statement leaves out, and its own balance beside the statement's.
5. Recurring and due payments, the payables calendar, documents, cost centers and expense categories (47, 73). **Recurring payments and the payables calendar built 2026-12-17** under [ADR-0065](../adr/ADR-0065-recurring-payments-and-payables-calendar.md): a recurring payment raises a payment request by itself on each due day, with no invoice, and the CFO approves each one (the owner's answers); setting one up needs no approval. **Expense categories and cost centres built 2026-12-17** under [ADR-0066](../adr/ADR-0066-expense-categories-and-cost-centres.md): every payment request names one of each, the accountant keeps both lists, and a cost centre sits at a facility or the organisation, its department optional (the owner's answers). **Documents built 2026-12-17** (ADR-0066's documents addendum): a supplier invoice keeps up to three scanned copies and a payment marked paid up to three proofs, photo or PDF, kept for good (the owner's answer).
6. Budgets (46), petty cash boxes (62), then the payments dashboard, reports, calendar file and bell reminders (48). **Monthly budgets built 2026-12-17** under [ADR-0067](../adr/ADR-0067-monthly-budgets.md): one figure a month per cost centre and expense category, proposed by the accountant and counted once the CFO approves it; spent is every request approved or paid in the month of its pay-by day; going over warns the CFO on the request and never blocks it (the owner's answers). **Petty cash boxes built 2026-12-17** under [ADR-0068](../adr/ADR-0068-petty-cash-boxes.md): one keeper per box at a facility; the accountant sets a box's keeper, float and most for one spend and the CFO approves; every spend names its category and cost centre with 1 to 3 receipt photos and counts against budgets; a top-up the CFO approves brings the box back to its float (the owner's answers).

### Wave 6: the books

1. Chart of accounts and the general ledger. Each existing decision (receipt, branch order, count, payment) books itself; a closed month never changes and later corrections land in the first open month (75).
2. Manual journals written by accounts and posted by the CFO (61); month close with the books check (60).
3. Statements: trial balance, balance sheet, profit and loss by month and by branch, cash flow, balances, budget against actual (76).
4. Bank statement import by file, suggested matches, booking rules, and closing a bank month (72).
5. Customers: invoices, credit notes, receipts, aging (69). Fixed assets and depreciation (70). VAT return from the books (71).
6. Auditor export: every journal line to Excel with a link to its record (63).

### Wave 7: messages and requests

1. Teams (8) and messages to people, teams or a job (20). **Database layer built 2026-12-16** under [ADR-0100](../adr/ADR-0100-teams-and-messages.md): the owner chose a Teams permission of its own (T1); anyone with write on messages writes to any person or team (T2).
2. Requests with a due date and one owner, including driver tasks and "Ask someone about this screen" (11, 21). **Database layer built 2026-12-16** under [ADR-0101](../adr/ADR-0101-requests.md): the owner marks a request done, its asker reopens or cancels it (R1 as recommended, answer pending).
3. The bell for messages, requests, approvals waiting and answers, with each person's notification choices (10, 15). References only, never amounts.
4. Calendar with private and shared entries and invitations (32).

### Wave 8: maintenance

1. Report a problem, jobs with priority and due date, technicians who see only their own (27).
2. Repeating schedules that create jobs before they fall due (28); licenses and documents with expiry and a renewal job (29).
3. Vehicles and equipment with their jobs and costs (30); spare parts as a stock facility of their own (31).
4. Contractor bills into Wave 5's payment requests (65) and the maintenance costs report (36).

### Wave 9: staff and scheduling

1. Staff list visible to the administrator alone, file import with preview, leavers kept, full history (50). No pay data.
2. Scheduling facts, workplaces and rules, the facts check, schedules loaded from the plan file with versions, and print (56).
3. The schedule builder, which drafts and never guesses (57). The existing shift-conflict spike is its starting point.

### Wave 10: final

1. Production project and daily backups (34), under ADR-0018.
2. ZATCA e-invoicing on Wave 6's customer invoices, starting from the counter-chain spike (78).
3. Attendance, leave and payroll on Wave 9's staff records, posting to Wave 6's ledger (77).
4. E-mail, SMS and WhatsApp reminders, each off until its account is connected and approved (49, 66).

## Rules every wave follows

- **Six steps per module**, as the consolidation plan sets: schema from a process mapping, edge function, screens, tests, a staff testing pack in English and Arabic, then switch-on by a recorded capability decision. Every new capability starts hidden.
- **Every change by pull request**, merged by the owner. Nothing is written to a hosted database except by the owner's staging deploy.
- **The old system is read, not copied.** Its screens and rules are the starting specification; its database and security model are not carried over.
- **Records are never deleted**, money is whole halalas, and every decision names who made it and when. Finance follows the same rule: a posted entry is reversed, never edited.
- **Owner approval, one action at a time**, for sign-in changes, any production step and any outside message.
- **No payment provider.** Lifting the freeze covers recording, checking and approving payments inside the ERP. Connecting a bank, a card provider or a payment service stays out until a provider is chosen.

## Questions still to answer

Each is asked when its wave starts, not before.

| Wave | Question |
| --- | --- |
| 1 | Brand colours and logo for the console |
| 2 | How long delivery and waste photos are kept |
| 3 | Each branch's closing time; whether a count may be entered after closing for the day just closed |
| 4 | Drivers on their own phones or company phones; whether a driver's position is ever recorded |
| 5 | Who holds the CFO and accountant roles; the amount above which a second approval is needed |
| 6 | The chart of accounts to start from, the financial year, and opening balances |
| 9 | Who besides the administrator may see staff records |
| 10 | ZATCA onboarding details; which outside channels to connect |
| Any | Q-20 and Q-24 in the repository's open questions, before real staff sign in |

## Appendix — the gaps

Risk: **Low** — screens over data the ERP already keeps. **Medium** — new data people rely
on, personal data, photos, or a sign-in change. **High** — money, accounting, tax, outside
messages. Effort: **S** a few days; **M** one module of the usual six steps; **L** two or
more modules; **XL** several months. Effort is estimated from the modules already built,
not measured. "Partial" includes what exists only in an open pull request on 2026-12-16.

| # | Area | Feature in the old system | ERP on 2026-12-16 | Risk | Effort | Wave |
|---|---|---|---|---|---|---|
| 1 | Home | Home page of application cards | Partial — module 19 | Low | S | 0 |
| 2 | Home | Search for any screen (Ctrl K) | Missing | Low | S | 1 |
| 3 | Home | Favourites and recent screens | Missing | Low | S | 1 |
| 4 | Home | Language choice saved per person | Partial — no language on the person | Low | S | 1 |
| 5 | Home | Installs as a phone app | Partial — offline support | Low | S | 0 |
| 6 | Inventory | "Today's list" of least recently counted items | Missing | Low | S | 1 |
| 7 | Production | Yield check, batches over 5% flagged | Partial — expected kept beside used | Low | S | 1 |
| 8 | Administration | Teams | Missing | Low | S | 7 |
| 9 | Administration | One settings page | Partial — cut-offs and limits apart | Low | S | 1 |
| 10 | Messages | Notification choices per person | Missing | Low | S | 7 |
| 11 | Help | "Show me" and "Ask someone about this screen" | Missing | Low | S | 1, 7 |
| 12 | Every screen | Brand look, save feedback, reduced motion | Partial | Low | S | 1 |
| 13 | Roles | HR and read-only General Manager logins | Partial — roles are permission sets | Low | S | 1 |
| 14 | Inventory | Expiry dates screen | Partial — module 14 without screens | Low | M | 0 |
| 15 | Messages | Bell for messages, approvals and answers | Partial — stock, lots, branch orders | Low | M | 7 |
| 16 | Records | Searchable change log | Partial — decisions logged, no screen | Low | M | 1 |
| 17 | Inventory | Barcodes on items and scanning | Missing | Low | M | 1 |
| 18 | Production | 60 × 40 mm batch labels | Missing | Low | M | 1 |
| 19 | Orders | Quick fill: same as last, usual for this weekday | Missing | Low | M | 2 |
| 20 | Messages | Messages to people and teams | Missing | Low | M | 7 |
| 21 | Messages | Requests and driver tasks | Missing | Low | M | 7 |
| 22 | Help | ? button and user manual per role | Partial — UAT packs | Low | M | 1 |
| 23 | Every screen | Tables: sort, find, columns, totals, Excel | Partial — plain lists | Low | M | 1 |
| 24 | Every screen | Open an item beside its list | Missing | Low | M | 1 |
| 25 | Every screen | Charts | Missing | Low | M | 1 |
| 26 | Every screen | Excel export and print everywhere | Partial — four prints, report CSV | Low | M | 1 |
| 27 | Maintenance | Report a problem; jobs | Missing | Low | M | 8 |
| 28 | Maintenance | Preventive schedules | Missing | Low | M | 8 |
| 29 | Maintenance | Licenses and documents | Missing | Low | M | 8 |
| 30 | Maintenance | Vehicles and equipment | Missing | Low | M | 8 |
| 31 | Maintenance | Spare-parts stock | Missing | Low | M | 8 |
| 32 | Messages | Calendar with invitations | Missing | Low | L | 7 |
| 33 | Purchasing | Approval limit that splitting cannot get around | Partial — limit per order | Medium | S | 1 |
| 34 | Safety | Daily backups, 30 kept | Missing — no production project | Medium | S | 10 |
| 35 | Safety | Forced PIN change, easy PINs refused | Partial — lockout only | Medium | S | 1 |
| 36 | Maintenance | Maintenance costs report | Missing | Medium | S | 8 |
| 37 | Orders | Photos on a short or damaged delivery | Missing | Medium | M | 2 |
| 38 | Administration | Users screen | Partial — database only | Medium | M | 1 |
| 39 | Inventory | Returns to a supplier | Missing | Medium | M | 2 |
| 40 | Inventory | Losses valued at cost | Missing | Medium | M | 2 |
| 41 | Finance | Item cost prices, stock value on a date | Partial — module 16 | Medium | M | 0 |
| 42 | Inventory | Monthly branch statement, stock value report | Partial — module 12 | Medium | M | 2 |
| 43 | Production | Production plan for tomorrow | Missing | Medium | M | 2 |
| 44 | Reports | Administrator and CFO dashboard | Partial — home counts | Medium | M | 2 |
| 45 | Reports | Branch scorecard | Missing | Medium | M | 3 |
| 46 | Payments | Monthly budgets | Missing | Medium | M | 5 |
| 47 | Payments | Documents, cost centers, expense categories | Missing | Medium | M | 5 |
| 48 | Payments | Payments dashboard, reports, calendar, reminders | Missing | Medium | M | 5 |
| 49 | Messages | Reminders by e-mail or SMS | Missing | Medium | M | 10 |
| 50 | Staff | Staff list, import, leavers, history | Missing | Medium | M | 9 |
| 51 | Home | Screens that refresh themselves | Different by design until decision 5 | Medium | M | 1 |
| 52 | Purchasing | Suggested purchase orders (`INV-015`) | Missing | Medium | L | 2 |
| 53 | Orders | Drivers, routes and picking sheet | Partial — dispatch and delivery note | Medium | L | 4 |
| 54 | Orders | Driver logins and performance | Missing | Medium | L | 4 |
| 55 | Orders | Driver phone: loads and stops | Missing | Medium | L | 4 |
| 56 | Staff | Scheduling facts, rules, schedules, print | Missing | Medium | L | 9 |
| 57 | Staff | Schedule builder | Missing | Medium | XL | 9 |
| 58 | Purchasing | Receive at the delivery's price; repeated invoice number stopped | Partial — order price only | High | M | 5 |
| 59 | Purchasing | Supplier statement check | Missing | High | M | 5 |
| 60 | Finance | Month-end close and lock | Missing — module 20 | High | M | 6 |
| 61 | Finance | Manual journals | Missing | High | M | 6 |
| 62 | Finance | Petty cash boxes | Missing | High | M | 5 |
| 63 | Finance | Auditor export | Missing — module 22 | High | M | 6 |
| 64 | Payments | Duplicate warnings, adjustments, change requests | Missing | High | M | 5 |
| 65 | Maintenance | Contractor bills to accounts | Missing | High | M | 8 |
| 66 | Messages | WhatsApp reminders | Missing | High | M | 10 |
| 67 | Purchasing | Supplier invoices; order, delivery and invoice check | Missing — module 21 | High | L | 5 |
| 68 | Finance | Payment requests, CFO and second approval | Missing — module 21 | High | L | 5 |
| 69 | Finance | Customers: invoices, credit notes, aging | Missing | High | L | 6 |
| 70 | Finance | Fixed assets (`FIN-014`) | Missing | High | L | 6 |
| 71 | Finance | VAT return | Missing | High | L | 6 |
| 72 | Finance | Bank lines and statement matching (`FIN-011`) | Missing | High | L | 6 |
| 73 | Payments | Payables calendar, recurring and due payments (`FIN-009`) | Missing | High | L | 5 |
| 74 | Inventory | Branch counts, waste, transfers, usage | Missing — waited on Q-06 | High | XL | 3 |
| 75 | Finance | General ledger and chart of accounts (`FIN-001`) | Missing | High | XL | 6 |
| 76 | Finance | Financial statements | Missing | High | XL | 6 |
| 77 | People | Payroll, leave, attendance (`HR-007` to `HR-010`) | Missing | High | XL | 10 |
| 78 | Tax | ZATCA e-invoicing (`PAY-016` to `PAY-019`) | Missing | High | XL | 10 |
| 79 | Safety | Data on the company's own computer | Different by design — ADR-0018 | — | — | — |

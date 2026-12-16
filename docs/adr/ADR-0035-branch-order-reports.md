# ADR-0035 — Branch order reports: what each branch received, and what it came to

- **Status:** Proposed. Built as module 12's database layer on 2026-12-15. The owner
  decided R1 to R4 (§1) the same day; the questions below are decided before the module
  is switched on
- **Date:** 2026-12-15
- **Requirements:** RPT-001 · RPT-003 · INV-016 · IAM-003 · IAM-006 · CAP-P02 · CAP-P06 ·
  PRG-014 · RPT-P01
- **Related:** ADR-0027 · ADR-0034 · invariants I-7, I-8 ·
  `supabase/migrations/20261215000200_branch_order_reports.sql` ·
  [`../estate/process-mapping-branch-order-reports.md`](../estate/process-mapping-branch-order-reports.md)

## Context

The warehouse's accountant read two pages built on its branch orders:

- **Monthly summary:** per branch and item, how much completed orders delivered and its
  value at each line's own price, split into warehouse and factory tabs, for a month or a
  chosen range.
- **Customer overview:** per branch, how many orders completed in a month and what they
  came to, with a warning when every price was zero.

Both were computed by `report_item_summary()` and `report_branch_totals()`, open to any
signed-in user under row security, by the Riyadh day an order was completed. Both pages
downloaded what they showed as CSV.

Module 10 replaced the warehouse's orders with `erp.branch_order` (ADR-0034). The order is
now received rather than completed. The receipt says, per line, what was short and what was
damaged, and it can be reversed. This module reads those receipts.

Module 11, branch delivery confirmation, needs nothing built. Its warehouse page,
`BranchDeliveries.tsx` (279 lines), listed a branch's dispatched orders and recorded short
and damaged per line, from inside the branch's area. Module 10's receipt does all of that
(ADR-0034 §6, B2, B5), and its screens offer it at the branch.

## Decision

### 1. The owner's four decisions (2026-12-15)

| | Question | Decided |
|---|---|---|
| R1 | Which day does an order count on? | **The day it was received:** the calendar date of its standing receipt in the supplier's time zone |
| R2 | What counts for a received line? | **Sent less short less damaged**, at the line's own price |
| R3 | Who reads the reports? | **A report right of its own**, read only: organisation-wide, or at a warehouse or factory for the orders it supplied. Branch staff do not |
| R4 | Do the screens download what they show? | **Yes, as CSV** |

### 2. A receipt stands until it is reversed

An order counts if it has a receipt that has not been reversed. An order received, reversed
and received again counts once, on the day of the receipt that stands. An order sent and not
yet received does not count, because until the branch records what arrived, nobody knows.

The day is the supplier's: the facility whose time zone the order's number and business day
are already in (ADR-0034 §5). A receipt at 21:30 UTC is half past midnight in Riyadh and
counts on the Riyadh date.

A closed month does not change when a late order is approved, only when a receipt in it is
reversed. A reversal is a recorded decision with a reason, so the change can be traced.

### 3. What arrived usable, at its own price

A received line counts its quantity sent less short less damaged, in its pack and in the
base unit. Its value is that quantity times the price the line was placed at (ADR-0027 §8),
rounded half away from zero, as 0026 rounds an amount. Damage is the sender's loss (B2), so
the branch's figure leaves it out.

The summary groups by branch, supplier, item and pack. The warehouse grouped by item alone,
in its sale unit. Here one item can come in two packs at two prices, so each pack is its own
row, with the base quantity alongside so the rows can be added up.

The overview counts each branch's orders and lines. It also counts the lines priced at
nothing: a pack may be priced at 0 (ADR-0027), and a total made of such lines says less
than it seems to. The warehouse warned only when every price was zero.

Nothing here is money owed. What a branch is charged is module 16's and the freeze's
(`CLAUDE.md` §6). These reports read what each order was priced at, as 0026 recorded it.

### 4. Two routes, one right

| Route | Answers |
|---|---|
| `erp.branch_order_item_summary(actor, facility, from, to, branch)` | per branch, supplier, item and pack: orders, received quantity, base quantity, value in halalas |
| `erp.branch_order_branch_totals(actor, facility, from, to)` | per branch: orders, lines, lines priced at nothing, value in halalas |

Both ask `erp.assert_permitted(actor, 'ordering.branch_order_reports', 'read', facility)`.
The facility is NULL for the organisation, or a warehouse or factory, which reads the orders
it supplied. A branch or an office is refused (`branch_order_report_scope`), even to someone
who may act for one: a branch's staff read their own orders (B4), not these figures.

The right is its own. The accountant reads the reports and still holds no branch orders, as
in the warehouse.

A period runs from a first day to the day after the last, and covers 1 to 366 days, so a
year is one question and nobody asks for every receipt ever made. A period with no first day
is refused rather than read as "since ever". The summary can be narrowed to one branch, and
a branch that does not exist is refused rather than answered with nothing.

Both routes read one helper, `erp.branch_order_received_lines()`, which `erp_app` cannot
call. A partial index on the receipts' moment keeps a period's question to that period.

### 5. CSV in the console

The routes answer in halalas and decimal text. The console writes the file (step 3). Nothing
in the database formats a riyal.

### 6. Hidden, as every module ships

`ordering.branch_order_reports` is registered hidden. A real database's administrator reads
it once it is switched on. The synthetic seed opens it as `pilot` and grants read to:

- the accountant and the general manager, organisation-wide;
- the warehouse manager, organisation-wide;
- the factory manager, at FA-001 alone.

The branch worker holds nothing: that is the control.

### 7. Kept out, deliberately

- **The warehouse's tabs by category.** Its warehouse and factory tabs are the supplier
  here, which every row names.
- **Branch stock and usage.** The warehouse's branch stock overview and usage report need a
  branch's stock, which waits on Q-06.
- **Charging the branch.** Module 16, frozen.

## Consequences

- Reports read decisions, never a counter. A figure is the sum of receipts that stand, so
  it cannot drift from the orders behind it.
- The accountant gains a right and nothing else. Reading the reports does not open a branch
  order to them.
- A month's figures change if a receipt in it is reversed. The reversal says who and why.

## Questions for the owner

1. **The longest period.** A year, 366 days. Does anyone need more in one report?
2. **Priced at nothing.** Should the overview warn when any line in a branch's total was
   priced at nothing, as built, or only when all were, as in the warehouse?
3. **Who reads, in a real database.** The administrator only, until roles are set. Which
   roles should hold the report right: accountant, general manager, warehouse and factory
   managers?

## Verification

- pgTAP `210_branch_order_reports_test.sql`, 26 cases, on the seed's two orders received
  through 0026's own routes. The CONTROL cases:
  - the two report routes are callable by the runtime, and the lines they read from are not;
  - a reversed receipt no longer counts;
  - a receipt at 21:30 UTC counts on the next Riyadh day;
  - a report is never read at a branch;
  - the branch worker holds no report;
  - a hidden capability is read by nobody.
- `db:check` and `db:fixtures`, unchanged. The routes are discovered and gated, and no new
  table is added.

## Addendum — 2026-12-15: the data layer (module 12, step 2)

0027's two reports are served by a fourteenth edge function, `branch-order-reports`:

| Route | Calls |
|---|---|
| `GET /branch-order-reports/summary?from&to[&facility_id][&branch_id]` | `erp.branch_order_item_summary()` |
| `GET /branch-order-reports/totals?from&to[&facility_id]` | `erp.branch_order_branch_totals()` |

As every module's function:

- **The actor is the token's person**, through `withSession` (ADR-0025). No query field is
  read as one.
- **The edge checks shape only.** Where a report may be read from (R3), and how long a
  period may be, are 0027's rules. Their refusals reach the person in 0027's words:
  - a branch is 422 `branch_order_report_scope`;
  - a period past a year is 422 `branch_order_report_period`;
  - no report right, or a hidden capability, is 403.
- **Where it is read from** is the query's `facility_id`, as for every read: a warehouse or
  factory, or none for the organisation.
- **A quantity answers as decimal text, and a value as whole halalas,** through
  `withMinor()`, which refuses a value it cannot hold exactly.

One rule is the function's own:

- **A period states both days, as `'YYYY-MM-DD'`.** `from` is the first day and `to` the
  day after the last.
- **Neither is ever defaulted.** "This month" is the console's to work out, in the
  facility's time zone. The edge's clock is UTC, and three hours early in Riyadh.
- **A day must be on the calendar.** A missing, empty or moment-shaped day, or one such as
  2026-02-30, is a 400 naming the field, and nothing reaches the database.
- **A day is never a JavaScript `Date`.** It goes to 0027 as text cast to `date`, and comes
  back the same way.

Verification:

- **Node tests** (`supabase/functions/_shared/test/branch-order-reports.test.ts`, 12) cover:
  - the actor;
  - no session;
  - each route's arguments;
  - the organisation as no facility;
  - 404 and 405 paths;
  - thirteen malformed periods on each route;
  - each refusal;
  - an error that says nothing.
- **The Deno test** (`_deno/test/branch-order-reports.test.ts`) runs both reports as
  `erp_edge` over orders that the branch-orders function sends and receives in a rolled-back
  transaction:
  - a BR-001 cashier reads no report anywhere, their own branch included;
  - the accountant reads the figures pgTAP 210 reads;
  - a decade is 0027's refusal, and 2026-02-30 the edge's;
  - WH-001 reads what it supplied, and a branch is refused by name.

## Addendum — 2026-12-15: the screens (module 12, step 3)

The console has one page for both reports, `#branch_order_reports`, under Ordering. Its
logic is `apps/console/src/branch-order-reports.ts`, so Node tests can read it; the page is
`src/screens/BranchOrderReports.tsx`.

- **The entry is 0027's right alone,** read only, with nothing else asked besides. The
  accountant sees Ordering with this one entry, and holds no order. Without the right, the
  page is refused.
- **Where it is read from (R3).** The page reads at a warehouse or factory, for what it
  supplied, or organisation-wide. At a branch or an office it reads nothing, and says where
  reports are read.
- **Two views:**
  - by item, one row per branch, supplier, item and pack, with an optional branch filter;
  - by branch, with its orders, lines, lines priced at nothing, and value.

  Each view ends with a total row. When any line counted was priced at nothing, a notice
  says so, since the value then says less than it seems to.
- **The period is a month or chosen days, never defaulted at the edge.**
  - A month is its first day to the first of the next.
  - Chosen days count the last day, and are sent as the day after it.
  - A half-typed date, a last day before the first, or more than 366 days is refused
    before asking.
  - "This month" is read once, in Riyadh. That is the time zone every facility keeps (0019),
    and the session carries no facility's time zone to read instead. A facility in another
    zone would need it carried; none exists.
- **Days are calendar text.** Arithmetic is done on UTC calendar dates, never on a moment.
  So 21:30 UTC on 30 November is December's report.
- **No figure is a float.**
  - Quantities stay the edge's decimal text.
  - Totals are added in BigInt.
  - Riyals are written from BigInt to two decimals.
- **The CSV is what is shown (R4):** the same rows, branch filter and period, in the reader's
  language.
  - It is UTF-8 with a byte-order mark, with CRLF line endings and a total row.
  - A field that would split is quoted.
  - A name or code that starts like a formula (`=`, `+`, `-`, `@`) is written with a leading
    apostrophe, so a spreadsheet shows it rather than runs it.
  - The file's name says the view, where it was read from, and the first and last days.
  - It is made in the browser. Nothing more is asked of the edge.

Verification:

- **Node tests** (`apps/console/test/branch-order-reports.test.ts`, 14) cover:
  - the client's paths and that no actor is named;
  - month and day arithmetic across a year's end and a leap February;
  - 0027's 366 days, read from the migration;
  - Riyadh's month against UTC's, as a control;
  - BigInt amounts past a double's precision, with a float sum as the control;
  - the CSV's bytes, the fixture's figures and the formula guard;
  - where a report is read from, the entry and the route;
  - 0027's refusals worded.
- **The browser** was run against a scratch database holding pgTAP 210's receipts, with the
  accountant organisation-wide, in English and in Arabic on a phone. It showed and
  downloaded 237.50, 316.67 and a total of 594.17. A BR-001 cashier had no entry and was
  refused the page.

## Addendum — 2026-12-15: the staff testing pack (module 12, step 5)

[`docs/lab/uat/branch-order-reports.md`](../lab/uat/branch-order-reports.md), and its
Arabic copy, is run by the accountant, the person the reports are for. The warehouse
manager works a second computer, and a branch worker joins for a few minutes. It has nine
parts:

1. The page is found, and reads nothing before any receipt.
2. The warehouse manager receives both of the test data's orders, one short and damaged,
   one damaged by 0.333333 of a carton.
3. The figures, checked by hand: 1.25 cartons at SAR 190.00 is SAR 237.50, and
   1.666667 is SAR 316.67, rounded half up. The total is SAR 594.17, and the warning
   names the line priced at nothing.
4. One branch, with and without the warning.
5. By branch, and both downloads opened in a spreadsheet and added up there.
6. The previous month, a single day, a reversed pair, more than 366 days, and a whole
   year.
7. A receipt reversed, which no longer counts, and made again, which counts once:
   SAR 736.67.
8. Read at the warehouse without the supplier column, at a branch nowhere, and by a
   cashier not at all.
9. The other language, and its file.

Every figure and every quotation was run first in a browser against a freshly built
scratch database, by two sessions. Before the session the owner answers seven questions:
this ADR's three (A to C), and four the session's staff will meet (D to G):
- D: whether damaged goods should count;
- E: the file's languages;
- F: whether a branch sees its own figures;
- G: where the reports are switched on.

The pack evidences RPT-P01, which now names it.

## Wave 2 addendum (2026-12-16): the monthly branch statement on paper

Gap 42 of `docs/program/feature-gap-plan.md` asked for a printable monthly branch statement. It is
this report's items view for one branch and period, printed: no new read, no migration. The
console offers "Print statement" only once a single branch's rows are on the page, and the
period's totals, which count its unpriced lines, have answered too, so the paper
shows exactly what the screen does: each supplier, item and pack, the orders counted, what arrived
usable (R2) and its value at each line's own price, before VAT. Its total is the BigInt sum of
those rows (`totalMinor`), and lines with no price are said, as the page says them. Signed by hand
by whoever prepared it and the branch manager. `apps/console/src/print.ts` (`branchStatementDoc`),
tested in `apps/console/test/print.test.ts`.

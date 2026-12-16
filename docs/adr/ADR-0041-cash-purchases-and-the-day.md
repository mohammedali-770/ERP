# ADR-0041 — The daily factory sheet: cash purchases, and the day read from the ledger

- **Status:** Proposed. The owner decided D1 to D3 (§1) on 2026-12-16, and module 15's
  database layer was built under it the same day (step 1 addendum). The questions below are
  decided before the module is switched on
- **Date:** 2026-12-16
- **Requirements:** PRC-006 · INV-006 · INV-007 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 ·
  PRG-014 · PRC-P03
- **Related:** ADR-0026 · ADR-0029 · ADR-0032 · ADR-0036 · ADR-0037 · invariants I-6, I-7,
  I-8 · `supabase/migrations/20261216001500_cash_purchases.sql` ·
  [`../estate/process-mapping-daily-factory-sheet.md`](../estate/process-mapping-daily-factory-sheet.md)

## Context

The warehouse's daily factory sheet was the factory's core screen: seven sections of one
day — opening stock, cash supply, process, production and distribution, withdrawals, staff
meals, closing stock — kept as a draft and posted to stock together when the manager
submitted the day. Each supply line made a raw-material purchase order that nobody approved,
regenerated on every draft save and marked received on submit. Until submit, the sheet and
the stock disagreed; the sheet clamped its closing figures at zero.

Everything on that sheet except the cash purchases already has its own module here, recorded
as it happens: production batches (ADR-0036), waste and damage (ADR-0029), lots and
write-offs (ADR-0037). ADR-0032 left the sheet's cash purchases to this module, as receipts
with no order (its question 9).

## Decision

### 1. The owner's decisions (2026-12-16)

| | Question | Decided |
|---|---|---|
| D1 | What is the sheet? | **Cash purchases and a day summary.** A cash buy is recorded on its own, into stock at once, with what was paid; the day is read from what was recorded elsewhere. Not the warehouse's draft submitted once |
| D2 | Who is paid? | **A registered, active supplier, and any pack of an active item.** No supply (ADR-0026) needs to list the pack: a market shop has no supply list |
| D3 | Where? | **Any warehouse or factory**, by whoever holds the right there. Branches hold no stock record yet (Q-06) |

### 2. A cash purchase is a stock receipt with no order

`erp.record_cash_purchase()` posts one stock decision of kind `receipt` through 0020's seam,
`erp.post_stock()`, called as it is. D1 to D4 of ADR-0029 and the lots of ADR-0037 hold for
it: an item with a lot rule states the expiry on its label, and an item without one states
none. The decision's reason is fixed, `Bought for cash`, and names no supplier, so a stock
reader need not read suppliers.

`erp.cash_purchase` binds the purchase to that decision by key, with the supplier, the
shop's slip number (optional, at most 64 characters), the total and who bought it.
`erp.cash_purchase_line` binds each line to its ledger line by key, with what was paid for
it. Both are written once and refuse every change, the owner's included.

A line is `{item_unit_id, quantity, amount_minor}`, and `expiry_date` where the item
expires: the quantity as decimal text, the amount as a JSON number of whole halalas. One line
per pack; 1 to 200 lines.

db-check's `purchase-receipts-match-their-orders` now asks that every receipt is a purchase
receipt or a cash purchase, never neither and never both. `cash-purchases-match-their-stock`
asks that every ledger line of one has its line, and that the total is their sum.

### 3. What was paid is a record, not a payment

Each line states what was paid for it, in whole halalas, VAT included where the slip showed
any (see question 1). Nothing here pays, settles or reconciles anything, so the payment
freeze (CLAUDE.md §6) is not touched: the amount is what costing (module 16) will read, as it
reads a purchase order's prices. The plan's row for this module asks the owner to confirm
that (question 2).

### 4. Reversed whole, once, through its own route

0023's stock route already refuses to reverse a receipt. A cash purchase is reversed only by
`erp.reverse_cash_purchase()`, which asks the module's rights and then the seam: whole, once,
before any count has covered its items, by an override with a reason where the goods have
since been used. The purchase stays listed, reversed.

### 5. The day, read

`erp.stock_day()` answers, per item at a facility for one business day: what it held when
the day began, what came in and went out by kind, and what it held when the day ended. It is
the sum of the ledger (I-8), so the sheet never disagrees with the stock. A reversal counts on
its target's day, which is its own (ADR-0029 D3). It asks only stock's and items' read rights,
and lists every item that held anything or moved that day.

### 6. Who

A new capability, `procurement.cash_purchases`, registered hidden. The migration grants the
administrator; the seed grants the factory manager at the factory and the warehouse manager
at the warehouse read and write, and the general manager and accountant read. Every write
also asks write on stock, read on suppliers and read on items at the facility.

## Consequences

- The process, made, withdrawn and meals sections of the warehouse's sheet are not recorded
  here: batches, waste and write-offs are, each by its own screen. **Staff meals** have no
  stock kind of their own; until one is asked for, they are waste with a reason.
- There is no "submitted" day. A day cannot be closed, because nothing on it is a draft.
- A cash purchase raises no purchase order and needs no approval. A purchase limit
  (ADR-0032) does not apply to it (question 3).

## Questions before switch-on

1. **Is VAT recorded on a cash purchase?** Built: the amount paid per line, VAT included. The
   other way is an amount before VAT and one rate, as purchase orders keep. **Answered by
   the owner 2026-12-16: the amount paid per line, as built.** Later the same day, to keep
   stock costs before VAT (ADR-0042, the owner's B), the owner chose that each line also
   states whether its slip showed VAT: 0039 adds `vat_included` to every line, and costing
   takes the standard 15% out of only those lines. No rate is typed.
2. **Is recording what was paid outside the payment freeze?** Built as outside: it pays
   nothing. **Answered by the owner 2026-12-16: outside the freeze, as built.**
3. **Should a cash purchase over an amount need approval,** as a purchase order over its
   limit does? **Answered by the owner 2026-12-16: no approval, any amount, as built.**
4. **Who buys for cash in a real database?** Built for the test data as §6.
   **Answered by the owner 2026-12-16: as §6, for a real database too.**

## Verification

- pgTAP `280_cash_purchases_test.sql`: recording, refusals, lots, who may, reversal, the day,
  and the guards.
- db-check: the guards exist, every receipt is an order's or a cash purchase's, and the two
  routes answer an overlapping retry as a retry.

## Step 1 addendum (2026-12-16): the database layer

Migration `20261216001500_cash_purchases.sql` (0034), seed grants in `0030` and `0035`,
pgTAP 280, and db-check's `cash-purchase-guard-triggers-exist`,
`cash-purchases-match-their-stock` and the widened `purchase-receipts-match-their-orders`.
Built under D1 to D3. No CAP-P07 dependency is declared, as purchase orders declare none: the
routes ask stock's and suppliers' rights themselves, and a dependency would stop stock being
hidden while cash purchases are open.

## Step 2 addendum (2026-12-16): the edge

The `cash-purchases` edge function (`supabase/functions/_shared/cash-purchases.ts`) serves
0034's five routes:

| Route | Calls |
|---|---|
| `GET /cash-purchases?facility_id&from&to` | `erp.cash_purchases()` |
| `GET /cash-purchases/day?facility_id&day` | `erp.stock_day()` |
| `GET /cash-purchases/{decision_id}?facility_id` | `erp.get_cash_purchase()` |
| `POST /cash-purchases` | `erp.record_cash_purchase()` |
| `POST /cash-purchases/{decision_id}/reverse` | `erp.reverse_cash_purchase()` |

- **A purchase names its facility.** `facility_id` is required and `null` is a 400, as for
  every stock write.
- **A line carries on only four things:** its pack; its quantity as decimal text; what was
  paid, as a whole JSON number of halalas; and, where given, the label's expiry as a
  `'YYYY-MM-DD'` day. Anything else on a line is dropped. An amount sent as text or as a
  fraction is a 400, never guessed at.
- **The reversal names its purchase only in the path.**
- **Periods and days are never defaulted.** A period is two calendar days, as the reports'
  are. The day is one calendar day, never "today": the console works today out in the
  facility's time zone.
- **A retry is 409 `already_recorded` on `stock_decision_pkey`.** A cash purchase and its
  reversal are stock decisions, posted under the id the console minted.
- **Totals come back as whole halalas; quantities and days as text.**

Tests: Node, in `_shared/test/cash-purchases.test.ts`. Deno, in
`_deno/test/cash-purchases.test.ts`: every route runs as `erp_edge` in a transaction that is
then rolled back. A BR-001 cashier is refused, both reading and buying.

## Step 3 addendum (2026-12-16): the console

Four pages in `apps/console/src/screens/CashPurchases.tsx`, their logic in
`apps/console/src/cash-purchases.ts`:

- **Cash purchases** (Purchasing menu, `#cash_purchases`): a month's purchases at the
  warehouse or factory worked at, newest first, with supplier, slip, lines, total and
  whether it was reversed. The entry asks read on cash purchases, suppliers and items, as
  every 0034 purchase read does.
- **Record a cash purchase** (`#cash_purchases/new`): an active supplier found by code or
  name; lines of any active pack of any active item, each with its quantity, what was paid
  for the whole line in riyals and, only where typed, the expiry on its label. The total is
  added in BigInt from the halalas. The moment is now or stated, as every stock form's. No
  VAT rate is typed (§3). It is offered only with write on cash purchases and on stock.
- **One purchase** (`#cash_purchases/{id}`): its facts, its lines with the lot each began,
  a link to its stock movement, and **Reverse**, with a reason and, for one who holds it,
  the override when stock would go below zero.
- **Daily sheet** (Inventory menu, `#stock_day`): one day at the place worked at, per item
  opening, what moved by kind and closing, exactly as 0034 answers. Its entry asks read on
  stock and items. "Today" is Riyadh's calendar day; the page adds nothing up.

Nothing is offered organisation-wide, at a branch or at an office. No route names a facility
or a day. Each 0034 refusal, and the three lot-expiry refusals a receipt line can meet, is
worded in English and Arabic. The console does not know which items have a lot rule, so the
expiry field is on every line and 0029's seam answers by name if it is missing or not wanted.
Module 14's lots screens may later show it only where needed.

Tests: `apps/console/test/cash-purchases.test.ts`, and the shared write-lifecycle checks in
`write.test.ts` now cover this page.

## Owner answers (2026-12-16)

- **Question 1, VAT (pack question A):** the amount paid per line, VAT included where the
  slip shows it; no rate is typed. As built; nothing changes.
- **Question 2, the payment freeze (pack question B):** recording what was paid stays outside
  the freeze; it pays, settles and reconciles nothing. As built; nothing changes.
- **Question 3, approval (pack question C):** no approval; whoever may buy records any amount,
  within 0034's caps, and it moves stock at once. As built; nothing changes.
- **Question 4, who (pack question D):** the factory manager at the factory, the warehouse
  manager at a warehouse and the administrator anywhere record; the general manager and the
  accountant read only. As the test data; a real database is switched on the same way.
- **The expiry field (pack question E):** it stays on every line for now, and 0029's seam
  answers by name when an item needs one or takes none. Showing it only for items with a lot
  rule is revisited when module 14's lots screens exist.
- **Where it is switched on (pack question F):** nowhere yet. After the staff session,
  `procurement.cash_purchases` stays hidden in every real database until the owner names
  where and for whom; the test data alone opens it. No code changes: the capability is
  hidden until a decision opens it.

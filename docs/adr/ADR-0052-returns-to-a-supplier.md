# ADR-0052 — Returns to a supplier, against the receipt the goods came in on

- **Status:** Proposed. One stock kind, two tables, one route, two reads; no new capability
- **Date:** 2026-12-16
- **Requirements:** PRC-006 · INV-006 · INV-007 · PRG-014
- **Related:** ADR-0029 · ADR-0032 · ADR-0037 · ADR-0042 · ADR-0050 ·
  `supabase/migrations/20261216004200_supplier_returns.sql` (0042) · `supabase/tests/420_supplier_returns_test.sql` ·
  `apps/console/src/purchase-orders.ts`

## Context

The warehouse let a storekeeper send damaged or wrong goods back to the supplier and kept a
running "returned" figure the accountant used to ask the supplier for credit. Gap 39 of the
feature comparison; Wave 2 of `docs/program/feature-gap-plan.md`. In the ERP a receipt can only
be reversed whole (0023), which says the goods never arrived: wrong for goods that did arrive,
were held, and then went back in part.

## Decision

1. **A new stock kind, `supplier_return`**, always out, posted through 0020's seam as it stands.
   `erp.post_stock()` is replaced from 0029's latest copy with two words added: the kind, and the
   kind among those the stock route may reverse. Its lots are drawn first expiry first out, as
   every outward movement is (ADR-0037 §2). It is costed out at the average by 0033's pull,
   unchanged (ADR-0042 C1).
2. **Bound to its receipt.** `erp.supplier_return` names the receipt, its order and supplier;
   each `erp.supplier_return_line` names the receipt line and is bound by key to that line's pack
   and to its own ledger line. Both are written once, guarded by triggers that bind the owner.
3. **Never more than came in.** `erp.return_to_supplier()` takes, per line, a receipt line's
   number and a quantity in that line's pack. A line may send back no more than it brought in
   less returns not reversed (`supplier_return_within_receipt`), checked under the receipt's
   advisory lock, so two returns cannot together pass it. Gates: purchase orders write and stock
   write at the facility, and read on purchase orders, suppliers and items, since a return names
   all three. Both reads below also ask read on suppliers and items. A reversed receipt has
   nothing to send back.
4. **A receipt is not reversed while a return of it stands.** 0023's
   `erp.reverse_purchase_receipt()` is replaced word for word, adding the same lock and the
   refusal `purchase_receipt_has_supplier_returns`: reversing would take out goods already gone.
   Reverse the return first.
5. **Reversed from the stock route**, as a write-off is: a return was a decision at the
   warehouse, not the order's, so `erp.reverse_stock_decision()` takes it unchanged.
6. **The order stays received.** What an order has received is its receipts not reversed; a
   return does not reopen its lines. Goods sent back are a credit, not something still to come.
   Ordering again is a new order.
7. **What the supplier owes back** is read, never kept: `erp.supplier_returns()` gives each
   return in a period with `round(quantity × the order line's price)`, before VAT, in whole
   halalas. A reversed return is listed, marked, and owes nothing.

## Consequences

- `db:check`: `supplier-returns-match-their-stock`, `supplier-return-guard-triggers-exist`, a
  retry probe, and two two-session races (two returns over a line; a receipt reversed during a
  return). pgTAP 420. Losses at cost (ADR-0050) do not count a return: the supplier bears it.
- Console: "Send back" on each receipt the person may reverse, and a Returns view under
  Purchase orders with the month's total owed back.

## Open question

**Q1. Should a return ask the supplier for VAT too?** Built as: the credit is shown before VAT,
as the order line's price is. A supplier credit note is payables' (Wave 5) to record.

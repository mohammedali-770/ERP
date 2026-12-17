# ADR-0301 — A purchase approval limit counts the day's orders to one supplier together

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17, under owner answer Q4 ("take his rules"). Nothing new to switch on: it goes with
  purchase orders.
- **Date:** 2026-12-17
- **Requirements:** PRC-004 · PRC-001
- **Related:** ADR-0032 (P3) · `supabase/migrations/20261219500100_supplier_day_limit.sql` ·
  `supabase/tests/3010_supplier_day_limit_test.sql` · `docs/program/feature-gap-plan.md`

## Context

ADR-0032 P3 approves an order when it is raised if the facility has a limit, the order before VAT
is within it, and the limit was set by someone other than whoever raises the order. Each order was
judged alone, so two orders of 3,000.00 to one supplier against a 5,000.00 limit were both approved:
splitting an order got round the limit.

The Spicy Meal ERP judges the limit against everything placed with that supplier that day and still
on order. The owner chose on 2026-12-17 to take his rules where the two systems differ.

## Decision

1. An order is approved when raised only if its subtotal before VAT, **plus the subtotals of every
   order this facility has pending or approved from the same supplier on the same business day**, is
   within the limit. Everything else about P3 stands: the limit is the facility's, before VAT, and
   one its raiser set approves nothing.
2. Pending orders count, as his do: an order waiting for approval is on order. A rejected or
   cancelled one no longer counts; a closed one no longer counts.
3. The business day is the one the order's number carries, in the facility's time zone.
4. The judgement is made under the facility's numbering lock, which every raise there takes, so two
   halves raised at once see each other. 0023 judged before taking that lock; the day's other orders
   are only stable under it.
5. Orders already approved are not reopened; the rule applies to orders raised from 0301 on.

## Consequences

- db-check's `purchase-orders-match-their-decisions` still holds: an order approved by a limit is
  within it on its own, as every order this approves is.
- The console words the approval and the limit's hint to say the day's orders count together; the
  Settings page no longer lists the supplier-day limit as "Soon".
- An order fully received the same day still counts until closed. His system left it out; ours
  keeps the simpler rule, which can only send more orders to an approver, never fewer.

# ADR-0305 — A payment request paid in parts

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with payment requests.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004
- **Related:** ADR-0061 (payment requests) · ADR-0062 (payment changes) · ADR-0064 (supplier
  statements) · `supabase/migrations/20261219500500_payment_parts.sql` ·
  `supabase/tests/3050_payment_parts_test.sql` · `apps/console/src/payment-parts.ts`

## Context

ADR-0061 marks an approved request paid once, whole. The Spicy Meal ERP pays a due payment "in
part or in full", never more than is owed, and shows what was paid and what is left. A supplier
paid in two transfers, or rent paid in two cheques, had to wait until the last one to be recorded.

## Decision

1. **A part is its own record, written once.** `erp.payment_part` holds the amount, the day it
   was paid, the way (bank transfer, cheque, cash), an optional reference and note, who and when.
   A part recorded by mistake is voided in `erp.payment_part_void`, with why; neither is changed,
   deleted or truncated, binding the owner too.
2. **Only on an approved request, by whoever marks payments paid**, never more than is left, on a
   day not after today and not before its invoice. The CFO approves the whole request as before
   and records no part. Nothing is sent anywhere: a part is a record of money paid by hand, as
   ADR-0061's paid is (the payment freeze, CLAUDE.md §6).
3. **The part that pays what is left marks the request paid**, through 0051's own
   `erp.mark_payment_request_paid()`, on that part's day, way and reference. So proofs, the bell,
   the calendar and budgets work unchanged. The rest of a request can also still be marked paid
   whole; the console offers only parts once one stands.
4. **A part counts in its round.** Each part keeps the request's decision in force when it was
   recorded (its approval). A payment taken back (ADR-0062) starts a new round, so the earlier
   parts no longer count and the request is paid again from nothing, as a payment paid again
   starts its proofs afresh.
5. **An approved request with a part standing is not cancelled**; its parts are voided first.
6. **What an invoice has been paid by a day** (0054's `erp.supplier_invoice_paid()`, read by
   supplier statements) counts each part on its own day, and a request paid whole the rest of it
   on the day it was marked paid.

## Consequences

- `db:check`: `payment-part-guard-triggers-exist`, `payment-parts-hold-together`, and retry probes
  for `record_payment_part` and `void_payment_part`.
- Edge: `GET|POST /payment-requests/{id}/parts` and `POST /payment-requests/{id}/parts/{part_id}/void`;
  a part states `part_id`, `amount_minor` as a whole JSON number more than nothing, `paid_on` as
  calendar text, `method`, and `reference` and `reason` with `null` for none; a void states its
  `reason`; a retry is answered on `payment_part_pkey` or `payment_part_void_pkey`.
- Console: the request page lists its parts with what was paid and what is left, in BigInt, and
  offers Pay a part and Void through the shared write lifecycle; every 0305 refusal is worded in
  both languages (`apps/console/test/payment-parts.test.ts`).

# ADR-0303 — A payment request split across cost centres

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with payment requests.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004
- **Related:** ADR-0061 (payment requests) · ADR-0066 (categories and cost centres) · ADR-0067
  (budgets) · `supabase/migrations/20261219500300_payment_split.sql` ·
  `supabase/tests/3030_payment_split_test.sql` · `apps/console/src/payment-split.ts`

## Context

ADR-0066 gave every payment request one cost centre. The Spicy Meal ERP charges a payment to one
cost centre or splits it across several, by percentage or by amount, and its reports and budgets
count each part where it falls, so a shared bill (rent of a building two departments use, a
contractor who worked for two branches) is not charged to one of them whole.

## Decision

1. **A split is its own decision on a request.** `erp.payment_split_decision` (append-only) records
   a split set, with its parts, or cleared back to the request's one cost centre; who, when, why.
   The parts, `erp.payment_split_share`, are written once with their decision.
   `payment_request.split_decision_id` names the split in force, null for none. The request as
   raised stays fixed (ADR-0061 §2): its own cost centre is kept and is where the whole payment
   goes back to when a split is cleared.
2. **Only while the request waits for approval**, by whoever holds write on payment requests
   (the accountant), against the split read. The CFO approves the split with the payment; an
   approved, paid, rejected or cancelled request's split does not change.
3. **Only amounts are kept.** 2 to 30 active cost centres, each once, each more than nothing,
   adding up to the request's amount exactly. A percentage is the console's to turn into
   halalas, in BigInt by largest remainder, so nothing is rounded twice and the parts always add
   up. His system kept the percentages and worked the halalas out on every read.
4. **Budgets count each part where it falls.** `erp.budget_spent()` and `erp.budgets()` read
   `erp.payment_request_slices()` — the parts of a split request, else its one cost centre — so a
   split payment is never counted twice nor whole against one centre. The CFO's warning on a
   request adds up each part against its own cost centre's budget.
5. **His standing split on a recurring payment is not built yet.** A request a recurring payment
   raises is split like any other while it waits.

## Consequences

- `db:check`: `payment-splits-match-their-decisions`, `payment-split-guard-triggers-exist`, the
  log found by name, and a retry probe for `set_payment_split`.
- Edge: `GET|POST /payment-requests/{id}/split`; a part carries on only its `cost_centre_id` and
  `amount_minor`, a whole JSON number more than nothing; a retry is 409 on
  `payment_split_decision_pkey`.

# ADR-0062 — Payment changes: adjustments and payments taken back, only as the CFO approves

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6) and ADR-0061's CFO. The
  questions at the end are the owner's to answer before the capability is switched on
- **Date:** 2026-12-16
- **Requirements:** FIN-009 · PRC-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0060 · ADR-0061 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216005200_payment_changes.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 4)

## Context

Wave 5's step 4, gap 64. The old payments system kept credit notes, discounts, penalties and
extra charges against what was to be paid, each with its reason, and "accounts cannot change
amounts, reverse payments or add a new recurring payment on their own. They ask with a reason
and the CFO approves or rejects." The ERP had neither: an invoice was paid at its printed total,
and a request marked paid by mistake stayed paid.

The same gap's repeated-payment warning is the owner's to shape first (a card asked on
2026-12-16) and lands in its own addendum.

## Decision

### 1. A payment change is asked, and the CFO decides it

A **payment change** is asked by someone holding write on payment requests (the accountant),
with a reason, and approved or rejected by someone holding approve who did not ask it: the CFO
alone, as for payment requests (ADR-0061). Whoever asks may cancel it while it waits. It is
carried under `finance.payment_requests`: the same people raise requests, approve them and ask
for changes, and that capability is already hidden (F6).

`requested → approved`; `requested → rejected`; `requested → cancelled`. Every step is a
decision with a reason (F2); the change is fixed as asked, binding the owner too.

### 2. Two kinds

- **An invoice adjustment** on a matched or approved invoice: a credit note, a discount or a
  penalty takes an amount off; an extra charge adds one. Approved, it changes the invoice's
  **amount to pay** — its total as printed, plus extra charges, less the rest — which payment
  requests are raised against from then on. The invoice is never rewritten: it keeps its total
  and its check, and the adjustment sits beside it.
- **A payment taken back**: a request marked paid by mistake returns to approved, as if the
  mark had not been made, so it is marked paid again correctly or cancelled. The request's own
  log records it as `request_unpaid`, under the decision id of the CFO's approval, by the CFO.
  Nothing is refunded and no bank is told (F3): it is a mark taken back. A request's guard
  allows that one step back, paid to approved, and no other.

A request's **amount** is still changed only by cancelling it and raising another, which the CFO
approves again (ADR-0061). A recurring payment, gap 47, will be a third kind in its own step.

### 3. A reduction never undercuts what is asked

A reduction never takes the amount to pay below what the invoice's standing requests already
ask. It is checked when asked, and again when approved, under the invoice's row lock — the lock a
request raised takes — so an approval and a request raised over one invoice, or two approvals,
are one after the other. An increase is never held back by what is requested.

## Consequences

- **The amount to pay is read, never kept**: `erp.supplier_invoice_payable()` adds the approved
  adjustments to the total each time, so no stored figure can drift from its decisions.
- **What is left to request** (`supplier_invoices_to_pay`, `raise_payment_request`) is read
  from the amount to pay; the list still shows the total as printed.
- **Wave 6's books** will post an approved adjustment and a payment taken back; nothing here
  books either.
- **Nothing rings the bell yet.** A change waiting for the CFO is listed; reminders come with
  the payments dashboard (gap 48).

## Questions before switch-on

1. **Which adjustments reduce and which add?** Built: a credit note, a discount and a penalty
   reduce what is paid; an extra charge adds.
2. **Should a change also carry a document** (the credit note itself)? Built: no; documents
   come with gap 73.

## Verification

- pgTAP `520_payment_changes_test.sql`: the amount to pay under each kind, nothing before
  approval, reductions checked when asked and when approved, who asks and who decides, a
  payment taken back and marked paid again, the reads, and the guards.
- db-check: `payment-change-guard-triggers-exist`, `payment-changes-match-their-decisions` and
  the widened `payment-requests-match-their-decisions` (asked of the seed and again after the
  probes), the log under `every-decision-log-is-append-only`, the two routes' overlapping
  retries for both kinds, and the race of §3.

## Addendum, 2026-12-16: step 2, the changes on the payment-requests edge function

The changes travel on the payment-requests function (ADR-0061's step 2), under `/changes`, since
they share its capability and its people: `GET /changes` (filtered by `state` and `invoice`,
paged by `before`), `GET /changes/{id}`, `POST /changes`, and `POST /changes/{id}/approve`,
`/reject` and `/cancel`.

- **The kind says which fields are read.** `change_kind` is `invoice_adjustment` — with
  `supplier_invoice_id`, `adjustment` and `amount_minor`, a whole JSON number of halalas more
  than nothing — or `payment_reversal`, with `payment_request_id`. Any other kind is a 400
  naming `change_kind`; the other kind's fields are dropped, never passed. Whether an
  adjustment's kind is one is 0052's to say.
- **The decision is the path**, as for a request: no body names a kind, a state or another change.
- **A retry** is 409 `already_recorded` on `payment_change_decision_pkey`.
- Verified by the Node tests (`supabase/functions/_shared/test/payment-requests.test.ts`) and the
  Deno test, which asks a discount and a payment taken back as the accountant and approves both as
  the CFO, end to end, rolled back.

## Addendum, 2026-12-16: step 3, the console's payment change screens

Under the payment requests entry (Finance), organisation-wide only, as every finance screen:

- **Payment changes** (`#payment_requests/changes`), linked from the requests list: every
  change, newest first, filtered by state; the CFO opens on what waits for them.
- **Ask for an adjustment** (`#payment_requests/changes/new`, or `/new/{invoice}` from a matched
  or approved invoice's page): the adjustment's kind, an amount typed in riyals and read into
  whole halalas by its digits, and a reason.
- **Ask to take this payment back**, on a paid request's page, for whoever holds write.
- **One change** (`#payment_requests/changes/{id}`): what it asks, the invoice's total, amount
  to pay and what is requested, the request it takes back, and its history. Approve and reject
  are offered only on a waiting change someone else asked, to whoever holds approve; cancel to
  whoever holds write.

A lost write is retried only as first sent, and known by its own change id (write.test.ts).
Verified by `apps/console/test/payment-changes.test.ts`. The Arabic strings await native review.

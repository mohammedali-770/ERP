# ADR-0061 — Payment requests: the CFO approves, and a payment is marked paid by hand

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). The CFO's role and the
  single approval are the owner's answers of 2026-12-16; the questions at the end are the
  owner's to answer before the capability is switched on
- **Date:** 2026-12-16
- **Requirements:** FIN-009 · PRC-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0005 · ADR-0060 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216005100_payment_requests.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 3)

## Context

Wave 5's second step (gap 68). The warehouse raised a payment request for an invoice, had it
approved by its general manager or administrator, and marked it paid by rewriting the row.
Nothing stopped the person who raised a request from approving it, nor a request, or two, for
more than the invoice was worth, nor an invoice being voided once a payment stood on it.

ADR-0060 asked who the CFO is and above what amount a payment needs a second approval. The
owner answered both on 2026-12-16: **a new CFO role**, and **no second approval: the CFO
alone approves every payment request, at any amount**.

## Decision

### 1. A request pays one invoice

A payment request names one supplier invoice, matched or approved, and an amount in whole
halalas (F1). An invoice may be paid in parts, by several requests, but its **standing**
requests (requested, approved or paid) never ask for more than its total. A rejected or
cancelled request asks for nothing, so what it asked for may be requested again. The supplier
is the invoice's, held by a key. The day to pay by is the invoice's due day unless one is
stated.

The plan's "one or more invoices" is built as one invoice per request: a supplier paid for
several invoices at once is several requests, each approved on its own (question 1).

### 2. The lifecycle

`requested → approved → paid`; `requested → rejected`; `requested` or `approved → cancelled`.
Every step is a decision with a reason (F2), and the projection's state moves only forward,
refused by a trigger that binds the owner too. A request is never deleted.

- **Approve and reject** need `approve`, and are refused to the person who raised the request,
  the administrator included (PRC-004, F5).
- **Cancel** needs `write`: the accountant withdraws a request, before or after approval, so
  long as it is not paid.
- **Marked paid** needs `write`, and only an approved request is marked. It states the day it
  was paid (not after today in Riyadh, not before the invoice's date), how (bank transfer,
  cheque or cash) and the reference on it where there is one. **Nothing is sent anywhere**
  (F3, `CLAUDE.md` §6): the money leaves by hand, and the ERP records that it did.

An invoice that a standing request names is **not voided**: a trigger on the invoice refuses
it, so no route can get past it. Cancel the request first.

### 3. Two at once

Two requests raised at once over one invoice each see the other: the route takes the invoice's
row lock before it reads what is requested, so the second waits and is refused
`payment_request_more_than_left`. A void waits on the same lock. A retry of any of the three
routes is answered on `payment_request_decision_pkey`. db-check proves the race with two real
sessions, and each retry.

### 4. Who

A new capability, `finance.payment_requests`, registered hidden (F6), with `read`, `write`
(raise, cancel, mark paid) and `approve` (approve, reject). Every route also asks read on
supplier invoices and suppliers at the organisation (F4).

A new role, **`cfo`** ("Chief financial officer", المدير المالي), is made by the migration,
because a real database needs it as much as the administrator. It holds `read` and `approve`
on payment requests and `read` on supplier invoices, purchase orders, suppliers and items. It
holds no `write`: the CFO raises nothing, so never approves their own. The administrator is
granted all three, as every module's. The test data gives the accountant read and write, the
general manager read, and seeds one CFO (…0950, employee 1050) organisation-wide.

## Consequences

- **No second approval.** The CFO's approval is final at any amount (the owner, 2026-12-16).
  A threshold would be a further decision kind, not a change to this one.
- **Paid is a record, not a transfer.** Wave 6's books will post a paid request; nothing here
  reconciles it with a bank, which comes with the statement import (Wave 6, gap 72).
- **A receipt reversed after payment** is not undone here. The invoice keeps its check
  (ADR-0060 question 5), and the request what it paid.
- **No signature print yet.** The console's step prints the approved request.
- **Nothing rings the bell yet.** A request waiting for the CFO is listed; reminders come with
  the payments dashboard (gap 48).

## Questions before switch-on

1. **Is one invoice per request right?** Built: yes; several invoices are several requests.
2. **Who raises requests and marks them paid?** Built for the test data: the accountant.
3. **May an approved request be cancelled?** Built: yes, by whoever holds write, until it is
   marked paid.
4. **Which ways of paying are recorded?** Built: bank transfer, cheque and cash.

## Verification

- pgTAP `510_payment_requests_test.sql`: who holds what, raising within what is left and its
  refusals, the CFO's approval and self-approval, cancelling, marking paid and its refusals,
  the invoice not voided under a request, who may read, the reads, and the guards.
- db-check: `payment-request-guard-triggers-exist`, `payment-requests-match-their-decisions`
  (asked of the seed and again after the probes), the log under
  `every-decision-log-is-append-only`, the three routes' overlapping retries, and the race of
  §3.

## Addendum, 2026-12-16: step 2, the payment-requests edge function

The nineteenth edge function, `payment-requests`, puts 0051's three write routes and three reads
over HTTP, as `supplier-invoices` does 0050's:

| Route | Calls |
|---|---|
| `GET /payment-requests?state=&before=&limit=` | `erp.payment_requests()` |
| `GET /payment-requests/invoices` | `erp.supplier_invoices_to_pay()` |
| `GET /payment-requests/{id}` | `erp.get_payment_request()` |
| `POST /payment-requests` | `erp.raise_payment_request()` |
| `POST /payment-requests/{id}/approve`, `/reject`, `/cancel` | `erp.decide_payment_request()` |
| `POST /payment-requests/{id}/paid` | `erp.mark_payment_request_paid()` |

- **The actor is the token's person** (ADR-0025); no body or query names one.
- **The decision is the path.** Four paths, so no body names a kind or a state, and the request
  decided is named only in the path. No path sends money: `/paid` records a payment made by
  hand, and there is no route to a bank or a provider (F3).
- **An amount is a whole JSON number of halalas, more than nothing** (F1). Text, a fraction, 0
  or more than a safe integer is a 400 naming the field.
- **What is stated is stated.** `pay_by` is a calendar day or `null` for the invoice's due day,
  and `reference` is text of up to 64 characters or `null` where there is none. Either one
  missing is a 400, never read as the other.
- **Organisation-wide** (F4): a `facility_id` sent anywhere is never passed on.
- **A retry** is 409 `already_recorded` on `payment_request_decision_pkey`. A request id raised
  again under another decision is 409 `conflict` on `payment_request_raised_once`.

Verified by the Node tests (`_shared/test/payment-requests.test.ts`) and the Deno test, end to
end, against a local database. The Deno test raises part of a matched invoice and refuses more
than is left. It shows that the accountant cannot approve, then the CFO approves and the
accountant marks the request paid. It reads the list and history in halalas, then asks for the
rest and cancels it.

## Addendum, 2026-12-16: step 3, the console's payment request screens

Under Finance, **Payment requests**, hidden with its capability. Its routes are
`#payment_requests`, `#payment_requests/new` and `#payment_requests/{id}`. It is read only
organisation-wide (F4): at a facility the page asks you to choose the organisation.

- **The list** is newest first and can be filtered by state. Someone who can approve but not
  raise, such as the CFO, opens on the requests waiting for approval.
- **Request payment** first lists the invoices with something left to request. Once one is
  chosen, the amount starts at what is left and the pay-by day at the invoice's due day. The
  amount is typed in riyals and read into halalas by its digits. It is refused before sending
  if it is more than is left, and 0051 checks it again under the invoice's lock.
- **One request** shows the invoice it pays, the amount and the pay-by day. Its history shows
  each payment's day, way and reference. What it offers:
  - **Approve and reject** appear only on a waiting request that someone else raised, and only
    to someone who holds approve.
  - **Mark paid** appears only on an approved request, to someone who holds write. It records
    the day, the way (bank transfer, cheque or cash) and the reference. Nothing is sent
    anywhere (F3).
  - **Cancel** appears until the request is paid.
- A lost write is known by its own id, as on every page.
- **Not yet**: the printed request for signature (gap 68's print). It comes with the print
  module's next change.

New Arabic strings (`pay_*`, `rule_pay_*`) await native review.

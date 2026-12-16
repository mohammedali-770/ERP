# ADR-0063 — Possible repeated payments: an invoice like another is approved for payment only once checked

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6) and ADR-0061's CFO. The
  rule for what counts as a possible repeat is the owner's (2026-12-16, on a card)
- **Date:** 2026-12-16
- **Requirements:** FIN-009 · PRC-004 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0062 · invariants I-6, I-7 ·
  `supabase/migrations/20261216005300_payment_repeat_check.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 4)

## Context

Wave 5's step 4, gap 64, its second part. The old payments system stopped "a repeated
payment", and only the CFO could save it anyway, with a reason. ADR-0062 built the gap's
adjustments and payments taken back and left this warning for the owner to shape.

A repeated invoice *number* is already refused outright: 0050 keeps one standing invoice per
supplier and normalised number (ADR-0060 §3). What it cannot see is the same bill entered
under another number, or billed twice by the supplier.

## Decision

### 1. What a possible repeat is

The owner chose, on 2026-12-16: another invoice from the **same supplier** for the **same
total**, dated within **30 days** either side, that is not rejected or voided. Two such
invoices may both be real; the ERP cannot tell, so it says so and asks.
`erp.supplier_invoice_possible_repeats()` answers them, read when asked, never kept.

### 2. The stop is the approval, and the approval records what was checked

The CFO alone approves a payment request (ADR-0061). An approval of a request whose invoice
has a possible repeat is refused (`payment_request_possible_repeat`, naming the invoices)
unless it states that the repeat was checked. `erp.decide_payment_request()` takes a new
argument, `p_repeat_checked`, stated on every approval and never read as no
(`payment_request_repeat_check_is_stated`). The approval keeps, in `repeats_checked`, the
invoices it was checked against, so the log shows what the CFO saw; its reason, which every
decision states already, is the "why it was saved anyway". Only an approval may keep them (a
check on the log, binding the owner too).

Raising, rejecting and cancelling are not stopped. The accountant sees the flag where they
choose an invoice to pay; the CFO decides.

### 3. What is read at the moment

The approval reads the invoices recorded and committed when it is made. An invoice recorded
during the approval is not seen by it; its own request's approval then sees this one, so the
pair is still checked once. No lock is taken for it.

### 4. Where it shows

`erp.supplier_invoices_to_pay()` and `erp.get_payment_request()` answer `possible_repeats`
beside each invoice and request; the request's history answers `repeats_checked` on its
approval. The console marks a possible repeat in the list of invoices to pay, warns on the
request page with a link to each invoice, and asks the CFO to tick "I checked these invoices"
before an approval is sent. Nothing else changes: no new capability, still hidden (F6).

## Consequences

- An approval sends `repeat_checked`; an edge or console that leaves it out is refused, never
  read as unchecked.
- `db:check`'s `payment-requests-match-their-decisions` also asks that every invoice an approval
  checked is one of its supplier and total within 30 days.

### Step 2 addendum — the edge

`POST /payment-requests/{id}/approve` takes `repeat_checked` as a JSON boolean; missing, `null`
or text is a 400 naming it. Reject and cancel take none and pass false, which 0053 does not
read. The reads pass `possible_repeats` as 0053 answers them.

### Step 3 addendum — the console

`decideRequestBody()` says yes only on an approval, and the screen sends yes only where a tick
was asked and given (`needsRepeatCheck()`); both refusals are worded in both languages.

# ADR-0065 — Recurring payments and the payables calendar: rent and the like raise their own requests

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). How a recurring payment
  becomes payable, and who sets one up, are the owner's (2026-12-17, on two cards)
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0062 · ADR-0063 · ADR-0103 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216005500_recurring_payments.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 5, gap 73)

## Context

Wave 5's step 5, first part: gap 73, "payables calendar, recurring and due payments"
(`FIN-009`). The warehouse kept rent, subscriptions and other standing payments in a
spreadsheet beside it. Nothing said one was due, and nothing showed in one place what falls due
when.

The owner was asked two questions, one card each, on 2026-12-17:

1. **How does a recurring payment become payable?** It raises a payment request **by itself**
   on its due day, with no supplier invoice, and the CFO approves each one as any other request.
2. **Does setting one up need the CFO's approval?** **No.** Whoever holds write on payment
   requests (the accountant) sets one up, changes it and retires it; approving each request it
   raises is enough.

## Decision

### 1. A recurring payment is a record of decisions

`erp.recurring_payment_decision` holds every decision, each row stating the whole recurring
payment as it then stood (as maintenance schedules do, ADR-0111): a supplier (a landlord is
registered as a supplier, so a request, a statement and the calendar name it as every other
payee), a title, an amount in whole halalas (F1), every 1 to 12 months, the next due day, an
optional last day, active or retired, and who last set it. Kinds: `recurring_set`,
`recurring_raised`, `recurring_retired`. `erp.recurring_payment` is its projection. The payee
and currency never change; a retired one stays retired; nothing is deleted, binding the owner
too.

Occurrences are counted **from the start**, `starts_on + n × every_months`, so 31 January
monthly falls on 28 February and again on 31 March; setting it again starts counting from its
new next due day. Setting is against the decision read (`recurring_payment_stale`), only for an
active supplier, and the next due day is not before Riyadh's today nor on or before a day it has
already raised (`recurring_payment_occurrence_raised`), so a change never makes the sweep raise
an occurrence twice.

### 2. The sweep raises requests when payables are read

Due days arrive with the calendar, not with a write. The payables reads
(`erp.payment_requests()`, `erp.recurring_payments()`, `erp.get_recurring_payment()`,
`erp.payables_calendar()`) sweep first, under an advisory lock they only try, as the bell
sweeps lots (ADR-0037) and maintenance its schedules (ADR-0111): no timer, no pg_cron. Each
occurrence due by today in Riyadh and not after the last day raises **one** payment request,
raised by whoever last set the recurring payment, for its amount, to be paid by its due day,
with a `recurring_raised` decision naming it. A missed month is still owed, so two months
unread raise two. Unique on (recurring payment, due day): an occurrence is raised once.

### 3. A payment request stands on an invoice or an occurrence

0051 tied a request to one invoice. A request now stands on **exactly one** of a supplier
invoice or an occurrence (`payment_request_stands_on_one`). Every read that joined the invoice
is widened to an outer join, and so is the bell's approval line (`erp.list_notifications()`,
which names the request by its invoice's number or, here, the recurring payment's title). That
widening is its own migration, `20261217004000_recurring_payments_on_the_bell.sql` (0150), since
it must sort after 0094, which recreates the bell: **a later migration replacing
`erp.list_notifications()` must keep those outer joins.** A payment
taken back (ADR-0062) may name a request with no invoice; an adjustment still names an invoice.
The repeat check (ADR-0063) answers nothing for a request with no invoice, since an occurrence
is raised once.

The CFO approves a raised request as any other (ADR-0061): the person who set the recurring
payment raised it, so they cannot approve it.

### 4. The payables calendar is a read

`erp.payables_calendar(from, to)`, from up to but not including to, 1 to 366 days
(`payables_calendar_period`): invoices matched or approved by their due day with nothing
requested on them, requests waiting or approved by their day to pay, and occurrences of active
recurring payments not yet raised. Soonest first; a line before today is overdue.

### 5. What it does not do

Nothing is paid (F3): an approved request is still marked paid by hand. The supplier statement
check (ADR-0064) counts invoices only, so a recurring payment's requests are not in its
balance. No new capability: set under `finance.payment_requests` write, read under its read
(F6, still hidden).

## Consequences

- `db:check` holds the guards (`recurring-payment-guard-triggers-exist`), that every recurring
  payment equals its latest decision (`recurring-payments-match-their-decisions`, asked again
  after the probes), and widens `payment-requests-match-their-decisions` to a request raised
  by an occurrence. The retry probe sets and retires one.
- pgTAP `550_recurring_payments_test.sql` and `1500_recurring_payments_on_the_bell_test.sql`.

### Edge addendum

On the payment-requests function: `GET /payment-requests/recurring`,
`GET /payment-requests/recurring/{id}`, `POST /payment-requests/recurring` (a set, new or a
change) and `POST /payment-requests/recurring/{id}/retire`; `GET /payment-requests/calendar`
with `from` and `to` as calendar text, never defaulted. A set states `title`, `amount_minor`
and `every_months` as JSON integers, `next_due` as calendar text, and `ends_on`,
`expected_decision_id` and `reason` with `null` for none, never left out; a retirement states
its stamp and why. A retry is 409 on `recurring_payment_decision_pkey`.

### Console addendum

Payment requests > Recurring payments, and Payment requests > Payables calendar. The accountant
chooses an active supplier, then what it is, the amount in riyals, how often (every 1, 2, 3, 4,
6 or 12 months), the next due day and an optional last day; the next three due days are shown
as counted. A request a recurring payment raised is known by its title and links back to it.
The calendar defaults to Riyadh's today and the 30 days after it, groups by day and adds in
BigInt.

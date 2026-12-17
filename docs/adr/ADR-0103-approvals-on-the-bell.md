# ADR-0103 — Approvals on the bell: what waits for an approval, and the answer

- **Status:** Proposed. Built 2026-12-16 as recommended below; the owner answered A1 to A3 on
  2026-12-17: A1 and A3 as built, A2 the other way, built as 0230 (addendum below)
- **Date:** 2026-12-16
- **Requirements:** SUP-007 · IAM-006 · PRC-004 · PRG-014
- **Related:** ADR-0102 (people on the bell) · ADR-0030 (the bell) · ADR-0032 (purchase orders) ·
  ADR-0060 (supplier invoices) · ADR-0061 (payment requests) · ADR-0062 (payment changes) ·
  [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 7, step 3 ·
  `supabase/migrations/20261216009400_approvals_on_the_bell.sql` ·
  `supabase/tests/940_approvals_on_the_bell_test.sql`

## Context

Four records wait for someone's approval: a purchase order raised above its facility's limit, a
supplier invoice that differs from its order, a payment request, and a payment change. Until now
an approver learned of one only by opening its list, and the person who asked learned the answer
the same way. In the warehouse both were WhatsApp messages. Step 3's second part puts them on the
bell (ADR-0030), under a topic each person may turn off (ADR-0102 §4).

## Decision

### 1. Waiting tells whoever may approve it, never its asker

| Record | Waits when | Told | Where |
|---|---|---|---|
| purchase order | raised `pending` (over its limit, or no limit) | approve on `procurement.purchase_orders` at its facility | its facility |
| supplier invoice | recorded `pending` (it differs from its order) | approve on `finance.supplier_invoices` | organisation |
| payment request | raised | approve on `finance.payment_requests` | organisation |
| payment change | asked | approve on `finance.payment_requests` (0052 decides it under that right) | organisation |

Every active person who may approve, as `erp.assert_permitted()` would answer (the capability not
hidden, the permission granted), is told, never the asker: nobody approves what they asked
(PRC-004). An order approved within its limit as it was raised, and an invoice that matched its
order, wait for nobody and tell nobody.

### 2. The answer tells the asker, never whoever decided

An approval or a rejection tells whoever raised, recorded or asked the record. A cancellation, a
void, a close and a payment marked paid tell nobody: their asker made them, or nothing waits on
them.

### 3. References only

A row holds the decision it is about and the record's id; the bell reads the order's number, or
the invoice's, when it is read, never an amount (SUP-007). A line is shown only while the person
may read its record where it is read: an order at its facility (0023's reads), finance at the
organisation (0050's and 0051's reads). Finance lines name no facility, as finance is the
organisation's (ADR-0060 F4).

### 4. A topic of their own

`approvals` joins the topics of ADR-0102 §4, on unless turned off.

### 5. The seed tells nobody

`0080_purchase_orders.sql` holds the order producer off for its inserts, as every seed.

## Edge and console

The bell's rows carry `approval` (`{record, id, number}`, null on every other kind). The console
opens an order's line at its facility, switching as a stock line does, and a finance line
organisation-wide, offering "Work organisation-wide and open" where the person works at a facility,
since finance is read only there. Every kind is worded in English and Arabic.

## Questions for the owner (asked one at a time)

- **A1.** Should everyone who may approve be told, or only one approver chosen per facility? Built:
  everyone who may approve. **Answered 2026-12-17: everyone who may approve, as built.**
- **A2.** Should a payment request also tell its raiser when it is marked paid? Built: no, since the
  accountant who raises it also marks it paid. **Answered 2026-12-17: yes, tell the raiser** — built
  as 0230, below.
- **A3.** Should a waiting line disappear once someone else decides? Built: it stays, and opening it
  shows the record as decided. **Answered 2026-12-17: it stays, and opens as decided, as built.**

## Kept out

- WhatsApp, e-mail and SMS (Wave 10).
- Branch order approvals, already on the bell since 0032 (ADR-0034's bell addendum).

## Addendum 2026-12-17 — a payment marked paid tells its raiser (A2)

The owner answered A2: when someone other than its raiser marks a payment request paid, the raiser is
told. `supabase/migrations/20261218003000_payment_paid_on_the_bell.sql` (0230):

- adds the kind `payment_request_paid` to `notification_kind_is_known`, carrying every earlier kind,
  `delivery_loaded` (0190) included, so a fresh build keeps them all;
- replaces `erp.notify_payment_request_decision()`: a `request_paid` decision tells the request's
  raiser, never whoever marked it paid, with no facility, holding the paid decision and the request's
  id and never an amount. Marked paid by the raiser, it tells nobody;
- needs no other change: the source and topic rules already match `payment\_request\_%`, so the
  line rings under approvals, may be turned off with that topic, and `erp.list_notifications()`
  names the invoice it paid, as for an approval.

The console words it in both languages and opens it as any finance approval line, organisation-wide
(`apps/console/src/notifications.ts`, `i18n.ts`; `apps/console/test/bell-approvals.test.ts`).
`db:check`'s `approval-notifications-match-their-decisions` expects the line for every paid decision
made by someone else. pgTAP: `supabase/tests/2300_payment_paid_on_the_bell_test.sql`.

A later migration that rebuilds the kind check must carry `payment_request_paid` forward.

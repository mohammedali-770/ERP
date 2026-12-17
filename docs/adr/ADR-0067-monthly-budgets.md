# ADR-0067 — Monthly budgets by cost centre and expense category

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). What a budget is set on,
  who sets and approves it, what going over does and what counts as spent are the owner's
  (2026-12-17, on four cards)
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0066 · invariants I-6, I-7 ·
  `supabase/migrations/20261216005900_budgets.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 6, gap 46)

## Context

Wave 5's step 6 starts with gap 46, "monthly budgets". The warehouse had none: nothing told the
CFO that a payment would take a month past what was planned. Since ADR-0066 every payment request
names an expense category and a cost centre, so spending can be added up on both.

The owner answered four questions, one card each, on 2026-12-17:

1. **What is a monthly budget set on?** **Cost centre and category** — one figure a month for
   each pair (B1).
2. **Who sets it?** **Accountant sets, CFO approves** — a figure counts only once approved (B2).
3. **What happens when a payment would go over?** **Warn the CFO, still allowed** — a budget
   never blocks a payment (B3).
4. **What counts as spent?** **Approved or paid, by pay-by month** — every payment request
   approved or paid, in the month of its day to pay by (B4).

## Decision

### 1. A budget is a record of decisions (B1, B2)

`erp.budget_decision` (kinds `budget_proposed`, `budget_approved`, `budget_rejected`,
`budget_withdrawn`) states the figure each decision was about and the figure in force after it;
`erp.budget` is its projection, stamped, one row per month (named by its first day), category and
cost centre (`budget_key_once`). A budget holds `approved_minor`, the figure in force (null until
first approved), and `proposed_minor` with `proposed_by`, the figure waiting. A figure is whole
halalas, 0 to 10^13 (F1). Nothing is deleted, and a budget's month, category and cost centre never
change, binding the owner too.

`erp.propose_budget()` takes write on `finance.payment_requests` (the accountant): a new budget
names an active category and cost centre (0056's `assert_spend_is_named`), a change replaces the
figure waiting, each against the stamp read (`budget_stale`). Two first proposals of one key are
taken one after the other under an advisory lock. `erp.decide_budget()` approves or rejects the
figure waiting with approve (the CFO), never one the actor proposed (`budget_self_approval`), a
rejection saying why; whoever holds write may withdraw it. An approved figure stays in force while
a change waits.

### 2. Spent, and a request against its budget (B3, B4)

`erp.budget_spent(month, category, cost centre)` adds every payment request in state `approved`
or `paid` whose `pay_by` falls in the month. It is read, never kept, so a request approved,
cancelled or taken back counts as it now stands.

`erp.budgets(actor, month)` lists every budget of the month and every pair spent on with none,
each with what is spent. `erp.payment_request_budget(actor, request)` sets one request against
its month's budget: the figure approved (null where none is), what else is spent, and how far
over this request would take it. **Nothing refuses a request or an approval for going over**:
the warning is a read, shown to the CFO on the request page.

### 3. Who

Read with payment requests (read on `finance.payment_requests` and its reads), organisation-wide
(F4). No new capability: budgets are payables', and start hidden with them. The sidebar's planned
"Budgets" entry (`finance.budgets`) is replaced by a sub-page of payment requests.

## Consequences

- The payments dashboard (gap 48) and Wave 6's budget against actual can read
  `erp.budgets()` as it is.
- A month with spending and no budget is shown, so nothing spent is hidden by a missing figure.

## Edge addendum (2026-12-17)

`GET /payment-requests/budgets?month=` lists a month, stated as calendar text and never
defaulted; `GET /payment-requests/budgets/{id}` reads one with its history; `GET
/payment-requests/{id}/budget` sets a request against its budget. `POST /payment-requests/budgets`
proposes: `budget_id`, `month`, `expense_category_id`, `cost_centre_id`, `amount_minor` (a whole
JSON number, nothing or more), and `expected_decision_id` and `reason`, `null` for none. Approve,
reject and withdraw are three paths under `/budgets/{id}/`, each stating `expected_decision_id`
and `reason` (`null` for none; 0059 requires one to reject). A retry is answered on
`budget_decision_pkey`.

## Console addendum (2026-12-17)

Finance › Payment requests › Monthly budgets (`#payment_requests/budgets`) shows Riyadh's month
by default, moved a month at a time: each cost centre and category with its budget, what is
spent, what is left (or how far over) and a figure waiting, with totals added in BigInt. Propose
and withdraw are offered to whoever raises requests, approve and reject to whoever approves them
and did not propose the figure. A figure is typed in riyals and read by its digits, within 0059's
cap read from the migration. A request waiting for the CFO shows how far over its month's budget
it would go, or that it is within it, or that none is approved; it offers no button and holds
nothing back. Every 0059 refusal is worded in both languages (`apps/console/test/budgets.test.ts`).

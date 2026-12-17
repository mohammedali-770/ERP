# ADR-0308 — A second approval for large payments

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E). The owner chose the
  Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17), this one among them.
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · PRC-004
- **Related:** ADR-0061 · ADR-0305 · ADR-0301 ·
  `supabase/migrations/20261219500800_payment_second_approval.sql` ·
  `supabase/tests/3080_payment_second_approval_test.sql` · `apps/console/src/second-approval.ts`

## Context

In the Spicy Meal ERP the administrator sets an amount above which a payment the CFO has
approved also needs the administrator's approval before it is paid; empty means none. So that a
large payment is not split under the limit, the limit is compared with everything requested for
the same supplier in the last 7 days, the request included. Ours had one approval, the CFO's
(ADR-0061), at any amount.

## Decision

1. **A new capability, `finance.payment_second_approval`**: write sets the limit, approve gives or
   refuses. The migration grants both to the administrator role, as his system does; the roles
   page can grant them to anyone else. Registered hidden like every capability: while hidden no
   limit can be set, so nothing needs a second approval.
2. **The limit is a log** (`erp.payment_second_approval_limit_decision`), each setting stated
   against the one read; the latest is in force; `null` switches it off.
3. **Asked in the CFO's approval.** A trigger after 0051's `request_approved` decision compares
   the request plus the same supplier's requests raised in the 7 days before and still standing
   (requested, approved or paid) with the limit, and above it records `needed`, under the
   approval's own id. 0051's route is not changed.
4. **Paying waits.** Triggers before a paid decision and before a part (0305) refuse while the
   latest approval's second approval waits (`payment_second_approval_waiting`) or was refused
   (`payment_second_approval_refused`). A refused request is cancelled by its raiser through
   0051, and raised again if still owed: the second approver never changes 0051's states.
5. **Never by whoever raised the request or gave its first approval**
   (`payment_second_approval_self`), answered once, a retry answered on its key.
6. **Not on the bell** in this step: the waiting list sits under Payment requests and in
   Settings; a bell kind needs 0094's list widened and can follow.

## Consequences

- A payment taken back (0052) keeps its approval, so its second approval stands.
- A limit changed after an approval does not reopen it: what was needed is kept with the
  limit and the total it was compared with.

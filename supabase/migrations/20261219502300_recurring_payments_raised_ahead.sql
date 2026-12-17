-- 0323 · Repeating payments raised 60 days ahead
--
-- Requirements: FIN-009 · PRG-014
-- ADR-0324 (proposed) · ADR-0065 · owner decision card 2026-12-17 ("60 days ahead, like his system")
--
-- The Spicy Meal ERP lists what falls due in the next 60 days as payments to make, so rent and every
-- other repeating payment is in the approval queue, the budgets and the reminders two months before
-- its day. The owner chose his way (card, 2026-12-17): a recurring payment's occurrence becomes its
-- payment request 60 days before it falls due, no longer on the day itself.
--
-- Only the sweep's window moves. A request raised ahead keeps its occurrence's day as its due day and
-- its day to pay by, so budgets (counted by the day to pay by), reminders (7, 3 and 1 day before) and
-- the payables calendar read it as before. An occurrence is still raised once
-- (payment_request_once_per_occurrence), and a change to a recurring payment still applies from the
-- first occurrence not yet raised (recurring_payment_occurrence_raised), which is now up to 60 days on.

-- The window, in days: one function, so a read and the sweep never disagree.
create or replace function erp.recurring_payment_lead_days()
returns integer
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select 60 $$;
comment on function erp.recurring_payment_lead_days() is
  'ADR-0324: how many days before its due day a recurring payment''s occurrence is raised as a payment request (the Spicy Meal ERP''s 60).';
revoke all on function erp.recurring_payment_lead_days() from public;

create or replace function erp.sweep_recurring_payments()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p       erp.recurring_payment;
  v_today date := erp.payables_today();
  v_until date := erp.payables_today() + erp.recurring_payment_lead_days();
  v_due   date;
  v_next  date;
  v_req   uuid;
  v_rd    uuid;
  v_pd    uuid;
  v_made  integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.recurring_payment_sweep', 0)) then
    return 0;
  end if;

  for p in
    select x.*
      from erp.recurring_payment x
     where x.status = 'active' and x.next_due <= v_until and (x.ends_on is null or x.next_due <= x.ends_on)
     order by x.next_due, x.recurring_payment_id
       for update
  loop
    v_due := p.next_due;
    while v_due <= v_until and (p.ends_on is null or v_due <= p.ends_on) loop
      v_req := gen_random_uuid();
      v_rd := gen_random_uuid();
      v_pd := gen_random_uuid();
      v_next := erp.recurring_payment_next_after(p.starts_on, p.every_months, v_due);

      insert into erp.payment_request_decision (
        decision_id, kind, payment_request_id, state, recurring_payment_id, due_on, supplier_id, currency,
        amount_minor, pay_by, reason, expense_category_id, cost_centre_id, actor_id, decided_at
      ) values (
        v_rd, 'request_raised', v_req, 'requested', p.recurring_payment_id, v_due, p.supplier_id, p.currency,
        p.amount_minor, v_due, p.title, p.expense_category_id, p.cost_centre_id, p.set_by, now()
      );
      insert into erp.payment_request (
        payment_request_id, recurring_payment_id, due_on, supplier_id, currency, amount_minor, pay_by, requested_by,
        requested_at, raised_decision_id, state, as_of_decision_id, expense_category_id, cost_centre_id
      ) values (
        v_req, p.recurring_payment_id, v_due, p.supplier_id, p.currency, p.amount_minor, v_due, p.set_by, now(),
        v_rd, 'requested', v_rd, p.expense_category_id, p.cost_centre_id
      );

      insert into erp.recurring_payment_decision (
        decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
        next_due, ends_on, status, set_by, payment_request_id, raised_for, expense_category_id, cost_centre_id,
        actor_id, decided_at
      ) values (
        v_pd, 'recurring_raised', p.recurring_payment_id, p.supplier_id, p.title, p.currency, p.amount_minor,
        p.every_months, p.starts_on, v_next, p.ends_on, 'active', p.set_by, v_req, v_due, p.expense_category_id,
        p.cost_centre_id, p.set_by, now()
      );
      update erp.recurring_payment
         set next_due = v_next, as_of_decision_id = v_pd, updated_at = now()
       where recurring_payment_id = p.recurring_payment_id;
      v_made := v_made + 1;
      v_due := v_next;
    end loop;
  end loop;
  return v_made;
end;
$$;

comment on function erp.sweep_recurring_payments() is
  'ADR-0065 and ADR-0324: raises one payment request for each occurrence of an active recurring payment due within erp.recurring_payment_lead_days() of today in Riyadh; granted to nobody, tried under a lock by the payables reads.';
revoke all on function erp.sweep_recurring_payments() from public;

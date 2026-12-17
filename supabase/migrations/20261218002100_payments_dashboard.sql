-- 0221 · Payables, gap 48 — the payments dashboard: what waits, what is due, what was paid
--
-- Requirements: FIN-009 · CAP-P02 · PRG-014
-- ADR-0069 (draft) · ADR-0061 · ADR-0062 · ADR-0065 · ADR-0067 · ADR-0068
--
-- A read and nothing else: it adds up what payables already record, for a day the caller
-- states (Riyadh's today in the console, never the edge's UTC clock), and keeps nothing, so
-- nothing can drift. It sweeps recurring payments first, as every payables read does (0055),
-- so a payment that fell due today is counted as waiting.
--
-- Whoever reads payment requests reads it, organisation-wide. Petty cash figures are given only
-- to whoever also reads petty cash organisation-wide; to anyone else they are null, never 0.

create or replace function erp.payments_dashboard(p_actor_id uuid, p_day date)
returns table (
  requests_waiting bigint, requests_waiting_minor bigint,
  changes_waiting bigint, budgets_waiting bigint,
  overdue bigint, overdue_minor bigint,
  due_week bigint, due_week_minor bigint,
  due_month bigint, due_month_minor bigint,
  paid_month bigint, paid_month_minor bigint,
  boxes_waiting bigint, top_ups_waiting bigint, top_ups_waiting_minor bigint, boxes_low bigint
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_month date;
  v_next  date;
  v_petty boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_day is null then
    raise exception 'the dashboard is read for a stated day'
      using errcode = 'check_violation', constraint = 'payments_dashboard_day_is_stated';
  end if;
  perform erp.sweep_recurring_payments();
  v_month := date_trunc('month', p_day)::date;
  v_next  := (v_month + interval '1 month')::date;
  v_petty := erp.permission_granted(p_actor_id, 'finance.petty_cash', 'read', null);
  return query
  select
    (select count(*) from erp.payment_request r where r.state = 'requested'),
    (select coalesce(sum(r.amount_minor), 0)::bigint from erp.payment_request r where r.state = 'requested'),
    (select count(*) from erp.payment_change c where c.state = 'requested'),
    (select count(*) from erp.budget b where b.proposed_minor is not null),
    (select count(*) from erp.payment_request r where r.state = 'approved' and r.pay_by < p_day),
    (select coalesce(sum(r.amount_minor), 0)::bigint from erp.payment_request r where r.state = 'approved' and r.pay_by < p_day),
    (select count(*) from erp.payment_request r where r.state = 'approved' and r.pay_by between p_day and p_day + 6),
    (select coalesce(sum(r.amount_minor), 0)::bigint from erp.payment_request r
      where r.state = 'approved' and r.pay_by between p_day and p_day + 6),
    (select count(*) from erp.payment_request r where r.state = 'approved' and r.pay_by >= p_day and r.pay_by < v_next),
    (select coalesce(sum(r.amount_minor), 0)::bigint from erp.payment_request r
      where r.state = 'approved' and r.pay_by >= p_day and r.pay_by < v_next),
    -- Paid is read from the decision that marked it paid and still stands, by the day it states.
    (select count(*) from erp.payment_request r
       join erp.payment_request_decision d on d.decision_id = r.as_of_decision_id
      where r.state = 'paid' and d.paid_on >= v_month and d.paid_on < v_next),
    (select coalesce(sum(r.amount_minor), 0)::bigint from erp.payment_request r
       join erp.payment_request_decision d on d.decision_id = r.as_of_decision_id
      where r.state = 'paid' and d.paid_on >= v_month and d.paid_on < v_next),
    case when v_petty then (select count(*) from erp.petty_cash_box x where x.proposed_keeper_id is not null) end,
    case when v_petty then (select count(*) from erp.petty_cash_top_up t where t.state = 'requested') end,
    case when v_petty then (select coalesce(sum(t.amount_minor), 0)::bigint from erp.petty_cash_top_up t
                             where t.state = 'requested') end,
    -- Low: an approved box holding less than a quarter of its float.
    case when v_petty then (select count(*) from erp.petty_cash_box x
                             where x.status = 'active' and x.float_minor is not null
                               and erp.petty_cash_balance(x.box_id) * 4 < x.float_minor) end;
end;
$$;

comment on function erp.payments_dashboard(uuid, date) is
  'ADR-0069. The payments dashboard''s figures for a stated day; a read that keeps nothing. Petty cash figures are null to whoever does not read petty cash organisation-wide.';

revoke execute on function erp.payments_dashboard(uuid, date) from public;
grant execute on function erp.payments_dashboard(uuid, date) to erp_app;

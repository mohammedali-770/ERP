-- 0306 · The payments dashboard, its reports and the expense alerts
--
-- Requirements: FIN-009 · PRC-004
-- ADR-0306 (proposed) · ADR-0061 · ADR-0065 · ADR-0066 · ADR-0303 · ADR-0305 · the Spicy Meal
-- merge plan, Phase E
--
-- The Spicy Meal ERP's Payments Dashboard shows what is overdue, what waits, what falls due in
-- 7, 15 and 30 days, and what was due and paid this month; its reports set any period beside
-- another by category, cost centre or payee; and its expense alerts point out late payments and
-- amounts well above their usual level. Every figure is read from the records when asked for;
-- nothing is kept. Three reads, by whoever reads payment requests, organisation-wide:
--
--   erp.payments_overview()   the dashboard's figures, on Riyadh's today (0055's
--                             erp.payables_today(), as the payables calendar reads it).
--   erp.payments_breakdown()  a stated period, 1 to 366 days, grouped by expense category, cost
--                             centre or supplier: what fell due (by the day to pay by, every
--                             request not cancelled or rejected) and what was paid in it (by the
--                             day it was paid, parts counted on their own day, as 0305's
--                             erp.supplier_invoice_paid() counts them). A split request falls due
--                             in its cost centres' parts (0303); what was paid is not split, so a
--                             cost centre's row says what fell due only.
--   erp.expense_alerts()      FACTS — a payment past its day to pay by and not paid; an invoice
--                             past its due day with no request for what is left of it — and
--                             POSSIBLES, unusual next to their own history, never wrong in
--                             themselves: a payment 25% and 100 riyals above the average of its
--                             last two to six (its recurring payment's, or its supplier's
--                             invoices'); a cost centre whose month is 50% and 500 riyals above
--                             the average of its last three months that had any; a request
--                             waiting for approval whose invoice may repeat another (0053).
--
-- His "missing invoice" and "differs from fixed" alerts are not built: a recurring payment here
-- raises its request at its own amount, with no invoice to wait for. His "split mismatch" cannot
-- happen: 0303's parts always add up.

-- What a request has had paid by a day (null for ever): 0305's parts paid by then, and of a
-- request paid whole, the rest of it on the day it was marked paid.
create or replace function erp.payment_request_paid(p_payment_request_id uuid, p_by date)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select erp.payment_request_parts_paid(r.payment_request_id, p_by)
           + case when r.state = 'paid' and (p_by is null or d.paid_on <= p_by)
                  then r.amount_minor - erp.payment_request_parts_paid(r.payment_request_id, null) else 0 end
      from erp.payment_request r
      join erp.payment_request_decision d on d.decision_id = r.as_of_decision_id
     where r.payment_request_id = p_payment_request_id and r.state in ('approved', 'paid')), 0)::bigint;
$$;

comment on function erp.payment_request_paid(uuid, date) is
  'What a payment request has had paid by a day, null for ever: its parts that count paid by then, and of a request paid whole the rest on the day it was marked paid (ADR-0306).';

-- ---------------------------------------------------------------------------
-- The dashboard's figures
-- ---------------------------------------------------------------------------

create or replace function erp.payments_overview(p_actor_id uuid)
returns table (
  today date,
  overdue_count integer, overdue_minor bigint,
  waiting_count integer, waiting_minor bigint,
  due_7_count integer, due_7_minor bigint,
  due_15_count integer, due_15_minor bigint,
  due_30_count integer, due_30_minor bigint,
  to_request_count integer, to_request_minor bigint,
  month_due_minor bigint, month_paid_minor bigint
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today date;
  v_month date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();
  v_today := erp.payables_today();
  v_month := date_trunc('month', v_today)::date;

  return query
  with open_request as (
    select r.payment_request_id, r.state, r.pay_by,
           r.amount_minor - erp.payment_request_paid(r.payment_request_id, null) as left_minor
      from erp.payment_request r
     where r.state in ('requested', 'approved')
  ), to_request as (
    select erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id) as left_minor
      from erp.supplier_invoice i
     where i.state in ('matched', 'approved')
  )
  select v_today,
         (count(*) filter (where o.pay_by < v_today))::integer,
         coalesce(sum(o.left_minor) filter (where o.pay_by < v_today), 0)::bigint,
         (count(*) filter (where o.state = 'requested'))::integer,
         coalesce(sum(o.left_minor) filter (where o.state = 'requested'), 0)::bigint,
         (count(*) filter (where o.pay_by >= v_today and o.pay_by < v_today + 7))::integer,
         coalesce(sum(o.left_minor) filter (where o.pay_by >= v_today and o.pay_by < v_today + 7), 0)::bigint,
         (count(*) filter (where o.pay_by >= v_today and o.pay_by < v_today + 15))::integer,
         coalesce(sum(o.left_minor) filter (where o.pay_by >= v_today and o.pay_by < v_today + 15), 0)::bigint,
         (count(*) filter (where o.pay_by >= v_today and o.pay_by < v_today + 30))::integer,
         coalesce(sum(o.left_minor) filter (where o.pay_by >= v_today and o.pay_by < v_today + 30), 0)::bigint,
         (select count(*) from to_request t where t.left_minor > 0)::integer,
         (select coalesce(sum(t.left_minor), 0) from to_request t where t.left_minor > 0)::bigint,
         (select coalesce(sum(r.amount_minor), 0) from erp.payment_request r
           where r.state not in ('cancelled', 'rejected') and r.pay_by >= v_month
             and r.pay_by < (v_month + interval '1 month')::date)::bigint,
         (select coalesce(sum(erp.payment_request_paid(r.payment_request_id, v_today)
                              - erp.payment_request_paid(r.payment_request_id, v_month - 1)), 0)
            from erp.payment_request r where r.state in ('approved', 'paid'))::bigint
    from open_request o;
end;
$$;

comment on function erp.payments_overview(uuid) is
  'The payments dashboard (ADR-0306): overdue, waiting for approval, due in 7, 15 and 30 days (what is left to pay), invoices with something still to request, and this month''s due and paid, on Riyadh''s today.';

-- ---------------------------------------------------------------------------
-- A period, grouped
-- ---------------------------------------------------------------------------

create or replace function erp.payments_breakdown(p_actor_id uuid, p_from date, p_to date, p_by text)
returns table (
  group_id uuid, code text, name_en text, name_ar text, requests integer, due_minor bigint, paid_minor bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a report is 1 to 366 days, from one day up to another'
      using errcode = 'invalid_parameter_value', constraint = 'payments_report_period';
  end if;
  if p_by is null or p_by not in ('category', 'cost_centre', 'supplier') then
    raise exception 'a report is grouped by category, cost centre or supplier'
      using errcode = 'invalid_parameter_value', constraint = 'payments_report_group';
  end if;

  if p_by = 'cost_centre' then
    return query
    select c.cost_centre_id, c.code, c.name_en, c.name_ar, count(distinct r.payment_request_id)::integer,
           sum(s.amount_minor)::bigint, null::bigint
      from erp.payment_request r
      join erp.payment_request_slices() s on s.payment_request_id = r.payment_request_id
      join erp.cost_centre c on c.cost_centre_id = s.cost_centre_id
     where r.state not in ('cancelled', 'rejected') and r.pay_by >= p_from and r.pay_by < p_to
     group by c.cost_centre_id, c.code, c.name_en, c.name_ar
     order by sum(s.amount_minor) desc, c.code;
    return;
  end if;

  return query
  with line as (
    select case when p_by = 'category' then r.expense_category_id else r.supplier_id end as group_id,
           r.payment_request_id,
           case when r.state not in ('cancelled', 'rejected') and r.pay_by >= p_from and r.pay_by < p_to
                then r.amount_minor else 0 end as due_minor,
           case when r.state in ('approved', 'paid')
                then erp.payment_request_paid(r.payment_request_id, p_to - 1)
                     - erp.payment_request_paid(r.payment_request_id, p_from - 1) else 0 end as paid_minor,
           r.state not in ('cancelled', 'rejected') and r.pay_by >= p_from and r.pay_by < p_to as falls_due
      from erp.payment_request r
  ), grouped as (
    select l.group_id, (count(*) filter (where l.falls_due))::integer as requests,
           sum(l.due_minor)::bigint as due_minor, sum(l.paid_minor)::bigint as paid_minor
      from line l
     group by l.group_id
    having sum(l.due_minor) <> 0 or sum(l.paid_minor) <> 0
  )
  select g.group_id, coalesce(c.code, s.code::text), coalesce(c.name_en, s.name_en), coalesce(c.name_ar, s.name_ar),
         g.requests, g.due_minor, g.paid_minor
    from grouped g
    left join erp.expense_category c on p_by = 'category' and c.expense_category_id = g.group_id
    left join erp.supplier s on p_by = 'supplier' and s.supplier_id = g.group_id
   order by g.due_minor + g.paid_minor desc, 2;
end;
$$;

comment on function erp.payments_breakdown(uuid, date, date, text) is
  'A period of 1 to 366 days grouped by expense category, cost centre or supplier: what fell due by the day to pay by, and what was paid in it by the day paid (none for a cost centre, since a payment is not split) (ADR-0306).';

-- ---------------------------------------------------------------------------
-- The expense alerts
-- ---------------------------------------------------------------------------

create or replace function erp.expense_alerts(p_actor_id uuid)
returns table (
  kind text, certainty text, day date, payment_request_id uuid, supplier_invoice_id uuid, recurring_payment_id uuid,
  cost_centre_id uuid, code text, name_en text, name_ar text, amount_minor bigint, compare_minor bigint,
  periods integer, days integer
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_today date;
  v_month date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();
  v_today := erp.payables_today();
  v_month := date_trunc('month', v_today)::date;

  return query
  with standing as (
    select r.*, row_number() over (
             partition by coalesce(r.recurring_payment_id, r.supplier_id), r.recurring_payment_id is null
             order by r.pay_by, r.requested_at, r.payment_request_id) as n
      from erp.payment_request r
     where r.state not in ('cancelled', 'rejected')
  ), usual as (
    select x.payment_request_id, x.amount_minor,
           (select round(avg(h.amount_minor))::bigint from standing h
             where h.recurring_payment_id is not distinct from x.recurring_payment_id
               and (x.recurring_payment_id is not null or h.supplier_id = x.supplier_id)
               and h.n < x.n and h.n >= x.n - 6) as avg_minor,
           (select count(*) from standing h
             where h.recurring_payment_id is not distinct from x.recurring_payment_id
               and (x.recurring_payment_id is not null or h.supplier_id = x.supplier_id)
               and h.n < x.n and h.n >= x.n - 6)::integer as periods
      from standing x
     where x.pay_by >= v_today - 90
  ), centre_month as (
    select s.cost_centre_id, date_trunc('month', r.pay_by)::date as month, sum(s.amount_minor)::bigint as total
      from erp.payment_request r
      join erp.payment_request_slices() s on s.payment_request_id = r.payment_request_id
     where r.state not in ('cancelled', 'rejected')
       and r.pay_by >= (v_month - interval '3 months')::date and r.pay_by < (v_month + interval '1 month')::date
     group by s.cost_centre_id, date_trunc('month', r.pay_by)
  ), centre_usual as (
    select m.cost_centre_id, m.total,
           (select round(avg(p.total))::bigint from centre_month p
             where p.cost_centre_id = m.cost_centre_id and p.month < v_month and p.total > 0) as avg_minor,
           (select count(*) from centre_month p
             where p.cost_centre_id = m.cost_centre_id and p.month < v_month and p.total > 0)::integer as periods
      from centre_month m
     where m.month = v_month
  ), alert as (
    -- A payment past its day to pay by, not paid: what is left of it.
    select 'not_paid'::text as kind, 'fact'::text as certainty, 0 as rank, r.pay_by as day, r.payment_request_id,
           r.supplier_invoice_id, r.recurring_payment_id, null::uuid as cost_centre_id, r.supplier_id,
           r.amount_minor - erp.payment_request_paid(r.payment_request_id, null) as amount_minor,
           erp.payment_request_paid(r.payment_request_id, null) as compare_minor,
           null::integer as periods, (v_today - r.pay_by)::integer as days
      from erp.payment_request r
     where r.state in ('requested', 'approved') and r.pay_by < v_today
    union all
    -- An invoice past its due day with something still to request.
    select 'not_requested', 'fact', 1, i.due_date, null, i.supplier_invoice_id, null, null, i.supplier_id,
           erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id),
           erp.supplier_invoice_requested(i.supplier_invoice_id), null, (v_today - i.due_date)::integer
      from erp.supplier_invoice i
     where i.state in ('matched', 'approved') and i.due_date < v_today
       and erp.supplier_invoice_payable(i.supplier_invoice_id) > erp.supplier_invoice_requested(i.supplier_invoice_id)
    union all
    -- A request waiting for approval whose invoice may repeat another (0053).
    select 'possible_repeat', 'possible', 2, r.pay_by, r.payment_request_id, r.supplier_invoice_id, null, null,
           r.supplier_id, r.amount_minor, null,
           jsonb_array_length(erp.supplier_invoice_possible_repeats(r.supplier_invoice_id)), null
      from erp.payment_request r
     where r.state = 'requested' and r.supplier_invoice_id is not null
       and jsonb_array_length(erp.supplier_invoice_possible_repeats(r.supplier_invoice_id)) > 0
    union all
    -- A payment well above its own usual amount.
    select 'above_usual', 'possible', 3, r.pay_by, r.payment_request_id, r.supplier_invoice_id, r.recurring_payment_id,
           null, r.supplier_id, u.amount_minor, u.avg_minor, u.periods, null
      from usual u
      join erp.payment_request r on r.payment_request_id = u.payment_request_id
     where u.periods >= 2 and u.avg_minor > 0
       and u.amount_minor - u.avg_minor >= 10000 and (u.amount_minor - u.avg_minor) * 100 >= u.avg_minor * 25
    union all
    -- A cost centre's month well above its own last three.
    select 'cost_centre_high', 'possible', 4, v_month, null, null, null, c.cost_centre_id, null,
           c.total, c.avg_minor, c.periods, null
      from centre_usual c
     where c.periods >= 2 and c.avg_minor > 0
       and c.total - c.avg_minor >= 50000 and (c.total - c.avg_minor) * 100 >= c.avg_minor * 50
  )
  select a.kind, a.certainty, a.day, a.payment_request_id, a.supplier_invoice_id, a.recurring_payment_id, a.cost_centre_id,
         coalesce(cc.code, s.code::text), coalesce(cc.name_en, s.name_en), coalesce(cc.name_ar, s.name_ar),
         a.amount_minor, a.compare_minor, a.periods, a.days
    from alert a
    left join erp.supplier s on s.supplier_id = a.supplier_id
    left join erp.cost_centre cc on cc.cost_centre_id = a.cost_centre_id
   order by a.rank, a.day desc, 6, 4
   limit 500;
end;
$$;

comment on function erp.expense_alerts(uuid) is
  'The expense alerts (ADR-0306): facts (a payment past its day and not paid, an invoice past its due day not requested) and possibles (a payment or a cost centre''s month well above its usual, a waiting request whose invoice may repeat another), read when asked.';

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.payments_overview(uuid),
  erp.payments_breakdown(uuid, date, date, text),
  erp.expense_alerts(uuid)
to erp_app;

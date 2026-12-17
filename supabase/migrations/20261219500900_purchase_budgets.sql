-- 0309 · Purchase budgets: spent, on order and left, by month
--
-- Requirements: FIN-009 · PRC-001
-- ADR-0309 (proposed) · ADR-0032 · ADR-0041 · ADR-0115 · the Spicy Meal merge plan, Phase E · owner answer Q4
--
-- The Spicy Meal ERP keeps a monthly purchase budget for three areas: the warehouse, the
-- factory and maintenance. A month with no figure of its own carries the latest earlier one.
-- Against it, it shows what was spent that month before VAT, and, for the month in progress,
-- what approved orders still have to deliver, so that what is left is left after both. Only
-- its CFO sets the figures. The owner chose his rules where the two systems differ (Q4,
-- 2026-12-17).
--
-- These are not 0059's budgets, which are per expense category and cost centre and count
-- payment requests. These count goods and work bought, where and when they arrived.
--
-- HOW IT IS KEPT
--   erp.purchase_budget_decision  one row per figure set, or cleared, for a month and area,
--                                 against the last decision read for that month and area. The
--                                 latest one is in force; nothing else is stored.
--
-- WHAT COUNTS (read when asked, never kept)
--   warehouse, factory  order receipts not reversed, at that area's facilities, on their
--                       business day in the month, each line at its order line's price before
--                       VAT; and cash purchases not reversed, what was paid before VAT.
--   maintenance         contractors' bills not voided, billed in the month, as billed (a bill is
--                       recorded with its VAT only, ADR-0115).
--   on order            for the month in progress alone: what approved orders at that area's
--                       facilities have still to deliver, at their price before VAT.
-- A return to a supplier (0052) is not taken off: the receipt still counts, as in his system.
--
-- WHO
--   Setting a figure asks approve on finance.payment_requests, which only the CFO and the
--   administrator hold, as his system lets only its CFO. Reading asks read on payment requests.
--   Both are as hidden as payment requests are.

create table erp.purchase_budget_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity
                                     constraint purchase_budget_decision_seq_key unique,
  -- The first day of the month it is for.
  month                date        not null
    constraint purchase_budget_month_is_a_first check (month = date_trunc('month', month)::date),
  area                 text        not null
    constraint purchase_budget_area_is_known check (area in ('warehouse', 'factory', 'maintenance')),
  -- null: this month has no figure of its own, and carries the latest earlier one.
  amount_minor         bigint
    constraint purchase_budget_amount_is_minor_units check (amount_minor is null or amount_minor between 0 and 1000000000000000),
  expected_decision_id uuid,
  reason               text        constraint purchase_budget_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint purchase_budget_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now()
);

create index purchase_budget_decision_by_month on erp.purchase_budget_decision (area, month, seq);

comment on table erp.purchase_budget_decision is
  'ADR-0309. A monthly purchase budget for the warehouse, the factory or maintenance, set or cleared against the last decision read. The latest decision for a month and area is in force; a month with none carries the latest earlier figure. Written once.';

create or replace function erp.purchase_budget_log_is_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is append-only (INV-007): % denied on %', tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

create trigger purchase_budget_decision_is_append_only
  before update or delete or truncate on erp.purchase_budget_decision
  for each statement execute function erp.purchase_budget_log_is_append_only();

-- The decision in force for one month and area, if any.
create or replace function erp.purchase_budget_now(p_month date, p_area text)
returns erp.purchase_budget_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.* from erp.purchase_budget_decision d
   where d.month = p_month and d.area = p_area
   order by d.seq desc limit 1;
$$;

-- Sets, or clears with null, a month's figure for an area.
create or replace function erp.set_purchase_budget(
  p_decision_id uuid, p_month date, p_area text, p_amount_minor bigint, p_expected_decision_id uuid,
  p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now erp.purchase_budget_decision;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'approve', null);
  if p_decision_id is null then
    raise exception 'a decision needs its id' using errcode = 'not_null_violation',
      constraint = 'purchase_budget_decision_pkey';
  end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a budget is for a month, named by its first day' using errcode = 'check_violation',
      constraint = 'purchase_budget_month_is_a_first';
  end if;
  if p_area is null or p_area not in ('warehouse', 'factory', 'maintenance') then
    raise exception 'a purchase budget is the warehouse''s, the factory''s or maintenance''s'
      using errcode = 'check_violation', constraint = 'purchase_budget_area_is_known';
  end if;
  if p_amount_minor is not null and (p_amount_minor < 0 or p_amount_minor > 1000000000000000) then
    raise exception 'a budget is a whole number of halalas, nothing or more' using errcode = 'check_violation',
      constraint = 'purchase_budget_amount_is_minor_units';
  end if;
  if p_reason is not null and (btrim(p_reason) = '' or length(btrim(p_reason)) > 500) then
    raise exception 'a reason is 1 to 500 characters' using errcode = 'check_violation',
      constraint = 'purchase_budget_reason_is_canonical';
  end if;
  -- One month and area: every setting waits for the one before it.
  perform pg_advisory_xact_lock(hashtext('erp.purchase_budget:' || p_area || ':' || p_month::text));
  if exists (select 1 from erp.purchase_budget_decision d where d.decision_id = p_decision_id) then
    raise exception 'this budget was already set' using errcode = 'unique_violation',
      constraint = 'purchase_budget_decision_pkey';
  end if;
  v_now := erp.purchase_budget_now(p_month, p_area);
  if v_now.decision_id is distinct from p_expected_decision_id then
    raise exception 'the budget changed since it was read' using errcode = 'restrict_violation',
      constraint = 'purchase_budget_stale';
  end if;
  if v_now.decision_id is not null and v_now.amount_minor is not distinct from p_amount_minor
     or v_now.decision_id is null and p_amount_minor is null then
    raise exception 'the budget is already that' using errcode = 'restrict_violation',
      constraint = 'purchase_budget_unchanged';
  end if;
  insert into erp.purchase_budget_decision (decision_id, month, area, amount_minor, expected_decision_id, reason, actor_id, decided_at)
  values (p_decision_id, p_month, p_area, p_amount_minor, p_expected_decision_id, btrim(p_reason), p_actor_id, p_decided_at);
end;
$$;

-- A month's three areas: the figure in force (its own, or carried), spent, on order and left.
create or replace function erp.purchase_budgets(p_actor_id uuid, p_month date)
returns table (
  area text,
  -- The stamp to set this month's figure against: this month's own decision, null for none.
  decision_id uuid,
  -- The figure in force and the month it was set for (this one, or the latest earlier).
  budget_minor bigint, budget_month date,
  set_by uuid, set_by_en text, set_by_ar text, set_at timestamptz,
  spent_minor bigint,
  -- The month in progress alone; null for any other month, and for maintenance.
  on_order_minor bigint,
  -- budget less spent less on order; null where there is no figure.
  left_minor bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_next  date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a budget is for a month, named by its first day' using errcode = 'invalid_parameter_value',
      constraint = 'purchase_budget_month_is_a_first';
  end if;
  v_next := (p_month + interval '1 month')::date;

  return query
  with areas (area) as (values ('warehouse'), ('factory'), ('maintenance')),
  own as (
    select a.area, (erp.purchase_budget_now(p_month, a.area)).decision_id from areas a
  ),
  -- The figure in force: the latest decision of the latest month up to this one that has one
  -- whose figure is not cleared.
  carried as (
    select distinct on (d.area) d.area, d.month, d.amount_minor, d.actor_id, d.decided_at
      from erp.purchase_budget_decision d
     where d.month <= p_month
       and d.seq = (select max(x.seq) from erp.purchase_budget_decision x where x.area = d.area and x.month = d.month)
       and d.amount_minor is not null
     order by d.area, d.month desc
  ),
  receipts as (
    select f.facility_type as area,
           sum(round(l.quantity * ol.price_minor))::bigint as amount
      from erp.purchase_receipt r
      join erp.purchase_receipt_line l on l.decision_id = r.decision_id
      join erp.purchase_order_line ol on ol.purchase_order_id = l.purchase_order_id and ol.line_no = l.order_line_no
      join erp.facility f on f.facility_id = r.facility_id
     where r.business_date >= p_month and r.business_date < v_next
       and f.facility_type in ('warehouse', 'factory')
       and not exists (select 1 from erp.stock_decision s where s.reverses_decision_id = r.decision_id)
     group by f.facility_type
  ),
  cash as (
    select f.facility_type as area,
           sum(erp.cash_purchase_net_minor(l.amount_minor, l.vat_included))::bigint as amount
      from erp.cash_purchase c
      join erp.cash_purchase_line l on l.decision_id = c.decision_id
      join erp.facility f on f.facility_id = c.facility_id
     where c.business_date >= p_month and c.business_date < v_next
       and f.facility_type in ('warehouse', 'factory')
       and not exists (select 1 from erp.stock_decision s where s.reverses_decision_id = c.decision_id)
     group by f.facility_type
  ),
  bills as (
    select 'maintenance'::text as area, sum(b.amount_minor)::bigint as amount
      from erp.maintenance_contractor_bill b
     where b.billed_on >= p_month and b.billed_on < v_next
       and not exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id)
  ),
  ordered as (
    select f.facility_type as area,
           sum(round(greatest(ol.quantity - coalesce((
             select sum(rl.quantity) from erp.purchase_receipt_line rl
              where rl.purchase_order_id = ol.purchase_order_id and rl.order_line_no = ol.line_no
                and not exists (select 1 from erp.stock_decision s where s.reverses_decision_id = rl.decision_id)
           ), 0), 0) * ol.price_minor))::bigint as amount
      from erp.purchase_order o
      join erp.purchase_order_line ol on ol.purchase_order_id = o.purchase_order_id
      join erp.facility f on f.facility_id = o.facility_id
     where o.state = 'approved' and f.facility_type in ('warehouse', 'factory')
     group by f.facility_type
  ),
  figures as (
    select a.area,
           o.decision_id as own_decision_id,
           c.amount_minor as budget_minor, c.month as budget_month, c.actor_id, c.decided_at,
           (coalesce((select x.amount from receipts x where x.area = a.area), 0)
            + coalesce((select x.amount from cash x where x.area = a.area), 0)
            + coalesce((select x.amount from bills x where x.area = a.area), 0))::bigint as spent,
           case when a.area <> 'maintenance' and v_today >= p_month and v_today < v_next
                then coalesce((select x.amount from ordered x where x.area = a.area), 0)::bigint end as on_order
      from areas a
      left join own o on o.area = a.area
      left join carried c on c.area = a.area
  )
  select fg.area, fg.own_decision_id, fg.budget_minor, fg.budget_month,
         fg.actor_id, p.full_name_en, p.full_name_ar, fg.decided_at,
         fg.spent, fg.on_order,
         case when fg.budget_minor is not null then fg.budget_minor - fg.spent - coalesce(fg.on_order, 0) end
    from figures fg
    left join erp.person p on p.person_id = fg.actor_id
   order by case fg.area when 'warehouse' then 1 when 'factory' then 2 else 3 end;
end;
$$;

comment on function erp.purchase_budgets(uuid, date) is
  'ADR-0309. A month''s purchase budgets for the warehouse, the factory and maintenance: the figure in force (its own or carried), spent before VAT, on order for the month in progress, and left. Read when asked; nothing is kept.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;
revoke all on erp.purchase_budget_decision from public;

grant execute on function
  erp.set_purchase_budget(uuid, date, text, bigint, uuid, text, uuid, timestamptz),
  erp.purchase_budgets(uuid, date)
to erp_app;

alter table erp.purchase_budget_decision enable row level security;
alter table erp.purchase_budget_decision force row level security;
create policy erp_read_all on erp.purchase_budget_decision for select to erp_read using (true);

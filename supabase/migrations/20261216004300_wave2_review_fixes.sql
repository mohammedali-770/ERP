-- 0043 · Wave 2 review fixes: losses net of reversals, quick fill, suggested packs
--
-- Requirements: INV-015 · INV-006 · PRG-014
-- ADR-0050 · ADR-0051 (proposed)
--
-- Three functions of 0040 and 0041 replaced whole, each with one change found in review:
--   erp.stock_losses()          a reversal takes back its target's cost. An unpriced write-off
--                               reversed after a cost was set was counted at the new cost, so a
--                               fully reversed loss showed as a negative one.
--   erp.branch_order_quick_fill() 'last' copies the last order's quantities exactly; only the
--                               weekday's average is rounded. 0.0004 became a line of nothing.
--   erp.purchase_suggestions()  what to buy, and its packs, are worked out from use over the days
--                               unrounded; only what is shown is rounded. 16 used over 28 days
--                               for 7 days is 4 packs, not 5.
-- Gates, shapes and grants are unchanged: create or replace keeps every grant.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

create or replace function erp.stock_losses(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  facility_id uuid, facility_code text, item_id uuid, code text, name_en text, name_ar text,
  base_unit_key text, reason text, entries integer, base_quantity text, value_minor bigint,
  unpriced_base_quantity text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'costing_period';
  end if;
  perform erp.cost_stock();

  return query
  with loss as (
    -- Every loss entry, and every reversal of one, signed: a reversal takes its target back.
    select e.facility_id, e.item_id,
           case when t.kind is null then e.kind else t.kind end as loss_kind,
           case when e.kind = 'reversal' then -1 else 1 end as sign,
           e.base_quantity,
           -- A reversal takes back what its target cost, never what a later cost would price it at.
           case when e.kind = 'reversal' then tc.value_minor else c.value_minor end as value_minor,
           case when e.kind = 'reversal' then tc.basis else c.basis end as basis
      from erp.stock_ledger e
      join erp.stock_cost_ledger c on c.entry_id = e.entry_id
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
      left join erp.stock_cost_ledger tc on tc.entry_id = t.entry_id
     where e.business_date >= p_from and e.business_date < p_to
       and (p_facility_id is null or e.facility_id = p_facility_id)
       and (   (e.kind in ('waste', 'damage', 'expiry'))
            or (e.kind = 'count' and e.direction = 'out')
            or (e.kind = 'reversal' and (t.kind in ('waste', 'damage', 'expiry')
                                         or (t.kind = 'count' and t.direction = 'out'))))
  ),
  tally as (
    select x.facility_id, x.item_id,
           case x.loss_kind when 'count' then 'count_shortfall' else x.loss_kind end as reason,
           sum(x.sign)::integer as entries,
           sum(x.sign * x.base_quantity) as base_quantity,
           sum(x.sign * x.value_minor)::bigint as value_minor,
           coalesce(sum(x.sign * x.base_quantity) filter (where x.basis = 'none'), 0) as unpriced
      from loss x
     group by x.facility_id, x.item_id, x.loss_kind
  )
  select t.facility_id, f.code::text, i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key::text,
         t.reason, t.entries, trim_scale(t.base_quantity)::text, t.value_minor, trim_scale(t.unpriced)::text
    from tally t
    join erp.facility f on f.facility_id = t.facility_id
    join erp.item i on i.item_id = t.item_id
   where (v_brand is null or i.brand_id = v_brand)
     and (t.base_quantity <> 0 or t.value_minor <> 0)
   order by t.value_minor desc, f.code collate "C", i.code collate "C", t.reason collate "C";
end;
$$;


create or replace function erp.branch_order_quick_fill(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_supplier_id uuid,
  p_basis       text,
  p_for_date    date
)
returns table (
  item_unit_id uuid, item_id uuid, code text, name_en text, name_ar text, unit_key text, factor text,
  quantity text, orders_read integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at   uuid := erp.branch_order_acting_at(p_facility_id);
  v_type text;
  v_orders uuid[];
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
  select f.facility_type into v_type from erp.facility f where f.facility_id = v_at;
  if v_at is null or v_type is distinct from 'branch' then
    raise exception 'an order is filled at the branch that places it'
      using errcode = 'invalid_parameter_value', constraint = 'quick_fill_at_a_branch';
  end if;
  if p_basis is null or p_basis not in ('last', 'weekday') then
    raise exception 'a quick fill is from the last order or the usual for a weekday'
      using errcode = 'invalid_parameter_value', constraint = 'quick_fill_basis';
  end if;
  if p_basis = 'weekday' and p_for_date is null then
    raise exception 'the usual for a weekday needs the day the order is for'
      using errcode = 'invalid_parameter_value', constraint = 'quick_fill_day';
  end if;

  select array_agg(x.branch_order_id order by x.seq desc) into v_orders
    from (
      select o.branch_order_id, d.seq
        from erp.branch_order o
        join erp.branch_order_decision d on d.decision_id = o.placed_decision_id
       where o.branch_id = v_at and o.supplier_id = p_supplier_id
         and o.state not in ('rejected', 'cancelled')
         and (p_basis = 'last' or extract(isodow from o.for_date) = extract(isodow from p_for_date))
       order by d.seq desc
       limit case p_basis when 'last' then 1 else 4 end
    ) x;

  return query
  with line as (
    select l.item_unit_id, l.item_id, l.unit_key, l.factor, l.quantity
      from erp.branch_order o
      join erp.branch_order_line l on l.decision_id = o.lines_decision_id
     where o.branch_order_id = any (coalesce(v_orders, '{}'))
  ),
  per_pack as (
    select x.item_unit_id, x.item_id, x.unit_key, x.factor,
           sum(x.quantity) / coalesce(array_length(v_orders, 1), 1) as average,
           bool_and(x.quantity = trunc(x.quantity)) as whole
      from line x
     group by x.item_unit_id, x.item_id, x.unit_key, x.factor
  )
  select p.item_unit_id, p.item_id, i.code::text, i.name_en, i.name_ar, p.unit_key, trim_scale(p.factor)::text,
         -- The last order is copied exactly; only the weekday's average is rounded.
         trim_scale(case when p_basis = 'last' then p.average
                         when p.whole then greatest(round(p.average), 1) else round(p.average, 3) end)::text,
         coalesce(array_length(v_orders, 1), 0)
    from per_pack p
    join erp.item i on i.item_id = p.item_id
    join erp.item_unit u on u.item_unit_id = p.item_unit_id
   where i.status = 'active' and u.status = 'active' and p.average > 0
   order by i.code collate "C", p.unit_key collate "C";
end;
$$;


create or replace function erp.purchase_suggestions(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_days        integer default 28
)
returns table (
  item_id uuid, code text, name_en text, name_ar text, base_unit_key text,
  used text, days integer, daily_use text, on_hand text, on_order text, cover_days integer, suggested text,
  supplier_item_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  item_unit_id uuid, unit_key text, factor text, suggested_packs text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f       erp.facility;
  v_today date;
  v_cover integer := erp.purchase_suggestion_cover_days();
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  select * into f from erp.facility x where x.facility_id = p_facility_id;
  if not found then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if f.facility_type not in ('warehouse', 'factory') then
    raise exception 'purchases are suggested for a warehouse or a factory'
      using errcode = 'invalid_parameter_value', constraint = 'suggestion_at_stock';
  end if;
  if p_days is null or p_days not between 7 and 91 then
    raise exception 'use is read over 7 to 91 days'
      using errcode = 'invalid_parameter_value', constraint = 'suggestion_days';
  end if;
  v_today := (now() at time zone f.tz_name)::date;

  return query
  with movement as (
    select e.item_id,
           case when e.direction = 'out' then e.base_quantity else -e.base_quantity end as used,
           coalesce(t.kind, e.kind) as of_kind, coalesce(t.direction, e.direction) as of_direction
      from erp.stock_ledger e
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
     where e.facility_id = f.facility_id
       and e.business_date >= v_today - p_days and e.business_date < v_today
  ),
  use as (
    select m.item_id, sum(m.used) as used
      from movement m
     where m.of_kind <> 'receipt' and not (m.of_kind = 'production' and m.of_direction = 'in')
     group by m.item_id
  ),
  to_come as (
    select l.item_id,
           sum(l.base_quantity - coalesce(r.received, 0) * l.factor) as on_order
      from erp.purchase_order o
      join erp.purchase_order_line l on l.purchase_order_id = o.purchase_order_id
      left join lateral (select x.received from erp.purchase_order_received(o.purchase_order_id) x
                          where x.line_no = l.line_no) r on true
     where o.facility_id = f.facility_id and o.state in ('pending', 'approved')
     group by l.item_id
  ),
  figure as (
    select i.item_id, i.code, i.name_en, i.name_ar, i.base_unit_key,
           greatest(coalesce(u.used, 0), 0) as used,
           round(greatest(coalesce(u.used, 0), 0) / p_days, 6) as daily,
           coalesce(b.on_hand, 0) as on_hand,
           greatest(coalesce(c.on_order, 0), 0) as on_order
      from erp.item i
      left join use u on u.item_id = i.item_id
      left join to_come c on c.item_id = i.item_id
      left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = i.item_id
     where i.status = 'active' and i.brand_id = erp.item_facility_brand(f.facility_id)
       and (u.used > 0 or c.on_order > 0)
  ),
  supply as (
    select distinct on (s.item_id) s.item_id, s.supplier_item_id, s.supplier_id, s.item_unit_id, s.unit_key, s.factor
      from erp.supplier_item s
      join erp.supplier sp on sp.supplier_id = s.supplier_id
      join erp.item_unit iu on iu.item_unit_id = s.item_unit_id
     where s.status = 'active' and sp.status = 'active' and iu.status = 'active'
     order by s.item_id, s.preferred desc, sp.code collate "C", s.unit_key collate "C"
  )
  select x.item_id, x.code::text, x.name_en, x.name_ar, x.base_unit_key::text,
         trim_scale(x.used)::text, p_days, trim_scale(x.daily)::text, trim_scale(x.on_hand)::text,
         trim_scale(x.on_order)::text, v_cover,
         trim_scale(round(greatest(x.used * v_cover / p_days - x.on_hand - x.on_order, 0), 6))::text,
         s.supplier_item_id, s.supplier_id, sp.code::text, sp.name_en, sp.name_ar,
         s.item_unit_id, s.unit_key, trim_scale(s.factor)::text,
         case when s.supplier_item_id is null then null
              else ceil(greatest(x.used * v_cover / p_days - x.on_hand - x.on_order, 0) / s.factor)::text end
    from figure x
    left join supply s on s.item_id = x.item_id
    left join erp.supplier sp on sp.supplier_id = s.supplier_id
   order by (x.used * v_cover / p_days - x.on_hand - x.on_order) > 0 desc, x.code collate "C";
end;
$$;


-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

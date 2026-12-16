-- 0041 · Ordering help — quick fill for a branch order, suggested purchase orders, and
-- tomorrow's production plan, each read from what has already been recorded
--
-- Requirements: INV-015 · INV-006 · MFG-003 · IAM-006 · PRG-014
-- ADR-0029 · ADR-0032 · ADR-0034 · ADR-0036 · ADR-0051 (proposed)
--
-- Wave 2 of the feature-gap plan, gaps 19, 52 and 43. The warehouse filled a branch's order
-- from its last one or from what it usually orders on that weekday, suggested what to buy from
-- the last four weeks' use, and gave the factory a list of what to make for tomorrow's orders.
-- Everything each needs is already recorded: a branch's orders and their lines (0026), every
-- stock movement (0020) and every open purchase order (0023), and the recipe in force (0028).
-- So this adds four reads and nothing else: no table, no capability, no write. Each SUGGESTS;
-- a person still places the order, raises the purchase order or records the batch, through the
-- routes that check them.
--
-- WHO: each read asks the gates of the list it helps fill, at the same scope:
--   quick fill            branch orders read and items read, at the branch acting;
--   suggested purchases   purchase orders read, stock read and items read, at the warehouse
--                         or factory;
--   production plan       production read, stock read, items read and branch orders read, at
--                         the factory.
--
-- USE, for a suggested purchase, is what left an item's stock for any reason but going back
-- where it came from, net of what came back: dispatches less the shortages branches returned,
-- ingredients used in batches, write-offs and count shortfalls less count surpluses, and
-- adjustments either way. Receipts and what a batch made are supply, not use. A reversal counts
-- as the kind of what it reverses. It is read over whole days, the N before today in the
-- facility's calendar, so a day half over never lowers the average.
--
-- A SUGGESTION is the average day's use times the days to cover, less what is held and what is
-- still to come on purchase orders pending or approved, never below nothing; then in whole
-- packs of the item's preferred supply where it has one. The days to cover are a constant here,
-- returned on every row, as the yield check's tolerance is (0036): the owner is asked for it
-- (ADR-0051 Q1), and a figure per item would be a recorded decision of its own.
--
-- Quantities leave as decimal text, never a float.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

create or replace function erp.purchase_suggestion_cover_days()
returns integer
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select 7 $$;

comment on function erp.purchase_suggestion_cover_days() is
  'How many days of average use a suggested purchase order covers (ADR-0051 §3).';

-- ---------------------------------------------------------------------------
-- Quick fill (gap 19): the lines of a branch's last order, or its usual for a weekday
-- ---------------------------------------------------------------------------

-- What a branch might order from a supplier: 'last', the lines in force of its latest order
-- that was not rejected or cancelled; or 'weekday', per pack, the average of its last four such
-- orders for the same weekday as p_for_date (a pack missing from one counts as none there),
-- in whole packs where every one of those orders stated it whole. Nothing is ordered by this.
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
         trim_scale(case when p.whole then greatest(round(p.average), 1) else round(p.average, 3) end)::text,
         coalesce(array_length(v_orders, 1), 0)
    from per_pack p
    join erp.item i on i.item_id = p.item_id
    join erp.item_unit u on u.item_unit_id = p.item_unit_id
   where i.status = 'active' and u.status = 'active' and p.average > 0
   order by i.code collate "C", p.unit_key collate "C";
end;
$$;

comment on function erp.branch_order_quick_fill(uuid, uuid, uuid, text, date) is
  'Suggested lines for a branch order: its last order to the supplier, or its usual for a weekday (ADR-0051 §1). Read with 0026''s gates at the branch; orders nothing.';

-- ---------------------------------------------------------------------------
-- Suggested purchase orders (gap 52, INV-015): use over the last N days
-- ---------------------------------------------------------------------------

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
         trim_scale(greatest(x.daily * v_cover - x.on_hand - x.on_order, 0))::text,
         s.supplier_item_id, s.supplier_id, sp.code::text, sp.name_en, sp.name_ar,
         s.item_unit_id, s.unit_key, trim_scale(s.factor)::text,
         case when s.supplier_item_id is null then null
              else ceil(greatest(x.daily * v_cover - x.on_hand - x.on_order, 0) / s.factor)::text end
    from figure x
    left join supply s on s.item_id = x.item_id
    left join erp.supplier sp on sp.supplier_id = s.supplier_id
   order by (x.daily * v_cover - x.on_hand - x.on_order) > 0 desc, x.code collate "C";
end;
$$;

comment on function erp.purchase_suggestions(uuid, uuid, integer) is
  'Per item at a warehouse or factory: its use over the last N whole days, what is held and still to come, and what a purchase order covering the cover days would add (INV-015, ADR-0051 §2). Suggests only.';

-- ---------------------------------------------------------------------------
-- Production plan (gap 43): what branches ordered from a factory for a day
-- ---------------------------------------------------------------------------

-- The products ordered from a factory for p_for_date by orders still pending or approved, what
-- is held of each, what is still to make, and the recipe in force at the start of that day.
create or replace function erp.production_plan(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_for_date    date
)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text,
  ordered text, orders integer, on_hand text, to_make text, recipe_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f erp.facility;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  if p_for_date is null then
    raise exception 'a plan is for a day'
      using errcode = 'invalid_parameter_value', constraint = 'production_plan_day';
  end if;

  return query
  select x.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind, i.base_unit_key::text,
         trim_scale(x.ordered)::text, x.orders, trim_scale(coalesce(b.on_hand, 0))::text,
         trim_scale(greatest(x.ordered - greatest(coalesce(b.on_hand, 0), 0), 0))::text,
         (erp.recipe_in_force(x.item_id, (p_for_date::timestamp at time zone f.tz_name))).recipe_id
    from erp.production_plan_ordered(f.facility_id, p_for_date) x
    join erp.item i on i.item_id = x.item_id
    left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = x.item_id
   order by i.code collate "C";
end;
$$;

-- What the plan's products still to make use, per ingredient, by the recipe in force at the
-- start of the day, beside what is held. An ingredient that is itself made here is listed like
-- any other; its own plan is the factory's to make.
create or replace function erp.production_plan_ingredients(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_for_date    date
)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text,
  needed text, on_hand text, short text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f erp.facility;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  if p_for_date is null then
    raise exception 'a plan is for a day'
      using errcode = 'invalid_parameter_value', constraint = 'production_plan_day';
  end if;

  return query
  with make as (
    select x.item_id,
           greatest(x.ordered - greatest(coalesce(b.on_hand, 0), 0), 0) as to_make,
           (erp.recipe_in_force(x.item_id, (p_for_date::timestamp at time zone f.tz_name))).recipe_id as recipe_id
      from erp.production_plan_ordered(f.facility_id, p_for_date) x
      left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = x.item_id
  ),
  need as (
    select e.item_id, sum(e.expected_base) as needed
      from make m
      cross join lateral erp.recipe_expected(m.recipe_id, m.to_make) e
     where m.recipe_id is not null and m.to_make > 0
     group by e.item_id
  )
  select n.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind, i.base_unit_key::text,
         trim_scale(n.needed)::text, trim_scale(coalesce(b.on_hand, 0))::text,
         trim_scale(greatest(n.needed - greatest(coalesce(b.on_hand, 0), 0), 0))::text
    from need n
    join erp.item i on i.item_id = n.item_id
    left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = n.item_id
   order by (n.needed > coalesce(b.on_hand, 0)) desc, i.code collate "C";
end;
$$;

-- What is ordered from a factory for a day, per item, by orders still pending or approved.
create or replace function erp.production_plan_ordered(p_facility_id uuid, p_for_date date)
returns table (item_id uuid, ordered numeric, orders integer)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select l.item_id, sum(l.base_quantity), count(distinct o.branch_order_id)::integer
    from erp.branch_order o
    join erp.branch_order_line l on l.decision_id = o.lines_decision_id
   where o.supplier_id = p_facility_id and o.for_date = p_for_date and o.state in ('pending', 'approved')
   group by l.item_id
$$;

comment on function erp.production_plan(uuid, uuid, date) is
  'What branches ordered from a factory for a day, still pending or approved, what is held and what is still to make (ADR-0051 §4). Suggests only.';
comment on function erp.production_plan_ingredients(uuid, uuid, date) is
  'What the products still to make for a day use, per ingredient, beside what is held (ADR-0051 §4).';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- The four reads; not the helpers.
grant execute on function
  erp.branch_order_quick_fill(uuid, uuid, uuid, text, date),
  erp.purchase_suggestions(uuid, uuid, integer),
  erp.production_plan(uuid, uuid, date),
  erp.production_plan_ingredients(uuid, uuid, date)
to erp_app;

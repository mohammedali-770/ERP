-- 0130 · Costing step 1b — what a made item costs by its recipe, its food cost, and what a
-- factory's use past its recipes cost
--
-- Requirements: INV-019 · INV-P11 · MFG-006 · IAM-006 · PRG-014
-- ADR-0042 (proposed), its step 1b addendum · ADR-0036 · ADR-0044
--
-- Module 16, step 1b. 0033 (module 16 step 1) values stock; the warehouse also told the
-- accountant two things from those values, which this adds as two reads and nothing else: no
-- table, no capability, no write, and erp.post_stock() untouched.
--
-- RECIPE COST. For each item with a recipe in force now, what one batch of it costs at a factory:
-- each recipe line's base quantity at that factory's moving average for its item (0033's
-- stock_value.unit_cost, halalas per base unit), summed. A line whose item has no cost there
-- makes the whole recipe uncosted, and is counted, rather than costed at nothing (C3). A
-- semi-finished item on a line is costed as its own stock is, at what its batches used (C2).
-- The cost of one base unit of the item made is the batch's cost over the recipe's yield.
--
-- FOOD COST %. That cost over what a branch is charged for it: for each active pack of the item
-- with a transfer price in force now (0018), the pack's cost — the base unit's times its factor —
-- over its price, as a percentage to one place. An item may be priced in several packs, and each
-- is its own row, since each is its own price. The owner was asked on 2026-12-17 what food cost
-- is a percentage of, and chose this, the warehouse's rule, the same day (ADR-0042's step 1b addendum).
--
-- USAGE VARIANCE IN MONEY. 0036 shows each batch's use beside its recipe in quantities. This
-- adds them up per ingredient over the factory's standing batches in a period, and values the
-- difference: (used − expected) at the factory's moving average now. A positive figure is
-- ingredient used past the recipes, which cost money; a negative one is less used than they say.
-- A reversed batch made nothing, so nothing it used counts.
--
-- Both are valued AT TODAY'S AVERAGE, as the warehouse's were: what the batches took at their own
-- moment is on each item's cost card (0033), and is not what the accountant asks here, which is
-- what the recipes and the waste cost now.
--
-- Every amount leaves as whole halalas, every quantity and per-unit cost as decimal text, never a
-- float. WHO: read on inventory.costing at the factory, and read on items there, as 0033's
-- valuation: the accountant and the general manager (C4). Both run 0033's sweep first, so a cost
-- is never read before the movements that made it.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- What each item with a recipe in force costs to make at a factory, and its food cost against each
-- pack a branch is charged for. An item with a recipe and no price has one row, with no pack.
create or replace function erp.recipe_costs(p_actor_id uuid, p_facility_id uuid)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text,
  recipe_id uuid, yield_unit_key text, yield_quantity text, yield_base text,
  line_count integer, lines_without_cost integer,
  batch_cost_minor bigint, unit_cost text,
  price_unit_id uuid, price_unit_key text, price_factor text, price_minor bigint,
  pack_cost_minor bigint, food_cost_percent text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f       erp.facility;
  v_brand uuid;
  v_now   timestamptz := clock_timestamp();
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  perform erp.cost_stock();

  return query
  with made as (
    select i.*, r.recipe_id as r_id, r.unit_key as r_unit_key, r.yield_quantity as r_yield_quantity,
           r.yield_base as r_yield_base
      from erp.item i
      cross join lateral erp.recipe_in_force(i.item_id, v_now) r
     where r.recipe_id is not null
       and (v_brand is null or i.brand_id = v_brand)
  ),
  cost as (
    -- The batch's cost, unrounded: halalas per base unit times base quantity, line by line.
    select m.item_id, count(*)::integer as lines,
           count(*) filter (where v.unit_cost is null)::integer as missing,
           sum(l.base_quantity * v.unit_cost) as batch
      from made m
      join erp.recipe_line l on l.recipe_id = m.r_id
      left join erp.stock_value v on v.facility_id = f.facility_id and v.item_id = l.item_id
     group by m.item_id
  ),
  unit as (
    select m.item_id,
           case when c.missing = 0 and c.lines > 0 then c.batch end as batch,
           case when c.missing = 0 and c.lines > 0 then c.batch / m.r_yield_base end as per_base
      from made m
      join cost c on c.item_id = m.item_id
  ),
  priced as (
    select u.item_id, u.item_unit_id, u.unit_key, u.factor, p.price_minor
      from made m
      join erp.item_unit u on u.item_id = m.item_id and u.status = 'active'
      cross join lateral erp.transfer_price_in_force(u.item_unit_id, v_now) p
     where p.price_id is not null
  )
  select m.item_id, m.code::text, m.name_en, m.name_ar, m.item_kind, m.base_unit_key::text,
         m.r_id, m.r_unit_key, trim_scale(m.r_yield_quantity)::text, trim_scale(m.r_yield_base)::text,
         c.lines, c.missing,
         round(x.batch)::bigint,
         case when x.per_base is null then null else trim_scale(round(x.per_base, 6))::text end,
         p.item_unit_id, p.unit_key, trim_scale(p.factor)::text, p.price_minor,
         case when x.per_base is null or p.item_unit_id is null then null
              else round(x.per_base * p.factor)::bigint end,
         case when x.per_base is null or p.price_minor is null or p.price_minor = 0 then null
              else round(x.per_base * p.factor * 100 / p.price_minor, 1)::text end
    from made m
    join cost c on c.item_id = m.item_id
    join unit x on x.item_id = m.item_id
    left join priced p on p.item_id = m.item_id
   order by m.code collate "C", p.factor nulls first, p.unit_key collate "C";
end;
$$;

comment on function erp.recipe_costs(uuid, uuid) is
  'What each item with a recipe in force costs to make at a factory, at today''s moving averages, and its food cost % against each pack a branch is charged for (ADR-0042 step 1b). A recipe with an uncosted line has no cost.';

-- What a factory's standing batches in a period used of each ingredient, beside what their recipes
-- expected, and what the difference costs at today's moving average. The period is its first day
-- up to the day after its last, 1 to 366 days, as 0036's.
create or replace function erp.production_usage_cost(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  item_id uuid, code text, name_en text, name_ar text, base_unit_key text, batch_count integer,
  expected text, used text, difference text, unit_cost text,
  expected_value_minor bigint, used_value_minor bigint, difference_value_minor bigint
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f erp.facility;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'production_period';
  end if;
  perform erp.cost_stock();

  return query
  with use as (
    select l.item_id, count(distinct b.batch_id)::integer as batches,
           sum(l.expected_base_quantity) as expected, sum(l.base_quantity) as used
      from erp.production_batch b
      join erp.production_batch_line l on l.batch_id = b.batch_id
     where b.facility_id = f.facility_id and b.state = 'recorded'
       and b.business_date >= p_from and b.business_date < p_to
     group by l.item_id
  )
  select i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key::text, u.batches,
         trim_scale(u.expected)::text, trim_scale(u.used)::text, trim_scale(u.used - u.expected)::text,
         case when v.unit_cost is null then null else trim_scale(v.unit_cost)::text end,
         round(u.expected * v.unit_cost)::bigint, round(u.used * v.unit_cost)::bigint,
         round((u.used - u.expected) * v.unit_cost)::bigint
    from use u
    join erp.item i on i.item_id = u.item_id
    left join erp.stock_value v on v.facility_id = f.facility_id and v.item_id = u.item_id
   order by abs((u.used - u.expected) * v.unit_cost) desc nulls last, abs(u.used - u.expected) desc,
            i.code collate "C";
end;
$$;

comment on function erp.production_usage_cost(uuid, uuid, date, date) is
  'What a factory''s standing batches in a period used of each ingredient beside what their recipes expected, and the difference valued at today''s moving average (ADR-0042 step 1b, MFG-006).';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.recipe_costs(uuid, uuid) to erp_app;
grant execute on function erp.production_usage_cost(uuid, uuid, date, date) to erp_app;

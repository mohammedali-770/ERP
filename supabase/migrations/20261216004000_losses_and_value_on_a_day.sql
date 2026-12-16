-- 0040 · Losses at cost, and stock value on a day — two reads over 0033's cost ledger
--
-- Requirements: INV-019 · INV-006 · INV-007 · IAM-006 · PRG-014
-- ADR-0042 · ADR-0050 (proposed) · invariants I-6, I-8
--
-- Wave 2 of the feature-gap plan, gaps 40 and 42. The warehouse showed the accountant what was
-- thrown away, by reason and item, at what it cost, and what the stock was worth at the end of
-- any past day. 0033 already keeps what every stock entry was worth (erp.stock_cost_ledger), so
-- this adds two reads and nothing else: no table, no capability, no write. Both are asked with
-- 0033's own gates, exactly as erp.stock_valuation() is: costing read and items read, at the
-- facility named or organisation-wide, filtered to the facility's brand.
--
-- A LOSS is stock that left and was not used: a waste, damage or expiry write-off, and a count
-- that found less than the book (its "count shortfall"). The owner is asked whether a count
-- shortfall is a loss (ADR-0050 Q1); it is kept apart as its own reason so it never hides a
-- write-off. A reversal of a loss takes it back, on the day of the loss it undoes, which is its
-- own day (0020: a reversal is at its target's moment), so a reversed write-off nets to nothing
-- in any period that holds it. Each loss is worth what its cost entry says it took out: the
-- average at the time, or nothing where the item had no cost (C3), which is reported apart as
-- the quantity lost at no cost so a total never looks complete when it is not.
--
-- VALUE ON A DAY is the sum of every value change dated on or before the end of that day, in
-- the facility's calendar: each stock entry's by its business date, each cost a person set by
-- the day it was decided. That is the day's value AS KNOWN NOW: a movement stated late for an
-- earlier day counts on its own day, as its quantity does on the stock card. Summed to today it
-- is exactly 0033's valuation (stock_value), which pgTAP 400 holds as its control.
--
-- MONEY IS WHOLE HALALAS and quantities leave as decimal text, as every read here.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- What each item lost in a period, by reason, at cost: at one warehouse or factory, or every
-- one of the brand organisation-wide.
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
           e.base_quantity, c.value_minor,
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

comment on function erp.stock_losses(uuid, uuid, date, date) is
  'What each item lost in a period, by reason (waste, damage, expiry, count shortfall), net of reversals, at the cost its entries took out (ADR-0050). Read with 0033''s gates.';

-- What each item's stock was worth at the end of a day, as known now: at one warehouse or
-- factory, or every one of the brand organisation-wide.
create or replace function erp.stock_value_on(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_day         date
)
returns table (
  facility_id uuid, facility_code text, item_id uuid, code text, item_kind text, name_en text, name_ar text,
  base_unit_key text, on_hand text, value_minor bigint, has_cost boolean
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
  -- A day no facility has reached yet has nothing to say: it would read as today's value.
  if p_day is null or p_day > (select max((now() at time zone f.tz_name)::date) from erp.facility f) then
    raise exception 'a day is one that has begun somewhere'
      using errcode = 'invalid_parameter_value', constraint = 'costing_day';
  end if;
  perform erp.cost_stock();

  return query
  with change as (
    -- A stock entry's change, on its business day.
    select c.facility_id, c.item_id,
           case c.movement when 'in' then c.base_quantity else -c.base_quantity end as qty,
           case c.movement when 'in' then c.value_minor else -c.value_minor end + c.adjustment_minor as val,
           c.unit_cost_after is not null as costed
      from erp.stock_cost_ledger c
      join erp.stock_ledger e on e.entry_id = c.entry_id
     where e.business_date <= p_day
       and (p_facility_id is null or c.facility_id = p_facility_id)
    union all
    -- A cost a person set, on the day it was decided in its facility's calendar.
    select c.facility_id, c.item_id, 0, c.adjustment_minor, true
      from erp.stock_cost_ledger c
      join erp.stock_cost_decision d on d.decision_id = c.cost_decision_id
      join erp.facility f on f.facility_id = c.facility_id
     where (d.decided_at at time zone f.tz_name)::date <= p_day
       and (p_facility_id is null or c.facility_id = p_facility_id)
  ),
  tally as (
    select x.facility_id, x.item_id, sum(x.qty) as on_hand, sum(x.val)::bigint as value_minor, bool_or(x.costed) as has_cost
      from change x
     group by x.facility_id, x.item_id
  )
  select t.facility_id, f.code::text, i.item_id, i.code::text, i.item_kind, i.name_en, i.name_ar,
         i.base_unit_key::text, trim_scale(t.on_hand)::text, t.value_minor, t.has_cost
    from tally t
    join erp.facility f on f.facility_id = t.facility_id
    join erp.item i on i.item_id = t.item_id
   where (v_brand is null or i.brand_id = v_brand)
     and (t.on_hand <> 0 or t.value_minor <> 0)
   order by f.code collate "C", i.code collate "C";
end;
$$;

comment on function erp.stock_value_on(uuid, uuid, date) is
  'What each item''s stock was worth at the end of a day, as known now: every value change on or before it, in its facility''s calendar (ADR-0050). Read with 0033''s gates.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.stock_losses(uuid, uuid, date, date),
  erp.stock_value_on(uuid, uuid, date)
to erp_app;

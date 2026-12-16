-- pgTAP · losses at cost, and stock value on a day: two reads over 0033's cost ledger
--
-- 0040 adds erp.stock_losses() and erp.stock_value_on() (ADR-0050). Cases marked CONTROL are
-- why the suite exists: a reversed write-off is no loss, a count surplus is no loss, a loss of
-- an item with no cost is reported apart rather than hidden in a total, and the value on today
-- is exactly 0033's valuation, item for item, at every facility.
--
-- The seed holds stock with no price at WH-001 (…0403): 100 kg of rice (…4111; kg …4225, bag
-- of 5 kg …4226) and 121.5 kg of chicken breast (…4101; kg …4201, carton of 10 kg …4203).
--
-- Who: the accountant (…0907) reads and sets costs, organisation-wide; the warehouse manager
-- (…0904) moves stock at WH-001 and holds no costing right.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e40NN, a range no seed row and no other suite uses.

begin;
select plan(18);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.l(p_unit text, p_qty text) returns jsonb language sql immutable as $f$
  select jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty))
$f$;

-- A write-off at WH-001 by the warehouse manager, now or stated at a moment.
create function pg_temp.off(p_id text, p_kind text, p_unit text, p_qty text, p_at timestamptz default null)
returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u('403'), p_kind, p_at, pg_temp.l(p_unit, p_qty),
                                     'testing', null, pg_temp.u('904'), now())
$f$;

create function pg_temp.count(p_id text, p_unit text, p_qty text) returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u('403'), null, pg_temp.l(p_unit, p_qty), 'testing',
                                pg_temp.u('904'), now())
$f$;

create function pg_temp.reverse(p_id text, p_target text) returns void language sql as $f$
  select erp.reverse_stock_decision(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_target), 'testing', null,
                                    pg_temp.u('904'), now())
$f$;

-- The accountant sets a cost per pack at WH-001, in halalas.
create function pg_temp.cost(p_id text, p_unit text, p_price bigint) returns void language sql as $f$
  select erp.set_stock_cost(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_unit), p_price, null, 'testing',
                            pg_temp.u('907'), now())
$f$;

-- WH-001's business day today.
create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone f.tz_name)::date from erp.facility f where f.facility_id = pg_temp.u('403')
$f$;

-- Today's losses at WH-001 as the accountant reads them: reason, entries, quantity, value, unpriced.
create function pg_temp.losses(p_facility text default '403') returns text language sql as $f$
  select coalesce(string_agg(x.code || ' ' || x.reason || ' ' || x.entries || ' ' || x.base_quantity || ' '
                             || x.value_minor || ' ' || x.unpriced_base_quantity, ' | ' order by x.code, x.reason), 'none')
    from erp.stock_losses(pg_temp.u('907'), pg_temp.u(p_facility), pg_temp.today(), pg_temp.today() + 1) x
$f$;

-- The latest business day any facility has reached.
create function pg_temp.latest() returns date language sql stable as $f$
  select max((now() at time zone f.tz_name)::date) from erp.facility f
$f$;

-- One item's value at WH-001 at the end of a day: on hand, value, whether it had a cost.
create function pg_temp.on(p_item text, p_day date) returns text language sql as $f$
  select coalesce((select x.on_hand || ' ' || x.value_minor || ' ' || x.has_cost
                     from erp.stock_value_on(pg_temp.u('907'), pg_temp.u('403'), p_day) x
                    where x.item_id = pg_temp.u(p_item)), 'absent')
$f$;

-- How many facility-and-item rows differ between today's value and 0033's valuation, both ways.
create function pg_temp.mismatch() returns text language sql as $f$
  select count(*)::text from (
    (select facility_id, item_id, on_hand::numeric, value_minor from erp.stock_value_on(pg_temp.u('907'), null, pg_temp.latest())
     except
     select facility_id, item_id, on_hand, value_minor from erp.stock_valuation(pg_temp.u('907'), null)
      where on_hand <> 0 or value_minor <> 0)
    union all
    (select facility_id, item_id, on_hand, value_minor from erp.stock_valuation(pg_temp.u('907'), null)
      where on_hand <> 0 or value_minor <> 0
     except
     select facility_id, item_id, on_hand::numeric, value_minor from erp.stock_value_on(pg_temp.u('907'), null, pg_temp.latest()))
  ) d
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then
    return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

-- ---------------------------------------------------------------------------
-- Structure and gates
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.stock_losses(uuid, uuid, date, date)', 'execute')
          and has_function_privilege('erp_app', 'erp.stock_value_on(uuid, uuid, date)', 'execute')
          and not has_function_privilege('public', 'erp.stock_losses(uuid, uuid, date, date)', 'execute')
          and not has_function_privilege('public', 'erp.stock_value_on(uuid, uuid, date)', 'execute'),
  'the runtime calls both reads; PUBLIC calls neither');
select is(pg_temp.refusal($$ select * from erp.stock_losses(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(), pg_temp.today() + 1) $$),
          pg_temp.refusal($$ select * from erp.stock_valuation(pg_temp.u('904'), pg_temp.u('403')) $$),
  'IAM-006: a person who may not read the valuation is refused the losses as the valuation refuses them');
select isnt(pg_temp.refusal($$ select * from erp.stock_value_on(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today()) $$), 'none',
  'IAM-006: nor may they read the value on a day');
select is(pg_temp.refusal($$ select * from erp.stock_losses(pg_temp.u('907'), null, pg_temp.today(), pg_temp.today()) $$),
  '22023 costing_period', 'a period of no days is refused by name');
select is(pg_temp.refusal($$ select * from erp.stock_losses(pg_temp.u('907'), null, date '2025-01-01', date '2026-01-03') $$),
  '22023 costing_period', 'and one past 366 days');
select is(pg_temp.refusal($$ select * from erp.stock_value_on(pg_temp.u('907'), null, current_date + 3) $$),
  '22023 costing_day', 'a day no facility has reached is refused, never read as today');

-- ---------------------------------------------------------------------------
-- Losses
-- ---------------------------------------------------------------------------

select is(pg_temp.losses(), 'none', 'nothing was lost at WH-001 today in the seed');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.cost('e4001', '4226', 2500) $$,
                        $$ select pg_temp.off('e4002', 'waste', '4225', '2') $$,
                        $$ select pg_temp.off('e4003', 'damage', '4226', '1') $$),
  'RM-RICE damage 1 5 2500 0 | RM-RICE waste 1 2 1000 0',
  'INV-019: a waste and a damage are two reasons, each at the average it took out (25.00 a bag is 5.00 a kg)');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.cost('e4004', '4226', 2500) $$,
                        $$ select pg_temp.off('e4005', 'waste', '4225', '2') $$,
                        $$ select pg_temp.reverse('e4006', 'e4005') $$),
  'none', 'CONTROL: a reversed write-off is no loss, on the day of the loss it undoes');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.off('e4020', 'waste', '4225', '2') $$,
                        $$ select pg_temp.cost('e4021', '4226', 2500) $$,
                        $$ select pg_temp.reverse('e4022', 'e4020') $$),
  'none', 'CONTROL (0043): a write-off taken out at no cost and reversed after a cost was set takes back what it took, never a gain');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.off('e4007', 'waste', '4225', '2') $$),
  'RM-RICE waste 1 2 0 2', 'CONTROL: rice with no cost counts at nothing, and its 2 kg are said to have none (C3)');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.cost('e4008', '4203', 20000) $$,
                        $$ select pg_temp.count('e4009', '4201', '120') $$),
  'RM-CHK-BREAST count_shortfall 1 1.5 3000 0', 'a count that found 1.5 kg less is a count shortfall, at 20.00 a kg');
select is(pg_temp.after($$ select pg_temp.losses() $$,
                        $$ select pg_temp.count('e4010', '4201', '125') $$),
  'none', 'CONTROL: a count that found more is no loss');
select is(pg_temp.after($$ select (select count(*) from erp.stock_losses(pg_temp.u('907'), null, pg_temp.today(), pg_temp.today() + 1)
                                    where facility_code = 'WH-001' and reason = 'waste')::text $$,
                        $$ select pg_temp.off('e4011', 'waste', '4225', '2') $$),
  '1', 'organisation-wide, each facility''s losses are its own rows');

-- ---------------------------------------------------------------------------
-- Value on a day
-- ---------------------------------------------------------------------------

select is(pg_temp.on('4111', date '2026-01-01'), 'absent', 'before the seed''s first movement, rice was worth nothing and held nothing');
select is(pg_temp.after($$ select pg_temp.mismatch() $$,
                        $$ select pg_temp.cost('e4012', '4226', 2500) $$,
                        $$ select pg_temp.off('e4013', 'waste', '4225', '3') $$,
                        $$ select pg_temp.cost('e4014', '4203', 20000) $$),
  '0', 'CONTROL: the value on today is 0033''s valuation, item for item, at every facility');
select is(pg_temp.after($$ select pg_temp.on('4111', pg_temp.today() - 1) || ' / ' || pg_temp.on('4111', pg_temp.today() - 2)
                                  || ' / ' || pg_temp.on('4111', pg_temp.today()) $$,
                        $$ select pg_temp.off('e4015', 'waste', '4225', '2',
                                              date_trunc('minute', now() - interval '1 day')) $$,
                        $$ select pg_temp.cost('e4016', '4226', 2500) $$),
  '98 0 false / 100 0 false / 98 49000 true',
  'a waste stated late counts on its own day; a cost set today values today, not the days before it');
select is(pg_temp.after($$ select (select sum(value_minor) from erp.stock_value_on(pg_temp.u('907'), pg_temp.u('403'), pg_temp.today()))::text $$,
                        $$ select pg_temp.cost('e4017', '4226', 2500) $$,
                        $$ select pg_temp.cost('e4018', '4203', 20000) $$),
  (50000 + 243000)::text, 'WH-001 today: 100 kg of rice at 5.00 and 121.5 kg of chicken at 20.00');

select * from finish();
rollback;

-- pgTAP · recipe cost, food cost % and usage variance in money (module 16, step 1b)
--
-- 0130 adds two reads over 0033's stock values: what an item with a recipe in force costs to make
-- at a factory, with its food cost against each pack a branch is charged for, and what a
-- factory's standing batches used past their recipes, valued at today's average (ADR-0042's step
-- 1b addendum). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 290: every stateful case runs inside pg_temp.after() or pg_temp.refusal(),
-- which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: at FA-001 (…0404) chicken strips (…4102; tray of 40 …4207) are made by recipe …6602,
-- in force since 1 November: 4.5 kg of chicken breast (…4101; kg …4201) and 0.5 l of frying oil
-- (…4110; l …4223) a tray. Chicken stands at -10 kg there and the factory holds no oil. No strips
-- pack has a transfer price.
--
-- Who: the accountant (…0907) reads costs organisation-wide; the administrator (…0900) sets
-- transfer prices; the factory manager (…0908) records batches and holds no costing right; the
-- warehouse manager (…0904) holds none either.
--
-- Fixture ids are …0ed0NN, a range no seed row and no other suite uses.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.l(p_unit text, p_qty text, p_dir text default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty)
         || case when p_dir is null then '{}'::jsonb else jsonb_build_object('direction', p_dir) end
$f$;

-- 50 kg of chicken and 10 l of oil come in at FA-001, and the accountant costs chicken at 20.00 a
-- kg and oil at 5.00 a litre: the factory then holds 40 kg at 20.00 and 10 l at 5.00.
create function pg_temp.stock_and_cost(p_oil boolean default true) returns void language plpgsql as $f$
begin
  perform erp.set_stock_cost(pg_temp.u('ed001'), pg_temp.u('404'), pg_temp.u('4201'), 2000, null, 'testing',
                             pg_temp.u('907'), now());
  perform erp.record_stock_adjustment(pg_temp.u('ed002'), pg_temp.u('404'), 'adjustment', null,
    jsonb_build_array(pg_temp.l('4201', '50', 'in'), pg_temp.l('4223', '10', 'in')), 'testing', null,
    pg_temp.u('908'), now());
  if p_oil then
    perform erp.set_stock_cost(pg_temp.u('ed003'), pg_temp.u('404'), pg_temp.u('4223'), 500, null, 'testing',
                               pg_temp.u('907'), now());
  end if;
end
$f$;

-- A tray of strips is charged to branches at p_minor halalas.
create function pg_temp.price(p_minor bigint) returns void language sql as $f$
  select erp.set_transfer_price(pg_temp.u('ed004'), pg_temp.u('ed005'), pg_temp.u('4207'), p_minor, 'SAR', null,
                                'testing', pg_temp.u('900'), now())
$f$;

-- A batch of one tray of strips, using p_chicken kg and p_oil l.
create function pg_temp.batch(p_id text, p_chicken text, p_oil text) returns void language sql as $f$
  select erp.record_production_batch(pg_temp.u(p_id), pg_temp.u('404'), pg_temp.u(p_id || '1'), pg_temp.u('4207'), '1',
      jsonb_build_array(pg_temp.l('4201', p_chicken), pg_temp.l('4223', p_oil)), null, null, null, pg_temp.u('908'), now())
$f$;

-- The strips' row as the accountant reads it.
create function pg_temp.rc() returns text language sql as $f$
  select coalesce(string_agg(concat_ws(' ', line_count, lines_without_cost, coalesce(batch_cost_minor::text, 'none'),
                                       coalesce(unit_cost, 'none'), coalesce(price_unit_key, 'unpriced'),
                                       coalesce(pack_cost_minor::text, '-'), coalesce(food_cost_percent, '-')), ' | '),
                  'absent')
    from erp.recipe_costs(pg_temp.u('907'), pg_temp.u('404'))
   where item_id = pg_temp.u('4102')
$f$;

-- The usage this month at FA-001, one ingredient per entry.
create function pg_temp.uc() returns text language sql as $f$
  select coalesce(string_agg(concat_ws(':', code, batch_count, expected, used, difference,
                                       coalesce(difference_value_minor::text, 'none')), ', ' order by code), 'nothing')
    from erp.production_usage_cost(pg_temp.u('907'), pg_temp.u('404'), (now() at time zone 'Asia/Riyadh')::date - 1, (now() at time zone 'Asia/Riyadh')::date + 1)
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
-- Structure
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.recipe_costs(uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.production_usage_cost(uuid, uuid, date, date)', 'execute')
          and not has_function_privilege('public', 'erp.recipe_costs(uuid, uuid)', 'execute'),
  'the runtime calls both reads, and PUBLIC neither');

-- ---------------------------------------------------------------------------
-- Recipe cost and food cost %
-- ---------------------------------------------------------------------------

select is(pg_temp.rc(), '2 2 none none unpriced - -',
  'CONTROL: with neither ingredient costed, the strips have no cost, never a cost of nothing');
select is(pg_temp.after($$select pg_temp.rc()$$, $$select pg_temp.stock_and_cost(false)$$),
  '2 1 none none unpriced - -',
  'CONTROL: one uncosted line leaves the whole recipe uncosted, and is counted');
select is(pg_temp.after($$select pg_temp.rc()$$, $$select pg_temp.stock_and_cost()$$),
  '2 0 9250 231.25 unpriced - -',
  'a tray costs 4.5 kg at 20.00 and 0.5 l at 5.00, 92.50, so a strip 2.3125 riyals; no price, no food cost');
select is(pg_temp.after($$select pg_temp.rc()$$, $$select pg_temp.stock_and_cost()$$, $$select pg_temp.price(12000)$$),
  '2 0 9250 231.25 tray 9250 77.1',
  'food cost is the tray''s cost over what a branch is charged for it: 92.50 of 120.00 is 77.1%');
select is(pg_temp.after($$select pg_temp.rc()$$, $$select pg_temp.stock_and_cost()$$, $$select pg_temp.price(0)$$),
  '2 0 9250 231.25 tray 9250 -',
  'a pack charged at nothing has no food cost, rather than a division by zero');
select is(pg_temp.after($$select (select count(*) from erp.recipe_costs(pg_temp.u('907'), pg_temp.u('404'))
                                    where item_id = pg_temp.u('4102'))::text$$,
                        $$select pg_temp.stock_and_cost()$$, $$select pg_temp.price(12000)$$,
                        $$select erp.set_transfer_price(pg_temp.u('ed006'), pg_temp.u('ed007'), pg_temp.u('4205'), 400, 'SAR',
                                                        null, 'testing', pg_temp.u('900'), now())$$),
  '2', 'an item priced in two packs has a row for each, since each is its own price');

select is(pg_temp.refusal($$select * from erp.recipe_costs(pg_temp.u('907'), pg_temp.u('403'))$$),
  '23001 production_at_a_factory', 'a recipe is costed at a factory, never a warehouse');
select is(pg_temp.refusal($$select * from erp.recipe_costs(pg_temp.u('908'), pg_temp.u('404'))$$),
  '23001 -', 'the factory manager, who holds no costing right, reads no recipe cost');
select is(pg_temp.refusal($$select * from erp.recipe_costs(pg_temp.u('907'), null)$$),
  pg_temp.refusal($$select * from erp.stock_cost_history(pg_temp.u('907'), null, pg_temp.u('4102'))$$),
  'a recipe cost names its factory, as a cost card names its facility');

-- ---------------------------------------------------------------------------
-- Usage variance in money
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.uc()$$, $$select pg_temp.stock_and_cost()$$,
                        $$select pg_temp.batch('ed010', '5', '0.5')$$, $$select pg_temp.batch('ed020', '4.5', '0')$$),
  'RM-CHK-BREAST:2:9:9.5:0.5:1000, RM-FRYING-OIL:2:1:0.5:-0.5:-250',
  'two trays: half a kilogram of chicken past the recipes costs 10.00, half a litre of oil short of them 2.50 less');
select is(pg_temp.after($$select pg_temp.uc()$$, $$select pg_temp.stock_and_cost()$$,
                        $$select pg_temp.batch('ed010', '5', '0.5')$$,
                        $$select erp.reverse_production_batch(pg_temp.u('ed030'), pg_temp.u('404'), pg_temp.u('ed0101'), 'testing',
                                                              null, pg_temp.u('908'), now())$$),
  'nothing', 'CONTROL: a reversed batch made nothing, so nothing it used counts');
select is(pg_temp.after($$select pg_temp.uc()$$, $$select pg_temp.stock_and_cost(false)$$,
                        $$select pg_temp.batch('ed010', '4.5', '0.6')$$),
  'RM-CHK-BREAST:1:4.5:4.5:0:0, RM-FRYING-OIL:1:0.5:0.6:0.1:none',
  'CONTROL: oil with no cost has no value, never a value of nothing');
select is(pg_temp.refusal($$select * from erp.production_usage_cost(pg_temp.u('907'), pg_temp.u('404'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date)$$),
  '22023 production_period', 'a period is at least a day, stated, as the yield check''s');

select * from finish();
rollback;

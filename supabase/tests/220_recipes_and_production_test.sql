-- pgTAP · recipes and production: what a factory item is made of, and what a batch made and used
--
-- 0028 is module 13: recipe versions fixed once set, nested, and production batches that post
-- one stock decision each, against the version in force (ADR-0036, P1–P4). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 210: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did. The fixtures set up first stay for the
-- whole suite, and the suite rolls back at the end.
--
-- The seed (0088): chicken strips (SF-CHK-STRIPS …4102), by the tray of 40 (…4207), version
-- …6601 from 1 October (4 kg of chicken breast …4201 and 0.5 l of frying oil …4223 a tray),
-- …6602 from 1 November (4.5 kg and 0.5 l), in force, and …6603 for the new year, withdrawn.
-- FA-001 (…0404) was counted on 25 September and holds -10 kg of chicken and 172 strips (0070).
--
-- Who: the factory manager (…0908) sets recipes and records batches at FA-001 alone, and may
-- override negative stock there; the administrator (…0900) does all of it everywhere; the
-- warehouse manager (…0904) and the general manager read; the accountant (…0907) holds nothing.
--
-- Fixture ids are …0e28NN, a range no seed row and no other suite uses.

begin;
select plan(91);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- Lines as pairs of (pack, quantity): ('4201', '4.5', '4223', '0.5').
create function pg_temp.lines(variadic p text[]) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('item_unit_id', pg_temp.u(p[i]), 'quantity', p[i + 1]) order by i), '[]')
    from generate_series(1, coalesce(array_length(p, 1), 0), 2) i
$f$;

create function pg_temp.set_recipe(p_id text, p_recipe text, p_unit text, p_yield text, p_lines jsonb,
                                   p_from timestamptz default null, p_actor text default '908', p_at text default '404',
                                   p_reason text default 'testing')
returns void language sql as $f$
  select erp.set_recipe(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_recipe), pg_temp.u(p_unit), p_yield, p_lines,
                        p_from, p_reason, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.withdraw(p_id text, p_recipe text, p_actor text default '908', p_at text default '404')
returns void language sql as $f$
  select erp.withdraw_recipe(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_recipe), 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.batch(p_id text, p_batch text, p_unit text, p_qty text, p_lines jsonb,
                              p_made_at timestamptz default null, p_override text default null,
                              p_actor text default '908', p_facility text default '404')
returns void language sql as $f$
  select erp.record_production_batch(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_batch), pg_temp.u(p_unit), p_qty,
                                     p_lines, p_made_at, null, p_override, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.reverse(p_id text, p_batch text, p_note text default 'testing', p_override text default null,
                                p_actor text default '908', p_facility text default '404')
returns void language sql as $f$
  select erp.reverse_production_batch(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_batch), p_note, p_override,
                                      pg_temp.u(p_actor), now())
$f$;

-- What FA-001 holds of an item, as text.
create function pg_temp.held(p_item text) returns text language sql stable as $f$
  select coalesce(trim_scale(b.on_hand)::text, 'none') from erp.stock_balance b
   where b.facility_id = pg_temp.u('404') and b.item_id = pg_temp.u(p_item)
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
-- Fixtures, kept for the suite
-- ---------------------------------------------------------------------------

-- Three items to nest: a batter, semi-finished, made from strips; coated strips, semi-finished,
-- made from batter; and a meal, finished, made from batter and a meal box — all by the piece,
-- all of FA-001's brand.
select erp.create_item(pg_temp.u('e2801'), pg_temp.u('e2802'), pg_temp.u('e2803'), pg_temp.u('e2804'), pg_temp.u('201'),
  'SF-TEST-BATTER', 'semi_finished', 'piece', 'Battered strips (synthetic)', 'شرائح مغطاة (تجريبي)', null, null, null,
  'testing', pg_temp.u('900'), now());
select erp.create_item(pg_temp.u('e2805'), pg_temp.u('e2806'), pg_temp.u('e2807'), pg_temp.u('e2808'), pg_temp.u('201'),
  'FP-TEST-MEAL', 'finished_product', 'piece', 'Strips meal (synthetic)', 'وجبة شرائح (تجريبي)', null, null, null,
  'testing', pg_temp.u('900'), now());
select erp.create_item(pg_temp.u('e2815'), pg_temp.u('e2816'), pg_temp.u('e2817'), pg_temp.u('e2818'), pg_temp.u('201'),
  'SF-TEST-COATED', 'semi_finished', 'piece', 'Coated strips (synthetic)', 'شرائح مكسوة (تجريبي)', null, null, null,
  'testing', pg_temp.u('900'), now());
-- Each keeps a day, as a batch of what a recipe makes needs a shelf life (0029, ADR-0037 §2).
select erp.set_lot_rule(pg_temp.u('e2890'), pg_temp.u('e2802'), 0, 1, null, 'testing', pg_temp.u('900'), now());
select erp.set_lot_rule(pg_temp.u('e2891'), pg_temp.u('e2806'), 0, 1, null, 'testing', pg_temp.u('900'), now());
select erp.set_lot_rule(pg_temp.u('e2892'), pg_temp.u('e2816'), 0, 1, null, 'testing', pg_temp.u('900'), now());
-- The batter: 2 strips a piece. The meal: one batter and one box make three — a yield that
-- does not divide, so what a batch expects is rounded.
select pg_temp.set_recipe('e2809', 'e2810', 'e2804', '1', pg_temp.lines('4205', '2'));
select pg_temp.set_recipe('e2811', 'e2812', 'e2808', '3', pg_temp.lines('e2804', '1', '4211', '1'));
select pg_temp.set_recipe('e2837', 'e2838', 'e2818', '1', pg_temp.lines('e2804', '1'));

-- Stock in at FA-001 after its count: 100 kg of chicken and 20 l of oil, on 10 October.
select erp.record_stock_adjustment(pg_temp.u('e2813'), pg_temp.u('404'), 'adjustment', timestamptz '2026-10-10 06:00:00+00',
  jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4201'), 'quantity', '100', 'direction', 'in'),
                    jsonb_build_object('item_unit_id', pg_temp.u('4223'), 'quantity', '20', 'direction', 'in')),
  'testing', null, pg_temp.u('908'), now());

-- ---------------------------------------------------------------------------
-- Structure and privilege
-- ---------------------------------------------------------------------------

select has_table('erp', 'recipe_decision', 'erp.recipe_decision exists');
select has_table('erp', 'recipe', 'erp.recipe exists');
select has_table('erp', 'recipe_line', 'erp.recipe_line exists');
select has_table('erp', 'production_decision', 'erp.production_decision exists');
select has_table('erp', 'production_batch', 'erp.production_batch exists');
select has_table('erp', 'production_batch_line', 'erp.production_batch_line exists');
select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('recipe_decision', 'recipe', 'recipe_line', 'production_decision', 'production_batch',
                                 'production_batch_line')),
  0::bigint, 'the runtime holds no privilege on any of the six tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.record_production_batch(uuid, uuid, uuid, uuid, text, jsonb, timestamptz, text, text, uuid, timestamptz)', 'execute')
          and not has_function_privilege('erp_app', 'erp.recipe_quantity(jsonb, numeric, boolean, text, text)', 'execute'),
  'the runtime calls the routes, and no helper');
select is((select string_agg(depends_on_key, ',') from erp.capability_depends_on where capability_key = 'factory.production'),
  'inventory.stock', 'production depends on stock (CAP-P07), registered by 0028 now');

-- ---------------------------------------------------------------------------
-- Recipes: reading (MNU-011)
-- ---------------------------------------------------------------------------

select is((select string_agg(code || '=' || coalesce(recipe_id::text, '-'), ',' order by code)
             from erp.recipes(pg_temp.u('908'), pg_temp.u('404'))),
  'FP-TEST-MEAL=' || pg_temp.u('e2812') || ',SF-CHK-STRIPS=' || pg_temp.u('6602') || ',SF-TEST-BATTER=' || pg_temp.u('e2810')
    || ',SF-TEST-COATED=' || pg_temp.u('e2838'),
  'the items with a recipe, each with the version in force now');
select is((select yield_quantity || ' ' || unit_key || ' = ' || yield_base || ', ' || line_count || ' lines, next '
                  || coalesce(next_recipe_id::text, 'none')
             from erp.recipes(pg_temp.u('904'), null) where code = 'SF-CHK-STRIPS'),
  '1 tray = 40, 2 lines, next none', 'read organisation-wide too; the withdrawn new-year version is not next');
select is((select string_agg(right(recipe_id::text, 4) || ':' || status || ':' || in_force, ',' order by effective_from desc)
             from erp.item_recipes(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4102'))),
  '6603:withdrawn:false,6602:active:true,6601:active:false', 'every version ever set, newest moment first, the one in force marked');
select is((select lines -> 0 ->> 'code' || ' ' || (lines -> 0 ->> 'quantity') || ' ' || (lines -> 0 ->> 'unit_key')
                  || ', set by ' || right(set_by::text, 4) || ': ' || set_reason
             from erp.item_recipes(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4102')) where recipe_id = pg_temp.u('6603')),
  'RM-CHK-BREAST 1.8 carton, set by 0908: Synthetic: a four-tray batch from the new year.',
  'a version''s lines in the pack they were set in, and who set it and why');
select is(pg_temp.refusal($$select * from erp.recipes(pg_temp.u('907'), null)$$),
  '23001 -', 'CONTROL: the accountant reads no recipe');
select is(pg_temp.refusal($$select * from erp.recipes(pg_temp.u('904'), pg_temp.u('403'))$$),
  '22023 recipe_at_a_factory', 'recipes are read at a factory or for the organisation, not at a warehouse');

-- ---------------------------------------------------------------------------
-- Recipes: setting a version (P1, P2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select next_effective_from - now() || ' ' || right(next_recipe_id::text, 4)
      from erp.recipes(pg_temp.u('908'), pg_temp.u('404')) where code = 'SF-CHK-STRIPS'$$,
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '5', '4223', '0.5'), now() + interval '1 day')$$),
  '1 day 2821', 'a version set ahead is the next, and the one in force stays in force');
select is(pg_temp.after(
  $$select (select string_agg(unit_key || ' ' || quantity || '=' || base_quantity, ',' order by line_no)
              from erp.recipe_line where recipe_id = pg_temp.u('e2821'))
           || ' / ' || (select reason || ' at ' || right(facility_id::text, 4) from erp.recipe_decision where decision_id = pg_temp.u('e2820'))$$,
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '2', pg_temp.lines('4203', '0.9', '4223', '1'), now() + interval '1 day')$$),
  'carton 0.9=9,l 1=1 / testing at 0404', 'a line keeps its pack and is held in the base unit too; the decision says where it was set from');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '5'), now() - interval '1 minute')$$),
  '23514 recipe_not_backdated', 'CONTROL: never before it was set: a batch already made keeps its version');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '5'), timestamptz '2027-02-01 03:00:00+00')$$,
  $$select pg_temp.set_recipe('e2822', 'e2823', '4207', '1', pg_temp.lines('4201', '6'), timestamptz '2027-02-01 03:00:00+00')$$),
  '23505 recipe_one_per_moment', 'one version per item per moment');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4201', '1', pg_temp.lines('4223', '1'))$$),
  '23001 item_kind_not_allowed', 'a raw ingredient has no recipe: only a semi-finished or finished product is made');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4205', '1'))$$),
  '23514 recipe_line_is_its_output', 'a recipe does not use what it makes, in any pack');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4', '4203', '0.1'))$$),
  '23514 recipe_line_item_once', 'one line per item, whatever the pack');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4214', '1'))$$),
  '23001 item_kind_not_allowed', 'a cleaning supply is not an ingredient');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": 4}]'::jsonb)$$),
  '23514 recipe_line_quantity_is_exact', 'a quantity sent as a number is refused, never passed through a float');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '0'))$$),
  '23514 recipe_line_quantity_is_exact', 'nor is a line of nothing');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4202', '0.000001'))$$),
  '23514 recipe_line_base_is_exact', 'nor a quantity past six places in the base unit');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '0', pg_temp.lines('4201', '4'))$$),
  '23514 recipe_yield_quantity_is_exact', 'a batch yields more than nothing');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', '[]'::jsonb)$$),
  '23514 recipe_lines_are_stated', 'a recipe has lines');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "4", "price": "9"}]'::jsonb)$$),
  '23514 recipe_lines_are_stated', 'and a line carries its pack and quantity, and nothing else');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4'), null, '908', '404', ' ')$$),
  '23514 recipe_decision_reason_is_stated', 'a recipe decision says why');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4227', '1'))$$),
  'P0002 item_unit_exists', 'CONTROL: another brand''s pack answers as missing');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4'), null, '904', null)$$),
  '23001 -', 'the warehouse manager reads recipes and sets none');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4'), null, '908', null)$$),
  '23001 -', 'the factory manager sets them at FA-001, not for the organisation');
select is(pg_temp.after(
  $$select count(*)::text from erp.recipe where recipe_id = pg_temp.u('e2821')$$,
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4'), now() + interval '1 day', '900', null)$$),
  '1', 'the administrator sets them for the organisation');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '4'), now() + interval '1 day')$$,
  $$select pg_temp.set_recipe('e2820', 'e2822', '4207', '1', pg_temp.lines('4201', '4'), now() + interval '2 days')$$),
  '23505 recipe_decision_pkey', 'a retry is answered as a retry, before anything it would now break');

-- P2: nesting.
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('e2804', '1'), now() + interval '1 day')$$),
  '23001 recipe_contains_itself', 'CONTROL: strips cannot use the batter that is made from strips');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('e2818', '1'), now() + interval '1 day')$$),
  '23001 recipe_contains_itself', 'nor the coated strips, two levels up');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('e2808', '1'), now() + interval '1 day')$$),
  '23001 item_kind_not_allowed', 'a finished product is never an ingredient');
select is(pg_temp.after(
  $$select count(*)::text from erp.recipe where recipe_id = pg_temp.u('e2821')$$,
  $$select pg_temp.set_recipe('e2824', 'e2825', 'e2804', '1', pg_temp.lines('4201', '0.2'), now() + interval '1 hour')$$,
  $$select pg_temp.withdraw('e2826', 'e2810')$$),
  'refused 23001 recipe_in_effect', 'the batter''s version in force cannot be withdrawn to make room');
select is(pg_temp.refusal(
  $$select pg_temp.set_recipe('e2824', 'e2825', 'e2804', '1', pg_temp.lines('4201', '0.2'), now() + interval '1 hour')$$,
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('e2804', '1'), now() + interval '1 day')$$),
  '23001 recipe_contains_itself', 'a new batter set ahead without strips does not free them: the version in force still uses strips');

-- Withdrawing (P1).
select is(pg_temp.after(
  $$select status || ', next ' || coalesce((select next_recipe_id::text from erp.recipes(pg_temp.u('908'), pg_temp.u('404'))
                                             where code = 'SF-CHK-STRIPS'), 'none')
      from erp.recipe where recipe_id = pg_temp.u('e2821')$$,
  $$select pg_temp.set_recipe('e2820', 'e2821', '4207', '1', pg_temp.lines('4201', '5', '4223', '0.5'), now() + interval '1 day')$$,
  $$select pg_temp.withdraw('e2822', 'e2821')$$),
  'withdrawn, next none', 'a version set ahead is withdrawn before its moment');
select is(pg_temp.refusal($$select pg_temp.withdraw('e2822', '6602')$$),
  '23001 recipe_in_effect', 'CONTROL: the version in force is history, and stays');
select is(pg_temp.refusal($$select pg_temp.withdraw('e2822', '6603')$$),
  '23001 recipe_already_withdrawn', 'a withdrawal is final');

-- Guards bind the owner too.
select is(pg_temp.refusal($$update erp.recipe set yield_quantity = 2, yield_base = 80 where recipe_id = pg_temp.u('6602')$$),
  '23001 recipe_fixed', 'a version''s yield is fixed, for the owner too');
select is(pg_temp.refusal($$delete from erp.recipe where recipe_id = pg_temp.u('6603')$$),
  '23001 recipe_never_deleted', 'a version is never deleted');
select is(pg_temp.refusal($$update erp.recipe_line set quantity = 5, base_quantity = 5 where recipe_id = pg_temp.u('6602') and line_no = 1$$),
  '23001 recipe_line_fixed', 'a version''s lines are written once');
select is(pg_temp.refusal($$update erp.recipe set status = 'active' where recipe_id = pg_temp.u('6603')$$),
  '23001 recipe_withdrawal_final', 'a withdrawn version is not brought back');
select is(pg_temp.refusal($$delete from erp.recipe_decision where decision_id = pg_temp.u('6501')$$),
  '23001 -', 'the log refuses a delete');

-- ---------------------------------------------------------------------------
-- Production: what a batch should use (P3)
-- ---------------------------------------------------------------------------

select is((select string_agg(code || ' ' || expected_base || '/' || on_hand, ',' order by line_no)
             from erp.production_requirements(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4207'), '2')),
  'RM-CHK-BREAST 9/90,RM-FRYING-OIL 1/20', 'two trays by the version in force, beside what FA-001 holds');
select is((select string_agg(code || ' ' || expected_base, ',' order by line_no)
             from erp.production_requirements(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4207'), '2', timestamptz '2026-10-15 06:00:00+00')),
  'RM-CHK-BREAST 8,RM-FRYING-OIL 1', 'and by October''s version, for a batch made in October');
select is((select string_agg(code || ' ' || expected_base, ',' order by line_no)
             from erp.production_requirements(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('e2808'), '1')),
  'SF-TEST-BATTER 0.333333,PK-MEAL-BOX-M 0.333333', 'a yield that does not divide is rounded to six places');
select is(pg_temp.refusal($$select * from erp.production_requirements(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4208'), '1')$$),
  'P0002 production_recipe_exists', 'an item with no recipe has nothing to expect');

-- ---------------------------------------------------------------------------
-- Production: recording a batch (P3, P4)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select (select state || ' ' || quantity || ' ' || unit_key || ' by ' || right(recipe_id::text, 4) || ' on ' || business_date
              from erp.production_batch where batch_id = pg_temp.u('e2831'))
           || ' / ' || pg_temp.held('4101') || ' ' || pg_temp.held('4110') || ' ' || pg_temp.held('4102')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$),
  'recorded 2 tray by 6602 on ' || (now() at time zone 'Asia/Riyadh')::date || ' / 80.8 19 252',
  'two trays made: what was used comes out, what was made goes in, by the version in force');
select is(pg_temp.after(
  $$select string_agg(line_no || ':' || direction || ' ' || quantity || ' ' || unit_key, ',' order by line_no)
      from erp.stock_ledger where decision_id = pg_temp.u('e2830')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$),
  '1:out 9.2 kg,2:out 1 l,3:in 2 tray', 'one stock decision, of kind production, what was made last');
select is(pg_temp.after(
  $$select string_agg(line_no || ':' || base_quantity || ' of ' || expected_base_quantity, ',' order by line_no)
      from erp.production_batch_line where batch_id = pg_temp.u('e2831')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$),
  '1:9.2 of 9,2:1 of 1', 'CONTROL: every line keeps what the recipe expected beside what was used (MFG-006)');
select is(pg_temp.after(
  $$select (select string_agg(line_no || ':' || quantity || ' ' || unit_key || '=' || base_quantity, ',' order by line_no)
              from erp.production_batch_line where batch_id = pg_temp.u('e2831'))
           || ' / ' || (select count(*) from erp.stock_ledger where decision_id = pg_temp.u('e2830'))$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4203', '0.45', '4223', '0'))$$),
  '1:0.45 carton=4.5,2:0 l=0 / 2', 'a line in cartons is held in kilograms; an ingredient not used is stated as 0 and moves nothing');
select is(pg_temp.after(
  $$select string_agg(line_no || ':' || quantity || ' of ' || expected_base_quantity, ',' order by line_no)
      from erp.production_batch_line where batch_id = pg_temp.u('e2856')$$,
  $$select erp.create_item(pg_temp.u('e2850'), pg_temp.u('e2851'), pg_temp.u('e2852'), pg_temp.u('e2853'), pg_temp.u('201'),
      'SF-TEST-CRUMB', 'semi_finished', 'piece', 'Crumb (synthetic)', 'فتات (تجريبي)', null, null, null,
      'testing', pg_temp.u('900'), now())$$,
  $$select erp.set_lot_rule(pg_temp.u('e2893'), pg_temp.u('e2851'), 0, 1, null, 'testing', pg_temp.u('900'), now())$$,
  $$select pg_temp.set_recipe('e2854', 'e2855', 'e2853', '10000000', pg_temp.lines('e2804', '1'))$$,
  $$select pg_temp.batch('e2857', 'e2856', 'e2853', '1', pg_temp.lines('e2804', '0'))$$),
  '1:0 of 0', 'CONTROL: an ingredient a small batch expects too little of to show is stated as 0 used, and recorded');
select is(pg_temp.after(
  $$select right(recipe_id::text, 4) || ' on ' || business_date from erp.production_batch where batch_id = pg_temp.u('e2831')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), timestamptz '2026-10-15 21:30:00+00')$$),
  '6601 on 2026-10-16', 'a batch entered late is made by the version in force then, on the factory''s day');
select is(pg_temp.after(
  $$select string_agg(line_no || ':' || base_quantity || ' of ' || expected_base_quantity, ',' order by line_no)
      from erp.production_batch_line where batch_id = pg_temp.u('e2831')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5', '4223', '0.5', '4225', '0.2'), null, 'testing')$$),
  '1:4.5 of 4.5,2:0.5 of 0.5,3:0.2 of 0', 'something used besides the recipe is a line expected at nothing — here, rice FA-001 has none of, by override');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5', '4223', '0.5', '4225', '0.2'))$$),
  'none', 'without the override, using what is not there is recorded with a warning (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5'))$$),
  '23514 production_recipe_line_stated', 'CONTROL: every recipe item is stated, "0" if none was used, so none is left out by not looking');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5', '4223', '0.5', '4225', '0'))$$),
  '23514 production_line_quantity_is_exact', 'an item outside the recipe and not used is left out');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5', '4223', '0.5', '4205', '1'))$$),
  '23514 production_line_is_its_output', 'a batch does not use what it makes');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5', '4203', '0.05'))$$),
  '23514 production_line_item_once', 'one line per item');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4.5', '4223', '0.5', '4214', '1'))$$),
  '23001 item_kind_not_allowed', 'a cleaning supply is not used in production');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4208', '1', pg_temp.lines('4201', '1'))$$),
  'P0002 production_recipe_exists', 'an item with no recipe in force is not recorded as made');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), timestamptz '2026-09-28 06:00:00+00')$$),
  'P0002 production_recipe_exists', 'nor before its first version');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4201', '1', pg_temp.lines('4223', '1'))$$),
  '23001 item_kind_not_allowed', 'a raw ingredient is not made');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), now() + interval '1 hour')$$),
  '23514 stock_not_in_future', 'a batch is recorded once it is made');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), null, null, '900', '403')$$),
  '23001 production_at_a_factory', 'production is recorded at a factory, not a warehouse');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), null, null, '900', null)$$),
  '22023 stock_facility_required', 'and names it');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), null, null, '904')$$),
  '23001 -', 'the warehouse manager reads production and records none');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'))$$,
  $$select pg_temp.batch('e2830', 'e2832', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'))$$),
  '23505 production_decision_pkey', 'a retry is answered as a retry, never on the stock decision''s key');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'))$$,
  $$select pg_temp.batch('e2833', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'))$$),
  '23505 production_batch_pkey', 'a batch is recorded once');

-- ---------------------------------------------------------------------------
-- Production: reversing a batch
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select (select state from erp.production_batch where batch_id = pg_temp.u('e2831'))
           || ' / ' || pg_temp.held('4101') || ' ' || pg_temp.held('4110') || ' ' || pg_temp.held('4102')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831')$$),
  'reversed / 90 20 172', 'a batch reversed puts back what it used and takes out what it made');
select is(pg_temp.after(
  $$select state from erp.production_batch where batch_id = pg_temp.u('e2831')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select erp.reverse_stock_decision(pg_temp.u('e2834'), pg_temp.u('404'), pg_temp.u('e2830'), 'testing', null, pg_temp.u('908'), now())$$),
  'refused 23001 stock_production_reversed_through_its_batch', 'CONTROL: the stock route does not reverse a production behind its batch''s back');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831')$$,
  $$select pg_temp.reverse('e2835', 'e2831')$$),
  '23001 production_batch_already_reversed', 'a reversal is final');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831', ' ')$$),
  '23514 production_note_is_stated', 'a reversal says why');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831', 'testing', null, '900', '403')$$),
  'P0002 production_batch_exists', 'a batch is reversed at its own factory');
select is(pg_temp.refusal(
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select erp.record_stock_adjustment(pg_temp.u('e2836'), pg_temp.u('404'), 'waste', null,
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4205'), 'quantity', '250')), 'testing', null, pg_temp.u('908'), now())$$,
  $$select pg_temp.reverse('e2834', 'e2831')$$),
  'none', 'what it made, since used, is taken back below zero with a warning (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.after(
  $$select pg_temp.held('4102')$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select erp.record_stock_adjustment(pg_temp.u('e2836'), pg_temp.u('404'), 'waste', null,
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4205'), 'quantity', '250')), 'testing', null, pg_temp.u('908'), now())$$,
  $$select pg_temp.reverse('e2834', 'e2831', 'testing', 'testing')$$),
  '-78', 'with one, it shows below zero until a count');

-- Guards bind the owner too.
select is(pg_temp.after(
  $$select 'x'$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$update erp.production_batch set quantity = 3, base_quantity = 120 where batch_id = pg_temp.u('e2831')$$),
  'refused 23001 production_batch_fixed', 'a batch is fixed as recorded, for the owner too');
select is(pg_temp.after(
  $$select 'x'$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$delete from erp.production_batch_line where batch_id = pg_temp.u('e2831')$$),
  'refused 23001 production_batch_line_fixed', 'its lines are written once');
select is(pg_temp.after(
  $$select 'x'$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831')$$,
  $$update erp.production_batch set state = 'recorded', as_of_decision_id = pg_temp.u('e2830') where batch_id = pg_temp.u('e2831')$$),
  'refused 23001 production_batch_reversal_final', 'a reversed batch stays reversed');

-- ---------------------------------------------------------------------------
-- Production: reading batches
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(code || ' ' || quantity || ' ' || unit_key || ' ' || state, ',' order by produced_at)
      from erp.production_batches(pg_temp.u('904'), pg_temp.u('404'), date '2026-10-01',
                                  (now() at time zone 'Asia/Riyadh')::date + 1)$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'), timestamptz '2026-10-15 06:00:00+00')$$,
  $$select pg_temp.batch('e2832', 'e2833', 'e2804', '10', pg_temp.lines('4205', '20'))$$,
  $$select pg_temp.reverse('e2834', 'e2833')$$),
  'SF-CHK-STRIPS 1 tray recorded,SF-TEST-BATTER 10 piece reversed', 'a period''s batches at the factory, whether they stand, read by the warehouse manager too');
select is(pg_temp.refusal($$select * from erp.production_batches(pg_temp.u('904'), pg_temp.u('404'), date '2026-01-01', date '2027-01-03')$$),
  '22023 production_period', 'a period is at most 366 days, as 0027''s reports');
select is(pg_temp.refusal($$select * from erp.production_batches(pg_temp.u('904'), pg_temp.u('403'), date '2026-10-01', date '2026-11-01')$$),
  '23001 production_at_a_factory', 'batches are read at a factory');
select is(pg_temp.refusal($$select * from erp.production_batches(pg_temp.u('907'), pg_temp.u('404'), date '2026-10-01', date '2026-11-01')$$),
  '23001 -', 'CONTROL: the accountant reads no batch');
select is(pg_temp.after(
  $$select (lines -> 0 ->> 'code') || ' ' || (lines -> 0 ->> 'base_quantity') || ' of ' || (lines -> 0 ->> 'expected_base_quantity')
           || ' (' || (lines -> 0 ->> 'variance_base_quantity') || '), ' || jsonb_array_length(decisions) || ' decisions'
      from erp.get_production_batch(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('e2831'))$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '2', pg_temp.lines('4201', '9.2', '4223', '1'))$$,
  $$select pg_temp.reverse('e2834', 'e2831')$$),
  'RM-CHK-BREAST 9.2 of 9 (0.2), 2 decisions', 'one batch, whole: each line against its recipe, and every decision');

-- ---------------------------------------------------------------------------
-- The capability (CAP-P02)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select 'x'$$,
  $$select erp.decide_capability(pg_temp.u('e2840'), 'factory.production', null, 'read_only', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  $$select pg_temp.batch('e2830', 'e2831', '4207', '1', pg_temp.lines('4201', '4', '4223', '0.5'))$$),
  'refused 23001 -', 'production closed to new work records no batch');
select is(pg_temp.after(
  $$select count(*)::text from erp.item_recipes(pg_temp.u('908'), pg_temp.u('404'), pg_temp.u('4102'))$$,
  $$select erp.decide_capability(pg_temp.u('e2840'), 'factory.production', null, 'read_only', 'testing', pg_temp.u('900'), 'administrator', now())$$),
  '3', 'CONTROL: and its history stays readable');

select * from finish();
rollback;

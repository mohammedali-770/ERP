-- pgTAP · ordering help: quick fill, suggested purchase orders, tomorrow's production plan
--
-- 0041 adds four reads that suggest and never write (ADR-0051). Cases marked CONTROL are why the
-- suite exists: a rejected order is never filled from, a reversed write-off and a movement made
-- today are no use, and an order for another day is not in a day's plan.
--
-- The seed: BR-001 (…0401) ordered from WH-001 (…0403) for 2026-10-04 (rejected: 2 cartons of
-- chicken) and 2026-10-05 (pending: 2 cartons of chicken, 1 carton of meal boxes). WH-001 holds
-- 100 kg of rice (…4111; kg …4225, bag of 5 kg …4226, supplied by SUP-LOCAL), with purchase
-- order …5902 approved for 20 bags still to come. FA-001 (…0404) holds 172 chicken strips
-- (…4102; tray of 40 …4207), made by recipe …6602: 4.5 kg of chicken breast and 0.5 l of oil
-- per tray, and chicken at -10 kg.
--
-- Who: the branch worker (…0901) at BR-001; the warehouse manager (…0904); the accountant
-- (…0907), who sets the strips' transfer price and holds no stock right; the factory manager
-- (…0908) at FA-001; the administrator (…0900), who overrides a write-off past what is held.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e41NN, a range no seed row and no other suite uses.

begin;
select plan(20);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.fill(p_basis text, p_day date, p_actor text default '901', p_at text default '401',
                             p_supplier text default '403') returns text language sql as $f$
  select coalesce(string_agg(x.code || ' ' || x.unit_key || ' ' || x.quantity || ' ' || x.orders_read, ' | '
                             order by x.code), 'none')
    from erp.branch_order_quick_fill(pg_temp.u(p_actor), pg_temp.u(p_at), pg_temp.u(p_supplier), p_basis, p_day) x
$f$;

-- Rice at WH-001 written off at a stated moment, past what is held with the administrator's override.
create function pg_temp.waste(p_id text, p_kg text, p_at timestamptz) returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u('403'), 'waste', p_at,
           jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', p_kg)),
           'testing', 'testing below zero', pg_temp.u('900'), now())
$f$;

create function pg_temp.two_days_ago() returns timestamptz language sql stable as $f$
  select date_trunc('minute', now() - interval '2 days')
$f$;

create function pg_temp.rice(p_days integer) returns text language sql as $f$
  select x.used || ' ' || x.daily_use || ' ' || x.on_hand || ' ' || x.on_order || ' ' || x.cover_days || ' '
         || x.suggested || ' ' || coalesce(x.supplier_code, '-') || ' ' || coalesce(x.unit_key, '-') || ' '
         || coalesce(x.suggested_packs, '-')
    from erp.purchase_suggestions(pg_temp.u('904'), pg_temp.u('403'), p_days) x
   where x.code = 'RM-RICE'
$f$;

-- Six trays of strips ordered by BR-002 (…0402) from FA-001, priced first.
create function pg_temp.order_strips(p_trays text default '6') returns void language sql as $f$
  select erp.set_transfer_price(pg_temp.u('e4101'), pg_temp.u('e4102'), pg_temp.u('4207'), 5000, 'SAR', null,
                                'testing', pg_temp.u('907'), now());
  select erp.place_branch_order(pg_temp.u('e4103'), pg_temp.u('e4104'), null, pg_temp.u('402'), pg_temp.u('404'),
           jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4207'), 'quantity', p_trays)),
           'testing', null, null, null, pg_temp.u('904'), now());
$f$;

create function pg_temp.strips_day() returns date language sql stable as $f$
  select o.for_date from erp.branch_order o where o.branch_order_id = pg_temp.u('e4104')
$f$;

create function pg_temp.plan(p_day_offset integer default 0) returns text language sql as $f$
  select coalesce(string_agg(x.code || ' ' || x.ordered || ' ' || x.orders || ' ' || x.on_hand || ' ' || x.to_make
                             || ' ' || coalesce(x.recipe_id::text, '-'), ' | ' order by x.code), 'none')
    from erp.production_plan(pg_temp.u('908'), pg_temp.u('404'), pg_temp.strips_day() + p_day_offset) x
$f$;

create function pg_temp.ingredients() returns text language sql as $f$
  select coalesce(string_agg(x.code || ' ' || x.needed || ' ' || x.on_hand || ' ' || x.short, ' | ' order by x.code), 'none')
    from erp.production_plan_ingredients(pg_temp.u('908'), pg_temp.u('404'), pg_temp.strips_day()) x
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

select ok(has_function_privilege('erp_app', 'erp.branch_order_quick_fill(uuid, uuid, uuid, text, date)', 'execute')
          and has_function_privilege('erp_app', 'erp.purchase_suggestions(uuid, uuid, integer)', 'execute')
          and has_function_privilege('erp_app', 'erp.production_plan(uuid, uuid, date)', 'execute')
          and has_function_privilege('erp_app', 'erp.production_plan_ingredients(uuid, uuid, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.production_plan_ordered(uuid, date)', 'execute')
          and not has_function_privilege('public', 'erp.purchase_suggestions(uuid, uuid, integer)', 'execute'),
  'the runtime calls the four reads and not the helper; PUBLIC calls none');

-- ---------------------------------------------------------------------------
-- Quick fill
-- ---------------------------------------------------------------------------

select is(pg_temp.fill('last', null), 'PK-MEAL-BOX-M carton 1 1 | RM-CHK-BREAST carton 2 1',
  'the last order BR-001 placed with WH-001, as its lines stand');
select is(pg_temp.after($$ select pg_temp.fill('last', null, '904', '402', '404') $$, $$ select pg_temp.order_strips() $$),
  'SF-CHK-STRIPS tray 6 1', 'each branch and supplier is its own: BR-002''s last from FA-001');
select is(pg_temp.after($$ select pg_temp.fill('last', null, '904', '402', '404') $$, $$ select pg_temp.order_strips('2.0004') $$),
  'SF-CHK-STRIPS tray 2.0004 1', 'CONTROL (0043): the last order is copied exactly, never rounded to three places');
select is(pg_temp.fill('weekday', date '2026-10-12'), 'PK-MEAL-BOX-M carton 1 1 | RM-CHK-BREAST carton 2 1',
  'the usual for a Monday reads the Monday orders: the one for 5 October');
select is(pg_temp.fill('weekday', date '2026-10-11'), 'none',
  'CONTROL: the rejected Sunday order of 4 October is never filled from');
select is(pg_temp.refusal($$ select pg_temp.fill('last', null, '904', '403') $$), '22023 quick_fill_at_a_branch',
  'an order is filled at the branch that places it, never at its supplier');
select is(pg_temp.refusal($$ select pg_temp.fill('usual', null) $$) || ' / ' || pg_temp.refusal($$ select pg_temp.fill('weekday', null) $$),
  '22023 quick_fill_basis / 22023 quick_fill_day', 'the basis is last or weekday, and a weekday needs its day');
select isnt(pg_temp.refusal($$ select pg_temp.fill('last', null, '901', '402', '404') $$), 'none',
  'IAM-006: a branch''s worker reads no other branch''s orders');

-- ---------------------------------------------------------------------------
-- Suggested purchase orders
-- ---------------------------------------------------------------------------

select is(pg_temp.rice(28), '0 0 100 100 7 0 SUP-LOCAL bag 0', 'nothing used: the 20 bags to come are shown, and nothing more suggested');
select is(pg_temp.after($$ select pg_temp.rice(10) $$, $$ select pg_temp.waste('e4105', '300', pg_temp.two_days_ago()) $$),
  '300 30 -200 100 7 310 SUP-LOCAL bag 62',
  'INV-015: 300 kg over 10 days is 30 a day; a week is 210, plus the 200 short, less the 100 to come: 62 bags of 5 kg');
select is(pg_temp.after($$ select pg_temp.rice(28) $$, $$ select pg_temp.waste('e4109', '212', pg_temp.two_days_ago()) $$),
  '212 7.571429 -112 100 7 65 SUP-LOCAL bag 13',
  'CONTROL (0043): a week of 212 kg over 28 days is exactly 53, so 65 kg is exactly 13 bags, never 14 from a rounded daily use');
select is(pg_temp.after($$ select pg_temp.rice(10) $$,
                        $$ select pg_temp.waste('e4106', '300', pg_temp.two_days_ago()) $$,
                        $$ select erp.reverse_stock_decision(pg_temp.u('e4107'), pg_temp.u('403'), pg_temp.u('e4106'), 'testing', null,
                                                             pg_temp.u('904'), now()) $$),
  '0 0 100 100 7 0 SUP-LOCAL bag 0', 'CONTROL: a reversed write-off is no use');
select is(pg_temp.after($$ select pg_temp.rice(10) $$, $$ select pg_temp.waste('e4108', '50', null) $$),
  '0 0 50 100 7 0 SUP-LOCAL bag 0', 'CONTROL: today is not over, so what left today is not yet in the average');
select is(pg_temp.refusal($$ select pg_temp.rice(6) $$) || ' / ' || pg_temp.refusal($$ select pg_temp.rice(92) $$),
  '22023 suggestion_days / 22023 suggestion_days', 'use is read over 7 to 91 days');
select isnt(pg_temp.refusal($$ select * from erp.purchase_suggestions(pg_temp.u('907'), pg_temp.u('403'), 28) $$), 'none',
  'IAM-006: the accountant, who reads no stock, is refused');

-- ---------------------------------------------------------------------------
-- The production plan
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$ select pg_temp.plan() $$, $$ select pg_temp.order_strips() $$),
  'SF-CHK-STRIPS 240 1 172 68 ' || pg_temp.u('6602'),
  'MFG-003: six trays ordered are 240 strips; 172 are held, so 68 are still to make, by the recipe in force');
select is(pg_temp.after($$ select pg_temp.ingredients() $$, $$ select pg_temp.order_strips() $$),
  'RM-CHK-BREAST 7.65 -10 7.65 | RM-FRYING-OIL 0.85 0 0.85',
  '68 strips are 1.7 trays: 7.65 kg of chicken and 0.85 l of oil, all short');
select is(pg_temp.after($$ select pg_temp.plan(1) $$, $$ select pg_temp.order_strips() $$),
  'none', 'CONTROL: an order for another day is not in this day''s plan');
select isnt(pg_temp.refusal($$ select * from erp.production_plan(pg_temp.u('904'), pg_temp.u('403'), current_date) $$), 'none',
  'a plan is a factory''s: none at a warehouse');

select * from finish();
rollback;

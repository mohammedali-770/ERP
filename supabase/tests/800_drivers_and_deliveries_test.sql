-- pgTAP · drivers and deliveries: who carries a branch order, in what order, loaded and delivered
--
-- 0080 is Wave 4's record (gaps 53 to 55, ADR-0090): a dispatcher keeps each driver's usual
-- route and gives approved or dispatched orders to drivers for a day, at a stop (W2, W4); the
-- driver marks an order loaded once it has been sent, and delivered only from inside the
-- branch's area, nothing kept (W1); the branch still receives (W3). Cases marked CONTROL are
-- why the suite exists.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
--
-- The seed: …6402 is pending, BR-001 (…0401, with an area round 24.7136, 46.6753) to WH-001
-- (…0403), 2 cartons of chicken and 1 carton of meal boxes; …6403 is approved, BR-002 (…0402,
-- no area) to WH-001. Drivers …e8001 (usual route BR-001, BR-002) and …e8002 (none). The
-- warehouse manager (…0904, organisation-wide) keeps routes and dispatches; the factory manager
-- (…0908) keeps routes at FA-001 (…0404); the cashier (…0901) and the accountant (…0907) hold
-- nothing here.
--
-- Fixture ids are …0e81NN.

begin;
select plan(56);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.pos(p_where text) returns numeric[] language sql immutable as $f$
  select case p_where when 'here' then array[24.713700, 46.675300, 20]::numeric[]
                      when 'far' then array[24.731600, 46.675300, 20]::numeric[]
                      else array[null, null, null]::numeric[] end
$f$;

-- …6402 approved as placed, so it is going out.
create function pg_temp.approve() returns void language sql as $f$
  select erp.approve_branch_order(pg_temp.u('e8101'), pg_temp.u('403'), pg_temp.u('6402'), pg_temp.u('6303'),
                                  null, null, pg_temp.u('904'), now())
$f$;

create function pg_temp.dispatch() returns void language sql as $f$
  select erp.dispatch_branch_order(pg_temp.u('e8102'), pg_temp.u('403'), pg_temp.u('6402'), null, null,
                                   pg_temp.u('904'), now())
$f$;

create function pg_temp.route(p_id text, p_driver text, p_expected text, p_branches text, p_actor text default '904')
returns void language sql as $f$
  select erp.set_driver_route(pg_temp.u(p_id), pg_temp.u(p_driver), pg_temp.u(p_expected), p_branches::jsonb, null,
                              pg_temp.u(p_actor), now())
$f$;

create function pg_temp.assign(p_id text, p_order text default '6402', p_driver text default 'e8001',
                               p_stop integer default null, p_day integer default 0, p_at text default '403',
                               p_actor text default '904')
returns void language sql as $f$
  select erp.assign_delivery(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), pg_temp.u(p_driver),
                             pg_temp.today(p_day), p_stop, null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.mark(p_id text, p_kind text, p_where text default 'none', p_actor text default 'e8001',
                             p_order text default '6402')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.mark_delivery(pg_temp.u(p_id), pg_temp.u(p_order), p_kind, p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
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

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('driver_route_decision', 'driver_route_stop', 'driver_route', 'delivery_decision',
                                 'delivery')),
  0::bigint, 'the runtime holds no privilege on the five tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.set_driver_route(uuid, uuid, uuid, jsonb, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.assign_delivery(uuid, uuid, uuid, uuid, date, integer, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.mark_delivery(uuid, uuid, text, numeric, numeric, numeric, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.my_deliveries(uuid, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.is_driver(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.delivery_is_fixed()', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is((select string_agg(role_key || ':' || capability_key || ':' || action, ',' order by role_key, capability_key, action)
             from erp.role_permission
            where capability_key in ('ordering.driver_routes', 'ordering.deliveries')
              and role_key in ('administrator', 'dispatcher', 'driver')),
  'administrator:ordering.driver_routes:read,administrator:ordering.driver_routes:write,'
  'dispatcher:ordering.driver_routes:read,dispatcher:ordering.driver_routes:write,'
  'driver:ordering.deliveries:read,driver:ordering.deliveries:write',
  'W2: the dispatcher''s right is its own, apart from dispatch; the driver holds only their deliveries');
select is((select count(*) from erp.capability_decision
            where capability_key in ('ordering.driver_routes', 'ordering.deliveries')
              and decision_id not in (pg_temp.u('e8021'), pg_temp.u('e8022'))), 0::bigint,
  'nothing but the suites'' seed opens drivers: a real database keeps them hidden');
select is((select count(*) from information_schema.columns
            where table_schema = 'erp' and table_name in ('delivery', 'delivery_decision')
              and (column_name like '%lat%' or column_name like '%lon%' or column_name like '%accuracy%'
                   or column_name like '%distance%')),
  0::bigint, 'CONTROL (W1): no table here has anywhere to keep a position or a distance');

-- ---------------------------------------------------------------------------
-- Usual routes (W4)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(s.branch_id::text, ',' order by s.stop_no) from erp.driver_route r
                          join erp.driver_route_stop s on s.decision_id = r.as_of_decision_id
                         where r.driver_id = pg_temp.u('e8002')$$,
                        $$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('402') || '","' || pg_temp.u('401') || '"]')$$),
  pg_temp.u('402') || ',' || pg_temp.u('401'), 'a first route is set against no stamp, in the order stated');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8001', null, '["' || pg_temp.u('402') || '"]')$$),
  '23001 driver_route_stale', 'CONTROL: a route read before another was set is refused stale, never overwritten');
select is(pg_temp.after($$select (select stop_count from erp.driver_route_decision where decision_id = pg_temp.u('e8110'))::text$$,
                        $$select pg_temp.route('e8110', 'e8001', 'e8031', '[]')$$),
  '0', 'a route is cleared by a decision of no stops');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8001', 'e8031', '["' || pg_temp.u('401') || '","' || pg_temp.u('402') || '"]')$$),
  '23001 driver_route_unchanged', 'a route set to what it is already is refused');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '[]')$$),
  '23001 driver_route_unchanged', 'a driver with no route has none to clear');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('401') || '","' || pg_temp.u('401') || '"]')$$),
  '23514 driver_route_stop_once_per_branch', 'a route visits each branch once');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('403') || '"]')$$),
  'P0002 driver_route_stop_is_an_open_branch', 'a stop is a branch, never a warehouse');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '[1]')$$),
  '22023 driver_route_stops_are_a_list', 'a stop names its branch by id');
select is(pg_temp.refusal($$select pg_temp.route('e8110', '901', null, '["' || pg_temp.u('401') || '"]')$$),
  '23001 driver_route_is_a_drivers', 'CONTROL: a route is a driver''s, and a cashier is not one');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('401') || '"]', '907')$$),
  '23001 -', 'the accountant keeps no route');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('401') || '"]', '908')$$),
  '23001 -', 'a routes right held at the factory does not keep routes, which are organisation-wide');
select is(pg_temp.refusal($$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('401') || '"]')$$,
                          $$select pg_temp.route('e8110', 'e8002', null, '["' || pg_temp.u('402') || '"]')$$),
  '23505 driver_route_decision_pkey', 'a retry is answered on driver_route_decision_pkey');

-- ---------------------------------------------------------------------------
-- Giving an order to a driver (W2, W4)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.assign('e8111')$$),
  '23001 delivery_order_is_going_out', 'CONTROL: a pending order is given to nobody');
select is(pg_temp.after($$select driver_id::text || ' ' || stop_no || ' ' || state from erp.delivery where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$),
  pg_temp.u('e8001') || ' 1 assigned', 'W4: an order given without a stop takes its branch''s place on the usual route');
select is(pg_temp.after($$select stop_no::text from erp.delivery where branch_order_id = pg_temp.u('6403')$$,
                        $$select pg_temp.assign('e8111', '6403')$$),
  '2', 'BR-002 is the route''s second stop');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403', 'e8002')$$),
  '23514 delivery_stop_is_stated', 'a branch off the driver''s route needs its stop stated');
select is(pg_temp.after($$select stop_no::text from erp.delivery where branch_order_id = pg_temp.u('6403')$$,
                        $$select pg_temp.assign('e8111', '6403', 'e8002', 7)$$),
  '7', 'a stop stated is the stop');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403', '901', 1)$$),
  '23001 delivery_driver_delivers', 'CONTROL: an order is given only to a driver');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403', 'e8001', null, -1)$$),
  '23514 delivery_run_date_is_stated', 'a run is not for a day gone');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403', 'e8001', null, 0, '404', '908')$$),
  'P0002 branch_order_exists', 'acting at the factory, another supplier''s order answers as missing');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403', 'e8001', null, 0, '401', '901')$$),
  '23001 -', 'a cashier gives no order to a driver');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403')$$, $$select pg_temp.assign('e8112', '6403')$$),
  '23001 delivery_assignment_unchanged', 'giving an order to the same driver, day and stop again is refused');
select is(pg_temp.after($$select driver_id::text || ' ' || run_date || ' ' || stop_no || ' ' ||
                                 (select count(*) from erp.delivery_decision where branch_order_id = pg_temp.u('6403'))
                            from erp.delivery where branch_order_id = pg_temp.u('6403')$$,
                        $$select pg_temp.assign('e8111', '6403')$$, $$select pg_temp.assign('e8112', '6403', 'e8002', 3, 1)$$),
  pg_temp.u('e8002') || ' ' || pg_temp.today(1) || ' 3 2', 'an order is given again, to another driver, day and stop, as a decision');
select is(pg_temp.after($$select state || ' ' || (select count(*) from erp.delivery_decision where branch_order_id = pg_temp.u('6403'))
                            from erp.delivery where branch_order_id = pg_temp.u('6403')$$,
                        $$select pg_temp.assign('e8111', '6403')$$,
                        $$select erp.unassign_delivery(pg_temp.u('e8112'), null, pg_temp.u('6403'), 'wrong van', pg_temp.u('904'), now())$$,
                        $$select pg_temp.assign('e8113', '6403')$$),
  'assigned 3', 'an order taken back is given again');
select is(pg_temp.refusal($$select erp.unassign_delivery(pg_temp.u('e8112'), null, pg_temp.u('6403'), null, pg_temp.u('904'), now())$$),
  'P0002 delivery_exists', 'an order never given is not taken back');
select is(pg_temp.refusal($$select pg_temp.assign('e8111', '6403')$$, $$select pg_temp.assign('e8111', '6403', 'e8002', 4)$$),
  '23505 delivery_decision_pkey', 'a retry is answered on delivery_decision_pkey');

-- ---------------------------------------------------------------------------
-- Loaded and delivered (W1, W3)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$),
  '23001 delivery_order_not_dispatched', 'CONTROL: an order is loaded only once it has been sent, so its stock has left');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded', 'none', 'e8002')$$),
  'P0002 delivery_exists', 'CONTROL (IAM-006): another driver''s stop answers as missing');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded', 'none', '904')$$),
  '23001 -', 'the warehouse manager does not mark a driver''s load');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_delivered', 'here')$$),
  '23001 delivery_not_loaded', 'an order is delivered once loaded');
select is(pg_temp.after($$select state || ' ' || (loaded_at is not null) from erp.delivery where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                        $$select pg_temp.mark('e8112', 'delivery_loaded')$$),
  'loaded true', 'Loaded asks no position');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$, $$select pg_temp.assign('e8113', '6402', 'e8002', 1)$$),
  '23001 delivery_is_on_its_way', 'CONTROL: once loaded, an order stays with its driver');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$,
                          $$select erp.unassign_delivery(pg_temp.u('e8113'), null, pg_temp.u('6402'), null, pg_temp.u('904'), now())$$),
  '23514 delivery_unload_reason_is_stated', 'W5 (0081): a loaded order is taken back only with a reason');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$, $$select pg_temp.mark('e8113', 'delivery_delivered')$$),
  '23514 position_required', 'W1: Delivered asks where the phone is');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$, $$select pg_temp.mark('e8113', 'delivery_delivered', 'far')$$),
  '23001 position_outside_facility', 'CONTROL (W1): Delivered two kilometres from the branch is refused');
select is(pg_temp.after($$select state || ' ' || (delivered_at is not null) || ' ' ||
                                 (select o.state from erp.branch_order o where o.branch_order_id = pg_temp.u('6402'))
                            from erp.delivery where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                        $$select pg_temp.mark('e8112', 'delivery_loaded')$$, $$select pg_temp.mark('e8113', 'delivery_delivered', 'here')$$),
  'delivered true dispatched', 'W3: delivered at the branch, and the order still waits for the branch''s own receipt');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                          $$select pg_temp.mark('e8112', 'delivery_loaded')$$,
                          $$select erp.reverse_branch_order_dispatch(pg_temp.u('e8114'), pg_temp.u('403'), pg_temp.u('6402'), 'wrong',
                                                                     null, pg_temp.u('904'), now())$$,
                          $$select pg_temp.mark('e8113', 'delivery_delivered', 'here')$$),
  '23001 delivery_order_not_dispatched', 'a dispatch taken back is not delivered');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$,
                          $$select pg_temp.mark('e8112', 'delivery_moved')$$),
  '23514 delivery_decision_kind_is_known', 'a driver marks loaded or delivered, nothing else');

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$,
                          $$update erp.delivery set state = 'delivered' where branch_order_id = pg_temp.u('6402')$$),
  '23001 delivery_state_moves_forward', 'CONTROL: a delivery never skips a step, even for the owner');
select is(pg_temp.refusal($$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$,
                          $$delete from erp.delivery where branch_order_id = pg_temp.u('6402')$$),
  '23001 delivery_never_deleted', 'a delivery is never deleted');
select is(pg_temp.refusal($$update erp.driver_route_stop set stop_no = 3 where decision_id = pg_temp.u('e8031') and stop_no = 2$$),
  '23001 driver_route_stop_is_fixed', 'a route''s stops are written once');
select is(pg_temp.refusal($$delete from erp.driver_route_decision$$),
  '23001 -', 'the route log is append-only');

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

select is((select string_agg(full_name_en || ':' || jsonb_array_length(stops), ',' order by full_name_en)
             from erp.driver_routes(pg_temp.u('904'))),
  'Test Driver One (synthetic):2,Test Driver Two (synthetic):0', 'the routes list every driver, with their stops');
select is(pg_temp.refusal($$select * from erp.driver_routes(pg_temp.u('901'))$$),
  '23001 -', 'a cashier reads no routes');
select is(pg_temp.after($$select string_agg(number || ':' || coalesce(stop_no::text, '-'), ',' order by number)
                            from erp.delivery_board(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today())$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$),
  (select string_agg(number || ':' || case when branch_order_id = pg_temp.u('6402') then '1' else '-' end, ',' order by number)
     from erp.branch_order where branch_order_id in (pg_temp.u('6402'), pg_temp.u('6403'))),
  'the board shows each order going out, and who carries it');
select is(pg_temp.after($$select string_agg(unit_key || ':' || quantity::text || ':' || orders, ',' order by item_code, unit_key)
                            from erp.picking_sheet(pg_temp.u('904'), null, pg_temp.u('e8001'), pg_temp.today())$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$),
  'carton:1:1,carton:2:1', 'a picking sheet totals each pack on the driver''s orders that day');
select is(pg_temp.after($$select count(*)::text from erp.my_deliveries(pg_temp.u('e8002'), pg_temp.today())$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$),
  '0', 'CONTROL (IAM-006): a driver sees only their own stops');
select is(pg_temp.after($$select string_agg(number || ':' || stop_no || ':' || jsonb_array_length(lines), ',')
                            from erp.my_deliveries(pg_temp.u('e8001'), pg_temp.today())$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$),
  (select number from erp.branch_order where branch_order_id = pg_temp.u('6402')) || ':1:2',
  'the driver''s day lists each stop with its lines');
select is(pg_temp.refusal($$select * from erp.my_deliveries(pg_temp.u('904'), pg_temp.today())$$),
  '23001 -', 'someone who does not deliver reads no driver''s day');
select is(pg_temp.after($$select stops || ' ' || loaded || ' ' || delivered || ' ' || with_differences
                            from erp.driver_performance(pg_temp.u('904'), pg_temp.today(), pg_temp.today(1))
                           where driver_id = pg_temp.u('e8001')$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8111')$$, $$select pg_temp.dispatch()$$,
                        $$select pg_temp.mark('e8112', 'delivery_loaded')$$, $$select pg_temp.mark('e8113', 'delivery_delivered', 'here')$$,
                        $$select erp.receive_branch_order(pg_temp.u('e8114'), null, pg_temp.u('6402'),
                            '[{"line_no":1,"short_quantity":"0","damaged_quantity":"1"},{"line_no":2,"short_quantity":"0","damaged_quantity":"0"}]'::jsonb,
                            null, null, null, null, pg_temp.u('904'), now())$$),
  '1 1 1 1', 'performance counts stops, loads, deliveries and those the branch found something wrong with');
select is(pg_temp.refusal($$select * from erp.driver_performance(pg_temp.u('904'), pg_temp.today(), pg_temp.today())$$),
  '22023 delivery_period', 'a period is at least one day');

select * from finish();
rollback;

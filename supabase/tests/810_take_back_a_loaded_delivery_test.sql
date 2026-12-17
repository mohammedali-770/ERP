-- pgTAP · taking back a loaded delivery, with its reason kept (0081, ADR-0090 W5)
--
-- The owner's answer of 2026-12-17: a dispatcher may take back an order a driver has already
-- loaded — a van breaks down — and give it to another driver; why is stated and kept. Cases
-- marked CONTROL are why the suite exists.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back. The
-- seed and the helpers are 800's: …6402 is BR-001 (with an area) from WH-001 (…0403); drivers
-- …e8001 and …e8002; the warehouse manager (…0904) keeps routes and dispatches.
--
-- Fixture ids are …0e82NN.


begin;
select plan(17);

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

-- …6402 approved, given to …e8001, sent and loaded.
create function pg_temp.loaded() returns void language sql as $f$
  select pg_temp.approve();
  select pg_temp.assign('e8201');
  select pg_temp.dispatch();
  select pg_temp.mark('e8202', 'delivery_loaded');
$f$;

create function pg_temp.unload(p_id text, p_reason text, p_actor text default '904', p_at text default '403')
returns void language sql as $f$
  select erp.unassign_delivery(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u('6402'), p_reason, pg_temp.u(p_actor), now())
$f$;

-- ---------------------------------------------------------------------------
-- Taking back
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select state || ' ' || (loaded_at is null) || ' ' || driver_id::text
                           from erp.delivery where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'the van broke down')$$),
  'unassigned true ' || pg_temp.u('e8001')::text,
  'W5: a loaded order is taken back, its load forgotten and its last driver still named');
select is(pg_temp.after($$select kind || ' / ' || state || ' / ' || note || ' / ' || actor_id::text
                           from erp.delivery_decision where decision_id = pg_temp.u('e8203')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', '  the van broke down ')$$),
  'delivery_unloaded / unassigned / the van broke down / ' || pg_temp.u('904')::text,
  'W5: the unloading is its own kind of decision, keeping who took it back and why');
select is(pg_temp.refusal($$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', '   ')$$),
  '23514 delivery_unload_reason_is_stated', 'CONTROL (W5): a blank reason is no reason');
select is(pg_temp.after($$select state || ' ' || driver_id::text || ' ' || stop_no || ' ' || (loaded_at is not null)
                           from erp.delivery where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'the van broke down')$$,
                        $$select pg_temp.assign('e8204', '6402', 'e8002', 3)$$,
                        $$select pg_temp.mark('e8205', 'delivery_loaded', 'none', 'e8002')$$),
  'loaded ' || pg_temp.u('e8002')::text || ' 3 true', 'given to another driver, who loads it afresh');
select is(pg_temp.after($$select count(*)::text from erp.my_deliveries(pg_temp.u('e8001'), pg_temp.today())$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'the van broke down')$$),
  '0', 'the first driver no longer sees the stop');
select is(pg_temp.refusal($$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'the van broke down')$$,
                          $$select pg_temp.mark('e8204', 'delivery_delivered', 'here')$$),
  'P0002 delivery_exists', 'CONTROL: the first driver can no longer mark it delivered');

-- ---------------------------------------------------------------------------
-- What is not taken back, and by whom
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.loaded()$$, $$select pg_temp.mark('e8203', 'delivery_delivered', 'here')$$,
                          $$select pg_temp.unload('e8204', 'too late')$$),
  '23001 delivery_not_assigned', 'a delivered order is never taken back');
select is(pg_temp.refusal($$select pg_temp.loaded()$$,
                          $$select erp.reverse_branch_order_dispatch(pg_temp.u('e8203'), pg_temp.u('403'), pg_temp.u('6402'),
                                                                     'sent by mistake', null, pg_temp.u('904'), now())$$,
                          $$select pg_temp.unload('e8204', 'the van broke down')$$),
  '23001 delivery_order_not_on_its_way', 'an order no longer on its way is not unloaded');
select is(pg_temp.refusal($$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'my van broke down', 'e8001')$$),
  '23001 -', 'CONTROL: the driver does not take back their own load: the dispatcher does');
select is(pg_temp.refusal($$select pg_temp.loaded()$$, $$select pg_temp.unload('e8203', 'the van broke down')$$,
                          $$select pg_temp.unload('e8203', 'the van broke down')$$),
  '23505 delivery_decision_pkey', 'a retry is answered on delivery_decision_pkey');

-- ---------------------------------------------------------------------------
-- The log binds the owner too
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id,
                                                                state, actor_id, decided_at)
                            values (pg_temp.u('e8209'), 'delivery_unloaded', pg_temp.u('6402'), pg_temp.u('403'),
                                    pg_temp.u('401'), 'unassigned', pg_temp.u('904'), now())$$),
  '23514 delivery_decision_shape', 'CONTROL (W5): an unloading without its reason is refused, the owner too');
select is(pg_temp.refusal($$select pg_temp.loaded()$$,
                          $$update erp.delivery set state = 'assigned' where branch_order_id = pg_temp.u('6402')$$),
  '23001 delivery_state_moves_forward', 'loaded goes back only to unassigned, by an unloading');

-- ---------------------------------------------------------------------------
-- Review fixes to 0080's reads
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select count(*)::text from erp.delivery_board(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(1))
                           where branch_order_id = pg_temp.u('6402') and delivery_state = 'assigned'$$,
                        $$select pg_temp.approve()$$, $$select pg_temp.assign('e8201')$$),
  '1', 'CONTROL: an assignment left from an earlier day stays on the board, to be moved');
select is(pg_temp.after($$select count(*)::text from erp.delivery_board(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(1))
                           where branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.mark('e8203', 'delivery_delivered', 'here')$$),
  '0', 'a delivery made on an earlier day drops off the board');
select ok((select count(*) from erp.driver_routes(pg_temp.u('908'), pg_temp.u('404'))) >= 2,
  'CONTROL: a dispatcher scoped to the factory reads the drivers there, to choose one');
select is(pg_temp.refusal($$select * from erp.driver_routes(pg_temp.u('908'), null)$$),
  '23001 -', 'organisation-wide, they read none: their right is the factory''s');
select is(pg_temp.refusal($$select * from erp.driver_routes(pg_temp.u('901'), pg_temp.u('403'))$$),
  '23001 -', 'a cashier reads no drivers anywhere');

select * from finish();
rollback;

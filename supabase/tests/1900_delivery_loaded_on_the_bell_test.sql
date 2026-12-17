-- pgTAP · an order loaded on the bell: the branch is told when a driver marks its order loaded
--
-- 0190 is Wave 4's bell, the owner's answer W6 (2026-12-17): whoever may open a branch order at
-- its branch is told when a driver marks it loaded, never the driver; nothing on delivered, and
-- nothing on an assignment or a load taken back. Cases marked CONTROL are why the suite exists.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back. The seed
-- is 800's: …6402 is BR-001's (…0401, with an area) order from WH-001 (…0403); drivers …e8001 and
-- …e8002; the warehouse manager (…0904) keeps routes and dispatches. At BR-001 the workers …0901,
-- …0902 and …0906 (…0905 is suspended); at BR-002 …0903; the administrator (…0900) and the
-- warehouse manager are organisation-wide; the accountant (…0907) has a bell and no branch orders.
--
-- Fixture ids are …0e89NN.

begin;
select plan(13);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date
$f$;

create function pg_temp.approve() returns void language sql as $f$
  select erp.approve_branch_order(pg_temp.u('e8901'), pg_temp.u('403'), pg_temp.u('6402'), pg_temp.u('6303'),
                                  null, null, pg_temp.u('904'), now())
$f$;

create function pg_temp.dispatch() returns void language sql as $f$
  select erp.dispatch_branch_order(pg_temp.u('e8902'), pg_temp.u('403'), pg_temp.u('6402'), null, null,
                                   pg_temp.u('904'), now())
$f$;

create function pg_temp.assign(p_id text, p_driver text default 'e8001') returns void language sql as $f$
  select erp.assign_delivery(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('6402'), pg_temp.u(p_driver),
                             pg_temp.today(), null, null, pg_temp.u('904'), now())
$f$;

create function pg_temp.mark(p_id text, p_kind text, p_here boolean default false, p_actor text default 'e8001')
returns void language plpgsql as $f$
begin
  if p_here then
    perform erp.mark_delivery(pg_temp.u(p_id), pg_temp.u('6402'), p_kind, 24.713700, 46.675300, 20,
                              pg_temp.u(p_actor), now());
  else
    perform erp.mark_delivery(pg_temp.u(p_id), pg_temp.u('6402'), p_kind, null, null, null, pg_temp.u(p_actor), now());
  end if;
end
$f$;

create function pg_temp.unload(p_id text) returns void language sql as $f$
  select erp.unassign_delivery(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('6402'), 'the van broke down',
                               pg_temp.u('904'), now())
$f$;

-- …6402 approved, given to …e8001 and sent, its own decisions' lines cleared so only the
-- delivery's are counted.
create function pg_temp.sent() returns void language sql as $f$
  select pg_temp.approve();
  select pg_temp.assign('e8903');
  select pg_temp.dispatch();
$f$;

create function pg_temp.loaded() returns void language sql as $f$
  select pg_temp.sent();
  select pg_temp.mark('e8904', 'delivery_loaded');
$f$;

create function pg_temp.set_state(p_capability text, p_facility text, p_state text, p_decision text)
returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, pg_temp.u(p_facility), p_state, 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, coalesce(pg_temp.u(p_facility), erp.capability_org_scope()), p_state, pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
$f$;

-- Who was told of a delivery decision, and where.
create function pg_temp.told(p_decision text) returns text language sql stable as $f$
  select coalesce(string_agg(right(n.recipient_id::text, 4) || '@' || right(n.facility_id::text, 4) || ':' || n.kind,
                             ',' order by n.recipient_id), 'nobody')
    from erp.notification n where n.delivery_decision_id = pg_temp.u(p_decision)
$f$;

create function pg_temp.any_delivery_line() returns text language sql stable as $f$
  select count(*)::text from erp.notification n where n.delivery_decision_id is not null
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
-- Who is told
-- ---------------------------------------------------------------------------

select is(pg_temp.any_delivery_line(), '0', 'the seed tells nobody');

select is(pg_temp.after($$select pg_temp.told('e8904')$$, $$select pg_temp.loaded()$$),
  '0900@0401:delivery_loaded,0901@0401:delivery_loaded,0902@0401:delivery_loaded,0904@0401:delivery_loaded,0906@0401:delivery_loaded',
  'W6: a load tells whoever may open the order at its branch, not a suspended worker, another branch''s or the accountant');

select is(pg_temp.after($$select count(*)::text from erp.notification n
                           where n.delivery_decision_id = pg_temp.u('e8904')
                             and n.recipient_id in (pg_temp.u('e8001'), pg_temp.u('e8002'))$$,
                        $$select pg_temp.loaded()$$),
  '0', 'CONTROL: the driver who marked it is never told, nor another driver');

select is(pg_temp.after($$select pg_temp.any_delivery_line()$$, $$select pg_temp.sent()$$),
  '0', 'CONTROL: an assignment tells nobody');

select is(pg_temp.after($$select count(*)::text from erp.notification n
                           where n.delivery_decision_id is not null and n.delivery_decision_id <> pg_temp.u('e8904')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.mark('e8905', 'delivery_delivered', true)$$),
  '0', 'W6: delivered tells nobody; the branch records its receipt (W3)');

select is(pg_temp.after($$select count(*)::text from erp.notification n
                           where n.delivery_decision_id is not null and n.delivery_decision_id <> pg_temp.u('e8904')$$,
                        $$select pg_temp.loaded()$$, $$select pg_temp.unload('e8905')$$),
  '0', 'a load taken back (W5) tells nobody');

select is(pg_temp.after($$select data::text from erp.notification
                           where delivery_decision_id = pg_temp.u('e8904') and recipient_id = pg_temp.u('901')$$,
                        $$select pg_temp.loaded()$$),
  jsonb_build_object('branch_order_id', pg_temp.u('6402'))::text,
  'REFERENCES ONLY: the line holds the order''s id, no driver and no position');

-- ---------------------------------------------------------------------------
-- What the bell shows
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select l.kind || ' ' || (l.branch_order ->> 'number') || ' ' || (l.branch_order ->> 'branch_code')
                                 || ' ' || (l.branch_order ->> 'supplier_code') || ' ' || l.facility_code
                           from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401'), null, 5) l
                          where l.kind = 'delivery_loaded'$$,
                        $$select pg_temp.loaded()$$),
  (select 'delivery_loaded ' || o.number || ' BR-001 WH-001 BR-001' from erp.branch_order o
    where o.branch_order_id = pg_temp.u('6402')),
  'the page names the order loaded, its two sides and where it was told, read now');

select is(pg_temp.after($$select count(*)::text from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401'), null, 5) l
                           where l.kind = 'delivery_loaded'$$,
                        $$select pg_temp.loaded()$$,
                        $$select erp.set_notification_choice(pg_temp.u('e8906'), 'branch_orders', true, null,
                                                             pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '0', 'its topic is branch_orders: a person who turned their orders off is not shown a load either');

select is(pg_temp.after($$select count(*)::text from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401'), null, 5) l
                           where l.kind = 'delivery_loaded'$$,
                        $$select pg_temp.loaded()$$,
                        $$select pg_temp.set_state('ordering.branch_orders', '401', 'hidden', 'e8907')$$),
  '0', 'CONTROL: one told while they could open the order is no longer shown it once they cannot');

-- ---------------------------------------------------------------------------
-- The row
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.loaded()$$,
                          $$update erp.notification set delivery_decision_id = null
                             where delivery_decision_id = pg_temp.u('e8904')$$),
  '23001 notification_is_read_once', 'CONTROL: which delivery a line is about never changes');

select is(pg_temp.refusal($$insert into erp.notification (kind, recipient_id, facility_id, data)
                            values ('delivery_loaded', pg_temp.u('901'), pg_temp.u('401'), '{}')$$),
  '23514 notification_names_its_source', 'CONTROL: a load line names its delivery decision');

select is(pg_temp.refusal($$select pg_temp.loaded()$$,
                          $$insert into erp.notification (kind, recipient_id, facility_id, delivery_decision_id, data)
                            values ('stock_low', pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('e8904'), '{}')$$),
  '23514 notification_names_its_source', 'CONTROL: only a load line names a delivery decision');

select * from finish();
rollback;

-- pgTAP · lot expiry alerts: the bell at a lot's warning period and again at its expiry
--
-- 0030 is module 14's step 1b (ADR-0037 §7, L4). Nothing is written when a lot's day comes, so
-- the bell sweeps when it is read: the first count or page after a lot has crossed finds it,
-- records it once per lot and stage in erp.lot_alert_log, and tells whoever may read that
-- facility's stock and items then. Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 230: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0089): every lot is of unknown expiry, so nothing is due. Each case gives the rice
-- (…4111) a rule, warned 2 days before, and receives purchase order …5902's line 1 (bags of
-- 5 kg) at WH-001 (…0403) with the expiry it needs. A lot that has already expired is received
-- stated late, ten days ago, as a label read then.
--
-- Who: the administrator (…0900) and the warehouse manager (…0904) read WH-001's stock and items;
-- the factory manager (…0908) reads FA-001's alone; the accountant (…0907) has a bell and no
-- stock. Each has 'platform.notifications' read (0035).
--
-- Fixture ids are …0e30NN, a range no seed row and no other suite uses.

begin;
select plan(23);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- WH-001's business day, and a day so many from it, as text.
create function pg_temp.day(p_days integer default 0) returns text language sql stable as $f$
  select to_char((now() at time zone 'Asia/Riyadh')::date + p_days, 'YYYY-MM-DD')
$f$;

-- The rice warned p_warning days before its expiry.
create function pg_temp.rule(p_warning integer default 2) returns void language sql as $f$
  select erp.set_lot_rule(pg_temp.u('e3001'), pg_temp.u('4111'), p_warning, null, null, 'testing', pg_temp.u('900'), now())
$f$;

-- p_bags bags of rice received at WH-001 expiring p_days from today, stated p_ago days late.
create function pg_temp.receive(p_id text, p_bags text, p_days integer, p_ago integer default 0)
returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('5902'),
           case when p_ago = 0 then null else now() - make_interval(days => p_ago) end,
           jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', p_bags, 'expiry_date', pg_temp.day(p_days))),
           null, pg_temp.u('904'), now())
$f$;

-- A person's bell, counted at WH-001 (or organisation-wide): the read that sweeps.
create function pg_temp.bell(p_person text, p_facility text default null) returns integer language sql as $f$
  select erp.count_unread_notifications(pg_temp.u(p_person), pg_temp.u(p_facility))
$f$;

-- What the sweep recorded, by stage: kind:on_hand@expiry in days from today.
create function pg_temp.alerts() returns text language sql stable as $f$
  select coalesce(string_agg(a.kind || ':' || trim_scale(a.on_hand) || '@'
                             || (a.expires_on - (now() at time zone 'Asia/Riyadh')::date),
                             ',' order by a.kind, a.alert_id), 'none')
    from erp.lot_alert_log a
$f$;

-- Who was told of a lot, and of which stage: recipient's last four:kind.
create function pg_temp.told() returns text language sql stable as $f$
  select coalesce(string_agg(right(n.recipient_id::text, 4) || ':' || n.kind, ',' order by n.recipient_id, n.kind), 'nobody')
    from erp.notification n where n.lot_alert_id is not null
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
-- Structure and the seed
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp' and table_name = 'lot_alert_log'),
  0::bigint, 'the runtime holds no privilege on the alert log');
select ok(not has_function_privilege('erp_app', 'erp.sweep_lot_alerts()', 'execute')
          and has_function_privilege('erp_app', 'erp.count_unread_notifications(uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.list_notifications(uuid, uuid, bigint, integer)', 'execute'),
  'the runtime sweeps only by reading its bell: the sweep itself is granted to nobody');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$, $$select pg_temp.bell('904', '403')$$),
  'none / nobody', 'the seed''s lots are of unknown expiry: a bell read finds nothing to tell');

-- ---------------------------------------------------------------------------
-- The sweep (L4)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$),
  'lot_due:5@1 / 0900:lot_due,0904:lot_due',
  'a lot a day from expiry, warned two days before, is found at the next bell read and told to WH-001''s readers of stock and items, the reader included');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$),
  'none / nobody', 'CONTROL: nothing is told before a bell is read: an expiry arrives with no write');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 3)$$, $$select pg_temp.bell('904', '403')$$),
  'none / nobody', 'CONTROL: a lot three days from expiry, warned two days before, is in date and told nothing');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule(0)$$, $$select pg_temp.receive('e3002', '1', 0)$$, $$select pg_temp.bell('904', '403')$$),
  'lot_due:5@0 / 0900:lot_due,0904:lot_due', 'a warning period of 0 tells on the expiry day itself, as the lot list reads it due');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '2', -3, 10)$$, $$select pg_temp.bell('904', '403')$$),
  'lot_expired:10@-3 / 0900:lot_expired,0904:lot_expired',
  'a lot first found expired is told expired, and not warned behind it as though still in date');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || (select count(*) from erp.notification where lot_alert_id is not null)$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$select pg_temp.bell('900')$$, $$select erp.list_notifications(pg_temp.u('904'), pg_temp.u('403'))$$),
  'lot_due:5@1 / 2', 'once per lot and stage: the next reads, a page among them, find it already told');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('907')$$),
  'lot_due:5@1 / 0900:lot_due,0904:lot_due',
  'one bell read anywhere tells every facility''s readers: the accountant''s, who reads no stock and is told nothing');
select is(pg_temp.after($$select pg_temp.alerts() || ' / ' || pg_temp.told()$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$,
  $$select erp.record_stock_adjustment(pg_temp.u('e3003'), pg_temp.u('403'), 'waste', null,
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '5',
        'lot_id', (select l.lot_id from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                    where e.decision_id = pg_temp.u('e3002')))),
      'testing', null, pg_temp.u('904'), now())$$,
  $$select pg_temp.bell('904', '403')$$),
  'none / nobody', 'a lot written off before anyone looked holds nothing, and is not news');
select is(pg_temp.after($$select string_agg(right(recipient_id::text, 4), ',' order by recipient_id)
                            from erp.notification where lot_alert_id is not null$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$select pg_temp.bell('908', '404')$$),
  '0900,0904', 'the factory manager, who reads FA-001''s stock alone, is not told of WH-001''s lot');
select is(pg_temp.refusal($$select erp.count_unread_notifications(pg_temp.u('901'), null)$$),
  '23001 -', 'a caller the bell refuses is refused, by the gate asked before the sweep');

-- ---------------------------------------------------------------------------
-- What the bell shows (SUP-007)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select kind || ' ' || coalesce(stock_decision_id::text, 'no decision') || ' '
           || (items -> 0 ->> 'code') || ' ' || (items -> 0 ->> 'lot_code') || ' ' || (items -> 0 ->> 'on_hand') || ' '
           || ((items -> 0 ->> 'expires_on') = pg_temp.day(1))::text
      from erp.list_notifications(pg_temp.u('904'), pg_temp.u('403')) limit 1$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$),
  'lot_due no decision RM-RICE RM-RICE-' || to_char((now() at time zone 'Asia/Riyadh')::date, 'YYMMDD') || '-1 5 true',
  'a page sweeps too, and names the lot by its code, read now, with what it held and its expiry');
select is(pg_temp.after(
  $$select (select count(*) from jsonb_object_keys(data -> 'items' -> 0))::text || ' '
           || (select string_agg(k, ',' order by k) from jsonb_object_keys(data -> 'items' -> 0) k)
      from erp.notification where lot_alert_id is not null limit 1$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$),
  '4 expires_on,item_id,lot_id,on_hand', 'a lot notification holds ids, a quantity and a day: no name, no code');
select is(pg_temp.after($$select pg_temp.bell('904', '403')::text || ' ' || erp.mark_notifications_read(pg_temp.u('904'), pg_temp.u('403'), null)
                            || ' ' || pg_temp.bell('904', '403')$$,
  $$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$),
  '1 1 0', 'a lot notification counts, and is marked read, as any other');

-- ---------------------------------------------------------------------------
-- What holds it
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$update erp.lot_alert_log set on_hand = 1$$),
  '23001 -', 'the alert log is append-only');
select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 3)$$,
  $$insert into erp.lot_alert_log (kind, lot_id, facility_id, item_id, business_date, expires_on, warning_days, on_hand)
    select 'lot_due', l.lot_id, l.facility_id, l.item_id, (now() at time zone 'Asia/Riyadh')::date, l.expires_on, 2, l.on_hand
      from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
     where e.decision_id = pg_temp.u('e3002')$$),
  '23514 lot_alert_stage_held', 'an alert is of a stage its lot had reached on its day');
select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$insert into erp.lot_alert_log (kind, lot_id, facility_id, item_id, business_date, expires_on, warning_days, on_hand)
    select kind, lot_id, facility_id, item_id, business_date, expires_on, warning_days, on_hand from erp.lot_alert_log$$),
  '23505 lot_alert_once_per_lot_and_stage', 'once per lot and stage, by the log''s own key');
select is(pg_temp.refusal(
  $$insert into erp.notification (kind, recipient_id, facility_id, stock_decision_id) values ('lot_due', pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('5708'))$$),
  '23514 notification_names_its_source', 'a lot notification names an alert, never a stock decision');
select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$insert into erp.notification (kind, recipient_id, facility_id, lot_alert_id)
    select 'lot_expired', pg_temp.u('907'), facility_id, alert_id from erp.lot_alert_log$$),
  '23503 notification_at_its_alerts_facility', 'a notification is of its alert''s stage, at its alert''s facility');
select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$insert into erp.notification (kind, recipient_id, facility_id, lot_alert_id)
    select kind, pg_temp.u('904'), facility_id, alert_id from erp.lot_alert_log$$),
  '23505 notification_once_per_person_per_alert', 'one per person per alert');
select is(pg_temp.refusal($$select pg_temp.rule()$$, $$select pg_temp.receive('e3002', '1', 1)$$, $$select pg_temp.bell('904', '403')$$,
  $$update erp.notification set lot_alert_id = null, kind = 'stock_low', stock_decision_id = pg_temp.u('5708'),
      read_at = now() where lot_alert_id is not null$$),
  '23001 notification_is_read_once', 'a lot notification changes once, from unread to read, and its alert never');

select * from finish();
rollback;

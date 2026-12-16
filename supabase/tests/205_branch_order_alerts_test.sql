-- pgTAP · branch order alerts: the bell tells each side of a branch order what the other did
--
-- 0032 is module 10's bell (ADR-0034 question 4). Each decision about a branch order tells the
-- side that did not make it, whoever may open the order there, never the person who made it:
-- the supplier of an order placed, changed, received or withdrawn while it waited; the branch
-- of one approved, rejected, sent, cancelled once approved, or a dispatch or receipt reversed.
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 240: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0087, as in 200): BR-001's (…0401) waiting order …6402, placed by …0901 (decision
-- …6303); BR-002's (…0402) approved order …6403 (…6305); both to WH-001 (…0403). The seed's
-- own decisions told nobody: a position is not news.
--
-- Who: at BR-001 the workers …0901, …0902 and …0906 (…0905 is suspended); at BR-002 …0903; the
-- administrator (…0900) and the warehouse manager (…0904) are organisation-wide; the factory
-- manager (…0908) works at FA-001 alone; the accountant (…0907) has a bell and no branch orders.
--
-- Fixture ids are …0e1aNN, a range no seed row and no other suite uses. Riyadh is three hours
-- ahead of UTC.

begin;
select plan(24);

-- ---------------------------------------------------------------------------
-- Helpers — 200's, as far as these cases need them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- At BR-001, inside its 150 m area, or with no position at all.
create function pg_temp.pos(p_where text) returns numeric[] language sql immutable as $f$
  select case p_where when 'here' then array[24.713700, 46.675300, 20]::numeric[]
                      else array[null, null, null]::numeric[] end
$f$;

create function pg_temp.lines(variadic p text[]) returns text language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('item_unit_id', pg_temp.u(p[i]), 'quantity', p[i + 1]) order by i), '[]')::text
    from generate_series(1, coalesce(array_length(p, 1), 0), 2) i
$f$;

create function pg_temp.found(variadic p text[]) returns text language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('line_no', p[i]::int, 'short_quantity', p[i + 1],
                                               'damaged_quantity', p[i + 2]) order by i), '[]')::text
    from generate_series(1, coalesce(array_length(p, 1), 0), 3) i
$f$;

create function pg_temp.place(p_id text, p_order text, p_at text, p_lines text, p_actor text default '901',
                              p_where text default 'here')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.place_branch_order(pg_temp.u(p_id), pg_temp.u(p_order), pg_temp.u(p_at), pg_temp.u('401'),
                                 pg_temp.u('403'), p_lines::jsonb, null, p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.change(p_id text, p_order text, p_expected text, p_lines text, p_actor text default '901')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos('here');
begin
  perform erp.change_branch_order(pg_temp.u(p_id), pg_temp.u('401'), pg_temp.u(p_order), pg_temp.u(p_expected),
                                  p_lines::jsonb, null, p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.approve(p_id text, p_order text, p_expected text, p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.approve_branch_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), pg_temp.u(p_expected),
                                   null, null, pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.reject(p_id text, p_order text, p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.reject_branch_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), 'testing', pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.cancel(p_id text, p_order text, p_at text, p_actor text, p_where text default 'none')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.cancel_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), 'testing', p[1], p[2], p[3],
                                  pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.dispatch(p_id text, p_order text) returns void language plpgsql as $f$
begin
  perform erp.dispatch_branch_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), null, null, pg_temp.u('904'), now());
end
$f$;

-- Received for the organisation by the warehouse manager: BR-002 has no area, so its own
-- worker cannot receive there (200).
create function pg_temp.receive(p_id text, p_order text, p_found text) returns void language plpgsql as $f$
begin
  perform erp.receive_branch_order(pg_temp.u(p_id), null, pg_temp.u(p_order), p_found::jsonb, null,
                                   null, null, null, pg_temp.u('904'), now());
end
$f$;

create function pg_temp.unsend(p_id text, p_order text) returns void language plpgsql as $f$
begin
  perform erp.reverse_branch_order_dispatch(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), 'testing', null,
                                            pg_temp.u('904'), now());
end
$f$;

create function pg_temp.unreceive(p_id text, p_order text) returns void language plpgsql as $f$
begin
  perform erp.reverse_branch_order_receipt(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), 'testing', null,
                                           pg_temp.u('904'), now());
end
$f$;

create function pg_temp.set_state(p_capability text, p_facility text, p_state text, p_decision text)
returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, pg_temp.u(p_facility), p_state, 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, coalesce(pg_temp.u(p_facility), erp.capability_org_scope()), p_state, pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
$f$;

-- Who a decision told, and where: recipient's last four@facility's last four:kind, sorted.
create function pg_temp.told(p_decision text) returns text language sql stable as $f$
  select coalesce(string_agg(right(n.recipient_id::text, 4) || '@' || right(n.facility_id::text, 4) || ':' || n.kind,
                             ',' order by n.recipient_id), 'nobody')
    from erp.notification n where n.branch_order_decision_id = pg_temp.u(p_decision)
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

-- BR-001's waiting order withdrawn at the branch, so another can be placed there.
create function pg_temp.withdraw() returns void language sql as $f$
  select pg_temp.cancel('e1a00', '6402', '401', '901', 'here');
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_column('erp', 'notification', 'branch_order_decision_id', 'a notification may name a branch order decision');
select fk_ok('erp', 'notification', 'branch_order_decision_id', 'erp', 'branch_order_decision', 'decision_id',
  'and the decision it names exists');
select has_trigger('erp', 'branch_order_decision', 'branch_order_decision_is_notified',
  'the decision log fires the producer');
select is((select count(*)::int from pg_proc p
            where p.pronamespace = 'erp'::regnamespace
              and p.proname in ('notify_branch_order_decision', 'branch_order_told_at', 'branch_order_notification_kind')
              and has_function_privilege('erp_app', p.oid, 'EXECUTE')), 0,
  'CONTROL: the runtime calls neither the producer nor its helpers');
select ok(has_function_privilege('erp_app', 'erp.list_notifications(uuid,uuid,bigint,integer)', 'EXECUTE'),
  'the bell''s page, made again, is the runtime''s again');
select is((select count(*)::int from erp.notification where branch_order_decision_id is not null), 0,
  'the seed''s orders told nobody: a position is not news');

-- ---------------------------------------------------------------------------
-- The supplier is told what the branch did
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.told('e1a02')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e1a02', 'e1a52', '401', pg_temp.lines('4203', '1'))$$),
  '0900@0403:branch_order_placed,0904@0403:branch_order_placed',
  'CONTROL: an order placed at BR-001 tells WH-001''s readers, and none of the branch''s, its placer included');

select is(pg_temp.after($$select pg_temp.told('e1a03')$$,
                        $$select pg_temp.change('e1a03', '6402', '6303', pg_temp.lines('4203', '3'), '902')$$),
  '0900@0403:branch_order_changed,0904@0403:branch_order_changed',
  'an order changed at the branch tells its supplier');

select is(pg_temp.after($$select pg_temp.told('e1a04')$$,
                        $$select pg_temp.cancel('e1a04', '6402', '401', '901', 'here')$$),
  '0900@0403:branch_order_cancelled,0904@0403:branch_order_cancelled',
  'CONTROL: an order withdrawn while it waited tells its supplier, not the branch that withdrew it');

select is(pg_temp.after($$select pg_temp.told('e1a05')$$,
                        $$select pg_temp.dispatch('e1a06', '6403')$$,
                        $$select pg_temp.receive('e1a05', '6403', pg_temp.found('1', '0.5', '0', '2', '0', '0'))$$),
  '0900@0403:branch_order_received',
  'a receipt tells the supplier; recorded for the organisation, the person who recorded it is not told');

-- ---------------------------------------------------------------------------
-- The branch is told what the supplier did
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.told('e1a07')$$,
                        $$select pg_temp.approve('e1a07', '6402', '6303')$$),
  '0900@0401:branch_order_approved,0901@0401:branch_order_approved,0902@0401:branch_order_approved,0906@0401:branch_order_approved',
  'an approval tells the branch''s whole staff, not a suspended one, another branch''s, the factory''s or the accountant');

select is(pg_temp.after($$select pg_temp.told('e1a08')$$,
                        $$select pg_temp.reject('e1a08', '6402')$$),
  '0900@0401:branch_order_rejected,0901@0401:branch_order_rejected,0902@0401:branch_order_rejected,0906@0401:branch_order_rejected',
  'a rejection tells the branch, and not the warehouse manager who made it');

select is(pg_temp.after($$select pg_temp.told('e1a09')$$,
                        $$select pg_temp.dispatch('e1a09', '6403')$$),
  '0900@0402:branch_order_dispatched,0903@0402:branch_order_dispatched',
  'an order sent tells its branch, BR-002, and nobody at BR-001');

select is(pg_temp.after($$select pg_temp.told('e1a10')$$,
                        $$select pg_temp.cancel('e1a10', '6403', '403', '904')$$),
  '0900@0402:branch_order_cancelled,0903@0402:branch_order_cancelled',
  'CONTROL: an approved order cancelled by its supplier tells the branch, not the supplier');

select is(pg_temp.after($$select pg_temp.told('e1a11')$$,
                        $$select pg_temp.dispatch('e1a12', '6403')$$,
                        $$select pg_temp.unsend('e1a11', '6403')$$),
  '0900@0402:branch_order_dispatch_reversed,0903@0402:branch_order_dispatch_reversed',
  'a dispatch reversed tells the branch it is not coming');

select is(pg_temp.after($$select pg_temp.told('e1a13')$$,
                        $$select pg_temp.dispatch('e1a14', '6403')$$,
                        $$select pg_temp.receive('e1a15', '6403', pg_temp.found('1', '0', '0', '2', '0', '0'))$$,
                        $$select pg_temp.unreceive('e1a13', '6403')$$),
  '0900@0402:branch_order_receipt_reversed,0903@0402:branch_order_receipt_reversed',
  'a receipt reversed tells the branch');

-- ---------------------------------------------------------------------------
-- Who, and only when it happens
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.told('e1a16')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e1a16', 'e1a56', null, pg_temp.lines('4203', '1'), '904', 'none')$$),
  '0900@0403:branch_order_placed',
  'placed for the organisation, the supplier is told as of a branch''s order, the placer excepted');

-- A receipt is not new work (0026), so it is recorded where the capability has since been
-- hidden at the supplier: nobody there may open the order, so nobody is told.
select is(pg_temp.after($$select pg_temp.told('e1a17')$$,
                        $$select pg_temp.dispatch('e1a25', '6403')$$,
                        $$select pg_temp.set_state('ordering.branch_orders', '403', 'hidden', 'e1a18')$$,
                        $$select pg_temp.receive('e1a17', '6403', pg_temp.found('1', '0', '0', '2', '0', '0'))$$),
  'nobody',
  'CONTROL: where branch orders are hidden at the side told, nobody there is told, the administrator included');

select is(pg_temp.after($$select count(*)::text from erp.notification where branch_order_decision_id is not null$$,
                        $$select pg_temp.refusal($q$select pg_temp.change('e1a19', '6402', '6301', pg_temp.lines('4203', '3'))$q$)$$),
  '0',
  'a refused decision tells nobody');

select is(pg_temp.after($$select string_agg(distinct n.data::text, ',') || ' ×' || count(*)
                            from erp.notification n where n.branch_order_decision_id = pg_temp.u('e1a20')$$,
                        $$select pg_temp.reject('e1a20', '6402')$$),
  '{"branch_order_id": "01936f00-0000-7000-8000-000000006402"} ×4',
  'a notification holds the order''s id and nothing more: no number, no note (SUP-007)');

-- ---------------------------------------------------------------------------
-- The bell's page, and the guard
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select l.kind || ' ' || l.facility_code || ' ' || (l.branch_order ->> 'number') || ' '
                                 || (l.branch_order ->> 'branch_code') || '>' || (l.branch_order ->> 'supplier_code') || ' '
                                 || (l.branch_order ->> 'branch_order_id') || ' ' || l.items::text
                            from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401')) l$$,
                        $$select pg_temp.approve('e1a21', '6402', '6303')$$),
  'branch_order_approved BR-001 WH-001-BO-20261005-0001 BR-001>WH-001 01936f00-0000-7000-8000-000000006402 []',
  'the page names the order by its number and both sides'' codes, read now');

select is(pg_temp.after($$select count(*)::text from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401'))$$,
                        $$select pg_temp.approve('e1a22', '6402', '6303')$$,
                        $$select pg_temp.set_state('ordering.branch_orders', '401', 'hidden', 'e1a23')$$),
  '0',
  'CONTROL: one told while it could open the order is no longer shown it once it cannot');

select is(pg_temp.after($$select pg_temp.refusal($q$update erp.notification set branch_order_decision_id = pg_temp.u('6305')
                                                      where branch_order_decision_id = pg_temp.u('e1a24')$q$)$$,
                        $$select pg_temp.approve('e1a24', '6402', '6303')$$),
  '23001 notification_is_read_once',
  'what a notification is about never changes, the owner included');

select is(pg_temp.after($$select pg_temp.refusal($q$insert into erp.notification (kind, recipient_id, facility_id, data)
                                                     values ('branch_order_placed', pg_temp.u('900'), pg_temp.u('403'), '{}')$q$)$$,
                        $$select set_config('test.nothing', '', true)$$),
  '23514 notification_names_its_source',
  'a branch order notification names its decision');

select * from finish();
rollback;

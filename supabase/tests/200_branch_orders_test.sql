-- pgTAP · branch orders: what a branch asks its warehouse or factory for, what is sent, and
-- what arrives
--
-- 0026 is module 10: one decision log projected as the order, its lines written once by the
-- decision that states them, and receipt lines bound to the stock they returned (ADR-0034,
-- B1–B7). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 190: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did.
--
-- The seed (0087): BR-001's (…0401) rejected order …6401 and its waiting order …6402 (2 cartons
-- of chicken …4203, a carton of 200 meal boxes …4212), placed at 08:00 Riyadh on 5 October,
-- decision …6303; BR-002's (…0402) order …6403, placed after WH-001's cut-off and approved
-- (…6305) raised to 2 cartons of chicken with 50 loose meal boxes (…4211) added. All three
-- are to WH-001 (…0403), which supplies the chicken and the meal boxes (0085) and holds
-- 121.5 kg of chicken and 500 meal boxes (0070). FA-001 (…0404) supplies the strips (…4102).
-- Chicken is 190.00 a carton from 15 September; meal boxes 40.00 a carton, nothing loose.
--
-- Who: branch workers place and receive — …0901 and …0902 at BR-001, which has an area of
-- 150 m round 24.7136, 46.6753; …0903 at BR-002, which has none; the warehouse manager (…0904),
-- organisation-wide, approves, sends and reverses, and may act for a branch; the factory
-- manager (…0908) does the same at FA-001 alone; the accountant (…0907) holds nothing here.
--
-- Fixture ids are …0e26NN, a range no seed row and no other suite uses. Riyadh is three
-- hours ahead of UTC.

begin;
select plan(119);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- Where the device is: at BR-001, nowhere, two kilometres off, or vaguely there.
create function pg_temp.pos(p_where text) returns numeric[] language sql immutable as $f$
  select case p_where when 'here' then array[24.713700, 46.675300, 20]::numeric[]
                      when 'far' then array[24.731600, 46.675300, 20]::numeric[]
                      when 'vague' then array[24.713700, 46.675300, 500]::numeric[]
                      else array[null, null, null]::numeric[] end
$f$;

-- Lines as pairs of (pack, quantity): ('4203', '1.5', '4212', '1').
create function pg_temp.lines(variadic p text[]) returns text language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('item_unit_id', pg_temp.u(p[i]), 'quantity', p[i + 1]) order by i), '[]')::text
    from generate_series(1, coalesce(array_length(p, 1), 0), 2) i
$f$;

-- What arrived, as triples of (line, short, damaged).
create function pg_temp.found(variadic p text[]) returns text language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('line_no', p[i]::int, 'short_quantity', p[i + 1],
                                               'damaged_quantity', p[i + 2]) order by i), '[]')::text
    from generate_series(1, coalesce(array_length(p, 1), 0), 3) i
$f$;

create function pg_temp.place(p_id text, p_order text, p_at text, p_branch text, p_supplier text, p_lines text,
                              p_actor text default '901', p_where text default 'here')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.place_branch_order(pg_temp.u(p_id), pg_temp.u(p_order), pg_temp.u(p_at), pg_temp.u(p_branch),
                                 pg_temp.u(p_supplier), p_lines::jsonb, 'testing', p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.change(p_id text, p_order text, p_at text, p_expected text, p_lines text,
                               p_actor text default '901', p_where text default 'here')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.change_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), pg_temp.u(p_expected),
                                  p_lines::jsonb, null, p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.approve(p_id text, p_order text, p_at text, p_expected text, p_lines text default null,
                                p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.approve_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), pg_temp.u(p_expected),
                                   p_lines::jsonb, null, pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.reject(p_id text, p_order text, p_at text, p_note text default 'testing', p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.reject_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), p_note, pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.cancel(p_id text, p_order text, p_at text, p_note text default 'testing',
                               p_actor text default '904', p_where text default 'none')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.cancel_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), p_note, p[1], p[2], p[3],
                                  pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.dispatch(p_id text, p_order text, p_at text default '403', p_actor text default '904',
                                 p_override text default null)
returns void language plpgsql as $f$
begin
  perform erp.dispatch_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), null, p_override,
                                    pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.receive(p_id text, p_order text, p_at text, p_found text,
                                p_actor text default '904', p_where text default 'none')
returns void language plpgsql as $f$
declare
  p numeric[] := pg_temp.pos(p_where);
begin
  perform erp.receive_branch_order(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), p_found::jsonb, null,
                                   p[1], p[2], p[3], pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.unsend(p_id text, p_order text, p_at text default '403', p_note text default 'testing',
                               p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.reverse_branch_order_dispatch(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), p_note, null,
                                            pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.unreceive(p_id text, p_order text, p_at text default '403', p_note text default 'testing',
                                  p_actor text default '904')
returns void language plpgsql as $f$
begin
  perform erp.reverse_branch_order_receipt(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_order), p_note, null,
                                           pg_temp.u(p_actor), now());
end
$f$;

create function pg_temp.state(p_order text) returns text language sql as $f$
  select coalesce((select o.state from erp.branch_order o where o.branch_order_id = pg_temp.u(p_order)), 'none')
$f$;

-- An order's lines in force, as 'pack×quantity@price=amount' in line order.
create function pg_temp.lines_of(p_order text) returns text language sql as $f$
  select string_agg(right(l.item_unit_id::text, 4) || '×' || trim_scale(l.quantity) || '@' || l.price_minor
                    || '=' || l.amount_minor, ' ' order by l.line_no)
    from erp.branch_order o join erp.branch_order_line l on l.decision_id = o.lines_decision_id
   where o.branch_order_id = pg_temp.u(p_order)
$f$;

create function pg_temp.on_hand(p_facility text, p_item text) returns text language sql as $f$
  select coalesce((select trim_scale(b.on_hand)::text from erp.stock_balance b
                    where b.facility_id = pg_temp.u(p_facility) and b.item_id = pg_temp.u(p_item)), 'none')
$f$;

-- A capability's state at a facility, or organisation-wide when p_facility is NULL.
create function pg_temp.set_state(p_capability text, p_facility text, p_state text, p_decision text)
returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, pg_temp.u(p_facility), p_state, 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, coalesce(pg_temp.u(p_facility), erp.capability_org_scope()), p_state, pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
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

-- A refusal on the way is the case's answer, so it fails that case by name rather than
-- aborting the suite.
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

-- BR-001's waiting order withdrawn by its worker at the branch, so another can be placed.
create function pg_temp.withdraw() returns void language sql as $f$
  select pg_temp.cancel('e2600', '6402', '401', 'testing', '901', 'here');
$f$;

-- ---------------------------------------------------------------------------
-- Structure and privilege
-- ---------------------------------------------------------------------------

select has_table('erp', 'branch_order_decision', 'erp.branch_order_decision exists');
select has_table('erp', 'branch_order', 'erp.branch_order exists');
select has_table('erp', 'branch_order_line', 'erp.branch_order_line exists');
select has_table('erp', 'branch_order_receipt_line', 'erp.branch_order_receipt_line exists');
select fk_ok('erp', 'branch_order', 'as_of_decision_id', 'erp', 'branch_order_decision', 'decision_id',
  'an order names the decision that put it in its state (I-8)');
select is((select count(*)::int from unnest(array['branch_order_decision', 'branch_order', 'branch_order_line',
                                                  'branch_order_receipt_line']) t
            where has_table_privilege('erp_app', 'erp.' || t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')), 0,
  'the runtime has no privilege on any of the four tables');
select ok(has_function_privilege('erp_app', 'erp.place_branch_order(uuid,uuid,uuid,uuid,uuid,jsonb,text,numeric,numeric,numeric,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.change_branch_order(uuid,uuid,uuid,uuid,jsonb,text,numeric,numeric,numeric,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.approve_branch_order(uuid,uuid,uuid,uuid,jsonb,text,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.reject_branch_order(uuid,uuid,uuid,text,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.cancel_branch_order(uuid,uuid,uuid,text,numeric,numeric,numeric,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.dispatch_branch_order(uuid,uuid,uuid,text,text,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.receive_branch_order(uuid,uuid,uuid,jsonb,text,numeric,numeric,numeric,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.reverse_branch_order_dispatch(uuid,uuid,uuid,text,text,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.reverse_branch_order_receipt(uuid,uuid,uuid,text,text,uuid,timestamptz)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.branch_orders(uuid,uuid,text,bigint,integer)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.get_branch_order(uuid,uuid,uuid)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.branch_order_catalogue(uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'the runtime calls the twelve routes');
select is((select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
            where p.pronamespace = 'erp'::regnamespace
              and p.proname in ('assert_branch_order_decision_is_new', 'branch_order_acting_at', 'assert_branch_order_side',
                                'lock_branch_order', 'assert_branch_order_unchanged', 'branch_order_note',
                                'branch_order_priced_lines', 'branch_order_lines_as_stated', 'insert_branch_order_lines',
                                'assert_branch_order_facilities', 'branch_order_dispatch', 'assert_branch_order_read_scope',
                                'branch_order_total', 'branch_order_is_fixed', 'branch_order_record_is_fixed',
                                'branch_order_log_is_append_only', 'post_stock')
              and has_function_privilege('erp_app', p.oid, 'EXECUTE')), '',
  'CONTROL: not the helpers, the guards or the seam, in any overload');
select ok((select count(*) from erp.capability where capability_key = 'ordering.branch_orders') = 1
      and (select count(*) from erp.role_permission
            where role_key = 'administrator' and capability_key = 'ordering.branch_orders') = 3,
  'the capability is registered, and the administrator reads, writes and approves');

-- ---------------------------------------------------------------------------
-- The log, the order and its lines hold
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.branch_order_decision set note = 'x'$$), '23001 -', 'the log refuses UPDATE');
select is(pg_temp.refusal($$delete from erp.branch_order_decision$$), '23001 -', 'and DELETE');
select is(pg_temp.refusal($$truncate erp.branch_order_decision cascade$$), '23001 -', 'and TRUNCATE');
select is(pg_temp.refusal($$delete from erp.branch_order$$), '23001 branch_order_never_deleted',
  'an order is never deleted: it is rejected or cancelled');
select is(pg_temp.refusal($$truncate erp.branch_order cascade$$), '23001 -', 'nor truncated');
select is(pg_temp.refusal($$update erp.branch_order set number = 'X' where branch_order_id = pg_temp.u('6402')$$),
  '23001 branch_order_fixed', 'an order is fixed as placed, by the owner too');
select is(pg_temp.refusal($$update erp.branch_order set state = 'received' where branch_order_id = pg_temp.u('6402')$$),
  '23001 branch_order_state_moves_by_its_lifecycle', 'a waiting order is never received without being sent');
select is(pg_temp.refusal($$update erp.branch_order set lines_decision_id = pg_temp.u('6304')
                              where branch_order_id = pg_temp.u('6403')$$),
  '23001 branch_order_lines_fixed', 'an approved order''s lines are fixed (B3)');
select is(pg_temp.refusal($$update erp.branch_order_line set quantity = 9 where decision_id = pg_temp.u('6303')$$), '23001 -',
  'a line is written once');
select is(pg_temp.refusal($$delete from erp.branch_order_line$$), '23001 -', 'and never deleted');
select is(pg_temp.refusal($$truncate erp.branch_order_receipt_line$$), '23001 -', 'nor a receipt line truncated');

-- The seed, as its readers see it.
select is((select string_agg(o.number || ':' || o.state, ' ' order by o.number) from erp.branch_order o),
  'WH-001-BO-20261004-0001:rejected WH-001-BO-20261005-0001:pending WH-001-BO-20261005-0002:approved',
  'the seed holds a rejected, a waiting and an approved order');
select is(pg_temp.lines_of('6403'), '4203×2@19000=38000 4211×50@0=0',
  'the approved order''s lines are its approval''s, raised and added to (B7)');
select is((select o.for_date::text from erp.branch_order o where o.branch_order_id = pg_temp.u('6403')), '2026-10-06',
  'placed after the cut-off, it is for the next day (ADR-0033 O3)');

-- ---------------------------------------------------------------------------
-- Placing (INV-008)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$),
  '23001 branch_order_one_pending', 'CONTROL: BR-001 has an order waiting at WH-001, so a second is a change to it');
select is(pg_temp.after($$select pg_temp.state('e2651') || ':' || pg_temp.lines_of('e2651')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1.5', '4212', '1'))$$),
  'pending:4203×1.5@19000=28500 4212×1@4000=4000',
  'a worker at the branch places an order, each line at the price in force now (ADR-0027 §8)');
select ok(pg_temp.after($$select (o.number ~ '^WH-001-BO-[0-9]{8}-[0-9]{4}$'
                                  and o.number = 'WH-001-BO-' || to_char(o.business_date, 'YYYYMMDD') || '-'
                                                 || lpad(o.day_seq::text, 4, '0')
                                  and o.business_date = (o.placed_at at time zone 'Asia/Riyadh')::date
                                  and o.for_date = erp.order_day_for(o.placed_at, 'Asia/Riyadh', time '14:00')
                                  and o.cutoff_decision_id = pg_temp.u('6211')
                                  and o.placed_by = pg_temp.u('901') and o.placed_at > now())::text
                              from erp.branch_order o where o.branch_order_id = pg_temp.u('e2651')$$,
                          $$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$)::boolean,
  'numbered in WH-001''s day, dated by WH-001''s cut-off, which it names, at the clock read under its lock (ADR-0033 §6)');
select is(pg_temp.after($$select o.day_seq::text from erp.branch_order o where o.branch_order_id = pg_temp.u('e2653')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$,
                        $$select pg_temp.cancel('e2602', 'e2651', '401', 'testing', '901', 'here')$$,
                        $$select pg_temp.place('e2603', 'e2653', '401', '401', '403', pg_temp.lines('4203', '1'))$$),
  '2', 'the next order of the day is numbered after it, a withdrawn one still counted');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'), '901', 'none')$$),
  '23514 position_required', 'at the branch, a worker is asked where they are (B5)');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'), '901', 'far')$$),
  '23001 position_outside_facility', 'and refused two kilometres away');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'), '901', 'vague')$$),
  '23514 position_too_vague', 'and with a position vaguer than 100 m');
select is((select count(*)::int from information_schema.columns
            where table_schema = 'erp' and table_name like 'branch_order%'
              and (column_name ~ 'lat|lon|distance|accuracy|position')), 0,
  'no position or distance is kept anywhere (B6)');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', '402', '402', '403', pg_temp.lines('4203', '1'), '903', 'here')$$),
  '23001 facility_has_no_area', 'a branch with no area takes no order from its workers there');
select is(pg_temp.after($$select pg_temp.state('e2651')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e2601', 'e2651', null, '401', '403', pg_temp.lines('4203', '1'), '904', 'none')$$),
  'pending', 'CONTROL: someone acting for the organisation is not asked where they are (B5)');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', null, '401', '403', pg_temp.lines('4203', '1'), '901', 'none')$$),
  '23001 -', 'a branch worker acts at their branch, not for the organisation');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', '402', '402', '403', pg_temp.lines('4203', '1'), '901', 'here')$$),
  '23001 -', 'nor at another branch');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', '401', '402', '403', pg_temp.lines('4203', '1'), '901', 'here')$$),
  '23001 branch_order_acted_at_its_branch', 'nor for another branch from their own');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', '404', '401', '404', pg_temp.lines('4207', '1'), '908', 'none')$$),
  '23001 branch_order_acted_at_its_branch', 'a supplier does not place a branch''s order from where it sends');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', null, '401', '403', pg_temp.lines('4203', '1'), '907', 'none')$$),
  '23001 -', 'CONTROL: the accountant holds nothing here (IAM-003)');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.set_state('ordering.branch_orders', '403', 'withdrawn', 'e2690')$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$),
  '23001 -', 'an order is new work at its supplier too: none to a supplier where branch orders are withdrawn');
select is(pg_temp.refusal($$select pg_temp.set_state('ordering.branch_orders', null, 'hidden', 'e2690')$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$),
  '23001 -', 'and none at all while the module is hidden');

-- What is ordered.
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4227', '1'))$$),
  'P0002 item_unit_exists', 'another brand''s pack answers as missing (the brand fence)');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '404', pg_temp.lines('4203', '1'))$$),
  '23001 branch_order_line_not_supplied', 'CONTROL: nor ordered from a facility that does not supply it');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4209', '1'))$$),
  '23001 transfer_price_conversion_is_active', 'a retired pack is not ordered');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4210', '1'))$$),
  'P0002 transfer_price_exists', 'nor a pack with no transfer price: never sent at nothing, as the warehouse sent it');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403',
                                                 '[{"item_unit_id": "01936f00-0000-7000-8000-000000004203", "quantity": 1}]')$$),
  '23514 branch_order_line_quantity_is_exact', 'a quantity sent as a number is refused, never passed through a float');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '0'))$$),
  '23514 branch_order_line_quantity_is_exact', 'a quantity ordered is more than nothing');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '999999999999'))$$),
  '23514 branch_order_line_base_is_exact', 'a quantity more than any store holds in the base unit is refused');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1', '4203', '2'))$$),
  '23514 branch_order_line_pack_once', 'one line per pack');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403',
                                                 '[{"item_unit_id": "01936f00-0000-7000-8000-000000004203", "quantity": "1", "price_minor": 1}]')$$),
  '23514 branch_order_lines_are_stated', 'a line carries its pack and quantity, and no price of its own');
select is(pg_temp.refusal($$select pg_temp.withdraw()$$,
                          $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', '[]')$$),
  '23514 branch_order_lines_are_stated', 'an order has a line');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', null, '403', '404', pg_temp.lines('4207', '1'), '904', 'none')$$),
  '23001 branch_order_for_a_branch', 'an order is for a branch');
select is(pg_temp.refusal($$select pg_temp.place('e2601', 'e2651', null, '401', '402', pg_temp.lines('4203', '1'), '904', 'none')$$),
  '23001 ordering_facility_supplies_nothing', 'and from a warehouse or factory');
select is(pg_temp.refusal($$select pg_temp.place('e2601', '6402', null, '402', '403', pg_temp.lines('4203', '1'), '904', 'none')$$),
  '23505 branch_order_placed_once', 'an order id is placed once');
select is(pg_temp.refusal($$select pg_temp.place('6303', 'e2651', null, '402', '403', pg_temp.lines('4203', '1'), '904', 'none')$$),
  '23505 branch_order_decision_pkey', 'a retry is answered as a retry, on the log''s key');

-- ---------------------------------------------------------------------------
-- Changing a waiting order
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.lines_of('6402') || ' ' || o.number || ' ' || o.for_date
                            from erp.branch_order o where o.branch_order_id = pg_temp.u('6402')$$,
                        $$select pg_temp.change('e2604', '6402', '401', '6303', pg_temp.lines('4212', '2', '4203', '3'))$$),
  '4212×2@4000=8000 4203×3@19000=57000 WH-001-BO-20261005-0001 2026-10-05',
  'its lines are stated again whole; it keeps its number, its day, and the prices of its moment');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6402', '401', '6301', pg_temp.lines('4203', '3'))$$),
  '23001 branch_order_stale', 'against the decision the person read');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6402', '401', null, pg_temp.lines('4203', '3'))$$),
  '23001 branch_order_stale', 'which it always states');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6402', '401', '6303', pg_temp.lines('4203', '3'), '901', 'none')$$),
  '23514 position_required', 'at the branch, from the branch');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6403', '401', '6305', pg_temp.lines('4203', '3'))$$),
  'P0002 branch_order_exists', 'CONTROL: another branch''s order answers as missing');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6403', null, '6305', pg_temp.lines('4203', '3'), '904', 'none')$$),
  '23001 branch_order_not_pending', 'an approved order is not changed (B3)');

-- ---------------------------------------------------------------------------
-- Approving, rejecting and cancelling
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.state('6402') || ':' || pg_temp.lines_of('6402')$$,
                        $$select pg_temp.approve('e2605', '6402', '403', '6303')$$),
  'approved:4203×2@19000=38000 4212×1@4000=4000', 'the supplier approves an order as it stands');
select is(pg_temp.after($$select pg_temp.lines_of('6402') || ' ' || (select o.lines_decision_id = pg_temp.u('e2605')
                                                                        from erp.branch_order o
                                                                       where o.branch_order_id = pg_temp.u('6402'))::text$$,
                        $$select pg_temp.approve('e2605', '6402', '403', '6303', pg_temp.lines('4203', '3', '4211', '20'))$$),
  '4203×3@19000=57000 4211×20@0=0 true',
  'or raises a line, leaves one out and adds another it supplies, priced at the order''s moment (B7)');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6402', '403', '6303', pg_temp.lines('4227', '1'))$$),
  'P0002 item_unit_exists', 'CONTROL: but adds nothing of another brand''s');
select is(pg_temp.refusal($$select pg_temp.change('e2604', '6402', '401', '6303', pg_temp.lines('4203', '9'))$$,
                          $$select pg_temp.approve('e2605', '6402', '403', '6303')$$),
  '23001 branch_order_stale', 'an approval of what the branch has since changed is stale');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6402', '401', '6303', null, '901')$$),
  '23001 branch_order_acted_at_its_supplier', 'a branch does not approve its own order');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6402', '404', '6303', null, '908')$$),
  'P0002 branch_order_exists', 'CONTROL: and the factory''s manager does not see the warehouse''s orders');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6403', '403', '6305')$$),
  '23001 branch_order_not_pending', 'nor is an order approved twice');
select is(pg_temp.after($$select pg_temp.state('6402')$$, $$select pg_temp.reject('e2606', '6402', '403')$$),
  'rejected', 'the supplier rejects a waiting order');
select is(pg_temp.refusal($$select pg_temp.reject('e2606', '6402', '403', '  ')$$),
  '23514 branch_order_note_is_stated', 'saying why');
select is(pg_temp.after($$select pg_temp.state('6402')$$, $$select pg_temp.cancel('e2607', '6402', '401', 'testing', '901', 'here')$$),
  'cancelled', 'a worker at the branch withdraws its waiting order');
select is(pg_temp.refusal($$select pg_temp.cancel('e2607', '6402', '403')$$),
  '23001 branch_order_not_approved', 'the supplier rejects a waiting order rather than cancelling it');
select is(pg_temp.after($$select pg_temp.state('6403')$$, $$select pg_temp.cancel('e2607', '6403', '403')$$),
  'cancelled', 'and cancels an approved one it cannot send');
select is(pg_temp.refusal($$select pg_temp.cancel('e2607', '6403', '402', 'testing', '903', 'none')$$),
  '23001 branch_order_not_pending', 'which its branch no longer can');
select is(pg_temp.refusal($$select pg_temp.cancel('e2607', '6403', '403', null)$$),
  '23514 branch_order_note_is_stated', 'a cancellation says why');
select is(pg_temp.refusal($$select pg_temp.cancel('e2607', '6401', '403')$$),
  '23001 branch_order_is_finished', 'a rejected order is finished');

-- ---------------------------------------------------------------------------
-- Sending (B1)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.state('6403') || ':' || pg_temp.on_hand('403', '4101') || ':' || pg_temp.on_hand('403', '4104')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$),
  'dispatched:101.5:450', 'stock leaves the supplier when the order is sent, every line as approved');
select is(pg_temp.after($$select d.kind || ':' || f.code || ':'
                                 || (select string_agg(e.line_no || e.direction || right(e.item_unit_id::text, 4) || '×'
                                                       || trim_scale(e.quantity), ' ' order by e.line_no)
                                       from erp.stock_ledger e where e.decision_id = d.decision_id)
                            from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
                           where d.decision_id = pg_temp.u('e2608')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$),
  'dispatch:WH-001:1out4203×2 2out4211×50', 'as a stock decision of kind dispatch under the order decision''s own id');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6402')$$),
  '23001 branch_order_not_approved', 'a waiting order is not sent');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403', '402', '903')$$),
  '23001 branch_order_acted_at_its_supplier', 'nor sent by its branch');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6402', '403', '6303', pg_temp.lines('4203', '20'))$$,
                          $$select pg_temp.dispatch('e2608', '6402')$$),
  'none', 'sent beyond what the supplier holds, it goes below zero with a warning (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.refusal($$select pg_temp.approve('e2605', '6402', '403', '6303', pg_temp.lines('4203', '20'))$$,
                          $$select pg_temp.dispatch('e2608', '6402', '403', '904', 'the van is already loaded')$$),
  '23001 -', 'CONTROL: and an override asks approve on stock there, which the warehouse manager does not hold');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e2609'), pg_temp.u('403'), pg_temp.u('e2608'),
                                                              'testing', null, pg_temp.u('904'), now())$$),
  '23001 stock_dispatch_reversed_through_its_order', 'a dispatch is not reversed by the stock route, behind its order''s back');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$, $$select pg_temp.cancel('e2607', '6403', '403')$$),
  '23001 branch_order_is_sent', 'nothing is cancelled once sent (B3)');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.dispatch('e2609', '6403')$$),
  '23001 branch_order_not_approved', 'nor sent twice');

-- ---------------------------------------------------------------------------
-- Receiving (B2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.state('6403') || ':' || pg_temp.on_hand('403', '4101') || ':' || pg_temp.on_hand('403', '4104')
                                 || ':' || (select d.kind || '/' || string_agg(right(e.item_unit_id::text, 4) || '×' || trim_scale(e.quantity) || e.direction, ' ')
                                              from erp.stock_decision d join erp.stock_ledger e on e.decision_id = d.decision_id
                                             where d.decision_id = pg_temp.u('e2610') group by d.kind)$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0.5', '0', '2', '0', '5'))$$),
  'received:106.5:450:return/4203×0.5in',
  'what was short goes back into the supplier''s stock; what arrived damaged stays out, the supplier''s loss');
select is(pg_temp.after($$select string_agg(rl.line_no || ':' || trim_scale(rl.short_quantity) || '/' || trim_scale(rl.damaged_quantity)
                                            || '/' || coalesce(rl.return_line_no::text, '-'), ' ' order by rl.line_no)
                            from erp.branch_order_receipt_line rl where rl.decision_id = pg_temp.u('e2610')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0.5', '0', '2', '0', '5'))$$),
  '1:0.5/0/1 2:0/5/-', 'every line sent is stated, the shortage bound to the ledger line that returned it');
select is(pg_temp.after($$select (select count(*) from erp.stock_decision d where d.decision_id = pg_temp.u('e2610'))::text$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '2', '0', '0'))$$),
  '0', 'all arrived, nothing moves');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0'))$$),
  '23514 branch_order_receipt_lines_are_stated', 'a receipt states every line sent, never "the rest arrived"');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '1.5', '1', '2', '0', '0'))$$),
  '23001 branch_order_receipt_not_more_than_sent', 'nor finds more short and damaged than was sent');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '1', '0', '0'))$$),
  '23514 branch_order_receipt_line_once', 'each line once');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '3', '0', '0'))$$),
  'P0002 branch_order_line_exists', 'and only lines that were sent');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null,
                              '[{"line_no": 1, "short_quantity": 0, "damaged_quantity": "0"}, {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]')$$),
  '23514 branch_order_receipt_quantity_is_exact', 'as decimal text, never a number');
select is(pg_temp.refusal($$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '2', '0', '0'))$$),
  '23001 branch_order_not_dispatched', 'what arrives is recorded once it is sent');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', '402', pg_temp.found('1', '0', '0', '2', '0', '0'), '903', 'none')$$),
  '23001 facility_has_no_area', 'at the branch, from the branch: BR-002 has no area yet');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', '403', pg_temp.found('1', '0', '0', '2', '0', '0'))$$),
  '23001 branch_order_acted_at_its_branch', 'and the supplier does not say what arrived');

-- The whole of it at BR-001: placed and received at the branch, sent from the warehouse.
select is(pg_temp.after($$select pg_temp.state('e2651') || ':' || pg_temp.on_hand('403', '4101')$$,
                        $$select pg_temp.withdraw()$$,
                        $$select pg_temp.place('e2601', 'e2651', '401', '401', '403', pg_temp.lines('4203', '1'))$$,
                        $$select pg_temp.approve('e2605', 'e2651', '403', 'e2601')$$,
                        $$select pg_temp.dispatch('e2608', 'e2651')$$,
                        $$select pg_temp.receive('e2610', 'e2651', '401', pg_temp.found('1', '0', '0'), '902', 'here')$$),
  'received:111.5', 'placed by one worker and received by another of the same branch, there (B4, B5)');

-- ---------------------------------------------------------------------------
-- Reversing (B3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.state('6403') || ':' || pg_temp.on_hand('403', '4101')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0.5', '0', '2', '0', '5'))$$,
                        $$select pg_temp.unreceive('e2611', '6403')$$),
  'dispatched:101.5', 'a receipt reversed: its return goes back out, and the order is sent again');
select is(pg_temp.after($$select pg_temp.state('6403') || ':' || pg_temp.on_hand('403', '4101') || ':' || pg_temp.on_hand('403', '4104')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.unsend('e2612', '6403')$$),
  'approved:121.5:500', 'a dispatch reversed before any receipt: its stock is back, and the order approved again');
select is(pg_temp.after($$select pg_temp.state('6403') || ':' || pg_temp.on_hand('403', '4101')$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '2', '0', '0'))$$,
                        $$select pg_temp.unreceive('e2611', '6403')$$,
                        $$select pg_temp.unsend('e2612', '6403')$$,
                        $$select pg_temp.dispatch('e2613', '6403')$$,
                        $$select pg_temp.receive('e2614', '6403', null, pg_temp.found('1', '1', '0', '2', '0', '0'))$$),
  'received:111.5', 'and sent and received again, the later dispatch the one in force');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0', '0', '2', '0', '0'))$$,
                          $$select pg_temp.unsend('e2612', '6403')$$),
  '23001 branch_order_is_received', 'CONTROL: a received order''s dispatch is not reversed until its receipt is');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.unsend('e2612', '6403', '403', ' ')$$),
  '23514 branch_order_note_is_stated', 'a reversal says why');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.unsend('e2612', '6403', '402', 'testing', '903')$$),
  '23001 branch_order_acted_at_its_supplier', 'and is the supplier''s');
select is(pg_temp.refusal($$select pg_temp.unsend('e2612', '6403')$$),
  '23001 branch_order_not_dispatched', 'an order not sent has no dispatch to reverse');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select erp.record_stock_count(pg_temp.u('e2615'), pg_temp.u('403'), null,
                              '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "100"}]'::jsonb,
                              'testing', pg_temp.u('904'), now())$$,
                          $$select pg_temp.unsend('e2612', '6403')$$),
  '23001 stock_reversal_counted_since', 'nor a dispatch a count has covered since (ADR-0029 §5)');
select is(pg_temp.refusal($$select pg_temp.dispatch('e2608', '6403')$$,
                          $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '1', '0', '2', '0', '0'))$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e2609'), pg_temp.u('403'), pg_temp.u('e2610'),
                                                              'testing', null, pg_temp.u('904'), now())$$),
  '23001 stock_dispatch_reversed_through_its_order', 'nor a return by the stock route');
select is(pg_temp.refusal($$select pg_temp.unreceive('e2611', '6403')$$),
  '23001 branch_order_not_received', 'an order not received has no receipt to reverse');

-- ---------------------------------------------------------------------------
-- Reading (B4)
-- ---------------------------------------------------------------------------

select is((select string_agg(o.number, ' ' order by o.number) from erp.branch_orders(pg_temp.u('902'), pg_temp.u('401')) o),
  'WH-001-BO-20261004-0001 WH-001-BO-20261005-0001',
  'the whole branch reads its orders, not only whoever placed one (B4)');
select is((select count(*)::int from erp.branch_orders(pg_temp.u('903'), pg_temp.u('402'))), 1, 'BR-002 reads its one');
select is(pg_temp.refusal($$select * from erp.branch_orders(pg_temp.u('901'), pg_temp.u('402'))$$), '23001 -',
  'CONTROL: and not another branch''s');
select is((select count(*)::int from erp.branch_orders(pg_temp.u('904'), pg_temp.u('403'))), 3,
  'the supplier reads the orders it supplies');
select is((select count(*)::int from erp.branch_orders(pg_temp.u('908'), pg_temp.u('404'))), 0,
  'CONTROL: and only those');
select is((select count(*)::int from erp.branch_orders(pg_temp.u('904'), null, 'pending')), 1,
  'organisation-wide, by state');
select is(pg_temp.refusal($$select * from erp.branch_orders(pg_temp.u('907'), null)$$), '23001 -',
  'CONTROL: the accountant reads none');
select is((select o.total_minor || ':' || jsonb_array_length(o.lines) || ':' || jsonb_array_length(o.decisions)
            from erp.get_branch_order(pg_temp.u('903'), pg_temp.u('402'), pg_temp.u('6403')) o),
  '38000:2:2', 'one order whole, its total at the price it was placed at');
select is(pg_temp.refusal($$select * from erp.get_branch_order(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('6403'))$$),
  'P0002 branch_order_exists', 'CONTROL: another branch''s order answers as missing');
select is(pg_temp.after($$select (o.receipts -> 0 ->> 'reversed_by_decision_id' = pg_temp.u('e2611')::text)::text
                                 || ':' || (o.receipts -> 1 -> 'lines' -> 0 ->> 'received_quantity')
                            from erp.get_branch_order(pg_temp.u('904'), null, pg_temp.u('6403')) o$$,
                        $$select pg_temp.dispatch('e2608', '6403')$$,
                        $$select pg_temp.receive('e2610', '6403', null, pg_temp.found('1', '0.5', '0', '2', '0', '0'))$$,
                        $$select pg_temp.unreceive('e2611', '6403')$$,
                        $$select pg_temp.receive('e2614', '6403', null, pg_temp.found('1', '0.25', '0', '2', '0', '0'))$$),
  'true:1.75', 'every receipt is read, the reversed one marked, what arrived worked out');
select is((select string_agg(c.unit_key || ':' || coalesce(c.price_minor::text, '-') || ':' || coalesce(trim_scale(c.par)::text, '-'),
                             ' ' order by c.factor)
            from erp.branch_order_catalogue(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('401'), pg_temp.u('403')) c
           where c.item_id = pg_temp.u('4101')),
  'g:-:30 piece:-:30 kg:-:30 carton:19000:30', 'the order form lists what the supplier supplies, priced now, with the branch''s par');
select is((select count(*)::int
            from erp.branch_order_catalogue(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('401'), pg_temp.u('403')) c
           where c.item_id = pg_temp.u('4102')), 0, 'CONTROL: and not what another facility supplies');
select is(pg_temp.refusal($$select * from erp.branch_order_catalogue(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('402'), pg_temp.u('403'))$$),
  '22023 branch_order_read_scope', 'nor another branch''s form');

select * from finish();
rollback;

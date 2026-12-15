-- pgTAP · branch order reports: what each branch received, and what it came to
--
-- 0027 is module 12: two reports read from 0026's standing receipts, by the day each was made
-- in its supplier's time zone, counting what arrived usable at each line's own price (ADR-0035,
-- R1 to R3). Cases marked CONTROL are why the suite exists.
--
-- The fixture, made once below through 0026's own routes by the warehouse manager (…0904),
-- organisation-wide: BR-001's (…0401) waiting order …6402 — 2 cartons of chicken at 190.00
-- (pack …4203, 10 kg) and a carton of 200 meal boxes at 40.00 (…4212) — approved, sent from
-- WH-001 (…0403) and received with half a carton short and a quarter damaged; and BR-002's
-- (…0402) approved order …6403 — 2 cartons of chicken and 50 loose meal boxes at nothing
-- (…4211) — sent and received with 0.333333 of a carton damaged. Both receipts are made now.
--
-- Who reads: the accountant (…0907), the general manager and the warehouse manager (…0904),
-- organisation-wide; the factory manager (…0908) at FA-001 (…0404) alone; the branch worker
-- (…0901) nothing. Fixture ids are …0e27NN. Riyadh is three hours ahead of UTC.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- What arrived, as triples of (line, short, damaged).
create function pg_temp.found(variadic p text[]) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('line_no', p[i]::int, 'short_quantity', p[i + 1],
                                               'damaged_quantity', p[i + 2]) order by i), '[]')
    from generate_series(1, coalesce(array_length(p, 1), 0), 3) i
$f$;

-- Received by the warehouse manager, organisation-wide, at a moment.
create function pg_temp.receive(p_id text, p_order text, p_found jsonb, p_at timestamptz default now())
returns void language sql as $f$
  select erp.receive_branch_order(pg_temp.u(p_id), null, pg_temp.u(p_order), p_found, null,
                                  null, null, null, pg_temp.u('904'), p_at)
$f$;

create function pg_temp.unreceive(p_id text, p_order text) returns void language sql as $f$
  select erp.reverse_branch_order_receipt(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), 'testing', null,
                                          pg_temp.u('904'), now())
$f$;

-- Today in Riyadh, where WH-001 is.
create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date
$f$;

-- The summary as 'branch supplier pack received base orders value', one row after another.
create function pg_temp.summary(p_actor text, p_at text, p_from date default null, p_to date default null,
                                p_branch text default null)
returns text language sql as $f$
  select coalesce(string_agg(r.branch_code || ' ' || r.supplier_code || ' ' || right(r.item_unit_id::text, 4) || ' '
                             || r.received_quantity || ' ' || r.received_base_quantity || ' ' || r.order_count
                             || ' ' || r.value_minor, '; '), '')
    from erp.branch_order_item_summary(pg_temp.u(p_actor), pg_temp.u(p_at), coalesce(p_from, pg_temp.today()),
                                       coalesce(p_to, pg_temp.today() + 1), pg_temp.u(p_branch)) r
$f$;

-- The overview as 'branch orders lines unpriced value'.
create function pg_temp.totals(p_actor text, p_at text, p_from date default null, p_to date default null)
returns text language sql as $f$
  select coalesce(string_agg(r.branch_code || ' ' || r.order_count || ' ' || r.line_count || ' '
                             || r.unpriced_line_count || ' ' || r.value_minor, '; '), '')
    from erp.branch_order_branch_totals(pg_temp.u(p_actor), pg_temp.u(p_at), coalesce(p_from, pg_temp.today()),
                                        coalesce(p_to, pg_temp.today() + 1)) r
$f$;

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

-- Whatever the statements did is rolled back once the read has been made.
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
-- Structure and privilege
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.branch_order_item_summary(uuid, uuid, date, date, uuid)', 'EXECUTE')
      and has_function_privilege('erp_app', 'erp.branch_order_branch_totals(uuid, uuid, date, date)', 'EXECUTE'),
  'the runtime calls the two reports');
select is((select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
            where p.pronamespace = 'erp'::regnamespace
              and p.proname in ('branch_order_received_lines', 'assert_branch_order_report_scope',
                                'assert_branch_order_report_period')
              and has_function_privilege('erp_app', p.oid, 'EXECUTE')), '',
  'CONTROL: not the lines they read, which ask nobody anything');
select ok((select count(*) from erp.capability where capability_key = 'ordering.branch_order_reports') = 1
      and (select string_agg(rp.action, ' ') from erp.role_permission rp
            where rp.role_key = 'administrator' and rp.capability_key = 'ordering.branch_order_reports') = 'read',
  'the capability is registered, and the administrator only reads it: a report writes nothing');

-- ---------------------------------------------------------------------------
-- The fixture: both orders received today
-- ---------------------------------------------------------------------------

select erp.approve_branch_order(pg_temp.u('e2701'), null, pg_temp.u('6402'), pg_temp.u('6303'), null, null,
                                pg_temp.u('904'), now());
select erp.dispatch_branch_order(pg_temp.u('e2702'), pg_temp.u('403'), pg_temp.u('6402'), null, null, pg_temp.u('904'), now());
select pg_temp.receive('e2703', '6402', pg_temp.found('1', '0.5', '0.25', '2', '0', '0'));
select erp.dispatch_branch_order(pg_temp.u('e2704'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
select pg_temp.receive('e2705', '6403', pg_temp.found('1', '0', '0.333333', '2', '0', '0'));

-- ---------------------------------------------------------------------------
-- What counts (R2)
-- ---------------------------------------------------------------------------

select is(pg_temp.summary('907', null),
  'BR-001 WH-001 4212 1 200 1 4000; BR-001 WH-001 4203 1.25 12.5 1 23750; '
  'BR-002 WH-001 4211 50 50 1 0; BR-002 WH-001 4203 1.666667 16.66667 1 31667',
  'the accountant reads what arrived usable, sent less short less damaged, at each line''s price — 0.333333 damaged leaves 31,666.673 halalas, rounded as 0026 rounds');
select is(pg_temp.totals('907', null),
  'BR-001 1 2 0 27750; BR-002 1 2 1 31667',
  'and per branch, its orders, its lines, those priced at nothing, and what they came to');
select is(pg_temp.summary('907', null, null, null, '402'),
  'BR-002 WH-001 4211 50 50 1 0; BR-002 WH-001 4203 1.666667 16.66667 1 31667',
  'the summary reads one branch when asked');
select is(pg_temp.refusal($$select pg_temp.summary('907', null, null, null, '403')$$), 'P0002 facility_exists',
  'and a branch that is not a branch is refused, not answered with nothing');
select is(pg_temp.after($$select pg_temp.totals('907', null)$$, $$select pg_temp.unreceive('e2706', '6402')$$),
  'BR-002 1 2 1 31667',
  'CONTROL: a receipt reversed no longer counts — the order is sent, and nobody knows yet what arrived');
select is(pg_temp.after($$select pg_temp.totals('907', null)$$,
                        $$select pg_temp.unreceive('e2706', '6402')$$,
                        $$select pg_temp.receive('e2707', '6402', pg_temp.found('1', '0', '0', '2', '0', '0'))$$),
  'BR-001 1 2 0 42000; BR-002 1 2 1 31667',
  'received again, it counts once, as the receipt that stands says');

-- ---------------------------------------------------------------------------
-- The day it counts on (R1)
-- ---------------------------------------------------------------------------

select is(pg_temp.totals('907', null, pg_temp.today() - 1, pg_temp.today()), '',
  'a period ending before today holds nothing received today');
select is(pg_temp.totals('907', null, pg_temp.today() + 1, pg_temp.today() + 2), '',
  'nor does one starting after it');
select is(pg_temp.after(
    $$select pg_temp.totals('907', null, pg_temp.today() - 1, pg_temp.today()) || ' | ' || pg_temp.totals('907', null)$$,
    $$select pg_temp.unreceive('e2706', '6402')$$,
    $$select pg_temp.receive('e2707', '6402', pg_temp.found('1', '0', '0', '2', '0', '0'),
                             (pg_temp.today()::timestamp - interval '150 minutes') at time zone 'UTC')$$),
  ' | BR-001 1 2 0 42000; BR-002 1 2 1 31667',
  'CONTROL: a receipt at 21:30 UTC yesterday is half past midnight today in Riyadh, and counts today');

-- ---------------------------------------------------------------------------
-- Where it is read from (R3)
-- ---------------------------------------------------------------------------

select is(pg_temp.summary('904', '403'), pg_temp.summary('907', null),
  'the warehouse manager reads the orders WH-001 supplied, at WH-001');
select is(pg_temp.totals('908', '404'), '',
  'the factory manager, at FA-001, reads the orders FA-001 supplied: none');
select is(pg_temp.refusal($$select pg_temp.totals('908', '403')$$), '23001 -',
  'and is not assigned at WH-001');
select is(pg_temp.refusal($$select pg_temp.totals('904', '401')$$), '22023 branch_order_report_scope',
  'CONTROL: a report is never read at a branch, even by someone who may act for one');
select is(pg_temp.refusal($$select pg_temp.totals('904', 'f00000')$$), 'P0002 facility_exists',
  'nor at a facility that does not exist');
select is(pg_temp.refusal($$select pg_temp.totals('901', null)$$), '23001 -',
  'CONTROL: the branch worker, who reads their branch''s orders, holds no report');
select is(pg_temp.refusal($$select pg_temp.summary('901', null)$$), '23001 -',
  'and no summary');
select is(pg_temp.refusal($$select * from erp.branch_orders(pg_temp.u('907'), null)$$), '23001 -',
  'while the accountant, who reads the reports, holds no order: the report right is its own');
select is(pg_temp.after($$select pg_temp.refusal($q$select pg_temp.totals('907', null)$q$)$$,
                        $$select pg_temp.set_state('ordering.branch_order_reports', null, 'hidden', 'e2708')$$),
  '23001 -', 'CONTROL: hidden, nobody reads it (CAP-P02)');
select is(pg_temp.after($$select pg_temp.totals('907', null)$$,
                        $$select pg_temp.set_state('ordering.branch_order_reports', null, 'withdrawn', 'e2708')$$),
  'BR-001 1 2 0 27750; BR-002 1 2 1 31667', 'withdrawn, its history is still read (CAP-P06)');

-- ---------------------------------------------------------------------------
-- The period
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.totals('907', null, pg_temp.today(), pg_temp.today())$$),
  '22023 branch_order_report_period', 'a period of no days is refused');
select is(pg_temp.refusal($$select pg_temp.totals('907', null, pg_temp.today() - 366, pg_temp.today() + 1)$$),
  '22023 branch_order_report_period', 'and one of 367');
select is(pg_temp.totals('907', null, pg_temp.today() - 365, pg_temp.today() + 1),
  'BR-001 1 2 0 27750; BR-002 1 2 1 31667', 'a year of 366 days is one question');
select is(pg_temp.refusal($$select * from erp.branch_order_branch_totals(pg_temp.u('907'), null, null, current_date)$$),
  '22023 branch_order_report_period', 'and a period with no first day is refused, not read as since ever');

select * from finish();
rollback;

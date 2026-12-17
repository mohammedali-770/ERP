-- pgTAP · what maintenance cost, job by job
--
-- 0109 is Wave 8's gap 36. It adds up what the maintenance module already records against a job:
-- the spare parts issued from stock (0106), valued by the stock cost ledger (0033), and the outside
-- contractors' bills (0107), as billed with VAT and not voided (ADR-0117). Cases marked CONTROL are
-- why the suite exists.
--
-- ORDER MATTERS, as in 1060: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea051, BR-001's fryer (…401); …ea052, WH-001's chiller seal (…403).
-- 0020's seed holds 100 kg of RM-RICE (pack …4225) at WH-001, with no cost.
--
-- Who: the administrator (…0900), who reads jobs and stock costs; the supervisor (…ea001), who
-- reads jobs and no costs; the warehouse manager (…0904), likewise; the accountant (…0907), who
-- reads costs and no jobs.
--
-- Fixture ids are …0ea25N to …0ea29N, a range no seed row and no other suite uses.

begin;
select plan(20);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.price(p_id text, p_minor bigint default 400) returns void language sql as $f$
  select erp.set_stock_cost(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('4225'), p_minor, null, 'Testing.',
                            pg_temp.u('900'), now())
$f$;

create function pg_temp.issue(p_id text, p_job text default 'ea052', p_qty text default '2.5') returns void language sql as $f$
  select erp.issue_maintenance_parts(pg_temp.u(p_id), pg_temp.u(p_job),
                                     jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'),
                                                                          'quantity', p_qty, 'direction', 'in')),
                                     null, pg_temp.u('904'), now())
$f$;

create function pg_temp.bill(p_id text, p_job text default 'ea051', p_amount bigint default 57500,
                             p_on date default null, p_number text default 'INV-90') returns void language sql as $f$
  select erp.record_maintenance_bill(pg_temp.u(p_id), pg_temp.u(p_job), pg_temp.u('5103'), p_number,
                                     coalesce(p_on, erp.maintenance_today()), p_amount, 'Repaired.',
                                     null, null, pg_temp.u('ea001'), now())
$f$;

-- The report for the day before today to the day after, as a line per job.
create function pg_temp.costs(p_actor text default '900', p_facility text default null,
                              p_from date default null, p_to date default null) returns text language sql as $f$
  select coalesce(string_agg(concat_ws(' ', c.facility_code, c.title, c.parts_minor, c.parts_unpriced::text, c.bills_minor,
                                       c.bill_count, c.total_minor, coalesce(c.asset_code, '-')), ' | '), 'none')
    from erp.maintenance_costs(pg_temp.u(p_actor), pg_temp.u(p_facility),
                               coalesce(p_from, erp.maintenance_today() - 1),
                               coalesce(p_to, erp.maintenance_today() + 1)) c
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

-- ---------------------------------------------------------------------------
-- Shape and grants
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.maintenance_costs(uuid, uuid, date, date)', 'execute'),
  'the runtime may read maintenance costs');
select ok(not has_function_privilege('erp_read', 'erp.maintenance_costs(uuid, uuid, date, date)', 'execute'),
  'nobody else may');
select is(pg_temp.costs(), 'none', 'nothing issued or billed costs nothing, and lists no job');

-- ---------------------------------------------------------------------------
-- K1. Parts, at their stock cost
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select pg_temp.price('ea250')$$, $$select pg_temp.issue('ea251')$$),
  'WH-001 Chiller door seal torn 1000 false 0 0 1000 -',
  'a part issued counts at what the cost ledger valued it: 2.5 kg at 4.00 riyals');
select is(pg_temp.after($$select pg_temp.costs()$$, $$select pg_temp.issue('ea251')$$),
  'WH-001 Chiller door seal torn 0 true 0 0 0 -',
  'CONTROL: a part with no cost counts at nothing, and says so');
select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select pg_temp.price('ea250')$$, $$select pg_temp.issue('ea251')$$,
  $$select erp.reverse_stock_decision(pg_temp.u('ea252'), pg_temp.u('403'), pg_temp.u('ea251'), 'Not used.', null,
                                      pg_temp.u('904'), now())$$),
  'WH-001 Chiller door seal torn 0 false 0 0 0 -',
  'CONTROL: a part taken back by 0020''s reversal takes its cost back');
select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select pg_temp.price('ea250')$$, $$select pg_temp.issue('ea251')$$,
  $$select erp.record_stock_adjustment(pg_temp.u('ea253'), pg_temp.u('403'), 'waste', null,
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '1', 'direction', 'out')),
      'Spilt.', null, pg_temp.u('904'), now())$$),
  'WH-001 Chiller door seal torn 1000 false 0 0 1000 -',
  'CONTROL: stock that left for any other reason is no maintenance cost');
select is(pg_temp.after($$select pg_temp.costs(p_from => erp.maintenance_today() + 1, p_to => erp.maintenance_today() + 2)$$,
  $$select pg_temp.price('ea250')$$, $$select pg_temp.issue('ea251')$$),
  'none', 'a part counts on the day it was issued, not in a later period');

-- ---------------------------------------------------------------------------
-- K2. Contractors' bills, as billed with VAT, not voided
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.costs()$$, $$select pg_temp.bill('ea254')$$),
  'BR-001 Fryer two does not heat 0 false 57500 1 57500 -',
  'a contractor''s bill counts as billed, with VAT');
select is(pg_temp.after($$select pg_temp.costs()$$, $$select pg_temp.bill('ea254')$$,
  $$select erp.void_maintenance_bill(pg_temp.u('ea254'), 'Entered twice.', pg_temp.u('ea001'), now())$$),
  'none', 'CONTROL: a voided bill counts for nothing');
select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select pg_temp.bill('ea254', p_on => erp.maintenance_today() - 5)$$),
  'none', 'a bill counts on the day billed, so one billed before the period is outside it');
select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select pg_temp.price('ea250')$$, $$select pg_temp.issue('ea251')$$,
  $$select pg_temp.bill('ea254')$$,
  $$select pg_temp.bill('ea255', p_job => 'ea052', p_amount => 11500, p_number => 'INV-91')$$,
  $$select pg_temp.bill('ea256', p_job => 'ea052', p_amount => 2300, p_number => 'INV-92')$$),
  'BR-001 Fryer two does not heat 0 false 57500 1 57500 - | WH-001 Chiller door seal torn 1000 false 13800 2 14800 -',
  'K3: a job''s parts and bills add up, and the costliest job comes first');

-- ---------------------------------------------------------------------------
-- K3. Where, and what about
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.costs(p_facility => '403')$$,
  $$select pg_temp.bill('ea254')$$, $$select pg_temp.bill('ea255', p_job => 'ea052', p_amount => 11500, p_number => 'INV-91')$$),
  'WH-001 Chiller door seal torn 0 false 11500 1 11500 -',
  'read at a facility, only its own jobs');
select is(pg_temp.after($$select pg_temp.costs()$$,
  $$select erp.set_maintenance_asset(pg_temp.u('ea257'), pg_temp.u('ea258'), pg_temp.u('403'), 'vehicle', 'VAN-09',
      'Delivery van', 'ABC 1234', null, null, null, null, null, null, pg_temp.u('ea001'), now())$$,
  $$select erp.report_maintenance_job_about_asset(pg_temp.u('ea259'), pg_temp.u('ea260'), pg_temp.u('403'),
      pg_temp.u('ea258'), 'Brakes squeal', 'The van''s brakes squeal.', 'vehicle', 'high', pg_temp.u('904'), now())$$,
  $$select pg_temp.bill('ea261', p_job => 'ea260', p_amount => 34500)$$),
  'WH-001 Brakes squeal 0 false 34500 1 34500 VAN-09',
  'a job about an asset names it, so the console can add costs up by asset');

-- ---------------------------------------------------------------------------
-- K4. Who reads it, and for how long
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.costs('ea001')$$), '23001 -',
  'the supervisor reads jobs but no stock costs, and is refused');
select is(pg_temp.refusal($$select pg_temp.costs('904', '403')$$), '23001 -',
  'the warehouse manager is refused too, even at their own facility');
select is(pg_temp.refusal($$select pg_temp.costs('907')$$), '23001 -',
  'the accountant reads costs but no jobs, and is refused');
select is(pg_temp.refusal($$select pg_temp.costs(p_from => erp.maintenance_today(), p_to => erp.maintenance_today())$$),
  '22023 maintenance_costs_period', 'a period of no days is refused by name');
select is(pg_temp.refusal($$select pg_temp.costs(p_from => date '2025-01-01', p_to => date '2026-01-03')$$),
  '22023 maintenance_costs_period', 'a period of 367 days is refused; 366 is the most');
select is(pg_temp.refusal($$select pg_temp.bill('ea254')$$,
  $$select erp.decide_capability(pg_temp.u('ea262'), 'maintenance.jobs', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  $$select pg_temp.costs()$$),
  '23001 -', 'CONTROL: hidden, maintenance shows its costs to nobody (CAP-P02)');

select * from finish();
rollback;

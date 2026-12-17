-- pgTAP · vehicles and equipment: a register of what is maintained, and the jobs about each
--
-- 0104 is Wave 8's gap 30: the maintenance supervisor registers a vehicle or a piece of equipment
-- at a facility, with a code nobody else may take; it may be changed or moved, and is retired,
-- never deleted. A problem may be reported about an asset kept where it is reported, and the
-- asset's page lists every job about it (ADR-0113). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1020: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea073, WH-001's delivery van VAN-01 (…ea083).
--
-- Who: the supervisor (…ea001); technician one (…ea002); the BR-001 cashier (…0901); the
-- warehouse manager (…0904), organisation-wide; the accountant (…0907).
--
-- Fixture ids are …0ea5NN, a range no seed row and no other suite uses.

begin;
select plan(35);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.set(p_id text, p_asset text, p_expected text default null, p_facility text default '401',
                            p_kind text default 'equipment', p_code text default ' fry-01 ',
                            p_name text default ' Fryer one ', p_plate text default null,
                            p_actor text default 'ea001', p_in_service date default null)
returns void language sql as $f$
  select erp.set_maintenance_asset(pg_temp.u(p_id), pg_temp.u(p_asset), pg_temp.u(p_facility), p_kind, p_code, p_name,
                                   p_plate, ' Frymaster ', null, p_in_service, null, pg_temp.u(p_expected), null,
                                   pg_temp.u(p_actor), now())
$f$;

create function pg_temp.retire(p_id text, p_asset text, p_expected text, p_reason text default 'Sold.',
                               p_actor text default 'ea001')
returns void language sql as $f$
  select erp.retire_maintenance_asset(pg_temp.u(p_id), pg_temp.u(p_asset), pg_temp.u(p_expected), p_reason,
                                      pg_temp.u(p_actor), now())
$f$;

create function pg_temp.report(p_id text, p_job text, p_asset text, p_facility text default '403',
                               p_actor text default '904')
returns void language sql as $f$
  select erp.report_maintenance_job_about_asset(pg_temp.u(p_id), pg_temp.u(p_job), pg_temp.u(p_facility),
                                                pg_temp.u(p_asset), 'Brakes squeal', 'The van''s brakes squeal.',
                                                'vehicle', 'high', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.stamp(p_asset text) returns text language sql stable as $f$
  select as_of_decision_id::text from erp.maintenance_asset where maintenance_asset_id = pg_temp.u(p_asset)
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
-- Registering
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select code || ' ' || name || ' ' || asset_kind || ' ' || make_model || ' ' || status
                            from erp.maintenance_asset where maintenance_asset_id = pg_temp.u('ea551')$$,
  $$select pg_temp.set('ea501', 'ea551')$$),
  'FRY-01 Fryer one equipment Frymaster active', 'the supervisor registers equipment, its code upper-cased and trimmed');
select is(pg_temp.after($$select plate_number from erp.maintenance_asset where maintenance_asset_id = pg_temp.u('ea551')$$,
  $$select pg_temp.set('ea501', 'ea551', p_kind => 'vehicle', p_code => 'van-02', p_plate => ' xyz 99 ', p_facility => '403')$$),
  'XYZ 99', 'a vehicle keeps its plate, upper-cased');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_plate => 'XYZ 99')$$),
  '23514 maintenance_asset_plate_is_a_vehicles', 'only a vehicle has a plate');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_code => 'VAN-01')$$),
  '23505 maintenance_asset_code_is_unique', 'CONTROL: a code is one asset''s for good');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_code => 'fry 01')$$),
  '23514 maintenance_asset_code_is_canonical', 'a code is letters, digits and dashes');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_kind => 'building')$$),
  '23514 maintenance_asset_kind_is_known', 'an asset is a vehicle or equipment');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_name => '  ')$$),
  '23514 maintenance_asset_name_is_canonical', 'an asset has a name');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_in_service => (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  '23514 maintenance_asset_in_service_not_ahead', 'it went into service no later than today');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_facility => null)$$),
  '23502 maintenance_asset_facility_is_named', 'an asset is kept somewhere');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', p_actor => '904')$$),
  '23001 -', 'CONTROL: the warehouse manager registers nothing (approve is the supervisor''s)');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551')$$, $$select pg_temp.set('ea501', 'ea551', 'ea501')$$),
  '23505 maintenance_asset_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea551', 'ea083')$$),
  '23001 maintenance_asset_stale', 'a new asset states no stamp');

-- ---------------------------------------------------------------------------
-- Changing and moving
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select name || ' ' || coalesce(plate_number, '-') from erp.maintenance_asset
                           where maintenance_asset_id = pg_temp.u('ea073')$$,
  $$select pg_temp.set('ea501', 'ea073', 'ea083', '403', 'vehicle', 'VAN-01', 'Van one', 'ABC 1235')$$),
  'Van one ABC 1235', 'the supervisor changes an asset against the stamp read');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea073', null, '403', 'vehicle', 'VAN-01', 'Van one')$$),
  '23001 maintenance_asset_stale', 'a change states the stamp it read');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea073', 'ea083', '403', 'vehicle', 'VAN-09', 'Van one')$$),
  '23001 maintenance_asset_fixed', 'CONTROL: an asset keeps its code');
select is(pg_temp.refusal($$select pg_temp.set('ea501', 'ea073', 'ea083', '403', 'equipment', 'VAN-01', 'Van one')$$),
  '23001 maintenance_asset_fixed', 'and its kind');
select is(pg_temp.after($$select f.code from erp.maintenance_asset a join erp.facility f on f.facility_id = a.facility_id
                           where a.maintenance_asset_id = pg_temp.u('ea073')$$,
  $$select pg_temp.set('ea501', 'ea073', 'ea083', '401', 'vehicle', 'VAN-01', 'Van one')$$),
  'BR-001', 'a vehicle moves to another facility');
select is(pg_temp.refusal($$update erp.maintenance_asset set code = 'X' where maintenance_asset_id = pg_temp.u('ea073')$$),
  '23001 maintenance_asset_fixed', 'the code is held even against the owner');

-- ---------------------------------------------------------------------------
-- Jobs about an asset
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select j.title || ' ' || j.state || ' ' || ja.asset_decision_id::text
                            from erp.maintenance_job_asset ja
                            join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
                           where ja.maintenance_asset_id = pg_temp.u('ea073')$$,
  $$select pg_temp.report('ea502', 'ea552', 'ea073')$$),
  'Brakes squeal reported ' || pg_temp.u('ea083')::text,
  'a problem reported about the van is a job, holding the van as it stood');
select is(pg_temp.refusal($$select pg_temp.report('ea502', 'ea552', 'ea073', '401', '901')$$),
  'P0002 maintenance_asset_exists', 'CONTROL: a problem is reported about an asset only where it is kept');
select is(pg_temp.refusal($$select pg_temp.report('ea502', 'ea552', 'ea551')$$),
  'P0002 maintenance_asset_exists', 'an asset never registered is missing');
select is(pg_temp.refusal($$select pg_temp.retire('ea501', 'ea073', 'ea083')$$, $$select pg_temp.report('ea502', 'ea552', 'ea073')$$),
  '23001 maintenance_asset_retired_is_final', 'a retired asset takes no new problem');
select is(pg_temp.refusal($$select pg_temp.report('ea502', 'ea552', 'ea073', '403', '907')$$),
  '23001 -', 'the accountant reports nothing');
select is(pg_temp.refusal($$select pg_temp.report('ea502', 'ea552', 'ea073')$$, $$select pg_temp.report('ea502', 'ea553', 'ea073')$$),
  '23505 maintenance_job_decision_pkey', 'a retry of the report is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.report('ea502', 'ea552', 'ea073')$$,
                          $$update erp.maintenance_job_asset set maintenance_asset_id = pg_temp.u('ea073')$$),
  '23001 maintenance_job_asset_is_fixed', 'which asset a job is about is written once, even by the owner');
select is(pg_temp.after($$select open_jobs || ' ' || last_job_state from erp.maintenance_assets(pg_temp.u('904'), pg_temp.u('403'))$$,
  $$select pg_temp.report('ea502', 'ea552', 'ea073')$$),
  '1 reported', 'the list counts the open jobs and names the last');
select is(pg_temp.after($$select jsonb_array_length(jobs) || ' ' || (jobs -> 0 ->> 'title')
                            from erp.get_maintenance_asset(pg_temp.u('ea001'), pg_temp.u('ea073'))$$,
  $$select pg_temp.report('ea502', 'ea552', 'ea073')$$),
  '1 Brakes squeal', 'the asset''s page lists the jobs about it');
select is(pg_temp.after($$select jsonb_array_length(jobs)::text from erp.get_maintenance_asset(pg_temp.u('901'), pg_temp.u('ea073'))$$,
  $$select pg_temp.report('ea502', 'ea552', 'ea073')$$,
  $$select pg_temp.set('ea503', 'ea073', pg_temp.stamp('ea073'), '401', 'vehicle', 'VAN-01', 'Van one')$$),
  '0', 'CONTROL: once moved, a branch reads the van but not the warehouse''s jobs about it (IAM-006)');
select is(pg_temp.after($$select open_jobs || ' ' || coalesce(last_job_state, '-')
                            from erp.maintenance_assets(pg_temp.u('901'), pg_temp.u('401'))
                           where maintenance_asset_id = pg_temp.u('ea073')$$,
  $$select pg_temp.report('ea502', 'ea552', 'ea073')$$,
  $$select pg_temp.set('ea503', 'ea073', pg_temp.stamp('ea073'), '401', 'vehicle', 'VAN-01', 'Van one')$$),
  '0 -', 'CONTROL: nor does its list count or name them (IAM-006)');

-- ---------------------------------------------------------------------------
-- Retiring, reads and guards
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select a.status || ' ' || d.reason from erp.maintenance_asset a
                            join erp.maintenance_asset_decision d on d.decision_id = a.as_of_decision_id
                           where a.maintenance_asset_id = pg_temp.u('ea073')$$,
  $$select pg_temp.retire('ea501', 'ea073', 'ea083')$$),
  'retired Sold.', 'the supervisor retires an asset, saying why');
select is(pg_temp.refusal($$select pg_temp.retire('ea501', 'ea073', 'ea083')$$,
                          $$select pg_temp.set('ea502', 'ea073', 'ea501', '403', 'vehicle', 'VAN-01', 'Van one')$$),
  '23001 maintenance_asset_retired_is_final', 'CONTROL: a retired asset is never set again');
select is(pg_temp.refusal($$select * from erp.maintenance_assets(pg_temp.u('901'), pg_temp.u('403'))$$),
  '23001 -', 'a cashier reads no warehouse asset (IAM-006)');
select is(pg_temp.refusal($$select * from erp.get_maintenance_asset(pg_temp.u('907'), pg_temp.u('ea073'))$$),
  '23001 -', 'the accountant opens no asset');
select is(pg_temp.refusal($$delete from erp.maintenance_asset$$),
  '23001 maintenance_asset_never_deleted', 'an asset is never deleted, even by the owner');
select is(pg_temp.refusal($$update erp.maintenance_asset_decision set name = 'x'$$),
  '23001 -', 'the decision log is append-only');

select * from finish();
rollback;

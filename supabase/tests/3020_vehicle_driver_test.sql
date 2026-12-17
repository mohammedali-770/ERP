-- pgTAP · a vehicle is linked to its usual driver (0302, ADR-0302)
--
-- The seed (0091): …ea073, WH-001's delivery van VAN-01, as decided by …ea083. Drivers (0098):
-- …e8001 and …e8002. Who: the maintenance supervisor (…ea001); the BR-001 cashier (…0901), who is
-- no driver. Fixture ids …0f30NN are 3010's; these are …0f32NN.

begin;
select plan(10);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

-- The van set again at WH-001 with a driver, against the stamp stated; answers the driver kept.
create function pg_temp.van(p_id text, p_driver text, p_expected text, p_kind text default 'vehicle',
                            p_asset text default 'ea073', p_code text default 'VAN-01')
returns text language plpgsql as $f$
begin
  perform erp.set_maintenance_asset(pg_temp.u(p_id), pg_temp.u(p_asset), pg_temp.u('403'), p_kind, p_code, 'Delivery van',
    case when p_kind = 'vehicle' then 'ABC 1234' end, null, null, null,
    case when p_driver is null then null else pg_temp.u(p_driver) end,
    pg_temp.u(p_expected), null, pg_temp.u('ea001'), now());
  return coalesce((select a.driver_id::text from erp.maintenance_asset a where a.maintenance_asset_id = pg_temp.u(p_asset)), 'none');
end
$f$;

create function pg_temp.retire_with(p_driver text) returns text language plpgsql as $f$
begin
  perform pg_temp.van('f3205', p_driver, 'f3204');
  perform erp.retire_maintenance_asset(pg_temp.u('f3206'), pg_temp.u('ea073'), pg_temp.u('f3205'), 'Sold.', pg_temp.u('ea001'), now());
  return (select d.driver_id::text from erp.maintenance_asset_decision d where d.decision_id = pg_temp.u('f3206'));
end
$f$;

create function pg_temp.err(p_sql text) returns text language plpgsql as $f$
declare v_state text; v_con text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_con = constraint_name;
  return v_state || ' ' || coalesce(nullif(v_con, ''), '-');
end
$f$;

select ok(has_function_privilege('erp_app', 'erp.maintenance_asset_drivers(uuid,uuid)', 'EXECUTE')
          and has_function_privilege('erp_app',
            'erp.set_maintenance_asset(uuid,uuid,uuid,text,text,text,text,text,text,date,uuid,uuid,text,uuid,timestamptz)', 'EXECUTE'),
  'the runtime calls the new route and the read');
select is((select string_agg(d.driver_id::text, ',' order by d.driver_id)
             from erp.maintenance_asset_drivers(pg_temp.u('ea001'), pg_temp.u('403')) d),
  pg_temp.u('e8001')::text || ',' || pg_temp.u('e8002')::text, 'the supervisor reads whom a vehicle may be given to');
select is(pg_temp.err($$select * from erp.maintenance_asset_drivers(pg_temp.u('901'), pg_temp.u('401'))$$), '23001 -',
  'a cashier does not');

select is(pg_temp.van('f3201', 'e8001', 'ea083'), pg_temp.u('e8001')::text, 'the van is given its driver');
select is((select d.driver_id from erp.maintenance_asset_decision d where d.decision_id = pg_temp.u('f3201')), pg_temp.u('e8001'),
  'recorded on its decision, as everything else about it is');
select is((select m.driver_name_en from erp.maintenance_assets(pg_temp.u('ea001'), pg_temp.u('403')) m
            where m.maintenance_asset_id = pg_temp.u('ea073')),
  (select full_name_en from erp.person where person_id = pg_temp.u('e8001')), 'the list names the driver');
select is(pg_temp.err($$select pg_temp.van('f3202', '901', 'f3201')$$), 'P0002 maintenance_asset_driver_is_a_driver',
  'CONTROL: a cashier is no driver');
select is(pg_temp.err($$select pg_temp.van('f3203', 'e8002', null, 'equipment', 'f3209', 'MIX-32')$$),
  '23514 maintenance_asset_driver_is_a_vehicles', 'CONTROL: equipment has no driver');
select is(pg_temp.van('f3204', null, 'f3201'), 'none', 'the driver is taken off by stating none');
select is(pg_temp.retire_with('e8002'), pg_temp.u('e8002')::text, 'retired, it carries on the driver it had');

select * from finish();
rollback;

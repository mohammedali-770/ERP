-- 0302 · A vehicle is linked to its usual driver
--
-- Requirements: AST-001 · IAM-006 · IAM-008
-- ADR-0302 (proposed) · ADR-0113 · ADR-0090 · the Spicy Meal merge plan, Phase E
--
-- The Spicy Meal ERP links a vehicle to its driver. 0104's vehicles knew their plate but not who
-- drives them, so a job about a van could not say whose it was. This adds the vehicle's usual
-- driver to the asset as it stands, on every asset decision, as everything else about it is:
--
--   driver_id   on erp.maintenance_asset_decision and erp.maintenance_asset: a person who is a
--               driver (0080's erp.is_driver(): ordering.deliveries write organisation-wide) and
--               active when set, or null. Only a vehicle has one.
--
-- set_maintenance_asset() takes p_driver_id, stated, null for none, so its signature changes and
-- the old one is dropped. retire_maintenance_asset() carries the driver on, unchanged. The two
-- reads answer the driver's id and names, and the history each decision's driver.
-- erp.maintenance_asset_drivers() lists whom a supervisor may choose, under their own right, since
-- a supervisor holds no delivery right to read the drivers' list with.
--
-- A driver who later stops being one stays named, as a branch's name stays on an order: the link
-- is what was decided, and the next change of the vehicle says it again.

alter table erp.maintenance_asset_decision
  add column driver_id uuid constraint maintenance_asset_decision_driver_is_a_person
                            references erp.person (person_id) on delete no action,
  add constraint maintenance_asset_driver_is_a_vehicles check (driver_id is null or asset_kind = 'vehicle');

alter table erp.maintenance_asset
  add column driver_id uuid constraint maintenance_asset_driver_is_a_person
                            references erp.person (person_id) on delete no action;

comment on column erp.maintenance_asset.driver_id is
  'The vehicle''s usual driver (0302, ADR-0302): a driver when set, or null. Only a vehicle has one.';

drop function erp.set_maintenance_asset(uuid, uuid, uuid, text, text, text, text, text, text, date, uuid, text, uuid, timestamptz);
drop function erp.maintenance_assets(uuid, uuid);
drop function erp.get_maintenance_asset(uuid, uuid);

-- 0104's, with the vehicle's driver stated.
create or replace function erp.set_maintenance_asset(
  p_decision_id          uuid,
  p_maintenance_asset_id uuid,
  p_facility_id          uuid,
  p_asset_kind           text,
  p_code                 text,
  p_name                 text,
  p_plate_number         text,
  p_make_model           text,
  p_serial_number        text,
  p_in_service_on        date,
  p_driver_id            uuid,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a        erp.maintenance_asset;
  v_code   text := upper(btrim(p_code));
  v_name   text := btrim(p_name);
  v_plate  text := nullif(upper(btrim(p_plate_number)), '');
  v_model  text := nullif(btrim(p_make_model), '');
  v_serial text := nullif(btrim(p_serial_number), '');
  v_status text;
begin
  if p_facility_id is null then
    raise exception 'an asset is kept somewhere: name its facility'
      using errcode = 'not_null_violation', constraint = 'maintenance_asset_facility_is_named';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', p_facility_id);
  perform erp.assert_maintenance_asset_decision_is_new(p_decision_id);
  if p_maintenance_asset_id is null then
    raise exception 'an asset is named by its id'
      using errcode = 'not_null_violation', constraint = 'maintenance_asset_pkey';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_asset:' || p_maintenance_asset_id::text, 0));
  select x.* into a from erp.maintenance_asset x where x.maintenance_asset_id = p_maintenance_asset_id for update;
  if (a.maintenance_asset_id is null and p_expected_decision_id is not null)
     or a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this asset has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_stale';
  end if;
  if a.status = 'retired' then
    raise exception 'a retired asset stays retired: register another'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_retired_is_final';
  end if;
  if a.maintenance_asset_id is not null then
    if a.code is distinct from v_code or a.asset_kind is distinct from p_asset_kind then
      raise exception 'an asset keeps its code and kind: retire it and register another'
        using errcode = 'restrict_violation', constraint = 'maintenance_asset_fixed';
    end if;
    -- A move: whoever moves it may also say so where it was kept.
    if a.facility_id <> p_facility_id then
      perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', a.facility_id);
    end if;
  end if;

  select f.status into v_status from erp.facility f where f.facility_id = p_facility_id;
  if v_status is null then
    raise exception 'no facility %', p_facility_id
      using errcode = 'no_data_found', constraint = 'facility_exists';
  elsif v_status <> 'open' then
    raise exception 'this facility is closed: no asset is kept there'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_facility_is_open';
  end if;
  if p_asset_kind is null or p_asset_kind not in ('vehicle', 'equipment') then
    raise exception 'an asset is a vehicle or equipment'
      using errcode = 'check_violation', constraint = 'maintenance_asset_kind_is_known';
  end if;
  if v_code is null or v_code !~ '^[A-Z0-9][A-Z0-9-]{0,31}$' then
    raise exception 'an asset''s code is 1 to 32 letters, digits and dashes'
      using errcode = 'check_violation', constraint = 'maintenance_asset_code_is_canonical';
  end if;
  if a.maintenance_asset_id is null
     and exists (select 1 from erp.maintenance_asset x where x.code = v_code) then
    raise exception 'the code % is already another asset''s', v_code
      using errcode = 'unique_violation', constraint = 'maintenance_asset_code_is_unique';
  end if;
  if v_name is null or length(v_name) not between 1 and 120 then
    raise exception 'an asset has a name of 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_asset_name_is_canonical';
  end if;
  if length(v_plate) > 20 then
    raise exception 'a plate number is at most 20 characters'
      using errcode = 'check_violation', constraint = 'maintenance_asset_plate_is_canonical';
  end if;
  if v_plate is not null and p_asset_kind <> 'vehicle' then
    raise exception 'only a vehicle has a plate number'
      using errcode = 'check_violation', constraint = 'maintenance_asset_plate_is_a_vehicles';
  end if;
  if length(v_model) > 120 then
    raise exception 'a make and model is at most 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_asset_make_model_is_canonical';
  end if;
  if length(v_serial) > 64 then
    raise exception 'a serial number is at most 64 characters'
      using errcode = 'check_violation', constraint = 'maintenance_asset_serial_is_canonical';
  end if;
  -- 0302: a vehicle's usual driver, an active driver (0080's erp.is_driver()), or none.
  if p_driver_id is not null then
    if p_asset_kind <> 'vehicle' then
      raise exception 'only a vehicle has a driver'
        using errcode = 'check_violation', constraint = 'maintenance_asset_driver_is_a_vehicles';
    end if;
    if not exists (select 1 from erp.person p where p.person_id = p_driver_id and p.status = 'active')
       or not erp.is_driver(p_driver_id) then
      raise exception 'no driver %', p_driver_id
        using errcode = 'no_data_found', constraint = 'maintenance_asset_driver_is_a_driver';
    end if;
  end if;
  if p_in_service_on is not null and p_in_service_on > erp.maintenance_today() then
    raise exception 'an asset went into service on a day not after today'
      using errcode = 'check_violation', constraint = 'maintenance_asset_in_service_not_ahead';
  end if;

  insert into erp.maintenance_asset_decision (
    decision_id, kind, maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model,
    serial_number, in_service_on, driver_id, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'asset_set', p_maintenance_asset_id, p_facility_id, p_asset_kind, v_code, v_name, v_plate, v_model,
    v_serial, p_in_service_on, p_driver_id, 'active', erp.maintenance_reason(p_reason, false), p_actor_id, p_decided_at
  );
  if a.maintenance_asset_id is null then
    insert into erp.maintenance_asset (
      maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model, serial_number,
      in_service_on, driver_id, status, as_of_decision_id
    ) values (
      p_maintenance_asset_id, p_facility_id, p_asset_kind, v_code, v_name, v_plate, v_model, v_serial,
      p_in_service_on, p_driver_id, 'active', p_decision_id
    );
  else
    update erp.maintenance_asset
       set facility_id = p_facility_id, name = v_name, plate_number = v_plate, make_model = v_model,
           serial_number = v_serial, in_service_on = p_in_service_on, driver_id = p_driver_id,
           as_of_decision_id = p_decision_id,
           updated_at = now()
     where maintenance_asset_id = p_maintenance_asset_id;
  end if;
end;
$$;

-- 0104's, carrying the driver on.
create or replace function erp.retire_maintenance_asset(
  p_decision_id          uuid,
  p_maintenance_asset_id uuid,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a erp.maintenance_asset;
begin
  select x.* into a from erp.maintenance_asset x where x.maintenance_asset_id = p_maintenance_asset_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no asset %', p_maintenance_asset_id
      using errcode = 'no_data_found', constraint = 'maintenance_asset_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', a.facility_id);
  perform erp.assert_maintenance_asset_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_asset:' || p_maintenance_asset_id::text, 0));
  select x.* into a from erp.maintenance_asset x where x.maintenance_asset_id = p_maintenance_asset_id for update;
  if a.status = 'retired' then
    raise exception 'a retired asset stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_retired_is_final';
  end if;
  if a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this asset has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_stale';
  end if;

  insert into erp.maintenance_asset_decision (
    decision_id, kind, maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model,
    serial_number, in_service_on, driver_id, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'asset_retired', a.maintenance_asset_id, a.facility_id, a.asset_kind, a.code, a.name, a.plate_number,
    a.make_model, a.serial_number, a.in_service_on, a.driver_id, 'retired', erp.maintenance_reason(p_reason, true), p_actor_id,
    p_decided_at
  );
  update erp.maintenance_asset
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_asset_id = a.maintenance_asset_id;
end;
$$;

-- 0104's reads, with the driver.
create or replace function erp.maintenance_assets(p_actor_id uuid, p_facility_id uuid)
returns table (
  maintenance_asset_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  asset_kind text, code text, name text, plate_number text, make_model text, status text,
  driver_id uuid, driver_name_en text, driver_name_ar text,
  open_jobs integer, last_job_id uuid, last_job_state text, last_reported_at timestamptz, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', p_facility_id);
  return query
  select a.maintenance_asset_id, f.facility_id, f.code, f.name_en, f.name_ar, a.asset_kind, a.code, a.name,
         a.plate_number, a.make_model, a.status, a.driver_id, dp.full_name_en, dp.full_name_ar,
         (select count(*)::integer from erp.maintenance_job_asset ja
            join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
           where ja.maintenance_asset_id = a.maintenance_asset_id and j.state not in ('closed', 'cancelled')
             and erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id)),
         l.maintenance_job_id, l.state, l.reported_at, a.as_of_decision_id
    from erp.maintenance_asset a
    join erp.facility f on f.facility_id = a.facility_id
    left join erp.person dp on dp.person_id = a.driver_id
    left join lateral (
      select j.maintenance_job_id, j.state, j.reported_at from erp.maintenance_job_asset ja
        join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
       where ja.maintenance_asset_id = a.maintenance_asset_id
         and erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id)
       order by j.reported_at desc, j.maintenance_job_id desc limit 1) l on true
   where p_facility_id is null or a.facility_id = p_facility_id
   order by a.status, a.code;
end;
$$;

create or replace function erp.get_maintenance_asset(p_actor_id uuid, p_maintenance_asset_id uuid)
returns table (
  maintenance_asset_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  asset_kind text, code text, name text, plate_number text, make_model text, serial_number text,
  in_service_on date, status text, driver_id uuid, driver_name_en text, driver_name_ar text,
  as_of_decision_id uuid, history jsonb, jobs jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_facility uuid;
begin
  select x.facility_id into v_facility from erp.maintenance_asset x where x.maintenance_asset_id = p_maintenance_asset_id;
  if v_facility is null then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no asset %', p_maintenance_asset_id
      using errcode = 'no_data_found', constraint = 'maintenance_asset_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', v_facility);

  return query
  select a.maintenance_asset_id, f.facility_id, f.code, f.name_en, f.name_ar, a.asset_kind, a.code, a.name,
         a.plate_number, a.make_model, a.serial_number, a.in_service_on, a.status,
         a.driver_id, dp.full_name_en, dp.full_name_ar, a.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'facility_id', h.facility_id,
                   'facility_code', hf.code, 'name', h.name, 'plate_number', h.plate_number,
                   'make_model', h.make_model, 'serial_number', h.serial_number, 'in_service_on', h.in_service_on,
                   'driver_id', h.driver_id,
                   'reason', h.reason, 'actor_id', h.actor_id, 'decided_at', h.decided_at)
                 order by h.seq)
            from erp.maintenance_asset_decision h
            join erp.facility hf on hf.facility_id = h.facility_id
           where h.maintenance_asset_id = a.maintenance_asset_id),
         coalesce((select jsonb_agg(jsonb_build_object(
                   'maintenance_job_id', j.maintenance_job_id, 'title', j.title, 'category', j.category,
                   'priority', j.priority, 'state', j.state, 'reported_at', j.reported_at)
                 order by j.reported_at desc, j.maintenance_job_id desc)
            from erp.maintenance_job_asset ja
            join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
           where ja.maintenance_asset_id = a.maintenance_asset_id
             and erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id)), '[]'::jsonb)
    from erp.maintenance_asset a
    join erp.facility f on f.facility_id = a.facility_id
    left join erp.person dp on dp.person_id = a.driver_id
   where a.maintenance_asset_id = p_maintenance_asset_id;
end;
$$;

-- Whom a vehicle may be given to: every active driver, for someone who registers assets at the
-- facility, or organisation-wide. Ids and names only.
create or replace function erp.maintenance_asset_drivers(p_actor_id uuid, p_facility_id uuid)
returns table (driver_id uuid, employee_number text, full_name_en text, full_name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', p_facility_id);
  return query
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar
    from erp.person p
   where p.status = 'active' and erp.is_driver(p.person_id)
   order by p.full_name_en, p.person_id;
end;
$$;

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_maintenance_asset(uuid, uuid, uuid, text, text, text, text, text, text, date, uuid, uuid, text, uuid, timestamptz),
  erp.maintenance_assets(uuid, uuid),
  erp.get_maintenance_asset(uuid, uuid),
  erp.maintenance_asset_drivers(uuid, uuid)
to erp_app;

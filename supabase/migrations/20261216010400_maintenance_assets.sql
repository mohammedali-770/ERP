-- 0104 · Vehicles and equipment — a register of what is maintained, and the jobs about each
--
-- Requirements: AST-001 · AST-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0110 · ADR-0113 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 8, gap 30. A vehicle or a piece of equipment — a delivery van, a fryer, a cold room —
-- is registered once, with a code nobody else may take, where it is kept, and what identifies it
-- (a plate, a make and model, a serial number, the day it went into service). A problem may then
-- be reported about it, so its page lists every job about it: what broke, how often, and (once
-- gap 36 adds costs) what it has cost.
--
-- EVERY STEP IS A DECISION (I-6, I-8): an asset set (registered, changed or moved) or retired is
-- a row of erp.maintenance_asset_decision stating the asset whole; erp.maintenance_asset is the
-- latest. Its code and kind never change: a code names one asset for good, retired ones too.
-- A vehicle moves between facilities; a move is a set at its new facility, by a supervisor of
-- both. Jobs reported before a move stay where they were reported.
--
-- A JOB ABOUT AN ASSET is reported through erp.report_maintenance_job_about_asset(): 0100's
-- report, unchanged, and in the same transaction a row of erp.maintenance_job_asset, written once,
-- naming the asset. The asset is active and kept at the facility the problem is reported at.
--
-- WHO: as schedules (ADR-0111 §2) — the maintenance supervisor registers, changes, moves and
-- retires an asset (maintenance.jobs approve at its facility); whoever reads jobs at a facility
-- reads its assets; whoever may report a problem there may report one about its assets.
--
-- Hidden until UAT (CAP-P02), under 0100's capability.

-- ---------------------------------------------------------------------------
-- The decision log
-- ---------------------------------------------------------------------------

create table erp.maintenance_asset_decision (
  decision_id            uuid        primary key,
  seq                    bigint      generated always as identity constraint maintenance_asset_decision_seq_key unique,
  kind                   text        not null
    constraint maintenance_asset_decision_kind_is_known
    check (kind in ('asset_set', 'asset_retired')),
  maintenance_asset_id   uuid        not null,
  -- THE ASSET AS IT STANDS after this decision, on every row.
  facility_id            uuid        not null constraint maintenance_asset_decision_facility_exists
                                       references erp.facility (facility_id) on delete no action,
  asset_kind             text        not null constraint maintenance_asset_kind_is_known
                                       check (asset_kind in ('vehicle', 'equipment')),
  code                   text        not null constraint maintenance_asset_code_is_canonical
                                       check (code ~ '^[A-Z0-9][A-Z0-9-]{0,31}$'),
  name                   text        not null constraint maintenance_asset_name_is_canonical
                                       check (name = btrim(name) and length(name) between 1 and 120),
  plate_number           text        constraint maintenance_asset_plate_is_canonical
                                       check (plate_number = btrim(plate_number) and length(plate_number) between 1 and 20),
  make_model             text        constraint maintenance_asset_make_model_is_canonical
                                       check (make_model = btrim(make_model) and length(make_model) between 1 and 120),
  serial_number          text        constraint maintenance_asset_serial_is_canonical
                                       check (serial_number = btrim(serial_number) and length(serial_number) between 1 and 64),
  in_service_on          date,
  status                 text        not null constraint maintenance_asset_status_is_known
                                       check (status in ('active', 'retired')),
  reason                 text        constraint maintenance_asset_reason_is_canonical
                                       check (length(btrim(reason)) between 1 and 500),
  actor_id               uuid        not null constraint maintenance_asset_decision_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  decided_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint maintenance_asset_plate_is_a_vehicles check (plate_number is null or asset_kind = 'vehicle'),
  constraint maintenance_asset_decision_shape check (
    case kind
      when 'asset_set' then status = 'active'
      else status = 'retired' and reason is not null
    end),
  constraint maintenance_asset_decision_about unique (decision_id, maintenance_asset_id)
);

comment on table erp.maintenance_asset_decision is
  'Append-only record of every vehicle and equipment decision (AST-001, ADR-0113): set — its code, kind, name, where it is kept and what identifies it — or retired; who, when, why. Each row states the whole asset as it then stood.';

create index ix_maintenance_asset_decision_asset on erp.maintenance_asset_decision (maintenance_asset_id, seq);

create or replace function erp.maintenance_asset_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Record a further decision. Where a van was kept, and what it was, is not unmade by deleting the record of it.';
end;
$$;

create trigger maintenance_asset_decision_append_only
  before update or delete or truncate on erp.maintenance_asset_decision
  for each statement
  execute function erp.maintenance_asset_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The asset (I-8) — what its latest decision states
-- ---------------------------------------------------------------------------

create table erp.maintenance_asset (
  maintenance_asset_id   uuid        primary key,
  facility_id            uuid        not null constraint maintenance_asset_facility_exists
                                       references erp.facility (facility_id) on delete no action,
  asset_kind             text        not null,
  -- One asset per code, for good: a retired asset keeps its code.
  code                   text        not null constraint maintenance_asset_code_is_unique unique,
  name                   text        not null,
  plate_number           text,
  make_model             text,
  serial_number          text,
  in_service_on          date,
  status                 text        not null,
  as_of_decision_id      uuid        not null constraint maintenance_asset_as_of_decision_id_fkey
                                       references erp.maintenance_asset_decision (decision_id),
  updated_at             timestamptz not null default now(),
  constraint maintenance_asset_stamp_is_its_decision foreign key (as_of_decision_id, maintenance_asset_id)
    references erp.maintenance_asset_decision (decision_id, maintenance_asset_id)
);

comment on table erp.maintenance_asset is
  'A vehicle or piece of equipment that is maintained (AST-001, ADR-0113) as its latest decision states it: its code and kind for good, where it is kept now. Retired, never deleted.';

create index ix_maintenance_asset_facility on erp.maintenance_asset (facility_id, status);

create or replace function erp.maintenance_asset_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an asset is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'an asset is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_never_deleted';
  end if;
  if new.maintenance_asset_id is distinct from old.maintenance_asset_id
     or new.code is distinct from old.code or new.asset_kind is distinct from old.asset_kind then
    raise exception 'an asset keeps its code and kind: retire it and register another'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired asset stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger maintenance_asset_is_kept
  before update or delete on erp.maintenance_asset
  for each row
  execute function erp.maintenance_asset_is_kept();
create trigger maintenance_asset_never_truncated
  before truncate on erp.maintenance_asset
  for each statement
  execute function erp.maintenance_asset_is_kept();

-- ---------------------------------------------------------------------------
-- Which asset a job is about — written once, with the job's report
-- ---------------------------------------------------------------------------

create table erp.maintenance_job_asset (
  maintenance_job_id     uuid        primary key constraint maintenance_job_asset_job_exists
                                       references erp.maintenance_job (maintenance_job_id) on delete no action,
  maintenance_asset_id   uuid        not null constraint maintenance_job_asset_asset_exists
                                       references erp.maintenance_asset (maintenance_asset_id) on delete no action,
  -- The job's report decision, and the asset's decision in force when it was reported.
  reported_decision_id   uuid        not null constraint maintenance_job_asset_report_exists
                                       references erp.maintenance_job_decision (decision_id) on delete no action,
  asset_decision_id      uuid        not null,
  constraint maintenance_job_asset_as_it_stood foreign key (asset_decision_id, maintenance_asset_id)
    references erp.maintenance_asset_decision (decision_id, maintenance_asset_id)
);

comment on table erp.maintenance_job_asset is
  'The vehicle or equipment a maintenance job is about (ADR-0113), named when the problem was reported and never changed.';

create index ix_maintenance_job_asset_asset on erp.maintenance_job_asset (maintenance_asset_id);

create or replace function erp.maintenance_job_asset_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'which asset a job is about is written once: % denied', tg_op
    using errcode = 'restrict_violation', constraint = 'maintenance_job_asset_is_fixed';
end;
$$;

create trigger maintenance_job_asset_is_fixed
  before update or delete on erp.maintenance_job_asset
  for each row
  execute function erp.maintenance_job_asset_is_fixed();
create trigger maintenance_job_asset_never_truncated
  before truncate on erp.maintenance_job_asset
  for each statement
  execute function erp.maintenance_job_asset_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_maintenance_asset_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_asset_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.maintenance_asset_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'maintenance_asset_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_maintenance_asset() to confirm.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04)
-- ---------------------------------------------------------------------------

-- An asset registered, changed or moved by the supervisor, against the decision they read: null
-- for one not registered yet. A move needs approve at the facility it leaves too.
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
  if p_in_service_on is not null and p_in_service_on > erp.maintenance_today() then
    raise exception 'an asset went into service on a day not after today'
      using errcode = 'check_violation', constraint = 'maintenance_asset_in_service_not_ahead';
  end if;

  insert into erp.maintenance_asset_decision (
    decision_id, kind, maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model,
    serial_number, in_service_on, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'asset_set', p_maintenance_asset_id, p_facility_id, p_asset_kind, v_code, v_name, v_plate, v_model,
    v_serial, p_in_service_on, 'active', erp.maintenance_reason(p_reason, false), p_actor_id, p_decided_at
  );
  if a.maintenance_asset_id is null then
    insert into erp.maintenance_asset (
      maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model, serial_number,
      in_service_on, status, as_of_decision_id
    ) values (
      p_maintenance_asset_id, p_facility_id, p_asset_kind, v_code, v_name, v_plate, v_model, v_serial,
      p_in_service_on, 'active', p_decision_id
    );
  else
    update erp.maintenance_asset
       set facility_id = p_facility_id, name = v_name, plate_number = v_plate, make_model = v_model,
           serial_number = v_serial, in_service_on = p_in_service_on, as_of_decision_id = p_decision_id,
           updated_at = now()
     where maintenance_asset_id = p_maintenance_asset_id;
  end if;
end;
$$;

-- An asset retired by the supervisor, against the decision they read, saying why. Jobs about it stand.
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
    serial_number, in_service_on, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'asset_retired', a.maintenance_asset_id, a.facility_id, a.asset_kind, a.code, a.name, a.plate_number,
    a.make_model, a.serial_number, a.in_service_on, 'retired', erp.maintenance_reason(p_reason, true), p_actor_id,
    p_decided_at
  );
  update erp.maintenance_asset
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_asset_id = a.maintenance_asset_id;
end;
$$;

-- A problem reported about an asset: 0100's report, and the asset it is about, in one
-- transaction. The asset is active and kept at the facility reported at, read under its lock so
-- a move or a retirement in flight is waited for.
create or replace function erp.report_maintenance_job_about_asset(
  p_decision_id          uuid,
  p_maintenance_job_id   uuid,
  p_facility_id          uuid,
  p_maintenance_asset_id uuid,
  p_title                text,
  p_description          text,
  p_category             text,
  p_priority             text,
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
  if p_facility_id is null then
    raise exception 'a problem is reported where it is: name its facility'
      using errcode = 'not_null_violation', constraint = 'maintenance_job_facility_is_named';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'write', p_facility_id);
  perform erp.assert_maintenance_job_decision_is_new(p_decision_id);
  if p_maintenance_asset_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_asset:' || p_maintenance_asset_id::text, 0));
  end if;
  select x.* into a from erp.maintenance_asset x where x.maintenance_asset_id = p_maintenance_asset_id for share;
  if a.maintenance_asset_id is null or a.facility_id <> p_facility_id then
    raise exception 'no asset % here', p_maintenance_asset_id
      using errcode = 'no_data_found', constraint = 'maintenance_asset_exists';
  end if;
  if a.status = 'retired' then
    raise exception 'a retired asset takes no new problem'
      using errcode = 'restrict_violation', constraint = 'maintenance_asset_retired_is_final';
  end if;

  perform erp.report_maintenance_job(p_decision_id, p_maintenance_job_id, p_facility_id, p_title, p_description,
                                     p_category, p_priority, p_actor_id, p_decided_at);
  insert into erp.maintenance_job_asset (maintenance_job_id, maintenance_asset_id, reported_decision_id, asset_decision_id)
  values (p_maintenance_job_id, a.maintenance_asset_id, p_decision_id, a.as_of_decision_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- The assets at a facility, or organisation-wide, for someone who reads jobs there: active first,
-- by code, each with how many of its jobs are open and the last one reported. Only jobs reported
-- where the reader may read jobs are counted or named: after a move, the jobs reported at the old
-- facility stay there, as get_maintenance_asset() leaves them out.
create or replace function erp.maintenance_assets(p_actor_id uuid, p_facility_id uuid)
returns table (
  maintenance_asset_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  asset_kind text, code text, name text, plate_number text, make_model text, status text,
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
         a.plate_number, a.make_model, a.status,
         (select count(*)::integer from erp.maintenance_job_asset ja
            join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
           where ja.maintenance_asset_id = a.maintenance_asset_id and j.state not in ('closed', 'cancelled')
             and erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id)),
         l.maintenance_job_id, l.state, l.reported_at, a.as_of_decision_id
    from erp.maintenance_asset a
    join erp.facility f on f.facility_id = a.facility_id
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

-- One asset whole, with every decision about it and every job about it, for someone who reads
-- jobs at its facility. Anyone else is answered as if it did not exist. A job reported at a
-- facility the reader may not read (before a move) is left out.
create or replace function erp.get_maintenance_asset(p_actor_id uuid, p_maintenance_asset_id uuid)
returns table (
  maintenance_asset_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  asset_kind text, code text, name text, plate_number text, make_model text, serial_number text,
  in_service_on date, status text, as_of_decision_id uuid, history jsonb, jobs jsonb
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
         a.plate_number, a.make_model, a.serial_number, a.in_service_on, a.status, a.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'facility_id', h.facility_id,
                   'facility_code', hf.code, 'name', h.name, 'plate_number', h.plate_number,
                   'make_model', h.make_model, 'serial_number', h.serial_number, 'in_service_on', h.in_service_on,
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
   where a.maintenance_asset_id = p_maintenance_asset_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_maintenance_asset(uuid, uuid, uuid, text, text, text, text, text, text, date, uuid, text, uuid, timestamptz),
  erp.retire_maintenance_asset(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.report_maintenance_job_about_asset(uuid, uuid, uuid, uuid, text, text, text, text, uuid, timestamptz),
  erp.maintenance_assets(uuid, uuid),
  erp.get_maintenance_asset(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['maintenance_asset_decision', 'maintenance_asset', 'maintenance_job_asset'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

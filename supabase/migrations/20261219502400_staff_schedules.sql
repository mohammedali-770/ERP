-- 0324 · Staff, step 3 — schedules: loaded from the plan file, changed a day at a time, versioned
--
-- Requirements: HR-002 · HR-015 · CAP-P02 · PRG-014
-- ADR-0325 (proposed) · ADR-0322 · ADR-0323 · the Spicy Meal merge plan, Phase G (Wave 9, item 3) ·
-- invariants I-6, I-7, I-8
--
-- The Spicy Meal ERP's schedules, by his rules (owner Q4):
--
--   A SCHEDULE is loaded from the owner's own plan file exactly as it is: nothing is worked out,
--   filled in or corrected on the way in. The console reads the file and states it here whole: its
--   days (one after the other, at most 120), its places, its people under each job (cashiers and
--   support services for the branches, agents for the call centre) and every day's shifts, and the
--   file's own change log. Two schedules of one kind in use never cover the same day.
--
--   AFTER THAT one person's day is changed at a time, against the version read; every change raises
--   the version and is recorded with what it was before, what it became and why. A person is added,
--   or taken off while they have no shifts and no history in it. Its name, the branches that need
--   support every night (in order) and whose days off stay off the printed sheet are its settings.
--
--   NOTHING is deleted. A schedule is put away and may be brought back.
--
-- On hr.scheduling (0322), the administrator's. No pay is stored.

-- ---------------------------------------------------------------------------
-- The words
-- ---------------------------------------------------------------------------

-- The shifts a job may hold on one day: cashiers every kind, support services the three working
-- ones, the call centre a day or an evening. A cashier on standby has no place; an agent never has.
create or replace function erp.staff_schedule_kinds(p_job text)
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case p_job
           when 'cashier' then array['day', 'evening', 'full', 'standby', 'as_support']
           when 'support' then array['day', 'evening', 'full']
           when 'agent' then array['day', 'evening']
         end
$$;

-- A day's shifts as stated: [{kind, place, from, to, note}, ...], from p_min to p_max of them,
-- returned in the same shape with places as 0322 writes them. Raises check_violation under
-- p_constraint naming what is wrong.
create or replace function erp.staff_schedule_segments(p_segs jsonb, p_job text, p_min integer, p_max integer, p_constraint text)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_out   jsonb := '[]';
  e       jsonb;
  v_kind  text;
  v_place text;
  v_from  time;
  v_to    time;
  v_note  text;
begin
  if p_segs is null or jsonb_typeof(p_segs) <> 'array' or jsonb_array_length(p_segs) not between p_min and p_max then
    raise exception 'a day holds % to % shifts', p_min, p_max using errcode = 'check_violation', constraint = p_constraint;
  end if;
  for e in select value from jsonb_array_elements(p_segs) loop
    perform erp.sched_stated(e, array['kind', 'place', 'from', 'to', 'note'], p_constraint);
    v_kind := erp.sched_pick(e, 'kind', erp.staff_schedule_kinds(p_job), p_constraint);
    if v_kind is null then
      raise exception 'a shift states its kind' using errcode = 'check_violation', constraint = p_constraint;
    end if;
    if jsonb_typeof(e -> 'place') = 'null' then
      v_place := null;
    elsif jsonb_typeof(e -> 'place') = 'string' then
      v_place := erp.sched_place(e ->> 'place', p_constraint);
    else
      raise exception 'a place is text' using errcode = 'check_violation', constraint = p_constraint;
    end if;
    if (p_job = 'agent' or v_kind = 'standby') <> (v_place is null) then
      raise exception 'a % shift % a place', v_kind,
        case when p_job = 'agent' or v_kind = 'standby' then 'has no' else 'names' end
        using errcode = 'check_violation', constraint = p_constraint;
    end if;
    v_from := erp.sched_time(e, 'from', p_constraint);
    v_to := erp.sched_time(e, 'to', p_constraint);
    if (v_from is null) <> (v_to is null) then
      raise exception 'a shift has both a start and an end time, or neither'
        using errcode = 'check_violation', constraint = p_constraint;
    end if;
    v_note := erp.sched_text(e, 'note', 300, p_constraint);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'kind', v_kind, 'place', v_place, 'from', to_char(v_from, 'HH24:MI'), 'to', to_char(v_to, 'HH24:MI'), 'note', v_note));
  end loop;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- The log and the schedule
-- ---------------------------------------------------------------------------

create table erp.staff_schedule_decision (
  decision_id  uuid         primary key,
  seq          bigint       generated always as identity constraint staff_schedule_decision_seq_key unique,
  schedule_id  uuid         not null,
  kind         text         not null check (kind in ('loaded', 'day_changed', 'person_added', 'person_removed',
                                                     'settings_changed', 'put_away', 'brought_back')),
  version      integer      not null check (version between 1 and 1000000),
  job          text         check (job in ('cashier', 'support', 'agent')),
  person_id    uuid         constraint staff_schedule_decision_person references erp.person (person_id),
  day          date,
  before       jsonb,
  after        jsonb,
  reason       text         check (reason is null or length(reason) between 1 and 300),
  actor_id     uuid         not null constraint staff_schedule_decision_actor references erp.person (person_id),
  decided_at   timestamptz  not null
);

comment on table erp.staff_schedule_decision is
  'Every change to a staff schedule, written once (ADR-0325): loaded, a day changed (before and after), a person added or taken off, its settings, put away or brought back.';

create index ix_staff_schedule_decision_schedule on erp.staff_schedule_decision (schedule_id, seq);

create table erp.staff_schedule (
  schedule_id       uuid         primary key,
  name              text         not null check (length(name) between 1 and 120),
  kind              text         not null check (kind in ('branch', 'call_centre')),
  start_on          date         not null,
  end_on            date         not null,
  version           integer      not null check (version between 1 and 1000000),
  status            text         not null check (status in ('active', 'put_away')),
  draft             boolean      not null default false,
  source_file       text         check (source_file is null or length(source_file) between 1 and 200),
  source_updated    text         check (source_updated is null or length(source_updated) between 1 and 80),
  support_places    text[]       not null default '{}',
  hide_off          uuid[]       not null default '{}',
  created_by        uuid         not null constraint staff_schedule_created_by references erp.person (person_id),
  created_at        timestamptz  not null,
  as_of_decision_id uuid         not null constraint staff_schedule_as_of_decision references erp.staff_schedule_decision (decision_id),
  updated_at        timestamptz  not null default now(),
  constraint staff_schedule_days check (end_on >= start_on and end_on - start_on < 120)
);

comment on table erp.staff_schedule is
  'A staff schedule as its latest decision left it (ADR-0325): loaded from a plan file, put away, never deleted.';

-- Where the plan file names its places, in its order, and whether a branch has a day shift: as loaded.
create table erp.staff_schedule_place (
  schedule_id  uuid     not null constraint staff_schedule_place_schedule references erp.staff_schedule (schedule_id),
  position     integer  not null check (position between 1 and 300),
  place_ref    text     not null,
  two_shifts   boolean,
  primary key (schedule_id, position)
);
create unique index ux_staff_schedule_place_ref on erp.staff_schedule_place (schedule_id, lower(place_ref));

-- Who is on it under each job, in the file's order; taken off by a decision and added again by another.
create table erp.staff_schedule_person (
  schedule_id          uuid          not null constraint staff_schedule_person_schedule references erp.staff_schedule (schedule_id),
  job                  text          not null check (job in ('cashier', 'support', 'agent')),
  person_id            uuid          not null constraint staff_schedule_person_person references erp.person (person_id),
  position             integer       not null check (position between 1 and 1000),
  hours                numeric(3, 1) check (hours > 0 and hours <= 24),
  label                text          check (label is null or length(label) between 1 and 200),
  added_decision_id    uuid          not null constraint staff_schedule_person_added references erp.staff_schedule_decision (decision_id),
  removed_decision_id  uuid          constraint staff_schedule_person_removed references erp.staff_schedule_decision (decision_id),
  primary key (schedule_id, job, person_id)
);

-- One person's day: the shifts it holds, [] for a day off. Changed by a decision, never deleted.
create table erp.staff_schedule_day (
  schedule_id       uuid    not null,
  job               text    not null,
  person_id         uuid    not null,
  day               date    not null,
  shifts            jsonb   not null check (jsonb_typeof(shifts) = 'array'),
  as_of_decision_id uuid    not null constraint staff_schedule_day_as_of_decision references erp.staff_schedule_decision (decision_id),
  primary key (schedule_id, job, person_id, day),
  constraint staff_schedule_day_person foreign key (schedule_id, job, person_id)
    references erp.staff_schedule_person (schedule_id, job, person_id)
);

-- The plan file's own change log, as it came: written once.
create table erp.staff_schedule_file_log (
  schedule_id  uuid     not null constraint staff_schedule_file_log_schedule references erp.staff_schedule (schedule_id),
  position     integer  not null check (position between 1 and 2000),
  version      integer  not null check (version between 0 and 1000000),
  when_text    text     check (when_text is null or length(when_text) between 1 and 60),
  text         text     not null check (length(text) between 1 and 2000),
  cells        integer  check (cells >= 0),
  primary key (schedule_id, position)
);

create trigger staff_schedule_decision_append_only
  before update or delete or truncate on erp.staff_schedule_decision
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger staff_schedule_file_log_append_only
  before update or delete or truncate on erp.staff_schedule_file_log
  for each statement execute function erp.gl_account_log_is_append_only();

-- The schedule changes; its places never; a person only by being taken off or added again; a day
-- only by its shifts. Nothing is deleted or truncated, binding the owner too.
create or replace function erp.staff_schedule_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_moved boolean := true;
begin
  if tg_op = 'UPDATE' and tg_table_name = 'staff_schedule' then
    v_moved := new.schedule_id <> old.schedule_id or new.kind <> old.kind or new.start_on <> old.start_on
               or new.end_on <> old.end_on or new.created_by <> old.created_by or new.created_at <> old.created_at
               or new.version < old.version;
  elsif tg_op = 'UPDATE' and tg_table_name = 'staff_schedule_person' then
    v_moved := new.schedule_id <> old.schedule_id or new.job <> old.job or new.person_id <> old.person_id
               or new.hours is distinct from old.hours or new.label is distinct from old.label;
  elsif tg_op = 'UPDATE' and tg_table_name = 'staff_schedule_day' then
    v_moved := new.schedule_id <> old.schedule_id or new.job <> old.job or new.person_id <> old.person_id or new.day <> old.day;
  end if;
  if v_moved then
    raise exception 'a staff schedule is changed by a decision, never deleted or moved'
      using errcode = 'restrict_violation', constraint = 'staff_schedule_is_kept';
  end if;
  return new;
end;
$$;

create or replace function erp.staff_schedule_is_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a staff schedule is never deleted'
    using errcode = 'restrict_violation', constraint = 'staff_schedule_is_kept';
end;
$$;

create trigger staff_schedule_guard before update or delete on erp.staff_schedule
  for each row execute function erp.staff_schedule_guard();
create trigger staff_schedule_guard_truncate before truncate on erp.staff_schedule
  for each statement execute function erp.staff_schedule_is_never_truncated();
create trigger staff_schedule_place_guard before update or delete on erp.staff_schedule_place
  for each row execute function erp.staff_schedule_guard();
create trigger staff_schedule_place_guard_truncate before truncate on erp.staff_schedule_place
  for each statement execute function erp.staff_schedule_is_never_truncated();
create trigger staff_schedule_person_guard before update or delete on erp.staff_schedule_person
  for each row execute function erp.staff_schedule_guard();
create trigger staff_schedule_person_guard_truncate before truncate on erp.staff_schedule_person
  for each statement execute function erp.staff_schedule_is_never_truncated();
create trigger staff_schedule_day_guard before update or delete on erp.staff_schedule_day
  for each row execute function erp.staff_schedule_guard();
create trigger staff_schedule_day_guard_truncate before truncate on erp.staff_schedule_day
  for each statement execute function erp.staff_schedule_is_never_truncated();

-- ---------------------------------------------------------------------------
-- Shared steps of the routes
-- ---------------------------------------------------------------------------

create or replace function erp.staff_schedule_retry(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_schedule_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.staff_schedule_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'staff_schedule_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.staff_schedule() to confirm.';
  end if;
end;
$$;

-- The schedule, locked, as read: stale if it moved, refused if put away (unless p_any_status).
create or replace function erp.staff_schedule_for_change(p_schedule_id uuid, p_expected_decision_id uuid, p_any_status boolean)
returns erp.staff_schedule
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  s erp.staff_schedule;
begin
  select x.* into s from erp.staff_schedule x where x.schedule_id = p_schedule_id for update;
  if s.schedule_id is null then
    raise exception 'no staff schedule %', p_schedule_id using errcode = 'no_data_found', constraint = 'staff_schedule_exists';
  end if;
  if s.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this schedule has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'staff_schedule_stale';
  end if;
  if not p_any_status and s.status <> 'active' then
    raise exception 'this schedule was put away and can no longer be changed'
      using errcode = 'restrict_violation', constraint = 'staff_schedule_put_away';
  end if;
  return s;
end;
$$;

-- Two schedules of one kind in use never cover the same day (drafts never block).
create or replace function erp.staff_schedule_assert_no_overlap(p_kind text, p_start date, p_end date, p_not uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_name text;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_schedule_kind:' || p_kind, 0));
  select s.name into v_name from erp.staff_schedule s
   where s.kind = p_kind and s.status = 'active' and not s.draft and s.start_on <= p_end and s.end_on >= p_start
     and s.schedule_id is distinct from p_not
   limit 1;
  if v_name is not null then
    raise exception 'a schedule for these days is already in use: %', v_name
      using errcode = 'restrict_violation', constraint = 'staff_schedule_overlaps', detail = v_name;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

-- A plan file, stated whole:
-- {name, kind, file_name, source_updated, version, start_on, end_on,
--  places: [{place, two_shifts}], support: [place, ...],
--  people: [{job, person_id, hours, label}],
--  days: [{job, person_id, day, shifts: [{kind, place, from, to, note}, ...]}],
--  changes: [{version, when, text, cells}]}
create or replace function erp.load_staff_schedule(
  p_decision_id uuid,
  p_schedule_id uuid,
  p_plan        jsonb,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c         constant text := 'staff_schedule_shape';
  v_kind    text;
  v_jobs    text[];
  v_name    text;
  v_file    text;
  v_updated text;
  v_version integer;
  v_start   date;
  v_end     date;
  v_place   text;
  v_support text[] := '{}';
  e         jsonb;
  g         jsonb;
  i         integer := 0;
  v_job     text;
  v_person  uuid;
  v_day     date;
  v_hours   numeric;
  v_label   text;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  perform erp.sched_stated(p_plan, array['name', 'kind', 'file_name', 'source_updated', 'version', 'start_on', 'end_on',
                                         'places', 'support', 'people', 'days', 'changes'], c);
  v_name := erp.sched_text(p_plan, 'name', 120, c);
  v_kind := erp.sched_pick(p_plan, 'kind', array['branch', 'call_centre'], c);
  if v_name is null or v_kind is null then
    raise exception 'a schedule states its name and kind' using errcode = 'check_violation', constraint = c;
  end if;
  v_jobs := case v_kind when 'branch' then array['cashier', 'support'] else array['agent'] end;
  v_file := erp.sched_text(p_plan, 'file_name', 200, c);
  v_updated := erp.sched_text(p_plan, 'source_updated', 80, c);
  v_version := erp.sched_int(p_plan, 'version', 1, 1000000, c);
  if v_version is null
     or jsonb_typeof(p_plan -> 'start_on') <> 'string' or (p_plan ->> 'start_on') !~ '^\d{4}-\d{2}-\d{2}$'
     or jsonb_typeof(p_plan -> 'end_on') <> 'string' or (p_plan ->> 'end_on') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'a schedule states its version and its first and last day' using errcode = 'check_violation', constraint = c;
  end if;
  begin
    v_start := (p_plan ->> 'start_on')::date;
    v_end := (p_plan ->> 'end_on')::date;
  exception when others then
    raise exception 'a day is on the calendar' using errcode = 'check_violation', constraint = c;
  end;
  if v_end < v_start or v_end - v_start >= 120 then
    raise exception 'a schedule covers 1 to 120 days, one after the other' using errcode = 'check_violation', constraint = c;
  end if;
  if jsonb_typeof(p_plan -> 'places') <> 'array' or jsonb_array_length(p_plan -> 'places') > 300
     or jsonb_typeof(p_plan -> 'support') <> 'array' or jsonb_array_length(p_plan -> 'support') > 100
     or jsonb_typeof(p_plan -> 'people') <> 'array' or jsonb_array_length(p_plan -> 'people') > 800
     or jsonb_typeof(p_plan -> 'days') <> 'array' or jsonb_array_length(p_plan -> 'days') > 100000
     or jsonb_typeof(p_plan -> 'changes') <> 'array' or jsonb_array_length(p_plan -> 'changes') > 2000 then
    raise exception 'places, support, people, days and changes are lists within their bounds'
      using errcode = 'check_violation', constraint = c;
  end if;
  if v_kind = 'call_centre' and (jsonb_array_length(p_plan -> 'places') > 0 or jsonb_array_length(p_plan -> 'support') > 0) then
    raise exception 'a call centre schedule names no places' using errcode = 'check_violation', constraint = c;
  end if;
  perform erp.staff_schedule_assert_no_overlap(v_kind, v_start, v_end, null);

  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, actor_id, decided_at)
  values (p_decision_id, p_schedule_id, 'loaded', v_version, p_actor_id, p_decided_at);

  for e in select value from jsonb_array_elements(p_plan -> 'support') loop
    if jsonb_typeof(e) <> 'string' then
      raise exception 'support is a list of branches' using errcode = 'check_violation', constraint = c;
    end if;
    v_place := erp.sched_place(e #>> '{}', c);
    if v_place not like 'f:%' then
      raise exception 'only a branch needs support' using errcode = 'check_violation', constraint = c;
    end if;
    if not lower(v_place) = any (select lower(x) from unnest(v_support) x) then
      v_support := v_support || v_place;
    end if;
  end loop;

  insert into erp.staff_schedule (schedule_id, name, kind, start_on, end_on, version, status, draft, source_file, source_updated,
                                  support_places, created_by, created_at, as_of_decision_id)
  values (p_schedule_id, v_name, v_kind, v_start, v_end, v_version, 'active', false, v_file, v_updated, v_support,
          p_actor_id, p_decided_at, p_decision_id);

  for e in select value from jsonb_array_elements(p_plan -> 'places') loop
    i := i + 1;
    perform erp.sched_stated(e, array['place', 'two_shifts'], c);
    if jsonb_typeof(e -> 'place') <> 'string' or jsonb_typeof(e -> 'two_shifts') not in ('boolean', 'null') then
      raise exception 'a place is text and two_shifts true, false or null' using errcode = 'check_violation', constraint = c;
    end if;
    v_place := erp.sched_place(e ->> 'place', c);
    begin
      insert into erp.staff_schedule_place (schedule_id, position, place_ref, two_shifts)
      values (p_schedule_id, i, v_place, (e ->> 'two_shifts')::boolean);
    exception when unique_violation then
      raise exception 'the place % is listed twice', v_place using errcode = 'check_violation', constraint = c;
    end;
  end loop;

  i := 0;
  for e in select value from jsonb_array_elements(p_plan -> 'people') loop
    i := i + 1;
    perform erp.sched_stated(e, array['job', 'person_id', 'hours', 'label'], c);
    v_job := erp.sched_pick(e, 'job', v_jobs, c);
    if v_job is null or jsonb_typeof(e -> 'person_id') <> 'string' then
      raise exception 'a person states their job and who they are' using errcode = 'check_violation', constraint = c;
    end if;
    begin
      v_person := (e ->> 'person_id')::uuid;
    exception when others then
      raise exception 'a person is named by their id' using errcode = 'check_violation', constraint = c;
    end;
    if not exists (select 1 from erp.person p where p.person_id = v_person and p.person_type = 'employee') then
      raise exception 'no employee %', v_person using errcode = 'no_data_found', constraint = 'staff_person_exists';
    end if;
    v_hours := null;
    if jsonb_typeof(e -> 'hours') = 'number' then
      v_hours := (e ->> 'hours')::numeric;
      if v_hours <= 0 or v_hours > 24 or v_hours * 10 <> trunc(v_hours * 10) then
        raise exception 'daily hours are more than 0 and at most 24' using errcode = 'check_violation', constraint = c;
      end if;
    elsif jsonb_typeof(e -> 'hours') <> 'null' then
      raise exception 'daily hours are a number or null' using errcode = 'check_violation', constraint = c;
    end if;
    v_label := erp.sched_text(e, 'label', 200, c);
    begin
      insert into erp.staff_schedule_person (schedule_id, job, person_id, position, hours, label, added_decision_id)
      values (p_schedule_id, v_job, v_person, i, v_hours, v_label, p_decision_id);
    exception when unique_violation then
      raise exception 'a person is listed twice under one job' using errcode = 'check_violation', constraint = c;
    end;
  end loop;

  for e in select value from jsonb_array_elements(p_plan -> 'days') loop
    perform erp.sched_stated(e, array['job', 'person_id', 'day', 'shifts'], c);
    v_job := erp.sched_pick(e, 'job', v_jobs, c);
    if v_job is null or jsonb_typeof(e -> 'day') <> 'string' or (e ->> 'day') !~ '^\d{4}-\d{2}-\d{2}$'
       or jsonb_typeof(e -> 'person_id') <> 'string' then
      raise exception 'a day states its job, its person and its day' using errcode = 'check_violation', constraint = c;
    end if;
    begin
      v_person := (e ->> 'person_id')::uuid;
      v_day := (e ->> 'day')::date;
    exception when others then
      raise exception 'a day names its person and a day on the calendar' using errcode = 'check_violation', constraint = c;
    end;
    if v_day not between v_start and v_end then
      raise exception '% is outside the days of the schedule', v_day using errcode = 'check_violation', constraint = c;
    end if;
    if not exists (select 1 from erp.staff_schedule_person m where m.schedule_id = p_schedule_id and m.job = v_job and m.person_id = v_person) then
      raise exception 'a person has shifts under a job they are not listed under' using errcode = 'check_violation', constraint = c;
    end if;
    g := erp.staff_schedule_segments(e -> 'shifts', v_job, 1, 4, c);
    begin
      insert into erp.staff_schedule_day (schedule_id, job, person_id, day, shifts, as_of_decision_id)
      values (p_schedule_id, v_job, v_person, v_day, g, p_decision_id);
    exception when unique_violation then
      raise exception 'a person''s day is stated twice' using errcode = 'check_violation', constraint = c;
    end;
  end loop;

  i := 0;
  for e in select value from jsonb_array_elements(p_plan -> 'changes') loop
    i := i + 1;
    perform erp.sched_stated(e, array['version', 'when', 'text', 'cells'], c);
    if erp.sched_int(e, 'version', 0, 1000000, c) is null or erp.sched_text(e, 'text', 2000, c) is null then
      raise exception 'an entry of the file''s change log states its version and text' using errcode = 'check_violation', constraint = c;
    end if;
    insert into erp.staff_schedule_file_log (schedule_id, position, version, when_text, text, cells)
    values (p_schedule_id, i, (e ->> 'version')::integer, erp.sched_text(e, 'when', 60, c), erp.sched_text(e, 'text', 2000, c),
            erp.sched_int(e, 'cells', 0, 1000000, c));
  end loop;
  return v_version;
end;
$$;

-- One person's day, stated whole: [] for a day off, at most two shifts, against the decision read.
-- Returns the version after; the same day stated again records nothing.
create or replace function erp.set_staff_schedule_day(
  p_decision_id          uuid,
  p_schedule_id          uuid,
  p_job                  text,
  p_person_id            uuid,
  p_day                  date,
  p_shifts               jsonb,
  p_reason               text,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c        constant text := 'staff_schedule_shape';
  s        erp.staff_schedule;
  v_next   jsonb;
  v_before jsonb;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  s := erp.staff_schedule_for_change(p_schedule_id, p_expected_decision_id, false);
  if not exists (select 1 from erp.staff_schedule_person m
                  where m.schedule_id = s.schedule_id and m.job = p_job and m.person_id = p_person_id and m.removed_decision_id is null) then
    raise exception 'this person is not in this schedule' using errcode = 'no_data_found', constraint = 'staff_schedule_person_missing';
  end if;
  if p_day is null or p_day not between s.start_on and s.end_on then
    raise exception 'this day is outside the schedule' using errcode = 'check_violation', constraint = c;
  end if;
  v_next := erp.staff_schedule_segments(p_shifts, p_job, 0, 2, c);
  if jsonb_array_length(v_next) = 2 and v_next -> 0 ->> 'kind' = v_next -> 1 ->> 'kind'
     and lower(coalesce(v_next -> 0 ->> 'place', '')) = lower(coalesce(v_next -> 1 ->> 'place', '')) then
    raise exception 'the two shifts are the same' using errcode = 'check_violation', constraint = c;
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'a reason is at most 300 characters' using errcode = 'check_violation', constraint = c;
  end if;
  select d.shifts into v_before from erp.staff_schedule_day d
   where d.schedule_id = s.schedule_id and d.job = p_job and d.person_id = p_person_id and d.day = p_day;
  if coalesce(v_before, '[]') = v_next then
    return s.version;
  end if;

  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, job, person_id, day, before, after, reason,
                                           actor_id, decided_at)
  values (p_decision_id, s.schedule_id, 'day_changed', s.version + 1, p_job, p_person_id, p_day, coalesce(v_before, '[]'), v_next,
          v_reason, p_actor_id, p_decided_at);
  insert into erp.staff_schedule_day (schedule_id, job, person_id, day, shifts, as_of_decision_id)
  values (s.schedule_id, p_job, p_person_id, p_day, v_next, p_decision_id)
  on conflict (schedule_id, job, person_id, day) do update set shifts = excluded.shifts, as_of_decision_id = excluded.as_of_decision_id;
  update erp.staff_schedule set version = s.version + 1, as_of_decision_id = p_decision_id, updated_at = now()
   where schedule_id = s.schedule_id;
  return s.version + 1;
end;
$$;

-- A person added under a job, or taken off while they have no shifts and no history in it.
create or replace function erp.set_staff_schedule_person(
  p_decision_id          uuid,
  p_schedule_id          uuid,
  p_job                  text,
  p_person_id            uuid,
  p_on                   boolean,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s erp.staff_schedule;
  m erp.staff_schedule_person;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  s := erp.staff_schedule_for_change(p_schedule_id, p_expected_decision_id, false);
  if p_on is null or p_job is null
     or not p_job = any (case s.kind when 'branch' then array['cashier', 'support'] else array['agent'] end) then
    raise exception 'choose a job of this schedule' using errcode = 'check_violation', constraint = 'staff_schedule_shape';
  end if;
  select x.* into m from erp.staff_schedule_person x
   where x.schedule_id = s.schedule_id and x.job = p_job and x.person_id = p_person_id;

  if p_on then
    if m.person_id is not null and m.removed_decision_id is null then
      raise exception 'this person is already in the schedule' using errcode = 'restrict_violation', constraint = 'staff_schedule_person_present';
    end if;
    if not exists (select 1 from erp.person p where p.person_id = p_person_id and p.person_type = 'employee' and p.status = 'active') then
      raise exception 'this person is not working now' using errcode = 'restrict_violation', constraint = 'staff_schedule_person_inactive';
    end if;
  else
    if m.person_id is null or m.removed_decision_id is not null then
      raise exception 'this person is not in this schedule' using errcode = 'no_data_found', constraint = 'staff_schedule_person_missing';
    end if;
    if exists (select 1 from erp.staff_schedule_day d where d.schedule_id = s.schedule_id and d.job = p_job
                  and d.person_id = p_person_id and jsonb_array_length(d.shifts) > 0) then
      raise exception 'this person has shifts in this schedule, so they stay on it'
        using errcode = 'restrict_violation', constraint = 'staff_schedule_person_has_shifts';
    end if;
    if exists (select 1 from erp.staff_schedule_decision d where d.schedule_id = s.schedule_id and d.kind = 'day_changed'
                  and d.job = p_job and d.person_id = p_person_id) then
      raise exception 'this person has a history in this schedule, so they stay on it'
        using errcode = 'restrict_violation', constraint = 'staff_schedule_person_has_history';
    end if;
  end if;

  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, job, person_id, actor_id, decided_at)
  values (p_decision_id, s.schedule_id, case when p_on then 'person_added' else 'person_removed' end, s.version + 1, p_job,
          p_person_id, p_actor_id, p_decided_at);
  if p_on and m.person_id is null then
    insert into erp.staff_schedule_person (schedule_id, job, person_id, position, added_decision_id)
    values (s.schedule_id, p_job, p_person_id,
            (select coalesce(max(x.position), 0) + 1 from erp.staff_schedule_person x where x.schedule_id = s.schedule_id and x.job = p_job),
            p_decision_id);
  elsif p_on then
    update erp.staff_schedule_person set added_decision_id = p_decision_id, removed_decision_id = null
     where schedule_id = s.schedule_id and job = p_job and person_id = p_person_id;
  else
    update erp.staff_schedule_person set removed_decision_id = p_decision_id
     where schedule_id = s.schedule_id and job = p_job and person_id = p_person_id;
  end if;
  update erp.staff_schedule set version = s.version + 1, as_of_decision_id = p_decision_id, updated_at = now()
   where schedule_id = s.schedule_id;
  return s.version + 1;
end;
$$;

-- Its name, the branches that need support every night (in order) and whose days off stay off
-- the printed sheet, stated whole. Settings keep the version; nothing changed records nothing.
create or replace function erp.set_staff_schedule_settings(
  p_decision_id          uuid,
  p_schedule_id          uuid,
  p_settings             jsonb,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c         constant text := 'staff_schedule_shape';
  s         erp.staff_schedule;
  v_name    text;
  v_support text[] := '{}';
  v_hide    uuid[] := '{}';
  v_place   text;
  v_person  uuid;
  e         jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  s := erp.staff_schedule_for_change(p_schedule_id, p_expected_decision_id, false);
  perform erp.sched_stated(p_settings, array['name', 'support', 'hide_off'], c);
  v_name := erp.sched_text(p_settings, 'name', 120, c);
  if v_name is null or jsonb_typeof(p_settings -> 'support') <> 'array' or jsonb_array_length(p_settings -> 'support') > 100
     or jsonb_typeof(p_settings -> 'hide_off') <> 'array' or jsonb_array_length(p_settings -> 'hide_off') > 800 then
    raise exception 'a schedule''s settings are its name, a list of branches and a list of people'
      using errcode = 'check_violation', constraint = c;
  end if;
  if s.kind <> 'branch' and jsonb_array_length(p_settings -> 'support') > 0 then
    raise exception 'this schedule has no support services' using errcode = 'check_violation', constraint = c;
  end if;
  for e in select value from jsonb_array_elements(p_settings -> 'support') loop
    if jsonb_typeof(e) <> 'string' then
      raise exception 'support is a list of branches' using errcode = 'check_violation', constraint = c;
    end if;
    v_place := erp.sched_place(e #>> '{}', c);
    if v_place not like 'f:%' then
      raise exception 'only a branch needs support' using errcode = 'check_violation', constraint = c;
    end if;
    if not lower(v_place) = any (select lower(x) from unnest(v_support) x) then
      v_support := v_support || v_place;
    end if;
  end loop;
  for e in select value from jsonb_array_elements(p_settings -> 'hide_off') loop
    begin
      v_person := (e #>> '{}')::uuid;
    exception when others then
      raise exception 'hide_off is a list of people' using errcode = 'check_violation', constraint = c;
    end;
    if jsonb_typeof(e) <> 'string' or not exists (select 1 from erp.staff_schedule_person m
                                                    where m.schedule_id = s.schedule_id and m.person_id = v_person) then
      raise exception 'hide_off names people of this schedule' using errcode = 'check_violation', constraint = c;
    end if;
    if not v_person = any (v_hide) then
      v_hide := v_hide || v_person;
    end if;
  end loop;
  select coalesce(array_agg(x order by x), '{}') into v_hide from unnest(v_hide) x;
  if v_name = s.name and v_support = s.support_places
     and v_hide = (select coalesce(array_agg(x order by x), '{}') from unnest(s.hide_off) x) then
    return;
  end if;
  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, before, after, actor_id, decided_at)
  values (p_decision_id, s.schedule_id, 'settings_changed', s.version,
          jsonb_build_object('name', s.name, 'support', to_jsonb(s.support_places), 'hide_off', to_jsonb(s.hide_off)),
          jsonb_build_object('name', v_name, 'support', to_jsonb(v_support), 'hide_off', to_jsonb(v_hide)),
          p_actor_id, p_decided_at);
  update erp.staff_schedule set name = v_name, support_places = v_support, hide_off = v_hide, as_of_decision_id = p_decision_id,
         updated_at = now()
   where schedule_id = s.schedule_id;
end;
$$;

-- Put away, or brought back while no other in use covers its days.
create or replace function erp.set_staff_schedule_status(
  p_decision_id          uuid,
  p_schedule_id          uuid,
  p_put_away             boolean,
  p_reason               text,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s        erp.staff_schedule;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  s := erp.staff_schedule_for_change(p_schedule_id, p_expected_decision_id, true);
  if p_put_away is null or (v_reason is not null and length(v_reason) > 300) then
    raise exception 'say whether it is put away, with a reason of at most 300 characters'
      using errcode = 'check_violation', constraint = 'staff_schedule_shape';
  end if;
  if (s.status = 'put_away') = p_put_away then
    return;
  end if;
  if not p_put_away and not s.draft then
    perform erp.staff_schedule_assert_no_overlap(s.kind, s.start_on, s.end_on, s.schedule_id);
  end if;
  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, reason, actor_id, decided_at)
  values (p_decision_id, s.schedule_id, case when p_put_away then 'put_away' else 'brought_back' end, s.version, v_reason,
          p_actor_id, p_decided_at);
  update erp.staff_schedule set status = case when p_put_away then 'put_away' else 'active' end, as_of_decision_id = p_decision_id,
         updated_at = now()
   where schedule_id = s.schedule_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

create or replace function erp.staff_schedules(p_actor_id uuid, p_person_id uuid)
returns table (
  schedule_id uuid, name text, kind text, start_on date, end_on date, version integer, status text, draft boolean,
  source_file text, created_by_en text, created_by_ar text, created_at timestamptz, people integer, shifts integer,
  as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'read', null);
  return query
  select s.schedule_id, s.name, s.kind, s.start_on, s.end_on, s.version, s.status, s.draft, s.source_file,
         p.full_name_en, p.full_name_ar, s.created_at,
         (select count(distinct m.person_id)::integer from erp.staff_schedule_person m
           where m.schedule_id = s.schedule_id and m.removed_decision_id is null),
         (select coalesce(sum(jsonb_array_length(d.shifts)), 0)::integer from erp.staff_schedule_day d where d.schedule_id = s.schedule_id),
         s.as_of_decision_id
    from erp.staff_schedule s
    join erp.person p on p.person_id = s.created_by
   where p_person_id is null
      or exists (select 1 from erp.staff_schedule_person m
                  where m.schedule_id = s.schedule_id and m.person_id = p_person_id and m.removed_decision_id is null)
   order by s.status, s.start_on desc, s.created_at desc
   limit 500;
end;
$$;

-- One schedule whole: its header, places, support order, people and every day.
create or replace function erp.staff_schedule(p_actor_id uuid, p_schedule_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s erp.staff_schedule;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'read', null);
  select x.* into s from erp.staff_schedule x where x.schedule_id = p_schedule_id;
  if s.schedule_id is null then
    raise exception 'no staff schedule %', p_schedule_id using errcode = 'no_data_found', constraint = 'staff_schedule_exists';
  end if;
  return jsonb_build_object(
    'schedule_id', s.schedule_id, 'name', s.name, 'kind', s.kind, 'start_on', s.start_on, 'end_on', s.end_on,
    'version', s.version, 'status', s.status, 'draft', s.draft, 'source_file', s.source_file, 'source_updated', s.source_updated,
    'support', to_jsonb(s.support_places), 'hide_off', to_jsonb(s.hide_off), 'created_at', s.created_at,
    'as_of_decision_id', s.as_of_decision_id,
    'places', coalesce((
      select jsonb_agg(jsonb_build_object('place_ref', pl.place_ref, 'two_shifts', pl.two_shifts,
                                          'label_en', coalesce(f.name_en, substr(pl.place_ref, 3)),
                                          'label_ar', coalesce(f.name_ar, substr(pl.place_ref, 3)),
                                          'is_facility', f.facility_id is not null) order by pl.position)
        from erp.staff_schedule_place pl
        left join erp.facility f on 'f:' || f.facility_id::text = pl.place_ref
       where pl.schedule_id = s.schedule_id), '[]'),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('job', m.job, 'person_id', m.person_id, 'employee_number', p.employee_number,
                                          'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar, 'status', p.status,
                                          'last_day', sp.last_day, 'hours', m.hours::text, 'label', m.label,
                                          'roles', to_jsonb(coalesce(sf.roles, '{}'::text[])))
                       order by m.job, m.position)
        from erp.staff_schedule_person m
        join erp.person p on p.person_id = m.person_id
        left join erp.staff_profile sp on sp.person_id = m.person_id
        left join erp.staff_facts sf on sf.person_id = m.person_id
       where m.schedule_id = s.schedule_id and m.removed_decision_id is null), '[]'),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('job', d.job, 'person_id', d.person_id, 'day', d.day, 'shifts', d.shifts)
                       order by d.day, d.job, d.person_id)
        from erp.staff_schedule_day d
       where d.schedule_id = s.schedule_id and jsonb_array_length(d.shifts) > 0), '[]'));
end;
$$;

-- Every change, newest first: this system's decisions, then the plan file's own log as it came.
create or replace function erp.staff_schedule_changes(p_actor_id uuid, p_schedule_id uuid)
returns table (
  version integer, kind text, from_file boolean, when_text text, text text, job text, person_id uuid, employee_number text,
  day date, before jsonb, after jsonb, reason text, actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'read', null);
  if not exists (select 1 from erp.staff_schedule s where s.schedule_id = p_schedule_id) then
    raise exception 'no staff schedule %', p_schedule_id using errcode = 'no_data_found', constraint = 'staff_schedule_exists';
  end if;
  return query
  select x.version, x.kind, x.from_file, x.when_text, x.text, x.job, x.person_id, x.employee_number, x.day, x.before, x.after,
         x.reason, x.actor_en, x.actor_ar, x.decided_at
    from (
      select d.version, d.kind, false as from_file, null::text as when_text, null::text as text, d.job, d.person_id,
             p.employee_number, d.day, d.before, d.after, d.reason, a.full_name_en as actor_en, a.full_name_ar as actor_ar,
             d.decided_at, d.seq as ord, 1 as src
        from erp.staff_schedule_decision d
        join erp.person a on a.person_id = d.actor_id
        left join erp.person p on p.person_id = d.person_id
       where d.schedule_id = p_schedule_id
      union all
      select l.version, 'from_file', true, l.when_text, l.text, null, null, null, null, null, null, null, null, null, null,
             l.position, 0
        from erp.staff_schedule_file_log l
       where l.schedule_id = p_schedule_id
    ) x
   order by x.src desc, x.ord desc
   limit 4000;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.staff_schedule_decision enable row level security;
alter table erp.staff_schedule_decision force row level security;
alter table erp.staff_schedule enable row level security;
alter table erp.staff_schedule force row level security;
alter table erp.staff_schedule_place enable row level security;
alter table erp.staff_schedule_place force row level security;
alter table erp.staff_schedule_person enable row level security;
alter table erp.staff_schedule_person force row level security;
alter table erp.staff_schedule_day enable row level security;
alter table erp.staff_schedule_day force row level security;
alter table erp.staff_schedule_file_log enable row level security;
alter table erp.staff_schedule_file_log force row level security;
create policy erp_read_all on erp.staff_schedule_decision for select to erp_read using (true);
create policy erp_read_all on erp.staff_schedule for select to erp_read using (true);
create policy erp_read_all on erp.staff_schedule_place for select to erp_read using (true);
create policy erp_read_all on erp.staff_schedule_person for select to erp_read using (true);
create policy erp_read_all on erp.staff_schedule_day for select to erp_read using (true);
create policy erp_read_all on erp.staff_schedule_file_log for select to erp_read using (true);

revoke all on erp.staff_schedule_decision, erp.staff_schedule, erp.staff_schedule_place, erp.staff_schedule_person,
              erp.staff_schedule_day, erp.staff_schedule_file_log from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.load_staff_schedule(uuid, uuid, jsonb, uuid, timestamptz),
  erp.set_staff_schedule_day(uuid, uuid, text, uuid, date, jsonb, text, uuid, uuid, timestamptz),
  erp.set_staff_schedule_person(uuid, uuid, text, uuid, boolean, uuid, uuid, timestamptz),
  erp.set_staff_schedule_settings(uuid, uuid, jsonb, uuid, uuid, timestamptz),
  erp.set_staff_schedule_status(uuid, uuid, boolean, text, uuid, uuid, timestamptz),
  erp.staff_schedules(uuid, uuid),
  erp.staff_schedule(uuid, uuid),
  erp.staff_schedule_changes(uuid, uuid)
to erp_app;

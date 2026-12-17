-- 0325 · Staff, step 4 — the schedule builder's draft, and "Start using it"
--
-- Requirements: HR-002 · HR-015 · CAP-P02 · PRG-014
-- ADR-0326 (proposed) · ADR-0325 · the Spicy Meal merge plan, Phase G (Wave 9, item 4) ·
-- invariants I-6, I-7, I-8
--
-- The Spicy Meal ERP's schedule builder, by his rules (owner Q4):
--
--   A DRAFT for the next period is made from the last schedule, the recorded scheduling facts and
--   the rules. The console works it out (apps/console/src/schedule-builder.ts) and states it here
--   whole, in 0324's plan, with the builder's report of what it decided and what it left open.
--   Nothing is guessed: what the builder cannot decide is left open and listed in the report.
--
--   A DRAFT IS NOT IN USE. It never blocks a schedule in use, it is changed day by day as any
--   schedule is, and it is taken into use only when the administrator presses "Start using it",
--   which raises its version and refuses while another schedule of its kind in use covers its days.
--
-- On hr.scheduling (0322), the administrator's. No pay is stored.

alter table erp.staff_schedule_decision drop constraint staff_schedule_decision_kind_check;
alter table erp.staff_schedule_decision add constraint staff_schedule_decision_kind_check
  check (kind in ('loaded', 'built', 'started', 'day_changed', 'person_added', 'person_removed',
                  'settings_changed', 'put_away', 'brought_back'));

-- 0324's load, shared with the builder's draft: a draft is checked for no overlap only when it is
-- started, and its loaded decision is 'built', holding the builder's report. Granted to nobody:
-- both routes ask permission and answer a retry before they call it.
create or replace function erp.staff_schedule_put_plan(
  p_decision_id uuid,
  p_schedule_id uuid,
  p_plan        jsonb,
  p_actor_id    uuid,
  p_decided_at  timestamptz,
  p_draft       boolean,
  p_build       jsonb
)
returns integer
language plpgsql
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
  if not p_draft then
    perform erp.staff_schedule_assert_no_overlap(v_kind, v_start, v_end, null);
  end if;

  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, after, actor_id, decided_at)
  values (p_decision_id, p_schedule_id, case when p_draft then 'built' else 'loaded' end, v_version, p_build, p_actor_id, p_decided_at);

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
  values (p_schedule_id, v_name, v_kind, v_start, v_end, v_version, 'active', p_draft, v_file, v_updated, v_support,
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

-- A plan file, stated whole (0324), now through the shared step.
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
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  return erp.staff_schedule_put_plan(p_decision_id, p_schedule_id, p_plan, p_actor_id, p_decided_at, false, null);
end;
$$;

-- The builder's draft: its plan in 0324's shape, and its report, an object of at most 512 KiB.
-- Returns its version, 1.
create or replace function erp.build_staff_schedule(
  p_decision_id uuid,
  p_schedule_id uuid,
  p_plan        jsonb,
  p_build       jsonb,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  if p_build is null or jsonb_typeof(p_build) <> 'object' or length(p_build::text) > 524288 then
    raise exception 'the builder''s report is an object of at most 512 KiB'
      using errcode = 'check_violation', constraint = 'staff_schedule_shape';
  end if;
  if p_plan is not null and jsonb_typeof(p_plan) = 'object' and (p_plan ->> 'version') is distinct from '1' then
    raise exception 'a draft starts at version 1' using errcode = 'check_violation', constraint = 'staff_schedule_shape';
  end if;
  return erp.staff_schedule_put_plan(p_decision_id, p_schedule_id, p_plan, p_actor_id, p_decided_at, true, p_build);
end;
$$;

-- "Start using it": a draft, against the decision read, while no other of its kind in use covers its
-- days. Raises the version. Returns the version after.
create or replace function erp.start_staff_schedule(
  p_decision_id          uuid,
  p_schedule_id          uuid,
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
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform erp.staff_schedule_retry(p_decision_id);
  s := erp.staff_schedule_for_change(p_schedule_id, p_expected_decision_id, false);
  if not s.draft then
    raise exception 'this schedule is already in use' using errcode = 'restrict_violation', constraint = 'staff_schedule_in_use';
  end if;
  perform erp.staff_schedule_assert_no_overlap(s.kind, s.start_on, s.end_on, s.schedule_id);
  insert into erp.staff_schedule_decision (decision_id, schedule_id, kind, version, actor_id, decided_at)
  values (p_decision_id, s.schedule_id, 'started', s.version + 1, p_actor_id, p_decided_at);
  update erp.staff_schedule set draft = false, version = s.version + 1, as_of_decision_id = p_decision_id, updated_at = now()
   where schedule_id = s.schedule_id;
  return s.version + 1;
end;
$$;

-- One schedule whole (0324), with the builder's report where it is a draft the builder made.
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
    'build', (select d.after from erp.staff_schedule_decision d
               where d.schedule_id = s.schedule_id and d.kind = 'built' order by d.seq limit 1),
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

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.build_staff_schedule(uuid, uuid, jsonb, jsonb, uuid, timestamptz),
  erp.start_staff_schedule(uuid, uuid, uuid, uuid, timestamptz)
to erp_app;

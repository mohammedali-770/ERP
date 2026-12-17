-- 0321 · Staff, step 1 — the staff list: job, department and workplace beside each person
--
-- Requirements: HR-002 · HR-015 · CAP-P02 · PRG-014
-- ADR-0322 (proposed) · ADR-0121 · the Spicy Meal merge plan, Phase G (Wave 9, item 1) · invariants I-6, I-7, I-8
--
-- The Spicy Meal ERP's staff list, by his rules (owner Q4), on our people (0011):
--
--   WHO is on it is erp.person: every employee, added on the People page or by the nightly
--   Lazywait staff sync (0160), switched off there when they leave. Nobody is added here, so one
--   list of people stays one list.
--
--   WHAT the staff list adds is his: a job, a department, a workplace that is not one of our
--   facilities (head office, the call centre), a note, and a leaver's last day. No pay is stored
--   (HR-015). Each person's details are set whole against the decision read, `null` for none,
--   and every change is kept with who made it and when.
--
--   AN IMPORT from the company's file sets the details of the employees it names, by employee
--   number, all or nothing: every failing line is named at once and nothing is saved. A field
--   left empty keeps what is there, so an import never removes anything; a number nobody has is
--   refused by its line, since people are added on the People page or by Lazywait.
--
--   WHO SEES IT: his staff screens are the administrator's alone. hr.staff is a capability of its
--   own, hidden as every capability (CAP-P02), granted to the administrator.
--
-- Nothing is deleted. The log is written once; the details are its projection.

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('hr.staff', 'Staff list', 'قائمة الموظفين', array['HR-002', 'HR-015', 'PRG-014'], false,
   timestamptz '2026-12-17 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'hr.staff', 'read'),
  ('administrator', 'hr.staff', 'write');

-- ---------------------------------------------------------------------------
-- The details
-- ---------------------------------------------------------------------------

create table erp.staff_import_log (
  import_id   uuid        primary key,
  seq         bigint      generated always as identity constraint staff_import_log_seq_key unique,
  file_name   text        not null constraint staff_import_file_name_is_canonical
                            check (file_name = btrim(file_name) and length(file_name) between 1 and 255),
  rows_read   integer     not null check (rows_read between 1 and 2000),
  changed     integer     not null check (changed >= 0),
  unchanged   integer     not null check (unchanged >= 0),
  actor_id    uuid        not null constraint staff_import_actor_is_a_person references erp.person (person_id),
  decided_at  timestamptz not null,
  recorded_at timestamptz not null default now(),
  constraint staff_import_adds_up check (changed + unchanged = rows_read)
);

comment on table erp.staff_import_log is
  'Every staff file imported (ADR-0322): its name, how many rows changed someone''s details, who, when. Written once.';

create table erp.staff_profile_decision (
  decision_id uuid        primary key,
  seq         bigint      generated always as identity constraint staff_profile_decision_seq_key unique,
  kind        text        not null constraint staff_profile_decision_kind_is_known
                            check (kind in ('profile_set', 'profile_imported')),
  person_id   uuid        not null constraint staff_profile_person_exists references erp.person (person_id),
  -- THE DETAILS AS THEY STAND after this decision, on every row.
  job_title   text        constraint staff_job_title_is_canonical
                            check (job_title is null or (job_title = btrim(job_title) and length(job_title) between 1 and 80)),
  department  text        constraint staff_department_is_canonical
                            check (department is null or (department = btrim(department) and length(department) between 1 and 80)),
  workplace   text        constraint staff_workplace_is_canonical
                            check (workplace is null or (workplace = btrim(workplace) and length(workplace) between 1 and 80)),
  note        text        constraint staff_note_is_canonical
                            check (note is null or (note = btrim(note) and length(note) between 1 and 500)),
  last_day    date,
  import_id   uuid        constraint staff_profile_import_exists references erp.staff_import_log (import_id),
  actor_id    uuid        not null constraint staff_profile_actor_is_a_person references erp.person (person_id),
  decided_at  timestamptz not null,
  recorded_at timestamptz not null default now(),
  constraint staff_profile_decision_shape check ((kind = 'profile_imported') = (import_id is not null))
);

comment on table erp.staff_profile_decision is
  'Every change to a person''s staff details (ADR-0322): job, department, workplace, note, last day; set by hand or by an import. Written once. No pay.';

create index ix_staff_profile_decision_person on erp.staff_profile_decision (person_id, seq);

create table erp.staff_profile (
  person_id         uuid        primary key references erp.person (person_id),
  job_title         text,
  department        text,
  workplace         text,
  note              text,
  last_day          date,
  as_of_decision_id uuid        not null constraint staff_profile_as_of_decision references erp.staff_profile_decision (decision_id),
  updated_at        timestamptz not null default now()
);

comment on table erp.staff_profile is
  'Each person''s staff details as their latest decision left them (ADR-0322).';

create trigger staff_profile_decision_append_only
  before update or delete or truncate on erp.staff_profile_decision
  for each statement execute function erp.gl_account_log_is_append_only();

create trigger staff_import_log_append_only
  before update or delete or truncate on erp.staff_import_log
  for each statement execute function erp.gl_account_log_is_append_only();

create or replace function erp.staff_profile_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' or new.person_id <> old.person_id then
    raise exception 'a person''s staff details are changed by a decision, never deleted or moved'
      using errcode = 'restrict_violation', constraint = 'staff_profile_is_kept';
  end if;
  return new;
end;
$$;

create trigger staff_profile_guard
  before update or delete on erp.staff_profile
  for each row execute function erp.staff_profile_guard();

create or replace function erp.staff_profile_is_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a person''s staff details are never deleted'
    using errcode = 'restrict_violation', constraint = 'staff_profile_is_kept';
end;
$$;

create trigger staff_profile_guard_truncate
  before truncate on erp.staff_profile
  for each statement execute function erp.staff_profile_is_never_truncated();

-- The one writer: a person's details stated whole, against the decision read. Called by the
-- route below and by the import, after each has asked its permission.
create or replace function erp.write_staff_profile(
  p_decision_id          uuid,
  p_kind                 text,
  p_person_id            uuid,
  p_job_title            text,
  p_department           text,
  p_workplace            text,
  p_note                 text,
  p_last_day             date,
  p_import_id            uuid,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_job  text := nullif(btrim(p_job_title), '');
  v_dep  text := nullif(btrim(p_department), '');
  v_wp   text := nullif(btrim(p_workplace), '');
  v_note text := nullif(btrim(p_note), '');
  v_as   uuid;
begin
  if not exists (select 1 from erp.person p where p.person_id = p_person_id and p.person_type = 'employee') then
    raise exception 'no employee %', p_person_id
      using errcode = 'no_data_found', constraint = 'staff_person_exists';
  end if;
  if length(v_job) > 80 then
    raise exception 'a job is at most 80 characters' using errcode = 'check_violation', constraint = 'staff_job_title_is_canonical';
  end if;
  if length(v_dep) > 80 then
    raise exception 'a department is at most 80 characters' using errcode = 'check_violation', constraint = 'staff_department_is_canonical';
  end if;
  if length(v_wp) > 80 then
    raise exception 'a workplace is at most 80 characters' using errcode = 'check_violation', constraint = 'staff_workplace_is_canonical';
  end if;
  if length(v_note) > 500 then
    raise exception 'a note is at most 500 characters' using errcode = 'check_violation', constraint = 'staff_note_is_canonical';
  end if;
  -- One person's details are changed one decision at a time.
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_profile:' || p_person_id::text, 0));
  select s.as_of_decision_id into v_as from erp.staff_profile s where s.person_id = p_person_id;
  if v_as is distinct from p_expected_decision_id then
    raise exception 'this person''s details have changed since they were read'
      using errcode = 'restrict_violation', constraint = 'staff_profile_stale';
  end if;
  insert into erp.staff_profile_decision (decision_id, kind, person_id, job_title, department, workplace, note, last_day,
                                          import_id, actor_id, decided_at)
  values (p_decision_id, p_kind, p_person_id, v_job, v_dep, v_wp, v_note, p_last_day, p_import_id, p_actor_id, p_decided_at);
  insert into erp.staff_profile (person_id, job_title, department, workplace, note, last_day, as_of_decision_id)
  values (p_person_id, v_job, v_dep, v_wp, v_note, p_last_day, p_decision_id)
  on conflict (person_id) do update
     set job_title = excluded.job_title, department = excluded.department, workplace = excluded.workplace,
         note = excluded.note, last_day = excluded.last_day, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- A person's details, set by hand.
create or replace function erp.set_staff_profile(
  p_decision_id          uuid,
  p_person_id            uuid,
  p_job_title            text,
  p_department           text,
  p_workplace            text,
  p_note                 text,
  p_last_day             date,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'hr.staff', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_profile_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.staff_profile_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'staff_profile_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.staff_list() to confirm.';
  end if;
  perform erp.write_staff_profile(p_decision_id, 'profile_set', p_person_id, p_job_title, p_department, p_workplace, p_note,
                                  p_last_day, null, p_expected_decision_id, p_actor_id, p_decided_at);
end;
$$;

-- A file's rows: [{"line": n, "employee_number": text, "job_title"|"department"|"workplace"|"note": text | null}].
-- A field null or empty keeps what is there.
create or replace function erp.import_staff_profiles(
  p_import_id  uuid,
  p_file_name  text,
  p_rows       jsonb,
  p_actor_id   uuid,
  p_decided_at timestamptz
)
returns table (changed integer, unchanged integer)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_file    text := btrim(p_file_name);
  v_errors  text[] := '{}';
  v_seen    text[] := '{}';
  v_changed integer := 0;
  v_same    integer := 0;
  r         jsonb;
  v_line    integer;
  v_no      text;
  v_person  uuid;
  s         erp.staff_profile;
  v_job     text;
  v_dep     text;
  v_wp      text;
  v_note    text;
  v_kept    boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.staff', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_import_log:' || p_import_id::text, 0));
  if exists (select 1 from erp.staff_import_log l where l.import_id = p_import_id) then
    raise exception 'import % is already recorded', p_import_id
      using errcode = 'unique_violation', constraint = 'staff_import_log_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.staff_imports() to confirm.';
  end if;
  if v_file is null or length(v_file) not between 1 and 255 then
    raise exception 'a file name is 1 to 255 characters'
      using errcode = 'check_violation', constraint = 'staff_import_file_name_is_canonical';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception 'a staff import holds 1 to 2000 rows'
      using errcode = 'check_violation', constraint = 'staff_import_shape';
  end if;

  -- Every row is judged before anything is written.
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'line') <> 'number' or (r ->> 'line') !~ '^\d{1,6}$'
       or jsonb_typeof(r -> 'employee_number') <> 'string'
       or coalesce(jsonb_typeof(r -> 'job_title'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'department'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'workplace'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'note'), 'null') not in ('string', 'null') then
      raise exception 'every row names its line and employee number, and each detail is text or null'
        using errcode = 'check_violation', constraint = 'staff_import_shape';
    end if;
    v_line := (r ->> 'line')::integer;
    v_no := btrim(r ->> 'employee_number');
    if v_no = any (v_seen) then
      v_errors := v_errors || format('line %s: employee %s is listed twice', v_line, v_no);
      continue;
    end if;
    v_seen := v_seen || v_no;
    if not exists (select 1 from erp.person p where p.employee_number = v_no and p.person_type = 'employee') then
      v_errors := v_errors || format('line %s: there is no employee %s', v_line, v_no);
      continue;
    end if;
    if length(btrim(coalesce(r ->> 'job_title', ''))) > 80 then
      v_errors := v_errors || format('line %s: a job is at most 80 characters', v_line);
    end if;
    if length(btrim(coalesce(r ->> 'department', ''))) > 80 then
      v_errors := v_errors || format('line %s: a department is at most 80 characters', v_line);
    end if;
    if length(btrim(coalesce(r ->> 'workplace', ''))) > 80 then
      v_errors := v_errors || format('line %s: a workplace is at most 80 characters', v_line);
    end if;
    if length(btrim(coalesce(r ->> 'note', ''))) > 500 then
      v_errors := v_errors || format('line %s: a note is at most 500 characters', v_line);
    end if;
  end loop;
  if cardinality(v_errors) > 0 then
    raise exception 'staff import refused: % line(s) failed and nothing was saved', cardinality(v_errors)
      using errcode = 'check_violation', constraint = 'staff_import_refused',
            detail = array_to_string(v_errors[1:50], E'\n');
  end if;

  -- What each row would change, counted before the log is written, so it is written once and true.
  for r in select value from jsonb_array_elements(p_rows) loop
    select p.person_id into v_person from erp.person p where p.employee_number = btrim(r ->> 'employee_number');
    perform pg_advisory_xact_lock(hashtextextended('erp.staff_profile:' || v_person::text, 0));
    s := null;
    select x.* into s from erp.staff_profile x where x.person_id = v_person;
    if coalesce(nullif(btrim(r ->> 'job_title'), ''), s.job_title) is not distinct from s.job_title
       and coalesce(nullif(btrim(r ->> 'department'), ''), s.department) is not distinct from s.department
       and coalesce(nullif(btrim(r ->> 'workplace'), ''), s.workplace) is not distinct from s.workplace
       and coalesce(nullif(btrim(r ->> 'note'), ''), s.note) is not distinct from s.note then
      v_same := v_same + 1;
    else
      v_changed := v_changed + 1;
    end if;
  end loop;

  insert into erp.staff_import_log (import_id, file_name, rows_read, changed, unchanged, actor_id, decided_at)
  values (p_import_id, v_file, jsonb_array_length(p_rows), v_changed, v_same, p_actor_id, p_decided_at);

  for r in select value from jsonb_array_elements(p_rows) loop
    v_line := (r ->> 'line')::integer;
    select p.person_id into v_person from erp.person p where p.employee_number = btrim(r ->> 'employee_number');
    s := null;
    select x.* into s from erp.staff_profile x where x.person_id = v_person;
    v_job := coalesce(nullif(btrim(r ->> 'job_title'), ''), s.job_title);
    v_dep := coalesce(nullif(btrim(r ->> 'department'), ''), s.department);
    v_wp := coalesce(nullif(btrim(r ->> 'workplace'), ''), s.workplace);
    v_note := coalesce(nullif(btrim(r ->> 'note'), ''), s.note);
    v_kept := v_job is not distinct from s.job_title and v_dep is not distinct from s.department
              and v_wp is not distinct from s.workplace and v_note is not distinct from s.note;
    continue when v_kept;
    perform erp.write_staff_profile(md5('staff_import:' || p_import_id::text || ':' || v_line::text)::uuid, 'profile_imported',
                                    v_person, v_job, v_dep, v_wp, v_note, s.last_day, p_import_id, s.as_of_decision_id,
                                    p_actor_id, p_decided_at);
  end loop;

  return query select v_changed, v_same;
end;
$$;

-- The staff list: every employee, with their details where any were set.
create or replace function erp.staff_list(p_actor_id uuid)
returns table (
  person_id uuid, employee_number text, full_name_en text, full_name_ar text, status text,
  facility_id uuid, facility_code text, facility_en text, facility_ar text,
  job_title text, department text, workplace text, note text, last_day date, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'hr.staff', 'read', null);
  return query
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar, p.status,
         p.primary_facility_id, f.code, f.name_en, f.name_ar,
         s.job_title, s.department, s.workplace, s.note, s.last_day, s.as_of_decision_id
    from erp.person p
    left join erp.facility f on f.facility_id = p.primary_facility_id
    left join erp.staff_profile s on s.person_id = p.person_id
   where p.person_type = 'employee'
   order by p.employee_number;
end;
$$;

-- One person's history: their details' decisions and their identity decisions, newest first.
create or replace function erp.staff_history(p_actor_id uuid, p_person_id uuid)
returns table (
  decision_id uuid, kind text, job_title text, department text, workplace text, note text, last_day date,
  status text, role_key text, reason text, file_name text, actor_id uuid, actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'hr.staff', 'read', null);
  if not exists (select 1 from erp.person p where p.person_id = p_person_id and p.person_type = 'employee') then
    raise exception 'no employee %', p_person_id
      using errcode = 'no_data_found', constraint = 'staff_person_exists';
  end if;
  -- At one moment, the staff details' own order (their seq) and then the identity decisions.
  return query
  select h.decision_id, h.kind, h.job_title, h.department, h.workplace, h.note, h.last_day, h.status, h.role_key, h.reason,
         h.file_name, h.actor_id, h.actor_en, h.actor_ar, h.decided_at
    from (
    select d.decision_id, d.kind, d.job_title, d.department, d.workplace, d.note, d.last_day,
           null::text, null::text, null::text, l.file_name, d.actor_id, a.full_name_en, a.full_name_ar, d.decided_at,
           d.seq as ord
      from erp.staff_profile_decision d
      join erp.person a on a.person_id = d.actor_id
      left join erp.staff_import_log l on l.import_id = d.import_id
     where d.person_id = p_person_id
    union all
    select i.decision_id, i.kind, null, null, null, null, null,
           i.status, i.role_key, i.reason, null, i.actor_id, a.full_name_en, a.full_name_ar, i.decided_at,
           0::bigint
      from erp.identity_decision i
      left join erp.person a on a.person_id = i.actor_id
     where i.subject_person_id = p_person_id
  ) h (decision_id, kind, job_title, department, workplace, note, last_day, status, role_key, reason, file_name, actor_id,
         actor_en, actor_ar, decided_at, ord)
  order by h.decided_at desc, h.ord desc
  limit 500;
end;
$$;

-- The imports made, newest first.
create or replace function erp.staff_imports(p_actor_id uuid)
returns table (import_id uuid, file_name text, rows_read integer, changed integer, actor_id uuid, actor_en text, actor_ar text,
               decided_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'hr.staff', 'read', null);
  return query
  select l.import_id, l.file_name, l.rows_read,
         l.changed,
         l.actor_id, a.full_name_en, a.full_name_ar, l.decided_at
    from erp.staff_import_log l
    join erp.person a on a.person_id = l.actor_id
   order by l.seq desc
   limit 200;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.staff_import_log enable row level security;
alter table erp.staff_import_log force row level security;
alter table erp.staff_profile_decision enable row level security;
alter table erp.staff_profile_decision force row level security;
alter table erp.staff_profile enable row level security;
alter table erp.staff_profile force row level security;
create policy erp_read_all on erp.staff_import_log for select to erp_read using (true);
create policy erp_read_all on erp.staff_profile_decision for select to erp_read using (true);
create policy erp_read_all on erp.staff_profile for select to erp_read using (true);

revoke all on erp.staff_import_log, erp.staff_profile_decision, erp.staff_profile from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_staff_profile(uuid, uuid, text, text, text, text, date, uuid, uuid, timestamptz),
  erp.import_staff_profiles(uuid, text, jsonb, uuid, timestamptz),
  erp.staff_list(uuid),
  erp.staff_history(uuid, uuid),
  erp.staff_imports(uuid)
to erp_app;

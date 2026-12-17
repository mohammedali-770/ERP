-- 0322 · Staff, step 2 — scheduling facts: each person's, each workplace's, the company's rules, and the facts check
--
-- Requirements: HR-002 · HR-015 · CAP-P02 · PRG-014
-- ADR-0323 (proposed) · ADR-0322 · the Spicy Meal merge plan, Phase G (Wave 9, item 2) · invariants I-6, I-7, I-8
--
-- The Spicy Meal ERP's "scheduling facts", "workplaces and rules" and "facts check", by his rules
-- (owner Q4): what a schedule needs to know, and nothing worked out or guessed.
--
--   A PERSON'S FACTS: on the schedule or not, the jobs they can do, the shifts allowed, their daily
--   hours, their day off, the days they cannot work, whether they cover others, the branches they
--   prefer (up to 5) and can cover (up to 60), a note, and whether the facts were confirmed.
--
--   A WORKPLACE'S FACTS: a branch (one of our facilities) or another workplace named on the staff
--   list (the call centre): one or two shifts, the shift times, opening hours by day, the people
--   needed per job and shift, how busy each day is, and its priority for support staff.
--
--   THE COMPANY'S RULES: days off a week, days nobody is off, the rest between shifts, most days in
--   a row, the day shift before a day off, sharing the day shift, two shifts in a day, kitchen
--   workers as cashiers, the standard shift times, and three texts.
--
--   Each is set whole, every field stated (null for not recorded), against the decision read, and
--   every change is kept. THE FACTS CHECK only points at what does not fit; it changes nothing.
--
-- His staff screens are the administrator's alone: hr.scheduling, hidden as every capability.
-- No pay is stored. Nothing is deleted.

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('hr.scheduling', 'Staff scheduling', 'جدولة الموظفين', array['HR-002', 'HR-015', 'PRG-014'], false,
   timestamptz '2026-12-17 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'hr.scheduling', 'read'),
  ('administrator', 'hr.scheduling', 'write');

-- ---------------------------------------------------------------------------
-- Reading a stated body. Each raises check_violation under the caller's shape constraint,
-- naming the field, so the person is told which one.
-- ---------------------------------------------------------------------------

create or replace function erp.sched_stated(p jsonb, p_keys text[], p_constraint text)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'the facts are an object' using errcode = 'check_violation', constraint = p_constraint;
  end if;
  foreach k in array p_keys loop
    if not p ? k then
      raise exception '% is not stated', k using errcode = 'check_violation', constraint = p_constraint;
    end if;
  end loop;
end;
$$;

create or replace function erp.sched_pick(p jsonb, p_key text, p_allowed text[], p_constraint text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'string' or not (p ->> p_key) = any (p_allowed) then
    raise exception '% is one of %', p_key, array_to_string(p_allowed, ', ')
      using errcode = 'check_violation', constraint = p_constraint;
  end if;
  return p ->> p_key;
end;
$$;

-- A set of known words: null or [] for none, in the known list's order, each once.
create or replace function erp.sched_set(p jsonb, p_key text, p_allowed text[], p_constraint text)
returns text[]
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text[];
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return '{}';
  end if;
  if jsonb_typeof(p -> p_key) <> 'array'
     or exists (select 1 from jsonb_array_elements(p -> p_key) e where jsonb_typeof(e) <> 'string' or not (e #>> '{}') = any (p_allowed)) then
    raise exception '% is a list of %', p_key, array_to_string(p_allowed, ', ')
      using errcode = 'check_violation', constraint = p_constraint;
  end if;
  select coalesce(array_agg(a order by i), '{}') into v
    from unnest(p_allowed) with ordinality u (a, i)
   where exists (select 1 from jsonb_array_elements_text(p -> p_key) e where e = a);
  return v;
end;
$$;

create or replace function erp.sched_int(p jsonb, p_key text, p_min integer, p_max integer, p_constraint text)
returns integer
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'number' or (p ->> p_key) !~ '^\d+$' or (p ->> p_key)::numeric not between p_min and p_max then
    raise exception '% is a whole number from % to %', p_key, p_min, p_max
      using errcode = 'check_violation', constraint = p_constraint;
  end if;
  return (p ->> p_key)::integer;
end;
$$;

create or replace function erp.sched_time(p jsonb, p_key text, p_constraint text)
returns time
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'string' or (p ->> p_key) !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    raise exception '% is a time written HH:MM', p_key using errcode = 'check_violation', constraint = p_constraint;
  end if;
  return (p ->> p_key)::time;
end;
$$;

create or replace function erp.sched_text(p jsonb, p_key text, p_max integer, p_constraint text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text;
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'string' then
    raise exception '% is text', p_key using errcode = 'check_violation', constraint = p_constraint;
  end if;
  v := nullif(btrim(p ->> p_key), '');
  if length(v) > p_max then
    raise exception '% is at most % characters', p_key, p_max using errcode = 'check_violation', constraint = p_constraint;
  end if;
  return v;
end;
$$;

-- A place: 'f:<facility id>' for one of our facilities, 'w:<name>' for another workplace.
create or replace function erp.sched_place(p_ref text, p_constraint text)
returns text
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_name text;
begin
  if p_ref ~ '^f:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    if not exists (select 1 from erp.facility f where f.facility_id = substr(p_ref, 3)::uuid) then
      raise exception 'there is no facility %', substr(p_ref, 3)
        using errcode = 'check_violation', constraint = 'scheduling_place_unknown';
    end if;
    return p_ref;
  end if;
  if p_ref like 'w:%' then
    v_name := btrim(substr(p_ref, 3));
    if length(v_name) between 1 and 80 then
      return 'w:' || v_name;
    end if;
  end if;
  raise exception 'a place is a facility or a workplace of 1 to 80 characters'
    using errcode = 'check_violation', constraint = p_constraint;
end;
$$;

create or replace function erp.sched_places(p jsonb, p_key text, p_max integer, p_constraint text)
returns text[]
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_out text[] := '{}';
  v     text;
  e     jsonb;
begin
  if jsonb_typeof(p -> p_key) = 'null' then
    return '{}';
  end if;
  if jsonb_typeof(p -> p_key) <> 'array' or jsonb_array_length(p -> p_key) > p_max then
    raise exception '% is a list of at most % places', p_key, p_max using errcode = 'check_violation', constraint = p_constraint;
  end if;
  for e in select value from jsonb_array_elements(p -> p_key) loop
    if jsonb_typeof(e) <> 'string' then
      raise exception '% is a list of places', p_key using errcode = 'check_violation', constraint = p_constraint;
    end if;
    v := erp.sched_place(e #>> '{}', p_constraint);
    if not lower(v) = any (select lower(x) from unnest(v_out) x) then
      v_out := v_out || v;
    end if;
  end loop;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- A person's facts
-- ---------------------------------------------------------------------------

create table erp.staff_facts_decision (
  decision_id  uuid         primary key,
  seq          bigint       generated always as identity constraint staff_facts_decision_seq_key unique,
  person_id    uuid         not null constraint staff_facts_person_exists references erp.person (person_id),
  scheduling   text         check (scheduling in ('scheduled', 'office', 'leave')),
  status_note  text         check (status_note is null or length(status_note) between 1 and 300),
  roles        text[]       not null check (roles <@ array['cashier', 'support', 'kitchen', 'driver', 'agent', 'supervisor', 'office']),
  shifts       text[]       not null check (shifts <@ array['day', 'evening', 'full']),
  daily_hours  numeric(3,1) check (daily_hours between 1 and 24 and daily_hours * 2 = trunc(daily_hours * 2)),
  day_off      text         check (day_off in ('rotating', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat')),
  cannot_days  text[]       not null check (cannot_days <@ array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']),
  relief       text         check (relief in ('no', 'yes', 'only')),
  preferred    text[]       not null check (cardinality(preferred) <= 5),
  covers       text[]       not null check (cardinality(covers) <= 60),
  note         text         check (note is null or length(note) between 1 and 1000),
  checked      boolean      not null,
  actor_id     uuid         not null constraint staff_facts_actor_is_a_person references erp.person (person_id),
  decided_at   timestamptz  not null,
  recorded_at  timestamptz  not null default now()
);

comment on table erp.staff_facts_decision is
  'Every change to a person''s scheduling facts (ADR-0323), stated whole. Written once. No pay.';

create index ix_staff_facts_decision_person on erp.staff_facts_decision (person_id, seq);

create table erp.staff_facts (
  person_id         uuid         primary key references erp.person (person_id),
  scheduling        text,
  status_note       text,
  roles             text[]       not null,
  shifts            text[]       not null,
  daily_hours       numeric(3,1),
  day_off           text,
  cannot_days       text[]       not null,
  relief            text,
  preferred         text[]       not null,
  covers            text[]       not null,
  note              text,
  checked           boolean      not null,
  checked_at        timestamptz,
  checked_by        uuid         references erp.person (person_id),
  as_of_decision_id uuid         not null constraint staff_facts_as_of_decision references erp.staff_facts_decision (decision_id),
  updated_at        timestamptz  not null default now()
);

comment on table erp.staff_facts is
  'Each person''s scheduling facts as their latest decision left them (ADR-0323).';

-- ---------------------------------------------------------------------------
-- A workplace's facts
-- ---------------------------------------------------------------------------

create table erp.workplace_facts_decision (
  decision_id   uuid        primary key,
  seq           bigint      generated always as identity constraint workplace_facts_decision_seq_key unique,
  place_ref     text        not null check (place_ref ~ '^(f:[0-9a-f-]{36}|w:\S.{0,79})$'),
  shift_pattern text        check (shift_pattern in ('two', 'evening')),
  day_start     time,
  day_end       time,
  eve_start     time,
  eve_end       time,
  hours         jsonb       not null check (jsonb_typeof(hours) = 'object'),
  needs         jsonb       not null check (jsonb_typeof(needs) = 'object'),
  busy          jsonb       not null check (jsonb_typeof(busy) = 'object'),
  support_rank  integer     check (support_rank between 1 and 99),
  note          text        check (note is null or length(note) between 1 and 1000),
  actor_id      uuid        not null constraint workplace_facts_actor_is_a_person references erp.person (person_id),
  decided_at    timestamptz not null,
  recorded_at   timestamptz not null default now(),
  constraint workplace_facts_shift_times check ((day_start is null) = (day_end is null) and (eve_start is null) = (eve_end is null))
);

comment on table erp.workplace_facts_decision is
  'Every change to a workplace''s scheduling facts (ADR-0323): a facility (f:) or another workplace (w:). Written once.';

create index ix_workplace_facts_decision_place on erp.workplace_facts_decision (lower(place_ref), seq);

create table erp.workplace_facts (
  place_key         text        primary key,
  place_ref         text        not null,
  shift_pattern     text,
  day_start         time,
  day_end           time,
  eve_start         time,
  eve_end           time,
  hours             jsonb       not null,
  needs             jsonb       not null,
  busy              jsonb       not null,
  support_rank      integer,
  note              text,
  as_of_decision_id uuid        not null constraint workplace_facts_as_of_decision references erp.workplace_facts_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint workplace_facts_key_is_its_ref check (place_key = lower(place_ref))
);

comment on table erp.workplace_facts is
  'Each workplace''s scheduling facts as its latest decision left them (ADR-0323).';

-- ---------------------------------------------------------------------------
-- The company's rules
-- ---------------------------------------------------------------------------

create table erp.scheduling_rules_decision (
  decision_id        uuid        primary key,
  seq                bigint      generated always as identity constraint scheduling_rules_decision_seq_key unique,
  off_per_week       integer     check (off_per_week between 0 and 7),
  no_off_days        text[]      not null check (no_off_days <@ array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']),
  min_rest_hours     integer     check (min_rest_hours between 0 and 24),
  max_days_in_row    integer     check (max_days_in_row between 1 and 31),
  day_before_off     text        check (day_before_off in ('no', 'yes')),
  fair_day           text        check (fair_day in ('no', 'yes')),
  double_shift       text        check (double_shift in ('no', 'same', 'yes')),
  kitchen_as_cashier text        check (kitchen_as_cashier in ('no', 'need_support', 'yes')),
  day_start          time,
  day_end            time,
  eve_start          time,
  eve_end            time,
  full_start         time,
  full_end           time,
  cover_order        text        check (cover_order is null or length(cover_order) between 1 and 3000),
  ramadan            text        check (ramadan is null or length(ramadan) between 1 and 3000),
  other              text        check (other is null or length(other) between 1 and 3000),
  actor_id           uuid        not null constraint scheduling_rules_actor_is_a_person references erp.person (person_id),
  decided_at         timestamptz not null,
  recorded_at        timestamptz not null default now()
);

comment on table erp.scheduling_rules_decision is
  'Every change to the company''s scheduling rules (ADR-0323), stated whole. Written once.';

create table erp.scheduling_rules (
  singleton          boolean     primary key default true check (singleton),
  off_per_week       integer,
  no_off_days        text[]      not null,
  min_rest_hours     integer,
  max_days_in_row    integer,
  day_before_off     text,
  fair_day           text,
  double_shift       text,
  kitchen_as_cashier text,
  day_start          time,
  day_end            time,
  eve_start          time,
  eve_end            time,
  full_start         time,
  full_end           time,
  cover_order        text,
  ramadan            text,
  other              text,
  as_of_decision_id  uuid        not null constraint scheduling_rules_as_of_decision references erp.scheduling_rules_decision (decision_id),
  updated_at         timestamptz not null default now()
);

comment on table erp.scheduling_rules is
  'The company''s scheduling rules as their latest decision left them (ADR-0323). One row.';

create trigger staff_facts_decision_append_only
  before update or delete or truncate on erp.staff_facts_decision
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger workplace_facts_decision_append_only
  before update or delete or truncate on erp.workplace_facts_decision
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger scheduling_rules_decision_append_only
  before update or delete or truncate on erp.scheduling_rules_decision
  for each statement execute function erp.gl_account_log_is_append_only();

create or replace function erp.scheduling_facts_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_moved boolean := false;
begin
  -- Each table's key is read only on its own table: a record has no field of another's.
  if tg_op = 'UPDATE' and tg_table_name = 'staff_facts' then
    v_moved := new.person_id <> old.person_id;
  elsif tg_op = 'UPDATE' and tg_table_name = 'workplace_facts' then
    v_moved := new.place_key <> old.place_key;
  end if;
  if tg_op <> 'UPDATE' or v_moved then
    raise exception 'scheduling facts are changed by a decision, never deleted or moved'
      using errcode = 'restrict_violation', constraint = 'scheduling_facts_are_kept';
  end if;
  return new;
end;
$$;

create or replace function erp.scheduling_facts_are_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'scheduling facts are never deleted'
    using errcode = 'restrict_violation', constraint = 'scheduling_facts_are_kept';
end;
$$;

create trigger staff_facts_guard before update or delete on erp.staff_facts
  for each row execute function erp.scheduling_facts_guard();
create trigger staff_facts_guard_truncate before truncate on erp.staff_facts
  for each statement execute function erp.scheduling_facts_are_never_truncated();
create trigger workplace_facts_guard before update or delete on erp.workplace_facts
  for each row execute function erp.scheduling_facts_guard();
create trigger workplace_facts_guard_truncate before truncate on erp.workplace_facts
  for each statement execute function erp.scheduling_facts_are_never_truncated();
create trigger scheduling_rules_guard before delete on erp.scheduling_rules
  for each row execute function erp.scheduling_facts_guard();
create trigger scheduling_rules_guard_truncate before truncate on erp.scheduling_rules
  for each statement execute function erp.scheduling_facts_are_never_truncated();

-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

-- A person's facts, stated whole:
-- {scheduling, status_note, roles, shifts, daily_hours, day_off, cannot_days, relief, preferred, covers, note, checked}.
create or replace function erp.set_staff_facts(
  p_decision_id          uuid,
  p_person_id            uuid,
  p_facts                jsonb,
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
  c        constant text := 'staff_facts_shape';
  v_days   constant text[] := array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  v_sched  text;
  v_snote  text;
  v_roles  text[];
  v_shifts text[];
  v_hours  numeric;
  v_off    text;
  v_cannot text[];
  v_relief text;
  v_pref   text[];
  v_cover  text[];
  v_note   text;
  v_check  boolean;
  f        erp.staff_facts;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.staff_facts_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.staff_facts_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'staff_facts_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.scheduling_people() to confirm.';
  end if;
  if not exists (select 1 from erp.person p where p.person_id = p_person_id and p.person_type = 'employee') then
    raise exception 'no employee %', p_person_id using errcode = 'no_data_found', constraint = 'staff_person_exists';
  end if;
  perform erp.sched_stated(p_facts, array['scheduling', 'status_note', 'roles', 'shifts', 'daily_hours', 'day_off', 'cannot_days',
                                          'relief', 'preferred', 'covers', 'note', 'checked'], c);
  v_sched := erp.sched_pick(p_facts, 'scheduling', array['scheduled', 'office', 'leave'], c);
  v_snote := erp.sched_text(p_facts, 'status_note', 300, c);
  v_roles := erp.sched_set(p_facts, 'roles', array['cashier', 'support', 'kitchen', 'driver', 'agent', 'supervisor', 'office'], c);
  v_shifts := erp.sched_set(p_facts, 'shifts', array['day', 'evening', 'full'], c);
  if jsonb_typeof(p_facts -> 'daily_hours') <> 'null' then
    if jsonb_typeof(p_facts -> 'daily_hours') <> 'number' then
      raise exception 'daily_hours is a number of hours' using errcode = 'check_violation', constraint = c;
    end if;
    v_hours := (p_facts ->> 'daily_hours')::numeric;
    if v_hours not between 1 and 24 or v_hours * 2 <> trunc(v_hours * 2) then
      raise exception 'daily_hours is 1 to 24, halves allowed' using errcode = 'check_violation', constraint = c;
    end if;
  end if;
  v_off := erp.sched_pick(p_facts, 'day_off', array['rotating'] || v_days, c);
  v_cannot := erp.sched_set(p_facts, 'cannot_days', v_days, c);
  v_relief := erp.sched_pick(p_facts, 'relief', array['no', 'yes', 'only'], c);
  v_pref := erp.sched_places(p_facts, 'preferred', 5, c);
  v_cover := erp.sched_places(p_facts, 'covers', 60, c);
  v_note := erp.sched_text(p_facts, 'note', 1000, c);
  if jsonb_typeof(p_facts -> 'checked') <> 'boolean' then
    raise exception 'checked is true or false' using errcode = 'check_violation', constraint = c;
  end if;
  v_check := (p_facts ->> 'checked')::boolean;

  perform pg_advisory_xact_lock(hashtextextended('erp.staff_facts:' || p_person_id::text, 0));
  select x.* into f from erp.staff_facts x where x.person_id = p_person_id;
  if f.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this person''s scheduling facts have changed since they were read'
      using errcode = 'restrict_violation', constraint = 'staff_facts_stale';
  end if;
  insert into erp.staff_facts_decision (decision_id, person_id, scheduling, status_note, roles, shifts, daily_hours, day_off,
                                        cannot_days, relief, preferred, covers, note, checked, actor_id, decided_at)
  values (p_decision_id, p_person_id, v_sched, v_snote, v_roles, v_shifts, v_hours, v_off, v_cannot, v_relief, v_pref, v_cover,
          v_note, v_check, p_actor_id, p_decided_at);
  insert into erp.staff_facts as cur (person_id, scheduling, status_note, roles, shifts, daily_hours, day_off, cannot_days, relief,
                               preferred, covers, note, checked, checked_at, checked_by, as_of_decision_id)
  values (p_person_id, v_sched, v_snote, v_roles, v_shifts, v_hours, v_off, v_cannot, v_relief, v_pref, v_cover, v_note, v_check,
          case when v_check then p_decided_at end, case when v_check then p_actor_id end, p_decision_id)
  on conflict (person_id) do update
     set scheduling = excluded.scheduling, status_note = excluded.status_note, roles = excluded.roles, shifts = excluded.shifts,
         daily_hours = excluded.daily_hours, day_off = excluded.day_off, cannot_days = excluded.cannot_days,
         relief = excluded.relief, preferred = excluded.preferred, covers = excluded.covers, note = excluded.note,
         checked = excluded.checked,
         -- Confirmed once, by whoever confirmed it; unconfirmed, nobody.
         checked_at = case when not excluded.checked then null when cur.checked then cur.checked_at else excluded.checked_at end,
         checked_by = case when not excluded.checked then null when cur.checked then cur.checked_by else excluded.checked_by end,
         as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- A workplace's facts, stated whole:
-- {shift_pattern, day_start, day_end, eve_start, eve_end, hours, needs, busy, support_rank, note}.
--   hours: {"sun": {"open": "HH:MM", "close": "HH:MM"} | {"closed": true}, ...}, any days.
--   needs: {"<cashier|support|kitchen|driver|agent>_<day|eve>": 0..40, ...}.
--   busy:  {"<day>": 1..7, ...}.
create or replace function erp.set_workplace_facts(
  p_decision_id          uuid,
  p_place_ref            text,
  p_facts                jsonb,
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
  c       constant text := 'workplace_facts_shape';
  v_days  constant text[] := array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  v_ref   text;
  v_pat   text;
  v_ds    time;
  v_de    time;
  v_es    time;
  v_ee    time;
  v_hours jsonb := '{}';
  v_needs jsonb := '{}';
  v_busy  jsonb := '{}';
  v_rank  integer;
  v_note  text;
  k       text;
  e       jsonb;
  v_as    uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.workplace_facts_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.workplace_facts_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'workplace_facts_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.scheduling_places() to confirm.';
  end if;
  v_ref := erp.sched_place(p_place_ref, c);
  perform erp.sched_stated(p_facts, array['shift_pattern', 'day_start', 'day_end', 'eve_start', 'eve_end', 'hours', 'needs', 'busy',
                                          'support_rank', 'note'], c);
  v_pat := erp.sched_pick(p_facts, 'shift_pattern', array['two', 'evening'], c);
  v_ds := erp.sched_time(p_facts, 'day_start', c);
  v_de := erp.sched_time(p_facts, 'day_end', c);
  v_es := erp.sched_time(p_facts, 'eve_start', c);
  v_ee := erp.sched_time(p_facts, 'eve_end', c);
  if (v_ds is null) <> (v_de is null) or (v_es is null) <> (v_ee is null) then
    raise exception 'a shift needs both a start and an end time' using errcode = 'check_violation', constraint = c;
  end if;
  if jsonb_typeof(p_facts -> 'hours') not in ('object', 'null') or jsonb_typeof(p_facts -> 'needs') not in ('object', 'null')
     or jsonb_typeof(p_facts -> 'busy') not in ('object', 'null') then
    raise exception 'hours, needs and busy are objects' using errcode = 'check_violation', constraint = c;
  end if;
  for k, e in select key, value from jsonb_each(coalesce(nullif(p_facts -> 'hours', 'null'), '{}')) loop
    if not k = any (v_days) then
      raise exception 'hours: % is not a day', k using errcode = 'check_violation', constraint = c;
    end if;
    if e = '{"closed": true}' then
      v_hours := v_hours || jsonb_build_object(k, e);
    elsif jsonb_typeof(e) = 'object' and (select count(*) from jsonb_object_keys(e)) = 2
          and e ->> 'open' ~ '^([01]\d|2[0-3]):[0-5]\d$' and e ->> 'close' ~ '^([01]\d|2[0-3]):[0-5]\d$' then
      v_hours := v_hours || jsonb_build_object(k, jsonb_build_object('open', e ->> 'open', 'close', e ->> 'close'));
    else
      raise exception 'hours: % is an opening and a closing time, or closed', k using errcode = 'check_violation', constraint = c;
    end if;
  end loop;
  for k, e in select key, value from jsonb_each(coalesce(nullif(p_facts -> 'needs', 'null'), '{}')) loop
    if k !~ '^(cashier|support|kitchen|driver|agent)_(day|eve)$' or jsonb_typeof(e) <> 'number' or e::text !~ '^\d+$'
       or e::text::integer > 40 then
      raise exception 'needs: % is a job and shift, with a whole number from 0 to 40', k using errcode = 'check_violation', constraint = c;
    end if;
    v_needs := v_needs || jsonb_build_object(k, e::text::integer);
  end loop;
  for k, e in select key, value from jsonb_each(coalesce(nullif(p_facts -> 'busy', 'null'), '{}')) loop
    if not k = any (v_days) or jsonb_typeof(e) <> 'number' or e::text !~ '^[1-7]$' then
      raise exception 'busy: % is a day, with a rank from 1 to 7', k using errcode = 'check_violation', constraint = c;
    end if;
    v_busy := v_busy || jsonb_build_object(k, e::text::integer);
  end loop;
  v_rank := erp.sched_int(p_facts, 'support_rank', 1, 99, c);
  v_note := erp.sched_text(p_facts, 'note', 1000, c);

  perform pg_advisory_xact_lock(hashtextextended('erp.workplace_facts:' || lower(v_ref), 0));
  select w.as_of_decision_id into v_as from erp.workplace_facts w where w.place_key = lower(v_ref);
  if v_as is distinct from p_expected_decision_id then
    raise exception 'this workplace''s facts have changed since they were read'
      using errcode = 'restrict_violation', constraint = 'workplace_facts_stale';
  end if;
  insert into erp.workplace_facts_decision (decision_id, place_ref, shift_pattern, day_start, day_end, eve_start, eve_end, hours,
                                            needs, busy, support_rank, note, actor_id, decided_at)
  values (p_decision_id, v_ref, v_pat, v_ds, v_de, v_es, v_ee, v_hours, v_needs, v_busy, v_rank, v_note, p_actor_id, p_decided_at);
  insert into erp.workplace_facts (place_key, place_ref, shift_pattern, day_start, day_end, eve_start, eve_end, hours, needs, busy,
                                   support_rank, note, as_of_decision_id)
  values (lower(v_ref), v_ref, v_pat, v_ds, v_de, v_es, v_ee, v_hours, v_needs, v_busy, v_rank, v_note, p_decision_id)
  on conflict (place_key) do update
     set place_ref = excluded.place_ref, shift_pattern = excluded.shift_pattern, day_start = excluded.day_start,
         day_end = excluded.day_end, eve_start = excluded.eve_start, eve_end = excluded.eve_end, hours = excluded.hours,
         needs = excluded.needs, busy = excluded.busy, support_rank = excluded.support_rank, note = excluded.note,
         as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- The company's rules, stated whole.
create or replace function erp.set_scheduling_rules(
  p_decision_id          uuid,
  p_rules                jsonb,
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
  c    constant text := 'scheduling_rules_shape';
  r    erp.scheduling_rules_decision;
  v_as uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.scheduling_rules', 0));
  if exists (select 1 from erp.scheduling_rules_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'scheduling_rules_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.scheduling_rules_now() to confirm.';
  end if;
  perform erp.sched_stated(p_rules, array['off_per_week', 'no_off_days', 'min_rest_hours', 'max_days_in_row', 'day_before_off',
                                          'fair_day', 'double_shift', 'kitchen_as_cashier', 'day_start', 'day_end', 'eve_start',
                                          'eve_end', 'full_start', 'full_end', 'cover_order', 'ramadan', 'other'], c);
  r.decision_id := p_decision_id;
  r.off_per_week := erp.sched_int(p_rules, 'off_per_week', 0, 7, c);
  r.no_off_days := erp.sched_set(p_rules, 'no_off_days', array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], c);
  r.min_rest_hours := erp.sched_int(p_rules, 'min_rest_hours', 0, 24, c);
  r.max_days_in_row := erp.sched_int(p_rules, 'max_days_in_row', 1, 31, c);
  r.day_before_off := erp.sched_pick(p_rules, 'day_before_off', array['no', 'yes'], c);
  r.fair_day := erp.sched_pick(p_rules, 'fair_day', array['no', 'yes'], c);
  r.double_shift := erp.sched_pick(p_rules, 'double_shift', array['no', 'same', 'yes'], c);
  r.kitchen_as_cashier := erp.sched_pick(p_rules, 'kitchen_as_cashier', array['no', 'need_support', 'yes'], c);
  r.day_start := erp.sched_time(p_rules, 'day_start', c);
  r.day_end := erp.sched_time(p_rules, 'day_end', c);
  r.eve_start := erp.sched_time(p_rules, 'eve_start', c);
  r.eve_end := erp.sched_time(p_rules, 'eve_end', c);
  r.full_start := erp.sched_time(p_rules, 'full_start', c);
  r.full_end := erp.sched_time(p_rules, 'full_end', c);
  r.cover_order := erp.sched_text(p_rules, 'cover_order', 3000, c);
  r.ramadan := erp.sched_text(p_rules, 'ramadan', 3000, c);
  r.other := erp.sched_text(p_rules, 'other', 3000, c);
  r.actor_id := p_actor_id;
  r.decided_at := p_decided_at;

  select s.as_of_decision_id into v_as from erp.scheduling_rules s;
  if v_as is distinct from p_expected_decision_id then
    raise exception 'the scheduling rules have changed since they were read'
      using errcode = 'restrict_violation', constraint = 'scheduling_rules_stale';
  end if;
  insert into erp.scheduling_rules_decision (decision_id, off_per_week, no_off_days, min_rest_hours, max_days_in_row, day_before_off,
                                             fair_day, double_shift, kitchen_as_cashier, day_start, day_end, eve_start, eve_end,
                                             full_start, full_end, cover_order, ramadan, other, actor_id, decided_at)
  values (r.decision_id, r.off_per_week, r.no_off_days, r.min_rest_hours, r.max_days_in_row, r.day_before_off, r.fair_day,
          r.double_shift, r.kitchen_as_cashier, r.day_start, r.day_end, r.eve_start, r.eve_end, r.full_start, r.full_end,
          r.cover_order, r.ramadan, r.other, r.actor_id, r.decided_at);
  insert into erp.scheduling_rules (singleton, off_per_week, no_off_days, min_rest_hours, max_days_in_row, day_before_off, fair_day,
                                    double_shift, kitchen_as_cashier, day_start, day_end, eve_start, eve_end, full_start, full_end,
                                    cover_order, ramadan, other, as_of_decision_id)
  values (true, r.off_per_week, r.no_off_days, r.min_rest_hours, r.max_days_in_row, r.day_before_off, r.fair_day, r.double_shift,
          r.kitchen_as_cashier, r.day_start, r.day_end, r.eve_start, r.eve_end, r.full_start, r.full_end, r.cover_order, r.ramadan,
          r.other, r.decision_id)
  on conflict (singleton) do update
     set off_per_week = excluded.off_per_week, no_off_days = excluded.no_off_days, min_rest_hours = excluded.min_rest_hours,
         max_days_in_row = excluded.max_days_in_row, day_before_off = excluded.day_before_off, fair_day = excluded.fair_day,
         double_shift = excluded.double_shift, kitchen_as_cashier = excluded.kitchen_as_cashier, day_start = excluded.day_start,
         day_end = excluded.day_end, eve_start = excluded.eve_start, eve_end = excluded.eve_end, full_start = excluded.full_start,
         full_end = excluded.full_end, cover_order = excluded.cover_order, ramadan = excluded.ramadan, other = excluded.other,
         as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- Where someone works: their facility, else the workplace on the staff list.
create or replace function erp.sched_home(p_person_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce('f:' || p.primary_facility_id::text, 'w:' || s.workplace)
    from erp.person p
    left join erp.staff_profile s on s.person_id = p.person_id
   where p.person_id = p_person_id;
$$;

-- Every employee with their facts, where any were recorded.
create or replace function erp.scheduling_people(p_actor_id uuid)
returns table (
  person_id uuid, employee_number text, full_name_en text, full_name_ar text, status text, home_ref text,
  job_title text, scheduling text, status_note text, roles text[], shifts text[], daily_hours numeric, day_off text,
  cannot_days text[], relief text, preferred text[], covers text[], note text, checked boolean, checked_at timestamptz,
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
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar, p.status, erp.sched_home(p.person_id),
         s.job_title, f.scheduling, f.status_note, coalesce(f.roles, '{}'), coalesce(f.shifts, '{}'), f.daily_hours, f.day_off,
         coalesce(f.cannot_days, '{}'), f.relief, coalesce(f.preferred, '{}'), coalesce(f.covers, '{}'), f.note,
         coalesce(f.checked, false), f.checked_at, f.as_of_decision_id
    from erp.person p
    left join erp.staff_profile s on s.person_id = p.person_id
    left join erp.staff_facts f on f.person_id = p.person_id
   where p.person_type = 'employee'
   order by p.employee_number;
end;
$$;

-- Every place a schedule can name: our open branches, the workplaces on the staff list and any
-- place whose facts were recorded, each with its active staff counted and its facts.
create or replace function erp.scheduling_places(p_actor_id uuid)
returns table (
  place_ref text, facility_code text, label_en text, label_ar text, is_facility boolean, facility_type text, active_staff integer,
  shift_pattern text, day_start time, day_end time, eve_start time, eve_end time, hours jsonb, needs jsonb, busy jsonb,
  support_rank integer, note text, as_of_decision_id uuid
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
  with refs as (
    select 'f:' || f.facility_id::text as ref from erp.facility f where f.status = 'open' and f.facility_type = 'branch'
    union
    select 'w:' || min(s.workplace) from erp.staff_profile s
      join erp.person p on p.person_id = s.person_id and p.primary_facility_id is null
     where s.workplace is not null group by lower(s.workplace)
    union
    select w.place_ref from erp.workplace_facts w
  ), keyed as (
    select distinct on (lower(r.ref)) r.ref from refs r order by lower(r.ref), r.ref
  ), counted as (
    select lower(erp.sched_home(p.person_id)) as k, count(*)::integer as n
      from erp.person p where p.person_type = 'employee' and p.status = 'active' group by 1
  )
  select k.ref, f.code, coalesce(f.name_en, substr(k.ref, 3)), coalesce(f.name_ar, substr(k.ref, 3)), f.facility_id is not null,
         f.facility_type, coalesce(c.n, 0),
         w.shift_pattern, w.day_start, w.day_end, w.eve_start, w.eve_end, coalesce(w.hours, '{}'), coalesce(w.needs, '{}'),
         coalesce(w.busy, '{}'), w.support_rank, w.note, w.as_of_decision_id
    from keyed k
    -- Compared as text: a workplace's name is no uuid, and a join does not wait for the like.
    left join erp.facility f on 'f:' || f.facility_id::text = k.ref
    left join erp.workplace_facts w on w.place_key = lower(k.ref)
    left join counted c on c.k = lower(k.ref)
   order by f.facility_id is null, coalesce(f.name_en, substr(k.ref, 3));
end;
$$;

-- The company's rules, or one row of nothing where none were ever set.
create or replace function erp.scheduling_rules_now(p_actor_id uuid)
returns table (
  off_per_week integer, no_off_days text[], min_rest_hours integer, max_days_in_row integer, day_before_off text, fair_day text,
  double_shift text, kitchen_as_cashier text, day_start time, day_end time, eve_start time, eve_end time, full_start time,
  full_end time, cover_order text, ramadan text, other text, as_of_decision_id uuid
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
  select s.off_per_week, coalesce(s.no_off_days, '{}'), s.min_rest_hours, s.max_days_in_row, s.day_before_off, s.fair_day,
         s.double_shift, s.kitchen_as_cashier, s.day_start, s.day_end, s.eve_start, s.eve_end, s.full_start, s.full_end,
         s.cover_order, s.ramadan, s.other, s.as_of_decision_id
    from (select true as one) o
    left join erp.scheduling_rules s on s.singleton;
end;
$$;

-- The facts check: what does not fit together, for the administrator to look at. It changes nothing.
--   missing              someone on the schedule without jobs, shifts, day off, place or daily hours (detail: which)
--   off_on_blocked_day   their day off is a day the rules give nobody off (detail: the day)
--   off_also_cannot      their day off is also a day they cannot work (detail: the day)
--   day_at_evening_place a day or full shift allowed at an evening-only place, with nowhere else to go
--   support_no_places    support services with no preferred or covered place
--   relief_no_places     relief only, with no preferred or covered place
--   place_missing        an open branch without shifts, opening hours or people needed (detail: which)
--   same_support_rank    two or more places sharing a support priority (detail: their names)
create or replace function erp.scheduling_facts_check(p_actor_id uuid)
returns table (kind text, person_id uuid, employee_number text, full_name_en text, full_name_ar text, place_ref text, detail text[])
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_blocked text[] := coalesce((select s.no_off_days from erp.scheduling_rules s), '{}');
begin
  perform erp.assert_permitted(p_actor_id, 'hr.scheduling', 'read', null);
  return query
  with people as (
    select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar, erp.sched_home(p.person_id) as home,
           f.roles, f.shifts, f.daily_hours, f.day_off, f.cannot_days, f.relief, f.preferred, f.covers
      from erp.person p
      join erp.staff_facts f on f.person_id = p.person_id
     where p.person_type = 'employee' and p.status = 'active' and f.scheduling = 'scheduled'
  ), places as (
    select w.place_key, w.shift_pattern from erp.workplace_facts w
  ), found as (
    select 'missing' as kind, x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home,
           array_remove(array[case when cardinality(x.roles) = 0 then 'roles' end, case when cardinality(x.shifts) = 0 then 'shifts' end,
                              case when x.day_off is null then 'day_off' end, case when x.home is null then 'place' end,
                              case when x.daily_hours is null then 'daily_hours' end], null) as detail, 1 as ord
      from people x
    union all
    select 'off_on_blocked_day', x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home, array[x.day_off], 2
      from people x where x.day_off <> 'rotating' and x.day_off = any (v_blocked)
    union all
    select 'off_also_cannot', x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home, array[x.day_off], 3
      from people x where x.day_off = any (x.cannot_days)
    union all
    select 'day_at_evening_place', x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home, x.shifts, 4
      from people x join places w on w.place_key = lower(x.home) and w.shift_pattern = 'evening'
     where (x.shifts && array['day', 'full']) and cardinality(x.preferred) = 0 and cardinality(x.covers) = 0
       and x.relief is distinct from 'only'
    union all
    select 'support_no_places', x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home, '{}'::text[], 5
      from people x where 'support' = any (x.roles) and cardinality(x.preferred) = 0 and cardinality(x.covers) = 0
    union all
    select 'relief_no_places', x.person_id, x.employee_number, x.full_name_en, x.full_name_ar, x.home, '{}'::text[], 6
      from people x where x.relief = 'only' and cardinality(x.preferred) = 0 and cardinality(x.covers) = 0
    union all
    select 'place_missing', null, null, null, null, 'f:' || f.facility_id::text,
           array_remove(array[case when w.shift_pattern is null then 'shift_pattern' end,
                              case when coalesce(w.hours, '{}') = '{}' then 'hours' end,
                              case when coalesce(w.needs, '{}') = '{}' then 'needs' end], null), 7
      from erp.facility f
      left join erp.workplace_facts w on w.place_key = lower('f:' || f.facility_id::text)
     where f.status = 'open' and f.facility_type = 'branch'
    union all
    select 'same_support_rank', null, null, null, null, null, array_agg(w.place_ref order by w.place_ref), 8
      from erp.workplace_facts w where w.support_rank is not null group by w.support_rank having count(*) > 1
  )
  select g.kind, g.person_id, g.employee_number, g.full_name_en, g.full_name_ar, g.home, g.detail
    from found g
   where g.kind not in ('missing', 'place_missing') or cardinality(g.detail) > 0
   order by g.ord, g.employee_number, g.home;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.staff_facts_decision enable row level security;
alter table erp.staff_facts_decision force row level security;
alter table erp.staff_facts enable row level security;
alter table erp.staff_facts force row level security;
alter table erp.workplace_facts_decision enable row level security;
alter table erp.workplace_facts_decision force row level security;
alter table erp.workplace_facts enable row level security;
alter table erp.workplace_facts force row level security;
alter table erp.scheduling_rules_decision enable row level security;
alter table erp.scheduling_rules_decision force row level security;
alter table erp.scheduling_rules enable row level security;
alter table erp.scheduling_rules force row level security;
create policy erp_read_all on erp.staff_facts_decision for select to erp_read using (true);
create policy erp_read_all on erp.staff_facts for select to erp_read using (true);
create policy erp_read_all on erp.workplace_facts_decision for select to erp_read using (true);
create policy erp_read_all on erp.workplace_facts for select to erp_read using (true);
create policy erp_read_all on erp.scheduling_rules_decision for select to erp_read using (true);
create policy erp_read_all on erp.scheduling_rules for select to erp_read using (true);

revoke all on erp.staff_facts_decision, erp.staff_facts, erp.workplace_facts_decision, erp.workplace_facts,
              erp.scheduling_rules_decision, erp.scheduling_rules from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_staff_facts(uuid, uuid, jsonb, uuid, uuid, timestamptz),
  erp.set_workplace_facts(uuid, text, jsonb, uuid, uuid, timestamptz),
  erp.set_scheduling_rules(uuid, jsonb, uuid, uuid, timestamptz),
  erp.scheduling_people(uuid),
  erp.scheduling_places(uuid),
  erp.scheduling_rules_now(uuid),
  erp.scheduling_facts_check(uuid)
to erp_app;

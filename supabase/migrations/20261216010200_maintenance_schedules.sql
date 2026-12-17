-- 0102 · Preventive maintenance schedules — repeating work that raises a job before it falls due
--
-- Requirements: AST-004 · AST-006 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0111 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 8 of the feature-gap plan, its second step: gap 28. A schedule is repeating work at one
-- facility — a fryer cleaned every 30 days, a chiller serviced every 90 — with the day it next
-- falls due and how many days ahead its job is raised (AST-006: "generate work orders before
-- due dates").
--
-- THE OWNER'S ANSWER (2026-12-17, ADR-0111 §1): a schedule that falls due raises a job by
-- itself, reported and waiting for the supervisor to give it out. Nothing runs on a timer: the
-- sweep runs when maintenance is read (as 0030's lot alerts are swept when the bell is read),
-- under a lock it only tries, so a read never waits on another's sweep.
--
-- EVERY STEP IS A DECISION (I-6, I-8): a schedule set (made or changed), a job raised for it,
-- and its retirement are rows of erp.maintenance_schedule_decision; each row states the whole
-- schedule as it then stands, and erp.maintenance_schedule is the latest. A job raised names
-- the schedule's decision that raised it, so either side can say where the other came from.
--
-- WHO (ADR-0111 §2): the maintenance supervisor sets and retires schedules — approve on
-- maintenance.jobs, held organisation-wide; a reader of jobs at a facility reads its schedules.
-- A job raised is reported by whoever last set its schedule: someone chose that work, and the
-- job says who.
--
-- MISSED PERIODS (§3): a schedule raises one job for the day it was due, then moves to its first
-- due day whose job is not yet to be raised (after today and its lead days). Work never done for a
-- year the console was not opened is not raised twelve times over; the job raised says the day
-- it was due for.
--
-- Hidden until UAT (CAP-P02), under 0100's capability.

-- ---------------------------------------------------------------------------
-- The decision log
-- ---------------------------------------------------------------------------

create table erp.maintenance_schedule_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005), for a schedule set or retired; a sweep's own
  -- raise is minted here.
  decision_id             uuid        primary key,
  seq                     bigint      generated always as identity constraint maintenance_schedule_decision_seq_key unique,
  kind                    text        not null
    constraint maintenance_schedule_decision_kind_is_known
    check (kind in ('schedule_set', 'schedule_raised', 'schedule_retired')),
  maintenance_schedule_id uuid        not null,
  -- THE SCHEDULE AS IT STANDS after this decision, on every row.
  facility_id             uuid        not null constraint maintenance_schedule_decision_facility_exists
                                        references erp.facility (facility_id) on delete no action,
  title                   text        not null constraint maintenance_schedule_title_is_canonical
                                        check (title = btrim(title) and length(title) between 1 and 120),
  description             text        not null constraint maintenance_schedule_description_is_stated
                                        check (length(btrim(description)) between 1 and 2000),
  category                text        not null constraint maintenance_schedule_category_is_known
    check (category in ('equipment', 'refrigeration', 'electrical', 'plumbing', 'building', 'it', 'vehicle', 'other')),
  priority                text        not null constraint maintenance_schedule_priority_is_known
    check (priority in ('low', 'normal', 'high', 'urgent')),
  every_days              integer     not null constraint maintenance_schedule_every_days_in_range
                                        check (every_days between 1 and 3660),
  lead_days               integer     not null constraint maintenance_schedule_lead_days_in_range
                                        check (lead_days between 0 and 365 and lead_days < every_days),
  next_due                date        not null,
  status                  text        not null constraint maintenance_schedule_status_is_known
                                        check (status in ('active', 'retired')),
  -- Whoever last set the schedule: a job it raises is reported by them.
  set_by                  uuid        not null constraint maintenance_schedule_decision_set_by_a_person
                                        references erp.person (person_id) on delete no action,
  -- On a raise: the job and the day it was due for.
  maintenance_job_id      uuid        constraint maintenance_schedule_decision_job_exists
                                        references erp.maintenance_job (maintenance_job_id) on delete no action,
  raised_for              date,
  reason                  text        constraint maintenance_schedule_reason_is_canonical
                                        check (length(btrim(reason)) between 1 and 500),
  actor_id                uuid        not null constraint maintenance_schedule_decision_actor_is_a_person
                                        references erp.person (person_id) on delete no action,
  decided_at              timestamptz not null,
  recorded_at             timestamptz not null default now(),
  constraint maintenance_schedule_decision_shape check (
    case kind
      when 'schedule_set' then
        status = 'active' and maintenance_job_id is null and raised_for is null and set_by = actor_id
      when 'schedule_raised' then
        status = 'active' and maintenance_job_id is not null and raised_for is not null and reason is null
        and next_due > raised_for
      else
        status = 'retired' and maintenance_job_id is null and raised_for is null and reason is not null
    end),
  constraint maintenance_schedule_decision_about unique (decision_id, maintenance_schedule_id)
);

comment on table erp.maintenance_schedule_decision is
  'Append-only record of every preventive maintenance schedule decision (AST-004, AST-006, ADR-0111): set — what, where, how often, how far ahead and when next due — a job raised for it, or retired; who, when, why. Each row states the whole schedule as it then stood.';

create index ix_maintenance_schedule_decision_schedule on erp.maintenance_schedule_decision (maintenance_schedule_id, seq);
create unique index maintenance_schedule_raises_a_job_once on erp.maintenance_schedule_decision (maintenance_job_id)
  where maintenance_job_id is not null;

create or replace function erp.maintenance_schedule_log_is_append_only()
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
          hint = 'Record a further decision. What a schedule said, and which jobs it raised, is not unmade by deleting the record of it.';
end;
$$;

create trigger maintenance_schedule_decision_append_only
  before update or delete or truncate on erp.maintenance_schedule_decision
  for each statement
  execute function erp.maintenance_schedule_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The schedule (I-8) — what its latest decision states
-- ---------------------------------------------------------------------------

create table erp.maintenance_schedule (
  maintenance_schedule_id uuid        primary key,
  facility_id             uuid        not null constraint maintenance_schedule_facility_exists
                                        references erp.facility (facility_id) on delete no action,
  title                   text        not null,
  description             text        not null,
  category                text        not null,
  priority                text        not null,
  every_days              integer     not null,
  lead_days               integer     not null,
  next_due                date        not null,
  status                  text        not null,
  set_by                  uuid        not null constraint maintenance_schedule_set_by_a_person
                                        references erp.person (person_id) on delete no action,
  as_of_decision_id       uuid        not null constraint maintenance_schedule_as_of_decision_id_fkey
                                        references erp.maintenance_schedule_decision (decision_id),
  updated_at              timestamptz not null default now(),
  constraint maintenance_schedule_stamp_is_its_decision foreign key (as_of_decision_id, maintenance_schedule_id)
    references erp.maintenance_schedule_decision (decision_id, maintenance_schedule_id)
);

comment on table erp.maintenance_schedule is
  'A preventive maintenance schedule (AST-006, ADR-0111) as its latest decision states it: at one facility for good, how often, how far ahead its job is raised and when it next falls due. Retired, never deleted.';

create index ix_maintenance_schedule_due on erp.maintenance_schedule (status, next_due);
create index ix_maintenance_schedule_facility on erp.maintenance_schedule (facility_id);

create or replace function erp.maintenance_schedule_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a schedule is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a maintenance schedule is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_never_deleted';
  end if;
  if new.maintenance_schedule_id is distinct from old.maintenance_schedule_id
     or new.facility_id is distinct from old.facility_id then
    raise exception 'a maintenance schedule stays at its facility: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired maintenance schedule stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger maintenance_schedule_is_kept
  before update or delete on erp.maintenance_schedule
  for each row
  execute function erp.maintenance_schedule_is_kept();
create trigger maintenance_schedule_never_truncated
  before truncate on erp.maintenance_schedule
  for each statement
  execute function erp.maintenance_schedule_is_kept();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_maintenance_schedule_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_schedule_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.maintenance_schedule_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'maintenance_schedule_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_maintenance_schedule() to confirm.';
  end if;
end;
$$;

-- The first due day after p_after: p_due moved on by whole periods (§3).
create or replace function erp.maintenance_schedule_next_after(p_due date, p_every_days integer, p_after date)
returns date
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_due > p_after then p_due
              else p_due + p_every_days * (((p_after - p_due) / p_every_days) + 1) end;
$$;

-- ---------------------------------------------------------------------------
-- The sweep (§1) — granted to nobody; maintenance's reads call it
-- ---------------------------------------------------------------------------

-- Every active schedule at an open facility whose job is due to be raised — its next due day
-- no more than its lead days from today in Riyadh — raises one job, reported by whoever last set
-- the schedule and waiting to be given out, and moves to its next due day after today.
-- Organisation-wide, whoever reads: one read anywhere raises every facility's due work, as a
-- bell read told every facility's lots. Answers how many jobs it raised: none when another
-- sweep is in flight.
create or replace function erp.sweep_maintenance_schedules()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s       erp.maintenance_schedule;
  v_today date := erp.maintenance_today();
  v_job   uuid;
  v_jd    uuid;
  v_sd    uuid;
  v_next  date;
  v_made  integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.maintenance_schedule_sweep', 0)) then
    return 0;
  end if;

  for s in
    select x.*
      from erp.maintenance_schedule x
      join erp.facility f on f.facility_id = x.facility_id
     where x.status = 'active' and f.status = 'open' and x.next_due - x.lead_days <= v_today
     order by x.next_due, x.maintenance_schedule_id
       for update of x
  loop
    v_job := gen_random_uuid();
    v_jd := gen_random_uuid();
    v_sd := gen_random_uuid();
    -- Past today's lead window too, so one read never raises the same schedule twice: an
    -- occurrence whose window is already open is the work this job does.
    v_next := erp.maintenance_schedule_next_after(s.next_due, s.every_days, greatest(v_today + s.lead_days, s.next_due));

    insert into erp.maintenance_job_decision (
      decision_id, kind, maintenance_job_id, state, facility_id, title, description, category, priority, actor_id,
      decided_at
    ) values (
      v_jd, 'job_reported', v_job, 'reported', s.facility_id, s.title, s.description, s.category, s.priority,
      s.set_by, now()
    );
    insert into erp.maintenance_job (
      maintenance_job_id, facility_id, title, description, category, reported_by, reported_at, reported_decision_id,
      priority, state, as_of_decision_id
    ) values (
      v_job, s.facility_id, s.title, s.description, s.category, s.set_by, now(), v_jd, s.priority, 'reported', v_jd
    );

    insert into erp.maintenance_schedule_decision (
      decision_id, kind, maintenance_schedule_id, facility_id, title, description, category, priority, every_days,
      lead_days, next_due, status, set_by, maintenance_job_id, raised_for, actor_id, decided_at
    ) values (
      v_sd, 'schedule_raised', s.maintenance_schedule_id, s.facility_id, s.title, s.description, s.category,
      s.priority, s.every_days, s.lead_days, v_next, 'active', s.set_by, v_job, s.next_due, s.set_by, now()
    );
    update erp.maintenance_schedule
       set next_due = v_next, as_of_decision_id = v_sd, updated_at = now()
     where maintenance_schedule_id = s.maintenance_schedule_id;
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04)
-- ---------------------------------------------------------------------------

-- A schedule made, or changed, by the supervisor, against the decision they read: null for a
-- schedule that does not exist yet. Its facility is named once and kept; its next due day is
-- not before today in Riyadh.
create or replace function erp.set_maintenance_schedule(
  p_decision_id             uuid,
  p_maintenance_schedule_id uuid,
  p_facility_id             uuid,
  p_title                   text,
  p_description             text,
  p_category                text,
  p_priority                text,
  p_every_days              integer,
  p_lead_days               integer,
  p_next_due                date,
  p_expected_decision_id    uuid,
  p_reason                  text,
  p_actor_id                uuid,
  p_decided_at              timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s        erp.maintenance_schedule;
  v_title  text := btrim(p_title);
  v_status text;
begin
  if p_facility_id is null then
    raise exception 'a schedule is kept where its work is: name its facility'
      using errcode = 'not_null_violation', constraint = 'maintenance_schedule_facility_is_named';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', p_facility_id);
  perform erp.assert_maintenance_schedule_decision_is_new(p_decision_id);
  if p_maintenance_schedule_id is null then
    raise exception 'a maintenance schedule is named by its id'
      using errcode = 'not_null_violation', constraint = 'maintenance_schedule_pkey';
  end if;

  -- Two first settings of one schedule: the second waits, then reads the first as stale.
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_schedule:' || p_maintenance_schedule_id::text, 0));
  select x.* into s from erp.maintenance_schedule x where x.maintenance_schedule_id = p_maintenance_schedule_id for update;
  if (s.maintenance_schedule_id is null and p_expected_decision_id is not null)
     or s.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this schedule has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_stale';
  end if;
  if s.status = 'retired' then
    raise exception 'a retired maintenance schedule stays retired: set another'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_retired_is_final';
  end if;
  if s.maintenance_schedule_id is not null and s.facility_id <> p_facility_id then
    raise exception 'a maintenance schedule stays at its facility: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_fixed';
  end if;

  select f.status into v_status from erp.facility f where f.facility_id = p_facility_id;
  if v_status is null then
    raise exception 'no facility %', p_facility_id
      using errcode = 'no_data_found', constraint = 'facility_exists';
  elsif v_status <> 'open' then
    raise exception 'this facility is closed: no schedule is kept there'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_facility_is_open';
  end if;
  if v_title is null or length(v_title) not between 1 and 120 then
    raise exception 'a schedule has a title of 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_title_is_canonical';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 2000 then
    raise exception 'a schedule says what is done, in at most 2000 characters'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_description_is_stated';
  end if;
  if p_category is null or p_category not in ('equipment', 'refrigeration', 'electrical', 'plumbing', 'building', 'it',
                                                'vehicle', 'other') then
    raise exception 'a schedule is equipment, refrigeration, electrical, plumbing, building, IT, a vehicle or other'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_category_is_known';
  end if;
  if p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'a priority is low, normal, high or urgent'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_priority_is_known';
  end if;
  if p_every_days is null or p_every_days not between 1 and 3660 then
    raise exception 'a schedule repeats every 1 to 3660 days'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_every_days_in_range';
  end if;
  if p_lead_days is null or p_lead_days not between 0 and 365 or p_lead_days >= p_every_days then
    raise exception 'a job is raised 0 to 365 days ahead, and fewer days ahead than the schedule repeats'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_lead_days_in_range';
  end if;
  if p_next_due is null or p_next_due < erp.maintenance_today() then
    raise exception 'a schedule next falls due on a day, not before today'
      using errcode = 'check_violation', constraint = 'maintenance_schedule_next_due_is_stated';
  end if;

  insert into erp.maintenance_schedule_decision (
    decision_id, kind, maintenance_schedule_id, facility_id, title, description, category, priority, every_days,
    lead_days, next_due, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'schedule_set', p_maintenance_schedule_id, p_facility_id, v_title, btrim(p_description),
    p_category, p_priority, p_every_days, p_lead_days, p_next_due, 'active', p_actor_id,
    erp.maintenance_reason(p_reason, false), p_actor_id, p_decided_at
  );
  if s.maintenance_schedule_id is null then
    insert into erp.maintenance_schedule (
      maintenance_schedule_id, facility_id, title, description, category, priority, every_days, lead_days, next_due,
      status, set_by, as_of_decision_id
    ) values (
      p_maintenance_schedule_id, p_facility_id, v_title, btrim(p_description), p_category, p_priority, p_every_days,
      p_lead_days, p_next_due, 'active', p_actor_id, p_decision_id
    );
  else
    update erp.maintenance_schedule
       set title = v_title, description = btrim(p_description), category = p_category, priority = p_priority,
           every_days = p_every_days, lead_days = p_lead_days, next_due = p_next_due, set_by = p_actor_id,
           as_of_decision_id = p_decision_id, updated_at = now()
     where maintenance_schedule_id = p_maintenance_schedule_id;
  end if;
end;
$$;

-- A schedule retired by the supervisor, against the decision they read, saying why. Jobs it
-- has raised stand: they are closed or cancelled as any job is.
create or replace function erp.retire_maintenance_schedule(
  p_decision_id             uuid,
  p_maintenance_schedule_id uuid,
  p_expected_decision_id    uuid,
  p_reason                  text,
  p_actor_id                uuid,
  p_decided_at              timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s erp.maintenance_schedule;
begin
  select x.* into s from erp.maintenance_schedule x where x.maintenance_schedule_id = p_maintenance_schedule_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no maintenance schedule %', p_maintenance_schedule_id
      using errcode = 'no_data_found', constraint = 'maintenance_schedule_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', s.facility_id);
  perform erp.assert_maintenance_schedule_decision_is_new(p_decision_id);
  select x.* into s from erp.maintenance_schedule x where x.maintenance_schedule_id = p_maintenance_schedule_id for update;
  if s.status = 'retired' then
    raise exception 'a retired maintenance schedule stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_retired_is_final';
  end if;
  if s.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this schedule has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_schedule_stale';
  end if;

  insert into erp.maintenance_schedule_decision (
    decision_id, kind, maintenance_schedule_id, facility_id, title, description, category, priority, every_days,
    lead_days, next_due, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'schedule_retired', s.maintenance_schedule_id, s.facility_id, s.title, s.description, s.category,
    s.priority, s.every_days, s.lead_days, s.next_due, 'retired', s.set_by, erp.maintenance_reason(p_reason, true),
    p_actor_id, p_decided_at
  );
  update erp.maintenance_schedule
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_schedule_id = s.maintenance_schedule_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — each sweeps first (§1)
-- ---------------------------------------------------------------------------

-- The schedules at a facility, or organisation-wide, for someone who reads jobs there: soonest
-- due first, with the last job each raised and that job's state.
create or replace function erp.maintenance_schedules(p_actor_id uuid, p_facility_id uuid)
returns table (
  maintenance_schedule_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  title text, category text, priority text, every_days integer, lead_days integer, next_due date, status text,
  last_job_id uuid, last_job_state text, last_raised_for date, as_of_decision_id uuid
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', p_facility_id);
  perform erp.sweep_maintenance_schedules();
  return query
  select s.maintenance_schedule_id, f.facility_id, f.code, f.name_en, f.name_ar, s.title, s.category, s.priority,
         s.every_days, s.lead_days, s.next_due, s.status, r.maintenance_job_id, j.state, r.raised_for,
         s.as_of_decision_id
    from erp.maintenance_schedule s
    join erp.facility f on f.facility_id = s.facility_id
    left join lateral (
      select d.maintenance_job_id, d.raised_for
        from erp.maintenance_schedule_decision d
       where d.maintenance_schedule_id = s.maintenance_schedule_id and d.kind = 'schedule_raised'
       order by d.seq desc
       limit 1) r on true
    left join erp.maintenance_job j on j.maintenance_job_id = r.maintenance_job_id
   where p_facility_id is null or s.facility_id = p_facility_id
   order by s.status, s.next_due, s.title;
end;
$$;

-- One schedule whole, with every decision about it — each stating the work as it then stood,
-- so a change's before and after are read here (erp_app reads no log) — for someone who reads
-- jobs at its facility. Anyone else is answered as if it did not exist.
create or replace function erp.get_maintenance_schedule(p_actor_id uuid, p_maintenance_schedule_id uuid)
returns table (
  maintenance_schedule_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  title text, description text, category text, priority text, every_days integer, lead_days integer, next_due date,
  status text, set_by uuid, as_of_decision_id uuid, history jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_facility uuid;
begin
  select x.facility_id into v_facility from erp.maintenance_schedule x where x.maintenance_schedule_id = p_maintenance_schedule_id;
  if v_facility is null then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no maintenance schedule %', p_maintenance_schedule_id
      using errcode = 'no_data_found', constraint = 'maintenance_schedule_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', v_facility);
  perform erp.sweep_maintenance_schedules();

  return query
  select s.maintenance_schedule_id, f.facility_id, f.code, f.name_en, f.name_ar, s.title, s.description, s.category,
         s.priority, s.every_days, s.lead_days, s.next_due, s.status, s.set_by, s.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'title', h.title, 'description', h.description,
                   'category', h.category, 'priority', h.priority, 'next_due', h.next_due, 'every_days', h.every_days,
                   'lead_days', h.lead_days, 'maintenance_job_id', h.maintenance_job_id, 'raised_for', h.raised_for,
                   'reason', h.reason, 'actor_id', h.actor_id, 'decided_at', h.decided_at)
                 order by h.seq)
            from erp.maintenance_schedule_decision h where h.maintenance_schedule_id = s.maintenance_schedule_id)
    from erp.maintenance_schedule s
    join erp.facility f on f.facility_id = s.facility_id
   where s.maintenance_schedule_id = p_maintenance_schedule_id;
end;
$$;

-- 0100's list of jobs, now sweeping first: a job a schedule has raised is in the list the
-- supervisor reads. Same arguments and answer as 0100's; volatile now, since it may write.
create or replace function erp.maintenance_jobs(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_state       text,
  p_before_seq  bigint,
  p_limit       integer
)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, facility_name_en text,
  facility_name_ar text, title text, category text, priority text, state text, technician_id uuid,
  technician_name_en text, technician_name_ar text, due_on date, overdue boolean, reported_by uuid,
  reported_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', p_facility_id);
  perform erp.assert_maintenance_job_page(p_state, p_limit);
  -- Only the newest page sweeps: paging back through older jobs raises nothing new.
  if p_before_seq is null then
    perform erp.sweep_maintenance_schedules();
  end if;
  return query select * from erp.maintenance_job_rows(p_facility_id, null, p_state, p_before_seq, p_limit);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_maintenance_schedule(uuid, uuid, uuid, text, text, text, text, integer, integer, date, uuid, text, uuid, timestamptz),
  erp.retire_maintenance_schedule(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.maintenance_schedules(uuid, uuid),
  erp.get_maintenance_schedule(uuid, uuid),
  erp.maintenance_jobs(uuid, uuid, text, bigint, integer)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['maintenance_schedule_decision', 'maintenance_schedule'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

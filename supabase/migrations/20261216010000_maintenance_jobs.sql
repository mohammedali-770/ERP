-- 0100 · Maintenance jobs — a problem reported where it is, assigned to a technician, done and closed
--
-- Requirements: AST-004 · AST-005 · EMP-009 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0110 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 8 of the feature-gap plan, its step 1: gap 27. The warehouse system let anyone report a
-- problem and a supervisor hand it to a technician, who saw only their own jobs. It kept one row
-- per job and rewrote it at every step, so nobody could say who had moved a job, when, or why it
-- came back.
--
-- EVERY STEP IS A DECISION (I-6, I-8). A job is reported at a facility; the maintenance
-- supervisor gives it a priority, a technician and a day it is due by; the technician starts it
-- and marks it done, saying what was done; the supervisor closes it, or sends it back when it is
-- not fixed, or cancels it. Each is a row of erp.maintenance_job_decision; erp.maintenance_job is
-- the state the latest one put in force.
--
-- WHO (ADR-0110 §2; the supervisor asked of the owner on 2026-12-16):
--
--   * maintenance.jobs — write: report a problem at a facility (anyone who works there, where a
--     role grants it); read: the jobs at a facility; approve: the maintenance supervisor's, held
--     organisation-wide — assign, send back, close and cancel.
--   * maintenance.work — the technician's: read and write only the jobs given to them. A
--     technician who holds no maintenance.jobs read sees no one else's job (IAM-006).
--
-- Whoever did the work does not close it (as PRC-004 for an approval): a job marked done by a
-- technician is closed by someone else holding approve.
--
-- STATES: reported → assigned → in_progress → done → closed (assigned may go straight to done); assigned and in_progress may be
-- given again (assigned); done may be sent back (assigned); reported, assigned and in_progress
-- may be cancelled. Closed and cancelled are final. Hidden until UAT (CAP-P02).

-- ---------------------------------------------------------------------------
-- The decision log
-- ---------------------------------------------------------------------------

create table erp.maintenance_job_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id         uuid        primary key,
  seq                 bigint      generated always as identity constraint maintenance_job_decision_seq_key unique,
  kind                text        not null
    constraint maintenance_job_decision_kind_is_known
    check (kind in ('job_reported', 'job_assigned', 'job_started', 'job_done', 'job_closed', 'job_reopened',
                    'job_cancelled')),
  maintenance_job_id  uuid        not null,
  state               text        not null
    constraint maintenance_job_state_is_known
    check (state in ('reported', 'assigned', 'in_progress', 'done', 'closed', 'cancelled')),
  -- THE JOB AS REPORTED, on the report alone.
  facility_id         uuid        constraint maintenance_job_decision_facility_exists
                                    references erp.facility (facility_id) on delete no action,
  title               text        constraint maintenance_job_title_is_canonical
                                    check (title = btrim(title) and length(title) between 1 and 120),
  description         text        constraint maintenance_job_description_is_stated
                                    check (length(btrim(description)) between 1 and 2000),
  category            text        constraint maintenance_job_category_is_known
    check (category in ('equipment', 'refrigeration', 'electrical', 'plumbing', 'building', 'it', 'vehicle', 'other')),
  -- What the supervisor sets, on an assignment: the priority on a report too, as the reporter saw it.
  priority            text        constraint maintenance_job_priority_is_known
    check (priority in ('low', 'normal', 'high', 'urgent')),
  technician_id       uuid        constraint maintenance_job_decision_technician_is_a_person
                                    references erp.person (person_id) on delete no action,
  due_on              date,
  -- What was done, on a job marked done.
  resolution          text        constraint maintenance_job_resolution_is_stated
                                    check (length(btrim(resolution)) between 1 and 2000),
  reason              text        constraint maintenance_job_reason_is_canonical
                                    check (length(btrim(reason)) between 1 and 500),
  actor_id            uuid        not null constraint maintenance_job_decision_actor_is_a_person
                                    references erp.person (person_id) on delete no action,
  decided_at          timestamptz not null,
  recorded_at         timestamptz not null default now(),
  constraint maintenance_job_decision_shape check (
    case kind
      when 'job_reported' then
        state = 'reported' and facility_id is not null and title is not null and description is not null
        and category is not null and priority is not null and technician_id is null and due_on is null
        and resolution is null
      when 'job_assigned' then
        state = 'assigned' and facility_id is null and title is null and description is null and category is null
        and priority is not null and technician_id is not null and due_on is not null and resolution is null
      when 'job_reopened' then
        state = 'assigned' and facility_id is null and title is null and description is null and category is null
        and priority is null and technician_id is null and due_on is not null and resolution is null
        and reason is not null
      when 'job_done' then
        state = 'done' and facility_id is null and title is null and description is null and category is null
        and priority is null and technician_id is null and due_on is null and resolution is not null
      else
        facility_id is null and title is null and description is null and category is null and priority is null
        and technician_id is null and due_on is null and resolution is null
        and state = case kind when 'job_started' then 'in_progress' when 'job_closed' then 'closed' else 'cancelled' end
        and (kind <> 'job_cancelled' or reason is not null)
    end),
  constraint maintenance_job_decision_about unique (decision_id, maintenance_job_id),
  constraint maintenance_job_decision_kind_about unique (decision_id, maintenance_job_id, kind)
);

comment on table erp.maintenance_job_decision is
  'Append-only record of every maintenance job decision (AST-004, AST-005, ADR-0110): reported — where, what and how urgent — assigned to a technician by a day, started, done with what was done, closed, sent back or cancelled; who, when, why.';

create unique index maintenance_job_reported_once on erp.maintenance_job_decision (maintenance_job_id)
  where kind = 'job_reported';
create index ix_maintenance_job_decision_job on erp.maintenance_job_decision (maintenance_job_id, seq);

create or replace function erp.maintenance_job_log_is_append_only()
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
          hint = 'Record a further decision. Who reported a problem, who was sent and what they did is not unmade by deleting the record of it.';
end;
$$;

create trigger maintenance_job_decision_append_only
  before update or delete or truncate on erp.maintenance_job_decision
  for each statement
  execute function erp.maintenance_job_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The job (I-8) — fixed facts from its report, and what its latest decisions put in force
-- ---------------------------------------------------------------------------

create table erp.maintenance_job (
  maintenance_job_id   uuid        primary key,
  facility_id          uuid        not null constraint maintenance_job_facility_exists
                                     references erp.facility (facility_id) on delete no action,
  title                text        not null,
  description          text        not null,
  category             text        not null,
  reported_by          uuid        not null constraint maintenance_job_reported_by_a_person
                                     references erp.person (person_id) on delete no action,
  reported_at          timestamptz not null,
  reported_decision_id uuid        not null,
  reported_kind        text        not null default 'job_reported'
    constraint maintenance_job_reported_kind check (reported_kind = 'job_reported'),
  priority             text        not null,
  technician_id        uuid        constraint maintenance_job_technician_is_a_person
                                     references erp.person (person_id) on delete no action,
  due_on               date,
  -- Who marked it done last, and what they said they did: the closer is never them.
  done_by              uuid        constraint maintenance_job_done_by_a_person
                                     references erp.person (person_id) on delete no action,
  resolution           text,
  state                text        not null,
  as_of_decision_id    uuid        not null constraint maintenance_job_as_of_decision_id_fkey
                                     references erp.maintenance_job_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint maintenance_job_assigned_has_a_technician check (
    state = 'reported' or (state = 'cancelled' and technician_id is null)
    or (technician_id is not null and due_on is not null)),
  constraint maintenance_job_stamp_is_its_decision foreign key (as_of_decision_id, maintenance_job_id)
    references erp.maintenance_job_decision (decision_id, maintenance_job_id),
  constraint maintenance_job_reported_by_its_report foreign key (reported_decision_id, maintenance_job_id, reported_kind)
    references erp.maintenance_job_decision (decision_id, maintenance_job_id, kind)
);

comment on table erp.maintenance_job is
  'A maintenance job (AST-004, AST-005, ADR-0110): as reported — fixed for good — and its priority, technician, due day and state as its latest decisions put them. Closed or cancelled, never deleted.';

create index ix_maintenance_job_facility on erp.maintenance_job (facility_id, state);
create index ix_maintenance_job_technician on erp.maintenance_job (technician_id, state);

create or replace function erp.maintenance_job_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a job is closed or cancelled, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a maintenance job is never deleted: it is closed or cancelled, by a decision'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_never_deleted';
  end if;
  if (new.maintenance_job_id, new.facility_id, new.title, new.description, new.category, new.reported_by,
      new.reported_at, new.reported_decision_id, new.reported_kind)
     is distinct from
     (old.maintenance_job_id, old.facility_id, old.title, old.description, old.category, old.reported_by,
      old.reported_at, old.reported_decision_id, old.reported_kind) then
    raise exception 'a maintenance job is fixed as reported: cancel it and report it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_fixed';
  end if;
  if not (
       (old.state = 'reported' and new.state in ('assigned', 'cancelled'))
    or (old.state = 'assigned' and new.state in ('assigned', 'in_progress', 'done', 'cancelled'))
    or (old.state = 'in_progress' and new.state in ('assigned', 'done', 'cancelled'))
    or (old.state = 'done' and new.state in ('closed', 'assigned'))
    or (new.state = old.state and new.as_of_decision_id = old.as_of_decision_id)) then
    raise exception 'a maintenance job does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_state_moves_forward';
  end if;
  return new;
end;
$$;

create trigger maintenance_job_is_fixed
  before update or delete on erp.maintenance_job
  for each row
  execute function erp.maintenance_job_is_fixed();
create trigger maintenance_job_never_truncated
  before truncate on erp.maintenance_job
  for each statement
  execute function erp.maintenance_job_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_maintenance_job_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_job_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.maintenance_job_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'maintenance_job_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_maintenance_job() to confirm.';
  end if;
end;
$$;

-- A stated reason, trimmed, or NULL; at most 500 characters.
create or replace function erp.maintenance_reason(p_reason text, p_required boolean)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text := nullif(btrim(p_reason), '');
begin
  if v is null and p_required then
    raise exception 'this decision about a maintenance job states why'
      using errcode = 'check_violation', constraint = 'maintenance_job_reason_is_stated';
  end if;
  if length(v) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'maintenance_job_reason_is_canonical';
  end if;
  return v;
end;
$$;

-- The job, under its row lock, or a refusal naming it.
create or replace function erp.lock_maintenance_job(p_maintenance_job_id uuid)
returns erp.maintenance_job
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  j erp.maintenance_job;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id for update;
  if not found then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  return j;
end;
$$;

-- Today in Riyadh: a due day is a calendar day, never the server's UTC one.
create or replace function erp.maintenance_today()
returns date
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (now() at time zone 'Asia/Riyadh')::date;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A problem reported at an open facility, by someone who may report there: what it is, a
-- description, its kind and how urgent it looks to them.
create or replace function erp.report_maintenance_job(
  p_decision_id        uuid,
  p_maintenance_job_id uuid,
  p_facility_id        uuid,
  p_title              text,
  p_description        text,
  p_category           text,
  p_priority           text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_title text := btrim(p_title);
  v_status text;
begin
  if p_facility_id is null then
    raise exception 'a problem is reported where it is: name its facility'
      using errcode = 'not_null_violation', constraint = 'maintenance_job_facility_is_named';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'write', p_facility_id);
  perform erp.assert_maintenance_job_decision_is_new(p_decision_id);

  if p_maintenance_job_id is null then
    raise exception 'a maintenance job is named by its id'
      using errcode = 'not_null_violation', constraint = 'maintenance_job_pkey';
  end if;
  if exists (select 1 from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id) then
    raise exception 'maintenance job % is already reported', p_maintenance_job_id
      using errcode = 'unique_violation', constraint = 'maintenance_job_reported_once';
  end if;
  select f.status into v_status from erp.facility f where f.facility_id = p_facility_id;
  if v_status is null then
    raise exception 'no facility %', p_facility_id
      using errcode = 'no_data_found', constraint = 'facility_exists';
  elsif v_status <> 'open' then
    raise exception 'this facility is closed: no problem is reported there'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_facility_is_open';
  end if;
  if v_title is null or length(v_title) not between 1 and 120 then
    raise exception 'a problem has a title of 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_job_title_is_canonical';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 2000 then
    raise exception 'a problem is described, in at most 2000 characters'
      using errcode = 'check_violation', constraint = 'maintenance_job_description_is_stated';
  end if;
  if p_category is null or p_category not in ('equipment', 'refrigeration', 'electrical', 'plumbing', 'building', 'it',
                                                'vehicle', 'other') then
    raise exception 'a problem is equipment, refrigeration, electrical, plumbing, building, IT, a vehicle or other'
      using errcode = 'check_violation', constraint = 'maintenance_job_category_is_known';
  end if;
  if p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'a priority is low, normal, high or urgent'
      using errcode = 'check_violation', constraint = 'maintenance_job_priority_is_known';
  end if;

  insert into erp.maintenance_job_decision (
    decision_id, kind, maintenance_job_id, state, facility_id, title, description, category, priority, actor_id,
    decided_at
  ) values (
    p_decision_id, 'job_reported', p_maintenance_job_id, 'reported', p_facility_id, v_title, btrim(p_description),
    p_category, p_priority, p_actor_id, p_decided_at
  );
  insert into erp.maintenance_job (
    maintenance_job_id, facility_id, title, description, category, reported_by, reported_at, reported_decision_id,
    priority, state, as_of_decision_id
  ) values (
    p_maintenance_job_id, p_facility_id, v_title, btrim(p_description), p_category, p_actor_id, p_decided_at,
    p_decision_id, p_priority, 'reported', p_decision_id
  );
end;
$$;

-- A job given to a technician, with a priority and a day it is due by, by the supervisor —
-- once reported, or again while it is assigned or in progress. The technician is an active
-- person who may work on the job's facility; the due day is not before today in Riyadh.
create or replace function erp.assign_maintenance_job(
  p_decision_id        uuid,
  p_maintenance_job_id uuid,
  p_technician_id      uuid,
  p_priority           text,
  p_due_on             date,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j erp.maintenance_job;
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
  perform erp.assert_maintenance_job_decision_is_new(p_decision_id);
  j := erp.lock_maintenance_job(p_maintenance_job_id);

  if j.state not in ('reported', 'assigned', 'in_progress') then
    raise exception 'this maintenance job is %: it is not given to anyone now', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_not_assignable';
  end if;
  if p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'a priority is low, normal, high or urgent'
      using errcode = 'check_violation', constraint = 'maintenance_job_priority_is_known';
  end if;
  -- Technicians work organisation-wide (ADR-0110 §2): a role scoped to one facility is not one.
  if p_technician_id is null or not erp.permission_granted(p_technician_id, 'maintenance.work', 'write', null) then
    raise exception 'a job is given to an active technician'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_technician_may_work_there';
  end if;
  if p_due_on is null or p_due_on < erp.maintenance_today() then
    raise exception 'a job is due by a day, not before today'
      using errcode = 'check_violation', constraint = 'maintenance_job_due_on_is_stated';
  end if;
  if j.state <> 'reported' and j.technician_id = p_technician_id and j.priority = p_priority and j.due_on = p_due_on then
    raise exception 'this job is already given to that technician, at that priority, by that day'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_assignment_unchanged';
  end if;

  insert into erp.maintenance_job_decision (
    decision_id, kind, maintenance_job_id, state, priority, technician_id, due_on, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'job_assigned', j.maintenance_job_id, 'assigned', p_priority, p_technician_id, p_due_on,
    erp.maintenance_reason(p_reason, false), p_actor_id, p_decided_at
  );
  update erp.maintenance_job
     set state = 'assigned', priority = p_priority, technician_id = p_technician_id, due_on = p_due_on,
         as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_job_id = j.maintenance_job_id;
end;
$$;

-- The technician the job is given to starts it, or marks it done saying what was done.
create or replace function erp.work_maintenance_job(
  p_decision_id        uuid,
  p_maintenance_job_id uuid,
  p_kind               text,
  p_resolution         text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j        erp.maintenance_job;
  v_state  text;
begin
  if p_kind is null or p_kind not in ('job_started', 'job_done') then
    raise exception 'a technician starts a job or marks it done'
      using errcode = 'check_violation', constraint = 'maintenance_job_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'write', null);
  perform erp.assert_maintenance_job_decision_is_new(p_decision_id);
  j := erp.lock_maintenance_job(p_maintenance_job_id);

  -- Another technician's job is not theirs to see: answered as missing (IAM-006).
  if j.technician_id is distinct from p_actor_id then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  if p_kind = 'job_started' and j.state <> 'assigned' then
    raise exception 'this maintenance job is %: only an assigned job is started', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_not_assigned';
  end if;
  if p_kind = 'job_done' and j.state not in ('assigned', 'in_progress') then
    raise exception 'this maintenance job is %: only a job being worked on is marked done', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_not_in_hand';
  end if;
  if p_kind = 'job_done' and (p_resolution is null or length(btrim(p_resolution)) not between 1 and 2000) then
    raise exception 'a job marked done says what was done, in at most 2000 characters'
      using errcode = 'check_violation', constraint = 'maintenance_job_resolution_is_stated';
  end if;

  v_state := case p_kind when 'job_started' then 'in_progress' else 'done' end;
  insert into erp.maintenance_job_decision (
    decision_id, kind, maintenance_job_id, state, resolution, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, j.maintenance_job_id, v_state,
    case when p_kind = 'job_done' then btrim(p_resolution) end, p_actor_id, p_decided_at
  );
  update erp.maintenance_job
     set state = v_state,
         done_by = case when p_kind = 'job_done' then p_actor_id else done_by end,
         resolution = case when p_kind = 'job_done' then btrim(p_resolution) else resolution end,
         as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_job_id = j.maintenance_job_id;
end;
$$;

-- The supervisor closes a job done by someone else, sends a done job back to its technician by
-- a new day, saying why, or cancels a job not yet done, saying why.
create or replace function erp.decide_maintenance_job(
  p_decision_id        uuid,
  p_maintenance_job_id uuid,
  p_kind               text,
  p_due_on             date,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j        erp.maintenance_job;
  v_reason text;
  v_state  text;
begin
  if p_kind is null or p_kind not in ('job_closed', 'job_reopened', 'job_cancelled') then
    raise exception 'a maintenance job is closed, sent back or cancelled'
      using errcode = 'check_violation', constraint = 'maintenance_job_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
  perform erp.assert_maintenance_job_decision_is_new(p_decision_id);
  v_reason := erp.maintenance_reason(p_reason, p_kind <> 'job_closed');
  j := erp.lock_maintenance_job(p_maintenance_job_id);

  if p_kind in ('job_closed', 'job_reopened') and j.state <> 'done' then
    raise exception 'this maintenance job is %, not done', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_not_done';
  end if;
  if p_kind = 'job_closed' and j.done_by = p_actor_id then
    raise exception 'you did this job: someone else closes it'
      using errcode = 'restrict_violation', constraint = 'maintenance_job_self_close';
  end if;
  if p_kind = 'job_reopened' and (p_due_on is null or p_due_on < erp.maintenance_today()) then
    raise exception 'a job sent back is due by a day, not before today'
      using errcode = 'check_violation', constraint = 'maintenance_job_due_on_is_stated';
  end if;
  if p_kind = 'job_cancelled' and j.state not in ('reported', 'assigned', 'in_progress') then
    raise exception 'this maintenance job is %, and is not cancelled', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_is_finished';
  end if;

  v_state := case p_kind when 'job_closed' then 'closed' when 'job_reopened' then 'assigned' else 'cancelled' end;
  insert into erp.maintenance_job_decision (
    decision_id, kind, maintenance_job_id, state, due_on, reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, j.maintenance_job_id, v_state, case when p_kind = 'job_reopened' then p_due_on end,
    v_reason, p_actor_id, p_decided_at
  );
  update erp.maintenance_job
     set state = v_state,
         due_on = case when p_kind = 'job_reopened' then p_due_on else due_on end,
         as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_job_id = j.maintenance_job_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- One row of a job list, the same shape wherever it is read from.
create or replace function erp.maintenance_job_rows(p_facility_id uuid, p_technician_id uuid, p_state text,
                                                    p_before_seq bigint, p_limit integer)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, facility_name_en text,
  facility_name_ar text, title text, category text, priority text, state text, technician_id uuid,
  technician_name_en text, technician_name_ar text, due_on date, overdue boolean, reported_by uuid,
  reported_at timestamptz
)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select j.maintenance_job_id, d.seq, f.facility_id, f.code, f.name_en, f.name_ar, j.title, j.category, j.priority,
         j.state, j.technician_id, t.full_name_en, t.full_name_ar, j.due_on,
         j.state in ('assigned', 'in_progress') and j.due_on < erp.maintenance_today(), j.reported_by, j.reported_at
    from erp.maintenance_job j
    join erp.maintenance_job_decision d on d.decision_id = j.reported_decision_id
    join erp.facility f on f.facility_id = j.facility_id
    left join erp.person t on t.person_id = j.technician_id
   where (p_facility_id is null or j.facility_id = p_facility_id)
     and (p_technician_id is null or j.technician_id = p_technician_id)
     and (p_state is null or j.state = p_state)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
$$;

create or replace function erp.assert_maintenance_job_page(p_state text, p_limit integer)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_state is not null and p_state not in ('reported', 'assigned', 'in_progress', 'done', 'closed', 'cancelled') then
    raise exception 'a maintenance job is reported, assigned, in progress, done, closed or cancelled'
      using errcode = 'invalid_parameter_value', constraint = 'maintenance_job_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 maintenance jobs'
      using errcode = 'invalid_parameter_value', constraint = 'maintenance_job_page';
  end if;
end;
$$;

-- The jobs at a facility, or organisation-wide for someone who reads there, newest first.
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
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', p_facility_id);
  perform erp.assert_maintenance_job_page(p_state, p_limit);
  return query select * from erp.maintenance_job_rows(p_facility_id, null, p_state, p_before_seq, p_limit);
end;
$$;

-- The jobs given to the technician asking, and no one else's (IAM-006), newest first.
create or replace function erp.my_maintenance_jobs(
  p_actor_id   uuid,
  p_state      text,
  p_before_seq bigint,
  p_limit      integer
)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, facility_name_en text,
  facility_name_ar text, title text, category text, priority text, state text, technician_id uuid,
  technician_name_en text, technician_name_ar text, due_on date, overdue boolean, reported_by uuid,
  reported_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
  perform erp.assert_maintenance_job_page(p_state, p_limit);
  return query select * from erp.maintenance_job_rows(null, p_actor_id, p_state, p_before_seq, p_limit);
end;
$$;

-- One job, whole, with every decision about it: for someone who reads jobs at its facility, or
-- for the technician it is given to. Anyone else is answered as if it did not exist.
create or replace function erp.get_maintenance_job(p_actor_id uuid, p_maintenance_job_id uuid)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, facility_name_en text,
  facility_name_ar text, title text, description text, category text, priority text, state text,
  technician_id uuid, technician_name_en text, technician_name_ar text, due_on date, overdue boolean,
  done_by uuid, resolution text, reported_by uuid, reported_by_name_en text, reported_by_name_ar text,
  reported_at timestamptz, as_of_decision_id uuid, history jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j      erp.maintenance_job;
  v_seen boolean;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  v_seen := found;
  if v_seen and not erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id) then
    -- Not a reader there: the technician it is given to, or nobody.
    perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
    v_seen := j.technician_id = p_actor_id;
  elsif v_seen then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  end if;
  if not v_seen then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;

  return query
  select j.maintenance_job_id, d.seq, f.facility_id, f.code, f.name_en, f.name_ar, j.title, j.description,
         j.category, j.priority, j.state, j.technician_id, t.full_name_en, t.full_name_ar, j.due_on,
         j.state in ('assigned', 'in_progress') and j.due_on < erp.maintenance_today(), j.done_by, j.resolution,
         j.reported_by, r.full_name_en, r.full_name_ar, j.reported_at, j.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'state', h.state, 'priority', h.priority,
                   'technician_id', h.technician_id, 'due_on', h.due_on, 'resolution', h.resolution,
                   'reason', h.reason, 'actor_id', h.actor_id, 'decided_at', h.decided_at)
                 order by h.seq)
            from erp.maintenance_job_decision h where h.maintenance_job_id = j.maintenance_job_id)
    from erp.maintenance_job_decision d
    join erp.facility f on f.facility_id = j.facility_id
    left join erp.person t on t.person_id = j.technician_id
    join erp.person r on r.person_id = j.reported_by
   where d.decision_id = j.reported_decision_id;
end;
$$;

-- Who a job may be given to: active people holding maintenance.work write, for the supervisor.
create or replace function erp.maintenance_technicians(p_actor_id uuid)
returns table (person_id uuid, employee_number text, full_name_en text, full_name_ar text, open_jobs bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
  return query
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar,
         (select count(*) from erp.maintenance_job j
           where j.technician_id = p.person_id and j.state in ('assigned', 'in_progress'))
    from erp.person p
   where p.status = 'active' and erp.permission_granted(p.person_id, 'maintenance.work', 'write', null)
   order by p.full_name_en, p.person_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capabilities (CAP-P01) — registered here, and hidden — and the two roles
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('maintenance.jobs', 'Maintenance jobs', 'أعمال الصيانة',
   array['AST-004', 'AST-005', 'EMP-009', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00'),
  ('maintenance.work', 'Maintenance work (technicians)', 'أعمال الفنيين',
   array['AST-004', 'AST-005', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- The maintenance supervisor (ADR-0110 §2): a role of its own, organisation-wide,
-- that assigns, sends back, closes and cancels; and the technician, who sees and works only
-- the jobs given to them. A real database needs both as much as the administrator.
insert into erp.role (role_key, name_en, name_ar, protected, created_at) values
  ('maintenance_supervisor', 'Maintenance supervisor', 'مشرف الصيانة', false, timestamptz '2026-12-16 00:00:00+00'),
  ('technician',             'Technician',             'فني صيانة',    false, timestamptz '2026-12-16 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator',          'maintenance.jobs', 'read'),
  ('administrator',          'maintenance.jobs', 'write'),
  ('administrator',          'maintenance.jobs', 'approve'),
  ('maintenance_supervisor', 'maintenance.jobs', 'read'),
  ('maintenance_supervisor', 'maintenance.jobs', 'write'),
  ('maintenance_supervisor', 'maintenance.jobs', 'approve'),
  ('technician',             'maintenance.work', 'read'),
  ('technician',             'maintenance.work', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.report_maintenance_job(uuid, uuid, uuid, text, text, text, text, uuid, timestamptz),
  erp.assign_maintenance_job(uuid, uuid, uuid, text, date, text, uuid, timestamptz),
  erp.work_maintenance_job(uuid, uuid, text, text, uuid, timestamptz),
  erp.decide_maintenance_job(uuid, uuid, text, date, text, uuid, timestamptz),
  erp.maintenance_jobs(uuid, uuid, text, bigint, integer),
  erp.my_maintenance_jobs(uuid, text, bigint, integer),
  erp.get_maintenance_job(uuid, uuid),
  erp.maintenance_technicians(uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['maintenance_job_decision', 'maintenance_job'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

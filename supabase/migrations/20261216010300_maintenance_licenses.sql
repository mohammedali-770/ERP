-- 0103 · Licenses and documents — what a facility must hold, when it runs out, and its renewal job
--
-- Requirements: AST-004 · AST-006 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0111 · ADR-0112 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 8, gap 29. A license is a paper a facility must hold — a trade or municipality license,
-- a civil defence certificate, a health certificate, an insurance policy — with its number, who
-- issued it, and the day it runs out. Some days before that day, its renewal is raised as a job,
-- reported and waiting for the supervisor to give it out, the way a due schedule's is (ADR-0111
-- §1, the owner's answer of 2026-12-17): swept when maintenance is read, never on a timer.
--
-- EVERY STEP IS A DECISION (I-6, I-8): a license set (recorded, changed or renewed with its new
-- expiry), its renewal raised, and its retirement are rows of erp.maintenance_license_decision,
-- each stating the license whole; erp.maintenance_license is the latest. A renewal is raised once
-- per expiry: entering the renewed license's new expiry starts the count again.
--
-- WHO: as schedules (ADR-0111 §2) — the maintenance supervisor sets and retires a license at its
-- facility (maintenance.jobs approve); whoever reads jobs at a facility reads its licenses.
--
-- SCANNED COPIES are not in this migration: whether a license keeps a copy is put to the owner
-- (2026-12-17), and a copy would be a record beside these, as a delivery photo is (ADR-0054).
--
-- Hidden until UAT (CAP-P02), under 0100's capability.

-- ---------------------------------------------------------------------------
-- The decision log
-- ---------------------------------------------------------------------------

create table erp.maintenance_license_decision (
  decision_id            uuid        primary key,
  seq                    bigint      generated always as identity constraint maintenance_license_decision_seq_key unique,
  kind                   text        not null
    constraint maintenance_license_decision_kind_is_known
    check (kind in ('license_set', 'license_renewal_raised', 'license_retired')),
  maintenance_license_id uuid        not null,
  -- THE LICENSE AS IT STANDS after this decision, on every row.
  facility_id            uuid        not null constraint maintenance_license_decision_facility_exists
                                       references erp.facility (facility_id) on delete no action,
  license_kind           text        not null constraint maintenance_license_kind_is_known
    check (license_kind in ('trade', 'municipality', 'civil_defence', 'health', 'insurance', 'other')),
  title                  text        not null constraint maintenance_license_title_is_canonical
                                       check (title = btrim(title) and length(title) between 1 and 120),
  license_number         text        constraint maintenance_license_number_is_canonical
                                       check (license_number = btrim(license_number) and length(license_number) between 1 and 64),
  issuer                 text        constraint maintenance_license_issuer_is_canonical
                                       check (issuer = btrim(issuer) and length(issuer) between 1 and 120),
  issued_on              date,
  expires_on             date        not null,
  renew_lead_days        integer     not null constraint maintenance_license_renew_lead_days_in_range
                                       check (renew_lead_days between 0 and 365),
  status                 text        not null constraint maintenance_license_status_is_known
                                       check (status in ('active', 'retired')),
  set_by                 uuid        not null constraint maintenance_license_decision_set_by_a_person
                                       references erp.person (person_id) on delete no action,
  maintenance_job_id     uuid        constraint maintenance_license_decision_job_exists
                                       references erp.maintenance_job (maintenance_job_id) on delete no action,
  raised_for             date,
  reason                 text        constraint maintenance_license_reason_is_canonical
                                       check (length(btrim(reason)) between 1 and 500),
  actor_id               uuid        not null constraint maintenance_license_decision_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  decided_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint maintenance_license_issued_before_expiry check (issued_on is null or issued_on <= expires_on),
  constraint maintenance_license_decision_shape check (
    case kind
      when 'license_set' then
        status = 'active' and maintenance_job_id is null and raised_for is null and set_by = actor_id
      when 'license_renewal_raised' then
        status = 'active' and maintenance_job_id is not null and raised_for = expires_on and reason is null
      else
        status = 'retired' and maintenance_job_id is null and raised_for is null and reason is not null
    end),
  constraint maintenance_license_decision_about unique (decision_id, maintenance_license_id)
);

comment on table erp.maintenance_license_decision is
  'Append-only record of every license decision (AST-004, ADR-0112): set — what, where, its number, issuer and expiry, and how far ahead its renewal is raised — its renewal raised as a job, or retired; who, when, why. Each row states the whole license as it then stood.';

create index ix_maintenance_license_decision_license on erp.maintenance_license_decision (maintenance_license_id, seq);
create unique index maintenance_license_raises_a_job_once on erp.maintenance_license_decision (maintenance_job_id)
  where maintenance_job_id is not null;
create unique index maintenance_license_renewal_once_per_expiry on erp.maintenance_license_decision (maintenance_license_id, raised_for)
  where kind = 'license_renewal_raised';

create or replace function erp.maintenance_license_log_is_append_only()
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
          hint = 'Record a further decision. What a license said, and which renewals it raised, is not unmade by deleting the record of it.';
end;
$$;

create trigger maintenance_license_decision_append_only
  before update or delete or truncate on erp.maintenance_license_decision
  for each statement
  execute function erp.maintenance_license_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The license (I-8) — what its latest decision states
-- ---------------------------------------------------------------------------

create table erp.maintenance_license (
  maintenance_license_id uuid        primary key,
  facility_id            uuid        not null constraint maintenance_license_facility_exists
                                       references erp.facility (facility_id) on delete no action,
  license_kind           text        not null,
  title                  text        not null,
  license_number         text,
  issuer                 text,
  issued_on              date,
  expires_on             date        not null,
  renew_lead_days        integer     not null,
  status                 text        not null,
  set_by                 uuid        not null constraint maintenance_license_set_by_a_person
                                       references erp.person (person_id) on delete no action,
  -- The expiry whose renewal was last raised, and its job: null until one is.
  renewal_raised_for     date,
  renewal_job_id         uuid        constraint maintenance_license_renewal_job_exists
                                       references erp.maintenance_job (maintenance_job_id) on delete no action,
  as_of_decision_id      uuid        not null constraint maintenance_license_as_of_decision_id_fkey
                                       references erp.maintenance_license_decision (decision_id),
  updated_at             timestamptz not null default now(),
  constraint maintenance_license_stamp_is_its_decision foreign key (as_of_decision_id, maintenance_license_id)
    references erp.maintenance_license_decision (decision_id, maintenance_license_id)
);

comment on table erp.maintenance_license is
  'A license or certificate a facility holds (AST-004, ADR-0112) as its latest decision states it: at one facility for good, when it runs out, and the expiry whose renewal was last raised. Retired, never deleted.';

create index ix_maintenance_license_due on erp.maintenance_license (status, expires_on);
create index ix_maintenance_license_facility on erp.maintenance_license (facility_id);

create or replace function erp.maintenance_license_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a license is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a license is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_never_deleted';
  end if;
  if new.maintenance_license_id is distinct from old.maintenance_license_id
     or new.facility_id is distinct from old.facility_id then
    raise exception 'a license stays at its facility: retire it and record another'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired license stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger maintenance_license_is_kept
  before update or delete on erp.maintenance_license
  for each row
  execute function erp.maintenance_license_is_kept();
create trigger maintenance_license_never_truncated
  before truncate on erp.maintenance_license
  for each statement
  execute function erp.maintenance_license_is_kept();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_maintenance_license_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_license_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.maintenance_license_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'maintenance_license_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_maintenance_license() to confirm.';
  end if;
end;
$$;

-- A renewal job's title: "Renew: " and the license's title, within a job title's 120 characters.
create or replace function erp.maintenance_license_job_title(p_title text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select left('Renew: ' || p_title, 120);
$$;

-- A renewal job's description: what is renewed, its number and issuer where known, and its expiry.
create or replace function erp.maintenance_license_job_description(l erp.maintenance_license)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select left('Renew ' || l.title
              || coalesce(', number ' || l.license_number, '')
              || coalesce(', issued by ' || l.issuer, '')
              || '. It runs out on ' || to_char(l.expires_on, 'YYYY-MM-DD') || '.', 2000);
$$;

-- ---------------------------------------------------------------------------
-- The sweep (ADR-0111 §1), now raising license renewals too — still granted to nobody
-- ---------------------------------------------------------------------------

-- 0102's sweep, whole, with a second loop: maintenance's reads already call it, under the one
-- lock, so a renewal falls due exactly as a schedule does.
create or replace function erp.sweep_maintenance_schedules()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s       erp.maintenance_schedule;
  l       erp.maintenance_license;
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
  -- 0103: a license whose renewal falls due raises its renewal job, once per expiry (ADR-0112).
  for l in
    select x.*
      from erp.maintenance_license x
      join erp.facility f on f.facility_id = x.facility_id
     where x.status = 'active' and f.status = 'open' and x.expires_on - x.renew_lead_days <= v_today
       -- Once per expiry, asked of the log, not of the last one raised: an expiry moved A to B and
       -- back to A has already had A's renewal, and raising it again would break the unique index
       -- below for every read that sweeps (found in review).
       and not exists (
             select 1 from erp.maintenance_license_decision r
              where r.maintenance_license_id = x.maintenance_license_id and r.kind = 'license_renewal_raised'
                and r.raised_for = x.expires_on)
     order by x.expires_on, x.maintenance_license_id
       for update of x
  loop
    v_job := gen_random_uuid();
    v_jd := gen_random_uuid();
    v_sd := gen_random_uuid();

    insert into erp.maintenance_job_decision (
      decision_id, kind, maintenance_job_id, state, facility_id, title, description, category, priority, actor_id,
      decided_at
    ) values (
      v_jd, 'job_reported', v_job, 'reported', l.facility_id, erp.maintenance_license_job_title(l.title),
      erp.maintenance_license_job_description(l), 'other',
      case when l.expires_on < v_today then 'urgent' else 'high' end, l.set_by, now()
    );
    insert into erp.maintenance_job (
      maintenance_job_id, facility_id, title, description, category, reported_by, reported_at, reported_decision_id,
      priority, state, as_of_decision_id
    ) values (
      v_job, l.facility_id, erp.maintenance_license_job_title(l.title), erp.maintenance_license_job_description(l),
      'other', l.set_by, now(), v_jd, case when l.expires_on < v_today then 'urgent' else 'high' end, 'reported', v_jd
    );

    insert into erp.maintenance_license_decision (
      decision_id, kind, maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on,
      expires_on, renew_lead_days, status, set_by, maintenance_job_id, raised_for, actor_id, decided_at
    ) values (
      v_sd, 'license_renewal_raised', l.maintenance_license_id, l.facility_id, l.license_kind, l.title, l.license_number,
      l.issuer, l.issued_on, l.expires_on, l.renew_lead_days, 'active', l.set_by, v_job, l.expires_on, l.set_by, now()
    );
    update erp.maintenance_license
       set renewal_raised_for = l.expires_on, renewal_job_id = v_job, as_of_decision_id = v_sd, updated_at = now()
     where maintenance_license_id = l.maintenance_license_id;
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;


-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04)
-- ---------------------------------------------------------------------------

-- A license recorded, changed or renewed by the supervisor, against the decision they read: null
-- for one not recorded yet. Its facility is named once and kept. A renewal is a set with its new
-- expiry; once that expiry is later than the one last raised, its renewal is counted afresh.
create or replace function erp.set_maintenance_license(
  p_decision_id            uuid,
  p_maintenance_license_id uuid,
  p_facility_id            uuid,
  p_license_kind           text,
  p_title                  text,
  p_license_number         text,
  p_issuer                 text,
  p_issued_on              date,
  p_expires_on             date,
  p_renew_lead_days        integer,
  p_expected_decision_id   uuid,
  p_reason                 text,
  p_actor_id               uuid,
  p_decided_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l        erp.maintenance_license;
  v_title  text := btrim(p_title);
  v_number text := nullif(btrim(p_license_number), '');
  v_issuer text := nullif(btrim(p_issuer), '');
  v_status text;
begin
  if p_facility_id is null then
    raise exception 'a license is kept where it hangs: name its facility'
      using errcode = 'not_null_violation', constraint = 'maintenance_license_facility_is_named';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', p_facility_id);
  perform erp.assert_maintenance_license_decision_is_new(p_decision_id);
  if p_maintenance_license_id is null then
    raise exception 'a license is named by its id'
      using errcode = 'not_null_violation', constraint = 'maintenance_license_pkey';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_license:' || p_maintenance_license_id::text, 0));
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id for update;
  if (l.maintenance_license_id is null and p_expected_decision_id is not null)
     or l.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this license has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_stale';
  end if;
  if l.status = 'retired' then
    raise exception 'a retired license stays retired: record another'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_retired_is_final';
  end if;
  if l.maintenance_license_id is not null and l.facility_id <> p_facility_id then
    raise exception 'a license stays at its facility: retire it and record another'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_fixed';
  end if;

  select f.status into v_status from erp.facility f where f.facility_id = p_facility_id;
  if v_status is null then
    raise exception 'no facility %', p_facility_id
      using errcode = 'no_data_found', constraint = 'facility_exists';
  elsif v_status <> 'open' then
    raise exception 'this facility is closed: no license is kept there'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_facility_is_open';
  end if;
  if p_license_kind is null or p_license_kind not in ('trade', 'municipality', 'civil_defence', 'health', 'insurance', 'other') then
    raise exception 'a license is a trade, municipality, civil defence, health or insurance paper, or other'
      using errcode = 'check_violation', constraint = 'maintenance_license_kind_is_known';
  end if;
  if v_title is null or length(v_title) not between 1 and 120 then
    raise exception 'a license has a title of 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_license_title_is_canonical';
  end if;
  if length(v_number) > 64 then
    raise exception 'a license number is at most 64 characters'
      using errcode = 'check_violation', constraint = 'maintenance_license_number_is_canonical';
  end if;
  if length(v_issuer) > 120 then
    raise exception 'who issued a license is at most 120 characters'
      using errcode = 'check_violation', constraint = 'maintenance_license_issuer_is_canonical';
  end if;
  if p_expires_on is null then
    raise exception 'a license runs out on a day: state it'
      using errcode = 'check_violation', constraint = 'maintenance_license_expires_on_is_stated';
  end if;
  if p_issued_on is not null and (p_issued_on > p_expires_on or p_issued_on > erp.maintenance_today()) then
    raise exception 'a license is issued before it runs out, and not after today'
      using errcode = 'check_violation', constraint = 'maintenance_license_issued_before_expiry';
  end if;
  if p_renew_lead_days is null or p_renew_lead_days not between 0 and 365 then
    raise exception 'a renewal is raised 0 to 365 days before the license runs out'
      using errcode = 'check_violation', constraint = 'maintenance_license_renew_lead_days_in_range';
  end if;

  insert into erp.maintenance_license_decision (
    decision_id, kind, maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on,
    expires_on, renew_lead_days, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'license_set', p_maintenance_license_id, p_facility_id, p_license_kind, v_title, v_number, v_issuer,
    p_issued_on, p_expires_on, p_renew_lead_days, 'active', p_actor_id, erp.maintenance_reason(p_reason, false),
    p_actor_id, p_decided_at
  );
  if l.maintenance_license_id is null then
    insert into erp.maintenance_license (
      maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on, expires_on,
      renew_lead_days, status, set_by, as_of_decision_id
    ) values (
      p_maintenance_license_id, p_facility_id, p_license_kind, v_title, v_number, v_issuer, p_issued_on, p_expires_on,
      p_renew_lead_days, 'active', p_actor_id, p_decision_id
    );
  else
    -- The renewal last raised stays on record: it is raised again only for another expiry.
    update erp.maintenance_license
       set license_kind = p_license_kind, title = v_title, license_number = v_number, issuer = v_issuer,
           issued_on = p_issued_on, expires_on = p_expires_on, renew_lead_days = p_renew_lead_days, set_by = p_actor_id,
           as_of_decision_id = p_decision_id, updated_at = now()
     where maintenance_license_id = p_maintenance_license_id;
  end if;
end;
$$;

-- A license retired by the supervisor, against the decision they read, saying why. A renewal job
-- it raised stands.
create or replace function erp.retire_maintenance_license(
  p_decision_id            uuid,
  p_maintenance_license_id uuid,
  p_expected_decision_id   uuid,
  p_reason                 text,
  p_actor_id               uuid,
  p_decided_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l erp.maintenance_license;
begin
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no license %', p_maintenance_license_id
      using errcode = 'no_data_found', constraint = 'maintenance_license_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', l.facility_id);
  perform erp.assert_maintenance_license_decision_is_new(p_decision_id);
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id for update;
  if l.status = 'retired' then
    raise exception 'a retired license stays retired'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_retired_is_final';
  end if;
  if l.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this license has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_stale';
  end if;

  insert into erp.maintenance_license_decision (
    decision_id, kind, maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on,
    expires_on, renew_lead_days, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'license_retired', l.maintenance_license_id, l.facility_id, l.license_kind, l.title, l.license_number,
    l.issuer, l.issued_on, l.expires_on, l.renew_lead_days, 'retired', l.set_by, erp.maintenance_reason(p_reason, true),
    p_actor_id, p_decided_at
  );
  update erp.maintenance_license
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where maintenance_license_id = l.maintenance_license_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — each sweeps first
-- ---------------------------------------------------------------------------

-- The licenses at a facility, or organisation-wide, for someone who reads jobs there: soonest to
-- run out first, each saying whether it has run out and the renewal job last raised, with its state.
create or replace function erp.maintenance_licenses(p_actor_id uuid, p_facility_id uuid)
returns table (
  maintenance_license_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  license_kind text, title text, license_number text, issuer text, expires_on date, renew_lead_days integer,
  status text, expired boolean, renewal_raised_for date, renewal_job_id uuid, renewal_job_state text,
  as_of_decision_id uuid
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
  select l.maintenance_license_id, f.facility_id, f.code, f.name_en, f.name_ar, l.license_kind, l.title, l.license_number,
         l.issuer, l.expires_on, l.renew_lead_days, l.status, l.expires_on < erp.maintenance_today(),
         l.renewal_raised_for, l.renewal_job_id, j.state, l.as_of_decision_id
    from erp.maintenance_license l
    join erp.facility f on f.facility_id = l.facility_id
    left join erp.maintenance_job j on j.maintenance_job_id = l.renewal_job_id
   where p_facility_id is null or l.facility_id = p_facility_id
   order by l.status, l.expires_on, l.title;
end;
$$;

-- One license whole, with every decision about it, each stating the license as it then stood, for
-- someone who reads jobs at its facility. Anyone else is answered as if it did not exist.
create or replace function erp.get_maintenance_license(p_actor_id uuid, p_maintenance_license_id uuid)
returns table (
  maintenance_license_id uuid, facility_id uuid, facility_code text, facility_name_en text, facility_name_ar text,
  license_kind text, title text, license_number text, issuer text, issued_on date, expires_on date,
  renew_lead_days integer, status text, expired boolean, set_by uuid, renewal_raised_for date, renewal_job_id uuid,
  as_of_decision_id uuid, history jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_facility uuid;
begin
  select x.facility_id into v_facility from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id;
  if v_facility is null then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no license %', p_maintenance_license_id
      using errcode = 'no_data_found', constraint = 'maintenance_license_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', v_facility);
  perform erp.sweep_maintenance_schedules();

  return query
  select l.maintenance_license_id, f.facility_id, f.code, f.name_en, f.name_ar, l.license_kind, l.title, l.license_number,
         l.issuer, l.issued_on, l.expires_on, l.renew_lead_days, l.status, l.expires_on < erp.maintenance_today(),
         l.set_by, l.renewal_raised_for, l.renewal_job_id, l.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'license_kind', h.license_kind, 'title', h.title,
                   'license_number', h.license_number, 'issuer', h.issuer, 'issued_on', h.issued_on,
                   'expires_on', h.expires_on, 'renew_lead_days', h.renew_lead_days,
                   'maintenance_job_id', h.maintenance_job_id, 'raised_for', h.raised_for, 'reason', h.reason,
                   'actor_id', h.actor_id, 'decided_at', h.decided_at)
                 order by h.seq)
            from erp.maintenance_license_decision h where h.maintenance_license_id = l.maintenance_license_id)
    from erp.maintenance_license l
    join erp.facility f on f.facility_id = l.facility_id
   where l.maintenance_license_id = p_maintenance_license_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_maintenance_license(uuid, uuid, uuid, text, text, text, text, date, date, integer, uuid, text, uuid, timestamptz),
  erp.retire_maintenance_license(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.maintenance_licenses(uuid, uuid),
  erp.get_maintenance_license(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['maintenance_license_decision', 'maintenance_license'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

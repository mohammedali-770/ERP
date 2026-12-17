-- 0231 · A company-wide calendar
--
-- Requirements: SUP-007 · IAM-006 · CAP-P01 · CAP-P07 · PRG-014
-- ADR-0104's C1 addendum · invariants I-7, I-8
--
-- The owner answered C1 on 2026-12-17: add a company-wide calendar, beside the private, team and
-- invited entries 0095 built. An entry may now be made COMPANY-WIDE:
--
--   * everyone who may read the calendar where they work reads it, as they read their own entries;
--   * only someone holding the new right people.company_calendar's write, organisation-wide,
--     makes one, as teams are a right of their own (T1) and are kept organisation-wide. The
--     administrator holds it and may tick it for any role on the roles screen;
--   * it is company-wide from when it is made, and never becomes or stops being so, as an entry's
--     team is fixed when made (0095); it shares with no team, since the company holds every team;
--   * everything else is 0095's: one owner changes, invites to and cancels it; people may still be
--     invited, and answer;
--   * the bell is unchanged: a company-wide entry tells nobody for being company-wide, as a team an
--     entry is shared with is not told (0096; ADR-0104 C2 is still to be asked).
--
-- people.company_calendar depends on people.calendar (CAP-P07), and SHIPS HIDDEN, as every
-- module's capability does.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('people.company_calendar', 'Company calendar', 'تقويم الشركة',
   array['SUP-007', 'PRG-014'], false, timestamptz '2026-12-18 00:00:00+00');

insert into erp.capability_depends_on (capability_key, depends_on_key) values
  ('people.company_calendar', 'people.calendar');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'people.company_calendar', 'read'),
  ('administrator', 'people.company_calendar', 'write');

-- ---------------------------------------------------------------------------
-- Company-wide, on the log and the entry. A constant default rewrites no row and fires no trigger.
-- ---------------------------------------------------------------------------

alter table erp.calendar_decision
  add column company boolean not null default false,
  add constraint calendar_decision_company_when_made check (not company or kind = 'made'),
  add constraint calendar_decision_company_shares_no_team check (not company or team_id is null);

comment on column erp.calendar_decision.company is
  'Stated when an entry is made: whether everyone who may read the calendar reads it (0231, C1).';

alter table erp.calendar_entry
  add column company boolean not null default false,
  add constraint calendar_entry_company_shares_no_team check (not company or team_id is null);

comment on column erp.calendar_entry.company is
  'Whether the entry is company-wide: read by everyone who may read the calendar (0231, C1). Fixed when made.';

-- Who made an entry, when, from where, for which team and whether company-wide is fixed.
create or replace function erp.calendar_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an entry is cancelled, and an invitation taken off, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception '% is never deleted: an entry is cancelled, and an invitation taken off, by a decision', tg_table_name
      using errcode = 'restrict_violation', constraint = 'calendar_never_deleted';
  end if;
  if tg_table_name = 'calendar_entry' then
    if (new.entry_id, new.owner_id, new.made_at, new.facility_id, new.team_id, new.company)
       is distinct from (old.entry_id, old.owner_id, old.made_at, old.facility_id, old.team_id, old.company) then
      raise exception 'who made an entry, when, where, for which team and whether company-wide, is written once'
        using errcode = 'restrict_violation', constraint = 'calendar_entry_fixed';
    end if;
    if old.status = 'cancelled' then
      raise exception 'a cancelled entry stays cancelled'
        using errcode = 'restrict_violation', constraint = 'calendar_entry_cancelled_is_final';
    end if;
  elsif (new.entry_id, new.person_id) is distinct from (old.entry_id, old.person_id) then
    raise exception 'an invitation stays its entry''s and its person''s'
      using errcode = 'restrict_violation', constraint = 'calendar_invitation_fixed';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who reads an entry: 0095's three, and a company-wide entry to everyone. Every read route has
-- already asked people.calendar's read where the person works.
-- ---------------------------------------------------------------------------

create or replace function erp.calendar_entry_is_open_to(p_person_id uuid, e erp.calendar_entry)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select e.company
      or e.owner_id = p_person_id
      or exists (select 1 from erp.calendar_invitation i
                  where i.entry_id = e.entry_id and i.person_id = p_person_id and i.status = 'invited')
      or (e.team_id is not null and exists (
            select 1 from erp.team_member tm
             where tm.team_id = e.team_id and tm.person_id = p_person_id and tm.status = 'member'));
$$;

create or replace function erp.calendar_entries_open_to(p_person_id uuid)
returns setof uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select e.entry_id from erp.calendar_entry e where e.owner_id = p_person_id
  union
  select i.entry_id from erp.calendar_invitation i where i.person_id = p_person_id and i.status = 'invited'
  union
  select e.entry_id
    from erp.team_member tm
    join erp.calendar_entry e on e.team_id = tm.team_id
   where tm.person_id = p_person_id and tm.status = 'member'
  union
  select e.entry_id from erp.calendar_entry e where e.company;
$$;

create index ix_calendar_entry_company on erp.calendar_entry (entry_id) where company and status = 'active';

-- ---------------------------------------------------------------------------
-- Making an entry states whether it is company-wide. 0095's signature is dropped, so no caller
-- makes an entry without saying.
-- ---------------------------------------------------------------------------

drop function erp.make_calendar_entry(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, date, date,
                                      uuid, uuid[], uuid, uuid, timestamptz);

create or replace function erp.make_calendar_entry(
  p_decision_id uuid,
  p_entry_id    uuid,
  p_title       text,
  p_notes       text,
  p_place       text,
  p_all_day     boolean,
  p_starts_at   timestamptz,
  p_ends_at     timestamptz,
  p_first_day   date,
  p_last_day    date,
  p_team_id     uuid,
  p_company     boolean,
  p_invitees    uuid[],
  p_actor_id    uuid,
  p_facility_id uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_place text := nullif(btrim(coalesce(p_place, '')), '');
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  if p_company is null then
    raise exception 'an entry states whether it is company-wide'
      using errcode = 'not_null_violation', constraint = 'calendar_entry_company_is_stated';
  end if;
  if p_company then
    perform erp.assert_permitted(p_actor_id, 'people.company_calendar', 'write', null);
  end if;
  perform erp.assert_calendar_decision_is_new(p_decision_id);

  if p_entry_id is null then
    raise exception 'an entry is named by its id'
      using errcode = 'not_null_violation', constraint = 'calendar_entry_pkey';
  end if;
  if exists (select 1 from erp.calendar_entry e where e.entry_id = p_entry_id) then
    raise exception 'entry % is already made', p_entry_id
      using errcode = 'unique_violation', constraint = 'calendar_entry_made_once';
  end if;
  perform erp.assert_calendar_what_and_when(p_title, v_notes, v_place, p_all_day, p_starts_at, p_ends_at, p_first_day, p_last_day);
  perform erp.assert_calendar_invitees(p_invitees, p_actor_id, true);
  if p_company and p_team_id is not null then
    raise exception 'a company-wide entry is shared with no team: the company holds every one'
      using errcode = 'check_violation', constraint = 'calendar_entry_company_shares_no_team';
  end if;
  if p_team_id is not null then
    -- The team's share lock: a member removed while the entry is made is either still in or
    -- already out, never half (0093's lesson for team conversations).
    perform 1 from erp.team t where t.team_id = p_team_id and t.status = 'active' for share;
    if not found or not exists (
         select 1 from erp.team_member tm
          where tm.team_id = p_team_id and tm.person_id = p_actor_id and tm.status = 'member') then
      raise exception 'an entry is shared only with an active team its owner belongs to'
        using errcode = 'restrict_violation', constraint = 'calendar_team_is_the_owners';
    end if;
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, title, notes, place, all_day, starts_at, ends_at,
                                     first_day, last_day, team_id, company, person_ids, facility_id, actor_id, decided_at)
  values (p_decision_id, 'made', p_entry_id, btrim(p_title), v_notes, v_place, p_all_day, p_starts_at, p_ends_at,
          p_first_day, p_last_day, p_team_id, p_company, p_invitees, p_facility_id, p_actor_id, p_decided_at);
  insert into erp.calendar_entry (entry_id, owner_id, made_at, facility_id, team_id, company, title, notes, place, all_day,
                                  starts_at, ends_at, first_day, last_day, as_of_decision_id)
  values (p_entry_id, p_actor_id, p_decided_at, p_facility_id, p_team_id, p_company, btrim(p_title), v_notes, v_place,
          p_all_day, p_starts_at, p_ends_at, p_first_day, p_last_day, p_decision_id);
  insert into erp.calendar_invitation (entry_id, person_id, as_of_decision_id)
  select p_entry_id, x, p_decision_id from unnest(p_invitees) x;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads say whether an entry is company-wide, and whether the asker may make one
-- ---------------------------------------------------------------------------

create or replace function erp.calendar_row(e erp.calendar_entry, p_actor_id uuid)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'entry_id', e.entry_id, 'title', e.title, 'place', e.place, 'all_day', e.all_day,
    'starts_at', e.starts_at, 'ends_at', e.ends_at, 'first_day', e.first_day, 'last_day', e.last_day,
    'status', e.status,
    'owner_id', e.owner_id, 'owner_name_en', ow.full_name_en, 'owner_name_ar', ow.full_name_ar,
    'team_id', e.team_id, 'team_name_en', t.name_en, 'team_name_ar', t.name_ar,
    'company', e.company,
    'mine', e.owner_id = p_actor_id,
    'my_answer', (select i.answer from erp.calendar_invitation i
                   where i.entry_id = e.entry_id and i.person_id = p_actor_id and i.status = 'invited'),
    'invited', (select count(*) from erp.calendar_invitation i where i.entry_id = e.entry_id and i.status = 'invited'),
    'as_of_decision_id', e.as_of_decision_id)
  from erp.person ow
  left join erp.team t on t.team_id = e.team_id
  where ow.person_id = e.owner_id
$$;

-- Who an entry may be shared with, and whether the asker may make it company-wide: the
-- company calendar's write organisation-wide, as make_calendar_entry() asks it.
create or replace function erp.calendar_people(p_actor_id uuid, p_facility_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  return jsonb_build_object(
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
               'person_id', p.person_id, 'employee_number', p.employee_number,
               'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar)
             order by lower(p.full_name_en), p.person_id)
        from erp.person p where p.status = 'active' and p.person_id <> p_actor_id), '[]'::jsonb),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object('team_id', t.team_id, 'name_en', t.name_en, 'name_ar', t.name_ar)
             order by lower(t.name_en), t.team_id)
        from erp.team t
        join erp.team_member tm on tm.team_id = t.team_id
       where t.status = 'active' and tm.person_id = p_actor_id and tm.status = 'member'), '[]'::jsonb),
    'company', erp.capability_state_for('people.company_calendar', null) <> 'hidden'
               and erp.permission_granted(p_actor_id, 'people.company_calendar', 'write', null));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.make_calendar_entry(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, date, date, uuid, boolean,
                          uuid[], uuid, uuid, timestamptz)
to erp_app;

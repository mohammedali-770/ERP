-- 0095 · Calendar — private and shared entries, and invitations a person answers
--
-- Requirements: SUP-007 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0104 (proposed) · invariants I-1, I-7, I-8
--
-- The feature-gap plan's Wave 7, step 4: a calendar with private and shared entries and
-- invitations (gap 32). In the warehouse a meeting, a visit or an inspection was agreed in a
-- WhatsApp group; who was asked, and whether they said they would come, was never written down.
--
-- AN ENTRY HAS ONE OWNER. Whoever makes it owns it: only they change it, invite to it and cancel
-- it. It is either timed (a start and an end, at most 7 days apart) or all-day (a first and a last
-- calendar day, at most 31 days, read in Riyadh as every report's day is).
--
-- WHO READS IT (ADR-0104, C1 as recommended pending the owner's answer):
--   * private: no team and nobody invited; its owner alone reads it;
--   * shared with a team: the team's members as they stand read it, as a team conversation is
--     read (0090); someone who leaves the team no longer does. Only a team the owner belongs to,
--     chosen when the entry is made, and never changed;
--   * invited: each person invited, until they are taken off, reads it and answers it, accepted
--     or declined, and may change their answer while it stands.
-- Anyone else is told it is missing, as every record a person may not open.
--
-- WHAT MOVES. Its words and its time change by a decision of its owner, stated against the stamp
-- they read; a change leaves every answer as it was (the bell tells whoever is invited). An
-- invitation is never deleted: a person taken off is marked so, and may be invited again, answering
-- afresh. A cancelled entry stays cancelled (I-7, I-8).
--
-- THE BELL. Nothing here reaches the bell yet: the next migration does, with references only.
--
-- people.calendar SHIPS HIDDEN, as every module's capability does.

-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The calendar log — append-only
-- ---------------------------------------------------------------------------

create table erp.calendar_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint calendar_decision_seq_key unique,
  kind         text        not null
    constraint calendar_decision_kind_is_known
      check (kind in ('made', 'changed', 'invited', 'uninvited', 'answered', 'cancelled')),
  -- B-11: never nulled; an entry is never deleted. Minted by the console when it is made.
  entry_id     uuid        not null,
  -- What and when: stated whole when made and when changed, empty otherwise.
  title        text,
  notes        text,
  place        text,
  all_day      boolean,
  starts_at    timestamptz,
  ends_at      timestamptz,
  first_day    date,
  last_day     date,
  -- The team it is shared with: stated only when made, and only if it is.
  team_id      uuid        constraint calendar_decision_team_exists
                             references erp.team (team_id) on delete no action,
  -- Who an invitation decision is about: those invited when made (perhaps none), invited, taken
  -- off, or the one answering.
  person_ids   uuid[],
  answer       text
    constraint calendar_decision_answer_is_known check (answer is null or answer in ('accepted', 'declined')),
  reason       text
    constraint calendar_decision_reason_is_short check (reason is null or length(btrim(reason)) between 1 and 500),
  -- Where it was decided from: the facility the person worked at, or none for the organisation.
  facility_id  uuid        constraint calendar_decision_facility_exists
                             references erp.facility (facility_id) on delete no action,
  actor_id     uuid        not null constraint calendar_decision_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint calendar_decision_states_its_time
    check ((kind in ('made', 'changed')) = (title is not null and all_day is not null)),
  constraint calendar_decision_names_its_people
    check ((kind in ('made', 'invited', 'uninvited', 'answered')) = (person_ids is not null)),
  constraint calendar_decision_states_its_answer check ((kind = 'answered') = (answer is not null)),
  constraint calendar_decision_team_when_made check (team_id is null or kind = 'made'),
  constraint calendar_decision_reason_when_cancelled check (reason is null or kind = 'cancelled'),
  constraint calendar_decision_about unique (decision_id, entry_id)
);

comment on table erp.calendar_decision is
  'Append-only record of every calendar entry made, changed or cancelled, and every invitation made, taken off or answered (ADR-0104).';

create index ix_calendar_decision_entry on erp.calendar_decision (entry_id, seq desc);

create or replace function erp.calendar_log_is_append_only()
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
          hint = 'Decide about the entry again. What was decided before is not unmade by deleting the record of it.';
end;
$$;

create trigger calendar_decision_append_only
  before update or delete or truncate on erp.calendar_decision
  for each statement
  execute function erp.calendar_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The entries and their invitations (I-8) — projections of their decisions
-- ---------------------------------------------------------------------------

create table erp.calendar_entry (
  entry_id          uuid        primary key,
  owner_id          uuid        not null constraint calendar_entry_owner_is_a_person
                                  references erp.person (person_id) on delete no action,
  made_at           timestamptz not null,
  facility_id       uuid        constraint calendar_entry_facility_exists
                                  references erp.facility (facility_id) on delete no action,
  team_id           uuid        constraint calendar_entry_team_exists
                                  references erp.team (team_id) on delete no action,
  title             text        not null
    constraint calendar_entry_title_is_short check (length(btrim(title)) between 1 and 120),
  notes             text
    constraint calendar_entry_notes_are_short check (notes is null or length(btrim(notes)) between 1 and 2000),
  place             text
    constraint calendar_entry_place_is_short check (place is null or length(btrim(place)) between 1 and 120),
  all_day           boolean     not null,
  starts_at         timestamptz,
  ends_at           timestamptz,
  first_day         date,
  last_day          date,
  status            text        not null default 'active'
    constraint calendar_entry_status_is_known check (status in ('active', 'cancelled')),
  as_of_decision_id uuid        not null constraint calendar_entry_as_of_decision_id_fkey
                                  references erp.calendar_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint calendar_entry_stamp_is_its_own foreign key (as_of_decision_id, entry_id)
    references erp.calendar_decision (decision_id, entry_id),
  constraint calendar_entry_when_is_whole check (
    case when all_day
      then first_day is not null and last_day is not null and starts_at is null and ends_at is null
           and last_day between first_day and first_day + 30
      else starts_at is not null and ends_at is not null and first_day is null and last_day is null
           and ends_at > starts_at and ends_at <= starts_at + interval '7 days'
    end)
);

comment on table erp.calendar_entry is
  'A calendar entry: its making, and the latest decision about its words, time and state (I-8, db-check calendar-matches-its-decisions). Never deleted.';

create index ix_calendar_entry_owner on erp.calendar_entry (owner_id) where status = 'active';
create index ix_calendar_entry_team on erp.calendar_entry (team_id) where team_id is not null and status = 'active';

create table erp.calendar_invitation (
  entry_id          uuid        not null constraint calendar_invitation_entry_exists
                                  references erp.calendar_entry (entry_id) on delete no action,
  person_id         uuid        not null constraint calendar_invitation_person_exists
                                  references erp.person (person_id) on delete no action,
  status            text        not null default 'invited'
    constraint calendar_invitation_status_is_known check (status in ('invited', 'uninvited')),
  answer            text        not null default 'waiting'
    constraint calendar_invitation_answer_is_known check (answer in ('waiting', 'accepted', 'declined')),
  as_of_decision_id uuid        not null constraint calendar_invitation_as_of_decision_id_fkey
                                  references erp.calendar_decision (decision_id),
  updated_at        timestamptz not null default now(),
  primary key (entry_id, person_id),
  constraint calendar_invitation_stamp_is_its_entrys foreign key (as_of_decision_id, entry_id)
    references erp.calendar_decision (decision_id, entry_id)
);

comment on table erp.calendar_invitation is
  'Who is invited to an entry and how they answered: the latest decision naming them (I-8). Taken off, never deleted.';

create index ix_calendar_invitation_person on erp.calendar_invitation (person_id) where status = 'invited';

-- Who made an entry, when, from where and for which team is fixed; a cancelled entry stays
-- cancelled; an invitation stays its entry's and person's; none is deleted or truncated. Binds
-- the owner too.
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
    if (new.entry_id, new.owner_id, new.made_at, new.facility_id, new.team_id)
       is distinct from (old.entry_id, old.owner_id, old.made_at, old.facility_id, old.team_id) then
      raise exception 'who made an entry, when, where and for which team, is written once'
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

create trigger calendar_entry_is_fixed
  before update or delete on erp.calendar_entry
  for each row execute function erp.calendar_is_fixed();
create trigger calendar_entry_never_truncated
  before truncate on erp.calendar_entry
  for each statement execute function erp.calendar_is_fixed();
create trigger calendar_invitation_is_fixed
  before update or delete on erp.calendar_invitation
  for each row execute function erp.calendar_is_fixed();
create trigger calendar_invitation_never_truncated
  before truncate on erp.calendar_invitation
  for each statement execute function erp.calendar_is_fixed();

-- ---------------------------------------------------------------------------
-- Who reads an entry
-- ---------------------------------------------------------------------------

create or replace function erp.calendar_entry_is_open_to(p_person_id uuid, e erp.calendar_entry)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select e.owner_id = p_person_id
      or exists (select 1 from erp.calendar_invitation i
                  where i.entry_id = e.entry_id and i.person_id = p_person_id and i.status = 'invited')
      or (e.team_id is not null and exists (
            select 1 from erp.team_member tm
             where tm.team_id = e.team_id and tm.person_id = p_person_id and tm.status = 'member'));
$$;

-- The entries a person may read: one query, so the list and the page agree.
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
   where tm.person_id = p_person_id and tm.status = 'member';
$$;

-- ---------------------------------------------------------------------------
-- The calendar routes — people.calendar, asked where the person works
-- ---------------------------------------------------------------------------

create or replace function erp.assert_calendar_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_decision_id is null then
    raise exception 'a decision is named by its id'
      using errcode = 'not_null_violation', constraint = 'calendar_decision_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.calendar_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.calendar_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'calendar_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the entry to confirm.';
  end if;
end;
$$;

-- An entry's words and time, checked whole before anything is written. Text is trimmed by the
-- caller's route; an empty notes or place is none.
create or replace function erp.assert_calendar_what_and_when(
  p_title     text,
  p_notes     text,
  p_place     text,
  p_all_day   boolean,
  p_starts_at timestamptz,
  p_ends_at   timestamptz,
  p_first_day date,
  p_last_day  date
)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_title is null or length(btrim(p_title)) not between 1 and 120 then
    raise exception 'an entry has a title, in at most 120 characters'
      using errcode = 'check_violation', constraint = 'calendar_entry_title_is_short';
  end if;
  if length(btrim(coalesce(p_notes, ''))) > 2000 then
    raise exception 'an entry''s notes are at most 2,000 characters'
      using errcode = 'check_violation', constraint = 'calendar_entry_notes_are_short';
  end if;
  if length(btrim(coalesce(p_place, ''))) > 120 then
    raise exception 'a place is at most 120 characters'
      using errcode = 'check_violation', constraint = 'calendar_entry_place_is_short';
  end if;
  if p_all_day is null then
    raise exception 'say whether the entry is all day'
      using errcode = 'not_null_violation', constraint = 'calendar_entry_when_is_whole';
  end if;
  if p_all_day then
    if p_first_day is null or p_last_day is null or p_starts_at is not null or p_ends_at is not null then
      raise exception 'an all-day entry states its first and last day, and no time'
        using errcode = 'check_violation', constraint = 'calendar_entry_when_is_whole';
    end if;
    if p_last_day < p_first_day then
      raise exception 'an entry ends on or after the day it starts'
        using errcode = 'check_violation', constraint = 'calendar_entry_ends_after_it_starts';
    end if;
    if p_last_day > p_first_day + 30 then
      raise exception 'an all-day entry is at most 31 days'
        using errcode = 'check_violation', constraint = 'calendar_entry_is_not_too_long';
    end if;
  else
    if p_starts_at is null or p_ends_at is null or p_first_day is not null or p_last_day is not null then
      raise exception 'a timed entry states its start and end, and no day'
        using errcode = 'check_violation', constraint = 'calendar_entry_when_is_whole';
    end if;
    if p_ends_at <= p_starts_at then
      raise exception 'an entry ends after it starts'
        using errcode = 'check_violation', constraint = 'calendar_entry_ends_after_it_starts';
    end if;
    if p_ends_at > p_starts_at + interval '7 days' then
      raise exception 'a timed entry is at most 7 days'
        using errcode = 'check_violation', constraint = 'calendar_entry_is_not_too_long';
    end if;
  end if;
end;
$$;

-- People to invite: 1 to 50 distinct active people, never the owner.
create or replace function erp.assert_calendar_invitees(p_people uuid[], p_owner_id uuid, p_none_allowed boolean)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count integer := coalesce(cardinality(p_people), 0);
begin
  if p_people is null or (v_count = 0 and not p_none_allowed) then
    raise exception 'name the people invited'
      using errcode = 'check_violation', constraint = 'calendar_invitation_names_people';
  end if;
  if v_count > 50 then
    raise exception 'at most 50 people are invited at once'
      using errcode = 'check_violation', constraint = 'calendar_invitation_names_people';
  end if;
  if exists (select 1 from unnest(p_people) x where x is null)
     or (select count(distinct x) from unnest(p_people) x) <> v_count then
    raise exception 'each person is named once'
      using errcode = 'check_violation', constraint = 'calendar_invitation_names_people';
  end if;
  if p_owner_id = any (p_people) then
    raise exception 'an entry''s owner is not invited to it'
      using errcode = 'restrict_violation', constraint = 'calendar_owner_is_not_invited';
  end if;
  if exists (select 1 from unnest(p_people) x
              where not exists (select 1 from erp.person p where p.person_id = x and p.status = 'active')) then
    raise exception 'only an active person is invited'
      using errcode = 'restrict_violation', constraint = 'calendar_invitee_is_active';
  end if;
end;
$$;

-- The entry, under its row lock, if the actor may read it; anyone else is told it is missing.
create or replace function erp.lock_calendar_entry_for(p_actor_id uuid, p_entry_id uuid)
returns erp.calendar_entry
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  e erp.calendar_entry;
begin
  select x.* into e from erp.calendar_entry x where x.entry_id = p_entry_id for update;
  if not found or not erp.calendar_entry_is_open_to(p_actor_id, e) then
    raise exception 'no calendar entry %', p_entry_id
      using errcode = 'no_data_found', constraint = 'calendar_entry_exists';
  end if;
  if e.status <> 'active' then
    raise exception 'the entry is cancelled'
      using errcode = 'restrict_violation', constraint = 'calendar_entry_is_active';
  end if;
  return e;
end;
$$;

create or replace function erp.assert_calendar_owner(e erp.calendar_entry, p_actor_id uuid)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor_id <> e.owner_id then
    raise exception 'only the entry''s owner does that'
      using errcode = 'restrict_violation', constraint = 'calendar_decided_by_its_owner';
  end if;
end;
$$;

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
                                     first_day, last_day, team_id, person_ids, facility_id, actor_id, decided_at)
  values (p_decision_id, 'made', p_entry_id, btrim(p_title), v_notes, v_place, p_all_day, p_starts_at, p_ends_at,
          p_first_day, p_last_day, p_team_id, p_invitees, p_facility_id, p_actor_id, p_decided_at);
  insert into erp.calendar_entry (entry_id, owner_id, made_at, facility_id, team_id, title, notes, place, all_day,
                                  starts_at, ends_at, first_day, last_day, as_of_decision_id)
  values (p_entry_id, p_actor_id, p_decided_at, p_facility_id, p_team_id, btrim(p_title), v_notes, v_place, p_all_day,
          p_starts_at, p_ends_at, p_first_day, p_last_day, p_decision_id);
  insert into erp.calendar_invitation (entry_id, person_id, as_of_decision_id)
  select p_entry_id, x, p_decision_id from unnest(p_invitees) x;
end;
$$;

-- Its words and time changed, by its owner, against the stamp they read. Answers stand.
create or replace function erp.change_calendar_entry(
  p_decision_id          uuid,
  p_entry_id             uuid,
  p_expected_decision_id uuid,
  p_title                text,
  p_notes                text,
  p_place                text,
  p_all_day              boolean,
  p_starts_at            timestamptz,
  p_ends_at              timestamptz,
  p_first_day            date,
  p_last_day             date,
  p_actor_id             uuid,
  p_facility_id          uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  e       erp.calendar_entry;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_place text := nullif(btrim(coalesce(p_place, '')), '');
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  perform erp.assert_calendar_decision_is_new(p_decision_id);
  e := erp.lock_calendar_entry_for(p_actor_id, p_entry_id);
  perform erp.assert_calendar_owner(e, p_actor_id);
  if p_expected_decision_id is null or p_expected_decision_id <> e.as_of_decision_id then
    raise exception 'the entry changed since it was read'
      using errcode = 'restrict_violation', constraint = 'calendar_entry_stale',
            hint = 'Read the entry again, then change it.';
  end if;
  perform erp.assert_calendar_what_and_when(p_title, v_notes, v_place, p_all_day, p_starts_at, p_ends_at, p_first_day, p_last_day);
  if (btrim(p_title), v_notes, v_place, p_all_day, p_starts_at, p_ends_at, p_first_day, p_last_day)
     is not distinct from (e.title, e.notes, e.place, e.all_day, e.starts_at, e.ends_at, e.first_day, e.last_day) then
    raise exception 'nothing about the entry changed'
      using errcode = 'restrict_violation', constraint = 'calendar_entry_unchanged';
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, title, notes, place, all_day, starts_at, ends_at,
                                     first_day, last_day, facility_id, actor_id, decided_at)
  values (p_decision_id, 'changed', p_entry_id, btrim(p_title), v_notes, v_place, p_all_day, p_starts_at, p_ends_at,
          p_first_day, p_last_day, p_facility_id, p_actor_id, p_decided_at);
  update erp.calendar_entry
     set title = btrim(p_title), notes = v_notes, place = v_place, all_day = p_all_day,
         starts_at = p_starts_at, ends_at = p_ends_at, first_day = p_first_day, last_day = p_last_day,
         as_of_decision_id = p_decision_id, updated_at = now()
   where entry_id = p_entry_id;
end;
$$;

-- People invited, by its owner. Someone taken off before may be invited again, and answers afresh.
create or replace function erp.invite_to_calendar_entry(
  p_decision_id uuid,
  p_entry_id    uuid,
  p_people      uuid[],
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
  e erp.calendar_entry;
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  perform erp.assert_calendar_decision_is_new(p_decision_id);
  e := erp.lock_calendar_entry_for(p_actor_id, p_entry_id);
  perform erp.assert_calendar_owner(e, p_actor_id);
  perform erp.assert_calendar_invitees(p_people, e.owner_id, false);
  if exists (select 1 from erp.calendar_invitation i
              where i.entry_id = p_entry_id and i.person_id = any (p_people) and i.status = 'invited') then
    raise exception 'someone named is already invited'
      using errcode = 'restrict_violation', constraint = 'calendar_invitation_unchanged';
  end if;
  if (select count(*) from erp.calendar_invitation i where i.entry_id = p_entry_id and i.status = 'invited')
     + cardinality(p_people) > 200 then
    raise exception 'an entry has at most 200 people invited'
      using errcode = 'restrict_violation', constraint = 'calendar_invitation_names_people';
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, person_ids, facility_id, actor_id, decided_at)
  values (p_decision_id, 'invited', p_entry_id, p_people, p_facility_id, p_actor_id, p_decided_at);
  insert into erp.calendar_invitation (entry_id, person_id, as_of_decision_id)
  select p_entry_id, x, p_decision_id from unnest(p_people) x
  on conflict (entry_id, person_id) do update
     set status = 'invited', answer = 'waiting', as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- People taken off, by its owner. They no longer read it, unless its team still lets them.
create or replace function erp.uninvite_from_calendar_entry(
  p_decision_id uuid,
  p_entry_id    uuid,
  p_people      uuid[],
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
  e       erp.calendar_entry;
  v_count integer := coalesce(cardinality(p_people), 0);
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  perform erp.assert_calendar_decision_is_new(p_decision_id);
  e := erp.lock_calendar_entry_for(p_actor_id, p_entry_id);
  perform erp.assert_calendar_owner(e, p_actor_id);
  if p_people is null or v_count not between 1 and 50
     or exists (select 1 from unnest(p_people) x where x is null)
     or (select count(distinct x) from unnest(p_people) x) <> v_count then
    raise exception 'name each person taken off once, 1 to 50 of them'
      using errcode = 'check_violation', constraint = 'calendar_invitation_names_people';
  end if;
  if (select count(*) from erp.calendar_invitation i
       where i.entry_id = p_entry_id and i.person_id = any (p_people) and i.status = 'invited') <> v_count then
    raise exception 'someone named is not invited'
      using errcode = 'restrict_violation', constraint = 'calendar_invitation_unchanged';
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, person_ids, facility_id, actor_id, decided_at)
  values (p_decision_id, 'uninvited', p_entry_id, p_people, p_facility_id, p_actor_id, p_decided_at);
  update erp.calendar_invitation
     set status = 'uninvited', as_of_decision_id = p_decision_id, updated_at = now()
   where entry_id = p_entry_id and person_id = any (p_people);
end;
$$;

-- An invitation answered, by the person invited, while the entry stands; they may change their mind.
create or replace function erp.answer_calendar_invitation(
  p_decision_id uuid,
  p_entry_id    uuid,
  p_answer      text,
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
  e erp.calendar_entry;
  i erp.calendar_invitation;
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  perform erp.assert_calendar_decision_is_new(p_decision_id);
  e := erp.lock_calendar_entry_for(p_actor_id, p_entry_id);
  if p_answer is null or p_answer not in ('accepted', 'declined') then
    raise exception 'an answer is accepted or declined'
      using errcode = 'check_violation', constraint = 'calendar_decision_answer_is_known';
  end if;
  select x.* into i from erp.calendar_invitation x
   where x.entry_id = p_entry_id and x.person_id = p_actor_id and x.status = 'invited';
  if not found then
    raise exception 'only someone invited answers'
      using errcode = 'restrict_violation', constraint = 'calendar_answered_by_its_invitee';
  end if;
  if i.answer = p_answer then
    raise exception 'that is already the answer'
      using errcode = 'restrict_violation', constraint = 'calendar_invitation_unchanged';
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, person_ids, answer, facility_id, actor_id, decided_at)
  values (p_decision_id, 'answered', p_entry_id, array[p_actor_id], p_answer, p_facility_id, p_actor_id, p_decided_at);
  update erp.calendar_invitation
     set answer = p_answer, as_of_decision_id = p_decision_id, updated_at = now()
   where entry_id = p_entry_id and person_id = p_actor_id;
end;
$$;

-- Cancelled by its owner, with a reason if they wish. Final; invitations stay as they were.
create or replace function erp.cancel_calendar_entry(
  p_decision_id uuid,
  p_entry_id    uuid,
  p_reason      text,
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
  e        erp.calendar_entry;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'write', p_facility_id);
  perform erp.assert_calendar_decision_is_new(p_decision_id);
  e := erp.lock_calendar_entry_for(p_actor_id, p_entry_id);
  perform erp.assert_calendar_owner(e, p_actor_id);
  if length(coalesce(v_reason, '')) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'calendar_decision_reason_is_short';
  end if;

  insert into erp.calendar_decision (decision_id, kind, entry_id, reason, facility_id, actor_id, decided_at)
  values (p_decision_id, 'cancelled', p_entry_id, v_reason, p_facility_id, p_actor_id, p_decided_at);
  update erp.calendar_entry set status = 'cancelled', as_of_decision_id = p_decision_id, updated_at = now()
   where entry_id = p_entry_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The calendar reads
-- ---------------------------------------------------------------------------

-- The moment a Riyadh calendar day begins.
create or replace function erp.calendar_day_starts(p_day date)
returns timestamptz
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select (p_day::timestamp) at time zone 'Asia/Riyadh' $$;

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
    'mine', e.owner_id = p_actor_id,
    'my_answer', (select i.answer from erp.calendar_invitation i
                   where i.entry_id = e.entry_id and i.person_id = p_actor_id and i.status = 'invited'),
    'invited', (select count(*) from erp.calendar_invitation i where i.entry_id = e.entry_id and i.status = 'invited'),
    'as_of_decision_id', e.as_of_decision_id)
  from erp.person ow
  left join erp.team t on t.team_id = e.team_id
  where ow.person_id = e.owner_id
$$;

-- A person's calendar: every standing entry they may read that falls between two calendar days,
-- the first counted and the second not, 1 to 62 days, in Riyadh. Earliest first, at most 500.
create or replace function erp.my_calendar(p_actor_id uuid, p_facility_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'read', p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to > p_from + 62 then
    raise exception 'a calendar is read for 1 to 62 days'
      using errcode = 'check_violation', constraint = 'calendar_period_is_bounded';
  end if;
  v_from := erp.calendar_day_starts(p_from);
  v_to := erp.calendar_day_starts(p_to);
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'entries', coalesce((
      select jsonb_agg(erp.calendar_row(x, p_actor_id)
                       order by coalesce(x.starts_at, erp.calendar_day_starts(x.first_day)), x.all_day desc, x.entry_id)
        from (select e.* from erp.calendar_entry e
               where e.entry_id in (select erp.calendar_entries_open_to(p_actor_id))
                 and e.status = 'active'
                 and case when e.all_day then e.first_day < p_to and e.last_day >= p_from
                          else e.starts_at < v_to and e.ends_at > v_from end
               order by coalesce(e.starts_at, erp.calendar_day_starts(e.first_day)), e.all_day desc, e.entry_id
               limit 500) x), '[]'::jsonb));
end;
$$;

-- One entry with its notes, who is invited and how they answered, and its history, newest first.
create or replace function erp.get_calendar_entry(p_actor_id uuid, p_facility_id uuid, p_entry_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  e erp.calendar_entry;
begin
  perform erp.assert_permitted(p_actor_id, 'people.calendar', 'read', p_facility_id);
  select x.* into e from erp.calendar_entry x where x.entry_id = p_entry_id;
  if not found or not erp.calendar_entry_is_open_to(p_actor_id, e) then
    raise exception 'no calendar entry %', p_entry_id
      using errcode = 'no_data_found', constraint = 'calendar_entry_exists';
  end if;
  return erp.calendar_row(e, p_actor_id) || jsonb_build_object(
    'notes', e.notes,
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'person_id', i.person_id, 'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar,
               'answer', i.answer)
             order by lower(p.full_name_en), i.person_id)
        from erp.calendar_invitation i join erp.person p on p.person_id = i.person_id
       where i.entry_id = e.entry_id and i.status = 'invited'), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'decision_id', d.decision_id, 'kind', d.kind, 'answer', d.answer, 'reason', d.reason,
               'people', coalesce(cardinality(d.person_ids), 0),
               'actor_id', d.actor_id, 'actor_name_en', a.full_name_en, 'actor_name_ar', a.full_name_ar,
               'decided_at', d.decided_at)
             order by d.seq desc)
        from erp.calendar_decision d
        join erp.person a on a.person_id = d.actor_id
       where d.entry_id = e.entry_id), '[]'::jsonb));
end;
$$;

-- Who an entry may be shared with: every active person to invite, and the active teams the asker
-- belongs to.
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
       where t.status = 'active' and tm.person_id = p_actor_id and tm.status = 'member'), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('people.calendar', 'Calendar', 'التقويم',
   array['SUP-007', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'people.calendar', 'read'),
  ('administrator', 'people.calendar', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.make_calendar_entry(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, date, date, uuid, uuid[], uuid, uuid, timestamptz),
  erp.change_calendar_entry(uuid, uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, date, date, uuid, uuid, timestamptz),
  erp.invite_to_calendar_entry(uuid, uuid, uuid[], uuid, uuid, timestamptz),
  erp.uninvite_from_calendar_entry(uuid, uuid, uuid[], uuid, uuid, timestamptz),
  erp.answer_calendar_invitation(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.cancel_calendar_entry(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.my_calendar(uuid, uuid, date, date),
  erp.get_calendar_entry(uuid, uuid, uuid),
  erp.calendar_people(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['calendar_decision', 'calendar_entry', 'calendar_invitation'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

-- 0090 · Teams and messages — people write to each other, and to a team, inside the ERP
--
-- Requirements: SUP-007 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0100 (proposed) · invariants I-1, I-7, I-8
--
-- The feature-gap plan's Wave 7, step 1: teams (gap 8) and messages to people or a team
-- (gap 20). The warehouse had neither: a request for help went by WhatsApp, outside every
-- record, and a team was a WhatsApp group somebody else administered. The owner's answers of
-- 2026-12-16 (ADR-0100):
--   T1  TEAMS ARE A PERMISSION OF THEIR OWN, people.teams. Whoever holds its write makes a
--       team, renames it, adds and removes members and retires it. The administrator holds it;
--       the roles screen (0060) gives it to any other role.
--   T2  WHO MAY WRITE TO WHOM: anyone holding write on people.messages writes to any active
--       person, or to any active team, organisation-wide.
--
-- A TEAM IS A SETTING, as every setting here is: an append-only log, erp.team_decision, and two
-- projections stamped with the latest decision about each row, erp.team and erp.team_member
-- (I-8). A team is retired, never deleted; a member is removed, never deleted; both keep their
-- history. db-check's teams-match-their-decisions holds both projections to the log.
--
-- A MESSAGE IS A RECORD, written once. It is never edited and never deleted: a correction is a
-- second message. A conversation names who may read it once, when it starts:
--   * between people: the people it was started with, the starter included, fixed for good;
--   * to a team: the team's members as they stand when it is read, and whoever started it.
--     Someone who joins a team reads its conversations, history included; someone who leaves
--     no longer does.
-- What a person has read is the one thing that moves: erp.conversation_read, stamped with the
-- last message they read, which moves only forward.
--
-- WHAT IS KEPT. A message's words are free text, kept for good, as every typed reason here is
-- (ADR-0026). Nothing about a message reaches the bell yet: Wave 7's step 3 brings messages to
-- the bell, with each person's choices, and references only.
--
-- BOTH CAPABILITIES SHIP HIDDEN, as every module's does: registered here with no decision, so no
-- real database shows them until a later decision opens them.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The team log — append-only
-- ---------------------------------------------------------------------------

create table erp.team_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint team_decision_seq_key unique,
  kind         text        not null
    constraint team_decision_kind_is_known
      check (kind in ('team_created', 'team_renamed', 'member_added', 'member_removed', 'team_retired')),
  -- B-11: never nulled; a team is never deleted. Minted by the console when it is created.
  team_id      uuid        not null,
  -- The person added or removed; empty for any other kind.
  person_id    uuid        constraint team_decision_person_exists
                             references erp.person (person_id) on delete no action,
  -- The names a team was created or renamed with; empty for any other kind.
  name_en      text,
  name_ar      text,
  actor_id     uuid        not null constraint team_decision_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint team_decision_names_its_names check (
    (kind in ('team_created', 'team_renamed')) = (name_en is not null)
    and (name_en is null) = (name_ar is null)),
  constraint team_decision_names_are_short check (
    name_en is null or (length(btrim(name_en)) between 1 and 80 and length(btrim(name_ar)) between 1 and 80)),
  constraint team_decision_names_its_person check (
    (kind in ('member_added', 'member_removed')) = (person_id is not null)),
  constraint team_decision_about unique (decision_id, team_id)
);

comment on table erp.team_decision is
  'Append-only record of every team made, renamed or retired, and every member added or removed (ADR-0100, T1).';

create index ix_team_decision_team on erp.team_decision (team_id, seq desc);

create or replace function erp.team_log_is_append_only()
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
          hint = 'Change the team again. What was decided before is not unmade by deleting the record of it.';
end;
$$;

create trigger team_decision_append_only
  before update or delete or truncate on erp.team_decision
  for each statement
  execute function erp.team_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The teams and their members (I-8) — projections of their decisions
-- ---------------------------------------------------------------------------

create table erp.team (
  team_id           uuid        primary key,
  name_en           text        not null
    constraint team_name_en_is_short check (length(btrim(name_en)) between 1 and 80),
  name_ar           text        not null
    constraint team_name_ar_is_short check (length(btrim(name_ar)) between 1 and 80),
  status            text        not null default 'active'
    constraint team_status_is_known check (status in ('active', 'retired')),
  as_of_decision_id uuid        not null constraint team_as_of_decision_id_fkey
                                  references erp.team_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint team_stamp_is_its_own foreign key (as_of_decision_id, team_id)
    references erp.team_decision (decision_id, team_id)
);

comment on table erp.team is
  'A team: the latest erp.team_decision about it (I-8, db-check teams-match-their-decisions). Retired, never deleted.';

-- Two active teams never share a name, in either language: a person choosing where to write
-- must be able to tell them apart. A retired team's name is free again.
create unique index ux_team_active_name_en on erp.team (lower(btrim(name_en))) where status = 'active';
create unique index ux_team_active_name_ar on erp.team (btrim(name_ar)) where status = 'active';

create table erp.team_member (
  team_id           uuid        not null constraint team_member_team_exists
                                  references erp.team (team_id) on delete no action,
  person_id         uuid        not null constraint team_member_person_exists
                                  references erp.person (person_id) on delete no action,
  status            text        not null
    constraint team_member_status_is_known check (status in ('member', 'removed')),
  as_of_decision_id uuid        not null constraint team_member_as_of_decision_id_fkey
                                  references erp.team_decision (decision_id),
  updated_at        timestamptz not null default now(),
  primary key (team_id, person_id),
  constraint team_member_stamp_is_its_teams foreign key (as_of_decision_id, team_id)
    references erp.team_decision (decision_id, team_id)
);

comment on table erp.team_member is
  'Who is, or was, in a team: the latest member_added or member_removed decision about them (I-8). Removed, never deleted.';

create index ix_team_member_person on erp.team_member (person_id) where status = 'member';

-- A team stays its own team; a member stays a member of their team. Neither is deleted or
-- truncated. Binds the owner too.
create or replace function erp.team_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a team is retired and a member removed, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception '% is never deleted: a team is retired and a member removed, by a decision', tg_table_name
      using errcode = 'restrict_violation', constraint = 'team_never_deleted';
  end if;
  if tg_table_name = 'team' then
    if new.team_id is distinct from old.team_id then
      raise exception 'a team stays its own team'
        using errcode = 'restrict_violation', constraint = 'team_fixed';
    end if;
    if old.status = 'retired' then
      raise exception 'a retired team stays retired'
        using errcode = 'restrict_violation', constraint = 'team_retired_is_final';
    end if;
  elsif (new.team_id, new.person_id) is distinct from (old.team_id, old.person_id) then
    raise exception 'a member stays a member of their team'
      using errcode = 'restrict_violation', constraint = 'team_fixed';
  end if;
  return new;
end;
$$;

create trigger team_is_fixed
  before update or delete on erp.team
  for each row execute function erp.team_is_fixed();
create trigger team_never_truncated
  before truncate on erp.team
  for each statement execute function erp.team_is_fixed();
create trigger team_member_is_fixed
  before update or delete on erp.team_member
  for each row execute function erp.team_is_fixed();
create trigger team_member_never_truncated
  before truncate on erp.team_member
  for each statement execute function erp.team_is_fixed();

-- ---------------------------------------------------------------------------
-- Conversations and messages — written once
-- ---------------------------------------------------------------------------

create table erp.conversation (
  -- UUIDv7, minted by the console: the idempotency key of starting one.
  conversation_id uuid        primary key,
  seq             bigint      generated always as identity constraint conversation_seq_key unique,
  kind            text        not null
    constraint conversation_kind_is_known check (kind in ('people', 'team')),
  -- The team written to; empty between people.
  team_id         uuid        constraint conversation_team_exists
                                references erp.team (team_id) on delete no action,
  subject         text        not null
    constraint conversation_subject_is_short check (length(btrim(subject)) between 1 and 120),
  started_by      uuid        not null constraint conversation_starter_is_a_person
                                references erp.person (person_id) on delete no action,
  started_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint conversation_names_its_team check ((kind = 'team') = (team_id is not null))
);

comment on table erp.conversation is
  'A conversation, between people or to a team (ADR-0100). Written once: who may read it is fixed when it starts, a team''s by its membership.';

create index ix_conversation_team on erp.conversation (team_id) where team_id is not null;
create index ix_conversation_starter on erp.conversation (started_by);

-- The people a conversation between people was started with, the starter included. Written
-- once, with its conversation.
create table erp.conversation_person (
  conversation_id uuid not null constraint conversation_person_conversation_exists
                    references erp.conversation (conversation_id) on delete no action,
  person_id       uuid not null constraint conversation_person_person_exists
                    references erp.person (person_id) on delete no action,
  primary key (conversation_id, person_id)
);

comment on table erp.conversation_person is
  'Who a conversation between people was started with, the starter included. Written once.';

create index ix_conversation_person_person on erp.conversation_person (person_id);

create table erp.message (
  -- UUIDv7, minted by the console: the idempotency key of sending it.
  message_id      uuid        primary key,
  -- The order sent, and the page cursor: a whole number survives any client (0021's finding).
  seq             bigint      generated always as identity constraint message_seq_key unique,
  conversation_id uuid        not null constraint message_conversation_exists
                                references erp.conversation (conversation_id) on delete no action,
  sender_id       uuid        not null constraint message_sender_is_a_person
                                references erp.person (person_id) on delete no action,
  body            text        not null
    constraint message_body_is_stated check (length(btrim(body)) between 1 and 4000),
  sent_at         timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint message_in_its_conversation unique (message_id, conversation_id)
);

comment on table erp.message is
  'A message: written once, never edited or deleted; a correction is a second message (ADR-0100).';

create index ix_message_conversation on erp.message (conversation_id, seq desc);

create or replace function erp.message_is_written_once()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is written once: % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'A message is never edited or deleted. Send another to correct it.';
end;
$$;

create trigger conversation_written_once
  before update or delete or truncate on erp.conversation
  for each statement execute function erp.message_is_written_once();
create trigger conversation_person_written_once
  before update or delete or truncate on erp.conversation_person
  for each statement execute function erp.message_is_written_once();
create trigger message_written_once
  before update or delete or truncate on erp.message
  for each statement execute function erp.message_is_written_once();

-- What a person has read of a conversation: the last message they read, which moves only
-- forward. Personal, and the one thing about a conversation that changes.
create table erp.conversation_read (
  conversation_id  uuid        not null constraint conversation_read_conversation_exists
                                 references erp.conversation (conversation_id) on delete no action,
  person_id        uuid        not null constraint conversation_read_person_exists
                                 references erp.person (person_id) on delete no action,
  as_of_message_id uuid        not null constraint conversation_read_as_of_message_id_fkey
                                 references erp.message (message_id),
  updated_at       timestamptz not null default now(),
  primary key (conversation_id, person_id),
  constraint conversation_read_is_of_its_conversation foreign key (as_of_message_id, conversation_id)
    references erp.message (message_id, conversation_id)
);

comment on table erp.conversation_read is
  'The last message of a conversation a person has read (ADR-0100). Moves only forward; never deleted.';

create or replace function erp.conversation_read_moves_forward()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'what a person has read is never deleted'
      using errcode = 'restrict_violation', constraint = 'conversation_read_never_deleted';
  end if;
  if (new.conversation_id, new.person_id) is distinct from (old.conversation_id, old.person_id) then
    raise exception 'a read mark stays its person''s, in its conversation'
      using errcode = 'restrict_violation', constraint = 'conversation_read_fixed';
  end if;
  if (select m.seq from erp.message m where m.message_id = new.as_of_message_id)
     < (select m.seq from erp.message m where m.message_id = old.as_of_message_id) then
    raise exception 'what a person has read moves only forward'
      using errcode = 'restrict_violation', constraint = 'conversation_read_moves_forward';
  end if;
  return new;
end;
$$;

create trigger conversation_read_moves_forward
  before update or delete on erp.conversation_read
  for each row execute function erp.conversation_read_moves_forward();
create trigger conversation_read_never_truncated
  before truncate on erp.conversation_read
  for each statement execute function erp.conversation_read_moves_forward();

-- ---------------------------------------------------------------------------
-- Who may read a conversation
-- ---------------------------------------------------------------------------

-- Between people: the people it was started with. To a team: its members now, and whoever
-- started it. Asked by every route that reads or writes in one; a conversation someone may not
-- read answers as missing, so its existence is not disclosed (SUP-007).
create or replace function erp.conversation_is_open_to(p_person_id uuid, p_conversation_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from erp.conversation c
     where c.conversation_id = p_conversation_id
       and (c.started_by = p_person_id
            or (c.kind = 'people' and exists (
                  select 1 from erp.conversation_person cp
                   where cp.conversation_id = c.conversation_id and cp.person_id = p_person_id))
            or (c.kind = 'team' and exists (
                  select 1 from erp.team_member tm
                   where tm.team_id = c.team_id and tm.person_id = p_person_id and tm.status = 'member'))));
$$;

-- The conversations a person may read: one query, so the list and the count agree.
create or replace function erp.conversations_open_to(p_person_id uuid)
returns setof uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select cp.conversation_id from erp.conversation_person cp where cp.person_id = p_person_id
  union
  select c.conversation_id from erp.conversation c where c.started_by = p_person_id
  union
  select c.conversation_id
    from erp.team_member tm
    join erp.conversation c on c.team_id = tm.team_id
   where tm.person_id = p_person_id and tm.status = 'member';
$$;

-- ---------------------------------------------------------------------------
-- The team routes (T1) — people.teams, organisation-wide
-- ---------------------------------------------------------------------------

create or replace function erp.assert_team_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_decision_id is null then
    raise exception 'a decision is named by its id'
      using errcode = 'not_null_violation', constraint = 'team_decision_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.team_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.team_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'team_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the team to confirm.';
  end if;
end;
$$;

-- Names stated in both languages, trimmed, and not another active team's.
create or replace function erp.assert_team_names(p_team_id uuid, p_name_en text, p_name_ar text)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_name_en is null or p_name_ar is null
     or length(btrim(p_name_en)) not between 1 and 80 or length(btrim(p_name_ar)) not between 1 and 80 then
    raise exception 'a team is named in English and Arabic, each 1 to 80 characters'
      using errcode = 'check_violation', constraint = 'team_decision_names_are_short';
  end if;
  if exists (select 1 from erp.team t
              where t.status = 'active' and t.team_id is distinct from p_team_id
                and (lower(btrim(t.name_en)) = lower(btrim(p_name_en)) or btrim(t.name_ar) = btrim(p_name_ar))) then
    raise exception 'another team is already called that'
      using errcode = 'unique_violation', constraint = 'team_name_is_taken';
  end if;
end;
$$;

-- The team, under its row lock, refused by name if missing or retired.
create or replace function erp.lock_active_team(p_team_id uuid)
returns erp.team
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  t erp.team;
begin
  select x.* into t from erp.team x where x.team_id = p_team_id for update;
  if not found then
    raise exception 'no team %', p_team_id
      using errcode = 'no_data_found', constraint = 'team_exists';
  end if;
  if t.status = 'retired' then
    raise exception 'team % is retired', t.name_en
      using errcode = 'restrict_violation', constraint = 'team_is_retired';
  end if;
  return t;
end;
$$;

create or replace function erp.create_team(
  p_decision_id uuid,
  p_team_id     uuid,
  p_name_en     text,
  p_name_ar     text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'write', null);
  perform erp.assert_team_decision_is_new(p_decision_id);

  if p_team_id is null then
    raise exception 'a team is named by its id'
      using errcode = 'not_null_violation', constraint = 'team_pkey';
  end if;
  if exists (select 1 from erp.team t where t.team_id = p_team_id) then
    raise exception 'team % is already made', p_team_id
      using errcode = 'unique_violation', constraint = 'team_created_once';
  end if;

  -- Two teams made at once under one name: one after the other.
  perform pg_advisory_xact_lock(hashtextextended('erp.team:names', 0));
  perform erp.assert_team_names(p_team_id, p_name_en, p_name_ar);

  insert into erp.team_decision (decision_id, kind, team_id, name_en, name_ar, actor_id, decided_at)
  values (p_decision_id, 'team_created', p_team_id, btrim(p_name_en), btrim(p_name_ar), p_actor_id, p_decided_at);
  insert into erp.team (team_id, name_en, name_ar, as_of_decision_id)
  values (p_team_id, btrim(p_name_en), btrim(p_name_ar), p_decision_id);
end;
$$;

create or replace function erp.rename_team(
  p_decision_id uuid,
  p_team_id     uuid,
  p_name_en     text,
  p_name_ar     text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  t erp.team;
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'write', null);
  perform erp.assert_team_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.team:names', 0));
  t := erp.lock_active_team(p_team_id);
  perform erp.assert_team_names(p_team_id, p_name_en, p_name_ar);
  if (t.name_en, t.name_ar) = (btrim(p_name_en), btrim(p_name_ar)) then
    raise exception 'team % is already called that', t.name_en
      using errcode = 'restrict_violation', constraint = 'team_unchanged';
  end if;

  insert into erp.team_decision (decision_id, kind, team_id, name_en, name_ar, actor_id, decided_at)
  values (p_decision_id, 'team_renamed', p_team_id, btrim(p_name_en), btrim(p_name_ar), p_actor_id, p_decided_at);
  update erp.team
     set name_en = btrim(p_name_en), name_ar = btrim(p_name_ar),
         as_of_decision_id = p_decision_id, updated_at = now()
   where team_id = p_team_id;
end;
$$;

-- Adds or removes one member. A person added is active; a person removed was a member.
create or replace function erp.change_team_member(
  p_decision_id uuid,
  p_team_id     uuid,
  p_person_id   uuid,
  p_kind        text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_status text;
  v_member text;
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'write', null);
  perform erp.assert_team_decision_is_new(p_decision_id);

  if p_kind is null or p_kind not in ('member_added', 'member_removed') then
    raise exception 'no member change %', p_kind
      using errcode = 'check_violation', constraint = 'team_decision_kind_is_known';
  end if;
  perform erp.lock_active_team(p_team_id);

  select p.status into v_status from erp.person p where p.person_id = p_person_id;
  if not found then
    raise exception 'no person %', p_person_id
      using errcode = 'no_data_found', constraint = 'team_member_person_exists';
  end if;
  if p_kind = 'member_added' and v_status <> 'active' then
    raise exception 'person % is not active', p_person_id
      using errcode = 'restrict_violation', constraint = 'team_member_is_active';
  end if;

  select m.status into v_member from erp.team_member m
   where m.team_id = p_team_id and m.person_id = p_person_id;
  if (p_kind = 'member_added') = (v_member is not distinct from 'member') then
    raise exception 'person % is already %', p_person_id,
      case p_kind when 'member_added' then 'a member' else 'not a member' end
      using errcode = 'restrict_violation', constraint = 'team_unchanged';
  end if;

  insert into erp.team_decision (decision_id, kind, team_id, person_id, actor_id, decided_at)
  values (p_decision_id, p_kind, p_team_id, p_person_id, p_actor_id, p_decided_at);
  insert into erp.team_member (team_id, person_id, status, as_of_decision_id)
  values (p_team_id, p_person_id, case p_kind when 'member_added' then 'member' else 'removed' end, p_decision_id)
  on conflict (team_id, person_id) do update
    set status = excluded.status, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- A retired team takes no new member and no new message; its conversations stay readable by its
-- members as they stood, and its history stays.
create or replace function erp.retire_team(
  p_decision_id uuid,
  p_team_id     uuid,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'write', null);
  perform erp.assert_team_decision_is_new(p_decision_id);
  perform erp.lock_active_team(p_team_id);

  insert into erp.team_decision (decision_id, kind, team_id, actor_id, decided_at)
  values (p_decision_id, 'team_retired', p_team_id, p_actor_id, p_decided_at);
  update erp.team set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where team_id = p_team_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The team reads
-- ---------------------------------------------------------------------------

create or replace function erp.teams(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'read', null);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'team_id', t.team_id, 'name_en', t.name_en, 'name_ar', t.name_ar, 'status', t.status,
             'members', (select count(*) from erp.team_member m where m.team_id = t.team_id and m.status = 'member'),
             'as_of_decision_id', t.as_of_decision_id)
           order by t.status, lower(t.name_en), t.team_id)
      from erp.team t), '[]'::jsonb);
end;
$$;

create or replace function erp.get_team(p_actor_id uuid, p_team_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  t erp.team;
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'read', null);
  select x.* into t from erp.team x where x.team_id = p_team_id;
  if not found then
    raise exception 'no team %', p_team_id
      using errcode = 'no_data_found', constraint = 'team_exists';
  end if;
  return jsonb_build_object(
    'team_id', t.team_id, 'name_en', t.name_en, 'name_ar', t.name_ar, 'status', t.status,
    'as_of_decision_id', t.as_of_decision_id,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'person_id', p.person_id, 'employee_number', p.employee_number,
               'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar, 'person_status', p.status)
             order by lower(p.full_name_en), p.person_id)
        from erp.team_member m join erp.person p on p.person_id = m.person_id
       where m.team_id = t.team_id and m.status = 'member'), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'decision_id', d.decision_id, 'kind', d.kind, 'person_id', d.person_id,
               'name_en', d.name_en, 'name_ar', d.name_ar, 'actor_id', d.actor_id, 'decided_at', d.decided_at)
             order by d.seq desc)
        from erp.team_decision d where d.team_id = t.team_id), '[]'::jsonb));
end;
$$;

-- The people a team may be given: every active person, by name and number, to whoever may change
-- teams. Names only, as the identity screens show them.
create or replace function erp.team_people(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.teams', 'write', null);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'person_id', p.person_id, 'employee_number', p.employee_number,
             'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar)
           order by lower(p.full_name_en), p.person_id)
      from erp.person p where p.status = 'active'), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- The message routes (T2) — people.messages, organisation-wide
-- ---------------------------------------------------------------------------

-- A message is stated, 1 to 4,000 characters once trimmed.
create or replace function erp.assert_message_body(p_body text)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_body is null or length(btrim(p_body)) not between 1 and 4000 then
    raise exception 'a message says something, in at most 4,000 characters'
      using errcode = 'check_violation', constraint = 'message_body_is_stated';
  end if;
end;
$$;

create or replace function erp.assert_message_is_new(p_message_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_message_id is null then
    raise exception 'a message is named by its id'
      using errcode = 'not_null_violation', constraint = 'message_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.message:' || p_message_id::text, 0));
  if exists (select 1 from erp.message m where m.message_id = p_message_id) then
    raise exception 'message % is already sent', p_message_id
      using errcode = 'unique_violation', constraint = 'message_pkey',
            hint = 'A retry of a call that already succeeded. Read the conversation to confirm.';
  end if;
end;
$$;

-- The message itself, and the sender's read mark moved to it: what someone wrote is not news to
-- them.
create or replace function erp.write_message(
  p_message_id      uuid,
  p_conversation_id uuid,
  p_sender_id       uuid,
  p_body            text,
  p_sent_at         timestamptz
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into erp.message (message_id, conversation_id, sender_id, body, sent_at)
  values (p_message_id, p_conversation_id, p_sender_id, btrim(p_body), p_sent_at);
  insert into erp.conversation_read (conversation_id, person_id, as_of_message_id)
  values (p_conversation_id, p_sender_id, p_message_id)
  on conflict (conversation_id, person_id) do update
    set as_of_message_id = excluded.as_of_message_id, updated_at = now();
end;
$$;

-- Starts a conversation, with its first message. Between people: p_person_ids names the others,
-- 1 to 50 active people, never the sender. To a team: p_team_id names an active team, and
-- p_person_ids is empty.
create or replace function erp.start_conversation(
  p_conversation_id uuid,
  p_message_id      uuid,
  p_kind            text,
  p_team_id         uuid,
  p_person_ids      uuid[],
  p_subject         text,
  p_body            text,
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_sent_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_people uuid[];
  v_bad    uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'write', p_facility_id);

  if p_conversation_id is null then
    raise exception 'a conversation is named by its id'
      using errcode = 'not_null_violation', constraint = 'conversation_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.conversation:' || p_conversation_id::text, 0));
  if exists (select 1 from erp.conversation c where c.conversation_id = p_conversation_id) then
    raise exception 'conversation % is already started', p_conversation_id
      using errcode = 'unique_violation', constraint = 'conversation_pkey',
            hint = 'A retry of a call that already succeeded. Read the conversation to confirm.';
  end if;
  perform erp.assert_message_is_new(p_message_id);

  if p_kind is null or p_kind not in ('people', 'team') then
    raise exception 'no conversation kind %', p_kind
      using errcode = 'check_violation', constraint = 'conversation_kind_is_known';
  end if;
  if p_subject is null or length(btrim(p_subject)) not between 1 and 120 then
    raise exception 'a conversation has a subject, in at most 120 characters'
      using errcode = 'check_violation', constraint = 'conversation_subject_is_short';
  end if;
  perform erp.assert_message_body(p_body);

  if p_kind = 'team' then
    if p_team_id is null or coalesce(cardinality(p_person_ids), 0) <> 0 then
      raise exception 'a conversation to a team names the team and no one else'
        using errcode = 'check_violation', constraint = 'conversation_names_its_team';
    end if;
    -- Shared, so a retirement waits for a conversation in flight, and one after it is refused.
    perform 1 from erp.team t where t.team_id = p_team_id for share;
    if not found then
      raise exception 'no team %', p_team_id
        using errcode = 'no_data_found', constraint = 'team_exists';
    end if;
    if (select t.status from erp.team t where t.team_id = p_team_id) = 'retired' then
      raise exception 'team % is retired', p_team_id
        using errcode = 'restrict_violation', constraint = 'team_is_retired';
    end if;
  else
    if p_team_id is not null then
      raise exception 'a conversation between people names no team'
        using errcode = 'check_violation', constraint = 'conversation_names_its_team';
    end if;
    select array_agg(distinct x) into v_people from unnest(p_person_ids) x;
    if v_people is null or cardinality(v_people) <> cardinality(p_person_ids)
       or array_position(p_person_ids, null) is not null then
      raise exception 'a conversation names each person once'
        using errcode = 'check_violation', constraint = 'conversation_people_named_once';
    end if;
    if cardinality(v_people) > 50 then
      raise exception 'a conversation is between at most 50 others'
        using errcode = 'check_violation', constraint = 'conversation_people_are_few';
    end if;
    if p_actor_id = any (v_people) then
      raise exception 'a conversation names the others, never the sender'
        using errcode = 'check_violation', constraint = 'conversation_names_others';
    end if;
    select x into v_bad from unnest(v_people) x
     where not exists (select 1 from erp.person p where p.person_id = x and p.status = 'active')
     limit 1;
    if v_bad is not null then
      raise exception 'person % is not an active person', v_bad
        using errcode = 'restrict_violation', constraint = 'conversation_person_is_active';
    end if;
  end if;

  insert into erp.conversation (conversation_id, kind, team_id, subject, started_by, started_at)
  values (p_conversation_id, p_kind, p_team_id, btrim(p_subject), p_actor_id, p_sent_at);
  if p_kind = 'people' then
    insert into erp.conversation_person (conversation_id, person_id)
    select p_conversation_id, x from unnest(v_people || p_actor_id) x;
  end if;
  perform erp.write_message(p_message_id, p_conversation_id, p_actor_id, p_body, p_sent_at);
end;
$$;

-- A reply, in a conversation the sender may read. A team's must still be active.
create or replace function erp.send_message(
  p_message_id      uuid,
  p_conversation_id uuid,
  p_body            text,
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_sent_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.conversation;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'write', p_facility_id);
  perform erp.assert_message_is_new(p_message_id);
  perform erp.assert_message_body(p_body);

  select x.* into c from erp.conversation x where x.conversation_id = p_conversation_id;
  if not found or not erp.conversation_is_open_to(p_actor_id, p_conversation_id) then
    raise exception 'no conversation %', p_conversation_id
      using errcode = 'no_data_found', constraint = 'conversation_exists';
  end if;
  if c.kind = 'team' then
    perform 1 from erp.team t where t.team_id = c.team_id for share;
    if (select t.status from erp.team t where t.team_id = c.team_id) = 'retired' then
      raise exception 'the team is retired: its conversations take no new message'
        using errcode = 'restrict_violation', constraint = 'team_is_retired';
    end if;
  end if;

  perform erp.write_message(p_message_id, p_conversation_id, p_actor_id, p_body, p_sent_at);
end;
$$;

-- Marks a conversation read up to a message in it. A mark already past it is left where it is,
-- so two tabs reading at once never move it back.
create or replace function erp.mark_conversation_read(
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_conversation_id uuid,
  p_message_id      uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_seq  bigint;
  v_read bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'read', p_facility_id);
  if not erp.conversation_is_open_to(p_actor_id, p_conversation_id) then
    raise exception 'no conversation %', p_conversation_id
      using errcode = 'no_data_found', constraint = 'conversation_exists';
  end if;
  select m.seq into v_seq from erp.message m
   where m.message_id = p_message_id and m.conversation_id = p_conversation_id;
  if not found then
    raise exception 'no message % in conversation %', p_message_id, p_conversation_id
      using errcode = 'no_data_found', constraint = 'message_exists';
  end if;

  select m.seq into v_read
    from erp.conversation_read r join erp.message m on m.message_id = r.as_of_message_id
   where r.conversation_id = p_conversation_id and r.person_id = p_actor_id
     for update of r;
  if v_read >= v_seq then
    return;
  end if;
  insert into erp.conversation_read (conversation_id, person_id, as_of_message_id)
  values (p_conversation_id, p_actor_id, p_message_id)
  on conflict (conversation_id, person_id) do update
    set as_of_message_id = excluded.as_of_message_id, updated_at = now()
    where (select m.seq from erp.message m where m.message_id = erp.conversation_read.as_of_message_id) < v_seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- The message reads
-- ---------------------------------------------------------------------------

-- Who a person may write to (T2): every active person but themselves, and every active team.
-- Names only, as the identity screens show them.
create or replace function erp.message_recipients(p_actor_id uuid, p_facility_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'write', p_facility_id);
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
        from erp.team t where t.status = 'active'), '[]'::jsonb));
end;
$$;

-- A person's conversations, newest message first, a page at a time: p_before is the last
-- message seq of the previous page's last conversation, NULL for the first page.
create or replace function erp.my_conversations(p_actor_id uuid, p_facility_id uuid, p_before bigint, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'read', p_facility_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'a page is 1 to 100 conversations'
      using errcode = 'check_violation', constraint = 'conversation_page_is_bounded';
  end if;
  return jsonb_build_object(
    'unread', (
      select count(*)
        from erp.conversations_open_to(p_actor_id) o(conversation_id)
        join erp.message m on m.conversation_id = o.conversation_id
        left join erp.conversation_read r on r.conversation_id = o.conversation_id and r.person_id = p_actor_id
        left join erp.message rm on rm.message_id = r.as_of_message_id
       where m.sender_id <> p_actor_id and m.seq > coalesce(rm.seq, 0)),
    'conversations', coalesce((
      select jsonb_agg(row_to_json(x)::jsonb order by x.last_seq::bigint desc)
        from (
          select c.conversation_id, c.kind, c.subject, c.team_id,
                 t.name_en as team_name_en, t.name_ar as team_name_ar,
                 c.started_by, c.started_at,
                 last.seq::text as last_seq, last.sender_id as last_sender_id, last.sent_at as last_sent_at,
                 (select count(*) from erp.message m
                   where m.conversation_id = c.conversation_id and m.sender_id <> p_actor_id
                     and m.seq > coalesce(rm.seq, 0)) as unread,
                 (select count(*) from erp.conversation_person cp where cp.conversation_id = c.conversation_id) as people
            from erp.conversations_open_to(p_actor_id) o(conversation_id)
            join erp.conversation c on c.conversation_id = o.conversation_id
            left join erp.team t on t.team_id = c.team_id
            cross join lateral (
              select m.seq, m.sender_id, m.sent_at from erp.message m
               where m.conversation_id = c.conversation_id order by m.seq desc limit 1) last
            left join erp.conversation_read r on r.conversation_id = c.conversation_id and r.person_id = p_actor_id
            left join erp.message rm on rm.message_id = r.as_of_message_id
           where p_before is null or last.seq < p_before
           order by last.seq desc
           limit p_limit) x), '[]'::jsonb));
end;
$$;

-- One conversation: who it is between, and its messages, newest first, a page at a time.
create or replace function erp.get_conversation(
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_conversation_id uuid,
  p_before          bigint,
  p_limit           integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.conversation;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'read', p_facility_id);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 messages'
      using errcode = 'check_violation', constraint = 'message_page_is_bounded';
  end if;
  select x.* into c from erp.conversation x where x.conversation_id = p_conversation_id;
  if not found or not erp.conversation_is_open_to(p_actor_id, p_conversation_id) then
    raise exception 'no conversation %', p_conversation_id
      using errcode = 'no_data_found', constraint = 'conversation_exists';
  end if;
  return jsonb_build_object(
    'conversation_id', c.conversation_id, 'kind', c.kind, 'subject', c.subject,
    'started_by', c.started_by, 'started_at', c.started_at,
    'team', (select jsonb_build_object('team_id', t.team_id, 'name_en', t.name_en, 'name_ar', t.name_ar,
                                       'status', t.status)
               from erp.team t where t.team_id = c.team_id),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('person_id', p.person_id, 'full_name_en', p.full_name_en,
                                          'full_name_ar', p.full_name_ar)
             order by lower(p.full_name_en), p.person_id)
        from erp.conversation_person cp join erp.person p on p.person_id = cp.person_id
       where cp.conversation_id = c.conversation_id), '[]'::jsonb),
    'read_to', (select m.seq::text from erp.conversation_read r join erp.message m on m.message_id = r.as_of_message_id
                 where r.conversation_id = c.conversation_id and r.person_id = p_actor_id),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'message_id', m.message_id, 'seq', m.seq::text, 'sender_id', m.sender_id,
               'sender_name_en', p.full_name_en, 'sender_name_ar', p.full_name_ar,
               'body', m.body, 'sent_at', m.sent_at)
             order by m.seq desc)
        from (select * from erp.message m
               where m.conversation_id = c.conversation_id and (p_before is null or m.seq < p_before)
               order by m.seq desc limit p_limit) m
        join erp.person p on p.person_id = m.sender_id), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- The capabilities (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('people.teams', 'Teams', 'الفرق',
   array['IAM-003', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00'),
  ('people.messages', 'Messages', 'الرسائل',
   array['SUP-007', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- WHERE A RIGHT IS ASKED. Teams are the organisation's, and asked organisation-wide. Messages are
-- asked where the person works, as every right is (the facility the console works at, or the
-- organisation): a branch worker holds their role at their branch, and writes from it. What
-- they read is not narrowed by it: a conversation is the people's in it, wherever they work.
--
-- A real database's only role is the administrator (0011). Who else writes, and who manages
-- teams, is the roles screen's (0060) and the seed's.
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'people.teams', 'read'),
  ('administrator', 'people.teams', 'write'),
  ('administrator', 'people.messages', 'read'),
  ('administrator', 'people.messages', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.create_team(uuid, uuid, text, text, uuid, timestamptz),
  erp.rename_team(uuid, uuid, text, text, uuid, timestamptz),
  erp.change_team_member(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.retire_team(uuid, uuid, uuid, timestamptz),
  erp.teams(uuid),
  erp.get_team(uuid, uuid),
  erp.team_people(uuid),
  erp.start_conversation(uuid, uuid, text, uuid, uuid[], text, text, uuid, uuid, timestamptz),
  erp.send_message(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.mark_conversation_read(uuid, uuid, uuid, uuid),
  erp.message_recipients(uuid, uuid),
  erp.my_conversations(uuid, uuid, bigint, integer),
  erp.get_conversation(uuid, uuid, uuid, bigint, integer)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule). erp_app holds no table here: every
-- read and write goes through a route above.
do $$
declare
  t text;
begin
  foreach t in array array['team_decision', 'team', 'team_member', 'conversation', 'conversation_person',
                           'message', 'conversation_read'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

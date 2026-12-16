-- 0091 · Requests — a piece of work asked of one person, with a day it is due
--
-- Requirements: SUP-007 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0101 (proposed) · invariants I-1, I-7, I-8
--
-- The feature-gap plan's Wave 7, step 2: requests and driver tasks (gap 21), and "Ask someone
-- about this screen" (gap 11). In the warehouse a request was a WhatsApp message nobody could
-- find again: who was asked, by when, and whether it was done lived in somebody's memory.
--
-- A REQUEST HAS ONE OWNER AND A DUE DAY. Whoever raises it names one active person who owns it
-- and the calendar day it is due. A driver's task is a request whose owner is a driver: no
-- kind of its own, so it is read, moved and finished as every other.
--
-- WHO MOVES IT (ADR-0101, R1 as recommended pending the owner's answer):
--   * the owner marks it done, with a note if they wish; it is then closed;
--   * the person who raised it reopens a done request, with a reason, or cancels an open one,
--     with a reason;
--   * either of them hands it to another active person, or moves its due day.
-- A request is never deleted. Its title and words are written once; what moves is its owner,
-- its due day and its state, each by a recorded decision (I-7, I-8).
--
-- ABOUT A SCREEN. A request may name the console page it is about: the menu entry and the page's
-- address, so the owner opens what the asker was looking at. Neither is checked against data:
-- they are where to look, never what is there; the owner still reads only what their rights let
-- them read.
--
-- WHO READS IT: the person who raised it and its owner, nobody else. Another person's request
-- answers as missing, as every record a person may not open does. Rights are asked where the
-- person works, as messages' are (0090): a branch worker raises from their branch.
--
-- THE BELL. Nothing here reaches the bell yet: Wave 7's step 3 does, with each person's
-- choices, and with references only.
--
-- people.requests SHIPS HIDDEN, as every module's capability does.

-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The request log — append-only
-- ---------------------------------------------------------------------------

create table erp.request_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint request_decision_seq_key unique,
  kind         text        not null
    constraint request_decision_kind_is_known
      check (kind in ('raised', 'reassigned', 'due_changed', 'done', 'reopened', 'cancelled')),
  -- B-11: never nulled; a request is never deleted. Minted by the console when it is raised.
  request_id   uuid        not null,
  -- The owner it was given to: stated when raised and when handed on, empty otherwise.
  owner_id     uuid        constraint request_decision_owner_exists
                             references erp.person (person_id) on delete no action,
  -- The day it is due: stated when raised and when moved, empty otherwise.
  due_on       date,
  -- Why it was reopened or cancelled (required), or a note on a hand-on or done (optional).
  reason       text
    constraint request_decision_reason_is_short check (reason is null or length(btrim(reason)) between 1 and 500),
  -- Where it was decided from: the facility the person worked at, or none for the organisation.
  facility_id  uuid        constraint request_decision_facility_exists
                             references erp.facility (facility_id) on delete no action,
  actor_id     uuid        not null constraint request_decision_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint request_decision_names_its_owner check ((kind in ('raised', 'reassigned')) = (owner_id is not null)),
  constraint request_decision_names_its_day check ((kind in ('raised', 'due_changed')) = (due_on is not null)),
  constraint request_decision_reason_is_stated check (kind not in ('reopened', 'cancelled') or reason is not null),
  constraint request_decision_about unique (decision_id, request_id)
);

comment on table erp.request_decision is
  'Append-only record of every request raised, handed on, moved, done, reopened or cancelled (ADR-0101).';

create index ix_request_decision_request on erp.request_decision (request_id, seq desc);

create or replace function erp.request_log_is_append_only()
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
          hint = 'Decide about the request again. What was decided before is not unmade by deleting the record of it.';
end;
$$;

create trigger request_decision_append_only
  before update or delete or truncate on erp.request_decision
  for each statement
  execute function erp.request_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The requests (I-8) — a projection of their decisions
-- ---------------------------------------------------------------------------

create table erp.request (
  request_id        uuid        primary key,
  title             text        not null
    constraint request_title_is_short check (length(btrim(title)) between 1 and 120),
  body              text
    constraint request_body_is_short check (body is null or length(btrim(body)) between 1 and 4000),
  -- The console page it is about: a menu entry, and the page's address within the console.
  about_screen      text
    constraint request_about_screen_is_a_menu_id check (about_screen is null or about_screen ~ '^[a-z][a-z0-9_]{0,39}$'),
  about_path        text
    constraint request_about_path_is_a_page check (about_path is null or about_path ~ '^#[a-z0-9_/-]{0,199}$'),
  raised_by         uuid        not null constraint request_raised_by_is_a_person
                                  references erp.person (person_id) on delete no action,
  raised_at         timestamptz not null,
  facility_id       uuid        constraint request_facility_exists
                                  references erp.facility (facility_id) on delete no action,
  owner_id          uuid        not null constraint request_owner_is_a_person
                                  references erp.person (person_id) on delete no action,
  due_on            date        not null,
  status            text        not null default 'open'
    constraint request_status_is_known check (status in ('open', 'done', 'cancelled')),
  as_of_decision_id uuid        not null constraint request_as_of_decision_id_fkey
                                  references erp.request_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint request_stamp_is_its_own foreign key (as_of_decision_id, request_id)
    references erp.request_decision (decision_id, request_id),
  constraint request_about_names_a_screen check (about_path is null or about_screen is not null)
);

comment on table erp.request is
  'A request: its raising, and the latest decision about its owner, day and state (I-8, db-check requests-match-their-decisions). Never deleted.';

create index ix_request_owner on erp.request (owner_id, status, due_on);
create index ix_request_raised_by on erp.request (raised_by, status, due_on);

-- What was asked, by whom and when, is fixed; a cancelled request stays cancelled; a request is
-- never deleted or truncated. Binds the owner too.
create or replace function erp.request_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'erp.request is never truncated: a request is cancelled, by a decision'
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'erp.request is never deleted: a request is cancelled, by a decision'
      using errcode = 'restrict_violation', constraint = 'request_never_deleted';
  end if;
  if (new.request_id, new.title, new.body, new.about_screen, new.about_path, new.raised_by, new.raised_at, new.facility_id)
     is distinct from
     (old.request_id, old.title, old.body, old.about_screen, old.about_path, old.raised_by, old.raised_at, old.facility_id) then
    raise exception 'what was asked, by whom and when, is written once'
      using errcode = 'restrict_violation', constraint = 'request_fixed';
  end if;
  if old.status = 'cancelled' then
    raise exception 'a cancelled request stays cancelled'
      using errcode = 'restrict_violation', constraint = 'request_cancelled_is_final';
  end if;
  return new;
end;
$$;

create trigger request_is_fixed
  before update or delete on erp.request
  for each row execute function erp.request_is_fixed();
create trigger request_never_truncated
  before truncate on erp.request
  for each statement execute function erp.request_is_fixed();

-- ---------------------------------------------------------------------------
-- The request routes — people.requests, asked where the person works
-- ---------------------------------------------------------------------------

-- The organisation's calendar day at a moment. Requests are the organisation's, and its day is
-- Riyadh's, as every report's (ADR-0035).
create or replace function erp.request_day(p_at timestamptz)
returns date
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select (p_at at time zone 'Asia/Riyadh')::date $$;

create or replace function erp.assert_request_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_decision_id is null then
    raise exception 'a decision is named by its id'
      using errcode = 'not_null_violation', constraint = 'request_decision_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.request_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.request_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'request_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the request to confirm.';
  end if;
end;
$$;

-- An active person to own a request.
create or replace function erp.assert_request_owner(p_owner_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_status text;
begin
  select p.status into v_status from erp.person p where p.person_id = p_owner_id;
  if not found or v_status <> 'active' then
    raise exception 'a request is given to an active person'
      using errcode = 'restrict_violation', constraint = 'request_owner_is_active';
  end if;
end;
$$;

-- A due day, never before the day it is set on.
create or replace function erp.assert_request_due(p_due_on date, p_decided_at timestamptz)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_due_on is null or p_due_on < erp.request_day(p_decided_at) then
    raise exception 'a request is due today or later'
      using errcode = 'check_violation', constraint = 'request_due_is_ahead';
  end if;
end;
$$;

-- The request, under its row lock, if the actor may read it: its raiser or its owner. Anyone
-- else is told it is missing, as for every record a person may not open.
create or replace function erp.lock_request_for(p_actor_id uuid, p_request_id uuid)
returns erp.request
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  r erp.request;
begin
  select x.* into r from erp.request x where x.request_id = p_request_id for update;
  if not found or p_actor_id not in (r.raised_by, r.owner_id) then
    raise exception 'no request %', p_request_id
      using errcode = 'no_data_found', constraint = 'request_exists';
  end if;
  return r;
end;
$$;

create or replace function erp.assert_request_is_open(r erp.request)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if r.status <> 'open' then
    raise exception 'request is %', r.status
      using errcode = 'restrict_violation', constraint = 'request_is_open';
  end if;
end;
$$;

create or replace function erp.request_reason(p_reason text, p_required boolean)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_reason is null or btrim(p_reason) = '' then
    if p_required then
      raise exception 'a reason is stated'
        using errcode = 'check_violation', constraint = 'request_decision_reason_is_stated';
    end if;
    return null;
  end if;
  if length(btrim(p_reason)) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'request_decision_reason_is_short';
  end if;
  return btrim(p_reason);
end;
$$;

create or replace function erp.raise_request(
  p_decision_id  uuid,
  p_request_id   uuid,
  p_title        text,
  p_body         text,
  p_owner_id     uuid,
  p_due_on       date,
  p_about_screen text,
  p_about_path   text,
  p_actor_id     uuid,
  p_facility_id  uuid,
  p_decided_at   timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);

  if p_request_id is null then
    raise exception 'a request is named by its id'
      using errcode = 'not_null_violation', constraint = 'request_pkey';
  end if;
  if exists (select 1 from erp.request r where r.request_id = p_request_id) then
    raise exception 'request % is already raised', p_request_id
      using errcode = 'unique_violation', constraint = 'request_raised_once';
  end if;
  if p_title is null or length(btrim(p_title)) not between 1 and 120 then
    raise exception 'a request has a title, in at most 120 characters'
      using errcode = 'check_violation', constraint = 'request_title_is_short';
  end if;
  if v_body is not null and length(v_body) > 4000 then
    raise exception 'a request''s words are at most 4,000 characters'
      using errcode = 'check_violation', constraint = 'request_body_is_short';
  end if;
  if p_about_path is not null and p_about_screen is null then
    raise exception 'a page is named with its menu entry'
      using errcode = 'check_violation', constraint = 'request_about_names_a_screen';
  end if;
  if p_about_screen is not null and p_about_screen !~ '^[a-z][a-z0-9_]{0,39}$' then
    raise exception 'a menu entry is a lower-case id'
      using errcode = 'check_violation', constraint = 'request_about_screen_is_a_menu_id';
  end if;
  if p_about_path is not null and p_about_path !~ '^#[a-z0-9_/-]{0,199}$' then
    raise exception 'a page is a console address beginning #'
      using errcode = 'check_violation', constraint = 'request_about_path_is_a_page';
  end if;
  perform erp.assert_request_owner(p_owner_id);
  perform erp.assert_request_due(p_due_on, p_decided_at);

  insert into erp.request_decision (decision_id, kind, request_id, owner_id, due_on, facility_id, actor_id, decided_at)
  values (p_decision_id, 'raised', p_request_id, p_owner_id, p_due_on, p_facility_id, p_actor_id, p_decided_at);
  insert into erp.request (request_id, title, body, about_screen, about_path, raised_by, raised_at, facility_id,
                           owner_id, due_on, as_of_decision_id)
  values (p_request_id, btrim(p_title), v_body, p_about_screen, p_about_path, p_actor_id, p_decided_at, p_facility_id,
          p_owner_id, p_due_on, p_decision_id);
end;
$$;

-- Handed on to another active person, by its raiser or its owner, while open.
create or replace function erp.reassign_request(
  p_decision_id uuid,
  p_request_id  uuid,
  p_owner_id    uuid,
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
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);
  r := erp.lock_request_for(p_actor_id, p_request_id);
  perform erp.assert_request_is_open(r);
  perform erp.assert_request_owner(p_owner_id);
  if p_owner_id = r.owner_id then
    raise exception 'the request is already theirs'
      using errcode = 'restrict_violation', constraint = 'request_unchanged';
  end if;

  insert into erp.request_decision (decision_id, kind, request_id, owner_id, reason, facility_id, actor_id, decided_at)
  values (p_decision_id, 'reassigned', p_request_id, p_owner_id, erp.request_reason(p_reason, false),
          p_facility_id, p_actor_id, p_decided_at);
  update erp.request set owner_id = p_owner_id, as_of_decision_id = p_decision_id, updated_at = now()
   where request_id = p_request_id;
end;
$$;

-- Its due day moved, by its raiser or its owner, while open; never before today.
create or replace function erp.change_request_due(
  p_decision_id uuid,
  p_request_id  uuid,
  p_due_on      date,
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
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);
  r := erp.lock_request_for(p_actor_id, p_request_id);
  perform erp.assert_request_is_open(r);
  perform erp.assert_request_due(p_due_on, p_decided_at);
  if p_due_on = r.due_on then
    raise exception 'the request is already due then'
      using errcode = 'restrict_violation', constraint = 'request_unchanged';
  end if;

  insert into erp.request_decision (decision_id, kind, request_id, due_on, facility_id, actor_id, decided_at)
  values (p_decision_id, 'due_changed', p_request_id, p_due_on, p_facility_id, p_actor_id, p_decided_at);
  update erp.request set due_on = p_due_on, as_of_decision_id = p_decision_id, updated_at = now()
   where request_id = p_request_id;
end;
$$;

-- Done (R1): by its owner alone, with a note if they wish. Closed at once; its raiser may reopen it.
create or replace function erp.finish_request(
  p_decision_id uuid,
  p_request_id  uuid,
  p_note        text,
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
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);
  r := erp.lock_request_for(p_actor_id, p_request_id);
  perform erp.assert_request_is_open(r);
  if p_actor_id <> r.owner_id then
    raise exception 'only the request''s owner marks it done'
      using errcode = 'insufficient_privilege', constraint = 'request_done_by_its_owner';
  end if;

  insert into erp.request_decision (decision_id, kind, request_id, reason, facility_id, actor_id, decided_at)
  values (p_decision_id, 'done', p_request_id, erp.request_reason(p_note, false), p_facility_id, p_actor_id, p_decided_at);
  update erp.request set status = 'done', as_of_decision_id = p_decision_id, updated_at = now()
   where request_id = p_request_id;
end;
$$;

-- Reopened by its raiser, with a reason, once done. It keeps its owner and due day; either may
-- then be moved.
create or replace function erp.reopen_request(
  p_decision_id uuid,
  p_request_id  uuid,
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
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);
  r := erp.lock_request_for(p_actor_id, p_request_id);
  if r.status <> 'done' then
    raise exception 'only a done request is reopened'
      using errcode = 'restrict_violation', constraint = 'request_is_done';
  end if;
  if p_actor_id <> r.raised_by then
    raise exception 'only whoever raised the request reopens it'
      using errcode = 'insufficient_privilege', constraint = 'request_decided_by_its_raiser';
  end if;

  insert into erp.request_decision (decision_id, kind, request_id, reason, facility_id, actor_id, decided_at)
  values (p_decision_id, 'reopened', p_request_id, erp.request_reason(p_reason, true), p_facility_id, p_actor_id, p_decided_at);
  update erp.request set status = 'open', as_of_decision_id = p_decision_id, updated_at = now()
   where request_id = p_request_id;
end;
$$;

-- Cancelled by its raiser, with a reason, while open. Final.
create or replace function erp.cancel_request(
  p_decision_id uuid,
  p_request_id  uuid,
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
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  perform erp.assert_request_decision_is_new(p_decision_id);
  r := erp.lock_request_for(p_actor_id, p_request_id);
  perform erp.assert_request_is_open(r);
  if p_actor_id <> r.raised_by then
    raise exception 'only whoever raised the request cancels it'
      using errcode = 'insufficient_privilege', constraint = 'request_decided_by_its_raiser';
  end if;

  insert into erp.request_decision (decision_id, kind, request_id, reason, facility_id, actor_id, decided_at)
  values (p_decision_id, 'cancelled', p_request_id, erp.request_reason(p_reason, true), p_facility_id, p_actor_id, p_decided_at);
  update erp.request set status = 'cancelled', as_of_decision_id = p_decision_id, updated_at = now()
   where request_id = p_request_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The request reads
-- ---------------------------------------------------------------------------

create or replace function erp.request_row(r erp.request, p_today date)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'request_id', r.request_id, 'title', r.title, 'about_screen', r.about_screen, 'about_path', r.about_path,
    'raised_by', r.raised_by, 'raised_by_name_en', rb.full_name_en, 'raised_by_name_ar', rb.full_name_ar,
    'raised_at', r.raised_at,
    'owner_id', r.owner_id, 'owner_name_en', ow.full_name_en, 'owner_name_ar', ow.full_name_ar,
    'due_on', r.due_on, 'status', r.status, 'late', r.status = 'open' and r.due_on < p_today,
    'as_of_decision_id', r.as_of_decision_id)
  from erp.person rb, erp.person ow
  where rb.person_id = r.raised_by and ow.person_id = r.owner_id
$$;

-- A person's requests: those they own and those they raised, open ones first by due day, then
-- closed ones newest first. `closed` asks for the closed ones too (at most 200 of each list).
create or replace function erp.my_requests(p_actor_id uuid, p_facility_id uuid, p_closed boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today date := erp.request_day(now());
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'read', p_facility_id);
  if p_closed is null then
    raise exception 'say whether closed requests are listed'
      using errcode = 'not_null_violation', constraint = 'request_list_is_stated';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'mine', coalesce((
      select jsonb_agg(erp.request_row(x, v_today) order by x.status <> 'open', x.due_on, x.raised_at, x.request_id)
        from (select r.* from erp.request r
               where r.owner_id = p_actor_id and (p_closed or r.status = 'open')
               order by r.status <> 'open', r.due_on, r.raised_at, r.request_id limit 200) x), '[]'::jsonb),
    'asked', coalesce((
      select jsonb_agg(erp.request_row(x, v_today) order by x.status <> 'open', x.due_on, x.raised_at, x.request_id)
        from (select r.* from erp.request r
               where r.raised_by = p_actor_id and (p_closed or r.status = 'open')
               order by r.status <> 'open', r.due_on, r.raised_at, r.request_id limit 200) x), '[]'::jsonb));
end;
$$;

-- One request with its words and its history, newest first, to its raiser or owner.
create or replace function erp.get_request(p_actor_id uuid, p_facility_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r erp.request;
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'read', p_facility_id);
  select x.* into r from erp.request x where x.request_id = p_request_id;
  if not found or p_actor_id not in (r.raised_by, r.owner_id) then
    raise exception 'no request %', p_request_id
      using errcode = 'no_data_found', constraint = 'request_exists';
  end if;
  return erp.request_row(r, erp.request_day(now())) || jsonb_build_object(
    'body', r.body,
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'decision_id', d.decision_id, 'kind', d.kind, 'owner_id', d.owner_id,
               'owner_name_en', o.full_name_en, 'owner_name_ar', o.full_name_ar,
               'due_on', d.due_on, 'reason', d.reason, 'actor_id', d.actor_id,
               'actor_name_en', a.full_name_en, 'actor_name_ar', a.full_name_ar, 'decided_at', d.decided_at)
             order by d.seq desc)
        from erp.request_decision d
        join erp.person a on a.person_id = d.actor_id
        left join erp.person o on o.person_id = d.owner_id
       where d.request_id = r.request_id), '[]'::jsonb));
end;
$$;

-- Who a request may be given to: every active person, the asker included (a note to self).
create or replace function erp.request_owners(p_actor_id uuid, p_facility_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'write', p_facility_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'person_id', p.person_id, 'employee_number', p.employee_number,
             'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar)
           order by lower(p.full_name_en), p.person_id)
      from erp.person p where p.status = 'active'), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('people.requests', 'Requests', 'الطلبات',
   array['SUP-007', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'people.requests', 'read'),
  ('administrator', 'people.requests', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.raise_request(uuid, uuid, text, text, uuid, date, text, text, uuid, uuid, timestamptz),
  erp.reassign_request(uuid, uuid, uuid, text, uuid, uuid, timestamptz),
  erp.change_request_due(uuid, uuid, date, uuid, uuid, timestamptz),
  erp.finish_request(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.reopen_request(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.cancel_request(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.my_requests(uuid, uuid, boolean),
  erp.get_request(uuid, uuid, uuid),
  erp.request_owners(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['request_decision', 'request'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

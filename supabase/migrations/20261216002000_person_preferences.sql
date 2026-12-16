-- 0035 · Person preferences — the console's language and favourite screens, kept on the person
--
-- Requirements: PRG-014 · IAM-008 · CAP-P04
-- ADR-0025 · ADR-0043 (proposed) · invariants I-7, I-8
--
-- The feature-gap plan's Phase 1, gaps 3 and 4. The warehouse kept a reader's language in
-- the browser alone, so a person moving between the shared desks of a warehouse and a
-- factory met the other language at every one. The owner's answers of 2026-12-16:
--   P1  a person's FAVOURITE SCREENS are kept on the person, with their language, so they
--       follow them to any computer. Recent screens stay in the browser (screen-search.ts).
--   P2  ANYONE SIGNED IN may save their own language and favourites, and nobody else's: the
--       route is a fourth named exception to db-check's every-runtime-definer-route-is-gated,
--       beside the three session routes, and asks no capability. It acts only for the person
--       the edge resolved from the token (withSession), as erp.sign_out() ends only the
--       session its own token proves.
--
-- WHAT IS KEPT. A language ('ar' or 'en') and up to 24 menu ids, in the order starred. Menu
-- ids, never names or record ids: what a person may open is still decided screen by screen
-- (CAP-P04), and a favourite they can no longer open is simply not shown.
--
-- A PREFERENCE IS A DECISION, as every setting here is: in an append-only log, each entry
-- holding the preferences AS THEY STAND AFTER IT, and a projection stamped with the latest
-- (I-8). A favourite is starred or unstarred one screen at a time, against the projection
-- under its row lock, so two tabs starring two screens at once keep both: neither sends a
-- whole list read before the other's change.
--
-- Nothing here is a business record, so no reason is asked, and no capability gates it.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The decision log — append-only
-- ---------------------------------------------------------------------------

create table erp.person_preference_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint person_preference_decision_seq_key unique,
  kind         text        not null
    constraint person_preference_decision_kind_is_known
      check (kind in ('language_set', 'favourite_added', 'favourite_removed')),
  -- Whose preferences, and who decided: always the same person (P2). B-11: never nulled.
  person_id    uuid        not null constraint person_preference_decision_person_exists
                             references erp.person (person_id) on delete no action,
  -- The screen starred or unstarred; empty for a language.
  screen_id    text
    constraint person_preference_screen_is_a_menu_id check (screen_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  -- The preferences as they stand after this decision.
  language     text
    constraint person_preference_language_is_known check (language in ('ar', 'en')),
  favourites   text[]      not null
    constraint person_preference_favourites_are_few check (cardinality(favourites) <= 24),
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint person_preference_decision_names_its_screen check (
    (kind = 'language_set') = (screen_id is null)),
  constraint person_preference_decision_about unique (decision_id, person_id)
);

comment on table erp.person_preference_decision is
  'Append-only record of every language and favourite screen a person saved for themselves (ADR-0043): each entry holds the preferences as they stand after it.';

create or replace function erp.person_preference_log_is_append_only()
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
          hint = 'Save the preference again. What was saved before is not unmade by deleting the record of it.';
end;
$$;

create trigger person_preference_decision_append_only
  before update or delete or truncate on erp.person_preference_decision
  for each statement
  execute function erp.person_preference_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The preferences (I-8) — a projection of their decisions, one row per person
-- ---------------------------------------------------------------------------

create table erp.person_preference (
  person_id         uuid        primary key constraint person_preference_person_exists
                                  references erp.person (person_id) on delete no action,
  language          text
    constraint person_preference_language_is_known check (language in ('ar', 'en')),
  favourites        text[]      not null
    constraint person_preference_favourites_are_few check (cardinality(favourites) <= 24),
  as_of_decision_id uuid        not null constraint person_preference_as_of_decision_id_fkey
                                  references erp.person_preference_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint person_preference_stamp_is_theirs foreign key (as_of_decision_id, person_id)
    references erp.person_preference_decision (decision_id, person_id)
);

comment on table erp.person_preference is
  'A person''s language and favourite screens: the latest erp.person_preference_decision about them (I-8, db-check person-preferences-match-their-decisions).';

create or replace function erp.person_preference_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a preference is changed, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a person''s preferences are never deleted: they are changed, by a decision'
      using errcode = 'restrict_violation', constraint = 'person_preference_never_deleted';
  end if;
  if new.person_id is distinct from old.person_id then
    raise exception 'preferences stay the preferences of their person'
      using errcode = 'restrict_violation', constraint = 'person_preference_fixed';
  end if;
  return new;
end;
$$;

create trigger person_preference_is_fixed
  before update or delete on erp.person_preference
  for each row
  execute function erp.person_preference_is_fixed();
create trigger person_preference_never_truncated
  before truncate on erp.person_preference
  for each statement
  execute function erp.person_preference_is_fixed();

-- ---------------------------------------------------------------------------
-- The write route — the runtime's only way in
-- ---------------------------------------------------------------------------

-- p_person_id is the person the edge resolved from the caller's token, never one a request
-- names (ADR-0025, withSession). The route asks no permission (P2): it changes nothing but
-- that person's own preferences. It refuses a person who is not active, as a session would.
--
-- A retried call carries the decision id it was first sent with, and is answered 23505 on
-- person_preference_decision_pkey before anything else is judged, as every route here is.
-- A change that changes nothing — the language already set, a screen already starred or not
-- starred — is refused by name, so the console knows to read the preferences again.
create or replace function erp.save_my_preference(
  p_decision_id uuid,
  p_person_id   uuid,
  p_kind        text,
  p_language    text,
  p_screen_id   text,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_status     text;
  v_pref       erp.person_preference;
  v_language   text;
  v_favourites text[];
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.person_preference_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.person_preference_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'person_preference_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.my_preferences() to confirm.';
  end if;

  select p.status into v_status from erp.person p where p.person_id = p_person_id;
  if v_status is distinct from 'active' then
    raise exception 'person % is not an active person', p_person_id
      using errcode = 'restrict_violation', constraint = 'person_preference_person_is_active';
  end if;
  if p_kind not in ('language_set', 'favourite_added', 'favourite_removed') or p_kind is null then
    raise exception 'no preference kind %', p_kind
      using errcode = 'check_violation', constraint = 'person_preference_decision_kind_is_known';
  end if;

  -- One person's preferences change one at a time. The first, with no row yet to lock,
  -- under an advisory lock on the person, as 0024's first settings are.
  perform pg_advisory_xact_lock(hashtextextended('erp.person_preference:' || p_person_id::text, 0));
  select * into v_pref from erp.person_preference x where x.person_id = p_person_id for update;
  v_language := v_pref.language;
  v_favourites := coalesce(v_pref.favourites, array[]::text[]);

  if p_kind = 'language_set' then
    if p_language is null or p_language not in ('ar', 'en') then
      raise exception 'no language %', p_language
        using errcode = 'check_violation', constraint = 'person_preference_language_is_known';
    end if;
    if p_screen_id is not null then
      raise exception 'a language names no screen'
        using errcode = 'check_violation', constraint = 'person_preference_decision_names_its_screen';
    end if;
    if v_language is not distinct from p_language then
      raise exception 'the language is already %', p_language
        using errcode = 'restrict_violation', constraint = 'person_preference_unchanged';
    end if;
    v_language := p_language;
  else
    if p_language is not null then
      raise exception 'a favourite names no language'
        using errcode = 'check_violation', constraint = 'person_preference_decision_names_its_screen';
    end if;
    if p_screen_id is null or p_screen_id !~ '^[a-z][a-z0-9_]{0,63}$' then
      raise exception 'no screen %', p_screen_id
        using errcode = 'check_violation', constraint = 'person_preference_screen_is_a_menu_id';
    end if;
    if (p_kind = 'favourite_added') = (p_screen_id = any (v_favourites)) then
      raise exception 'screen % is already %', p_screen_id,
        case p_kind when 'favourite_added' then 'a favourite' else 'not a favourite' end
        using errcode = 'restrict_violation', constraint = 'person_preference_unchanged';
    end if;
    if p_kind = 'favourite_added' then
      if cardinality(v_favourites) >= 24 then
        raise exception 'at most 24 favourite screens'
          using errcode = 'check_violation', constraint = 'person_preference_favourites_are_few';
      end if;
      v_favourites := v_favourites || p_screen_id;
    else
      v_favourites := array_remove(v_favourites, p_screen_id);
    end if;
  end if;

  insert into erp.person_preference_decision (decision_id, kind, person_id, screen_id, language, favourites, decided_at)
  values (p_decision_id, p_kind, p_person_id, p_screen_id, v_language, v_favourites, p_decided_at);

  insert into erp.person_preference (person_id, language, favourites, as_of_decision_id)
  values (p_person_id, v_language, v_favourites, p_decision_id)
  on conflict (person_id) do update
    set language = excluded.language,
        favourites = excluded.favourites,
        as_of_decision_id = excluded.as_of_decision_id,
        updated_at = now();
end;
$$;

comment on function erp.save_my_preference(uuid, uuid, text, text, text, timestamptz) is
  'A person''s own language or one favourite screen (ADR-0043). Asks no permission: a named exception in db-check every-runtime-definer-route-is-gated, acting only for the person the edge resolved from the token.';

-- ---------------------------------------------------------------------------
-- The read — the person's own, as the session names them
-- ---------------------------------------------------------------------------

-- SECURITY INVOKER, as erp.viewer() is: it reads only what erp_app is granted below, and the
-- edge asks it only for the session's person. A person who never saved anything has no
-- language and no favourites.
create or replace function erp.my_preferences(p_person_id uuid)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'language', p.language,
    'favourites', to_jsonb(coalesce(p.favourites, array[]::text[])),
    'as_of_decision_id', p.as_of_decision_id)
  from (select 1) one
  left join erp.person_preference p on p.person_id = p_person_id;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.save_my_preference(uuid, uuid, text, text, text, timestamptz),
  erp.my_preferences(uuid)
to erp_app;

-- erp_app reads the projection, for erp.my_preferences(); it writes neither table.
grant select on erp.person_preference to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule).
alter table erp.person_preference_decision enable row level security;
alter table erp.person_preference_decision force row level security;
create policy erp_read_all on erp.person_preference_decision for select to erp_read using (true);
alter table erp.person_preference enable row level security;
alter table erp.person_preference force row level security;
create policy erp_read_all on erp.person_preference for select to erp_read using (true);
create policy erp_app_reads on erp.person_preference for select to erp_app using (true);

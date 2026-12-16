-- 0060 · Role administration — an administrator makes roles, chooses what each may do, and gives them to people
--
-- Requirements: IAM-003 · IAM-006 · IAM-008 · CAP-P04 · CAP-P08 · PRG-014
-- ADR-0022 · ADR-0070 (proposed) · invariants I-1, I-7
--
-- 0011 built the right half of the rule every route asks — capability open AND permission
-- granted — as three tables: a role (erp.role), what a role may do, one action on one
-- capability (erp.role_permission), and who holds a role, organisation-wide or at one facility
-- (erp.person_role). Who holds a role was always a decision, through erp.grant_role() and
-- erp.revoke_role(). WHAT A ROLE IS, and what it may do, was not: only a migration or the seed
-- could make a role or change its permissions, so a real database had the administrator and
-- nothing else, and a new way of dividing the work waited on a release.
--
-- THE OWNER'S ASK (2026-12-16): "every feature is a permission, and the administrator can
-- create roles and give them permissions." Every feature already is one: a capability, with
-- read, write and approve. The owner's answers that day (ADR-0070):
--   R1  the administrator makes roles, ticks what each may do, and gives roles to existing
--       people, organisation-wide or at one facility. Adding people and resetting PINs is the
--       users screen's, a sign-in change, and waits for it.
--   R2  the protected Administrator role may be given more, but never loses the permissions
--       that administer roles and capabilities (CAP-P08): the means of administration must not
--       be able to remove itself.
--   R3  a role is retired, never deleted, and only once nobody holds it; a retired role is
--       given to nobody again, and its history stays.
--
-- A CHANGE TO A ROLE IS A DECISION, as every setting here is: erp.role_decision, append-only,
-- with a reason, an actor and a moment; and, for a change of permissions, erp.role_permission_log,
-- one row per permission granted or revoked by it. One decision may grant and revoke several at
-- once, so a form of ticks is saved as one change with one reason.
--
-- WHY THE PROJECTIONS CARRY NO STAMP. Every module migration since 0012 inserts the permissions
-- its routes need into erp.role_permission, and the seed adds roles of its own; neither is a
-- decision, and both go on happening. A NOT NULL stamp (projection-stamp-is-mandatory) would
-- refuse every one of them. So the log records what an administrator changed, and db-check's
-- role-permissions-match-their-decisions holds the projection to it where it has spoken: every
-- permission whose latest decision granted it is held, every one whose latest revoked it is not,
-- and every role created here has the names its latest decision gave it.
--
-- WHO MAY. Every route here asks platform.identity_admin — read to see roles and people, write
-- to change them — organisation-wide, as 0011's routes do. The capability is protected
-- (CAP-P08), so it is never closed.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- A role is retired, never deleted (R3)
-- ---------------------------------------------------------------------------

alter table erp.role
  add column status text not null default 'active'
    constraint role_status_is_known check (status in ('active', 'retired'));

comment on column erp.role.status is
  'R3 (ADR-0070): a role is retired once nobody holds it, and is then given to nobody again. Never deleted: the decisions that name it go on naming it.';

-- A role key typed by an administrator: lower case, a letter first, as the seed's are.
create or replace function erp.role_key_is_well_formed(p_role_key text)
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
-- 'new' is the console's creation page (#roles/new), so no role may be called it (found in
-- review: a role keyed new could never be opened).
as $$ select p_role_key ~ '^[a-z][a-z0-9_]{1,39}$' and p_role_key <> 'new' $$;

-- ---------------------------------------------------------------------------
-- The decision log — append-only
-- ---------------------------------------------------------------------------

create table erp.role_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint role_decision_seq_key unique,
  kind         text        not null
    constraint role_decision_kind_is_known
      check (kind in ('role_created', 'role_renamed', 'permissions_changed', 'role_retired')),
  -- B-11: never nulled; a role is never deleted.
  role_key     text        not null constraint role_decision_role_exists
                             references erp.role (role_key) on delete no action,
  -- The names a role was created or renamed with; empty for any other kind.
  name_en      text,
  name_ar      text,
  reason       text        not null constraint role_decision_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id     uuid        not null constraint role_decision_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint role_decision_names_its_names check (
    (kind in ('role_created', 'role_renamed')) = (name_en is not null)
    and (name_en is null) = (name_ar is null)),
  constraint role_decision_names_are_short check (
    name_en is null or (length(btrim(name_en)) between 1 and 80 and length(btrim(name_ar)) between 1 and 80))
);

comment on table erp.role_decision is
  'Append-only record of every role an administrator created, renamed or retired, and every change to what a role may do (ADR-0070). The permissions each change granted or revoked are in erp.role_permission_log.';

create index ix_role_decision_role on erp.role_decision (role_key, seq desc);

-- What a decision granted or revoked, one permission a row. Written only with its decision.
create table erp.role_permission_log (
  decision_id    uuid not null constraint role_permission_log_decision_exists
                   references erp.role_decision (decision_id) on delete no action,
  capability_key text not null constraint role_permission_log_capability_exists
                   references erp.capability (capability_key) on delete no action,
  action         text not null constraint role_permission_log_action_is_known
                   check (action in ('read', 'write', 'approve')),
  change         text not null constraint role_permission_log_change_is_known
                   check (change in ('granted', 'revoked')),
  primary key (decision_id, capability_key, action)
);

comment on table erp.role_permission_log is
  'Append-only: each permission a role decision granted or revoked (ADR-0070). db-check role-permissions-match-their-decisions holds erp.role_permission to the latest entry for each.';

create index ix_role_permission_log_permission on erp.role_permission_log (capability_key, action);

create or replace function erp.role_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (IAM-008): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Record a further decision. What a role was allowed, and who decided it, is not unmade by deleting the record of it.';
end;
$$;

create trigger role_decision_append_only
  before update or delete on erp.role_decision
  for each row execute function erp.role_log_is_append_only();
create trigger role_decision_never_truncated
  before truncate on erp.role_decision
  for each statement execute function erp.role_log_is_append_only();
create trigger role_permission_log_append_only
  before update or delete on erp.role_permission_log
  for each row execute function erp.role_log_is_append_only();
create trigger role_permission_log_never_truncated
  before truncate on erp.role_permission_log
  for each statement execute function erp.role_log_is_append_only();

-- ---------------------------------------------------------------------------
-- A role stays its role (R3)
-- ---------------------------------------------------------------------------

-- A role's key and whether it is protected never change; a retired role stays retired; none is
-- deleted or truncated. Binding the owner too, as every guard here does.
create or replace function erp.role_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a role is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'role % is never deleted: it is retired, by a decision', old.role_key
      using errcode = 'restrict_violation', constraint = 'role_never_deleted';
  end if;
  if new.role_key is distinct from old.role_key or new.protected is distinct from old.protected then
    raise exception 'role % keeps its key and its protection', old.role_key
      using errcode = 'restrict_violation', constraint = 'role_fixed';
  end if;
  if old.status = 'retired' and new.status <> 'retired' then
    raise exception 'role % is retired, and a retirement is final', old.role_key
      using errcode = 'restrict_violation', constraint = 'role_fixed';
  end if;
  return new;
end;
$$;

create trigger role_is_fixed
  before update or delete on erp.role
  for each row execute function erp.role_is_fixed();
create trigger role_never_truncated
  before truncate on erp.role
  for each statement execute function erp.role_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers for the routes
-- ---------------------------------------------------------------------------

-- A retry overlapping its original is answered as a retry: the decision id under an advisory
-- lock, then looked for, as every log's assert_*_decision_is_new() does.
create or replace function erp.assert_role_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.role_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.role_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'role_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.role_history() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_identity_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.identity_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.identity_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'identity_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.list_people() to confirm.';
  end if;
end;
$$;

-- A list of permissions as a request states it: a JSON array of {capability_key, action}, each
-- of a registered capability, no permission twice. Answered as rows.
create or replace function erp.role_permissions_stated(p_permissions jsonb, p_field text)
returns table (capability_key text, action text)
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_entry jsonb;
  v_seen  text[] := array[]::text[];
  v_key   text;
  v_act   text;
begin
  if p_permissions is null or jsonb_typeof(p_permissions) <> 'array' then
    raise exception '% must be a list of permissions', p_field
      using errcode = 'check_violation', constraint = 'role_permissions_are_a_list';
  end if;
  if jsonb_array_length(p_permissions) > 500 then
    raise exception '% may name at most 500 permissions', p_field
      using errcode = 'check_violation', constraint = 'role_permissions_are_a_list';
  end if;
  for v_entry in select e from jsonb_array_elements(p_permissions) e loop
    if jsonb_typeof(v_entry) <> 'object' or jsonb_typeof(v_entry->'capability_key') <> 'string'
       or jsonb_typeof(v_entry->'action') <> 'string' then
      raise exception 'each of % is a capability_key and an action', p_field
        using errcode = 'check_violation', constraint = 'role_permissions_are_a_list';
    end if;
    v_key := v_entry->>'capability_key';
    v_act := v_entry->>'action';
    if v_act not in ('read', 'write', 'approve') then
      raise exception 'no action %: an action is read, write or approve', v_act
        using errcode = 'check_violation', constraint = 'role_permission_log_action_is_known';
    end if;
    if not exists (select 1 from erp.capability c where c.capability_key = v_key) then
      raise exception 'no capability %', v_key
        using errcode = 'check_violation', constraint = 'role_permission_log_capability_exists';
    end if;
    if (v_key || ':' || v_act) = any (v_seen) then
      raise exception 'permission % % is named twice', v_key, v_act
        using errcode = 'check_violation', constraint = 'role_permission_named_once';
    end if;
    v_seen := v_seen || (v_key || ':' || v_act);
    capability_key := v_key;
    action := v_act;
    return next;
  end loop;
end;
$$;

create or replace function erp.assert_role_names(p_name_en text, p_name_ar text)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_name_en is null or p_name_ar is null
     or length(btrim(p_name_en)) not between 1 and 80 or length(btrim(p_name_ar)) not between 1 and 80 then
    raise exception 'a role has an English and an Arabic name, each 1 to 80 characters'
      using errcode = 'check_violation', constraint = 'role_decision_names_are_short';
  end if;
end;
$$;

-- The role under its row lock, for a change to it. Missing is P0002; retired is refused by
-- name, since nothing is decided about a retired role but its history.
create or replace function erp.lock_role_for_change(p_role_key text)
returns erp.role
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role erp.role;
begin
  select * into v_role from erp.role r where r.role_key = p_role_key for update;
  if not found then
    raise exception 'no role %', p_role_key using errcode = 'no_data_found', constraint = 'role_exists';
  end if;
  if v_role.status = 'retired' then
    raise exception 'role % is retired', p_role_key
      using errcode = 'restrict_violation', constraint = 'role_is_retired';
  end if;
  return v_role;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes — the runtime's only way in
-- ---------------------------------------------------------------------------

-- A new role, with the permissions it starts with (possibly none). The console offers "start
-- from" another role by sending that role's permissions here; nothing links the two after.
create or replace function erp.create_role(
  p_decision_id uuid,
  p_role_key    text,
  p_name_en     text,
  p_name_ar     text,
  p_permissions jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_role_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);

  if p_role_key is null or not erp.role_key_is_well_formed(p_role_key) then
    raise exception 'a role key is 2 to 40 lower-case letters, digits or underscores, a letter first, and not new'
      using errcode = 'check_violation', constraint = 'role_key_is_well_formed';
  end if;
  perform erp.assert_role_names(p_name_en, p_name_ar);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a reason is stated' using errcode = 'check_violation', constraint = 'role_decision_reason_is_stated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.role:' || p_role_key, 0));
  if exists (select 1 from erp.role r where r.role_key = p_role_key) then
    raise exception 'role % already exists', p_role_key
      using errcode = 'unique_violation', constraint = 'role_key_is_taken';
  end if;

  insert into erp.role (role_key, name_en, name_ar, protected)
  values (p_role_key, btrim(p_name_en), btrim(p_name_ar), false);

  insert into erp.role_decision (decision_id, kind, role_key, name_en, name_ar, reason, actor_id, decided_at)
  values (p_decision_id, 'role_created', p_role_key, btrim(p_name_en), btrim(p_name_ar), btrim(p_reason), p_actor_id, p_decided_at);

  insert into erp.role_permission_log (decision_id, capability_key, action, change)
  select p_decision_id, s.capability_key, s.action, 'granted'
  from erp.role_permissions_stated(p_permissions, 'permissions') s;

  insert into erp.role_permission (role_key, capability_key, action)
  select p_role_key, l.capability_key, l.action
  from erp.role_permission_log l where l.decision_id = p_decision_id;
end;
$$;

create or replace function erp.rename_role(
  p_decision_id uuid,
  p_role_key    text,
  p_name_en     text,
  p_name_ar     text,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role erp.role;
begin
  perform erp.assert_role_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);
  perform erp.assert_role_names(p_name_en, p_name_ar);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a reason is stated' using errcode = 'check_violation', constraint = 'role_decision_reason_is_stated';
  end if;

  v_role := erp.lock_role_for_change(p_role_key);
  if v_role.name_en = btrim(p_name_en) and v_role.name_ar = btrim(p_name_ar) then
    raise exception 'role % already has these names', p_role_key
      using errcode = 'restrict_violation', constraint = 'role_unchanged';
  end if;

  insert into erp.role_decision (decision_id, kind, role_key, name_en, name_ar, reason, actor_id, decided_at)
  values (p_decision_id, 'role_renamed', p_role_key, btrim(p_name_en), btrim(p_name_ar), btrim(p_reason), p_actor_id, p_decided_at);

  update erp.role set name_en = btrim(p_name_en), name_ar = btrim(p_name_ar) where role_key = p_role_key;
end;
$$;

-- Permissions granted and revoked, as one decision. Each is judged against the role as it stands
-- under its row lock: granting one already held, or revoking one not held, is refused by name, so
-- two administrators ticking different boxes keep both changes, and one who ticked a box someone
-- else already ticked is told to read the role again. R2: a protected role never loses an action
-- on a protected capability.
create or replace function erp.change_role_permissions(
  p_decision_id uuid,
  p_role_key    text,
  p_granted     jsonb,
  p_revoked     jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role    erp.role;
  v_bad     text;
  v_keys    text[];
  v_actions text[];
  v_changes text[];
begin
  perform erp.assert_role_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a reason is stated' using errcode = 'check_violation', constraint = 'role_decision_reason_is_stated';
  end if;

  v_role := erp.lock_role_for_change(p_role_key);

  select coalesce(array_agg(x.capability_key order by x.capability_key, x.action), array[]::text[]),
         coalesce(array_agg(x.action order by x.capability_key, x.action), array[]::text[]),
         coalesce(array_agg(x.change order by x.capability_key, x.action), array[]::text[])
    into v_keys, v_actions, v_changes
  from (select s.capability_key, s.action, 'granted' as change from erp.role_permissions_stated(p_granted, 'granted') s
        union all
        select s.capability_key, s.action, 'revoked' from erp.role_permissions_stated(p_revoked, 'revoked') s) x;

  if cardinality(v_keys) = 0 then
    raise exception 'nothing is granted or revoked'
      using errcode = 'check_violation', constraint = 'role_permissions_are_a_list';
  end if;
  if (select count(distinct (k, a)) from unnest(v_keys, v_actions) as u(k, a)) <> cardinality(v_keys) then
    raise exception 'a permission is both granted and revoked'
      using errcode = 'check_violation', constraint = 'role_permission_named_once';
  end if;

  select u.k || ' ' || u.a || ':' || u.c into v_bad
  from unnest(v_keys, v_actions, v_changes) as u(k, a, c)
  where (u.c = 'granted') = exists (
          select 1 from erp.role_permission rp
          where rp.role_key = p_role_key and rp.capability_key = u.k and rp.action = u.a)
  order by u.k, u.a
  limit 1;
  if v_bad is not null then
    raise exception 'role % % %', p_role_key,
      case when split_part(v_bad, ':', 2) = 'granted' then 'already holds' else 'does not hold' end,
      split_part(v_bad, ':', 1)
      using errcode = 'restrict_violation', constraint = 'role_permission_unchanged',
            hint = 'Someone may have changed this role since it was read. Read it again.';
  end if;

  if v_role.protected then
    select u.k || ' ' || u.a into v_bad
    from unnest(v_keys, v_actions, v_changes) as u(k, a, c)
    join erp.capability k on k.capability_key = u.k
    where u.c = 'revoked' and k.protected
    limit 1;
    if v_bad is not null then
      raise exception 'role % keeps %: the means of administration must not be able to remove itself (CAP-P08)', p_role_key, v_bad
        using errcode = 'restrict_violation', constraint = 'role_keeps_its_administration';
    end if;
  end if;

  insert into erp.role_decision (decision_id, kind, role_key, reason, actor_id, decided_at)
  values (p_decision_id, 'permissions_changed', p_role_key, btrim(p_reason), p_actor_id, p_decided_at);
  insert into erp.role_permission_log (decision_id, capability_key, action, change)
  select p_decision_id, u.k, u.a, u.c from unnest(v_keys, v_actions, v_changes) as u(k, a, c);

  insert into erp.role_permission (role_key, capability_key, action)
  select p_role_key, u.k, u.a from unnest(v_keys, v_actions, v_changes) as u(k, a, c) where u.c = 'granted';
  delete from erp.role_permission rp
  using unnest(v_keys, v_actions, v_changes) as u(k, a, c)
  where u.c = 'revoked' and rp.role_key = p_role_key
    and rp.capability_key = u.k and rp.action = u.a;
end;
$$;

-- R3. Retired once nobody holds it — anywhere, whatever their status, since a suspended person
-- may return — and never the protected role. Its permissions stay as they were, held by nobody.
-- Serialised with erp.grant_role(), which reads the role under a share lock.
create or replace function erp.retire_role(
  p_decision_id uuid,
  p_role_key    text,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role    erp.role;
  v_holders integer;
begin
  perform erp.assert_role_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a reason is stated' using errcode = 'check_violation', constraint = 'role_decision_reason_is_stated';
  end if;

  v_role := erp.lock_role_for_change(p_role_key);
  if v_role.protected then
    raise exception 'role % is protected and is never retired (CAP-P08)', p_role_key
      using errcode = 'restrict_violation', constraint = 'role_keeps_its_administration';
  end if;
  select count(*) into v_holders from erp.person_role pr where pr.role_key = p_role_key;
  if v_holders > 0 then
    raise exception 'role % is still held % time(s): take it from everyone first', p_role_key, v_holders
      using errcode = 'restrict_violation', constraint = 'role_is_held';
  end if;

  insert into erp.role_decision (decision_id, kind, role_key, reason, actor_id, decided_at)
  values (p_decision_id, 'role_retired', p_role_key, btrim(p_reason), p_actor_id, p_decided_at);
  update erp.role set status = 'retired' where role_key = p_role_key;
end;
$$;

-- ---------------------------------------------------------------------------
-- 0011's role assignments, made safe to retry and closed to a retired role
-- ---------------------------------------------------------------------------

-- Unchanged but for three things, now that the console calls them: a retry is answered on
-- identity_decision_pkey, as every route's is; a retired role is given to nobody (R3), read
-- under the role's share lock so a retirement racing a grant waits; and a role already held at
-- that scope is refused by name rather than recorded twice.
create or replace function erp.grant_role(
  p_decision_id uuid,
  p_person_id   uuid,
  p_role_key    text,
  p_facility_id uuid,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role erp.role;
begin
  perform erp.assert_identity_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);

  if not exists (select 1 from erp.person p where p.person_id = p_person_id and p.person_type = 'employee') then
    raise exception 'roles are granted to employees only; % is not one', p_person_id
      using errcode = 'restrict_violation';
  end if;
  select * into v_role from erp.role r where r.role_key = p_role_key for share;
  if not found then
    raise exception 'no role %', p_role_key using errcode = 'no_data_found', constraint = 'role_exists';
  end if;
  if v_role.status = 'retired' then
    raise exception 'role % is retired', p_role_key
      using errcode = 'restrict_violation', constraint = 'role_is_retired';
  end if;
  -- A protected role is organisation-wide or nothing: a facility-scoped
  -- administrator would count towards nobody's last-holder check.
  if p_facility_id is not null and v_role.protected then
    raise exception 'role % is protected and is granted organisation-wide only', p_role_key
      using errcode = 'restrict_violation';
  end if;
  if p_facility_id is not null and not exists (select 1 from erp.facility f where f.facility_id = p_facility_id) then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if exists (select 1 from erp.person_role pr
             where pr.person_id = p_person_id and pr.role_key = p_role_key
               and pr.scope_facility_id = coalesce(p_facility_id, erp.org_scope())) then
    raise exception 'person % already holds role % there', p_person_id, p_role_key
      using errcode = 'restrict_violation', constraint = 'person_role_unchanged',
            hint = 'Someone may have changed this person since they were read. Read them again.';
  end if;

  insert into erp.identity_decision (
    decision_id, kind, subject_person_id, role_key, scope_facility_id, reason, actor_id, actor_type, decided_at
  ) values (
    p_decision_id, 'role_granted', p_person_id, p_role_key, p_facility_id, p_reason, p_actor_id, 'administrator', p_decided_at
  );

  insert into erp.person_role (person_id, role_key, scope_facility_id, as_of_decision_id)
  values (p_person_id, p_role_key, coalesce(p_facility_id, erp.org_scope()), p_decision_id);
end;
$$;

create or replace function erp.revoke_role(
  p_decision_id uuid,
  p_person_id   uuid,
  p_role_key    text,
  p_facility_id uuid,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_identity_decision_is_new(p_decision_id);
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'write', null);
  perform pg_advisory_xact_lock(hashtext('erp.protected_roles'));

  if p_facility_id is null then
    perform erp.assert_protected_role_keeps_a_holder(p_person_id, p_role_key);
  end if;
  if not exists (select 1 from erp.person_role pr
                 where pr.person_id = p_person_id and pr.role_key = p_role_key
                   and pr.scope_facility_id = coalesce(p_facility_id, erp.org_scope())) then
    raise exception 'person % does not hold role % there', p_person_id, p_role_key
      using errcode = 'restrict_violation', constraint = 'person_role_unchanged',
            hint = 'Someone may have changed this person since they were read. Read them again.';
  end if;

  insert into erp.identity_decision (
    decision_id, kind, subject_person_id, role_key, scope_facility_id, reason, actor_id, actor_type, decided_at
  ) values (
    p_decision_id, 'role_revoked', p_person_id, p_role_key, p_facility_id, p_reason, p_actor_id, 'administrator', p_decided_at
  );

  -- The projection row goes; the decision that granted it and the one that revoked
  -- it both remain in the log.
  delete from erp.person_role
   where person_id = p_person_id
     and role_key = p_role_key
     and scope_facility_id = coalesce(p_facility_id, erp.org_scope());
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — identity administration's own
-- ---------------------------------------------------------------------------

-- Every role, with what it may do and how many hold it, and the register of capabilities the
-- ticks are made against. Retired roles are listed, marked: their history stays readable.
create or replace function erp.list_roles(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'read', null);
  return jsonb_build_object(
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'role_key', r.role_key, 'name_en', r.name_en, 'name_ar', r.name_ar,
               'protected', r.protected, 'status', r.status,
               'holders', (select count(distinct pr.person_id) from erp.person_role pr
                           join erp.person p on p.person_id = pr.person_id
                           where pr.role_key = r.role_key and p.status = 'active'),
               'assignments', (select count(*) from erp.person_role pr where pr.role_key = r.role_key),
               'permissions', coalesce((select jsonb_agg(jsonb_build_object('capability_key', rp.capability_key, 'action', rp.action)
                                                  order by rp.capability_key collate "C", rp.action collate "C")
                                        from erp.role_permission rp where rp.role_key = r.role_key), '[]'::jsonb),
               'last_decision_id', (select d.decision_id from erp.role_decision d
                                    where d.role_key = r.role_key order by d.seq desc limit 1))
             order by r.status, r.name_en collate "C")
      from erp.role r), '[]'::jsonb),
    'capabilities', coalesce((
      select jsonb_agg(jsonb_build_object(
               'capability_key', c.capability_key, 'name_en', c.name_en, 'name_ar', c.name_ar,
               'protected', c.protected, 'state', erp.capability_state_for(c.capability_key, null))
             order by c.capability_key collate "C")
      from erp.capability c), '[]'::jsonb));
end;
$$;

-- One role's decisions, newest first, with what each granted or revoked and who made it.
-- A role older than this log has none: it was made by a migration or the seed.
create or replace function erp.role_history(p_actor_id uuid, p_role_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'read', null);
  if not exists (select 1 from erp.role r where r.role_key = p_role_key) then
    raise exception 'no role %', p_role_key using errcode = 'no_data_found', constraint = 'role_exists';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'decision_id', d.decision_id, 'kind', d.kind, 'name_en', d.name_en, 'name_ar', d.name_ar,
             'reason', d.reason, 'actor_id', d.actor_id,
             'actor_name_en', a.full_name_en, 'actor_name_ar', a.full_name_ar,
             'decided_at', d.decided_at,
             'changes', coalesce((select jsonb_agg(jsonb_build_object('capability_key', l.capability_key,
                                                     'action', l.action, 'change', l.change)
                                           order by l.capability_key collate "C", l.action collate "C")
                                  from erp.role_permission_log l where l.decision_id = d.decision_id), '[]'::jsonb))
           order by d.seq desc)
    from erp.role_decision d
    join erp.person a on a.person_id = d.actor_id
    where d.role_key = p_role_key), '[]'::jsonb);
end;
$$;

-- Every employee, with the roles they hold and where. The system principal is no employee and
-- holds nothing, so it is not listed.
create or replace function erp.list_people(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'read', null);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'person_id', p.person_id, 'employee_number', p.employee_number,
             'full_name_en', p.full_name_en, 'full_name_ar', p.full_name_ar,
             'status', p.status, 'primary_facility_id', p.primary_facility_id,
             'roles', coalesce((select jsonb_agg(jsonb_build_object(
                                         'role_key', pr.role_key,
                                         'facility_id', nullif(pr.scope_facility_id, erp.org_scope()),
                                         'as_of_decision_id', pr.as_of_decision_id)
                                       order by pr.role_key collate "C", pr.scope_facility_id)
                                from erp.person_role pr where pr.person_id = p.person_id), '[]'::jsonb))
           order by p.employee_number collate "C")
    from erp.person p
    where p.person_type = 'employee'), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.create_role(uuid, text, text, text, jsonb, text, uuid, timestamptz),
  erp.rename_role(uuid, text, text, text, text, uuid, timestamptz),
  erp.change_role_permissions(uuid, text, jsonb, jsonb, text, uuid, timestamptz),
  erp.retire_role(uuid, text, text, uuid, timestamptz),
  erp.list_roles(uuid),
  erp.role_history(uuid, text),
  erp.list_people(uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule). erp_app reads neither log
-- directly: the reads above are its way in.
alter table erp.role_decision enable row level security;
alter table erp.role_decision force row level security;
create policy erp_read_all on erp.role_decision for select to erp_read using (true);
alter table erp.role_permission_log enable row level security;
alter table erp.role_permission_log force row level security;
create policy erp_read_all on erp.role_permission_log for select to erp_read using (true);

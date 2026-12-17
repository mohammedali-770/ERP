-- 0120 · Lazywait pull — till sales fetched each night from Lazywait's MCP server
--
-- Requirements: INV-010 · RPT-010 · IAM-003 · IAM-008 · CAP-P02 · CAP-P04 · PRG-014 · POS-P01
-- ADR-0005 · ADR-0023 · ADR-0039 (S1, S2, S6) · ADR-0120 (proposed) · invariants I-1, I-8
--
-- Module 18 imports what each branch sold from a Lazywait export uploaded by hand (0031). The
-- owner's answer to ADR-0039 S1 was "uploaded now, pulled from Lazywait automatically later",
-- through the same import route. Lazywait opened an MCP server in December 2026; it lets a
-- program in only after a person signs in once, and then keeps a refresh token going.
--
-- The owner's answers of 2026-12-17 (ADR-0120 §1):
--   L0  PULLED EACH NIGHT, hidden at first.
--   L1  A PULL'S IMPORT IS RECORDED AS BY WHOEVER CONNECTED LAZYWAIT. 0031 asks them for write
--       on till sales, as it asks an uploader, so a right taken away stops the pull.
--   L2  YESTERDAY ONLY. A day is imported by a pull once; a correction is an upload.
--   L3  A LAZYWAIT BRANCH IS MATCHED TO OURS ONCE, BY A DECISION, or left out on purpose. A
--       branch not decided is left out of every pull and listed (S6).
--   L4  ONLY THE ADMINISTRATOR CONNECTS AND DISCONNECTS (sales.lazywait, write).
--
-- THE TOKENS are sealed by the edge (AES-GCM, a key held only in the edge's environment) before
-- they reach here. erp.lazywait_credential is a credential table: db:check holds every role but
-- the owner away from it, discovered by its name. It is the one table here updated in place: a
-- refresh token is replaced each time it is used, and keeping spent ones keeps keys for nothing.
--
-- Nothing here talks to Lazywait, and nothing Lazywait sends is kept but what 0031 keeps of any
-- import. The module ships HIDDEN: while sales.lazywait is hidden, nothing pulls.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The connection (L1, L4) — append-only, one row per connect or disconnect
-- ---------------------------------------------------------------------------

create table erp.lazywait_connection_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id   uuid        primary key,
  seq           bigint      generated always as identity constraint lazywait_connection_decision_seq_key unique,
  kind          text        not null
    constraint lazywait_connection_decision_kind_is_known check (kind in ('connected', 'disconnected')),
  brand_id      uuid        not null constraint lazywait_connection_decision_brand_exists
                              references erp.brand (brand_id) on delete no action,
  -- The OAuth client the edge registered with Lazywait for this connection; none on a disconnect.
  client_id     text
    constraint lazywait_client_id_is_canonical check (client_id ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  actor_id      uuid        not null constraint lazywait_connection_decision_actor_is_a_person
                              references erp.person (person_id) on delete no action,
  decided_at    timestamptz not null,
  recorded_at   timestamptz not null default now(),
  constraint lazywait_connection_decision_shape check (
    case kind when 'connected' then client_id is not null else client_id is null end),
  constraint lazywait_connection_decision_of_brand unique (decision_id, brand_id)
);

comment on table erp.lazywait_connection_decision is
  'Append-only record of every Lazywait connect and disconnect (ADR-0120 §3): the brand, the OAuth client registered for it, who and when. Whoever connected is the actor of every import the pull makes (L1).';

create index ix_lazywait_connection_decision_brand on erp.lazywait_connection_decision (brand_id, seq);

-- The latest decision per brand (I-8).
create table erp.lazywait_connection (
  brand_id            uuid        primary key constraint lazywait_connection_brand_exists
                                    references erp.brand (brand_id) on delete no action,
  status              text        not null
    constraint lazywait_connection_status_is_known check (status in ('connected', 'disconnected')),
  client_id           text,
  -- Who connected, and when: the actor of the pull's imports while connected. Kept on a
  -- disconnect as the last who connected.
  connected_by        uuid        not null constraint lazywait_connection_connected_by_is_a_person
                                    references erp.person (person_id) on delete no action,
  connected_at        timestamptz not null,
  as_of_decision_id   uuid        not null constraint lazywait_connection_as_of_decision_id_fkey
                                    references erp.lazywait_connection_decision (decision_id),
  updated_at          timestamptz not null default now(),
  constraint lazywait_connection_shape check (
    case status when 'connected' then client_id is not null else client_id is null end),
  constraint lazywait_connection_stamp_is_its_decision foreign key (as_of_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id)
);

comment on table erp.lazywait_connection is
  'A brand''s Lazywait connection as its latest decision states it (ADR-0120 §3, I-8). Disconnected, never deleted.';

-- The tokens (ADR-0120 §3): sealed by the edge, so nothing here can read them.
create table erp.lazywait_credential (
  brand_id               uuid        primary key constraint lazywait_credential_brand_exists
                                       references erp.brand (brand_id) on delete no action,
  -- The connection these tokens were given to. Tokens stored for a connection since replaced are
  -- refused (erp.store_lazywait_tokens()).
  connection_decision_id uuid        not null,
  -- base64url of the edge's AES-GCM seal: a 12-byte nonce, then the ciphertext and its tag.
  token_sealed           text        not null
    constraint lazywait_token_is_sealed check (token_sealed ~ '^[A-Za-z0-9_-]+$' and length(token_sealed) between 40 and 8192),
  access_expires_at      timestamptz not null,
  updated_at             timestamptz not null default now(),
  constraint lazywait_credential_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id)
);

comment on table erp.lazywait_credential is
  'A brand''s Lazywait tokens, sealed by the edge under a key this database never holds (ADR-0120 §3). A credential table: no role but the owner reaches it. Replaced on every refresh; removed on a disconnect.';

-- ---------------------------------------------------------------------------
-- The branches (L3) — append-only, one row per decision about a Lazywait branch
-- ---------------------------------------------------------------------------

create table erp.lazywait_branch_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint lazywait_branch_decision_seq_key unique,
  kind                 text        not null
    constraint lazywait_branch_decision_kind_is_known check (kind in ('matched', 'left_out')),
  brand_id             uuid        not null constraint lazywait_branch_decision_brand_exists
                                     references erp.brand (brand_id) on delete no action,
  lazywait_branch_id   text        not null
    constraint lazywait_branch_id_is_canonical check (lazywait_branch_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- Lazywait's names for it, as they were shown when this was decided.
  name_en              text        not null
    constraint lazywait_branch_name_en_is_canonical check (name_en = btrim(name_en) and length(name_en) between 1 and 200),
  name_ar              text
    constraint lazywait_branch_name_ar_is_canonical check (name_ar = btrim(name_ar) and length(name_ar) between 1 and 200),
  -- The ERP branch it is; none when it is left out.
  facility_id          uuid        constraint lazywait_branch_decision_facility_exists
                                     references erp.facility (facility_id) on delete no action,
  actor_id             uuid        not null constraint lazywait_branch_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint lazywait_branch_decision_shape check (
    case kind when 'matched' then facility_id is not null else facility_id is null end),
  constraint lazywait_branch_decision_about unique (decision_id, brand_id, lazywait_branch_id)
);

comment on table erp.lazywait_branch_decision is
  'Append-only record of every decision about a Lazywait branch (ADR-0120 §4, L3): that it is a given branch of ours, or that it is left out of the pull on purpose; with Lazywait''s names as shown, who and when.';

create index ix_lazywait_branch_decision_branch on erp.lazywait_branch_decision (brand_id, lazywait_branch_id, seq);

create table erp.lazywait_branch (
  brand_id             uuid        not null constraint lazywait_branch_brand_exists
                                     references erp.brand (brand_id) on delete no action,
  lazywait_branch_id   text        not null,
  name_en              text        not null,
  name_ar              text,
  facility_id          uuid        constraint lazywait_branch_facility_exists
                                     references erp.facility (facility_id) on delete no action,
  as_of_decision_id    uuid        not null constraint lazywait_branch_as_of_decision_id_fkey
                                     references erp.lazywait_branch_decision (decision_id),
  updated_at           timestamptz not null default now(),
  primary key (brand_id, lazywait_branch_id),
  constraint lazywait_branch_stamp_is_its_decision foreign key (as_of_decision_id, brand_id, lazywait_branch_id)
    references erp.lazywait_branch_decision (decision_id, brand_id, lazywait_branch_id)
);

comment on table erp.lazywait_branch is
  'Each Lazywait branch decided so far, as its latest decision states it (ADR-0120 §4, I-8): the branch of ours it is, or none when left out. A Lazywait branch with no row is undecided, and every pull leaves it out and lists it.';

-- One branch of ours is one Lazywait branch at a time.
create unique index ux_lazywait_branch_facility on erp.lazywait_branch (facility_id) where facility_id is not null;

-- ---------------------------------------------------------------------------
-- The pulls (L2) — append-only, one row per pull of a brand's day
-- ---------------------------------------------------------------------------

create table erp.lazywait_pull_log (
  -- UUIDv7, minted by the edge for each brand and day it pulls: the idempotency key.
  pull_id                uuid        primary key,
  seq                    bigint      generated always as identity constraint lazywait_pull_log_seq_key unique,
  brand_id               uuid        not null,
  connection_decision_id uuid        not null,
  sales_day              date        not null
    constraint lazywait_pull_day_is_known check (sales_day >= date '2000-01-01'),
  outcome                text        not null
    constraint lazywait_pull_outcome_is_known
    check (outcome in ('imported', 'nothing_sold', 'nothing_matched', 'failed')),
  import_decision_id     uuid        constraint lazywait_pull_import_exists
                                       references erp.till_sales_import_decision (decision_id) on delete no action,
  -- Why a pull failed, in our words: one of the edge's reasons.
  reason                 text
    constraint lazywait_pull_reason_is_known
    check (reason in ('signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable',
                      'too_many_items', 'refused_by_import')),
  -- How many Lazywait branches the pull read, and how many of them were left out (S6).
  branch_count           integer     not null constraint lazywait_pull_branch_count_is_bounded
                                       check (branch_count between 0 and 500),
  left_out_count         integer     not null constraint lazywait_pull_left_out_count_is_bounded
                                       check (left_out_count between 0 and branch_count),
  -- The connection's actor: the person the import is recorded as by (L1).
  actor_id               uuid        not null constraint lazywait_pull_log_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  started_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint lazywait_pull_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id),
  constraint lazywait_pull_shape check (
    case outcome
      when 'imported' then import_decision_id is not null and reason is null
      when 'failed'   then import_decision_id is null and reason is not null
      else import_decision_id is null and reason is null
    end)
);

comment on table erp.lazywait_pull_log is
  'Append-only record of every pull of a brand''s day from Lazywait (ADR-0120 §5): under which connection, what came of it — the import it made, nothing sold, nothing matched, or a failure in our words — and when.';

create index ix_lazywait_pull_log_brand on erp.lazywait_pull_log (brand_id, seq);
-- L2: a day is imported by a pull once. A day nothing was sold on counts as pulled.
create unique index ux_lazywait_pull_day_once on erp.lazywait_pull_log (brand_id, sales_day)
  where outcome in ('imported', 'nothing_sold');

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner included
-- ---------------------------------------------------------------------------

create or replace function erp.lazywait_log_is_append_only()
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
          hint = 'Record a further decision. Who connected Lazywait, how its branches were matched and what each pull did are not unmade by deleting the record of them.';
end;
$$;

create trigger lazywait_connection_decision_append_only
  before update or delete or truncate on erp.lazywait_connection_decision
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_branch_decision_append_only
  before update or delete or truncate on erp.lazywait_branch_decision
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_pull_log_append_only
  before update or delete or truncate on erp.lazywait_pull_log
  for each statement execute function erp.lazywait_log_is_append_only();

-- The projections stay what they are about, and are never deleted or truncated.
create or replace function erp.lazywait_projection_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: it is changed by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception '% is never deleted: it is changed by a decision', tg_table_name
      using errcode = 'restrict_violation', constraint = 'lazywait_projection_never_deleted';
  end if;
  if tg_table_name = 'lazywait_connection' then
    if new.brand_id is distinct from old.brand_id then
      raise exception 'a Lazywait connection stays its brand''s'
        using errcode = 'restrict_violation', constraint = 'lazywait_projection_fixed';
    end if;
  elsif (new.brand_id, new.lazywait_branch_id) is distinct from (old.brand_id, old.lazywait_branch_id) then
    raise exception 'a Lazywait branch stays the one it is'
      using errcode = 'restrict_violation', constraint = 'lazywait_projection_fixed';
  end if;
  return new;
end;
$$;

create trigger lazywait_connection_is_kept
  before update or delete on erp.lazywait_connection
  for each row execute function erp.lazywait_projection_is_kept();
create trigger lazywait_connection_never_truncated
  before truncate on erp.lazywait_connection
  for each statement execute function erp.lazywait_projection_is_kept();
create trigger lazywait_branch_is_kept
  before update or delete on erp.lazywait_branch
  for each row execute function erp.lazywait_projection_is_kept();
create trigger lazywait_branch_never_truncated
  before truncate on erp.lazywait_branch
  for each statement execute function erp.lazywait_projection_is_kept();

-- A credential stays its brand's. It may be removed (a disconnect), never truncated.
create or replace function erp.lazywait_credential_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'lazywait_credential is never truncated: a brand is disconnected, by a decision'
      using errcode = 'restrict_violation';
  end if;
  if new.brand_id is distinct from old.brand_id then
    raise exception 'a Lazywait credential stays its brand''s'
      using errcode = 'restrict_violation', constraint = 'lazywait_credential_fixed';
  end if;
  return new;
end;
$$;

create trigger lazywait_credential_is_kept
  before update on erp.lazywait_credential
  for each row execute function erp.lazywait_credential_is_kept();
create trigger lazywait_credential_never_truncated
  before truncate on erp.lazywait_credential
  for each statement execute function erp.lazywait_credential_is_kept();

-- ---------------------------------------------------------------------------
-- Helpers — granted to nobody
-- ---------------------------------------------------------------------------

-- 0012's retry pattern, for each log: a retry always answers 23505 on the log's primary key.
create or replace function erp.assert_lazywait_connection_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_connection_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.lazywait_connection_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'lazywait_connection_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.lazywait_status() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_lazywait_branch_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_branch_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.lazywait_branch_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'lazywait_branch_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.lazywait_branches() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_lazywait_pull_is_new(p_pull_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_pull_log:' || p_pull_id::text, 0));
  if exists (select 1 from erp.lazywait_pull_log p where p.pull_id = p_pull_id) then
    raise exception 'pull % is already recorded', p_pull_id
      using errcode = 'unique_violation', constraint = 'lazywait_pull_log_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.lazywait_pulls() to confirm.';
  end if;
end;
$$;

-- The brand's connection, locked, for a route about to act under it.
create or replace function erp.lock_lazywait_connection(p_brand_id uuid)
returns erp.lazywait_connection
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_connection:' || p_brand_id::text, 0));
  select x.* into c from erp.lazywait_connection x where x.brand_id = p_brand_id for update;
  return c;
end;
$$;

create or replace function erp.assert_lazywait_token_is_sealed(p_token_sealed text, p_access_expires_at timestamptz)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_token_sealed is null or p_token_sealed !~ '^[A-Za-z0-9_-]+$' or length(p_token_sealed) not between 40 and 8192 then
    raise exception 'tokens reach the database sealed, as base64url of 40 to 8192 characters'
      using errcode = 'check_violation', constraint = 'lazywait_token_is_sealed';
  end if;
  if p_access_expires_at is null then
    raise exception 'tokens state when their access token runs out'
      using errcode = 'not_null_violation', constraint = 'lazywait_access_expiry_is_stated';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04)
-- ---------------------------------------------------------------------------

-- A brand connected to Lazywait by the administrator (L4), with the client the edge registered
-- and the first tokens it was given, sealed. Connecting again replaces the connection and its
-- tokens; the pull's imports from then on carry the new connector's name (L1).
create or replace function erp.connect_lazywait(
  p_decision_id       uuid,
  p_brand_id          uuid,
  p_client_id         text,
  p_token_sealed      text,
  p_access_expires_at timestamptz,
  p_actor_id          uuid,
  p_decided_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_client text := btrim(p_client_id);
begin
  perform erp.assert_permitted(p_actor_id, 'sales.lazywait', 'write', null);
  perform erp.assert_lazywait_connection_decision_is_new(p_decision_id);

  if p_brand_id is null or not exists (select 1 from erp.brand b where b.brand_id = p_brand_id) then
    raise exception 'no brand %', coalesce(p_brand_id::text, 'named')
      using errcode = 'no_data_found', constraint = 'brand_exists';
  end if;
  if v_client is null or v_client !~ '^[A-Za-z0-9_.:-]{1,128}$' then
    raise exception 'a connection names the client registered with Lazywait'
      using errcode = 'check_violation', constraint = 'lazywait_client_id_is_canonical';
  end if;
  perform erp.assert_lazywait_token_is_sealed(p_token_sealed, p_access_expires_at);

  perform erp.lock_lazywait_connection(p_brand_id);

  insert into erp.lazywait_connection_decision (decision_id, kind, brand_id, client_id, actor_id, decided_at)
  values (p_decision_id, 'connected', p_brand_id, v_client, p_actor_id, p_decided_at);

  insert into erp.lazywait_connection as c (brand_id, status, client_id, connected_by, connected_at, as_of_decision_id)
  values (p_brand_id, 'connected', v_client, p_actor_id, p_decided_at, p_decision_id)
  on conflict (brand_id) do update
    set status = 'connected', client_id = excluded.client_id, connected_by = excluded.connected_by,
        connected_at = excluded.connected_at, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();

  insert into erp.lazywait_credential as k (brand_id, connection_decision_id, token_sealed, access_expires_at)
  values (p_brand_id, p_decision_id, p_token_sealed, p_access_expires_at)
  on conflict (brand_id) do update
    set connection_decision_id = excluded.connection_decision_id, token_sealed = excluded.token_sealed,
        access_expires_at = excluded.access_expires_at, updated_at = now();
end;
$$;

-- A brand disconnected by the administrator (L4): nothing pulls, and its tokens are removed.
create or replace function erp.disconnect_lazywait(
  p_decision_id uuid,
  p_brand_id    uuid,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  perform erp.assert_permitted(p_actor_id, 'sales.lazywait', 'write', null);
  perform erp.assert_lazywait_connection_decision_is_new(p_decision_id);

  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' then
    raise exception 'this brand is not connected to Lazywait'
      using errcode = 'restrict_violation', constraint = 'lazywait_is_connected';
  end if;

  insert into erp.lazywait_connection_decision (decision_id, kind, brand_id, client_id, actor_id, decided_at)
  values (p_decision_id, 'disconnected', p_brand_id, null, p_actor_id, p_decided_at);

  update erp.lazywait_connection
     set status = 'disconnected', client_id = null, as_of_decision_id = p_decision_id, updated_at = now()
   where brand_id = p_brand_id;

  delete from erp.lazywait_credential where brand_id = p_brand_id;
end;
$$;

-- The tokens a refresh gave, replacing the brand's, only while the connection they were given to
-- still stands. Asked of the connection's actor, as the pull is.
create or replace function erp.store_lazywait_tokens(
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_token_sealed           text,
  p_access_expires_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_token_is_sealed(p_token_sealed, p_access_expires_at);

  update erp.lazywait_credential
     set token_sealed = p_token_sealed, access_expires_at = p_access_expires_at, updated_at = now()
   where brand_id = p_brand_id and connection_decision_id = p_connection_decision_id;
end;
$$;

-- A Lazywait branch matched to a branch of ours, or left out on purpose (p_facility_id null), by
-- whoever imports till sales (L3), against the decision they read: null for one never decided.
create or replace function erp.set_lazywait_branch(
  p_decision_id          uuid,
  p_brand_id             uuid,
  p_lazywait_branch_id   text,
  p_name_en              text,
  p_name_ar              text,
  p_facility_id          uuid,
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
  b         erp.lazywait_branch;
  f         erp.facility;
  v_id      text := btrim(p_lazywait_branch_id);
  v_name_en text := btrim(p_name_en);
  v_name_ar text := nullif(btrim(p_name_ar), '');
  v_other   text;
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'write', null);
  perform erp.assert_lazywait_branch_decision_is_new(p_decision_id);

  if p_brand_id is null or not exists (select 1 from erp.brand x where x.brand_id = p_brand_id) then
    raise exception 'no brand %', coalesce(p_brand_id::text, 'named')
      using errcode = 'no_data_found', constraint = 'brand_exists';
  end if;
  if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'a Lazywait branch is named by its id: 1 to 64 letters, digits, dashes and underscores'
      using errcode = 'check_violation', constraint = 'lazywait_branch_id_is_canonical';
  end if;
  if v_name_en is null or length(v_name_en) not between 1 and 200 then
    raise exception 'a Lazywait branch keeps its name as Lazywait shows it, 1 to 200 characters'
      using errcode = 'check_violation', constraint = 'lazywait_branch_name_en_is_canonical';
  end if;
  if length(v_name_ar) > 200 then
    raise exception 'a Lazywait branch''s Arabic name is at most 200 characters'
      using errcode = 'check_violation', constraint = 'lazywait_branch_name_ar_is_canonical';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_branch:' || p_brand_id::text || ':' || v_id, 0));
  select x.* into b from erp.lazywait_branch x where x.brand_id = p_brand_id and x.lazywait_branch_id = v_id for update;
  if b.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this Lazywait branch has been decided since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'lazywait_branch_stale';
  end if;

  if p_facility_id is not null then
    -- One brand's lock for every match, so two Lazywait branches matched to one of ours at once
    -- are answered one after the other.
    perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_branch_matches:' || p_brand_id::text, 0));
    select x.* into f from erp.facility x where x.facility_id = p_facility_id;
    if f.facility_id is null or f.facility_type <> 'branch' or erp.facility_brand(f) <> p_brand_id then
      raise exception 'no branch % of this brand', p_facility_id
        using errcode = 'no_data_found', constraint = 'lazywait_branch_is_ours';
    end if;
    if f.status <> 'open' then
      raise exception 'this branch is closed: no Lazywait branch is matched to it'
        using errcode = 'restrict_violation', constraint = 'lazywait_branch_facility_is_open';
    end if;
    select x.name_en into v_other from erp.lazywait_branch x
     where x.facility_id = p_facility_id and not (x.brand_id = p_brand_id and x.lazywait_branch_id = v_id);
    if found then
      raise exception 'this branch is already matched to Lazywait''s %', v_other
        using errcode = 'unique_violation', constraint = 'ux_lazywait_branch_facility';
    end if;
  end if;

  insert into erp.lazywait_branch_decision (decision_id, kind, brand_id, lazywait_branch_id, name_en, name_ar,
                                            facility_id, actor_id, decided_at)
  values (p_decision_id, case when p_facility_id is null then 'left_out' else 'matched' end, p_brand_id, v_id,
          v_name_en, v_name_ar, p_facility_id, p_actor_id, p_decided_at);

  insert into erp.lazywait_branch as x (brand_id, lazywait_branch_id, name_en, name_ar, facility_id, as_of_decision_id)
  values (p_brand_id, v_id, v_name_en, v_name_ar, p_facility_id, p_decision_id)
  on conflict (brand_id, lazywait_branch_id) do update
    set name_en = excluded.name_en, name_ar = excluded.name_ar, facility_id = excluded.facility_id,
        as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- A brand's day pulled from Lazywait, imported through 0031's route as by the connection's actor
-- (L1). p_branches lists every Lazywait branch the pull read:
--   [{"lazywait_branch_id": text, "name_en": text}]
-- and p_items what each sold on the day:
--   [{"lazywait_branch_id": text, "code": text, "name": text, "quantity": decimal text,
--     "amount_minor": whole halalas before VAT}]
-- An item of a branch matched to ours becomes a row of the import; every other branch is left
-- out under Lazywait's English name with its item count (S6). Answers
--   {"outcome": "imported" | "nothing_sold" | "nothing_matched", "import_decision_id": uuid | null}
create or replace function erp.pull_lazywait_day(
  p_pull_id                uuid,
  p_import_decision_id     uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_sales_day              date,
  p_branches               jsonb,
  p_items                  jsonb,
  p_started_at             timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c          erp.lazywait_connection;
  v_bad      record;
  v_rows     jsonb;
  v_left_out jsonb;
  v_branches integer;
  v_left     integer;
  v_outcome  text;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_pull_is_new(p_pull_id);

  if p_sales_day is null or p_sales_day < date '2000-01-01' then
    raise exception 'a pull names the day it fetched'
      using errcode = 'check_violation', constraint = 'lazywait_pull_day_is_known';
  end if;
  if exists (select 1 from erp.lazywait_pull_log p
              where p.brand_id = p_brand_id and p.sales_day = p_sales_day
                and p.outcome in ('imported', 'nothing_sold')) then
    raise exception 'Lazywait''s % has already been pulled: correct it by uploading the day', p_sales_day
      using errcode = 'unique_violation', constraint = 'ux_lazywait_pull_day_once';
  end if;

  if p_branches is null or jsonb_typeof(p_branches) <> 'array' or jsonb_array_length(p_branches) > 500 then
    raise exception 'a pull lists the Lazywait branches it read, 0 to 500 of them'
      using errcode = 'check_violation', constraint = 'lazywait_pull_branches_are_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_branches) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or coalesce(jsonb_typeof(x.v -> 'lazywait_branch_id'), '') <> 'string'
      or (x.v ->> 'lazywait_branch_id') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(jsonb_typeof(x.v -> 'name_en'), '') <> 'string'
      or length(btrim(x.v ->> 'name_en')) not between 1 and 200
   order by x.n limit 1;
  if found then
    raise exception 'Lazywait branch %: it is an id and an English name', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_pull_branches_are_a_list';
  end if;
  if (select count(distinct x.v ->> 'lazywait_branch_id') from jsonb_array_elements(p_branches) x(v))
     <> jsonb_array_length(p_branches) then
    raise exception 'a pull lists each Lazywait branch once'
      using errcode = 'check_violation', constraint = 'lazywait_pull_branches_are_a_list';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50000 then
    raise exception 'a pull carries what was sold, 0 to 50000 items'
      using errcode = 'check_violation', constraint = 'lazywait_pull_items_are_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_items) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or not exists (select 1 from jsonb_array_elements(p_branches) b(v)
                      where b.v ->> 'lazywait_branch_id' = x.v ->> 'lazywait_branch_id')
   order by x.n limit 1;
  if found then
    raise exception 'item %: it names a Lazywait branch the pull listed', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_pull_items_are_a_list';
  end if;

  v_branches := jsonb_array_length(p_branches);

  -- The rows of the import: items of branches matched to ours, numbered in the order sent.
  select coalesce(jsonb_agg(jsonb_build_object(
           'line', i.n, 'branch_id', lb.facility_id, 'day', to_char(p_sales_day, 'YYYY-MM-DD'),
           'code', i.v -> 'code', 'name', i.v -> 'name', 'quantity', i.v -> 'quantity',
           'amount_minor', i.v -> 'amount_minor') order by i.n), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(p_items) with ordinality as i(v, n)
    join erp.lazywait_branch lb
      on lb.brand_id = p_brand_id and lb.lazywait_branch_id = i.v ->> 'lazywait_branch_id'
     and lb.facility_id is not null;

  -- Every other branch the pull read is left out, with its item count; one that sold nothing is
  -- left out with nothing to count, and so not listed (0031 lists what it leaves out of a file).
  select coalesce(jsonb_agg(jsonb_build_object('label', s.label, 'rows', s.rows) order by s.label), '[]'::jsonb),
         count(*)::integer
    into v_left_out, v_left
    from (
      select left(btrim(b.v ->> 'name_en'), 160) || ' (' || (b.v ->> 'lazywait_branch_id') || ')' as label,
             (select count(*) from jsonb_array_elements(p_items) i(v)
               where i.v ->> 'lazywait_branch_id' = b.v ->> 'lazywait_branch_id')::integer as rows
        from jsonb_array_elements(p_branches) b(v)
       where not exists (select 1 from erp.lazywait_branch lb
                          where lb.brand_id = p_brand_id and lb.lazywait_branch_id = b.v ->> 'lazywait_branch_id'
                            and lb.facility_id is not null)
    ) s
   where s.rows > 0;

  if jsonb_array_length(v_rows) > 0 then
    perform erp.import_till_sales(p_import_decision_id, 'Lazywait ' || to_char(p_sales_day, 'YYYY-MM-DD'), 0,
                                  v_rows, v_left_out, null, c.connected_by, p_started_at);
    v_outcome := 'imported';
  elsif jsonb_array_length(p_items) = 0 then
    v_outcome := 'nothing_sold';
  else
    v_outcome := 'nothing_matched';
  end if;

  insert into erp.lazywait_pull_log (pull_id, brand_id, connection_decision_id, sales_day, outcome,
                                     import_decision_id, reason, branch_count, left_out_count, actor_id, started_at)
  values (p_pull_id, p_brand_id, p_connection_decision_id, p_sales_day, v_outcome,
          case when v_outcome = 'imported' then p_import_decision_id end, null,
          v_branches, v_left, c.connected_by, p_started_at);

  return jsonb_build_object('outcome', v_outcome,
                            'import_decision_id', case when v_outcome = 'imported' then p_import_decision_id end);
end;
$$;

-- A pull that could not finish, recorded in our words, under the connection it ran under.
create or replace function erp.record_lazywait_pull_failure(
  p_pull_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_sales_day              date,
  p_reason                 text,
  p_started_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_pull_is_new(p_pull_id);
  if p_reason is null or p_reason not in ('signed_out', 'lazywait_unreachable', 'lazywait_refused',
                                          'lazywait_answer_unreadable', 'too_many_items', 'refused_by_import') then
    raise exception 'a failed pull says why, in one of the edge''s words'
      using errcode = 'check_violation', constraint = 'lazywait_pull_reason_is_known';
  end if;
  if p_sales_day is null or p_sales_day < date '2000-01-01' then
    raise exception 'a pull names the day it fetched'
      using errcode = 'check_violation', constraint = 'lazywait_pull_day_is_known';
  end if;

  insert into erp.lazywait_pull_log (pull_id, brand_id, connection_decision_id, sales_day, outcome,
                                     import_decision_id, reason, branch_count, left_out_count, actor_id, started_at)
  values (p_pull_id, p_brand_id, p_connection_decision_id, p_sales_day, 'failed', null, p_reason, 0, 0,
          c.connected_by, p_started_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- What the night's pull acts under: each connected brand whose connector may still pull, with
-- its sealed tokens. A connector whose right has gone is left out (L1): their brand is not pulled.
create or replace function erp.lazywait_pull_targets()
returns table (brand_id uuid, connection_decision_id uuid, client_id text, token_sealed text,
               access_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r record;
begin
  for r in
    select c.brand_id, c.as_of_decision_id, c.client_id, c.connected_by, k.token_sealed, k.access_expires_at
      from erp.lazywait_connection c
      join erp.lazywait_credential k on k.brand_id = c.brand_id and k.connection_decision_id = c.as_of_decision_id
     where c.status = 'connected'
     order by c.brand_id
  loop
    begin
      perform erp.assert_permitted(r.connected_by, 'sales.lazywait', 'read', null);
    exception when restrict_violation then
      continue;
    end;
    brand_id := r.brand_id; connection_decision_id := r.as_of_decision_id; client_id := r.client_id;
    token_sealed := r.token_sealed; access_expires_at := r.access_expires_at;
    return next;
  end loop;
end;
$$;

-- Each brand's connection, for the administrator's page (L4). Never a token.
create or replace function erp.lazywait_status(p_actor_id uuid)
returns table (brand_id uuid, brand_name_en text, brand_name_ar text, status text, client_id text,
               connected_by uuid, connected_by_name_en text, connected_by_name_ar text, connected_at timestamptz,
               as_of_decision_id uuid)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'sales.lazywait', 'read', null);
  return query
  select b.brand_id, b.name_en, b.name_ar, coalesce(c.status, 'disconnected'), c.client_id, c.connected_by,
         p.full_name_en, p.full_name_ar, c.connected_at, c.as_of_decision_id
    from erp.brand b
    left join erp.lazywait_connection c on c.brand_id = b.brand_id
    left join erp.person p on p.person_id = c.connected_by
   order by b.code collate "C";
end;
$$;

-- The Lazywait branches decided so far, for whoever imports or reads till sales.
create or replace function erp.lazywait_branches(p_actor_id uuid, p_brand_id uuid)
returns table (lazywait_branch_id text, name_en text, name_ar text, facility_id uuid, facility_code text,
               facility_name_en text, facility_name_ar text, as_of_decision_id uuid, decided_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  return query
  select lb.lazywait_branch_id, lb.name_en, lb.name_ar, lb.facility_id, f.code::text, f.name_en, f.name_ar,
         lb.as_of_decision_id, d.decided_at
    from erp.lazywait_branch lb
    join erp.lazywait_branch_decision d on d.decision_id = lb.as_of_decision_id
    left join erp.facility f on f.facility_id = lb.facility_id
   where lb.brand_id = p_brand_id
   order by lb.name_en collate "C", lb.lazywait_branch_id collate "C";
end;
$$;

-- The pulls of a brand, newest first, paged by seq.
create or replace function erp.lazywait_pulls(p_actor_id uuid, p_brand_id uuid, p_before bigint, p_limit integer)
returns table (seq bigint, pull_id uuid, sales_day date, outcome text, import_decision_id uuid, reason text,
               branch_count integer, left_out_count integer, actor_id uuid, started_at timestamptz,
               recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 pulls'
      using errcode = 'check_violation', constraint = 'lazywait_pulls_page_is_bounded';
  end if;
  return query
  select p.seq, p.pull_id, p.sales_day, p.outcome, p.import_decision_id, p.reason, p.branch_count,
         p.left_out_count, p.actor_id, p.started_at, p.recorded_at
    from erp.lazywait_pull_log p
   where p.brand_id = p_brand_id and (p_before is null or p.seq < p_before)
   order by p.seq desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('sales.lazywait', 'Lazywait connection', 'الربط مع ليزي ويت',
   array['INV-010', 'IAM-003', 'PRG-014'], false, timestamptz '2026-12-17 00:00:00+00');

-- L4: only the administrator connects and disconnects.
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'sales.lazywait', 'read'),
  ('administrator', 'sales.lazywait', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.connect_lazywait(uuid, uuid, text, text, timestamptz, uuid, timestamptz),
  erp.disconnect_lazywait(uuid, uuid, uuid, timestamptz),
  erp.store_lazywait_tokens(uuid, uuid, text, timestamptz),
  erp.set_lazywait_branch(uuid, uuid, text, text, text, uuid, uuid, uuid, timestamptz),
  erp.pull_lazywait_day(uuid, uuid, uuid, uuid, date, jsonb, jsonb, timestamptz),
  erp.record_lazywait_pull_failure(uuid, uuid, uuid, date, text, timestamptz),
  erp.lazywait_pull_targets(),
  erp.lazywait_status(uuid),
  erp.lazywait_branches(uuid, uuid),
  erp.lazywait_pulls(uuid, uuid, bigint, integer)
to erp_app;

-- The credential is the owner's alone: 0002's default SELECT to erp_read is taken back.
revoke all on erp.lazywait_credential from erp_read, erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['lazywait_connection_decision', 'lazywait_connection', 'lazywait_branch_decision',
                           'lazywait_branch', 'lazywait_pull_log'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

alter table erp.lazywait_credential enable row level security;
alter table erp.lazywait_credential force row level security;

-- 0210 · Lazywait raw materials — a review list the item keeper confirms, one raw material at a time
--
-- Requirements: INV-002 · INV-005 · PRG-014
-- ADR-0005 · ADR-0120 · ADR-0140 · ADR-0141 (proposed) · invariants I-1, I-7, I-8
--
-- 0200 brings Lazywait's suppliers in on their own. What they supply cannot come in that way: an
-- item's base unit and kind never change once it is made (0012), and Lazywait does not say what a
-- pack holds, so a raw material guessed into the item master would be wrong for good. The owner
-- chose on 2026-12-17 (ADR-0141 R1) to bring them in as a REVIEW LIST in the ERP: each night the
-- list is read from Lazywait, and the item keeper confirms each raw material once.
--
-- WHAT A NIGHT DOES, for each brand connected (the edge reads Lazywait's whole list of raw materials
-- first, and sends nothing if it could not read it whole):
--   a raw material not seen before is put on the list, pending review, with Lazywait's names and
--     the name of its unit as Lazywait shows it;
--   one whose names or unit changed is updated, and the line says so;
--   one no longer listed is marked GONE, and one listed again BACK.
-- Nothing a night does touches the item master. It is recorded as by whoever connected Lazywait
-- (0120's L1), who needs only read on Lazywait.
--
-- WHAT THE ITEM KEEPER DOES with each raw material, through erp.review_lazywait_raw_material():
--   ADD it as a new item, through 0012's own erp.create_item(), stating its code, kind (a raw
--     ingredient or a supply), base unit and names, and optionally a pack it is bought in, through
--     0012's erp.add_item_unit();
--   LINK it to an item the brand already has;
--   SKIP it, as nothing the ERP keeps;
--   or REOPEN a decision, which puts it back on the list. Nothing is undone in the item master: an
--     item added stays, retired by hand if it should not be there (0012).
-- Each decision states the one before it (I-8), so two people reviewing at once never both act.
-- Only who may change items (inventory.items, write) reviews; who may read items reads the list.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The syncs — append-only, one row per brand per night
-- ---------------------------------------------------------------------------

create table erp.lazywait_raw_material_sync_log (
  -- UUIDv7, minted by the edge for each brand it syncs: the idempotency key.
  sync_id                uuid        primary key,
  seq                    bigint      generated always as identity constraint lazywait_raw_material_sync_log_seq_key unique,
  brand_id               uuid        not null,
  connection_decision_id uuid        not null,
  outcome                text        not null
    constraint lazywait_raw_material_sync_outcome_is_known check (outcome in ('synced', 'failed')),
  reason                 text
    constraint lazywait_raw_material_sync_reason_is_known
    check (reason in ('signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable',
                      'too_many_raw_materials')),
  -- How many raw materials Lazywait listed.
  material_count         integer     not null constraint lazywait_raw_material_sync_count_is_bounded
                                       check (material_count between 0 and 5000),
  actor_id               uuid        not null constraint lazywait_raw_material_sync_log_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  started_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint lazywait_raw_material_sync_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id),
  constraint lazywait_raw_material_sync_shape check (
    case outcome when 'synced' then reason is null else reason is not null end),
  constraint lazywait_raw_material_sync_of_brand unique (sync_id, brand_id)
);

comment on table erp.lazywait_raw_material_sync_log is
  'Append-only record of every night''s read of Lazywait''s raw materials (ADR-0141): under which connection and how many it listed, or why it failed, in our words. What changed on the review list is erp.lazywait_raw_material_line_log.';

create index ix_lazywait_raw_material_sync_log_brand on erp.lazywait_raw_material_sync_log (brand_id, seq);

-- What each sync changed on the list: one line per raw material new, changed, gone or back, with
-- the names and unit it left. A raw material's names are a product's, never a person's.
create table erp.lazywait_raw_material_line_log (
  sync_id                  uuid        not null,
  line_no                  integer     not null check (line_no between 1 and 10000),
  brand_id                 uuid        not null,
  lazywait_raw_material_id text        not null
    constraint lazywait_raw_material_line_id_is_canonical check (lazywait_raw_material_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  outcome                  text        not null
    constraint lazywait_raw_material_line_outcome_is_known check (outcome in ('new', 'changed', 'gone', 'back')),
  name_en                  text        check (length(name_en) between 1 and 160),
  name_ar                  text        check (length(name_ar) between 1 and 160),
  unit_name                text        check (length(unit_name) between 1 and 40),
  recorded_at              timestamptz not null default now(),
  primary key (sync_id, line_no),
  constraint lazywait_raw_material_line_of_its_sync foreign key (sync_id, brand_id)
    references erp.lazywait_raw_material_sync_log (sync_id, brand_id)
);

comment on table erp.lazywait_raw_material_line_log is
  'Append-only record of what each raw-material sync changed on the review list (ADR-0141): new, changed, gone or back, with the names and Lazywait unit the raw material was left with.';

create index ix_lazywait_raw_material_line_material on erp.lazywait_raw_material_line_log (brand_id, lazywait_raw_material_id);

-- The review list: every raw material Lazywait has listed for a brand, as its latest line left it.
create table erp.lazywait_raw_material (
  brand_id                 uuid        not null,
  lazywait_raw_material_id text        not null
    constraint lazywait_raw_material_id_is_canonical check (lazywait_raw_material_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name_en                  text        check (length(name_en) between 1 and 160),
  name_ar                  text        check (length(name_ar) between 1 and 160),
  unit_name                text        check (length(unit_name) between 1 and 40),
  -- False once Lazywait no longer lists it.
  listed                   boolean     not null,
  -- I-8: the sync whose line left it so.
  as_of_sync_id            uuid        not null constraint lazywait_raw_material_stamp_exists
                                         references erp.lazywait_raw_material_sync_log (sync_id) on delete no action,
  updated_at               timestamptz not null default now(),
  primary key (brand_id, lazywait_raw_material_id),
  constraint lazywait_raw_material_left_by_a_sync foreign key (as_of_sync_id, brand_id)
    references erp.lazywait_raw_material_sync_log (sync_id, brand_id)
);

comment on table erp.lazywait_raw_material is
  'Lazywait''s raw materials for each brand, as the latest sync line about each left them (ADR-0141). Kept, never deleted; one no longer listed is marked so. Whether it has been reviewed is erp.lazywait_raw_material_decision.';

-- The item keeper's decisions, one after another per raw material, each stating the one before.
create table erp.lazywait_raw_material_decision (
  -- UUIDv7, minted by the console (I-1): the idempotency key.
  decision_id              uuid        primary key,
  seq                      bigint      generated always as identity constraint lazywait_raw_material_decision_seq_key unique,
  brand_id                 uuid        not null,
  lazywait_raw_material_id text        not null,
  outcome                  text        not null
    constraint lazywait_raw_material_decision_outcome_is_known
    check (outcome in ('added', 'linked', 'skipped', 'reopened')),
  -- The item it is: added or linked.
  item_id                  uuid        constraint lazywait_raw_material_decision_item_exists
                                         references erp.item (item_id) on delete no action,
  -- For an item added: 0012's own decision that made it.
  item_decision_id         uuid        constraint lazywait_raw_material_decision_item_decision_exists
                                         references erp.item_decision (decision_id) on delete no action,
  -- For an item added with a pack: 0012's own conversion.
  pack_item_unit_id        uuid        constraint lazywait_raw_material_decision_pack_exists
                                         references erp.item_unit (item_unit_id) on delete no action,
  reason                   text        check (reason = btrim(reason) and length(reason) between 1 and 500),
  actor_id                 uuid        not null constraint lazywait_raw_material_decision_actor_is_a_person
                                         references erp.person (person_id) on delete no action,
  decided_at               timestamptz not null,
  recorded_at              timestamptz not null default now(),
  constraint lazywait_raw_material_decision_of_a_material foreign key (brand_id, lazywait_raw_material_id)
    references erp.lazywait_raw_material (brand_id, lazywait_raw_material_id),
  constraint lazywait_raw_material_decision_shape check (
    case outcome
      when 'added'  then item_id is not null and item_decision_id is not null
      when 'linked' then item_id is not null and item_decision_id is null and pack_item_unit_id is null
      else item_id is null and item_decision_id is null and pack_item_unit_id is null
    end)
);

comment on table erp.lazywait_raw_material_decision is
  'Append-only record of the item keeper''s review of each Lazywait raw material (ADR-0141): added as a new item through 0012, linked to an existing item, skipped, or reopened. The latest decision about a raw material is where it stands; none means pending.';

create index ix_lazywait_raw_material_decision_material
  on erp.lazywait_raw_material_decision (brand_id, lazywait_raw_material_id, seq);

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner included
-- ---------------------------------------------------------------------------

create trigger lazywait_raw_material_sync_log_append_only
  before update or delete or truncate on erp.lazywait_raw_material_sync_log
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_raw_material_line_log_append_only
  before update or delete or truncate on erp.lazywait_raw_material_line_log
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_raw_material_decision_append_only
  before update or delete or truncate on erp.lazywait_raw_material_decision
  for each statement execute function erp.lazywait_log_is_append_only();

-- A raw material stays its brand's and its id, and is never deleted: decisions name it.
create or replace function erp.lazywait_raw_material_is_kept()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.brand_id = old.brand_id
     and new.lazywait_raw_material_id = old.lazywait_raw_material_id then
    return new;
  end if;
  raise exception 'a Lazywait raw material stays its brand''s, under its id, and is kept (ADR-0141): % denied', tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger lazywait_raw_material_is_kept
  before update or delete on erp.lazywait_raw_material
  for each row execute function erp.lazywait_raw_material_is_kept();
create trigger lazywait_raw_material_never_truncated
  before truncate on erp.lazywait_raw_material
  for each statement execute function erp.lazywait_raw_material_is_kept();

-- ---------------------------------------------------------------------------
-- The night's routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_lazywait_raw_material_sync_is_new(p_sync_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from erp.lazywait_raw_material_sync_log s where s.sync_id = p_sync_id) then
    raise exception 'this Lazywait raw-material sync is already recorded'
      using errcode = 'unique_violation', constraint = 'lazywait_raw_material_sync_log_pkey';
  end if;
end;
$$;

-- A brand's raw materials, as Lazywait listed them whole, brought onto the review list as by the
-- connection's actor. p_materials is every raw material Lazywait listed:
--   [{"lazywait_raw_material_id": text, "name_en": text | null, "name_ar": text | null,
--     "unit_name": text | null}]
-- Answers {"outcome": "synced", "new": n, "changed": n, "gone": n, "back": n}.
create or replace function erp.sync_lazywait_raw_materials(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_materials              jsonb,
  p_started_at             timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c         erp.lazywait_connection;
  v_bad     record;
  r         record;
  v_line    integer := 0;
  v_new     integer := 0;
  v_changed integer := 0;
  v_gone    integer := 0;
  v_back    integer := 0;
  v_outcome text;
  v_seen    text[];
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_raw_material_sync_is_new(p_sync_id);

  if p_materials is null or jsonb_typeof(p_materials) <> 'array' or jsonb_array_length(p_materials) > 5000 then
    raise exception 'a raw-material sync lists Lazywait''s raw materials, 0 to 5000 of them'
      using errcode = 'check_violation', constraint = 'lazywait_raw_materials_are_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_materials) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or coalesce(jsonb_typeof(x.v -> 'lazywait_raw_material_id'), '') <> 'string'
      or (x.v ->> 'lazywait_raw_material_id') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(jsonb_typeof(x.v -> 'name_en'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'name_ar'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'unit_name'), 'null') not in ('string', 'null')
      or length(coalesce(x.v ->> 'name_en', '')) > 160
      or length(coalesce(x.v ->> 'name_ar', '')) > 160
      or length(coalesce(x.v ->> 'unit_name', '')) > 40
   order by x.n limit 1;
  if found then
    raise exception 'Lazywait raw material %: an id, two names and a unit, each text or null', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_raw_materials_are_a_list';
  end if;
  if (select count(distinct x.v ->> 'lazywait_raw_material_id') from jsonb_array_elements(p_materials) x(v))
     <> jsonb_array_length(p_materials) then
    raise exception 'a raw-material sync lists each Lazywait raw material once'
      using errcode = 'check_violation', constraint = 'lazywait_raw_materials_are_a_list';
  end if;

  select array_agg(x.v ->> 'lazywait_raw_material_id') into v_seen from jsonb_array_elements(p_materials) x(v);
  v_seen := coalesce(v_seen, array[]::text[]);

  insert into erp.lazywait_raw_material_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                                  material_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'synced', null,
          jsonb_array_length(p_materials), c.connected_by, p_started_at);

  -- Those listed: new, back, or changed.
  for r in
    select x.n, x.v ->> 'lazywait_raw_material_id' as lw_id,
           erp.normalise_label(x.v ->> 'name_en') as name_en, erp.normalise_label(x.v ->> 'name_ar') as name_ar,
           erp.normalise_label(x.v ->> 'unit_name') as unit_name,
           m.lazywait_raw_material_id is not null as known, m.listed,
           m.name_en as was_en, m.name_ar as was_ar, m.unit_name as was_unit
      from jsonb_array_elements(p_materials) with ordinality as x(v, n)
      left join erp.lazywait_raw_material m
        on m.brand_id = p_brand_id and m.lazywait_raw_material_id = x.v ->> 'lazywait_raw_material_id'
     order by x.n
  loop
    v_outcome := case
      when not r.known then 'new'
      when not r.listed then 'back'
      when (r.name_en, r.name_ar, r.unit_name) is distinct from (r.was_en, r.was_ar, r.was_unit) then 'changed'
    end;
    continue when v_outcome is null;
    v_line := v_line + 1;
    insert into erp.lazywait_raw_material_line_log (sync_id, line_no, brand_id, lazywait_raw_material_id, outcome,
                                                    name_en, name_ar, unit_name)
    values (p_sync_id, v_line, p_brand_id, r.lw_id, v_outcome, r.name_en, r.name_ar, r.unit_name);
    if v_outcome = 'new' then
      insert into erp.lazywait_raw_material (brand_id, lazywait_raw_material_id, name_en, name_ar, unit_name,
                                             listed, as_of_sync_id)
      values (p_brand_id, r.lw_id, r.name_en, r.name_ar, r.unit_name, true, p_sync_id);
      v_new := v_new + 1;
    else
      update erp.lazywait_raw_material m
         set name_en = r.name_en, name_ar = r.name_ar, unit_name = r.unit_name, listed = true,
             as_of_sync_id = p_sync_id, updated_at = now()
       where m.brand_id = p_brand_id and m.lazywait_raw_material_id = r.lw_id;
      if v_outcome = 'back' then v_back := v_back + 1; else v_changed := v_changed + 1; end if;
    end if;
  end loop;

  -- Those no longer listed: gone, kept as they were.
  for r in
    select m.lazywait_raw_material_id as lw_id, m.name_en, m.name_ar, m.unit_name
      from erp.lazywait_raw_material m
     where m.brand_id = p_brand_id and m.listed and not (m.lazywait_raw_material_id = any (v_seen))
     order by m.lazywait_raw_material_id collate "C"
  loop
    v_line := v_line + 1;
    insert into erp.lazywait_raw_material_line_log (sync_id, line_no, brand_id, lazywait_raw_material_id, outcome,
                                                    name_en, name_ar, unit_name)
    values (p_sync_id, v_line, p_brand_id, r.lw_id, 'gone', r.name_en, r.name_ar, r.unit_name);
    update erp.lazywait_raw_material m
       set listed = false, as_of_sync_id = p_sync_id, updated_at = now()
     where m.brand_id = p_brand_id and m.lazywait_raw_material_id = r.lw_id;
    v_gone := v_gone + 1;
  end loop;

  return jsonb_build_object('outcome', 'synced', 'new', v_new, 'changed', v_changed, 'gone', v_gone, 'back', v_back);
end;
$$;

-- A sync that could not finish, recorded in our words, under the connection it ran under.
create or replace function erp.record_lazywait_raw_material_failure(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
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
  perform erp.assert_lazywait_raw_material_sync_is_new(p_sync_id);
  if p_reason is null or p_reason not in ('signed_out', 'lazywait_unreachable', 'lazywait_refused',
                                          'lazywait_answer_unreadable', 'too_many_raw_materials') then
    raise exception 'a failed raw-material sync says why, in one of the edge''s words'
      using errcode = 'check_violation', constraint = 'lazywait_raw_material_sync_reason_is_known';
  end if;
  insert into erp.lazywait_raw_material_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                                  material_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', p_reason, 0, c.connected_by, p_started_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The item keeper's route
-- ---------------------------------------------------------------------------

-- The ids 0012's routes are given for an item added from a review, worked out from the review's
-- own decision, so a retry names the same ones.
create or replace function erp.lazywait_raw_material_derived_id(p_decision_id uuid, p_what text)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.lazywait_raw_material:' || p_what || ':' || p_decision_id::text)::uuid;
$$;

-- One decision about one raw material: added, linked, skipped or reopened, against the decision
-- the reviewer read (null where none had been made). An added item is made through 0012's routes,
-- as by the reviewer, in this transaction; so is its pack, where one is stated.
create or replace function erp.review_lazywait_raw_material(
  p_decision_id              uuid,
  p_brand_id                 uuid,
  p_lazywait_raw_material_id text,
  p_expected_decision_id     uuid,
  p_outcome                  text,
  p_item_id                  uuid,
  p_code                     text,
  p_item_kind                text,
  p_base_unit_key            text,
  p_name_en                  text,
  p_name_ar                  text,
  p_pack_unit_key            text,
  p_pack_factor              numeric,
  p_reason                   text,
  p_actor_id                 uuid,
  p_decided_at               timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_latest   erp.lazywait_raw_material_decision;
  v_pending  boolean;
  v_item_dec uuid;
  v_pack     uuid;
  v_reason   text := nullif(btrim(p_reason), '');
  v_note     text;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.lazywait_raw_material_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.lazywait_raw_material_decision d where d.decision_id = p_decision_id) then
    raise exception 'this review is already recorded'
      using errcode = 'unique_violation', constraint = 'lazywait_raw_material_decision_pkey';
  end if;

  perform 1 from erp.lazywait_raw_material m
   where m.brand_id = p_brand_id and m.lazywait_raw_material_id = p_lazywait_raw_material_id
   for update;
  if not found then
    raise exception 'Lazywait has listed no raw material % for this brand', coalesce(p_lazywait_raw_material_id, '(blank)')
      using errcode = 'no_data_found', constraint = 'lazywait_raw_material_exists';
  end if;

  select * into v_latest
    from erp.lazywait_raw_material_decision d
   where d.brand_id = p_brand_id and d.lazywait_raw_material_id = p_lazywait_raw_material_id
   order by d.seq desc limit 1;
  if v_latest.decision_id is distinct from p_expected_decision_id then
    raise exception 'this raw material has been reviewed since it was read'
      using errcode = 'restrict_violation', constraint = 'lazywait_raw_material_review_stale',
            hint = 'Read the list again.';
  end if;
  v_pending := v_latest.decision_id is null or v_latest.outcome = 'reopened';

  if p_outcome is null or p_outcome not in ('added', 'linked', 'skipped', 'reopened') then
    raise exception 'a review adds, links, skips or reopens a raw material'
      using errcode = 'check_violation', constraint = 'lazywait_raw_material_decision_outcome_is_known';
  end if;
  if (p_outcome = 'reopened') = v_pending then
    raise exception '%', case when v_pending then 'this raw material is waiting for review: there is nothing to reopen'
                              else 'this raw material has been reviewed: reopen it first' end
      using errcode = 'restrict_violation', constraint = 'lazywait_raw_material_review_order';
  end if;
  if (p_outcome = 'added') is distinct from (p_code is not null or p_item_kind is not null or p_base_unit_key is not null
                                             or p_name_en is not null or p_name_ar is not null)
     or (p_outcome in ('added', 'linked')) is distinct from (p_item_id is not null)
     or (p_outcome <> 'added' and (p_pack_unit_key is not null or p_pack_factor is not null))
     or ((p_pack_unit_key is null) <> (p_pack_factor is null)) then
    raise exception 'an added raw material states its item whole and a pack with its size or neither; a link names its item; a skip or a reopen names none'
      using errcode = 'check_violation', constraint = 'lazywait_raw_material_decision_shape';
  end if;

  if p_outcome = 'linked' then
    if not exists (select 1 from erp.item i
                    where i.item_id = p_item_id and i.brand_id = p_brand_id and i.status = 'active') then
      raise exception 'a raw material is linked to an active item of its own brand'
        using errcode = 'restrict_violation', constraint = 'lazywait_raw_material_item_is_the_brands';
    end if;
  elsif p_outcome = 'added' then
    if p_item_kind not in ('raw_ingredient', 'packaging', 'cleaning_supply', 'operating_supply') then
      raise exception 'a raw material is added as a raw ingredient, packaging, a cleaning supply or an operating supply'
        using errcode = 'check_violation', constraint = 'lazywait_raw_material_kind_is_a_material';
    end if;
    v_note := coalesce(v_reason, 'Added from Lazywait''s raw materials.');
    v_item_dec := erp.lazywait_raw_material_derived_id(p_decision_id, 'item');
    perform erp.create_item(v_item_dec, p_item_id, erp.lazywait_raw_material_derived_id(p_decision_id, 'base_decision'),
                            erp.lazywait_raw_material_derived_id(p_decision_id, 'base_unit'), p_brand_id, p_code,
                            p_item_kind, p_base_unit_key, p_name_en, p_name_ar, null, null, null, v_note,
                            p_actor_id, p_decided_at);
    if p_pack_unit_key is not null then
      v_pack := erp.lazywait_raw_material_derived_id(p_decision_id, 'pack_unit');
      perform erp.add_item_unit(erp.lazywait_raw_material_derived_id(p_decision_id, 'pack_decision'), v_pack, p_item_id,
                                p_pack_unit_key, p_pack_factor, v_note, p_actor_id, p_decided_at);
    end if;
  end if;

  insert into erp.lazywait_raw_material_decision (decision_id, brand_id, lazywait_raw_material_id, outcome, item_id,
                                                  item_decision_id, pack_item_unit_id, reason, actor_id, decided_at)
  values (p_decision_id, p_brand_id, p_lazywait_raw_material_id, p_outcome, p_item_id, v_item_dec, v_pack, v_reason,
          p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — for whoever reads items
-- ---------------------------------------------------------------------------

-- A brand's review list, waiting first, each with where it stands and the item it is.
create or replace function erp.lazywait_raw_materials(p_actor_id uuid, p_brand_id uuid)
returns table (lazywait_raw_material_id text, name_en text, name_ar text, unit_name text, listed boolean,
               state text, decision_id uuid, item_id uuid, item_code text, item_name_en text, item_name_ar text,
               decided_by uuid, decided_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  return query
  select m.lazywait_raw_material_id, m.name_en, m.name_ar, m.unit_name, m.listed,
         case when d.decision_id is null or d.outcome = 'reopened' then 'pending' else d.outcome end,
         d.decision_id, d.item_id, i.code::text, i.name_en, i.name_ar, d.actor_id, d.decided_at
    from erp.lazywait_raw_material m
    left join lateral (select * from erp.lazywait_raw_material_decision x
                        where x.brand_id = m.brand_id and x.lazywait_raw_material_id = m.lazywait_raw_material_id
                        order by x.seq desc limit 1) d on true
    left join erp.item i on i.item_id = d.item_id
   where m.brand_id = p_brand_id
   order by (d.decision_id is null or d.outcome = 'reopened') desc, m.listed desc,
            lower(coalesce(m.name_en, m.name_ar, m.lazywait_raw_material_id)), m.lazywait_raw_material_id collate "C";
end;
$$;

-- The syncs of a brand, newest first, paged by seq.
create or replace function erp.lazywait_raw_material_syncs(p_actor_id uuid, p_brand_id uuid, p_before bigint, p_limit integer)
returns table (seq bigint, sync_id uuid, outcome text, reason text, material_count integer, new_count integer,
               changed_count integer, gone_count integer, back_count integer, actor_id uuid,
               started_at timestamptz, recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 syncs'
      using errcode = 'check_violation', constraint = 'lazywait_raw_material_syncs_page_is_bounded';
  end if;
  return query
  select s.seq, s.sync_id, s.outcome, s.reason, s.material_count,
         (select count(*)::integer from erp.lazywait_raw_material_line_log l where l.sync_id = s.sync_id and l.outcome = 'new'),
         (select count(*)::integer from erp.lazywait_raw_material_line_log l where l.sync_id = s.sync_id and l.outcome = 'changed'),
         (select count(*)::integer from erp.lazywait_raw_material_line_log l where l.sync_id = s.sync_id and l.outcome = 'gone'),
         (select count(*)::integer from erp.lazywait_raw_material_line_log l where l.sync_id = s.sync_id and l.outcome = 'back'),
         s.actor_id, s.started_at, s.recorded_at
    from erp.lazywait_raw_material_sync_log s
   where s.brand_id = p_brand_id and (p_before is null or s.seq < p_before)
   order by s.seq desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.sync_lazywait_raw_materials(uuid, uuid, uuid, jsonb, timestamptz),
  erp.record_lazywait_raw_material_failure(uuid, uuid, uuid, text, timestamptz),
  erp.review_lazywait_raw_material(uuid, uuid, text, uuid, text, uuid, text, text, text, text, text, text, numeric,
                                   text, uuid, timestamptz),
  erp.lazywait_raw_materials(uuid, uuid),
  erp.lazywait_raw_material_syncs(uuid, uuid, bigint, integer)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['lazywait_raw_material_sync_log', 'lazywait_raw_material_line_log',
                           'lazywait_raw_material', 'lazywait_raw_material_decision'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

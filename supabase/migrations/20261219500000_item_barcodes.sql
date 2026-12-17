-- 0300 · Barcodes on items, and finding an item by what is scanned
--
-- Requirements: INV-002 · IAM-006 · IAM-008 · CAP-P04 · PRG-014
-- ADR-0300 (proposed) · ADR-0037 · invariants I-1, I-7, I-8
--
-- Spicy Meal merge, Phase E (gap 17 of the feature comparison). The Spicy Meal system kept one
-- optional barcode per item, the one printed on the supplier's carton, as a column rewritten in
-- place, and its scanner found an item by that barcode first and its code second. Here a barcode
-- is a recorded decision, as a lot rule is (0029): an item's fields are fixed or amended by
-- 0012's routes, and a barcode is neither, so it has a log and a projection of its own and
-- 0012's routes, guards and checks are untouched.
--
-- The rules, the Spicy Meal system's own:
--   B1  ONE BARCODE PER ITEM, OPTIONAL: 3 to 60 printable characters, no spaces.
--   B2  NO TWO ITEMS SHARE ONE, and none is another item's code, so a scan names one item.
--       A barcode cleared, or moved to another item, frees it.
--   B3  A SCAN IS, IN ORDER: a barcode on an item, an item code, then a lot code printed on a
--       batch label (0029), each of the brand worked at. Nothing is written.
--
-- Set and cleared by whoever keeps the item list, organisation-wide, as a lot rule is. Read with
-- items. Nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The barcode's decision log (IAM-008) — append-only
-- ---------------------------------------------------------------------------

create table erp.item_barcode_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id     uuid        primary key,
  seq             bigint      generated always as identity constraint item_barcode_decision_seq_key unique,
  kind            text        not null
    constraint item_barcode_decision_kind_is_known check (kind in ('barcode_set', 'barcode_cleared')),
  item_id         uuid        not null constraint item_barcode_decision_item_exists
                                references erp.item (item_id) on delete no action,
  -- B1. In C collation, so a barcode compares byte for byte, as a scanner sends it.
  barcode         text        collate "C"
    constraint item_barcode_is_well_formed check (barcode ~ '^[!-~]{3,60}$'),
  reason          text        not null constraint item_barcode_reason_is_stated check (length(btrim(reason)) > 0),
  -- B-11: never nulled, never cascaded.
  actor_id        uuid        not null constraint item_barcode_decision_actor_is_a_person
                                references erp.person (person_id) on delete no action,
  decided_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint item_barcode_decision_states_its_barcode check (
    case kind when 'barcode_set' then barcode is not null else barcode is null end),
  -- The target for the projection's stamp: a barcode names a decision about ITS item.
  constraint item_barcode_decision_about unique (decision_id, item_id)
);

comment on table erp.item_barcode_decision is
  'Append-only record of every barcode set on or cleared from an item (ADR-0300): the barcode, who, when and why.';

create index ix_item_barcode_decision_item on erp.item_barcode_decision (item_id, seq);

-- In the words db-check's runtime probe reads, as 0029's.
create or replace function erp.item_barcode_log_is_append_only()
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
          hint = 'A barcode is set again or cleared, by a further decision. What was decided is not unmade by deleting the record of it.';
end;
$$;

create trigger item_barcode_decision_append_only
  before update or delete or truncate on erp.item_barcode_decision
  for each statement
  execute function erp.item_barcode_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The barcode (I-8) — a projection of its decisions, per item
-- ---------------------------------------------------------------------------

create table erp.item_barcode (
  item_id           uuid        not null constraint item_barcode_pkey primary key
                                  constraint item_barcode_item_exists references erp.item (item_id) on delete no action,
  -- Empty once cleared. The row stays, so its stamp still names the decision that cleared it.
  barcode           text        collate "C"
    constraint item_barcode_is_well_formed check (barcode ~ '^[!-~]{3,60}$'),
  as_of_decision_id uuid        not null constraint item_barcode_as_of_decision_id_fkey
                                  references erp.item_barcode_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint item_barcode_stamp_is_its_decision foreign key (as_of_decision_id, item_id)
    references erp.item_barcode_decision (decision_id, item_id)
);

-- B2: no two items share one. The route says so by name first; this holds it under a race.
create unique index ux_item_barcode_is_one_items on erp.item_barcode (barcode) where barcode is not null;

comment on table erp.item_barcode is
  'The barcode in force per item: the latest erp.item_barcode_decision about it (I-8, db-check item-barcodes-match-their-decisions). Unique while set.';

create or replace function erp.item_barcode_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a barcode is cleared, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'an item''s barcode is never deleted: it is cleared, by a decision'
      using errcode = 'restrict_violation', constraint = 'item_barcode_never_deleted';
  end if;
  if new.item_id is distinct from old.item_id then
    raise exception 'a barcode row stays the row of its item'
      using errcode = 'restrict_violation', constraint = 'item_barcode_fixed';
  end if;
  return new;
end;
$$;

create trigger item_barcode_is_fixed
  before update or delete on erp.item_barcode
  for each row
  execute function erp.item_barcode_is_fixed();
create trigger item_barcode_never_truncated
  before truncate on erp.item_barcode
  for each statement
  execute function erp.item_barcode_is_fixed();

-- ---------------------------------------------------------------------------
-- The two write routes
-- ---------------------------------------------------------------------------

-- A retried call carries the decision id it was first sent with: 0012's pattern, for this log.
-- Called straight after the gate, before the stale check, so a retry always answers 23505 on
-- item_barcode_decision_pkey.
create or replace function erp.assert_item_barcode_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.item_barcode_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.item_barcode_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'item_barcode_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.item_barcode_history() to confirm.';
  end if;
end;
$$;

-- Records a decision and advances the projection, under one key for every barcode: two items
-- given one barcode at once are refused by name, one after the other, never by the index.
-- Then the stale check, against what the person read.
create or replace function erp.apply_item_barcode(
  p_decision_id          uuid,
  p_kind                 text,
  p_item                 erp.item,
  p_barcode              text,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  r erp.item_barcode;
  v_other erp.item;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a barcode states why it was set or cleared'
      using errcode = 'check_violation', constraint = 'item_barcode_reason_is_stated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.item_barcode', 0));
  select * into r from erp.item_barcode x where x.item_id = p_item.item_id;

  if r.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'the barcode of % has changed since it was read', p_item.code
      using errcode = 'restrict_violation', constraint = 'item_barcode_stale',
            hint = 'Reload it and apply the change again.';
  end if;
  if p_kind = 'barcode_cleared' and r.barcode is null then
    raise exception '% has no barcode', p_item.code
      using errcode = 'restrict_violation', constraint = 'item_barcode_not_set';
  end if;
  if p_kind = 'barcode_set' then
    if r.barcode is not distinct from p_barcode then
      raise exception 'the barcode of % is already %', p_item.code, p_barcode
        using errcode = 'restrict_violation', constraint = 'item_barcode_unchanged';
    end if;
    select i.* into v_other
      from erp.item_barcode b join erp.item i on i.item_id = b.item_id
     where b.barcode = p_barcode and b.item_id <> p_item.item_id;
    if found then
      raise exception '% already has the barcode %', v_other.code, p_barcode
        using errcode = 'unique_violation', constraint = 'item_barcode_is_one_items',
              hint = 'Clear it from that item first.';
    end if;
    select i.* into v_other from erp.item i
     where i.code = upper(p_barcode) and i.item_id <> p_item.item_id;
    if found then
      raise exception '% is the code of another item', v_other.code
        using errcode = 'check_violation', constraint = 'item_barcode_is_no_items_code',
              hint = 'A scan finds an item by its barcode first and its code second, so one would hide the other.';
    end if;
  end if;

  insert into erp.item_barcode_decision (decision_id, kind, item_id, barcode, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, p_item.item_id, p_barcode, btrim(p_reason), p_actor_id, p_decided_at);

  insert into erp.item_barcode (item_id, barcode, as_of_decision_id)
  values (p_item.item_id, p_barcode, p_decision_id)
  on conflict (item_id) do update
    set barcode = excluded.barcode,
        as_of_decision_id = excluded.as_of_decision_id,
        updated_at = now();
end;
$$;

-- B1. The barcode is stored as stated, after trimming: a scanner's letters are its own, so no
-- case is changed. New work on an item, so the item must be active. p_expected_decision_id is
-- the stamp the person read, or NULL when the item has never had a barcode.
create or replace function erp.set_item_barcode(
  p_decision_id          uuid,
  p_item_id              uuid,
  p_barcode              text,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_item    erp.item;
  v_barcode text := btrim(p_barcode);
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_item_barcode_decision_is_new(p_decision_id);
  v_item := erp.assert_item_active(p_item_id);

  if v_barcode is null or v_barcode !~ '^[!-~]{3,60}$' then
    raise exception 'a barcode is 3 to 60 letters, digits or signs, with no spaces'
      using errcode = 'check_violation', constraint = 'item_barcode_is_well_formed';
  end if;

  perform erp.apply_item_barcode(p_decision_id, 'barcode_set', v_item, v_barcode collate "C",
                                 p_expected_decision_id, p_reason, p_actor_id, p_decided_at);
end;
$$;

-- The item no longer has a barcode, and its barcode is free for another. Not new work, so a
-- retired item's barcode can still be cleared.
create or replace function erp.clear_item_barcode(
  p_decision_id          uuid,
  p_item_id              uuid,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_item erp.item;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_item_barcode_decision_is_new(p_decision_id);
  select * into v_item from erp.item i where i.item_id = p_item_id;
  if not found then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  perform erp.apply_item_barcode(p_decision_id, 'barcode_cleared', v_item, null,
                                 p_expected_decision_id, p_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- An item's barcodes, newest first: every decision, set or cleared. The read the edge makes to
-- confirm a retried write, and the stamp a form starts from.
create or replace function erp.item_barcode_history(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_item_id     uuid
)
returns table (
  decision_id uuid, seq bigint, kind text, barcode text, reason text,
  actor_id uuid, decided_at timestamptz, recorded_at timestamptz, is_current boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  if not exists (select 1 from erp.item i where i.item_id = p_item_id and (v_brand is null or i.brand_id = v_brand)) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  return query
  select d.decision_id, d.seq, d.kind, d.barcode::text, d.reason, d.actor_id, d.decided_at,
         d.recorded_at, b.as_of_decision_id is not null
    from erp.item_barcode_decision d
    left join erp.item_barcode b on b.as_of_decision_id = d.decision_id
   where d.item_id = p_item_id
   order by d.seq desc;
end;
$$;

-- B3. What was scanned, trimmed: a barcode on an item, else an item code, else a lot code, of
-- the brand worked at (every brand organisation-wide). Answers the one item and how it was
-- matched; nothing found is no_data_found, by name. Retired items are found too, as the item
-- finder finds them: what is still on a shelf is still counted or written off.
create or replace function erp.find_item_by_scan(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_code        text
)
returns table (item_id uuid, matched_by text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
  v_code  text := btrim(p_code);
  v_item  uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  if v_code is null or v_code !~ '^[!-~]{1,60}$' then
    raise exception 'nothing was scanned' using errcode = 'no_data_found', constraint = 'scan_matches_an_item';
  end if;

  select b.item_id into v_item
    from erp.item_barcode b join erp.item i on i.item_id = b.item_id
   where b.barcode = v_code collate "C" and (v_brand is null or i.brand_id = v_brand);
  if found then return query select v_item, 'barcode'::text; return; end if;

  select i.item_id into v_item from erp.item i
   where i.code = upper(v_code) and (v_brand is null or i.brand_id = v_brand);
  if found then return query select v_item, 'item_code'::text; return; end if;

  select l.item_id into v_item
    from erp.stock_lot l join erp.item i on i.item_id = l.item_id
   where l.code = upper(v_code) and (v_brand is null or i.brand_id = v_brand)
   limit 1;
  if found then return query select v_item, 'lot_code'::text; return; end if;

  raise exception 'no item has the barcode or code %', v_code
    using errcode = 'no_data_found', constraint = 'scan_matches_an_item';
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the two tables: writes through the two routes, reads through the
-- two gated functions. Not the helpers or the guards.
grant execute on function
  erp.set_item_barcode(uuid, uuid, text, uuid, text, uuid, timestamptz),
  erp.clear_item_barcode(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.item_barcode_history(uuid, uuid, uuid),
  erp.find_item_by_scan(uuid, uuid, text)
to erp_app;

-- erp_read keeps 0002's default SELECT on the two tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['item_barcode_decision', 'item_barcode'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

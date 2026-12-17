-- 0072 · Branch stock, step 2b — waste and damage at a branch, with a photo
--
-- Requirements: INV-006 · INV-007 · INV-014 · SEC-004 · PRG-014 · CAP-P04
-- ADR-0080 (proposed), its step 2b addendum · ADR-0054 (P3, P4, P5) · ADR-0029 D1
--
-- Wave 3 of docs/program/feature-gap-plan.md. The warehouse let a branch write off waste with a
-- picture of what was thrown away, so whoever reads the branch's losses can see them.
--
-- A PHOTO IS REQUIRED (W3-B, the owner's answer on 2026-12-17): waste and damage at a branch are
-- recorded only with one to three photos, in the same transaction as the stock they take out,
-- so no write-off at a branch stands without its picture and no picture stands without its
-- write-off. An expiry, a count, an adjustment and a reversal need none; neither does anything
-- at a warehouse or a factory, which the answer did not cover.
--
--   W1  ONE ROUTE TAKES BOTH. erp.record_branch_waste() asks what 0070's record_stock_adjustment()
--       asks, checks the photos, posts the stock through 0071's seam unchanged, and keeps the
--       photos. 0070's route refuses a waste or a damage at a branch by name
--       (branch_waste_needs_a_photo), so the old way in cannot skip the photo.
--   W2  A PHOTO IS AN IMAGE, AND SMALL: 0045's rule (ADR-0054 P3). JPEG, PNG or WebP by its first
--       bytes as well as its stated type, 1 byte to 1 MiB, one to three.
--   W3  KEPT 90 DAYS, THEN PURGED BY THE OWNER, NEVER AUTOMATICALLY (ADR-0054 P4). Never changed,
--       never deleted younger than 90 days, never truncated; binds the owner too.
--   W4  KEPT IN THE DATABASE, read only through the routes below, by whoever reads that branch's
--       stock (ADR-0054 P5).
--
-- The table's name does not end in _log, _decision or _ledger: like 0045's, it is deleted past 90
-- days, which db-check's append-only discovery would refuse. Its guard is named in db-check.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

create table erp.branch_waste_photo (
  decision_id   uuid        not null,
  facility_id   uuid        not null,
  kind          text        not null
    constraint branch_waste_photo_of_a_write_off check (kind in ('waste', 'damage')),
  seq           integer     not null
    constraint branch_waste_photo_at_most_three check (seq between 1 and 3),
  content_type  text        not null
    constraint branch_waste_photo_is_an_image check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  content       bytea       not null
    constraint branch_waste_photo_is_small check (octet_length(content) between 1 and 1048576),
  sha256        text        not null
    constraint branch_waste_photo_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_at      timestamptz not null default now(),
  constraint branch_waste_photo_pkey primary key (decision_id, seq),
  -- 0026's key: the decision, its kind and the facility it moved stock at.
  constraint branch_waste_photo_of_its_write_off foreign key (decision_id, kind, facility_id)
    references erp.stock_decision (decision_id, kind, facility_id)
);

comment on table erp.branch_waste_photo is
  'ADR-0080 step 2b (W3-B). One to three photos of a waste or a damage at a branch, written with it. Never changed; kept 90 days, then deleted by the owner, never by the runtime.';

-- W3. Never changed; deleted only past 90 days; never truncated. Binds the owner too.
create or replace function erp.branch_waste_photo_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'branch waste photos are never truncated: past 90 days they are deleted, one by one'
      using errcode = 'restrict_violation';
  elsif tg_op = 'UPDATE' then
    raise exception 'a branch waste photo is never changed'
      using errcode = 'restrict_violation', constraint = 'branch_waste_photo_is_fixed';
  else
    if old.added_at > now() - interval '90 days' then
      raise exception 'a branch waste photo is kept 90 days (ADR-0054, P4)'
        using errcode = 'restrict_violation', constraint = 'branch_waste_photo_is_kept_90_days';
    end if;
    return old;
  end if;
end;
$$;

create trigger branch_waste_photo_is_fixed_and_kept
  before update or delete on erp.branch_waste_photo
  for each row execute function erp.branch_waste_photo_guard();
create trigger branch_waste_photos_are_never_truncated
  before truncate on erp.branch_waste_photo
  for each statement execute function erp.branch_waste_photo_guard();

alter table erp.branch_waste_photo enable row level security;
alter table erp.branch_waste_photo force row level security;
create policy erp_read_all on erp.branch_waste_photo for select to erp_read using (true);

-- ---------------------------------------------------------------------------
-- W1. 0070's route, refusing a write-off at a branch without its photo
-- ---------------------------------------------------------------------------

-- 0070's, with the refusal marked PHOTO.
create or replace function erp.record_stock_adjustment(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_kind            text,
  p_occurred_at     timestamptz,
  p_lines           jsonb,
  p_reason          text,
  p_override_reason text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  if p_kind is null or p_kind not in ('adjustment', 'waste', 'damage', 'expiry') then
    raise exception 'this records an adjustment, a waste, a damage or an expiry'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;
  -- PHOTO (W3-B): a waste or a damage at a branch is recorded with its photo, by its own route.
  if p_kind in ('waste', 'damage') and erp.stock_right_at(p_facility_id) = 'inventory.branch_stock' then
    raise exception 'a % at a branch is recorded with a photo', p_kind
      using errcode = 'restrict_violation', constraint = 'branch_waste_needs_a_photo',
            hint = 'Record it through erp.record_branch_waste(), with one to three photos.';
  end if;
  perform erp.post_stock(p_decision_id, p_kind, p_facility_id, p_occurred_at, p_lines, null,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

-- A waste or a damage at a branch, and its photos, in one. The lines, the moment, the reason and
-- the override are 0020's, posted through the seam as they stand; the photos are W2's.
create or replace function erp.record_branch_waste(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_kind            text,
  p_occurred_at     timestamptz,
  p_lines           jsonb,
  p_reason          text,
  p_override_reason text,
  p_photo_types     text[],
  p_photos          bytea[],
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f       erp.facility;
  v_n     integer := coalesce(cardinality(p_photos), 0);
  v_type  text;
  v_bytes bytea;
  v_head  bytea;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  select * into f from erp.facility x where x.facility_id = p_facility_id;
  if f.facility_type is distinct from 'branch' then
    raise exception 'a write-off with a photo is a branch''s: record one here as any other'
      using errcode = 'restrict_violation', constraint = 'branch_waste_is_a_branchs';
  end if;
  if p_kind is null or p_kind not in ('waste', 'damage') then
    raise exception 'this records a waste or a damage'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;

  -- W2. One to three photos, each an image by its stated type and its first bytes, and small.
  if v_n not between 1 and 3 or coalesce(cardinality(p_photo_types), 0) <> v_n then
    raise exception 'a % at a branch is recorded with one to three photos', p_kind
      using errcode = 'check_violation', constraint = 'branch_waste_has_one_to_three_photos';
  end if;
  for i in 1 .. v_n loop
    v_type := p_photo_types[i];
    v_bytes := p_photos[i];
    if v_bytes is null or octet_length(v_bytes) not between 1 and 1048576 then
      raise exception 'photo % is not 1 byte to 1 MiB', i
        using errcode = 'check_violation', constraint = 'branch_waste_photo_is_small';
    end if;
    v_head := substring(v_bytes from 1 for 12);
    if not ((v_type = 'image/jpeg' and substring(v_head from 1 for 3) = '\xffd8ff'::bytea)
         or (v_type = 'image/png'  and substring(v_head from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
         or (v_type = 'image/webp' and substring(v_head from 1 for 4) = '\x52494646'::bytea
                                   and substring(v_head from 9 for 4) = '\x57454250'::bytea)) then
      raise exception 'photo % is not a JPEG, PNG or WebP image, or is not what it says it is', i
        using errcode = 'check_violation', constraint = 'branch_waste_photo_is_an_image';
    end if;
  end loop;

  perform erp.post_stock(p_decision_id, p_kind, f.facility_id, p_occurred_at, p_lines, null,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);

  insert into erp.branch_waste_photo (decision_id, facility_id, kind, seq, content_type, content, sha256)
  select p_decision_id, f.facility_id, p_kind, x.n::integer, p_photo_types[x.n], x.bytes, encode(sha256(x.bytes), 'hex')
    from unnest(p_photos) with ordinality as x(bytes, n);
end;
$$;

comment on function erp.record_branch_waste(uuid, uuid, text, timestamptz, jsonb, text, text, text[], bytea[], uuid, timestamptz) is
  'ADR-0080 step 2b (W3-B). A waste or a damage at a branch, posted through the stock seam with one to three photos. A retry is answered on stock_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

-- The photos of one write-off at a branch, without their bytes, where its stock may be read. A
-- decision not at that facility, or not a waste or a damage, answers as a missing one.
create or replace function erp.branch_waste_photos(p_actor_id uuid, p_facility_id uuid, p_decision_id uuid)
returns table (seq integer, content_type text, byte_size integer, sha256 text, added_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if not exists (select 1 from erp.stock_decision d
                  where d.decision_id = p_decision_id and d.facility_id = p_facility_id and d.kind in ('waste', 'damage')) then
    raise exception 'no waste or damage % here', p_decision_id
      using errcode = 'no_data_found', constraint = 'branch_waste_exists';
  end if;
  return query
  select p.seq, p.content_type, octet_length(p.content), p.sha256, p.added_at
    from erp.branch_waste_photo p
   where p.decision_id = p_decision_id
   order by p.seq;
end;
$$;

-- One photo's bytes, where its write-off's stock may be read. Anything else answers as missing.
create or replace function erp.branch_waste_photo_content(p_actor_id uuid, p_facility_id uuid, p_decision_id uuid, p_seq integer)
returns table (seq integer, content_type text, content bytea, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if not exists (select 1 from erp.branch_waste_photo p
                  where p.decision_id = p_decision_id and p.seq = p_seq and p.facility_id = p_facility_id) then
    raise exception 'no photo % of waste %', p_seq, p_decision_id
      using errcode = 'no_data_found', constraint = 'branch_waste_photo_exists';
  end if;
  return query
  select p.seq, p.content_type, p.content, p.sha256
    from erp.branch_waste_photo p
   where p.decision_id = p_decision_id and p.seq = p_seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_branch_waste(uuid, uuid, text, timestamptz, jsonb, text, text, text[], bytea[], uuid, timestamptz),
  erp.branch_waste_photos(uuid, uuid, uuid),
  erp.branch_waste_photo_content(uuid, uuid, uuid, integer)
to erp_app;

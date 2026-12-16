-- 0045 · Photos on a short or damaged delivery — up to three, kept 90 days, purged by the owner
--
-- Requirements: INV-014 · INV-P07 · SEC-004 · SEC-008 · IAM-006 · PRG-014
-- ADR-0054 (proposed) · ADR-0034 · ADR-0030 (N3) · invariants I-7, I-8
--
-- Wave 2 of the feature-gap plan, gap 37. The warehouse let a branch attach photos when a
-- delivery arrived short or damaged, so the supplier side could see what the branch saw. Here a
-- photo is attached to a branch order's receipt, by the branch side, only when that receipt
-- found something short or damaged (ADR-0054):
--
--   P1  A PHOTO BELONGS TO A RECEIPT THAT FOUND SOMETHING WRONG. It names the receipt decision,
--       which must be the order's standing receipt (not reversed) with a line short or damaged.
--       At most three per receipt, counted under the order's row lock.
--   P2  ONLY THE BRANCH SIDE ADDS ONE, at its branch or for the organisation, with write on
--       branch orders, as it received; both sides read them, as both read the order.
--   P3  A PHOTO IS AN IMAGE, AND SMALL. JPEG, PNG or WebP, checked by its first bytes as well as
--       its stated type, 1 byte to 1 MiB (the console shrinks a phone's picture before sending).
--   P4  KEPT 90 DAYS, THEN PURGED BY THE OWNER, NEVER AUTOMATICALLY (the owner's answer of
--       2026-12-16, as the bell's N3). A photo is never changed; none younger than 90 days is
--       deleted, and none is truncated. Binds the owner too.
--   P5  KEPT IN THE DATABASE, private, read only through the routes below: no storage bucket,
--       no second credential for the edge (ADR-0023), the same backups and the same rights as
--       the order. ADR-0054 asks the owner whether to move them to private storage later.

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

create table erp.delivery_photo (
  photo_id             uuid        not null,
  branch_order_id      uuid        not null,
  receipt_decision_id  uuid        not null,
  receipt_kind         text        not null default 'order_received'
    constraint delivery_photo_of_a_receipt check (receipt_kind = 'order_received'),
  seq                  integer     not null
    constraint delivery_photo_at_most_three check (seq between 1 and 3),
  content_type         text        not null
    constraint delivery_photo_is_an_image check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  content              bytea       not null
    constraint delivery_photo_is_small check (octet_length(content) between 1 and 1048576),
  sha256               text        not null
    constraint delivery_photo_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_by             uuid        not null,
  added_at             timestamptz not null,
  constraint delivery_photo_pkey primary key (photo_id),
  constraint delivery_photo_once_per_place unique (receipt_decision_id, seq),
  constraint delivery_photo_of_its_receipt foreign key (receipt_decision_id, branch_order_id, receipt_kind)
    references erp.branch_order_decision (decision_id, branch_order_id, kind),
  constraint delivery_photo_added_by_a_person foreign key (added_by) references erp.person (person_id)
);

comment on table erp.delivery_photo is
  'ADR-0054. Up to three photos of a branch order receipt that found something short or damaged. Never changed; kept 90 days, then deleted by the owner, never by the runtime.';

create index ix_delivery_photo_order on erp.delivery_photo (branch_order_id);

-- P4. Never changed; deleted only past 90 days; never truncated. Binds the owner too.
create or replace function erp.delivery_photo_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'delivery photos are never truncated: past 90 days they are deleted, one by one'
      using errcode = 'restrict_violation';
  elsif tg_op = 'UPDATE' then
    raise exception 'a delivery photo is never changed'
      using errcode = 'restrict_violation', constraint = 'delivery_photo_is_fixed';
  else
    if old.added_at > now() - interval '90 days' then
      raise exception 'a delivery photo is kept 90 days (ADR-0054, P4)'
        using errcode = 'restrict_violation', constraint = 'delivery_photo_is_kept_90_days';
    end if;
    return old;
  end if;
end;
$$;

create trigger delivery_photo_is_fixed_and_kept
  before update or delete on erp.delivery_photo
  for each row execute function erp.delivery_photo_guard();
create trigger delivery_photos_are_never_truncated
  before truncate on erp.delivery_photo
  for each statement execute function erp.delivery_photo_guard();

-- Row security, as every erp table: read through erp_read's policy, written only by the route.
do $$
begin
  execute 'alter table erp.delivery_photo enable row level security';
  execute 'alter table erp.delivery_photo force row level security';
  execute 'create policy erp_read_all on erp.delivery_photo for select to erp_read using (true)';
end
$$;

-- ---------------------------------------------------------------------------
-- Adding one
-- ---------------------------------------------------------------------------

create or replace function erp.add_delivery_photo(
  p_photo_id            uuid,
  p_facility_id         uuid,
  p_branch_order_id     uuid,
  p_receipt_decision_id uuid,
  p_content_type        text,
  p_content             bytea,
  p_actor_id            uuid,
  p_added_at            timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o       erp.branch_order;
  v_at    uuid := erp.branch_order_acting_at(p_facility_id);
  v_seq   integer;
  v_head  bytea;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  if p_photo_id is null or p_branch_order_id is null or p_receipt_decision_id is null then
    raise exception 'a photo names itself, its order and the receipt it shows'
      using errcode = 'invalid_parameter_value', constraint = 'delivery_photo_is_named';
  end if;
  -- A retry of a call that already succeeded, answered as one, overlapping or not.
  perform pg_advisory_xact_lock(hashtextextended('erp.delivery_photo:' || p_photo_id::text, 0));
  if exists (select 1 from erp.delivery_photo x where x.photo_id = p_photo_id) then
    raise exception 'photo % is already recorded', p_photo_id
      using errcode = 'unique_violation', constraint = 'delivery_photo_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.delivery_photos() to confirm.';
  end if;
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  -- P2. The branch side, with write, as it received; no position, which the receipt already took.
  if v_at is null then
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'write', null);
  elsif v_at is distinct from o.branch_id then
    raise exception 'a delivery photo is added at the branch that received it'
      using errcode = 'restrict_violation', constraint = 'branch_order_acted_at_its_branch';
  else
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'write', v_at);
  end if;

  -- P1. The order's standing receipt, which found something short or damaged.
  if not exists (
    select 1 from erp.branch_order_decision d
     where d.decision_id = p_receipt_decision_id and d.branch_order_id = o.branch_order_id and d.kind = 'order_received'
       and not exists (select 1 from erp.branch_order_decision r where r.reverses_decision_id = d.decision_id)
  ) then
    raise exception 'no standing receipt % of branch order %', p_receipt_decision_id, o.number
      using errcode = 'no_data_found', constraint = 'delivery_photo_receipt_stands';
  end if;
  if not exists (
    select 1 from erp.branch_order_receipt_line l
     where l.decision_id = p_receipt_decision_id and (l.short_quantity > 0 or l.damaged_quantity > 0)
  ) then
    raise exception 'branch order % arrived whole: a photo shows what was short or damaged', o.number
      using errcode = 'restrict_violation', constraint = 'delivery_photo_of_a_problem';
  end if;

  -- P3. An image, by its stated type and its first bytes.
  if p_content is null or octet_length(p_content) not between 1 and 1048576 then
    raise exception 'a photo is 1 byte to 1 MiB'
      using errcode = 'check_violation', constraint = 'delivery_photo_is_small';
  end if;
  v_head := substring(p_content from 1 for 12);
  if not ((p_content_type = 'image/jpeg' and substring(v_head from 1 for 3) = '\xffd8ff'::bytea)
       or (p_content_type = 'image/png'  and substring(v_head from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
       or (p_content_type = 'image/webp' and substring(v_head from 1 for 4) = '\x52494646'::bytea
                                         and substring(v_head from 9 for 4) = '\x57454250'::bytea)) then
    raise exception 'a photo is a JPEG, PNG or WebP image, and is what it says it is'
      using errcode = 'check_violation', constraint = 'delivery_photo_is_an_image';
  end if;

  -- At most three, numbered one after the other under the order's lock.
  select coalesce(max(x.seq), 0) + 1 into v_seq from erp.delivery_photo x where x.receipt_decision_id = p_receipt_decision_id;
  if v_seq > 3 then
    raise exception 'a receipt has at most three photos'
      using errcode = 'check_violation', constraint = 'delivery_photo_at_most_three';
  end if;

  insert into erp.delivery_photo (photo_id, branch_order_id, receipt_decision_id, seq, content_type, content, sha256,
                                  added_by, added_at)
  values (p_photo_id, o.branch_order_id, p_receipt_decision_id, v_seq, p_content_type, p_content,
          encode(sha256(p_content), 'hex'), p_actor_id, coalesce(p_added_at, now()));
end;
$$;

comment on function erp.add_delivery_photo(uuid, uuid, uuid, uuid, text, bytea, uuid, timestamptz) is
  'ADR-0054. The branch side adds a photo to the standing receipt of an order that arrived short or damaged; at most three. A retry is answered on delivery_photo_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

-- The photos of an order, without their bytes, where the order may be read.
create or replace function erp.delivery_photos(p_actor_id uuid, p_facility_id uuid, p_branch_order_id uuid)
returns table (
  photo_id uuid, receipt_decision_id uuid, seq integer, content_type text, byte_size integer, sha256 text,
  added_by uuid, added_at timestamptz, receipt_reversed boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_branch_order_read_scope(v_at);
  if not exists (select 1 from erp.branch_order o
                  where o.branch_order_id = p_branch_order_id and (v_at is null or v_at in (o.branch_id, o.supplier_id))) then
    raise exception 'no branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'branch_order_exists';
  end if;
  return query
  select p.photo_id, p.receipt_decision_id, p.seq, p.content_type, octet_length(p.content), p.sha256,
         p.added_by, p.added_at,
         exists (select 1 from erp.branch_order_decision r where r.reverses_decision_id = p.receipt_decision_id)
    from erp.delivery_photo p
   where p.branch_order_id = p_branch_order_id
   order by p.added_at, p.receipt_decision_id, p.seq;
end;
$$;

-- One photo's bytes, where its order may be read. A photo of an order not readable here answers
-- exactly as a missing one.
create or replace function erp.delivery_photo_content(p_actor_id uuid, p_facility_id uuid, p_photo_id uuid)
returns table (photo_id uuid, branch_order_id uuid, content_type text, content bytea, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_branch_order_read_scope(v_at);
  if not exists (select 1 from erp.delivery_photo p join erp.branch_order o on o.branch_order_id = p.branch_order_id
                  where p.photo_id = p_photo_id and (v_at is null or v_at in (o.branch_id, o.supplier_id))) then
    raise exception 'no delivery photo %', p_photo_id
      using errcode = 'no_data_found', constraint = 'delivery_photo_exists';
  end if;
  return query
  select p.photo_id, p.branch_order_id, p.content_type, p.content, p.sha256
    from erp.delivery_photo p
   where p.photo_id = p_photo_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.add_delivery_photo(uuid, uuid, uuid, uuid, text, bytea, uuid, timestamptz),
  erp.delivery_photos(uuid, uuid, uuid),
  erp.delivery_photo_content(uuid, uuid, uuid)
to erp_app;

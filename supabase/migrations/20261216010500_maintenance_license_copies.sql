-- 0105 · Maintenance, gap 29 — a license's scanned copy (owner answer Q4, 2026-12-17)
--
-- ADR-0112's addendum of 2026-12-17. The owner chose: a license MAY keep a scanned copy of its
-- paper, a photo or a PDF, up to three; none is required. So:
--
--   C1. A copy belongs to the license as it stood when the copy was added: the decision in force,
--       stated by the caller as the stamp it read. A renewal is new paper, so the license as
--       renewed takes up to three copies of its own, and the old ones stay with the old version.
--   C2. A copy is added by whoever may set the license (approve on maintenance.jobs at its
--       facility), one at a time, never to a retired license, at most three per version.
--   C3. A copy is the file its bytes say: JPEG, PNG or WebP by their signatures, or a PDF
--       (`%PDF-`), 1 byte to 2 MiB. A photo is shrunk by the console before sending; a PDF is sent
--       as scanned, so it is given twice a delivery photo's room.
--   C4. A copy is a record of a legal paper, so unlike a delivery photo it is kept for good:
--       never changed, never deleted, never truncated, binding the owner too.
--   C5. A copy is read by whoever reads jobs at the license's facility, and nobody else.

-- ---------------------------------------------------------------------------
-- The copies
-- ---------------------------------------------------------------------------

create table erp.maintenance_license_copy (
  copy_id                uuid        primary key,
  maintenance_license_id uuid        not null references erp.maintenance_license (maintenance_license_id),
  license_decision_id    uuid        not null,
  seq                    integer     not null
    constraint maintenance_license_copy_at_most_three check (seq between 1 and 3),
  content_type           text        not null
    constraint maintenance_license_copy_is_a_scan check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content                bytea       not null
    constraint maintenance_license_copy_is_small check (octet_length(content) between 1 and 2097152),
  sha256                 text        not null
    constraint maintenance_license_copy_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_by               uuid        not null references erp.person (person_id),
  added_at               timestamptz not null,
  -- C1: the version it was added to is a decision about this license.
  constraint maintenance_license_copy_of_its_version foreign key (license_decision_id, maintenance_license_id)
    references erp.maintenance_license_decision (decision_id, maintenance_license_id),
  constraint maintenance_license_copy_seq_is_unique unique (license_decision_id, seq)
);

comment on table erp.maintenance_license_copy is
  'ADR-0112 scanned copy addendum (Q4). Up to three scans of a license''s paper per version, photo or PDF; kept for good.';

-- C4. Never changed, never deleted, never truncated.
create or replace function erp.maintenance_license_copy_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'license copies are never truncated'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_copy_is_kept';
  elsif tg_op = 'DELETE' then
    raise exception 'a license copy is kept for good'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_copy_is_kept';
  end if;
  raise exception 'a license copy is never changed'
    using errcode = 'restrict_violation', constraint = 'maintenance_license_copy_is_fixed';
end;
$$;

create trigger maintenance_license_copy_is_fixed_and_kept
  before update or delete on erp.maintenance_license_copy
  for each row execute function erp.maintenance_license_copy_guard();
create trigger maintenance_license_copies_are_never_truncated
  before truncate on erp.maintenance_license_copy
  for each statement execute function erp.maintenance_license_copy_guard();

-- ---------------------------------------------------------------------------
-- Adding one
-- ---------------------------------------------------------------------------

create or replace function erp.add_maintenance_license_copy(
  p_copy_id                uuid,
  p_maintenance_license_id uuid,
  p_expected_decision_id   uuid,
  p_content_type           text,
  p_content                bytea,
  p_actor_id               uuid,
  p_added_at               timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l      erp.maintenance_license;
  v_n    integer;
  v_head bytea;
begin
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no license %', p_maintenance_license_id
      using errcode = 'no_data_found', constraint = 'maintenance_license_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', l.facility_id);

  -- The license's row lock orders two copies of one license, and a copy against a change.
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id for update;
  if exists (select 1 from erp.maintenance_license_copy c where c.copy_id = p_copy_id) then
    raise exception 'copy % is already recorded', p_copy_id
      using errcode = 'unique_violation', constraint = 'maintenance_license_copy_pkey',
            hint = 'A retry of a recorded request.';
  end if;
  if l.status = 'retired' then
    raise exception 'a retired license takes no copy'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_retired_is_final';
  end if;
  if l.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this license has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'maintenance_license_stale';
  end if;

  -- C3. What the bytes say.
  if p_content is null or octet_length(p_content) not between 1 and 2097152 then
    raise exception 'a copy is 1 byte to 2 MiB'
      using errcode = 'check_violation', constraint = 'maintenance_license_copy_is_small';
  end if;
  v_head := substring(p_content from 1 for 12);
  if not ((p_content_type = 'image/jpeg' and substring(v_head from 1 for 3) = '\xffd8ff'::bytea)
       or (p_content_type = 'image/png'  and substring(v_head from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
       or (p_content_type = 'image/webp' and substring(v_head from 1 for 4) = '\x52494646'::bytea
                                         and substring(v_head from 9 for 4) = '\x57454250'::bytea)
       or (p_content_type = 'application/pdf' and substring(v_head from 1 for 5) = '\x255044462d'::bytea)) then
    raise exception 'a copy is a JPEG, PNG or WebP photo or a PDF, and is what it says it is'
      using errcode = 'check_violation', constraint = 'maintenance_license_copy_is_a_scan';
  end if;

  -- C1, C2. At most three to the version in force.
  select count(*)::integer into v_n from erp.maintenance_license_copy c where c.license_decision_id = l.as_of_decision_id;
  if v_n >= 3 then
    raise exception 'this license already has three copies'
      using errcode = 'check_violation', constraint = 'maintenance_license_copy_at_most_three';
  end if;

  insert into erp.maintenance_license_copy (
    copy_id, maintenance_license_id, license_decision_id, seq, content_type, content, sha256, added_by, added_at
  ) values (
    p_copy_id, l.maintenance_license_id, l.as_of_decision_id, v_n + 1, p_content_type, p_content,
    encode(sha256(p_content), 'hex'), p_actor_id, p_added_at
  );
end;
$$;

comment on function erp.add_maintenance_license_copy(uuid, uuid, uuid, text, bytea, uuid, timestamptz) is
  'ADR-0112 scanned copy addendum (Q4). One scan of a license''s paper, against the stamp read. A retry is answered on maintenance_license_copy_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

-- A license's copies, every version's, without their bytes, newest version first; `current` says
-- which belong to the license as it stands.
create or replace function erp.maintenance_license_copies(p_actor_id uuid, p_maintenance_license_id uuid)
returns table (
  copy_id uuid, license_decision_id uuid, seq integer, content_type text, byte_size integer, sha256 text,
  added_by uuid, added_at timestamptz, current boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  l erp.maintenance_license;
begin
  select x.* into l from erp.maintenance_license x where x.maintenance_license_id = p_maintenance_license_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no license %', p_maintenance_license_id
      using errcode = 'no_data_found', constraint = 'maintenance_license_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', l.facility_id);
  return query
  select c.copy_id, c.license_decision_id, c.seq, c.content_type, octet_length(c.content), c.sha256,
         c.added_by, c.added_at, c.license_decision_id = l.as_of_decision_id
    from erp.maintenance_license_copy c
    join erp.maintenance_license_decision d on d.decision_id = c.license_decision_id
   where c.maintenance_license_id = l.maintenance_license_id
   order by d.seq desc, c.seq;
end;
$$;

-- One copy's bytes, for whoever reads jobs at its license's facility.
create or replace function erp.maintenance_license_copy_content(p_actor_id uuid, p_copy_id uuid)
returns table (copy_id uuid, maintenance_license_id uuid, content_type text, content bytea, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_facility uuid;
begin
  select l.facility_id into v_facility
    from erp.maintenance_license_copy c
    join erp.maintenance_license l on l.maintenance_license_id = c.maintenance_license_id
   where c.copy_id = p_copy_id;
  if v_facility is null then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no copy %', p_copy_id
      using errcode = 'no_data_found', constraint = 'maintenance_license_copy_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', v_facility);
  return query
  select c.copy_id, c.maintenance_license_id, c.content_type, c.content, c.sha256
    from erp.maintenance_license_copy c where c.copy_id = p_copy_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.add_maintenance_license_copy(uuid, uuid, uuid, text, bytea, uuid, timestamptz),
  erp.maintenance_license_copies(uuid, uuid),
  erp.maintenance_license_copy_content(uuid, uuid)
to erp_app;

alter table erp.maintenance_license_copy enable row level security;
alter table erp.maintenance_license_copy force row level security;
create policy erp_read_all on erp.maintenance_license_copy for select to erp_read using (true);

-- 0107 · Maintenance, gap 65 — an outside contractor's bill, recorded on the job (ADR-0115)
--
-- The owner chose (2026-12-17, Q2 and Q7): outside contractors do not sign in; the maintenance
-- supervisor records their work, and their bill, on the job: the contractor (a supplier), the
-- bill's number, its amount and a copy. The accountant then raises a payment request from it and
-- the CFO approves it as today. This migration keeps the bill. Raising a payment request from it is
-- the payables module's (0050-0053): erp.payment_request names a supplier invoice, and a supplier
-- invoice an order, so that side is agreed with it and built apart.
--
--   B1. A bill is the job's, written once: contractor, number, day billed, amount in whole halalas
--       with VAT, what was done, and at most one copy, a photo or a PDF its bytes bear out.
--   B2. Recorded by the supervisor (approve on maintenance.jobs at the job's facility), on a job
--       not cancelled: a bill often arrives after the job is closed.
--   B3. One contractor's number is one standing bill: the same number again, read as 0050 reads
--       an invoice number, is refused while the first is not voided.
--   B4. A bill entered wrongly is voided, with why, never changed or deleted.
--   B5. A job's bills are read by whoever reads the job; the supervisor picks the contractor from
--       the active suppliers, read through maintenance's own right.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The bill and its voiding
-- ---------------------------------------------------------------------------

create table erp.maintenance_contractor_bill (
  bill_id            uuid        primary key,
  maintenance_job_id uuid        not null constraint maintenance_bill_job_exists
                                   references erp.maintenance_job (maintenance_job_id),
  facility_id        uuid        not null,
  supplier_id        uuid        not null constraint maintenance_bill_contractor_exists
                                   references erp.supplier (supplier_id),
  bill_number        text        not null
    constraint maintenance_bill_number_is_stated check (length(btrim(bill_number)) between 1 and 64
                                                         and bill_number = btrim(bill_number)),
  number_key         text        not null,
  billed_on          date        not null,
  amount_minor       bigint      not null
    constraint maintenance_bill_amount_is_positive check (amount_minor > 0 and amount_minor < 1000000000000),
  currency           text        not null default 'SAR' constraint maintenance_bill_currency check (currency = 'SAR'),
  work_done          text        not null
    constraint maintenance_bill_work_is_stated check (length(btrim(work_done)) between 1 and 2000),
  copy_type          text
    constraint maintenance_bill_copy_is_a_scan check (copy_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  copy_content       bytea
    constraint maintenance_bill_copy_is_small check (octet_length(copy_content) between 1 and 2097152),
  copy_sha256        text,
  recorded_by        uuid        not null constraint maintenance_bill_recorded_by_a_person
                                   references erp.person (person_id),
  recorded_at        timestamptz not null,
  constraint maintenance_bill_number_key check (number_key = erp.supplier_invoice_number_key(bill_number)
                                                and length(number_key) > 0),
  constraint maintenance_bill_copy_whole check (
    (copy_type is null and copy_content is null and copy_sha256 is null)
    or (copy_type is not null and copy_content is not null
        and copy_sha256 = encode(sha256(copy_content), 'hex')))
);

comment on table erp.maintenance_contractor_bill is
  'ADR-0115 (Q2, Q7). An outside contractor''s bill, recorded on the maintenance job by the supervisor. Written once; voided by erp.maintenance_contractor_bill_void.';

create index ix_maintenance_bill_job on erp.maintenance_contractor_bill (maintenance_job_id);
create index ix_maintenance_bill_number on erp.maintenance_contractor_bill (supplier_id, number_key);

create table erp.maintenance_contractor_bill_void (
  bill_id    uuid        primary key constraint maintenance_bill_void_is_a_bills
                           references erp.maintenance_contractor_bill (bill_id),
  reason     text        not null constraint maintenance_bill_void_reason_is_stated
                           check (length(btrim(reason)) between 1 and 500),
  voided_by  uuid        not null constraint maintenance_bill_voided_by_a_person references erp.person (person_id),
  voided_at  timestamptz not null
);

comment on table erp.maintenance_contractor_bill_void is
  'ADR-0115 §4. A contractor bill entered wrongly, voided with why. Written once.';

create or replace function erp.maintenance_contractor_bill_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a contractor bill and its voiding are written once'
    using errcode = 'restrict_violation', constraint = 'maintenance_bill_is_fixed';
end;
$$;

create trigger maintenance_bill_is_fixed
  before update or delete on erp.maintenance_contractor_bill
  for each row execute function erp.maintenance_contractor_bill_guard();
create trigger maintenance_bills_are_never_truncated
  before truncate on erp.maintenance_contractor_bill
  for each statement execute function erp.maintenance_contractor_bill_guard();
create trigger maintenance_bill_void_is_fixed
  before update or delete on erp.maintenance_contractor_bill_void
  for each row execute function erp.maintenance_contractor_bill_guard();
create trigger maintenance_bill_voids_are_never_truncated
  before truncate on erp.maintenance_contractor_bill_void
  for each statement execute function erp.maintenance_contractor_bill_guard();

-- ---------------------------------------------------------------------------
-- Recording a bill
-- ---------------------------------------------------------------------------

create or replace function erp.record_maintenance_bill(
  p_bill_id            uuid,
  p_maintenance_job_id uuid,
  p_supplier_id        uuid,
  p_bill_number        text,
  p_billed_on          date,
  p_amount_minor       bigint,
  p_work_done          text,
  p_copy_type          text,
  p_copy_content       bytea,
  p_actor_id           uuid,
  p_recorded_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j        erp.maintenance_job;
  v_number text := btrim(p_bill_number);
  v_key    text;
  v_head   bytea;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  -- B2. The supervisor, at the job's facility.
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', j.facility_id);

  -- A retry is answered as one, under the bill's own lock.
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_contractor_bill:' || p_bill_id::text, 0));
  if exists (select 1 from erp.maintenance_contractor_bill b where b.bill_id = p_bill_id) then
    raise exception 'bill % is already recorded', p_bill_id
      using errcode = 'unique_violation', constraint = 'maintenance_contractor_bill_pkey',
            hint = 'A retry of a recorded request.';
  end if;

  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id for share;
  if j.state = 'cancelled' then
    raise exception 'this job is cancelled: it takes no bill'
      using errcode = 'restrict_violation', constraint = 'maintenance_bill_job_not_cancelled';
  end if;

  if not exists (select 1 from erp.supplier s where s.supplier_id = p_supplier_id and s.status = 'active') then
    raise exception 'a contractor is an active supplier'
      using errcode = 'restrict_violation', constraint = 'maintenance_bill_contractor_is_active';
  end if;
  if v_number is null or length(v_number) not between 1 and 64 then
    raise exception 'a bill states its number, up to 64 characters'
      using errcode = 'check_violation', constraint = 'maintenance_bill_number_is_stated';
  end if;
  v_key := erp.supplier_invoice_number_key(v_number);
  if length(v_key) = 0 then
    raise exception 'a bill number has a letter or a digit'
      using errcode = 'check_violation', constraint = 'maintenance_bill_number_is_stated';
  end if;
  if p_billed_on is null or p_billed_on > erp.maintenance_today() then
    raise exception 'a bill is dated, and not after today'
      using errcode = 'check_violation', constraint = 'maintenance_bill_billed_on_is_stated';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor >= 1000000000000 then
    raise exception 'a bill is for more than nothing, in whole halalas'
      using errcode = 'check_violation', constraint = 'maintenance_bill_amount_is_positive';
  end if;
  if p_work_done is null or length(btrim(p_work_done)) not between 1 and 2000 then
    raise exception 'a bill says what was done, up to 2000 characters'
      using errcode = 'check_violation', constraint = 'maintenance_bill_work_is_stated';
  end if;

  -- B1. The copy, where there is one, is what its bytes say.
  if (p_copy_type is null) <> (p_copy_content is null) then
    raise exception 'a copy states its type and its bytes, or neither'
      using errcode = 'check_violation', constraint = 'maintenance_bill_copy_is_a_scan';
  end if;
  if p_copy_content is not null then
    if octet_length(p_copy_content) not between 1 and 2097152 then
      raise exception 'a copy is 1 byte to 2 MiB'
        using errcode = 'check_violation', constraint = 'maintenance_bill_copy_is_small';
    end if;
    v_head := substring(p_copy_content from 1 for 12);
    if not ((p_copy_type = 'image/jpeg' and substring(v_head from 1 for 3) = '\xffd8ff'::bytea)
         or (p_copy_type = 'image/png'  and substring(v_head from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
         or (p_copy_type = 'image/webp' and substring(v_head from 1 for 4) = '\x52494646'::bytea
                                        and substring(v_head from 9 for 4) = '\x57454250'::bytea)
         or (p_copy_type = 'application/pdf' and substring(v_head from 1 for 5) = '\x255044462d'::bytea)) then
      raise exception 'a copy is a JPEG, PNG or WebP photo or a PDF, and is what it says it is'
        using errcode = 'check_violation', constraint = 'maintenance_bill_copy_is_a_scan';
    end if;
  end if;

  -- B3. One standing bill to a contractor's number, under that number's lock.
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_bill_number:' || p_supplier_id::text || ':' || v_key, 0));
  if exists (select 1 from erp.maintenance_contractor_bill b
              where b.supplier_id = p_supplier_id and b.number_key = v_key
                and not exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id)) then
    raise exception 'this contractor''s bill % is already recorded', v_number
      using errcode = 'unique_violation', constraint = 'maintenance_bill_number_once';
  end if;

  insert into erp.maintenance_contractor_bill (
    bill_id, maintenance_job_id, facility_id, supplier_id, bill_number, number_key, billed_on, amount_minor,
    work_done, copy_type, copy_content, copy_sha256, recorded_by, recorded_at
  ) values (
    p_bill_id, j.maintenance_job_id, j.facility_id, p_supplier_id, v_number, v_key, p_billed_on, p_amount_minor,
    btrim(p_work_done), p_copy_type, p_copy_content,
    case when p_copy_content is null then null else encode(sha256(p_copy_content), 'hex') end,
    p_actor_id, p_recorded_at
  );
end;
$$;

comment on function erp.record_maintenance_bill(uuid, uuid, uuid, text, date, bigint, text, text, bytea, uuid, timestamptz) is
  'ADR-0115 (Q7). A contractor''s bill recorded on a job by the supervisor. A retry is answered on maintenance_contractor_bill_pkey.';

-- B4. Voided with why, by the supervisor at the job's facility; once.
create or replace function erp.void_maintenance_bill(
  p_bill_id   uuid,
  p_reason    text,
  p_actor_id  uuid,
  p_voided_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  b erp.maintenance_contractor_bill;
begin
  select x.* into b from erp.maintenance_contractor_bill x where x.bill_id = p_bill_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
    raise exception 'no contractor bill %', p_bill_id
      using errcode = 'no_data_found', constraint = 'maintenance_bill_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', b.facility_id);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'a bill is voided saying why'
      using errcode = 'check_violation', constraint = 'maintenance_bill_void_reason_is_stated';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_contractor_bill:' || p_bill_id::text, 0));
  if exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = p_bill_id) then
    raise exception 'bill % is already voided', p_bill_id
      using errcode = 'unique_violation', constraint = 'maintenance_contractor_bill_void_pkey',
            hint = 'A retry of a recorded request.';
  end if;
  insert into erp.maintenance_contractor_bill_void (bill_id, reason, voided_by, voided_at)
  values (p_bill_id, btrim(p_reason), p_actor_id, p_voided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

-- A job's bills, newest first, without the copy's bytes.
create or replace function erp.maintenance_job_bills(p_actor_id uuid, p_maintenance_job_id uuid)
returns table (
  bill_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text, bill_number text,
  billed_on date, amount_minor bigint, currency text, work_done text, copy_type text, copy_bytes integer,
  recorded_by uuid, recorded_at timestamptz, voided boolean, void_reason text, voided_by uuid, voided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  j      erp.maintenance_job;
  v_seen boolean;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  v_seen := found;
  -- B5. As erp.get_maintenance_job() (0101) asks, line for line: a reader of jobs there, asked again
  -- through erp.assert_permitted() so a hidden capability shows nothing, or the job's technician.
  if v_seen and not erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id) then
    perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
    v_seen := coalesce(j.technician_id = p_actor_id, false);
  elsif v_seen then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  end if;
  if not v_seen then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  return query
  select b.bill_id, b.supplier_id, s.code::text, s.name_en, s.name_ar, b.bill_number, b.billed_on, b.amount_minor,
         b.currency, b.work_done, b.copy_type, octet_length(b.copy_content), b.recorded_by, b.recorded_at,
         v.bill_id is not null, v.reason, v.voided_by, v.voided_at
    from erp.maintenance_contractor_bill b
    join erp.supplier s on s.supplier_id = b.supplier_id
    left join erp.maintenance_contractor_bill_void v on v.bill_id = b.bill_id
   where b.maintenance_job_id = j.maintenance_job_id
   order by b.recorded_at desc, b.bill_id desc;
end;
$$;

-- One bill's copy, for whoever reads its job.
create or replace function erp.maintenance_bill_copy(p_actor_id uuid, p_bill_id uuid)
returns table (bill_id uuid, maintenance_job_id uuid, copy_type text, copy_content bytea, copy_sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  b      erp.maintenance_contractor_bill;
  j      erp.maintenance_job;
  v_seen boolean;
begin
  select x.* into b from erp.maintenance_contractor_bill x where x.bill_id = p_bill_id;
  if not found or b.copy_content is null then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no copy of bill %', p_bill_id
      using errcode = 'no_data_found', constraint = 'maintenance_bill_exists';
  end if;
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = b.maintenance_job_id;
  v_seen := found;
  -- B5. As erp.get_maintenance_job() (0101) asks, line for line: a reader of jobs there, asked again
  -- through erp.assert_permitted() so a hidden capability shows nothing, or the job's technician.
  if v_seen and not erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id) then
    perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
    v_seen := coalesce(j.technician_id = p_actor_id, false);
  elsif v_seen then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  end if;
  if not v_seen then
    raise exception 'no maintenance job %', b.maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  return query select b.bill_id, b.maintenance_job_id, b.copy_type, b.copy_content, b.copy_sha256;
end;
$$;

-- B5. The contractors a supervisor may name: active suppliers, by code.
create or replace function erp.maintenance_contractors(p_actor_id uuid)
returns table (supplier_id uuid, code text, name_en text, name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'approve', null);
  return query
  select s.supplier_id, s.code::text, s.name_en, s.name_ar from erp.supplier s where s.status = 'active' order by s.code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_maintenance_bill(uuid, uuid, uuid, text, date, bigint, text, text, bytea, uuid, timestamptz),
  erp.void_maintenance_bill(uuid, text, uuid, timestamptz),
  erp.maintenance_job_bills(uuid, uuid),
  erp.maintenance_bill_copy(uuid, uuid),
  erp.maintenance_contractors(uuid)
to erp_app;

alter table erp.maintenance_contractor_bill enable row level security;
alter table erp.maintenance_contractor_bill force row level security;
create policy erp_read_all on erp.maintenance_contractor_bill for select to erp_read using (true);
alter table erp.maintenance_contractor_bill_void enable row level security;
alter table erp.maintenance_contractor_bill_void force row level security;
create policy erp_read_all on erp.maintenance_contractor_bill_void for select to erp_read using (true);

-- 0108 · Maintenance, gap 65 part 2 — a supplier invoice that stands on a contractor's bill (ADR-0116)
--
-- Requirements: FIN-009 · PRC-004 · PRC-007 · IAM-006 · CAP-P02 · CAP-P04
-- ADR-0060 · ADR-0061 · ADR-0115 · ADR-0116 (proposed) · invariants I-7, I-8
--
-- The owner chose (2026-12-17, Q7): an outside contractor's bill is recorded on the maintenance
-- job by the supervisor (0107); the accountant raises a payment request from it; the CFO
-- approves it as today. A payment request names a supplier invoice (0051), and until now an
-- invoice named a purchase order (0050). The payables module chose (2026-12-17) that a supplier
-- invoice may stand on a maintenance bill INSTEAD of an order, and asked that it be built here:
--
--   S1. An invoice stands on exactly one of an order or a bill, on the record and on the
--       projection alike. Every invoice recorded before this one stands on an order.
--   S2. An invoice on a bill has no lines. Its supplier is the bill's contractor, its number the
--       bill's number, its date the day billed, its facility the job's. The accountant states the
--       VAT rate, the VAT and the total as printed; the subtotal is the total less the VAT.
--   S3. Its check (PRC-007, ADR-0060's F5): the VAT printed against the subtotal at the rate
--       stated, and the total printed against the bill's amount. Matched where neither differs;
--       pending otherwise, for someone holding approve who did not record it, as 0050 decides.
--   S4. One standing invoice to a bill, under the bill's own lock, which voiding the bill takes
--       too: a bill an invoice stands on is not voided, and a voided bill is not invoiced. The
--       number stays one standing invoice per supplier (0050), so an order's invoice of the same
--       contractor and number is refused as it always was.
--   S5. Finance stays organisation-wide (F4): the accountant reads the bills waiting for an
--       invoice, and a bill's copy, through finance's own right, without maintenance's.
--
-- Nothing here touches 0050's files: its tables are widened by ALTER, and its guard and two
-- reads are replaced whole, keeping every column they had.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- S1. The record and the projection stand on an order or a bill
-- ---------------------------------------------------------------------------

alter table erp.maintenance_contractor_bill
  add constraint maintenance_bill_of_contractor_here unique (bill_id, supplier_id, facility_id);

alter table erp.supplier_invoice_decision
  add column maintenance_contractor_bill_id uuid
    constraint supplier_invoice_decision_bill_exists
    references erp.maintenance_contractor_bill (bill_id) on delete no action,
  add column bill_differs boolean;

alter table erp.supplier_invoice_decision drop constraint supplier_invoice_decision_shape;
alter table erp.supplier_invoice_decision add constraint supplier_invoice_decision_shape check (
  case kind
    when 'invoice_recorded' then
      state in ('matched', 'pending')
      and num_nonnulls(purchase_order_id, maintenance_contractor_bill_id) = 1
      and (maintenance_contractor_bill_id is null) = (bill_differs is null)
      and supplier_id is not null and number is not null and number_key is not null
      and invoice_date is not null and due_date is not null and due_date >= invoice_date
      and currency is not null and vat_rate_bp is not null and subtotal_minor is not null and vat_minor is not null
      and total_minor is not null and expected_vat_minor is not null and vat_differs is not null and total_differs is not null
      and vat_differs = (vat_minor <> expected_vat_minor)
      and total_differs = (total_minor <> subtotal_minor + vat_minor)
    else
      supplier_id is null and purchase_order_id is null and maintenance_contractor_bill_id is null
      and bill_differs is null and number is null and number_key is null
      and invoice_date is null and due_date is null and currency is null and vat_rate_bp is null
      and subtotal_minor is null and vat_minor is null and total_minor is null and expected_vat_minor is null
      and vat_differs is null and total_differs is null
      and state = case kind when 'invoice_approved' then 'approved' when 'invoice_rejected' then 'rejected'
                            else 'voided' end
  end);

alter table erp.supplier_invoice
  alter column purchase_order_id drop not null,
  add column maintenance_contractor_bill_id uuid,
  add column bill_differs boolean,
  add constraint supplier_invoice_on_a_bill_here foreign key (maintenance_contractor_bill_id, supplier_id, facility_id)
    references erp.maintenance_contractor_bill (bill_id, supplier_id, facility_id),
  add constraint supplier_invoice_stands_on_one check (
    num_nonnulls(purchase_order_id, maintenance_contractor_bill_id) = 1
    and (maintenance_contractor_bill_id is null) = (bill_differs is null));

-- S4. One standing invoice to a bill; a race past the route's check is refused under this name.
create unique index supplier_invoice_bill_once on erp.supplier_invoice (maintenance_contractor_bill_id)
  where maintenance_contractor_bill_id is not null and state not in ('rejected', 'voided');

comment on column erp.supplier_invoice.maintenance_contractor_bill_id is
  'ADR-0116 S1. The contractor''s bill this invoice stands on, instead of a purchase order.';
comment on column erp.supplier_invoice.bill_differs is
  'ADR-0116 S3. The total printed is not the bill''s amount. NULL for an invoice on an order.';

-- 0050's guard, whole, with the two columns added to what never changes.
create or replace function erp.supplier_invoice_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an invoice is rejected or voided, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a supplier invoice is never deleted: it is rejected or voided, by a decision'
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_never_deleted';
  end if;
  if (new.supplier_invoice_id, new.supplier_id, new.purchase_order_id, new.maintenance_contractor_bill_id,
      new.facility_id, new.number, new.number_key, new.invoice_date, new.due_date, new.currency, new.vat_rate_bp,
      new.subtotal_minor, new.vat_minor, new.total_minor, new.expected_vat_minor, new.vat_differs, new.total_differs,
      new.bill_differs, new.recorded_by, new.recorded_at, new.recorded_decision_id, new.recorded_kind)
     is distinct from
     (old.supplier_invoice_id, old.supplier_id, old.purchase_order_id, old.maintenance_contractor_bill_id,
      old.facility_id, old.number, old.number_key, old.invoice_date, old.due_date, old.currency, old.vat_rate_bp,
      old.subtotal_minor, old.vat_minor, old.total_minor, old.expected_vat_minor, old.vat_differs, old.total_differs,
      old.bill_differs, old.recorded_by, old.recorded_at, old.recorded_decision_id, old.recorded_kind) then
    raise exception 'supplier invoice % is fixed as recorded: void it and record it again', old.number
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_fixed';
  end if;
  if new.state <> old.state and not (
       (old.state = 'pending' and new.state in ('approved', 'rejected', 'voided'))
    or (old.state in ('matched', 'approved') and new.state = 'voided')) then
    raise exception 'supplier invoice % does not go from % to %', old.number, old.state, new.state
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_state_moves_forward';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- S2-S4. Recording an invoice on a bill
-- ---------------------------------------------------------------------------

create or replace function erp.record_supplier_invoice_for_bill(
  p_decision_id         uuid,
  p_supplier_invoice_id uuid,
  p_bill_id             uuid,
  p_due_date            date,
  p_vat_rate_bp         integer,
  p_vat_minor           bigint,
  p_total_minor         bigint,
  p_reason              text,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  b          erp.maintenance_contractor_bill;
  s          erp.supplier;
  v_due      date;
  v_subtotal bigint;
  v_expected bigint;
  v_vat_diff boolean;
  v_bill_diff boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'write', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  perform erp.assert_supplier_invoice_decision_is_new(p_decision_id);

  if p_supplier_invoice_id is null then
    raise exception 'an invoice is named by its id'
      using errcode = 'not_null_violation', constraint = 'supplier_invoice_pkey';
  end if;
  if exists (select 1 from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id) then
    raise exception 'supplier invoice % is already recorded', p_supplier_invoice_id
      using errcode = 'unique_violation', constraint = 'supplier_invoice_recorded_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'an invoice is recorded with a word on what it is, and on any difference'
      using errcode = 'check_violation', constraint = 'supplier_invoice_reason_is_stated';
  end if;
  if p_vat_rate_bp is null or p_vat_rate_bp not between 0 and 10000 then
    raise exception 'a VAT rate is 0 to 10000 basis points: 1500 is 15%%'
      using errcode = 'check_violation', constraint = 'supplier_invoice_vat_rate_is_known';
  end if;
  if p_vat_minor is null or p_vat_minor not between 0 and 1000000000000000 then
    raise exception 'the VAT printed is a whole number of halalas, nought or more'
      using errcode = 'check_violation', constraint = 'supplier_invoice_vat_is_minor_units';
  end if;
  if p_total_minor is null or p_total_minor not between 0 and 2000000000000000 then
    raise exception 'the total printed is a whole number of halalas, nought or more'
      using errcode = 'check_violation', constraint = 'supplier_invoice_total_is_minor_units';
  end if;
  if p_total_minor < p_vat_minor then
    raise exception 'the total printed includes its VAT, so it is no less than the VAT'
      using errcode = 'check_violation', constraint = 'supplier_invoice_subtotal_is_minor_units';
  end if;

  if p_bill_id is null or not exists (select 1 from erp.maintenance_contractor_bill x where x.bill_id = p_bill_id) then
    raise exception 'no contractor bill %', p_bill_id
      using errcode = 'no_data_found', constraint = 'maintenance_bill_exists';
  end if;
  -- S4. The bill's own lock, which erp.void_maintenance_bill() takes too: a voiding meanwhile
  -- waits for this invoice, or this invoice for it.
  perform pg_advisory_xact_lock(hashtextextended('erp.maintenance_contractor_bill:' || p_bill_id::text, 0));
  select x.* into b from erp.maintenance_contractor_bill x where x.bill_id = p_bill_id;
  if exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id) then
    raise exception 'contractor bill % is voided: it is not invoiced', b.bill_number
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_bill_is_voided';
  end if;
  if exists (select 1 from erp.supplier_invoice x
              where x.maintenance_contractor_bill_id = b.bill_id and x.state not in ('rejected', 'voided')) then
    raise exception 'contractor bill % already has an invoice standing on it', b.bill_number
      using errcode = 'unique_violation', constraint = 'supplier_invoice_bill_once',
            hint = 'A bill is invoiced once. Void the first invoice, if it was wrong.';
  end if;
  select x.* into s from erp.supplier x where x.supplier_id = b.supplier_id;

  v_due := coalesce(p_due_date, b.billed_on + s.payment_terms_days);
  if v_due < b.billed_on then
    raise exception 'an invoice falls due on or after its date'
      using errcode = 'check_violation', constraint = 'supplier_invoice_decision_shape';
  end if;

  -- 0050's number rule, under its lock: one standing invoice per supplier per number.
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_invoice_number:' || s.supplier_id::text || ':' || b.number_key, 0));
  if exists (select 1 from erp.supplier_invoice x
              where x.supplier_id = s.supplier_id and x.number_key = b.number_key and x.state not in ('rejected', 'voided')) then
    raise exception 'invoice % from % is already recorded', b.bill_number, s.code
      using errcode = 'unique_violation', constraint = 'supplier_invoice_number_once',
            hint = 'A supplier''s invoice is recorded once. Void the first, if it was wrong.';
  end if;

  -- S3. The check.
  v_subtotal  := p_total_minor - p_vat_minor;
  v_expected  := round(v_subtotal * p_vat_rate_bp / 10000.0)::bigint;
  v_vat_diff  := p_vat_minor <> v_expected;
  v_bill_diff := p_total_minor <> b.amount_minor;

  insert into erp.supplier_invoice_decision (
    decision_id, kind, supplier_invoice_id, state, supplier_id, purchase_order_id, maintenance_contractor_bill_id,
    number, number_key, invoice_date, due_date, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor,
    expected_vat_minor, vat_differs, total_differs, bill_differs, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'invoice_recorded', p_supplier_invoice_id,
    case when v_vat_diff or v_bill_diff then 'pending' else 'matched' end,
    s.supplier_id, null, b.bill_id, b.bill_number, b.number_key, b.billed_on, v_due, 'SAR', p_vat_rate_bp,
    v_subtotal, p_vat_minor, p_total_minor, v_expected, v_vat_diff, false, v_bill_diff,
    btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.supplier_invoice (
    supplier_invoice_id, supplier_id, purchase_order_id, maintenance_contractor_bill_id, facility_id, number,
    number_key, invoice_date, due_date, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor,
    expected_vat_minor, vat_differs, total_differs, bill_differs, recorded_by, recorded_at, recorded_decision_id,
    state, as_of_decision_id
  ) select d.supplier_invoice_id, d.supplier_id, null, d.maintenance_contractor_bill_id, b.facility_id, d.number,
           d.number_key, d.invoice_date, d.due_date, d.currency, d.vat_rate_bp, d.subtotal_minor, d.vat_minor,
           d.total_minor, d.expected_vat_minor, d.vat_differs, d.total_differs, d.bill_differs, d.actor_id,
           d.decided_at, d.decision_id, d.state, d.decision_id
      from erp.supplier_invoice_decision d where d.decision_id = p_decision_id;
end;
$$;

comment on function erp.record_supplier_invoice_for_bill(uuid, uuid, uuid, date, integer, bigint, bigint, text, uuid, timestamptz) is
  'ADR-0116. A supplier invoice standing on a contractor''s bill: no lines, checked against the bill. A retry is answered on supplier_invoice_decision_pkey.';

-- S4. 0107's voiding, whole, refusing a bill an invoice stands on, under the bill's lock.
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
  if exists (select 1 from erp.supplier_invoice x
              where x.maintenance_contractor_bill_id = p_bill_id and x.state not in ('rejected', 'voided')) then
    raise exception 'bill % has a supplier invoice standing on it: finance voids that first', b.bill_number
      using errcode = 'restrict_violation', constraint = 'maintenance_bill_is_invoiced';
  end if;
  insert into erp.maintenance_contractor_bill_void (bill_id, reason, voided_by, voided_at)
  values (p_bill_id, btrim(p_reason), p_actor_id, p_voided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- S5. Reading
-- ---------------------------------------------------------------------------

-- The bills waiting for an invoice: not voided, with none standing on them, oldest first.
create or replace function erp.maintenance_bills_to_invoice(p_actor_id uuid)
returns table (
  bill_id uuid, maintenance_job_id uuid, job_title text, facility_id uuid, facility_code text,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text, bill_number text,
  billed_on date, amount_minor bigint, currency text, work_done text, copy_type text, recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'write', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  return query
  select b.bill_id, b.maintenance_job_id, j.title, b.facility_id, f.code::text, s.supplier_id, s.code::text,
         s.name_en, s.name_ar, b.bill_number, b.billed_on, b.amount_minor, b.currency, b.work_done, b.copy_type,
         b.recorded_at
    from erp.maintenance_contractor_bill b
    join erp.maintenance_job j on j.maintenance_job_id = b.maintenance_job_id
    join erp.facility f on f.facility_id = b.facility_id
    join erp.supplier s on s.supplier_id = b.supplier_id
   where not exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id)
     and not exists (select 1 from erp.supplier_invoice x
                      where x.maintenance_contractor_bill_id = b.bill_id and x.state not in ('rejected', 'voided'))
   order by b.billed_on, b.recorded_at, b.bill_id;
end;
$$;

-- 0107's copy read, whole, also open to a reader of supplier invoices, organisation-wide.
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
    if erp.permission_granted(p_actor_id, 'finance.supplier_invoices', 'read', null) then
      perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
    else
      perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    end if;
    raise exception 'no copy of bill %', p_bill_id
      using errcode = 'no_data_found', constraint = 'maintenance_bill_exists';
  end if;
  -- S5. Finance reads it organisation-wide, asked again so a hidden capability shows nothing.
  if erp.permission_granted(p_actor_id, 'finance.supplier_invoices', 'read', null) then
    perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
    return query select b.bill_id, b.maintenance_job_id, b.copy_type, b.copy_content, b.copy_sha256;
    return;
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

-- 0050's two reads, whole, reading an order where there is one and the bill where there is
-- not, with the bill, its job and its amount added at the end.
drop function erp.supplier_invoices(uuid, text, uuid, bigint, integer);
create function erp.supplier_invoices(
  p_actor_id    uuid,
  p_state       text,
  p_supplier_id uuid,
  p_before_seq  bigint,
  p_limit       integer
)
returns table (
  supplier_invoice_id uuid, seq bigint, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, purchase_order_id uuid, purchase_order_number text, facility_id uuid,
  invoice_date date, due_date date, currency text, subtotal_minor bigint, vat_minor bigint, total_minor bigint,
  differs boolean, state text, recorded_by uuid, recorded_at timestamptz,
  maintenance_contractor_bill_id uuid, maintenance_job_id uuid, maintenance_job_title text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  if p_state is not null and p_state not in ('matched', 'pending', 'approved', 'rejected', 'voided') then
    raise exception 'an invoice is matched, pending, approved, rejected or voided'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_invoice_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 invoices'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_invoice_page';
  end if;

  return query
  select i.supplier_invoice_id, d.seq, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         o.purchase_order_id, o.number, i.facility_id, i.invoice_date, i.due_date, i.currency,
         i.subtotal_minor, i.vat_minor, i.total_minor,
         i.vat_differs or i.total_differs or coalesce(i.bill_differs, false) or exists (
           select 1 from erp.supplier_invoice_line l
            where l.supplier_invoice_id = i.supplier_invoice_id and (l.price_differs or l.quantity_differs)),
         i.state, i.recorded_by, i.recorded_at,
         b.bill_id, j.maintenance_job_id, j.title
    from erp.supplier_invoice i
    join erp.supplier_invoice_decision d on d.decision_id = i.recorded_decision_id
    join erp.supplier s on s.supplier_id = i.supplier_id
    left join erp.purchase_order o on o.purchase_order_id = i.purchase_order_id
    left join erp.maintenance_contractor_bill b on b.bill_id = i.maintenance_contractor_bill_id
    left join erp.maintenance_job j on j.maintenance_job_id = b.maintenance_job_id
   where (p_state is null or i.state = p_state)
     and (p_supplier_id is null or i.supplier_id = p_supplier_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

drop function erp.get_supplier_invoice(uuid, uuid);
create function erp.get_supplier_invoice(p_actor_id uuid, p_supplier_invoice_id uuid)
returns table (
  supplier_invoice_id uuid, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, purchase_order_id uuid, purchase_order_number text, facility_id uuid,
  invoice_date date, due_date date, currency text, vat_rate_bp integer, subtotal_minor bigint, vat_minor bigint,
  total_minor bigint, expected_vat_minor bigint, vat_differs boolean, total_differs boolean, state text,
  recorded_by uuid, recorded_at timestamptz, as_of_decision_id uuid, lines jsonb, history jsonb,
  maintenance_contractor_bill_id uuid, maintenance_job_id uuid, maintenance_job_title text,
  bill_amount_minor bigint, bill_differs boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);

  return query
  select i.supplier_invoice_id, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         o.purchase_order_id, o.number, i.facility_id, i.invoice_date, i.due_date, i.currency, i.vat_rate_bp,
         i.subtotal_minor, i.vat_minor, i.total_minor, i.expected_vat_minor, i.vat_differs, i.total_differs,
         i.state, i.recorded_by, i.recorded_at, i.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'order_line_no', l.order_line_no, 'item_id', ol.item_id, 'code', it.code,
                   'name_en', it.name_en, 'name_ar', it.name_ar, 'unit_key', ol.unit_key,
                   'quantity', trim_scale(l.quantity)::text, 'price_minor', l.price_minor, 'amount_minor', l.amount_minor,
                   'order_price_minor', l.order_price_minor, 'available_quantity', trim_scale(l.available_quantity)::text,
                   'price_differs', l.price_differs, 'quantity_differs', l.quantity_differs)
                 order by l.line_no), '[]'::jsonb)
            from erp.supplier_invoice_line l
            join erp.purchase_order_line ol on ol.purchase_order_id = l.purchase_order_id and ol.line_no = l.order_line_no
            join erp.item it on it.item_id = ol.item_id
           where l.supplier_invoice_id = i.supplier_invoice_id),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.supplier_invoice_decision d where d.supplier_invoice_id = i.supplier_invoice_id),
         b.bill_id, j.maintenance_job_id, j.title, b.amount_minor, i.bill_differs
    from erp.supplier_invoice i
    join erp.supplier s on s.supplier_id = i.supplier_id
    left join erp.purchase_order o on o.purchase_order_id = i.purchase_order_id
    left join erp.maintenance_contractor_bill b on b.bill_id = i.maintenance_contractor_bill_id
    left join erp.maintenance_job j on j.maintenance_job_id = b.maintenance_job_id
   where i.supplier_invoice_id = p_supplier_invoice_id;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_supplier_invoice_for_bill(uuid, uuid, uuid, date, integer, bigint, bigint, text, uuid, timestamptz),
  erp.maintenance_bills_to_invoice(uuid),
  erp.supplier_invoices(uuid, text, uuid, bigint, integer),
  erp.get_supplier_invoice(uuid, uuid)
to erp_app;

-- 0057 · Payables, gap 47 part 2 — an invoice's scanned copy and a payment's proof
--
-- Requirements: FIN-009 · PRG-014
-- ADR-0066's documents addendum (proposed) · ADR-0060 F1 to F6 · ADR-0112's scanned copy
-- addendum (the model) · invariants I-6, I-7
--
-- The owner chose on 2026-12-17 (card): a supplier invoice keeps its scanned copy, and a payment
-- marked paid keeps its proof — the transfer slip or the cheque's copy — each a photo or a PDF,
-- up to three. So, as 0105 keeps a license's scans:
--
--   D1. An invoice's copy belongs to the invoice, which is fixed as recorded (0050). It is added
--       by whoever records invoices (write on finance.supplier_invoices, with their reads), one at
--       a time, at most three, never to a rejected or voided invoice.
--   D2. A payment's proof belongs to the payment as marked paid: the request's `request_paid`
--       decision, stated by the caller as the stamp it read. A payment taken back (0052) and
--       marked paid again is a new payment, and takes up to three proofs of its own; the old
--       ones stay with the old decision. Added by whoever marks payments paid (write on
--       finance.payment_requests, with their reads), only while the request is paid.
--   D3. Each is the file its bytes say: JPEG, PNG or WebP by their signatures, or a PDF
--       (`%PDF-`), 1 byte to 2 MiB. The console shrinks a photo before sending.
--   D4. Each is a record of money, so it is kept for good: never changed, deleted or
--       truncated, binding the owner too.
--   D5. Each is read by whoever reads its invoice, or its request, organisation-wide (F4), and
--       its bytes only when asked for.

-- ---------------------------------------------------------------------------
-- What a scan is (D3), shared by both
-- ---------------------------------------------------------------------------

create or replace function erp.payables_document_is_a_scan(p_content_type text, p_content bytea)
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select p_content is not null and octet_length(p_content) between 1 and 2097152
     and ((p_content_type = 'image/jpeg' and substring(p_content from 1 for 3) = '\xffd8ff'::bytea)
       or (p_content_type = 'image/png'  and substring(p_content from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
       or (p_content_type = 'image/webp' and substring(p_content from 1 for 4) = '\x52494646'::bytea
                                         and substring(p_content from 9 for 4) = '\x57454250'::bytea)
       or (p_content_type = 'application/pdf' and substring(p_content from 1 for 5) = '\x255044462d'::bytea));
$$;

-- ---------------------------------------------------------------------------
-- The tables
-- ---------------------------------------------------------------------------

create table erp.supplier_invoice_copy (
  copy_id             uuid        primary key,
  supplier_invoice_id uuid        not null references erp.supplier_invoice (supplier_invoice_id),
  seq                 integer     not null
    constraint supplier_invoice_copy_at_most_three check (seq between 1 and 3),
  content_type        text        not null
    constraint supplier_invoice_copy_is_a_scan check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content             bytea       not null
    constraint supplier_invoice_copy_is_small check (octet_length(content) between 1 and 2097152),
  sha256              text        not null
    constraint supplier_invoice_copy_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_by            uuid        not null references erp.person (person_id),
  added_at            timestamptz not null,
  constraint supplier_invoice_copy_seq_is_unique unique (supplier_invoice_id, seq)
);

comment on table erp.supplier_invoice_copy is
  'ADR-0066 documents addendum (D1). Up to three scans of a supplier invoice, photo or PDF; kept for good.';

create table erp.payment_proof (
  copy_id            uuid        primary key,
  payment_request_id uuid        not null references erp.payment_request (payment_request_id),
  -- D2: the request_paid decision the proof shows.
  paid_decision_id   uuid        not null,
  seq                integer     not null
    constraint payment_proof_at_most_three check (seq between 1 and 3),
  content_type       text        not null
    constraint payment_proof_is_a_scan check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content            bytea       not null
    constraint payment_proof_is_small check (octet_length(content) between 1 and 2097152),
  sha256             text        not null
    constraint payment_proof_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_by           uuid        not null references erp.person (person_id),
  added_at           timestamptz not null,
  constraint payment_proof_of_its_payment foreign key (paid_decision_id, payment_request_id)
    references erp.payment_request_decision (decision_id, payment_request_id),
  constraint payment_proof_seq_is_unique unique (paid_decision_id, seq)
);

comment on table erp.payment_proof is
  'ADR-0066 documents addendum (D2). Up to three proofs of a payment marked paid — a transfer slip or a cheque''s copy — per payment; kept for good.';

-- D4. Never changed, never deleted, never truncated.
create or replace function erp.payables_document_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'payables documents are never truncated'
      using errcode = 'restrict_violation', constraint = 'payables_document_is_kept';
  elsif tg_op = 'DELETE' then
    raise exception 'a payables document is kept for good'
      using errcode = 'restrict_violation', constraint = 'payables_document_is_kept';
  end if;
  raise exception 'a payables document is never changed'
    using errcode = 'restrict_violation', constraint = 'payables_document_is_fixed';
end;
$$;

create trigger supplier_invoice_copy_is_fixed_and_kept
  before update or delete on erp.supplier_invoice_copy
  for each row execute function erp.payables_document_guard();
create trigger supplier_invoice_copies_are_never_truncated
  before truncate on erp.supplier_invoice_copy
  for each statement execute function erp.payables_document_guard();
create trigger payment_proof_is_fixed_and_kept
  before update or delete on erp.payment_proof
  for each row execute function erp.payables_document_guard();
create trigger payment_proofs_are_never_truncated
  before truncate on erp.payment_proof
  for each statement execute function erp.payables_document_guard();

-- ---------------------------------------------------------------------------
-- Adding one
-- ---------------------------------------------------------------------------

-- D1. An invoice's scanned copy.
create or replace function erp.add_supplier_invoice_copy(
  p_copy_id             uuid,
  p_supplier_invoice_id uuid,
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
  i   erp.supplier_invoice;
  v_n integer;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'write', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  -- The invoice's row lock orders two copies of one invoice, and a copy against a void.
  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
  if exists (select 1 from erp.supplier_invoice_copy c where c.copy_id = p_copy_id) then
    raise exception 'copy % is already recorded', p_copy_id
      using errcode = 'unique_violation', constraint = 'supplier_invoice_copy_pkey',
            hint = 'A retry of a recorded request.';
  end if;
  if i.state in ('rejected', 'voided') then
    raise exception 'a rejected or voided invoice takes no copy'
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_copy_invoice_stands';
  end if;
  if octet_length(p_content) is null or octet_length(p_content) not between 1 and 2097152 then
    raise exception 'a copy is 1 byte to 2 MiB'
      using errcode = 'check_violation', constraint = 'supplier_invoice_copy_is_small';
  end if;
  if not erp.payables_document_is_a_scan(p_content_type, p_content) then
    raise exception 'a copy is a JPEG, PNG or WebP photo or a PDF, and is what it says it is'
      using errcode = 'check_violation', constraint = 'supplier_invoice_copy_is_a_scan';
  end if;
  select count(*)::integer into v_n from erp.supplier_invoice_copy c where c.supplier_invoice_id = i.supplier_invoice_id;
  if v_n >= 3 then
    raise exception 'this invoice already has three copies'
      using errcode = 'check_violation', constraint = 'supplier_invoice_copy_at_most_three';
  end if;
  insert into erp.supplier_invoice_copy (
    copy_id, supplier_invoice_id, seq, content_type, content, sha256, added_by, added_at
  ) values (
    p_copy_id, i.supplier_invoice_id, v_n + 1, p_content_type, p_content, encode(sha256(p_content), 'hex'),
    p_actor_id, p_added_at
  );
end;
$$;

comment on function erp.add_supplier_invoice_copy(uuid, uuid, text, bytea, uuid, timestamptz) is
  'ADR-0066 documents addendum (D1). One scan of a supplier invoice. A retry is answered on supplier_invoice_copy_pkey.';

-- D2. A payment's proof, against the paid decision read.
create or replace function erp.add_payment_proof(
  p_copy_id              uuid,
  p_payment_request_id   uuid,
  p_expected_decision_id uuid,
  p_content_type         text,
  p_content              bytea,
  p_actor_id             uuid,
  p_added_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r   erp.payment_request;
  v_n integer;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  -- The request's row lock orders two proofs of one payment, and a proof against a take-back.
  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  if exists (select 1 from erp.payment_proof c where c.copy_id = p_copy_id) then
    raise exception 'proof % is already recorded', p_copy_id
      using errcode = 'unique_violation', constraint = 'payment_proof_pkey',
            hint = 'A retry of a recorded request.';
  end if;
  if r.state <> 'paid' then
    raise exception 'only a payment marked paid takes a proof'
      using errcode = 'restrict_violation', constraint = 'payment_proof_request_is_paid';
  end if;
  if r.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this payment has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'payment_proof_stale';
  end if;
  if octet_length(p_content) is null or octet_length(p_content) not between 1 and 2097152 then
    raise exception 'a proof is 1 byte to 2 MiB'
      using errcode = 'check_violation', constraint = 'payment_proof_is_small';
  end if;
  if not erp.payables_document_is_a_scan(p_content_type, p_content) then
    raise exception 'a proof is a JPEG, PNG or WebP photo or a PDF, and is what it says it is'
      using errcode = 'check_violation', constraint = 'payment_proof_is_a_scan';
  end if;
  select count(*)::integer into v_n from erp.payment_proof c where c.paid_decision_id = r.as_of_decision_id;
  if v_n >= 3 then
    raise exception 'this payment already has three proofs'
      using errcode = 'check_violation', constraint = 'payment_proof_at_most_three';
  end if;
  insert into erp.payment_proof (
    copy_id, payment_request_id, paid_decision_id, seq, content_type, content, sha256, added_by, added_at
  ) values (
    p_copy_id, r.payment_request_id, r.as_of_decision_id, v_n + 1, p_content_type, p_content,
    encode(sha256(p_content), 'hex'), p_actor_id, p_added_at
  );
end;
$$;

comment on function erp.add_payment_proof(uuid, uuid, uuid, text, bytea, uuid, timestamptz) is
  'ADR-0066 documents addendum (D2). One proof of a payment marked paid, against the stamp read. A retry is answered on payment_proof_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them (D5)
-- ---------------------------------------------------------------------------

create or replace function erp.supplier_invoice_copies(p_actor_id uuid, p_supplier_invoice_id uuid)
returns table (copy_id uuid, seq integer, content_type text, byte_size integer, sha256 text, added_by uuid, added_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  if not exists (select 1 from erp.supplier_invoice i where i.supplier_invoice_id = p_supplier_invoice_id) then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
  return query
  select c.copy_id, c.seq, c.content_type, octet_length(c.content), c.sha256, c.added_by, c.added_at
    from erp.supplier_invoice_copy c where c.supplier_invoice_id = p_supplier_invoice_id order by c.seq;
end;
$$;

create or replace function erp.supplier_invoice_copy_content(p_actor_id uuid, p_copy_id uuid)
returns table (copy_id uuid, supplier_invoice_id uuid, content_type text, content bytea, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  if not exists (select 1 from erp.supplier_invoice_copy c where c.copy_id = p_copy_id) then
    raise exception 'no copy %', p_copy_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_copy_exists';
  end if;
  return query
  select c.copy_id, c.supplier_invoice_id, c.content_type, c.content, c.sha256
    from erp.supplier_invoice_copy c where c.copy_id = p_copy_id;
end;
$$;

-- A request's proofs, every payment's, newest payment first; `current` says which show the
-- payment as it stands.
create or replace function erp.payment_proofs(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  copy_id uuid, paid_decision_id uuid, seq integer, content_type text, byte_size integer, sha256 text,
  added_by uuid, added_at timestamptz, current boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  r erp.payment_request;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  return query
  select c.copy_id, c.paid_decision_id, c.seq, c.content_type, octet_length(c.content), c.sha256, c.added_by,
         c.added_at, c.paid_decision_id = r.as_of_decision_id
    from erp.payment_proof c
    join erp.payment_request_decision d on d.decision_id = c.paid_decision_id
   where c.payment_request_id = r.payment_request_id
   order by d.seq desc, c.seq;
end;
$$;

create or replace function erp.payment_proof_content(p_actor_id uuid, p_copy_id uuid)
returns table (copy_id uuid, payment_request_id uuid, content_type text, content bytea, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if not exists (select 1 from erp.payment_proof c where c.copy_id = p_copy_id) then
    raise exception 'no proof %', p_copy_id
      using errcode = 'no_data_found', constraint = 'payment_proof_exists';
  end if;
  return query
  select c.copy_id, c.payment_request_id, c.content_type, c.content, c.sha256
    from erp.payment_proof c where c.copy_id = p_copy_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.add_supplier_invoice_copy(uuid, uuid, text, bytea, uuid, timestamptz),
  erp.add_payment_proof(uuid, uuid, uuid, text, bytea, uuid, timestamptz),
  erp.supplier_invoice_copies(uuid, uuid),
  erp.supplier_invoice_copy_content(uuid, uuid),
  erp.payment_proofs(uuid, uuid),
  erp.payment_proof_content(uuid, uuid)
to erp_app;

alter table erp.supplier_invoice_copy enable row level security;
alter table erp.supplier_invoice_copy force row level security;
create policy erp_read_all on erp.supplier_invoice_copy for select to erp_read using (true);
alter table erp.payment_proof enable row level security;
alter table erp.payment_proof force row level security;
create policy erp_read_all on erp.payment_proof for select to erp_read using (true);

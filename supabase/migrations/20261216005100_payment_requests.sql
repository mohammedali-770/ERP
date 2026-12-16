-- 0051 · Payment requests — asking for a supplier invoice to be paid, the CFO's approval, and a payment marked paid by hand
--
-- Requirements: FIN-009 · PRC-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0060 · ADR-0061 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 5 of the feature-gap plan, its step 3: gap 68, module 21's second record. The
-- warehouse raised a "payment request" per invoice, approved it by its general manager or
-- administrator, and marked it paid by rewriting the row; nothing stopped the person who
-- raised it approving it, or a request for more than the invoice was worth.
--
-- ADR-0060's foundation holds (F1 to F6): whole halalas, every record a decision, nothing that
-- moves money (CLAUDE.md §6: a payment is MARKED paid by hand, with the day, the way and a
-- reference; nothing is sent to a bank or a provider), organisation-wide, whoever raises does
-- not approve, hidden until Q-20.
--
-- THE CFO (the owner, 2026-12-16, ADR-0060 question 1). A role of its own, 'cfo', made here
-- because a real database needs it as much as the administrator. The CFO alone approves a
-- payment request, at any amount: no second approval (the owner, 2026-12-16).
--
-- A REQUEST PAYS ONE INVOICE, matched or approved, for an amount up to what its standing
-- requests (requested, approved or paid) leave of its total, checked under the invoice's row
-- lock so two raised at once each see the other. An invoice a request stands on is not voided.
--
-- STATES: requested → approved → paid; requested → rejected; requested or approved → cancelled.

-- ---------------------------------------------------------------------------
-- The decision log (F2)
-- ---------------------------------------------------------------------------

create table erp.payment_request_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint payment_request_decision_seq_key unique,
  kind                 text        not null
    constraint payment_request_decision_kind_is_known
    check (kind in ('request_raised', 'request_approved', 'request_rejected', 'request_cancelled', 'request_paid')),
  payment_request_id   uuid        not null,
  state                text        not null
    constraint payment_request_state_is_known check (state in ('requested', 'approved', 'rejected', 'cancelled', 'paid')),
  -- THE REQUEST AS RAISED, on the raise alone.
  supplier_invoice_id  uuid        constraint payment_request_decision_invoice_exists
                                     references erp.supplier_invoice (supplier_invoice_id) on delete no action,
  supplier_id          uuid        constraint payment_request_decision_supplier_exists
                                     references erp.supplier (supplier_id) on delete no action,
  currency             text        constraint payment_request_currency_is_known check (currency = 'SAR'),
  amount_minor         bigint      constraint payment_request_amount_is_minor_units check (amount_minor between 1 and 2000000000000000),
  pay_by               date,
  -- THE PAYMENT AS MARKED, on the paid decision alone: made by hand, outside the ERP (F3).
  paid_on              date,
  method               text        constraint payment_request_method_is_known check (method in ('bank_transfer', 'cheque', 'cash')),
  reference            text        constraint payment_request_reference_is_canonical
                                     check (reference = btrim(reference) and length(reference) between 1 and 64),
  reason               text        not null constraint payment_request_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id             uuid        not null constraint payment_request_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint payment_request_decision_shape check (
    case kind
      when 'request_raised' then
        state = 'requested' and supplier_invoice_id is not null and supplier_id is not null and currency is not null
        and amount_minor is not null and pay_by is not null and paid_on is null and method is null and reference is null
      when 'request_paid' then
        state = 'paid' and supplier_invoice_id is null and supplier_id is null and currency is null
        and amount_minor is null and pay_by is null and paid_on is not null and method is not null
      else
        supplier_invoice_id is null and supplier_id is null and currency is null and amount_minor is null
        and pay_by is null and paid_on is null and method is null and reference is null
        and state = case kind when 'request_approved' then 'approved' when 'request_rejected' then 'rejected'
                              else 'cancelled' end
    end),
  constraint payment_request_decision_about unique (decision_id, payment_request_id),
  constraint payment_request_decision_kind_about unique (decision_id, payment_request_id, kind)
);

comment on table erp.payment_request_decision is
  'Append-only record of every payment request decision (FIN-009, PRC-004, ADR-0061): raised — with the invoice and the amount — approved, rejected, cancelled, or marked paid by hand; who, when, why.';

create unique index payment_request_raised_once on erp.payment_request_decision (payment_request_id)
  where kind = 'request_raised';
create index ix_payment_request_decision_request on erp.payment_request_decision (payment_request_id, seq);

create or replace function erp.payment_request_log_is_append_only()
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
          hint = 'Record a further decision. Who asked for a payment, who approved it and when it was paid is not unmade by deleting the record of it.';
end;
$$;

create trigger payment_request_decision_append_only
  before update or delete or truncate on erp.payment_request_decision
  for each statement
  execute function erp.payment_request_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The request (I-8) — fixed facts from its raise, and the state its latest decision put in force
-- ---------------------------------------------------------------------------

create table erp.payment_request (
  payment_request_id   uuid        primary key,
  supplier_invoice_id  uuid        not null constraint payment_request_invoice_exists
                                     references erp.supplier_invoice (supplier_invoice_id) on delete no action,
  supplier_id          uuid        not null,
  currency             text        not null,
  amount_minor         bigint      not null,
  pay_by               date        not null,
  requested_by         uuid        not null constraint payment_request_requested_by_a_person
                                     references erp.person (person_id) on delete no action,
  requested_at         timestamptz not null,
  raised_decision_id   uuid        not null,
  raised_kind          text        not null default 'request_raised'
    constraint payment_request_raised_kind check (raised_kind = 'request_raised'),
  state                text        not null,
  as_of_decision_id    uuid        not null constraint payment_request_as_of_decision_id_fkey
                                     references erp.payment_request_decision (decision_id),
  updated_at           timestamptz not null default now(),
  -- The invoice's own supplier: a request can never name another.
  constraint payment_request_of_its_invoices_supplier foreign key (supplier_invoice_id, supplier_id)
    references erp.supplier_invoice (supplier_invoice_id, supplier_id),
  constraint payment_request_stamp_is_its_decision foreign key (as_of_decision_id, payment_request_id)
    references erp.payment_request_decision (decision_id, payment_request_id),
  constraint payment_request_raised_by_its_raise foreign key (raised_decision_id, payment_request_id, raised_kind)
    references erp.payment_request_decision (decision_id, payment_request_id, kind)
);

comment on table erp.payment_request is
  'A request to pay one supplier invoice (FIN-009, PRC-004, ADR-0061): as raised — fixed for good — and in the state its latest decision put in force. Cancelled or rejected, never deleted.';

create index ix_payment_request_invoice on erp.payment_request (supplier_invoice_id);
create index ix_payment_request_state on erp.payment_request (state, pay_by);

create or replace function erp.payment_request_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a request is cancelled or rejected, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a payment request is never deleted: it is cancelled or rejected, by a decision'
      using errcode = 'restrict_violation', constraint = 'payment_request_never_deleted';
  end if;
  if (new.payment_request_id, new.supplier_invoice_id, new.supplier_id, new.currency, new.amount_minor, new.pay_by,
      new.requested_by, new.requested_at, new.raised_decision_id, new.raised_kind)
     is distinct from
     (old.payment_request_id, old.supplier_invoice_id, old.supplier_id, old.currency, old.amount_minor, old.pay_by,
      old.requested_by, old.requested_at, old.raised_decision_id, old.raised_kind) then
    raise exception 'a payment request is fixed as raised: cancel it and raise it again'
      using errcode = 'restrict_violation', constraint = 'payment_request_fixed';
  end if;
  if new.state <> old.state and not (
       (old.state = 'requested' and new.state in ('approved', 'rejected', 'cancelled'))
    or (old.state = 'approved' and new.state in ('paid', 'cancelled'))) then
    raise exception 'a payment request does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'payment_request_state_moves_forward';
  end if;
  return new;
end;
$$;

create trigger payment_request_is_fixed
  before update or delete on erp.payment_request
  for each row
  execute function erp.payment_request_is_fixed();
create trigger payment_request_never_truncated
  before truncate on erp.payment_request
  for each statement
  execute function erp.payment_request_is_fixed();

-- An invoice a request stands on — requested, approved or paid — is not voided: cancel the
-- request first. Checked on the invoice's own row, so no route can get past it; the request
-- routes lock the invoice's row first, so a void and a raise are one after the other.
create or replace function erp.supplier_invoice_not_voided_under_a_request()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.state = 'voided' and old.state <> 'voided' and exists (
       select 1 from erp.payment_request r
        where r.supplier_invoice_id = new.supplier_invoice_id and r.state in ('requested', 'approved', 'paid')) then
    raise exception 'supplier invoice % has a payment request standing on it: cancel the request first', old.number
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_has_payment_requests';
  end if;
  return new;
end;
$$;

create trigger supplier_invoice_not_voided_under_a_request
  before update on erp.supplier_invoice
  for each row
  execute function erp.supplier_invoice_not_voided_under_a_request();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_payment_request_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.payment_request_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.payment_request_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'payment_request_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_payment_request() to confirm.';
  end if;
end;
$$;

-- What an invoice's standing requests — requested, approved or paid — ask for, in halalas.
create or replace function erp.supplier_invoice_requested(p_supplier_invoice_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(r.amount_minor), 0)::bigint
    from erp.payment_request r
   where r.supplier_invoice_id = p_supplier_invoice_id and r.state in ('requested', 'approved', 'paid');
$$;

-- The reads a payment route shows: the requests, the invoices they pay and the suppliers, at
-- the organisation (F4).
create or replace function erp.assert_payment_request_reads(p_actor_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', null);
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A request to pay an invoice, matched or approved, for an amount in halalas up to what its
-- standing requests leave of its total, by a day (NULL for the invoice's due date).
create or replace function erp.raise_payment_request(
  p_decision_id         uuid,
  p_payment_request_id  uuid,
  p_supplier_invoice_id uuid,
  p_amount_minor        bigint,
  p_pay_by              date,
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
  i      erp.supplier_invoice;
  v_left bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_request_decision_is_new(p_decision_id);

  if p_payment_request_id is null then
    raise exception 'a payment request is named by its id'
      using errcode = 'not_null_violation', constraint = 'payment_request_pkey';
  end if;
  if exists (select 1 from erp.payment_request x where x.payment_request_id = p_payment_request_id) then
    raise exception 'payment request % is already raised', p_payment_request_id
      using errcode = 'unique_violation', constraint = 'payment_request_raised_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a payment request says what it is for'
      using errcode = 'check_violation', constraint = 'payment_request_reason_is_stated';
  end if;

  -- The invoice, under its row lock: another request, or a void, waits.
  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
  if i.state not in ('matched', 'approved') then
    raise exception 'supplier invoice % is %: only a matched or approved invoice is paid', i.number, i.state
      using errcode = 'restrict_violation', constraint = 'payment_request_invoice_not_payable';
  end if;
  v_left := i.total_minor - erp.supplier_invoice_requested(i.supplier_invoice_id);
  if p_amount_minor is null or p_amount_minor < 1 then
    raise exception 'a payment request is for a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'payment_request_amount_is_minor_units';
  end if;
  if p_amount_minor > v_left then
    raise exception 'supplier invoice % has % halalas left to request, not %', i.number, v_left, p_amount_minor
      using errcode = 'restrict_violation', constraint = 'payment_request_more_than_left',
            hint = 'What is left is the invoice''s total less its requests requested, approved or paid.';
  end if;

  insert into erp.payment_request_decision (
    decision_id, kind, payment_request_id, state, supplier_invoice_id, supplier_id, currency, amount_minor, pay_by,
    reason, actor_id, decided_at
  ) values (
    p_decision_id, 'request_raised', p_payment_request_id, 'requested', i.supplier_invoice_id, i.supplier_id,
    i.currency, p_amount_minor, coalesce(p_pay_by, i.due_date), btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.payment_request (
    payment_request_id, supplier_invoice_id, supplier_id, currency, amount_minor, pay_by, requested_by, requested_at,
    raised_decision_id, state, as_of_decision_id
  ) values (
    p_payment_request_id, i.supplier_invoice_id, i.supplier_id, i.currency, p_amount_minor,
    coalesce(p_pay_by, i.due_date), p_actor_id, p_decided_at, p_decision_id, 'requested', p_decision_id
  );
end;
$$;

-- A requested payment approved or rejected by someone holding approve who did not raise it —
-- the CFO (PRC-004, F5); a requested or approved one cancelled by someone holding write.
create or replace function erp.decide_payment_request(
  p_decision_id        uuid,
  p_payment_request_id uuid,
  p_kind               text,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r       erp.payment_request;
  v_state text;
begin
  if p_kind is null or p_kind not in ('request_approved', 'request_rejected', 'request_cancelled') then
    raise exception 'a payment request is approved, rejected or cancelled'
      using errcode = 'check_violation', constraint = 'payment_request_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind = 'request_cancelled' then 'write' else 'approve' end, null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_request_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a decision about a payment request states why'
      using errcode = 'check_violation', constraint = 'payment_request_reason_is_stated';
  end if;

  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;

  if p_kind in ('request_approved', 'request_rejected') then
    if r.state <> 'requested' then
      raise exception 'this payment request is %, not waiting for approval', r.state
        using errcode = 'restrict_violation', constraint = 'payment_request_not_requested';
    end if;
    if r.requested_by = p_actor_id then
      raise exception 'you raised this payment request: someone else approves or rejects it'
        using errcode = 'restrict_violation', constraint = 'payment_request_self_approval',
              hint = 'To withdraw your own request, cancel it.';
    end if;
  elsif r.state not in ('requested', 'approved') then
    raise exception 'this payment request is %, and is not cancelled', r.state
      using errcode = 'restrict_violation', constraint = 'payment_request_is_finished';
  end if;

  v_state := case p_kind when 'request_approved' then 'approved' when 'request_rejected' then 'rejected' else 'cancelled' end;
  insert into erp.payment_request_decision (decision_id, kind, payment_request_id, state, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, r.payment_request_id, v_state, btrim(p_reason), p_actor_id, p_decided_at);
  update erp.payment_request
     set state = v_state, as_of_decision_id = p_decision_id, updated_at = now()
   where payment_request_id = r.payment_request_id;
end;
$$;

-- An approved request marked paid BY HAND (F3): the day it was paid, not after today in Riyadh
-- nor before its invoice's date; how — bank transfer, cheque or cash; and the reference on the
-- transfer or cheque, where there is one. Nothing is sent anywhere.
create or replace function erp.mark_payment_request_paid(
  p_decision_id        uuid,
  p_payment_request_id uuid,
  p_paid_on            date,
  p_method             text,
  p_reference          text,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r           erp.payment_request;
  v_invoiced  date;
  v_reference text := nullif(btrim(p_reference), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_request_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a payment marked paid states a word on it'
      using errcode = 'check_violation', constraint = 'payment_request_reason_is_stated';
  end if;
  if p_method is null or p_method not in ('bank_transfer', 'cheque', 'cash') then
    raise exception 'a payment is made by bank transfer, cheque or cash'
      using errcode = 'check_violation', constraint = 'payment_request_method_is_known';
  end if;
  if v_reference is not null and length(v_reference) > 64 then
    raise exception 'a payment''s reference is at most 64 characters'
      using errcode = 'check_violation', constraint = 'payment_request_reference_is_canonical';
  end if;

  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  if r.state <> 'approved' then
    raise exception 'this payment request is %: only an approved request is paid', r.state
      using errcode = 'restrict_violation', constraint = 'payment_request_not_approved';
  end if;
  select i.invoice_date into v_invoiced from erp.supplier_invoice i where i.supplier_invoice_id = r.supplier_invoice_id;
  if p_paid_on is null or p_paid_on > (now() at time zone 'Asia/Riyadh')::date or p_paid_on < v_invoiced then
    raise exception 'a payment is dated, not after today and not before its invoice'
      using errcode = 'check_violation', constraint = 'payment_request_paid_on_is_stated';
  end if;

  insert into erp.payment_request_decision (
    decision_id, kind, payment_request_id, state, paid_on, method, reference, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'request_paid', r.payment_request_id, 'paid', p_paid_on, p_method, v_reference, btrim(p_reason),
    p_actor_id, p_decided_at
  );
  update erp.payment_request
     set state = 'paid', as_of_decision_id = p_decision_id, updated_at = now()
   where payment_request_id = r.payment_request_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- The invoices a request may be raised for: matched or approved, with something left to
-- request, soonest due first.
create or replace function erp.supplier_invoices_to_pay(p_actor_id uuid)
returns table (
  supplier_invoice_id uuid, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, invoice_date date, due_date date, currency text, total_minor bigint,
  requested_minor bigint, left_minor bigint, state text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);

  return query
  select i.supplier_invoice_id, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar, i.invoice_date,
         i.due_date, i.currency, i.total_minor, q.requested, i.total_minor - q.requested, i.state
    from erp.supplier_invoice i
    join erp.supplier s on s.supplier_id = i.supplier_id
    cross join lateral (select erp.supplier_invoice_requested(i.supplier_invoice_id) as requested) q
   where i.state in ('matched', 'approved') and i.total_minor > q.requested
   order by i.due_date, i.number;
end;
$$;

-- The requests, newest first, filtered by state where given. Paged by the raise's seq.
create or replace function erp.payment_requests(
  p_actor_id   uuid,
  p_state      text,
  p_before_seq bigint,
  p_limit      integer
)
returns table (
  payment_request_id uuid, seq bigint, supplier_invoice_id uuid, invoice_number text, supplier_id uuid,
  supplier_code text, supplier_name_en text, supplier_name_ar text, currency text, amount_minor bigint,
  pay_by date, state text, requested_by uuid, requested_at timestamptz, paid_on date
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_state is not null and p_state not in ('requested', 'approved', 'rejected', 'cancelled', 'paid') then
    raise exception 'a payment request is requested, approved, rejected, cancelled or paid'
      using errcode = 'invalid_parameter_value', constraint = 'payment_request_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 payment requests'
      using errcode = 'invalid_parameter_value', constraint = 'payment_request_page';
  end if;

  return query
  select r.payment_request_id, d.seq, i.supplier_invoice_id, i.number, s.supplier_id, s.code::text, s.name_en,
         s.name_ar, r.currency, r.amount_minor, r.pay_by, r.state, r.requested_by, r.requested_at,
         (select p.paid_on from erp.payment_request_decision p
           where p.payment_request_id = r.payment_request_id and p.kind = 'request_paid')
    from erp.payment_request r
    join erp.payment_request_decision d on d.decision_id = r.raised_decision_id
    join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where (p_state is null or r.state = p_state)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- One request, whole: its invoice, and every decision about it, the payment's day, way and
-- reference among them.
create or replace function erp.get_payment_request(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  payment_request_id uuid, supplier_invoice_id uuid, invoice_number text, invoice_total_minor bigint,
  invoice_due_date date, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  currency text, amount_minor bigint, pay_by date, state text, requested_by uuid, requested_at timestamptz,
  as_of_decision_id uuid, history jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);

  return query
  select r.payment_request_id, i.supplier_invoice_id, i.number, i.total_minor, i.due_date, s.supplier_id,
         s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by, r.state, r.requested_by,
         r.requested_at, r.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'paid_on', d.paid_on, 'method', d.method, 'reference', d.reference,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_request_decision d where d.payment_request_id = r.payment_request_id)
    from erp.payment_request r
    join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where r.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden (F6) — and the CFO
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.payment_requests', 'Payment requests', 'طلبات الدفع',
   array['FIN-009', 'PRC-004', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- The CFO (the owner, 2026-12-16): approves payment requests, at any amount, alone; reads the
-- invoices they pay and what those invoices name. Holds no write: whoever raises a request
-- does not approve it, and the CFO raises none.
insert into erp.role (role_key, name_en, name_ar, protected, created_at) values
  ('cfo', 'Chief financial officer', 'المدير المالي', false, timestamptz '2026-12-16 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'finance.payment_requests', 'read'),
  ('administrator', 'finance.payment_requests', 'write'),
  ('administrator', 'finance.payment_requests', 'approve'),
  ('cfo', 'finance.payment_requests', 'read'),
  ('cfo', 'finance.payment_requests', 'approve'),
  ('cfo', 'finance.supplier_invoices', 'read'),
  ('cfo', 'procurement.purchase_orders', 'read'),
  ('cfo', 'procurement.suppliers', 'read'),
  ('cfo', 'inventory.items', 'read');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.raise_payment_request(uuid, uuid, uuid, bigint, date, text, uuid, timestamptz),
  erp.decide_payment_request(uuid, uuid, text, text, uuid, timestamptz),
  erp.mark_payment_request_paid(uuid, uuid, date, text, text, text, uuid, timestamptz),
  erp.supplier_invoices_to_pay(uuid),
  erp.payment_requests(uuid, text, bigint, integer),
  erp.get_payment_request(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['payment_request_decision', 'payment_request'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

-- 0305 · A payment paid in parts
--
-- Requirements: FIN-009 · PRC-004
-- ADR-0305 (proposed) · ADR-0061 · ADR-0062 · ADR-0064 · the Spicy Meal merge plan, Phase E
--
-- The Spicy Meal ERP records a due payment "in part or in full, never more than is owed". 0051
-- marked an approved payment request paid whole, by hand, on one day. This lets the accountant
-- record it paid in parts, each on its own day, by its own way, with its own reference:
--
--   erp.record_payment_part()   by whoever marks payments paid (write on payment requests): a
--                               part of an APPROVED request, more than nothing and never more
--                               than is left of it. The part that pays what is left marks the
--                               request paid, as 0051's route does, on that part's day; so
--                               does 0051's route itself, marking the rest paid by hand.
--   erp.void_payment_part()     a part recorded wrongly, voided saying why, while its request is
--                               not yet paid: what it paid is left to pay again.
--   erp.payment_request_parts() the parts of a request, and whether each still counts.
--
-- A ROUND. A request steps back from paid to approved when its payment is taken back (0052's
-- 'request_unpaid'). The parts recorded before then were taken back with it: a part counts only
-- in its round, named by the request's decision in force when it was recorded — its approval,
-- or the taking back that began a new round.
--
-- What has been paid against an invoice by a day (0054's erp.supplier_invoice_paid(), which
-- supplier statements read) now counts the parts paid by then, and a request paid whole the rest
-- of it on the day it was marked paid. An approved request with a part standing is not cancelled.

-- ---------------------------------------------------------------------------
-- The parts and their voiding, written once
-- ---------------------------------------------------------------------------

create table erp.payment_part (
  -- UUIDv7, minted by the console (I-1, ADR-0005).
  part_id            uuid        primary key,
  seq                bigint      generated always as identity constraint payment_part_seq_key unique,
  payment_request_id uuid        not null constraint payment_part_request_exists
                                   references erp.payment_request (payment_request_id) on delete no action,
  -- The request's decision in force when the part was recorded: its approval, or a payment
  -- taken back (0052). A part counts only while its request's round is this one.
  round_decision_id  uuid        not null constraint payment_part_round_exists
                                   references erp.payment_request_decision (decision_id) on delete no action,
  amount_minor       bigint      not null constraint payment_part_more_than_nothing check (amount_minor > 0),
  paid_on            date        not null,
  method             text        not null constraint payment_part_method_is_known
                                   check (method in ('bank_transfer', 'cheque', 'cash')),
  reference          text        constraint payment_part_reference_is_canonical
                                   check (reference is null or (reference = btrim(reference) and length(reference) between 1 and 64)),
  reason             text        constraint payment_part_reason_is_canonical
                                   check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id           uuid        not null constraint payment_part_actor_is_a_person
                                   references erp.person (person_id) on delete no action,
  decided_at         timestamptz not null,
  recorded_at        timestamptz not null default now()
);

create index payment_part_request_idx on erp.payment_part (payment_request_id, seq);

comment on table erp.payment_part is
  'ADR-0305. A part of an approved payment request marked paid by hand: its amount, day, way and reference. Written once; voided, never changed or deleted. Nothing is sent anywhere.';

create table erp.payment_part_void (
  part_id     uuid        primary key constraint payment_part_void_part_exists
                            references erp.payment_part (part_id) on delete no action,
  reason      text        not null constraint payment_part_void_reason_is_canonical
                            check (reason = btrim(reason) and length(reason) between 1 and 500),
  voided_by   uuid        not null constraint payment_part_void_actor_is_a_person
                            references erp.person (person_id) on delete no action,
  decided_at  timestamptz not null,
  recorded_at timestamptz not null default now()
);

comment on table erp.payment_part_void is
  'ADR-0305. A part recorded wrongly, voided saying why while its request was not yet paid: what it paid is left to pay again. Written once.';

create or replace function erp.payment_part_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation', constraint = 'payment_part_is_kept';
  elsif tg_op = 'DELETE' then
    raise exception 'a payment part is kept for good: void it instead'
      using errcode = 'restrict_violation', constraint = 'payment_part_is_kept';
  end if;
  raise exception 'a payment part is written once'
    using errcode = 'restrict_violation', constraint = 'payment_part_is_fixed';
end;
$$;

create trigger payment_part_is_fixed_and_kept
  before update or delete on erp.payment_part
  for each row execute function erp.payment_part_is_kept();
create trigger payment_parts_are_never_truncated
  before truncate on erp.payment_part
  for each statement execute function erp.payment_part_is_kept();
create trigger payment_part_void_is_fixed_and_kept
  before update or delete on erp.payment_part_void
  for each row execute function erp.payment_part_is_kept();
create trigger payment_part_voids_are_never_truncated
  before truncate on erp.payment_part_void
  for each statement execute function erp.payment_part_is_kept();

-- ---------------------------------------------------------------------------
-- What counts
-- ---------------------------------------------------------------------------

-- The request's round: its latest approval or payment taken back.
create or replace function erp.payment_request_round(p_payment_request_id uuid)
returns uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.decision_id
    from erp.payment_request_decision d
   where d.payment_request_id = p_payment_request_id and d.kind in ('request_approved', 'request_unpaid')
   order by d.seq desc
   limit 1;
$$;

-- The parts that count, paid by a day (null for ever): of the request's round, not voided.
create or replace function erp.payment_request_parts_paid(p_payment_request_id uuid, p_by date)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(p.amount_minor), 0)::bigint
    from erp.payment_part p
   where p.payment_request_id = p_payment_request_id
     and p.round_decision_id = erp.payment_request_round(p_payment_request_id)
     and not exists (select 1 from erp.payment_part_void v where v.part_id = p.part_id)
     and (p_by is null or p.paid_on <= p_by);
$$;

-- 0054's: what has been paid against an invoice by a day (null for ever) — the parts paid by
-- then, and of a request paid whole, the rest of it on the day it was marked paid.
create or replace function erp.supplier_invoice_paid(p_supplier_invoice_id uuid, p_by date)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(
           erp.payment_request_parts_paid(r.payment_request_id, p_by)
           + case when r.state = 'paid' and (p_by is null or d.paid_on <= p_by)
                  then r.amount_minor - erp.payment_request_parts_paid(r.payment_request_id, null) else 0 end), 0)::bigint
    from erp.payment_request r
    join erp.payment_request_decision d on d.decision_id = r.as_of_decision_id
   where r.supplier_invoice_id = p_supplier_invoice_id and r.state in ('approved', 'paid');
$$;

-- An approved request with a part standing is not cancelled: money went out against it.
create or replace function erp.payment_request_cancel_keeps_its_parts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.kind = 'request_cancelled' and erp.payment_request_parts_paid(new.payment_request_id, null) > 0 then
    raise exception 'part of this payment request is already paid: void the parts first, or pay the rest'
      using errcode = 'restrict_violation', constraint = 'payment_request_part_paid';
  end if;
  return new;
end;
$$;

create trigger payment_request_cancel_keeps_its_parts
  before insert on erp.payment_request_decision
  for each row execute function erp.payment_request_cancel_keeps_its_parts();

-- ---------------------------------------------------------------------------
-- The write routes
-- ---------------------------------------------------------------------------

-- A part of an approved request: more than nothing, never more than is left, dated not after
-- today nor before its invoice. The part that pays what is left marks the request paid through
-- 0051's route, its decision worked out from the part's id.
create or replace function erp.record_payment_part(
  p_part_id            uuid,
  p_payment_request_id uuid,
  p_amount_minor       bigint,
  p_paid_on            date,
  p_method             text,
  p_reference          text,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns table (paid_minor bigint, left_minor bigint, state text)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  r           erp.payment_request;
  v_round     uuid;
  v_paid      bigint;
  v_invoiced  date;
  v_reference text := nullif(btrim(p_reference), '');
  v_reason    text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_part_id is null then
    raise exception 'a payment part is named by its id'
      using errcode = 'not_null_violation', constraint = 'payment_part_pkey';
  end if;
  if p_method is null or p_method not in ('bank_transfer', 'cheque', 'cash') then
    raise exception 'a payment is made by bank transfer, cheque or cash'
      using errcode = 'check_violation', constraint = 'payment_part_method_is_known';
  end if;
  if v_reference is not null and length(v_reference) > 64 then
    raise exception 'a payment''s reference is at most 64 characters'
      using errcode = 'check_violation', constraint = 'payment_part_reference_is_canonical';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'payment_part_reason_is_canonical';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'a part paid is more than nothing'
      using errcode = 'check_violation', constraint = 'payment_part_more_than_nothing';
  end if;

  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  -- Asked under the request's lock, so a retry overlapping its original waits and is answered as one.
  if exists (select 1 from erp.payment_part x where x.part_id = p_part_id) then
    raise exception 'payment part % is already recorded', p_part_id
      using errcode = 'unique_violation', constraint = 'payment_part_pkey',
            hint = 'A retry of a call that already succeeded. Read the request''s parts to confirm.';
  end if;
  if r.state <> 'approved' then
    raise exception 'this payment request is %: only an approved request is paid', r.state
      using errcode = 'restrict_violation', constraint = 'payment_request_not_approved';
  end if;
  select i.invoice_date into v_invoiced from erp.supplier_invoice i where i.supplier_invoice_id = r.supplier_invoice_id;
  if p_paid_on is null or p_paid_on > erp.payables_today()
     or (v_invoiced is not null and p_paid_on < v_invoiced) then
    raise exception 'a payment is dated, not after today and not before its invoice'
      using errcode = 'check_violation', constraint = 'payment_part_paid_on_is_stated';
  end if;
  v_paid := erp.payment_request_parts_paid(r.payment_request_id, null);
  if p_amount_minor > r.amount_minor - v_paid then
    raise exception 'only % halalas of this payment request are left to pay', r.amount_minor - v_paid
      using errcode = 'restrict_violation', constraint = 'payment_part_more_than_left',
            hint = 'A part is never more than is owed.';
  end if;
  v_round := erp.payment_request_round(r.payment_request_id);

  insert into erp.payment_part (part_id, payment_request_id, round_decision_id, amount_minor, paid_on, method, reference,
                                reason, actor_id, decided_at)
  values (p_part_id, r.payment_request_id, v_round, p_amount_minor, p_paid_on, p_method, v_reference, v_reason,
          p_actor_id, p_decided_at);

  if v_paid + p_amount_minor = r.amount_minor then
    perform erp.mark_payment_request_paid(
      md5('payment_part_paid:' || p_part_id::text)::uuid, r.payment_request_id, p_paid_on, p_method, v_reference,
      coalesce(v_reason, 'Paid in full by its parts'), p_actor_id, p_decided_at);
    return query select r.amount_minor, 0::bigint, 'paid'::text;
  else
    return query select v_paid + p_amount_minor, r.amount_minor - v_paid - p_amount_minor, 'approved'::text;
  end if;
end;
$$;

-- A part voided, saying why, while its request is still approved and the part counts.
create or replace function erp.void_payment_part(
  p_part_id    uuid,
  p_reason     text,
  p_actor_id   uuid,
  p_decided_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p erp.payment_part;
  r erp.payment_request;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_reason is null or length(btrim(p_reason)) = 0 or length(btrim(p_reason)) > 500 then
    raise exception 'a part voided states why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'payment_part_void_reason_is_canonical';
  end if;
  select x.* into p from erp.payment_part x where x.part_id = p_part_id;
  if not found then
    raise exception 'no payment part %', p_part_id
      using errcode = 'no_data_found', constraint = 'payment_part_exists';
  end if;
  select x.* into r from erp.payment_request x where x.payment_request_id = p.payment_request_id for update;
  if exists (select 1 from erp.payment_part_void v where v.part_id = p_part_id) then
    raise exception 'payment part % is already voided', p_part_id
      using errcode = 'unique_violation', constraint = 'payment_part_void_pkey',
            hint = 'A retry of a call that already succeeded.';
  end if;
  if r.state <> 'approved' or p.round_decision_id <> erp.payment_request_round(r.payment_request_id) then
    raise exception 'only a part of a payment still being paid is voided; take back a paid payment instead'
      using errcode = 'restrict_violation', constraint = 'payment_part_still_open';
  end if;
  insert into erp.payment_part_void (part_id, reason, voided_by, decided_at)
  values (p_part_id, btrim(p_reason), p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

-- A request's parts, oldest first, each saying whether it still counts.
create or replace function erp.payment_request_parts(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  part_id uuid, amount_minor bigint, paid_on date, method text, reference text, reason text, actor_id uuid,
  decided_at timestamptz, voided boolean, void_reason text, counts boolean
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
  if not exists (select 1 from erp.payment_request r where r.payment_request_id = p_payment_request_id) then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  return query
  select p.part_id, p.amount_minor, p.paid_on, p.method, p.reference, p.reason, p.actor_id, p.decided_at,
         v.part_id is not null, v.reason,
         v.part_id is null and p.round_decision_id = erp.payment_request_round(p.payment_request_id)
    from erp.payment_part p
    left join erp.payment_part_void v on v.part_id = p.part_id
   where p.payment_request_id = p_payment_request_id
   order by p.seq;
end;
$$;

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_payment_part(uuid, uuid, bigint, date, text, text, text, uuid, timestamptz),
  erp.void_payment_part(uuid, text, uuid, timestamptz),
  erp.payment_request_parts(uuid, uuid)
to erp_app;

alter table erp.payment_part enable row level security;
alter table erp.payment_part force row level security;
create policy erp_read_all on erp.payment_part for select to erp_read using (true);
alter table erp.payment_part_void enable row level security;
alter table erp.payment_part_void force row level security;
create policy erp_read_all on erp.payment_part_void for select to erp_read using (true);

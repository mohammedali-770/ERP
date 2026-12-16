-- 0052 · Payment changes — adjustments to what an invoice costs, and payments taken back, only as the CFO approves
--
-- Requirements: FIN-009 · PRC-004 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0060 · ADR-0061 · ADR-0062 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 5 of the feature-gap plan, its step 4: gap 64. The old payments system let accounts
-- change what an invoice cost — a credit note, a discount, a penalty, an extra charge — each
-- with its reason, but "accounts cannot change amounts, reverse payments or add a new recurring
-- payment on their own. They ask with a reason and the CFO approves or rejects."
--
-- ADR-0060's foundation holds (F1 to F6): whole halalas, every record a decision, nothing that
-- moves money (a payment taken back is a mark taken back; nothing is refunded and no bank is
-- told), organisation-wide, whoever asks does not approve, hidden until Q-20.
--
-- A PAYMENT CHANGE is asked by someone holding write on payment requests (the accountant) with
-- a reason, and approved or rejected by someone holding approve who did not ask (the CFO, alone:
-- the owner, 2026-12-16). It is one of two kinds:
--
--   invoice_adjustment  a credit note, a discount or a penalty takes an amount off what a
--                       matched or approved invoice costs; an extra charge adds one. Approved,
--                       it changes the invoice's AMOUNT TO PAY — its total, plus extra
--                       charges, less the rest — which is what payment requests are raised
--                       against from here on. A reduction never takes the amount to pay below
--                       what the invoice's standing requests already ask: checked when asked,
--                       and again, under the invoice's row lock, when approved.
--   payment_reversal    a request marked paid by mistake is taken back to approved, as if the
--                       mark had not been made, so it is marked paid again correctly or
--                       cancelled. The request's own log records it ('request_unpaid'), by the
--                       person who approved the change.
--
-- The invoice and the request are never rewritten: the invoice keeps its total as printed, and
-- the adjustment sits beside it. A request's amount is still changed only by cancelling it and
-- raising another, which the CFO approves again (0051). A recurring payment, gap 47, will be a
-- third kind in its own step.
--
-- STATES: requested → approved; requested → rejected; requested → cancelled.
--
-- Carried under finance.payment_requests: the same people raise requests, approve them and ask
-- for changes, and the capability is already hidden (F6). No new right.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- A payment taken back: a request goes from paid to approved, by a decision of its own
-- ---------------------------------------------------------------------------

alter table erp.payment_request_decision drop constraint payment_request_decision_kind_is_known;
alter table erp.payment_request_decision add constraint payment_request_decision_kind_is_known
  check (kind in ('request_raised', 'request_approved', 'request_rejected', 'request_cancelled', 'request_paid',
                  'request_unpaid'));
alter table erp.payment_request_decision drop constraint payment_request_decision_shape;
alter table erp.payment_request_decision add constraint payment_request_decision_shape check (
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
      and state = case kind when 'request_approved' then 'approved' when 'request_unpaid' then 'approved'
                            when 'request_rejected' then 'rejected' else 'cancelled' end
  end);

-- A request's state moves forward, but for one step back: paid to approved, which only a
-- payment change approved by the CFO takes (erp.decide_payment_change below).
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
    or (old.state = 'approved' and new.state in ('paid', 'cancelled'))
    or (old.state = 'paid' and new.state = 'approved')) then
    raise exception 'a payment request does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'payment_request_state_moves_forward';
  end if;
  return new;
end;
$$;

-- So a change can name a request and the invoice it pays together, and never another's.
alter table erp.payment_request
  add constraint payment_request_of_its_invoice unique (payment_request_id, supplier_invoice_id);

-- ---------------------------------------------------------------------------
-- The decision log (F2)
-- ---------------------------------------------------------------------------

create table erp.payment_change_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint payment_change_decision_seq_key unique,
  kind                 text        not null
    constraint payment_change_decision_kind_is_known
    check (kind in ('change_requested', 'change_approved', 'change_rejected', 'change_cancelled')),
  payment_change_id    uuid        not null,
  state                text        not null
    constraint payment_change_state_is_known check (state in ('requested', 'approved', 'rejected', 'cancelled')),
  -- THE CHANGE AS ASKED, on the request alone.
  change_kind          text        constraint payment_change_kind_is_known
                                     check (change_kind in ('invoice_adjustment', 'payment_reversal')),
  supplier_invoice_id  uuid        constraint payment_change_decision_invoice_exists
                                     references erp.supplier_invoice (supplier_invoice_id) on delete no action,
  adjustment           text        constraint payment_change_adjustment_is_known
                                     check (adjustment in ('credit_note', 'discount', 'penalty', 'extra_charge')),
  amount_minor         bigint      constraint payment_change_amount_is_minor_units
                                     check (amount_minor between 1 and 2000000000000000),
  payment_request_id   uuid        constraint payment_change_decision_request_exists
                                     references erp.payment_request (payment_request_id) on delete no action,
  reason               text        not null constraint payment_change_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id             uuid        not null constraint payment_change_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint payment_change_decision_shape check (
    case kind
      when 'change_requested' then
        state = 'requested' and supplier_invoice_id is not null and case change_kind
          when 'invoice_adjustment' then adjustment is not null and amount_minor is not null and payment_request_id is null
          when 'payment_reversal' then adjustment is null and amount_minor is null and payment_request_id is not null
          else false end
      else
        change_kind is null and supplier_invoice_id is null and adjustment is null and amount_minor is null
        and payment_request_id is null
        and state = case kind when 'change_approved' then 'approved' when 'change_rejected' then 'rejected'
                              else 'cancelled' end
    end),
  constraint payment_change_decision_about unique (decision_id, payment_change_id),
  constraint payment_change_decision_kind_about unique (decision_id, payment_change_id, kind)
);

comment on table erp.payment_change_decision is
  'Append-only record of every payment change decision (FIN-009, PRC-004, ADR-0062): asked — an invoice adjustment with its amount, or a payment taken back — approved, rejected or cancelled; who, when, why.';

create unique index payment_change_requested_once on erp.payment_change_decision (payment_change_id)
  where kind = 'change_requested';
create index ix_payment_change_decision_change on erp.payment_change_decision (payment_change_id, seq);

create or replace function erp.payment_change_log_is_append_only()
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
          hint = 'Record a further decision. Who changed what an invoice costs, and who approved it, is not unmade by deleting the record of it.';
end;
$$;

create trigger payment_change_decision_append_only
  before update or delete or truncate on erp.payment_change_decision
  for each statement
  execute function erp.payment_change_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The change (I-8) — fixed facts from its request, and the state its latest decision put in force
-- ---------------------------------------------------------------------------

create table erp.payment_change (
  payment_change_id    uuid        primary key,
  change_kind          text        not null,
  supplier_invoice_id  uuid        not null constraint payment_change_invoice_exists
                                     references erp.supplier_invoice (supplier_invoice_id) on delete no action,
  adjustment           text,
  amount_minor         bigint,
  payment_request_id   uuid,
  requested_by         uuid        not null constraint payment_change_requested_by_a_person
                                     references erp.person (person_id) on delete no action,
  requested_at         timestamptz not null,
  requested_decision_id uuid       not null,
  requested_kind       text        not null default 'change_requested'
    constraint payment_change_requested_kind check (requested_kind = 'change_requested'),
  state                text        not null,
  as_of_decision_id    uuid        not null constraint payment_change_as_of_decision_id_fkey
                                     references erp.payment_change_decision (decision_id),
  updated_at           timestamptz not null default now(),
  -- A payment taken back names its request and the invoice that request pays, never another's.
  constraint payment_change_of_its_requests_invoice foreign key (payment_request_id, supplier_invoice_id)
    references erp.payment_request (payment_request_id, supplier_invoice_id),
  constraint payment_change_stamp_is_its_decision foreign key (as_of_decision_id, payment_change_id)
    references erp.payment_change_decision (decision_id, payment_change_id),
  constraint payment_change_requested_by_its_request foreign key (requested_decision_id, payment_change_id, requested_kind)
    references erp.payment_change_decision (decision_id, payment_change_id, kind)
);

comment on table erp.payment_change is
  'A change to what a supplier invoice costs, or a payment taken back (FIN-009, PRC-004, ADR-0062): as asked — fixed for good — and in the state its latest decision put in force. Cancelled or rejected, never deleted.';

create index ix_payment_change_invoice on erp.payment_change (supplier_invoice_id);
create index ix_payment_change_request on erp.payment_change (payment_request_id) where payment_request_id is not null;
create index ix_payment_change_state on erp.payment_change (state);
-- One payment taken back asked at a time.
create unique index payment_change_reversal_once on erp.payment_change (payment_request_id)
  where change_kind = 'payment_reversal' and state = 'requested';

create or replace function erp.payment_change_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a change is cancelled or rejected, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a payment change is never deleted: it is cancelled or rejected, by a decision'
      using errcode = 'restrict_violation', constraint = 'payment_change_never_deleted';
  end if;
  if (new.payment_change_id, new.change_kind, new.supplier_invoice_id, new.adjustment, new.amount_minor,
      new.payment_request_id, new.requested_by, new.requested_at, new.requested_decision_id, new.requested_kind)
     is distinct from
     (old.payment_change_id, old.change_kind, old.supplier_invoice_id, old.adjustment, old.amount_minor,
      old.payment_request_id, old.requested_by, old.requested_at, old.requested_decision_id, old.requested_kind) then
    raise exception 'a payment change is fixed as asked: cancel it and ask again'
      using errcode = 'restrict_violation', constraint = 'payment_change_fixed';
  end if;
  if new.state <> old.state and not (old.state = 'requested' and new.state in ('approved', 'rejected', 'cancelled')) then
    raise exception 'a payment change does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'payment_change_state_moves_forward';
  end if;
  return new;
end;
$$;

create trigger payment_change_is_fixed
  before update or delete on erp.payment_change
  for each row
  execute function erp.payment_change_is_fixed();
create trigger payment_change_never_truncated
  before truncate on erp.payment_change
  for each statement
  execute function erp.payment_change_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_payment_change_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.payment_change_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.payment_change_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'payment_change_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_payment_change() to confirm.';
  end if;
end;
$$;

-- What an adjustment does to the amount to pay: an extra charge adds, the rest take off.
create or replace function erp.payment_adjustment_signed(p_adjustment text, p_amount_minor bigint)
returns bigint
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_adjustment = 'extra_charge' then p_amount_minor else -p_amount_minor end;
$$;

-- An invoice's amount to pay, in halalas: its total as printed, with its approved adjustments.
create or replace function erp.supplier_invoice_payable(p_supplier_invoice_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select i.total_minor + coalesce((
           select sum(erp.payment_adjustment_signed(c.adjustment, c.amount_minor))
             from erp.payment_change c
            where c.supplier_invoice_id = i.supplier_invoice_id and c.change_kind = 'invoice_adjustment'
              and c.state = 'approved'), 0)::bigint
    from erp.supplier_invoice i
   where i.supplier_invoice_id = p_supplier_invoice_id;
$$;

-- An adjustment that the invoice can take now: the invoice is matched or approved, a reduction
-- leaves at least what its standing requests ask, and an increase stays within any invoice's
-- bound. Called with the invoice's row locked, when asked and again when approved.
create or replace function erp.assert_payment_adjustment_fits(
  i              erp.supplier_invoice,
  p_adjustment   text,
  p_amount_minor bigint
)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_payable   bigint := erp.supplier_invoice_payable(i.supplier_invoice_id);
  v_requested bigint := erp.supplier_invoice_requested(i.supplier_invoice_id);
begin
  if i.state not in ('matched', 'approved') then
    raise exception 'supplier invoice % is %: only a matched or approved invoice is adjusted', i.number, i.state
      using errcode = 'restrict_violation', constraint = 'payment_change_invoice_not_payable';
  end if;
  if p_adjustment = 'extra_charge' then
    if v_payable + p_amount_minor > 2000000000000000 then
      raise exception 'supplier invoice % would cost more than any one invoice may', i.number
        using errcode = 'check_violation', constraint = 'payment_change_amount_is_minor_units';
    end if;
  elsif p_amount_minor > v_payable - v_requested then
    raise exception 'supplier invoice % has % halalas not yet asked for, so % cannot come off it',
                    i.number, v_payable - v_requested, p_amount_minor
      using errcode = 'restrict_violation', constraint = 'payment_change_more_than_left',
            hint = 'Cancel a payment request first, or ask for less.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- What 0051 reads with the amount to pay in place of the total
-- ---------------------------------------------------------------------------

-- A request asks for up to what the invoice's standing requests leave of its amount to pay.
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

  -- The invoice, under its row lock: another request, an adjustment approved, or a void, waits.
  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
  if i.state not in ('matched', 'approved') then
    raise exception 'supplier invoice % is %: only a matched or approved invoice is paid', i.number, i.state
      using errcode = 'restrict_violation', constraint = 'payment_request_invoice_not_payable';
  end if;
  v_left := erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id);
  if p_amount_minor is null or p_amount_minor < 1 then
    raise exception 'a payment request is for a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'payment_request_amount_is_minor_units';
  end if;
  if p_amount_minor > v_left then
    raise exception 'supplier invoice % has % halalas left to request, not %', i.number, v_left, p_amount_minor
      using errcode = 'restrict_violation', constraint = 'payment_request_more_than_left',
            hint = 'What is left is the invoice''s amount to pay — its total with its approved adjustments — less its requests requested, approved or paid.';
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

-- The invoices a request may be raised for. total_minor stays the invoice's total as printed;
-- left_minor is what its amount to pay leaves after its standing requests.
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
         i.due_date, i.currency, i.total_minor, q.requested, q.payable - q.requested, i.state
    from erp.supplier_invoice i
    join erp.supplier s on s.supplier_id = i.supplier_id
    cross join lateral (select erp.supplier_invoice_requested(i.supplier_invoice_id) as requested,
                               erp.supplier_invoice_payable(i.supplier_invoice_id) as payable) q
   where i.state in ('matched', 'approved') and q.payable > q.requested
   order by i.due_date, i.number;
end;
$$;

-- The requests, newest first. A request paid, taken back and paid again shows its standing
-- payment's day; one taken back shows none.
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
         case when r.state = 'paid' then (select p.paid_on from erp.payment_request_decision p
                                           where p.decision_id = r.as_of_decision_id) end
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

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A change asked, with its reason: an adjustment to a matched or approved invoice, or a paid
-- request taken back.
create or replace function erp.request_payment_change(
  p_decision_id         uuid,
  p_payment_change_id   uuid,
  p_change_kind         text,
  p_supplier_invoice_id uuid,
  p_adjustment          text,
  p_amount_minor        bigint,
  p_payment_request_id  uuid,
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
  i erp.supplier_invoice;
  r erp.payment_request;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_change_decision_is_new(p_decision_id);

  if p_payment_change_id is null then
    raise exception 'a payment change is named by its id'
      using errcode = 'not_null_violation', constraint = 'payment_change_pkey';
  end if;
  if exists (select 1 from erp.payment_change x where x.payment_change_id = p_payment_change_id) then
    raise exception 'payment change % is already asked', p_payment_change_id
      using errcode = 'unique_violation', constraint = 'payment_change_requested_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a payment change says why'
      using errcode = 'check_violation', constraint = 'payment_change_reason_is_stated';
  end if;

  if p_change_kind = 'invoice_adjustment' then
    if p_adjustment is null or p_adjustment not in ('credit_note', 'discount', 'penalty', 'extra_charge') then
      raise exception 'an adjustment is a credit note, a discount, a penalty or an extra charge'
        using errcode = 'check_violation', constraint = 'payment_change_adjustment_is_known';
    end if;
    if p_amount_minor is null or p_amount_minor not between 1 and 2000000000000000 then
      raise exception 'an adjustment is a whole number of halalas, more than nothing'
        using errcode = 'check_violation', constraint = 'payment_change_amount_is_minor_units';
    end if;
    if p_payment_request_id is not null then
      raise exception 'an adjustment is to an invoice, and names no payment request'
        using errcode = 'check_violation', constraint = 'payment_change_decision_shape';
    end if;
    select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
    if not found then
      raise exception 'no supplier invoice %', p_supplier_invoice_id
        using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
    end if;
    perform erp.assert_payment_adjustment_fits(i, p_adjustment, p_amount_minor);
  elsif p_change_kind = 'payment_reversal' then
    if p_adjustment is not null or p_amount_minor is not null or p_supplier_invoice_id is not null then
      raise exception 'a payment taken back names its request, and no invoice, adjustment or amount'
        using errcode = 'check_violation', constraint = 'payment_change_decision_shape';
    end if;
    select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
    if not found then
      raise exception 'no payment request %', p_payment_request_id
        using errcode = 'no_data_found', constraint = 'payment_request_exists';
    end if;
    if r.state <> 'paid' then
      raise exception 'this payment request is %: only a paid request is taken back', r.state
        using errcode = 'restrict_violation', constraint = 'payment_change_request_not_paid';
    end if;
    if exists (select 1 from erp.payment_change c
                where c.payment_request_id = r.payment_request_id and c.change_kind = 'payment_reversal'
                  and c.state = 'requested') then
      raise exception 'taking this payment back is already asked'
        using errcode = 'unique_violation', constraint = 'payment_change_reversal_once';
    end if;
  else
    raise exception 'a payment change is an invoice adjustment or a payment taken back'
      using errcode = 'check_violation', constraint = 'payment_change_kind_is_known';
  end if;

  insert into erp.payment_change_decision (
    decision_id, kind, payment_change_id, state, change_kind, supplier_invoice_id, adjustment, amount_minor,
    payment_request_id, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'change_requested', p_payment_change_id, 'requested', p_change_kind,
    coalesce(i.supplier_invoice_id, r.supplier_invoice_id), p_adjustment, p_amount_minor, r.payment_request_id,
    btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.payment_change (
    payment_change_id, change_kind, supplier_invoice_id, adjustment, amount_minor, payment_request_id, requested_by,
    requested_at, requested_decision_id, state, as_of_decision_id
  ) select d.payment_change_id, d.change_kind, d.supplier_invoice_id, d.adjustment, d.amount_minor,
           d.payment_request_id, d.actor_id, d.decided_at, d.decision_id, 'requested', d.decision_id
      from erp.payment_change_decision d where d.decision_id = p_decision_id;
end;
$$;

-- A change asked approved or rejected by someone holding approve who did not ask it — the CFO
-- (PRC-004, F5) — or cancelled by someone holding write. Approved, it takes effect at once:
-- an adjustment counts in the invoice's amount to pay, checked again under the invoice's row
-- lock; a payment taken back returns its request to approved, in the request's own log.
create or replace function erp.decide_payment_change(
  p_decision_id       uuid,
  p_payment_change_id uuid,
  p_kind              text,
  p_reason            text,
  p_actor_id          uuid,
  p_decided_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c       erp.payment_change;
  i       erp.supplier_invoice;
  v_state text;
begin
  if p_kind is null or p_kind not in ('change_approved', 'change_rejected', 'change_cancelled') then
    raise exception 'a payment change is approved, rejected or cancelled'
      using errcode = 'check_violation', constraint = 'payment_change_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind = 'change_cancelled' then 'write' else 'approve' end, null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_change_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a decision about a payment change states why'
      using errcode = 'check_violation', constraint = 'payment_change_reason_is_stated';
  end if;

  select x.* into c from erp.payment_change x where x.payment_change_id = p_payment_change_id;
  if not found then
    raise exception 'no payment change %', p_payment_change_id
      using errcode = 'no_data_found', constraint = 'payment_change_exists';
  end if;
  -- The invoice first, as a request raised takes it, then the change: an approval and a
  -- request raised over one invoice are one after the other.
  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = c.supplier_invoice_id for update;
  select x.* into c from erp.payment_change x where x.payment_change_id = p_payment_change_id for update;

  if c.state <> 'requested' then
    raise exception 'this payment change is %, not waiting for a decision', c.state
      using errcode = 'restrict_violation', constraint = 'payment_change_not_requested';
  end if;
  if p_kind in ('change_approved', 'change_rejected') and c.requested_by = p_actor_id then
    raise exception 'you asked for this payment change: someone else approves or rejects it'
      using errcode = 'restrict_violation', constraint = 'payment_change_self_approval',
            hint = 'To withdraw your own change, cancel it.';
  end if;

  if p_kind = 'change_approved' then
    if c.change_kind = 'invoice_adjustment' then
      perform erp.assert_payment_adjustment_fits(i, c.adjustment, c.amount_minor);
    else
      perform 1 from erp.payment_request x where x.payment_request_id = c.payment_request_id for update;
      -- Nothing else takes a paid request anywhere, so it is still paid; the request's guard
      -- would refuse it if not.
      insert into erp.payment_request_decision (decision_id, kind, payment_request_id, state, reason, actor_id, decided_at)
      values (p_decision_id, 'request_unpaid', c.payment_request_id, 'approved', btrim(p_reason), p_actor_id, p_decided_at);
      update erp.payment_request
         set state = 'approved', as_of_decision_id = p_decision_id, updated_at = now()
       where payment_request_id = c.payment_request_id;
    end if;
  end if;

  v_state := case p_kind when 'change_approved' then 'approved' when 'change_rejected' then 'rejected' else 'cancelled' end;
  insert into erp.payment_change_decision (decision_id, kind, payment_change_id, state, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, c.payment_change_id, v_state, btrim(p_reason), p_actor_id, p_decided_at);
  update erp.payment_change
     set state = v_state, as_of_decision_id = p_decision_id, updated_at = now()
   where payment_change_id = c.payment_change_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- The changes, newest first, filtered by state and by invoice where given. Paged by seq.
create or replace function erp.payment_changes(
  p_actor_id            uuid,
  p_state               text,
  p_supplier_invoice_id uuid,
  p_before_seq          bigint,
  p_limit               integer
)
returns table (
  payment_change_id uuid, seq bigint, change_kind text, supplier_invoice_id uuid, invoice_number text,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text, currency text,
  adjustment text, amount_minor bigint, payment_request_id uuid, state text, requested_by uuid,
  requested_at timestamptz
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
  if p_state is not null and p_state not in ('requested', 'approved', 'rejected', 'cancelled') then
    raise exception 'a payment change is requested, approved, rejected or cancelled'
      using errcode = 'invalid_parameter_value', constraint = 'payment_change_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 payment changes'
      using errcode = 'invalid_parameter_value', constraint = 'payment_change_page';
  end if;

  return query
  select c.payment_change_id, d.seq, c.change_kind, i.supplier_invoice_id, i.number, s.supplier_id, s.code::text,
         s.name_en, s.name_ar, i.currency, c.adjustment, c.amount_minor, c.payment_request_id, c.state,
         c.requested_by, c.requested_at
    from erp.payment_change c
    join erp.payment_change_decision d on d.decision_id = c.requested_decision_id
    join erp.supplier_invoice i on i.supplier_invoice_id = c.supplier_invoice_id
    join erp.supplier s on s.supplier_id = i.supplier_id
   where (p_state is null or c.state = p_state)
     and (p_supplier_invoice_id is null or c.supplier_invoice_id = p_supplier_invoice_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- One change, whole: the invoice it is about, with its total, its amount to pay and what its
-- standing requests ask; the request it takes back, where it is one; and every decision about it.
create or replace function erp.get_payment_change(p_actor_id uuid, p_payment_change_id uuid)
returns table (
  payment_change_id uuid, change_kind text, supplier_invoice_id uuid, invoice_number text, supplier_id uuid,
  supplier_code text, supplier_name_en text, supplier_name_ar text, currency text, invoice_total_minor bigint,
  invoice_payable_minor bigint, invoice_requested_minor bigint, adjustment text, amount_minor bigint,
  payment_request_id uuid, payment_request_amount_minor bigint, payment_request_state text, state text,
  requested_by uuid, requested_at timestamptz, as_of_decision_id uuid, history jsonb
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
  select c.payment_change_id, c.change_kind, i.supplier_invoice_id, i.number, s.supplier_id, s.code::text,
         s.name_en, s.name_ar, i.currency, i.total_minor, erp.supplier_invoice_payable(i.supplier_invoice_id),
         erp.supplier_invoice_requested(i.supplier_invoice_id), c.adjustment, c.amount_minor, c.payment_request_id,
         r.amount_minor, r.state, c.state, c.requested_by, c.requested_at, c.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_change_decision d where d.payment_change_id = c.payment_change_id)
    from erp.payment_change c
    join erp.supplier_invoice i on i.supplier_invoice_id = c.supplier_invoice_id
    join erp.supplier s on s.supplier_id = i.supplier_id
    left join erp.payment_request r on r.payment_request_id = c.payment_request_id
   where c.payment_change_id = p_payment_change_id;
  if not found then
    raise exception 'no payment change %', p_payment_change_id
      using errcode = 'no_data_found', constraint = 'payment_change_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.request_payment_change(uuid, uuid, text, uuid, text, bigint, uuid, text, uuid, timestamptz),
  erp.decide_payment_change(uuid, uuid, text, text, uuid, timestamptz),
  erp.payment_changes(uuid, text, uuid, bigint, integer),
  erp.get_payment_change(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['payment_change_decision', 'payment_change'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

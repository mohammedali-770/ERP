-- 0055 · Recurring payments — rent and the like, raising a payment request on each due day — and the payables calendar
--
-- Requirements: FIN-009 · PRC-004 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0060 · ADR-0061 · ADR-0062 · ADR-0065 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 5 of the feature-gap plan, its step 5, first part: gap 73, the payables calendar and
-- recurring and due payments. The warehouse kept rent, subscriptions and other standing
-- payments in a spreadsheet beside it; nothing reminded anyone that one was due, and nothing
-- showed in one place what falls due when.
--
-- HOW A RECURRING PAYMENT BECOMES PAYABLE (the owner, 2026-12-17 on a card): on its due day it
-- raises a payment request BY ITSELF, with no supplier invoice, and the CFO approves each one as
-- any other request (0051). Nothing is paid by the ERP (F3): an approved request is still marked
-- paid by hand.
--
-- ADR-0060's foundation holds (F1 to F6): whole halalas, every record a decision, nothing that
-- moves money, organisation-wide, whoever raises does not approve, hidden until Q-20. No new
-- capability: a recurring payment is set under finance.payment_requests' write and read under
-- its read, as payment changes are (0052).
--
-- A RECURRING PAYMENT is paid to a supplier (a landlord is registered as a supplier, so a
-- statement, a request and the calendar name it as every other payee), for a fixed amount, every
-- 1 to 12 months from the day it next falls due, until an optional last day. Each decision row
-- states the whole recurring payment as it then stood, as maintenance schedules do (0102).
--
-- THE SWEEP (§1). Due days arrive with the calendar, not with a write, so the payables reads
-- sweep first, under a lock they only try, as the bell sweeps lots (0030) and maintenance its
-- schedules (0102): no timer, no pg_cron. Each occurrence due by today in Riyadh raises ONE
-- payment request — a missed month is still owed, so two months unread raise two — requested by
-- whoever last set the recurring payment, for its amount, to be paid by its due day. A request
-- is raised once per occurrence: unique on the recurring payment and the day.
--
-- WHAT A REQUEST STANDS ON (§2). 0051 tied a request to one invoice. A request now stands on
-- exactly one of an invoice or an occurrence of a recurring payment; every route and read that
-- joined the invoice is widened here to an outer join, and a payment taken back (0052) may name
-- a request with no invoice. The repeat check (0053) answers nothing for a request with no
-- invoice; an occurrence cannot repeat, since each is raised once.
--
-- THE CALENDAR (§3) is a read: within two stated days, what falls due — invoices still to
-- request by their due day, requests not yet paid by their day to pay, and occurrences of
-- recurring payments not yet raised — soonest first.

-- ---------------------------------------------------------------------------
-- The decision log (F2)
-- ---------------------------------------------------------------------------

create table erp.recurring_payment_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005), for a recurring payment set or retired; a
  -- sweep's own raise is minted here.
  decision_id           uuid        primary key,
  seq                   bigint      generated always as identity constraint recurring_payment_decision_seq_key unique,
  kind                  text        not null
    constraint recurring_payment_decision_kind_is_known
    check (kind in ('recurring_set', 'recurring_raised', 'recurring_retired')),
  recurring_payment_id  uuid        not null,
  -- THE RECURRING PAYMENT AS IT STANDS after this decision, on every row.
  supplier_id           uuid        not null constraint recurring_payment_decision_supplier_exists
                                      references erp.supplier (supplier_id) on delete no action,
  title                 text        not null constraint recurring_payment_title_is_canonical
                                      check (title = btrim(title) and length(title) between 1 and 120),
  currency              text        not null constraint recurring_payment_currency_is_known check (currency = 'SAR'),
  amount_minor          bigint      not null constraint recurring_payment_amount_is_minor_units
                                      check (amount_minor between 1 and 2000000000000000),
  every_months          integer     not null constraint recurring_payment_every_months_in_range
                                      check (every_months between 1 and 12),
  -- The day its occurrences are counted from, and the next one not yet raised: starts_on moved
  -- on by whole periods, so 31 January monthly falls on 28 February and again on 31 March.
  starts_on             date        not null,
  next_due              date        not null constraint recurring_payment_next_due_from_its_start
                                      check (next_due >= starts_on),
  ends_on               date        constraint recurring_payment_ends_after_it_starts check (ends_on >= starts_on),
  status                text        not null constraint recurring_payment_status_is_known
                                      check (status in ('active', 'retired')),
  -- Whoever last set it: a request it raises is raised by them.
  set_by                uuid        not null constraint recurring_payment_decision_set_by_a_person
                                      references erp.person (person_id) on delete no action,
  -- On a raise: the request and the day it was due.
  payment_request_id    uuid,
  raised_for            date,
  reason                text        constraint recurring_payment_reason_is_canonical
                                      check (length(btrim(reason)) between 1 and 500),
  actor_id              uuid        not null constraint recurring_payment_decision_actor_is_a_person
                                      references erp.person (person_id) on delete no action,
  decided_at            timestamptz not null,
  recorded_at           timestamptz not null default now(),
  constraint recurring_payment_decision_shape check (
    case kind
      when 'recurring_set' then
        status = 'active' and payment_request_id is null and raised_for is null and set_by = actor_id
      when 'recurring_raised' then
        status = 'active' and payment_request_id is not null and raised_for is not null and reason is null
        and next_due > raised_for and actor_id = set_by
      else
        status = 'retired' and payment_request_id is null and raised_for is null and reason is not null
    end),
  constraint recurring_payment_decision_about unique (decision_id, recurring_payment_id)
);

comment on table erp.recurring_payment_decision is
  'Append-only record of every recurring payment decision (FIN-009, ADR-0065): set — to whom, what for, how much, how often, from when and until when — a payment request raised for an occurrence, or retired; who, when, why. Each row states the whole recurring payment as it then stood.';

create index ix_recurring_payment_decision_payment on erp.recurring_payment_decision (recurring_payment_id, seq);
create unique index recurring_payment_raises_a_request_once on erp.recurring_payment_decision (payment_request_id)
  where payment_request_id is not null;

create or replace function erp.recurring_payment_log_is_append_only()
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
          hint = 'Record a further decision. Who set a standing payment, for how much, and what it raised is not unmade by deleting the record of it.';
end;
$$;

create trigger recurring_payment_decision_append_only
  before update or delete or truncate on erp.recurring_payment_decision
  for each statement
  execute function erp.recurring_payment_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The recurring payment (I-8) — as its latest decision states it
-- ---------------------------------------------------------------------------

create table erp.recurring_payment (
  recurring_payment_id  uuid        primary key,
  supplier_id           uuid        not null constraint recurring_payment_supplier_exists
                                      references erp.supplier (supplier_id) on delete no action,
  title                 text        not null,
  currency              text        not null,
  amount_minor          bigint      not null,
  every_months          integer     not null,
  starts_on             date        not null,
  next_due              date        not null,
  ends_on               date,
  status                text        not null,
  set_by                uuid        not null constraint recurring_payment_set_by_a_person
                                      references erp.person (person_id) on delete no action,
  as_of_decision_id     uuid        not null constraint recurring_payment_as_of_decision_id_fkey
                                      references erp.recurring_payment_decision (decision_id),
  updated_at            timestamptz not null default now(),
  constraint recurring_payment_stamp_is_its_decision foreign key (as_of_decision_id, recurring_payment_id)
    references erp.recurring_payment_decision (decision_id, recurring_payment_id),
  -- So a request can name the recurring payment and its supplier together, and never another's.
  constraint recurring_payment_of_its_supplier unique (recurring_payment_id, supplier_id)
);

comment on table erp.recurring_payment is
  'A recurring payment (FIN-009, ADR-0065) as its latest decision states it: to one supplier for good, a fixed amount every 1 to 12 months, the next day it falls due and an optional last day. Retired, never deleted.';

create index ix_recurring_payment_due on erp.recurring_payment (status, next_due);

create or replace function erp.recurring_payment_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a recurring payment is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a recurring payment is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_never_deleted';
  end if;
  if new.recurring_payment_id is distinct from old.recurring_payment_id
     or new.supplier_id is distinct from old.supplier_id
     or new.currency is distinct from old.currency then
    raise exception 'a recurring payment stays its supplier''s: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired recurring payment stays retired'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger recurring_payment_is_kept
  before update or delete on erp.recurring_payment
  for each row
  execute function erp.recurring_payment_is_kept();
create trigger recurring_payment_never_truncated
  before truncate on erp.recurring_payment
  for each statement
  execute function erp.recurring_payment_is_kept();

-- ---------------------------------------------------------------------------
-- A payment request stands on an invoice OR on an occurrence of a recurring payment (§2)
-- ---------------------------------------------------------------------------

alter table erp.payment_request_decision
  add column recurring_payment_id uuid constraint payment_request_decision_recurring_payment_exists
    references erp.recurring_payment (recurring_payment_id) on delete no action,
  add column due_on date;

alter table erp.payment_request_decision drop constraint payment_request_decision_shape;
alter table erp.payment_request_decision add constraint payment_request_decision_shape check (
  case kind
    when 'request_raised' then
      state = 'requested' and supplier_id is not null and currency is not null
      and amount_minor is not null and pay_by is not null and paid_on is null and method is null and reference is null
      and ((supplier_invoice_id is not null and recurring_payment_id is null and due_on is null)
        or (supplier_invoice_id is null and recurring_payment_id is not null and due_on is not null and pay_by = due_on))
    when 'request_paid' then
      state = 'paid' and supplier_invoice_id is null and supplier_id is null and currency is null
      and amount_minor is null and pay_by is null and paid_on is not null and method is not null
      and recurring_payment_id is null and due_on is null
    else
      supplier_invoice_id is null and supplier_id is null and currency is null and amount_minor is null
      and pay_by is null and paid_on is null and method is null and reference is null
      and recurring_payment_id is null and due_on is null
      and state = case kind when 'request_approved' then 'approved' when 'request_unpaid' then 'approved'
                            when 'request_rejected' then 'rejected' else 'cancelled' end
  end);

alter table erp.payment_request
  alter column supplier_invoice_id drop not null,
  add column recurring_payment_id uuid,
  add column due_on date,
  add constraint payment_request_stands_on_one check (
    (supplier_invoice_id is not null and recurring_payment_id is null and due_on is null)
    or (supplier_invoice_id is null and recurring_payment_id is not null and due_on is not null)),
  -- The recurring payment's own supplier: a request can never name another.
  add constraint payment_request_of_its_recurring_payments_supplier foreign key (recurring_payment_id, supplier_id)
    references erp.recurring_payment (recurring_payment_id, supplier_id);

-- One request for each occurrence, whatever becomes of it: a cancelled rent is not raised again.
create unique index payment_request_once_per_occurrence on erp.payment_request (recurring_payment_id, due_on)
  where recurring_payment_id is not null;

comment on table erp.payment_request is
  'A request to pay one supplier invoice, or one occurrence of a recurring payment (FIN-009, PRC-004, ADR-0061, ADR-0065): as raised — fixed for good — and in the state its latest decision put in force. Cancelled or rejected, never deleted.';

-- 0052's guard, with what a request now stands on among what is fixed.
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
  if (new.payment_request_id, new.supplier_invoice_id, new.recurring_payment_id, new.due_on, new.supplier_id,
      new.currency, new.amount_minor, new.pay_by, new.requested_by, new.requested_at, new.raised_decision_id,
      new.raised_kind)
     is distinct from
     (old.payment_request_id, old.supplier_invoice_id, old.recurring_payment_id, old.due_on, old.supplier_id,
      old.currency, old.amount_minor, old.pay_by, old.requested_by, old.requested_at, old.raised_decision_id,
      old.raised_kind) then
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

-- A payment taken back (0052) names its request, and the invoice that request pays where it pays
-- one: a recurring payment's request pays none.
alter table erp.payment_change_decision drop constraint payment_change_decision_shape;
alter table erp.payment_change_decision add constraint payment_change_decision_shape check (
  case kind
    when 'change_requested' then
      state = 'requested' and case change_kind
        when 'invoice_adjustment' then supplier_invoice_id is not null and adjustment is not null
                                       and amount_minor is not null and payment_request_id is null
        when 'payment_reversal' then adjustment is null and amount_minor is null and payment_request_id is not null
        else false end
    else
      change_kind is null and supplier_invoice_id is null and adjustment is null and amount_minor is null
      and payment_request_id is null
      and state = case kind when 'change_approved' then 'approved' when 'change_rejected' then 'rejected'
                            else 'cancelled' end
  end);

alter table erp.payment_change
  alter column supplier_invoice_id drop not null,
  add constraint payment_change_invoice_unless_a_reversal check (
    supplier_invoice_id is not null or change_kind = 'payment_reversal');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_recurring_payment_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.recurring_payment_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.recurring_payment_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'recurring_payment_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_recurring_payment() to confirm.';
  end if;
end;
$$;

-- Today in Riyadh: a due day is a calendar day, never the server's UTC one.
create or replace function erp.payables_today()
returns date
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (now() at time zone 'Asia/Riyadh')::date;
$$;

-- The first occurrence after p_after: p_starts_on moved on by whole periods of p_every months,
-- each counted from p_starts_on so the day of the month never drifts.
create or replace function erp.recurring_payment_next_after(p_starts_on date, p_every integer, p_after date)
returns date
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_n integer;
begin
  if p_starts_on > p_after then
    return p_starts_on;
  end if;
  v_n := greatest(((extract(year from p_after)::integer - extract(year from p_starts_on)::integer) * 12
                   + extract(month from p_after)::integer - extract(month from p_starts_on)::integer) / p_every, 0);
  while (p_starts_on + make_interval(months => v_n * p_every))::date <= p_after loop
    v_n := v_n + 1;
  end loop;
  return (p_starts_on + make_interval(months => v_n * p_every))::date;
end;
$$;

-- ---------------------------------------------------------------------------
-- The sweep (§1) — granted to nobody; the payables reads call it
-- ---------------------------------------------------------------------------

-- Every occurrence of an active recurring payment due by today in Riyadh, and not after its last
-- day, raises one payment request — requested by whoever last set it, for its amount, to be paid
-- by its due day — and the recurring payment moves to its next occurrence. Answers how many
-- requests it raised: none when another sweep is in flight.
create or replace function erp.sweep_recurring_payments()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p       erp.recurring_payment;
  v_today date := erp.payables_today();
  v_due   date;
  v_next  date;
  v_req   uuid;
  v_rd    uuid;
  v_pd    uuid;
  v_made  integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.recurring_payment_sweep', 0)) then
    return 0;
  end if;

  for p in
    select x.*
      from erp.recurring_payment x
     where x.status = 'active' and x.next_due <= v_today and (x.ends_on is null or x.next_due <= x.ends_on)
     order by x.next_due, x.recurring_payment_id
       for update
  loop
    v_due := p.next_due;
    while v_due <= v_today and (p.ends_on is null or v_due <= p.ends_on) loop
      v_req := gen_random_uuid();
      v_rd := gen_random_uuid();
      v_pd := gen_random_uuid();
      v_next := erp.recurring_payment_next_after(p.starts_on, p.every_months, v_due);

      insert into erp.payment_request_decision (
        decision_id, kind, payment_request_id, state, recurring_payment_id, due_on, supplier_id, currency,
        amount_minor, pay_by, reason, actor_id, decided_at
      ) values (
        v_rd, 'request_raised', v_req, 'requested', p.recurring_payment_id, v_due, p.supplier_id, p.currency,
        p.amount_minor, v_due, p.title, p.set_by, now()
      );
      insert into erp.payment_request (
        payment_request_id, recurring_payment_id, due_on, supplier_id, currency, amount_minor, pay_by, requested_by,
        requested_at, raised_decision_id, state, as_of_decision_id
      ) values (
        v_req, p.recurring_payment_id, v_due, p.supplier_id, p.currency, p.amount_minor, v_due, p.set_by, now(),
        v_rd, 'requested', v_rd
      );

      insert into erp.recurring_payment_decision (
        decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
        next_due, ends_on, status, set_by, payment_request_id, raised_for, actor_id, decided_at
      ) values (
        v_pd, 'recurring_raised', p.recurring_payment_id, p.supplier_id, p.title, p.currency, p.amount_minor,
        p.every_months, p.starts_on, v_next, p.ends_on, 'active', p.set_by, v_req, v_due, p.set_by, now()
      );
      update erp.recurring_payment
         set next_due = v_next, as_of_decision_id = v_pd, updated_at = now()
       where recurring_payment_id = p.recurring_payment_id;
      v_made := v_made + 1;
      v_due := v_next;
    end loop;
  end loop;
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04)
-- ---------------------------------------------------------------------------

-- A recurring payment made, or changed, by whoever holds write on payment requests, against the
-- decision they read: null for one that does not exist yet. Its supplier is named once and kept.
-- Its next due day is not before today in Riyadh, and is where its occurrences are counted from.
create or replace function erp.set_recurring_payment(
  p_decision_id           uuid,
  p_recurring_payment_id  uuid,
  p_supplier_id           uuid,
  p_title                 text,
  p_amount_minor          bigint,
  p_every_months          integer,
  p_next_due              date,
  p_ends_on               date,
  p_expected_decision_id  uuid,
  p_reason                text,
  p_actor_id              uuid,
  p_decided_at            timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p        erp.recurring_payment;
  v_title  text := btrim(p_title);
  v_reason text := nullif(btrim(p_reason), '');
  v_status text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_recurring_payment_decision_is_new(p_decision_id);
  if p_recurring_payment_id is null then
    raise exception 'a recurring payment is named by its id'
      using errcode = 'not_null_violation', constraint = 'recurring_payment_pkey';
  end if;

  -- Two first settings of one recurring payment: the second waits, then reads the first as stale.
  perform pg_advisory_xact_lock(hashtextextended('erp.recurring_payment:' || p_recurring_payment_id::text, 0));
  select x.* into p from erp.recurring_payment x where x.recurring_payment_id = p_recurring_payment_id for update;
  if (p.recurring_payment_id is null and p_expected_decision_id is not null)
     or p.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this recurring payment has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_stale';
  end if;
  if p.status = 'retired' then
    raise exception 'a retired recurring payment stays retired: set another'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_retired_is_final';
  end if;
  if p.recurring_payment_id is not null and p.supplier_id <> p_supplier_id then
    raise exception 'a recurring payment stays its supplier''s: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_fixed';
  end if;

  select s.status into v_status from erp.supplier s where s.supplier_id = p_supplier_id;
  if v_status is null then
    raise exception 'no supplier %', p_supplier_id
      using errcode = 'no_data_found', constraint = 'supplier_exists';
  elsif v_status <> 'active' then
    raise exception 'this supplier is retired: no recurring payment is set to it'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_supplier_is_active';
  end if;
  if v_title is null or length(v_title) not between 1 and 120 then
    raise exception 'a recurring payment says what it is for in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_title_is_canonical';
  end if;
  if p_amount_minor is null or p_amount_minor not between 1 and 2000000000000000 then
    raise exception 'a recurring payment is a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'recurring_payment_amount_is_minor_units';
  end if;
  if p_every_months is null or p_every_months not between 1 and 12 then
    raise exception 'a recurring payment falls due every 1 to 12 months'
      using errcode = 'check_violation', constraint = 'recurring_payment_every_months_in_range';
  end if;
  if p_next_due is null or p_next_due < erp.payables_today() then
    raise exception 'a recurring payment next falls due on a day, not before today'
      using errcode = 'check_violation', constraint = 'recurring_payment_next_due_is_stated';
  end if;
  if p_ends_on is not null and p_ends_on < p_next_due then
    raise exception 'a recurring payment''s last day is not before it next falls due'
      using errcode = 'check_violation', constraint = 'recurring_payment_ends_after_it_starts';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_reason_is_canonical';
  end if;

  insert into erp.recurring_payment_decision (
    decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
    next_due, ends_on, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'recurring_set', p_recurring_payment_id, p_supplier_id, v_title, 'SAR', p_amount_minor,
    p_every_months, p_next_due, p_next_due, p_ends_on, 'active', p_actor_id, v_reason, p_actor_id, p_decided_at
  );
  if p.recurring_payment_id is null then
    insert into erp.recurring_payment (
      recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on, next_due, ends_on,
      status, set_by, as_of_decision_id
    ) values (
      p_recurring_payment_id, p_supplier_id, v_title, 'SAR', p_amount_minor, p_every_months, p_next_due, p_next_due,
      p_ends_on, 'active', p_actor_id, p_decision_id
    );
  else
    update erp.recurring_payment
       set title = v_title, amount_minor = p_amount_minor, every_months = p_every_months, starts_on = p_next_due,
           next_due = p_next_due, ends_on = p_ends_on, set_by = p_actor_id, as_of_decision_id = p_decision_id,
           updated_at = now()
     where recurring_payment_id = p_recurring_payment_id;
  end if;
end;
$$;

-- A recurring payment retired, against the decision read, saying why. Requests it has raised
-- stand: they are approved, rejected or cancelled as any request is.
create or replace function erp.retire_recurring_payment(
  p_decision_id           uuid,
  p_recurring_payment_id  uuid,
  p_expected_decision_id  uuid,
  p_reason                text,
  p_actor_id              uuid,
  p_decided_at            timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p erp.recurring_payment;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_recurring_payment_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'retiring a recurring payment says why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_reason_is_canonical';
  end if;
  select x.* into p from erp.recurring_payment x where x.recurring_payment_id = p_recurring_payment_id for update;
  if not found then
    raise exception 'no recurring payment %', p_recurring_payment_id
      using errcode = 'no_data_found', constraint = 'recurring_payment_exists';
  end if;
  if p.status = 'retired' then
    raise exception 'a retired recurring payment stays retired'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_retired_is_final';
  end if;
  if p.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this recurring payment has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_stale';
  end if;

  insert into erp.recurring_payment_decision (
    decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
    next_due, ends_on, status, set_by, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'recurring_retired', p.recurring_payment_id, p.supplier_id, p.title, p.currency, p.amount_minor,
    p.every_months, p.starts_on, p.next_due, p.ends_on, 'retired', p.set_by, btrim(p_reason), p_actor_id,
    p_decided_at
  );
  update erp.recurring_payment
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where recurring_payment_id = p.recurring_payment_id;
end;
$$;

-- 0051's, for a request with no invoice: the day paid is not after today, nor before its
-- invoice's date where it has one.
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
  if p_paid_on is null or p_paid_on > erp.payables_today()
     or (v_invoiced is not null and p_paid_on < v_invoiced) then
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
-- The gated reads (CAP-P02) — the payment request reads sweep first (§1)
-- ---------------------------------------------------------------------------

-- 0052's list, with what each request stands on: an invoice's number, or a recurring payment's
-- title and the day it was due. Volatile now, since it may raise what fell due.
drop function erp.payment_requests(uuid, text, bigint, integer);

create function erp.payment_requests(
  p_actor_id   uuid,
  p_state      text,
  p_before_seq bigint,
  p_limit      integer
)
returns table (
  payment_request_id uuid, seq bigint, supplier_invoice_id uuid, invoice_number text, recurring_payment_id uuid,
  recurring_title text, due_on date, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, currency text, amount_minor bigint, pay_by date, state text, requested_by uuid,
  requested_at timestamptz, paid_on date
)
language plpgsql
volatile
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
  perform erp.sweep_recurring_payments();

  return query
  select r.payment_request_id, d.seq, i.supplier_invoice_id, i.number, rp.recurring_payment_id, rp.title, r.due_on,
         s.supplier_id, s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by, r.state,
         r.requested_by, r.requested_at,
         (select p.paid_on from erp.payment_request_decision p
           where p.payment_request_id = r.payment_request_id and p.kind = 'request_paid'
           order by p.seq desc limit 1)
    from erp.payment_request r
    join erp.payment_request_decision d on d.decision_id = r.raised_decision_id
    left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where (p_state is null or r.state = p_state)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- 0053's, the same way: an invoice's fields are null on a recurring payment's request, and its
-- possible repeats are none.
drop function erp.get_payment_request(uuid, uuid);

create function erp.get_payment_request(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  payment_request_id uuid, supplier_invoice_id uuid, invoice_number text, invoice_total_minor bigint,
  invoice_due_date date, recurring_payment_id uuid, recurring_title text, due_on date, supplier_id uuid,
  supplier_code text, supplier_name_en text, supplier_name_ar text, currency text, amount_minor bigint, pay_by date,
  state text, requested_by uuid, requested_at timestamptz, as_of_decision_id uuid, possible_repeats jsonb,
  history jsonb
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
  select r.payment_request_id, i.supplier_invoice_id, i.number, i.total_minor, i.due_date, rp.recurring_payment_id,
         rp.title, r.due_on, s.supplier_id, s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by,
         r.state, r.requested_by, r.requested_at, r.as_of_decision_id,
         erp.supplier_invoice_possible_repeats(r.supplier_invoice_id),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'paid_on', d.paid_on, 'method', d.method, 'reference', d.reference,
                   'repeats_checked', d.repeats_checked,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_request_decision d where d.payment_request_id = r.payment_request_id)
    from erp.payment_request r
    left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where r.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
end;
$$;

-- 0052's change list and change, for a payment taken back from a request with no invoice: the
-- supplier and currency are the request's. Same arguments and answer.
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
         s.name_en, s.name_ar, coalesce(i.currency, r.currency), c.adjustment, c.amount_minor, c.payment_request_id,
         c.state, c.requested_by, c.requested_at
    from erp.payment_change c
    join erp.payment_change_decision d on d.decision_id = c.requested_decision_id
    left join erp.supplier_invoice i on i.supplier_invoice_id = c.supplier_invoice_id
    left join erp.payment_request r on r.payment_request_id = c.payment_request_id
    join erp.supplier s on s.supplier_id = coalesce(i.supplier_id, r.supplier_id)
   where (p_state is null or c.state = p_state)
     and (p_supplier_invoice_id is null or c.supplier_invoice_id = p_supplier_invoice_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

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
         s.name_en, s.name_ar, coalesce(i.currency, r.currency), i.total_minor,
         case when i.supplier_invoice_id is not null then erp.supplier_invoice_payable(i.supplier_invoice_id) end,
         case when i.supplier_invoice_id is not null then erp.supplier_invoice_requested(i.supplier_invoice_id) end,
         c.adjustment, c.amount_minor, c.payment_request_id, r.amount_minor, r.state, c.state, c.requested_by,
         c.requested_at, c.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_change_decision d where d.payment_change_id = c.payment_change_id)
    from erp.payment_change c
    left join erp.supplier_invoice i on i.supplier_invoice_id = c.supplier_invoice_id
    left join erp.payment_request r on r.payment_request_id = c.payment_request_id
    join erp.supplier s on s.supplier_id = coalesce(i.supplier_id, r.supplier_id)
   where c.payment_change_id = p_payment_change_id;
  if not found then
    raise exception 'no payment change %', p_payment_change_id
      using errcode = 'no_data_found', constraint = 'payment_change_exists';
  end if;
end;
$$;

-- The recurring payments, active first and soonest due, then retired; with the request each last
-- raised and that request's state.
create or replace function erp.recurring_payments(p_actor_id uuid)
returns table (
  recurring_payment_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  title text, currency text, amount_minor bigint, every_months integer, starts_on date, next_due date, ends_on date,
  status text, ended boolean, set_by uuid, as_of_decision_id uuid, last_request_id uuid, last_due_on date,
  last_request_state text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();

  return query
  select p.recurring_payment_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, p.title, p.currency,
         p.amount_minor, p.every_months, p.starts_on, p.next_due, p.ends_on, p.status,
         (p.ends_on is not null and p.next_due > p.ends_on), p.set_by, p.as_of_decision_id,
         l.payment_request_id, l.due_on, l.state
    from erp.recurring_payment p
    join erp.supplier s on s.supplier_id = p.supplier_id
    left join lateral (select r.payment_request_id, r.due_on, r.state from erp.payment_request r
                        where r.recurring_payment_id = p.recurring_payment_id
                        order by r.due_on desc limit 1) l on true
   order by p.status, p.next_due, p.title, p.recurring_payment_id;
end;
$$;

-- One recurring payment, whole: what it stands at, every decision about it, and every request it
-- raised, newest first.
create or replace function erp.get_recurring_payment(p_actor_id uuid, p_recurring_payment_id uuid)
returns table (
  recurring_payment_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  title text, currency text, amount_minor bigint, every_months integer, starts_on date, next_due date, ends_on date,
  status text, ended boolean, set_by uuid, as_of_decision_id uuid, requests jsonb, history jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();

  return query
  select p.recurring_payment_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, p.title, p.currency,
         p.amount_minor, p.every_months, p.starts_on, p.next_due, p.ends_on, p.status,
         (p.ends_on is not null and p.next_due > p.ends_on), p.set_by, p.as_of_decision_id,
         coalesce((select jsonb_agg(jsonb_build_object(
                            'payment_request_id', r.payment_request_id, 'due_on', r.due_on,
                            'amount_minor', r.amount_minor, 'state', r.state)
                          order by r.due_on desc)
                     from erp.payment_request r where r.recurring_payment_id = p.recurring_payment_id), '[]'::jsonb),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'title', d.title, 'amount_minor', d.amount_minor,
                   'every_months', d.every_months, 'next_due', d.next_due, 'ends_on', d.ends_on,
                   'status', d.status, 'payment_request_id', d.payment_request_id, 'raised_for', d.raised_for,
                   'reason', d.reason, 'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.recurring_payment_decision d where d.recurring_payment_id = p.recurring_payment_id)
    from erp.recurring_payment p
    join erp.supplier s on s.supplier_id = p.supplier_id
   where p.recurring_payment_id = p_recurring_payment_id;
  if not found then
    raise exception 'no recurring payment %', p_recurring_payment_id
      using errcode = 'no_data_found', constraint = 'recurring_payment_exists';
  end if;
end;
$$;

-- THE PAYABLES CALENDAR (§3): what falls due from p_from up to but not including p_to, 1 to 366
-- days, soonest first. Three kinds of line:
--   invoice     a matched or approved invoice with something left to request, on its due day
--   request     a request requested or approved, not yet paid, on its day to pay
--   recurring   an occurrence of an active recurring payment not yet raised, on its due day
-- A request already raised for an invoice or an occurrence shows as the request, and the invoice
-- only for what is left. An overdue line is one whose day is before today in Riyadh.
create or replace function erp.payables_calendar(p_actor_id uuid, p_from date, p_to date)
returns table (
  due_on date, line_kind text, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  currency text, amount_minor bigint, supplier_invoice_id uuid, invoice_number text, payment_request_id uuid,
  request_state text, recurring_payment_id uuid, recurring_title text, overdue boolean
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_today date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a calendar is 1 to 366 days, from one day up to another'
      using errcode = 'invalid_parameter_value', constraint = 'payables_calendar_period';
  end if;
  perform erp.sweep_recurring_payments();
  v_today := erp.payables_today();

  return query
  select x.due_on, x.line_kind, s.supplier_id, s.code::text, s.name_en, s.name_ar, x.currency, x.amount_minor,
         x.supplier_invoice_id, x.invoice_number, x.payment_request_id, x.request_state, x.recurring_payment_id,
         x.recurring_title, x.due_on < v_today
    from (
      select i.due_date as due_on, 'invoice'::text as line_kind, i.supplier_id, i.currency,
             erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id)
               as amount_minor,
             i.supplier_invoice_id, i.number as invoice_number, null::uuid as payment_request_id,
             null::text as request_state, null::uuid as recurring_payment_id, null::text as recurring_title
        from erp.supplier_invoice i
       where i.state in ('matched', 'approved') and i.due_date >= p_from and i.due_date < p_to
         and erp.supplier_invoice_payable(i.supplier_invoice_id) > erp.supplier_invoice_requested(i.supplier_invoice_id)
      union all
      select r.pay_by, 'request', r.supplier_id, r.currency, r.amount_minor, i.supplier_invoice_id, i.number,
             r.payment_request_id, r.state, rp.recurring_payment_id, rp.title
        from erp.payment_request r
        left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
        left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
       where r.state in ('requested', 'approved') and r.pay_by >= p_from and r.pay_by < p_to
      union all
      select o.due_on, 'recurring', p.supplier_id, p.currency, p.amount_minor, null, null, null, null,
             p.recurring_payment_id, p.title
        from erp.recurring_payment p
        cross join lateral (
          select (p.starts_on + make_interval(months => n * p.every_months))::date as due_on
            from generate_series(0, 12 * 31) n
           where (p.starts_on + make_interval(months => n * p.every_months))::date < p_to
        ) o
       where p.status = 'active' and o.due_on >= p.next_due and o.due_on >= p_from
         and (p.ends_on is null or o.due_on <= p.ends_on)
    ) x
    join erp.supplier s on s.supplier_id = x.supplier_id
   order by x.due_on, s.code, x.line_kind, x.invoice_number, x.recurring_title;
end;
$$;

-- ---------------------------------------------------------------------------
-- The bell (0094): a recurring payment's request is named by its title
-- ---------------------------------------------------------------------------

-- 0094's page, the same in all but the approval line of a payment request or change with no
-- invoice: its `number` is the recurring payment's title. A later migration replacing
-- erp.list_notifications() keeps these outer joins.
drop function erp.list_notifications(uuid, uuid, bigint, integer);

create function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb, branch_order jsonb, conversation jsonb, request jsonb,
  approval jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'a page holds 1 to 100 notifications'
      using errcode = 'invalid_parameter_value', constraint = 'notification_page_size';
  end if;
  perform erp.sweep_lot_alerts();

  return query
  select n.notification_id, n.seq, n.kind, n.facility_id, f.code::text, n.stock_decision_id, n.created_at, n.read_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'item_id', i.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                    'base_unit_key', i.base_unit_key, 'on_hand', x.value ->> 'on_hand')
                    || case when x.value ? 'minimum' then jsonb_build_object('minimum', x.value ->> 'minimum')
                            else '{}'::jsonb end
                    || case when x.value ? 'lot_id' then jsonb_build_object(
                              'lot_id', x.value ->> 'lot_id',
                              'lot_code', (select l.code from erp.stock_lot l where l.lot_id = (x.value ->> 'lot_id')::uuid),
                              'expires_on', x.value ->> 'expires_on')
                            else '{}'::jsonb end
                  order by x.ordinality)
             from jsonb_array_elements(n.data -> 'items') with ordinality as x(value, ordinality)
             join erp.item i on i.item_id = (x.value ->> 'item_id')::uuid), '[]'::jsonb),
         (select jsonb_build_object(
                   'branch_order_id', o.branch_order_id, 'number', o.number,
                   'branch_id', o.branch_id, 'branch_code', b.code,
                   'supplier_id', o.supplier_id, 'supplier_code', s.code)
            from erp.branch_order o
            join erp.facility b on b.facility_id = o.branch_id
            join erp.facility s on s.facility_id = o.supplier_id
           where n.branch_order_decision_id is not null
             and o.branch_order_id = (n.data ->> 'branch_order_id')::uuid),
         (select jsonb_build_object('conversation_id', c.conversation_id, 'subject', c.subject)
            from erp.conversation c
           where c.conversation_id = n.conversation_id),
         (select jsonb_build_object('request_id', r.request_id, 'title', r.title)
            from erp.request_decision d
            join erp.request r on r.request_id = d.request_id
           where d.decision_id = n.request_decision_id),
         coalesce(
           (select jsonb_build_object('record', 'purchase_order', 'id', o.purchase_order_id, 'number', o.number)
              from erp.purchase_order_decision d
              join erp.purchase_order o on o.purchase_order_id = d.purchase_order_id
             where d.decision_id = n.purchase_order_decision_id),
           (select jsonb_build_object('record', 'supplier_invoice', 'id', i.supplier_invoice_id, 'number', i.number)
              from erp.supplier_invoice_decision d
              join erp.supplier_invoice i on i.supplier_invoice_id = d.supplier_invoice_id
             where d.decision_id = n.supplier_invoice_decision_id),
           (select jsonb_build_object('record', 'payment_request', 'id', r.payment_request_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_request_decision d
              join erp.payment_request r on r.payment_request_id = d.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_request_decision_id),
           (select jsonb_build_object('record', 'payment_change', 'id', c.payment_change_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_change_decision d
              join erp.payment_change c on c.payment_change_id = d.payment_change_id
              left join erp.payment_request r on r.payment_request_id = c.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = coalesce(c.supplier_invoice_id, r.supplier_invoice_id)
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_change_decision_id))
    from erp.notification n
    left join erp.facility f on f.facility_id = n.facility_id
   where n.recipient_id = p_actor_id
     and n.created_at > now() - interval '90 days'
     and (p_before_seq is null or n.seq < p_before_seq)
     and erp.notification_is_shown_to(p_actor_id, p_facility_id, n)
   order by n.seq desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_recurring_payment(uuid, uuid, uuid, text, bigint, integer, date, date, uuid, text, uuid, timestamptz),
  erp.retire_recurring_payment(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.payment_requests(uuid, text, bigint, integer),
  erp.get_payment_request(uuid, uuid),
  erp.recurring_payments(uuid),
  erp.get_recurring_payment(uuid, uuid),
  erp.payables_calendar(uuid, date, date),
  erp.list_notifications(uuid, uuid, bigint, integer)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['recurring_payment_decision', 'recurring_payment'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

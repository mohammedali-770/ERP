-- 0054 · Supplier statements — a supplier's statement, typed in, checked against the ERP's own invoices
--
-- Requirements: FIN-009 · PRC-007 · CAP-P04 · PRG-014
-- ADR-0060 · ADR-0061 · ADR-0064 (proposed) · invariants I-6, I-7
--
-- Wave 5 of the feature-gap plan, its step 4: gap 59, the supplier statement check. A supplier
-- sends a statement of the invoices it says are open; the accountant checks it against what the
-- ERP recorded, so an invoice missing on either side, or billed at another amount, is found
-- before money is paid or a month is closed.
--
-- HOW IT IS ENTERED (the owner, 2026-12-16 on a card, answered 2026-12-17): the accountant types
-- or pastes the statement's invoice lines — number, amount and, where printed, the date. No file
-- format is assumed, so any supplier's paper or PDF statement can be checked.
--
-- ADR-0060's foundation holds (F1 to F6): whole halalas, every record a decision, nothing that
-- moves money, organisation-wide, hidden until Q-20. No new capability: a statement is recorded
-- under finance.supplier_invoices' write and read under its read, with payment requests' read
-- for what has been paid.
--
-- A STATEMENT IS A FACT RECEIVED, fixed once recorded: its decision is its only record, and its
-- lines are written once with it. A statement typed wrongly is recorded again; the check is a
-- read, worked out whenever it is asked, so it always compares with the ERP as it stands.
--
-- THE CHECK, line by line, by the invoice number as 0050 compares numbers
-- (erp.supplier_invoice_number_key()), within the statement's supplier:
--
--   agrees            an invoice of that number stands (matched, pending or approved) at the
--                     same total
--   amount_differs    one stands at another total
--   not_recorded      none was recorded at all
--   rejected_here     one was recorded but rejected or voided here, and the supplier still bills it
--   not_on_statement  an invoice standing here, dated within the statement's period, that the
--                     statement does not list
--
-- and, when the statement prints its closing balance, the ERP's balance at the period's end
-- beside it: what the supplier's standing invoices dated by then are to pay (0052's amount to
-- pay), less what has been marked paid by then.

-- ---------------------------------------------------------------------------
-- The record (F2): the decision is the statement
-- ---------------------------------------------------------------------------

create table erp.supplier_statement_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id            uuid        primary key,
  seq                    bigint      generated always as identity constraint supplier_statement_decision_seq_key unique,
  kind                   text        not null
    constraint supplier_statement_decision_kind_is_known check (kind = 'statement_recorded'),
  supplier_statement_id  uuid        not null constraint supplier_statement_recorded_once unique,
  supplier_id            uuid        not null constraint supplier_statement_supplier_exists
                                       references erp.supplier (supplier_id) on delete no action,
  -- The day printed on the statement, and the period it covers.
  statement_date         date        not null,
  period_from            date        not null,
  period_to              date        not null,
  currency               text        not null constraint supplier_statement_currency_is_known check (currency = 'SAR'),
  -- As printed, where it is: what the supplier says is owed at the period's end.
  closing_balance_minor  bigint      constraint supplier_statement_balance_is_minor_units
                                       check (closing_balance_minor between -2000000000000000 and 2000000000000000),
  line_count             integer     not null constraint supplier_statement_lines check (line_count between 1 and 500),
  reason                 text        not null constraint supplier_statement_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id               uuid        not null constraint supplier_statement_decision_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  decided_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint supplier_statement_period check (
    period_from <= period_to and period_to <= statement_date and period_to - period_from < 366)
);

comment on table erp.supplier_statement_decision is
  'Append-only record of every supplier statement typed in (FIN-009, PRC-007, ADR-0064): the supplier, the day and period printed, the closing balance where printed; who, when, why. A statement is fixed once recorded.';

create index ix_supplier_statement_supplier on erp.supplier_statement_decision (supplier_id, seq);

create or replace function erp.supplier_statement_log_is_append_only()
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
          hint = 'A statement typed wrongly is recorded again. What a supplier sent is not unmade by deleting the record of it.';
end;
$$;

create trigger supplier_statement_decision_append_only
  before update or delete or truncate on erp.supplier_statement_decision
  for each statement
  execute function erp.supplier_statement_log_is_append_only();

create table erp.supplier_statement_line (
  supplier_statement_id  uuid    not null constraint supplier_statement_line_statement_exists
                                   references erp.supplier_statement_decision (supplier_statement_id) on delete no action,
  line_no                integer not null constraint supplier_statement_line_no_is_positive check (line_no between 1 and 500),
  number                 text    not null,
  number_key             text    not null,
  invoice_date           date,
  amount_minor           bigint  not null
    constraint supplier_statement_line_amount check (amount_minor between 1 and 2000000000000000),
  constraint supplier_statement_line_pkey primary key (supplier_statement_id, line_no),
  constraint supplier_statement_line_repeated unique (supplier_statement_id, number_key),
  constraint supplier_statement_line_number check (
    number = btrim(number) and length(number) between 1 and 64
    and number_key = erp.supplier_invoice_number_key(number) and length(number_key) > 0)
);

comment on table erp.supplier_statement_line is
  'What a supplier statement lists, line by line: an invoice number, its amount and, where printed, its date. Written once with the statement; never changed or deleted.';

create or replace function erp.supplier_statement_line_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is written once: % denied', tg_table_name, tg_op
    using errcode = 'restrict_violation',
          hint = 'A statement typed wrongly is recorded again.';
end;
$$;

create trigger supplier_statement_line_is_fixed
  before update or delete on erp.supplier_statement_line
  for each row
  execute function erp.supplier_statement_line_is_fixed();
create trigger supplier_statement_line_never_truncated
  before truncate on erp.supplier_statement_line
  for each statement
  execute function erp.supplier_statement_line_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_supplier_statement_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_statement_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.supplier_statement_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'supplier_statement_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_supplier_statement() to confirm.';
  end if;
end;
$$;

-- The reads a statement shows: the invoices and suppliers 0050 asks, and what has been paid.
create or replace function erp.assert_supplier_statement_reads(p_actor_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
end;
$$;

-- What has been marked paid against an invoice, and by a day (null for ever).
create or replace function erp.supplier_invoice_paid(p_supplier_invoice_id uuid, p_by date)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(r.amount_minor), 0)::bigint
    from erp.payment_request r
    join erp.payment_request_decision p on p.decision_id = r.as_of_decision_id
   where r.supplier_invoice_id = p_supplier_invoice_id and r.state = 'paid'
     and (p_by is null or p.paid_on <= p_by);
$$;

-- ---------------------------------------------------------------------------
-- The write route (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A supplier's statement as typed: the supplier, the day printed, the period it covers, its
-- closing balance where printed (null where not), and 1 to 500 lines of {number, amount_minor,
-- invoice_date} — the number as printed, the amount in halalas as a whole JSON number, the date
-- as 'YYYY-MM-DD' or null. A failing line is named by its place, counting from 1.
create or replace function erp.record_supplier_statement(
  p_decision_id           uuid,
  p_supplier_statement_id uuid,
  p_supplier_id           uuid,
  p_statement_date        date,
  p_period_from           date,
  p_period_to             date,
  p_closing_balance_minor bigint,
  p_lines                 jsonb,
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
  v_today  date := (now() at time zone 'Asia/Riyadh')::date;
  v_count  integer;
  e        jsonb;
  i        integer := 0;
  v_number text;
  v_key    text;
  v_amount jsonb;
  v_date   jsonb;
  v_day    date;
  v_keys   text[] := '{}';
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'write', null);
  perform erp.assert_supplier_statement_reads(p_actor_id);
  perform erp.assert_supplier_statement_decision_is_new(p_decision_id);

  if p_supplier_statement_id is null then
    raise exception 'a statement is named by its id'
      using errcode = 'not_null_violation', constraint = 'supplier_statement_recorded_once';
  end if;
  if exists (select 1 from erp.supplier_statement_decision x where x.supplier_statement_id = p_supplier_statement_id) then
    raise exception 'supplier statement % is already recorded', p_supplier_statement_id
      using errcode = 'unique_violation', constraint = 'supplier_statement_recorded_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a statement is recorded with a word on where it came from'
      using errcode = 'check_violation', constraint = 'supplier_statement_reason_is_stated';
  end if;
  if p_supplier_id is null or not exists (select 1 from erp.supplier s where s.supplier_id = p_supplier_id) then
    raise exception 'no supplier %', p_supplier_id
      using errcode = 'no_data_found', constraint = 'supplier_statement_supplier_exists';
  end if;
  if p_statement_date is null or p_period_from is null or p_period_to is null
     or p_period_from > p_period_to or p_period_to > p_statement_date or p_statement_date > v_today
     or p_period_to - p_period_from >= 366 then
    raise exception 'a statement covers 1 to 366 days, ending on or before the day printed, which is not after today'
      using errcode = 'check_violation', constraint = 'supplier_statement_period';
  end if;
  if p_closing_balance_minor is not null
     and p_closing_balance_minor not between -2000000000000000 and 2000000000000000 then
    raise exception 'a closing balance is a whole number of halalas'
      using errcode = 'check_violation', constraint = 'supplier_statement_balance_is_minor_units';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'a statement lists 1 to 500 invoices'
      using errcode = 'check_violation', constraint = 'supplier_statement_lines';
  end if;
  v_count := jsonb_array_length(p_lines);
  if v_count not between 1 and 500 then
    raise exception 'a statement lists 1 to 500 invoices, not %', v_count
      using errcode = 'check_violation', constraint = 'supplier_statement_lines';
  end if;

  -- Each line checked before anything is written, so a statement is recorded whole or not at all.
  for e in select x from jsonb_array_elements(p_lines) x loop
    i := i + 1;
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'number') is distinct from 'string' then
      raise exception 'line %: an invoice number is 1 to 64 characters, as printed', i
        using errcode = 'check_violation', constraint = 'supplier_statement_line_number', detail = i::text;
    end if;
    v_number := btrim(e ->> 'number');
    v_key := erp.supplier_invoice_number_key(v_number);
    if length(v_number) not between 1 and 64 or length(v_key) = 0 then
      raise exception 'line %: an invoice number is 1 to 64 characters, with a letter or a digit', i
        using errcode = 'check_violation', constraint = 'supplier_statement_line_number', detail = i::text;
    end if;
    if v_key = any (v_keys) then
      raise exception 'line %: invoice % is listed twice', i, v_number
        using errcode = 'check_violation', constraint = 'supplier_statement_line_repeated', detail = i::text;
    end if;
    v_keys := v_keys || v_key;
    v_amount := e -> 'amount_minor';
    if jsonb_typeof(v_amount) is distinct from 'number' or (v_amount #>> '{}') !~ '^[0-9]{1,16}$'
       or (v_amount #>> '{}')::bigint not between 1 and 2000000000000000 then
      raise exception 'line %: an amount is a whole number of halalas, more than nothing', i
        using errcode = 'check_violation', constraint = 'supplier_statement_line_amount', detail = i::text;
    end if;
    v_date := e -> 'invoice_date';
    if v_date is not null and jsonb_typeof(v_date) <> 'null' then
      v_day := null;
      if jsonb_typeof(v_date) = 'string' and (v_date #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$' then
        begin
          v_day := (v_date #>> '{}')::date;
        exception when others then
          v_day := null;  -- a day off the calendar, such as 2026-02-30
        end;
      end if;
      if v_day is null or to_char(v_day, 'YYYY-MM-DD') <> (v_date #>> '{}') or v_day > p_statement_date then
        raise exception 'line %: an invoice date is a calendar day, not after the statement''s', i
          using errcode = 'check_violation', constraint = 'supplier_statement_line_date', detail = i::text;
      end if;
    end if;
  end loop;

  insert into erp.supplier_statement_decision (
    decision_id, kind, supplier_statement_id, supplier_id, statement_date, period_from, period_to, currency,
    closing_balance_minor, line_count, reason, actor_id, decided_at)
  values (p_decision_id, 'statement_recorded', p_supplier_statement_id, p_supplier_id, p_statement_date, p_period_from,
          p_period_to, 'SAR', p_closing_balance_minor, v_count, btrim(p_reason), p_actor_id, p_decided_at);

  insert into erp.supplier_statement_line (supplier_statement_id, line_no, number, number_key, invoice_date, amount_minor)
  select p_supplier_statement_id, x.n::integer, btrim(x.e ->> 'number'), erp.supplier_invoice_number_key(btrim(x.e ->> 'number')),
         case when jsonb_typeof(x.e -> 'invoice_date') = 'string' then (x.e ->> 'invoice_date')::date end,
         (x.e ->> 'amount_minor')::bigint
    from jsonb_array_elements(p_lines) with ordinality as x(e, n);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- The statements recorded, newest first; of one supplier, or all.
create or replace function erp.supplier_statements(
  p_actor_id    uuid,
  p_supplier_id uuid,
  p_before_seq  bigint,
  p_limit       integer
)
returns table (
  supplier_statement_id uuid, seq bigint, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, statement_date date, period_from date, period_to date, currency text,
  closing_balance_minor bigint, line_count integer, statement_total_minor bigint, recorded_by uuid, recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_statement_reads(p_actor_id);
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 statements'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_statement_page';
  end if;

  return query
  select d.supplier_statement_id, d.seq, s.supplier_id, s.code::text, s.name_en, s.name_ar, d.statement_date,
         d.period_from, d.period_to, d.currency, d.closing_balance_minor, d.line_count,
         (select sum(l.amount_minor)::bigint from erp.supplier_statement_line l
           where l.supplier_statement_id = d.supplier_statement_id),
         d.actor_id, d.decided_at
    from erp.supplier_statement_decision d
    join erp.supplier s on s.supplier_id = d.supplier_id
   where (p_supplier_id is null or d.supplier_id = p_supplier_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- One statement and its check against the ERP as it stands now.
create or replace function erp.get_supplier_statement(p_actor_id uuid, p_supplier_statement_id uuid)
returns table (
  supplier_statement_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  statement_date date, period_from date, period_to date, currency text, closing_balance_minor bigint,
  statement_total_minor bigint, erp_balance_minor bigint, reason text, recorded_by uuid, recorded_at timestamptz,
  decision_id uuid, lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  d erp.supplier_statement_decision;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_statement_reads(p_actor_id);

  select x.* into d from erp.supplier_statement_decision x where x.supplier_statement_id = p_supplier_statement_id;
  if not found then
    raise exception 'no supplier statement %', p_supplier_statement_id
      using errcode = 'no_data_found', constraint = 'supplier_statement_exists';
  end if;

  return query
  with stated as (
    select l.line_no, l.number, l.number_key, l.invoice_date, l.amount_minor,
           (select i.supplier_invoice_id from erp.supplier_invoice i
             where i.supplier_id = d.supplier_id and i.number_key = l.number_key
             order by (i.state in ('matched', 'pending', 'approved')) desc, i.invoice_date desc limit 1) as invoice_id
      from erp.supplier_statement_line l
     where l.supplier_statement_id = d.supplier_statement_id
  ),
  checked as (
    select s.line_no, s.number as stated_number, s.invoice_date as stated_date, s.amount_minor as stated_amount,
           i.supplier_invoice_id, i.number, i.invoice_date, i.state, i.total_minor,
           case
             when i.supplier_invoice_id is null then 'not_recorded'
             when i.state in ('rejected', 'voided') then 'rejected_here'
             when i.total_minor = s.amount_minor then 'agrees'
             else 'amount_differs'
           end as result
      from stated s
      left join erp.supplier_invoice i on i.supplier_invoice_id = s.invoice_id
    union all
    select null, null, null, null, i.supplier_invoice_id, i.number, i.invoice_date, i.state, i.total_minor,
           'not_on_statement'
      from erp.supplier_invoice i
     where i.supplier_id = d.supplier_id and i.state in ('matched', 'pending', 'approved')
       and i.invoice_date between d.period_from and d.period_to
       and not exists (select 1 from erp.supplier_statement_line l
                        where l.supplier_statement_id = d.supplier_statement_id and l.number_key = i.number_key)
  )
  select d.supplier_statement_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, d.statement_date, d.period_from,
         d.period_to, d.currency, d.closing_balance_minor,
         (select sum(l.amount_minor)::bigint from erp.supplier_statement_line l
           where l.supplier_statement_id = d.supplier_statement_id),
         (select coalesce(sum(erp.supplier_invoice_payable(i.supplier_invoice_id)
                              - erp.supplier_invoice_paid(i.supplier_invoice_id, d.period_to)), 0)::bigint
            from erp.supplier_invoice i
           where i.supplier_id = d.supplier_id and i.state in ('matched', 'pending', 'approved')
             and i.invoice_date <= d.period_to),
         d.reason, d.actor_id, d.decided_at, d.decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'result', c.result, 'line_no', c.line_no, 'stated_number', c.stated_number,
                   'stated_date', c.stated_date, 'stated_amount_minor', c.stated_amount,
                   'supplier_invoice_id', c.supplier_invoice_id, 'invoice_number', c.number,
                   'invoice_date', c.invoice_date, 'invoice_state', c.state, 'invoice_total_minor', c.total_minor,
                   'payable_minor', case when c.supplier_invoice_id is not null
                                         then erp.supplier_invoice_payable(c.supplier_invoice_id) end,
                   'paid_minor', case when c.supplier_invoice_id is not null
                                      then erp.supplier_invoice_paid(c.supplier_invoice_id, null) end)
                 order by c.line_no nulls last, c.invoice_date, c.number), '[]'::jsonb)
            from checked c)
    from erp.supplier s
   where s.supplier_id = d.supplier_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_supplier_statement(uuid, uuid, uuid, date, date, date, bigint, jsonb, text, uuid, timestamptz),
  erp.supplier_statements(uuid, uuid, bigint, integer),
  erp.get_supplier_statement(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['supplier_statement_decision', 'supplier_statement_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

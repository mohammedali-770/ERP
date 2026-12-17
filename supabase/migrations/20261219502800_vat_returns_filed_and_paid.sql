-- 0328 · The books, step 11 — the VAT return recorded as filed and paid
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0329 (proposed) · ADR-0318 · ADR-0314 · ADR-0317 · the Spicy Meal merge plan, Phase F · invariants I-6, I-7
--
-- The Spicy Meal ERP's VAT return (owner Q4, `vat.js`). ADR-0318 worked the return out in the
-- console from the trial balance; nothing recorded that it was filed, and VAT_DUE stayed empty.
--
--   THE FIGURES of a period are read from the books: VAT_OUTPUT's credits less its debits and
--   VAT_INPUT's debits less its credits, by entry day, leaving out what the returns themselves book,
--   with every entry behind them. Read on finance.ledger.
--
--   A RETURN IS RECORDED AS FILED by whoever may post on the books (the CFO: approve on
--   finance.ledger), for a whole month or quarter that has ended, on a day from the period's end to
--   today, with ZATCA's reference where there is one. Its figures are those of the books at that
--   moment, kept with it. No two standing returns cover one day. The books clear both VAT accounts
--   into VAT_DUE on the day filed.
--
--   A RETURN WITH VAT TO PAY IS RECORDED AS PAID, once, from an active cash or bank account, on a day
--   from its filing to today, in an open month: VAT_DUE against the bank. A return not yet paid is
--   cancelled, saying why, and its filing mirrored.
--
-- Nothing is sent to ZATCA (CLAUDE.md §6): the return is filed on ZATCA's portal as before. Nothing
-- is deleted: what happens to a return is a log.

create table erp.vat_return_decision (
  decision_id     uuid        primary key,
  seq             bigint      generated always as identity constraint vat_return_decision_seq_key unique,
  kind            text        not null constraint vat_return_kind_is_known check (kind in ('filed', 'paid', 'cancelled')),
  vat_return_id   uuid        not null,
  period_from     date,
  period_to       date,
  output_minor    bigint,
  input_minor     bigint,
  net_minor       bigint,
  on_day          date,
  gl_account_id   uuid        constraint vat_return_paid_account_exists references erp.gl_account (gl_account_id),
  reference       text        constraint vat_return_reference_is_canonical
                                check (reference is null or (reference = btrim(reference) and length(reference) between 1 and 80)),
  reason          text        constraint vat_return_reason_is_canonical
                                check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 300)),
  actor_id        uuid        not null references erp.person (person_id),
  decided_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint vat_return_decision_shape check (
    case kind
      when 'filed' then period_from is not null and period_to is not null and output_minor is not null
                        and input_minor is not null and net_minor = output_minor - input_minor and on_day is not null
                        and gl_account_id is null and reason is null
      when 'paid' then on_day is not null and gl_account_id is not null and period_from is null and net_minor is null and reason is null
      else reason is not null and on_day is null and gl_account_id is null and period_from is null and net_minor is null
    end)
);

comment on table erp.vat_return_decision is
  'Each VAT return recorded as filed, paid or cancelled (ADR-0329). Written once; a return is its decisions.';

create unique index vat_return_filed_once on erp.vat_return_decision (vat_return_id) where kind = 'filed';
create unique index vat_return_paid_once on erp.vat_return_decision (vat_return_id) where kind = 'paid';
create unique index vat_return_cancelled_once on erp.vat_return_decision (vat_return_id) where kind = 'cancelled';

create trigger vat_return_decision_append_only
  before update or delete or truncate on erp.vat_return_decision
  for each statement execute function erp.gl_account_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The figures
-- ---------------------------------------------------------------------------

-- What the books hold on the VAT accounts in a period (two calendar days, the second the day after
-- the last), leaving out what the returns book.
create or replace function erp.vat_figures(p_from date, p_to date)
returns table (output_minor bigint, input_minor bigint, entries integer)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(-sum(l.amount_minor) filter (where a.sys_key = 'VAT_OUTPUT'), 0)::bigint,
         coalesce(sum(l.amount_minor) filter (where a.sys_key = 'VAT_INPUT'), 0)::bigint,
         count(distinct e.entry_id)::integer
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key in ('VAT_OUTPUT', 'VAT_INPUT')
     and e.source_kind not in ('vat_return_filed', 'vat_return_paid', 'vat_return_cancelled')
     and e.entry_date >= p_from and e.entry_date < p_to
$$;

-- A return as it stands: its filing, whether paid and whether cancelled.
create or replace function erp.vat_returns_standing()
returns table (vat_return_id uuid, period_from date, period_to date, output_minor bigint, input_minor bigint, net_minor bigint,
               filed_on date, paid boolean, cancelled boolean)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select f.vat_return_id, f.period_from, f.period_to, f.output_minor, f.input_minor, f.net_minor, f.on_day,
         exists (select 1 from erp.vat_return_decision p where p.vat_return_id = f.vat_return_id and p.kind = 'paid'),
         exists (select 1 from erp.vat_return_decision c where c.vat_return_id = f.vat_return_id and c.kind = 'cancelled')
    from erp.vat_return_decision f
   where f.kind = 'filed'
$$;

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_vat_return_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.vat_return_decision:' || coalesce(p_decision_id::text, ''), 0));
  if exists (select 1 from erp.vat_return_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'vat_return_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the returns again to confirm.';
  end if;
end;
$$;

-- A whole month or quarter that has ended, recorded as filed on ZATCA's portal.
create or replace function erp.file_vat_return(
  p_decision_id uuid, p_vat_return_id uuid, p_from date, p_to date, p_filed_on date, p_reference text,
  p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_ref   text := nullif(btrim(p_reference), '');
  v_end   date;
  f       record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_vat_return_decision_is_new(p_decision_id);
  if p_vat_return_id is null then
    raise exception 'a return is named' using errcode = 'check_violation', constraint = 'vat_return_is_named';
  end if;
  if exists (select 1 from erp.vat_return_decision d where d.vat_return_id = p_vat_return_id) then
    raise exception 'this return is already recorded' using errcode = 'restrict_violation', constraint = 'vat_return_is_new';
  end if;
  -- The period is stated as the reads state one: its first day, and the day after its last.
  if p_from is null or p_to is null or p_from <> date_trunc('month', p_from)::date
     or p_to not in ((p_from + interval '1 month')::date, (p_from + interval '3 months')::date) then
    raise exception 'a return is for a whole month or a whole quarter'
      using errcode = 'check_violation', constraint = 'vat_return_period_is_whole';
  end if;
  v_end := p_to - 1;
  if v_end >= v_today then
    raise exception 'a return is recorded once its period has ended'
      using errcode = 'restrict_violation', constraint = 'vat_return_period_has_ended';
  end if;
  if p_filed_on is null or p_filed_on < v_end or p_filed_on > v_today then
    raise exception 'the day filed is from the period''s last day to today'
      using errcode = 'check_violation', constraint = 'vat_return_filed_on_is_bounded';
  end if;
  if v_ref is not null and length(v_ref) > 80 then
    raise exception 'a reference is at most 80 characters' using errcode = 'check_violation', constraint = 'vat_return_reference_is_canonical';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.vat_returns', 0));
  if exists (select 1 from erp.vat_returns_standing() s
              where not s.cancelled and s.period_from < p_to and s.period_to > p_from) then
    raise exception 'a return covering part of this period is already recorded'
      using errcode = 'restrict_violation', constraint = 'vat_return_period_is_free';
  end if;
  perform erp.book_books();
  select * into f from erp.vat_figures(p_from, p_to);
  insert into erp.vat_return_decision (decision_id, kind, vat_return_id, period_from, period_to, output_minor, input_minor, net_minor,
                                       on_day, reference, actor_id, decided_at)
  values (p_decision_id, 'filed', p_vat_return_id, p_from, p_to, f.output_minor, f.input_minor, f.output_minor - f.input_minor,
          p_filed_on, v_ref, p_actor_id, p_decided_at);
end;
$$;

-- A return with VAT to pay recorded as paid from a cash or bank account.
create or replace function erp.pay_vat_return(
  p_decision_id uuid, p_vat_return_id uuid, p_paid_on date, p_gl_account_id uuid, p_reference text,
  p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_ref   text := nullif(btrim(p_reference), '');
  s       record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_vat_return_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.vat_returns', 0));
  select * into s from erp.vat_returns_standing() x where x.vat_return_id = p_vat_return_id;
  if not found then
    raise exception 'no VAT return %', p_vat_return_id using errcode = 'no_data_found', constraint = 'vat_return_exists';
  end if;
  if s.cancelled then
    raise exception 'this return is cancelled' using errcode = 'restrict_violation', constraint = 'vat_return_is_cancelled';
  end if;
  if s.paid then
    raise exception 'this return is already recorded as paid' using errcode = 'restrict_violation', constraint = 'vat_return_is_paid';
  end if;
  if s.net_minor <= 0 then
    raise exception 'nothing is to be paid on this return' using errcode = 'restrict_violation', constraint = 'vat_return_has_vat_to_pay';
  end if;
  if p_paid_on is null or p_paid_on < s.filed_on or p_paid_on > v_today then
    raise exception 'the day paid is from the day filed to today'
      using errcode = 'check_violation', constraint = 'vat_return_paid_on_is_bounded';
  end if;
  if erp.gl_open_day(p_paid_on) <> p_paid_on then
    raise exception 'the month of % is closed', p_paid_on using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  perform erp.assert_bank_account(p_gl_account_id);
  if v_ref is not null and length(v_ref) > 80 then
    raise exception 'a reference is at most 80 characters' using errcode = 'check_violation', constraint = 'vat_return_reference_is_canonical';
  end if;
  insert into erp.vat_return_decision (decision_id, kind, vat_return_id, on_day, gl_account_id, reference, actor_id, decided_at)
  values (p_decision_id, 'paid', p_vat_return_id, p_paid_on, p_gl_account_id, v_ref, p_actor_id, p_decided_at);
end;
$$;

-- A return not paid cancelled, saying why: recorded by mistake, or filed again with corrections.
create or replace function erp.cancel_vat_return(
  p_decision_id uuid, p_vat_return_id uuid, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  s        record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_vat_return_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.vat_returns', 0));
  select * into s from erp.vat_returns_standing() x where x.vat_return_id = p_vat_return_id;
  if not found then
    raise exception 'no VAT return %', p_vat_return_id using errcode = 'no_data_found', constraint = 'vat_return_exists';
  end if;
  if s.cancelled then
    raise exception 'this return is cancelled' using errcode = 'restrict_violation', constraint = 'vat_return_is_cancelled';
  end if;
  if s.paid then
    raise exception 'a paid return is not cancelled' using errcode = 'restrict_violation', constraint = 'vat_return_is_paid';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the return is cancelled, at most 300 characters'
      using errcode = 'check_violation', constraint = 'vat_return_reason_is_canonical';
  end if;
  insert into erp.vat_return_decision (decision_id, kind, vat_return_id, reason, actor_id, decided_at)
  values (p_decision_id, 'cancelled', p_vat_return_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The books
-- ---------------------------------------------------------------------------

alter table erp.gl_entry_ledger drop constraint gl_entry_source_kind_is_known;
alter table erp.gl_entry_ledger add constraint gl_entry_source_kind_is_known check (source_kind in (
  'stock', 'stock_cost',
  'invoice', 'invoice_undone',
  'request_approved', 'request_cancelled', 'request_paid', 'request_unpaid',
  'payment_part', 'payment_part_void',
  'petty_spend', 'petty_spend_void', 'petty_top_up',
  'branch_stock', 'branch_month', 'till_day', 'till_day_replaced',
  'journal',
  'fixed_asset', 'fixed_asset_depreciation', 'fixed_asset_disposed', 'fixed_asset_cancelled',
  'bank_match', 'bank_match_undone',
  'customer_invoice', 'customer_invoice_cancelled', 'customer_receipt', 'customer_receipt_cancelled',
  'bank_booking', 'bank_booking_undone',
  'vat_return_filed', 'vat_return_paid', 'vat_return_cancelled'));

-- Filed: both VAT accounts cleared into VAT_DUE. Paid: VAT_DUE against the bank. Cancelled: the filing mirrored.
create or replace function erp.book_vat_returns()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in
    select d.* from erp.vat_return_decision d
     where d.kind = 'filed'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'vat_return_filed' and e.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book('vat_return_filed', r.decision_id, 'vat_return_filed', null, null, r.on_day, jsonb_build_array(
      jsonb_build_object('key', 'VAT_OUTPUT', 'amount', r.output_minor),
      jsonb_build_object('key', 'VAT_INPUT', 'amount', -r.input_minor),
      jsonb_build_object('key', 'VAT_DUE', 'amount', -r.net_minor)));
    v_n := v_n + 1;
  end loop;
  for r in
    select d.*, f.net_minor as owed from erp.vat_return_decision d
      join erp.vat_return_decision f on f.vat_return_id = d.vat_return_id and f.kind = 'filed'
     where d.kind = 'paid'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'vat_return_paid' and e.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book('vat_return_paid', r.decision_id, 'vat_return_paid', null, null, r.on_day, jsonb_build_array(
      jsonb_build_object('key', 'VAT_DUE', 'amount', r.owed),
      jsonb_build_object('account_id', r.gl_account_id, 'amount', -r.owed)));
    v_n := v_n + 1;
  end loop;
  for r in
    select d.decision_id, d.decided_at, f.decision_id as filed_id from erp.vat_return_decision d
      join erp.vat_return_decision f on f.vat_return_id = d.vat_return_id and f.kind = 'filed'
     where d.kind = 'cancelled'
       and exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'vat_return_filed' and e.source_id = f.decision_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'vat_return_cancelled' and e.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book_mirror('vat_return_cancelled', r.decision_id, 'reversal', 'vat_return_filed', null,
                               erp.gl_riyadh_day(r.decided_at), array['vat_return_filed'], array[r.filed_id]);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function erp.book_books()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.apply_bank_rules();
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets() + erp.book_bank()
       + erp.book_customers() + erp.book_bank_bookings() + erp.book_vat_returns();
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- A period's figures, as a return would keep them, and the return standing over it, if any.
create or replace function erp.vat_return_figures(p_actor_id uuid, p_from date, p_to date)
returns table (output_minor bigint, input_minor bigint, net_minor bigint, entries integer, vat_return_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  perform erp.book_books();
  return query
  select f.output_minor, f.input_minor, f.output_minor - f.input_minor, f.entries,
         (select s.vat_return_id from erp.vat_returns_standing() s
           where not s.cancelled and s.period_from < p_to and s.period_to > p_from order by s.period_from limit 1)
    from erp.vat_figures(p_from, p_to) f;
end;
$$;

-- Every entry behind a period's figures: which side, its day, what it books, and how much VAT.
create or replace function erp.vat_return_entries(p_actor_id uuid, p_from date, p_to date)
returns table (entry_id uuid, entry_date date, source_kind text, about text, reverses_kind text, side text, vat_minor bigint)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  perform erp.book_books();
  return query
  select e.entry_id, e.entry_date, e.source_kind, e.about, e.reverses_kind,
         case when a.sys_key = 'VAT_OUTPUT' then 'output' else 'input' end,
         (case when a.sys_key = 'VAT_OUTPUT' then -sum(l.amount_minor) else sum(l.amount_minor) end)::bigint
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key in ('VAT_OUTPUT', 'VAT_INPUT')
     and e.source_kind not in ('vat_return_filed', 'vat_return_paid', 'vat_return_cancelled')
     and e.entry_date >= p_from and e.entry_date < p_to
   group by e.entry_id, e.entry_date, e.seq, e.source_kind, e.about, e.reverses_kind, a.sys_key
   order by e.entry_date, e.seq;
end;
$$;

-- The returns recorded, newest period first, with what became of each.
create or replace function erp.vat_returns(p_actor_id uuid)
returns table (
  vat_return_id uuid, period_from date, period_to date, output_minor bigint, input_minor bigint, net_minor bigint,
  filed_on date, reference text, filed_by_en text, filed_by_ar text, status text, paid_on date, paid_account_code text,
  paid_account_en text, paid_account_ar text, paid_reference text, cancel_reason text, last_decision_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select f.vat_return_id, f.period_from, f.period_to, f.output_minor, f.input_minor, f.net_minor, f.on_day, f.reference,
         p.full_name_en, p.full_name_ar,
         case when c.decision_id is not null then 'cancelled' when y.decision_id is not null then 'paid'
              when f.net_minor > 0 then 'to_pay' else 'filed' end,
         y.on_day, a.code, a.name_en, a.name_ar, y.reference, c.reason,
         coalesce(c.decision_id, y.decision_id, f.decision_id)
    from erp.vat_return_decision f
    join erp.person p on p.person_id = f.actor_id
    left join erp.vat_return_decision y on y.vat_return_id = f.vat_return_id and y.kind = 'paid'
    left join erp.gl_account a on a.gl_account_id = y.gl_account_id
    left join erp.vat_return_decision c on c.vat_return_id = f.vat_return_id and c.kind = 'cancelled'
   where f.kind = 'filed'
   order by f.period_from desc, f.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.vat_return_decision enable row level security;
alter table erp.vat_return_decision force row level security;
create policy erp_read_all on erp.vat_return_decision for select to erp_read using (true);

revoke all on erp.vat_return_decision from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.file_vat_return(uuid, uuid, date, date, date, text, uuid, timestamptz),
  erp.pay_vat_return(uuid, uuid, date, uuid, text, uuid, timestamptz),
  erp.cancel_vat_return(uuid, uuid, text, uuid, timestamptz),
  erp.vat_return_figures(uuid, date, date),
  erp.vat_return_entries(uuid, date, date),
  erp.vat_returns(uuid)
to erp_app;

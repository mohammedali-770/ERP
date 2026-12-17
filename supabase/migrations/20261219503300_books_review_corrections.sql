-- 0333 · The books, corrections found in review of the merge's books
--
-- Requirements: FIN-001 · FIN-004 · PRG-014
-- ADR-0331 · ADR-0317 · the Spicy Meal merge plan, Phase F
--
-- 1. The cash flow (0330). Whether an entry moving cash is an opening balance was read as
--    bool_or(sys_key = 'OPENING'); an entry whose accounts carry no system key at all (a
--    journal from the bank to an account added by hand, say) made that null, not false, so
--    the entry was neither an opening balance nor a flow, and its cash fell into "what the
--    movements do not explain". It is now false where no line is the opening balance.
--
-- 2. A month closed while an entry is booked into it (0317). The check that an entry's month
--    is open read erp.gl_period without waiting for a close in flight, so a journal posted, or
--    anything the books booked, while erp.close_gl_month() was still open landed in the month
--    that close then shut. The check now takes the period lock shared, which the close takes
--    for good: an entry waits for a close in flight and then reads it, and a close waits for
--    entries in flight, so what it closes is what the month holds. A db:check race holds it.
--
-- 3. A customer's invoice cancelled, or credited, while money received is set against it
--    (0326). Money received is set against invoices under the customer's lock; a cancellation
--    and a credit note locked only the invoice, so a receipt in flight could set money against
--    an invoice being cancelled, or past what a credit note left owed. Both now take the
--    customer's lock first, as money received does, and so does a receipt's cancellation, which
--    sets other money received again. A db:check race holds the cancellation. A credit note's
--    e-invoice number is now held to one standing record, as an invoice's always was.
--
-- 4. VAT booked late into a period a return was already filed for (0328). A return's figures
--    were the period's VAT lines, so anything the books booked into a filed period afterwards (a
--    supplier invoice recorded late, a journal posted late) was in no return, and stayed on the
--    VAT accounts for good. A line booked after the return standing over its day was filed is
--    now carried into the next return filed after it was booked, as ZATCA takes a correction in
--    the next return; it is left out of the filed period's own figures. Which came first is read
--    from the clock, so an entry's and a filing's recorded_at now take clock_timestamp().
--
-- 5. Fixed assets (0318). A disposal dated back into months already depreciated kept that
--    depreciation and put its gain or loss on the depreciated value; it now takes back, in the
--    disposal's own entry, the depreciation booked for the month it left and after, so the gain
--    or loss is on what it was worth that day. An asset whose life was shortened below the
--    months already booked was never depreciated to its end; the rest is now booked in the next
--    month. And the books are swept one session at a time: the fixed assets, bank, customers and
--    VAT parts took no sweep lock, so two reads at once collided on the same entry.
--
-- 6. Numbers past 9999 (0317, 0326). lpad(…, 4, '0') cuts a longer number to four characters, so
--    the year's 10,000th journal, customer invoice, credit note or receipt would have been
--    numbered as its 1,000th, and refused. A number now keeps every digit past the fourth.
--
-- 7. A branch's waste (0316). A reversal of waste already booked was priced again at the cost of
--    the day of the sweep that found it, so a cost changed in between left WASTE holding the
--    difference; it now mirrors the entry it reverses. And a cost worked out from a movement holds
--    from the moment the stock moved, not from when the sweep costed it, so shelves and waste are
--    valued at the cost of their own day.

-- (1) The cash flow, an entry with no opening line counted as a flow.
create or replace function erp.gl_cash_flow(p_actor_id uuid, p_from date, p_to date)
returns table (flow_key text, amount_minor bigint)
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
  with cash as (
    select a.gl_account_id from erp.gl_account a where a.statement_group = 'cash'
  ), moved as (
    -- the period's entries that move cash, and whether each is an opening balance
    select e.entry_id,
           coalesce(bool_or(a.sys_key = 'OPENING'), false) as opening,
           sum(l.amount_minor) filter (where l.gl_account_id in (select c.gl_account_id from cash c)) as cash_delta
      from erp.gl_entry_ledger e
      join erp.gl_line_ledger l on l.entry_id = e.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.entry_date >= p_from and e.entry_date < p_to
     group by e.entry_id
    having bool_or(l.gl_account_id in (select c.gl_account_id from cash c))
  ), flows as (
    select erp.gl_cash_flow_key(a.account_type, a.statement_group, a.sys_key) as k, -sum(l.amount_minor) as amount
      from moved m
      join erp.gl_line_ledger l on l.entry_id = m.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where not m.opening and l.gl_account_id not in (select c.gl_account_id from cash c)
     group by 1
  ), keys (k, n) as (
    values ('customers', 1), ('sales', 2), ('suppliers', 3), ('expenses', 4), ('tax', 5), ('advances', 6),
           ('stock', 7), ('other_operating', 8), ('assets', 9), ('loans', 10), ('owners', 11)
  )
  select x.k, x.amount::bigint from (
    select 'cash_opening' as k, 0 as n,
           coalesce((select sum(l.amount_minor) from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
                      where e.entry_date < p_from and l.gl_account_id in (select c.gl_account_id from cash c)), 0) as amount
    union all
    select 'opening_entries', 0.5, coalesce((select sum(m.cash_delta) from moved m where m.opening), 0)
    union all
    select keys.k, keys.n, coalesce(f.amount, 0) from keys left join flows f on f.k = keys.k
    union all
    select 'cash_closing', 12,
           coalesce((select sum(l.amount_minor) from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
                      where e.entry_date < p_to and l.gl_account_id in (select c.gl_account_id from cash c)), 0)
  ) x
  order by x.n;
end;
$$;

comment on function erp.gl_cash_flow(uuid, date, date) is
  'The cash flow statement, the Spicy Meal ERP''s cashFlow() (ADR-0331): cash at the start, each class of what moved it, opening balances apart, and cash at the end. Read on finance.ledger.';

-- (2) The month's check takes the period lock shared first.
create or replace function erp.gl_entry_in_an_open_month()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_day date;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.gl_period', 0));
  v_day := erp.gl_open_day(new.entry_date);
  if v_day <> new.entry_date then
    if new.source_kind = 'journal' then
      raise exception 'the month of % is closed', new.entry_date
        using errcode = 'restrict_violation', constraint = 'gl_month_closed';
    end if;
    new.booked_for := new.entry_date;
    new.entry_date := v_day;
  end if;
  return new;
end;
$$;

-- (3) A credit note and a cancellation take the customer's lock first.
create or replace function erp.record_customer_credit(
  p_credit_id    uuid,
  p_invoice_id   uuid,
  p_credit_date  date,
  p_einvoice_no  text,
  p_reason       text,
  p_lines        jsonb,
  p_actor_id     uuid,
  p_decided_at   timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i        erp.customer_invoice;
  v_open   bigint;
  v_no     text;
  v_reason text := nullif(btrim(p_reason), '');
  v_t      record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_invoice:' || p_credit_id::text, 0));
  if exists (select 1 from erp.customer_invoice x where x.customer_invoice_id = p_credit_id) then
    raise exception 'credit note % is already recorded', p_credit_id
      using errcode = 'unique_violation', constraint = 'customer_invoice_pkey';
  end if;
  -- The customer's lock first, as money received and invoices take it, so nothing is set
  -- against the invoice while this reads it (0333).
  perform 1 from erp.customer c
   where c.customer_id = (select x.customer_id from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id)
     for update;
  select x.* into i from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id for update;
  if not found then
    raise exception 'no invoice %', p_invoice_id using errcode = 'no_data_found', constraint = 'customer_invoice_exists';
  end if;
  if i.kind <> 'invoice' or i.status <> 'issued' then
    raise exception 'a credit note is made against an issued invoice'
      using errcode = 'restrict_violation', constraint = 'customer_credit_on_issued_invoice';
  end if;
  if p_credit_date is null or p_credit_date < i.invoice_date then
    raise exception 'a credit note is not dated before its invoice'
      using errcode = 'check_violation', constraint = 'customer_credit_day_after_invoice';
  end if;
  perform erp.assert_customer_month_open(p_credit_date);
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the credit note is given, at most 300 characters'
      using errcode = 'check_violation', constraint = 'customer_invoice_notes_are_canonical';
  end if;
  if p_einvoice_no is not null and (btrim(p_einvoice_no) = '' or length(btrim(p_einvoice_no)) > 60) then
    raise exception 'an e-invoice number is at most 60 characters'
      using errcode = 'check_violation', constraint = 'customer_einvoice_no_is_canonical';
  end if;
  -- One standing record to an e-invoice number, a credit note's as an invoice's (0333).
  if nullif(btrim(p_einvoice_no), '') is not null then
    perform pg_advisory_xact_lock(hashtextextended('erp.customer_einvoice:' || btrim(p_einvoice_no), 0));
    if exists (select 1 from erp.customer_invoice x where x.einvoice_no = btrim(p_einvoice_no) and x.status = 'issued') then
      raise exception 'e-invoice % is already recorded', btrim(p_einvoice_no)
        using errcode = 'unique_violation', constraint = 'customer_einvoice_no_is_unique';
    end if;
  end if;
  select o.open_minor into v_open from erp.customer_invoice_open(i.customer_invoice_id) o;
  select * into v_t from erp.check_customer_lines(p_lines);
  if v_t.subtotal + v_t.vat > v_open then
    raise exception 'the credit note is more than is still owed on % (% halalas)', i.number, v_open
      using errcode = 'restrict_violation', constraint = 'customer_credit_within_open';
  end if;
  v_no := erp.customer_next_number('CN', p_credit_date);
  insert into erp.customer_invoice (customer_invoice_id, number, kind, credit_of, einvoice_no, customer_id, invoice_date, due_date,
                                    branch_id, gl_account_id, subtotal_minor, vat_minor, total_minor, notes, status, created_by, created_at)
  values (p_credit_id, v_no, 'credit', i.customer_invoice_id, nullif(btrim(p_einvoice_no), ''), i.customer_id, p_credit_date,
          p_credit_date, i.branch_id, i.gl_account_id, v_t.subtotal, v_t.vat, v_t.subtotal + v_t.vat, v_reason, 'issued',
          p_actor_id, p_decided_at);
  insert into erp.customer_invoice_line (customer_invoice_id, line_no, description, quantity, unit_price_minor, vat_rate_bp,
                                         amount_minor, vat_minor)
  select p_credit_id, x.line_no, x.description, x.quantity, x.unit_price_minor, x.vat_rate_bp, x.amount_minor, x.vat_minor
    from jsonb_to_recordset(v_t.lines) as x (line_no integer, description text, quantity numeric, unit_price_minor bigint,
                                             vat_rate_bp integer, amount_minor bigint, vat_minor bigint);
  return v_no;
end;
$$;

create or replace function erp.cancel_customer_record(
  p_decision_id  uuid,
  p_invoice_id   uuid,
  p_receipt_id   uuid,
  p_reason       text,
  p_actor_id     uuid,
  p_decided_at   timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i        erp.customer_invoice;
  r        erp.customer_receipt;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'approve', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_cancel_log:' || p_decision_id::text, 0));
  if exists (select 1 from erp.customer_cancel_log d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'customer_cancel_log_pkey';
  end if;
  if (p_invoice_id is null) = (p_receipt_id is null) then
    raise exception 'name one invoice, credit note or receipt'
      using errcode = 'check_violation', constraint = 'customer_cancel_names_one';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why it is cancelled, at most 300 characters'
      using errcode = 'check_violation', constraint = 'customer_cancel_reason_is_canonical';
  end if;
  if p_invoice_id is not null then
    -- The customer's lock first, as money received and invoices take it, so nothing is set
    -- against the invoice while this reads it (0333).
    perform 1 from erp.customer c
     where c.customer_id = (select x.customer_id from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id)
       for update;
    select x.* into i from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id for update;
    if not found then
      raise exception 'no invoice %', p_invoice_id using errcode = 'no_data_found', constraint = 'customer_invoice_exists';
    end if;
    if i.status <> 'issued'
       or exists (select 1 from erp.customer_allocation a join erp.customer_receipt rr on rr.customer_receipt_id = a.customer_receipt_id
                   where a.customer_invoice_id = i.customer_invoice_id and rr.status = 'posted')
       or exists (select 1 from erp.customer_invoice x where x.credit_of = i.customer_invoice_id and x.status = 'issued') then
      raise exception 'only an issued invoice with no money set against it and no credit note on it is cancelled; give a credit note instead'
        using errcode = 'restrict_violation', constraint = 'customer_invoice_cannot_cancel';
    end if;
    perform erp.assert_customer_month_open(i.invoice_date);
    insert into erp.customer_cancel_log (decision_id, customer_invoice_id, reason, actor_id, decided_at)
    values (p_decision_id, i.customer_invoice_id, v_reason, p_actor_id, p_decided_at);
    update erp.customer_invoice set status = 'cancelled', cancel_decision_id = p_decision_id
     where customer_invoice_id = i.customer_invoice_id;
    -- money a credit note's cancellation leaves owed is set again from what is unapplied
    perform erp.apply_customer_money(i.customer_id);
  else
    perform 1 from erp.customer c
     where c.customer_id = (select x.customer_id from erp.customer_receipt x where x.customer_receipt_id = p_receipt_id)
       for update;
    select x.* into r from erp.customer_receipt x where x.customer_receipt_id = p_receipt_id for update;
    if not found then
      raise exception 'no receipt %', p_receipt_id using errcode = 'no_data_found', constraint = 'customer_receipt_exists';
    end if;
    if r.status <> 'posted' then
      raise exception 'this money received is already cancelled'
        using errcode = 'restrict_violation', constraint = 'customer_receipt_cannot_cancel';
    end if;
    perform erp.assert_customer_month_open(r.receipt_date);
    insert into erp.customer_cancel_log (decision_id, customer_receipt_id, reason, actor_id, decided_at)
    values (p_decision_id, r.customer_receipt_id, v_reason, p_actor_id, p_decided_at);
    update erp.customer_receipt set status = 'cancelled', cancel_decision_id = p_decision_id
     where customer_receipt_id = r.customer_receipt_id;
    -- what it paid is owed again, and money left over from other receipts goes to it
    perform erp.apply_customer_money(r.customer_id);
  end if;
end;
$$;

-- (4) VAT booked late is carried into the next return.
alter table erp.gl_entry_ledger alter column recorded_at set default clock_timestamp();
alter table erp.vat_return_decision alter column recorded_at set default clock_timestamp();

-- The entries behind a period's VAT: those dated in it, unless booked after a return standing
-- over their day was filed; and those dated before it that were booked after the return standing
-- over their day was filed, unless a return filed after they were booked, for a period between,
-- has already carried them.
create or replace function erp.vat_entries_of(p_from date, p_to date)
returns table (entry_id uuid)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  with standing as (
    select f.period_from, f.period_to, f.recorded_at
      from erp.vat_return_decision f
     where f.kind = 'filed'
       and not exists (select 1 from erp.vat_return_decision c where c.vat_return_id = f.vat_return_id and c.kind = 'cancelled')
  )
  select e.entry_id
    from erp.gl_entry_ledger e
   where e.source_kind not in ('vat_return_filed', 'vat_return_paid', 'vat_return_cancelled')
     and e.entry_date < p_to
     and exists (select 1 from erp.gl_line_ledger l join erp.gl_account a on a.gl_account_id = l.gl_account_id
                  where l.entry_id = e.entry_id and a.sys_key in ('VAT_OUTPUT', 'VAT_INPUT'))
     and case
           when e.entry_date >= p_from then
             not exists (select 1 from standing s
                          where s.period_from <= e.entry_date and s.period_to > e.entry_date and s.recorded_at < e.recorded_at)
           else
             exists (select 1 from standing s
                      where s.period_from <= e.entry_date and s.period_to > e.entry_date and s.recorded_at < e.recorded_at)
             and not exists (select 1 from standing r
                              where r.period_from > e.entry_date and r.period_from < p_from and r.recorded_at > e.recorded_at)
         end
$$;

create or replace function erp.vat_figures(p_from date, p_to date)
returns table (output_minor bigint, input_minor bigint, entries integer)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(-sum(l.amount_minor) filter (where a.sys_key = 'VAT_OUTPUT'), 0)::bigint,
         coalesce(sum(l.amount_minor) filter (where a.sys_key = 'VAT_INPUT'), 0)::bigint,
         count(distinct l.entry_id)::integer
    from erp.gl_line_ledger l
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key in ('VAT_OUTPUT', 'VAT_INPUT')
     and l.entry_id in (select v.entry_id from erp.vat_entries_of(p_from, p_to) v)
$$;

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
     and e.entry_id in (select v.entry_id from erp.vat_entries_of(p_from, p_to) v)
   group by e.entry_id, e.entry_date, e.seq, e.source_kind, e.about, e.reverses_kind, a.sys_key
   order by e.entry_date, e.seq;
end;
$$;

-- (5) Fixed assets: a disposal dated back, a life shortened; and one sweep at a time.
create or replace function erp.book_fixed_assets()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a        erp.fixed_asset;
  v_n      integer := 0;
  v_today  date := (now() at time zone 'Asia/Riyadh')::date;
  -- The last month that has ended: this month on its last day, else the month before.
  v_last   date;
  v_fa     text;
  v_fad    text;
  v_place  jsonb;
  v_month  date;
  v_k      integer;
  v_base   bigint;
  v_done   bigint;
  v_amt    bigint;
  v_gain   bigint;
  v_after  bigint;
  v_ids    uuid[];
  v_kinds  text[];
begin
  v_last := case when (date_trunc('month', v_today) + interval '1 month - 1 day')::date <= v_today
                 then date_trunc('month', v_today)::date
                 else (date_trunc('month', v_today) - interval '1 month')::date end;
  for a in select x.* from erp.fixed_asset x order by x.code loop
    v_fa := 'FA:' || upper(a.category);
    v_fad := 'FAD:' || upper(a.category);
    select case when f.facility_type = 'branch' then jsonb_build_object('branch_id', f.facility_id)
                else jsonb_build_object('facility_id', f.facility_id) end
      into v_place from erp.facility f where f.facility_id = a.facility_id;
    v_place := coalesce(v_place, '{}'::jsonb);

    -- Cancelled: mirror whatever it booked, once.
    if a.status = 'cancelled' then
      if exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id)
         and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset_cancelled' and e.source_id = a.fixed_asset_id) then
        select array_agg(e.source_kind), array_agg(e.source_id) into v_kinds, v_ids
          from erp.gl_entry_ledger e
         where (e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id)
            or (e.source_kind = 'fixed_asset_depreciation' and e.about = a.fixed_asset_id::text);
        perform erp.gl_book_mirror('fixed_asset_cancelled', a.fixed_asset_id, 'reversal', 'fixed_asset', a.facility_id,
                                   erp.gl_riyadh_day((select d.decided_at from erp.fixed_asset_decision d where d.decision_id = a.as_of_decision_id)),
                                   v_kinds, v_ids);
        v_n := v_n + 1;
      end if;
      continue;
    end if;

    -- Bought, or owned when the books started.
    if not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id) then
      perform erp.gl_book('fixed_asset', a.fixed_asset_id, 'fixed_asset', null, a.facility_id, a.acquired_on,
        jsonb_build_array(
          jsonb_build_object('key', v_fa, 'amount', a.cost_minor) || v_place,
          jsonb_build_object('key', v_fad, 'amount', -a.opening_accum_minor) || v_place,
          jsonb_build_object('key', 'VAT_INPUT', 'amount', a.vat_minor),
          case a.funding
            when 'opening' then jsonb_build_object('key', 'OPENING', 'amount', -(a.cost_minor - a.opening_accum_minor))
            when 'supplier' then jsonb_build_object('key', 'AP', 'amount', -(a.cost_minor + a.vat_minor), 'supplier_id', a.supplier_id)
            else jsonb_build_object('account_id', a.paid_account_id, 'amount', -(a.cost_minor + a.vat_minor))
          end));
      v_n := v_n + 1;
    end if;

    -- Depreciation, month by month: what is left over the months left; the last month the rest.
    v_base := a.cost_minor - a.salvage_minor - a.opening_accum_minor;
    v_done := erp.fixed_asset_depreciated(a.fixed_asset_id);
    v_month := date_trunc('month', a.acquired_on)::date;
    v_k := 0;
    -- Past its life only while something is left, as when its life was shortened below the
    -- months already booked: the rest is booked in the next month (0333).
    while v_month <= v_last and (v_k < a.life_months or v_done < v_base)
          and (a.status <> 'disposed' or v_month < date_trunc('month', a.disposed_on)::date) loop
      if not exists (select 1 from erp.gl_entry_ledger e
                      where e.source_kind = 'fixed_asset_depreciation' and e.source_id = erp.fixed_asset_month_id(a.fixed_asset_id, v_month)) then
        v_amt := case when v_k >= a.life_months - 1 then v_base - v_done
                      else (v_base - v_done) / (a.life_months - v_k) end;
        if v_amt > 0 then
          -- about holds the asset, so its months are found together.
          perform erp.gl_book('fixed_asset_depreciation', erp.fixed_asset_month_id(a.fixed_asset_id, v_month), a.fixed_asset_id::text,
            null, a.facility_id, (v_month + interval '1 month - 1 day')::date,
            jsonb_build_array(
              jsonb_build_object('key', 'DEPRECIATION', 'amount', v_amt) || v_place,
              jsonb_build_object('key', v_fad, 'amount', -v_amt) || v_place));
          v_done := v_done + v_amt;
          v_n := v_n + 1;
        end if;
      end if;
      v_month := (v_month + interval '1 month')::date;
      v_k := v_k + 1;
    end loop;

    -- Sold or written off: off the books at cost and its depreciation, the money in, a gain or a loss.
    if a.status = 'disposed'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset_disposed' and e.source_id = a.fixed_asset_id) then
      v_done := a.opening_accum_minor + erp.fixed_asset_depreciated(a.fixed_asset_id);
      -- Depreciation already booked for the month it left or after (a disposal dated back) is
      -- taken back in the same entry, so its gain or loss is on what it was worth that day (0333).
      select coalesce(sum(l.amount_minor), 0)::bigint into v_after
        from erp.gl_entry_ledger e
        join erp.gl_line_ledger l on l.entry_id = e.entry_id
        join erp.gl_account g on g.gl_account_id = l.gl_account_id
       where e.source_kind = 'fixed_asset_depreciation' and e.about = a.fixed_asset_id::text and g.sys_key = 'DEPRECIATION'
         and coalesce(e.booked_for, e.entry_date) >= date_trunc('month', a.disposed_on)::date;
      v_gain := a.proceeds_minor - (a.cost_minor - (v_done - v_after));
      perform erp.gl_book('fixed_asset_disposed', a.fixed_asset_id, 'fixed_asset_disposed', null, a.facility_id, a.disposed_on,
        jsonb_build_array(
          jsonb_build_object('key', v_fad, 'amount', v_done) || v_place,
          jsonb_build_object('key', v_fa, 'amount', -a.cost_minor) || v_place,
          jsonb_build_object('account_id', a.proceeds_account_id, 'amount', a.proceeds_minor),
          jsonb_build_object('key', 'DEPRECIATION', 'amount', -v_after) || v_place,
          case when v_gain > 0 then jsonb_build_object('key', 'ASSET_GAIN', 'amount', -v_gain) || v_place
               else jsonb_build_object('key', 'ASSET_LOSS', 'amount', -v_gain) || v_place end));
      v_n := v_n + 1;
    end if;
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
  -- One sweep at a time: every part books what is not yet booked, and two at once collided on
  -- gl_entry_books_its_source_once; a read that finds a sweep in flight reads without one (0333).
  if not pg_try_advisory_xact_lock(hashtextextended('erp.gl_book_sweep', 0)) then
    return 0;
  end if;
  perform erp.apply_bank_rules();
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets() + erp.book_bank()
       + erp.book_customers() + erp.book_bank_bookings() + erp.book_vat_returns();
end;
$$;

-- (6) Numbers keep every digit past the fourth.
create or replace function erp.gl_next_journal_number(p_day date)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select 'JV-' || to_char(p_day, 'YYYY') || '-' || lpad(n::text, greatest(4, length(n::text)), '0')
    from (select coalesce(max(substr(j.number, 9)::integer), 0) + 1 as n
            from erp.gl_journal j where j.number like 'JV-' || to_char(p_day, 'YYYY') || '-%') x
$$;

create or replace function erp.customer_next_number(p_prefix text, p_day date)
returns text
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_y    text := to_char(p_day, 'YYYY');
  v_like text := p_prefix || '-' || v_y || '-%';
  v_next integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_number:' || p_prefix || v_y, 0));
  if p_prefix = 'RV' then
    select coalesce(max(split_part(x.number, '-', 3)::integer), 0) + 1 into v_next from erp.customer_receipt x where x.number like v_like;
  else
    select coalesce(max(split_part(x.number, '-', 3)::integer), 0) + 1 into v_next from erp.customer_invoice x where x.number like v_like;
  end if;
  return p_prefix || '-' || v_y || '-' || lpad(v_next::text, greatest(4, length(v_next::text)), '0');
end;
$$;

-- (7) A branch's waste reversed mirrors what was booked; costs by the moment stock moved.
create or replace function erp.gl_cost_at(p_item_id uuid, p_day date)
returns numeric
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  -- A cost worked out from a movement holds from the moment the stock moved, however late the
  -- sweep costed it; a person's cost from when it was set (0333).
  select coalesce(
    (select l.unit_cost_after
       from erp.stock_cost_ledger l
       join erp.facility f on f.facility_id = l.facility_id and f.facility_type in ('warehouse', 'factory')
       left join erp.stock_ledger s on s.entry_id = l.entry_id
      where l.item_id = p_item_id and l.unit_cost_after is not null
        and (coalesce(s.occurred_at, l.costed_at) at time zone 'Asia/Riyadh')::date <= p_day
      order by coalesce(s.occurred_at, l.costed_at) desc, l.cost_entry_id desc
      limit 1),
    (select l.unit_cost_after
       from erp.stock_cost_ledger l
       join erp.facility f on f.facility_id = l.facility_id and f.facility_type in ('warehouse', 'factory')
      where l.item_id = p_item_id and l.unit_cost_after is not null
      order by l.costed_at, l.cost_entry_id
      limit 1),
    0)
$$;

create or replace function erp.book_branches()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r       record;
  v_n     integer := 0;
  v_value bigint;
  v_prev  bigint;
  v_inv   uuid;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.gl_book_sweep', 0)) then
    return 0;
  end if;

  -- 1. Waste, damage and expiry at a branch, and their reversals.
  for r in
    select s.decision_id, s.kind, s.facility_id, s.business_date, t.kind as target_kind,
           round(sum(case l.direction when 'out' then l.base_quantity else -l.base_quantity end
                     * erp.gl_cost_at(l.item_id, s.business_date)))::bigint as v
      from erp.stock_decision s
      join erp.facility f on f.facility_id = s.facility_id and f.facility_type = 'branch'
      left join erp.stock_decision t on t.decision_id = s.reverses_decision_id
      join erp.stock_ledger l on l.decision_id = s.decision_id
     where (s.kind in ('waste', 'damage', 'expiry') or (s.kind = 'reversal' and t.kind in ('waste', 'damage', 'expiry')))
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'branch_stock' and e.source_id = s.decision_id)
       -- a reversal of waste already booked mirrors that entry below, never priced again (0333)
       and not (s.kind = 'reversal' and exists (select 1 from erp.gl_entry_ledger e
                                                where e.source_kind = 'branch_stock' and e.source_id = t.decision_id))
     group by s.decision_id, s.kind, s.facility_id, s.business_date, t.kind, s.seq
     order by s.seq
  loop
    perform erp.gl_book('branch_stock', r.decision_id, r.kind, r.target_kind, r.facility_id, r.business_date, jsonb_build_array(
      jsonb_build_object('key', 'WASTE', 'amount', r.v, 'branch_id', r.facility_id),
      jsonb_build_object('key', 'COGS_FOOD', 'amount', -r.v, 'branch_id', r.facility_id)));
    v_n := v_n + 1;
  end loop;

  -- 1b. A reversal of waste already booked mirrors what was booked, whatever the cost is now.
  for r in
    select s.decision_id, s.facility_id, s.business_date, t.kind as target_kind, t.decision_id as target_id
      from erp.stock_decision s
      join erp.facility f on f.facility_id = s.facility_id and f.facility_type = 'branch'
      join erp.stock_decision t on t.decision_id = s.reverses_decision_id and t.kind in ('waste', 'damage', 'expiry')
     where s.kind = 'reversal'
       and exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'branch_stock' and e.source_id = t.decision_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'branch_stock' and e.source_id = s.decision_id)
     order by s.seq
  loop
    perform erp.gl_book_mirror('branch_stock', r.decision_id, 'reversal', r.target_kind, r.facility_id, r.business_date,
                               array['branch_stock'], array[r.target_id]);
    v_n := v_n + 1;
  end loop;

  -- 2. The shelves at the end of each month over for two days: its last closing count, at cost.
  v_inv := erp.gl_account_for('INV_BRANCHES');
  for r in
    select distinct on (c.facility_id, date_trunc('month', c.business_day))
           c.facility_id, c.decision_id, c.business_day, c.closes_at,
           (date_trunc('month', c.business_day) + interval '1 month - 1 day')::date as month_end,
           md5('branch_month:' || c.facility_id::text || ':' || to_char(c.business_day, 'YYYY-MM'))::uuid as source_id
      from erp.branch_closing_count_log c
     where (date_trunc('month', c.business_day) + interval '1 month + 1 day')::date <= v_today
     order by c.facility_id, date_trunc('month', c.business_day), c.business_day desc, c.recorded_at desc
  loop
    continue when exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'branch_month' and e.source_id = r.source_id);
    select coalesce(round(sum(h.on_hand * erp.gl_cost_at(h.item_id, r.business_day))), 0)::bigint into v_value
      from (select l.item_id, sum(case l.direction when 'in' then l.base_quantity else -l.base_quantity end) as on_hand
              from erp.stock_ledger l
             where l.facility_id = r.facility_id
               and l.occurred_at <= r.closes_at
             group by l.item_id) h;
    select coalesce(sum(l.amount_minor), 0)::bigint into v_prev
      from erp.gl_line_ledger l where l.gl_account_id = v_inv and l.branch_id = r.facility_id;
    perform erp.gl_book('branch_month', r.source_id, 'branch_shelf', null, r.facility_id, r.month_end, jsonb_build_array(
      jsonb_build_object('key', 'INV_BRANCHES', 'amount', v_value - v_prev, 'branch_id', r.facility_id),
      jsonb_build_object('key', 'BRANCH_STOCK_CHANGE', 'amount', v_prev - v_value, 'branch_id', r.facility_id)));
    v_n := v_n + 1;
  end loop;

  -- 3. Till sales: each branch's standing import of a day; a day imported again, mirrored first.
  for r in
    select d.branch_id, d.sale_day, d.as_of_decision_id,
           md5('till_day:' || d.as_of_decision_id::text || ':' || d.branch_id::text || ':' || d.sale_day::text)::uuid as source_id,
           coalesce(sum(t.stated_amount_minor), 0)::bigint as stated, coalesce(sum(t.amount_minor), 0)::bigint as net
      from erp.till_sales_day d
      left join erp.till_sale_line t on t.decision_id = d.as_of_decision_id and t.branch_id = d.branch_id and t.sale_day = d.sale_day
     group by d.branch_id, d.sale_day, d.as_of_decision_id
  loop
    continue when exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'till_day' and e.source_id = r.source_id);
    perform erp.gl_book_mirror('till_day_replaced', e.source_id, 'reversal', 'till_day', r.branch_id, r.sale_day,
                               array['till_day'], array[e.source_id])
       from erp.gl_entry_ledger e
      where e.source_kind = 'till_day' and e.facility_id = r.branch_id and e.entry_date = r.sale_day
        and not exists (select 1 from erp.gl_entry_ledger x where x.source_kind = 'till_day_replaced' and x.source_id = e.source_id);
    perform erp.gl_book('till_day', r.source_id, 'till_day', null, r.branch_id, r.sale_day, jsonb_build_array(
      jsonb_build_object('key', 'CLEARING', 'amount', r.stated, 'branch_id', r.branch_id),
      jsonb_build_object('key', 'SALES_FOOD', 'amount', -r.net, 'branch_id', r.branch_id),
      jsonb_build_object('key', 'VAT_OUTPUT', 'amount', r.net - r.stated, 'branch_id', r.branch_id)));
    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

revoke execute on all functions in schema erp from public;
grant execute on function erp.gl_cash_flow(uuid, date, date) to erp_app;

grant execute on function
  erp.record_customer_credit(uuid, uuid, date, text, text, jsonb, uuid, timestamptz),
  erp.cancel_customer_record(uuid, uuid, uuid, text, uuid, timestamptz)
to erp_app;

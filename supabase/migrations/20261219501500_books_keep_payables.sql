-- 0315 · The books keep themselves, step 2b — payables, payments and petty cash are booked
--
-- Requirements: FIN-001 · FIN-004 · FIN-009 · CAP-P02 · PRG-014
-- ADR-0315 (proposed) · ADR-0314 · the Spicy Meal merge plan, Phase F (the books), step 2 · invariants I-6, I-7
--
-- 0314 booked stock. This books what the ERP records about money owed and paid, by the Spicy
-- Meal ERP's rules, each record ONCE, as one balanced entry, never changed: a mistake undone in
-- the records (an invoice voided, a part voided, a spend voided, a payment taken back) is booked
-- as a further entry that mirrors what it undoes.
--
-- WHICH ACCOUNTS (his rules)
--   a supplier invoice on an order, recorded
--                         VAT paid on purchases  /  suppliers (AP), its supplier — the goods
--                         were owed when they arrived (0314), the invoice adds the VAT
--   a supplier invoice on a contractor's bill, recorded
--                         maintenance (the bill's facility) + VAT paid  /  suppliers (AP)
--   either, rejected or voided once recorded
--                         the mirror of its recording
--   a recurring payment's request, approved
--                         its expense category's account, each cost centre's share  /  recurring
--                         bills to pay (AP_BILLS)
--   that request cancelled once approved
--                         the mirror of its approval
--   a payment request marked paid, or a part of it
--                         suppliers (AP) or recurring bills (AP_BILLS)  /  cash at head office
--                         when paid in cash, otherwise payments not yet tied to a bank account
--                         (CLEARING) — bank accounts are a later step; marked paid after parts,
--                         only what the parts left
--   a part voided         the mirror of the part
--   a payment taken back  the mirror of the payment and the parts it ended
--   a petty cash spend    its expense category's account (its cost centre)  /  the box's cash
--   a spend voided        the mirror of the spend
--   a top-up handed over  the box's cash  /  cash at head office, or CLEARING by bank transfer
--
-- ACCOUNTS MADE WHEN FIRST NEEDED (his dynamic ranges), recorded by nobody as 0314's stock accounts:
--   EXPCAT:<expense category>   expense, operating, 6110-6799 in tens, then 9000-9999
--   PETTY:<petty cash box>      asset, cash, 1121-1129, then 1600-1699, then 9000-9999
--
-- Not booked here: a payment change's adjustment of what an invoice is to pay (0052), a
-- contractor's bill never invoiced, branch shelves, sales and VAT returns. Later steps.

-- ---------------------------------------------------------------------------
-- The chart makes an expense category's and a petty cash box's account when first needed
-- ---------------------------------------------------------------------------

alter table erp.gl_account_decision drop constraint gl_account_sys_key_is_canonical;
alter table erp.gl_account_decision add constraint gl_account_sys_key_is_canonical check (
  sys_key is null or sys_key ~ '^[A-Z][A-Z_:]{1,39}$'
  or sys_key ~ '^(INV|EXPCAT|PETTY):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

create or replace function erp.gl_account_for(p_key text)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id    uuid;
  v_code  text;
  v_kind  text := split_part(p_key, ':', 1);
  v_ref   uuid;
  v_type  text;
  v_group text;
  v_en    text;
  v_ar    text;
  v_dec   uuid;
begin
  select a.gl_account_id into v_id from erp.gl_account a where a.sys_key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  if p_key !~ '^(INV|EXPCAT|PETTY):' then
    raise exception 'the books have no account for %', p_key
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_account', 0));
  select a.gl_account_id into v_id from erp.gl_account a where a.sys_key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  v_ref := substr(p_key, length(v_kind) + 2)::uuid;
  if v_kind = 'INV' then
    v_type := 'asset'; v_group := 'inventory';
    select 'Stock — ' || x.name_en, 'المخزون — ' || x.name_ar into v_en, v_ar from erp.facility x where x.facility_id = v_ref;
    select c::text into v_code
      from (select generate_series(1311, 1349) c union all select generate_series(9000, 9999)) s
     where not exists (select 1 from erp.gl_account a where a.code = s.c::text)
     order by (s.c >= 9000), s.c limit 1;
  elsif v_kind = 'EXPCAT' then
    v_type := 'expense'; v_group := 'operating';
    select x.name_en, x.name_ar into v_en, v_ar from erp.expense_category x where x.expense_category_id = v_ref;
    select c::text into v_code
      from (select generate_series(6110, 6799, 10) c union all select generate_series(9000, 9999)) s
     where not exists (select 1 from erp.gl_account a where a.code = s.c::text)
     order by (s.c >= 9000), s.c limit 1;
  else
    v_type := 'asset'; v_group := 'cash';
    select 'Petty cash — ' || x.name, 'العهدة النقدية — ' || x.name into v_en, v_ar from erp.petty_cash_box x where x.box_id = v_ref;
    select c::text into v_code
      from (select generate_series(1121, 1129) c union all select generate_series(1600, 1699)
            union all select generate_series(9000, 9999)) s
     where not exists (select 1 from erp.gl_account a where a.code = s.c::text)
     order by (s.c >= 9000), (s.c >= 1600), s.c limit 1;
  end if;
  if v_en is null then
    raise exception 'the books have no account for %', p_key
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  v_en := left(v_en, 120);
  v_ar := left(v_ar, 120);
  v_id := gen_random_uuid();
  v_dec := gen_random_uuid();
  insert into erp.gl_account_decision
    (decision_id, kind, gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, reason, actor_id, decided_at)
  values (v_dec, 'account_made', v_id, v_code, p_key, v_type, v_group, v_en, v_ar, true, null, null, now());
  insert into erp.gl_account (gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, as_of_decision_id)
  values (v_id, v_code, p_key, v_type, v_group, v_en, v_ar, true, v_dec);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The ledger learns what else it books, and a cost centre on a line
-- ---------------------------------------------------------------------------

alter table erp.gl_entry_ledger drop constraint gl_entry_source_kind_is_known;
alter table erp.gl_entry_ledger add constraint gl_entry_source_kind_is_known check (source_kind in (
  'stock', 'stock_cost',
  'invoice', 'invoice_undone',
  'request_approved', 'request_cancelled', 'request_paid', 'request_unpaid',
  'payment_part', 'payment_part_void',
  'petty_spend', 'petty_spend_void', 'petty_top_up'));

-- Finance is organisation-wide: a payment is booked at no facility.
alter table erp.gl_entry_ledger alter column facility_id drop not null;

alter table erp.gl_line_ledger add column cost_centre_id uuid
  constraint gl_line_cost_centre_exists references erp.cost_centre (cost_centre_id);

-- ---------------------------------------------------------------------------
-- Helpers inside the sweep
-- ---------------------------------------------------------------------------

-- One entry: its head, then its lines from a JSON array of
-- {key, amount, facility_id, branch_id, supplier_id, cost_centre_id}; a line of nothing is left out.
create or replace function erp.gl_book(
  p_source_kind text, p_source_id uuid, p_about text, p_reverses_kind text, p_facility_id uuid, p_day date, p_lines jsonb)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_entry uuid := gen_random_uuid();
  v_no    integer := 0;
  l       jsonb;
begin
  insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, reverses_kind, facility_id, entry_date)
  values (v_entry, p_source_kind, p_source_id, p_about, p_reverses_kind, p_facility_id, p_day);
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce((l ->> 'amount')::bigint, 0) <> 0 then
      v_no := v_no + 1;
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id, branch_id, supplier_id, cost_centre_id)
      values (v_entry, v_no, erp.gl_account_for(l ->> 'key'), (l ->> 'amount')::bigint,
              (l ->> 'facility_id')::uuid, (l ->> 'branch_id')::uuid, (l ->> 'supplier_id')::uuid, (l ->> 'cost_centre_id')::uuid);
    end if;
  end loop;
end;
$$;

-- An entry that mirrors earlier ones: their lines summed by account and place, signs turned.
create or replace function erp.gl_book_mirror(
  p_source_kind text, p_source_id uuid, p_about text, p_reverses_kind text, p_facility_id uuid, p_day date,
  p_kinds text[], p_ids uuid[])
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_entry uuid := gen_random_uuid();
begin
  insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, reverses_kind, facility_id, entry_date)
  values (v_entry, p_source_kind, p_source_id, p_about, p_reverses_kind, p_facility_id, p_day);
  insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id, branch_id, supplier_id, cost_centre_id)
  select v_entry, row_number() over (order by min(e.seq), min(l.line_no))::integer, l.gl_account_id, -sum(l.amount_minor)::bigint,
         l.facility_id, l.branch_id, l.supplier_id, l.cost_centre_id
    from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
   where (e.source_kind, e.source_id) in (select k, i from unnest(p_kinds, p_ids) u(k, i))
   group by l.gl_account_id, l.facility_id, l.branch_id, l.supplier_id, l.cost_centre_id
  having sum(l.amount_minor) <> 0;
end;
$$;

create or replace function erp.gl_riyadh_day(p_at timestamptz)
returns date
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select (p_at at time zone 'Asia/Riyadh')::date $$;

-- ---------------------------------------------------------------------------
-- The sweep
-- ---------------------------------------------------------------------------

-- Books every payables record not yet booked, in passes ordered so that what a record undoes is
-- always booked before it. Under 0314's sweep lock (taken again by the same transaction when
-- called from a read, after erp.book_stock()).
create or replace function erp.book_payables()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r      record;
  v_n    integer := 0;
  v_cash text;
  v_ap   text;
  v_amt  bigint;
  v_lines jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.gl_book_sweep', 0)) then
    return 0;
  end if;

  -- 1. Supplier invoices recorded.
  for r in
    select d.decision_id, d.supplier_invoice_id, d.supplier_id, d.invoice_date, d.subtotal_minor, d.vat_minor, d.total_minor,
           i.facility_id, b.facility_id as bill_facility_id, d.maintenance_contractor_bill_id
      from erp.supplier_invoice_decision d
      join erp.supplier_invoice i on i.supplier_invoice_id = d.supplier_invoice_id
      left join erp.maintenance_contractor_bill b on b.bill_id = d.maintenance_contractor_bill_id
     where d.kind = 'invoice_recorded'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'invoice' and e.source_id = d.decision_id)
     order by d.seq
  loop
    if r.maintenance_contractor_bill_id is null then
      perform erp.gl_book('invoice', r.decision_id, 'invoice', null, r.facility_id, r.invoice_date, jsonb_build_array(
        jsonb_build_object('key', 'VAT_INPUT', 'amount', r.vat_minor, 'facility_id', r.facility_id),
        jsonb_build_object('key', 'AP', 'amount', -r.vat_minor, 'supplier_id', r.supplier_id)));
    else
      perform erp.gl_book('invoice', r.decision_id, 'contractor_invoice', null, r.bill_facility_id, r.invoice_date, jsonb_build_array(
        jsonb_build_object('key', 'MAINTENANCE', 'amount', r.total_minor - r.vat_minor, 'facility_id', r.bill_facility_id),
        jsonb_build_object('key', 'VAT_INPUT', 'amount', r.vat_minor, 'facility_id', r.bill_facility_id),
        jsonb_build_object('key', 'AP', 'amount', -r.total_minor, 'supplier_id', r.supplier_id)));
    end if;
    v_n := v_n + 1;
  end loop;

  -- 2. An invoice rejected or voided after it was booked: its recording mirrored.
  for r in
    select d.decision_id, d.decided_at, e.source_id as booked_id, e.about, e.facility_id
      from erp.supplier_invoice_decision d
      join erp.supplier_invoice_decision rec on rec.supplier_invoice_id = d.supplier_invoice_id and rec.kind = 'invoice_recorded'
      join erp.gl_entry_ledger e on e.source_kind = 'invoice' and e.source_id = rec.decision_id
     where d.kind in ('invoice_rejected', 'invoice_voided')
       and not exists (select 1 from erp.gl_entry_ledger x where x.source_kind = 'invoice_undone' and x.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book_mirror('invoice_undone', r.decision_id, 'reversal', r.about, r.facility_id, erp.gl_riyadh_day(r.decided_at),
                               array['invoice'], array[r.booked_id]);
    v_n := v_n + 1;
  end loop;

  -- 3. A recurring payment's request approved: the expense falls due, each cost centre its share.
  for r in
    select d.decision_id, q.payment_request_id, q.supplier_id, q.amount_minor, q.due_on, q.expense_category_id
      from erp.payment_request_decision d
      join erp.payment_request q on q.payment_request_id = d.payment_request_id
     where d.kind = 'request_approved' and q.recurring_payment_id is not null
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'request_approved' and e.source_id = d.decision_id)
     order by d.seq
  loop
    select coalesce(jsonb_agg(jsonb_build_object('key', 'EXPCAT:' || r.expense_category_id, 'amount', s.amount_minor,
                                                 'cost_centre_id', s.cost_centre_id) order by s.cost_centre_id), '[]'::jsonb)
      into v_lines
      from erp.payment_request_slices() s where s.payment_request_id = r.payment_request_id;
    perform erp.gl_book('request_approved', r.decision_id, 'recurring_due', null, null, r.due_on,
      v_lines || jsonb_build_array(jsonb_build_object('key', 'AP_BILLS', 'amount', -r.amount_minor, 'supplier_id', r.supplier_id)));
    v_n := v_n + 1;
  end loop;

  -- 4. That request cancelled once approved: its approval mirrored.
  for r in
    select d.decision_id, d.decided_at, e.source_id as booked_id
      from erp.payment_request_decision d
      join erp.payment_request_decision a on a.payment_request_id = d.payment_request_id and a.kind = 'request_approved'
      join erp.gl_entry_ledger e on e.source_kind = 'request_approved' and e.source_id = a.decision_id
     where d.kind = 'request_cancelled'
       and not exists (select 1 from erp.gl_entry_ledger x where x.source_kind = 'request_cancelled' and x.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book_mirror('request_cancelled', r.decision_id, 'reversal', 'recurring_due', null, erp.gl_riyadh_day(r.decided_at),
                               array['request_approved'], array[r.booked_id]);
    v_n := v_n + 1;
  end loop;

  -- 5. Parts paid.
  for r in
    select p.part_id, p.amount_minor, p.paid_on, p.method, q.supplier_id, q.supplier_invoice_id
      from erp.payment_part p join erp.payment_request q on q.payment_request_id = p.payment_request_id
     where not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'payment_part' and e.source_id = p.part_id)
     order by p.seq
  loop
    v_ap := case when r.supplier_invoice_id is null then 'AP_BILLS' else 'AP' end;
    v_cash := case when r.method = 'cash' then 'CASH_HQ' else 'CLEARING' end;
    perform erp.gl_book('payment_part', r.part_id, 'payment_part', null, null, r.paid_on, jsonb_build_array(
      jsonb_build_object('key', v_ap, 'amount', r.amount_minor, 'supplier_id', r.supplier_id),
      jsonb_build_object('key', v_cash, 'amount', -r.amount_minor)));
    v_n := v_n + 1;
  end loop;

  -- 6. Parts voided.
  for r in
    select v.part_id, v.decided_at
      from erp.payment_part_void v
     where exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'payment_part' and e.source_id = v.part_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'payment_part_void' and e.source_id = v.part_id)
     order by v.recorded_at, v.part_id
  loop
    perform erp.gl_book_mirror('payment_part_void', r.part_id, 'reversal', 'payment_part', null, erp.gl_riyadh_day(r.decided_at),
                               array['payment_part'], array[r.part_id]);
    v_n := v_n + 1;
  end loop;

  -- 7. Requests marked paid: what the parts of its round left.
  for r in
    select d.decision_id, d.seq, d.paid_on, d.method, q.payment_request_id, q.amount_minor, q.supplier_id, q.supplier_invoice_id,
           (select a.decision_id from erp.payment_request_decision a
             where a.payment_request_id = d.payment_request_id and a.kind in ('request_approved', 'request_unpaid') and a.seq < d.seq
             order by a.seq desc limit 1) as round_id
      from erp.payment_request_decision d
      join erp.payment_request q on q.payment_request_id = d.payment_request_id
     where d.kind = 'request_paid'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'request_paid' and e.source_id = d.decision_id)
     order by d.seq
  loop
    select r.amount_minor - coalesce(sum(p.amount_minor), 0) into v_amt
      from erp.payment_part p
     where p.payment_request_id = r.payment_request_id and p.round_decision_id = r.round_id
       and not exists (select 1 from erp.payment_part_void v where v.part_id = p.part_id);
    v_ap := case when r.supplier_invoice_id is null then 'AP_BILLS' else 'AP' end;
    v_cash := case when r.method = 'cash' then 'CASH_HQ' else 'CLEARING' end;
    perform erp.gl_book('request_paid', r.decision_id, 'payment', null, null, r.paid_on, jsonb_build_array(
      jsonb_build_object('key', v_ap, 'amount', v_amt, 'supplier_id', r.supplier_id),
      jsonb_build_object('key', v_cash, 'amount', -v_amt)));
    v_n := v_n + 1;
  end loop;

  -- 8. A payment taken back: the payment before it, and the parts of that round still standing, mirrored.
  for r in
    select d.decision_id, d.decided_at, pd.decision_id as paid_id,
           (select a.decision_id from erp.payment_request_decision a
             where a.payment_request_id = d.payment_request_id and a.kind in ('request_approved', 'request_unpaid') and a.seq < pd.seq
             order by a.seq desc limit 1) as round_id,
           d.payment_request_id
      from erp.payment_request_decision d
      cross join lateral (
        select x.decision_id, x.seq from erp.payment_request_decision x
         where x.payment_request_id = d.payment_request_id and x.kind = 'request_paid' and x.seq < d.seq
         order by x.seq desc limit 1) pd
     where d.kind = 'request_unpaid'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'request_unpaid' and e.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book_mirror('request_unpaid', r.decision_id, 'payment_taken_back', null, null, erp.gl_riyadh_day(r.decided_at),
      array['request_paid'] || coalesce(array_agg('payment_part'::text), '{}'),
      array[r.paid_id] || coalesce(array_agg(p.part_id), '{}'))
      from erp.payment_part p
     where p.payment_request_id = r.payment_request_id and p.round_decision_id = r.round_id
       and not exists (select 1 from erp.payment_part_void v where v.part_id = p.part_id);
    v_n := v_n + 1;
  end loop;

  -- 9. Petty cash spends.
  for r in
    select s.spend_id, s.box_id, s.facility_id, s.amount_minor, s.spent_on, s.expense_category_id, s.cost_centre_id
      from erp.petty_cash_spend s
     where not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'petty_spend' and e.source_id = s.spend_id)
     order by s.recorded_at, s.spend_id
  loop
    perform erp.gl_book('petty_spend', r.spend_id, 'petty_spend', null, r.facility_id, r.spent_on, jsonb_build_array(
      jsonb_build_object('key', 'EXPCAT:' || r.expense_category_id, 'amount', r.amount_minor,
                         'facility_id', r.facility_id, 'cost_centre_id', r.cost_centre_id),
      jsonb_build_object('key', 'PETTY:' || r.box_id, 'amount', -r.amount_minor, 'facility_id', r.facility_id)));
    v_n := v_n + 1;
  end loop;

  -- 10. Spends voided.
  for r in
    select v.spend_id, v.decided_at, s.facility_id
      from erp.petty_cash_spend_void v join erp.petty_cash_spend s on s.spend_id = v.spend_id
     where exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'petty_spend' and e.source_id = v.spend_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'petty_spend_void' and e.source_id = v.spend_id)
     order by v.recorded_at, v.spend_id
  loop
    perform erp.gl_book_mirror('petty_spend_void', r.spend_id, 'reversal', 'petty_spend', r.facility_id, erp.gl_riyadh_day(r.decided_at),
                               array['petty_spend'], array[r.spend_id]);
    v_n := v_n + 1;
  end loop;

  -- 11. Top-ups handed over.
  for r in
    select d.decision_id, d.box_id, b.facility_id, coalesce(d.amount_minor, t.amount_minor) as amount_minor, d.handed_on, d.way
      from erp.petty_cash_top_up_decision d
      join erp.petty_cash_top_up t on t.top_up_id = d.top_up_id
      join erp.petty_cash_box b on b.box_id = d.box_id
     where d.kind = 'top_up_handed_over'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'petty_top_up' and e.source_id = d.decision_id)
     order by d.seq
  loop
    perform erp.gl_book('petty_top_up', r.decision_id, 'petty_top_up', null, r.facility_id, r.handed_on, jsonb_build_array(
      jsonb_build_object('key', 'PETTY:' || r.box_id, 'amount', r.amount_minor, 'facility_id', r.facility_id),
      jsonb_build_object('key', case when r.way = 'cash' then 'CASH_HQ' else 'CLEARING' end, 'amount', -r.amount_minor)));
    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads book payables too
-- ---------------------------------------------------------------------------

create or replace function erp.gl_trial_balance(p_actor_id uuid, p_from date, p_to date)
returns table (
  gl_account_id uuid, code text, account_type text, statement_group text, name_en text, name_ar text, active boolean,
  opening_minor bigint, debit_minor bigint, credit_minor bigint, closing_minor bigint
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  perform erp.book_stock();
  perform erp.book_payables();
  return query
  with s as (
    select l.gl_account_id,
           coalesce(sum(l.amount_minor) filter (where e.entry_date < p_from), 0) as opening,
           coalesce(sum(l.amount_minor) filter (where e.entry_date >= p_from and e.entry_date < p_to and l.amount_minor > 0), 0) as debit,
           coalesce(-sum(l.amount_minor) filter (where e.entry_date >= p_from and e.entry_date < p_to and l.amount_minor < 0), 0) as credit
      from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
     where e.entry_date < p_to
     group by l.gl_account_id
  )
  select a.gl_account_id, a.code, a.account_type, a.statement_group, a.name_en, a.name_ar, a.active,
         coalesce(s.opening, 0)::bigint, coalesce(s.debit, 0)::bigint, coalesce(s.credit, 0)::bigint,
         (coalesce(s.opening, 0) + coalesce(s.debit, 0) - coalesce(s.credit, 0))::bigint
    from erp.gl_account a left join s on s.gl_account_id = a.gl_account_id
   where a.active or s.gl_account_id is not null
   order by a.code;
end;
$$;

-- One account's lines, now with the cost centre a line is booked to.
drop function erp.gl_account_lines(uuid, uuid, date, date);
create function erp.gl_account_lines(p_actor_id uuid, p_gl_account_id uuid, p_from date, p_to date)
returns table (
  entry_id uuid, seq bigint, entry_date date, source_kind text, source_id uuid, about text, reverses_kind text,
  line_no integer, amount_minor bigint,
  facility_id uuid, facility_code text, facility_en text, facility_ar text,
  branch_id uuid, branch_code text, branch_en text, branch_ar text,
  supplier_id uuid, supplier_code text, supplier_en text, supplier_ar text,
  cost_centre_id uuid, cost_centre_code text, cost_centre_en text, cost_centre_ar text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  if not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id) then
    raise exception 'no such account'
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  perform erp.book_stock();
  perform erp.book_payables();
  return query
  select e.entry_id, e.seq, e.entry_date, e.source_kind, e.source_id, e.about, e.reverses_kind, l.line_no, l.amount_minor,
         l.facility_id, f.code, f.name_en, f.name_ar,
         l.branch_id, b.code, b.name_en, b.name_ar,
         l.supplier_id, s.code, s.name_en, s.name_ar,
         l.cost_centre_id, c.code, c.name_en, c.name_ar
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    left join erp.facility f on f.facility_id = l.facility_id
    left join erp.facility b on b.facility_id = l.branch_id
    left join erp.supplier s on s.supplier_id = l.supplier_id
    left join erp.cost_centre c on c.cost_centre_id = l.cost_centre_id
   where l.gl_account_id = p_gl_account_id and e.entry_date >= p_from and e.entry_date < p_to
   order by e.entry_date, e.seq, l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.gl_trial_balance(uuid, date, date),
  erp.gl_account_lines(uuid, uuid, date, date)
to erp_app;

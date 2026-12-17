-- 0316 · The books keep themselves, step 2c — branch shelves, branch waste and till sales
--
-- Requirements: FIN-001 · FIN-004 · INV-019 · PRG-014
-- ADR-0316 (proposed) · ADR-0314 · ADR-0315 · ADR-0039 · ADR-0080 · the Spicy Meal merge plan, Phase F2c
--
-- 0314 booked what a branch is sent as food cost (COGS_FOOD) the day it leaves. The Spicy Meal
-- ERP then books what the branches did with it:
--
--   waste at a branch        waste (the branch)  /  food sent to branches (the branch), at cost
--   the shelves at month end its last closing count in each ended month, valued at cost: stock at
--                            branches (INV_BRANCHES)  /  change in stock at branches, by the
--                            difference from the month booked before; a month with no closing
--                            count keeps the earlier figure
--
-- and ours adds what the tills sold (his ERP books no sales), from each branch's standing import
-- of the day (0031): payments not yet tied to a bank account (CLEARING), what the file stated  /
-- restaurant sales, without VAT, and VAT charged on sales, the difference. A day imported again
-- is booked again: the day as first booked is mirrored, then the new one booked.
--
-- AT COST. A branch keeps no cost of its own: an item is valued at the latest unit cost a
-- warehouse or factory held on or before the day (0033's cost ledger), as his "cost on the day";
-- before its first cost, at that first cost.
-- Nothing at a branch is ever booked twice, and nothing booked is changed.
--
-- WHEN. A month is booked once it has been over for two days, so its last closing count (taken
-- up to six hours after the close, 0071) is in. Transfers between branches, till sales taken off
-- branch stock and branch counts other than closing counts are left to the month-end figure.

alter table erp.gl_entry_ledger drop constraint gl_entry_source_kind_is_known;
alter table erp.gl_entry_ledger add constraint gl_entry_source_kind_is_known check (source_kind in (
  'stock', 'stock_cost',
  'invoice', 'invoice_undone',
  'request_approved', 'request_cancelled', 'request_paid', 'request_unpaid',
  'payment_part', 'payment_part_void',
  'petty_spend', 'petty_spend_void', 'petty_top_up',
  'branch_stock', 'branch_month', 'till_day', 'till_day_replaced'));

-- The latest unit cost a warehouse or factory held for an item on or before a Riyadh day; for a
-- day before the item had any, the first it had, as 0033 prices stock held before its first
-- price; 0 if it never had one.
create or replace function erp.gl_cost_at(p_item_id uuid, p_day date)
returns numeric
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    (select l.unit_cost_after
       from erp.stock_cost_ledger l
       join erp.facility f on f.facility_id = l.facility_id and f.facility_type in ('warehouse', 'factory')
      where l.item_id = p_item_id and l.unit_cost_after is not null
        and (l.costed_at at time zone 'Asia/Riyadh')::date <= p_day
      order by l.costed_at desc, l.cost_entry_id desc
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
     group by s.decision_id, s.kind, s.facility_id, s.business_date, t.kind, s.seq
     order by s.seq
  loop
    perform erp.gl_book('branch_stock', r.decision_id, r.kind, r.target_kind, r.facility_id, r.business_date, jsonb_build_array(
      jsonb_build_object('key', 'WASTE', 'amount', r.v, 'branch_id', r.facility_id),
      jsonb_build_object('key', 'COGS_FOOD', 'amount', -r.v, 'branch_id', r.facility_id)));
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

-- Everything the books book themselves, in order; what the reads call. Granted to nobody.
create or replace function erp.book_books()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  return erp.book_stock() + erp.book_payables() + erp.book_branches();
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads book everything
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
  perform erp.book_books();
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

-- One account's lines.
create or replace function erp.gl_account_lines(p_actor_id uuid, p_gl_account_id uuid, p_from date, p_to date)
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
  perform erp.book_books();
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

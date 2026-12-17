-- 0330 · The books, step 13 — results by branch, the cash flow and suppliers' balances
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0331 (proposed) · ADR-0314 · ADR-0315 · ADR-0316 · ADR-0318 · the Spicy Meal merge plan, Phase F
--
-- Three more of the Spicy Meal ERP's statements (owner Q4, `glreports.js` branchResults(),
-- cashFlow() and partyBalances()), each read from the books as they stand, on read on
-- finance.ledger, organisation-wide, after the books are brought up to date. They write nothing.
--
--   erp.gl_branch_results(actor, from, to)
--       Every income, cost and expense line of the period, summed by the branch it names, in his
--       columns: sales, food sent, the change in the branch's stock, waste, short deliveries,
--       maintenance, depreciation and other costs. Lines that name no branch are one row with no
--       branch. Other income is a column of its own (his summed none of it).
--   erp.gl_cash_flow(actor, from, to)
--       Cash is every account in the `cash` group (cash, banks, CLEARING). Each entry of the period
--       that moves cash is set against its other lines, each classed as he classes it; an entry
--       touching OPENING is an opening balance, not a flow. One row per class, and the cash at the
--       start and the end, so the console can show the difference that does not add up.
--   erp.gl_supplier_balances(actor, on)
--       Every line naming a supplier, on or before the day stated, summed by supplier: a balance
--       below nothing is what we owe them.
--
-- A period is the books' own: two calendar days, the last sent as the day after, 1 to 366 days.

create or replace function erp.gl_branch_results(p_actor_id uuid, p_from date, p_to date)
returns table (
  branch_id uuid, branch_code text, branch_en text, branch_ar text,
  sales_minor bigint, other_income_minor bigint, food_minor bigint, stock_change_minor bigint,
  waste_minor bigint, short_minor bigint, maintenance_minor bigint, depreciation_minor bigint, other_minor bigint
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
  with l as (
    select l.branch_id, l.amount_minor, a.account_type, a.statement_group, a.sys_key
      from erp.gl_line_ledger l
      join erp.gl_entry_ledger e on e.entry_id = l.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.entry_date >= p_from and e.entry_date < p_to
       and a.account_type in ('income', 'cost', 'expense')
  ), s as (
    select l.branch_id,
           -coalesce(sum(l.amount_minor) filter (where l.account_type = 'income' and l.statement_group = 'sales'), 0) as sales,
           -coalesce(sum(l.amount_minor) filter (where l.account_type = 'income' and l.statement_group <> 'sales'), 0) as other_income,
           coalesce(sum(l.amount_minor) filter (where l.sys_key = 'COGS_FOOD'), 0) as food,
           coalesce(sum(l.amount_minor) filter (where l.sys_key = 'BRANCH_STOCK_CHANGE'), 0) as stock_change,
           coalesce(sum(l.amount_minor) filter (where l.sys_key = 'WASTE'), 0) as waste,
           coalesce(sum(l.amount_minor) filter (where l.sys_key = 'TRANSIT_LOSS'), 0) as short,
           coalesce(sum(l.amount_minor) filter (where l.sys_key = 'MAINTENANCE'), 0) as maintenance,
           coalesce(sum(l.amount_minor) filter (where l.account_type <> 'income' and l.statement_group = 'depreciation'
                                                  and l.sys_key is distinct from 'MAINTENANCE'), 0) as depreciation,
           coalesce(sum(l.amount_minor) filter (where l.account_type <> 'income' and l.statement_group <> 'depreciation'
                                                  and coalesce(l.sys_key, '') not in ('COGS_FOOD', 'BRANCH_STOCK_CHANGE', 'WASTE', 'TRANSIT_LOSS', 'MAINTENANCE')), 0) as other
      from l
     group by l.branch_id
  )
  select s.branch_id, b.code, b.name_en, b.name_ar,
         s.sales::bigint, s.other_income::bigint, s.food::bigint, s.stock_change::bigint, s.waste::bigint, s.short::bigint,
         s.maintenance::bigint, s.depreciation::bigint, s.other::bigint
    from s left join erp.facility b on b.facility_id = s.branch_id
   order by (s.branch_id is null), b.code;
end;
$$;

comment on function erp.gl_branch_results(uuid, date, date) is
  'Results by branch, the Spicy Meal ERP''s branchResults() (ADR-0331): the period''s income, cost and expense lines summed by branch in his columns. Read on finance.ledger.';

-- His classes, in his order (`glreports.js` CF and cfKey()).
create or replace function erp.gl_cash_flow_key(p_account_type text, p_group text, p_sys_key text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_sys_key = 'VAT_INPUT' or p_group in ('tax', 'zakat') then 'tax'
    when p_sys_key in ('ASSET_GAIN', 'ASSET_LOSS') or p_group in ('fixed_asset', 'accumulated_depreciation', 'other_asset') then 'assets'
    when p_group = 'receivable' then 'customers'
    when p_account_type = 'income' then 'sales'
    when p_group = 'payable' then 'suppliers'
    when p_group in ('cost_of_sales', 'operating', 'finance', 'depreciation') then 'expenses'
    when p_group = 'other_current_asset' then 'advances'
    when p_group = 'inventory' then 'stock'
    when p_group = 'long_term_liability' then 'loans'
    when p_account_type = 'equity' then 'owners'
    else 'other_operating'
  end
$$;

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
           bool_or(a.sys_key = 'OPENING') as opening,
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

create or replace function erp.gl_supplier_balances(p_actor_id uuid, p_on date)
returns table (supplier_id uuid, supplier_code text, supplier_en text, supplier_ar text, net_minor bigint)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if p_on is null then
    raise exception 'the day a balance is read on is stated'
      using errcode = 'check_violation', constraint = 'gl_balance_day_is_stated';
  end if;
  perform erp.book_books();
  return query
  select s.supplier_id, s.code, s.name_en, s.name_ar, x.net::bigint
    from (select l.supplier_id, sum(l.amount_minor) as net
            from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
           where l.supplier_id is not null and e.entry_date <= p_on
           group by l.supplier_id) x
    join erp.supplier s on s.supplier_id = x.supplier_id
   where x.net <> 0
   order by abs(x.net) desc, s.code;
end;
$$;

comment on function erp.gl_supplier_balances(uuid, date) is
  'Suppliers'' balances in the books on a stated day, the Spicy Meal ERP''s partyBalances() (ADR-0331): debit positive, so below nothing is what we owe. Read on finance.ledger.';

revoke execute on all functions in schema erp from public;
grant execute on function erp.gl_branch_results(uuid, date, date) to erp_app;
grant execute on function erp.gl_cash_flow(uuid, date, date) to erp_app;
grant execute on function erp.gl_supplier_balances(uuid, date) to erp_app;

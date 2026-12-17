-- 0332 · The books, step 15 — the books dashboard's months
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0333 (proposed) · ADR-0314 · ADR-0318 · ADR-0331 · the Spicy Meal merge plan, Phase F
--
-- The Spicy Meal ERP's finance dashboard (owner Q4, `glreports.js` dashboard()) shows the balances
-- that matter, the month's results against last month's, twelve months of results, the month's
-- biggest costs, the cash accounts and what is waiting. The console draws all of it from reads it
-- already has (the trial balance, the chart, the books check, journals and top-ups) but one: the
-- results month by month, which this adds. It writes nothing.
--
--   erp.gl_month_results(actor, from, to)
--       For each calendar month the period touches, in order, even one with no lines: sales (the
--       `sales` group's income, credit shown as more than nothing), other income, cost (the `cost`
--       type) and expenses (the `expense` type), each as whole halalas, of the period's part of the
--       month. Profit is the console's subtraction.
--
-- A period is the books' own: two calendar days, the last sent as the day after, 1 to 366 days.
-- Read on finance.ledger, organisation-wide, after the books are brought up to date.

create or replace function erp.gl_month_results(p_actor_id uuid, p_from date, p_to date)
returns table (month date, sales_minor bigint, other_income_minor bigint, cost_minor bigint, expenses_minor bigint)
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
  with months as (
    select g::date as m
      from generate_series(date_trunc('month', p_from), date_trunc('month', p_to - 1), interval '1 month') g
  ), l as (
    select date_trunc('month', e.entry_date)::date as m, l.amount_minor, a.account_type, a.statement_group
      from erp.gl_line_ledger l
      join erp.gl_entry_ledger e on e.entry_id = l.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.entry_date >= p_from and e.entry_date < p_to
       and a.account_type in ('income', 'cost', 'expense')
  ), s as (
    select l.m,
           -coalesce(sum(l.amount_minor) filter (where l.account_type = 'income' and l.statement_group = 'sales'), 0) as sales,
           -coalesce(sum(l.amount_minor) filter (where l.account_type = 'income' and l.statement_group <> 'sales'), 0) as other_income,
           coalesce(sum(l.amount_minor) filter (where l.account_type = 'cost'), 0) as cost,
           coalesce(sum(l.amount_minor) filter (where l.account_type = 'expense'), 0) as expenses
      from l
     group by l.m
  )
  select months.m, coalesce(s.sales, 0)::bigint, coalesce(s.other_income, 0)::bigint,
         coalesce(s.cost, 0)::bigint, coalesce(s.expenses, 0)::bigint
    from months left join s on s.m = months.m
   order by months.m;
end;
$$;

comment on function erp.gl_month_results(uuid, date, date) is
  'The books dashboard''s months, the Spicy Meal ERP''s dashboard() trend (ADR-0333): sales, other income, cost and expenses for each month the period touches. Read on finance.ledger.';

revoke execute on all functions in schema erp from public;
grant execute on function erp.gl_month_results(uuid, date, date) to erp_app;

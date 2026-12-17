-- 0333 · The books, two corrections found in review of the merge's books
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

revoke execute on all functions in schema erp from public;
grant execute on function erp.gl_cash_flow(uuid, date, date) to erp_app;

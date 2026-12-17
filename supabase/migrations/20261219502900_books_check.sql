-- 0329 · The books, step 12 — the books check before a month is closed
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0330 (proposed) · ADR-0317 · ADR-0314 · ADR-0320 · ADR-0328 · ADR-0329 · the Spicy Meal merge plan, Phase F
--
-- The Spicy Meal ERP's "Books Check" (owner Q4, `glreports.js` health()): a list of what is still
-- open in the records the books are built from, read before accounts close a month. The books
-- themselves are always up to date; these checks find what is missing underneath them.
--
--   erp.books_check(actor, month)  read on finance.ledger, organisation-wide, for a month stated by
--                                  its first day, never one not yet begun. One row per check:
--     closed         the month is closed (information)
--     journals       journals written on or before its last day, waiting to be posted
--     petty_cash     petty cash top-ups waiting to be approved or handed over
--     bank           bank lines on or before its last day not voided, set aside, booked or wholly
--                    matched, with what is left of them
--     clearing       CLEARING's balance at its last day: payments marked paid that no bank line holds
--     invoices       order receipts in the month, not reversed, whose order has no matched or
--                    approved supplier invoice
--     branch_counts  branches whose stock moved in the month with no closing count in it
--     costs          items held at a warehouse or factory with no cost price
--     stock_value    the books' stock accounts against the stock value, both as of today
--     opening        OPENING's balance today, waiting to be moved by a journal (information)
--     vat            the month's VAT covered by a standing return, or none in it; information
--                    until its filing is due (the end of the next month)
--
-- It writes nothing but what every books read brings up to date.

create or replace function erp.books_check(p_actor_id uuid, p_month date)
returns table (check_key text, ok boolean, info boolean, item_count integer, amount_minor bigint, due_on date)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_end   date;
  v_next  date;
  v_n     integer;
  v_amt   bigint;
  v_books bigint;
  v_value bigint;
  v_due   date;
  v_vat   boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month > v_today then
    raise exception 'a month is stated by its first day, and has begun'
      using errcode = 'check_violation', constraint = 'books_check_month_is_bounded';
  end if;
  perform erp.book_books();
  v_next := (p_month + interval '1 month')::date;
  v_end := v_next - 1;

  check_key := 'closed'; info := true; item_count := null; amount_minor := null; due_on := null;
  ok := exists (select 1 from erp.gl_period p where p.month = p_month and p.closed);
  return next;
  info := false;

  check_key := 'journals';
  select count(*) into v_n from erp.gl_journal j where j.state = 'written' and j.entry_date <= v_end;
  ok := v_n = 0; item_count := v_n; amount_minor := null;
  return next;

  check_key := 'petty_cash';
  select count(*) into v_n from erp.petty_cash_top_up t where t.state in ('requested', 'approved');
  ok := v_n = 0; item_count := v_n;
  return next;

  check_key := 'bank';
  select count(*), coalesce(sum(s.rest_minor), 0)
    into v_n, v_amt
    from erp.bank_statement_ledger l
    cross join lateral erp.bank_line_state(l.line_id) s
   where l.line_date <= v_end and not s.voided and not s.aside and not s.booked and s.rest_minor > 0;
  ok := v_n = 0; item_count := v_n; amount_minor := v_amt;
  return next;

  check_key := 'clearing';
  select coalesce(sum(l.amount_minor), 0) into v_amt
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key = 'CLEARING' and e.entry_date <= v_end;
  ok := v_amt = 0; item_count := null; amount_minor := v_amt;
  return next;

  check_key := 'invoices';
  select count(*) into v_n
    from erp.purchase_receipt r
   where r.business_date >= p_month and r.business_date < v_next
     and not exists (select 1 from erp.stock_decision s where s.reverses_decision_id = r.decision_id)
     and not exists (select 1 from erp.supplier_invoice i
                      where i.purchase_order_id = r.purchase_order_id and i.state in ('matched', 'approved'));
  ok := v_n = 0; item_count := v_n; amount_minor := null;
  return next;

  check_key := 'branch_counts';
  select count(*) into v_n
    from erp.facility f
   where f.facility_type = 'branch'
     and exists (select 1 from erp.stock_decision s
                  where s.facility_id = f.facility_id and s.business_date >= p_month and s.business_date < v_next)
     and not exists (select 1 from erp.branch_closing_count_log c
                      where c.facility_id = f.facility_id and c.business_day >= p_month and c.business_day < v_next);
  ok := v_n = 0; item_count := v_n;
  return next;

  check_key := 'costs';
  select count(distinct v.item_id) into v_n from erp.stock_value v where v.unit_cost is null and v.on_hand <> 0;
  ok := v_n = 0; item_count := v_n;
  return next;

  check_key := 'stock_value';
  select coalesce(sum(l.amount_minor), 0) into v_books
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key like 'INV:%' and e.entry_date <= v_today;
  select coalesce(sum(v.value_minor), 0) into v_value from erp.stock_value v;
  ok := abs(v_books - v_value) < 100; item_count := null; amount_minor := v_books - v_value;
  return next;

  check_key := 'opening'; info := true;
  select coalesce(sum(l.amount_minor), 0) into v_amt
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where a.sys_key = 'OPENING' and e.entry_date <= v_today;
  ok := v_amt = 0; amount_minor := v_amt;
  return next;

  check_key := 'vat';
  v_due := ((v_next + interval '1 month')::date - 1);
  select (f.output_minor <> 0 or f.input_minor <> 0) into v_vat from erp.vat_figures(p_month, v_next) f;
  ok := not v_vat or exists (select 1 from erp.vat_returns_standing() r
                              where not r.cancelled and r.period_from <= p_month and r.period_to >= v_next);
  info := not ok and v_due >= v_today;
  item_count := null; amount_minor := null; due_on := v_due;
  return next;
end;
$$;

comment on function erp.books_check(uuid, date) is
  'What is still open before a month is closed, the Spicy Meal ERP''s Books Check (ADR-0330). Read on finance.ledger.';

revoke execute on all functions in schema erp from public;
grant execute on function erp.books_check(uuid, date) to erp_app;

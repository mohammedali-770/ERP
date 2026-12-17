-- pgTAP · the books check before a month is closed (0329, ADR-0330)
--
-- The Spicy Meal ERP's Books Check. Cases marked CONTROL are why the suite exists. Every stateful
-- case runs inside pg_temp.after(), which rolls back. The month checked is the month before last,
-- whose VAT filing fell due at the end of last month. Fixture ids are …f340NN.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.m0() returns date language sql stable as $f$
  select (date_trunc('month', pg_temp.today()) - interval '2 months')::date
$f$;

create function pg_temp.acc(p_key text) returns uuid language sql stable as $f$ select erp.gl_account_for(p_key) $f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then
    return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

-- One check of the month before last, read by the accountant: ok, information, count and amount.
create function pg_temp.check(p_key text) returns text language sql stable as $f$
  select format($s$select ok || ' ' || info || ' ' || coalesce(item_count::text, '-') || ' ' || coalesce(amount_minor::text, '-')
                    from erp.books_check(pg_temp.u('907'), pg_temp.m0()) where check_key = %L$s$, p_key)
$f$;

-- A journal written on the 10th of the month by p_actor: takings with VAT.
create function pg_temp.journal(p_actor text, p_id text default 'f3401') returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L::date, 'Takings', %L::jsonb, pg_temp.u(%L), now())$s$,
    p_id || '0', p_id, pg_temp.m0() + 9, jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'debit_minor', 115000),
      jsonb_build_object('gl_account_id', pg_temp.acc('SALES_FOOD'), 'credit_minor', 100000),
      jsonb_build_object('gl_account_id', pg_temp.acc('VAT_OUTPUT'), 'credit_minor', 15000)), p_actor)
$f$;

-- ---------------------------------------------------------------------------
-- Structure and who reads it
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.books_check(uuid, date)', 'execute'), 'the books check is a read the runtime may call');

select is((select string_agg(check_key, ' ' order by ord) from erp.books_check(pg_temp.u('907'), pg_temp.m0()) with ordinality c(check_key, ok, info, item_count, amount_minor, due_on, ord)),
  'closed journals petty_cash bank clearing invoices branch_counts costs stock_value opening vat',
  'every check his Books Check makes that our records hold, in one order');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.books_check(pg_temp.u('901'), pg_temp.m0())$$),
  'refused 23001 -', 'a cashier reads no books check');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.books_check(pg_temp.u('907'), pg_temp.m0() + 3)$$),
  'refused 23514 books_check_month_is_bounded', 'a month is stated by its first day');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.books_check(pg_temp.u('907'), (date_trunc('month', pg_temp.today()) + interval '1 month')::date)$$),
  'refused 23514 books_check_month_is_bounded', 'CONTROL: a month not yet begun is not checked');

-- ---------------------------------------------------------------------------
-- Journals and VAT
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.check('journals'), pg_temp.journal('907')),
  'false false 1 -', 'a journal written by accounts and not yet posted is open');

select is(pg_temp.after(pg_temp.check('journals'), pg_temp.journal('950')),
  'true false 0 -', 'CONTROL: one the CFO writes is posted at once, and nothing is open');

select is(pg_temp.after(pg_temp.check('vat'), pg_temp.journal('950')),
  'false false - -', 'VAT in a month whose filing has fallen due, with no return recorded, is open');

select is(pg_temp.after(pg_temp.check('vat'), pg_temp.journal('950'),
    format($s$select erp.file_vat_return(pg_temp.u('f3410'), pg_temp.u('f3411'), %L::date, %L::date, %L::date, null, pg_temp.u('950'), now())$s$,
      pg_temp.m0(), (pg_temp.m0() + interval '1 month')::date, pg_temp.today())),
  'true false - -', 'CONTROL: a return recorded as filed closes it');

select is((select due_on from erp.books_check(pg_temp.u('907'), pg_temp.m0()) where check_key = 'vat'),
  (pg_temp.m0() + interval '2 months')::date - 1, 'the VAT check says when its filing is due: the end of the next month');

-- ---------------------------------------------------------------------------
-- The month, the money and the stock
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.check('closed'),
    format($s$select erp.close_gl_month(gen_random_uuid(), %L::date, true, null, pg_temp.u('907'), now())$s$, pg_temp.m0())),
  'true true - -', 'a closed month says so, as information');

select is(pg_temp.after(pg_temp.check('clearing'), 'select 1'),
  (select (s = 0) || ' false - ' || s
     from (select coalesce(sum(l.amount_minor), 0) as s
             from erp.gl_line_ledger l
             join erp.gl_entry_ledger e on e.entry_id = l.entry_id
             join erp.gl_account a on a.gl_account_id = l.gl_account_id
            where a.sys_key = 'CLEARING' and e.entry_date < (pg_temp.m0() + interval '1 month')::date) x),
  'what CLEARING holds at the month''s end is shown, open while it is not nothing');

select is(pg_temp.after(pg_temp.check('stock_value'), 'select 1'), 'true false - 0',
  'the books'' stock accounts agree with the stock value');

select is(pg_temp.after(pg_temp.check('opening'),
    format($s$select erp.write_gl_journal(pg_temp.u('f34050'), pg_temp.u('f3405'), %L::date, 'Opening', %L::jsonb, pg_temp.u('950'), now())$s$,
      pg_temp.m0() + 1, jsonb_build_array(
        jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'debit_minor', 50000),
        jsonb_build_object('gl_account_id', pg_temp.acc('OPENING'), 'credit_minor', 50000)))),
  'false true - -50000', 'opening balances waiting to be moved are information, never a block');

select * from finish();
rollback;

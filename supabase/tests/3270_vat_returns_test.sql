-- pgTAP · the VAT return recorded as filed and paid (0328, ADR-0329)
--
-- The Spicy Meal ERP's VAT return. Cases marked CONTROL are why the suite exists. Every stateful
-- case runs inside pg_temp.after(), which rolls back.
--
-- The month before last the CFO (…0950) posted two journals: takings of 1150 riyals with 150 of output VAT,
-- and an expense of 230 riyals with 30 of input VAT. Fixture ids are …f330NN.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

-- The month before last, its first day and the first of the month after: the period as the reads
-- state it. The seed's till days fall in the last two months, so this one holds only the journals.
create function pg_temp.m0() returns date language sql stable as $f$
  select (date_trunc('month', pg_temp.today()) - interval '2 months')::date
$f$;
create function pg_temp.m1() returns date language sql stable as $f$
  select (date_trunc('month', pg_temp.today()) - interval '1 month')::date
$f$;
create function pg_temp.this_month() returns text language sql stable as $f$
  select $s$select output_minor || ' ' || input_minor from erp.vat_return_figures(pg_temp.u('907'),
           date_trunc('month', pg_temp.today())::date, (date_trunc('month', pg_temp.today()) + interval '1 month')::date)$s$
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

create function pg_temp.entry(p_kind text, p_id uuid) returns text language sql volatile as $f$
  select coalesce((
    select string_agg(split_part(coalesce(a.sys_key, a.code), ':', 1) || ':' || l.amount_minor, ' ' order by l.line_no)
      from erp.gl_entry_ledger e
      join erp.gl_line_ledger l on l.entry_id = e.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.source_kind = p_kind and e.source_id = p_id), 'none')
$f$;

create function pg_temp.vat() returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u('f33010'), pg_temp.u('f3301'), %L::date, 'Takings', %L::jsonb, pg_temp.u('950'), now());
           select erp.write_gl_journal(pg_temp.u('f33020'), pg_temp.u('f3302'), %L::date, 'Supplies', %L::jsonb, pg_temp.u('950'), now())$s$,
    pg_temp.m0() + 9, jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'debit_minor', 115000),
      jsonb_build_object('gl_account_id', pg_temp.acc('SALES_FOOD'), 'credit_minor', 100000),
      jsonb_build_object('gl_account_id', pg_temp.acc('VAT_OUTPUT'), 'credit_minor', 15000)),
    pg_temp.m0() + 11, jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.acc('OTHER_EXPENSE'), 'debit_minor', 20000),
      jsonb_build_object('gl_account_id', pg_temp.acc('VAT_INPUT'), 'debit_minor', 3000),
      jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'credit_minor', 23000)))
$f$;

create function pg_temp.file(p_id text default 'f3310', p_actor text default '950', p_from date default null, p_to date default null,
                             p_on date default null, p_return text default 'f3311') returns text language sql stable as $f$
  select format('select erp.file_vat_return(pg_temp.u(%L), pg_temp.u(%L), %L::date, %L::date, %L::date, ''ZATCA-77'', pg_temp.u(%L), now())',
                p_id, p_return, coalesce(p_from, pg_temp.m0()), coalesce(p_to, pg_temp.m1()), coalesce(p_on, pg_temp.today()), p_actor)
$f$;

create function pg_temp.pay(p_id text default 'f3312', p_actor text default '950', p_on date default null) returns text language sql stable as $f$
  select format('select erp.pay_vat_return(pg_temp.u(%L), pg_temp.u(''f3311''), %L::date, erp.gl_account_for(''CASH_HQ''), null, pg_temp.u(%L), now())',
                p_id, coalesce(p_on, pg_temp.today()), p_actor)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.book_vat_returns()', 'execute')
          and has_function_privilege('erp_app', 'erp.file_vat_return(uuid, uuid, date, date, date, text, uuid, timestamptz)', 'execute'),
  'the VAT sweep is granted to nobody; filing is a route');

-- ---------------------------------------------------------------------------
-- The figures
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select output_minor || ' ' || input_minor || ' ' || net_minor || ' ' || entries
      from erp.vat_return_figures(pg_temp.u('907'), pg_temp.m0(), pg_temp.m1())$$, pg_temp.vat()),
  '15000 3000 12000 2', 'a period''s figures are read from the VAT accounts');
select is(pg_temp.after($$select string_agg(side || ':' || vat_minor, ' ' order by entry_date)
      from erp.vat_return_entries(pg_temp.u('907'), pg_temp.m0(), pg_temp.m1())$$, pg_temp.vat()),
  'output:15000 input:3000', 'with every entry behind them');
select is(pg_temp.after($$select 'read'$$, $$select * from erp.vat_return_figures(pg_temp.u('901'), pg_temp.m0(), pg_temp.m1())$$),
  'refused 23001 -', 'a cashier reads no VAT');

-- ---------------------------------------------------------------------------
-- Filed
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('vat_return_filed', pg_temp.u('f3310')) || ' | '
      || (select status || ' ' || net_minor from erp.vat_returns(pg_temp.u('907')))$$,
  pg_temp.vat(), pg_temp.file(), 'select erp.book_books()'),
  'VAT_OUTPUT:15000 VAT_INPUT:-3000 VAT_DUE:-12000 | to_pay 12000',
  'filed: both VAT accounts are cleared into what is due to ZATCA, and the return reads to pay');
select is(pg_temp.after(pg_temp.this_month(), pg_temp.vat(), pg_temp.file(), 'select erp.book_books()'),
  pg_temp.after(pg_temp.this_month(), pg_temp.vat()),
  'CONTROL: the filing''s own entry, booked this month, is never counted in this month''s figures');
select is(pg_temp.after($$select 'filed'$$, pg_temp.vat(), pg_temp.file('f3310', '907')),
  'refused 23001 -', 'the accountant files no return: only whoever posts on the books');
select is(pg_temp.after($$select 'filed'$$, pg_temp.file('f3310', '950', date_trunc('month', pg_temp.today())::date,
    (date_trunc('month', pg_temp.today()) + interval '1 month')::date)),
  'refused 23001 vat_return_period_has_ended', 'a period still running is not filed');
select is(pg_temp.after($$select 'filed'$$, pg_temp.file('f3310', '950', pg_temp.m0() + 1)),
  'refused 23514 vat_return_period_is_whole', 'a return is for a whole month or quarter');
select is(pg_temp.after($$select 'filed'$$, pg_temp.file('f3310', '950', null, null, pg_temp.today(1))),
  'refused 23514 vat_return_filed_on_is_bounded', 'it is not filed tomorrow');
select is(pg_temp.after($$select 'filed'$$, pg_temp.file(), pg_temp.file('f3313', '950', null, null, null, 'f3314')),
  'refused 23001 vat_return_period_is_free', 'CONTROL: two standing returns never cover one day');
select is(pg_temp.after($$select 'filed'$$, pg_temp.file(), pg_temp.file()),
  'refused 23505 vat_return_decision_pkey', 'a retry is answered as a retry');

-- ---------------------------------------------------------------------------
-- Paid, cancelled
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('vat_return_paid', pg_temp.u('f3312')) || ' | '
      || (select status from erp.vat_returns(pg_temp.u('907')))$$,
  pg_temp.vat(), pg_temp.file(), pg_temp.pay(), 'select erp.book_books()'),
  'VAT_DUE:12000 CASH_HQ:-12000 | paid', 'paid: what is due to ZATCA against the account it was paid from');
select is(pg_temp.after($$select 'paid'$$, pg_temp.vat(), pg_temp.file(), pg_temp.pay(), pg_temp.pay('f3315')),
  'refused 23001 vat_return_is_paid', 'a return is paid once');
select is(pg_temp.after($$select 'paid'$$, pg_temp.file(), pg_temp.pay()),
  'refused 23001 vat_return_has_vat_to_pay', 'a return with nothing to pay is not paid');
select is(pg_temp.after($$select pg_temp.entry('vat_return_cancelled', pg_temp.u('f3316')) || ' | '
      || (select string_agg(status, ' ' order by status) from erp.vat_returns(pg_temp.u('907')))$$,
  pg_temp.vat(), pg_temp.file(), 'select erp.book_books()',
  $$select erp.cancel_vat_return(pg_temp.u('f3316'), pg_temp.u('f3311'), 'filed again with corrections', pg_temp.u('950'), now())$$,
  'select erp.book_books()', pg_temp.file('f3317', '950', null, null, null, 'f3318')),
  'VAT_OUTPUT:-15000 VAT_INPUT:3000 VAT_DUE:12000 | cancelled to_pay',
  'CONTROL: a return cancelled is mirrored, and the period may be filed again');
select is(pg_temp.after($$select 'cancelled'$$, pg_temp.vat(), pg_temp.file(), pg_temp.pay(),
  $$select erp.cancel_vat_return(pg_temp.u('f3316'), pg_temp.u('f3311'), 'mistake', pg_temp.u('950'), now())$$),
  'refused 23001 vat_return_is_paid', 'a paid return is not cancelled');

select * from finish();
rollback;

-- pgTAP · the books dashboard's months (0332, ADR-0333)
--
-- The Spicy Meal ERP's dashboard() trend. Cases marked CONTROL are why the suite exists. Every
-- stateful case runs inside pg_temp.after(), which rolls back. The months read are the month
-- before last and the one after it, both open. Fixture ids are …f351NN.

begin;
select plan(8);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.m0() returns date language sql stable as $f$
  select (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - interval '2 months')::date
$f$;

create function pg_temp.m2() returns date language sql stable as $f$
  select (pg_temp.m0() + interval '2 months')::date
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

-- A journal the CFO writes, posted at once, p_day days into the month before last.
create function pg_temp.journal(p_id text, p_lines jsonb, p_day integer default 9) returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L::date, 'Test', %L::jsonb, pg_temp.u('950'), now())$s$,
    p_id || '0', p_id, pg_temp.m0() + p_day, p_lines)
$f$;

create function pg_temp.line(p_key text, p_debit bigint, p_credit bigint) returns jsonb language sql stable as $f$
  select jsonb_strip_nulls(jsonb_build_object('gl_account_id', pg_temp.acc(p_key),
    'debit_minor', nullif(p_debit, 0), 'credit_minor', nullif(p_credit, 0)))
$f$;

-- What one month adds over the books as they stand, as text: sales other_income cost expenses.
create function pg_temp.added(p_month date) returns text language sql stable as $f$
  select format($s$select (r.sales_minor - b.sales_minor) || ' ' || (r.other_income_minor - b.other_income_minor) || ' '
                       || (r.cost_minor - b.cost_minor) || ' ' || (r.expenses_minor - b.expenses_minor)
                    from erp.gl_month_results(pg_temp.u('907'), %L::date, %L::date) r
                    join base b on b.month = r.month
                   where r.month = %L::date$s$, pg_temp.m0(), pg_temp.m2(), p_month)
$f$;

create temp table base as select * from erp.gl_month_results(pg_temp.u('907'), pg_temp.m0(), pg_temp.m2());

-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.gl_month_results(uuid, date, date)', 'execute'),
  'the months are a read the runtime may call');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_month_results(pg_temp.u('901'), pg_temp.m0(), pg_temp.m2())$$),
  'refused 23001 -', 'a cashier reads no months');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_month_results(pg_temp.u('907'), pg_temp.m2(), pg_temp.m0())$$),
  'refused 23514 gl_period_is_bounded', 'a period is the books'' own, its last day after its first');

select is((select string_agg(month::text, ' ' order by month) from base),
  pg_temp.m0()::text || ' ' || (pg_temp.m0() + interval '1 month')::date::text,
  'every month the period touches is a row, in order, whether anything was booked or not');

select is((select count(*)::integer from erp.gl_month_results(pg_temp.u('907'), pg_temp.m0() + 20, pg_temp.m0() + 40)), 2,
  'a period across a month''s end touches both months');

select is(pg_temp.after(pg_temp.added(pg_temp.m0()),
    pg_temp.journal('f3511', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000))),
    pg_temp.journal('f3512', jsonb_build_array(pg_temp.line('WASTE', 3000, 0), pg_temp.line('BANK_CHARGES', 700, 0),
                                               pg_temp.line('OTHER_INCOME', 0, 200), pg_temp.line('CASH_HQ', 0, 3500)))),
  '100000 200 ' || (case (select account_type from erp.gl_account where gl_account_id = erp.gl_account_for('WASTE'))
                      when 'cost' then '3000 700' else '0 3700' end),
  'sales, other income, cost and expenses each go to their own figure, credit shown as more than nothing');

select is(pg_temp.after(pg_temp.added((pg_temp.m0() + interval '1 month')::date),
    pg_temp.journal('f3511', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000)))),
  '0 0 0 0', 'CONTROL: a month''s lines are not another month''s');

select is(pg_temp.after(pg_temp.added(pg_temp.m0()),
    pg_temp.journal('f3513', jsonb_build_array(pg_temp.line('CASH_HQ', 5000, 0), pg_temp.line('CAPITAL', 0, 5000)))),
  '0 0 0 0', 'CONTROL: lines that are not income, cost or expense are no result');

select * from finish();
rollback;

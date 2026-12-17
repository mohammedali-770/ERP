-- pgTAP · the profit plan: a budget for each income, cost and expense account (0331, ADR-0332)
--
-- The Spicy Meal ERP's budgets() and setBudgets(). Cases marked CONTROL are why the suite exists.
-- Every stateful case runs inside pg_temp.after(), which rolls back. The year planned is this
-- year in Riyadh. Fixture ids are …f360NN.

begin;
select plan(19);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.y() returns integer language sql stable as $f$
  select extract(year from (now() at time zone 'Asia/Riyadh'))::integer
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

-- A setting of p_key's twelve months by p_actor.
create function pg_temp.set(p_id text, p_key text, p_months text, p_expected text default null, p_branch text default null,
                             p_actor text default '950', p_year text default null) returns text language sql stable as $f$
  select format($s$select erp.set_gl_budget(pg_temp.u(%L), %s, pg_temp.u(%L), %L::uuid, %L::jsonb, %s, null, pg_temp.u(%L), now())$s$,
    p_id, coalesce(p_year, pg_temp.y()::text), p_branch, pg_temp.acc(p_key), p_months,
    coalesce(p_expected, 'null'), p_actor)
$f$;

create function pg_temp.budget(p_key text, p_branch text default null) returns text language sql stable as $f$
  select format($s$select budget::text from erp.gl_budgets(pg_temp.u('907'), %s, pg_temp.u(%L)) where gl_account_id = %L::uuid$s$,
    pg_temp.y(), p_branch, pg_temp.acc(p_key))
$f$;

create function pg_temp.actual(p_key text, p_branch text default null) returns text language sql stable as $f$
  select format($s$select actual->>(extract(month from (now() at time zone 'Asia/Riyadh'))::integer - 1)
                    from erp.gl_budgets(pg_temp.u('907'), %s, pg_temp.u(%L)) where gl_account_id = %L::uuid$s$,
    pg_temp.y(), p_branch, pg_temp.acc(p_key))
$f$;

-- A journal the CFO writes, posted at once, today.
create function pg_temp.journal(p_id text, p_lines jsonb) returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), (now() at time zone 'Asia/Riyadh')::date, 'Test', %L::jsonb, pg_temp.u('950'), now())$s$,
    p_id || '0', p_id, p_lines)
$f$;

create function pg_temp.months(p_first text) returns text language sql immutable as $f$
  select '[' || p_first || ', null, null, null, null, null, null, null, null, null, null, null]'
$f$;

-- ---------------------------------------------------------------------------
-- Structure and who
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_gl_budget(uuid, integer, uuid, uuid, jsonb, uuid, text, uuid, timestamptz)', 'execute')
      and has_function_privilege('erp_app', 'erp.gl_budgets(uuid, integer, uuid)', 'execute'),
  'setting and reading the plan are routes the runtime may call');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_budgets(pg_temp.u('901'), pg_temp.y(), null)$$),
  'refused 23001 -', 'a cashier reads no plan');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'SALES_FOOD', pg_temp.months('100'), null, null, '907')),
  'refused 23001 -', 'the accountant sets no budget: his CFO alone does');

select is(pg_temp.after(pg_temp.budget('SALES_FOOD'), pg_temp.set('f3601', 'SALES_FOOD', pg_temp.months('100000'))),
  '[100000, null, null, null, null, null, null, null, null, null, null, null]', 'the CFO sets an income account''s twelve months');

-- ---------------------------------------------------------------------------
-- What a budget is
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'CASH_HQ', pg_temp.months('100'))),
  'refused 23514 gl_budget_account_is_pl', 'a budget is set on an income, cost or expense account');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', '[1, 2, 3]')),
  'refused 23514 gl_budget_months_shape', 'twelve months, never fewer');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('1.5'))),
  'refused 23514 gl_budget_months_shape', 'a figure is whole halalas');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('-1'))),
  'refused 23514 gl_budget_months_shape', 'a figure is nothing or more');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('"100"'))),
  'refused 23514 gl_budget_months_shape', 'CONTROL: a figure sent as text is refused, never read');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('100'), null, null, '950', '1999')),
  'refused 23514 gl_budget_year_is_bounded', 'a year from 2000 to 2100');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('100'), null, '403')),
  'refused 23514 gl_budget_branch_is_a_branch', 'a budget is the company''s or a branch''s, never a warehouse''s');

-- ---------------------------------------------------------------------------
-- Against the decision read
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('100')),
                                          pg_temp.set('f3601', 'WASTE', pg_temp.months('200'), $$pg_temp.u('f3601')$$)),
  'refused 23505 gl_budget_decision_pkey', 'a retry is answered as a retry');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('100')),
                                          pg_temp.set('f3602', 'WASTE', pg_temp.months('200'))),
  'refused 23001 gl_budget_stale', 'a setting against no decision, when one stands, is stale');

select is(pg_temp.after(pg_temp.budget('WASTE'), pg_temp.set('f3601', 'WASTE', pg_temp.months('100')),
                                                 pg_temp.set('f3602', 'WASTE', pg_temp.months('200'), $$pg_temp.u('f3601')$$)),
  '[200, null, null, null, null, null, null, null, null, null, null, null]', 'CONTROL: set against the one read, it stands');

select is(pg_temp.after($$select 'set'$$, pg_temp.set('f3601', 'WASTE', pg_temp.months('100')),
                                          pg_temp.set('f3602', 'WASTE', pg_temp.months('100'), $$pg_temp.u('f3601')$$)),
  'refused 23001 gl_budget_unchanged', 'a setting that changes nothing is refused');

select is(pg_temp.after(pg_temp.budget('WASTE'), pg_temp.set('f3601', 'WASTE', pg_temp.months('100')),
                                                 pg_temp.set('f3602', 'WASTE', pg_temp.months('null'), $$pg_temp.u('f3601')$$)),
  '[null, null, null, null, null, null, null, null, null, null, null, null]', 'twelve nulls clear it');

-- ---------------------------------------------------------------------------
-- The company and a branch, beside the books
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.budget('WASTE'), pg_temp.set('f3601', 'WASTE', pg_temp.months('100'), null, '402')),
  '[null, null, null, null, null, null, null, null, null, null, null, null]', 'a branch''s budget is not the company''s');

create temp table base as
  select coalesce((actual->>(extract(month from (now() at time zone 'Asia/Riyadh'))::integer - 1))::bigint, 0) as sales
    from erp.gl_budgets(pg_temp.u('907'), pg_temp.y(), null) where gl_account_id = pg_temp.acc('SALES_FOOD');

select is(pg_temp.after(pg_temp.actual('SALES_FOOD'),
    pg_temp.journal('f3604', jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'debit_minor', 5000),
      jsonb_build_object('gl_account_id', pg_temp.acc('SALES_FOOD'), 'credit_minor', 5000)))),
  ((select sales from base) + 5000)::text, 'the company''s actual is every line of the month, income turned round');

select is(pg_temp.after(pg_temp.actual('BANK_CHARGES', '402'),
    pg_temp.journal('f3603', jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.acc('BANK_CHARGES'), 'debit_minor', 700, 'branch_id', pg_temp.u('402')),
      jsonb_build_object('gl_account_id', pg_temp.acc('BANK_CHARGES'), 'debit_minor', 300),
      jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'credit_minor', 1000)))),
  '700', 'a branch''s actual is only the lines naming it');

select * from finish();
rollback;

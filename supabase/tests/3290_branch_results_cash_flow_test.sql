-- pgTAP · results by branch, the cash flow and suppliers' balances (0330, ADR-0331)
--
-- The Spicy Meal ERP's branchResults(), cashFlow() and partyBalances(). Cases marked CONTROL are
-- why the suite exists. Every stateful case runs inside pg_temp.after(), which rolls back. The
-- month read is the month before last, open. Fixture ids are …f350NN.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.m0() returns date language sql stable as $f$
  select (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - interval '2 months')::date
$f$;

create function pg_temp.m1() returns date language sql stable as $f$
  select (pg_temp.m0() + interval '1 month')::date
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

-- A journal the CFO writes, posted at once, on the 10th of the month (p_day days in).
create function pg_temp.journal(p_id text, p_lines jsonb, p_day integer default 9) returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L::date, 'Test', %L::jsonb, pg_temp.u('950'), now())$s$,
    p_id || '0', p_id, pg_temp.m0() + p_day, p_lines)
$f$;

create function pg_temp.line(p_key text, p_debit bigint, p_credit bigint, p_branch text default null, p_supplier text default null)
returns jsonb language sql stable as $f$
  select jsonb_strip_nulls(jsonb_build_object('gl_account_id', pg_temp.acc(p_key),
    'debit_minor', nullif(p_debit, 0), 'credit_minor', nullif(p_credit, 0),
    'branch_id', pg_temp.u(p_branch), 'supplier_id', pg_temp.u(p_supplier)))
$f$;

-- One branch's row in the month, as text: sales other_income waste other.
create function pg_temp.branch(p_branch text) returns text language sql stable as $f$
  select format($s$select coalesce((select sales_minor || ' ' || other_income_minor || ' ' || waste_minor || ' ' || other_minor
                    from erp.gl_branch_results(pg_temp.u('907'), %L::date, %L::date)
                   where branch_id is not distinct from %L::uuid), 'none')$s$, pg_temp.m0(), pg_temp.m1(), pg_temp.u(p_branch))
$f$;

create function pg_temp.flow(p_key text) returns text language sql stable as $f$
  select format($s$select amount_minor::text from erp.gl_cash_flow(pg_temp.u('907'), %L::date, %L::date) where flow_key = %L$s$,
    pg_temp.m0(), pg_temp.m1(), p_key)
$f$;

-- Cash at the end less cash at the start, opening balances and every flow: what does not add up.
create function pg_temp.unexplained() returns text language sql stable as $f$
  select format($s$select (sum(amount_minor) filter (where flow_key = 'cash_closing')
                         - sum(amount_minor) filter (where flow_key <> 'cash_closing'))::text
                    from erp.gl_cash_flow(pg_temp.u('907'), %L::date, %L::date)$s$, pg_temp.m0(), pg_temp.m1())
$f$;

create function pg_temp.owed(p_supplier text, p_on date) returns text language sql stable as $f$
  select format($s$select coalesce((select net_minor from erp.gl_supplier_balances(pg_temp.u('907'), %L::date)
                    where supplier_id = %L::uuid), 0)::text$s$, p_on, pg_temp.u(p_supplier))
$f$;

-- ---------------------------------------------------------------------------
-- Structure and who reads them
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.gl_branch_results(uuid, date, date)', 'execute')
      and has_function_privilege('erp_app', 'erp.gl_cash_flow(uuid, date, date)', 'execute')
      and has_function_privilege('erp_app', 'erp.gl_supplier_balances(uuid, date)', 'execute'),
  'the three statements are reads the runtime may call');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_branch_results(pg_temp.u('901'), pg_temp.m0(), pg_temp.m1())$$),
  'refused 23001 -', 'a cashier reads no results by branch');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_cash_flow(pg_temp.u('901'), pg_temp.m0(), pg_temp.m1())$$),
  'refused 23001 -', 'a cashier reads no cash flow');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_supplier_balances(pg_temp.u('901'), pg_temp.m0())$$),
  'refused 23001 -', 'a cashier reads no supplier balances');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_cash_flow(pg_temp.u('907'), pg_temp.m1(), pg_temp.m0())$$),
  'refused 23514 gl_period_is_bounded', 'a period is the books'' own, its last day after its first');

select is(pg_temp.after($$select 'read'$$, $$select * from erp.gl_supplier_balances(pg_temp.u('907'), null)$$),
  'refused 23514 gl_balance_day_is_stated', 'the day a balance is read on is stated, never today');

-- ---------------------------------------------------------------------------
-- Results by branch
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.branch('402'),
    pg_temp.journal('f3501', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000, '402'),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000)))),
  '100000 0 0 0', 'a branch''s sales are its income lines, credit shown as more than nothing');

select is(pg_temp.after(pg_temp.branch('402'),
    pg_temp.journal('f3502', jsonb_build_array(pg_temp.line('WASTE', 3000, 0, '402'), pg_temp.line('BANK_CHARGES', 700, 0, '402'),
                                               pg_temp.line('OTHER_INCOME', 0, 200, '402'), pg_temp.line('CASH_HQ', 0, 3500)))),
  '0 200 3000 700', 'waste, other costs and other income each go to their own column');

select is(pg_temp.after(pg_temp.branch(null),
    pg_temp.journal('f3503', jsonb_build_array(pg_temp.line('OTHER_EXPENSE', 4000, 0), pg_temp.line('CASH_HQ', 0, 4000)))),
  '0 0 0 4000', 'lines naming no branch are one row with no branch');

select is(pg_temp.after(pg_temp.branch('401'),
    pg_temp.journal('f3504', jsonb_build_array(pg_temp.line('CASH_HQ', 5000, 0, '401'), pg_temp.line('CAPITAL', 0, 5000, '401')))),
  'none', 'CONTROL: a branch whose lines are not income, cost or expense has no results');

-- ---------------------------------------------------------------------------
-- The cash flow
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.flow('sales'),
    pg_temp.journal('f3505', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000)))),
  '100000', 'takings are cash from sales');

select is(pg_temp.after(pg_temp.flow('tax'),
    pg_temp.journal('f3505', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000)))),
  '15000', 'and the VAT with them is tax, his class for it');

select is(pg_temp.after(pg_temp.flow('opening_entries'),
    pg_temp.journal('f3506', jsonb_build_array(pg_temp.line('CASH_HQ', 50000, 0), pg_temp.line('OPENING', 0, 50000)))),
  '50000', 'an opening balance is shown apart, never as a flow');

select is(pg_temp.after(pg_temp.flow('owners'),
    pg_temp.journal('f3506', jsonb_build_array(pg_temp.line('CASH_HQ', 50000, 0), pg_temp.line('OPENING', 0, 50000)))),
  '0', 'CONTROL: so OPENING, an equity account, is not money from the owners');

select is(pg_temp.after(pg_temp.unexplained(),
    pg_temp.journal('f3505', jsonb_build_array(pg_temp.line('CASH_HQ', 115000, 0), pg_temp.line('SALES_FOOD', 0, 100000),
                                               pg_temp.line('VAT_OUTPUT', 0, 15000))),
    pg_temp.journal('f3506', jsonb_build_array(pg_temp.line('CASH_HQ', 50000, 0), pg_temp.line('OPENING', 0, 50000))),
    pg_temp.journal('f3507', jsonb_build_array(pg_temp.line('CLEARING', 20000, 0), pg_temp.line('CASH_HQ', 0, 20000))),
    pg_temp.journal('f3508', jsonb_build_array(pg_temp.line('FA:KITCHEN', 30000, 0), pg_temp.line('CASH_HQ', 0, 30000)))),
  '0', 'cash at the start, opening balances and every flow add up to cash at the end; cash moved between cash accounts is no flow');

-- ---------------------------------------------------------------------------
-- Suppliers' balances
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.owed('5105', pg_temp.m1()),
    pg_temp.journal('f3509', jsonb_build_array(pg_temp.line('OTHER_EXPENSE', 20000, 0), pg_temp.line('AP', 0, 20000, null, '5105')))),
  (select (coalesce((select net_minor from erp.gl_supplier_balances(pg_temp.u('907'), pg_temp.m1()) where supplier_id = pg_temp.u('5105')), 0) - 20000)::text),
  'a bill owed to a supplier takes their balance further below nothing');

select is(pg_temp.after(pg_temp.owed('5105', pg_temp.m0() + 8),
    pg_temp.journal('f3509', jsonb_build_array(pg_temp.line('OTHER_EXPENSE', 20000, 0), pg_temp.line('AP', 0, 20000, null, '5105')))),
  (select coalesce((select net_minor from erp.gl_supplier_balances(pg_temp.u('907'), pg_temp.m0() + 8) where supplier_id = pg_temp.u('5105')), 0)::text),
  'CONTROL: read on a day before it, the balance is as it was');

select * from finish();
rollback;

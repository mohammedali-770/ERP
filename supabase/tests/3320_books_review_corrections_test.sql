-- pgTAP · two corrections to the books found in review (0333)
--
-- The cash flow counts an entry whose accounts carry no system key as a flow, and the month's
-- check waits for a close in flight (the race itself is db:check's). Cases marked CONTROL are
-- why the suite exists. Every stateful case runs inside pg_temp.after(), which rolls back.
-- Fixture ids are …f332NN.

begin;
select plan(4);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.m0() returns date language sql stable as $f$
  select (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - interval '2 months')::date
$f$;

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

-- An account the accountant adds by hand, so with no system key.
create function pg_temp.account(p_id text, p_code text, p_type text, p_group text) returns text language sql immutable as $f$
  select format($s$select erp.set_gl_account(pg_temp.u(%L), pg_temp.u(%L), %L, %L, %L, 'Test', 'اختبار', null, null,
                  pg_temp.u('907'), now())$s$, p_id || '0', p_id, p_code, p_type, p_group)
$f$;

-- Moved from the cash account added by hand to the expense added by hand, 120 riyals, by the CFO.
create function pg_temp.spend() returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u('f33201'), pg_temp.u('f33202'), %L::date, 'Test', jsonb_build_array(
      jsonb_build_object('gl_account_id', pg_temp.u('f3322'), 'debit_minor', 12000),
      jsonb_build_object('gl_account_id', pg_temp.u('f3321'), 'credit_minor', 12000)), pg_temp.u('950'), now())$s$,
    pg_temp.m0() + 9)
$f$;

create function pg_temp.flows() returns text language sql stable as $f$
  select format($s$select string_agg(flow_key || '=' || amount_minor, ' ' order by flow_key)
                    from erp.gl_cash_flow(pg_temp.u('907'), %L::date, %L::date)
                   where flow_key in ('expenses', 'opening_entries') or (flow_key = 'cash_closing')$s$,
    pg_temp.m0(), (pg_temp.m0() + interval '1 month')::date)
$f$;

create function pg_temp.unexplained() returns text language sql stable as $f$
  select format($s$select (sum(amount_minor) filter (where flow_key = 'cash_closing')
                         - sum(amount_minor) filter (where flow_key <> 'cash_closing'))::text
                    from erp.gl_cash_flow(pg_temp.u('907'), %L::date, %L::date)$s$,
    pg_temp.m0(), (pg_temp.m0() + interval '1 month')::date)
$f$;

-- The cash flow -------------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.unexplained(),
            pg_temp.account('f3321', '1195', 'asset', 'cash'), pg_temp.account('f3322', '6996', 'expense', 'operating'),
            pg_temp.spend()),
  '0', 'CONTROL: an entry whose accounts carry no system key is a flow, and the cash flow adds up');
select matches(pg_temp.after(pg_temp.flows(),
            pg_temp.account('f3321', '1195', 'asset', 'cash'), pg_temp.account('f3322', '6996', 'expense', 'operating'),
            pg_temp.spend()),
  'expenses=-\d+ opening_entries=0', 'it is the expenses'' flow, never an opening balance');

-- The month's check waits for a close in flight ------------------------------------------------

select ok(pg_get_functiondef('erp.gl_entry_in_an_open_month()'::regprocedure)
            ~ 'pg_advisory_xact_lock_shared\(hashtextextended\(''erp\.gl_period'', 0\)\)',
  'the month''s check takes the period lock shared, which a close takes for good (the race is db:check''s)');
select is(pg_temp.after($$select 'posted'$$,
            pg_temp.account('f3321', '1195', 'asset', 'cash'), pg_temp.account('f3322', '6996', 'expense', 'operating'),
            format('select erp.close_gl_month(gen_random_uuid(), %L::date, true, null, pg_temp.u(%L), now())', pg_temp.m0(), '907'),
            pg_temp.spend()),
  'refused 23001 gl_month_closed', 'a journal into a closed month is still refused by name');

select * from finish();
rollback;

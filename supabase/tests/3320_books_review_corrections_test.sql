-- pgTAP · two corrections to the books found in review (0333)
--
-- The cash flow counts an entry whose accounts carry no system key as a flow, and the month's
-- check waits for a close in flight (the race itself is db:check's). Cases marked CONTROL are
-- why the suite exists. Every stateful case runs inside pg_temp.after(), which rolls back.
-- Fixture ids are …f332NN.

begin;
select plan(7);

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

-- VAT booked late is carried into the next return ----------------------------------------------

-- A journal of output VAT, posted at once by the CFO, on a day of the month before last.
create function pg_temp.vat_journal(p_id text, p_vat bigint) returns text language sql stable as $f$
  select format($s$select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L::date, 'Takings', %L::jsonb, pg_temp.u('950'), now())$s$,
    p_id || '0', p_id, pg_temp.m0() + 9, jsonb_build_array(
      jsonb_build_object('gl_account_id', erp.gl_account_for('CASH_HQ'), 'debit_minor', p_vat * 10),
      jsonb_build_object('gl_account_id', erp.gl_account_for('SALES_FOOD'), 'credit_minor', p_vat * 9),
      jsonb_build_object('gl_account_id', erp.gl_account_for('VAT_OUTPUT'), 'credit_minor', p_vat)))
$f$;

-- The return for a month, by the CFO, filed today.
create function pg_temp.file(p_id text, p_from date) returns text language sql stable as $f$
  select format('select erp.file_vat_return(pg_temp.u(%L), pg_temp.u(%L), %L::date, %L::date, %L::date, null, pg_temp.u(''950''), now())',
                p_id || '0', p_id, p_from, (p_from + interval '1 month')::date, (now() at time zone 'Asia/Riyadh')::date)
$f$;

-- The entries a period's figures carry from before it, as their VAT.
create function pg_temp.carried(p_from date) returns text language sql stable as $f$
  select format($s$select coalesce(string_agg(vat_minor::text, ' '), 'none') from erp.vat_return_entries(pg_temp.u('907'), %L::date, %L::date)
                   where entry_date < %L::date$s$, p_from, (p_from + interval '1 month')::date, p_from)
$f$;

select is(pg_temp.after(pg_temp.carried((pg_temp.m0() + interval '1 month')::date),
            pg_temp.vat_journal('f33230', 1500), pg_temp.file('f33240', pg_temp.m0()), pg_temp.vat_journal('f33231', 500)),
  '500', 'CONTROL: VAT booked into a filed month after its return is carried into the next month''s figures');
select is(pg_temp.after(format('select output_minor::text from erp.vat_return_figures(pg_temp.u(''907''), %L::date, %L::date)',
                               pg_temp.m0(), (pg_temp.m0() + interval '1 month')::date),
            pg_temp.vat_journal('f33230', 1500), pg_temp.file('f33240', pg_temp.m0()), pg_temp.vat_journal('f33231', 500)),
  '1500', 'and left out of the filed month''s own figures, which stay as the return kept them');
select is(pg_temp.after(pg_temp.carried(date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date),
            pg_temp.vat_journal('f33230', 1500), pg_temp.file('f33240', pg_temp.m0()), pg_temp.vat_journal('f33231', 500),
            pg_temp.file('f33241', (pg_temp.m0() + interval '1 month')::date)),
  'none', 'once the next return is filed, carrying it, no later return carries it again');

select * from finish();
rollback;

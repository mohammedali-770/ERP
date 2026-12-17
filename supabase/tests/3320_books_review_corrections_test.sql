-- pgTAP · two corrections to the books found in review (0333)
--
-- The cash flow counts an entry whose accounts carry no system key as a flow, and the month's
-- check waits for a close in flight (the race itself is db:check's). Cases marked CONTROL are
-- why the suite exists. Every stateful case runs inside pg_temp.after(), which rolls back.
-- Fixture ids are …f332NN.

begin;
select plan(14);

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

-- Fixed assets: a disposal dated back, a life shortened, one sweep at a time ----------------------

-- An oven at the factory, bought p_back months ago for 1200 riyals over 12 months (100 a month),
-- paid from head office's cash.
create function pg_temp.oven(p_id text, p_back integer) returns text language sql stable as $f$
  select format('select erp.add_fixed_asset(pg_temp.u(%L), pg_temp.u(%L), ''Oven'', ''kitchen'', pg_temp.u(''404''), %L::date, 120000, 0, 0, 12, ''paid'', %L::uuid, null, 0, null, null, null, pg_temp.u(''907''), now())',
                p_id || '0', p_id, (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - make_interval(months => p_back))::date,
                erp.gl_account_for('CASH_HQ'))
$f$;

-- Every line the asset ever booked, summed by account; 'nothing' when it all nets out.
create function pg_temp.net(p_id text) returns text language sql volatile as $f$
  select coalesce((select string_agg(k || ':' || s, ' ' order by k) from (
     select a.sys_key k, sum(l.amount_minor) s
       from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id
       join erp.gl_account a on a.gl_account_id = l.gl_account_id
      where (e.source_id = pg_temp.u(p_id) and e.source_kind like 'fixed_asset%')
         or (e.source_kind = 'fixed_asset_depreciation' and e.about = pg_temp.u(p_id)::text)
      group by a.sys_key having sum(l.amount_minor) <> 0) t), 'nothing')
$f$;

select is(pg_temp.after($$select pg_temp.net('f3325')$$,
            pg_temp.oven('f3325', 4), 'select erp.book_books()',
            format($s$select erp.dispose_fixed_asset(pg_temp.u('f33251'), pg_temp.u('f3325'), %L::date, 0, null, 'Scrapped',
                     (select as_of_decision_id from erp.fixed_asset where fixed_asset_id = pg_temp.u('f3325')), pg_temp.u('907'), now())$s$,
                   (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - interval '2 months')::date + 4),
            'select erp.book_books()'),
  'ASSET_LOSS:100000 CASH_HQ:-120000 DEPRECIATION:20000',
  'CONTROL: a disposal dated back takes back the depreciation booked from its month, its loss on what it was worth that day');

-- Three months booked as an earlier sweep would have, then its life shortened to two.
create function pg_temp.booked(p_id text, p_back integer) returns text language sql stable as $f$
  select format($s$select erp.gl_book('fixed_asset_depreciation', erp.fixed_asset_month_id(pg_temp.u(%L), %L::date), pg_temp.u(%L)::text,
                     null, pg_temp.u('404'), (%L::date + interval '1 month - 1 day')::date, jsonb_build_array(
                       jsonb_build_object('key', 'DEPRECIATION', 'amount', 10000, 'facility_id', pg_temp.u('404')),
                       jsonb_build_object('key', 'FAD:KITCHEN', 'amount', -10000, 'facility_id', pg_temp.u('404'))))$s$,
    p_id, (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - make_interval(months => p_back))::date, p_id,
    (date_trunc('month', (now() at time zone 'Asia/Riyadh')::date) - make_interval(months => p_back))::date)
$f$;

select is(pg_temp.after($$select pg_temp.net('f3326')$$,
            pg_temp.oven('f3326', 4), pg_temp.booked('f3326', 4), pg_temp.booked('f3326', 3), pg_temp.booked('f3326', 2),
            $$select erp.change_fixed_asset(pg_temp.u('f33261'), pg_temp.u('f3326'), 'Oven', pg_temp.u('404'), 0, 2, null, null, null,
                (select as_of_decision_id from erp.fixed_asset where fixed_asset_id = pg_temp.u('f3326')), pg_temp.u('907'), now())$$,
            'select erp.book_books()'),
  'CASH_HQ:-120000 DEPRECIATION:120000 FA:KITCHEN:120000 FAD:KITCHEN:-120000',
  'CONTROL: a life shortened below the months booked is depreciated to its end in the next month');

select ok(pg_get_functiondef('erp.book_books()'::regprocedure)
            ~ 'if not pg_try_advisory_xact_lock\(hashtextextended\(''erp\.gl_book_sweep'', 0\)\) then\s+return 0;',
  'the books are swept one session at a time, a read finding a sweep in flight reading without one');

-- Numbers past 9999 -----------------------------------------------------------------------------

select ok(erp.gl_next_journal_number('2099-01-01') = 'JV-2099-0001'
          and pg_get_functiondef('erp.gl_next_journal_number(date)'::regprocedure) ~ 'greatest\(4, length\(n::text\)\)'
          and pg_get_functiondef('erp.customer_next_number(text, date)'::regprocedure) ~ 'greatest\(4, length\(v_next::text\)\)',
  'a journal and a customer number keep four digits at least, and every digit past the fourth');

-- A credit note's e-invoice number --------------------------------------------------------------

select is(pg_temp.after($$select 'recorded'$$,
            $$select erp.set_customer(pg_temp.u('f33270'), pg_temp.u('f3327'), 'Catering client', null, null, null, 30, 5000000, true,
                null, pg_temp.u('907'), now())$$,
            format($s$select erp.record_customer_invoice(pg_temp.u('f33271'), pg_temp.u('f3327'), %L::date, null, pg_temp.u('401'), null,
                'EI-3327', null, '[{"description": "Lunch boxes", "quantity": "2", "unit_price_minor": 10000, "vat_rate_bp": 1500}]'::jsonb,
                pg_temp.u('907'), now())$s$, (now() at time zone 'Asia/Riyadh')::date),
            format($s$select erp.record_customer_credit(pg_temp.u('f33272'), pg_temp.u('f33271'), %L::date, 'EI-3327', 'short delivered',
                '[{"description": "Lunch boxes", "quantity": "1", "unit_price_minor": 10000, "vat_rate_bp": 1500}]'::jsonb,
                pg_temp.u('907'), now())$s$, (now() at time zone 'Asia/Riyadh')::date)),
  'refused 23505 customer_einvoice_no_is_unique', 'CONTROL: a credit note never takes an e-invoice number already recorded');

-- A branch's waste reversed mirrors what was booked ----------------------------------------------

-- BR-001 takes 5 kg of the warehouse's item in, at 4 riyals, and 2 kg expire; booked; the warehouse's
-- cost then moves to 5 riyals, and the expiry is reversed.
create function pg_temp.waste_then_reversed(p_cost_moves boolean) returns text[] language sql immutable as $f$
  select array[
    $s$select erp.set_stock_cost(pg_temp.u('f33280'), pg_temp.u('403'), pg_temp.u('4225'), 400, null, 'Testing.', pg_temp.u('900'), now())$s$,
    $s$select erp.record_stock_adjustment(pg_temp.u('f33281'), pg_temp.u('401'), 'adjustment', null,
         jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '5', 'direction', 'in')),
         'testing', null, pg_temp.u('901'), now())$s$,
    $s$select erp.record_stock_adjustment(pg_temp.u('f33282'), pg_temp.u('401'), 'expiry', null,
         jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '2')), 'testing', null, pg_temp.u('901'), now())$s$,
    'select erp.book_books()',
    case when p_cost_moves then
      $s$select erp.set_stock_cost(pg_temp.u('f33283'), pg_temp.u('403'), pg_temp.u('4225'), 500, pg_temp.u('f33280'), 'Testing.', pg_temp.u('900'), now())$s$
    else 'select 1' end,
    $s$select erp.reverse_stock_decision(pg_temp.u('f33284'), pg_temp.u('401'), pg_temp.u('f33282'), 'Counted wrong.', null,
         pg_temp.u('901'), now())$s$,
    'select erp.book_books()']
$f$;

create function pg_temp.waste_net() returns text language sql volatile as $f$
  select coalesce(sum(l.amount_minor) filter (where a.sys_key = 'WASTE'), 0) || ' in ' || count(distinct e.entry_id) || ' entries'
    from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where e.source_kind = 'branch_stock' and e.source_id in (pg_temp.u('f33282'), pg_temp.u('f33284'))
$f$;

select is(pg_temp.after($$select pg_temp.waste_net()$$, variadic pg_temp.waste_then_reversed(true)),
  '0 in 2 entries', 'CONTROL: waste reversed after the cost moved takes back exactly what was booked');
select is(pg_temp.after($$select pg_temp.waste_net()$$, variadic pg_temp.waste_then_reversed(false)),
  '0 in 2 entries', 'and so it does when the cost stood still');

select * from finish();
rollback;

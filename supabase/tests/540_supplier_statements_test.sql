-- pgTAP · supplier statements: what a supplier says is owed, checked against the ERP line by line
--
-- 0054 (Wave 5 of the feature-gap plan, gap 59): the accountant types or pastes a supplier's
-- statement, one line per invoice it lists (the owner, 2026-12-17). The ERP checks each line by
-- invoice number, as 0050 compares numbers, against what it holds for that supplier, and lists
-- what stands here that the statement leaves out (ADR-0064). Cases marked CONTROL are why the
-- suite exists.
--
-- ORDER MATTERS, as in 510: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: pg_temp.invoices() receives fifteen cartons against …5903 (supplier …5102) and
-- bills them as INV-001 (…e5491) today and INV-002 (…e5492) ten days ago, each 322000 halalas,
-- and INV-003 (…e5493) today, 46000, which it then voids. pg_temp.pay() raises, approves and
-- marks paid the whole of INV-001.
--
-- Fixture ids are …0e54NN, a range no seed row and no other suite uses.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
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

create function pg_temp.invoices() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('e5401'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "15"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5402'), pg_temp.u('e5491'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 42000, 322000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '7',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5403'), pg_temp.u('e5492'), pg_temp.u('5903'), 'INV-002',
                                              pg_temp.today(-10), null, 42000, 322000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '7',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5404'), pg_temp.u('e5493'), pg_temp.u('5903'), 'INV-003',
                                              pg_temp.today(), null, 6000, 46000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '1',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.decide_supplier_invoice(pg_temp.u('e5405'), pg_temp.u('e5493'), 'invoice_voided', 'entered by mistake',
                                              pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.pay() returns text language sql immutable as $f$
  select $s$select erp.raise_payment_request(pg_temp.u('e5411'), pg_temp.u('e5461'), pg_temp.u('e5491'), 322000, null,
                                            'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
           select erp.decide_payment_request(pg_temp.u('e5412'), pg_temp.u('e5461'), 'request_approved', true, 'testing',
                                             pg_temp.u('950'), now());
           select erp.mark_payment_request_paid(pg_temp.u('e5413'), pg_temp.u('e5461'), pg_temp.today(), 'bank_transfer',
                                                'TRX-1', 'paid by hand', pg_temp.u('907'), now())$s$
$f$;

-- Records statement p_statement for supplier …5102 over the last 30 days, with the lines given.
create function pg_temp.record(p_id text, p_statement text, p_lines jsonb, p_actor text default '907',
                               p_from date default null, p_to date default null, p_date date default null,
                               p_balance bigint default 999, p_supplier text default '5102',
                               p_reason text default 'emailed by the supplier')
returns text language sql stable as $f$
  select format('select erp.record_supplier_statement(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(%L), %L::date, %L::date,'
                ' %L::date, %s, %L::jsonb, %L, pg_temp.u(%L), now())',
                p_id, p_statement, p_supplier, coalesce(p_date, pg_temp.today()), coalesce(p_from, pg_temp.today(-30)),
                coalesce(p_to, pg_temp.today()), coalesce(p_balance::text, 'null'), p_lines, p_reason, p_actor)
$f$;

create function pg_temp.a() returns jsonb language sql immutable as $f$
  select '[{"number": " inv 001 ", "amount_minor": 322000, "invoice_date": null},
           {"number": "INV-003", "amount_minor": 46000},
           {"number": "INV-777", "amount_minor": 5000, "invoice_date": "2026-01-02"}]'::jsonb
$f$;

-- The check, one result per line, in the order the read gives them.
create function pg_temp.results(p_statement text) returns text language sql stable as $f$
  select string_agg(coalesce(e ->> 'line_no', '-') || ':' || (e ->> 'result') || ':' || coalesce(e ->> 'invoice_number', '-'),
                    ' ' order by ord)
    from erp.get_supplier_statement(pg_temp.u('907'), pg_temp.u(p_statement)) g,
         jsonb_array_elements(g.lines) with ordinality as x(e, ord)
$f$;

create function pg_temp.line(p_n integer) returns jsonb language sql immutable as $f$
  select jsonb_build_object('number', 'N-' || p_n, 'amount_minor', 100)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.record_supplier_statement(uuid, uuid, uuid, date, date, date, bigint, jsonb, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.supplier_statements(uuid, uuid, bigint, integer)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_supplier_statement(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.supplier_invoice_paid(uuid, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.assert_supplier_statement_reads(uuid)', 'execute'),
  'the runtime calls the route and the reads, and not the helpers');
select ok(not has_table_privilege('erp_app', 'erp.supplier_statement_decision', 'insert')
          and not has_table_privilege('erp_app', 'erp.supplier_statement_line', 'insert')
          and not has_table_privilege('erp_app', 'erp.supplier_statement_line', 'update'),
  'the runtime writes a statement only through its route');

-- ---------------------------------------------------------------------------
-- The check
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.results('e5481')$$, pg_temp.invoices(), pg_temp.record('e5421', 'e5481', pg_temp.a())),
  '1:agrees:INV-001 2:rejected_here:INV-003 3:not_recorded:- -:not_on_statement:INV-002',
  'each line is checked by its number as 0050 compares them, and what stands here unlisted is shown');
select is(pg_temp.after($$select pg_temp.results('e5481')$$, pg_temp.invoices(),
  pg_temp.record('e5421', 'e5481', '[{"number": "INV-001", "amount_minor": 320000}]'::jsonb)),
  '1:amount_differs:INV-001 -:not_on_statement:INV-002',
  'CONTROL: the same number at another amount differs');
select is(pg_temp.after($$select pg_temp.results('e5481')$$, pg_temp.invoices(),
  pg_temp.record('e5421', 'e5481', '[{"number": "INV-001", "amount_minor": 322000}]'::jsonb, p_from => pg_temp.today(-5))),
  '1:agrees:INV-001', 'an invoice dated before the period is not asked for');
select is(pg_temp.after($$select pg_temp.results('e5481')$$, pg_temp.invoices(),
  pg_temp.record('e5421', 'e5481', '[{"number": "INV-002", "amount_minor": 322000}]'::jsonb, p_supplier => '5101')),
  '1:not_recorded:-', 'CONTROL: another supplier''s invoice of that number is not this one''s');
select is(pg_temp.after(
  $$select statement_total_minor || ' ' || erp_balance_minor || ' ' || closing_balance_minor || ' ' || supplier_code
      from erp.get_supplier_statement(pg_temp.u('907'), pg_temp.u('e5481'))$$,
  pg_temp.invoices(), pg_temp.record('e5421', 'e5481', pg_temp.a())),
  '373000 644000 999 SUP-PACK', 'the ERP''s balance is what its standing invoices are to pay, less nothing paid');
select is(pg_temp.after(
  $$select erp_balance_minor || ' ' || (lines -> 0 ->> 'paid_minor') || ' ' || (lines -> 0 ->> 'payable_minor')
      from erp.get_supplier_statement(pg_temp.u('907'), pg_temp.u('e5481'))$$,
  pg_temp.invoices(), pg_temp.pay(), pg_temp.record('e5421', 'e5481', pg_temp.a())),
  '322000 322000 322000', 'a payment marked paid comes off the ERP''s balance');
select is(pg_temp.after(
  $$select erp.supplier_invoice_paid(pg_temp.u('e5491'), pg_temp.today(-1)) || ' '
           || erp.supplier_invoice_paid(pg_temp.u('e5491'), pg_temp.today())$$,
  pg_temp.invoices(), pg_temp.pay()),
  '0 322000', 'CONTROL: a payment counts only from the day it was paid');
select is(pg_temp.after(
  $$select erp_balance_minor::text from erp.get_supplier_statement(pg_temp.u('907'), pg_temp.u('e5481'))$$,
  pg_temp.invoices(), pg_temp.record('e5421', 'e5481', pg_temp.a(), p_from => pg_temp.today(-20), p_to => pg_temp.today(-1),
                                     p_date => pg_temp.today(-1))),
  '322000', 'an invoice dated after the period is not in its balance');
select is(pg_temp.after(
  $$select count(*) || ' ' || max(line_count) || ' ' || max(statement_total_minor) || ' ' || bool_and(recorded_by = pg_temp.u('907'))
      from erp.supplier_statements(pg_temp.u('907'), pg_temp.u('5102'), null, 50)$$,
  pg_temp.invoices(), pg_temp.record('e5421', 'e5481', pg_temp.a())),
  '1 3 373000 true', 'the list shows a statement, its lines, its total and who recorded it');
select is(pg_temp.after(
  $$select count(*)::text from erp.supplier_statements(pg_temp.u('907'), pg_temp.u('5101'), null, 50)$$,
  pg_temp.record('e5421', 'e5481', pg_temp.a())),
  '0', 'the list names one supplier''s statements when asked');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a(), p_actor => '950')),
  '23001 -', 'the CFO, who holds no write on invoices, records no statement');
select is(pg_temp.refusal($$select * from erp.supplier_statements(pg_temp.u('904'), null, null, 50)$$),
  '23001 -', 'a receiver reads no statement');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481',
  '[{"number": "A-1", "amount_minor": 10}, {"number": "a 1", "amount_minor": 20}]'::jsonb)),
  '23514 supplier_statement_line_repeated', 'one number listed twice is named by its line');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', '[{"number": "A-1", "amount_minor": "10"}]'::jsonb)),
  '23514 supplier_statement_line_amount', 'an amount sent as text is refused, never guessed at');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', '[{"number": "A-1", "amount_minor": 10.5}]'::jsonb)),
  '23514 supplier_statement_line_amount', 'an amount that is not whole halalas is refused');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', '[{"number": "--", "amount_minor": 10}]'::jsonb)),
  '23514 supplier_statement_line_number', 'a number with no letter or digit is refused');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481',
  '[{"number": "A-1", "amount_minor": 10, "invoice_date": "2026-02-30"}]'::jsonb)),
  '23514 supplier_statement_line_date', 'a day off the calendar is refused by its line');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', '[]'::jsonb)),
  '23514 supplier_statement_lines', 'a statement lists at least one invoice');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481',
  (select jsonb_agg(pg_temp.line(n)) from generate_series(1, 501) n))),
  '23514 supplier_statement_lines', 'and at most 500');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a(), p_date => pg_temp.today(1), p_to => pg_temp.today(1))),
  '23514 supplier_statement_period', 'a statement is not dated after today');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a(), p_reason => '  ')),
  '23514 supplier_statement_reason_is_stated', 'a statement says where it came from');

-- ---------------------------------------------------------------------------
-- A retry, and a statement fixed once recorded
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a()), pg_temp.record('e5421', 'e5482', pg_temp.a())),
  '23505 supplier_statement_decision_pkey', 'a retry is answered on the log''s key');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a()),
  $$update erp.supplier_statement_line set amount_minor = 1$$),
  '23001 -', 'a line is written once, even by the owner');
select is(pg_temp.refusal(pg_temp.record('e5421', 'e5481', pg_temp.a()), $$truncate erp.supplier_statement_line$$),
  '23001 -', 'and never truncated');

select * from finish();
rollback;

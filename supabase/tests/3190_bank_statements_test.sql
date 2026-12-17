-- pgTAP · the bank statement imported and matched to the payments made (0319, ADR-0320)
--
-- The Spicy Meal ERP's bank statement. Cases marked CONTROL are why the suite exists. Every
-- stateful case runs inside pg_temp.after(), which rolls back.
--
-- Account 1120 (…b31902) is added to the cash group by the accountant (…0907). INV-001 (…f3091)
-- bills purchase order 5903 for 460000 with VAT; request …f3161 is approved by the CFO (…0950)
-- and marked paid by cheque (…f3156), which the books hold on CLEARING. Statement …b31910 holds a
-- transfer out of 460000, a bank fee of 1500, a deposit of 1000000 and another transfer of 500000.
-- Fixture ids are …b319NN.

begin;
select plan(25);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
  v_state text;
  v_constraint text;
  v_detail text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then
    return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_detail = pg_exception_detail;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-')
           || case when v_constraint = 'bank_statement_rows_are_valid' then ' ' || v_detail else '' end;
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

create function pg_temp.line(p_row integer, p_import text default 'b31910') returns uuid language sql stable as $f$
  select line_id from erp.bank_statement_ledger where import_id = pg_temp.u(p_import) and import_row = p_row
$f$;

create function pg_temp.bank() returns text language sql immutable as $f$
  select $s$select erp.set_gl_account(pg_temp.u('b31901'), pg_temp.u('b31902'), '1120', 'asset', 'cash', 'Al Rajhi current',
                                      'الراجحي جاري', null, null, pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.paid() returns text language sql stable as $f$
  select format($s$select erp.receive_purchase_order(pg_temp.u('b31951'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('b31952'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(-5), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.raise_payment_request(pg_temp.u('b31953'), pg_temp.u('f3161'), pg_temp.u('f3091'), 460000, %L::date,
                                            'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
           select erp.decide_payment_request(pg_temp.u('b31954'), pg_temp.u('f3161'), 'request_approved', true, 'testing',
                                             pg_temp.u('950'), now());
           select erp.mark_payment_request_paid(pg_temp.u('f3156'), pg_temp.u('f3161'), %L::date, 'cheque', null, 'paid',
                                                pg_temp.u('907'), now())$s$, pg_temp.today(), pg_temp.today())
$f$;

create function pg_temp.rows(p_keep boolean default false) returns jsonb language sql stable as $f$
  select jsonb_build_array(
    jsonb_build_object('line', 1, 'date', pg_temp.today()::text, 'direction', 'out', 'amount_minor', 460000,
                       'description', 'Transfer to Gulf Packaging', 'reference', 'TRF-0001', 'beneficiary', null,
                       'balance_minor', 2540000, 'keep', p_keep),
    jsonb_build_object('line', 2, 'date', pg_temp.today()::text, 'direction', 'out', 'amount_minor', 1500,
                       'description', 'Transfer fee', 'reference', null, 'beneficiary', null, 'balance_minor', 2538500),
    jsonb_build_object('line', 3, 'date', pg_temp.today()::text, 'direction', 'in', 'amount_minor', 1000000,
                       'description', 'Takings deposit', 'reference', 'DEP-9', 'beneficiary', null, 'balance_minor', 3538500),
    jsonb_build_object('line', 4, 'date', pg_temp.today()::text, 'direction', 'out', 'amount_minor', 500000,
                       'description', 'Transfer to landlord', 'reference', 'TRF-0002', 'beneficiary', null, 'balance_minor', 3038500))
$f$;

create function pg_temp.import(p_id text default 'b31910', p_rows jsonb default null, p_actor text default '907',
                               p_reason text default null) returns text language sql stable as $f$
  select format('select erp.import_bank_statement(pg_temp.u(%L), pg_temp.u(''b31902''), ''march.csv'', %L, %L::jsonb, %L,'
                ' pg_temp.u(%L), now())', p_id, repeat('a', 64), coalesce(p_rows, pg_temp.rows()), p_reason, p_actor)
$f$;

create function pg_temp.match(p_id text default 'b31920', p_row integer default 1, p_actor text default '907')
  returns text language sql stable as $f$
  select format('select erp.match_bank_line(pg_temp.u(%L), pg_temp.line(%s), ''request_paid'', pg_temp.u(''f3156''),'
                ' pg_temp.u(%L), now())', p_id, p_row, p_actor)
$f$;

create function pg_temp.status(p_row integer) returns text language sql immutable as $f$
  select format('select status from erp.bank_lines(pg_temp.u(''907''), pg_temp.u(''b31902''), pg_temp.today(-1), pg_temp.today(1))'
                ' where line_id = pg_temp.line(%s)', p_row)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.book_bank()', 'execute')
          and has_function_privilege('erp_app', 'erp.import_bank_statement(uuid, uuid, text, text, jsonb, text, uuid, timestamptz)', 'execute'),
  'the bank sweep is granted to nobody; the import is a route');

-- ---------------------------------------------------------------------------
-- Import
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select r::text from erp.import_bank_statement(pg_temp.u('b31911'), pg_temp.u('b31902'), 'march.csv',
      repeat('a', 64), pg_temp.rows(), null, pg_temp.u('907'), now()) r$$, pg_temp.bank()),
  '{"rows": [{"line": 1, "outcome": "imported"}, {"line": 2, "outcome": "imported"}, {"line": 3, "outcome": "imported"}, {"line": 4, "outcome": "imported"}], "imported": 4, "left_out": 0}',
  'a statement is imported line by line, each said so');
select is(pg_temp.after($$select r ->> 'imported' || ' ' || (r ->> 'left_out') || ' ' || (r -> 'rows' -> 4 ->> 'outcome')
      from erp.import_bank_statement(pg_temp.u('b31911'), pg_temp.u('b31902'), 'april.csv', repeat('b', 64),
        pg_temp.rows() || jsonb_build_array(jsonb_build_object('line', 5, 'date', pg_temp.today()::text, 'direction', 'out',
          'amount_minor', 2000, 'description', 'Card fee')), null, pg_temp.u('907'), now()) r$$,
  pg_temp.bank(), pg_temp.import()),
  '1 4 imported', 'CONTROL: a line the account already holds is left out, and only the new one imported');
select is(pg_temp.after($$select 'imported'$$, pg_temp.bank(), pg_temp.import(), pg_temp.import('b31911')),
  'refused 23001 bank_import_has_something_new', 'a file with nothing new is refused');
select is(pg_temp.after($$select r ->> 'left_out'
      from erp.import_bank_statement(pg_temp.u('b31910'), pg_temp.u('b31902'), 'march.csv', repeat('a', 64),
        pg_temp.rows() || jsonb_build_array(pg_temp.rows() -> 1 || '{"line": 5}'), null, pg_temp.u('907'), now()) r$$,
  pg_temp.bank()),
  '1', 'a line repeated in the same file is left out too');
select is(pg_temp.after($$select 'kept'$$, pg_temp.bank(), pg_temp.import(),
  pg_temp.import('b31911', pg_temp.rows(true), '907', 'the bank sent it twice')),
  'refused 23001 -', 'CONTROL: the accountant may not keep a line already here');
select is(pg_temp.after($$select 'kept'$$, pg_temp.bank(), pg_temp.import(), pg_temp.import('b31911', pg_temp.rows(true), '950')),
  'refused 23514 bank_import_kept_says_why', 'keeping a repeat says why');
select is(pg_temp.after($$select (select count(*) from erp.bank_statement_ledger where kept)::text || ' '
      || (select left_out from erp.bank_imports(pg_temp.u('950')) where import_id = pg_temp.u('b31911'))$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.import('b31911', pg_temp.rows(true), '950', 'two transfers of the same amount')),
  '1 3', 'the CFO keeps a repeat, saying why, and it is marked kept');
select is(pg_temp.after($$select 'imported'$$, pg_temp.bank(), pg_temp.import('b31910', jsonb_build_array(
    jsonb_build_object('line', 1, 'date', '2026-02-30', 'direction', 'out', 'amount_minor', 100, 'description', 'x'),
    jsonb_build_object('line', 2, 'date', pg_temp.today()::text, 'direction', 'sideways', 'amount_minor', 12.5, 'description', ' '),
    jsonb_build_object('line', 3, 'date', pg_temp.today(1)::text, 'direction', 'in', 'amount_minor', '100', 'description', 'ok')))),
  'refused 23514 bank_statement_rows_are_valid line 1: date; line 2: direction; line 2: amount; line 2: description; line 3: date_range; line 3: amount',
  'CONTROL: every row that cannot be read is named, and nothing is saved');
select is(pg_temp.after($$select 'imported'$$, pg_temp.bank(), pg_temp.import('b31910', null, '901')),
  'refused 23001 -', 'a cashier imports nothing');
select is(pg_temp.after($$select 'imported'$$, pg_temp.import()),
  'refused 23001 bank_account_is_cash', 'a statement is of an account of the cash group');

-- ---------------------------------------------------------------------------
-- Matching, and the books
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('bank_match', pg_temp.u('b31920'))$$,
  pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(), 'select erp.book_books()'),
  'CLEARING:460000 1120:-460000', 'a line matched to a payment moves its money from CLEARING to the bank account');
select is(pg_temp.after(pg_temp.status(1), pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match()),
  'matched', 'the line matched in full reads matched');
select is(pg_temp.after($$select 'matched'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match('b31920', 3)),
  'refused 23001 bank_line_is_money_in', 'money in is not matched to a payment');
select is(pg_temp.after($$select 'matched'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(),
  pg_temp.match('b31921', 4)),
  'refused 23001 bank_match_payment_is_free', 'CONTROL: a payment is matched to one line only');
select is(pg_temp.after($$select 'matched'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match('b31920', 2)),
  'refused 23001 bank_match_within_the_line', 'a payment more than is left on the line is refused');
select is(pg_temp.after($$select 'matched'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(),
  pg_temp.match()),
  'refused 23505 bank_line_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.after($$select pg_temp.entry('bank_match_undone', pg_temp.u('b31922')) || ' | ' || (select status from erp.bank_lines(
      pg_temp.u('907'), pg_temp.u('b31902'), pg_temp.today(-1), pg_temp.today(1)) where line_id = pg_temp.line(1))$$,
  pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(), 'select erp.book_books()',
  $$select erp.undo_bank_match(pg_temp.u('b31922'), pg_temp.u('b31920'), 'wrong supplier', pg_temp.u('907'), now())$$,
  'select erp.book_books()'),
  'CLEARING:-460000 1120:460000 | to_match', 'CONTROL: a match undone is mirrored in the books, and the line is to match again');
select is(pg_temp.after($$select payment_id = pg_temp.u('f3156') and score >= 75 and same_amount
      from erp.bank_line_suggestions(pg_temp.u('907'), pg_temp.line(1)) limit 1$$,
  pg_temp.bank(), pg_temp.paid(), pg_temp.import()),
  'true', 'the payment of the same amount on the same day is suggested first');

-- ---------------------------------------------------------------------------
-- Set aside, voided, reconciled
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.status(2), pg_temp.bank(), pg_temp.import(),
  $$select erp.set_bank_line_aside(pg_temp.u('b31930'), pg_temp.line(2), true, 'bank fee', pg_temp.u('907'), now())$$),
  'aside', 'a bank fee is set aside, saying why');
select is(pg_temp.after($$select 'voided'$$, pg_temp.bank(), pg_temp.import(),
  $$select erp.void_bank_line(pg_temp.u('b31931'), pg_temp.line(1), 'wrong account', pg_temp.u('907'), now())$$),
  'refused 23001 -', 'the accountant voids no line');
select is(pg_temp.after($$select 'voided'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(),
  $$select erp.void_bank_line(pg_temp.u('b31931'), pg_temp.line(1), 'wrong account', pg_temp.u('950'), now())$$),
  'refused 23001 bank_line_has_matches', 'CONTROL: a line with a match standing is not voided');
select is(pg_temp.after($$select r ->> 'imported' from erp.import_bank_statement(pg_temp.u('b31911'), pg_temp.u('b31902'),
      'march.csv', repeat('a', 64), jsonb_build_array(pg_temp.rows() -> 0), null, pg_temp.u('907'), now()) r$$,
  pg_temp.bank(), pg_temp.import(),
  $$select erp.void_bank_line(pg_temp.u('b31931'), pg_temp.line(1), 'wrong account', pg_temp.u('950'), now())$$),
  '1', 'a line voided by the CFO no longer counts as already here');
select is(pg_temp.after($$select concat_ws(' ', lines, money_in_minor, money_out_minor, statement_balance_minor, books_balance_minor,
      to_match, to_match_minor, matched_minor) from erp.bank_reconciliation(pg_temp.u('907'), pg_temp.u('b31902'),
      date_trunc('month', pg_temp.today())::date)$$,
  pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match()),
  '4 1000000 961500 3038500 -460000 2 501500 460000', 'a month reconciled: the statement beside the books, and what is still to match');
select is(pg_temp.after($$select 'changed'$$, pg_temp.bank(), pg_temp.import(),
  'update erp.bank_statement_ledger set amount_minor = 1'),
  'refused 23001 -', 'CONTROL: a statement line is never changed, even by the owner');

select * from finish();
rollback;

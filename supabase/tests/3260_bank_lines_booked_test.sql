-- pgTAP · bank lines booked to an account, and rules that book them next time (0327, ADR-0328)
--
-- The Spicy Meal ERP's "Bank lines to book". Cases marked CONTROL are why the suite exists. Every
-- stateful case runs inside pg_temp.after(), which rolls back.
--
-- 0319's statement …b31910 on account 1120 (…b31902): line 1 a transfer out of 460000 matched to
-- request …f3161's payment, line 2 a transfer fee of 1500, line 3 a takings deposit of 1000000 in,
-- line 4 a transfer to the landlord of 500000. Fixture ids are …f328NN and …f329NN.

begin;
select plan(24);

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
           ;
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


create function pg_temp.status_of(p_row integer) returns text language sql volatile as $f$
  select status from erp.bank_lines(pg_temp.u('907'), pg_temp.u('b31902'), pg_temp.today(-1), pg_temp.today(1))
   where line_id = pg_temp.line(p_row)
$f$;

create function pg_temp.book(p_id text, p_row integer, p_key text, p_actor text default '907') returns text language sql stable as $f$
  select format('select erp.book_bank_line(pg_temp.u(%L), pg_temp.line(%s), erp.gl_account_for(%L), null, pg_temp.u(%L), now())',
                p_id, p_row, p_key, p_actor)
$f$;

create function pg_temp.rule(p_id text, p_rule text, p_contains text, p_direction text, p_key text, p_active boolean default true,
                             p_expected text default null, p_actor text default '907') returns text language sql stable as $f$
  select format('select erp.set_bank_rule(pg_temp.u(%L), pg_temp.u(%L), %L, %L, erp.gl_account_for(%L), %L, pg_temp.u(%L),'
                ' pg_temp.u(%L), now())', p_id, p_rule, p_contains, p_direction, p_key, p_active, p_expected, p_actor)
$f$;

create function pg_temp.booked_entry(p_row integer) returns text language sql volatile as $f$
  select coalesce((select pg_temp.entry('bank_booking', b.decision_id) from erp.bank_booking_decision b
                    where b.line_id = pg_temp.line(p_row) and b.kind = 'booked' order by b.seq desc limit 1), 'none')
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.apply_bank_rules()', 'execute')
          and not has_function_privilege('erp_app', 'erp.book_bank_bookings()', 'execute')
          and has_function_privilege('erp_app', 'erp.book_bank_line(uuid, uuid, uuid, text, uuid, timestamptz)', 'execute'),
  'the rules and the booking sweep are granted to nobody; booking a line is a route');

-- ---------------------------------------------------------------------------
-- A person books a line
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.booked_entry(2) || ' | ' || pg_temp.status_of(2)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'), 'select erp.book_books()'),
  'BANK_CHARGES:1500 1120:-1500 | booked', 'a bank fee booked: the charge is a debit, the bank a credit, and the line reads booked');
select is(pg_temp.after($$select pg_temp.booked_entry(3)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 3, 'OTHER_INCOME'), 'select erp.book_books()'),
  'OTHER_INCOME:-1000000 1120:1000000', 'money in booked: the bank a debit, the account a credit');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES', '901')),
  'refused 23001 -', 'a cashier books nothing');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.import(),
  $$select erp.book_bank_line(pg_temp.u('f3280'), pg_temp.line(2), pg_temp.u('b31902'), null, pg_temp.u('907'), now())$$),
  'refused 23001 bank_booking_account_is_the_bank', 'CONTROL: a line is never booked to its own bank account');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.match(),
  pg_temp.book('f3280', 1, 'BANK_CHARGES')),
  'refused 23001 bank_line_has_matches', 'CONTROL: a line matched to a payment is already in the books and is not booked again');
select is(pg_temp.after($$select 'matched'$$, pg_temp.bank(), pg_temp.paid(), pg_temp.import(), pg_temp.book('f3280', 1, 'BANK_CHARGES'),
  pg_temp.match()),
  'refused 23001 bank_line_is_booked', 'CONTROL: a booked line is not matched to a payment');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'),
  pg_temp.book('f3281', 2, 'BANK_CHARGES')),
  'refused 23001 bank_line_is_booked', 'a line is booked once');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'),
  pg_temp.book('f3280', 2, 'BANK_CHARGES')),
  'refused 23505 bank_booking_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.after(pg_temp.status(2), pg_temp.bank(), pg_temp.import(),
  $$select erp.set_bank_line_aside(pg_temp.u('b31930'), pg_temp.line(2), true, 'bank fee', pg_temp.u('907'), now())$$,
  pg_temp.book('f3280', 2, 'BANK_CHARGES')),
  'booked', 'a line set aside is booked: that is what it waited for');
select is(pg_temp.after($$select 'voided'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'),
  $$select erp.void_bank_line(pg_temp.u('b31931'), pg_temp.line(2), 'wrong account', pg_temp.u('950'), now())$$),
  'refused 23001 bank_line_is_booked', 'CONTROL: a booked line is not voided under its entry');
select is(pg_temp.after($$select 'booked'$$, pg_temp.bank(), pg_temp.import(),
  $$select erp.close_gl_month(pg_temp.u('f3282'), date_trunc('month', pg_temp.today())::date, true, null, pg_temp.u('950'), now())$$,
  pg_temp.book('f3280', 2, 'BANK_CHARGES')),
  'refused 23001 gl_month_closed', 'a line in a closed month is not booked');

-- ---------------------------------------------------------------------------
-- Taken back out of the books
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('bank_booking_undone', pg_temp.u('f3283')) || ' | ' || pg_temp.status_of(2)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'), 'select erp.book_books()',
  $$select erp.unbook_bank_line(pg_temp.u('f3283'), pg_temp.u('f3280'), 'it was a card fee', pg_temp.u('907'), now())$$,
  'select erp.book_books()'),
  'BANK_CHARGES:-1500 1120:1500 | to_match', 'CONTROL: a booking taken back is mirrored in the books, and the line waits again');
select is(pg_temp.after($$select 'unbooked'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'),
  $$select erp.unbook_bank_line(pg_temp.u('f3283'), pg_temp.u('f3280'), ' ', pg_temp.u('907'), now())$$),
  'refused 23514 bank_booking_note_is_canonical', 'taking a booking back says why');
select is(pg_temp.after($$select 'unbooked'$$, pg_temp.bank(), pg_temp.import(), pg_temp.book('f3280', 2, 'BANK_CHARGES'),
  $$select erp.unbook_bank_line(pg_temp.u('f3283'), pg_temp.u('f3280'), 'wrong', pg_temp.u('907'), now())$$,
  $$select erp.unbook_bank_line(pg_temp.u('f3284'), pg_temp.u('f3280'), 'wrong', pg_temp.u('907'), now())$$),
  'refused 23001 bank_booking_is_standing', 'a booking is taken back once');

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.booked_entry(2) || ' | ' || pg_temp.status_of(4) || ' | '
      || (select lines_booked from erp.bank_rules(pg_temp.u('907')) where rule_id = pg_temp.u('f3290'))$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.rule('f3291', 'f3290', 'FEE', 'out', 'BANK_CHARGES'), 'select erp.book_books()'),
  'BANK_CHARGES:1500 1120:-1500 | to_match | 1', 'a rule books the line whose description it fits, in any case, and no other');
select is(pg_temp.after($$select pg_temp.booked_entry(3)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.rule('f3291', 'f3290', 'takings', 'out', 'OTHER_INCOME'), 'select erp.book_books()'),
  'none', 'CONTROL: a rule for money out does not book money in');
select is(pg_temp.after($$select pg_temp.booked_entry(2)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.rule('f3291', 'f3290', 'fee', 'any', 'BANK_CHARGES', false), 'select erp.book_books()'),
  'none', 'a rule switched off books nothing');
select is(pg_temp.after($$select pg_temp.booked_entry(2)$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.rule('f3291', 'f3290', 'fee', 'any', 'BANK_CHARGES'), 'select erp.book_books()',
  $$select erp.unbook_bank_line(pg_temp.u('f3283'), (select decision_id from erp.bank_booking_decision where line_id = pg_temp.line(2)),
                                'not a fee', pg_temp.u('907'), now())$$,
  'select erp.book_books()'),
  'BANK_CHARGES:1500 1120:-1500', 'CONTROL: a line a person took back out is left for a person, never booked by the rule again');
select is(pg_temp.after($$select (select count(*) from erp.bank_booking_decision where kind = 'booked')::text || ' '
      || ((select gl_account_id from erp.bank_booking_decision where line_id = pg_temp.line(2)) = erp.gl_account_for('BANK_CHARGES'))$$,
  pg_temp.bank(), pg_temp.import(), pg_temp.rule('f3291', 'f3290', 'transfer', 'any', 'BANK_CHARGES'),
  pg_temp.rule('f3293', 'f3292', 'fee', 'any', 'OTHER_INCOME'), 'select erp.book_books()'),
  '3 true', 'the first rule set wins where two fit, and every line it fits is booked');
select is(pg_temp.after($$select 'set'$$, pg_temp.bank(), pg_temp.rule('f3291', 'f3290', 'fee', 'out', 'BANK_CHARGES'),
  pg_temp.rule('f3292', 'f3290', 'fees', 'out', 'BANK_CHARGES')),
  'refused 23001 bank_rule_stale', 'CONTROL: a rule changed against a decision it was not read at is stale');
select is(pg_temp.after($$select contains || ' ' || active from erp.bank_rules(pg_temp.u('907'))$$,
  pg_temp.rule('f3291', 'f3290', 'fee', 'out', 'BANK_CHARGES'),
  pg_temp.rule('f3292', 'f3290', '  card   fee ', 'out', 'BANK_CHARGES', false, 'f3291')),
  'card fee false', 'a rule is changed against the decision read, its letters trimmed');
select is(pg_temp.after($$select 'set'$$, pg_temp.rule('f3291', 'f3290', 'fe', 'out', 'BANK_CHARGES')),
  'refused 23514 bank_rule_contains_is_canonical', 'a rule names at least 3 letters');
select is(pg_temp.after($$select 'set'$$, pg_temp.rule('f3291', 'f3290', 'fee', 'out', 'BANK_CHARGES', true, null, '901')),
  'refused 23001 -', 'a cashier sets no rule');

select * from finish();
rollback;

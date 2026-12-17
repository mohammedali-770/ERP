-- pgTAP · customers who buy on credit: invoices, credit notes, money received (0326, ADR-0327)
--
-- The Spicy Meal ERP's customers. Cases marked CONTROL are why the suite exists. Every stateful
-- case runs inside pg_temp.after(), which rolls back.
--
-- The accountant (…0907) adds customer …f3251 (30 credit days) and records invoice …f3260 for
-- it at branch one (…0401): 2 × 100.00 at 15% and 1 × 50.00 at 0%, so 250.00 + 30.00 VAT. The
-- CFO (…0950) cancels. A cashier (…0901) holds nothing. Fixture ids are …f325NN and …f326NN.

begin;
select plan(26);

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
    select string_agg(split_part(coalesce(a.sys_key, a.code), ':', 1) || ':' || l.amount_minor, ' ' order by e.seq, l.line_no)
      from erp.gl_entry_ledger e
      join erp.gl_line_ledger l on l.entry_id = e.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.source_kind = p_kind and e.source_id = p_id), 'none')
$f$;

create function pg_temp.customer(p_name text default 'Gulf Catering Co', p_id text default 'f3251', p_decision text default 'f3250',
                                 p_vat text default '300000000000003', p_actor text default '907', p_expected text default null)
  returns text language sql immutable as $f$
  select format('select erp.set_customer(pg_temp.u(%L), pg_temp.u(%L), %L, %L, ''1010101010'', ''Riyadh'', 30, 5000000, true,'
                ' pg_temp.u(%L), pg_temp.u(%L), now())', p_decision, p_id, p_name, p_vat, p_expected, p_actor)
$f$;

create function pg_temp.lines() returns text language sql immutable as $f$
  select $j$[{"description": "Lunch boxes", "quantity": "2", "unit_price_minor": 10000, "vat_rate_bp": 1500},
             {"description": "Water", "quantity": "1", "unit_price_minor": 5000, "vat_rate_bp": 0}]$j$
$f$;

create function pg_temp.invoice(p_id text default 'f3260', p_day integer default -40, p_ein text default 'EI-1',
                                p_actor text default '907') returns text language sql stable as $f$
  select format('select erp.record_customer_invoice(pg_temp.u(%L), pg_temp.u(''f3251''), %L::date, null, pg_temp.u(''401''), null,'
                ' %L, null, %L::jsonb, pg_temp.u(%L), now())', p_id, pg_temp.today(p_day), p_ein, pg_temp.lines(), p_actor)
$f$;

create function pg_temp.receipt(p_id text default 'f3270', p_amount bigint default 20000, p_alloc text default '[]',
                                p_day integer default 0) returns text language sql stable as $f$
  select format('select erp.record_customer_receipt(pg_temp.u(%L), pg_temp.u(''f3251''), %L::date, %s,'
                ' (select gl_account_id from erp.gl_account where sys_key = ''CASH_HQ''), ''TRF-1'', null, %L::jsonb,'
                ' pg_temp.u(''907''), now())', p_id, pg_temp.today(p_day), p_amount, p_alloc)
$f$;

create function pg_temp.credit(p_amount bigint default 8000, p_id text default 'f3280') returns text language sql stable as $f$
  select format('select erp.record_customer_credit(pg_temp.u(%L), pg_temp.u(''f3260''), %L::date, null, ''short delivered'','
                ' %L::jsonb, pg_temp.u(''907''), now())', p_id, pg_temp.today(),
                jsonb_build_array(jsonb_build_object('description', 'Short', 'quantity', '1', 'unit_price_minor', p_amount,
                                                     'vat_rate_bp', 0))::text)
$f$;

create function pg_temp.cancel(p_invoice text, p_receipt text, p_actor text default '950', p_id text default 'f3290')
  returns text language sql immutable as $f$
  select format('select erp.cancel_customer_record(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(%L), ''entered twice'','
                ' pg_temp.u(%L), now())', p_id, p_invoice, p_receipt, p_actor)
$f$;

create function pg_temp.open(p text default 'f3260') returns text language sql immutable as $f$
  select format('select open_minor::text from erp.customer_invoice_open(pg_temp.u(%L))', p)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.book_customers()', 'execute')
          and has_function_privilege('erp_app', 'erp.record_customer_invoice(uuid, uuid, date, date, uuid, uuid, text, text, jsonb, uuid, timestamptz)', 'execute'),
  'the customers sweep is granted to nobody; recording an invoice is a route');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'erp' and table_name in ('customer', 'customer_decision')
                        and column_name ~ '(phone|email|contact)'),
  'a customer keeps no contact person, phone or email');

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select name || ' ' || credit_days || ' ' || owed_minor from erp.customers(pg_temp.u('907'), pg_temp.today())$$,
  pg_temp.customer()), 'Gulf Catering Co 30 0', 'accounts add a customer');
select is(pg_temp.after($$select 'added'$$, pg_temp.customer(p_actor => '901')), 'refused 23001 -', 'CONTROL: a cashier adds none');
select is(pg_temp.after($$select 'added'$$, pg_temp.customer(p_vat => '30000000000000')),
  'refused 23514 customer_vat_number_is_saudi', 'a Saudi VAT number has 15 digits');
select is(pg_temp.after($$select 'twice'$$, pg_temp.customer(), pg_temp.customer()),
  'refused 23505 customer_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.after($$select 'changed'$$, pg_temp.customer(), pg_temp.customer(p_decision => 'f3252')),
  'refused 23001 customer_stale', 'CONTROL: a change states the decision it read');
select is(pg_temp.after($$select 'added'$$, pg_temp.customer(), pg_temp.customer('GULF CATERING CO', 'f3253', 'f3254')),
  'refused 23505 customer_name_is_unique', 'no two customers share a name, in any case');
select is(pg_temp.after($$select 'deleted'$$, pg_temp.customer(), $s$delete from erp.customer$s$),
  'refused 23001 customer_is_kept', 'a customer is never deleted');

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select number ~ '^CI-[0-9]{4}-0001$' and due_date = invoice_date + 30 and subtotal_minor = 25000
                              and vat_minor = 3000 and total_minor = 28000 and open_minor = 28000
                         from erp.customer_invoices(pg_temp.u('907'), null)$$, pg_temp.customer(), pg_temp.invoice())::boolean,
  true, 'an invoice is numbered, due its credit days later, and totals its lines with their VAT');
select is(pg_temp.after($$select pg_temp.entry('customer_invoice', pg_temp.u('f3260')) from erp.book_books()$$,
  pg_temp.customer(), pg_temp.invoice()),
  'AR:28000 SALES_CATERING:-25000 VAT_OUTPUT:-3000', 'the books book an invoice: customers owe it, catering sales and VAT out');
select is(pg_temp.after($$select 'twice'$$, pg_temp.customer(), pg_temp.invoice(), pg_temp.invoice('f3261')),
  'refused 23505 customer_einvoice_no_is_unique', 'an official e-invoice is recorded once');
select is(pg_temp.after($$select 'changed'$$, pg_temp.customer(), pg_temp.invoice(),
  $s$update erp.customer_invoice_line set quantity = 3$s$),
  'refused 23001 customer_record_is_fixed', 'CONTROL: an invoice''s lines are written once, binding the owner too');
select is(pg_temp.after($$select 'recorded'$$, pg_temp.customer(),
  replace(pg_temp.invoice(), '"quantity": "2"', '"quantity": 2')),
  'refused 23514 customer_invoice_line_shape', 'a quantity crosses as text');

-- ---------------------------------------------------------------------------
-- Money received
-- ---------------------------------------------------------------------------

select is(pg_temp.after(pg_temp.open(), pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt()),
  '8000', 'money received goes against the oldest open invoice');
select is(pg_temp.after($$select pg_temp.entry('customer_receipt', pg_temp.u('f3270')) from erp.book_books()$$,
  pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt()),
  'CASH_HQ:20000 AR:-20000', 'the books book money received into the account it went into');
select is(pg_temp.after(pg_temp.open(), pg_temp.customer(), pg_temp.receipt(), pg_temp.invoice()),
  '8000', 'money received before an invoice goes against it when it is recorded');
select is(pg_temp.after($$select 'received'$$, pg_temp.customer(), pg_temp.invoice(),
  pg_temp.receipt(p_alloc => '[{"invoice_id": "01936f00-0000-7000-8000-0000000f3260", "amount_minor": 30000}]', p_amount => 40000)),
  'refused 23001 customer_allocation_within_open', 'no more is set against an invoice than is owed on it');
select is(pg_temp.after($$select 'received'$$, pg_temp.customer(), pg_temp.invoice(),
  pg_temp.receipt(p_alloc => '[{"invoice_id": "01936f00-0000-7000-8000-0000000f3260", "amount_minor": 25000}]')),
  'refused 23001 customer_allocation_within_receipt', 'nor more than the money received');
select is(pg_temp.after($$select 'received'$$, pg_temp.customer(), pg_temp.receipt(p_day => 1)),
  'refused 23514 customer_receipt_day_is_stated', 'money is not received ahead of today');

-- ---------------------------------------------------------------------------
-- Credit notes and cancelling
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select 'credited'$$, pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt(), pg_temp.credit(8001)),
  'refused 23001 customer_credit_within_open', 'CONTROL: a credit note is no more than is still owed');
select is(pg_temp.after($$select o.open_minor || ' ' || pg_temp.entry('customer_invoice', pg_temp.u('f3280'))
                         from erp.book_books(), erp.customer_invoice_open(pg_temp.u('f3260')) o$$,
  pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt(), pg_temp.credit()),
  '0 AR:-8000 SALES_CATERING:8000', 'a credit note lowers what is owed, and the books mirror it');
select is(pg_temp.after($$select 'cancelled'$$, pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt(),
  pg_temp.cancel('f3260', null)),
  'refused 23001 customer_invoice_cannot_cancel', 'an invoice money was set against is corrected by a credit note, not cancelled');
select is(pg_temp.after($$select 'cancelled'$$, pg_temp.customer(), pg_temp.invoice(), pg_temp.cancel('f3260', null, '907')),
  'refused 23001 -', 'CONTROL: accounts cancel nothing; the CFO does');
select is(pg_temp.after($$select o.open_minor || ' ' || pg_temp.entry('customer_receipt_cancelled', pg_temp.u('f3270'))
                         from erp.book_books(), erp.customer_invoice_open(pg_temp.u('f3260')) o$$,
  pg_temp.customer(), pg_temp.invoice(), pg_temp.receipt(), $s$select erp.book_books()$s$, pg_temp.cancel(null, 'f3270')),
  '28000 CASH_HQ:-20000 AR:20000', 'money received cancelled is owed again, and the books mirror it');
select is(pg_temp.after($$select status || ' ' || (select count(*) from erp.customer_invoices(pg_temp.u('950'), pg_temp.u('f3251'))
                                                     where open_minor > 0) || ' '
                              || pg_temp.entry('customer_invoice_cancelled', pg_temp.u('f3260'))
                         from erp.customer_invoices(pg_temp.u('950'), null), erp.book_books()$$,
  pg_temp.customer(), pg_temp.invoice(), $s$select erp.book_books()$s$, pg_temp.cancel('f3260', null)),
  'cancelled 0 AR:-28000 SALES_CATERING:25000 VAT_OUTPUT:3000', 'the CFO cancels an invoice nothing was set against, and the books mirror it');

select * from finish();
rollback;

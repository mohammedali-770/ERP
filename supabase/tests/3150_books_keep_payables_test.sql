-- pgTAP · payables, payments and petty cash booked into the books (0315, ADR-0315)
--
-- The Spicy Meal ERP books what is owed and paid by his rules. Cases marked CONTROL are why the
-- suite exists. Every stateful case runs inside pg_temp.after(), which rolls back.
--
-- INV-001 (…f3091) bills purchase order 5903 for 400000 + 60000 VAT; requests are approved by
-- the CFO (…0950) and paid by the accountant (…0907). Rent (…f3191) is 500000 monthly. Petty
-- cash box PC-BR1 (…f3151) is kept at BR-001 by …0901. Fixture ids are …0f315N to …0f319N.

begin;
select plan(13);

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

-- An entry's lines as KEY:amount, a made account named by its kind alone; 'none' if not booked.
create function pg_temp.entry(p_kind text, p_id uuid) returns text language sql volatile as $f$
  select coalesce((
    select string_agg(split_part(coalesce(a.sys_key, a.code), ':', 1) || ':' || l.amount_minor, ' ' order by l.line_no)
      from erp.gl_entry_ledger e
      join erp.gl_line_ledger l on l.entry_id = e.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.source_kind = p_kind and e.source_id = p_id),
    case when exists (select 1 from erp.gl_entry_ledger e where e.source_kind = p_kind and e.source_id = p_id) then 'empty' else 'none' end)
$f$;

create function pg_temp.book() returns text language sql immutable as $f$
  select 'select erp.book_stock(), erp.book_payables()'
$f$;

create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('f3151'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('f3152'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(-5), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.request(p_amount bigint) returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(''f3153''), pg_temp.u(''f3161''), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now());'
                ' select erp.decide_payment_request(pg_temp.u(''f3154''), pg_temp.u(''f3161''), ''request_approved'','
                ' true, ''testing'', pg_temp.u(''950''), now())', p_amount, pg_temp.today())
$f$;

create function pg_temp.part(p_part text, p_amount bigint, p_method text default 'bank_transfer') returns text language sql stable as $f$
  select format('select erp.record_payment_part(pg_temp.u(%L), pg_temp.u(''f3161''), %s, pg_temp.today(), %L, null,'
                ' null, pg_temp.u(''907''), now())', p_part, p_amount, p_method)
$f$;

create function pg_temp.paid(p_decision text default 'f3156', p_method text default 'cheque') returns text language sql stable as $f$
  select format('select erp.mark_payment_request_paid(pg_temp.u(%L), pg_temp.u(''f3161''), pg_temp.today(), %L, null, ''paid'','
                ' pg_temp.u(''907''), now())', p_decision, p_method)
$f$;

create function pg_temp.rent() returns text language sql stable as $f$
  select format('select erp.set_recurring_payment(pg_temp.u(''f3171''), pg_temp.u(''f3191''), pg_temp.u(''5102''), ''Shop rent'','
                ' 500000, 12, %L::date, null, null, null, pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now());'
                ' select count(*) from erp.payment_requests(pg_temp.u(''950''), null, null, 500);'
                ' select erp.decide_payment_request(pg_temp.u(''f3172''), (select payment_request_id from erp.payment_request'
                ' where recurring_payment_id = pg_temp.u(''f3191'')), ''request_approved'', false, ''rent due'','
                ' pg_temp.u(''950''), now())', pg_temp.today())
$f$;

create function pg_temp.box() returns text[] language sql stable as $f$
  select array[
    $s$select erp.propose_petty_cash_box(pg_temp.u('f3181'), pg_temp.u('f3151'), pg_temp.u('401'), 'PC-BR1',
         'Branch one till drawer', pg_temp.u('901'), 100000, 20000, null, null, pg_temp.u('907'), now())$s$,
    $s$select erp.decide_petty_cash_box(pg_temp.u('f3182'), pg_temp.u('f3151'), 'box_approved', pg_temp.u('f3181'), null,
         pg_temp.u('950'), now())$s$,
    $s$select erp.raise_petty_cash_top_up(pg_temp.u('f3183'), pg_temp.u('f3162'), pg_temp.u('f3151'), pg_temp.u('907'), now())$s$,
    $s$select erp.decide_petty_cash_top_up(pg_temp.u('f3184'), pg_temp.u('f3162'), 'top_up_approved', null, null, null, null,
         pg_temp.u('950'), now())$s$,
    format($s$select erp.decide_petty_cash_top_up(pg_temp.u('f3185'), pg_temp.u('f3162'), 'top_up_handed_over', %L::date, 'cash',
         null, null, pg_temp.u('907'), now())$s$, pg_temp.today())]
$f$;

create function pg_temp.spend() returns text language sql stable as $f$
  select format('select erp.record_petty_cash_spend(pg_temp.u(''f3163''), pg_temp.u(''f3151''), 15000, %L::date, pg_temp.u(''c5621''),'
                ' pg_temp.u(''c5641''), ''Cleaning supplies'', array[''image/jpeg''], array[''\xffd8ffe000104a464946''::bytea],'
                ' pg_temp.u(''901''), now())', pg_temp.today())
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.book_payables()', 'execute')
          and not has_function_privilege('erp_app', 'erp.gl_book(text, uuid, text, text, uuid, date, jsonb)', 'execute'),
  'the payables sweep is granted to nobody: the books'' reads call it');

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('invoice', pg_temp.u('f3152'))$$, pg_temp.invoice(), pg_temp.book()),
  'VAT_INPUT:60000 AP:-60000', 'an invoice on an order adds its VAT to what the supplier is owed');
select is(pg_temp.after($$select (select about from erp.gl_entry_ledger where source_kind = 'invoice' and source_id = pg_temp.u('f3152'))
                         || ' ' || (select l.supplier_id = pg_temp.u('5102') from erp.gl_line_ledger l join erp.gl_entry_ledger e
                         on e.entry_id = l.entry_id join erp.gl_account a on a.gl_account_id = l.gl_account_id
                         where e.source_id = pg_temp.u('f3152') and a.sys_key = 'AP')$$,
  pg_temp.invoice(), pg_temp.book()),
  'invoice ' || (select (supplier_id = pg_temp.u('5102'))::text from erp.purchase_order where purchase_order_id = pg_temp.u('5903')),
  'the AP line names the invoice''s supplier');
select is(pg_temp.after($$select pg_temp.entry('invoice_undone', pg_temp.u('f3155'))$$, pg_temp.invoice(), pg_temp.book(),
  $$select erp.decide_supplier_invoice(pg_temp.u('f3155'), pg_temp.u('f3091'), 'invoice_voided', 'typed twice', pg_temp.u('907'), now())$$,
  pg_temp.book()),
  'VAT_INPUT:-60000 AP:60000', 'CONTROL: an invoice voided once booked is booked again, mirrored, never changed');

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('request_paid', pg_temp.u('f3156'))$$,
  pg_temp.invoice(), pg_temp.request(460000), pg_temp.paid(), pg_temp.book()),
  'AP:460000 CLEARING:-460000', 'a payment marked paid clears what the supplier is owed, against payments not yet tied to a bank');
select is(pg_temp.after($$select pg_temp.entry('payment_part', pg_temp.u('f3157')) || ' | ' || pg_temp.entry('request_paid',
      md5('payment_part_paid:' || pg_temp.u('f3158')::text)::uuid)$$,
  pg_temp.invoice(), pg_temp.request(460000), pg_temp.part('f3157', 100000, 'cash'), pg_temp.part('f3158', 360000), pg_temp.book()),
  'AP:100000 CASH_HQ:-100000 | empty', 'a part in cash is booked from head office''s cash; the part that pays the rest marks it paid');
select is(pg_temp.after($$select pg_temp.entry('request_paid', pg_temp.u('f3156'))$$,
  pg_temp.invoice(), pg_temp.request(460000), pg_temp.part('f3157', 100000), pg_temp.book(), pg_temp.paid(), pg_temp.book()),
  'AP:360000 CLEARING:-360000', 'CONTROL: marked paid after a part, only what the part left is booked');
select is(pg_temp.after($$select pg_temp.entry('payment_part_void', pg_temp.u('f3157'))$$,
  pg_temp.invoice(), pg_temp.request(460000), pg_temp.part('f3157', 100000), pg_temp.book(),
  $$select erp.void_payment_part(pg_temp.u('f3157'), 'typed twice', pg_temp.u('907'), now())$$, pg_temp.book()),
  'AP:-100000 CLEARING:100000', 'a part voided is mirrored');
select is(pg_temp.after($$select pg_temp.entry('request_unpaid', (select decision_id from erp.payment_request_decision
      where payment_request_id = pg_temp.u('f3161') and kind = 'request_unpaid'))$$,
  pg_temp.invoice(), pg_temp.request(460000), pg_temp.part('f3157', 100000), pg_temp.paid(), pg_temp.book(),
  $$select erp.request_payment_change(pg_temp.u('f3164'), pg_temp.u('f3165'), 'payment_reversal', null, null, null,
      pg_temp.u('f3161'), 'paid twice', pg_temp.u('907'), now())$$,
  $$select erp.decide_payment_change(pg_temp.u('f3166'), pg_temp.u('f3165'), 'change_approved', 'agreed', pg_temp.u('950'), now())$$,
  pg_temp.book()),
  'AP:-460000 CLEARING:460000', 'CONTROL: a payment taken back mirrors the payment and the parts it ended, together');

-- ---------------------------------------------------------------------------
-- Recurring bills
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('request_approved', pg_temp.u('f3172'))
      || ' ' || (select a.code between '6110' and '6799' and a.account_type = 'expense' from erp.gl_account a
                 where a.sys_key = 'EXPCAT:' || pg_temp.u('c5621'))$$,
  pg_temp.rent(), pg_temp.book()),
  'EXPCAT:500000 AP_BILLS:-500000 true', 'a rent approved is its category''s expense, owed as a recurring bill, in a made account');

-- ---------------------------------------------------------------------------
-- Petty cash
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('petty_top_up', pg_temp.u('f3185')) || ' | ' || pg_temp.entry('petty_spend', pg_temp.u('f3163'))$$,
  variadic pg_temp.box() || array[pg_temp.spend(), pg_temp.book()]),
  'PETTY:100000 CASH_HQ:-100000 | EXPCAT:15000 PETTY:-15000', 'a top-up fills the box''s cash; a spend is its category''s expense from it');
select is(pg_temp.after($$select pg_temp.entry('petty_spend_void', pg_temp.u('f3163'))$$,
  variadic pg_temp.box() || array[pg_temp.spend(), pg_temp.book(),
    $$select erp.void_petty_cash_spend(pg_temp.u('f3163'), 'Typed twice.', pg_temp.u('907'), now())$$, pg_temp.book()]),
  'EXPCAT:-15000 PETTY:15000', 'a spend voided is mirrored');

-- ---------------------------------------------------------------------------
-- The whole stays balanced, and is booked once
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select (select coalesce(sum(amount_minor), 0) from erp.gl_line_ledger)::text || ' ' || erp.book_payables()$$,
  variadic array[pg_temp.invoice(), pg_temp.request(460000), pg_temp.paid(), pg_temp.rent()] || pg_temp.box()
    || array[pg_temp.spend(), pg_temp.book()]),
  '0 0', 'every entry balances, and a second sweep books nothing twice');

select * from finish();
rollback;

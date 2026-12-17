-- pgTAP · the books keep themselves, step 2a: every costed stock movement booked once (0314)
--
-- The Spicy Meal ERP books its own entries from its stock records. Ours books each costed stock
-- decision at a warehouse or factory once, as one balanced entry, from 0033's cost ledger, and a
-- cost a person set as a revaluation (ADR-0314). Cases marked CONTROL are why the suite exists.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back what
-- they did, and the suite rolls back at the end.
--
-- The seed: purchase order …5902 is approved at WH-001 (…0403) for 20 bags of rice (bag …4226)
-- at 45.00 a bag; WH-001 holds 100 kg of rice with no price. The accountant (…0907) reads the
-- books, the CFO (…0950) too; the warehouse manager (…0904) moves stock and reads no books.
--
-- Fixture ids are …0f314N, a range no seed row and no other suite uses.

begin;
select plan(16);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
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

create function pg_temp.receive(p_id text, p_bags text) returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('5902'), null,
                                    jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', p_bags)), null,
                                    pg_temp.u('904'), now())
$f$;

create function pg_temp.waste(p_id text, p_bags text) returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u('403'), 'waste', null,
                                     jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4226'), 'quantity', p_bags)),
                                     'testing', null, pg_temp.u('904'), now())
$f$;

-- One stock decision's entry, as "account:amount" lines in order.
create function pg_temp.entry(p_decision text) returns text language sql as $f$
  select coalesce(string_agg(coalesce(a.sys_key, a.code) || ':' || l.amount_minor, ' ' order by l.line_no), 'none')
    from erp.gl_entry_ledger e
    join erp.gl_line_ledger l on l.entry_id = e.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
   where e.source_kind = 'stock' and e.source_id = pg_temp.u(p_decision)
$f$;

-- What the trial balance says of the whole chart: whether debits equal credits.
create function pg_temp.balanced() returns text language sql as $f$
  select (sum(debit_minor) = sum(credit_minor) and sum(opening_minor) = 0)::text
    from erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp' and table_name in ('gl_entry_ledger', 'gl_line_ledger')),
  0::bigint, 'the runtime holds no privilege on the ledger: the reads only');
select ok(not has_function_privilege('erp_app', 'erp.book_stock()', 'execute'),
  'the sweep is granted to nobody: the books'' reads call it');
select ok(has_function_privilege('erp_app', 'erp.gl_trial_balance(uuid, date, date)', 'execute'), 'the trial balance is a route');

-- ---------------------------------------------------------------------------
-- Booking
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('f31401')
                         || ' / ' || (select (a.code::int between 1311 and 1349)::text from erp.gl_account a where a.sys_key = 'INV:' || pg_temp.u('403')::text)
                         || ' / ' || ((select l.supplier_id from erp.gl_line_ledger l join erp.gl_entry_ledger e using (entry_id)
                                         where e.source_id = pg_temp.u('f31401') and l.supplier_id is not null)
                                      = (select o.supplier_id from erp.purchase_order o where o.purchase_order_id = pg_temp.u('5902')))::text$$,
                       $$select pg_temp.receive('f31401', '2')$$,
                       $$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  'INV:' || pg_temp.u('403')::text || ':99000 AP:-9000 REVAL:-90000 / true / true',
  'a receipt on an order puts its price into the warehouse''s stock, made the first time, and owes the order''s supplier; the first price it gives the 100 kg held with none is a revaluation');

select is(pg_temp.after($$select pg_temp.entry('f31402')$$,
                        $$select pg_temp.receive('f31401', '2')$$,
                        $$select pg_temp.waste('f31402', '1')$$,
                        $$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  'INV:' || pg_temp.u('403')::text || ':-4500 WASTE:4500',
  'a waste takes its value out of stock into waste');

select is(pg_temp.after($$select (select count(*) from erp.gl_entry_ledger e where e.source_id = pg_temp.u('f31401'))::text$$,
                        $$select pg_temp.receive('f31401', '2')$$,
                        $$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)$$,
                        $$select erp.gl_account_lines(pg_temp.u('907'), (select a.gl_account_id from erp.gl_account a where a.sys_key = 'AP'),
                                                      (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  '1', 'CONTROL: a decision is booked once, however often the books are read');

select is(pg_temp.after($$select pg_temp.balanced()$$,
                        $$select pg_temp.receive('f31401', '2')$$,
                        $$select pg_temp.waste('f31402', '1')$$),
  'true', 'the trial balance balances: debits equal credits');

select is(pg_temp.after($$select (select debit_minor || ' ' || credit_minor || ' ' || closing_minor
                                    from erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 1) where code = '2110')$$,
                        $$select pg_temp.receive('f31401', '2')$$),
  '0 9000 -9000', 'suppliers are credited in the period of the receipt''s day');

-- ---------------------------------------------------------------------------
-- The ledger is kept
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.receive('f31401', '2')$$,
                          $$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date - 300, (now() at time zone 'Asia/Riyadh')::date + 1)$$,
                          $$update erp.gl_line_ledger set amount_minor = 1$$),
  '23001 -', 'CONTROL: a line is never changed, even by the owner');
select is(pg_temp.refusal($$delete from erp.gl_entry_ledger$$), '23001 -', 'CONTROL: an entry is never deleted');
select is(pg_temp.refusal(
  $$insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, facility_id, entry_date)
    values (pg_temp.u('f31409'), 'stock', pg_temp.u('f31409'), 'count', pg_temp.u('403'), (now() at time zone 'Asia/Riyadh')::date)$$,
  $$set constraints erp.gl_entry_balances immediate$$,
  $$insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor)
    values (pg_temp.u('f31409'), 1, (select gl_account_id from erp.gl_account where sys_key = 'WASTE'), 100)$$),
  '23514 gl_entry_balances', 'CONTROL: an entry that does not balance is refused');

-- ---------------------------------------------------------------------------
-- Who reads
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.gl_trial_balance(pg_temp.u('904'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  '23001 -', 'the warehouse manager reads no books');
select is(pg_temp.refusal($$select erp.gl_trial_balance(pg_temp.u('950'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  'none', 'the CFO reads the trial balance');
select is(pg_temp.refusal($$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 400)$$),
  '23514 gl_period_is_bounded', 'a period is 1 to 366 days');
select is(pg_temp.refusal($$select erp.gl_trial_balance(pg_temp.u('907'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date)$$),
  '23514 gl_period_is_bounded', 'a period of no days is refused');
select is(pg_temp.refusal($$select erp.gl_account_lines(pg_temp.u('907'), pg_temp.u('f31408'), (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 1)$$),
  'P0002 gl_account_missing', 'an account that is not there is missing');

select * from finish();
rollback;

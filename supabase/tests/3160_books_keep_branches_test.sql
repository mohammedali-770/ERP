-- pgTAP · branch waste, branch shelves at month end and till sales booked (0316, ADR-0316)
--
-- Cases marked CONTROL are why the suite exists. Every stateful case runs inside pg_temp.after(),
-- which rolls back. RM-RICE (…4225) is priced 400 halalas a kg at WH-001 (…0403); BR-001 (…0401)
-- takes it in by an adjustment. BR-002 (…0402) sells SW-01, COLA and FRIES at 15% VAT included.
-- Fixture ids are …0f316N and …0f317N.

begin;
select plan(8);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.ago(n integer) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date - n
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

-- An entry's lines as KEY:amount; 'empty' if booked with none, 'none' if not booked.
create function pg_temp.entry(p_kind text, p_id uuid) returns text language sql volatile as $f$
  select coalesce((
    select string_agg(coalesce(a.sys_key, a.code) || ':' || l.amount_minor, ' ' order by l.line_no)
      from erp.gl_entry_ledger e
      join erp.gl_line_ledger l on l.entry_id = e.entry_id
      join erp.gl_account a on a.gl_account_id = l.gl_account_id
     where e.source_kind = p_kind and e.source_id = p_id),
    case when exists (select 1 from erp.gl_entry_ledger e where e.source_kind = p_kind and e.source_id = p_id) then 'empty' else 'none' end)
$f$;

create function pg_temp.book() returns text language sql immutable as $f$
  select 'select erp.book_books()'
$f$;

create function pg_temp.priced() returns text language sql immutable as $f$
  select $s$select erp.set_stock_cost(pg_temp.u('f3161'), pg_temp.u('403'), pg_temp.u('4225'), 400, null, 'Testing.',
                                     pg_temp.u('900'), now())$s$
$f$;

create function pg_temp.stock_in() returns text language sql immutable as $f$
  select $s$select erp.record_stock_adjustment(pg_temp.u('f3162'), pg_temp.u('401'), 'adjustment', null,
             jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '5', 'direction', 'in')),
             'testing', null, pg_temp.u('901'), now())$s$
$f$;

-- The 11th of p_months months ago, at noon in Riyadh.
create function pg_temp.mid(p_months integer) returns timestamptz language sql stable as $f$
  select ((date_trunc('month', pg_temp.ago(0)) - make_interval(months => p_months))::date + 10 + time '12:00') at time zone 'Asia/Riyadh'
$f$;

-- BR-001 takes 5 kg in an hour before, and counts them at, the 11th of p_months months ago; the
-- count is then recorded as that day's closing count. The owner's hand, rolled back with the case:
-- a closing count is only ever taken within six hours of a close (0071).
create function pg_temp.month_count(p_in text, p_id text, p_months integer) returns text language sql immutable as $f$
  select format($s$select erp.record_stock_adjustment(pg_temp.u(%L), pg_temp.u('401'), 'adjustment', pg_temp.mid(%s) - interval '1 hour',
             jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '5', 'direction', 'in')),
             'testing', null, pg_temp.u('901'), now());
           select erp.record_stock_count(pg_temp.u(%L), pg_temp.u('401'), pg_temp.mid(%s),
             jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '5')),
             'testing', pg_temp.u('901'), now());
           insert into erp.branch_closing_count_log (decision_id, facility_id, kind, business_day, closes_at)
           select decision_id, facility_id, kind, business_date, occurred_at from erp.stock_decision where decision_id = pg_temp.u(%L)$s$,
           p_in, p_months, p_id, p_months, p_id)
$f$;

create function pg_temp.month_key(p_months integer) returns uuid language sql stable as $f$
  select md5('branch_month:' || pg_temp.u('401')::text || ':'
             || to_char(date_trunc('month', pg_temp.ago(0)) - make_interval(months => p_months), 'YYYY-MM'))::uuid
$f$;

create function pg_temp.sold(p_id text, p_wraps bigint) returns text language sql immutable as $f$
  select format($s$select erp.import_till_sales(pg_temp.u(%L), 'test.csv', 1500, jsonb_build_array(
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(1)::text, 'code', 'SW-01', 'quantity', '1', 'amount_minor', %s),
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(1)::text, 'code', 'COLA', 'quantity', '3', 'amount_minor', 900),
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(1)::text, 'code', 'FRIES', 'quantity', '2', 'amount_minor', 1000)),
    '[]', null, pg_temp.u('907'), now())$s$, p_id, p_wraps)
$f$;

create function pg_temp.till_key(p_id text) returns uuid language sql stable as $f$
  select md5('till_day:' || pg_temp.u(p_id)::text || ':' || pg_temp.u('402')::text || ':' || pg_temp.ago(1)::text)::uuid
$f$;

-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('erp_app', 'erp.book_branches()', 'execute')
          and not has_function_privilege('erp_app', 'erp.book_books()', 'execute'),
  'the branches'' sweep, and the one the reads call, are granted to nobody');

select is(pg_temp.after($$select pg_temp.entry('branch_stock', pg_temp.u('f3163'))$$,
  pg_temp.priced(), pg_temp.stock_in(),
  $$select erp.record_stock_adjustment(pg_temp.u('f3163'), pg_temp.u('401'), 'expiry', null,
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', '2')), 'testing', null, pg_temp.u('901'), now())$$,
  pg_temp.book()),
  'WASTE:800 COGS_FOOD:-800', 'stock expired at a branch moves its cost from food sent to waste, at the warehouse''s cost');
select is(pg_temp.after($$select pg_temp.entry('branch_stock', pg_temp.u('f3162'))$$,
  pg_temp.priced(), pg_temp.stock_in(), pg_temp.book()),
  'none', 'CONTROL: stock simply taken in at a branch is not waste, and is left to the month''s count');

select is(pg_temp.after($$select pg_temp.entry('branch_month', pg_temp.month_key(2)) || ' | ' || pg_temp.entry('branch_month', pg_temp.month_key(1))$$,
  pg_temp.priced(), pg_temp.month_count('f3166', 'f3164', 2), pg_temp.book(), pg_temp.month_count('f3167', 'f3165', 1), pg_temp.book()),
  'INV_BRANCHES:2000 BRANCH_STOCK_CHANGE:-2000 | empty',
  'a month''s last closing count puts the shelf in stock at branches; a next month that counts the same shelf books no difference');
select is(pg_temp.after($$select (select entry_date::text from erp.gl_entry_ledger where source_kind = 'branch_month' and source_id = pg_temp.month_key(2))
      || ' ' || (select count(*) from erp.gl_entry_ledger where source_kind = 'branch_month' and entry_date >= date_trunc('month', pg_temp.ago(0)))$$,
  pg_temp.priced(), pg_temp.month_count('f3166', 'f3164', 2), pg_temp.book()),
  (date_trunc('month', pg_temp.ago(0)) - interval '1 month' - interval '1 day')::date::text || ' 0',
  'booked on its month''s last day; the month in progress is never booked');

select is(pg_temp.after($$select pg_temp.entry('till_day', pg_temp.till_key('f3171'))$$, pg_temp.sold('f3171', 2300), pg_temp.book()),
  'CLEARING:4200 SALES_FOOD:-3653 VAT_OUTPUT:-547', 'a till day is sales without VAT, and VAT charged, against what the file said was taken');
select is(pg_temp.after($$select pg_temp.entry('till_day_replaced', pg_temp.till_key('f3171')) || ' | ' || pg_temp.entry('till_day', pg_temp.till_key('f3172'))$$,
  pg_temp.sold('f3171', 2300), pg_temp.book(), pg_temp.sold('f3172', 4600), pg_temp.book()),
  'CLEARING:-4200 SALES_FOOD:3653 VAT_OUTPUT:547 | CLEARING:6500 SALES_FOOD:-5653 VAT_OUTPUT:-847',
  'CONTROL: a day imported again mirrors the day as first booked, then books the new one');

select is(pg_temp.after($$select (select coalesce(sum(amount_minor), 0) from erp.gl_line_ledger)::text || ' ' || erp.book_books()$$,
  pg_temp.priced(), pg_temp.month_count('f3166', 'f3164', 2), pg_temp.sold('f3171', 2300), pg_temp.book()),
  '0 0', 'every entry balances, and a second sweep books nothing twice');

select * from finish();
rollback;

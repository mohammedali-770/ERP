-- pgTAP · the fixed asset register, depreciated month by month (0318, ADR-0319)
--
-- The accountant (…0907) adds, changes and disposes; the CFO (…0950) cancels; the warehouse
-- manager (…0904) holds no books. Cases marked CONTROL are why the suite exists. Every stateful
-- case runs inside pg_temp.after() or pg_temp.refusal(), which roll back. Fixture ids are …0f318N.

begin;
select plan(20);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date
$f$;

-- The first day of the month p_back months before this one.
create function pg_temp.m(p_back integer) returns date language sql stable as $f$
  select (date_trunc('month', pg_temp.today()) - make_interval(months => p_back))::date
$f$;

-- Months ended from p_start to now: this one only on its last day.
create function pg_temp.ended(p_start date) returns integer language sql stable as $f$
  select (extract(year from age(date_trunc('month', pg_temp.today()), p_start)) * 12
        + extract(month from age(date_trunc('month', pg_temp.today()), p_start)))::integer
       + case when (date_trunc('month', pg_temp.today()) + interval '1 month - 1 day')::date = pg_temp.today() then 1 else 0 end
$f$;

create function pg_temp.acc(p_key text) returns uuid language sql stable as $f$
  select gl_account_id from erp.gl_account where sys_key = p_key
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

-- An asset added: a kitchen asset at the factory by default, paid from head office's cash.
create function pg_temp.add(p_id text, p_day date, p_cost bigint, p_life integer, p_funding text default 'paid',
                            p_vat bigint default 0, p_salvage bigint default 0, p_opening bigint default 0,
                            p_actor text default '907', p_category text default 'kitchen')
returns text language sql stable as $f$
  select format('select erp.add_fixed_asset(pg_temp.u(%L), pg_temp.u(%L), ''Oven'', %L, pg_temp.u(''404''), %L::date, %s, %s, %s, %s, %L, %s, %s, %s, null, null, null, pg_temp.u(%L), now())',
                p_id || '0', p_id, p_category, p_day, p_cost, p_vat, p_salvage, p_life, p_funding,
                case when p_funding = 'paid' then format('%L::uuid', pg_temp.acc('CASH_HQ')) else 'null' end,
                case when p_funding = 'supplier' then 'pg_temp.u(''5101'')' else 'null' end,
                p_opening, p_actor)
$f$;

create function pg_temp.stamp(p_id text) returns uuid language sql stable as $f$
  select as_of_decision_id from erp.fixed_asset where fixed_asset_id = pg_temp.u(p_id)
$f$;

create function pg_temp.read() returns text language sql immutable as $f$
  select 'select count(*) from erp.fixed_assets(pg_temp.u(''907''))'
$f$;

-- What the books hold for one entry of the asset: KEY:amount by line.
create function pg_temp.entry(p_kind text, p_id text) returns text language sql volatile as $f$
  select coalesce((select string_agg(a.sys_key || ':' || l.amount_minor, ' ' order by l.line_no)
     from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id
     join erp.gl_account a on a.gl_account_id = l.gl_account_id
    where e.source_kind = p_kind and e.source_id = pg_temp.u(p_id)), 'none')
$f$;

-- Every line the asset ever booked, summed by account; 'nothing' when it all nets out.
create function pg_temp.net(p_id text) returns text language sql volatile as $f$
  select coalesce((select string_agg(k || ':' || s, ' ' order by k) from (
     select a.sys_key k, sum(l.amount_minor) s
       from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id
       join erp.gl_account a on a.gl_account_id = l.gl_account_id
      where (e.source_id = pg_temp.u(p_id) and e.source_kind like 'fixed_asset%')
         or (e.source_kind = 'fixed_asset_depreciation' and e.about = pg_temp.u(p_id)::text)
         or e.entry_id in (select x.entry_id from erp.gl_entry_ledger x where x.source_kind = 'fixed_asset_cancelled'
                                                                          and x.source_id = pg_temp.u(p_id))
      group by a.sys_key having sum(l.amount_minor) <> 0) t), 'nothing')
$f$;

-- ---------------------------------------------------------------------------
-- Added and bought
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select code || ' ' || status || ' ' || pg_temp.entry('fixed_asset', 'f3181')
      from erp.fixed_asset where fixed_asset_id = pg_temp.u('f3181')$$,
  pg_temp.add('f3181', pg_temp.today(), 120000, 12, 'paid', 18000), pg_temp.read()),
  'FA-0001 in_use FA:KITCHEN:120000 VAT_INPUT:18000 CASH_HQ:-138000',
  'an asset paid from cash is numbered and booked at cost with its VAT');
select is(pg_temp.after($$select pg_temp.entry('fixed_asset', 'f3181') || ' ' || (select l.supplier_id = pg_temp.u('5101')
      from erp.gl_line_ledger l join erp.gl_entry_ledger e using (entry_id)
     where e.source_kind = 'fixed_asset' and e.source_id = pg_temp.u('f3181') and l.gl_account_id = pg_temp.acc('AP'))$$,
  pg_temp.add('f3181', pg_temp.today(), 120000, 12, 'supplier', 18000), pg_temp.read()),
  'FA:KITCHEN:120000 VAT_INPUT:18000 AP:-138000 true', 'one bought on credit is owed to its supplier');
select is(pg_temp.after($$select pg_temp.entry('fixed_asset', 'f3181')$$,
  pg_temp.add('f3181', pg_temp.today(), 120000, 12, 'opening', 0, 0, 30000), pg_temp.read()),
  'FA:KITCHEN:120000 FAD:KITCHEN:-30000 OPENING:-90000',
  'one owned when the books started comes in with the depreciation already charged');
select is(pg_temp.after($$select string_agg(code, ' ' order by code) from erp.fixed_asset$$,
  pg_temp.add('f3181', pg_temp.today(), 1000, 12), pg_temp.add('f3182', pg_temp.today(), 1000, 12)),
  'FA-0001 FA-0002', 'the next is numbered after it');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 120000, 12, 'opening', 100)),
  '23514 fixed_asset_funding_holds_together', 'an asset owned when the books started books no VAT');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 1000, 12, 'paid', 0, 1000)),
  '23514 fixed_asset_salvage_below_cost', 'what it is worth at the end is less than its cost');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today() + 1, 1000, 12)),
  '23514 fixed_asset_day_is_stated', 'it went into use no later than today');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 1000, 12, 'paid', 0, 0, 0, '904')),
  '23001 -', 'whoever holds no write on the books adds no asset');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 1000, 12), pg_temp.add('f3181', pg_temp.today(), 1000, 12)),
  '23505 fixed_asset_decision_pkey', 'a retry is answered as one');

-- ---------------------------------------------------------------------------
-- Depreciated
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(l.amount_minor::text, ' ' order by e.entry_date)
      from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id
     where e.source_kind = 'fixed_asset_depreciation' and e.about = pg_temp.u('f3181')::text
       and l.gl_account_id = pg_temp.acc('DEPRECIATION')$$,
  pg_temp.add('f3181', pg_temp.m(3), 100000, 3), pg_temp.read()),
  '33333 33333 33334', 'CONTROL: each ended month takes what is left over the months left, and the last the rest');
select is(pg_temp.after($$select depreciated_minor || ' ' || book_value_minor || ' ' || months_booked
      from erp.fixed_assets(pg_temp.u('907')) where fixed_asset_id = pg_temp.u('f3181')$$,
  pg_temp.add('f3181', pg_temp.m(3), 100000, 3), pg_temp.read(), pg_temp.read()),
  '100000 0 3', 'a fully depreciated asset is booked no further, read again or not');
select is(pg_temp.after($$select (select depreciated_minor from erp.fixed_assets(pg_temp.u('907')) where fixed_asset_id = pg_temp.u('f3181'))::text$$,
  pg_temp.add('f3181', pg_temp.m(3), 120000, 12, 'paid', 0, 12000)),
  (pg_temp.ended(pg_temp.m(3)) * 9000)::text, 'the end value is not depreciated');
select is(pg_temp.after($$select (select depreciated_minor from erp.fixed_assets(pg_temp.u('907')) where fixed_asset_id = pg_temp.u('f3181'))::text$$,
  pg_temp.add('f3181', pg_temp.m(3), 120000, 12), pg_temp.read(),
  $$select erp.change_fixed_asset(pg_temp.u('f31811'), pg_temp.u('f3181'), 'Big oven', pg_temp.u('404'), 0, 6, null, null, null,
      pg_temp.stamp('f3181'), pg_temp.u('907'), now())$$),
  (pg_temp.ended(pg_temp.m(3)) * 10000)::text, 'CONTROL: a change of life never rewrites a month booked');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 120000, 12),
  $$select erp.change_fixed_asset(pg_temp.u('f31811'), pg_temp.u('f3181'), 'Big oven', null, 0, 6, null, null, null,
      pg_temp.u('f3189'), pg_temp.u('907'), now())$$),
  '23001 fixed_asset_stale', 'a change against a stamp that moved is refused');

-- ---------------------------------------------------------------------------
-- Sold or written off, and cancelled
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.entry('fixed_asset_disposed', 'f3181') || ' | ' || status
      from erp.fixed_asset where fixed_asset_id = pg_temp.u('f3181')$$,
  pg_temp.add('f3181', pg_temp.m(3), 120000, 12),
  format($$select erp.dispose_fixed_asset(pg_temp.u('f31812'), pg_temp.u('f3181'), pg_temp.today(), 100000, %L, 'Sold',
      pg_temp.stamp('f3181'), pg_temp.u('907'), now())$$, pg_temp.acc('CASH_HQ')), pg_temp.read()),
  'FAD:KITCHEN:30000 FA:KITCHEN:-120000 CASH_HQ:100000 ASSET_GAIN:-10000 | disposed',
  'sold: off at cost and its depreciation to the month before, the money in and a gain');
select is(pg_temp.after($$select pg_temp.entry('fixed_asset_disposed', 'f3181')$$,
  pg_temp.add('f3181', pg_temp.m(3), 120000, 12),
  $$select erp.dispose_fixed_asset(pg_temp.u('f31812'), pg_temp.u('f3181'), pg_temp.today(), 0, null, 'Scrapped',
      pg_temp.stamp('f3181'), pg_temp.u('907'), now())$$, pg_temp.read()),
  'FAD:KITCHEN:30000 FA:KITCHEN:-120000 ASSET_LOSS:90000', 'scrapped for nothing: a loss of what it was still worth');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.m(3), 120000, 12),
  $$select erp.dispose_fixed_asset(pg_temp.u('f31812'), pg_temp.u('f3181'), pg_temp.today(), 100, pg_temp.acc('AP'), 'Sold',
      pg_temp.stamp('f3181'), pg_temp.u('907'), now())$$),
  '23001 fixed_asset_account_is_cash', 'the money comes into a cash or bank account');
select is(pg_temp.after($$select pg_temp.net('f3181')$$,
  pg_temp.add('f3181', pg_temp.m(3), 120000, 12, 'paid', 18000), pg_temp.read(),
  $$select erp.cancel_fixed_asset(pg_temp.u('f31813'), pg_temp.u('f3181'), 'Entered twice', pg_temp.stamp('f3181'), pg_temp.u('950'), now())$$,
  pg_temp.read()),
  'nothing', 'CONTROL: cancelled by the CFO, every entry it made is mirrored');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 120000, 12),
  $$select erp.cancel_fixed_asset(pg_temp.u('f31813'), pg_temp.u('f3181'), 'Entered twice', pg_temp.stamp('f3181'), pg_temp.u('907'), now())$$),
  '23001 -', 'the accountant may not cancel');
select is(pg_temp.refusal(pg_temp.add('f3181', pg_temp.today(), 120000, 12),
  $$update erp.fixed_asset_decision set reason = 'x'$$),
  '23001 -', 'CONTROL: the log is never changed, even by the owner');

select * from finish();
rollback;

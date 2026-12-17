-- pgTAP · every line of a period, for the auditor (0320, ADR-0321)
--
-- The Spicy Meal ERP's "export all lines". Cases marked CONTROL are why the suite exists.
-- Every stateful case runs inside pg_temp.after(), which rolls back. Fixture ids are …0f320N.

begin;
select plan(7);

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

create function pg_temp.asset() returns text language sql stable as $f$
  select format($s$select erp.add_fixed_asset(pg_temp.u('f3201'), pg_temp.u('f3202'), 'Oven', 'kitchen', null, %L::date,
      120000, 18000, 0, 12, 'paid', (select gl_account_id from erp.gl_account where sys_key = 'CASH_HQ'), null, 0, null, null, null,
      pg_temp.u('907'), now())$s$, pg_temp.today())
$f$;

select ok(has_function_privilege('erp_app', 'erp.gl_export_lines(uuid, date, date)', 'execute'), 'the export is a route');

select is(pg_temp.after($$select string_agg(account_code || ':' || amount_minor || ':' || coalesce(reference, '-'), ' ' order by line_no)
      from erp.gl_export_lines(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1)) where source_kind = 'fixed_asset'$$,
  pg_temp.asset()),
  '1520:120000:FA-0001 1230:18000:FA-0001 1110:-138000:FA-0001',
  'every line of an entry, by account code, in halalas, naming the record it came from');
select is(pg_temp.after($$select count(*)::text from erp.gl_export_lines(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1))
      where source_kind = 'fixed_asset'$$, pg_temp.asset()),
  '3', 'CONTROL: what the books have not booked yet is booked before it is read');
select is(pg_temp.after($$select coalesce(sum(amount_minor), 0)::text from erp.gl_export_lines(pg_temp.u('950'), pg_temp.today(-365), pg_temp.today(1))$$,
  pg_temp.asset()),
  '0', 'the lines of a period balance');
select is(pg_temp.after($$select count(*)::text from erp.gl_export_lines(pg_temp.u('901'), pg_temp.today(), pg_temp.today(1))$$, 'select 1'),
  'refused 23001 -', 'a cashier reads no books');
select is(pg_temp.after($$select count(*)::text from erp.gl_export_lines(pg_temp.u('907'), pg_temp.today(), pg_temp.today())$$, 'select 1'),
  'refused 23514 gl_period_is_bounded', 'a period is at least a day');
select is(pg_temp.after($$select count(*)::text from erp.gl_export_lines(pg_temp.u('907'), pg_temp.today(-400), pg_temp.today())$$, 'select 1'),
  'refused 23514 gl_period_is_bounded', 'and at most 366 days');

select * from finish();
rollback;

-- pgTAP · the staff list (0321, ADR-0322)
--
-- The Spicy Meal ERP's staff list on our people. Cases marked CONTROL are why the suite exists.
-- Every stateful case runs inside pg_temp.after(), which rolls back. Fixture ids are …0f321N.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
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

-- Cashier One's details, set by the administrator.
create function pg_temp.set1(p_job text default 'Cashier', p_expected text default null) returns text language sql stable as $f$
  select format($s$select erp.set_staff_profile(pg_temp.u('f3211'), pg_temp.u('901'), %L, 'Sales', null, null, null,
      %s, pg_temp.u('900'), now())$s$, p_job, coalesce(format('pg_temp.u(%L)', p_expected), 'null'))
$f$;

select is(
  (select count(*)::integer from erp.staff_list(pg_temp.u('900'))),
  (select count(*)::integer from erp.person where person_type = 'employee'),
  'the list is every employee, details or none');

select is(
  pg_temp.after($$select (select job_title || '/' || department from erp.staff_list(pg_temp.u('900')) where person_id = pg_temp.u('901'))$$,
                pg_temp.set1()),
  'Cashier/Sales',
  'the administrator sets a person''s job and department');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1(), pg_temp.set1()),
  'refused 23505 staff_profile_decision_pkey',
  'a retry is answered on staff_profile_decision_pkey');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1(),
    $$select erp.set_staff_profile(pg_temp.u('f3212'), pg_temp.u('901'), 'Lead', null, null, null, null, null, pg_temp.u('900'), now())$$),
  'refused 23001 staff_profile_stale',
  'CONTROL: a change against no details when some were set is stale');

select is(
  pg_temp.after($$select (select job_title from erp.staff_list(pg_temp.u('900')) where person_id = pg_temp.u('901'))$$, pg_temp.set1(),
    $$select erp.set_staff_profile(pg_temp.u('f3212'), pg_temp.u('901'), 'Lead', null, null, null, date '2026-12-31',
        pg_temp.u('f3211'), pg_temp.u('900'), now())$$),
  'Lead',
  'a change against the decision read stands, and its details are whole');

select is(
  pg_temp.after($$select 'read'$$, $$select erp.set_staff_profile(pg_temp.u('f3211'), pg_temp.u('902'), 'X', null, null, null, null,
      null, pg_temp.u('907'), now())$$),
  'refused 23001 -',
  'CONTROL: the accountant holds no staff right');

select is(
  pg_temp.after($$select 'read'$$, $$select count(*) from erp.staff_list(pg_temp.u('901'))$$),
  'refused 23001 -',
  'CONTROL: a cashier reads no staff list');

select is(
  pg_temp.after($$select (select count(*)::text from erp.staff_history(pg_temp.u('900'), pg_temp.u('901')) where kind = 'profile_set')$$,
    pg_temp.set1(),
    $$select erp.set_staff_profile(pg_temp.u('f3212'), pg_temp.u('901'), 'Lead', null, null, null, null, pg_temp.u('f3211'),
        pg_temp.u('900'), now())$$),
  '2',
  'every change is kept in the history, beside the person''s own decisions');

select ok(
  (select count(*) > 0 from erp.staff_history(pg_temp.u('900'), pg_temp.u('901')) where kind = 'person_created'),
  'the history holds the person''s identity decisions');

select is(
  pg_temp.after($$select (select job_title || '/' || department from erp.staff_list(pg_temp.u('900')) where person_id = pg_temp.u('901'))$$,
    pg_temp.set1(),
    $$select erp.import_staff_profiles(pg_temp.u('f3213'), 'staff.csv',
        '[{"line": 2, "employee_number": "1001", "job_title": "Supervisor", "department": null, "workplace": null, "note": null},
          {"line": 3, "employee_number": "1002", "job_title": "", "department": null, "workplace": null, "note": null}]'::jsonb,
        pg_temp.u('900'), now())$$),
  'Supervisor/Sales',
  'an import sets what it names and keeps what it leaves empty');

select is(
  pg_temp.after($$select changed || '/' || unchanged from erp.staff_import_log where import_id = pg_temp.u('f3213')$$,
    $$select erp.import_staff_profiles(pg_temp.u('f3213'), 'staff.csv',
        '[{"line": 2, "employee_number": "1001", "job_title": "Supervisor", "department": null, "workplace": null, "note": null},
          {"line": 3, "employee_number": "1002", "job_title": null, "department": null, "workplace": null, "note": null}]'::jsonb,
        pg_temp.u('900'), now())$$),
  '1/1',
  'the import log counts what changed and what did not, once');

select is(
  pg_temp.after($$select 'imported'$$,
    $$select erp.import_staff_profiles(pg_temp.u('f3213'), 'staff.csv',
        '[{"line": 2, "employee_number": "1001", "job_title": "Supervisor", "department": null, "workplace": null, "note": null},
          {"line": 3, "employee_number": "999999", "job_title": "Ghost", "department": null, "workplace": null, "note": null}]'::jsonb,
        pg_temp.u('900'), now())$$),
  'refused 23514 staff_import_refused',
  'CONTROL: a number nobody has refuses the whole file, and nothing is saved');

select is(
  pg_temp.after($$select 'imported'$$,
    $$select erp.import_staff_profiles(pg_temp.u('f3213'), 'staff.csv',
        '[{"line": 2, "employee_number": "1001", "job_title": "A", "department": null, "workplace": null, "note": null},
          {"line": 3, "employee_number": "1001", "job_title": "B", "department": null, "workplace": null, "note": null}]'::jsonb,
        pg_temp.u('900'), now())$$),
  'refused 23514 staff_import_refused',
  'CONTROL: one person listed twice refuses the file');

select is(
  pg_temp.after($$select 'deleted'$$, pg_temp.set1(), $$delete from erp.staff_profile$$),
  'refused 23001 staff_profile_is_kept',
  'CONTROL: details are never deleted');

select * from finish();
rollback;

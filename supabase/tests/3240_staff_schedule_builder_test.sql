-- pgTAP · the schedule builder's draft, and "Start using it" (0325, ADR-0326)
--
-- A draft is not in use: it never blocks a schedule in use, and is taken into use only by "Start
-- using it", which refuses while another of its kind in use covers its days. Cases marked CONTROL
-- are why the suite exists. Every stateful case runs inside pg_temp.after(), which rolls back.
-- Fixture ids are …0f324N.

begin;
select plan(12);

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

create function pg_temp.branch() returns text language sql stable as $f$
  select 'f:' || facility_id::text from erp.facility where facility_type = 'branch' and status = 'open' order by code limit 1
$f$;

-- A branch plan of 7 days from 2027-01-03: cashier 901 evenings at the branch, 902 a day off then
-- standby; support 903 listed with no shifts; the file's own change log of two lines.
create function pg_temp.plan(p_over jsonb default '{}') returns jsonb language sql stable as $f$
  select jsonb_build_object(
    'name', 'Cashiers and support services', 'kind', 'branch', 'file_name', 'plan.json', 'source_updated', '2 Jan',
    'version', 3, 'start_on', '2027-01-03', 'end_on', '2027-01-09',
    'places', jsonb_build_array(jsonb_build_object('place', pg_temp.branch(), 'two_shifts', false),
                                jsonb_build_object('place', 'w:Call centre', 'two_shifts', null)),
    'support', jsonb_build_array(pg_temp.branch()),
    'people', jsonb_build_array(
      jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('901'), 'hours', 9, 'label', null),
      jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('902'), 'hours', null, 'label', 'Olaya'),
      jsonb_build_object('job', 'support', 'person_id', pg_temp.u('903'), 'hours', null, 'label', null)),
    'days', jsonb_build_array(
      jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('901'), 'day', '2027-01-03',
        'shifts', jsonb_build_array(jsonb_build_object('kind', 'evening', 'place', pg_temp.branch(), 'from', '16:00', 'to', '23:59', 'note', null))),
      jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('901'), 'day', '2027-01-04',
        'shifts', jsonb_build_array(jsonb_build_object('kind', 'evening', 'place', pg_temp.branch(), 'from', null, 'to', null, 'note', 'late'))),
      jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('902'), 'day', '2027-01-05',
        'shifts', jsonb_build_array(jsonb_build_object('kind', 'standby', 'place', null, 'from', null, 'to', null, 'note', null)))),
    'changes', jsonb_build_array(jsonb_build_object('version', 2, 'when', '1 Jan', 'text', 'Swapped two days', 'cells', 2),
                                 jsonb_build_object('version', 3, 'when', null, 'text', 'Added 902', 'cells', null))) || p_over
$f$;


create function pg_temp.loaded(p_id text, p_schedule text) returns text language sql stable as $f$
  select format($s$select erp.load_staff_schedule(pg_temp.u(%L), pg_temp.u(%L), %L::jsonb, pg_temp.u('900'), now())$s$,
                p_id, p_schedule, pg_temp.plan())
$f$;

create function pg_temp.built(p_id text, p_schedule text, p_over jsonb default '{"version": 1}', p_build jsonb default '{"open": []}',
                              p_actor text default '900') returns text language sql stable as $f$
  select format($s$select erp.build_staff_schedule(pg_temp.u(%L), pg_temp.u(%L), %L::jsonb, %L::jsonb, pg_temp.u(%L), now())$s$,
                p_id, p_schedule, pg_temp.plan(p_over), p_build, p_actor)
$f$;

create function pg_temp.start(p_id text, p_schedule text) returns text language sql stable as $f$
  select format($s$select erp.start_staff_schedule(pg_temp.u(%L), pg_temp.u(%L),
                  (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u(%L)), pg_temp.u('900'), now())$s$,
                p_id, p_schedule, p_schedule)
$f$;

select is(pg_temp.after($$select draft::text || ' ' || version || ' ' || (select kind from erp.staff_schedule_decision where decision_id = pg_temp.u('f3241'))
                           from erp.staff_schedule where schedule_id = pg_temp.u('f3249')$$, pg_temp.built('f3241', 'f3249')),
          'true 1 built', 'a draft is saved at version 1 under a decision of kind built');

select is(pg_temp.after($$select (erp.staff_schedule(pg_temp.u('900'), pg_temp.u('f3249')) -> 'build')::text$$,
                        pg_temp.built('f3241', 'f3249', '{"version": 1}', '{"open": [{"day": "2027-01-03"}]}')),
          '{"open": [{"day": "2027-01-03"}]}', 'the schedule read carries the builder''s report');

select is(pg_temp.after($$select count(*)::text from erp.staff_schedule where draft$$,
                        pg_temp.loaded('f3242', 'f3248'), pg_temp.built('f3241', 'f3249')),
          '1', 'CONTROL: a draft over the days of a schedule in use is saved, never blocking it');

select is(pg_temp.after($$select 'loaded'$$, pg_temp.built('f3241', 'f3249'), pg_temp.loaded('f3242', 'f3248')),
          'loaded', 'and a schedule loaded over a draft''s days is not blocked by it');

select is(pg_temp.after($$select 'x'$$, pg_temp.loaded('f3242', 'f3248'), pg_temp.built('f3241', 'f3249'), pg_temp.start('f3243', 'f3249')),
          'refused 23001 staff_schedule_overlaps', 'CONTROL: started while another in use covers its days, it is refused');

select is(pg_temp.after($$select draft::text || ' ' || version || ' ' || status from erp.staff_schedule where schedule_id = pg_temp.u('f3249')$$,
                        pg_temp.built('f3241', 'f3249'), pg_temp.start('f3243', 'f3249')),
          'false 2 active', 'started, it is in use and its version rises');

select is(pg_temp.after($$select 'x'$$, pg_temp.built('f3241', 'f3249'), pg_temp.start('f3243', 'f3249'), pg_temp.start('f3244', 'f3249')),
          'refused 23001 staff_schedule_in_use', 'a schedule in use is not started again');

select is(pg_temp.after($$select 'x'$$, pg_temp.built('f3241', 'f3249'), pg_temp.start('f3243', 'f3249'), pg_temp.start('f3243', 'f3249')),
          'refused 23505 staff_schedule_decision_pkey', 'a retry is answered on the log''s key');

select is(pg_temp.after($$select 'x'$$, pg_temp.built('f3241', 'f3249', '{"version": 3}')),
          'refused 23514 staff_schedule_shape', 'a draft starts at version 1');

select is(pg_temp.after($$select 'x'$$, pg_temp.built('f3241', 'f3249', '{"version": 1}', '[]')),
          'refused 23514 staff_schedule_shape', 'the report is an object');

select is(pg_temp.after($$select 'x'$$, pg_temp.built('f3241', 'f3249', '{"version": 1}', '{}', '901')),
          'refused 23001 -', 'a cashier builds nothing');

select is(pg_temp.after($$select version::text from erp.staff_schedule where schedule_id = pg_temp.u('f3249')$$,
                        pg_temp.built('f3241', 'f3249'),
                        format($s$select erp.set_staff_schedule_day(pg_temp.u('f3245'), pg_temp.u('f3249'), 'cashier', pg_temp.u('901'),
                                 '2027-01-05', '[]'::jsonb, null, (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u('f3249')),
                                 pg_temp.u('900'), now())$s$)),
          '1', 'a draft is changed day by day as any schedule is (the same day stated again records nothing)');

select * from finish();
rollback;

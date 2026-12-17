-- pgTAP · staff schedules: loaded from the plan file, changed a day at a time (0324, ADR-0325)
--
-- The Spicy Meal ERP's schedules, loaded exactly as the file has them, every change versioned and
-- kept. Cases marked CONTROL are why the suite exists. Every stateful case runs inside
-- pg_temp.after(), which rolls back. Fixture ids are …0f323N.

begin;
select plan(24);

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

create function pg_temp.load(p_over jsonb default '{}', p_id text default 'f3231', p_schedule text default 'f3239',
                             p_actor text default '900') returns text language sql stable as $f$
  select format($s$select erp.load_staff_schedule(pg_temp.u(%L), pg_temp.u(%L), %L::jsonb, pg_temp.u(%L), now())$s$,
                p_id, p_schedule, pg_temp.plan(p_over), p_actor)
$f$;

create function pg_temp.stamp(p_schedule text default 'f3239') returns text language sql stable as $f$
  select format('pg_temp.u(%L)', right(as_of_decision_id::text, 12)) from erp.staff_schedule where schedule_id = pg_temp.u(p_schedule)
$f$;

-- 901's day, against the schedule's stamp as it stands when run.
create function pg_temp.day(p_day text, p_shifts jsonb, p_id text default 'f3232', p_person text default '901') returns text
language sql stable as $f$
  select format($s$select erp.set_staff_schedule_day(pg_temp.u(%L), pg_temp.u('f3239'), 'cashier', pg_temp.u(%L), %L::date,
                  %L::jsonb, 'swap', (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u('f3239')),
                  pg_temp.u('900'), now())$s$, p_id, p_person, p_day, p_shifts)
$f$;

create function pg_temp.person(p_job text, p_person text, p_on boolean, p_id text) returns text language sql stable as $f$
  select format($s$select erp.set_staff_schedule_person(pg_temp.u(%L), pg_temp.u('f3239'), %L, pg_temp.u(%L), %L,
                  (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u('f3239')), pg_temp.u('900'), now())$s$,
                p_id, p_job, p_person, p_on)
$f$;

create function pg_temp.status(p_away boolean, p_id text, p_schedule text default 'f3239') returns text language sql stable as $f$
  select format($s$select erp.set_staff_schedule_status(pg_temp.u(%L), pg_temp.u(%L), %L, 'done',
                  (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u(%L)), pg_temp.u('900'), now())$s$,
                p_id, p_schedule, p_away, p_schedule)
$f$;

create function pg_temp.evening() returns jsonb language sql stable as $f$
  select jsonb_build_array(jsonb_build_object('kind', 'evening', 'place', pg_temp.branch(), 'from', '16:00', 'to', '23:59', 'note', null))
$f$;

-- Loading
select is(
  pg_temp.after($$select (s ->> 'version') || '|' || jsonb_array_length(s -> 'people') || '|' || jsonb_array_length(s -> 'days') || '|'
                       || jsonb_array_length(s -> 'places') || '|' || (s -> 'days' -> 1 -> 'shifts' -> 0 ->> 'note') || '|'
                       || (s -> 'people' -> 0 ->> 'hours')
                  from erp.staff_schedule(pg_temp.u('900'), pg_temp.u('f3239')) s$$, pg_temp.load()),
  '3|3|3|2|late|9.0',
  'a plan file is loaded as it is: its version, people, days, places and notes');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.load()), 'refused 23505 staff_schedule_decision_pkey',
  'a retry is answered on staff_schedule_decision_pkey');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(p_actor => '901')), 'refused 23001 -',
  'CONTROL: only whoever writes on hr.scheduling loads one');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(),
                        pg_temp.load(jsonb_build_object('start_on', '2027-01-09', 'end_on', '2027-01-20'), 'f3233', 'f3238')),
  'refused 23001 staff_schedule_overlaps', 'CONTROL: two branch schedules in use never cover the same day');
select is(pg_temp.after($$select count(*)::text from erp.staff_schedule$$, pg_temp.load(),
    pg_temp.load(jsonb_build_object('kind', 'call_centre', 'places', '[]'::jsonb, 'support', '[]'::jsonb, 'days', '[]'::jsonb,
      'people', jsonb_build_array(jsonb_build_object('job', 'agent', 'person_id', pg_temp.u('902'), 'hours', null, 'label', 'Huda'))),
      'f3233', 'f3238')),
  '2', 'a call centre schedule for the same days is another kind');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(jsonb_build_object('end_on', '2027-05-03'))),
  'refused 23514 staff_schedule_shape', 'a schedule covers at most 120 days');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(jsonb_build_object('days', jsonb_build_array(
    jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('901'), 'day', '2027-01-10', 'shifts', pg_temp.evening()))))),
  'refused 23514 staff_schedule_shape', 'a day outside the schedule is refused, never moved');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(jsonb_build_object('days', jsonb_build_array(
    jsonb_build_object('job', 'support', 'person_id', pg_temp.u('901'), 'day', '2027-01-03', 'shifts', pg_temp.evening()))))),
  'refused 23514 staff_schedule_shape', 'shifts under a job the person is not listed under are refused');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(jsonb_build_object('days', jsonb_build_array(
    jsonb_build_object('job', 'cashier', 'person_id', pg_temp.u('902'), 'day', '2027-01-03',
      'shifts', jsonb_build_array(jsonb_build_object('kind', 'standby', 'place', pg_temp.branch(), 'from', null, 'to', null, 'note', null))))))),
  'refused 23514 staff_schedule_shape', 'a standby has no place');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(jsonb_build_object('days', jsonb_build_array(
    jsonb_build_object('job', 'support', 'person_id', pg_temp.u('903'), 'day', '2027-01-03',
      'shifts', jsonb_build_array(jsonb_build_object('kind', 'as_support', 'place', pg_temp.branch(), 'from', null, 'to', null, 'note', null))))))),
  'refused 23514 staff_schedule_shape', 'support services take only a day, an evening or a full day');

-- Changing a day
select is(
  pg_temp.after($$select (select version from erp.staff_schedule where schedule_id = pg_temp.u('f3239')) || '|'
                       || (select count(*) from erp.staff_schedule_decision where schedule_id = pg_temp.u('f3239'))$$,
                pg_temp.load(), pg_temp.day('2027-01-05', '[]')),
  '3|1', 'CONTROL: a day off stated on a day already off records nothing and keeps the version');
select is(
  pg_temp.after($$select (select version from erp.staff_schedule where schedule_id = pg_temp.u('f3239')) || '|'
                       || (select kind || ':' || version || ':' || jsonb_array_length(before) || '>' || jsonb_array_length(after) || ':' || reason
                             from erp.staff_schedule_changes(pg_temp.u('900'), pg_temp.u('f3239')) limit 1)$$,
                pg_temp.load(), pg_temp.day('2027-01-03', '[]')),
  '4|day_changed:4:1>0:swap', 'a changed day raises the version and keeps what it was before, what it became and why');
select is(
  pg_temp.after($$select 'x'$$, pg_temp.load(),
    $$select erp.set_staff_schedule_day(pg_temp.u('f3232'), pg_temp.u('f3239'), 'cashier', pg_temp.u('901'), '2027-01-03', '[]',
        null, pg_temp.u('f3299'), pg_temp.u('900'), now())$$),
  'refused 23001 staff_schedule_stale', 'a change states the stamp it read');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.day('2027-01-06', pg_temp.evening() || pg_temp.evening())),
  'refused 23514 staff_schedule_shape', 'two shifts of a day are not the same');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.day('2027-01-06', pg_temp.evening(), p_person => '903')),
  'refused P0002 staff_schedule_person_missing', 'only someone in the schedule under that job has a day in it');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.status(true, 'f3234'), pg_temp.day('2027-01-06', pg_temp.evening())),
  'refused 23001 staff_schedule_put_away', 'a schedule put away is changed no more');

-- People, settings and status
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.person('cashier', '901', false, 'f3235')),
  'refused 23001 staff_schedule_person_has_shifts', 'someone with shifts stays on it');
select is(pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.day('2027-01-05', '[]', p_person => '902'),
                        pg_temp.person('cashier', '902', false, 'f3235')),
  'refused 23001 staff_schedule_person_has_history', 'someone whose day was changed stays on it, so the history reads');
select is(
  pg_temp.after($$select (s ->> 'version') || '|' || jsonb_array_length(s -> 'people')
                  from erp.staff_schedule(pg_temp.u('900'), pg_temp.u('f3239')) s$$,
                pg_temp.load(), pg_temp.person('support', '903', false, 'f3235'), pg_temp.person('support', '903', true, 'f3236')),
  '5|3', 'someone with no shifts is taken off and added again, each raising the version');
select is(
  pg_temp.after($$select 'x'$$, pg_temp.load(),
    $$select erp.set_staff_schedule_settings(pg_temp.u('f3237'), pg_temp.u('f3239'),
        jsonb_build_object('name', 'Week 1', 'support', jsonb_build_array('w:Call centre'), 'hide_off', '[]'::jsonb),
        (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u('f3239')), pg_temp.u('900'), now())$$),
  'refused 23514 staff_schedule_shape', 'only a branch needs support');
select is(
  pg_temp.after($$select name || '|' || version || '|' || cardinality(hide_off) || '|' || (as_of_decision_id = pg_temp.u('f3237'))
                  from erp.staff_schedule where schedule_id = pg_temp.u('f3239')$$, pg_temp.load(),
    $$select erp.set_staff_schedule_settings(pg_temp.u('f3237'), pg_temp.u('f3239'),
        jsonb_build_object('name', 'Week 1', 'support', '[]'::jsonb, 'hide_off', jsonb_build_array(pg_temp.u('902'), pg_temp.u('902'))),
        (select as_of_decision_id from erp.staff_schedule where schedule_id = pg_temp.u('f3239')), pg_temp.u('900'), now())$$),
  'Week 1|3|1|true', 'settings are stated whole, keep the version and move the stamp');
select is(
  pg_temp.after($$select 'x'$$, pg_temp.load(), pg_temp.status(true, 'f3234'),
                pg_temp.load(jsonb_build_object('start_on', '2027-01-05', 'end_on', '2027-01-06', 'days', '[]'::jsonb), 'f3233', 'f3238'),
                pg_temp.status(false, 'f323a')),
  'refused 23001 staff_schedule_overlaps', 'CONTROL: one put away comes back only while no other in use covers its days');

-- Reads and keeping
select is(
  pg_temp.after($$select string_agg(kind || ':' || from_file, ',')
                  from erp.staff_schedule_changes(pg_temp.u('900'), pg_temp.u('f3239'))$$, pg_temp.load()),
  'loaded:false,from_file:true,from_file:true', 'the file''s own change log comes after this system''s, newest first');
select is(
  pg_temp.after($$select 'x'$$, pg_temp.load(),
    $$delete from erp.staff_schedule_day where schedule_id = pg_temp.u('f3239')$$),
  'refused 23001 staff_schedule_is_kept', 'CONTROL: a day is never deleted, the owner included');

select * from finish();
rollback;

-- pgTAP · maintenance jobs: a problem reported where it is, assigned to a technician, done and closed
--
-- 0100 is Wave 8's first record (gap 27): anyone who may report at a facility reports a problem
-- there; the maintenance supervisor gives it a priority, a technician and a day it is due by;
-- the technician starts it and marks it done, saying what was done, and sees no one else's job;
-- the supervisor closes it, sends it back or cancels it, and never closes a job they did
-- (ADR-0110). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 510: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0091): …ea051 reported at BR-001 by a cashier, waiting; …ea052 at WH-001, given to
-- technician one (…ea002), due 2026-10-05 and so overdue.
--
-- Who: the maintenance supervisor (…ea001); technicians one and two (…ea002, …ea003); cashiers
-- at BR-001 (…0901) and BR-002 (…0903), who report at their own branch; the warehouse manager
-- (…0904), organisation-wide; the accountant (…0907), who holds nothing here.
--
-- Fixture ids are …0ea1NN, a range no seed row and no other suite uses.

begin;
select plan(50);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.report(p_id text, p_job text, p_facility text default '401', p_actor text default '901',
                               p_category text default 'equipment', p_priority text default 'normal')
returns void language sql as $f$
  select erp.report_maintenance_job(pg_temp.u(p_id), pg_temp.u(p_job), pg_temp.u(p_facility), ' Grill smokes ',
                                    'The grill smokes when it is on.', p_category, p_priority, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.assign(p_id text, p_job text, p_tech text default 'ea002', p_due date default null,
                               p_actor text default 'ea001', p_priority text default 'high')
returns void language sql as $f$
  select erp.assign_maintenance_job(pg_temp.u(p_id), pg_temp.u(p_job), pg_temp.u(p_tech), p_priority,
                                    coalesce(p_due, pg_temp.today(2)), null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.work(p_id text, p_job text, p_kind text, p_actor text default 'ea002',
                             p_resolution text default 'Cleaned the burner.')
returns void language sql as $f$
  select erp.work_maintenance_job(pg_temp.u(p_id), pg_temp.u(p_job), p_kind, p_resolution, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.decide(p_id text, p_job text, p_kind text, p_actor text default 'ea001',
                               p_due date default null, p_reason text default 'testing')
returns void language sql as $f$
  select erp.decide_maintenance_job(pg_temp.u(p_id), pg_temp.u(p_job), p_kind, p_due, p_reason, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.state(p_job text) returns text language sql stable as $f$
  select coalesce((select state from erp.maintenance_job where maintenance_job_id = pg_temp.u(p_job)), 'none')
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

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('maintenance_job_decision', 'maintenance_job')),
  0::bigint, 'the runtime holds no privilege on the two tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.report_maintenance_job(uuid, uuid, uuid, text, text, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.assign_maintenance_job(uuid, uuid, uuid, text, date, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.work_maintenance_job(uuid, uuid, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.decide_maintenance_job(uuid, uuid, text, date, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_maintenance_job(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.maintenance_job_rows(uuid, uuid, text, bigint, integer)', 'execute')
          and not has_function_privilege('erp_app', 'erp.lock_maintenance_job(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.maintenance_job_is_fixed()', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is((select string_agg(role_key || ':' || capability_key || ':' || action, ',' order by role_key, capability_key, action)
             from erp.role_permission
            where capability_key like 'maintenance.%' and role_key in ('administrator', 'maintenance_supervisor', 'technician')),
  'administrator:maintenance.jobs:approve,administrator:maintenance.jobs:read,administrator:maintenance.jobs:write,'
  'maintenance_supervisor:maintenance.jobs:approve,maintenance_supervisor:maintenance.jobs:read,'
  'maintenance_supervisor:maintenance.jobs:write,technician:maintenance.work:read,technician:maintenance.work:write',
  'the migration grants the administrator and the supervisor the jobs, and the technician only their work');
select is((select string_agg(name_en, ', ' order by role_key) from erp.role
            where role_key in ('maintenance_supervisor', 'technician')),
  'Maintenance supervisor, Technician', 'the supervisor and the technician are roles of their own (ADR-0110 §2)');
select is((select count(*) from erp.capability_decision where capability_key like 'maintenance.%'
            and decision_id not in (pg_temp.u('ea021'), pg_temp.u('ea022'))), 0::bigint,
  'nothing but the suites'' seed opens maintenance: a real database keeps it hidden');

-- ---------------------------------------------------------------------------
-- Reporting a problem
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select state || ' ' || priority || ' ' || title || ' ' || category from erp.maintenance_job
                           where maintenance_job_id = pg_temp.u('ea151')$$,
  $$select pg_temp.report('ea101', 'ea151')$$),
  'reported normal Grill smokes equipment', 'a cashier reports a problem at their own branch, its title trimmed');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151', '402')$$),
  '23001 -', 'CONTROL: and not at another branch (IAM-006)');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151', '401', '907')$$),
  '23001 -', 'the accountant holds nothing here, and reports nothing');
select is(pg_temp.after($$select facility_id::text from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea151')$$,
  $$select pg_temp.report('ea101', 'ea151', '403', '904')$$),
  pg_temp.u('403')::text, 'the warehouse manager reports at the warehouse');
select is(pg_temp.refusal($$select erp.report_maintenance_job(pg_temp.u('ea101'), pg_temp.u('ea151'), null, 'x', 'y',
                                                              'other', 'low', pg_temp.u('904'), now())$$),
  '23502 maintenance_job_facility_is_named', 'a problem names where it is: never organisation-wide');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151', '401', '901', 'roof')$$),
  '23514 maintenance_job_category_is_known', 'its kind is one of the eight');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151', '401', '901', 'other', 'critical')$$),
  '23514 maintenance_job_priority_is_known', 'its priority is low, normal, high or urgent');
select is(pg_temp.refusal($$select erp.report_maintenance_job(pg_temp.u('ea101'), pg_temp.u('ea151'), pg_temp.u('401'),
                                                              '  ', 'y', 'other', 'low', pg_temp.u('901'), now())$$),
  '23514 maintenance_job_title_is_canonical', 'a problem has a title');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151')$$, $$select pg_temp.report('ea101', 'ea152')$$),
  '23505 maintenance_job_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.report('ea101', 'ea151')$$, $$select pg_temp.report('ea102', 'ea151')$$),
  '23505 maintenance_job_reported_once', 'a job is reported once');

-- ---------------------------------------------------------------------------
-- Assigning
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select state || ' ' || priority || ' ' || technician_id || ' ' || due_on from erp.maintenance_job
                           where maintenance_job_id = pg_temp.u('ea051')$$,
  $$select pg_temp.assign('ea101', 'ea051')$$),
  'assigned high ' || pg_temp.u('ea002') || ' ' || pg_temp.today(2), 'the supervisor gives a job a technician, a priority and a day');
select is(pg_temp.refusal($$select pg_temp.assign('ea101', 'ea051', 'ea002', null, '904')$$),
  '23001 -', 'CONTROL: a manager who reports problems gives no job to anyone');
select is(pg_temp.refusal($$select pg_temp.assign('ea101', 'ea051', '904')$$),
  '23001 maintenance_job_technician_may_work_there', 'a job is given only to a technician');
select is(pg_temp.refusal($$select pg_temp.assign('ea101', 'ea051', 'ea002', pg_temp.today(-1))$$),
  '23514 maintenance_job_due_on_is_stated', 'and is not due before today');
select is(pg_temp.after($$select technician_id::text from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea052')$$,
  $$select pg_temp.assign('ea101', 'ea052', 'ea003')$$),
  pg_temp.u('ea003')::text, 'a job given out is given again to another technician');
select is(pg_temp.refusal($$select pg_temp.assign('ea101', 'ea052', 'ea002', date '2026-10-05')$$),
  '23514 maintenance_job_due_on_is_stated', 'its new day is not in the past either');

-- ---------------------------------------------------------------------------
-- The technician's work
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select state from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea052')$$,
  $$select pg_temp.work('ea101', 'ea052', 'job_started')$$),
  'in_progress', 'the technician it is given to starts it');
select is(pg_temp.refusal($$select pg_temp.work('ea101', 'ea052', 'job_started', 'ea003')$$),
  'P0002 maintenance_job_exists', 'CONTROL: another technician is answered as if it did not exist (IAM-006)');
select is(pg_temp.refusal($$select pg_temp.work('ea101', 'ea052', 'job_done', 'ea002', '  ')$$),
  '23514 maintenance_job_resolution_is_stated', 'a job marked done says what was done');
select is(pg_temp.after($$select state || ' ' || done_by || ' ' || resolution from erp.maintenance_job
                           where maintenance_job_id = pg_temp.u('ea052')$$,
  $$select pg_temp.work('ea101', 'ea052', 'job_done')$$),
  'done ' || pg_temp.u('ea002') || ' Cleaned the burner.', 'and is marked done straight from assigned');
select is(pg_temp.refusal($$select pg_temp.work('ea101', 'ea051', 'job_started')$$),
  'P0002 maintenance_job_exists', 'a job given to nobody is nobody''s to start');

-- ---------------------------------------------------------------------------
-- Closing, sending back, cancelling
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.state('ea052')$$,
  $$select pg_temp.work('ea101', 'ea052', 'job_done')$$, $$select pg_temp.decide('ea102', 'ea052', 'job_closed', 'ea001', null, null)$$),
  'closed', 'the supervisor closes a job done, without a word');
select is(pg_temp.refusal($$select pg_temp.decide('ea102', 'ea052', 'job_closed')$$),
  '23001 maintenance_job_not_done', 'only a done job is closed');
select is(pg_temp.refusal(
  $$insert into erp.role_permission (role_key, capability_key, action) values ('administrator', 'maintenance.work', 'write')$$,
  $$select pg_temp.assign('ea101', 'ea051', '900', null, 'ea001')$$,
  $$select pg_temp.work('ea102', 'ea051', 'job_done', '900')$$,
  $$select pg_temp.decide('ea103', 'ea051', 'job_closed', '900')$$),
  '23001 maintenance_job_self_close', 'CONTROL: whoever did the job does not close it, the administrator included');
select is(pg_temp.after($$select state || ' ' || due_on || ' ' || technician_id from erp.maintenance_job
                           where maintenance_job_id = pg_temp.u('ea052')$$,
  $$select pg_temp.work('ea101', 'ea052', 'job_done')$$,
  $$select pg_temp.decide('ea102', 'ea052', 'job_reopened', 'ea001', pg_temp.today(1), 'Still leaking.')$$),
  'assigned ' || pg_temp.today(1) || ' ' || pg_temp.u('ea002'), 'a job not fixed goes back to its technician, by a new day');
select is(pg_temp.refusal($$select pg_temp.work('ea101', 'ea052', 'job_done')$$,
  $$select pg_temp.decide('ea102', 'ea052', 'job_reopened', 'ea001', pg_temp.today(1), ' ')$$),
  '23514 maintenance_job_reason_is_stated', 'saying why');
select is(pg_temp.after($$select pg_temp.state('ea051')$$, $$select pg_temp.decide('ea101', 'ea051', 'job_cancelled')$$),
  'cancelled', 'a waiting job is cancelled, with a reason');
select is(pg_temp.refusal($$select pg_temp.decide('ea101', 'ea051', 'job_cancelled', 'ea001', null, null)$$),
  '23514 maintenance_job_reason_is_stated', 'never without one');
select is(pg_temp.refusal($$select pg_temp.decide('ea101', 'ea051', 'job_cancelled')$$,
  $$select pg_temp.assign('ea102', 'ea051')$$),
  '23001 maintenance_job_not_assignable', 'a cancelled job is final');
select is(pg_temp.refusal($$select pg_temp.decide('ea101', 'ea051', 'job_cancelled', '904')$$),
  '23001 -', 'only the supervisor cancels');

-- ---------------------------------------------------------------------------
-- Reading (IAM-006)
-- ---------------------------------------------------------------------------

select is((select string_agg(title, ',' order by job_no) from erp.maintenance_jobs(pg_temp.u('901'), pg_temp.u('401'), null, null, 50)),
  'Fryer two does not heat', 'a cashier reads the jobs at their branch');
select is(pg_temp.refusal($$select * from erp.maintenance_jobs(pg_temp.u('901'), pg_temp.u('403'), null, null, 50)$$),
  '23001 -', 'CONTROL: and not the warehouse''s');
select is(pg_temp.refusal($$select * from erp.maintenance_jobs(pg_temp.u('901'), null, null, null, 50)$$),
  '23001 -', 'nor every facility''s');
select is((select count(*) from erp.maintenance_jobs(pg_temp.u('ea001'), null, null, null, 50)), 2::bigint,
  'the supervisor reads every facility''s');
select is((select string_agg(title || ' ' || overdue, ',') from erp.maintenance_jobs(pg_temp.u('ea001'), null, 'assigned', null, 50)),
  'Chiller door seal torn true', 'a job past its day is overdue');
select is((select string_agg(title, ',') from erp.my_maintenance_jobs(pg_temp.u('ea002'), null, null, 50)),
  'Chiller door seal torn', 'a technician reads the jobs given to them');
select is((select count(*) from erp.my_maintenance_jobs(pg_temp.u('ea003'), null, null, 50)), 0::bigint,
  'CONTROL: and no one else''s');
select is(pg_temp.refusal($$select * from erp.maintenance_jobs(pg_temp.u('ea002'), null, null, null, 50)$$),
  '23001 -', 'a technician holds no list of every job');
select is((select title || ' ' || jsonb_array_length(history) from erp.get_maintenance_job(pg_temp.u('ea002'), pg_temp.u('ea052'))),
  'Chiller door seal torn 2', 'the technician opens their job, with its history');
select is(pg_temp.refusal($$select * from erp.get_maintenance_job(pg_temp.u('ea003'), pg_temp.u('ea052'))$$),
  'P0002 maintenance_job_exists', 'CONTROL: another technician is told it does not exist');
select is(pg_temp.refusal($$select * from erp.get_maintenance_job(pg_temp.u('903'), pg_temp.u('ea051'))$$),
  '23001 -', 'a cashier at another branch is refused');
select is((select string_agg(employee_number || ':' || open_jobs, ',' order by employee_number)
             from erp.maintenance_technicians(pg_temp.u('ea001'))),
  '1101:1,1102:0', 'the supervisor sees who may take a job, and how many each has open');

-- ---------------------------------------------------------------------------
-- Records are records
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.maintenance_job set title = 'Other' where maintenance_job_id = pg_temp.u('ea051')$$),
  '23001 maintenance_job_fixed', 'CONTROL: a job is fixed as reported, by the owner too');
select is(pg_temp.refusal($$update erp.maintenance_job set state = 'closed' where maintenance_job_id = pg_temp.u('ea051')$$),
  '23001 maintenance_job_state_moves_forward', 'its state moves only along its way');
select is(pg_temp.refusal($$delete from erp.maintenance_job$$),
  '23001 maintenance_job_never_deleted', 'and it is never deleted');

select * from finish();
rollback;

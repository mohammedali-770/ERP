-- pgTAP · preventive maintenance schedules: repeating work that raises its job when it falls due
--
-- 0102 is Wave 8's second record (gap 28): the maintenance supervisor sets a schedule at one
-- facility — how often, how many days ahead its job is raised, and when it next falls due — and
-- when that day comes within its lead days, the next read of maintenance raises one job,
-- reported by whoever set the schedule and waiting to be given out (owner, 2026-12-17). Nothing
-- runs on a timer. A missed year raises one job, not four (ADR-0111). Cases marked CONTROL are
-- why the suite exists.
--
-- ORDER MATTERS, as in 1000: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0091): …ea071, the WH-001 chiller every 90 days, 7 days ahead, set by the supervisor
-- (…ea081), next due 2099-01-01 so no read raises it.
--
-- Who: the maintenance supervisor (…ea001); technician one (…ea002); the cashier at BR-001
-- (…0901), who reads jobs at their own branch; the warehouse manager (…0904), who reads and
-- reports organisation-wide but approves nothing; the accountant (…0907), who holds nothing here.
--
-- Fixture ids are …0ea3NN, a range no seed row and no other suite uses.

begin;
select plan(48);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.set(p_id text, p_schedule text, p_expected text default null, p_facility text default '401',
                            p_every integer default 30, p_lead integer default 0, p_due date default null,
                            p_actor text default 'ea001', p_title text default ' Clean the fryers ',
                            p_category text default 'equipment')
returns void language sql as $f$
  select erp.set_maintenance_schedule(pg_temp.u(p_id), pg_temp.u(p_schedule), pg_temp.u(p_facility), p_title,
                                      'Drain, scrub and refill both fryers.', p_category, 'normal', p_every, p_lead,
                                      coalesce(p_due, pg_temp.today(10)), pg_temp.u(p_expected), null,
                                      pg_temp.u(p_actor), now())
$f$;

create function pg_temp.retire(p_id text, p_schedule text, p_expected text, p_reason text default 'Fryers replaced.',
                               p_actor text default 'ea001')
returns void language sql as $f$
  select erp.retire_maintenance_schedule(pg_temp.u(p_id), pg_temp.u(p_schedule), pg_temp.u(p_expected), p_reason,
                                         pg_temp.u(p_actor), now())
$f$;

-- Every job a schedule raised, by a read of the supervisor's job list.
create function pg_temp.read_jobs() returns void language sql as $f$
  select count(*) from erp.maintenance_jobs(pg_temp.u('ea001'), null, null, null, 50)
$f$;

create function pg_temp.raised(p_schedule text) returns bigint language sql stable as $f$
  select count(*) from erp.maintenance_schedule_decision
   where maintenance_schedule_id = pg_temp.u(p_schedule) and kind = 'schedule_raised'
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

-- ---------------------------------------------------------------------------
-- Setting a schedule
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select title || ' ' || every_days || ' ' || lead_days || ' ' || next_due || ' ' || status || ' ' || set_by
                            from erp.maintenance_schedule where maintenance_schedule_id = pg_temp.u('ea351')$$,
  $$select pg_temp.set('ea301', 'ea351')$$),
  'Clean the fryers 30 0 ' || pg_temp.today(10) || ' active ' || pg_temp.u('ea001'),
  'the supervisor sets a schedule at a branch, its title trimmed');
select is(pg_temp.after($$select kind || ' ' || as_of_decision_id from erp.maintenance_schedule s
                            join erp.maintenance_schedule_decision d on d.decision_id = s.as_of_decision_id
                           where s.maintenance_schedule_id = pg_temp.u('ea351')$$,
  $$select pg_temp.set('ea301', 'ea351')$$),
  'schedule_set ' || pg_temp.u('ea301'), 'the schedule is stamped by the decision that set it');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351')$$, $$select pg_temp.set('ea301', 'ea351', 'ea301')$$),
  '23505 maintenance_schedule_decision_pkey', 'a retry of a recorded decision is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', 'ea081')$$),
  '23001 maintenance_schedule_stale', 'CONTROL: a first setting that says it read a schedule is stale');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351')$$, $$select pg_temp.set('ea302', 'ea351')$$),
  '23001 maintenance_schedule_stale', 'CONTROL: two first settings of one schedule: the second is stale');
select is(pg_temp.after($$select every_days || ' ' || next_due || ' ' || as_of_decision_id from erp.maintenance_schedule
                           where maintenance_schedule_id = pg_temp.u('ea351')$$,
  $$select pg_temp.set('ea301', 'ea351')$$, $$select pg_temp.set('ea302', 'ea351', 'ea301', p_every => 14, p_due => pg_temp.today(3))$$),
  '14 ' || pg_temp.today(3) || ' ' || pg_temp.u('ea302'), 'a change against the decision read moves the schedule');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351')$$, $$select pg_temp.set('ea302', 'ea351', 'ea301', '402')$$),
  '23001 maintenance_schedule_fixed', 'a schedule stays at its facility');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_actor => '904')$$),
  '23001 -', 'CONTROL: the warehouse manager reads and reports, and sets no schedule');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_actor => 'ea002')$$),
  '23001 -', 'nor does a technician');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_actor => '907')$$),
  '23001 -', 'nor the accountant');
select is(pg_temp.refusal($$select erp.set_maintenance_schedule(pg_temp.u('ea301'), pg_temp.u('ea351'), null, 'x', 'y',
                              'equipment', 'normal', 30, 0, pg_temp.today(), null, null, pg_temp.u('ea001'), now())$$),
  '23502 maintenance_schedule_facility_is_named', 'a schedule names its facility: none is not organisation-wide');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_every => 7, p_lead => 7)$$),
  '23514 maintenance_schedule_lead_days_in_range', 'a job is raised fewer days ahead than the schedule repeats');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_every => 0)$$),
  '23514 maintenance_schedule_every_days_in_range', 'a schedule repeats every day at least');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today(-1))$$),
  '23514 maintenance_schedule_next_due_is_stated', 'a schedule next falls due today or later, never yesterday');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_title => '   ')$$),
  '23514 maintenance_schedule_title_is_canonical', 'a schedule has a title');
select is(pg_temp.refusal($$select pg_temp.set('ea301', 'ea351', p_category => 'garden')$$),
  '23514 maintenance_schedule_category_is_known', 'a category is one 0100 knows');

-- ---------------------------------------------------------------------------
-- Retiring
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select s.status || ' ' || d.reason from erp.maintenance_schedule s
                            join erp.maintenance_schedule_decision d on d.decision_id = s.as_of_decision_id
                           where s.maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$select pg_temp.retire('ea301', 'ea071', 'ea081')$$),
  'retired Fryers replaced.', 'the supervisor retires a schedule, saying why');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea071', 'ea081', '  ')$$),
  '23514 maintenance_job_reason_is_stated', 'a retirement states why');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea071', 'ea301')$$),
  '23001 maintenance_schedule_stale', 'a retirement against a decision not in force is stale');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea071', 'ea081')$$,
                          $$select pg_temp.set('ea302', 'ea071', 'ea301', '403')$$),
  '23001 maintenance_schedule_retired_is_final', 'CONTROL: a retired schedule is never set again');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea071', 'ea081', p_actor => '904')$$),
  '23001 -', 'the warehouse manager retires nothing');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea399', null)$$),
  'P0002 maintenance_schedule_exists', 'a schedule that does not exist is named so');

-- ---------------------------------------------------------------------------
-- The sweep: a schedule falling due raises its job when maintenance is read
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select j.state || ' ' || j.facility_id || ' ' || j.reported_by || ' ' || j.title || ' ' ||
                                 coalesce(j.technician_id::text, 'nobody')
                            from erp.maintenance_schedule_decision d
                            join erp.maintenance_job j on j.maintenance_job_id = d.maintenance_job_id
                           where d.maintenance_schedule_id = pg_temp.u('ea351') and d.kind = 'schedule_raised'$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today())$$, $$select pg_temp.read_jobs()$$),
  'reported ' || pg_temp.u('401') || ' ' || pg_temp.u('ea001') || ' Clean the fryers nobody',
  'a schedule due today raises one job at its facility, reported by whoever set it and given to nobody (Q3)');
select is(pg_temp.after($$select d.raised_for || ' ' || s.next_due || ' ' || (s.as_of_decision_id = d.decision_id)
                            from erp.maintenance_schedule s
                            join erp.maintenance_schedule_decision d on d.maintenance_schedule_id = s.maintenance_schedule_id
                           where s.maintenance_schedule_id = pg_temp.u('ea351') and d.kind = 'schedule_raised'$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today())$$, $$select pg_temp.read_jobs()$$),
  pg_temp.today() || ' ' || pg_temp.today(30) || ' true',
  'the raise says the day it was due for, and the schedule moves one period on');
select is(pg_temp.after($$select pg_temp.raised('ea351')::text$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today())$$, $$select pg_temp.read_jobs()$$,
  $$select pg_temp.read_jobs()$$, $$select count(*) from erp.maintenance_schedules(pg_temp.u('ea001'), null)$$),
  '1', 'CONTROL: reading again raises nothing more');
select is(pg_temp.after($$select pg_temp.raised('ea351')::text$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today(5), p_lead => 7)$$, $$select pg_temp.read_jobs()$$),
  '1', 'a schedule within its lead days raises its job ahead of the day');
select is(pg_temp.after($$select pg_temp.raised('ea351')::text$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today(5), p_lead => 3)$$, $$select pg_temp.read_jobs()$$),
  '0', 'CONTROL: and not before its lead days');
select is(pg_temp.after($$select pg_temp.raised('ea351') || ' ' || next_due from erp.maintenance_schedule
                           where maintenance_schedule_id = pg_temp.u('ea351')$$,
  $$select pg_temp.set('ea301', 'ea351', p_lead => 5, p_every => 6)$$,
  $$update erp.maintenance_schedule set next_due = pg_temp.today(-3) where maintenance_schedule_id = pg_temp.u('ea351')$$,
  $$select pg_temp.read_jobs()$$, $$select pg_temp.read_jobs()$$),
  '1 ' || pg_temp.today(9),
  'CONTROL: a late schedule whose next window is already open moves past it, so reading twice never raises it twice');
select is(pg_temp.after($$select pg_temp.raised('ea071') || ' ' || d.raised_for || ' ' || s.next_due
                            from erp.maintenance_schedule s
                            join erp.maintenance_schedule_decision d on d.maintenance_schedule_id = s.maintenance_schedule_id
                                                                    and d.kind = 'schedule_raised'
                           where s.maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$update erp.maintenance_schedule set next_due = pg_temp.today(-100) where maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$select pg_temp.read_jobs()$$),
  '1 ' || pg_temp.today(-100) || ' ' || pg_temp.today(80),
  'CONTROL: a schedule missed for 100 days raises one job for the day it was due, and moves to its next day past its window');
select is(pg_temp.after($$select pg_temp.raised('ea071')::text$$,
  $$update erp.maintenance_schedule set next_due = pg_temp.today(-1) where maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$select pg_temp.retire('ea301', 'ea071', 'ea081')$$, $$select pg_temp.read_jobs()$$),
  '0', 'a retired schedule raises nothing');
select is(pg_temp.after($$select pg_temp.raised('ea071')::text$$,
  $$update erp.maintenance_schedule set next_due = pg_temp.today(-1) where maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$select count(*) from erp.maintenance_jobs(pg_temp.u('ea001'), null, null, 9223372036854775807, 50)$$),
  '0', 'paging back through older jobs raises nothing');
select is(pg_temp.after($$select pg_temp.raised('ea071')::text$$,
  $$update erp.maintenance_schedule set next_due = pg_temp.today(-1) where maintenance_schedule_id = pg_temp.u('ea071')$$,
  $$select count(*) from erp.maintenance_schedules(pg_temp.u('901'), pg_temp.u('401'))$$),
  '1', 'any read of schedules sweeps every facility: a cashier reading their branch raises the warehouse''s job');
select is(pg_temp.after($$select j.state || ' ' || j.technician_id from erp.maintenance_schedule_decision d
                            join erp.maintenance_job j on j.maintenance_job_id = d.maintenance_job_id
                           where d.maintenance_schedule_id = pg_temp.u('ea351') and d.kind = 'schedule_raised'$$,
  $$select pg_temp.set('ea301', 'ea351', p_due => pg_temp.today())$$, $$select pg_temp.read_jobs()$$,
  $$select erp.assign_maintenance_job(pg_temp.u('ea302'),
      (select maintenance_job_id from erp.maintenance_schedule_decision where maintenance_schedule_id = pg_temp.u('ea351')
          and kind = 'schedule_raised'), pg_temp.u('ea002'), 'normal', pg_temp.today(1), null, pg_temp.u('ea001'), now())$$),
  'assigned ' || pg_temp.u('ea002'), 'a job a schedule raised is given out as any job is');
select ok(not has_function_privilege('erp_app', 'erp.sweep_maintenance_schedules()', 'execute'),
  'the runtime cannot call the sweep: only maintenance''s reads do');
select is((select provolatile::text from pg_proc where oid = 'erp.maintenance_jobs(uuid, uuid, text, bigint, integer)'::regprocedure),
  'v', '0100''s job list is volatile now, since it may raise a job');

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

select is((select string_agg(title, ',') from erp.maintenance_schedules(pg_temp.u('904'), null)),
  'Service chiller one', 'the warehouse manager reads every schedule organisation-wide');
select is((select count(*) from erp.maintenance_schedules(pg_temp.u('901'), pg_temp.u('401')))::integer,
  0, 'a cashier reads the schedules at their own branch, where there are none');
select is(pg_temp.refusal($$select * from erp.maintenance_schedules(pg_temp.u('901'), pg_temp.u('403'))$$),
  '23001 -', 'CONTROL: and not at the warehouse (IAM-006)');
select is(pg_temp.refusal($$select * from erp.maintenance_schedules(pg_temp.u('907'), null)$$),
  '23001 -', 'the accountant reads no schedule');
select is((select jsonb_array_length(history) || ' ' || (history -> 0 ->> 'kind')
             from erp.get_maintenance_schedule(pg_temp.u('ea001'), pg_temp.u('ea071'))),
  '1 schedule_set', 'one schedule is read with its history');
select is(pg_temp.after($$select (history -> 0 ->> 'title') || ' / ' || (history -> 1 ->> 'title') || ' ' || (history -> 1 ->> 'priority')
                            from erp.get_maintenance_schedule(pg_temp.u('ea001'), pg_temp.u('ea071'))$$,
  $$select erp.set_maintenance_schedule(pg_temp.u('ea301'), pg_temp.u('ea071'), pg_temp.u('403'), 'Service both chillers',
      'Coils and seals, both chillers.', 'refrigeration', 'high', 90, 7, pg_temp.today(30), pg_temp.u('ea081'), 'Second chiller added.',
      pg_temp.u('ea001'), now())$$),
  'Service chiller one / Service both chillers high', 'each decision in the history says the work as it then stood, so a change shows before and after');
select is(pg_temp.refusal($$select * from erp.get_maintenance_schedule(pg_temp.u('901'), pg_temp.u('ea071'))$$),
  '23001 -', 'CONTROL: a cashier cannot open the warehouse''s schedule');
select is(pg_temp.refusal($$select * from erp.get_maintenance_schedule(pg_temp.u('ea001'), pg_temp.u('ea399'))$$),
  'P0002 maintenance_schedule_exists', 'a schedule that does not exist is named so');

-- ---------------------------------------------------------------------------
-- Guards — bind the owner too
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$delete from erp.maintenance_schedule where maintenance_schedule_id = pg_temp.u('ea071')$$),
  '23001 maintenance_schedule_never_deleted', 'a schedule is never deleted');
select is(pg_temp.refusal($$update erp.maintenance_schedule set facility_id = pg_temp.u('401')
                             where maintenance_schedule_id = pg_temp.u('ea071')$$),
  '23001 maintenance_schedule_fixed', 'a schedule never moves facility, even by the owner');
select is(pg_temp.refusal($$select pg_temp.retire('ea301', 'ea071', 'ea081')$$,
                          $$update erp.maintenance_schedule set status = 'active' where maintenance_schedule_id = pg_temp.u('ea071')$$),
  '23001 maintenance_schedule_retired_is_final', 'a retired schedule stays retired, even for the owner');
select is(pg_temp.refusal($$truncate erp.maintenance_schedule$$),
  '23001 -', 'the schedules are never truncated');
select is(pg_temp.refusal($$delete from erp.maintenance_schedule_decision$$),
  '23001 -', 'the decision log is append-only');

select * from finish();
rollback;

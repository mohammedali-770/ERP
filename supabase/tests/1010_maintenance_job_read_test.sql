-- pgTAP · maintenance jobs: a job given to nobody is shown to no technician (0101)
--
-- 0100's erp.get_maintenance_job() answered a job with no technician to any technician, since
-- NULL = actor is NULL and `if not NULL` never refused (found in review of PR #148). Cases marked
-- CONTROL are why the suite exists.
--
-- The seed (0091): …ea051 reported at BR-001 and given to nobody; …ea052 given to technician
-- one (…ea002). Technician two (…ea003) holds maintenance.work and no maintenance.jobs read.
--
-- Fixture ids are …0ea2NN, a range no seed row and no other suite uses.

begin;
select plan(5);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.refusal(p_sql text) returns text language plpgsql as $f$
declare
  v_state text;
  v_constraint text;
begin
  execute p_sql;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end;
$f$;

select is(pg_temp.refusal($$select * from erp.get_maintenance_job(pg_temp.u('ea003'), pg_temp.u('ea051'))$$),
  'P0002 maintenance_job_exists', 'CONTROL: a technician is told a job given to nobody does not exist');
select is(pg_temp.refusal($$select * from erp.get_maintenance_job(pg_temp.u('ea002'), pg_temp.u('ea051'))$$),
  'P0002 maintenance_job_exists', 'nor the technician who has other jobs');

-- Cancelled before it was given out: still nobody's.
-- Literal ids: db:fixtures runs a lives_ok's statement on its own, where pg_temp.u() is not.
select lives_ok($$select erp.decide_maintenance_job('01936f00-0000-7000-8000-0000000ea201', '01936f00-0000-7000-8000-0000000ea051',
                    'job_cancelled', null, 'Duplicate report.', '01936f00-0000-7000-8000-0000000ea001', now())$$,
  'the supervisor cancels the waiting job');
select is(pg_temp.refusal($$select * from erp.get_maintenance_job(pg_temp.u('ea003'), pg_temp.u('ea051'))$$),
  'P0002 maintenance_job_exists', 'CONTROL: and a technician still cannot open it');

select is((select title from erp.get_maintenance_job(pg_temp.u('ea002'), pg_temp.u('ea052'))),
  'Chiller door seal torn', 'the technician still opens the job given to them');

select * from finish();
rollback;

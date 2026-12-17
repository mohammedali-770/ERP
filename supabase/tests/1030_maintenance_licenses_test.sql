-- pgTAP · licenses: what a facility must hold, when it runs out, and its renewal raised as a job
--
-- 0103 is Wave 8's gap 29: the maintenance supervisor records a license at a facility — its kind,
-- number, issuer and the day it runs out — and some days before that day the next read of
-- maintenance raises its renewal as a job, once per expiry, as a due schedule raises its job
-- (ADR-0111, ADR-0112). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1020: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea072, BR-001's civil defence certificate, renewal raised 30 days ahead
-- (…ea082), running out on 2099-06-30.
--
-- Who: the supervisor (…ea001); the BR-001 cashier (…0901); the warehouse manager (…0904); the
-- accountant (…0907).
--
-- Fixture ids are …0ea4NN, a range no seed row and no other suite uses.

begin;
select plan(35);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  -- A whole uuid passes as it is: a case reads a stamp from the projection.
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.set(p_id text, p_license text, p_expected text default null, p_facility text default '401',
                            p_expires date default null, p_lead integer default 30, p_actor text default 'ea001',
                            p_title text default ' Trade license ', p_issued date default null, p_kind text default 'trade',
                            p_number text default ' TL-77 ')
returns void language sql as $f$
  select erp.set_maintenance_license(pg_temp.u(p_id), pg_temp.u(p_license), pg_temp.u(p_facility), p_kind, p_title, p_number,
                                     'Municipality', p_issued, coalesce(p_expires, pg_temp.today(200)), p_lead,
                                     pg_temp.u(p_expected), null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.retire(p_id text, p_license text, p_expected text, p_reason text default 'Branch moved.',
                               p_actor text default 'ea001')
returns void language sql as $f$
  select erp.retire_maintenance_license(pg_temp.u(p_id), pg_temp.u(p_license), pg_temp.u(p_expected), p_reason,
                                        pg_temp.u(p_actor), now())
$f$;

create function pg_temp.read() returns void language sql as $f$
  select count(*) from erp.maintenance_licenses(pg_temp.u('ea001'), null)
$f$;

create function pg_temp.raised(p_license text) returns bigint language sql stable as $f$
  select count(*) from erp.maintenance_license_decision
   where maintenance_license_id = pg_temp.u(p_license) and kind = 'license_renewal_raised'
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
-- Recording a license
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select title || ' ' || license_number || ' ' || license_kind || ' ' || expires_on || ' ' || status
                            from erp.maintenance_license where maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451')$$),
  'Trade license TL-77 trade ' || pg_temp.today(200) || ' active', 'the supervisor records a license at a branch, trimmed');
select is(pg_temp.after($$select coalesce(license_number, 'none') from erp.maintenance_license where maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451', p_number => '  ')$$),
  'none', 'a blank number is no number');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451')$$, $$select pg_temp.set('ea401', 'ea451', 'ea401')$$),
  '23505 maintenance_license_decision_pkey', 'a retry of a recorded decision is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', 'ea082')$$),
  '23001 maintenance_license_stale', 'CONTROL: a first record that says it read a license is stale');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451')$$, $$select pg_temp.set('ea402', 'ea451')$$),
  '23001 maintenance_license_stale', 'two first records of one license: the second is stale');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea072', 'ea082', '403')$$),
  '23001 maintenance_license_fixed', 'a license stays at its facility');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_actor => '904')$$),
  '23001 -', 'CONTROL: the warehouse manager records no license');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_actor => '901')$$),
  '23001 -', 'nor does a cashier');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_facility => null)$$),
  '23502 maintenance_license_facility_is_named', 'a license names its facility');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_kind => 'visa')$$),
  '23514 maintenance_license_kind_is_known', 'a kind 0103 knows');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_title => ' ')$$),
  '23514 maintenance_license_title_is_canonical', 'a license has a title');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_number => repeat('9', 65))$$),
  '23514 maintenance_license_number_is_canonical', 'a number is at most 64 characters');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_issued => pg_temp.today(1))$$),
  '23514 maintenance_license_issued_before_expiry', 'a license is not issued after today');
select is(pg_temp.refusal($$select pg_temp.set('ea401', 'ea451', p_lead => 366)$$),
  '23514 maintenance_license_renew_lead_days_in_range', 'a renewal is raised at most 365 days ahead');

-- ---------------------------------------------------------------------------
-- The renewal: raised once per expiry when maintenance is read
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select j.state || ' ' || j.priority || ' ' || j.facility_id || ' ' || j.reported_by || ' ' || j.title || ' ' ||
                                 coalesce(j.technician_id::text, 'nobody')
                            from erp.maintenance_license l join erp.maintenance_job j on j.maintenance_job_id = l.renewal_job_id
                           where l.maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$),
  'reported high ' || pg_temp.u('401') || ' ' || pg_temp.u('ea001') || ' Renew: Trade license nobody',
  'a license within its renewal days raises its renewal, reported by whoever set it and given to nobody');
select is(pg_temp.after($$select (select description from erp.maintenance_job where maintenance_job_id = l.renewal_job_id)
                            from erp.maintenance_license l where l.maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$),
  'Renew Trade license, number TL-77, issued by Municipality. It runs out on ' || pg_temp.today(20) || '.',
  'the renewal job says what, its number, its issuer and when it runs out');
select is(pg_temp.after($$select pg_temp.raised('ea451')::text$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$, $$select pg_temp.read()$$,
  $$select count(*) from erp.maintenance_jobs(pg_temp.u('ea001'), null, null, null, 50)$$),
  '1', 'CONTROL: reading again raises no second renewal for the same expiry');
select is(pg_temp.after($$select pg_temp.raised('ea451')::text$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(40))$$, $$select pg_temp.read()$$),
  '0', 'CONTROL: and none before its renewal days');
select is(pg_temp.after($$select (select priority from erp.maintenance_job where maintenance_job_id = l.renewal_job_id)
                            from erp.maintenance_license l where l.maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(-3))$$, $$select pg_temp.read()$$),
  'urgent', 'a license already run out is recorded, and its renewal is urgent');
select is(pg_temp.after($$select pg_temp.raised('ea451') || ' ' || l.renewal_raised_for || ' ' || l.expires_on
                            from erp.maintenance_license l where l.maintenance_license_id = pg_temp.u('ea451')$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$,
  $$select pg_temp.set('ea402', 'ea451', (select as_of_decision_id::text from erp.maintenance_license
                                           where maintenance_license_id = pg_temp.u('ea451')), p_expires => pg_temp.today(385))$$,
  $$select pg_temp.read()$$),
  '1 ' || pg_temp.today(20) || ' ' || pg_temp.today(385),
  'renewed with its new expiry, it raises nothing until that expiry''s days come');
select is(pg_temp.after($$select pg_temp.raised('ea451')::text$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$,
  $$select pg_temp.set('ea402', 'ea451', (select as_of_decision_id::text from erp.maintenance_license
                                           where maintenance_license_id = pg_temp.u('ea451')), p_expires => pg_temp.today(25))$$,
  $$select pg_temp.read()$$),
  '2', 'and a new expiry within its days raises its own renewal');
select is(pg_temp.after($$select pg_temp.raised('ea451') || ' ' || (select count(*) from erp.maintenance_licenses(pg_temp.u('ea001'), null))$$,
  $$select pg_temp.set('ea401', 'ea451', p_expires => pg_temp.today(20))$$, $$select pg_temp.read()$$,
  $$select pg_temp.set('ea402', 'ea451', (select as_of_decision_id::text from erp.maintenance_license
                                           where maintenance_license_id = pg_temp.u('ea451')), p_expires => pg_temp.today(25))$$,
  $$select pg_temp.read()$$,
  $$select pg_temp.set('ea403', 'ea451', (select as_of_decision_id::text from erp.maintenance_license
                                           where maintenance_license_id = pg_temp.u('ea451')), p_expires => pg_temp.today(20))$$,
  $$select pg_temp.read()$$),
  '2 2', 'CONTROL: an expiry moved back to one already raised raises nothing again, and every read still answers');
select is(pg_temp.after($$select pg_temp.raised('ea072')::text$$,
  $$update erp.maintenance_license set expires_on = pg_temp.today(5) where maintenance_license_id = pg_temp.u('ea072')$$,
  $$select pg_temp.retire('ea401', 'ea072', 'ea082')$$, $$select pg_temp.read()$$),
  '0', 'a retired license raises nothing');
select is(pg_temp.after($$select pg_temp.raised('ea072')::text$$,
  $$update erp.maintenance_license set expires_on = pg_temp.today(5) where maintenance_license_id = pg_temp.u('ea072')$$,
  $$select count(*) from erp.maintenance_jobs(pg_temp.u('ea001'), null, null, null, 50)$$),
  '1', 'any maintenance read raises a renewal, the job list''s included');
select is(pg_temp.after($$select pg_temp.raised('ea072') || ' ' || pg_temp.raised('ea351')$$,
  $$update erp.maintenance_license set expires_on = pg_temp.today(5) where maintenance_license_id = pg_temp.u('ea072')$$,
  $$select erp.set_maintenance_schedule(pg_temp.u('ea403'), pg_temp.u('ea351'), pg_temp.u('401'), 'Clean the hood',
      'Degrease the hood.', 'equipment', 'normal', 30, 0, pg_temp.today(), null, null, pg_temp.u('ea001'), now())$$,
  $$select pg_temp.read()$$),
  '1 0', 'one sweep raises renewals and schedules alike (schedules are counted by 1020''s helper, not this one)');
select is((select count(*) from erp.maintenance_schedule_decision where kind = 'schedule_raised')::integer, 0,
  'and every case rolled back');

-- ---------------------------------------------------------------------------
-- Retiring
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select l.status || ' ' || d.reason from erp.maintenance_license l
                            join erp.maintenance_license_decision d on d.decision_id = l.as_of_decision_id
                           where l.maintenance_license_id = pg_temp.u('ea072')$$,
  $$select pg_temp.retire('ea401', 'ea072', 'ea082')$$),
  'retired Branch moved.', 'the supervisor retires a license, saying why');
select is(pg_temp.refusal($$select pg_temp.retire('ea401', 'ea072', 'ea082', ' ')$$),
  '23514 maintenance_job_reason_is_stated', 'a retirement states why');
select is(pg_temp.refusal($$select pg_temp.retire('ea401', 'ea072', 'ea082')$$,
                          $$select pg_temp.set('ea402', 'ea072', 'ea401')$$),
  '23001 maintenance_license_retired_is_final', 'CONTROL: a retired license is never set again');

-- ---------------------------------------------------------------------------
-- Reads and guards
-- ---------------------------------------------------------------------------

select is((select title || ' ' || expired from erp.maintenance_licenses(pg_temp.u('901'), pg_temp.u('401'))),
  'Civil defence certificate false', 'a cashier reads their branch''s licenses');
select is(pg_temp.refusal($$select * from erp.maintenance_licenses(pg_temp.u('901'), pg_temp.u('403'))$$),
  '23001 -', 'CONTROL: and not the warehouse''s (IAM-006)');
select is(pg_temp.refusal($$select * from erp.get_maintenance_license(pg_temp.u('907'), pg_temp.u('ea072'))$$),
  '23001 -', 'the accountant opens no license');
select is((select jsonb_array_length(history) || ' ' || (history -> 0 ->> 'license_number')
             from erp.get_maintenance_license(pg_temp.u('ea001'), pg_temp.u('ea072'))),
  '1 CD-0001', 'one license is read with its history, each entry the license as it then stood');
select is(pg_temp.refusal($$delete from erp.maintenance_license$$),
  '23001 maintenance_license_never_deleted', 'a license is never deleted, even by the owner');
select is(pg_temp.refusal($$update erp.maintenance_license_decision set title = 'x'$$),
  '23001 -', 'the decision log is append-only');

select * from finish();
rollback;

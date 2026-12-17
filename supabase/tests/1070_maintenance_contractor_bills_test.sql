-- pgTAP · contractor bills: an outside contractor's bill, recorded on the maintenance job
--
-- 0107 is Wave 8's gap 65. The owner chose (2026-12-17, Q2 and Q7): contractors do not sign in; the
-- supervisor records their bill on the job — contractor, number, day, amount and a copy — and the
-- accountant raises a payment request from it (built apart, with the payables module). A bill is
-- written once and voided with why (ADR-0115). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1060: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea051, BR-001's cold fryer, reported; …ea052, WH-001's chiller seal, given to
-- technician one (…ea002). Suppliers: SUP-LOCAL (…5103) active, SUP-OLD (…5104) retired.
--
-- Who: the supervisor (…ea001); technicians one and two (…ea002, …ea003); the BR-001 cashier
-- (…0901), who reads BR-001's jobs; the accountant (…0907).
--
-- Fixture ids are …0ea8NN, a range no seed row and no other suite uses.

begin;
select plan(25);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.bill(p_id text, p_job text default 'ea051', p_number text default ' INV-77 ',
                             p_amount bigint default 57500, p_supplier text default '5103',
                             p_actor text default 'ea001', p_type text default null, p_bytes bytea default null,
                             p_on date default null)
returns void language sql as $f$
  select erp.record_maintenance_bill(pg_temp.u(p_id), pg_temp.u(p_job), pg_temp.u(p_supplier), p_number,
                                     coalesce(p_on, erp.maintenance_today()), p_amount, ' Replaced the thermostat. ',
                                     p_type, p_bytes, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.void(p_id text, p_reason text default 'Entered twice.', p_actor text default 'ea001')
returns void language sql as $f$
  select erp.void_maintenance_bill(pg_temp.u(p_id), p_reason, pg_temp.u(p_actor), now())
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
-- Recording
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select bill_number || ' ' || number_key || ' ' || amount_minor || ' ' || work_done || ' '
                                 || facility_id::text
                            from erp.maintenance_contractor_bill where bill_id = pg_temp.u('ea801')$$,
  $$select pg_temp.bill('ea801')$$),
  'INV-77 inv77 57500 Replaced the thermostat. ' || pg_temp.u('401')::text,
  'the supervisor records a contractor''s bill on the job, trimmed, at the job''s facility');
select is(pg_temp.refusal($$select pg_temp.bill('ea802')$$, $$select pg_temp.bill('ea802')$$),
  '23505 maintenance_contractor_bill_pkey', 'a retry is answered on the bill''s own key');
select is(pg_temp.refusal($$select pg_temp.bill('ea803')$$, $$select pg_temp.bill('ea804', p_number => 'inv 77')$$),
  '23505 maintenance_bill_number_once', 'CONTROL: one contractor''s number is one standing bill, read as 0050 reads one');
select is(pg_temp.after($$select count(*)::text from erp.maintenance_contractor_bill where number_key = 'inv77'$$,
  $$select pg_temp.bill('ea805')$$, $$select pg_temp.void('ea805')$$, $$select pg_temp.bill('ea806', p_number => 'INV/77')$$),
  '2', 'once voided, the number may be recorded again');
select is(pg_temp.after($$select count(*)::text from erp.maintenance_contractor_bill where number_key = 'inv77'$$,
  $$select pg_temp.bill('ea807')$$, $$select pg_temp.bill('ea808', p_supplier => '5102')$$),
  '2', 'another contractor may use the same number');
select is(pg_temp.refusal($$select pg_temp.bill('ea809', p_supplier => '5104')$$),
  '23001 maintenance_bill_contractor_is_active', 'a retired supplier is no contractor');
select is(pg_temp.refusal($$select pg_temp.bill('ea810', p_amount => 0)$$),
  '23514 maintenance_bill_amount_is_positive', 'a bill is for more than nothing');
select is(pg_temp.refusal($$select pg_temp.bill('ea811', p_number => ' -/ ')$$),
  '23514 maintenance_bill_number_is_stated', 'a number has a letter or a digit');
select is(pg_temp.refusal($$select pg_temp.bill('ea812', p_on => erp.maintenance_today() + 1)$$),
  '23514 maintenance_bill_billed_on_is_stated', 'a bill is not dated after today');
select is(pg_temp.after($$select copy_type || ' ' || length(copy_sha256)
                            from erp.maintenance_contractor_bill where bill_id = pg_temp.u('ea813')$$,
  $$select pg_temp.bill('ea813', p_type => 'application/pdf', p_bytes => convert_to('%PDF-1.7 bill', 'UTF8'))$$),
  'application/pdf 64', 'a copy is kept with its hash');
select is(pg_temp.refusal($$select pg_temp.bill('ea814', p_type => 'image/png', p_bytes => convert_to('%PDF-1.7 bill', 'UTF8'))$$),
  '23514 maintenance_bill_copy_is_a_scan', 'CONTROL: a copy is what its bytes say');
select is(pg_temp.refusal($$select pg_temp.bill('ea815', p_type => 'application/pdf')$$),
  '23514 maintenance_bill_copy_is_a_scan', 'a type with no bytes is refused');

-- ---------------------------------------------------------------------------
-- Who, and to which job
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.bill('ea816', p_actor => 'ea002')$$),
  '23001 -', 'a technician records no bill');
select is(pg_temp.refusal($$select pg_temp.bill('ea817', p_actor => '901')$$),
  '23001 -', 'nor the cashier who reported the job');
select is(pg_temp.refusal($$select pg_temp.bill('ea818', p_actor => '907')$$),
  '23001 -', 'nor the accountant: the bill is the job''s (Q7)');
select is(pg_temp.refusal($$select pg_temp.bill('ea819', p_job => 'ea8ff')$$),
  'P0002 maintenance_job_exists', 'a job that does not exist is missing');
select is(pg_temp.refusal(
  $$select erp.decide_maintenance_job(pg_temp.u('ea820'), pg_temp.u('ea051'), 'job_cancelled', null, 'Reported twice.',
                                      pg_temp.u('ea001'), now())$$,
  $$select pg_temp.bill('ea821')$$),
  '23001 maintenance_bill_job_not_cancelled', 'a cancelled job takes no bill');

-- ---------------------------------------------------------------------------
-- Voiding and reading
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.bill('ea822')$$, $$select pg_temp.void('ea822')$$, $$select pg_temp.void('ea822')$$),
  '23505 maintenance_contractor_bill_void_pkey', 'a bill is voided once; a second is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.bill('ea823')$$, $$select pg_temp.void('ea823', p_reason => ' ')$$),
  '23514 maintenance_bill_void_reason_is_stated', 'a bill is voided saying why');
select is(pg_temp.after($$select supplier_code || ' ' || amount_minor || ' ' || voided || ' ' || coalesce(void_reason, '-')
                            from erp.maintenance_job_bills(pg_temp.u('901'), pg_temp.u('ea051'))$$,
  $$select pg_temp.bill('ea824')$$, $$select pg_temp.void('ea824')$$),
  'SUP-LOCAL 57500 true Entered twice.', 'the job''s readers read its bills, a voided one with why');
select is(pg_temp.refusal($$select pg_temp.bill('ea825', p_job => 'ea052')$$,
                          $$select * from erp.maintenance_job_bills(pg_temp.u('ea003'), pg_temp.u('ea052'))$$),
  'P0002 maintenance_job_exists', 'another technician''s job is missing');
select is(pg_temp.refusal($$select pg_temp.bill('ea829')$$,
  $$select erp.decide_capability(pg_temp.u('ea830'), 'maintenance.jobs', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  $$select * from erp.maintenance_job_bills(pg_temp.u('901'), pg_temp.u('ea051'))$$),
  '23001 -', 'CONTROL: hidden, maintenance shows a reader of jobs no bills either (CAP-P02)');
select is(pg_temp.after($$select convert_from(copy_content, 'UTF8') from erp.maintenance_bill_copy(pg_temp.u('ea002'), pg_temp.u('ea826'))$$,
  $$select pg_temp.bill('ea826', p_job => 'ea052', p_type => 'application/pdf', p_bytes => convert_to('%PDF-1.7 bill', 'UTF8'))$$),
  '%PDF-1.7 bill', 'the job''s technician opens its copy');
select is(pg_temp.refusal($$select pg_temp.bill('ea827')$$,
                          $$update erp.maintenance_contractor_bill set amount_minor = 1 where bill_id = pg_temp.u('ea827')$$),
  '23001 maintenance_bill_is_fixed', 'CONTROL: a bill is written once, even for the owner');
select is(pg_temp.refusal($$select pg_temp.bill('ea828')$$, $$select pg_temp.void('ea828')$$,
                          $$delete from erp.maintenance_contractor_bill_void$$),
  '23001 maintenance_bill_is_fixed', 'and so is its voiding');

select * from finish();
rollback;

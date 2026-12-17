-- pgTAP · spare parts: ordinary stock taken out for a maintenance job
--
-- 0106 is Wave 8's gap 31. The owner chose (2026-12-17, Q5) that spare parts are ordinary stock
-- items in the facility's own stock, and that using one on a job takes it out of that stock. A
-- part issued to a job is one stock adjustment out at the job's facility, posted through 0020's
-- seam as it stands, recorded by whoever keeps that stock and may read the job, linked to the job
-- once, and taken back by 0020's reversal (ADR-0114). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1040: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea052, WH-001's torn chiller seal, assigned to technician one (…ea002).
-- 0020's seed holds 100 kg of RM-RICE (pack …4225) at WH-001.
--
-- Who: the supervisor (…ea001), who holds no stock; technician one (…ea002); the BR-001 cashier
-- (…0901); the warehouse manager (…0904), who keeps WH-001's stock and reads its jobs; the
-- accountant (…0907).
--
-- Fixture ids are …0ea7NN, a range no seed row and no other suite uses.

begin;
select plan(21);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.issue(p_id text, p_job text default 'ea052', p_qty text default '2.5',
                              p_actor text default '904', p_unit text default '4225')
returns void language sql as $f$
  select erp.issue_maintenance_parts(pg_temp.u(p_id), pg_temp.u(p_job),
                                     jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u(p_unit),
                                                                          'quantity', p_qty, 'direction', 'in')),
                                     null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.on_hand() returns text language sql stable as $f$
  select trim_scale(b.on_hand)::text from erp.stock_balance b join erp.item_unit u on u.item_id = b.item_id
   where u.item_unit_id = pg_temp.u('4225') and b.facility_id = pg_temp.u('403')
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
-- Issuing
-- ---------------------------------------------------------------------------

select is(pg_temp.on_hand(), '100', 'WH-001 holds 100 kg before any part is issued');
select is(pg_temp.after($$select pg_temp.on_hand()$$, $$select pg_temp.issue('ea701')$$),
  '97.5', 'CONTROL: a part issued to a job is taken out of the facility''s stock');
select is(pg_temp.after($$select d.kind || ' ' || l.direction || ' ' || d.reason
                            from erp.stock_decision d join erp.stock_ledger l using (decision_id)
                           where d.decision_id = pg_temp.u('ea701')$$,
  $$select pg_temp.issue('ea701')$$),
  'adjustment out Used on maintenance job ' ||
    (select seq::text from erp.maintenance_job_decision where decision_id = pg_temp.u('ea062')),
  'it is one adjustment out, whatever direction a line says, naming the job');
select is(pg_temp.after($$select maintenance_job_id::text || ' ' || facility_id::text
                            from erp.maintenance_job_part where stock_decision_id = pg_temp.u('ea701')$$,
  $$select pg_temp.issue('ea701')$$),
  pg_temp.u('ea052')::text || ' ' || pg_temp.u('403')::text, 'the link names the job and its facility');
select is(pg_temp.refusal($$select pg_temp.issue('ea701')$$, $$select pg_temp.issue('ea701')$$),
  '23505 stock_decision_pkey', 'a retry is answered on stock_decision_pkey, as every stock write');
select is(pg_temp.refusal($$select pg_temp.issue('ea702', p_qty => '0')$$),
  '23514 stock_quantity_is_valid', 'a quantity is checked by 0020''s seam');
select is(pg_temp.refusal($$select erp.issue_maintenance_parts(pg_temp.u('ea703'), pg_temp.u('ea052'), '[]'::jsonb,
                                                                null, pg_temp.u('904'), now())$$),
  '23514 stock_lines_are_stated', 'parts issued name at least one line');
select is(pg_temp.refusal($$select pg_temp.issue('ea704', p_qty => '101')$$),
  '23001 stock_would_go_negative', 'a part the stock does not hold is refused, as 0020 refuses any');

-- ---------------------------------------------------------------------------
-- Who, and to which job
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.issue('ea705', p_actor => 'ea001')$$),
  '23001 -', 'the supervisor, who keeps no stock, does not issue a part');
select is(pg_temp.refusal($$select pg_temp.issue('ea706', p_actor => 'ea002')$$),
  '23001 -', 'nor does the technician: the storekeeper hands the part over (ADR-0114 §2)');
select is(pg_temp.refusal($$select pg_temp.issue('ea707', p_actor => '901')$$),
  '23001 -', 'nor a cashier at another facility');
select is(pg_temp.refusal($$select pg_temp.issue('ea708', p_actor => '907')$$),
  '23001 -', 'nor the accountant');
select is(pg_temp.refusal($$select pg_temp.issue('ea709', p_job => 'ea7ff')$$),
  'P0002 maintenance_job_exists', 'a job that does not exist is missing');
select is(pg_temp.refusal(
  $$select erp.decide_maintenance_job(pg_temp.u('ea711'), pg_temp.u('ea052'), 'job_cancelled', null, 'Replaced instead.',
                                      pg_temp.u('ea001'), now())$$,
  $$select pg_temp.issue('ea712')$$),
  '23001 maintenance_job_part_job_is_open', 'CONTROL: a cancelled job takes no part');

-- ---------------------------------------------------------------------------
-- Reading, and taking back
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select item_code || ' ' || unit_key || ' ' || quantity || ' ' || reversed
                            from erp.maintenance_job_parts(pg_temp.u('ea002'), pg_temp.u('ea052'))$$,
  $$select pg_temp.issue('ea713')$$),
  'RM-RICE kg 2.5 false', 'the job''s technician reads its parts');
select is(pg_temp.after($$select count(*)::text from erp.maintenance_job_parts(pg_temp.u('ea001'), pg_temp.u('ea052'))$$,
  $$select pg_temp.issue('ea714')$$, $$select pg_temp.issue('ea715', p_qty => '1')$$),
  '2', 'the supervisor reads every part issued');
select is(pg_temp.refusal($$select * from erp.maintenance_job_parts(pg_temp.u('ea003'), pg_temp.u('ea052'))$$),
  'P0002 maintenance_job_exists', 'another technician''s job is missing');
select is(pg_temp.refusal($$select pg_temp.issue('ea720')$$,
  $$select erp.decide_capability(pg_temp.u('ea721'), 'maintenance.jobs', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  $$select * from erp.maintenance_job_parts(pg_temp.u('904'), pg_temp.u('ea052'))$$),
  '23001 -', 'CONTROL: hidden, maintenance shows a reader of jobs no parts either (CAP-P02)');
select is(pg_temp.after($$select reversed::text || ' ' || pg_temp.on_hand()
                            from erp.maintenance_job_parts(pg_temp.u('ea001'), pg_temp.u('ea052'))$$,
  $$select pg_temp.issue('ea716')$$,
  $$select erp.reverse_stock_decision(pg_temp.u('ea717'), pg_temp.u('403'), pg_temp.u('ea716'), 'Not used.', null,
                                      pg_temp.u('904'), now())$$),
  'true 100', 'a part taken back by 0020''s reversal goes back into stock, and the list says so');
select is(pg_temp.refusal($$select pg_temp.issue('ea718')$$,
                          $$update erp.maintenance_job_part set maintenance_job_id = pg_temp.u('ea051')$$),
  '23001 maintenance_job_part_is_fixed', 'CONTROL: which job a part went to is written once, even for the owner');
select is(pg_temp.refusal($$select pg_temp.issue('ea719')$$, $$truncate erp.maintenance_job_part$$),
  '23001 maintenance_job_part_is_fixed', 'and never truncated');

select * from finish();
rollback;

-- pgTAP · branch stock, step 3b: usage between closing counts, day by day
--
-- 0075 (ADR-0080's step 3b addendum). W3-E, as the owner answered it on 2026-12-17: what a branch
-- used is worked out between closing counts, day by day; days with no closing count join the next
-- counted day. Refusals are asserted by the CONSTRAINT they name, through pg_temp.refusal(). Every
-- stateful case is rolled back.
--
-- The route that records a closing count reads the clock and closes only the last closed day
-- (0071, pgTAP 710), so this suite gives BR-002 (…0402) a closing time an hour before this run,
-- records the count before it as an ordinary count stated two hours before that close, and the
-- count after it as an ordinary count made now; each is entered in the closing count log as the
-- owner, as 0071's route would have. Between them, at BR-002: 5 kg of RM-CHK-BREAST (…4101, pack
-- …4201) adjusted in, 2 kg written off as expired, 1 kg sent to BR-001 (…0401), and seed order
-- …6403's 2 cartons of 10 kg delivered from WH-001 (…0403). Its worker is …0903. Fixture ids are
-- …0e75NN.

begin;
select plan(16);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only; db-fixtures never sees them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.l(p_unit text, p_qty text, p_dir text default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty)
         || case when p_dir is null then '{}'::jsonb else jsonb_build_object('direction', p_dir) end
$f$;

-- The moment BR-002 last closed, an hour before this run, to the minute.
create function pg_temp.hour_ago() returns timestamptz language sql stable as $f$
  select date_trunc('minute', now() - interval '1 hour')
$f$;

-- BR-002 given, as the owner, a closing time an hour before this run, in force for two days.
create function pg_temp.closes() returns void language sql as $f$
  insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
  values (pg_temp.u('e7501'), 'closing_set', pg_temp.u('402'), (pg_temp.hour_ago() at time zone 'Asia/Riyadh')::time(0),
          now() - interval '2 days', 'testing', pg_temp.u('900'), now() - interval '2 days');
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id)
  values (pg_temp.u('402'), (pg_temp.hour_ago() at time zone 'Asia/Riyadh')::time(0), pg_temp.u('e7501'));
$f$;

-- A count at BR-002, entered in the closing count log as the day it closed.
create function pg_temp.closing_count(p_id text, p_lines jsonb, p_at timestamptz default null) returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u('402'), p_at, p_lines, 'testing', pg_temp.u('903'), now());
  insert into erp.branch_closing_count_log (decision_id, facility_id, business_day, closes_at)
  select d.decision_id, d.facility_id, d.business_date, d.occurred_at from erp.stock_decision d where d.decision_id = pg_temp.u(p_id);
$f$;

-- The day before, closed by a count of 10 kg; then what moved; then today's close, by a count of
-- p_closing kg. p_reverse reverses the adjustment before the close.
create function pg_temp.two_counts(p_closing text default '25', p_reverse boolean default false, p_middle text default null)
returns void language plpgsql as $f$
begin
  perform pg_temp.closes();
  perform pg_temp.closing_count('e7502', jsonb_build_array(pg_temp.l('4201', '10')), pg_temp.hour_ago() - interval '2 hours');
  perform erp.record_stock_adjustment(pg_temp.u('e7503'), pg_temp.u('402'), 'adjustment', null,
                                      jsonb_build_array(pg_temp.l('4201', '5', 'in')), 'testing', null, pg_temp.u('903'), now());
  perform erp.record_stock_adjustment(pg_temp.u('e7504'), pg_temp.u('402'), 'expiry', null,
                                      jsonb_build_array(pg_temp.l('4201', '2')), 'testing', null, pg_temp.u('903'), now());
  perform erp.send_branch_transfer(pg_temp.u('e7505'), pg_temp.u('402'), pg_temp.u('401'),
                                   jsonb_build_array(pg_temp.l('4201', '1')), 'testing', pg_temp.u('903'), now());
  perform erp.dispatch_branch_order(pg_temp.u('e7506'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
  perform erp.receive_branch_order(pg_temp.u('e7507'), null, pg_temp.u('6403'),
    jsonb_build_array(jsonb_build_object('line_no', 1, 'short_quantity', '0', 'damaged_quantity', '0'),
                      jsonb_build_object('line_no', 2, 'short_quantity', '0', 'damaged_quantity', '0')),
    null, null, null, null, pg_temp.u('904'), now());
  if p_reverse then
    perform erp.reverse_stock_decision(pg_temp.u('e7508'), pg_temp.u('402'), pg_temp.u('e7503'), 'testing', null, pg_temp.u('903'), now());
  end if;
  if p_middle is not null then
    perform erp.record_stock_count(pg_temp.u('e7509'), pg_temp.u('402'), null, jsonb_build_array(pg_temp.l('4201', p_middle)),
                                   'testing', pg_temp.u('903'), now());
  end if;
  perform pg_temp.closing_count('e7510', jsonb_build_array(pg_temp.l('4201', p_closing)));
end
$f$;

-- One row of the usage, for RM-CHK-BREAST, as the figures it answers.
create function pg_temp.row_read(p_actor text default '903') returns text language sql as $f$
  select format('%s %s %s %s %s %s %s', u.opening, u.received, u.sent, u.written_off, u.adjusted, u.closing, u.used)
    from erp.branch_usage(pg_temp.u(p_actor), pg_temp.u('402'), current_date - 7, current_date + 1) u
   where u.item_id = pg_temp.u('4101')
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

select has_function('erp', 'branch_usage', array['uuid', 'uuid', 'date', 'date'], 'erp.branch_usage() exists');
select ok(not has_function_privilege('public', 'erp.branch_usage(uuid, uuid, date, date)', 'execute'),
  'PUBLIC cannot run it');

-- ---------------------------------------------------------------------------
-- The figures
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.row_read()$$, $$select pg_temp.two_counts()$$),
  '10 20 1 2 5 25 7',
  'opening 10, 20 delivered, 1 sent, 2 expired, 5 adjusted in, 25 found: 7 kg used');
select is(pg_temp.after($$select pg_temp.row_read()$$, $$select pg_temp.two_counts('25', true)$$),
  '10 20 1 2 0 25 2',
  'an adjustment reversed before the close counts as nothing adjusted');
select is(pg_temp.after($$select pg_temp.row_read()$$, $$select pg_temp.two_counts('25', false, '30')$$),
  '10 20 1 2 5 25 7',
  'a count between the two is a correction of the book, and what it found less is in what was used');
select is(pg_temp.after($$select pg_temp.row_read()$$, $$select pg_temp.two_counts('40')$$),
  '10 20 1 2 5 40 -8',
  'CONTROL: more found than the book can account for is a negative usage, said as it is');
select is(pg_temp.after($$select (u.from_day = u.to_day and u.to_day = d.business_date and u.closing_count_id = d.decision_id)::text
                          from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 7, current_date + 1) u
                          join erp.stock_decision d on d.decision_id = pg_temp.u('e7510')
                         where u.item_id = pg_temp.u('4101')$$,
                        $$select pg_temp.two_counts()$$),
  'true', 'the row covers the business days from the one after the count before it to the day its count closed');
select is(pg_temp.after($$select string_agg(u.code, ',' order by u.code)
                          from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 7, current_date + 1) u$$,
                        $$select pg_temp.two_counts()$$),
  'RM-CHK-BREAST', 'an item the closing count did not count has no row: what it holds is not known');
select is(pg_temp.after($$select count(*)::text
                          from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 7, current_date + 1) u$$,
                        $$select pg_temp.closes()$$,
                        $$select pg_temp.closing_count('e7511', jsonb_build_array(pg_temp.l('4201', '10')))$$),
  '0', 'the first closing count of a branch has none before it, and no row');
select is(pg_temp.after($$select count(*)::text
                          from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date + 2, current_date + 9) u$$,
                        $$select pg_temp.two_counts()$$),
  '0', 'a period after the closing count reads no row');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select * from erp.branch_usage(pg_temp.u('900'), pg_temp.u('403'), current_date - 7, current_date)$$),
  '23001 branch_usage_at_a_branch', 'a warehouse counts its stock as it moves: no usage between closing counts');
select is(pg_temp.refusal($$select * from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date, current_date - 1)$$),
  '23514 branch_usage_period', 'a period that ends before it starts is refused');
select is(pg_temp.refusal($$select * from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 92, current_date)$$),
  '23514 branch_usage_period', 'as is one of 93 days');
select is(pg_temp.refusal($$select * from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 91, current_date)$$),
  'none', 'CONTROL: 92 days is read');
select is(pg_temp.refusal($$select * from erp.branch_usage(pg_temp.u('903'), pg_temp.u('401'), current_date - 7, current_date)$$),
  '23001 -', 'another branch''s worker reads nothing there (IAM-006)');
select is(pg_temp.refusal($$select erp.decide_capability(pg_temp.u('e7512'), 'inventory.branch_stock', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
                          $$select * from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), current_date - 7, current_date)$$),
  '23001 -', 'hidden, branch stock reads no usage (CAP-P04)');

select * from finish();
rollback;

-- pgTAP · a 100-point score for each branch (0310, ADR-0310)
--
-- The Spicy Meal ERP's branch scorecard: every branch starts at 100 and loses points for waste
-- above 2% of what it received (5 a percent, at most 30), deliveries reported short or damaged
-- (their share times 30), no closing count in every 30 days (20) and rejected orders (5 each,
-- at most 20). A branch where nothing happened is not scored. Read on the branch order reports'
-- right alone, as 0077's scorecard. The seed and helpers are pgTAP 770's (see there); order
-- …6403 sends BR-002 2 cartons of …4203 at 190.00 and 50 meal boxes at nothing. Cases marked
-- CONTROL are why the suite exists. Every stateful case rolls back. Fixture ids are …0f31NN.

begin;
select plan(9);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only; db-fixtures never sees them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.ago(n integer) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date - n
$f$;

-- The moment business day ago(n) closes at BR-002, at 23:00.
create function pg_temp.close_of(n integer) returns timestamptz language sql stable as $f$
  select erp.branch_day_closes_at(pg_temp.ago(n), 'Asia/Riyadh', time '23:00')
$f$;

create function pg_temp.closes() returns void language sql as $f$
  insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
  values (pg_temp.u('f3101'), 'closing_set', pg_temp.u('402'), time '23:00', now() - interval '10 days', 'testing',
          pg_temp.u('900'), now() - interval '10 days');
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id) values (pg_temp.u('402'), time '23:00', pg_temp.u('f3101'));
$f$;

create function pg_temp.l(p_unit text, p_qty text) returns jsonb language sql immutable as $f$
  select jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty))
$f$;

-- A count at BR-002 at a stated moment, entered in the closing count log as the day it closed.
create function pg_temp.closing_count(p_id text, p_unit text, p_qty text, p_at timestamptz) returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u('402'), p_at, pg_temp.l(p_unit, p_qty), 'testing', pg_temp.u('903'), now());
  insert into erp.branch_closing_count_log (decision_id, facility_id, business_day, closes_at)
  select d.decision_id, d.facility_id, d.business_date, d.occurred_at from erp.stock_decision d where d.decision_id = pg_temp.u(p_id);
$f$;

-- A plain count at BR-002, and an expiry written off there, now.
create function pg_temp.count(p_id text, p_unit text, p_qty text, p_at timestamptz) returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u('402'), p_at, pg_temp.l(p_unit, p_qty), 'testing', pg_temp.u('903'), now())
$f$;
create function pg_temp.expire(p_id text, p_unit text, p_qty text) returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u('402'), 'expiry', null, pg_temp.l(p_unit, p_qty), 'testing',
                                     null, pg_temp.u('903'), now())
$f$;

-- Order …6403 sent from WH-001 and received with what was short and damaged on each line.
create function pg_temp.arrive(p_s1 text, p_d1 text, p_s2 text, p_d2 text) returns void language sql as $f$
  select erp.dispatch_branch_order(pg_temp.u('f3110'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
  select erp.receive_branch_order(pg_temp.u('f3111'), null, pg_temp.u('6403'),
    jsonb_build_array(jsonb_build_object('line_no', 1, 'short_quantity', p_s1, 'damaged_quantity', p_d1),
                      jsonb_build_object('line_no', 2, 'short_quantity', p_s2, 'damaged_quantity', p_d2)),
    null, null, null, null, pg_temp.u('904'), now());
$f$;

-- BR-002's row of the scorecard for [ago(p_from), ago(p_to)), as the accountant reads it.
create function pg_temp.card(p_from integer, p_to integer, p_cols text default 'all') returns text language sql stable as $f$
  select case p_cols
           when 'days' then s.days_closed || ' closed, ' || s.closing_counts || ' counted'
           else 'written off ' || s.written_off_minor || ', unexplained ' || s.unexplained_minor
                || ', short ' || s.shortfall_minor || ', unpriced ' || s.unpriced_items || ' ' || s.currency
         end
    from erp.branch_scorecard(pg_temp.u('907'), pg_temp.ago(p_from), pg_temp.ago(p_to)) s
   where s.branch_id = pg_temp.u('402')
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
-- BR-002's score row for the last 31 days and the business day after today, as the accountant reads
-- it: after 23:00 in Riyadh, what BR-002 does now falls on tomorrow's business day.
create function pg_temp.score() returns text language sql stable as $f$
  select concat_ws(' ', s.received_minor, s.written_off_minor, coalesce(s.waste_permille::text, '-'), s.deliveries,
                   s.deliveries_with_difference, s.closing_counts, s.counts_needed,
                   s.lost_waste, s.lost_differences, s.lost_no_count, s.lost_rejected, coalesce(s.score::text, '-'))
    from erp.branch_scores(pg_temp.u('907'), pg_temp.ago(30), pg_temp.ago(-2)) s
   where s.branch_id = pg_temp.u('402')
$f$;

select ok(has_function_privilege('erp_app', 'erp.branch_scores(uuid, date, date)', 'execute')
          and not has_function_privilege('public', 'erp.branch_scores(uuid, date, date)', 'execute'), 'the runtime reads the scores');
select is(pg_temp.refusal($$select * from erp.branch_scores(pg_temp.u('903'), pg_temp.ago(30), pg_temp.ago(0))$$),
  '23001 -', 'a branch worker reads no score');
select is(pg_temp.refusal($$select * from erp.branch_scores(pg_temp.u('907'), pg_temp.ago(367), pg_temp.ago(0))$$),
  '22023 branch_order_report_period', 'a period is 0027''s, 1 to 366 days');
select is(pg_temp.after($$select pg_temp.score()$$, 'select 1'),
  '0 0 - 0 0 0 2 0 0 20 0 -', 'a branch where nothing happened is not scored');
select is(pg_temp.after($$select pg_temp.score()$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('0', '0', '0', '0')$$),
  '38000 0 0 1 0 0 2 0 0 20 0 80', 'a whole delivery costs nothing; no closing count costs 20');
select is(pg_temp.after($$select pg_temp.score()$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('1', '0', '0', '0')$$),
  '19000 0 0 1 1 0 2 0 30 20 0 50', 'CONTROL: every delivery reported short costs 30');
select is(pg_temp.after($$select pg_temp.score()$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('0', '0', '0', '0')$$,
                        $$select pg_temp.expire('f3120', '4203', '0.04')$$),
  '38000 760 20 1 0 0 2 0 0 20 0 80', 'waste of 2% of what was received costs nothing');
select is(pg_temp.after($$select pg_temp.score()$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('0', '0', '0', '0')$$,
                        $$select pg_temp.expire('f3120', '4203', '1')$$),
  '38000 19000 500 1 0 0 2 30 0 20 0 50', 'CONTROL: waste above 2% costs 5 a percent, at most 30');
select is(pg_temp.after($$select pg_temp.score()$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('0', '0', '0', '0')$$,
                        $$select pg_temp.closing_count('f3121', '4203', '2', pg_temp.close_of(8))$$,
                        $$select pg_temp.closing_count('f3122', '4203', '2', pg_temp.close_of(3))$$),
  '38000 0 0 1 0 2 2 0 0 0 0 100', 'a count in every 30 days keeps the full 100');

select * from finish();
rollback;

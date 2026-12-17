-- pgTAP · branch stock, step 5: the branch scorecard
--
-- 0077 (ADR-0080's step 5 addendum). Per branch, side by side and never added into one mark
-- (W3-G): business days closed and closing counts done; waste, damage and expiry written off,
-- usage the records do not explain, and what deliveries brought short or damaged, in whole
-- halalas at the transfer price (W3-H); read organisation-wide on the branch order reports'
-- right alone (W3-I). Refusals are asserted by the CONSTRAINT they name, through
-- pg_temp.refusal(). Every stateful case is rolled back.
--
-- The seed: RM-CHK-BREAST (…4101) is priced 190.00 a carton of 10 (…4203) since 15 September,
-- 19.00 a base unit; SF-CHK-STRIPS (…4102, …4205) has no price. BR-002 (…0402) holds no stock
-- until this suite gives it a closing time, as the owner, 23:00 in force for ten days; its worker
-- is …0903. Approved order …6403 from WH-001 (…0403) sends BR-002 2 cartons of …4203 (line 1,
-- priced 190.00 when placed) and 50 meal boxes (line 2, priced at nothing); the warehouse
-- manager …0904 sends and receives it, as pgTAP 740 does. The administrator …0900 and the
-- accountant …0907 read the reports. Fixture ids are …0e77NN.

begin;
select plan(18);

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
  values (pg_temp.u('e7701'), 'closing_set', pg_temp.u('402'), time '23:00', now() - interval '10 days', 'testing',
          pg_temp.u('900'), now() - interval '10 days');
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id) values (pg_temp.u('402'), time '23:00', pg_temp.u('e7701'));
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
  select erp.dispatch_branch_order(pg_temp.u('e7710'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
  select erp.receive_branch_order(pg_temp.u('e7711'), null, pg_temp.u('6403'),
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
-- Structure and who reads it (W3-I)
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.branch_scorecard(uuid, date, date)', 'execute'), 'the runtime reads the scorecard');
select ok(not has_function_privilege('public', 'erp.branch_scorecard(uuid, date, date)', 'execute'), 'PUBLIC does not');
select ok(not has_function_privilege('erp_app', 'erp.branch_usage_figures(uuid, date, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.transfer_price_per_base(uuid, timestamptz)', 'execute'),
  'the figures and the price per base unit ask nobody anything, so nobody but the reads calls them');
select is(pg_temp.refusal($$select * from erp.branch_scorecard(pg_temp.u('903'), pg_temp.ago(30), pg_temp.ago(0))$$),
  '23001 -', 'a branch worker reads no scorecard, not even their own branch''s (W3-I)');
select is(pg_temp.refusal($$select * from erp.branch_scorecard(pg_temp.u('907'), pg_temp.ago(0), pg_temp.ago(0))$$),
  '22023 branch_order_report_period', 'a period of no days is refused');
select is(pg_temp.refusal($$select * from erp.branch_scorecard(pg_temp.u('907'), pg_temp.ago(367), pg_temp.ago(0))$$),
  '22023 branch_order_report_period', 'as is one of 367 days, as 0027''s reports');
select is((select string_agg(s.code || ' ' || s.written_off_minor || ' ' || s.unexplained_minor || ' ' || s.shortfall_minor, ', ')
             from erp.branch_scorecard(pg_temp.u('900'), pg_temp.ago(366), pg_temp.ago(0)) s),
  'BR-001 0 0 0, BR-002 0 0 0', 'every branch has its row, in code order, noughts where nothing happened');

-- ---------------------------------------------------------------------------
-- Days closed and closing counts done
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.card(5, 2, 'days')$$, $$select pg_temp.closes()$$),
  '3 closed, 0 counted', 'three days closed under a closing time in force, none counted');
select is(pg_temp.after($$select pg_temp.card(5, 4, 'days')$$,
  $$insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
    values (pg_temp.u('e7702'), 'closing_set', pg_temp.u('402'), time '02:00',
            (pg_temp.ago(4) + time '01:00') at time zone 'Asia/Riyadh', 'testing', pg_temp.u('900'), now() - interval '10 days'),
           (pg_temp.u('e7703'), 'closing_set', pg_temp.u('402'), time '23:00',
            (pg_temp.ago(3) + time '12:00') at time zone 'Asia/Riyadh', 'testing', pg_temp.u('900'), now() - interval '10 days')$$),
  '1 closed, 0 counted', 'a day closed under the closing time in force when it closed, not under today''s');
select is(pg_temp.after($$select pg_temp.card(5, 2, 'days')$$, $$select 1$$),
  '0 closed, 0 counted', 'with no closing time, no day closes');
select is(pg_temp.after($$select pg_temp.card(5, 2, 'days')$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.closing_count('e7720', '4203', '2', pg_temp.close_of(4))$$),
  '3 closed, 1 counted', 'a closing count counts on the day it closed');

-- ---------------------------------------------------------------------------
-- Written off, in halalas at the transfer price (W3-H)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.card(1, -2)$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.count('e7721', '4203', '2', now() - interval '1 hour')$$,
                        $$select pg_temp.expire('e7722', '4203', '0.5')$$),
  'written off 9500, unexplained 0, short 0, unpriced 0 SAR',
  'half a carton expired: 5 base units at 19.00, 95.00');
select is(pg_temp.after($$select pg_temp.card(1, -2)$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.count('e7723', '4203', '2', now() - interval '1 hour')$$,
                        $$select pg_temp.expire('e7724', '4203', '0.5')$$,
                        $$select erp.reverse_stock_decision(pg_temp.u('e7725'), pg_temp.u('402'), pg_temp.u('e7724'), 'testing', null, pg_temp.u('900'), now())$$),
  'written off 0, unexplained 0, short 0, unpriced 0 SAR', 'a reversal counts against the kind it reverses');
select is(pg_temp.after($$select pg_temp.card(1, -2)$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.count('e7726', '4205', '10', now() - interval '1 hour')$$,
                        $$select pg_temp.expire('e7727', '4205', '2')$$),
  'written off 0, unexplained 0, short 0, unpriced 1 SAR', 'an item with no price counts at nothing and is counted apart, never guessed at');
select is(pg_temp.after($$select pg_temp.card(3, 1)$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.count('e7728', '4203', '2', now() - interval '1 hour')$$,
                        $$select pg_temp.expire('e7729', '4203', '0.5')$$),
  'written off 0, unexplained 0, short 0, unpriced 0 SAR', 'a write-off counts on its own business day, outside a period that ended before it');

-- ---------------------------------------------------------------------------
-- Unexplained usage, from the usage page's own figures (W3-E)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.card(3, 1)$$, $$select pg_temp.closes()$$,
                        $$select pg_temp.closing_count('e7730', '4203', '2', pg_temp.close_of(3))$$,
                        $$select pg_temp.closing_count('e7731', '4203', '1.5', pg_temp.close_of(2))$$),
  'written off 0, unexplained 9500, short 0, unpriced 0 SAR',
  'five base units gone between two closing counts with nothing to explain them: 95.00, on the later count''s day');
select is(pg_temp.after($$select (select s.unexplained_minor from erp.branch_scorecard(pg_temp.u('907'), pg_temp.ago(3), pg_temp.ago(1)) s
                                   where s.branch_id = pg_temp.u('402'))::text
                                 || ' = ' || (select string_agg(u.unaccounted, ',') from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), pg_temp.ago(3), pg_temp.ago(2)) u)$$,
                        $$select pg_temp.closes()$$,
                        $$select pg_temp.closing_count('e7732', '4203', '2', pg_temp.close_of(3))$$,
                        $$select pg_temp.closing_count('e7733', '4203', '1.5', pg_temp.close_of(2))$$),
  '9500 = 5', 'the scorecard reads the usage page''s own unexplained figure');

-- ---------------------------------------------------------------------------
-- Delivery shortfalls, at the order line's own price
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.card(1, -2)$$, $$select pg_temp.closes()$$, $$select pg_temp.arrive('1', '0', '0', '5')$$),
  'written off 0, unexplained 0, short 19000, unpriced 0 SAR',
  'a carton short at 190.00, and five meal boxes damaged at nothing');

select * from finish();
rollback;

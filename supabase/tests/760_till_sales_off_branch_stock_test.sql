-- pgTAP · branch stock, step 4: what the tills sold comes off the branch's stock
--
-- 0076 (ADR-0080's step 4 addendum, ADR-0039 §7). A switch per branch with the day it starts
-- from; each time a branch's day comes to stand on an import, what its sales use by the mapping
-- in force comes off, less what earlier imports of the day took, even below zero (W3-F).
-- Refusals are asserted by the CONSTRAINT they name, through pg_temp.refusal(). Every stateful
-- case is rolled back.
--
-- The seed (0086): SW-01 (the spicy wrap) is mapped from 1 November to 3 strips (…4102, pack
-- …4205) and a meal box (…4104, pack …4211), and from 1 December to 4 strips and a meal box;
-- COLA's mapping is cleared from 1 December; FRIES is never mapped. The accountant …0907
-- imports. BR-002 (…0402) holds no stock until this suite gives it a closing time, as the owner,
-- 23:00 in force for ten days; its worker is …0903. The administrator …0900 switches. Fixture
-- ids are …0e76NN.

begin;
select plan(29);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only; db-fixtures never sees them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

-- A day n days ago in Riyadh, as a date.
create function pg_temp.ago(n integer) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date - n
$f$;

-- BR-002 given, as the owner, a closing time of 23:00, in force for ten days.
create function pg_temp.closes() returns void language sql as $f$
  insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
  values (pg_temp.u('e7601'), 'closing_set', pg_temp.u('402'), time '23:00', now() - interval '10 days', 'testing',
          pg_temp.u('900'), now() - interval '10 days');
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id) values (pg_temp.u('402'), time '23:00', pg_temp.u('e7601'));
$f$;

-- BR-002's till sales switched on, as the owner, from n days ago.
create function pg_temp.on_from(n integer) returns void language sql as $f$
  insert into erp.till_deduction_decision (decision_id, kind, facility_id, starts_on, reason, actor_id, decided_at)
  values (pg_temp.u('e7602'), 'deduction_started', pg_temp.u('402'), pg_temp.ago(n), 'testing', pg_temp.u('900'), now());
  insert into erp.till_deduction (facility_id, starts_on, as_of_decision_id) values (pg_temp.u('402'), pg_temp.ago(n), pg_temp.u('e7602'));
$f$;

-- BR-002's sales of SW-01 (and COLA and FRIES, which move nothing) n days ago, imported by the accountant.
create function pg_temp.sold(p_id text, p_wraps text, n integer default 1) returns void language sql as $f$
  select erp.import_till_sales(pg_temp.u(p_id), 'test.csv', 1500, jsonb_build_array(
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(n)::text, 'code', 'SW-01', 'quantity', p_wraps, 'amount_minor', 2300),
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(n)::text, 'code', 'COLA', 'quantity', '3', 'amount_minor', 900),
    jsonb_build_object('branch_id', pg_temp.u('402'), 'day', pg_temp.ago(n)::text, 'code', 'FRIES', 'quantity', '2', 'amount_minor', 1000)),
    '[]', null, pg_temp.u('907'), now())
$f$;

-- What an import's till sale moved at BR-002 for its day, line by line, or 'none'.
create function pg_temp.moved(p_import text, n integer default 1) returns text language sql stable as $f$
  select coalesce((select string_agg(i.code || ' ' || trim_scale(e.quantity) || ' ' || e.unit_key || ' ' || e.direction, ', ' order by e.line_no)
                     from erp.stock_ledger e join erp.item i on i.item_id = e.item_id
                    where e.decision_id = erp.till_sale_stock_id(pg_temp.u(p_import), pg_temp.u('402'), pg_temp.ago(n))), 'none')
$f$;

create function pg_temp.on_hand(p_item text) returns text language sql stable as $f$
  select coalesce((select trim_scale(b.on_hand)::text from erp.stock_balance b
                    where b.facility_id = pg_temp.u('402') and b.item_id = pg_temp.u(p_item)), 'none')
$f$;

create function pg_temp.switch(p_id text, p_starts date, p_expected text, p_actor text default '900', p_facility text default '402')
returns void language sql as $f$
  select erp.set_till_deduction(pg_temp.u(p_id), pg_temp.u(p_facility), p_starts,
                                case when p_expected is null then null else pg_temp.u(p_expected) end,
                                'testing', pg_temp.u(p_actor), now())
$f$;

-- A count at BR-002 at a stated moment, entered in the closing count log as the day it closed.
create function pg_temp.closing_count(p_id text, p_qty text, p_at timestamptz) returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u('402'), p_at,
                                jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4205'), 'quantity', p_qty)),
                                'testing', pg_temp.u('903'), now());
  insert into erp.branch_closing_count_log (decision_id, facility_id, business_day, closes_at)
  select d.decision_id, d.facility_id, d.business_date, d.occurred_at from erp.stock_decision d where d.decision_id = pg_temp.u(p_id);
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

select has_table('erp', 'till_deduction_decision', 'erp.till_deduction_decision exists');
select has_table('erp', 'till_sale_stock', 'erp.till_sale_stock exists');
select ok(not has_function_privilege('public', 'erp.set_till_deduction(uuid, uuid, date, uuid, text, uuid, timestamptz)', 'execute'),
  'PUBLIC cannot switch');

-- ---------------------------------------------------------------------------
-- Off, nothing moves
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.moved('e7610') || ' / ' || pg_temp.on_hand('4102')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.sold('e7610', '5')$$),
  'none / none', 'with the switch off, an import moves no stock (ADR-0039 S4)');
select is(pg_temp.after($$select pg_temp.moved('e7611')$$,
                        $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7611', '5')$$),
  'none', 'with no closing time, a branch holds no stock for its sales to come off');
select is(pg_temp.after($$select pg_temp.moved('e7612', 4)$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7612', '5', 4)$$),
  'none', 'a day before the switch starts is never posted');

-- ---------------------------------------------------------------------------
-- On, what was sold comes off
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.moved('e7613')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7613', '5')$$),
  'PK-MEAL-BOX-M 5 piece out, SF-CHK-STRIPS 20 piece out',
  'five wraps by the mapping in force on their day: 4 strips and a meal box each; the cola cleared and the fries never mapped move nothing');
select is(pg_temp.after($$select pg_temp.on_hand('4102') || ' ' || pg_temp.on_hand('4104')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7614', '5')$$),
  '-20 -5', 'even below zero (W3-F): the sale happened');
select is(pg_temp.after($$select (d.kind, d.override_reason is not null, d.actor_id = pg_temp.u('907'),
                                  d.business_date = erp.branch_day_for(d.occurred_at, 'Asia/Riyadh', time '23:00'))::text
                          from erp.stock_decision d
                         where d.decision_id = erp.till_sale_stock_id(pg_temp.u('e7615'), pg_temp.u('402'), pg_temp.ago(1))$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7615', '5')$$),
  '(till_sale,t,t,t)', 'one till sale, by the importer, as an override with its fixed reason, dated by the closing time when imported');
select is(pg_temp.after($$select (s.import_decision_id = pg_temp.u('e7616'), s.sale_day = pg_temp.ago(1))::text
                          from erp.till_sale_stock s where s.branch_id = pg_temp.u('402')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7616', '5')$$),
  '(t,t)', 'bound to its import and its sale day');
select is(pg_temp.after($$select count(*)::text from erp.notification n
                          where n.kind = 'stock_below_zero' and n.facility_id = pg_temp.u('402')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7617', '5')$$)::int > 0,
  true, 'below zero is told on the bell, as every override below zero is');

-- ---------------------------------------------------------------------------
-- A day imported again corrects, never reverses
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.moved('e7619') || ' / ' || pg_temp.on_hand('4102')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$,
                        $$select pg_temp.sold('e7618', '5')$$, $$select pg_temp.sold('e7619', '3')$$),
  'PK-MEAL-BOX-M 2 piece in, SF-CHK-STRIPS 8 piece in / -12', 'a file that sold less puts the difference back');
select is(pg_temp.after($$select pg_temp.moved('e7621') || ' / ' || pg_temp.on_hand('4104')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$,
                        $$select pg_temp.sold('e7620', '5')$$, $$select pg_temp.sold('e7621', '7')$$),
  'PK-MEAL-BOX-M 2 piece out, SF-CHK-STRIPS 8 piece out / -7', 'a file that sold more takes the difference');
select is(pg_temp.after($$select pg_temp.moved('e7623')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$,
                        $$select pg_temp.sold('e7622', '5')$$, $$select pg_temp.sold('e7623', '5')$$),
  'none', 'a file that sold the same moves nothing');

-- ---------------------------------------------------------------------------
-- Only the import posts one, and nobody reverses it
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.closes()$$,
                          $$select erp.post_stock(pg_temp.u('e7624'), 'till_sale', pg_temp.u('402'), null,
                              jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4205'), 'quantity', '1', 'direction', 'out')),
                              null, 'testing', null, pg_temp.u('900'), now())$$),
  '23001 till_sale_through_its_import', 'CONTROL: a till sale posted outside its import is refused');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7625', '5')$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e7626'), pg_temp.u('402'),
                              erp.till_sale_stock_id(pg_temp.u('e7625'), pg_temp.u('402'), pg_temp.ago(1)), 'testing', null, pg_temp.u('900'), now())$$),
  '23001 stock_decision_is_not_reversible', 'a till sale is corrected by importing its day again, never reversed');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$select pg_temp.sold('e7627', '5')$$,
                          $$delete from erp.till_sale_stock$$),
  '23001 -', 'what an import took stands: never deleted');

-- ---------------------------------------------------------------------------
-- The switch
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select (t.starts_on = (select c.business_day from erp.branch_closings(pg_temp.u('900'), pg_temp.u('402')) c),
                                  t.as_of_decision_id = pg_temp.u('e7630'))::text
                          from erp.till_deduction t where t.facility_id = pg_temp.u('402')$$,
                        $$select pg_temp.closes()$$,
                        $$select pg_temp.switch('e7630', (select c.business_day from erp.branch_closings(pg_temp.u('900'), pg_temp.u('402')) c), null)$$),
  '(t,t)', 'the administrator switches it on from the business day the branch is in');
select is(pg_temp.after($$select (t.starts_on is null, d.kind)::text
                          from erp.till_deduction t join erp.till_deduction_decision d on d.decision_id = t.as_of_decision_id
                         where t.facility_id = pg_temp.u('402')$$,
                        $$select pg_temp.closes()$$,
                        $$select pg_temp.switch('e7631', pg_temp.ago(-1), null)$$,
                        $$select pg_temp.switch('e7632', null, 'e7631')$$),
  '(t,deduction_stopped)', 'and stops it, against the decision read');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.switch('e7633', pg_temp.ago(3), null)$$),
  '23514 till_deduction_starts_ahead', 'never from a day already past: turning it on rewrites no history');
select is(pg_temp.refusal($$select pg_temp.switch('e7634', pg_temp.ago(-1), null)$$),
  '23001 branch_closing_time_unset', 'a branch with no closing time holds no stock to switch');
select is(pg_temp.refusal($$select pg_temp.switch('e7635', pg_temp.ago(-1), null, '900', '403')$$),
  '23001 till_deduction_is_a_branchs', 'a warehouse has no tills');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.switch('e7636', pg_temp.ago(-1), null)$$,
                          $$select pg_temp.switch('e7637', pg_temp.ago(-2), null)$$),
  '23001 till_deduction_stale', 'a change against a decision no longer in force is stale');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.switch('e7638', pg_temp.ago(-1), null)$$,
                          $$select pg_temp.switch('e7639', pg_temp.ago(-1), 'e7638')$$),
  '23001 till_deduction_unchanged', 'a change that changes nothing is refused');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.switch('e7640', pg_temp.ago(-1), null, '903')$$),
  '23001 -', 'CONTROL: the branch''s worker switches nothing: it is set organisation-wide');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.switch('e7641', pg_temp.ago(-1), null)$$,
                          $$select pg_temp.switch('e7641', pg_temp.ago(-1), null)$$),
  '23505 till_deduction_decision_pkey', 'a retry is answered on the log''s key');
select is(pg_temp.after($$select string_agg(t.code || '=' || coalesce(t.starts_on::text, 'off'), ',' order by t.code)
                          from erp.till_deductions(pg_temp.u('903'), pg_temp.u('402')) t$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$),
  'BR-002=' || pg_temp.ago(3)::text, 'a branch reads only its own switch');
select is(pg_temp.refusal($$select pg_temp.closes()$$, $$select pg_temp.on_from(3)$$, $$update erp.till_deduction_decision set reason = 'x'$$),
  '23001 -', 'the switch''s log is never changed');

-- ---------------------------------------------------------------------------
-- Usage puts sales in the days they were sold
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select format('%s %s %s', u.used, u.sold, u.unaccounted)
                          from erp.branch_usage(pg_temp.u('903'), pg_temp.u('402'), pg_temp.ago(7), pg_temp.ago(0)) u
                         where u.item_id = pg_temp.u('4102')$$,
                        $$select pg_temp.closes()$$, $$select pg_temp.on_from(5)$$,
                        $$select pg_temp.closing_count('e7650', '30', (pg_temp.ago(3)::text || ' 12:00+03')::timestamptz)$$,
                        $$select pg_temp.closing_count('e7651', '10', (pg_temp.ago(1)::text || ' 12:00+03')::timestamptz)$$,
                        $$select pg_temp.sold('e7652', '4', 2)$$),
  '20 16 4', 'sales imported after the closing count are in the window of the day they were sold: 20 used, 16 sold, 4 unaccounted');

select * from finish();
rollback;

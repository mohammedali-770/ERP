-- pgTAP · lots and expiry: which stock expires when, and which lot each movement took
--
-- 0029 is module 14: a lot rule per item, lots at every warehouse and factory, and every stock
-- movement allocated to them inside 0020's seam, first expiry first out (ADR-0037, L1–L3).
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 220: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0089): one opening lot, of unknown expiry, for each balance above zero — at WH-001
-- (…0403) 121.5 kg of chicken breast (…4101, lot …6804), 500 meal boxes (…4104, …6803), 100 kg
-- of rice (…4111, …6806) and 1014 cans of cola (…4103, …6802); at FA-001 (…0404) 172 strips
-- (…4102, …6807). FA-001's chicken is at -10 kg and has no lot. The strips' rule: warned a day
-- before, a shelf life of 3 days (…6701).
--
-- Orders: purchase order …5902 is approved at WH-001 for 20 bags of rice (line 1, …4226, 5 kg)
-- and 10 cartons of cola (line 2); …5903 for 15 cartons of 200 meal boxes (line 1). Branch
-- order …6403 is approved from WH-001 to BR-002 for 2 cartons of chicken (line 1, …4203, 10 kg)
-- and 50 meal boxes (line 2).
--
-- Who: the administrator (…0900) sets lot rules; the warehouse manager (…0904) moves stock at
-- WH-001 and acts for branch orders organisation-wide; the factory manager (…0908) at FA-001;
-- the accountant (…0907) holds no stock.
--
-- Fixture ids are …0e29NN, a range no seed row and no other suite uses.

begin;
select plan(64);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- WH-001's business day, and a day so many from it, as text.
create function pg_temp.day(p_days integer default 0) returns text language sql stable as $f$
  select to_char((now() at time zone 'Asia/Riyadh')::date + p_days, 'YYYY-MM-DD')
$f$;

-- A stock line: a pack, a quantity, and a direction or a lot where given.
create function pg_temp.l(p_unit text, p_qty text, p_dir text default null, p_lot text default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty)
         || case when p_dir is null then '{}'::jsonb else jsonb_build_object('direction', p_dir) end
         || case when p_lot is null then '{}'::jsonb else jsonb_build_object('lot_id', pg_temp.u(p_lot)) end
$f$;

create function pg_temp.adjust(p_id text, p_kind text, p_lines jsonb, p_actor text default '904',
                               p_facility text default '403', p_override text default null)
returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, null, p_lines, 'testing',
                                     p_override, pg_temp.u(p_actor), now())
$f$;

-- A purchase receipt line: the order's line, a quantity, and the label's expiry where given.
create function pg_temp.r(p_line integer, p_qty text, p_expiry text default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('line_no', p_line, 'quantity', p_qty)
         || case when p_expiry is null then '{}'::jsonb else jsonb_build_object('expiry_date', p_expiry) end
$f$;

create function pg_temp.receive(p_id text, p_order text, p_lines jsonb, p_at timestamptz default null)
returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), p_at, p_lines, null,
                                    pg_temp.u('904'), now())
$f$;

create function pg_temp.rule(p_id text, p_item text, p_warning integer, p_shelf integer default null,
                             p_expected text default null, p_actor text default '900')
returns void language sql as $f$
  select erp.set_lot_rule(pg_temp.u(p_id), pg_temp.u(p_item), p_warning, p_shelf, pg_temp.u(p_expected), 'testing',
                          pg_temp.u(p_actor), now())
$f$;

create function pg_temp.batch(p_id text, p_batch text, p_lines jsonb) returns void language sql as $f$
  select erp.record_production_batch(pg_temp.u(p_id), pg_temp.u('404'), pg_temp.u(p_batch), pg_temp.u('4207'), '1',
                                     p_lines, null, null, null, pg_temp.u('908'), now())
$f$;

-- An item's lots at a facility, first expiry first out: what began each (or 'opening'), what
-- it holds, and its expiry in days from today, 'expired' once past.
create function pg_temp.lots(p_item text, p_facility text default '403') returns text language sql stable as $f$
  select coalesce(string_agg(coalesce(e.kind, 'opening') || ':' || trim_scale(l.on_hand)
           || coalesce('@' || case when l.expires_on < (now() at time zone 'Asia/Riyadh')::date then 'expired'
                                   else (l.expires_on - (now() at time zone 'Asia/Riyadh')::date)::text end, ''),
           ',' order by l.expires_on nulls last, l.begun_on, l.seq), 'none')
    from erp.stock_lot l
    left join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
   where l.facility_id = pg_temp.u(p_facility) and l.item_id = pg_temp.u(p_item)
$f$;

-- How many facts break "the lots hold the stock above zero" (ADR-0037 §3): a balance its lots
-- do not add up to, and a lot its ledger does not add up to.
create function pg_temp.hold() returns text language sql stable as $f$
  select (
    (select count(*) from erp.stock_balance b
      where greatest(b.on_hand, 0) <> coalesce((select sum(l.on_hand) from erp.stock_lot l
                                                 where l.facility_id = b.facility_id and l.item_id = b.item_id), 0))
    + (select count(*) from erp.stock_lot l
        where l.on_hand <> l.opening_quantity
                          + coalesce((select sum(case x.direction when 'in' then x.base_quantity else -x.base_quantity end)
                                        from erp.stock_lot_ledger x where x.lot_id = l.lot_id), 0))
  )::text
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
-- Structure and the seed
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('lot_rule_decision', 'lot_rule', 'stock_lot', 'stock_lot_ledger')),
  0::bigint, 'the runtime holds no privilege on any of the four tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.set_lot_rule(uuid, uuid, integer, integer, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.stock_lots(uuid, uuid, uuid, boolean)', 'execute')
          and not has_function_privilege('erp_app', 'erp.allocate_stock_lots(uuid, jsonb)', 'execute')
          and not has_function_privilege('erp_app', 'erp.open_stock_lots()', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is(pg_temp.hold(), '0', 'the seed''s lots hold its stock above zero');
select is(pg_temp.lots('4102', '404') || ' / ' || pg_temp.lots('4101', '404'), 'opening:172 / none',
  'CONTROL: the strips held open one lot of unknown expiry; the chicken below zero has none');
select is((select count(*)::text from erp.open_stock_lots()), '1',
  'opening lots again finds nothing to open');

-- ---------------------------------------------------------------------------
-- Lot rules (L2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(code || ':' || warning_days || ':' || coalesce(shelf_life_days::text, '-'), ',' order by code)
      from erp.lot_rules(pg_temp.u('900'))$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$),
  'RM-RICE:2:-,SF-CHK-STRIPS:1:3', 'a bought item takes a warning period and no shelf life');
select is(pg_temp.after(
  $$select string_agg(code || ':' || warning_days || ':' || coalesce(shelf_life_days::text, '-'), ',' order by code)
      from erp.lot_rules(pg_temp.u('904'), pg_temp.u('403'))$$,
  $$select pg_temp.rule('e2901', '4103', 30)$$),
  'FP-COLA-330:30:-,SF-CHK-STRIPS:1:3', 'CONTROL: a finished product bought in, as the cola is, takes none either, and the rules read with items');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2, null, null, '904')$$),
  '23001 -', 'the warehouse manager reads the item master and sets no rule: it is the administrator''s');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2, 5)$$),
  '23514 lot_rule_shelf_life_is_for_what_is_made', 'a raw ingredient''s expiry is on its label, not a shelf life');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 366)$$),
  '23514 lot_rule_warning_days_is_valid', 'a warning period is at most a year');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4102', 1, 0, '6701')$$),
  '23514 lot_rule_shelf_life_is_valid', 'a shelf life is at least a day');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4102', 1, 4)$$),
  '23001 lot_rule_stale', 'a rule is set against the stamp read: the strips have one');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4102', 1, 3, '6701')$$),
  '23001 lot_rule_unchanged', 'a rule set as it already stands is refused');
select is(pg_temp.refusal($$select erp.clear_lot_rule(pg_temp.u('e2901'), pg_temp.u('4111'), null, 'testing', pg_temp.u('900'), now())$$),
  '23001 lot_rule_not_set', 'an item with no rule has none to clear');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2)$$, $$select pg_temp.rule('e2901', '4111', 3, null, 'e2901')$$),
  '23505 lot_rule_decision_pkey', 'a retry is answered as a retry, before the stale check');
select is(pg_temp.after(
  $$select string_agg(kind || ':' || is_current, ',' order by seq desc) || ' / '
           || (select coalesce(warning_days::text, 'none') || ' ' || right(as_of_decision_id::text, 5)
                 from erp.lot_rule where item_id = pg_temp.u('4111'))
      from erp.lot_rule_history(pg_temp.u('900'), null, pg_temp.u('4111'))$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select erp.clear_lot_rule(pg_temp.u('e2902'), pg_temp.u('4111'), pg_temp.u('e2901'), 'testing', pg_temp.u('900'), now())$$),
  'lot_rule_cleared:true,lot_rule_set:false / none e2902', 'a cleared rule stays, stamped with the decision that cleared it');

-- ---------------------------------------------------------------------------
-- Purchase receipts (L1)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2)$$,
                          $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '2')))$$),
  '23514 lot_expiry_stated_iff_rule', 'rice that expires is received with the expiry on its label');
select is(pg_temp.refusal($$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(2, '1', pg_temp.day(30))))$$),
  '23514 lot_expiry_stated_iff_rule', 'CONTROL: and cola with no rule states none');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2)$$,
                          $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '2', '2026-02-30')))$$),
  '23514 lot_expiry_is_a_date', 'an expiry is a day on the calendar');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2)$$,
                          $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '2', pg_temp.day(-1))))$$),
  '23001 lot_expiry_already_passed', 'stock that arrives expired is refused, not received');
select is(pg_temp.refusal($$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(2, '1') || '{"lot_id": "x"}'))$$),
  '23514 purchase_receipt_lines_are_stated', 'a receipt line names no lot');
select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '2', pg_temp.day(30)), pg_temp.r(2, '1')))$$),
  'receipt:10@30,opening:100', 'two bags begin a lot of 10 kg at its label''s expiry, ahead of the lot of unknown expiry');
select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '2', pg_temp.day(0))))$$),
  'receipt:10@0,opening:100', 'CONTROL: stock that expires the day it arrives is still received');
select is(pg_temp.after(
  $$select (select code from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
             where e.decision_id = pg_temp.u('e2903'))$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(2, '1')))$$),
  'FP-COLA-330-' || to_char((now() at time zone 'Asia/Riyadh')::date, 'YYMMDD') || '-1',
  'a lot is coded by its item, its day and its order that day');

-- ---------------------------------------------------------------------------
-- First expiry first out (L3), and write-offs from a lot
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '4', pg_temp.day(30))))$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '30')))$$),
  'receipt:0@30,opening:90', 'a waste takes first expiry first out: the dated lot, then the one of unknown expiry');
select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '4', pg_temp.day(30))))$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '5', null, '6806')))$$),
  'receipt:20@30,opening:95', 'CONTROL: a waste naming a lot takes from that lot alone');
select is(pg_temp.refusal($$select pg_temp.rule('e2901', '4111', 2)$$,
                          $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '4', pg_temp.day(30))))$$,
                          $$select pg_temp.adjust('e2904', 'damage', jsonb_build_array(pg_temp.l('4226', '21', null, '6806')))$$),
  '23001 stock_lot_holds_less', 'a lot gives no more than it holds, though the balance would: 21 bags are 105 kg');
select is(pg_temp.refusal($$select pg_temp.adjust('e2904', 'expiry', jsonb_build_array(pg_temp.l('4225', '1', null, '6802')))$$),
  'P0002 stock_lot_exists', 'a lot of another item is not this item''s');
select is(pg_temp.refusal($$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'out', '6806')))$$),
  '23514 stock_line_lot_not_for_kind', 'only a waste, a damage or an expiry names its lot');
select is(pg_temp.refusal($$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '1') || jsonb_build_object('expiry_date', pg_temp.day(3))))$$),
  '23514 stock_line_lot_not_for_kind', 'and only a receipt states an expiry');
select is(pg_temp.after(
  $$select pg_temp.lots('4111') || ' / ' || (select count(*) from erp.stock_lot_ledger x
                                              where x.decision_id = pg_temp.u('e2905') and x.against_lot_entry_id is not null)$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '5', null, '6806')))$$,
  $$select erp.reverse_stock_decision(pg_temp.u('e2905'), pg_temp.u('403'), pg_temp.u('e2904'), 'testing', null, pg_temp.u('904'), now())$$),
  'opening:100 / 1', 'a reversal puts back into the lot its target took, against what it took');
select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '4', pg_temp.day(30))))$$,
  $$select erp.record_stock_count(pg_temp.u('e2904'), pg_temp.u('403'), null, jsonb_build_array(pg_temp.l('4225', '110')), 'testing', pg_temp.u('904'), now())$$),
  'receipt:10@30,opening:100', 'a count that finds less takes first expiry first out');
select is(pg_temp.after($$select pg_temp.lots('4111')$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '4', pg_temp.day(30))))$$,
  $$select erp.record_stock_count(pg_temp.u('e2904'), pg_temp.u('403'), null, jsonb_build_array(pg_temp.l('4225', '130')), 'testing', pg_temp.u('904'), now())$$),
  'receipt:20@30,opening:100,count:10', 'a count that finds more begins a lot of unknown expiry, given out last');
select is(pg_temp.after($$select pg_temp.lots('4111') || ' / ' || pg_temp.hold()$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4226', '1', 'in')))$$,
  $$select pg_temp.adjust('e2906', 'waste', jsonb_build_array(pg_temp.l('4225', '102')))$$),
  'opening:0,adjustment:3 / 0', 'an adjustment in begins a lot of unknown expiry, after the older one');

-- ---------------------------------------------------------------------------
-- Below zero: the lots hold only the stock above it
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.lots('4101', '404') || ' / ' || pg_temp.hold()$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '4', 'in')), '908', '404')$$),
  'none / 0', 'stock coming in fills a shortfall first: FA-001''s chicken is still at -6 kg, and has no lot');
select is(pg_temp.after($$select pg_temp.lots('4101', '404') || ' / ' || pg_temp.hold()$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '14', 'in')), '908', '404')$$),
  'adjustment:4 / 0', 'CONTROL: and only what is left over begins a lot');
select is(pg_temp.after($$select pg_temp.lots('4101', '404') || ' / ' || pg_temp.hold()$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '14', 'in')), '908', '404')$$,
  $$select pg_temp.adjust('e2906', 'waste', jsonb_build_array(pg_temp.l('4201', '9')), '908', '404', 'testing')$$),
  'adjustment:0 / 0', 'a movement out by an override takes only what the lots hold; the rest is the balance''s shortfall');

-- ---------------------------------------------------------------------------
-- Production (MFG-007, MFG-008)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.lots('4102', '404') || ' / ' || pg_temp.lots('4101', '404')$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select pg_temp.batch('e2907', 'e2908', jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')))$$),
  'production:40@3,opening:172 / adjustment:35.5', 'a batch begins a lot expiring its shelf life after its day, and uses first expiry first out');
select is(pg_temp.after(
  $$select string_agg(relation || ':' || trim_scale(base_quantity), ',' order by relation)
      from erp.lot_trace(pg_temp.u('908'), pg_temp.u('404'),
                         (select l.lot_id from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                           where e.decision_id = pg_temp.u('e2907')))$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select pg_temp.batch('e2907', 'e2908', jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')))$$),
  'made_from:4.5,movement:40', 'traced back, a batch''s lot names the lot it was made from');
select is(pg_temp.after(
  $$select string_agg(relation || ':' || coalesce(right(batch_id::text, 5), '-') || ':' || coalesce(left(other_lot_code, 13), '-'), ',' order by lot_entry_id, relation)
      from erp.lot_trace(pg_temp.u('908'), pg_temp.u('404'),
                         (select l.lot_id from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                           where e.decision_id = pg_temp.u('e2904')))$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select pg_temp.batch('e2907', 'e2908', jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')))$$),
  'movement:-:-,movement:e2908:-,went_into:e2908:SF-CHK-STRIPS', 'CONTROL: and forward, the chicken''s lot names the batch and the lot it went into');
select is(pg_temp.after($$select pg_temp.lots('4102', '404') || ' / ' || pg_temp.lots('4101', '404') || ' / ' || pg_temp.hold()$$,
  $$select pg_temp.adjust('e2904', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select pg_temp.batch('e2907', 'e2908', jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')))$$,
  $$select erp.reverse_production_batch(pg_temp.u('e2909'), pg_temp.u('404'), pg_temp.u('e2908'), 'testing', null, pg_temp.u('908'), now())$$),
  'production:0@3,opening:172 / adjustment:40 / 0', 'a batch reversed empties its lot and puts back what it used');
select is(pg_temp.refusal(
  $$select erp.clear_lot_rule(pg_temp.u('e2901'), pg_temp.u('4102'), pg_temp.u('6701'), 'testing', pg_temp.u('900'), now())$$,
  $$select pg_temp.batch('e2907', 'e2908', jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')))$$),
  '23001 lot_rule_has_no_shelf_life', 'a batch of an item with no shelf life is refused: nobody types its expiry');

-- ---------------------------------------------------------------------------
-- Branch orders: dispatch, return, and nothing expired sent (L3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.lots('4101') || ' / ' || pg_temp.lots('4104')$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  'opening:101.5 / opening:450', 'a dispatch takes from the lots');
select is(pg_temp.after(
  $$select pg_temp.lots('4101') || ' / ' || (select count(*) from erp.stock_lot_ledger x
                                              where x.decision_id = pg_temp.u('e2911') and x.against_lot_entry_id is not null)$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.receive_branch_order(pg_temp.u('e2911'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "1", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "5"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$),
  'opening:111.5 / 1', 'a carton short goes back to the lot its dispatch took, against that take, and begins none');
select is(pg_temp.after($$select pg_temp.lots('4101') || ' / ' || pg_temp.hold()$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.receive_branch_order(pg_temp.u('e2911'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "2", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$,
  $$select erp.reverse_branch_order_receipt(pg_temp.u('e2914'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.receive_branch_order(pg_temp.u('e2915'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "2", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$),
  'opening:121.5 / 0', 'CONTROL: a receipt reversed and made again sends the shortage back to the same lot, and begins none');
select is(pg_temp.after($$select pg_temp.lots('4101') || ' / ' || pg_temp.lots('4104')$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.reverse_branch_order_dispatch(pg_temp.u('e2912'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  'opening:121.5 / opening:500', 'a dispatch reversed puts every lot back');
select is(pg_temp.refusal(
  $$select pg_temp.rule('e2901', '4104', 0)$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4211', '500', null, '6803')))$$,
  $$select pg_temp.receive('e2903', '5903', jsonb_build_array(pg_temp.r(1, '15', '2026-10-03')), timestamptz '2026-10-02 06:00:00+00')$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  '23001 stock_lot_only_expired_left', 'boxes that expired are never sent, though 3000 are held');
select is(pg_temp.after($$select pg_temp.lots('4104')$$,
  $$select pg_temp.rule('e2901', '4104', 0)$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4211', '500', null, '6803')))$$,
  $$select pg_temp.receive('e2903', '5903', jsonb_build_array(pg_temp.r(1, '15', '2026-10-03')), timestamptz '2026-10-02 06:00:00+00')$$,
  $$select pg_temp.adjust('e2906', 'adjustment', jsonb_build_array(pg_temp.l('4211', '60', 'in')))$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e2910'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  'receipt:3000@expired,opening:0,adjustment:10', 'CONTROL: the same dispatch takes the boxes in date, and leaves the expired lot');
select is(pg_temp.after($$select pg_temp.lots('4104')$$,
  $$select pg_temp.rule('e2901', '4104', 0)$$,
  $$select pg_temp.receive('e2903', '5903', jsonb_build_array(pg_temp.r(1, '15', '2026-10-03')), timestamptz '2026-10-02 06:00:00+00')$$,
  $$select pg_temp.adjust('e2904', 'expiry', jsonb_build_array(pg_temp.l('4212', '15', null, 'x')))$$),
  'refused 22P02 -', 'a lot is named by its id');
select is(pg_temp.after($$select pg_temp.lots('4104')$$,
  $$select pg_temp.rule('e2901', '4104', 0)$$,
  $$select pg_temp.receive('e2903', '5903', jsonb_build_array(pg_temp.r(1, '15', '2026-10-03')), timestamptz '2026-10-02 06:00:00+00')$$,
  $$select pg_temp.adjust('e2904', 'expiry', jsonb_build_array(pg_temp.l('4211', '200')))$$),
  'receipt:2800@expired,opening:500', 'an expiry with no lot named takes first expiry first out, the expired lot first');

-- ---------------------------------------------------------------------------
-- Reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(item_code || ':' || expiry_state || ':' || begun_kind, ',' order by item_code, expires_on nulls last)
      from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('4111'))$$,
  $$select pg_temp.rule('e2901', '4111', 2)$$,
  $$select pg_temp.receive('e2903', '5902', jsonb_build_array(pg_temp.r(1, '1', pg_temp.day(1))))$$,
  $$select pg_temp.receive('e2913', '5902', jsonb_build_array(pg_temp.r(1, '1', pg_temp.day(30))))$$),
  'RM-RICE:due:receipt,RM-RICE:in_date:receipt,RM-RICE:unknown:opening',
  'a lot within its warning period is due, one before it in date, and stock already held unknown');
select is(pg_temp.after(
  $$select string_agg(expiry_state, ',') from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('4104'))$$,
  $$select pg_temp.rule('e2901', '4104', 0)$$,
  $$select pg_temp.receive('e2903', '5903', jsonb_build_array(pg_temp.r(1, '15', '2026-10-03')), timestamptz '2026-10-02 06:00:00+00')$$),
  'expired,unknown', 'a lot past its day is expired');
select is((select count(*)::text from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'))),
  '6', 'every lot held at the warehouse, every item');
select is(pg_temp.after(
  $$select count(*)::text from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('4111'), false)$$,
  $$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '100')))$$),
  '1', 'CONTROL: an empty lot is listed only when asked for');
select is(pg_temp.refusal($$select * from erp.stock_lots(pg_temp.u('907'), pg_temp.u('403'))$$),
  '23001 -', 'the accountant reads no lots: they are read with stock');
select is(pg_temp.refusal($$select * from erp.stock_lots(pg_temp.u('908'), pg_temp.u('403'))$$),
  '23001 -', 'the factory manager reads the factory''s lots and not the warehouse''s');
select is(pg_temp.refusal($$select * from erp.lot_trace(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('6807'))$$),
  'P0002 stock_lot_exists', 'a lot is traced at its own facility');

-- ---------------------------------------------------------------------------
-- Guards: a lot stays what it began as, and the logs are append-only
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.stock_lot set code = 'X' where lot_id = pg_temp.u('6806')$$),
  '23001 stock_lot_fixed', 'a lot''s code never changes, for the owner too');
select is(pg_temp.refusal($$update erp.stock_lot set expires_on = date '2030-01-01' where lot_id = pg_temp.u('6806')$$),
  '23001 stock_lot_fixed', 'nor its expiry');
select is(pg_temp.refusal($$delete from erp.stock_lot where lot_id = pg_temp.u('6806')$$),
  '23001 stock_lot_never_deleted', 'a lot is never deleted');
select is(pg_temp.refusal($$truncate erp.stock_lot cascade$$),
  '23001 -', 'nor truncated');
select is(pg_temp.refusal($$select pg_temp.adjust('e2904', 'waste', jsonb_build_array(pg_temp.l('4225', '1')))$$,
                          $$update erp.stock_lot_ledger set base_quantity = 2$$),
  '23001 -', 'the lot ledger is append-only');
select is(pg_temp.refusal($$delete from erp.lot_rule$$),
  '23001 lot_rule_never_deleted', 'a rule is cleared, never deleted');
select is(pg_temp.refusal($$delete from erp.lot_rule_decision$$),
  '23001 -', 'the rule''s log is append-only');

select * from finish();
rollback;

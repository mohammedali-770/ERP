-- pgTAP · costing and stock valuation: what each item's stock is worth, at its moving average
--
-- 0033 is module 16: a value in halalas per warehouse or factory and item, re-averaged as stock
-- comes in with a price and taken at the average as it goes out; a batch worth what it used; and
-- stock with no price at nothing until the accountant sets a cost (ADR-0042, C1–C4). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 270: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed holds stock with no price: at WH-001 (…0403) 100 kg of rice (…4111; kg …4225, bag of
-- 5 kg …4226) and 121.5 kg of chicken breast (…4101; kg …4201, carton of 10 kg …4203); at FA-001
-- (…0404) 172 strips (…4102; tray of 40 …4207) and chicken at -10 kg. Purchase order …5902 is
-- approved at WH-001 for 20 bags of rice at 45.00 a bag (line 1); branch order …6403 from
-- WH-001 for 2 cartons of chicken (line 1) and 50 meal boxes (line 2).
--
-- Who: the accountant (…0907) reads and sets costs, organisation-wide; the warehouse manager
-- (…0904) moves stock at WH-001 and holds nothing here; the factory manager (…0908) records
-- batches at FA-001 and holds nothing here either.
--
-- Fixture ids are …0e34NN, a range no seed row and no other suite uses.

begin;
select plan(44);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.l(p_unit text, p_qty text, p_dir text default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty)
         || case when p_dir is null then '{}'::jsonb else jsonb_build_object('direction', p_dir) end
$f$;

create function pg_temp.adjust(p_id text, p_kind text, p_lines jsonb, p_actor text default '904',
                               p_facility text default '403', p_override text default null)
returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, null, p_lines, 'testing',
                                     p_override, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.receive(p_id text, p_bags text) returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('5902'), null,
                                    jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', p_bags)), null,
                                    pg_temp.u('904'), now())
$f$;

-- The accountant sets a cost per pack, in halalas.
create function pg_temp.cost(p_id text, p_unit text, p_price bigint, p_expected text default null,
                             p_facility text default '403', p_actor text default '907')
returns void language sql as $f$
  select erp.set_stock_cost(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_unit), p_price, pg_temp.u(p_expected),
                            'testing', pg_temp.u(p_actor), now())
$f$;

-- An item's valuation at a facility, as the accountant reads it: on hand, value, unit cost.
create function pg_temp.v(p_item text, p_facility text default '403') returns text language sql as $f$
  select coalesce((select on_hand::text || ' ' || value_minor || ' ' || coalesce(unit_cost::text, 'none')
                     from erp.stock_valuation(pg_temp.u('907'), pg_temp.u(p_facility))
                    where item_id = pg_temp.u(p_item)), 'absent')
$f$;

-- How many facts break the projection: a value whose quantity is not its balance's, and a cost
-- entry whose value does not follow from the one before it.
create function pg_temp.drift() returns text language sql as $f$
  select (
    (select count(*) from erp.stock_value v
      full join erp.stock_balance b on b.facility_id = v.facility_id and b.item_id = v.item_id
     where v.on_hand is distinct from b.on_hand)
    + (select count(*) from (
         select c.value_after_minor,
                coalesce(lag(c.value_after_minor) over w, 0)
                  + case c.movement when 'in' then c.value_minor when 'out' then -c.value_minor else 0 end
                  + c.adjustment_minor as expected
           from erp.stock_cost_ledger c
         window w as (partition by c.facility_id, c.item_id order by c.cost_entry_id)) x
        where x.value_after_minor <> x.expected)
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
-- Structure, and the seed costed
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('stock_cost_decision', 'stock_costing_log', 'stock_cost_ledger', 'stock_value')),
  0::bigint, 'the runtime holds no privilege on any of the four tables: the route and the reads only');
select ok(has_function_privilege('erp_app', 'erp.set_stock_cost(uuid, uuid, uuid, bigint, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.stock_valuation(uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.stock_cost_history(uuid, uuid, uuid, bigint, integer)', 'execute')
          and not has_function_privilege('erp_app', 'erp.cost_stock()', 'execute')
          and not has_function_privilege('erp_app', 'erp.cost_stock_decision(erp.stock_decision)', 'execute'),
  'the runtime calls the route and the reads, and never the sweep');
select is((select count(*)::text from erp.stock_value), '0', 'nothing is costed until something asks');
select is(pg_temp.v('4111') || ' / ' || pg_temp.v('4101', '404'), '100 0 none / -10 0 none',
  'C3: the seed''s stock has no price, so it counts at nothing and has no cost');
select is((select erp.cost_stock()::text) || ' / ' || pg_temp.drift(), '0 / 0',
  'the read costed every decision: the sweep finds nothing more, and every value is its balance''s and its ledger''s');
select is((select count(*)::text from erp.stock_valuation(pg_temp.u('907'), null) where not has_cost and on_hand > 0), '7',
  'the "no cost" list, organisation-wide: everything held, since nothing was bought');

-- ---------------------------------------------------------------------------
-- A purchase, and the average (C1)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.receive('e3401', '4')$$),
  '120 108000 900', 'a first price is taken by stock that had none: 20 kg at 9.00 a kg, and the 100 held with them');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$),
  '100 80000 800', 'the accountant''s cost, per bag, revalues what is held: 40.00 a bag is 8.00 a kg');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.receive('e3401', '4')$$),
  '120 98000 816.666667', 'CONTROL: a purchase on top of a cost is averaged in: 800.00 and 180.00, over 120 kg');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.receive('e3401', '4')$$,
  $$select pg_temp.adjust('e3403', 'waste', jsonb_build_array(pg_temp.l('4225', '30')))$$),
  '90 73500 816.666667', 'stock going out takes the average and leaves it as it was');
select is(pg_temp.after($$select pg_temp.v('4111') || ' ' || (select string_agg(c.basis || ':' || c.value_minor, ',')
                                  from erp.stock_cost_ledger c where c.stock_decision_id = pg_temp.u('e3413'))$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select erp.record_cash_purchase(pg_temp.u('e3413'), pg_temp.u('403'), pg_temp.u('5101'), null,
      jsonb_build_array(pg_temp.l('4226', '2') || jsonb_build_object('amount_minor', 9500)), 'SLIP-1', pg_temp.u('904'), now())$$,
  $$select erp.cost_stock()$$),
  '110 89500 813.636364 cash:9500', 'a cash purchase, bought with no order, comes in at what was paid (the owner''s D): 2 bags for 95.00');
select is(pg_temp.after($$select pg_temp.v('4111') || ' ' || (select string_agg(c.basis || ':' || c.value_minor, ',')
                                  from erp.stock_cost_ledger c where c.stock_decision_id = pg_temp.u('e3414'))$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select erp.record_cash_purchase(pg_temp.u('e3414'), pg_temp.u('403'), pg_temp.u('5101'), null,
      jsonb_build_array(pg_temp.l('4226', '2') || jsonb_build_object('amount_minor', 9500, 'vat_included', true)), 'SLIP-2', pg_temp.u('904'), now())$$,
  $$select erp.cost_stock()$$),
  '110 88261 802.372727 cash:8261', 'a cash line whose slip showed VAT is costed before it (0039): 95.00 paid is 82.61 before 15%');
select is(pg_temp.refusal($$select erp.record_cash_purchase(pg_temp.u('e3414'), pg_temp.u('403'), pg_temp.u('5101'), null,
      jsonb_build_array(pg_temp.l('4226', '2') || jsonb_build_object('amount_minor', 9500, 'vat_included', 'yes')), 'SLIP-2', pg_temp.u('904'), now())$$),
  '23514 cash_purchase_line_vat_is_stated', 'whether the slip showed VAT is true or false, never text to be guessed at');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select erp.record_stock_count(pg_temp.u('e3403'), pg_temp.u('403'), null, jsonb_build_array(pg_temp.l('4225', '110')), 'testing', pg_temp.u('904'), now())$$),
  '110 88000 800', 'a count that finds more brings it in at the average');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.receive('e3401', '4')$$,
  $$select erp.reverse_purchase_receipt(pg_temp.u('e3404'), pg_temp.u('403'), pg_temp.u('e3401'), 'testing', null, pg_temp.u('904'), now())$$),
  '100 90000 900', 'a receipt reversed takes out what it brought in; the price the unpriced stock took stays');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.receive('e3401', '4')$$,
  $$select erp.reverse_purchase_receipt(pg_temp.u('e3404'), pg_temp.u('403'), pg_temp.u('e3401'), 'testing', null, pg_temp.u('904'), now())$$),
  '100 80000 800', 'CONTROL: after a cost, a reversed receipt leaves the average it found');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.adjust('e3403', 'waste', jsonb_build_array(pg_temp.l('4225', '120')), '900', '403', 'testing')$$),
  '-20 0 800', 'taken below zero by an override, nothing held is worth nothing, and the last average stays');
select is(pg_temp.after($$select pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.adjust('e3403', 'waste', jsonb_build_array(pg_temp.l('4225', '120')), '900', '403', 'testing')$$,
  $$select pg_temp.receive('e3401', '6')$$),
  '10 9000 900', 'a purchase fills the shortfall first: of 30 kg at 9.00, the 10 kg left over carry the value');
select is(pg_temp.after(
  $$select string_agg(movement || ':' || basis || ':' || value_minor || ':' || adjustment_minor, ',' order by cost_entry_id)
      from erp.stock_cost_history(pg_temp.u('907'), pg_temp.u('403'), pg_temp.u('4111'), null, 3)$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.adjust('e3403', 'waste', jsonb_build_array(pg_temp.l('4225', '120')), '900', '403', 'testing')$$),
  'in:none:0:0,cost_set:cost_set:0:80000,out:average:96000:16000',
  'the cost card says where each value came from, and what went past what was held at the last average');

-- ---------------------------------------------------------------------------
-- A batch is worth what it used (C2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.v('4102', '404') || ' / ' || pg_temp.v('4101', '404')$$,
  $$select pg_temp.cost('e3402', '4201', 2000, null, '404')$$,
  $$select pg_temp.adjust('e3403', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select erp.record_production_batch(pg_temp.u('e3405'), pg_temp.u('404'), pg_temp.u('e3406'), pg_temp.u('4207'), '1',
      jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')), null, null, null, pg_temp.u('908'), now())$$),
  '212 47700 225 / 35.5 71000 2000',
  'C2: 4.5 kg of chicken at 20.00 made 40 strips worth 90.00, which the 172 unpriced strips take too');
select is(pg_temp.after($$select pg_temp.v('4102', '404') || ' / ' || pg_temp.v('4101', '404')$$,
  $$select pg_temp.adjust('e3403', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select erp.record_production_batch(pg_temp.u('e3405'), pg_temp.u('404'), pg_temp.u('e3406'), pg_temp.u('4207'), '1',
      jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')), null, null, null, pg_temp.u('908'), now())$$),
  '212 0 none / 35.5 0 none',
  'CONTROL: made from chicken with no cost, the strips have none either, rather than a cost of nothing');
select is(pg_temp.after($$select pg_temp.v('4102', '404') || ' / ' || pg_temp.v('4101', '404')$$,
  $$select pg_temp.cost('e3402', '4201', 2000, null, '404')$$,
  $$select pg_temp.adjust('e3403', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select erp.record_production_batch(pg_temp.u('e3405'), pg_temp.u('404'), pg_temp.u('e3406'), pg_temp.u('4207'), '1',
      jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')), null, null, null, pg_temp.u('908'), now())$$,
  $$select erp.reverse_production_batch(pg_temp.u('e3407'), pg_temp.u('404'), pg_temp.u('e3406'), 'testing', null, pg_temp.u('908'), now())$$),
  '172 38700 225 / 40 80000 2000', 'a batch reversed puts back what it used at what it took, and takes out what it made at what it was worth');
select is(pg_temp.after($$select pg_temp.v('4101', '404')$$,
  $$select pg_temp.cost('e3402', '4201', 2000, null, '404')$$,
  $$select pg_temp.adjust('e3403', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$),
  '40 80000 2000', 'below zero with a cost, stock with no price comes in at the last average, and fills the shortfall first');
select is(pg_temp.after($$select pg_temp.v('4102', '404')$$,
  $$select pg_temp.cost('e3402', '4205', 300, null, '404')$$,
  $$select pg_temp.adjust('e3403', 'adjustment', jsonb_build_array(pg_temp.l('4201', '50', 'in')), '908', '404')$$,
  $$select erp.record_production_batch(pg_temp.u('e3405'), pg_temp.u('404'), pg_temp.u('e3406'), pg_temp.u('4207'), '1',
      jsonb_build_array(pg_temp.l('4201', '4.5'), pg_temp.l('4223', '0')), null, null, null, pg_temp.u('908'), now())$$),
  '212 51600 243.396226',
  'CONTROL: made from chicken with no cost, strips that had one come in at nothing, never at their average (found in review)');

-- ---------------------------------------------------------------------------
-- Branch orders: a dispatch at the average, a shortage back at what it left at
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.v('4101')$$,
  $$select pg_temp.cost('e3402', '4203', 25000)$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  '101.5 253750 2500', 'a dispatch takes the average: 20 kg at 25.00');
select is(pg_temp.after($$select pg_temp.v('4101')$$,
  $$select pg_temp.cost('e3402', '4203', 25000)$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select pg_temp.cost('e3410', '4203', 30000, 'e3402')$$,
  $$select erp.receive_branch_order(pg_temp.u('e3409'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "1", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$),
  '111.5 329500 2955.156951', 'CONTROL: a carton short comes back at the 25.00 it left at, not at the cost set since');
select is(pg_temp.after($$select pg_temp.v('4104')$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  '450 0 none', 'meal boxes with no cost go out with none');
select is(pg_temp.after(
  $$select basis || ':' || value_minor from erp.stock_cost_ledger
     where stock_decision_id = pg_temp.u('e3409') and movement = 'in' and item_id = pg_temp.u('4101')$$,
  $$select pg_temp.cost('e3402', '4203', 25000)$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select pg_temp.cost('e3410', '4203', 30000, 'e3402')$$,
  $$select erp.receive_branch_order(pg_temp.u('e3409'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "1", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$,
  $$select erp.reverse_branch_order_receipt(pg_temp.u('e3411'), null, pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.reverse_branch_order_dispatch(pg_temp.u('e3412'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.cost_stock()$$),
  'dispatch:25000', 'a shortage costed after its dispatch was reversed still comes back at what that dispatch took (found in review)');
select is(pg_temp.after($$select pg_temp.v('4101')$$,
  $$select pg_temp.cost('e3402', '4203', 25000)$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.reverse_branch_order_dispatch(pg_temp.u('e3409'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$),
  '121.5 303750 2500', 'a dispatch reversed puts back what it took');

-- ---------------------------------------------------------------------------
-- Setting a cost (C3): its rules
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select (select string_agg(right(cost_decision_id::text, 5), ',') from erp.stock_valuation(pg_temp.u('907'), pg_temp.u('403'))
             where item_id = pg_temp.u('4111')) || ' / ' || pg_temp.v('4111')$$,
  $$select pg_temp.cost('e3402', '4226', 4000)$$,
  $$select pg_temp.cost('e3410', '4225', 850, 'e3402')$$),
  'e3410 / 100 85000 850', 'a cost is set against the one before it, in any pack, and the valuation names the latest as its stamp');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4226', 4000)$$, $$select pg_temp.cost('e3410', '4226', 4100)$$),
  '23001 stock_cost_stale', 'a cost stated against none, where one was set, is stale');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4226', 4000)$$, $$select pg_temp.cost('e3402', '4226', 4100, 'e3402')$$),
  '23505 stock_cost_decision_pkey', 'a retry is answered as a retry, before the stale check');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4226', 4000, null, '403', '904')$$),
  '23001 -', 'C4 CONTROL: the warehouse manager moves the stock and sets no cost');
select is(pg_temp.refusal($$select erp.stock_valuation(pg_temp.u('908'), pg_temp.u('404'))$$),
  '23001 -', 'C4 CONTROL: nor does the factory manager read what it is worth');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4226', -1)$$),
  '23514 stock_cost_decision_price_is_minor_units', 'a cost is nothing or more');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4227', 100)$$),
  'P0002 item_unit_exists', 'another brand''s pack answers as a missing one');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4209', 100)$$),
  'P0002 item_unit_exists', 'a retired pack takes no cost');
select is(pg_temp.refusal($$select pg_temp.cost('e3402', '4211', 100, null, '401')$$),
  '23001 stock_facility_holds_no_stock', 'a branch holds no stock to cost (Q-06)');
select is(pg_temp.refusal($$select erp.set_stock_cost(pg_temp.u('e3402'), null, pg_temp.u('4226'), 100, null, 'testing', pg_temp.u('907'), now())$$),
  '22023 stock_facility_required', 'a cost is set at a facility, never organisation-wide');
select is(pg_temp.refusal($$select erp.set_stock_cost(pg_temp.u('e3402'), pg_temp.u('403'), pg_temp.u('4226'), 100, null, ' ', pg_temp.u('907'), now())$$),
  '23514 stock_cost_decision_reason_is_stated', 'a cost states why');
select is(pg_temp.after($$select pg_temp.v('4111') || ' / ' || pg_temp.v('4111', '404')$$,
  $$select pg_temp.cost('e3402', '4226', 4000, null, '404')$$),
  '100 0 none / 0 0 800', 'a cost is the facility''s own: set at FA-001, which holds no rice, it prices none at WH-001');

-- ---------------------------------------------------------------------------
-- The record
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.stock_cost_ledger set value_minor = 0$$),
  '23001 -', 'the cost ledger is append-only, for the owner too');
select is(pg_temp.refusal($$delete from erp.stock_value$$),
  '23001 stock_value_never_deleted', 'a value is never deleted');
select is(pg_temp.after($$select pg_temp.drift() || ' / ' || (select erp.cost_stock()::text)$$,
  $$select pg_temp.cost('e3402', '4203', 25000)$$,
  $$select pg_temp.receive('e3401', '4')$$,
  $$select erp.dispatch_branch_order(pg_temp.u('e3408'), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null, pg_temp.u('904'), now())$$,
  $$select erp.receive_branch_order(pg_temp.u('e3409'), null, pg_temp.u('6403'),
      '[{"line_no": 1, "short_quantity": "1", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb, 'testing', null, null, null, pg_temp.u('904'), now())$$,
  $$select erp.stock_valuation(pg_temp.u('907'), null)$$),
  '0 / 0', 'after all that, every value is its balance''s and its ledger''s, and nothing is left to cost');

select * from finish();
rollback;

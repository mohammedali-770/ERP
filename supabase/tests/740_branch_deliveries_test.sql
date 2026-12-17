-- pgTAP · branch stock, step 3a: what a branch order brought goes into the branch's stock
--
-- 0074 (ADR-0080's step 3a addendum). When a branch records a receipt, what arrived usable,
-- sent less short less damaged, goes into its stock as a delivery_in; the supplier's reversal of
-- the receipt takes it out again. Refusals are asserted by the CONSTRAINT they name, through
-- pg_temp.refusal(). Every stateful case after the setup is rolled back.
--
-- The seed (0087): BR-002 (…0402) has approved order …6403 from WH-001 (…0403): line 1 is 2
-- cartons of 10 of item …4101 (pack …4203), line 2 is 50 pieces of item …4104 (pack …4211). The
-- warehouse manager …0904 sends it and receives it organisation-wide, as pgTAP 210 and 450 do.
-- BR-002 has no closing time (0076) until this suite sets one; …0903 works there.
-- Fixture ids are …0e74NN.

begin;
select plan(18);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only; db-fixtures never sees them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.line(p_no int, p_short text, p_damaged text) returns jsonb language sql immutable as $f$
  select jsonb_build_object('line_no', p_no, 'short_quantity', p_short, 'damaged_quantity', p_damaged)
$f$;

-- Sent from WH-001, and received with what was short and damaged on each line.
create function pg_temp.arrive(p_s1 text default '0', p_d1 text default '0', p_s2 text default '0', p_d2 text default '0',
                               p_id text default 'e7402')
returns void language sql as $f$
  select erp.dispatch_branch_order(pg_temp.u('e7401'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
  select erp.receive_branch_order(pg_temp.u(p_id), null, pg_temp.u('6403'),
    jsonb_build_array(pg_temp.line(1, p_s1, p_d1), pg_temp.line(2, p_s2, p_d2)),
    null, null, null, null, pg_temp.u('904'), now());
$f$;

create function pg_temp.reverse(p_id text default 'e7403') returns void language sql as $f$
  select erp.reverse_branch_order_receipt(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('6403'), 'testing', null,
                                          pg_temp.u('904'), now())
$f$;

create function pg_temp.on_hand(p_item text, p_facility text default '402') returns text language sql stable as $f$
  select coalesce((select trim_scale(b.on_hand)::text from erp.stock_balance b
                    where b.facility_id = pg_temp.u(p_facility) and b.item_id = pg_temp.u(p_item)), 'none')
$f$;

create function pg_temp.delivery(p_receipt text default 'e7402') returns text language sql stable as $f$
  select coalesce((select d.kind || ' at ' || f.code || ': '
                          || (select string_agg(e.line_no || '=' || i.code || ' ' || trim_scale(e.quantity) || ' ' || e.unit_key
                                                || ' ' || e.direction, ', ' order by e.line_no)
                                from erp.stock_ledger e join erp.item i on i.item_id = e.item_id
                               where e.decision_id = d.decision_id)
                     from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
                    where d.decision_id = erp.branch_delivery_id(pg_temp.u(p_receipt))), 'none')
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
-- A branch with no closing time holds no stock: its receipt moves only the supplier's
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.on_hand('4101') || ' ' || pg_temp.delivery()$$, 'select pg_temp.arrive()'),
  'none none', 'CONTROL: a receipt at a branch with no closing time puts nothing into its stock, as before 0074');

select erp.set_branch_closing(pg_temp.u('e7400'), pg_temp.u('402'), '23:00', null, 'testing', pg_temp.u('900'), now());

-- ---------------------------------------------------------------------------
-- What arrived usable goes in
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.on_hand('4101') || ' ' || pg_temp.on_hand('4104')$$, 'select pg_temp.arrive()'),
  '20 50', 'a whole delivery puts everything sent into the branch''s stock, in its base unit');

select is(pg_temp.after($$select pg_temp.on_hand('4101') || ' ' || pg_temp.on_hand('4104')$$,
                        $$select pg_temp.arrive('1', '0', '0', '10')$$),
  '10 40', 'what was short and what was damaged does not go in: damage stays the sender''s loss');

select is(pg_temp.after('select pg_temp.delivery()', $$select pg_temp.arrive('1', '0', '0', '10')$$),
  (select 'delivery_in at BR-002: 1=' || (select code from erp.item where item_id = pg_temp.u('4101')) || ' 1 carton in, 2='
          || (select code from erp.item where item_id = pg_temp.u('4104')) || ' 40 piece in'),
  'the delivery is its own stock decision at the branch, under the id worked out from the receipt''s, in the packs sent');

select is(pg_temp.after('select pg_temp.delivery()', $$select pg_temp.arrive('2', '0', '0', '0')$$),
  (select 'delivery_in at BR-002: 1=' || (select code from erp.item where item_id = pg_temp.u('4104')) || ' 50 piece in'),
  'a line that brought nothing usable is left out of the delivery');

select is(pg_temp.after('select pg_temp.delivery()', $$select pg_temp.arrive('1', '1', '0', '50')$$),
  'none', 'a receipt that brought nothing usable makes no delivery');

select is(pg_temp.after($$select pg_temp.on_hand('4101', '403')$$, 'select pg_temp.arrive()'),
  pg_temp.after($$select pg_temp.on_hand('4101', '403')$$,
                $$select erp.dispatch_branch_order(pg_temp.u('e7401'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now())$$),
  'the supplier''s stock moves as 0026 moved it: the delivery is the branch''s alone');

select is(pg_temp.after($$select d.business_date = erp.branch_day_for(d.occurred_at, f.tz_name, erp.branch_closing_at(f.facility_id, d.occurred_at))
                            from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
                           where d.decision_id = erp.branch_delivery_id(pg_temp.u('e7402'))$$, 'select pg_temp.arrive()'),
  'true', 'a delivery is dated by the branch''s closing time (Q-06)');

select is(pg_temp.after($$select (select l.expires_on from erp.stock_lot l
                                    join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                                   where e.decision_id = erp.branch_delivery_id(pg_temp.u('e7402')) and e.line_no = 1)
                                 is not distinct from
                                 (select min(s.expires_on) from erp.stock_lot_ledger x join erp.stock_lot s on s.lot_id = x.lot_id
                                   where x.decision_id = pg_temp.u('e7401') and x.item_id = pg_temp.u('4101') and x.direction = 'out')$$,
                          'select pg_temp.arrive()'),
  'true', 'what arrives carries the earliest expiry its dispatch took of the item');

-- ---------------------------------------------------------------------------
-- Only the receipt puts it in; only the receipt's reversal takes it out
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.post_stock(pg_temp.u('e7410'), 'delivery_in', pg_temp.u('402'), null,
                                                  jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '1')),
                                                  null, 'testing', null, pg_temp.u('903'), now())$$),
  '23001 branch_delivery_through_its_order', 'CONTROL: a delivery posted by anything but a receipt is refused');

select is(pg_temp.refusal($$select set_config('erp.branch_delivery', pg_temp.u('e7411')::text, true)$$,
                          $$select erp.post_stock(pg_temp.u('e7411'), 'delivery_in', pg_temp.u('403'), null,
                                                  jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '1')),
                                                  null, 'testing', null, pg_temp.u('904'), now())$$),
  '23001 branch_delivery_through_its_order', 'a delivery is a branch''s alone, even marked');

select is(pg_temp.refusal('select pg_temp.arrive()',
                          $$select erp.reverse_stock_decision(pg_temp.u('e7412'), pg_temp.u('402'), erp.branch_delivery_id(pg_temp.u('e7402')),
                                                              'testing', null, pg_temp.u('903'), now())$$),
  '23001 stock_dispatch_reversed_through_its_order', 'the stock route does not reverse a delivery: its receipt does');

select is(pg_temp.after($$select pg_temp.on_hand('4101') || ' ' || pg_temp.on_hand('4104') || ' '
                                 || (select s.reverses_decision_id = erp.branch_delivery_id(pg_temp.u('e7402'))
                                       from erp.stock_decision s where s.decision_id = erp.branch_delivery_id(pg_temp.u('e7403')))$$,
                        'select pg_temp.arrive()', 'select pg_temp.reverse()'),
  '0 0 true', 'the supplier''s reversal of the receipt takes the delivery back out of the branch, as its own reversal');

select is(pg_temp.after($$select pg_temp.on_hand('4101') || ' ' || pg_temp.delivery('e7404')$$,
                        $$select pg_temp.arrive('1', '0', '0', '0')$$, 'select pg_temp.reverse()',
                        $$select erp.receive_branch_order(pg_temp.u('e7404'), null, pg_temp.u('6403'),
                            jsonb_build_array(pg_temp.line(1, '0', '0'), pg_temp.line(2, '0', '0')),
                            null, null, null, null, pg_temp.u('904'), now())$$),
  (select '20 delivery_in at BR-002: 1=' || (select code from erp.item where item_id = pg_temp.u('4101')) || ' 2 carton in, 2='
          || (select code from erp.item where item_id = pg_temp.u('4104')) || ' 50 piece in'),
  'a receipt made again after its reversal puts in what it says arrived, once');

select is(pg_temp.after($$select pg_temp.on_hand('4101')$$,
                        $$select pg_temp.arrive('0', '0', '0', '0', 'e7405')$$,
                        $$select erp.record_stock_count(pg_temp.u('e7406'), pg_temp.u('402'), null,
                            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '2')),
                            'testing', pg_temp.u('903'), now())$$,
                        $$select pg_temp.reverse()$$),
  'refused 23001 stock_reversal_counted_since',
  'CONTROL: once the branch has counted what arrived, the receipt is not reversed: the count already holds it');

select is(pg_temp.after($$select pg_temp.on_hand('4101')$$,
                        'select pg_temp.arrive()',
                        $$select erp.record_stock_adjustment(pg_temp.u('e7407'), pg_temp.u('402'), 'adjustment', null,
                            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '1', 'direction', 'out')),
                            'testing', null, pg_temp.u('903'), now())$$,
                        $$select pg_temp.reverse()$$),
  '-10',
  'once the branch has used part of it, the receipt is reversed below nothing, with a warning (0311: below zero is recorded with a warning, owner Q4)');

select is(pg_temp.after($$select pg_temp.on_hand('4101', '403')$$, 'select pg_temp.arrive()', 'select pg_temp.reverse()'),
  pg_temp.after($$select pg_temp.on_hand('4101', '403')$$,
                $$select erp.dispatch_branch_order(pg_temp.u('e7401'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now())$$),
  'a reversal leaves the supplier as the dispatch left it, as 0026 did');

select is(pg_temp.refusal('select pg_temp.arrive()',
                          $$select erp.receive_branch_order(pg_temp.u('e7402'), null, pg_temp.u('6403'),
                              jsonb_build_array(pg_temp.line(1, '0', '0'), pg_temp.line(2, '0', '0')),
                              null, null, null, null, pg_temp.u('904'), now())$$),
  pg_temp.refusal('select pg_temp.arrive()', 'select pg_temp.arrive()'),
  'a retried receipt is answered as 0026 answers it, and puts nothing in twice');

select * from finish();
rollback;

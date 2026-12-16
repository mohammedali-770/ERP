-- pgTAP · returns to a supplier: goods sent back against the receipt they came in on
--
-- 0042 is Wave 2's gap 39: a stock decision of kind 'supplier_return', bound line for line to the
-- purchase receipt it sends back, never more than that receipt brought in less what was already
-- sent back, and costed at the average as every outward movement is (ADR-0052). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 410: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed (0080): purchase order …5902 is approved at WH-001 (…0403) from …5103 for 20 bags of
-- rice (line 1, …4226, 5 kg, 45.00 a bag) and 10 cartons of cola (line 2, …4210, 24 cans, 36.00
-- a carton). Every case first receives 4 bags and 2 cartons of it (receipt …0e4201).
--
-- Who: the warehouse manager (…0904) buys and moves stock at WH-001; the administrator (…0900)
-- everywhere; the accountant (…0907) reads orders and holds no stock.
--
-- Fixture ids are …0e42NN, a range no seed row and no other suite uses.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- The receipt every case starts from: 4 bags of rice and 2 cartons of cola, at WH-001.
create function pg_temp.receive() returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u('e4201'), pg_temp.u('403'), pg_temp.u('5902'), null,
           '[{"line_no": 1, "quantity": "4"}, {"line_no": 2, "quantity": "2"}]'::jsonb, 'DN-420',
           pg_temp.u('904'), now())
$f$;

create function pg_temp.send(p_id text, p_lines jsonb, p_actor text default '904', p_facility text default '403',
                             p_receipt text default 'e4201')
returns void language sql as $f$
  select erp.return_to_supplier(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_receipt), p_lines,
                                'damaged on arrival', null, pg_temp.u(p_actor), now())
$f$;

-- A return line: the receipt's line and a quantity in its pack.
create function pg_temp.l(p_line integer, p_qty text) returns jsonb language sql immutable as $f$
  select jsonb_build_array(jsonb_build_object('receipt_line_no', p_line, 'quantity', p_qty))
$f$;

create function pg_temp.undo(p_id text, p_target text) returns void language sql as $f$
  select erp.reverse_stock_decision(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_target), 'testing', null,
                                    pg_temp.u('904'), now())
$f$;

-- A capability hidden organisation-wide, recorded as 0010's route would record it.
create function pg_temp.hide(p_capability text, p_decision text) returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, erp.capability_org_scope(), 'hidden', pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
$f$;

-- What each receipt line may still send back, as line:returnable.
create function pg_temp.left_() returns text language sql stable as $f$
  select string_agg(receipt_line_no || ':' || returnable, ',' order by receipt_line_no)
    from erp.supplier_returnable(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('e4201'))
$f$;

create function pg_temp.on_hand(p_item text) returns text language sql stable as $f$
  select coalesce((select trim_scale(on_hand)::text from erp.stock_balance
                    where facility_id = pg_temp.u('403') and item_id = pg_temp.u(p_item)), 'none')
$f$;

-- How many facts break "the lots hold the stock above zero" (ADR-0037 §3), as 230 asks it.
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
-- Structure
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('supplier_return', 'supplier_return_line')),
  0::bigint, 'the runtime holds no privilege on either table: the route and the reads only');
select ok(has_function_privilege('erp_app', 'erp.return_to_supplier(uuid, uuid, uuid, jsonb, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.supplier_returnable(uuid, uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.supplier_returns(uuid, uuid, date, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.receipt_returnable(uuid)', 'execute'),
  'the runtime calls the route and the reads, and not the helper');

-- ---------------------------------------------------------------------------
-- A return
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.left_()$$, $$select pg_temp.receive()$$),
  '1:4,2:2', 'a receipt may send back all it brought in, line by line, in its own pack');
select is(pg_temp.after(
  $$select pg_temp.on_hand('4111') || ' ' || pg_temp.on_hand('4103') || ' ' || pg_temp.left_()$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '1') || pg_temp.l(2, '1'))$$),
  '115 1038 1:3,2:1', 'a bag and a carton sent back leave the warehouse in base units, and leave the receipt less to send');
select is(pg_temp.after(
  $$select string_agg(kind || ':' || direction || ':' || trim_scale(base_quantity), ',' order by line_no)
      from erp.stock_ledger where decision_id = pg_temp.u('e4202')$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '1') || pg_temp.l(2, '1'))$$),
  'supplier_return:out:5,supplier_return:out:24', 'a return is one stock decision of its kind, out, line for ledger line');
select is(pg_temp.after(
  $$select credit_minor || ' ' || supplier_code || ' ' || jsonb_array_length(lines) || ' ' || reversed
      from erp.supplier_returns(pg_temp.u('904'), pg_temp.u('403'), current_date - 2, current_date + 3)$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '2') || pg_temp.l(2, '1'))$$),
  (select '12600 ' || code || ' 2 false' from erp.supplier where supplier_id = pg_temp.u('5103')),
  'the supplier owes back what was sent at the price bought, before VAT: 2 × 45.00 + 1 × 36.00');
select is(pg_temp.after(
  $$select string_agg(trim_scale(received)::text, ',' order by line_no) from erp.purchase_order_received(pg_temp.u('5902'))$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '4'))$$),
  '4,2', 'CONTROL: a return leaves the order received: what was sent back is not still to come');
select is(pg_temp.after($$select pg_temp.hold()$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '3') || pg_temp.l(2, '2'))$$),
  '0', 'the lots still hold the stock above zero: a return draws its lots as every outward movement does');
select is(pg_temp.after(
  $$select count(*)::text from erp.stock_cost_ledger c join erp.stock_ledger e on e.entry_id = c.entry_id
     where e.decision_id = pg_temp.u('e4202') and c.movement = 'out'$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '1') || pg_temp.l(2, '1'))$$,
  $$select erp.cost_stock()$$),
  '2', 'a return is costed out at the average, as every outward movement is');

-- ---------------------------------------------------------------------------
-- Never more than came in (L: supplier_return_within_receipt)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', pg_temp.l(1, '4.5'))$$),
  '23514 supplier_return_within_receipt', 'a return of more than its receipt line brought in is refused');
select is(pg_temp.refusal($$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '3'))$$, $$select pg_temp.send('e4203', pg_temp.l(1, '2'))$$),
  '23514 supplier_return_within_receipt', 'CONTROL: two returns together are held to what came in, not each alone');
select is(pg_temp.after($$select pg_temp.left_()$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '3'))$$, $$select pg_temp.undo('e4203', 'e4202')$$,
  $$select pg_temp.send('e4204', pg_temp.l(1, '4'))$$),
  '1:0,2:2', 'a return reversed from the stock route frees what it sent back');
select is(pg_temp.after(
  $$select reversed::text from erp.supplier_returns(pg_temp.u('904'), pg_temp.u('403'), current_date - 2, current_date + 3)$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '3'))$$, $$select pg_temp.undo('e4203', 'e4202')$$),
  'true', 'a reversed return is still listed, marked reversed');

-- ---------------------------------------------------------------------------
-- A receipt and its returns
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.receive()$$,
  $$select erp.reverse_purchase_receipt(pg_temp.u('e4202'), pg_temp.u('403'), pg_temp.u('e4201'), 'testing', null,
                                        pg_temp.u('904'), now())$$,
  $$select pg_temp.send('e4203', pg_temp.l(1, '1'))$$),
  '23001 supplier_return_of_a_reversed_receipt', 'a reversed receipt has nothing to send back');
select is(pg_temp.refusal($$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '1'))$$,
  $$select erp.reverse_purchase_receipt(pg_temp.u('e4203'), pg_temp.u('403'), pg_temp.u('e4201'), 'testing', null,
                                        pg_temp.u('904'), now())$$),
  '23001 purchase_receipt_has_supplier_returns',
  'CONTROL: a receipt is not reversed while a return of it stands, or it takes out goods already gone');
select is(pg_temp.after($$select pg_temp.on_hand('4111')$$,
  $$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', pg_temp.l(1, '1'))$$, $$select pg_temp.undo('e4203', 'e4202')$$,
  $$select erp.reverse_purchase_receipt(pg_temp.u('e4204'), pg_temp.u('403'), pg_temp.u('e4201'), 'testing', null,
                                        pg_temp.u('904'), now())$$),
  '100', 'once the return is reversed, the receipt may be, and the stock is as it was');
select is(pg_temp.refusal($$select pg_temp.receive()$$,
  $$select erp.reverse_stock_decision(pg_temp.u('e4202'), pg_temp.u('403'), pg_temp.u('e4201'), 'testing', null,
                                      pg_temp.u('904'), now())$$),
  '23001 stock_receipt_reversed_through_its_order', 'the stock route still reverses no receipt');

-- ---------------------------------------------------------------------------
-- What a request may say
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', '[]'::jsonb)$$),
  '23514 stock_lines_are_stated', 'a return states its lines');
select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', pg_temp.l(1, '1') || pg_temp.l(1, '1'))$$),
  '23514 stock_line_repeats', 'a receipt line is sent back once in a return');
select is(pg_temp.refusal($$select pg_temp.receive()$$,
  $$select pg_temp.send('e4202', '[{"receipt_line_no": 1, "quantity": 1}]'::jsonb)$$),
  '23514 stock_quantity_is_valid', 'a quantity is decimal text, never a number');
select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', pg_temp.l(3, '1'))$$),
  'P0002 purchase_receipt_line_exists', 'a line the receipt does not have is refused by name');
select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', pg_temp.l(1, '1'), '900', '404')$$),
  'P0002 purchase_receipt_exists', 'a receipt is sent back only from the facility it came in at');
select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.send('e4202', pg_temp.l(1, '1'), '907')$$),
  '23001 -', 'the accountant, who reads orders and holds no stock, sends nothing back');
select is(pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.hide('procurement.suppliers', 'e4230')$$,
                          $$select pg_temp.send('e4202', pg_temp.l(1, '1'))$$)
          || ' / ' || pg_temp.refusal($$select pg_temp.receive()$$, $$select pg_temp.hide('procurement.suppliers', 'e4231')$$,
                                      $$select pg_temp.left_()$$),
  '23001 - / 23001 -', 'IAM-006: with suppliers hidden, a return, which names its supplier, is neither made nor read');
select is(pg_temp.refusal($$select pg_temp.hide('inventory.items', 'e4232')$$,
                          $$select erp.supplier_returns(pg_temp.u('904'), pg_temp.u('403'), current_date, current_date + 1)$$),
  '23001 -', 'IAM-006: nor with items hidden, since every line names its item');
select is(pg_temp.refusal($$select erp.supplier_returns(pg_temp.u('904'), pg_temp.u('403'), current_date, current_date)$$),
  '22023 supplier_return_period', 'a period is at least a day');

select * from finish();
rollback;

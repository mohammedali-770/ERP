-- pgTAP · the supplier's batch number on a purchase receipt line (0110)
--
-- The owner's answer C to the lots pack (2026-12-17, ADR-0037): a receipt line may keep the
-- supplier's own batch number from the label, for a recall. It is optional on every line, kept
-- on the receipt line, written once, and read on the lot that line began. Cases marked CONTROL
-- are why the suite exists.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back
-- whatever they did, and the suite rolls back at the end.
--
-- The seed: purchase order …5902 is approved at WH-001 (…0403) for 20 bags of rice (line 1,
-- …4226, 5 kg; item …4111) and 10 cartons of cola (line 2; item …4103). Neither has a lot rule;
-- each holds one opening lot of unknown expiry. The warehouse manager (…0904) receives there.
--
-- Fixture ids are …0eb0NN, a range no seed row and no other suite uses.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A receipt line: the order's line, a quantity, and the supplier's batch number as JSON where given.
create function pg_temp.r(p_line integer, p_qty text, p_lot jsonb default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('line_no', p_line, 'quantity', p_qty)
         || case when p_lot is null then '{}'::jsonb else jsonb_build_object('supplier_lot', p_lot) end
$f$;

create function pg_temp.receive(p_id text, p_lines jsonb) returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('5902'), null, p_lines, null,
                                    pg_temp.u('904'), now())
$f$;

-- What the lot read answers for an item at WH-001: each lot's beginning and its batch number.
create function pg_temp.lots(p_item text) returns text language sql volatile as $f$
  select string_agg(x.begun_kind || ':' || coalesce(x.supplier_lot, '-'), ',' order by x.begun_on, x.code)
    from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u(p_item), true) x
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

select has_column('erp', 'purchase_receipt_line', 'supplier_lot', 'a receipt line has a place for the supplier''s batch number');
select col_is_null('erp', 'purchase_receipt_line', 'supplier_lot', 'and it is optional');
select ok(has_function_privilege('erp_app', 'erp.stock_lots(uuid, uuid, uuid, boolean)', 'execute'),
  'the runtime still reads lots, after the read was made again');
select ok(not has_function_privilege('public', 'erp.stock_lots(uuid, uuid, uuid, boolean)', 'execute'),
  'and PUBLIC does not');
select is((select count(*) from erp.purchase_receipt_line where supplier_lot is not null), 0::bigint,
  'no seeded receipt line states one');

-- ---------------------------------------------------------------------------
-- Stated, kept and shown on the lot
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(order_line_no || ':' || coalesce(supplier_lot, '-'), ',' order by order_line_no)
      from erp.purchase_receipt_line where decision_id = pg_temp.u('eb001')$$,
  $$select pg_temp.receive('eb001', jsonb_build_array(pg_temp.r(1, '2', '"  RB-2611-A7  "'), pg_temp.r(2, '1')))$$),
  '1:RB-2611-A7,2:-', 'a line keeps the batch number stated, less its outer spaces; a line that states none keeps none');

select is(pg_temp.after(
  $$select pg_temp.lots('4111')$$,
  $$select pg_temp.receive('eb002', jsonb_build_array(pg_temp.r(1, '2', '"RB-2611-A7"')))$$),
  'opening:-,receipt:RB-2611-A7', 'the lot the receipt began shows its batch number; the opening lot shows none');

select is(pg_temp.after(
  $$select pg_temp.lots('4103')$$,
  $$select pg_temp.receive('eb003', jsonb_build_array(pg_temp.r(2, '1', 'null')))$$),
  'opening:-,receipt:-', 'JSON null is none, and the lot shows none');

select is(pg_temp.after(
  $$select (select x.supplier_lot from erp.stock_lots(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('4111'), true) x
             where x.begun_kind = 'receipt')$$,
  $$select pg_temp.receive('eb004', jsonb_build_array(pg_temp.r(1, '2', '"دفعة ٧"')))$$),
  'دفعة ٧', 'Arabic text is kept as written');

-- ---------------------------------------------------------------------------
-- Refused
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.receive('eb005', jsonb_build_array(pg_temp.r(1, '2', '12345')))$$),
  '23514 purchase_receipt_line_supplier_lot_is_canonical', 'a batch number sent as a number is refused, never read as text');
select is(pg_temp.refusal($$select pg_temp.receive('eb006', jsonb_build_array(pg_temp.r(1, '2', '"   "')))$$),
  '23514 purchase_receipt_line_supplier_lot_is_canonical', 'one of spaces alone is refused, not kept as none');
select is(pg_temp.refusal($$select pg_temp.receive('eb007', jsonb_build_array(pg_temp.r(1, '2', to_jsonb(repeat('x', 65)))))$$),
  '23514 purchase_receipt_line_supplier_lot_is_canonical', 'more than 64 characters is refused');
select is(pg_temp.refusal($$select pg_temp.receive('eb008', jsonb_build_array(pg_temp.r(1, '2', to_jsonb(repeat('x', 64)))))$$),
  'none', '64 characters is kept');
select is(pg_temp.refusal($$select pg_temp.receive('eb009', jsonb_build_array(pg_temp.r(1, '2', to_jsonb(E'A1\nB2'::text))))$$),
  '23514 purchase_receipt_line_supplier_lot_is_canonical', 'a batch number on two lines is refused');

-- CONTROL: the column's own check holds a write the route never makes, the owner's included.
select is(pg_temp.refusal($$insert into erp.purchase_receipt_line (decision_id, line_no, purchase_order_id, order_line_no,
                                                                    item_unit_id, quantity, supplier_lot)
                             values (pg_temp.u('eb010'), 1, pg_temp.u('5902'), 1, pg_temp.u('4226'), 1, ' padded ')$$),
  '23514 purchase_receipt_line_supplier_lot_is_canonical', 'CONTROL: a padded batch number is refused by the table itself');

-- CONTROL: written once. A recall reads what was received; nobody corrects it afterwards.
select is(pg_temp.refusal($$select pg_temp.receive('eb011', jsonb_build_array(pg_temp.r(1, '2', '"RB-1"')))$$,
                          $$update erp.purchase_receipt_line set supplier_lot = 'RB-2' where decision_id = pg_temp.u('eb011')$$),
  '23001 -', 'CONTROL: a receipt line''s batch number never changes once received');

-- An unknown key is still refused: the new one is the only one added.
select is(pg_temp.refusal($$select pg_temp.receive('eb012', jsonb_build_array(pg_temp.r(1, '2') || '{"lot_code": "x"}'))$$),
  '23514 purchase_receipt_lines_are_stated', 'any other key on a receipt line is still refused');

select * from finish();
rollback;

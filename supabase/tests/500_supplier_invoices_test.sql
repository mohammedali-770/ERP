-- pgTAP · supplier invoices: what a supplier billed for goods received, checked three ways
--
-- 0050 is the first of module 21 (Wave 5 of the feature-gap plan): an invoice against one
-- purchase order that has received goods, checked against the order and the receipts as it is
-- recorded, matched or waiting for someone who did not record it (ADR-0060). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 290: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: WH-001-PO-20261001-0001 (…5903) is approved, from SUP-PACK (…5102, terms 60 days),
-- 15 cartons of meal boxes (line 1) at 400.00 a carton, VAT 15%, nothing received.
-- WH-001-PO-20260930-0002 (…5902) is approved by the limit, from SUP-LOCAL (…5103), at 0% VAT:
-- 20 bags of rice at 45.00 (line 1) and 10 cartons of cola at 36.00 (line 2).
-- WH-001-PO-20260930-0001 (…5901) is still pending. Each case receives what it needs first.
--
-- Who: the accountant (…0907), organisation-wide, records and voids; the administrator
-- (…0900), who approves, and never what they recorded; the warehouse manager (…0904), who
-- receives and holds nothing here; a branch worker (…0901), who holds nothing anywhere here.
--
-- Fixture ids are …0e50NN, a range no seed row and no other suite uses.

begin;
select plan(51);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

-- Goods arrive against an order at WH-001, received by the warehouse manager.
create function pg_temp.receive(p_id text, p_order text, p_lines jsonb) returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_order), null, p_lines, null,
                                    pg_temp.u('904'), now())
$f$;

-- An invoice line: the order line, a quantity as text, a price in halalas.
create function pg_temp.l(p_line integer, p_qty text, p_price bigint) returns jsonb language sql immutable as $f$
  select jsonb_build_object('line_no', p_line, 'quantity', p_qty, 'price_minor', p_price)
$f$;

create function pg_temp.bill(p_id text, p_invoice text, p_order text, p_number text, p_vat bigint, p_total bigint,
                             p_lines jsonb, p_actor text default '907', p_date date default null,
                             p_due date default null)
returns void language sql as $f$
  select erp.record_supplier_invoice(pg_temp.u(p_id), pg_temp.u(p_invoice), pg_temp.u(p_order), p_number,
                                     coalesce(p_date, pg_temp.today()), p_due, p_vat, p_total, p_lines, 'testing',
                                     pg_temp.u(p_actor), now())
$f$;

create function pg_temp.decide(p_id text, p_invoice text, p_kind text, p_actor text default '900')
returns void language sql as $f$
  select erp.decide_supplier_invoice(pg_temp.u(p_id), pg_temp.u(p_invoice), p_kind, 'testing', pg_temp.u(p_actor), now())
$f$;

-- The usual first steps: ten cartons of meal boxes received against …5903.
create function pg_temp.ten() returns text language sql immutable as $f$
  select $s$select pg_temp.receive('e5001', '5903', '[{"line_no": 1, "quantity": "10"}]'::jsonb)$s$
$f$;

create function pg_temp.state(p_invoice text) returns text language sql stable as $f$
  select coalesce((select state from erp.supplier_invoice where supplier_invoice_id = pg_temp.u(p_invoice)), 'none')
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
              and table_name in ('supplier_invoice_decision', 'supplier_invoice', 'supplier_invoice_line')),
  0::bigint, 'the runtime holds no privilege on the three tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.record_supplier_invoice(uuid, uuid, uuid, text, date, date, bigint, bigint, jsonb, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.decide_supplier_invoice(uuid, uuid, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_supplier_invoice(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.purchase_order_invoiced(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.supplier_invoice_is_fixed()', 'execute')
          and not has_function_privilege('erp_app', 'erp.assert_supplier_invoice_reads(uuid)', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is((select string_agg(role_key || ':' || action, ',' order by role_key, action) from erp.role_permission
            where capability_key = 'finance.supplier_invoices' and role_key = 'administrator'),
  'administrator:approve,administrator:read,administrator:write', 'the migration grants the administrator alone, as every module''s');
select is((select count(*) from erp.capability_decision where capability_key = 'finance.supplier_invoices'
            and decision_id <> pg_temp.u('c050')), 0::bigint,
  'nothing but the suites'' seed opens supplier invoices: a real database keeps it hidden (F6)');

-- ---------------------------------------------------------------------------
-- The number's key
-- ---------------------------------------------------------------------------

select is(erp.supplier_invoice_number_key('INV-001'), 'inv001', 'case and punctuation are not part of a number');
select is(erp.supplier_invoice_number_key(' inv 001 '), 'inv001', 'nor are spaces');
select is(erp.supplier_invoice_number_key('INV-٠٠١'), 'inv001', 'Arabic-Indic digits are the digits they are');

-- ---------------------------------------------------------------------------
-- Recording, and the three-way check (PRC-007)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select state || ' ' || subtotal_minor || ' ' || vat_minor || ' ' || total_minor || ' ' || expected_vat_minor
           || ' ' || (due_date - invoice_date) || ' ' || number || ' ' || (facility_id = pg_temp.u('403'))
      from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', '  INV-001 ', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'matched 400000 60000 460000 60000 60 INV-001 true',
  'ten cartons billed at the order''s price, VAT at its rate: matched, due on the supplier''s terms, the number trimmed');
select is(pg_temp.after(
  $$select (due_date - invoice_date)::text from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)),
                        p_due => pg_temp.today(7))$$),
  '7', 'a due date stated is the one kept');
select is(pg_temp.after(
  $$select state || ' ' || price_differs || ' ' || quantity_differs || ' ' || order_price_minor || ' ' || amount_minor
      from erp.supplier_invoice i join erp.supplier_invoice_line l using (supplier_invoice_id)
     where i.supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 61500, 471500, jsonb_build_array(pg_temp.l(1, '10', 41000)))$$),
  'pending true false 40000 410000', 'CONTROL: a price that is not the order''s is a difference, and the invoice waits');
select is(pg_temp.after(
  $$select state || ' ' || price_differs || ' ' || quantity_differs || ' ' || available_quantity
      from erp.supplier_invoice i join erp.supplier_invoice_line l using (supplier_invoice_id)
     where i.supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)))$$),
  'pending false true 10', 'CONTROL: billing more than was received is a difference');
select is(pg_temp.after(
  $$select state || ' ' || vat_differs || ' ' || total_differs from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 59999, 459999, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'pending true false', 'CONTROL: VAT that is not the lines at the order''s rate is a difference');
select is(pg_temp.after(
  $$select state || ' ' || vat_differs || ' ' || total_differs from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460100, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'pending false true', 'CONTROL: a total that is not the lines plus the VAT is a difference');
select is(pg_temp.after(
  $$select state || ' ' || subtotal_minor || ' ' || expected_vat_minor from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5091')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 15, 115, jsonb_build_array(pg_temp.l(1, '0.0025', 40000)))$$),
  'matched 100 15', 'a fraction of a carton is billed to the halala, rounded, and the VAT on it too');
select is(pg_temp.after(
  $$select pg_temp.state('e5092') || ' ' || (select available_quantity::text from erp.supplier_invoice_line
                                             where supplier_invoice_id = pg_temp.u('e5092'))$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 36000, 276000, jsonb_build_array(pg_temp.l(1, '6', 40000)))$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'INV-002', 36000, 276000, jsonb_build_array(pg_temp.l(1, '6', 40000)))$$),
  'pending 4', 'CONTROL: what an earlier invoice billed is not billed again; six and six of ten waits');
select is(pg_temp.after(
  $$select pg_temp.state('e5092')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_rejected')$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'INV-002', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'matched', 'a rejected invoice bills nothing: the ten are billed again, matched');
select is(pg_temp.after(
  $$select pg_temp.state('e5091')$$,
  $$select pg_temp.receive('e5001', '5902', '[{"line_no": 1, "quantity": "20"}, {"line_no": 2, "quantity": "4"}]'::jsonb)$$,
  $$select pg_temp.bill('e5011', 'e5091', '5902', 'L-77', 0, 104400,
                        jsonb_build_array(pg_temp.l(1, '20', 4500), pg_temp.l(2, '4', 3600)))$$),
  'matched', 'an order at 0% VAT, two lines, one received in part: matched on what arrived');

select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'inv 001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  '23505 supplier_invoice_number_once', 'CONTROL: a repeated invoice number is stopped, however it is written (gap 58)');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'INV-٠٠١', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  '23505 supplier_invoice_number_once', 'in Arabic-Indic digits too');
select is(pg_temp.after(
  $$select pg_temp.state('e5092')$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_voided', '907')$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'matched', 'a voided invoice frees its number and its quantities');
select is(pg_temp.after(
  $$select pg_temp.state('e5092')$$,
  pg_temp.ten(),
  $$select pg_temp.receive('e5002', '5902', '[{"line_no": 1, "quantity": "1"}]'::jsonb)$$,
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.bill('e5012', 'e5092', '5902', 'INV-001', 0, 4500, jsonb_build_array(pg_temp.l(1, '1', 4500)))$$),
  'matched', 'another supplier''s invoice may carry the same number');

select is(pg_temp.refusal(
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  '23001 supplier_invoice_order_nothing_received', 'an order with nothing received is not invoiced');
select is(pg_temp.refusal(
  $$select pg_temp.bill('e5011', 'e5091', '5901', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  '23001 supplier_invoice_order_not_invoiceable', 'nor is a pending order');
select is(pg_temp.refusal(
  $$select pg_temp.bill('e5011', 'e5091', 'e5099', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  'P0002 purchase_order_exists', 'nor an order that does not exist');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)), p_date => pg_temp.today(2))$$),
  '23514 supplier_invoice_date_is_stated', 'an invoice is not dated ahead');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)), p_due => pg_temp.today(-1))$$),
  '23514 supplier_invoice_decision_shape', 'nor due before its date');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(2, '1', 0)))$$),
  'P0002 supplier_invoice_line_against_its_order_line', 'a line bills a line the order has');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0), pg_temp.l(1, '2', 0)))$$),
  '23514 supplier_invoice_line_order_line_once', 'once');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0) || '{"quantity": 1}'))$$),
  '23514 supplier_invoice_line_quantity_is_exact', 'a quantity is decimal text, never a JSON number');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0) || '{"price_minor": "0"}'))$$),
  '23514 supplier_invoice_line_price_is_minor_units', 'a price is a whole JSON number of halalas, never text to be guessed at');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0) || '{"item_unit_id": "x"}'))$$),
  '23514 supplier_invoice_lines_are_stated', 'a line carries its order line, quantity and price, and nothing else');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', ' - ', 0, 0, jsonb_build_array(pg_temp.l(1, '1', 0)))$$),
  '23514 supplier_invoice_number_is_canonical', 'a number has a letter or a digit');

-- ---------------------------------------------------------------------------
-- Deciding (PRC-004, F5)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.state('e5091') || ' ' || (select string_agg(kind, ',' order by seq) from erp.supplier_invoice_decision
                                              where supplier_invoice_id = pg_temp.u('e5091'))$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_approved')$$),
  'approved invoice_recorded,invoice_approved', 'the administrator approves the accountant''s differences');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)), '900')$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_approved')$$),
  '23001 supplier_invoice_self_approval', 'CONTROL: nobody approves an invoice they recorded, the administrator included');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)), '900')$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_approved', '907')$$),
  '23001 -', 'the accountant, who records, holds no approve');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_approved')$$),
  '23001 supplier_invoice_not_pending', 'a matched invoice is not waiting for anyone');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_voided', '907')$$,
  $$select pg_temp.decide('e5014', 'e5091', 'invoice_voided', '907')$$),
  '23001 supplier_invoice_is_finished', 'a voided invoice stays voided');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_paid')$$),
  '23514 supplier_invoice_decision_kind_is_known', 'nothing here pays (F3)');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$select pg_temp.bill('e5011', 'e5092', '5903', 'INV-002', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  '23505 supplier_invoice_decision_pkey', 'a retry is answered as one');

-- ---------------------------------------------------------------------------
-- Who may (IAM-003, F4)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)), '904')$$),
  '23001 -', 'CONTROL: the warehouse manager, who receives, does not record what is billed');
select is(pg_temp.refusal($$select * from erp.supplier_invoices(pg_temp.u('901'), null, null, null, 50)$$),
  '23001 -', 'a branch worker reads no invoice');
select is(pg_temp.refusal($$select * from erp.purchase_orders_to_invoice(pg_temp.u('908'), null)$$),
  '23001 -', 'nor does the factory manager');

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(number || ':' || lines_to_bill, ',' order by number)
      from erp.purchase_orders_to_invoice(pg_temp.u('907'), null)$$,
  pg_temp.ten(),
  $$select pg_temp.receive('e5002', '5902', '[{"line_no": 2, "quantity": "4"}]'::jsonb)$$),
  'WH-001-PO-20260930-0002:1,WH-001-PO-20261001-0001:1', 'the orders with something received and not billed');
select is(pg_temp.after(
  $$select coalesce(string_agg(number, ','), 'none') from erp.purchase_orders_to_invoice(pg_temp.u('907'), null)$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$),
  'none', 'an order billed for all it received leaves the list');
select is(pg_temp.after(
  $$select (x ->> 'ordered') || ' ' || (x ->> 'received') || ' ' || (x ->> 'invoiced') || ' ' || (x ->> 'price_minor') || ' ' || g.payment_terms_days
      from erp.purchase_order_for_invoice(pg_temp.u('907'), pg_temp.u('5903')) g, jsonb_array_elements(g.lines) x$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 24000, 184000, jsonb_build_array(pg_temp.l(1, '4', 40000)))$$),
  '15 10 4 40000 60', 'an order, as an invoice against it is entered: ordered, received, billed, the price and the terms');
select is(pg_temp.after(
  $$select g.state || ' ' || jsonb_array_length(g.history) || ' ' || (g.lines -> 0 ->> 'code') || ' ' || (g.lines -> 0 ->> 'quantity_differs')
      from erp.get_supplier_invoice(pg_temp.u('907'), pg_temp.u('e5091')) g$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 72000, 552000, jsonb_build_array(pg_temp.l(1, '12', 40000)))$$,
  $$select pg_temp.decide('e5013', 'e5091', 'invoice_rejected')$$),
  'rejected 2 PK-MEAL-BOX-M true', 'one invoice, whole: its check and its history');
select is(pg_temp.after(
  $$select string_agg(number || ':' || state || ':' || differs, ',' order by seq desc)
      from erp.supplier_invoices(pg_temp.u('907'), null, null, null, 50)$$,
  pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 24000, 184000, jsonb_build_array(pg_temp.l(1, '4', 40000)))$$,
  $$select pg_temp.bill('e5012', 'e5092', '5903', 'INV-002', 40000, 300000, jsonb_build_array(pg_temp.l(1, '7', 40000)))$$),
  'INV-002:pending:true,INV-001:matched:false', 'the list, newest first, with whether each differs');
select is(pg_temp.refusal($$select * from erp.get_supplier_invoice(pg_temp.u('907'), pg_temp.u('e5099'))$$),
  'P0002 supplier_invoice_exists', 'an invoice that does not exist says so');

-- ---------------------------------------------------------------------------
-- Records are records (F2)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$update erp.supplier_invoice set total_minor = 1 where supplier_invoice_id = pg_temp.u('e5091')$$),
  '23001 supplier_invoice_fixed', 'CONTROL: an invoice is fixed as recorded, by the owner too');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$update erp.supplier_invoice set state = 'pending' where supplier_invoice_id = pg_temp.u('e5091')$$),
  '23001 supplier_invoice_state_moves_forward', 'its state moves only forward');
select is(pg_temp.refusal(pg_temp.ten(),
  $$select pg_temp.bill('e5011', 'e5091', '5903', 'INV-001', 60000, 460000, jsonb_build_array(pg_temp.l(1, '10', 40000)))$$,
  $$delete from erp.supplier_invoice_line$$),
  '23001 -', 'its lines are written once');

select * from finish();
rollback;

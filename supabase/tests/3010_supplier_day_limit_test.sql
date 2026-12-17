-- pgTAP · a purchase approval limit counts the day's orders to one supplier together (0301, ADR-0301)
--
-- The seed (0080): WH-001 (…0403) has a limit of 5,000.00 (…6101), set by the administrator.
-- The warehouse manager (…0904) raises from the poultry supplier (…5101) in cartons of chicken
-- (…4203) and from the local supplier (…5103) in bags of rice (…4226). Fixture ids …0f30NN.

begin;
select plan(8);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

-- n cartons of chicken at 125.00 from the poultry supplier, at WH-001, by the warehouse manager.
create function pg_temp.chicken(p_order text, p_cartons text, p_supplier text default '5101', p_unit text default '4203')
returns text language plpgsql as $f$
begin
  perform erp.raise_purchase_order(gen_random_uuid(), pg_temp.u(p_order), pg_temp.u('403'), pg_temp.u(p_supplier), 1500,
    jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_cartons, 'price_minor', 12500)),
    'testing', pg_temp.u('904'), now());
  return (select o.state from erp.purchase_order o where o.purchase_order_id = pg_temp.u(p_order));
end
$f$;

create function pg_temp.reject(p_order text) returns text language plpgsql as $f$
begin
  perform erp.decide_purchase_order(gen_random_uuid(), pg_temp.u('403'), pg_temp.u(p_order), 'order_rejected',
    'split to get round the limit', pg_temp.u('907'), now());
  return (select o.state from erp.purchase_order o where o.purchase_order_id = pg_temp.u(p_order));
end
$f$;

select is(pg_temp.chicken('f3001', '24'), 'approved', 'an order of 3,000.00 is within the 5,000.00 limit');
select is(pg_temp.chicken('f3002', '24'), 'pending',
  'a second of 3,000.00 to the same supplier the same day is not: together they are 6,000.00');
select is(pg_temp.chicken('f3003', '15'), 'pending',
  'nor is a third of 1,875.00 while the second still waits: it is on order too');
select is(pg_temp.chicken('f3004', '20', '5103', '4226'), 'approved',
  'CONTROL: another supplier the same day is judged on its own');

select is(pg_temp.reject('f3002') || ',' || pg_temp.reject('f3003'), 'rejected,rejected',
  'the accountant rejects the two waiting');
select is(pg_temp.chicken('f3005', '15'), 'approved',
  'a rejected order no longer counts: 3,000.00 and 1,875.00 fit within 5,000.00');
select is(pg_temp.chicken('f3006', '1'), 'approved', 'the limit is reached, not passed, at 5,000.00 exactly');
select is(pg_temp.chicken('f3007', '1'), 'pending', 'CONTROL: 125.00 more passes it, however small the order');

select * from finish();
rollback;

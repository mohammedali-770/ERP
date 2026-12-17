-- pgTAP · approvals on the bell: Wave 7, step 3, second part
--
-- 0094 (ADR-0103). What waits for an approval tells whoever may approve it, never its asker; the
-- answer tells its asker, never whoever decided. References only.
--
-- The seed: WH-001's limit is 5,000.00 before VAT; WH-001-PO-20261001-0001 (…5903) is approved,
-- 15 cartons at 400.00. Who: the warehouse manager (…0904) raises orders; the accountant (…0907)
-- approves orders, records invoices and raises payment requests and changes; the administrator
-- (…0900) approves everything; the CFO (…0950) approves payment requests and changes; a branch
-- worker (…0901) holds none of it.
--
-- Every stateful case runs inside pg_temp.after(), which rolls back.
--
-- Fixture ids are …0e94NN, a range no seed row and no other suite uses.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date
$f$;

-- Who was told, of which kinds: 'kind:person,…' sorted, or '-'.
create function pg_temp.told(p_like text) returns text language sql stable as $f$
  select coalesce(string_agg(n.kind || ':' || right(n.recipient_id::text, 4), ',' order by n.kind, n.recipient_id::text), '-')
    from erp.notification n where n.kind like p_like
$f$;

create function pg_temp.bell(p_actor text, p_facility text) returns text language sql as $f$
  select coalesce(string_agg(kind, ',' order by seq), '-') from erp.list_notifications(pg_temp.u(p_actor), pg_temp.u(p_facility))
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception when sqlstate 'P0099' then
  return v_out;
end
$f$;

-- 50 cases at 125.00 is 6,250.00 before VAT, over WH-001's limit: it waits. One kilo at 1.00 does not.
create function pg_temp.large() returns text language sql immutable as $f$
  select $s$select erp.raise_purchase_order(pg_temp.u('e9401'), pg_temp.u('e9411'), pg_temp.u('403'), pg_temp.u('5101'), 1500,
            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '50', 'price_minor', 12500)),
            'testing', pg_temp.u('904'), now())$s$
$f$;
create function pg_temp.small() returns text language sql immutable as $f$
  select $s$select erp.raise_purchase_order(pg_temp.u('e9401'), pg_temp.u('e9411'), pg_temp.u('403'), pg_temp.u('5101'), 1500,
            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4201'), 'quantity', '1', 'price_minor', 100)),
            'testing', pg_temp.u('904'), now())$s$
$f$;
create function pg_temp.order_decided(p_kind text) returns text language sql immutable as $f$
  select format($s$select erp.decide_purchase_order(pg_temp.u('e9402'), pg_temp.u('403'), pg_temp.u('e9411'), %L, 'testing',
                                                    pg_temp.u('907'), now())$s$, p_kind)
$f$;

-- Ten cartons received against …5903 and billed: matched at the order's price, pending at another.
create function pg_temp.invoice(p_price bigint) returns text language sql immutable as $f$
  select format($s$select erp.receive_purchase_order(pg_temp.u('e9421'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                              '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e9422'), pg_temp.u('e9491'), pg_temp.u('5903'), 'INV-940',
                                              pg_temp.today(), null, %s, %s,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', %s)),
                                              'testing', pg_temp.u('907'), now())$s$,
                p_price * 10 * 15 / 100, p_price * 10 * 115 / 100, p_price)
$f$;
create function pg_temp.invoice_decided(p_kind text) returns text language sql immutable as $f$
  select format($s$select erp.decide_supplier_invoice(pg_temp.u('e9423'), pg_temp.u('e9491'), %L, 'testing',
                                                      pg_temp.u('900'), now())$s$, p_kind)
$f$;

create function pg_temp.request() returns text language sql immutable as $f$
  select $s$select erp.raise_payment_request(pg_temp.u('e9431'), pg_temp.u('e9461'), pg_temp.u('e9491'), 100000, null,
                                             'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$s$
$f$;
create function pg_temp.request_decided(p_kind text) returns text language sql immutable as $f$
  select format($s$select erp.decide_payment_request(pg_temp.u('e9432'), pg_temp.u('e9461'), %L, true, 'testing',
                                                     pg_temp.u('950'), now())$s$, p_kind)
$f$;

create function pg_temp.change() returns text language sql immutable as $f$
  select $s$select erp.request_payment_change(pg_temp.u('e9441'), pg_temp.u('e9471'), 'invoice_adjustment', pg_temp.u('e9491'),
                                              'discount', 1000, null, 'testing', pg_temp.u('907'), now())$s$
$f$;
create function pg_temp.change_decided(p_kind text) returns text language sql immutable as $f$
  select format($s$select erp.decide_payment_change(pg_temp.u('e9442'), pg_temp.u('e9471'), %L, 'testing',
                                                    pg_temp.u('950'), now())$s$, p_kind)
$f$;

select is((select count(*)::int from erp.notification
            where purchase_order_decision_id is not null or supplier_invoice_decision_id is not null
               or payment_request_decision_id is not null or payment_change_decision_id is not null),
  0, 'the seed tells nobody');

-- Purchase orders, at their facility
select is(pg_temp.after($$select pg_temp.told('purchase\_order\_%')$$, pg_temp.large()),
  'purchase_order_waiting:0900,purchase_order_waiting:0907',
  'an order over its limit tells whoever may approve orders there, never its raiser');
select is(pg_temp.after($$select pg_temp.told('purchase\_order\_%')$$, pg_temp.small()),
  '-', 'CONTROL: an order approved within its limit as it was raised waits for nobody');
select is(pg_temp.after($$select pg_temp.told('purchase\_order\_%approved')$$, pg_temp.large(), pg_temp.order_decided('order_approved')),
  'purchase_order_approved:0904', 'an approval tells whoever raised the order, never whoever approved it');
select is(pg_temp.after($$select pg_temp.told('purchase\_order\_%rejected')$$, pg_temp.large(), pg_temp.order_decided('order_rejected')),
  'purchase_order_rejected:0904', 'and so does a rejection');
select is(pg_temp.after($$select (select n.facility_id = pg_temp.u('403') from erp.notification n
                                    where n.kind = 'purchase_order_approved')::text
                               || ' ' || l.kind || ' ' || (l.approval ->> 'record') || ' '
                               || ((l.approval ->> 'number') = (select o.number from erp.purchase_order o
                                                                 where o.purchase_order_id = pg_temp.u('e9411')))::text
                               || ' ' || (l.approval ? 'total_minor')::text
                              from erp.list_notifications(pg_temp.u('904'), pg_temp.u('403')) l$$,
                        pg_temp.large(), pg_temp.order_decided('order_approved')),
  'true purchase_order_approved purchase_order true false',
  'told at its facility, it names the order by its number, and no amount');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$, pg_temp.large(), pg_temp.order_decided('order_approved')),
  '-', 'nobody else is told');

-- Supplier invoices, organisation-wide
select is(pg_temp.after($$select pg_temp.told('supplier\_invoice\_%')$$, pg_temp.invoice(41000)),
  'supplier_invoice_waiting:0900', 'an invoice that differs from its order tells whoever may approve invoices, never its recorder');
select is(pg_temp.after($$select pg_temp.told('supplier\_invoice\_%')$$, pg_temp.invoice(40000)),
  '-', 'CONTROL: an invoice that matches its order waits for nobody');
select is(pg_temp.after($$select pg_temp.told('supplier\_invoice\_%approved') || ' ' || pg_temp.bell('907', null)$$,
                        pg_temp.invoice(41000), pg_temp.invoice_decided('invoice_approved')),
  'supplier_invoice_approved:0907 supplier_invoice_approved', 'its approval tells whoever recorded it, with no facility');

-- Payment requests and changes, organisation-wide
select is(pg_temp.after($$select pg_temp.told('payment\_request\_%')$$, pg_temp.invoice(40000), pg_temp.request()),
  'payment_request_waiting:0900,payment_request_waiting:0950',
  'a payment request tells whoever may approve it, never its raiser');
select is(pg_temp.after($$select pg_temp.told('payment\_request\_%approved')$$,
                        pg_temp.invoice(40000), pg_temp.request(), pg_temp.request_decided('request_approved')),
  'payment_request_approved:0907', 'its approval tells whoever raised it');
select is(pg_temp.after($$select l.approval ->> 'record' || ' ' || (l.approval ->> 'number')
                              from erp.list_notifications(pg_temp.u('907'), null) l$$,
                        pg_temp.invoice(40000), pg_temp.request(), pg_temp.request_decided('request_rejected')),
  'payment_request INV-940', 'a rejection too, naming the invoice it would have paid');
select is(pg_temp.after($$select pg_temp.told('payment\_change\_%')$$, pg_temp.invoice(40000), pg_temp.change()),
  'payment_change_waiting:0900,payment_change_waiting:0950', 'a payment change tells whoever may approve it');
select is(pg_temp.after($$select pg_temp.told('payment\_change\_%approved')$$,
                        pg_temp.invoice(40000), pg_temp.change(), pg_temp.change_decided('change_approved')),
  'payment_change_approved:0907', 'its approval tells whoever asked it');

-- The topic
select is(pg_temp.after($$select pg_temp.bell('907', null)$$,
                        pg_temp.invoice(40000), pg_temp.request(), pg_temp.request_decided('request_approved'),
                        $$select erp.set_notification_choice(pg_temp.u('e9451'), 'approvals', true, null, pg_temp.u('907'), null, now())$$),
  '-', 'a person who turns approvals off is not shown them');
select is(erp.notification_topic('payment_change_waiting') || ',' || erp.notification_topic('purchase_order_rejected'),
  'approvals,approvals', 'every approval kind rings under approvals');

select * from finish();
rollback;

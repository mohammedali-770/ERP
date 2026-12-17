-- pgTAP · a payment marked paid on the bell: Wave 7, owner answer A2
--
-- 0230 (ADR-0103's A2 addendum). A payment request marked paid by someone other than whoever raised
-- it tells its raiser, organisation-wide, holding the request's decision and never an amount. Marked
-- paid by the raiser, it tells nobody.
--
-- The seed as 940 reads it: …5903 is approved, 15 cartons at 400.00. The accountant (…0907) records
-- invoices and raises payment requests; the CFO (…0950) approves them; the administrator (…0900)
-- holds write on payment requests too and marks them paid.
--
-- Every stateful case runs inside pg_temp.after(), which rolls back. Fixture ids are …0e23NN.

begin;
select plan(8);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date
$f$;

create function pg_temp.told(p_like text) returns text language sql stable as $f$
  select coalesce(string_agg(n.kind || ':' || right(n.recipient_id::text, 4), ',' order by n.kind, n.recipient_id::text), '-')
    from erp.notification n where n.kind like p_like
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

-- Ten cartons received against …5903, billed at the order's price, asked for and approved.
create function pg_temp.approved() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('e2321'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                              '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e2322'), pg_temp.u('e2391'), pg_temp.u('5903'), 'INV-2300',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.raise_payment_request(pg_temp.u('e2331'), pg_temp.u('e2361'), pg_temp.u('e2391'), 100000, null,
                                            'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
           select erp.decide_payment_request(pg_temp.u('e2332'), pg_temp.u('e2361'), 'request_approved', true, 'testing',
                                             pg_temp.u('950'), now())$s$
$f$;
create function pg_temp.paid(p_by text) returns text language sql immutable as $f$
  select format($s$select erp.mark_payment_request_paid(pg_temp.u('e2333'), pg_temp.u('e2361'), pg_temp.today(),
                                                        'bank_transfer', 'TRF-2300', 'testing', pg_temp.u(%L), now())$s$, p_by)
$f$;

select is(pg_temp.after($$select pg_temp.told('payment\_request\_paid')$$, pg_temp.approved(), pg_temp.paid('900')),
  'payment_request_paid:0907', 'a payment marked paid by someone else tells whoever raised it');
select is(pg_temp.after($$select pg_temp.told('payment\_request\_paid')$$, pg_temp.approved(), pg_temp.paid('907')),
  '-', 'CONTROL: marked paid by its raiser, it tells nobody');
select is(pg_temp.after($$select (n.facility_id is null)::text || ' ' || n.data::text || ' '
                                  || (n.payment_request_decision_id = pg_temp.u('e2333'))::text
                              from erp.notification n where n.kind = 'payment_request_paid'$$,
                        pg_temp.approved(), pg_temp.paid('900')),
  'true {"payment_request_id": "' || pg_temp.u('e2361') || '"} true',
  'it names no facility and holds the paid decision and the request, never an amount');
select is(pg_temp.after($$select string_agg(l.kind || ' ' || (l.approval ->> 'record') || ' ' || (l.approval ->> 'number'), ',')
                              from erp.list_notifications(pg_temp.u('907'), null) l where l.kind = 'payment_request_paid'$$,
                        pg_temp.approved(), pg_temp.paid('900')),
  'payment_request_paid payment_request INV-2300', 'the raiser''s bell shows it, naming the invoice it paid');
select is(pg_temp.after($$select count(*)::int::text from erp.list_notifications(pg_temp.u('900'), null) l
                             where l.kind = 'payment_request_paid'$$,
                        pg_temp.approved(), pg_temp.paid('900')),
  '0', 'whoever marked it paid is not shown it');
select is(erp.notification_topic('payment_request_paid'), 'approvals', 'it rings under approvals');
select is(pg_temp.after($$select count(*)::int::text from erp.list_notifications(pg_temp.u('907'), null) l
                             where l.kind = 'payment_request_paid'$$,
                        pg_temp.approved(), pg_temp.paid('900'),
                        $$select erp.set_notification_choice(pg_temp.u('e2351'), 'approvals', true, null, pg_temp.u('907'), null, now())$$),
  '0', 'a person who turns approvals off is not shown it');
select ok(exists (select 1 from pg_constraint c
                   where c.conname = 'notification_kind_is_known'
                     and pg_get_constraintdef(c.oid) like '%delivery_loaded%'
                     and pg_get_constraintdef(c.oid) like '%payment_request_paid%'),
  'the kind check carries delivery_loaded forward beside payment_request_paid');

select * from finish();
rollback;

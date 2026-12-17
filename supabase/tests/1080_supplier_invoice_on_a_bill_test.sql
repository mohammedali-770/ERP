-- pgTAP · a supplier invoice that stands on a contractor's bill
--
-- 0108 is Wave 8's gap 65, part 2. The owner chose (2026-12-17, Q7): the supervisor records a
-- contractor's bill on the job (0107); the accountant raises a payment request from it; the CFO
-- approves it as today. The payables module chose that a supplier invoice may stand on a bill
-- instead of a purchase order (ADR-0116). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS: every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll
-- back, over bills the suite records first.
--
-- The seed (0091): …ea051, BR-001's cold fryer, reported. SUP-LOCAL (…5103) is active.
--
-- Who: the supervisor (…ea001) records and voids bills; the accountant (…0907) records invoices
-- and raises payment requests; the administrator (…0900) approves invoices; the CFO (…0950)
-- approves payment requests.
--
-- Fixture ids are …0ea9NN, a range no seed row and no other suite uses.

begin;
select plan(30);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.bill(p_id text, p_number text, p_amount bigint, p_bytes bytea default null)
returns void language sql as $f$
  select erp.record_maintenance_bill(pg_temp.u(p_id), pg_temp.u('ea051'), pg_temp.u('5103'), p_number,
                                     erp.maintenance_today() - 2, p_amount, 'Replaced the thermostat.',
                                     case when p_bytes is null then null else 'application/pdf' end, p_bytes,
                                     pg_temp.u('ea001'), now())
$f$;

create function pg_temp.inv(p_decision text, p_invoice text, p_bill text default 'ea901',
                            p_vat bigint default 7500, p_total bigint default 57500,
                            p_rate integer default 1500, p_due date default null,
                            p_actor text default '907', p_reason text default 'Contractor''s bill, as printed.')
returns void language sql as $f$
  select erp.record_supplier_invoice_for_bill(pg_temp.u(p_decision), pg_temp.u(p_invoice), pg_temp.u(p_bill), p_due,
                                              p_rate, p_vat, p_total, p_reason, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.decide(p_decision text, p_invoice text, p_kind text, p_actor text default '900')
returns void language sql as $f$
  select erp.decide_supplier_invoice(pg_temp.u(p_decision), pg_temp.u(p_invoice), p_kind, 'testing',
                                     pg_temp.u(p_actor), now())
$f$;

create function pg_temp.void_bill(p_bill text) returns void language sql as $f$
  select erp.void_maintenance_bill(pg_temp.u(p_bill), 'Entered wrongly.', pg_temp.u('ea001'), now())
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

-- The bills the suite works on: …ea901 for 575.00 riyals with a copy, …ea902 for 115.00.
select pg_temp.bill('ea901', 'INV-77', 57500, convert_to('%PDF-1.7 bill', 'UTF8'));
select pg_temp.bill('ea902', 'INV-78', 11500);

-- ---------------------------------------------------------------------------
-- S1-S3. Recording, and its check
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select state || ' ' || supplier_id::text || ' ' || number || ' ' || (invoice_date = erp.maintenance_today() - 2)
           || ' ' || facility_id::text || ' ' || coalesce(purchase_order_id::text, 'no-order') || ' '
           || subtotal_minor || '+' || vat_minor || '=' || total_minor || ' ' || bill_differs
      from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9a1')$$,
  $$select pg_temp.inv('ea911', 'ea9a1')$$),
  'matched ' || pg_temp.u('5103')::text || ' INV-77 true ' || pg_temp.u('401')::text || ' no-order 50000+7500=57500 false',
  'the accountant records the bill as an invoice: its contractor, number, day and facility, no order, matched');
select is(pg_temp.after(
  $$select (due_date - invoice_date)::text = (select payment_terms_days::text from erp.supplier where supplier_id = pg_temp.u('5103'))
      from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9a1')$$,
  $$select pg_temp.inv('ea911', 'ea9a1')$$),
  'true', 'no due day stated is the contractor''s terms after the day billed');
select is(pg_temp.after(
  $$select (select count(*) from erp.supplier_invoice_line where supplier_invoice_id = pg_temp.u('ea9a1'))::text || ' '
           || (select maintenance_contractor_bill_id = pg_temp.u('ea901') and bill_differs = false
                 from erp.supplier_invoice_decision where decision_id = pg_temp.u('ea911'))$$,
  $$select pg_temp.inv('ea911', 'ea9a1')$$),
  '0 true', 'it has no lines, and its record names the bill');
select is(pg_temp.after(
  $$select state || ' ' || bill_differs || ' ' || vat_differs from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9a1')$$,
  $$select pg_temp.inv('ea911', 'ea9a1', p_vat => 7650, p_total => 58650)$$),
  'pending true false', 'CONTROL: a total that is not the bill''s amount waits for approval');
select is(pg_temp.after(
  $$select state || ' ' || bill_differs || ' ' || vat_differs || ' ' || expected_vat_minor
      from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9a1')$$,
  $$select pg_temp.inv('ea911', 'ea9a1', p_vat => 8000)$$),
  'pending false true 7425', 'CONTROL: VAT that is not the subtotal at the rate stated waits for approval');
select is(pg_temp.after(
  $$select state from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9a2')$$,
  $$select pg_temp.inv('ea912', 'ea9a2', p_bill => 'ea902', p_vat => 0, p_total => 11500, p_rate => 0)$$),
  'matched', 'a contractor who charges no VAT is matched at 0%');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.inv('ea913', 'ea9a3')$$, $$select pg_temp.inv('ea913', 'ea9a4')$$),
  '23505 supplier_invoice_decision_pkey', 'a retry is answered on the decision''s own key');
select is(pg_temp.refusal($$select pg_temp.inv('ea914', 'ea9a5')$$, $$select pg_temp.inv('ea915', 'ea9a6')$$),
  '23505 supplier_invoice_bill_once', 'CONTROL: a bill is invoiced once while its invoice stands');
select is(pg_temp.after(
  $$select count(*)::text from erp.supplier_invoice where maintenance_contractor_bill_id = pg_temp.u('ea901')$$,
  $$select pg_temp.inv('ea916', 'ea9a7')$$, $$select pg_temp.decide('ea917', 'ea9a7', 'invoice_voided', '907')$$,
  $$select pg_temp.inv('ea918', 'ea9a8')$$),
  '2', 'once its invoice is voided, the bill is invoiced again');
select is(pg_temp.refusal($$select pg_temp.void_bill('ea902')$$, $$select pg_temp.inv('ea919', 'ea9a9', p_bill => 'ea902')$$),
  '23001 supplier_invoice_bill_is_voided', 'CONTROL: a voided bill is not invoiced');
select is(pg_temp.refusal($$select pg_temp.inv('ea920', 'ea9b0', p_bill => 'ea9ff')$$),
  'P0002 maintenance_bill_exists', 'a bill that does not exist is missing');
select is(pg_temp.refusal($$select pg_temp.inv('ea921', 'ea9b1', p_vat => 60000)$$),
  '23514 supplier_invoice_subtotal_is_minor_units', 'a total is no less than its VAT');
select is(pg_temp.refusal($$select pg_temp.inv('ea922', 'ea9b2', p_rate => 10001)$$),
  '23514 supplier_invoice_vat_rate_is_known', 'a rate is 0 to 10000 basis points');
select is(pg_temp.refusal($$select pg_temp.inv('ea923', 'ea9b3', p_reason => '  ')$$),
  '23514 supplier_invoice_reason_is_stated', 'an invoice is recorded with a word on it');
select is(pg_temp.refusal($$select pg_temp.inv('ea924', 'ea9b4', p_due => erp.maintenance_today() - 3)$$),
  '23514 supplier_invoice_decision_shape', 'it falls due no earlier than the day billed');

-- ---------------------------------------------------------------------------
-- Who
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.inv('ea925', 'ea9b5', p_actor => 'ea001')$$),
  '23001 -', 'the supervisor, who recorded the bill, records no invoice: finance does');
select is(pg_temp.refusal(
  $$select erp.decide_capability(pg_temp.u('ea926'), 'finance.supplier_invoices', null, 'hidden', 'testing',
                                 pg_temp.u('900'), 'administrator', now())$$,
  $$select pg_temp.inv('ea927', 'ea9b6')$$),
  '23001 -', 'CONTROL: hidden, supplier invoices record nothing on a bill');
select is(pg_temp.after(
  $$select state from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('ea9b7')$$,
  $$select pg_temp.inv('ea928', 'ea9b7', p_total => 60000, p_vat => 7826)$$,
  $$select pg_temp.decide('ea929', 'ea9b7', 'invoice_approved')$$),
  'approved', 'a pending one is approved by someone holding approve who did not record it');
select is(pg_temp.refusal(
  $$select pg_temp.inv('ea930', 'ea9b8', p_actor => '900', p_total => 60000, p_vat => 7826)$$,
  $$select pg_temp.decide('ea931', 'ea9b8', 'invoice_approved', '900')$$),
  '23001 supplier_invoice_self_approval', 'CONTROL: and never by whoever recorded it (F5)');

-- ---------------------------------------------------------------------------
-- S4. The bill and its invoice
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.inv('ea932', 'ea9b9')$$, $$select pg_temp.void_bill('ea901')$$),
  '23001 maintenance_bill_is_invoiced', 'CONTROL: a bill an invoice stands on is not voided');
select is(pg_temp.after(
  $$select count(*)::text from erp.maintenance_contractor_bill_void where bill_id = pg_temp.u('ea901')$$,
  $$select pg_temp.inv('ea933', 'ea9c0')$$, $$select pg_temp.decide('ea934', 'ea9c0', 'invoice_voided', '907')$$,
  $$select pg_temp.void_bill('ea901')$$),
  '1', 'once its invoice is voided, the bill is voided');
select is(pg_temp.refusal(
  $$insert into erp.supplier_invoice_decision (
      decision_id, kind, supplier_invoice_id, state, supplier_id, purchase_order_id, maintenance_contractor_bill_id,
      number, number_key, invoice_date, due_date, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor,
      expected_vat_minor, vat_differs, total_differs, bill_differs, reason, actor_id, decided_at)
    values (pg_temp.u('ea942'), 'invoice_recorded', pg_temp.u('ea9c7'), 'matched', pg_temp.u('5103'), pg_temp.u('5902'),
            pg_temp.u('ea901'), 'INV-77', 'inv77', current_date, current_date, 'SAR', 1500, 50000, 7500, 57500, 7500,
            false, false, false, 'testing', pg_temp.u('907'), now())$$),
  '23514 supplier_invoice_decision_shape', 'CONTROL: a record stands on an order or a bill, never both');
select is(pg_temp.refusal($$select pg_temp.inv('ea935', 'ea9c1')$$,
  $$update erp.supplier_invoice set maintenance_contractor_bill_id = pg_temp.u('ea902') where supplier_invoice_id = pg_temp.u('ea9c1')$$),
  '23001 supplier_invoice_fixed', 'CONTROL: the bill an invoice stands on never changes, binding the owner too');

-- ---------------------------------------------------------------------------
-- S5. Reading, and paying
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(bill_number || ' ' || job_title || ' ' || facility_code || ' ' || supplier_code || ' ' || amount_minor
                      || ' ' || coalesce(copy_type, '-'), ', ' order by bill_number)
      from erp.maintenance_bills_to_invoice(pg_temp.u('907'))$$,
  $$select 1$$),
  'INV-77 ' || (select title from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea051'))
    || ' BR-001 SUP-LOCAL 57500 application/pdf, INV-78 '
    || (select title from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea051')) || ' BR-001 SUP-LOCAL 11500 -',
  'the accountant reads the bills waiting for an invoice, with their job and facility');
select is(pg_temp.after(
  $$select string_agg(bill_number, ', ' order by bill_number) from erp.maintenance_bills_to_invoice(pg_temp.u('907'))$$,
  $$select pg_temp.inv('ea936', 'ea9c2')$$, $$select pg_temp.void_bill('ea902')$$),
  null, 'a bill invoiced, or voided, no longer waits');
select is(pg_temp.refusal($$select * from erp.maintenance_bills_to_invoice(pg_temp.u('ea001'))$$),
  '23001 -', 'the supervisor does not read finance''s list');
select is(pg_temp.after(
  $$select convert_from(copy_content, 'UTF8') from erp.maintenance_bill_copy(pg_temp.u('907'), pg_temp.u('ea901'))$$,
  $$select 1$$),
  '%PDF-1.7 bill', 'the accountant opens the bill''s copy, organisation-wide, without maintenance''s right');
select is(pg_temp.after(
  $$select coalesce(purchase_order_number, 'no-order') || ' ' || maintenance_job_title || ' ' || differs
      from erp.supplier_invoices(pg_temp.u('907'), null, null, null, 500)
     where supplier_invoice_id = pg_temp.u('ea9c3')$$,
  $$select pg_temp.inv('ea937', 'ea9c3', p_vat => 7650, p_total => 58650)$$),
  'no-order ' || (select title from erp.maintenance_job where maintenance_job_id = pg_temp.u('ea051')) || ' true',
  'the list shows the job where there is no order, and the bill''s difference');
select is(pg_temp.after(
  $$select bill_amount_minor || ' ' || bill_differs || ' ' || jsonb_array_length(lines) || ' '
           || (maintenance_contractor_bill_id = pg_temp.u('ea901'))
      from erp.get_supplier_invoice(pg_temp.u('907'), pg_temp.u('ea9c4'))$$,
  $$select pg_temp.inv('ea938', 'ea9c4')$$),
  '57500 false 0 true', 'one invoice reads its bill, its amount and no lines');
select is(pg_temp.after(
  $$select state from erp.payment_request where payment_request_id = pg_temp.u('ea9c6')$$,
  $$select pg_temp.inv('ea939', 'ea9c5')$$,
  $$select erp.raise_payment_request(pg_temp.u('ea940'), pg_temp.u('ea9c6'), pg_temp.u('ea9c5'), 57500, null,
                                     'Pay the contractor.', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
  $$select erp.decide_payment_request(pg_temp.u('ea941'), pg_temp.u('ea9c6'), 'request_approved', true, 'testing',
                                      pg_temp.u('950'), now())$$),
  'approved', 'the accountant raises a payment request on it, and the CFO approves it, as today (Q7)');

select * from finish();
rollback;

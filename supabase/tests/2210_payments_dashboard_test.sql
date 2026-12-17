-- pgTAP · the payments dashboard: what waits for the CFO, what is due, what was paid this month
--
-- 0221 (ADR-0069) is a read that keeps nothing. Each figure is compared with the same figure
-- read before the case's writes, so the seed's own requests do not matter. Cases marked CONTROL
-- are why the suite exists.
--
-- Who: the accountant (…0907) raises; the CFO (…0950) approves; the warehouse manager (…0904)
-- reads no payment requests. Fixture ids are …0f21NN (ADR-0069's range).

begin;
select plan(9);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.refusal(p_sql text) returns text language plpgsql as $f$
declare
  v_state text;
  v_constraint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

create temp table before_ as select * from erp.payments_dashboard(pg_temp.u('950'), pg_temp.today());

-- An invoice of 4600 riyals, then three requests on it: one waiting, one approved and overdue,
-- one approved, paid today.
select erp.receive_purchase_order(pg_temp.u('f2101'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                  '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
select erp.record_supplier_invoice(pg_temp.u('f2102'), pg_temp.u('f2191'), pg_temp.u('5903'), 'INV-2101',
                                   pg_temp.today(), null, 60000, 460000,
                                   jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10', 'price_minor', 40000)),
                                   'testing', pg_temp.u('907'), now());
select erp.raise_payment_request(pg_temp.u('f2111'), pg_temp.u('f2161'), pg_temp.u('f2191'), 10000, pg_temp.today(5),
                                 'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
select erp.raise_payment_request(pg_temp.u('f2112'), pg_temp.u('f2162'), pg_temp.u('f2191'), 20000, pg_temp.today(-3),
                                 'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
select erp.decide_payment_request(pg_temp.u('f2113'), pg_temp.u('f2162'), 'request_approved', true, 'testing',
                                  pg_temp.u('950'), now());
select erp.raise_payment_request(pg_temp.u('f2114'), pg_temp.u('f2163'), pg_temp.u('f2191'), 30000, pg_temp.today(),
                                 'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
select erp.decide_payment_request(pg_temp.u('f2115'), pg_temp.u('f2163'), 'request_approved', true, 'testing',
                                  pg_temp.u('950'), now());
select erp.mark_payment_request_paid(pg_temp.u('f2116'), pg_temp.u('f2163'), pg_temp.today(), 'bank_transfer',
                                     'TRX-2101', 'paid by hand', pg_temp.u('907'), now());

create temp table after_ as select * from erp.payments_dashboard(pg_temp.u('950'), pg_temp.today());

select is((select a.requests_waiting - b.requests_waiting from after_ a, before_ b), 1::bigint,
  'a request raised and not decided waits for the CFO');
select is((select a.requests_waiting_minor - b.requests_waiting_minor from after_ a, before_ b), 10000::bigint,
  'with its amount, in whole halalas');
select is((select a.overdue_minor - b.overdue_minor from after_ a, before_ b), 20000::bigint,
  'an approved request past its pay-by day is overdue');
select is((select a.due_week - b.due_week from after_ a, before_ b), 0::bigint,
  'CONTROL: an overdue request is not also due this week');
select is((select a.paid_month_minor - b.paid_month_minor from after_ a, before_ b), 30000::bigint,
  'a request marked paid this month counts as paid this month, by the day it states');
select is((select a.due_month - b.due_month from after_ a, before_ b), 0::bigint,
  'CONTROL: a paid request is no longer due');
select ok((select boxes_low is not null and top_ups_waiting is not null from after_),
  'the CFO reads petty cash, so its figures are given');

select is((select boxes_low::text from erp.payments_dashboard(pg_temp.u('907'), pg_temp.today())),
  (select case when erp.permission_granted(pg_temp.u('907'), 'finance.petty_cash', 'read', null)
               then boxes_low::text end from after_),
  'petty cash figures follow the petty cash right, null where it is not held');

select is(pg_temp.refusal($$select * from erp.payments_dashboard(pg_temp.u('904'), pg_temp.today())$$),
  '23001 -', 'CONTROL: the warehouse manager reads no payments dashboard');

select * from finish();
rollback;

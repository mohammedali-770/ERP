-- pgTAP · payment requests: asking for a supplier invoice to be paid, the CFO's approval, and a
-- payment marked paid by hand
--
-- 0051 is module 21's second record (Wave 5 of the feature-gap plan, gap 68): a request pays
-- one matched or approved invoice, for no more than its standing requests leave of its total;
-- the CFO alone approves, at any amount, and never what they raised; the money leaves by hand
-- and the accountant marks it paid, with its day, its way and its reference (ADR-0061). Cases
-- marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 500: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: WH-001-PO-20261001-0001 (…5903) is approved, from SUP-PACK (…5102, terms 60 days),
-- 15 cartons of meal boxes (line 1) at 400.00, VAT 15%. pg_temp.invoice() receives ten and
-- bills them, matched: INV-001 (…e5191), 4,600.00 in all (460000 halalas).
--
-- Who: the accountant (…0907) records invoices, raises requests, cancels and marks paid; the
-- CFO (…0950) approves and rejects; the administrator (…0900) holds everything and never
-- approves what they raised; the warehouse manager (…0904) and a branch worker (…0901) hold
-- nothing here.
--
-- Fixture ids are …0e51NN, a range no seed row and no other suite uses.

begin;
select plan(49);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

-- Ten cartons received against …5903 and billed at the order's price: matched, 460000.
create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('e5101'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5102'), pg_temp.u('e5191'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.raise(p_id text, p_request text, p_amount bigint, p_actor text default '907',
                              p_pay_by date default null, p_invoice text default 'e5191')
returns void language sql as $f$
  select erp.raise_payment_request(pg_temp.u(p_id), pg_temp.u(p_request), pg_temp.u(p_invoice), p_amount, p_pay_by,
                                   'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u(p_actor), now())
$f$;

create function pg_temp.decide(p_id text, p_request text, p_kind text, p_actor text default '950')
returns void language sql as $f$
  select erp.decide_payment_request(pg_temp.u(p_id), pg_temp.u(p_request), p_kind, true, 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.paid(p_id text, p_request text, p_on date default null, p_method text default 'bank_transfer',
                             p_actor text default '907')
returns void language sql as $f$
  select erp.mark_payment_request_paid(pg_temp.u(p_id), pg_temp.u(p_request), coalesce(p_on, pg_temp.today()), p_method,
                                       ' TRX-1 ', 'paid by hand', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.state(p_request text) returns text language sql stable as $f$
  select coalesce((select state from erp.payment_request where payment_request_id = pg_temp.u(p_request)), 'none')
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
              and table_name in ('payment_request_decision', 'payment_request')),
  0::bigint, 'the runtime holds no privilege on the two tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.raise_payment_request(uuid, uuid, uuid, bigint, date, text, uuid, uuid, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.decide_payment_request(uuid, uuid, text, boolean, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.mark_payment_request_paid(uuid, uuid, date, text, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_payment_request(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.supplier_invoice_requested(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.assert_payment_request_reads(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.payment_request_is_fixed()', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is((select string_agg(role_key || ':' || action, ',' order by role_key, action) from erp.role_permission
            where capability_key = 'finance.payment_requests' and role_key in ('administrator', 'cfo')),
  'administrator:approve,administrator:read,administrator:write,cfo:approve,cfo:read',
  'the migration grants the administrator, and the CFO approve without write: the CFO raises nothing');
select is((select string_agg(capability_key || ':' || action, ',' order by capability_key, action) from erp.role_permission
            where role_key = 'cfo' and capability_key not in ('finance.payment_requests', 'finance.petty_cash', 'finance.ledger', 'finance.customers')),
  'finance.supplier_invoices:read,inventory.items:read,procurement.purchase_orders:read,procurement.suppliers:read',
  'and reads what a request names, and nothing more (the books, finance.ledger, and customers, are the CFO''s own: ADR-0313, ADR-0327)');
select is((select name_en || ' ' || protected from erp.role where role_key = 'cfo'),
  'Chief financial officer false', 'the CFO is a role of its own (the owner, 2026-12-16)');
select is((select count(*) from erp.capability_decision where capability_key = 'finance.payment_requests'
            and decision_id <> pg_temp.u('c051')), 0::bigint,
  'nothing but the suites'' seed opens payment requests: a real database keeps it hidden (F6)');

-- ---------------------------------------------------------------------------
-- Raising a request
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select state || ' ' || amount_minor || ' ' || (pay_by - pg_temp.today()) || ' ' || (requested_by = pg_temp.u('907'))
           || ' ' || (supplier_id = pg_temp.u('5102'))
      from erp.payment_request where payment_request_id = pg_temp.u('e5161')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$),
  'requested 460000 60 true true', 'the whole invoice requested: by its due day, the supplier its invoice''s');
select is(pg_temp.after(
  $$select (pay_by - pg_temp.today())::text from erp.payment_request where payment_request_id = pg_temp.u('e5161')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000, p_pay_by => pg_temp.today(5))$$),
  '5', 'a day stated is the one kept');
select is(pg_temp.after(
  $$select coalesce(string_agg(number, ','), 'none') from erp.supplier_invoices_to_pay(pg_temp.u('907'))$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 200000)$$,
  $$select pg_temp.raise('e5112', 'e5162', 260000)$$),
  'none', 'an invoice paid in two parts: once all of it is requested, it leaves the list to pay');
select is(pg_temp.after(
  $$select number || ' ' || requested_minor || ' ' || left_minor from erp.supplier_invoices_to_pay(pg_temp.u('907'))$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 200000)$$),
  'INV-001 200000 260000', 'what is requested of an invoice, and what is left');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 300000)$$,
  $$select pg_temp.raise('e5112', 'e5162', 160001)$$),
  '23001 payment_request_more_than_left', 'CONTROL: two requests never ask for more than the invoice');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.raise('e5111', 'e5161', 460001)$$),
  '23001 payment_request_more_than_left', 'nor does one');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.raise('e5111', 'e5161', 0)$$),
  '23514 payment_request_amount_is_minor_units', 'a request is for more than nothing');
select is(pg_temp.refusal(
  $$select erp.receive_purchase_order(pg_temp.u('e5101'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                     '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now())$$,
  $$select erp.record_supplier_invoice(pg_temp.u('e5102'), pg_temp.u('e5191'), pg_temp.u('5903'), 'INV-001',
                                      pg_temp.today(), null, 61500, 471500,
                                      jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10', 'price_minor', 41000)),
                                      'testing', pg_temp.u('907'), now())$$,
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$),
  '23001 payment_request_invoice_not_payable', 'CONTROL: an invoice waiting on its difference is not paid');
select is(pg_temp.after(
  $$select pg_temp.state('e5161')$$,
  $$select erp.receive_purchase_order(pg_temp.u('e5101'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                     '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now())$$,
  $$select erp.record_supplier_invoice(pg_temp.u('e5102'), pg_temp.u('e5191'), pg_temp.u('5903'), 'INV-001',
                                      pg_temp.today(), null, 61500, 471500,
                                      jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10', 'price_minor', 41000)),
                                      'testing', pg_temp.u('907'), now())$$,
  $$select erp.decide_supplier_invoice(pg_temp.u('e5103'), pg_temp.u('e5191'), 'invoice_approved', 'testing', pg_temp.u('900'), now())$$,
  $$select pg_temp.raise('e5111', 'e5161', 471500)$$),
  'requested', 'once its difference is approved, it is, at what was billed');
select is(pg_temp.refusal($$select pg_temp.raise('e5111', 'e5161', 1000, p_invoice => 'e5199')$$),
  'P0002 supplier_invoice_exists', 'an invoice that does not exist is not paid');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select erp.raise_payment_request(pg_temp.u('e5111'), pg_temp.u('e5161'), pg_temp.u('e5191'), 1000, null, ' ',
                                    pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$),
  '23514 payment_request_reason_is_stated', 'a request says what it is for');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$select pg_temp.raise('e5112', 'e5161', 1000)$$),
  '23505 payment_request_raised_once', 'a request is raised once');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$select pg_temp.raise('e5111', 'e5162', 1000)$$),
  '23505 payment_request_decision_pkey', 'a decision already recorded is answered as a retry');

-- ---------------------------------------------------------------------------
-- The CFO's approval (PRC-004)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.state('e5161')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$),
  'approved', 'the CFO approves the whole invoice, alone: no amount asks a second approval (the owner, 2026-12-16)');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000, '900')$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved', '900')$$),
  '23001 payment_request_self_approval', 'CONTROL: whoever raised a request does not approve it, the administrator included');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000, '900')$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_rejected', '900')$$),
  '23001 payment_request_self_approval', 'nor rejects it');
select is(pg_temp.after(
  $$select pg_temp.state('e5161')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000, '900')$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved', '950')$$),
  'approved', 'the CFO approves what the administrator raised');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved', '907')$$),
  '23001 -', 'CONTROL: the accountant, who raises, holds no approve');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.raise('e5111', 'e5161', 460000, '950')$$),
  '23001 -', 'and the CFO raises nothing');
select is(pg_temp.after(
  $$select pg_temp.state('e5161') || ' ' || pg_temp.state('e5162')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_rejected')$$,
  $$select pg_temp.raise('e5113', 'e5162', 460000)$$),
  'rejected requested', 'a rejected request asks for nothing: the invoice is requested again');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.decide('e5113', 'e5161', 'request_rejected')$$),
  '23001 payment_request_not_requested', 'an approved request is not decided again');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_paid')$$),
  '23514 payment_request_decision_kind_is_known', 'a request is marked paid by its own route');

-- ---------------------------------------------------------------------------
-- Cancelling
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.state('e5161') || ' ' || pg_temp.state('e5162')$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.decide('e5113', 'e5161', 'request_cancelled', '907')$$,
  $$select pg_temp.raise('e5114', 'e5162', 460000)$$),
  'cancelled requested', 'an approved request not yet paid is cancelled, and frees what it asked for');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_cancelled', '950')$$),
  '23001 -', 'the CFO cancels nothing: they hold no write');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161')$$,
  $$select pg_temp.decide('e5114', 'e5161', 'request_cancelled', '907')$$),
  '23001 payment_request_is_finished', 'CONTROL: a paid request is not cancelled');

-- ---------------------------------------------------------------------------
-- Marked paid by hand (F3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select g.state || ' ' || (select string_agg(x ->> 'kind', ',') from jsonb_array_elements(g.history) x)
           || ' ' || (g.history -> 2 ->> 'method') || ' ' || (g.history -> 2 ->> 'reference')
           || ' ' || ((g.history -> 2 ->> 'paid_on')::date = pg_temp.today())
      from erp.get_payment_request(pg_temp.u('907'), pg_temp.u('e5161')) g$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161')$$),
  'paid request_raised,request_approved,request_paid bank_transfer TRX-1 true',
  'an approved request marked paid: its day, its way and its reference kept with it');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.paid('e5112', 'e5161')$$),
  '23001 payment_request_not_approved', 'CONTROL: nothing is marked paid that the CFO has not approved');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161', pg_temp.today(1))$$),
  '23514 payment_request_paid_on_is_stated', 'a payment is not dated ahead');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161', pg_temp.today(-1))$$),
  '23514 payment_request_paid_on_is_stated', 'nor before its invoice');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161', p_method => 'card')$$),
  '23514 payment_request_method_is_known', 'a payment is by bank transfer, cheque or cash');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 460000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161')$$,
  $$select pg_temp.raise('e5114', 'e5162', 1)$$),
  '23001 payment_request_more_than_left', 'what was paid stays asked for: the invoice is not paid twice');

-- ---------------------------------------------------------------------------
-- The invoice under a request
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$select erp.decide_supplier_invoice(pg_temp.u('e5112'), pg_temp.u('e5191'), 'invoice_voided', 'testing', pg_temp.u('907'), now())$$),
  '23001 supplier_invoice_has_payment_requests', 'CONTROL: an invoice a request stands on is not voided');
select is(pg_temp.after(
  $$select (select state from erp.supplier_invoice where supplier_invoice_id = pg_temp.u('e5191'))$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_cancelled', '907')$$,
  $$select erp.decide_supplier_invoice(pg_temp.u('e5113'), pg_temp.u('e5191'), 'invoice_voided', 'testing', pg_temp.u('907'), now())$$),
  'voided', 'once its request is cancelled, it is');

-- ---------------------------------------------------------------------------
-- Who may (IAM-003)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select * from erp.payment_requests(pg_temp.u('904'), null, null, 50)$$),
  '23001 -', 'CONTROL: the warehouse manager reads no payment');
select is(pg_temp.refusal($$select * from erp.supplier_invoices_to_pay(pg_temp.u('901'))$$),
  '23001 -', 'nor does a branch worker');

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(amount_minor || ':' || state || ':' || coalesce((paid_on = pg_temp.today())::text, '-'), ',' order by seq desc)
      from erp.payment_requests(pg_temp.u('950'), null, null, 50)$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 100000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.paid('e5113', 'e5161')$$,
  $$select pg_temp.raise('e5114', 'e5162', 2000)$$),
  '2000:requested:-,100000:paid:true', 'the list, newest first, read by the CFO');
select is(pg_temp.after(
  $$select string_agg(amount_minor::text, ',') from erp.payment_requests(pg_temp.u('907'), 'requested', null, 50)$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 100000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$select pg_temp.raise('e5114', 'e5162', 2000)$$),
  '2000', 'filtered by state: what waits for the CFO');
select is(pg_temp.refusal($$select * from erp.payment_requests(pg_temp.u('907'), 'sent', null, 50)$$),
  '22023 payment_request_state_is_known', 'a state that is not one says so');
select is(pg_temp.refusal($$select * from erp.payment_requests(pg_temp.u('907'), null, null, 0)$$),
  '22023 payment_request_page', 'a page is 1 to 500');
select is(pg_temp.refusal($$select * from erp.get_payment_request(pg_temp.u('907'), pg_temp.u('e5199'))$$),
  'P0002 payment_request_exists', 'a request that does not exist says so');

-- ---------------------------------------------------------------------------
-- Records are records (F2)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$update erp.payment_request set amount_minor = 2000 where payment_request_id = pg_temp.u('e5161')$$),
  '23001 payment_request_fixed', 'CONTROL: a request is fixed as raised, by the owner too');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$select pg_temp.decide('e5112', 'e5161', 'request_approved')$$,
  $$update erp.payment_request set state = 'requested' where payment_request_id = pg_temp.u('e5161')$$),
  '23001 payment_request_state_moves_forward', 'its state moves only forward');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5111', 'e5161', 1000)$$,
  $$delete from erp.payment_request$$),
  '23001 payment_request_never_deleted', 'and it is never deleted');

select * from finish();
rollback;

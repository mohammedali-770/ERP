-- pgTAP · a payment paid in parts (0305, ADR-0305)
--
-- The Spicy Meal ERP records a due payment in part or in full, never more than is owed. Cases
-- marked CONTROL are why the suite exists. Every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back.
--
-- pg_temp.invoice() bills INV-001 (…f3091) for 460000; pg_temp.request() raises (…f3061) and has
-- the CFO (…0950) approve it. The accountant (…0907) pays; the warehouse manager (…0904) holds
-- no finance. Fixture ids are …0f305N.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.month() returns date language sql stable as $f$
  select date_trunc('month', pg_temp.today())::date
$f$;

create function pg_temp.propose(p_decision text, p_amount bigint, p_expected text default null, p_actor text default '907',
                                p_budget text default 'f3051', p_month date default null, p_cat text default 'c5621',
                                p_cc text default 'c5641')
returns text language sql stable as $f$
  select format('select erp.propose_budget(pg_temp.u(%L), pg_temp.u(%L), %L::date, pg_temp.u(%L), pg_temp.u(%L), %s,'
                ' pg_temp.u(%L), null, pg_temp.u(%L), now())',
                p_decision, p_budget, coalesce(p_month, pg_temp.month()), p_cat, p_cc, p_amount, p_expected, p_actor)
$f$;

create function pg_temp.decide(p_decision text, p_kind text, p_expected text, p_actor text default '950',
                               p_reason text default null)
returns text language sql stable as $f$
  select format('select erp.decide_budget(pg_temp.u(%L), pg_temp.u(''f3051''), %L, pg_temp.u(%L), %L, pg_temp.u(%L), now())',
                p_decision, p_kind, p_expected, p_reason, p_actor)
$f$;

create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('f3001'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('f3002'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(-5), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

-- A request of p_amount of INV-001, paid by today, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_approve boolean default true)
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now())',
                p_id, p_request, p_amount, pg_temp.today())
      || case when p_approve then format('; select erp.decide_payment_request(pg_temp.u(%L), pg_temp.u(%L), ''request_approved'','
                ' true, ''testing'', pg_temp.u(''950''), now())', p_id || '0', p_request) else '' end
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



create function pg_temp.part(p_part text, p_amount bigint, p_actor text default '907', p_on text default 'pg_temp.today()')
returns text language sql stable as $f$
  select format('select erp.record_payment_part(pg_temp.u(%L), pg_temp.u(''f3061''), %s, %s, ''bank_transfer'', ''TRX-%s'','
                ' null, pg_temp.u(%L), now())', p_part, p_amount, p_on, p_part, p_actor)
$f$;

create function pg_temp.voided(p_part text, p_actor text default '907') returns text language sql immutable as $f$
  select format('select erp.void_payment_part(pg_temp.u(%L), ''typed twice'', pg_temp.u(%L), now())', p_part, p_actor)
$f$;

create function pg_temp.state() returns text language sql stable as $f$
  select state from erp.payment_request where payment_request_id = pg_temp.u('f3061')
$f$;

-- Paid in parts
select is(pg_temp.after($$select pg_temp.state() || ' ' || erp.payment_request_parts_paid(pg_temp.u('f3061'), null)$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000)),
  'approved 100000', 'a part leaves the request approved, with what it paid counted');
select is(pg_temp.after(
  $$select (r.paid_minor, r.left_minor, r.state)::text from erp.record_payment_part(pg_temp.u('f3052'), pg_temp.u('f3061'),
      120000, pg_temp.today(), 'cash', null, null, pg_temp.u('907'), now()) r$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000)),
  '(220000,80000,approved)', 'each part answers what is paid and what is left');
select is(pg_temp.after($$select pg_temp.state() || ' ' || (select kind from erp.payment_request_decision
      where decision_id = md5('payment_part_paid:' || pg_temp.u('f3052')::text)::uuid)$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000), pg_temp.part('f3052', 200000)),
  'paid request_paid', 'CONTROL: the part that pays what is left marks the request paid, through 0051''s route');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000),
  pg_temp.part('f3052', 200001)),
  '23001 payment_part_more_than_left', 'CONTROL: never more than is owed');
select is(pg_temp.after($$select erp.supplier_invoice_paid(pg_temp.u('f3091'), null) || ' '
      || erp.supplier_invoice_paid(pg_temp.u('f3091'), pg_temp.today(-1))$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000, '907', 'pg_temp.today(-1)'),
  pg_temp.part('f3052', 50000)),
  '150000 100000', 'a supplier statement counts the parts paid by its day');
select is(pg_temp.after($$select erp.supplier_invoice_paid(pg_temp.u('f3091'), pg_temp.today(-1)) || ' '
      || erp.supplier_invoice_paid(pg_temp.u('f3091'), null)$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 100000, '907', 'pg_temp.today(-1)'),
  $$select erp.mark_payment_request_paid(pg_temp.u('f3053'), pg_temp.u('f3061'), pg_temp.today(), 'cheque', null, 'the rest',
      pg_temp.u('907'), now())$$),
  '100000 300000', 'marked paid by hand after a part, the rest counts on the day it was marked');

-- Refused
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.part('f3051', 100000)),
  '23001 payment_request_not_approved', 'a request waiting for approval is not paid in part');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 0)),
  '23514 payment_part_more_than_nothing', 'a part is more than nothing');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000),
  pg_temp.part('f3051', 1000, '907', 'pg_temp.today(1)')),
  '23514 payment_part_paid_on_is_stated', 'a part is not dated after today');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000, '950')),
  '23001 -', 'the CFO, holding no write, records no part');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000),
  pg_temp.part('f3051', 1000)),
  '23505 payment_part_pkey', 'a retry is answered on payment_part_pkey');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000),
  $$select erp.decide_payment_request(pg_temp.u('f3054'), pg_temp.u('f3061'), 'request_cancelled', false, 'no', pg_temp.u('907'), now())$$),
  '23001 payment_request_part_paid', 'CONTROL: a request with a part paid is not cancelled');

-- Voided
select is(pg_temp.after($$select erp.payment_request_parts_paid(pg_temp.u('f3061'), null) || ' '
      || (select string_agg(voided::text || '/' || counts::text, ' ' order by paid_on)
            from erp.payment_request_parts(pg_temp.u('950'), pg_temp.u('f3061')))$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000), pg_temp.voided('f3051')),
  '0 true/false', 'a part voided no longer counts, and is listed as voided');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000),
  pg_temp.voided('f3051'), pg_temp.voided('f3051')),
  '23505 payment_part_void_pkey', 'a void retried is answered on payment_part_void_pkey');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 300000),
  pg_temp.voided('f3051')),
  '23001 payment_part_still_open', 'a part of a request paid in full is not voided: its payment is taken back instead');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 1000),
  $$update erp.payment_part set amount_minor = 2$$),
  '23001 payment_part_is_fixed', 'CONTROL: a part is written once, by the owner too');
select is(pg_temp.refusal($$select erp.payment_request_parts(pg_temp.u('904'), pg_temp.u('f3061'))$$),
  '23001 -', 'the warehouse manager reads no parts');

select * from finish();
rollback;

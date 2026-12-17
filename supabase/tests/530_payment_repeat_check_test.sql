-- pgTAP · possible repeated payments: an invoice like another is approved for payment only once checked
--
-- 0053 (Wave 5 of the feature-gap plan, gap 64, second part): another invoice from the same
-- supplier, for the same total, dated within 30 days either side and not rejected or voided,
-- is a possible repeat (the owner, 2026-12-16). A payment request for an invoice with one is
-- approved only when the approval states the repeat was checked, and the approval records the
-- invoices it checked (ADR-0063). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 510: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: pg_temp.invoices() receives fourteen cartons against …5903 and bills seven of them
-- twice, matched: INV-001 (…e5391) today and INV-002 (…e5392) on the day given, each 322000
-- halalas; pg_temp.small() bills one more carton as INV-003 (…e5393), 46000.
--
-- Fixture ids are …0e53NN, a range no seed row and no other suite uses.

begin;
select plan(16);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.raise(p_id text, p_request text, p_amount bigint, p_actor text default '907',
                              p_pay_by date default null, p_invoice text default 'e5391')
returns void language sql as $f$
  select erp.raise_payment_request(pg_temp.u(p_id), pg_temp.u(p_request), pg_temp.u(p_invoice), p_amount, p_pay_by,
                                   'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u(p_actor), now())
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

create function pg_temp.invoices(p_second_days integer default -10) returns text language sql immutable as $f$
  select format($s$select erp.receive_purchase_order(pg_temp.u('e5301'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "15"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5302'), pg_temp.u('e5391'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 42000, 322000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '7',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5303'), pg_temp.u('e5392'), pg_temp.u('5903'), 'INV-002',
                                              pg_temp.today(%s), null, 42000, 322000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '7',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$, p_second_days)
$f$;

create function pg_temp.small() returns text language sql immutable as $f$
  select $s$select erp.record_supplier_invoice(pg_temp.u('e5304'), pg_temp.u('e5393'), pg_temp.u('5903'), 'INV-003',
                                              pg_temp.today(), null, 6000, 46000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '1',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.decide(p_id text, p_request text, p_kind text, p_checked boolean, p_actor text default '950')
returns void language sql as $f$
  select erp.decide_payment_request(pg_temp.u(p_id), pg_temp.u(p_request), p_kind, p_checked, 'testing',
                                    pg_temp.u(p_actor), now())
$f$;

create function pg_temp.repeats(p_invoice text) returns text language sql stable as $f$
  select coalesce((select string_agg(e ->> 'number', ',' order by e ->> 'number')
                     from jsonb_array_elements(erp.supplier_invoice_possible_repeats(pg_temp.u(p_invoice))) e), '')
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.decide_payment_request(uuid, uuid, text, boolean, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.supplier_invoices_to_pay(uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_payment_request(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.supplier_invoice_possible_repeats(uuid)', 'execute'),
  'the runtime calls the approval and the reads, and not the helper');
select is((select count(*) from pg_proc where oid::regprocedure::text
            = 'erp.decide_payment_request(uuid,uuid,text,text,uuid,timestamp with time zone)'),
  0::bigint, 'CONTROL: the approval that could not say a repeat was checked is gone');

-- ---------------------------------------------------------------------------
-- What a possible repeat is
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.repeats('e5391') || ' ' || pg_temp.repeats('e5392')$$, pg_temp.invoices()),
  'INV-002 INV-001', 'same supplier, same total, ten days apart: each is the other''s possible repeat');
select is(pg_temp.after($$select pg_temp.repeats('e5391') || '|' || pg_temp.repeats('e5393')$$,
  pg_temp.invoices(), pg_temp.small()),
  'INV-002|', 'CONTROL: another total is no repeat');
select is(pg_temp.after($$select pg_temp.repeats('e5391')$$, pg_temp.invoices(-30)),
  'INV-002', 'thirty days apart is still a possible repeat');
select is(pg_temp.after($$select pg_temp.repeats('e5391')$$, pg_temp.invoices(-31)),
  '', 'thirty-one days apart is not');
select is(pg_temp.after($$select pg_temp.repeats('e5391')$$, pg_temp.invoices(),
  $$select erp.decide_supplier_invoice(pg_temp.u('e5305'), pg_temp.u('e5392'), 'invoice_voided', 'entered twice',
                                       pg_temp.u('907'), now())$$),
  '', 'a voided invoice repeats nothing');

-- ---------------------------------------------------------------------------
-- The approval
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', false)$$),
  '23001 payment_request_possible_repeat', 'CONTROL: a possible repeat is not approved unless the approval says it was checked');
select is(pg_temp.after(
  $$select pg_temp.state('e5361') || ' ' || array_to_string(d.repeats_checked, ',')
      from erp.payment_request_decision d where d.decision_id = pg_temp.u('e5312')$$,
  pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', true)$$),
  'approved ' || pg_temp.u('e5392')::text, 'checked, it is approved, and the approval records what was checked');
select is(pg_temp.after(
  $$select pg_temp.state('e5361') || ' ' || coalesce(array_to_string(d.repeats_checked, ','), 'none')
      from erp.payment_request_decision d where d.decision_id = pg_temp.u('e5312')$$,
  pg_temp.invoices(-31),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', false)$$),
  'approved none', 'an invoice with no possible repeat is approved as before, and records none');
select is(pg_temp.after(
  $$select pg_temp.state('e5361') || ' ' || coalesce(array_to_string(d.repeats_checked, ','), 'none')
      from erp.payment_request_decision d where d.decision_id = pg_temp.u('e5312')$$,
  pg_temp.invoices(-31),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', true)$$),
  'approved none', 'checked where nothing needed checking records none');
select is(pg_temp.refusal(pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', null)$$),
  '23514 payment_request_repeat_check_is_stated', 'an approval states whether it checked, never read as no');
select is(pg_temp.after($$select pg_temp.state('e5361')$$, pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_rejected', false)$$),
  'rejected', 'rejecting a possible repeat is never stopped');
select is(pg_temp.refusal(pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$insert into erp.payment_request_decision (decision_id, kind, payment_request_id, state, repeats_checked, reason,
                                               actor_id, decided_at)
    values (pg_temp.u('e5313'), 'request_cancelled', pg_temp.u('e5361'), 'cancelled', array[pg_temp.u('e5392')],
            'testing', pg_temp.u('907'), now())$$),
  '23514 payment_request_repeats_checked_on_an_approval', 'CONTROL: only an approval records repeats checked, by the owner too');

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(t.number || ':' || jsonb_array_length(t.possible_repeats), ',' order by t.number)
      from erp.supplier_invoices_to_pay(pg_temp.u('907')) t where t.number like 'INV-00_'$$,
  pg_temp.invoices(), pg_temp.small()),
  'INV-001:1,INV-002:1,INV-003:0', 'the invoices to pay say which may repeat another');
select is(pg_temp.after(
  $$select (g.possible_repeats -> 0 ->> 'number') || ' ' || (g.history -> 1 -> 'repeats_checked' ->> 0)
      from erp.get_payment_request(pg_temp.u('950'), pg_temp.u('e5361')) g$$,
  pg_temp.invoices(),
  $$select pg_temp.raise('e5311', 'e5361', 322000)$$,
  $$select pg_temp.decide('e5312', 'e5361', 'request_approved', true)$$),
  'INV-002 ' || pg_temp.u('e5392')::text, 'a request shows its invoice''s possible repeats, and its history what was checked');

select * from finish();
rollback;

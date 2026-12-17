-- pgTAP · payment changes: adjustments to what an invoice costs, and payments taken back,
-- only as the CFO approves
--
-- 0052 is module 21's third record (Wave 5 of the feature-gap plan, gap 64): the accountant
-- asks, with a reason, for a credit note, a discount, a penalty or an extra charge on a
-- matched or approved invoice, or for a payment marked paid to be taken back; the CFO alone
-- approves or rejects, never what they asked; approved, an adjustment changes the invoice's
-- amount to pay and a payment taken back returns its request to approved (ADR-0062). Cases
-- marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 510: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed, as in 510: pg_temp.invoice() receives ten cartons against …5903 and bills them,
-- matched: INV-001 (…e5291), 460000 halalas.
--
-- Fixture ids are …0e52NN, a range no seed row and no other suite uses.

begin;
select plan(34);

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
  select $s$select erp.receive_purchase_order(pg_temp.u('e5201'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5202'), pg_temp.u('e5291'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.raise(p_id text, p_request text, p_amount bigint, p_actor text default '907',
                              p_pay_by date default null, p_invoice text default 'e5291')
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

create function pg_temp.adjust(p_id text, p_change text, p_adjustment text, p_amount bigint, p_actor text default '907',
                               p_invoice text default 'e5291')
returns void language sql as $f$
  select erp.request_payment_change(pg_temp.u(p_id), pg_temp.u(p_change), 'invoice_adjustment', pg_temp.u(p_invoice),
                                    p_adjustment, p_amount, null, 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.take_back(p_id text, p_change text, p_request text, p_actor text default '907')
returns void language sql as $f$
  select erp.request_payment_change(pg_temp.u(p_id), pg_temp.u(p_change), 'payment_reversal', null, null, null,
                                    pg_temp.u(p_request), 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.change(p_id text, p_change text, p_kind text, p_actor text default '950')
returns void language sql as $f$
  select erp.decide_payment_change(pg_temp.u(p_id), pg_temp.u(p_change), p_kind, 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.payable() returns text language sql stable as $f$
  select erp.supplier_invoice_payable(pg_temp.u('e5291'))::text
$f$;

-- A request for 300000 of INV-001, approved by the CFO and marked paid.
create function pg_temp.paid_request() returns text language sql immutable as $f$
  select $s$select pg_temp.raise('e5211', 'e5261', 300000);
           select pg_temp.decide('e5212', 'e5261', 'request_approved');
           select pg_temp.paid('e5213', 'e5261')$s$
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp'
              and table_name in ('payment_change_decision', 'payment_change')),
  0::bigint, 'the runtime holds no privilege on the two tables: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.request_payment_change(uuid, uuid, text, uuid, text, bigint, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.decide_payment_change(uuid, uuid, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.payment_changes(uuid, text, uuid, bigint, integer)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_payment_change(uuid, uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.supplier_invoice_payable(uuid)', 'execute')
          and not has_function_privilege('erp_app', 'erp.assert_payment_adjustment_fits(erp.supplier_invoice, text, bigint)', 'execute')
          and not has_function_privilege('erp_app', 'erp.payment_change_is_fixed()', 'execute'),
  'the runtime calls the routes and the reads, and no helper');

-- ---------------------------------------------------------------------------
-- Adjustments
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.payable()$$, pg_temp.invoice()),
  '460000', 'an invoice with no adjustment is to pay at its total');
select is(pg_temp.after(
  $$select pg_temp.payable() || ' ' || (select state from erp.payment_change where payment_change_id = pg_temp.u('e5251'))$$,
  pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 10000)$$),
  '460000 requested', 'CONTROL: an adjustment asked changes nothing until the CFO approves it');
select is(pg_temp.after($$select pg_temp.payable()$$, pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 10000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$),
  '450000', 'a discount approved takes its amount off');
select is(pg_temp.after($$select pg_temp.payable()$$, pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'credit_note', 10000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$,
  $$select pg_temp.adjust('e5203', 'e5252', 'penalty', 5000)$$,
  $$select pg_temp.change('e5204', 'e5252', 'change_approved')$$,
  $$select pg_temp.adjust('e5205', 'e5253', 'extra_charge', 2500)$$,
  $$select pg_temp.change('e5206', 'e5253', 'change_approved')$$),
  '447500', 'a credit note and a penalty take off, an extra charge adds');
select is(pg_temp.after($$select pg_temp.payable()$$, pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 10000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_rejected')$$),
  '460000', 'a rejected adjustment counts for nothing');
select is(pg_temp.after(
  $$select total_minor || ' ' || left_minor from erp.supplier_invoices_to_pay(pg_temp.u('907'))$$,
  pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 10000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$,
  $$select pg_temp.raise('e5211', 'e5261', 100000)$$),
  '460000 350000', 'the invoice keeps its total as printed, and what is left is of its amount to pay');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 10000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$,
  $$select pg_temp.raise('e5211', 'e5261', 450001)$$),
  '23001 payment_request_more_than_left', 'CONTROL: no request asks for more than the amount to pay');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5211', 'e5261', 400000)$$,
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 60001)$$),
  '23001 payment_change_more_than_left', 'a reduction never goes below what is requested, when asked');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 60000)$$,
  $$select pg_temp.raise('e5211', 'e5261', 400001)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$),
  '23001 payment_change_more_than_left', 'CONTROL: nor when approved, after a request was raised in between');
select is(pg_temp.after($$select pg_temp.payable()$$, pg_temp.invoice(),
  $$select pg_temp.raise('e5211', 'e5261', 400000)$$,
  $$select pg_temp.adjust('e5201', 'e5251', 'extra_charge', 1000000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$),
  '1460000', 'an increase is never held back by what is requested');
select is(pg_temp.refusal(
  $$select erp.receive_purchase_order(pg_temp.u('e5201'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                     '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now())$$,
  $$select erp.record_supplier_invoice(pg_temp.u('e5202'), pg_temp.u('e5291'), pg_temp.u('5903'), 'INV-001',
                                      pg_temp.today(), null, 61500, 471500,
                                      jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10', 'price_minor', 41000)),
                                      'testing', pg_temp.u('907'), now())$$,
  $$select pg_temp.adjust('e5203', 'e5251', 'discount', 1000)$$),
  '23001 payment_change_invoice_not_payable', 'an invoice waiting on its difference is not adjusted');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select erp.decide_supplier_invoice(pg_temp.u('e5203'), pg_temp.u('e5291'), 'invoice_voided', 'testing', pg_temp.u('907'), now())$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$),
  '23001 payment_change_invoice_not_payable', 'nor is a voided one, by an adjustment asked before the void');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.adjust('e5201', 'e5251', 'rebate', 1000)$$),
  '23514 payment_change_adjustment_is_known', 'an adjustment is one of four kinds');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.adjust('e5201', 'e5251', 'discount', 0)$$),
  '23514 payment_change_amount_is_minor_units', 'and for more than nothing');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select erp.request_payment_change(pg_temp.u('e5201'), pg_temp.u('e5251'), 'invoice_adjustment', pg_temp.u('e5291'),
                                     'discount', 1000, null, ' ', pg_temp.u('907'), now())$$),
  '23514 payment_change_reason_is_stated', 'a change says why');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select erp.request_payment_change(pg_temp.u('e5201'), pg_temp.u('e5251'), 'write_off', pg_temp.u('e5291'),
                                     null, null, null, 'testing', pg_temp.u('907'), now())$$),
  '23514 payment_change_kind_is_known', 'a change is an adjustment or a payment taken back');

-- ---------------------------------------------------------------------------
-- Who decides (F5)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000, p_actor => '950')$$),
  '23001 -', 'the CFO asks for no change: approve without write');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved', p_actor => '907')$$),
  '23001 -', 'CONTROL: the accountant does not approve a change: no approve');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000, p_actor => '900')$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved', p_actor => '900')$$),
  '23001 payment_change_self_approval', 'CONTROL: the administrator, holding everything, never approves what they asked');
select is(pg_temp.after(
  $$select (select state from erp.payment_change where payment_change_id = pg_temp.u('e5251')) || ' ' || pg_temp.payable()$$,
  pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_cancelled', p_actor => '907')$$),
  'cancelled 460000', 'whoever asks may cancel it while it waits');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$,
  $$select pg_temp.change('e5203', 'e5251', 'change_cancelled', p_actor => '907')$$),
  '23001 payment_change_not_requested', 'but not once it is decided');
select is(pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000, p_actor => '904')$$),
  '23001 -', 'the warehouse manager holds nothing here');

-- ---------------------------------------------------------------------------
-- A payment taken back
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.state('e5261') || ' ' || (select kind || ' ' || (actor_id = pg_temp.u('950'))
                                               from erp.payment_request_decision where decision_id = pg_temp.u('e5222'))$$,
  pg_temp.invoice(), pg_temp.paid_request(),
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$,
  $$select pg_temp.change('e5222', 'e5271', 'change_approved')$$),
  'approved request_unpaid true', 'a payment taken back returns its request to approved, in the request''s log, by the CFO');
select is(pg_temp.after(
  $$select pg_temp.state('e5261')$$,
  pg_temp.invoice(), pg_temp.paid_request(),
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$),
  'paid', 'CONTROL: asked, it changes nothing until the CFO approves it');
select is(pg_temp.after(
  $$select state || ' ' || coalesce(paid_on::text, 'none') from erp.payment_requests(pg_temp.u('907'), null, null, 50)
     where payment_request_id = pg_temp.u('e5261')$$,
  pg_temp.invoice(), pg_temp.paid_request(),
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$,
  $$select pg_temp.change('e5222', 'e5271', 'change_approved')$$,
  $$select pg_temp.paid('e5223', 'e5261')$$),
  'paid ' || pg_temp.today()::text, 'and it is marked paid again, showing the standing payment''s day');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.raise('e5211', 'e5261', 300000)$$,
  $$select pg_temp.decide('e5212', 'e5261', 'request_approved')$$,
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$),
  '23001 payment_change_request_not_paid', 'only a paid request is taken back');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(),
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$,
  $$select pg_temp.take_back('e5222', 'e5272', 'e5261')$$),
  '23505 payment_change_reversal_once', 'and asked once at a time');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(),
  $$update erp.payment_request set state = 'approved' where payment_request_id = pg_temp.u('e5261')$$,
  $$update erp.payment_request set state = 'requested' where payment_request_id = pg_temp.u('e5261')$$),
  '23001 payment_request_state_moves_forward', 'a request steps back only from paid to approved');

-- ---------------------------------------------------------------------------
-- Reads, and records are records (F2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(change_kind || ':' || state, ',' order by seq)
      from erp.payment_changes(pg_temp.u('950'), null, pg_temp.u('e5291'), null, 50)$$,
  pg_temp.invoice(), pg_temp.paid_request(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select pg_temp.take_back('e5221', 'e5271', 'e5261')$$),
  'invoice_adjustment:requested,payment_reversal:requested', 'an invoice''s changes, for the CFO to read');
select is(pg_temp.after(
  $$select invoice_total_minor || ' ' || invoice_payable_minor || ' ' || invoice_requested_minor || ' '
           || jsonb_array_length(history)
      from erp.get_payment_change(pg_temp.u('907'), pg_temp.u('e5251'))$$,
  pg_temp.invoice(),
  $$select pg_temp.raise('e5211', 'e5261', 100000)$$,
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$select pg_temp.change('e5202', 'e5251', 'change_approved')$$),
  '460000 459000 100000 2', 'one change, with what its invoice is to pay and its history');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$update erp.payment_change set amount_minor = 2000 where payment_change_id = pg_temp.u('e5251')$$),
  '23001 payment_change_fixed', 'CONTROL: a change is fixed as asked, by the owner too');
select is(pg_temp.refusal(pg_temp.invoice(),
  $$select pg_temp.adjust('e5201', 'e5251', 'discount', 1000)$$,
  $$delete from erp.payment_change$$),
  '23001 payment_change_never_deleted', 'and it is never deleted');

select * from finish();
rollback;

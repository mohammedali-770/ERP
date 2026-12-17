-- pgTAP · recurring payments: rent and the like, raising a payment request for each due day
--
-- 0055 (Wave 5 of the feature-gap plan, gap 73): a recurring payment raises a payment request
-- by itself for each due day, 60 days ahead since 0323 (ADR-0324, the Spicy Meal ERP's rule), with no supplier invoice, and the CFO approves each one as usual
-- (the owner, 2026-12-17). Setting one up needs no approval of its own (the owner, 2026-12-17):
-- nothing is paid until the CFO approves the request it raises. The payables reads sweep first,
-- under a lock they only try, as maintenance schedules do (ADR-0065). Cases marked CONTROL are
-- why the suite exists.
--
-- ORDER MATTERS, as in 510: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- People, as 510: …0907 the accountant (write on payment requests), …0950 the CFO (approve,
-- no write), …0904 the warehouse manager (no finance), …0900 the administrator. Supplier
-- …5102 is active.
--
-- Fixture ids are …0e55NN, a range no seed row and no other suite uses.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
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

-- Rent of 500000 halalas, yearly unless p_every says otherwise (so one occurrence falls within
-- 0323's 60 days), due p_due, set by p_actor against p_expected.
create function pg_temp.set(p_decision text, p_payment text default 'e5591', p_due date default null,
                            p_amount bigint default 500000, p_every integer default 12, p_ends date default null,
                            p_expected text default null, p_actor text default '907',
                            p_supplier text default '5102', p_title text default 'Shop rent')
returns text language sql stable as $f$
  select format('select erp.set_recurring_payment(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(%L), %L, %s, %s, %L::date,'
                ' %L::date, pg_temp.u(%L), null, pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(%L), now())',
                p_decision, p_payment, p_supplier, p_title, coalesce(p_amount::text, 'null'),
                coalesce(p_every::text, 'null'), coalesce(p_due, pg_temp.today()), p_ends, p_expected, p_actor)
$f$;

-- As if the recurring payment had been set long ago: its occurrences counted from p_start, the
-- next not raised being p_next. The owner's hand, rolled back with the case.
create function pg_temp.backdate(p_payment text, p_start date, p_next date) returns text language sql stable as $f$
  select format('update erp.recurring_payment set starts_on = %L::date, next_due = %L::date'
                ' where recurring_payment_id = pg_temp.u(%L)', p_start, p_next, p_payment)
$f$;

-- What a payables read raised: each request's due day, amount, state and raiser, oldest first.
create function pg_temp.raised(p_payment text default 'e5591') returns text language sql volatile as $f$
  select coalesce(string_agg(r.due_on || ':' || r.amount_minor || ':' || r.state || ':'
                             || (r.requested_by = pg_temp.u('907')), ' ' order by r.due_on), 'none')
    from erp.payment_requests(pg_temp.u('950'), null, null, 500) r
   where r.recurring_payment_id = pg_temp.u(p_payment)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_recurring_payment(uuid, uuid, uuid, text, bigint, integer, date, date, uuid, text, uuid, uuid, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.retire_recurring_payment(uuid, uuid, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.recurring_payments(uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.get_recurring_payment(uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.payables_calendar(uuid, date, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.sweep_recurring_payments()', 'execute'),
  'the runtime calls the routes and the reads, and the sweep is granted to nobody');
select ok(not has_table_privilege('erp_app', 'erp.recurring_payment_decision', 'insert')
          and not has_table_privilege('erp_app', 'erp.recurring_payment', 'update'),
  'nor writes the tables');

-- ---------------------------------------------------------------------------
-- Setting one up
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select status || ':' || amount_minor || ':' || every_months || ':' || (next_due = pg_temp.today(61)) || ':' || (as_of_decision_id = pg_temp.u('e5501'))
      from erp.recurring_payments(pg_temp.u('950')) where recurring_payment_id = pg_temp.u('e5591')$$,
  pg_temp.set('e5501', p_due => pg_temp.today(61), p_every => 1)),
  'active:500000:1:true:true', 'the accountant sets one up alone, with no approval of its own (the owner, 2026-12-17)');
select is(pg_temp.refusal(pg_temp.set('e5501', p_actor => '950')),
  '23001 -', 'CONTROL: the CFO, holding approve without write, sets none up');
select is(pg_temp.refusal(pg_temp.set('e5501', p_due => pg_temp.today(-1))),
  '23514 recurring_payment_next_due_is_stated', 'it next falls due no earlier than today in Riyadh');
select is(pg_temp.refusal(pg_temp.set('e5501', p_every => 13)),
  '23514 recurring_payment_every_months_in_range', 'every 1 to 12 months');
select is(pg_temp.refusal(pg_temp.set('e5501', p_amount => 0)),
  '23514 recurring_payment_amount_is_minor_units', 'for more than nothing');
select is(pg_temp.refusal(pg_temp.set('e5501', p_due => pg_temp.today(5), p_ends => pg_temp.today(4))),
  '23514 recurring_payment_ends_after_it_starts', 'its last day is not before it falls due');
select is(pg_temp.refusal(pg_temp.set('e5501'), pg_temp.set('e5502')),
  '23001 recurring_payment_stale', 'a change states the stamp it read');
select is(pg_temp.refusal(pg_temp.set('e5501'), pg_temp.set('e5501', p_expected => 'e5501')),
  '23505 recurring_payment_decision_pkey', 'a retry is answered as a retry');

-- ---------------------------------------------------------------------------
-- The sweep: each occurrence due raises one request, by itself
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501', p_due => pg_temp.today(61))),
  'none', 'nothing is raised more than 60 days before its due day (0323)');
select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501', p_due => pg_temp.today(60))),
  pg_temp.today(60) || ':500000:requested:true',
  '60 days before its due day a read raises its request, due and to pay on its own day (0323, the Spicy Meal ERP)');
select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501')),
  pg_temp.today() || ':500000:requested:true',
  'on its due day a read raises one request, for its amount, raised by whoever set it');
select is(pg_temp.after(
  $$select (next_due = (pg_temp.today() + interval '12 months')::date) || ':' || last_request_state
      from erp.recurring_payments(pg_temp.u('907')) where recurring_payment_id = pg_temp.u('e5591')$$,
  pg_temp.set('e5501'), $$select pg_temp.raised()$$, $$select pg_temp.raised()$$),
  'true:requested', 'and moves to its next due day, so a second read raises nothing more');
select is(pg_temp.after(
  $$select count(*) filter (where due_on <= pg_temp.today()) || ':' || (min(due_on) = (pg_temp.today() - interval '2 months')::date)
            || ':' || (max(due_on) > pg_temp.today() and max(due_on) <= pg_temp.today(60))
      from erp.payment_requests(pg_temp.u('950'), null, null, 500) where recurring_payment_id = pg_temp.u('e5591')$$,
  pg_temp.set('e5501', p_due => pg_temp.today(1), p_every => 1),
  pg_temp.backdate('e5591', (pg_temp.today() - interval '2 months')::date, (pg_temp.today() - interval '2 months')::date)),
  '3:true:true', 'two months unread raise every month owed, one request each, and those of the next 60 days');
select is(pg_temp.after(
  $$select count(*)::text from erp.payment_requests(pg_temp.u('950'), null, null, 500) where recurring_payment_id = pg_temp.u('e5591')$$,
  pg_temp.set('e5501', p_due => pg_temp.today(1), p_every => 1),
  pg_temp.backdate('e5591', (pg_temp.today() - interval '2 months')::date, (pg_temp.today() - interval '2 months')::date),
  $$update erp.recurring_payment set ends_on = (pg_temp.today() - interval '1 month')::date where recurring_payment_id = pg_temp.u('e5591')$$),
  '2', 'and none after its last day');

-- ---------------------------------------------------------------------------
-- The request it raises is any other request: the CFO approves it
-- ---------------------------------------------------------------------------

create function pg_temp.the_request() returns uuid language sql stable as $f$
  select payment_request_id from erp.payment_request where recurring_payment_id = pg_temp.u('e5591') order by due_on limit 1
$f$;

create function pg_temp.approve(p_actor text default '950') returns text language sql immutable as $f$
  select format('select erp.decide_payment_request(pg_temp.u(%L), pg_temp.the_request(), %L, false, %L, pg_temp.u(%L), now())',
                'e5511', 'request_approved', 'rent due', p_actor)
$f$;

create function pg_temp.paid() returns text language sql immutable as $f$
  select $s$select erp.mark_payment_request_paid(pg_temp.u('e5512'), pg_temp.the_request(), pg_temp.today(),
                                                 'bank_transfer', null, 'paid', pg_temp.u('907'), now())$s$
$f$;

select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501'), $$select pg_temp.raised()$$, pg_temp.approve()),
  pg_temp.today() || ':500000:approved:true', 'the CFO approves it, with no invoice to check for a repeat');
select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501', p_actor => '900'), $$select pg_temp.raised()$$,
                        pg_temp.approve('900')),
  'refused 23001 payment_request_self_approval', 'CONTROL: whoever set it up raised the request, and does not approve it');
select is(pg_temp.after(
  $$select state || ':' || (supplier_invoice_id is null) || ':' || recurring_title || ':' || (due_on = pg_temp.today())
      from erp.get_payment_request(pg_temp.u('950'), pg_temp.the_request())$$,
  pg_temp.set('e5501'), $$select pg_temp.raised()$$, pg_temp.approve(), pg_temp.paid()),
  'paid:true:Shop rent:true', 'marked paid by hand, its request names no invoice and says what it is for');
select is(pg_temp.after(
  $$select state from erp.payment_request where payment_request_id = pg_temp.the_request()$$,
  pg_temp.set('e5501'), $$select pg_temp.raised()$$, pg_temp.approve(), pg_temp.paid(),
  $$select erp.request_payment_change(pg_temp.u('e5513'), pg_temp.u('e5581'), 'payment_reversal', null, null, null,
      pg_temp.the_request(), 'paid twice', pg_temp.u('907'), now())$$,
  $$select erp.decide_payment_change(pg_temp.u('e5514'), pg_temp.u('e5581'), 'change_approved', 'agreed', pg_temp.u('950'), now())$$),
  'approved', 'a rent marked paid by mistake is taken back as any payment is (0052)');
select is(pg_temp.refusal(pg_temp.set('e5501'), $$select pg_temp.raised()$$,
  $$insert into erp.payment_request_decision (decision_id, kind, payment_request_id, state, recurring_payment_id, due_on,
      supplier_id, currency, amount_minor, pay_by, reason, expense_category_id, cost_centre_id, actor_id, decided_at)
    values (pg_temp.u('e5521'), 'request_raised', pg_temp.u('e5561'), 'requested', pg_temp.u('e5591'), pg_temp.today(),
      pg_temp.u('5102'), 'SAR', 1, pg_temp.today(), 'again', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
    insert into erp.payment_request (payment_request_id, recurring_payment_id, due_on, supplier_id, currency, amount_minor,
      pay_by, requested_by, requested_at, raised_decision_id, state, as_of_decision_id, expense_category_id, cost_centre_id)
    values (pg_temp.u('e5561'), pg_temp.u('e5591'), pg_temp.today(), pg_temp.u('5102'), 'SAR', 1, pg_temp.today(),
      pg_temp.u('907'), now(), pg_temp.u('e5521'), 'requested', pg_temp.u('e5521'), pg_temp.u('c5621'), pg_temp.u('c5641'))$$),
  '23505 payment_request_once_per_occurrence', 'CONTROL: one request per occurrence, the owner''s hand included');
select is(pg_temp.refusal(pg_temp.set('e5501'), $$select pg_temp.raised()$$,
  $$select erp.set_recurring_payment(pg_temp.u('e5504'), pg_temp.u('e5591'), pg_temp.u('5102'), 'Shop rent', 500000, 1,
      pg_temp.today(), null, (select p.as_of_decision_id from erp.recurring_payment p where p.recurring_payment_id = pg_temp.u('e5591')),
      null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
  $$select pg_temp.raised()$$),
  '23514 recurring_payment_occurrence_raised',
  'CONTROL: a change never sets the next due day back onto a day already raised, which would stop every payables read');

-- ---------------------------------------------------------------------------
-- Retiring, the calendar, and who reads
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.raised()$$, pg_temp.set('e5501'),
  $$select erp.retire_recurring_payment(pg_temp.u('e5502'), pg_temp.u('e5591'), pg_temp.u('e5501'), 'lease ended',
      pg_temp.u('907'), now())$$),
  'none', 'a retired recurring payment raises nothing');
select is(pg_temp.refusal(pg_temp.set('e5501', p_due => pg_temp.today(1)),
  $$select erp.retire_recurring_payment(pg_temp.u('e5502'), pg_temp.u('e5591'), pg_temp.u('e5501'), 'lease ended',
      pg_temp.u('907'), now())$$,
  pg_temp.set('e5503', p_expected => 'e5502')),
  '23001 recurring_payment_retired_is_final', 'and stays retired');
select is(pg_temp.after(
  $$select string_agg(line_kind || ':' || (due_on - pg_temp.today()), ' ' order by due_on, line_kind)
      from erp.payables_calendar(pg_temp.u('950'), pg_temp.today(), pg_temp.today(70))
     where recurring_payment_id = pg_temp.u('e5591')$$,
  pg_temp.set('e5501', p_due => pg_temp.today(5), p_every => 1)),
  (select string_agg(case when (pg_temp.today(5) + make_interval(months => n))::date <= pg_temp.today(60) then 'request:' else 'recurring:' end || ((pg_temp.today(5) + make_interval(months => n))::date - pg_temp.today()), ' ' order by n)
     from generate_series(0, 2) n where (pg_temp.today(5) + make_interval(months => n))::date < pg_temp.today(70)),
  'the calendar shows each occurrence ahead: a request within 60 days, the rest not yet raised');
select is(pg_temp.refusal($$select * from erp.recurring_payments(pg_temp.u('904'))$$),
  '23001 -', 'CONTROL: the warehouse manager reads none');

select * from finish();
rollback;

-- pgTAP · the payments dashboard, its reports and the expense alerts (0306, ADR-0306)
--
-- Every figure is read from the records when asked for. Cases marked CONTROL are why the suite
-- exists. Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0f306N; the invoice INV-001 (…f3091) bills 460000.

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

create function pg_temp.invoice(p_due text default 'null') returns text language sql immutable as $f$
  select replace($s$select erp.receive_purchase_order(pg_temp.u('f3001'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('f3002'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(-5), %DUE%, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$, '%DUE%', p_due)
$f$;

-- A request of p_amount of INV-001, paid by today, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_approve boolean default true,
                                p_pay_by date default null)
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now())',
                p_id, p_request, p_amount, coalesce(p_pay_by, pg_temp.today()))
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




create function pg_temp.part(p_part text, p_request text, p_amount bigint, p_on text default 'pg_temp.today()')
returns text language sql stable as $f$
  select format('select erp.record_payment_part(pg_temp.u(%L), pg_temp.u(%L), %s, %s, ''bank_transfer'', null,'
                ' null, pg_temp.u(''907''), now())', p_part, p_request, p_amount, p_on)
$f$;

create function pg_temp.overview(p_actor text default '907') returns text language sql as $f$
  select format('%s/%s %s/%s %s/%s %s/%s', o.overdue_count, o.overdue_minor, o.waiting_count, o.waiting_minor,
                o.due_7_count, o.due_7_minor, o.due_30_count, o.due_30_minor)
    from erp.payments_overview(pg_temp.u(p_actor)) o
$f$;

create function pg_temp.alerts(p_kind text) returns text language sql as $f$
  select coalesce(string_agg(format('%s %s %s %s %s', a.amount_minor, a.compare_minor, a.periods, a.days, a.certainty),
                             '; ' order by a.day, a.amount_minor), 'none')
    from erp.expense_alerts(pg_temp.u('907')) a where a.kind = p_kind
$f$;

-- The dashboard
select is(pg_temp.after($$select pg_temp.overview()$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, true, pg_temp.today(-3)), pg_temp.part('f3051', 'f3061', 100000)),
  '1/200000 0/0 0/0 0/0', 'CONTROL: an approved payment past its day is overdue by what is left after its parts');
select is(pg_temp.after($$select pg_temp.overview()$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false, pg_temp.today(5))),
  '0/0 1/300000 1/300000 1/300000', 'a request waiting for approval, due in five days, is waiting and due within 7 and 30');
select is(pg_temp.after($$select o.month_paid_minor || ' ' || o.month_due_minor || ' ' || o.to_request_count || '/' || o.to_request_minor
      from erp.payments_overview(pg_temp.u('907')) o$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 'f3061', 100000)),
  '100000 300000 1/160000', 'this month''s paid counts the part on its day; the invoice still has 160000 to request');

-- The reports
select is(pg_temp.after($$select string_agg(b.code || ' ' || b.requests || ' ' || b.due_minor || ' ' || b.paid_minor, '; ')
      from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1), 'supplier') b$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 'f3061', 100000)),
  'SUP-PACK 1 300000 100000',
  'a supplier''s day: what fell due and what was paid');
select is(pg_temp.after($$select string_agg(b.requests || ' ' || b.due_minor || ' ' || b.paid_minor, '; ')
      from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1), 'category') b$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 'f3061', 100000, 'pg_temp.today(-1)')),
  '1 300000 0', 'CONTROL: a part paid the day before the period is not paid in it');
select is(pg_temp.after($$select string_agg(b.code || ' ' || b.due_minor || ' ' || coalesce(b.paid_minor::text, 'none'), '; ')
      from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1), 'cost_centre') b$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000), pg_temp.part('f3051', 'f3061', 100000)),
  (select c.code || ' 300000 none' from erp.cost_centre c where c.cost_centre_id = pg_temp.u('c5641')),
  'a cost centre''s row says what fell due only');
select is(pg_temp.after($$select count(*)::text from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1), 'supplier')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  $$select erp.decide_payment_request(pg_temp.u('f30211'), pg_temp.u('f3061'), 'request_cancelled', false, 'testing', pg_temp.u('907'), now())$$),
  '0', 'a cancelled request falls due nowhere');
select is(pg_temp.refusal($$select * from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(367), 'supplier')$$),
  '22023 payments_report_period', 'a report is at most 366 days');
select is(pg_temp.refusal($$select * from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(), 'supplier')$$),
  '22023 payments_report_period', 'and at least one');
select is(pg_temp.refusal($$select * from erp.payments_breakdown(pg_temp.u('907'), pg_temp.today(), pg_temp.today(1), 'payee')$$),
  '22023 payments_report_group', 'grouped by category, cost centre or supplier only');

-- The alerts
select is(pg_temp.after($$select pg_temp.alerts('not_paid')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, true, pg_temp.today(-3)), pg_temp.part('f3051', 'f3061', 100000)),
  '200000 100000  3 fact', 'a payment past its day: what is left, what was paid, how many days late');
select is(pg_temp.after($$select pg_temp.alerts('not_requested')$$, pg_temp.invoice('pg_temp.today(-1)')),
  '460000 0  1 fact', 'an invoice past its due day with nothing requested');
select is(pg_temp.after($$select pg_temp.alerts('above_usual')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 100000, true, pg_temp.today(-2)),
  pg_temp.request('f3022', 'f3062', 100000, true, pg_temp.today(-1)), pg_temp.request('f3023', 'f3063', 150000, false)),
  '150000 100000 2  possible', 'a payment 50% above the average of its supplier''s last two is a possible');
select is(pg_temp.after($$select pg_temp.alerts('above_usual')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 100000, true, pg_temp.today(-2)),
  pg_temp.request('f3022', 'f3062', 100000, true, pg_temp.today(-1)), pg_temp.request('f3023', 'f3063', 120000, false)),
  'none', 'CONTROL: 20% above is usual enough');
select is(pg_temp.after($$select pg_temp.alerts('cost_centre_high')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 100000, true, (pg_temp.month() - interval '2 months')::date),
  pg_temp.request('f3022', 'f3062', 100000, true, (pg_temp.month() - interval '1 month')::date),
  pg_temp.request('f3023', 'f3063', 200000, false)),
  '200000 100000 2  possible', 'a cost centre''s month double its last months is a possible');

-- Who reads
select is(pg_temp.refusal($$select * from erp.payments_overview(pg_temp.u('904'))$$),
  '23001 -', 'whoever holds no finance reads no dashboard');
select is(pg_temp.refusal($$select * from erp.expense_alerts(pg_temp.u('904'))$$),
  '23001 -', 'nor the alerts');

select * from finish();
rollback;

-- pgTAP · a second approval for large payments (0308, ADR-0308)
--
-- The administrator sets a limit; an approved payment above it, counted with the same supplier's
-- requests of the 7 days before, waits for a second approval before it is paid. Cases marked
-- CONTROL are why the suite exists. Every stateful case rolls back. Fixture ids are …f308N.

begin;
select plan(19);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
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

-- A request of p_amount of INV-001, to pay by today + p_days, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_days integer default 3,
                                p_approve boolean default true, p_raiser text default '907')
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(%L), now())',
                p_id, p_request, p_amount, pg_temp.today(p_days), p_raiser)
      || case when p_approve then format('; select erp.decide_payment_request(pg_temp.u(%L), pg_temp.u(%L), ''request_approved'','
                ' true, ''testing'', pg_temp.u(''950''), now())', p_id || '0', p_request) else '' end
$f$;

create function pg_temp.part(p_part text, p_request text, p_amount bigint) returns text language sql stable as $f$
  select format('select erp.record_payment_part(pg_temp.u(%L), pg_temp.u(%L), %s, pg_temp.today(), ''bank_transfer'', null,'
                ' null, pg_temp.u(''907''), now())', p_part, p_request, p_amount)
$f$;

create function pg_temp.mark(p_request text, p_stage text, p_actor text default '907') returns text language sql as $f$
  select format('select erp.mark_payment_reminders_read(pg_temp.u(%L), jsonb_build_array(jsonb_build_object('
                '''subject_id'', pg_temp.u(%L)::text, ''stage'', %L)), now())', p_actor, p_request, p_stage)
$f$;

create function pg_temp.reminders(p_actor text default '907') returns text language sql as $f$
  select coalesce(string_agg(format('%s %s %s %s %s', r.subject, r.stage, r.days, r.amount_minor, r.seen),
                             '; ' order by r.due_on, r.subject), 'none')
    from erp.payment_reminders(pg_temp.u(p_actor)) r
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


create function pg_temp.limit_(p_decision text, p_limit text, p_expected text default null, p_actor text default '900')
returns text language sql stable as $f$
  select format('select erp.set_payment_second_approval_limit(pg_temp.u(%L), %s, pg_temp.u(%L), ''testing'','
                ' pg_temp.u(%L), now())', p_decision, p_limit, p_expected, p_actor)
$f$;

create function pg_temp.second(p_decision text, p_request text, p_kind text default 'given', p_reason text default null,
                               p_actor text default '900')
returns text language sql stable as $f$
  select format('select erp.decide_payment_second_approval(pg_temp.u(%L), pg_temp.u(%L), %L, %L, pg_temp.u(%L), now())',
                p_decision, p_request, p_kind, p_reason, p_actor)
$f$;

create function pg_temp.state(p_request text) returns text language sql as $f$
  select erp.payment_second_approval_state(pg_temp.u(p_request))
$f$;

-- No limit
select is(pg_temp.after($$select pg_temp.state('f3081') || ' ' || erp.payment_request_paid(pg_temp.u('f3081'), null)$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000), pg_temp.part('f3051', 'f3081', 100000)),
  'none 100000', 'with no limit set, an approved payment is paid as before');

-- Above the limit
select is(pg_temp.after($$select pg_temp.state('f3081')$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000)),
  'waiting', 'above the limit, the CFO''s approval waits for a second');
select is(pg_temp.after($$select pg_temp.state('f3081')$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 200000)),
  'none', 'at the limit, none is needed');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
                          pg_temp.part('f3051', 'f3081', 100000)),
  '23001 payment_second_approval_waiting', 'CONTROL: no part is paid while it waits');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  $s$select erp.mark_payment_request_paid(pg_temp.u('f3031'), pg_temp.u('f3081'), pg_temp.today(), 'cash', null, 'testing',
                                           pg_temp.u('907'), now())$s$),
  '23001 payment_second_approval_waiting', 'nor is it marked paid');
select is(pg_temp.after($$select pg_temp.state('f3081') || ' ' || pg_temp.state('f3082')$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.invoice(),
  pg_temp.request('f3021', 'f3081', 150000), pg_temp.request('f3022', 'f3082', 150000)),
  'none waiting', 'CONTROL: a split payment is counted with the same supplier''s week, so its second half waits');

-- Given, refused
select is(pg_temp.after($$select pg_temp.state('f3081') || ' ' || erp.payment_request_paid(pg_temp.u('f3081'), null)$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081'), pg_temp.part('f3051', 'f3081', 100000)),
  'given 100000', 'given by the administrator, it is paid');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081', 'refused', 'Too much this week.'), pg_temp.part('f3051', 'f3081', 100000)),
  '23001 payment_second_approval_refused', 'refused, it is not paid');
select is(pg_temp.after($$select r.state || ' ' || r.reason || ' ' || r.total_minor || ' ' || r.limit_minor
      from erp.payment_second_approvals(pg_temp.u('900'), null) r$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081', 'refused', 'Too much this week.')),
  'refused Too much this week. 300000 200000', 'the list shows a refusal with why, what was counted and the limit');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081', 'refused', null)),
  '23514 payment_second_approval_reason_is_canonical', 'a refusal says why');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081'), pg_temp.second('f3061', 'f3081')),
  '23505 payment_second_approval_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081'), pg_temp.second('f3062', 'f3081')),
  '23001 payment_second_approval_not_waiting', 'it is answered once');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(),
  pg_temp.request('f3021', 'f3081', 300000, 3, true, '900'), pg_temp.second('f3061', 'f3081')),
  '23001 payment_second_approval_self', 'CONTROL: whoever raised the payment does not give its second approval');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.invoice(), pg_temp.request('f3021', 'f3081', 300000),
  pg_temp.second('f3061', 'f3081', 'given', null, '950')),
  '23001 -', 'the CFO, who approved it first, holds no second approval');

-- The limit
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000', null, '907')), '23001 -', 'the accountant sets no limit');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), pg_temp.limit_('f3072', '300000')),
  '23001 payment_second_approval_limit_stale', 'a limit is set against the one read');
select is(pg_temp.after($$select coalesce(l.limit_minor::text, 'off') from erp.payment_second_approval_limit(pg_temp.u('907')) l$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.limit_('f3072', 'null', 'f3071')),
  'off', 'switched off with null, and read by whoever reads payment requests');
select is(pg_temp.after($$select pg_temp.state('f3081')$$,
  pg_temp.limit_('f3071', '200000'), pg_temp.limit_('f3072', 'null', 'f3071'), pg_temp.invoice(),
  pg_temp.request('f3021', 'f3081', 300000)),
  'none', 'switched off, nothing waits');
select is(pg_temp.refusal(pg_temp.limit_('f3071', '200000'), $s$delete from erp.payment_second_approval_limit_decision$s$),
  '23001 -', 'the limit''s log is append-only');

select * from finish();
rollback;

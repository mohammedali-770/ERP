-- pgTAP · monthly budgets by cost centre and expense category: proposed by the accountant,
-- approved by the CFO, spending set against them and never blocked
--
-- 0059 is the owner's four answers of 2026-12-17 (ADR-0067, B1 to B4). Cases marked CONTROL
-- are why the suite exists.
--
-- ORDER MATTERS, as in 520: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: RENT (…c5621, set by …c5611) and CC-HQ (…c5641). pg_temp.invoice() bills INV-001
-- (…e5991), 460000 halalas.
--
-- Who: the accountant (…0907) proposes; the CFO (…0950) approves; the administrator (…0900)
-- holds both; the warehouse manager (…0904) holds no finance.
--
-- Fixture ids are …0e59NN, a range no seed row and no other suite uses.

begin;
select plan(24);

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
                                p_budget text default 'e5951', p_month date default null, p_cat text default 'c5621',
                                p_cc text default 'c5641')
returns text language sql stable as $f$
  select format('select erp.propose_budget(pg_temp.u(%L), pg_temp.u(%L), %L::date, pg_temp.u(%L), pg_temp.u(%L), %s,'
                ' pg_temp.u(%L), null, pg_temp.u(%L), now())',
                p_decision, p_budget, coalesce(p_month, pg_temp.month()), p_cat, p_cc, p_amount, p_expected, p_actor)
$f$;

create function pg_temp.decide(p_decision text, p_kind text, p_expected text, p_actor text default '950',
                               p_reason text default null)
returns text language sql stable as $f$
  select format('select erp.decide_budget(pg_temp.u(%L), pg_temp.u(''e5951''), %L, pg_temp.u(%L), %L, pg_temp.u(%L), now())',
                p_decision, p_kind, p_expected, p_reason, p_actor)
$f$;

create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('e5901'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5902'), pg_temp.u('e5991'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

-- A request of p_amount of INV-001, paid by today, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_approve boolean default true)
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''e5991''), %s, %L::date,'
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

create function pg_temp.row() returns text language sql stable as $f$
  select coalesce(approved_minor::text, '-') || '/' || coalesce(proposed_minor::text, '-') || '/' || spent_minor
    from erp.budgets(pg_temp.u('950'), pg_temp.month())
   where expense_category_code = 'RENT' and cost_centre_code = 'CC-HQ'
$f$;

-- ---------------------------------------------------------------------------
-- Proposed and approved (B1, B2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.row()', pg_temp.propose('e5911', 500000)), '-/500000/0',
  'the accountant proposes a month''s figure for a category and cost centre; it does not count yet');
select is(pg_temp.after('select pg_temp.row()', pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_approved', 'e5911')),
  '500000/-/0', 'the CFO approves it, and it is in force');
select is(pg_temp.after('select pg_temp.row()', pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_approved', 'e5911'),
  pg_temp.propose('e5913', 600000, 'e5912')),
  '500000/600000/0', 'a change waits for the CFO; the approved figure stays in force meanwhile');
select is(pg_temp.after('select pg_temp.row()', pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_approved', 'e5911'),
  pg_temp.propose('e5913', 600000, 'e5912'), pg_temp.decide('e5914', 'budget_rejected', 'e5913', '950', 'Too much.')),
  '500000/-/0', 'rejected, the change goes and the figure in force stays');
select is(pg_temp.after('select pg_temp.row()', pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_withdrawn', 'e5911', '907')),
  '-/-/0', 'the accountant withdraws a proposal');

select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_approved', 'e5911', '907')),
  '23001 -', 'CONTROL: the accountant holds no approve');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000, null, '900'), pg_temp.decide('e5912', 'budget_approved', 'e5911', '900')),
  '23001 budget_self_approval', 'CONTROL: nobody approves what they proposed, the administrator included');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000, null, '950')), '23001 -', 'the CFO proposes nothing');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000, null, '904')), '23001 -', 'the warehouse manager holds no finance');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_approved', 'e5911'),
  pg_temp.decide('e5913', 'budget_approved', 'e5912')),
  '23001 budget_nothing_waiting', 'nothing waiting, nothing to approve');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.propose('e5913', 600000, 'e5999')),
  '23001 budget_stale', 'a change states the stamp it read');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.decide('e5912', 'budget_rejected', 'e5911')),
  '23514 budget_reason_is_canonical', 'rejecting says why');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.propose('e5913', 1, null, '907', 'e5952')),
  '23505 budget_key_once', 'CONTROL: one budget to a month, category and cost centre');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000, null, '907', 'e5951', pg_temp.month() + 1)),
  '23514 budget_month_is_a_first', 'a month is named by its first day');
select is(pg_temp.refusal(pg_temp.propose('e5911', -1)), '23514 budget_amount_is_whole', 'nothing or more');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.propose('e5911', 500000, 'e5911')),
  '23505 budget_decision_pkey', 'a retry is answered on budget_decision_pkey');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), pg_temp.propose('e5913', 1, 'e5911', '907', 'e5951', null, 'c5621', 'c5631')),
  '23001 budget_fixed', 'a budget keeps its month, category and cost centre');

-- ---------------------------------------------------------------------------
-- What is spent, and a request over budget (B3, B4)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.row()', pg_temp.invoice(), pg_temp.propose('e5911', 500000),
  pg_temp.decide('e5912', 'budget_approved', 'e5911'), pg_temp.request('e5921', 'e5961', 300000),
  pg_temp.request('e5922', 'e5962', 100000, false)),
  '500000/-/300000', 'what is approved counts in its pay-by month; a request only raised does not');
select is(pg_temp.after(
  $$select coalesce(approved_minor::text, '-') || ' ' || spent_minor || ' ' || amount_minor || ' ' || coalesce(over_minor::text, '-')
      from erp.payment_request_budget(pg_temp.u('950'), pg_temp.u('e5962'))$$,
  pg_temp.invoice(), pg_temp.propose('e5911', 350000), pg_temp.decide('e5912', 'budget_approved', 'e5911'),
  pg_temp.request('e5921', 'e5961', 300000), pg_temp.request('e5922', 'e5962', 100000, false)),
  '350000 300000 100000 50000', 'CONTROL: the CFO sees how far over a request would take its budget');
select is(pg_temp.after($$select state from erp.payment_request where payment_request_id = pg_temp.u('e5962')$$,
  pg_temp.invoice(), pg_temp.propose('e5911', 350000), pg_temp.decide('e5912', 'budget_approved', 'e5911'),
  pg_temp.request('e5921', 'e5961', 300000), pg_temp.request('e5922', 'e5962', 100000)),
  'approved', 'CONTROL: and may still approve it: a budget never blocks a payment');
select is(pg_temp.after(
  $$select coalesce(approved_minor::text, '-') || ' ' || coalesce(over_minor::text, '-')
      from erp.payment_request_budget(pg_temp.u('950'), pg_temp.u('e5961'))$$,
  pg_temp.invoice(), pg_temp.request('e5921', 'e5961', 300000, false)),
  '- -', 'with no budget approved, nothing is said to be over');
select is(pg_temp.after($$select count(*)::text || ' ' || min(spent_minor)::text || ' ' || case when bool_and(budget_id is null) then 'none' else 'some' end
                          from erp.budgets(pg_temp.u('907'), pg_temp.month())$$,
  pg_temp.invoice(), pg_temp.request('e5921', 'e5961', 300000)),
  '1 300000 none', 'spending with no budget is listed too');

-- ---------------------------------------------------------------------------
-- Kept
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.propose('e5911', 500000), $$delete from erp.budget where budget_id = pg_temp.u('e5951')$$),
  '23001 budget_never_deleted', 'CONTROL: a budget is never deleted, by the owner either');
select is(pg_temp.refusal(pg_temp.propose('e5911', 500000),
  $$update erp.budget set month = month + interval '1 month' where budget_id = pg_temp.u('e5951')$$),
  '23001 budget_fixed', 'nor moved to another month');

select * from finish();
rollback;

-- pgTAP · what else waits for the CFO beside the payments dashboard (0350, ADR-0306's approvals
-- waiting addendum)
--
-- A read that keeps nothing. Each figure is compared with the same figure read before the case's
-- writes, so the seed's own records do not matter. Cases marked CONTROL are why the suite exists.
--
-- Who: the accountant (…0907) proposes; the CFO (…0950) approves; the warehouse manager (…0904)
-- reads no payment requests. Fixture ids are …0f350N.

begin;
select plan(6);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.month() returns date language sql stable as $f$
  select date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date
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

create temp table before_ as select * from erp.payments_approvals_waiting(pg_temp.u('950'));

-- A budget proposed for this month, waiting for the CFO.
select erp.propose_budget(pg_temp.u('f3501'), pg_temp.u('f3502'), pg_temp.month(), pg_temp.u('c5621'),
                          pg_temp.u('c5641'), 500000, null, null, pg_temp.u('907'), now());

create temp table after_ as select * from erp.payments_approvals_waiting(pg_temp.u('950'));

select is((select a.budgets_waiting - b.budgets_waiting from after_ a, before_ b), 1,
  'a budget proposed and not decided waits for the CFO');
select is((select a.changes_waiting - b.changes_waiting from after_ a, before_ b), 0,
  'CONTROL: a budget is not counted as a payment change');

select erp.decide_budget(pg_temp.u('f3503'), pg_temp.u('f3502'), 'budget_approved', pg_temp.u('f3501'), null,
                         pg_temp.u('950'), now());

select is((select a.budgets_waiting from erp.payments_approvals_waiting(pg_temp.u('950')) a),
  (select b.budgets_waiting from before_ b),
  'CONTROL: once approved, the budget no longer waits');

select ok((select boxes_low is not null and top_ups_waiting is not null and top_ups_waiting_minor is not null from after_),
  'the CFO reads petty cash, so its figures are given');

select is((select boxes_low::text from erp.payments_approvals_waiting(pg_temp.u('907'))),
  (select case when erp.permission_granted(pg_temp.u('907'), 'finance.petty_cash', 'read', null)
               then boxes_low::text end from after_),
  'petty cash figures follow the petty cash right, null where it is not held');

select is(pg_temp.refusal($$select * from erp.payments_approvals_waiting(pg_temp.u('904'))$$),
  '23001 -', 'CONTROL: the warehouse manager reads none of it');

select * from finish();
rollback;

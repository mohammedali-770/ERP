-- pgTAP · expense categories and cost centres: every payment names what it was spent on, and where
--
-- 0056 (Wave 5 of the feature-gap plan, gap 47, ADR-0066). The owner's answers of 2026-12-17:
-- every payment request names an expense category and a cost centre; a recurring payment names
-- its own and its requests carry them; the accountant keeps both lists, with no approval; a cost
-- centre names a facility, or the organisation, and a department only where its facility has
-- one. Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 550: every stateful case runs inside pg_temp.after() or pg_temp.refusal(),
-- which roll back whatever they did, and the suite rolls back at the end.
--
-- People, as 510: …0907 the accountant, …0950 the CFO (approve, no write), …0904 the warehouse
-- manager (no finance). The seed (0093) holds categories RENT …c5621 and UTIL …c5622, cost centre
-- CC-HQ …c5641 (the organisation) and 0003's CC-FOH-01 …0601 (BR-001, its front of house …0501).
--
-- Fixture ids are …0e56NN, a range no seed row and no other suite uses.

begin;
select plan(23);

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

create function pg_temp.category(p_decision text, p_id text default 'e5681', p_code text default 'FUEL',
                                 p_expected text default null, p_actor text default '907')
returns text language sql stable as $f$
  select format('select erp.set_expense_category(pg_temp.u(%L), pg_temp.u(%L), %L, ''Fuel'', ''وقود'', pg_temp.u(%L),'
                ' null, pg_temp.u(%L), now())', p_decision, p_id, p_code, p_expected, p_actor)
$f$;

create function pg_temp.centre(p_decision text, p_id text default 'e5691', p_code text default 'CC-WH',
                               p_facility text default '401', p_department text default null,
                               p_expected text default null, p_actor text default '907')
returns text language sql stable as $f$
  select format('select erp.set_cost_centre(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(%L), %L,'
                ' ''Branch one'', ''الفرع الأول'', pg_temp.u(%L), null, pg_temp.u(%L), now())',
                p_decision, p_id, p_facility, p_department, p_code, p_expected, p_actor)
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_expense_category(uuid, uuid, text, text, text, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.retire_expense_category(uuid, uuid, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.set_cost_centre(uuid, uuid, uuid, uuid, text, text, text, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.retire_cost_centre(uuid, uuid, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.expense_categories(uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.cost_centres(uuid)', 'execute')
          and not has_function_privilege('public', 'erp.set_expense_category(uuid, uuid, text, text, text, uuid, text, uuid, timestamptz)', 'execute')
          and not has_function_privilege('erp_app', 'erp.assert_spend_is_named(uuid, uuid)', 'execute'),
  'the runtime calls the routes and the lists; nobody calls the check alone');
select is((select string_agg(code || ':' || coalesce(facility_code, 'org'), ' ' order by code)
             from erp.cost_centres(pg_temp.u('907'))),
  'CC-FOH-01:BR-001 CC-HQ:org', '0003''s cost centre is recorded at its department''s facility, beside the seed''s');

-- ---------------------------------------------------------------------------
-- Categories: the accountant keeps the list
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(code || ':' || name_en || ':' || status, ' ' order by code)
                            from erp.expense_categories(pg_temp.u('950')) where code = 'FUEL'$$,
  pg_temp.category('e5601', p_code => ' fuel ')),
  'FUEL:Fuel:active', 'the accountant sets a category, its code read upper-case and trimmed, and the CFO reads it');
select is(pg_temp.refusal(pg_temp.category('e5601', p_actor => '950')),
  '23001 -', 'CONTROL: the CFO, holding approve without write, keeps no list');
select is(pg_temp.refusal(pg_temp.category('e5601', p_code => 'RENT')),
  '23505 expense_category_code_is_unique', 'a code is one category''s');
select is(pg_temp.refusal(pg_temp.category('e5601', p_code => 'fuel oil')),
  '23514 expense_category_code_is_canonical', 'a code is letters, digits and hyphens');
select is(pg_temp.refusal(pg_temp.category('e5601'), pg_temp.category('e5602', p_code => 'GAS', p_expected => 'e5601')),
  '23001 expense_category_fixed', 'a code is kept: a category is renamed, never recoded');
select is(pg_temp.refusal(pg_temp.category('e5601'), pg_temp.category('e5602')),
  '23001 expense_category_stale', 'a change is against the decision read');
select is(pg_temp.refusal(pg_temp.category('e5601'), pg_temp.category('e5601')),
  '23505 expense_category_decision_pkey', 'a retry is answered as one');
select is(pg_temp.refusal(pg_temp.category('e5601'),
  $$select erp.retire_expense_category(pg_temp.u('e5602'), pg_temp.u('e5681'), pg_temp.u('e5601'), 'not used',
      pg_temp.u('907'), now())$$,
  pg_temp.category('e5603', p_expected => 'e5602')),
  '23001 expense_category_retired_is_final', 'a retired category stays retired');

-- ---------------------------------------------------------------------------
-- Cost centres: a facility, or the organisation; a department only its facility's
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(code || ':' || coalesce(facility_code, 'org') || ':' || coalesce(department_code, '-'),
                                            ' ' order by code)
                            from erp.cost_centres(pg_temp.u('907')) where code like 'CC-W%'$$,
  pg_temp.centre('e5611'), pg_temp.centre('e5612', p_id => 'e5692', p_code => 'CC-WFOH', p_department => '501')),
  'CC-WFOH:BR-001:FOH CC-WH:BR-001:-', 'a cost centre names a facility, and a department where it has one');
select is(pg_temp.after($$select coalesce(facility_code, 'org') from erp.cost_centres(pg_temp.u('907')) where code = 'CC-ORG2'$$,
  pg_temp.centre('e5611', p_code => 'CC-ORG2', p_facility => null)),
  'org', 'or the whole organisation');
select is(pg_temp.refusal(pg_temp.centre('e5611', p_facility => '402', p_department => '501')),
  '23001 cost_centre_department_is_its_facilitys', 'CONTROL: a department is never another facility''s');
select is(pg_temp.refusal(pg_temp.centre('e5611', p_code => 'CC-HQ')),
  '23505 cost_centre_code_is_unique', 'a code is one cost centre''s, organisation-wide');
select is(pg_temp.refusal(pg_temp.centre('e5611'), pg_temp.centre('e5612', p_facility => '402', p_expected => 'e5611')),
  '23001 cost_centre_fixed', 'a cost centre stays where it was set: retire it and set another');
select is(pg_temp.refusal(pg_temp.centre('e5611', p_actor => '904')),
  '23001 -', 'CONTROL: the warehouse manager keeps none');

-- ---------------------------------------------------------------------------
-- Every payment names an active category and cost centre
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 1, pg_temp.today(1), null, null, null, null, pg_temp.u('c5641'), pg_temp.u('907'), now())$$),
  'P0002 expense_category_exists', 'CONTROL: a recurring payment names its category');
select is(pg_temp.refusal($$select erp.retire_cost_centre(pg_temp.u('e5622'), pg_temp.u('c5641'), pg_temp.u('c5631'),
      'moved', pg_temp.u('907'), now())$$,
  $$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 1, pg_temp.today(1), null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$),
  '23001 cost_centre_is_active', 'CONTROL: a retired cost centre is named by no new payment');
select is(pg_temp.after(
  $$select string_agg(expense_category_code || '/' || cost_centre_code, ' ')
      from erp.payment_requests(pg_temp.u('950'), null, null, 500) where recurring_payment_id = pg_temp.u('e5671')$$,
  $$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 12, pg_temp.today(), null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$),
  'RENT/CC-HQ', 'a request a recurring payment raises carries its category and cost centre, and the CFO reads them');
select is(pg_temp.refusal(
  $$insert into erp.payment_request_decision (decision_id, kind, payment_request_id, state, supplier_invoice_id, supplier_id,
      currency, amount_minor, pay_by, reason, actor_id, decided_at)
    values (pg_temp.u('e5631'), 'request_raised', pg_temp.u('e5661'), 'requested', pg_temp.u('e5691'), pg_temp.u('5102'),
      'SAR', 1, pg_temp.today(), 'unnamed', pg_temp.u('907'), now())$$),
  '23514 payment_request_decision_names_its_spend', 'CONTROL: a raise names both, the owner''s hand included');

-- 0058 (R1): an entry is not retired under an active recurring payment, which would go on
-- raising requests that name it; retired first, the recurring payment frees it.
select is(pg_temp.refusal(
  $$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 1, pg_temp.today(1), null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
  $$select erp.retire_expense_category(pg_temp.u('e5623'), pg_temp.u('c5621'), pg_temp.u('c5611'), 'merged', pg_temp.u('907'), now())$$),
  '23001 expense_category_in_recurring_use', 'CONTROL: a category a recurring payment names is not retired under it');
select is(pg_temp.refusal(
  $$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 1, pg_temp.today(1), null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
  $$select erp.retire_cost_centre(pg_temp.u('e5622'), pg_temp.u('c5641'), pg_temp.u('c5631'), 'moved', pg_temp.u('907'), now())$$),
  '23001 cost_centre_in_recurring_use', 'CONTROL: nor a cost centre');
select is(pg_temp.after(
  $$select status from erp.expense_category where expense_category_id = pg_temp.u('c5621')$$,
  $$select erp.set_recurring_payment(pg_temp.u('e5621'), pg_temp.u('e5671'), pg_temp.u('5102'),
      'Shop rent', 500000, 1, pg_temp.today(1), null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
  $$select erp.retire_recurring_payment(pg_temp.u('e5624'), pg_temp.u('e5671'), pg_temp.u('e5621'), 'ended', pg_temp.u('907'), now())$$,
  $$select erp.retire_expense_category(pg_temp.u('e5623'), pg_temp.u('c5621'), pg_temp.u('c5611'), 'merged', pg_temp.u('907'), now())$$),
  'retired', 'once the recurring payment is retired, its category may be');

select * from finish();
rollback;

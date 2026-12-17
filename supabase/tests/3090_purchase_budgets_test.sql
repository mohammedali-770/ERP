-- pgTAP · purchase budgets: spent, on order and left (0309, ADR-0309)
--
-- The CFO sets a month's purchase budget for the warehouse, the factory or maintenance; a month
-- with none carries the latest earlier figure. Spent is read before VAT from receipts and cash
-- purchases not reversed, and contractors' bills not voided; on order, for the month in
-- progress, from approved orders still to deliver. Cases marked CONTROL are why the suite
-- exists. Every stateful case rolls back. Fixture ids are …f309N.

begin;
select plan(18);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.month(p_months integer default 0) returns date language sql stable as $f$
  select (date_trunc('month', now() at time zone 'Asia/Riyadh')::date + make_interval(months => p_months))::date
$f$;

create function pg_temp.set_(p_decision text, p_area text, p_amount text, p_expected text default null,
                             p_months integer default 0, p_actor text default '950')
returns text language sql stable as $f$
  select format('select erp.set_purchase_budget(pg_temp.u(%L), %L::date, %L, %s, pg_temp.u(%L), ''testing'', pg_temp.u(%L), now())',
                p_decision, pg_temp.month(p_months), p_area, p_amount, p_expected, p_actor)
$f$;

create function pg_temp.read(p_months integer default 0, p_actor text default '950') returns text language sql as $f$
  select format($r$select string_agg(format('%%s %%s %%s %%s %%s', b.area, coalesce(b.budget_minor::text, '-'),
                                          b.spent_minor, coalesce(b.on_order_minor::text, '-'), coalesce(b.left_minor::text, '-')),
                                   '; ')
                  from erp.purchase_budgets(pg_temp.u(%L), pg_temp.month(%s)) b$r$, p_actor, p_months)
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

create function pg_temp.receive() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('f3091'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                              '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now())$s$
$f$;

-- 1-2 The routes, to the runtime alone
select ok(has_function_privilege('erp_app', 'erp.set_purchase_budget(uuid, date, text, bigint, uuid, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.purchase_budgets(uuid, date)', 'execute')
          and not has_function_privilege('erp_read', 'erp.set_purchase_budget(uuid, date, text, bigint, uuid, text, uuid, timestamptz)', 'execute'),
          'the routes are the runtime''s');
select is(pg_temp.refusal($$update erp.purchase_budget_decision set amount_minor = 1$$), '23001 -',
          'the budget log is append-only');

-- 3-4 Nothing set
select is(pg_temp.after(pg_temp.read(), 'select 1'),
          'warehouse - 0 726000 -; factory - 0 0 -; maintenance - 0 - -',
          'with no figure, a month shows nothing left, and what approved orders still have to deliver');
select is(pg_temp.after(pg_temp.read(-1), 'select 1'),
          'warehouse - 0 - -; factory - 0 - -; maintenance - 0 - -',
          'on order is the month in progress''s alone');

-- 5-7 Set, received, carried
select is(pg_temp.after(pg_temp.read(), pg_temp.set_('f3092', 'warehouse', '1000000')),
          'warehouse 1000000 0 726000 274000; factory - 0 0 -; maintenance - 0 - -',
          'left is the budget less what was spent and what is on order');
select is(pg_temp.after(pg_temp.read(), pg_temp.set_('f3092', 'warehouse', '1000000'), pg_temp.receive()),
          'warehouse 1000000 400000 326000 274000; factory - 0 0 -; maintenance - 0 - -',
          'a receipt moves from on order to spent, at its order line''s price before VAT');
select is(pg_temp.after(pg_temp.read(1), pg_temp.set_('f3092', 'warehouse', '1000000')),
          'warehouse 1000000 0 - 1000000; factory - 0 - -; maintenance - 0 - -',
          'a month with no figure of its own carries the latest earlier one');

-- 8 CONTROL: a receipt reversed no longer counts
select is(pg_temp.after(pg_temp.read(), pg_temp.receive(),
            $$select erp.reverse_purchase_receipt(pg_temp.u('f3093'), pg_temp.u('403'), pg_temp.u('f3091'),
                                                   'testing', null, pg_temp.u('904'), now())$$),
          'warehouse - 0 726000 -; factory - 0 0 -; maintenance - 0 - -',
          'CONTROL: a receipt reversed is neither spent nor taken off what is on order');

-- 9 A cash purchase counts what was paid before VAT
select is(pg_temp.after($$select spent_minor::text from erp.purchase_budgets(pg_temp.u('950'), pg_temp.month()) where area = 'warehouse'$$,
            $$select erp.record_cash_purchase(pg_temp.u('f3094'), pg_temp.u('403'), pg_temp.u('5101'), null,
                jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4226'), 'quantity', '2', 'amount_minor', 11500,
                                                     'vat_included', true)), null, pg_temp.u('904'), now())$$),
          erp.cash_purchase_net_minor(11500, true)::text,
          'a cash purchase counts what was paid, before VAT');

-- 10 Cleared, a month carries the earlier figure again
select is(pg_temp.after($$select budget_minor || ' ' || budget_month || ' ' || coalesce(decision_id::text, '-')
                            from erp.purchase_budgets(pg_temp.u('950'), pg_temp.month()) where area = 'factory'$$,
            pg_temp.set_('f3095', 'factory', '50000', null, -1),
            pg_temp.set_('f3096', 'factory', '90000'),
            pg_temp.set_('f3097', 'factory', 'null', 'f3096')),
          '50000 ' || pg_temp.month(-1) || ' ' || pg_temp.u('f3097'),
          'a figure cleared carries the latest earlier one, and the clearing is the stamp to set against');

-- 11-18 Refusals
select is(pg_temp.refusal(pg_temp.set_('f3092', 'warehouse', '1000000', null, 0, '907')), '23001 -',
          'CONTROL: the accountant, who raises requests, sets no purchase budget');
select is(pg_temp.refusal(pg_temp.read(0, '904')), '23001 -',
          'whoever does not read payment requests reads no purchase budget');
select is(pg_temp.refusal(pg_temp.set_('f3092', 'warehouse', '1000000'), pg_temp.set_('f3092', 'warehouse', '2000000', 'f3092')),
          '23505 purchase_budget_decision_pkey', 'a retry is answered by its id');
select is(pg_temp.refusal(pg_temp.set_('f3092', 'warehouse', '1000000'), pg_temp.set_('f3098', 'warehouse', '2000000')),
          '23001 purchase_budget_stale', 'CONTROL: a figure is set against the one read');
select is(pg_temp.refusal(pg_temp.set_('f3092', 'warehouse', '1000000'), pg_temp.set_('f3098', 'warehouse', '1000000', 'f3092')),
          '23001 purchase_budget_unchanged', 'a figure set again to itself is refused');
select is(pg_temp.refusal(pg_temp.set_('f3092', 'warehouse', 'null')),
          '23001 purchase_budget_unchanged', 'a month with no figure is not cleared');
select is(pg_temp.refusal(replace(pg_temp.set_('f3092', 'warehouse', '1000'), pg_temp.month()::text, (pg_temp.month() + 1)::text)),
          '23514 purchase_budget_month_is_a_first', 'a budget is for a month, named by its first day');
select is(pg_temp.refusal(pg_temp.set_('f3092', 'branch', '1000')) || ', ' || pg_temp.refusal(pg_temp.set_('f3092', 'factory', '-1')),
          '23514 purchase_budget_area_is_known, 23514 purchase_budget_amount_is_minor_units',
          'the areas are the warehouse, the factory and maintenance, and a figure is nothing or more');

select * from finish();
rollback;

-- pgTAP · the administrator and CFO dashboard: this month against the same days last month
--
-- 0044 adds erp.management_figures() (ADR-0053). Cases marked CONTROL are why the suite exists:
-- a figure whose page the person may not read is left out, never shown as nought; a receipt
-- reversed is no purchase; and each figure is exactly the total of the page it stands for.
--
-- The seed: WH-001 (…0403) holds 100 kg of rice and 121.5 kg of chicken with no cost, and
-- purchase order …5902 approved for 20 bags of rice at 45.00 and 10 cartons of cola at 36.00.
-- Till sales are seeded for this month.
--
-- Who: the accountant (…0907) and the administrator (…0900) read every figure; the warehouse
-- manager (…0904) holds no costing or till sales right.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e44NN, a range no seed row and no other suite uses.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- The latest business day any facility has reached: "today" for the figures.
create function pg_temp.today() returns date language sql stable as $f$
  select max((now() at time zone f.tz_name)::date) from erp.facility f
$f$;

-- One figure as 'this last partial', or 'absent'.
create function pg_temp.fig(p_figure text, p_actor text default '907', p_day date default null) returns text language sql as $f$
  select coalesce((select x.this_minor || ' ' || x.last_minor || ' ' || x.partial
                     from erp.management_figures(pg_temp.u(p_actor), coalesce(p_day, pg_temp.today())) x
                    where x.figure = p_figure), 'absent')
$f$;

-- The figures a person is shown, in order.
create function pg_temp.shown(p_actor text) returns text language sql as $f$
  select string_agg(x.figure, ',') from erp.management_figures(pg_temp.u(p_actor), pg_temp.today()) x
$f$;

-- 4 bags of rice and 2 cartons of cola received at WH-001 on order …5902.
create function pg_temp.receive() returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u('e4401'), pg_temp.u('403'), pg_temp.u('5902'), null,
           '[{"line_no": 1, "quantity": "4"}, {"line_no": 2, "quantity": "2"}]'::jsonb, 'DN-440',
           pg_temp.u('904'), now())
$f$;

create function pg_temp.cost(p_id text, p_unit text, p_price bigint) returns void language sql as $f$
  select erp.set_stock_cost(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u(p_unit), p_price, null, 'testing',
                            pg_temp.u('907'), now())
$f$;

create function pg_temp.waste(p_id text, p_kg text) returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u('403'), 'waste', null,
           jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4225'), 'quantity', p_kg)),
           'testing', null, pg_temp.u('904'), now())
$f$;

create function pg_temp.hide(p_capability text, p_decision text) returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, erp.capability_org_scope(), 'hidden', pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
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

-- ---------------------------------------------------------------------------
-- Structure, the day and the periods
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.management_figures(uuid, date)', 'execute')
          and not has_function_privilege('public', 'erp.management_figures(uuid, date)', 'execute'),
  'the runtime calls the figures; PUBLIC does not');
select is(pg_temp.refusal($$ select * from erp.management_figures(pg_temp.u('907'), pg_temp.today() + 2) $$)
          || ' / ' || pg_temp.refusal($$ select * from erp.management_figures(pg_temp.u('907'), null) $$),
  '22023 management_day / 22023 management_day', 'a day no facility has reached, or none, is refused, never read as today');
select is((select distinct this_from || ' ' || this_to || ' ' || last_from || ' ' || last_to
             from erp.management_figures(pg_temp.u('907'), date '2026-03-31')),
  '2026-03-01 2026-04-01 2026-02-01 2026-03-01',
  'M2: 1 to 31 March is set beside the whole of February, which is shorter');
select is((select distinct this_from || ' ' || this_to || ' ' || last_from || ' ' || last_to
             from erp.management_figures(pg_temp.u('907'), date '2026-10-16')),
  '2026-10-01 2026-10-17 2026-09-01 2026-09-17', 'and 1 to 16 October beside 1 to 16 September');

-- ---------------------------------------------------------------------------
-- Who is shown what
-- ---------------------------------------------------------------------------

select is(pg_temp.shown('907'), 'sales,branch_orders_received,purchases,losses,stock_value',
  'the accountant is shown every figure, in order');
select is(pg_temp.shown('904'), 'branch_orders_received',
  'CONTROL (M1): the warehouse manager, who reads no costing and no till sales, is shown only what they may open');
select is(pg_temp.after($$ select pg_temp.shown('907') $$, $$ select pg_temp.hide('sales.till_sales', 'e4410') $$),
  'branch_orders_received,purchases,losses,stock_value', 'CONTROL: till sales hidden, its figure is left out and the rest stay');
select is(pg_temp.refusal($$ select * from erp.management_figures(null, pg_temp.today()) $$), '22023 management_actor',
  'figures are read by someone');

-- ---------------------------------------------------------------------------
-- Each figure is its page's total
-- ---------------------------------------------------------------------------

select is(pg_temp.fig('sales'),
  (select sum(amount_minor) || ' ' || 0 || ' ' || bool_or(unmapped_line_count > 0)
     from erp.till_sales_by_branch(pg_temp.u('907'), date_trunc('month', pg_temp.today())::date, pg_temp.today() + 1)),
  'sales are the till sales report''s total for the month so far, and say when lines are unmapped');
select is(pg_temp.after($$ select pg_temp.fig('purchases') $$, $$ select pg_temp.receive() $$),
  (4 * 4500 + 2 * 3600) || ' 0 false', 'INV-006: 4 bags at 45.00 and 2 cartons at 36.00 received are 252.00 bought, before VAT');
select is(pg_temp.after($$ select pg_temp.fig('purchases') $$,
                        $$ select pg_temp.receive() $$,
                        $$ select erp.reverse_purchase_receipt(pg_temp.u('e4402'), pg_temp.u('403'), pg_temp.u('e4401'), 'testing',
                                                              null, pg_temp.u('904'), now()) $$),
  '0 0 false', 'CONTROL: a receipt reversed is no purchase');
select is(pg_temp.after($$ select pg_temp.fig('losses') $$,
                        $$ select pg_temp.cost('e4403', '4226', 2500) $$,
                        $$ select pg_temp.waste('e4404', '2') $$),
  '1000 0 false', 'INV-019: 2 kg of rice wasted at 5.00 a kg is a loss of 10.00');
select is(pg_temp.after($$ select pg_temp.fig('losses') $$, $$ select pg_temp.waste('e4405', '2') $$),
  '0 0 true', 'a loss with no cost counts at nothing, and the figure says it is not whole (M3)');
select is(pg_temp.after($$ select pg_temp.fig('stock_value') || ' / '
                                  || (select sum(value_minor) from erp.stock_valuation(pg_temp.u('907'), null)) $$,
                        $$ select pg_temp.cost('e4406', '4226', 2500) $$,
                        $$ select pg_temp.cost('e4407', '4203', 20000) $$),
  (select (50000 + 243000)::text) || ' 0 true / ' || (50000 + 243000),
  'stock value today is 0033''s valuation; a cost set today does not value last month, and stock with no cost says so');

select * from finish();
rollback;

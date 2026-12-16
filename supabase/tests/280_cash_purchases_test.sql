-- pgTAP · cash purchases and the day's stock: the daily factory sheet, as the ERP keeps it
--
-- 0034 is module 15: a cash purchase is a stock receipt with no order, recorded on its own with
-- what was paid, and the day is read from the ledger (ADR-0041, D1 to D3). Cases marked CONTROL
-- are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 230: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: WH-001 (…0403) holds 100 kg of rice (…4111; by the kg …4225, by the 5 kg bag
-- …4226) and 1014 cans of cola (…4103, by the can …4208); FA-001 (…0404) holds 172 strips and
-- its chicken (…4101, by the kg …4201) is at -10 kg. SUP-LOCAL (…5103) is active and sells for
-- cash; SUP-OLD (…5104) is retired. RM-FRYING-OIL-OLD (…4109, by the litre …4222) is retired;
-- the second brand's meal box (…4112, …4227) is not this brand's.
--
-- Who: the administrator (…0900); the warehouse manager (…0904), organisation-wide; the factory
-- manager (…0908), at FA-001 alone; the accountant (…0907), who reads cash purchases and holds
-- no stock write; a branch worker (…0901), who holds nothing here.
--
-- Fixture ids are …0e35NN, a range no seed row and no other suite uses.

begin;
select plan(48);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- WH-001's business day, and a day so many from it.
create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

-- A cash purchase line: a pack, a quantity as text, what was paid, and an expiry where given.
create function pg_temp.l(p_unit text, p_qty text, p_amount bigint, p_expiry text default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty, 'amount_minor', p_amount)
         || case when p_expiry is null then '{}'::jsonb else jsonb_build_object('expiry_date', p_expiry) end
$f$;

create function pg_temp.buy(p_id text, p_lines jsonb, p_actor text default '904', p_facility text default '403',
                            p_supplier text default '5103', p_at timestamptz default null, p_slip text default null)
returns void language sql as $f$
  select erp.record_cash_purchase(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_supplier), p_at, p_lines, p_slip,
                                  pg_temp.u(p_actor), now())
$f$;

create function pg_temp.undo(p_id text, p_target text, p_actor text default '904', p_facility text default '403',
                             p_override text default null)
returns void language sql as $f$
  select erp.reverse_cash_purchase(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u(p_target), 'testing', p_override,
                                   pg_temp.u(p_actor), now())
$f$;

create function pg_temp.on_hand(p_item text, p_facility text default '403') returns text language sql stable as $f$
  select coalesce((select trim_scale(b.on_hand)::text from erp.stock_balance b
                    where b.facility_id = pg_temp.u(p_facility) and b.item_id = pg_temp.u(p_item)), 'none')
$f$;

-- An item's row on the day's sheet: opening, what moved by kind, closing.
create function pg_temp.day(p_item text, p_facility text default '403', p_actor text default '904',
                            p_days integer default 0)
returns text language sql stable as $f$
  select coalesce((select d.opening || ' | ' ||
                          coalesce((select string_agg(m ->> 'direction' || ':' || (m ->> 'kind') || ':' || (m ->> 'base_quantity'), ',')
                                      from jsonb_array_elements(d.moved) m), '') || ' | ' || d.closing
                     from erp.stock_day(pg_temp.u(p_actor), pg_temp.u(p_facility), pg_temp.today(p_days)) d
                    where d.item_id = pg_temp.u(p_item)), 'absent')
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
-- Structure
-- ---------------------------------------------------------------------------

select is((select count(*) from information_schema.role_table_grants
            where grantee = 'erp_app' and table_schema = 'erp' and table_name in ('cash_purchase', 'cash_purchase_line')),
  0::bigint, 'the runtime holds no privilege on either table: routes and reads only');
select ok(has_function_privilege('erp_app', 'erp.record_cash_purchase(uuid, uuid, uuid, timestamptz, jsonb, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.reverse_cash_purchase(uuid, uuid, uuid, text, text, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.stock_day(uuid, uuid, date)', 'execute')
          and not has_function_privilege('erp_app', 'erp.cash_purchase_is_fixed()', 'execute')
          and not has_function_privilege('erp_app', 'erp.cash_purchase_period(date, date)', 'execute'),
  'the runtime calls the routes and the reads, and no helper');
select is((select string_agg(role_key || ':' || action, ',' order by role_key, action) from erp.role_permission
            where capability_key = 'procurement.cash_purchases' and role_key = 'administrator'),
  'administrator:read,administrator:write', 'the migration grants the administrator alone, as every module''s');

-- ---------------------------------------------------------------------------
-- Recording a cash purchase (D1, D2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.on_hand('4111') || ' / ' || (select total_minor || ' ' || line_count || ' ' || supplier_code || ' ' || slip_number
                                                  from erp.cash_purchases(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(), pg_temp.today(1)))$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250), pg_temp.l('4226', '2', 4400)), p_slip => '  77  ')$$),
  '115 / 6650 2 SUP-LOCAL 77', 'five kilos and two bags of rice go into stock at once, totalled, the slip trimmed');
select is(pg_temp.after(
  $$select kind || ' ' || reason || ' ' || moment_stated from erp.stock_decision where decision_id = pg_temp.u('e3501')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$),
  'receipt Bought for cash false', 'CONTROL: it is a stock receipt, under a fixed reason that names no supplier');
select is(pg_temp.after(
  $$select string_agg(x ->> 'line_no' || ':' || (x ->> 'code') || ':' || (x ->> 'unit_key') || ':' || (x ->> 'quantity') || ':'
                      || (x ->> 'base_quantity') || ':' || (x ->> 'amount_minor'), ',')
      from erp.get_cash_purchase(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('e3501')) g, jsonb_array_elements(g.lines) x$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250), pg_temp.l('4226', '2', 4400)))$$),
  '1:RM-RICE:kg:5:5:2250,2:RM-RICE:bag:2:10:4400', 'each line keeps its pack, its quantity and what was paid for it');
select is(pg_temp.after(
  $$select pg_temp.on_hand('4101', '404')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4201', '12.5', 31250)), '908', '404', '5101')$$),
  '2.5', 'the factory manager buys chicken for cash at the factory, from a supplier with no supply of that pack listed');
select is(pg_temp.after(
  $$select business_date::text from erp.cash_purchase where decision_id = pg_temp.u('e3501')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), p_at => now() - interval '2 days')$$),
  (pg_temp.today(-2))::text, 'a purchase entered late states when the goods arrived, and counts on that day');
select is(pg_temp.after(
  $$select total_minor::text from erp.cash_purchase where decision_id = pg_temp.u('e3501')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 0)))$$),
  '0', 'CONTROL: a line given away free is still a purchase, at nothing');

select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), p_supplier => '5104')$$),
  '23001 supplier_admits_no_new_work', 'a retired supplier is paid no more');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4222', '1', 450)))$$),
  '23001 item_admits_no_new_work', 'a retired item is bought no more');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4227', '1', 450)))$$),
  'P0002 item_unit_exists', 'another brand''s pack does not exist here');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450), pg_temp.l('4225', '2', 900)))$$),
  '23514 cash_purchase_line_pack_once', 'one line per pack');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450) || '{"quantity": 1}'))$$),
  '23514 stock_quantity_is_valid', 'a quantity is decimal text, never a JSON number');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '0', 450)))$$),
  '23514 stock_quantity_is_valid', 'a quantity bought is more than nothing');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450) || '{"amount_minor": "450"}'))$$),
  '23514 cash_purchase_line_amount_is_minor_units', 'what was paid is a JSON number, never text to be guessed at');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450) || '{"amount_minor": 4.5}'))$$),
  '23514 cash_purchase_line_amount_is_minor_units', 'and a whole number of halalas');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450) || '{"direction": "out"}'))$$),
  '23514 cash_purchase_lines_are_stated', 'a line carries nothing it was not asked for');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', '[]'::jsonb)$$),
  '23514 cash_purchase_lines_are_stated', 'a purchase buys something');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), p_slip => repeat('9', 65))$$),
  '23514 cash_purchase_slip_number_is_canonical', 'a slip number is at most 64 characters');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), p_at => now() + interval '1 hour')$$),
  '23514 stock_not_in_future', 'nothing is bought before it arrives');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), '900', '401')$$),
  '23001 stock_kind_not_at_branch', 'a branch buys nothing for cash: a receipt is a warehouse''s or a factory''s (0070)');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)))$$,
                          $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)))$$),
  '23505 stock_decision_pkey', 'a retry is answered as a retry');

-- ---------------------------------------------------------------------------
-- Lots (ADR-0037): a cash purchase is a receipt, so the label's expiry is stated
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.set_lot_rule(pg_temp.u('e3502'), pg_temp.u('4111'), 2, null, null, 'testing', pg_temp.u('900'), now())$$,
                          $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$),
  '23514 lot_expiry_stated_iff_rule', 'rice that expires is bought with the expiry on its label');
select is(pg_temp.after(
  $$select (g.lines -> 0 ->> 'expires_on') = to_char(pg_temp.today(20), 'YYYY-MM-DD')
      from erp.get_cash_purchase(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('e3501')) g$$,
  $$select erp.set_lot_rule(pg_temp.u('e3502'), pg_temp.u('4111'), 2, null, null, 'testing', pg_temp.u('900'), now())$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250, to_char(pg_temp.today(20), 'YYYY-MM-DD'))))$$),
  'true', 'it begins a lot at that expiry, read back on the purchase');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4208', '6', 900, to_char(pg_temp.today(20), 'YYYY-MM-DD'))))$$),
  '23514 lot_expiry_stated_iff_rule', 'CONTROL: and cola with no rule states none');

-- ---------------------------------------------------------------------------
-- Who may (IAM-003, IAM-006)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), '908')$$),
  '23001 -', 'the factory manager buys at the factory alone');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), '907')$$),
  '23001 -', 'the accountant reads what was bought, and buys nothing');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)), '901')$$),
  '23001 -', 'a branch worker holds nothing here');
select is(pg_temp.after(
  $$select count(*)::text from erp.cash_purchases(pg_temp.u('907'), pg_temp.u('403'), pg_temp.today(), pg_temp.today(1))$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '1', 450)))$$),
  '1', 'CONTROL: the accountant reads it');
select is(pg_temp.refusal($$select * from erp.cash_purchases(pg_temp.u('901'), pg_temp.u('403'), pg_temp.today(), pg_temp.today(1))$$),
  '23001 -', 'a branch worker reads none');
select is(pg_temp.refusal($$select * from erp.cash_purchases(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(), pg_temp.today(400))$$),
  '22023 cash_purchase_period', 'a period is at most 366 days');
select is(pg_temp.refusal($$select * from erp.cash_purchases(pg_temp.u('904'), pg_temp.u('403'), null, pg_temp.today(1))$$),
  '22023 cash_purchase_period', 'and is stated, never read as since ever');

-- ---------------------------------------------------------------------------
-- Reversal (D3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select pg_temp.on_hand('4111') || ' / ' || right(reversed_by_decision_id::text, 5)
      from erp.cash_purchases(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today(), pg_temp.today(1))$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
  $$select pg_temp.undo('e3503', 'e3501')$$),
  '100 / e3503', 'a purchase recorded by mistake is reversed whole, and stays listed, reversed');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
                          $$select pg_temp.undo('e3503', 'e3501')$$,
                          $$select pg_temp.undo('e3504', 'e3501')$$),
  '23505 stock_already_reversed', 'once');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e3503'), pg_temp.u('403'), pg_temp.u('e3501'), 'testing', null, pg_temp.u('904'), now())$$),
  '23001 stock_receipt_reversed_through_its_order', 'CONTROL: the stock route refuses it, as it refuses every receipt');
select is(pg_temp.refusal($$select pg_temp.undo('e3503', '5703')$$),
  'P0002 cash_purchase_exists', 'a stock decision that is not a cash purchase is not reversed here');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
                          $$select pg_temp.undo('e3503', 'e3501', '900', '404')$$),
  'P0002 cash_purchase_exists', 'nor one at another facility');

-- ---------------------------------------------------------------------------
-- The day (D2): the sums of the ledger
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.day('4111')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
  $$select erp.record_stock_adjustment(pg_temp.u('e3505'), pg_temp.u('403'), 'waste', null,
                                       jsonb_build_array(pg_temp.l('4225', '2', 0) - 'amount_minor'), 'testing', null, pg_temp.u('904'), now())$$),
  '100 | in:receipt:5,out:waste:2 | 103', 'the day opens at what was held, lists what came in and went out by kind, and closes at the balance');
select is(pg_temp.after($$select pg_temp.day('4111') || ' / ' || pg_temp.on_hand('4111')$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
  $$select pg_temp.undo('e3503', 'e3501')$$),
  '100 | in:receipt:5,out:reversal:5 | 100 / 100', 'a reversal counts on its target''s day, and the day closes where the stock stands');
select is(pg_temp.after($$select pg_temp.day('4111', p_days => -1)$$,
  $$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$),
  '100 |  | 100', 'CONTROL: yesterday knew nothing of today''s purchase');
select is(pg_temp.day('4101', '404'), '-10 |  | -10', 'an item below zero is on the sheet, though nothing moved');
select is((select count(*)::text from erp.stock_day(pg_temp.u('904'), pg_temp.u('403'), pg_temp.today())
            where closing <> (select trim_scale(b.on_hand)::text from erp.stock_balance b
                               where b.facility_id = pg_temp.u('403') and b.item_id = stock_day.item_id)),
  '0', 'today''s closing is every item''s balance');
select is(pg_temp.refusal($$select * from erp.stock_day(pg_temp.u('904'), pg_temp.u('403'), null)$$),
  '22023 stock_day_is_stated', 'a day is stated');
select is(pg_temp.refusal($$select * from erp.stock_day(pg_temp.u('908'), pg_temp.u('403'), pg_temp.today())$$),
  '23001 -', 'the factory manager reads the factory''s day alone');

-- ---------------------------------------------------------------------------
-- Guards: written once, by the owner too
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
                          $$update erp.cash_purchase set total_minor = 1 where decision_id = pg_temp.u('e3501')$$),
  '23001 cash_purchase_is_fixed', 'what was paid never changes');
select is(pg_temp.refusal($$select pg_temp.buy('e3501', jsonb_build_array(pg_temp.l('4225', '5', 2250)))$$,
                          $$delete from erp.cash_purchase_line where decision_id = pg_temp.u('e3501')$$),
  '23001 cash_purchase_is_fixed', 'nor is a line deleted');
select is(pg_temp.refusal($$truncate erp.cash_purchase cascade$$),
  '23001 -', 'nor is anything truncated');

select * from finish();
rollback;

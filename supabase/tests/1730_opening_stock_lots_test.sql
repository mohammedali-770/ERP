-- pgTAP · opening stock for items that expire: an expiry per lot, from the file
--
-- 0173 is the owner's answer C to ADR-0038: an item with a lot rule states the expiry on its
-- label on every line of an opening file, one line per lot, and each lot begins at its own
-- expiry, never of unknown expiry. Only where none of the item is held: elsewhere the stated
-- lots could not be told from the stock there. Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 250: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: the strips (SF-CHK-STRIPS, …4102: piece …4205, kg of 8 …4206, tray of 40 …4207)
-- have a lot rule (…6701) and are held at FA-001 (…0404), none at WH-001 (…0403); rice
-- (RM-RICE, …4111) has no rule. The warehouse manager (…0904) writes stock everywhere.
--
-- Fixture ids are …0ee3NN, in the first release's held range.

begin;
select plan(18);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A day so many days from today in Riyadh, as the file writes it.
create function pg_temp.day(p_days integer) returns text language sql stable as $f$
  select to_char((now() at time zone 'Asia/Riyadh')::date + p_days, 'YYYY-MM-DD')
$f$;

create function pg_temp.row(p_line integer, p_code text, p_unit text, p_qty text, p_expiry text default null) returns jsonb
language sql immutable as $f$
  select jsonb_build_object('line', p_line::text, 'item_code', p_code, 'unit_key', p_unit, 'quantity', p_qty)
         || case when p_expiry is null then '{}'::jsonb else jsonb_build_object('expiry_date', p_expiry) end
$f$;

create function pg_temp.import(p_id text, p_rows jsonb, p_facility text default '403')
returns jsonb language sql as $f$
  select erp.import_opening_stock(pg_temp.u(p_id), pg_temp.u(p_facility), null, 'opening.csv',
                                  repeat('1a', 32), p_rows, 'opening stock, day one', pg_temp.u('904'), now())
$f$;

create function pg_temp.detail(p_sql text) returns text language plpgsql as $f$
declare
  v_detail text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end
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

-- The strips' lots at WH-001, by expiry: days from today, what each holds.
create function pg_temp.strip_lots() returns text language sql stable as $f$
  select coalesce(string_agg(coalesce((l.expires_on - (now() at time zone 'Asia/Riyadh')::date)::text, 'unknown')
                             || ':' || trim_scale(l.on_hand), ' ' order by l.expires_on nulls last), 'none')
    from erp.stock_lot l
   where l.facility_id = pg_temp.u('403') and l.item_id = pg_temp.u('4102')
$f$;

-- ---------------------------------------------------------------------------
-- The shape
-- ---------------------------------------------------------------------------

select has_table('erp', 'opening_stock_lot_log', 'the lots an opening stated are kept');
select ok(not has_table_privilege('erp_app', 'erp.opening_stock_lot_log', 'SELECT')
          and not has_table_privilege('erp_app', 'erp.opening_stock_lot_log', 'INSERT'),
  'the runtime neither reads nor writes the lot log: it goes through the route');

-- ---------------------------------------------------------------------------
-- One line per lot
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.strip_lots() || ' / ' || trim_scale(b.on_hand)
                            from erp.stock_balance b where b.facility_id = pg_temp.u('403') and b.item_id = pg_temp.u('4102')$$,
                        format($$select pg_temp.import('ee3301', jsonb_build_array(
                                   pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '2', %L),
                                   pg_temp.row(3, 'SF-CHK-STRIPS', 'tray', '1', %L),
                                   pg_temp.row(4, 'SF-CHK-STRIPS', 'piece', '5', %L)))$$,
                               pg_temp.day(10), pg_temp.day(20), pg_temp.day(10))),
  '10:85 20:40 / 125', 'each expiry begins its own lot, a pack''s and a piece''s of one day together, and the balance is what was found');

select is(pg_temp.after($$select pg_temp.strip_lots()$$,
                        format($$select pg_temp.import('ee3302', jsonb_build_array(pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '1', %L)))$$,
                               pg_temp.day(3))),
  '3:40', 'CONTROL: no lot of unknown expiry is begun for an item that expires');

select is(pg_temp.after($$select (select count(*) from erp.stock_count_log where decision_id = pg_temp.u('ee3303'))
                                 || ' ' || (select count(*) from erp.opening_stock_lot_log where decision_id = pg_temp.u('ee3303'))
                                 || ' ' || (select row_count from erp.opening_stock_import_log where decision_id = pg_temp.u('ee3303'))$$,
                        format($$select pg_temp.import('ee3303', jsonb_build_array(
                                   pg_temp.row(2, 'RM-RICE', 'kg', '90'),
                                   pg_temp.row(3, 'SF-CHK-STRIPS', 'tray', '2', %L),
                                   pg_temp.row(4, 'SF-CHK-STRIPS', 'tray', '1', %L)))$$,
                               pg_temp.day(10), pg_temp.day(20))),
  '2 2 3', 'two lots in one pack share a count line, and the file''s three rows are all on record');

-- ---------------------------------------------------------------------------
-- What a line may say
-- ---------------------------------------------------------------------------

select is(pg_temp.detail(format($$select pg_temp.import('ee3305', jsonb_build_array(
            pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '1'),
            pg_temp.row(3, 'RM-RICE', 'kg', '4', %L),
            pg_temp.row(4, 'SF-CHK-STRIPS', 'tray', '1', '2027-02-30'),
            pg_temp.row(5, 'SF-CHK-STRIPS', 'tray', '1', %L),
            pg_temp.row(6, 'SF-CHK-STRIPS', 'tray', '2', %L),
            pg_temp.row(7, 'SF-CHK-STRIPS', 'piece', '0', %L),
            pg_temp.row(8, 'SF-CHK-STRIPS', 'piece', '3', %L)))$$,
            pg_temp.day(5), pg_temp.day(5), pg_temp.day(5), pg_temp.day(6), pg_temp.day(-1))),
  'line 2: SF-CHK-STRIPS expires: state the expiry on its label, as YYYY-MM-DD' || E'\n' ||
  'line 3: RM-RICE has no lot rule, and states no expiry' || E'\n' ||
  'line 4: an expiry is a calendar day written YYYY-MM-DD' || E'\n' ||
  'line 6: SF-CHK-STRIPS in tray expiring ' || pg_temp.day(5) || ' is already on line 5: add the quantities together' || E'\n' ||
  'line 7: SF-CHK-STRIPS expires, so each line is a lot found, more than nothing' || E'\n' ||
  'line 8: SF-CHK-STRIPS expired on ' || pg_temp.day(-1) || ': expired stock is thrown away, not loaded',
  'every failing line is named at once: no expiry, an expiry for an item with no rule, a day off the calendar, a lot twice, a lot of nothing and one already expired');

select is(pg_temp.detail(format($$select pg_temp.import('ee3306', jsonb_build_array(
            pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '1', %L)), '404')$$, pg_temp.day(5))),
  'line 2: SF-CHK-STRIPS is already held at FA-001: count it on the count form instead',
  'CONTROL: where the item is already held, its lots are refused by name, never mixed with the stock there');

select is(pg_temp.after($$select pg_temp.strip_lots()$$,
                        format($$select pg_temp.import('ee3307', jsonb_build_array(pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '1', %L)))$$,
                               pg_temp.day(0))),
  '0:40', 'stock that expires today is still in date (owner answer D), and is loaded');

-- ---------------------------------------------------------------------------
-- The seam asks again, under the stock lock
-- ---------------------------------------------------------------------------

-- CONTROL: the lots reach the seam only for the decision they name, and the seam itself refuses
-- them where the item is held, whatever a route read before the lock.
select is(pg_temp.refusal(
            format($$select set_config('erp.opening_lots', %L, true)$$,
                   jsonb_build_object('decision_id', pg_temp.u('ee3308'), 'items',
                     jsonb_build_object(pg_temp.u('4102')::text, jsonb_build_array(
                       jsonb_build_object('expires_on', pg_temp.day(5), 'base', 400))))::text),
            $$select erp.post_stock(pg_temp.u('ee3308'), 'count', pg_temp.u('404'), null,
                jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4207'), 'quantity', '10')), null,
                'testing', null, pg_temp.u('904'), now())$$),
  '23001 opening_lots_item_holds_stock', 'CONTROL: the seam refuses stated lots for an item already held');

select is(pg_temp.after($$select coalesce(string_agg(coalesce(l.expires_on::text, 'unknown'), ' '), 'none')
                            from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                           where e.decision_id = pg_temp.u('ee3309')$$,
                        format($$select set_config('erp.opening_lots', %L, true)$$,
                               jsonb_build_object('decision_id', pg_temp.u('ee3399'), 'items',
                                 jsonb_build_object(pg_temp.u('4102')::text, jsonb_build_array(
                                   jsonb_build_object('expires_on', pg_temp.day(5), 'base', 40))))::text),
                        $$select erp.post_stock(pg_temp.u('ee3309'), 'count', pg_temp.u('403'), null,
                            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4207'), 'quantity', '1')), null,
                            'testing', null, pg_temp.u('904'), now())$$),
  'unknown', 'CONTROL: lots stated for another decision are not this count''s: it begins its lot of unknown expiry, as any count');

select is(pg_temp.after($$select pg_temp.strip_lots()$$,
                        format($$select pg_temp.import('ee3310', jsonb_build_array(pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '1', %L)))$$,
                               pg_temp.day(4)),
                        $$select erp.post_stock(pg_temp.u('ee3311'), 'count', pg_temp.u('403'), null,
                            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4207'), 'quantity', '2')), null,
                            'testing', null, pg_temp.u('904'), now() + interval '1 minute')$$),
  '4:40 unknown:40', 'a later count on the count form keeps the opening''s lot and begins its own as before');

-- ---------------------------------------------------------------------------
-- Recorded, and kept
-- ---------------------------------------------------------------------------

select is(pg_temp.import('ee3304', jsonb_build_array(
            pg_temp.row(2, 'RM-RICE', 'kg', '90'),
            pg_temp.row(3, 'SF-CHK-STRIPS', 'tray', '2', pg_temp.day(10)),
            pg_temp.row(4, 'SF-CHK-STRIPS', 'tray', '1', pg_temp.day(20))))
          - 'decision_id',
  '{"items": 2, "lines": 2, "lots": 2}'::jsonb, 'the answer says the count''s lines, the items and the lots');

select is((select trim_scale(on_hand)::text from erp.stock_balance
            where facility_id = pg_temp.u('403') and item_id = pg_temp.u('4111')),
  '90', 'an item with no rule is counted as before, beside the lots');

select is((select string_agg(line || ':' || expires_on::text || ':' || trim_scale(quantity), ' ' order by row_no)
             from erp.opening_stock_lot_log where decision_id = pg_temp.u('ee3304')),
  '3:' || pg_temp.day(10) || ':2 4:' || pg_temp.day(20) || ':1', 'each lot is kept by its file line, expiry and quantity');

select is(pg_temp.refusal($$update erp.opening_stock_lot_log set quantity = 3$$),
  '23001 -', 'CONTROL: what a file stated is never changed');
select is(pg_temp.refusal($$delete from erp.opening_stock_lot_log$$),
  '23001 -', 'CONTROL: nor deleted');

select is(pg_temp.refusal($$select pg_temp.import('ee3304', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')))$$),
  '23505 stock_decision_pkey', 'a retry is answered on the count''s own key, before any line is read');

select is(coalesce(nullif(current_setting('erp.opening_lots', true), ''), 'none'), 'none', 'the route clears the lots it set once the seam has run');

select * from finish();
rollback;

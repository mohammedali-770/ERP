-- pgTAP · opening stock import: what a warehouse or factory holds on its first day, from a file
--
-- 0030 is module 17: a file of item codes, packs and quantities, posted as one count through
-- 0020's seam, every failing line named at once and nothing saved unless all pass, and the
-- file's name and SHA-256 kept with the count (ADR-0038, ADR-0011 §2, §4). An item that expires
-- states its expiry on every line since 0173 (answer C; suite 1730), and is refused by name where
-- it states none. Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 230: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: at WH-001 (…0403) 100 kg of rice (RM-RICE, …4111: kg …4225, bag of 5 kg …4226);
-- the strips (SF-CHK-STRIPS, …4102) have a lot rule (…6701); RM-FRYING-OIL-OLD (…4109) is
-- retired; the cola's carton of 12 (…4209) is retired, its carton of 24 in use. BR-001 (…0401)
-- is a branch; FA-001 (…0404) the factory.
--
-- Who: the warehouse manager (…0904, organisation-wide) writes stock; the factory manager
-- (…0908) only at FA-001; the accountant (…0907) holds no stock; a cashier (…0901) reads none.
--
-- Fixture ids are …0e32NN, a range no seed row and no other suite uses (0e30NN is 240's, 0e31NN 260's).

begin;
select plan(33);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A row of the file: its line, an item code, a pack and a quantity, as text.
create function pg_temp.row(p_line integer, p_code text, p_unit text, p_qty text) returns jsonb language sql immutable as $f$
  select jsonb_build_object('line', p_line::text, 'item_code', p_code, 'unit_key', p_unit, 'quantity', p_qty)
$f$;

create function pg_temp.import(p_id text, p_rows jsonb, p_actor text default '904', p_facility text default '403',
                               p_at timestamptz default null, p_sha text default null)
returns jsonb language sql as $f$
  select erp.import_opening_stock(pg_temp.u(p_id), pg_temp.u(p_facility), p_at, 'opening WH-001.csv',
                                  coalesce(p_sha, repeat('0f', 32)), p_rows, 'opening stock, day one',
                                  pg_temp.u(p_actor), now())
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

-- The refusal's detail: every failing line, one per row of text.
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
-- The shape
-- ---------------------------------------------------------------------------

select has_table('erp', 'opening_stock_import_log', 'the import log exists');
select ok(has_function_privilege('erp_app', 'erp.import_opening_stock(uuid, uuid, timestamptz, text, text, jsonb, text, uuid, timestamptz)', 'EXECUTE'),
  'the runtime may call the route');
select ok(has_function_privilege('erp_app', 'erp.opening_stock_imports(uuid, uuid)', 'EXECUTE'),
  'and the read');
select ok(not has_table_privilege('erp_app', 'erp.opening_stock_import_log', 'SELECT, INSERT, UPDATE, DELETE'),
  'and nothing on the log itself');
select ok(not has_function_privilege('anon', 'erp.import_opening_stock(uuid, uuid, timestamptz, text, text, jsonb, text, uuid, timestamptz)', 'EXECUTE'),
  'the anon key may not call it');

-- ---------------------------------------------------------------------------
-- An opening is a count
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.import('e3201', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4'),
                                                                     pg_temp.row(3, 'rm-rice', 'KG', '2.5')))::text$$,
                        $$select 1$$),
  jsonb_build_object('decision_id', pg_temp.u('e3201'), 'lines', 2, 'items', 1, 'lots', 0)::text,
  'a file of two lines of one item, its code and pack in any case, is one count of one item');

select is(pg_temp.after($$select trim_scale(on_hand)::text from erp.stock_balance
                           where facility_id = pg_temp.u('403') and item_id = pg_temp.u('4111')$$,
                        $$select pg_temp.import('e3202', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4'), pg_temp.row(3, 'RM-RICE', 'kg', '2.5')))$$),
  '22.5', 'the balance is what the file says was found, its packs added in the base unit');

select is(pg_temp.after($$select d.kind || ' ' || d.reason || ' ' || o.row_count || ' ' || o.file_name || ' ' || left(o.file_sha256, 4)
                           from erp.stock_decision d join erp.opening_stock_import_log o using (decision_id)
                          where d.decision_id = pg_temp.u('e3203')$$,
                        $$select pg_temp.import('e3203', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4')))$$),
  'count opening stock, day one 1 opening WH-001.csv 0f0f',
  'the count states its reason, and the log the file it came from');

select is(pg_temp.after($$select string_agg(c.line_no || ':' || c.unit_key || ':' || trim_scale(c.quantity), ',' order by c.line_no)
                           from erp.stock_count_log c where c.decision_id = pg_temp.u('e3204')$$,
                        $$select pg_temp.import('e3204', jsonb_build_array(pg_temp.row(7, 'RM-RICE', 'bag', '4'), pg_temp.row(9, 'RM-RICE', 'kg', '0')))$$),
  '1:bag:4,2:kg:0', 'what was found is kept in the packs it was counted in, a nothing found included');

select is(pg_temp.after($$select (select count(*) from erp.stock_balance b
                                   where b.facility_id = pg_temp.u('403') and b.item_id = pg_temp.u('4101')
                                     and b.on_hand = 121.5)::text$$,
                        $$select pg_temp.import('e3205', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4')))$$),
  '1', 'an item not in the file is left as it is');

select is(pg_temp.after($$select string_agg(file_name || ':' || row_count, ',' order by seq desc)
                           from erp.opening_stock_imports(pg_temp.u('904'), pg_temp.u('403'))$$,
                        $$select pg_temp.import('e3206', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4')))$$),
  'opening WH-001.csv:1', 'the imports made at a facility are read there');

-- ---------------------------------------------------------------------------
-- A retry
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3207', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '4')))$$,
                          $$select pg_temp.import('e3207', jsonb_build_array(pg_temp.row(2, 'NOT-AN-ITEM', 'bag', '4')))$$),
  '23505 stock_decision_pkey', 'the same file sent again is answered as a retry, before any line is read');

-- ---------------------------------------------------------------------------
-- Every failing line at once, and nothing saved
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3210', jsonb_build_array(
            pg_temp.row(2, 'RM-RICE', 'bag', '4'), pg_temp.row(3, 'NOT-AN-ITEM', 'kg', '1')))$$),
  '22023 opening_stock_import_refused', 'a file with one bad line is refused');
select is(pg_temp.after($$select (select count(*) from erp.stock_decision where decision_id = pg_temp.u('e3210'))
                                 + (select count(*) from erp.opening_stock_import_log where decision_id = pg_temp.u('e3210'))
                                 || ' ' || (select trim_scale(on_hand) from erp.stock_balance
                                             where facility_id = pg_temp.u('403') and item_id = pg_temp.u('4111'))$$,
                        $$select pg_temp.detail($q$select pg_temp.import('e3210', jsonb_build_array(
                            pg_temp.row(2, 'RM-RICE', 'bag', '4'), pg_temp.row(3, 'NOT-AN-ITEM', 'kg', '1')))$q$)$$),
  '0 100', 'CONTROL: and its good lines are not saved either');

select is(pg_temp.detail($$select pg_temp.import('e3211', jsonb_build_array(
            pg_temp.row(2, 'NOT-AN-ITEM', 'kg', '1'),
            pg_temp.row(3, 'RM-FRYING-OIL-OLD', 'l', '1'),
            pg_temp.row(4, 'SF-CHK-STRIPS', 'piece', '10'),
            pg_temp.row(5, 'RM-RICE', '', '1'),
            pg_temp.row(6, 'FP-COLA-330', 'crate', '1'),
            pg_temp.row(7, 'RM-RICE', 'bag', '4'),
            pg_temp.row(8, 'RM-RICE', 'bag', '1'),
            pg_temp.row(9, 'RM-RICE', 'kg', '1,5'),
            pg_temp.row(10, 'RM-CHK-BREAST', 'g', '0.0001'),
            jsonb_build_object('line', '11', 'item_code', 'RM-CHK-BREAST', 'unit_key', 'kg', 'quantity', 2),
            pg_temp.row(12, '', 'kg', '1')))$$),
  'line 2: no item NOT-AN-ITEM in WH-001''s brand' || E'\n' ||
  'line 3: item RM-FRYING-OIL-OLD is retired and admits no new work' || E'\n' ||
  'line 4: SF-CHK-STRIPS expires: state the expiry on its label, as YYYY-MM-DD' || E'\n' ||
  'line 5: the pack is missing: write kg for the base unit' || E'\n' ||
  'line 6: FP-COLA-330 has no pack crate in use. In use: can, carton (24 can)' || E'\n' ||
  'line 8: RM-RICE in bag is already on line 7: add the quantities together' || E'\n' ||
  'line 9: a quantity is a number with up to twelve digits and six decimal places, written with a point' || E'\n' ||
  'line 10: 0.0001 g is past six decimal places in kg: enter it in a larger pack, or in the base unit' || E'\n' ||
  'line 11: a quantity is a number with up to twelve digits and six decimal places, written with a point' || E'\n' ||
  'line 12: the item code is missing',
  'every failing line is named at once, by the file''s own line: an unknown code, a retired item, an item that expires with no expiry, a missing pack, a pack it has none of, a repeated pack, a decimal comma, an inexact quantity, a number sent as a number and an empty code');

select is(pg_temp.detail($$select pg_temp.import('e3212', jsonb_build_array(pg_temp.row(2, 'B2-PKG-MEAL-BOX-M', 'piece', '1')))$$),
  'line 2: no item B2-PKG-MEAL-BOX-M in WH-001''s brand', 'an item of another brand is no item here');

-- CONTROL: the strips refused only for their rule. Cleared, they are counted.
select is(pg_temp.after($$select trim_scale(on_hand)::text from erp.stock_balance
                           where facility_id = pg_temp.u('404') and item_id = pg_temp.u('4102')$$,
                        $$select erp.clear_lot_rule(pg_temp.u('e3213'), pg_temp.u('4102'), pg_temp.u('6701'), 'testing', pg_temp.u('900'), now())$$,
                        $$select pg_temp.import('e3214', jsonb_build_array(pg_temp.row(2, 'SF-CHK-STRIPS', 'tray', '2')), '908', '404')$$),
  '80', 'CONTROL: an item whose lot rule is cleared is counted');

-- ---------------------------------------------------------------------------
-- Where, and who
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3220', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '904', '401')$$),
  '23001 stock_branch_business_day_undecided', 'a branch holds no stock record, and is told so before any line is read');
select is(pg_temp.refusal($$select erp.import_opening_stock(pg_temp.u('e3221'), null, null, null, repeat('0f', 32),
                              jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), 'testing', pg_temp.u('904'), now())$$),
  '22023 stock_facility_required', 'an import names its facility');
select is(pg_temp.refusal($$select pg_temp.import('e3222', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '907')$$),
  '23001 -', 'the accountant holds no stock, and imports none');
select is(pg_temp.refusal($$select pg_temp.import('e3223', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '908', '403')$$),
  '23001 -', 'the factory manager imports nothing at the warehouse');
select is(pg_temp.refusal($$select pg_temp.import('e3224', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '901')$$),
  '23001 -', 'nor does a cashier');
select is(pg_temp.refusal($$select * from erp.opening_stock_imports(pg_temp.u('907'), pg_temp.u('403'))$$),
  '23001 -', 'and the accountant reads no imports');

-- ---------------------------------------------------------------------------
-- The file and its rows
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3230', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '904', '403', null, 'ABC')$$),
  '22023 opening_stock_import_file_sha256_is_valid', 'a file is named by its SHA-256');
select is(pg_temp.refusal($$select pg_temp.import('e3231', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '904', '403', null, repeat('0F', 32))$$),
  '22023 opening_stock_import_file_sha256_is_valid', 'written in lower case, as the console writes it');
select is(pg_temp.refusal($$select pg_temp.import('e3232', '[]'::jsonb)$$),
  '22023 opening_stock_import_shape', 'a file holds a row');
select is(pg_temp.refusal($$select pg_temp.import('e3233', (select jsonb_agg(pg_temp.row(g, 'RM-RICE', 'kg', '1')) from generate_series(1, 501) g))$$),
  '22023 opening_stock_import_shape', 'and at most 500, a count''s limit');

-- ---------------------------------------------------------------------------
-- 0020's count rules hold, in its words
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3240', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '904', '403', now() + interval '1 day')$$),
  '23514 stock_not_in_future', 'an opening is not dated ahead');
select is(pg_temp.refusal($$select pg_temp.import('e3241', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')), '904', '403', timestamptz '2020-01-01 00:00:00+00')$$),
  '23514 stock_moment_before_facility', 'nor before the facility''s record begins');
select is(pg_temp.after($$select string_agg(direction || ':' || trim_scale(base_quantity), ',') from erp.stock_ledger
                           where decision_id = pg_temp.u('e3242')$$,
                        $$select pg_temp.import('e3242', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'bag', '22')))$$),
  'in:10', 'the ledger posts the difference from the book, as any count does');

-- ---------------------------------------------------------------------------
-- The log is append-only
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.import('e3250', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')))$$,
                          $$update erp.opening_stock_import_log set file_name = 'other.csv'$$),
  '23001 -', 'the log is append-only: no update, for the owner too');
select is(pg_temp.refusal($$select pg_temp.import('e3251', jsonb_build_array(pg_temp.row(2, 'RM-RICE', 'kg', '1')))$$,
                          $$delete from erp.opening_stock_import_log$$),
  '23001 -', 'no delete');
select is(pg_temp.refusal($$truncate erp.opening_stock_import_log$$),
  '23001 -', 'no truncate');

select * from finish();
rollback;

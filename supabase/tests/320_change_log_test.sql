-- pgTAP · change log: one source's recorded decisions at a time, under that source's own gates
--
-- 0037 adds erp.change_log() (ADR-0045). By the owner's decision it has no right of its own:
-- each source asks exactly what its module's history read asks, at the same scope, with the same
-- brand and facility filters. Cases marked CONTROL are why the suite exists: a person is refused
-- a source whose page would refuse them, and another brand's record is not listed at a facility.
--
-- Who (0015, 0035): the administrator (…0900) reads everything everywhere; the accountant (…0907)
-- reads items, suppliers, prices, orders and limits but no stock and no facilities; the factory
-- manager (…0908) is scoped to FA-001 (…0404). WH-001 is …0403. Brand …0202 holds one item.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e38NN, a range no seed row and no other suite uses.

begin;
select plan(25);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- One source over a year that holds the whole seed and today.
create function pg_temp.log(p_actor text, p_facility text, p_source text, p_search text default null,
                            p_mine boolean default false, p_limit integer default 200)
returns table (source text, decision_id uuid, kind text, decided_at timestamptz, actor_id uuid, record_id uuid,
               record_code text, record_name_en text, record_name_ar text, facility_id uuid, reason text)
language sql stable as $f$
  select * from erp.change_log(pg_temp.u(p_actor), pg_temp.u(p_facility), p_source, date '2026-01-01', date '2027-01-01',
                               p_search, p_mine, null, null, p_limit)
$f$;

-- A new item, made by the administrator now with a reason to search for.
create function pg_temp.new_item() returns void language sql as $f$
  select erp.create_item(pg_temp.u('e3801'), pg_temp.u('e3802'), pg_temp.u('e3803'), pg_temp.u('e3804'), pg_temp.u('201'),
    'ZZ-CHANGELOG', 'raw_ingredient', 'kg', 'Change log probe (synthetic)', 'مسبار سجل التغييرات (تجريبي)', null, null, null,
    'Opened for the change log suite', pg_temp.u('900'), now())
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
-- Privileges and shape
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.change_log(uuid, uuid, text, date, date, text, boolean, timestamptz, uuid, integer)', 'execute')
          and not has_function_privilege('public', 'erp.change_log(uuid, uuid, text, date, date, text, boolean, timestamptz, uuid, integer)', 'execute'),
  'the runtime may read the change log; PUBLIC may not');
select is(pg_temp.refusal($$select * from pg_temp.log('900', null, 'par_level')$$), '22023 change_log_source',
  'a source not yet written here is refused by name, never read as every source');
select is(pg_temp.refusal($$select * from erp.change_log(pg_temp.u('900'), null, 'item', date '2026-01-01', date '2027-01-03', null, false, null, null, 10)$$),
  '22023 change_log_period', 'a period is at most 366 days');
select is(pg_temp.refusal($$select * from pg_temp.log('900', null, 'item', null, false, 201)$$), '22023 change_log_page_size',
  'a page is at most 200');
select is(pg_temp.refusal($$select * from erp.change_log(pg_temp.u('900'), null, 'item', date '2026-01-01', date '2027-01-01', null, false, now(), null, 10)$$),
  '22023 change_log_cursor', 'a page resumes after a moment and a decision together');

-- ---------------------------------------------------------------------------
-- Each source's own gates
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select * from pg_temp.log('907', '403', 'stock')$$), '23001 -',
  'CONTROL: the accountant, who reads no stock, is refused stock''s changes as stock''s page refuses them');
select is(pg_temp.refusal($$select * from pg_temp.log('907', null, 'facility')$$), '23001 -',
  'CONTROL: and facilities''');
select is(pg_temp.refusal($$select * from pg_temp.log('908', '403', 'item')$$), '23001 -',
  'CONTROL: a manager scoped to the factory reads nothing at the warehouse');
select ok((select count(*) from pg_temp.log('907', '403', 'purchase_order')) > 0,
  'the accountant reads purchase order changes at the warehouse, as the order list');
select is(pg_temp.refusal($$select * from pg_temp.log('900', null, 'stock')$$), '22023 stock_facility_required',
  'stock is read at a facility');
select is(pg_temp.refusal($$select * from pg_temp.log('900', '403', 'production')$$), '23001 production_at_a_factory',
  'batches at a factory');
select is(pg_temp.refusal($$select * from pg_temp.log('900', '403', 'recipe')$$), '22023 recipe_at_a_factory',
  'recipes at a factory or for the organisation');
select ok((select count(*) from pg_temp.log('900', null, 'recipe')) > 0, 'and for the organisation');
select is(pg_temp.refusal($$select * from pg_temp.log('900', null, 'order_cutoff')$$), '22023 ordering_facility_required',
  'a cut-off at its own facility');

-- ---------------------------------------------------------------------------
-- What is listed
-- ---------------------------------------------------------------------------

select is((select count(*) from pg_temp.log('900', '404', 'item') where record_code = 'B2-PKG-MEAL-BOX-M') = 0
          and (select count(*) from pg_temp.log('900', null, 'item') where record_code = 'B2-PKG-MEAL-BOX-M') > 0
          and (select count(*) from pg_temp.log('900', null, 'item')) > (select count(*) from pg_temp.log('900', '404', 'item')),
  true, 'CONTROL: at a facility, another brand''s items are left out, as the item list leaves them');

select is(pg_temp.after($$select string_agg(kind || ' ' || record_id::text || ' ' || record_code, ',' order by kind)
                           from pg_temp.log('908', '404', 'production') where record_id = pg_temp.u('e3811')$$,
  $$select erp.record_production_batch(pg_temp.u('e3810'), pg_temp.u('404'), pg_temp.u('e3811'), pg_temp.u('4207'), '2',
      jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4201'), 'quantity', '9'),
                        jsonb_build_object('item_unit_id', pg_temp.u('4223'), 'quantity', '1')),
      null, null, 'testing', pg_temp.u('908'), now())$$,
  $$select erp.reverse_production_batch(pg_temp.u('e3812'), pg_temp.u('404'), pg_temp.u('e3811'), 'Made by mistake', 'testing',
      pg_temp.u('908'), now())$$),
  'batch_recorded ' || pg_temp.u('e3811') || ' SF-CHK-STRIPS,batch_reversed ' || pg_temp.u('e3811') || ' SF-CHK-STRIPS',
  'CONTROL: a batch reversed is listed beside its recording, under its batch and item, though its own decision names no item');

select is((select count(*)::integer from pg_temp.log('900', '404', 'stock') s
            where s.facility_id is distinct from pg_temp.u('404')), 0,
  'CONTROL: stock''s changes are the facility worked at''s alone');

select is(pg_temp.after($$select string_agg(source || ' ' || record_code || ' ' || kind || ' ' || (actor_id = pg_temp.u('900'))::text
                                             || ' ' || reason, ',' order by kind)
                           from pg_temp.log('900', null, 'item', 'zz-changelog')$$,
  $$select pg_temp.new_item()$$),
  'item ZZ-CHANGELOG item_created true Opened for the change log suite,item ZZ-CHANGELOG unit_added true Opened for the change log suite',
  'an item made is two changes, each naming its record''s code, its kind, who made it and why; text finds the code whatever its case');
select is(pg_temp.after($$select string_agg(kind, ',' order by kind) from pg_temp.log('900', null, 'item', 'unit added')
                           where record_code = 'ZZ-CHANGELOG'$$, $$select pg_temp.new_item()$$),
  'unit_added', 'a kind is found as it reads, with a space for its underscore');

select is(pg_temp.after($$select count(*)::text from pg_temp.log('900', null, 'item', 'سجل التغييرات')$$, $$select pg_temp.new_item()$$),
  '2', 'the Arabic name is searched');
select is(pg_temp.after($$select count(*)::text from pg_temp.log('900', null, 'item', 'change log suite')$$, $$select pg_temp.new_item()$$),
  '2', 'and the reason');
select is(pg_temp.after($$select (select count(*) from pg_temp.log('900', null, 'item', 'zz-changelog', true))::text
                           || '/' || (select count(*) from pg_temp.log('908', '404', 'item', 'zz-changelog', true))::text$$,
  $$select pg_temp.new_item()$$),
  '2/0', 'only mine lists the reader''s own decisions');

select is(pg_temp.after($$select (select record_code from pg_temp.log('908', '404', 'item') limit 1)$$, $$select pg_temp.new_item()$$),
  'ZZ-CHANGELOG', 'newest first');

-- Paging: two pages of five, resumed after the last row of the first, meet without a gap or a repeat.
create temporary table page_one as select * from pg_temp.log('900', null, 'item', null, false, 5);
create temporary table page_two as
  select * from erp.change_log(pg_temp.u('900'), null, 'item', date '2026-01-01', date '2027-01-01', null, false,
    (select decided_at from page_one order by decided_at, decision_id limit 1),
    (select decision_id from page_one order by decided_at, decision_id limit 1), 5);
select is((select count(*)::integer from page_one join page_two using (decision_id)), 0, 'a second page repeats nothing');
select is((select array_agg(decision_id order by decided_at desc, decision_id desc) from (
             select decision_id, decided_at from page_one union all select decision_id, decided_at from page_two) x),
          (select array_agg(decision_id order by decided_at desc, decision_id desc) from (
             select decision_id, decided_at from pg_temp.log('900', null, 'item', null, false, 10)) y),
  'and the two pages are the first ten, in order');

select * from finish();
rollback;

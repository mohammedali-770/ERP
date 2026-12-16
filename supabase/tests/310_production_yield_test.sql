-- pgTAP · production yield check: each batch's use beside its recipe, flagged past 5%
--
-- 0036 adds one read over 0028's batch lines (ADR-0044). Cases marked CONTROL are why the suite
-- exists: a batch at exactly 5% is within tolerance, one past it either way is flagged, an item
-- the recipe does not name is flagged with no percentage, and a reversed batch never is.
--
-- The seed (0088): a tray of chicken strips (…4207, SF-CHK-STRIPS) expects 4.5 kg of chicken
-- breast (…4201) and 0.5 l of frying oil (…4223) by the version in force (…6602). FA-001 (…0404)
-- holds 90 kg and 20 l.
--
-- Who: the factory manager (…0908) records at FA-001; the warehouse manager (…0904) reads
-- production; the accountant (…0907) holds nothing.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e37NN, a range no seed row and no other suite uses.

begin;
select plan(17);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.lines(variadic p text[]) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('item_unit_id', pg_temp.u(p[i]), 'quantity', p[i + 1]) order by i), '[]')
    from generate_series(1, coalesce(array_length(p, 1), 0), 2) i
$f$;

-- A tray of strips made now at FA-001 by the factory manager, using what the lines say. The
-- override lets stock go below zero, which is not what this suite is about (0020, D1).
create function pg_temp.batch(p_id text, p_lines jsonb) returns void language sql as $f$
  select erp.record_production_batch(pg_temp.u(p_id), pg_temp.u('404'), pg_temp.u(p_id), pg_temp.u('4207'), '1',
                                     p_lines, null, null, 'testing', pg_temp.u('908'), now())
$f$;

-- FA-001's business day today, and the period of that day alone.
create function pg_temp.today() returns date language sql stable as $f$
  select (now() at time zone f.tz_name)::date from erp.facility f where f.facility_id = pg_temp.u('404')
$f$;

-- One batch's yield, as text: state, lines off, unplanned, worst code, worst percent, flagged.
create function pg_temp.yield_of(p_batch text, p_actor text default '908') returns text language sql stable as $f$
  select y.state || ' ' || y.lines_off || '/' || y.line_count || ' ' || y.unplanned_lines || ' '
         || coalesce(y.worst_item_code, '-') || ' ' || coalesce(y.worst_percent, '-') || ' ' || y.flagged
    from erp.production_yield(pg_temp.u(p_actor), pg_temp.u('404'), pg_temp.today(), pg_temp.today() + 1) y
   where y.batch_id = pg_temp.u(p_batch)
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
-- The tolerance and the privileges
-- ---------------------------------------------------------------------------

select is(erp.production_yield_tolerance_percent(), 5::numeric, 'the tolerance is 5%, the warehouse''s');
select ok(has_function_privilege('erp_app', 'erp.production_yield(uuid, uuid, date, date)', 'execute')
          and not has_function_privilege('public', 'erp.production_yield(uuid, uuid, date, date)', 'execute'),
  'the runtime may read the yield check; PUBLIC may not');

-- ---------------------------------------------------------------------------
-- What is flagged
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.yield_of('e3701')$$,
  $$select pg_temp.batch('e3701', pg_temp.lines('4201', '4.5', '4223', '0.5'))$$),
  'recorded 0/2 0 RM-CHK-BREAST 0.0 false', 'a batch that used what its recipe expected is not flagged');

select is(pg_temp.after($$select pg_temp.yield_of('e3702')$$,
  $$select pg_temp.batch('e3702', pg_temp.lines('4201', '4.725', '4223', '0.5'))$$),
  'recorded 0/2 0 RM-CHK-BREAST 5.0 false', 'CONTROL: exactly 5% over is within tolerance');

select is(pg_temp.after($$select pg_temp.yield_of('e3703')$$,
  $$select pg_temp.batch('e3703', pg_temp.lines('4201', '4.8', '4223', '0.5'))$$),
  'recorded 1/2 0 RM-CHK-BREAST 6.7 true', 'CONTROL: 6.7% over is flagged, and names the line');

select is(pg_temp.after($$select pg_temp.yield_of('e3704')$$,
  $$select pg_temp.batch('e3704', pg_temp.lines('4201', '4.5', '4223', '0.45'))$$),
  'recorded 1/2 0 RM-FRYING-OIL -10.0 true', 'CONTROL: under-use is flagged too, as a negative figure');

select is(pg_temp.after($$select pg_temp.yield_of('e3705')$$,
  $$select pg_temp.batch('e3705', pg_temp.lines('4201', '4.9', '4223', '0.47'))$$),
  'recorded 2/2 0 RM-CHK-BREAST 8.9 true', 'the worst line is the largest deviation either way: +8.9% beats -6%');

select is(pg_temp.after($$select pg_temp.yield_of('e3706')$$,
  $$select pg_temp.batch('e3706', pg_temp.lines('4201', '4.5', '4223', '0.5', '4211', '1'))$$),
  'recorded 1/3 1 PK-MEAL-BOX-M - true', 'CONTROL: an item the recipe does not name is flagged, and is the worst line, with no percentage');

select is(pg_temp.after($$select pg_temp.yield_of('e3707')$$,
  $$select pg_temp.batch('e3707', pg_temp.lines('4201', '4.8', '4223', '0.5'))$$,
  $$select erp.reverse_production_batch(pg_temp.u('e3708'), pg_temp.u('404'), pg_temp.u('e3707'), 'testing', 'testing',
                                        pg_temp.u('908'), now())$$),
  'reversed 1/2 0 RM-CHK-BREAST 6.7 false', 'CONTROL: a reversed batch is listed with its figures, and never flagged');

select is(pg_temp.after($$select count(*)::text || ' ' || count(*) filter (where flagged)::text
                           from erp.production_yield(pg_temp.u('908'), pg_temp.u('404'), pg_temp.today(), pg_temp.today() + 1)
                          where batch_id in (pg_temp.u('e3701'), pg_temp.u('e3703'))$$,
  $$select pg_temp.batch('e3701', pg_temp.lines('4201', '4.5', '4223', '0.5'))$$,
  $$select pg_temp.batch('e3703', pg_temp.lines('4201', '4.8', '4223', '0.5'))$$),
  '2 1', 'every batch of the period is listed, flagged or not');

select is(pg_temp.after($$select string_agg(distinct tolerance_percent, ',')
                           from erp.production_yield(pg_temp.u('908'), pg_temp.u('404'), pg_temp.today(), pg_temp.today() + 1)$$,
  $$select pg_temp.batch('e3701', pg_temp.lines('4201', '4.5', '4223', '0.5'))$$),
  '5', 'every row states the tolerance it was checked against');

-- ---------------------------------------------------------------------------
-- Who reads, and where
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.yield_of('e3703', '904')$$,
  $$select pg_temp.batch('e3703', pg_temp.lines('4201', '4.8', '4223', '0.5'))$$),
  'recorded 1/2 0 RM-CHK-BREAST 6.7 true', 'a reader of production reads it, as the batches list');
select is(pg_temp.refusal($$select * from erp.production_yield(pg_temp.u('907'), pg_temp.u('404'), date '2026-12-01', date '2027-01-01')$$),
  '23001 -', 'CONTROL: the accountant, who reads no production, reads no yield');
select is(pg_temp.refusal($$select * from erp.production_yield(pg_temp.u('900'), pg_temp.u('403'), date '2026-12-01', date '2027-01-01')$$),
  '23001 production_at_a_factory', 'production is read at a factory, not a warehouse');
select is(pg_temp.refusal($$select * from erp.production_yield(pg_temp.u('900'), null, date '2026-12-01', date '2027-01-01')$$),
  '22023 stock_facility_required', 'and names it');
select is(pg_temp.refusal($$select * from erp.production_yield(pg_temp.u('908'), pg_temp.u('404'), date '2026-01-01', date '2027-01-03')$$),
  '22023 production_period', 'a period is at most 366 days, as the batches list''s');
select is(pg_temp.refusal($$select * from erp.production_yield(pg_temp.u('908'), pg_temp.u('404'), date '2026-12-02', date '2026-12-01')$$),
  '22023 production_period', 'and runs forwards');

select * from finish();
rollback;

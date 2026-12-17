-- pgTAP · stock may go below zero, with a warning (0311, ADR-0311)
--
-- The Spicy Meal ERP lets a movement take stock below zero and warns. 0311 records such a
-- movement under one fixed override reason, asking no approval, and the bell tells its actor
-- too. A reason stated is still an override, asked of whoever approves stock there. The seed
-- (see pgTAP 150): WH-001 (…0403) holds 100 kg of RM-RICE in 5 kg bags (…4226); the warehouse
-- manager (…0904) writes stock everywhere and may not override; the factory manager (…0908)
-- overrides at FA-001 (…0404) alone. Every stateful case rolls back. Fixture ids are …0f311N.

begin;
select plan(6);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.waste(p_id text, p_qty text, p_override text default null, p_actor text default '904',
                              p_facility text default '403', p_unit text default '4226') returns text language sql as $f$
  select format('select erp.record_stock_adjustment(pg_temp.u(%L), pg_temp.u(%L), ''waste'', null,'
                ' jsonb_build_array(jsonb_build_object(''item_unit_id'', pg_temp.u(%L), ''quantity'', %L)), ''testing'', %L, pg_temp.u(%L), now())',
                p_id, p_facility, p_unit, p_qty, p_override, p_actor)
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

select is(erp.stock_below_zero_warning(), 'Below zero, recorded with a warning (ADR-0311)', 'one fixed reason');
select is(pg_temp.after($$select d.override_reason from erp.stock_decision d where d.decision_id = pg_temp.u('f3111')$$,
                        pg_temp.waste('f3111', '21')),
  'Below zero, recorded with a warning (ADR-0311)',
  'CONTROL: 105 kg wasted from 100 is recorded by someone who may not override, under the warning');
select is(pg_temp.after($$select (n.recipient_id = pg_temp.u('904'))::text from erp.notification n
                           where n.stock_decision_id = pg_temp.u('f3111') and n.kind = 'stock_below_zero'
                             and n.recipient_id = pg_temp.u('904')$$,
                        pg_temp.waste('f3111', '21')),
  'true', 'CONTROL: the bell tells whoever did it too: that is the warning');
select is(pg_temp.after($$select coalesce(d.override_reason, 'none') from erp.stock_decision d where d.decision_id = pg_temp.u('f3112')$$,
                        pg_temp.waste('f3112', '1', 'Spilt at the dock')),
  'none', 'within stock, a reason stated is no override');
select is(pg_temp.refusal(pg_temp.waste('f3113', '21', 'Spilt at the dock')),
  '23001 -', 'a reason stated below zero is still an override, asked of whoever approves stock there');
select is(pg_temp.after($$select count(*)::text from erp.notification n
                           where n.stock_decision_id = pg_temp.u('f3114') and n.recipient_id = pg_temp.u('908')$$,
                        $$select erp.record_stock_adjustment(pg_temp.u('f3114'), pg_temp.u('404'), 'waste', null,
                            jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4205'), 'quantity', '1000')),
                            'testing', 'Counted wrong', pg_temp.u('908'), now())$$),
  '0', 'an override with its own reason still tells everyone but its actor (N2)');

select * from finish();
rollback;

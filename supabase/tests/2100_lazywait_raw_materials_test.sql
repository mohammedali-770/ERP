-- pgTAP · Lazywait raw materials: a review list read each night, confirmed by the item keeper
--
-- 0210 puts each raw material Lazywait lists on a review list, marks those it stops listing, and
-- lets whoever may change items add each as a new item, link it to one, skip it, or reopen it
-- (ADR-0141 R1). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1200: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- Who: the administrator (…0900), who connects and may change items; the accountant (…0907),
-- who reads items and changes none; the cashier …0901, who reads none.
-- What: the seed's RM-RICE (…4111, brand …0201, base kg), the retired RM-FRYING-OIL-OLD (…4109),
-- and B2-PKG-MEAL-BOX-M (…4112) of brand …0202.
--
-- Fixture ids are …0f10NN, held for 0210, used by no seed row and no other suite.

begin;
select plan(21);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.connect(p_id text, p_brand text default '201') returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u(p_brand), 'lwmcpc_test', repeat('A', 64),
                              now() + interval '1 hour', pg_temp.u('900'), now())
$f$;

create function pg_temp.sync(p_id text, p_materials jsonb, p_conn text default 'f1001') returns jsonb language sql as $f$
  select erp.sync_lazywait_raw_materials(pg_temp.u(p_id), pg_temp.u('201'), pg_temp.u(p_conn), p_materials, now())
$f$;

-- One Lazywait raw material: id, names and its unit's name.
create function pg_temp.m(p_id text, p_en text default null, p_unit text default 'kg') returns jsonb
language sql immutable as $f$
  select jsonb_build_object('lazywait_raw_material_id', p_id, 'name_en', coalesce(p_en, 'Material ' || p_id),
                            'name_ar', 'مادة ' || p_id, 'unit_name', p_unit)
$f$;

-- The usual first night: three raw materials.
create function pg_temp.first() returns jsonb language sql as $f$
  select pg_temp.sync('f1011', jsonb_build_array(pg_temp.m('r-1', 'Chickpeas'), pg_temp.m('r-2'), pg_temp.m('r-3')))
$f$;

-- A review, as the administrator unless told otherwise.
create function pg_temp.review(p_id text, p_lw text, p_expected text, p_outcome text, p_item text default null,
                               p_code text default null, p_kind text default null, p_unit text default null,
                               p_en text default null, p_ar text default null, p_pack text default null,
                               p_factor numeric default null, p_actor text default '900') returns void
language sql as $f$
  select erp.review_lazywait_raw_material(pg_temp.u(p_id), pg_temp.u('201'), p_lw, pg_temp.u(p_expected), p_outcome,
                                          pg_temp.u(p_item), p_code, p_kind, p_unit, p_en, p_ar, p_pack, p_factor,
                                          null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.add_r1(p_id text default 'f1021') returns void language sql as $f$
  select pg_temp.review(p_id, 'r-1', null, 'added', 'f1031', 'LW-CHICKPEAS', 'raw_ingredient', 'kg',
                        'Chickpeas', 'حمص', 'sack', 25)
$f$;

create function pg_temp.state(p_lw text) returns text language sql as $f$
  select state from erp.lazywait_raw_materials(pg_temp.u('900'), pg_temp.u('201')) where lazywait_raw_material_id = p_lw
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text; v_out text; v_state text; v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text; v_state text; v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;


-- ---------------------------------------------------------------------------
-- The night's list
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(lazywait_raw_material_id || '=' || state || '/' || unit_name, ' '
                                            order by lazywait_raw_material_id)
                            from erp.lazywait_raw_materials(pg_temp.u('900'), pg_temp.u('201'))$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$),
  'r-1=pending/kg r-2=pending/kg r-3=pending/kg', 'a first night puts every raw material on the list, waiting');
select is(pg_temp.after($$select count(*)::text from erp.item where brand_id = pg_temp.u('201')$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$),
  (select count(*)::text from erp.item where brand_id = pg_temp.u('201')),
  'CONTROL: a night adds nothing to the item master');
select is(pg_temp.after($$select pg_temp.sync('f1012', jsonb_build_array(pg_temp.m('r-1', 'Chickpeas', 'g'),
                                                                         pg_temp.m('r-2'), pg_temp.m('r-4')))::text$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$),
  '{"new": 1, "back": 0, "gone": 1, "changed": 1, "outcome": "synced"}', 'the next night counts new, changed and gone');
select is(pg_temp.after($$select listed || ' ' || name_en || ' ' || unit_name from erp.lazywait_raw_material
                           where lazywait_raw_material_id = 'r-3'$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f1012', jsonb_build_array(pg_temp.m('r-1', 'Chickpeas'), pg_temp.m('r-2')))$$),
  'false Material r-3 kg', 'one Lazywait no longer lists is kept, marked gone');
select is(pg_temp.after($$select (pg_temp.sync('f1013', jsonb_build_array(pg_temp.m('r-3'))) ->> 'back')
                                 || ' ' || listed from erp.lazywait_raw_material where lazywait_raw_material_id = 'r-3'$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f1012', jsonb_build_array(pg_temp.m('r-1', 'Chickpeas'), pg_temp.m('r-2')))$$),
  '1 false', 'listed again, it is back');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.sync('f1011', '[]'::jsonb)$$),
  '23505 lazywait_raw_material_sync_log_pkey', 'a night retried is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$,
                          $$select pg_temp.sync('f1011', jsonb_build_array(pg_temp.m('r-1'), pg_temp.m('r-1')))$$),
  '23514 lazywait_raw_materials_are_a_list', 'a list naming one raw material twice is refused whole');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.connect('f1002')$$,
                          $$select pg_temp.first()$$),
  '23001 lazywait_connection_stale', 'a night under a connection since replaced is refused');

-- ---------------------------------------------------------------------------
-- Reviewing
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select i.code || ' ' || i.item_kind || ' ' || i.base_unit_key || ' ' || i.name_ar || ' '
                                 || u.unit_key || '=' || u.factor || ' ' || d.actor_id || ' ' || pg_temp.state('r-1')
                            from erp.item i join erp.item_unit u on u.item_id = i.item_id and u.unit_key <> i.base_unit_key
                            join erp.item_decision d on d.item_id = i.item_id and d.kind = 'item_created'
                           where i.item_id = pg_temp.u('f1031')$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$, $$select pg_temp.add_r1()$$),
  'LW-CHICKPEAS raw_ingredient kg حمص sack=25 ' || pg_temp.u('900') || ' added',
  'added: a new item through 0012, with its pack, as by the reviewer');
select is(pg_temp.after($$select pg_temp.state('r-2') || ' ' || item_code from erp.lazywait_raw_materials(pg_temp.u('907'), pg_temp.u('201'))
                           where lazywait_raw_material_id = 'r-2'$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.review('f1022', 'r-2', null, 'linked', '4111')$$),
  'linked RM-RICE', 'linked to an item the brand has; whoever reads items reads it');
select is(pg_temp.after($$select pg_temp.state('r-3')$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$),
  'skipped', 'skipped');
select is(pg_temp.after($$select pg_temp.state('r-3') || ' ' || pg_temp.state('r-1') || ' '
                                 || (select status from erp.item where item_id = pg_temp.u('f1031'))$$,
  $$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$, $$select pg_temp.add_r1()$$,
  $$select pg_temp.review('f1024', 'r-3', 'f1023', 'reopened')$$,
  $$select pg_temp.review('f1025', 'r-1', 'f1021', 'reopened')$$),
  'pending pending active', 'reopened, it waits again, and an item it added stays');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$,
                          $$select pg_temp.review('f1024', 'r-3', null, 'reopened')$$),
  '23001 lazywait_raw_material_review_stale', 'CONTROL: a review against a decision no longer the latest is refused');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$,
                          $$select pg_temp.review('f1024', 'r-3', 'f1023', 'linked', '4111')$$),
  '23001 lazywait_raw_material_review_order', 'a reviewed raw material is reopened before it is reviewed again');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$,
                          $$select pg_temp.review('f1023', 'r-3', null, 'skipped')$$),
  '23505 lazywait_raw_material_decision_pkey', 'a review retried is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1022', 'r-2', null, 'linked', '4112')$$),
  '23001 lazywait_raw_material_item_is_the_brands', 'CONTROL: never linked to another brand''s item');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1022', 'r-2', null, 'linked', '4109')$$),
  '23001 lazywait_raw_material_item_is_the_brands', 'nor to a retired item');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1022', 'r-2', null, 'added', 'f1032', 'LW-X', 'finished_product',
                                                  'kg', 'X', 'س')$$),
  '23514 lazywait_raw_material_kind_is_a_material', 'added only as a raw ingredient or a supply');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1022', 'r-2', null, 'added', 'f1032', 'LW-X', 'raw_ingredient',
                                                  'kg', 'X', 'س', 'sack', null)$$),
  '23514 lazywait_raw_material_decision_shape', 'a pack is stated with its size, or not at all');
select is(pg_temp.refusal($$select pg_temp.connect('f1001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.review('f1022', 'r-2', null, 'skipped', null, null, null, null, null, null,
                                                  null, null, '907')$$),
  '23001 -', 'CONTROL: who may only read items reviews nothing');
select is(pg_temp.refusal($$select erp.lazywait_raw_materials(pg_temp.u('901'), pg_temp.u('201'))$$),
  '23001 -', 'and who reads no items reads no list');

select * from finish();
rollback;

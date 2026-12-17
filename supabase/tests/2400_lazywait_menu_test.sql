-- pgTAP · Lazywait menu: menu items ready for mapping before they first sell
--
-- 0240 reads Lazywait's menu each night and makes each new menu item a till product under its
-- menu item id, unless the tills already named it, with its menu price beside it (ADR-0146 M1).
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1200: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- Who: the administrator (…0900), who connects; the accountant (…0907), who reads and maps till
-- sales; the BR-001 cashier (…0901), who reads none.
-- What: the seed's till products SW-01, COLA and FRIES of brand …0201; BR-001 (…0401).
--
-- Fixture ids are …0f30NN, held for 0240, used by no seed row and no other suite.

begin;
select plan(20);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.connect(p_id text) returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u('201'), 'lwmcpc_test', repeat('A', 64),
                              now() + interval '1 hour', pg_temp.u('900'), now())
$f$;

create function pg_temp.sync(p_id text, p_items jsonb, p_capped boolean default false, p_conn text default 'f3001')
returns jsonb language sql as $f$
  select erp.sync_lazywait_menu(pg_temp.u(p_id), pg_temp.u('201'), pg_temp.u(p_conn), p_items, p_capped, now())
$f$;

-- One menu item: id, names, category and price in halalas.
create function pg_temp.m(p_id text, p_en text default null, p_price bigint default 2300, p_ar text default 'طبق')
returns jsonb language sql immutable as $f$
  select jsonb_build_object('menu_item_id', p_id, 'name_en', p_en, 'name_ar', p_ar,
                            'category_name', 'Burgers', 'price_minor', p_price)
$f$;

-- The usual first night: a new burger, an Arabic-only dish, and the tills' own FRIES, lower case.
create function pg_temp.first() returns jsonb language sql as $f$
  select pg_temp.sync('f3011', jsonb_build_array(pg_temp.m('BURGER-9', ' Double  burger '),
                                                 pg_temp.m('KABSA-1', null, 3500, 'كبسة'),
                                                 pg_temp.m('fries', 'Fries', 900)))
$f$;

create function pg_temp.product(p_code text) returns text language sql as $f$
  select name || ' ' || coalesce(menu_price_minor::text, '-') || ' ' || coalesce(menu_category_name, '-') || ' '
         || (first_menu_sync_id is not null)
    from erp.till_products(pg_temp.u('907'), null, false, null, null, 500) where code = p_code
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
-- The night
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.first()::text$$, $$select pg_temp.connect('f3001')$$),
  '{"new": 3, "changed": 0, "outcome": "synced", "products_added": 2}',
  'a first night lists every menu item, and makes a till product of each the tills have not named');
select is(pg_temp.after($$select pg_temp.product('BURGER-9') || ' / ' || pg_temp.product('KABSA-1')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  'Double burger 2300 Burgers true / كبسة 3500 Burgers true',
  'a new product is named as the menu names it, in English or else Arabic, with its menu price');
select is(pg_temp.after($$select (select count(*) from erp.till_product where lower(code) = 'fries')::text || ' '
                                 || pg_temp.product('FRIES')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  '1 Fries (synthetic) 900 Burgers false',
  'CONTROL: a code the tills already named, in any case, is that product, never a second, and keeps its name');
select is(pg_temp.after($$select string_agg(code, ' ' order by code) from erp.till_products(pg_temp.u('907'), null, true,
                                                                                          null, null, 500)
                           where first_menu_sync_id is not null$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  'BURGER-9 KABSA-1', 'a menu product waits among the unmapped, ready to map');
select is(pg_temp.after($$select pg_temp.sync('f3012', jsonb_build_array(pg_temp.m('BURGER-9', 'Double burger', 2500),
                                                                         pg_temp.m('KABSA-1', null, 3500, 'كبسة')))::text
                                 || ' ' || pg_temp.product('BURGER-9')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  '{"new": 0, "changed": 1, "outcome": "synced", "products_added": 0} Double burger 2500 Burgers true',
  'the next night counts a price changed, and nothing for an item as it was');
select is(pg_temp.after($$select pg_temp.sync('f3012', jsonb_build_array(pg_temp.m('BURGER-9', 'Smash burger')))::text
                                 || ' ' || pg_temp.product('BURGER-9')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  '{"new": 0, "changed": 1, "outcome": "synced", "products_added": 0} Double burger 2300 Burgers true',
  'CONTROL: a menu item renamed keeps its till product''s first name, as an import''s does');
select is(pg_temp.after($$select pg_temp.sync('f3012', jsonb_build_array(pg_temp.m('burger-9', 'Double burger', 2600)))::text
                                 || ' ' || (select string_agg(menu_item_id, ' ') from erp.lazywait_menu_item
                                             where brand_id = pg_temp.u('201') and lower(menu_item_id) = 'burger-9')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$),
  '{"new": 0, "changed": 1, "outcome": "synced", "products_added": 0} BURGER-9',
  'CONTROL: a menu id whose case changed is the item already kept, under its first key, never a second');
select is(pg_temp.after($$select count(*)::text from erp.lazywait_menu_item where brand_id = pg_temp.u('201')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f3012', jsonb_build_array(pg_temp.m('BURGER-9')), true)$$),
  '3', 'CONTROL: a night that lists fewer marks nothing gone: a read cut at 100 cannot say so');
select is(pg_temp.after($$select (select count(*) from erp.till_product where lower(code) = 'burger-9')::text || ' '
                                 || (select first_menu_sync_id is not null from erp.till_product where code = 'BURGER-9')$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
  $$select erp.set_lazywait_branch(pg_temp.u('f3021'), pg_temp.u('201'), 'lw-1', 'Nasserah', 'فرع', pg_temp.u('401'),
                                   null, pg_temp.u('907'), now())$$,
  $$select erp.pull_lazywait_day(pg_temp.u('f3022'), pg_temp.u('f3023'), pg_temp.u('201'), pg_temp.u('f3001'),
           ((now() at time zone 'Asia/Riyadh')::date - 1),
           '[{"lazywait_branch_id": "lw-1", "name_en": "Nasserah"}]'::jsonb,
           '[{"lazywait_branch_id": "lw-1", "code": "burger-9", "name": "Burger", "quantity": "2", "amount_minor": 4000}]'::jsonb,
           now())$$),
  '1 true', 'CONTROL: the first sale of a menu product counts against it, never a second product');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
                          $$select pg_temp.sync('f3011', '[]'::jsonb)$$),
  '23505 lazywait_menu_sync_log_pkey', 'a night retried is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$,
                          $$select pg_temp.sync('f3011', jsonb_build_array(pg_temp.m('A-1'), pg_temp.m('a-1')))$$),
  '23514 lazywait_menu_is_a_list', 'a list naming one menu item twice, in any case, is refused whole');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$,
                          $$select pg_temp.sync('f3011', '[{"menu_item_id": "A-1", "price_minor": "23.00"}]'::jsonb)$$),
  '23514 lazywait_menu_is_a_list', 'a price is whole halalas in a number, never text');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$,
                          $$select pg_temp.sync('f3011', '[{"menu_item_id": "A-1", "price_minor": 23.5}]'::jsonb)$$),
  '23514 lazywait_menu_is_a_list', 'nor a fraction of one');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$,
                          $$select pg_temp.sync('f3011', '[]'::jsonb, null)$$),
  '23514 lazywait_menu_is_a_list', 'a night says whether a search was cut at 100');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$, $$select pg_temp.connect('f3002')$$,
                          $$select pg_temp.first()$$),
  '23001 lazywait_connection_stale', 'a night under a connection since replaced is refused');

-- ---------------------------------------------------------------------------
-- Failures and the history
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(outcome || '/' || coalesce(reason, '-') || '/' || item_count || '/' || capped
                                            || '/' || new_count || '/' || products_added, ' ' order by seq)
                            from erp.lazywait_menu_syncs(pg_temp.u('907'), pg_temp.u('201'), null, 10)$$,
  $$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
  $$select erp.record_lazywait_menu_failure(pg_temp.u('f3013'), pg_temp.u('201'), pg_temp.u('f3001'),
                                            'lazywait_unreachable', now())$$),
  'synced/-/3/false/3/2 failed/lazywait_unreachable/0/false/0/0',
  'the history says what each night did, a failure in our words');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$,
                          $$select erp.record_lazywait_menu_failure(pg_temp.u('f3013'), pg_temp.u('201'),
                                                                    pg_temp.u('f3001'), 'it broke', now())$$),
  '23514 lazywait_menu_sync_reason_is_known', 'a failure says why only in the edge''s words');
select is(pg_temp.refusal($$select erp.lazywait_menu_syncs(pg_temp.u('901'), pg_temp.u('201'), null, 10)$$),
  '23001 -', 'who reads no till sales reads no menu history');

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
                          $$delete from erp.lazywait_menu_item where menu_item_id = 'BURGER-9'$$),
  '23001 -', 'CONTROL: a menu item is never deleted, the owner included');
select is(pg_temp.refusal($$select pg_temp.connect('f3001')$$, $$select pg_temp.first()$$,
                          $$update erp.till_product set first_menu_sync_id = null, first_decision_id = pg_temp.u('7101')
                             where code = 'BURGER-9'$$),
  '23001 till_product_fixed', 'and a till product the menu made is as fixed as one an import made');

select * from finish();
rollback;

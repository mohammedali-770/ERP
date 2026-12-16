-- pgTAP · person preferences: a person's own language and favourite screens
--
-- 0035 (ADR-0043). Anyone signed in saves their own preferences, and nobody else's: the route
-- asks no permission, and acts only for the person the edge resolved from the token. Each
-- decision holds the preferences as they stand after it; the projection is the latest.
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 240: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- Who: the administrator (…0900), a cashier (…0901), the suspended cashier (…0905).
--
-- Fixture ids are …0e36NN, a range no seed row and no other suite uses.

begin;
select plan(24);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.lang(p_id text, p_person text, p_lang text) returns void language sql as $f$
  select erp.save_my_preference(pg_temp.u(p_id), pg_temp.u(p_person), 'language_set', p_lang, null, now())
$f$;

create function pg_temp.star(p_id text, p_person text, p_screen text, p_on boolean default true) returns void language sql as $f$
  select erp.save_my_preference(pg_temp.u(p_id), pg_temp.u(p_person),
           case when p_on then 'favourite_added' else 'favourite_removed' end, null, p_screen, now())
$f$;

-- A person's preferences as text: language|favourites.
create function pg_temp.prefs(p_person text) returns text language sql stable as $f$
  select coalesce(p->>'language', '-') || '|' || coalesce((select string_agg(f, ',') from jsonb_array_elements_text(p->'favourites') f), '')
    from erp.my_preferences(pg_temp.u(p_person)) p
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

select has_table('erp', 'person_preference_decision', 'the log exists');
select has_table('erp', 'person_preference', 'the projection exists');
select ok(has_function_privilege('erp_app', 'erp.save_my_preference(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE'),
  'the runtime may save a preference, through the route');
select ok(not has_table_privilege('erp_app', 'erp.person_preference', 'INSERT, UPDATE, DELETE')
          and not has_table_privilege('erp_app', 'erp.person_preference_decision', 'SELECT, INSERT, UPDATE, DELETE'),
  'the runtime writes neither table directly, and does not read the log');
select ok(not has_function_privilege('public', 'erp.save_my_preference(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE'),
  'PUBLIC may not call the route');

-- ---------------------------------------------------------------------------
-- Nothing saved, then a language and favourites
-- ---------------------------------------------------------------------------

select is(pg_temp.prefs('901'), '-|', 'a person who never saved anything has no language and no favourites');

select is(pg_temp.after($$ select pg_temp.prefs('901') $$, $$ select pg_temp.lang('e3601', '901', 'en') $$),
  'en|', 'a language is saved on the person');

select is(pg_temp.after($$ select pg_temp.prefs('901') $$,
    $$ select pg_temp.star('e3601', '901', 'items') $$,
    $$ select pg_temp.star('e3602', '901', 'current_stock') $$,
    $$ select pg_temp.lang('e3603', '901', 'ar') $$),
  'ar|items,current_stock', 'favourites keep the order they were starred in, and a language leaves them be');

select is(pg_temp.after($$ select pg_temp.prefs('901') $$,
    $$ select pg_temp.star('e3601', '901', 'items') $$,
    $$ select pg_temp.star('e3602', '901', 'current_stock') $$,
    $$ select pg_temp.star('e3603', '901', 'items', false) $$),
  '-|current_stock', 'a favourite unstarred is taken out, and the rest stay');

select is(pg_temp.after($$ select pg_temp.prefs('900') || ' / ' || pg_temp.prefs('901') $$,
    $$ select pg_temp.lang('e3601', '901', 'en') $$),
  '-| / en|', 'CONTROL: one person''s preference is nobody else''s');

select is(pg_temp.after(
    $$ select string_agg(kind || ':' || coalesce(screen_id, language) || ':' || array_to_string(favourites, ','), ' ' order by seq)
         from erp.person_preference_decision where person_id = pg_temp.u('901') $$,
    $$ select pg_temp.lang('e3601', '901', 'en') $$,
    $$ select pg_temp.star('e3602', '901', 'items') $$),
  'language_set:en: favourite_added:items:items', 'each decision holds the preferences as they stand after it');

select is(pg_temp.after(
    $$ select (p.as_of_decision_id = pg_temp.u('e3602'))::text from erp.person_preference p where p.person_id = pg_temp.u('901') $$,
    $$ select pg_temp.lang('e3601', '901', 'en') $$,
    $$ select pg_temp.star('e3602', '901', 'items') $$),
  'true', 'the projection is stamped with the latest decision (I-8)');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '901', 'en') $$, $$ select pg_temp.lang('e3601', '901', 'ar') $$),
  '23505 person_preference_decision_pkey', 'a retry is answered as a retry, whatever it now says');
select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '901', 'en') $$, $$ select pg_temp.lang('e3602', '901', 'en') $$),
  '23001 person_preference_unchanged', 'the language already set is refused by name');
select is(pg_temp.refusal($$ select pg_temp.star('e3601', '901', 'items') $$, $$ select pg_temp.star('e3602', '901', 'items') $$),
  '23001 person_preference_unchanged', 'a screen already starred is refused by name');
select is(pg_temp.refusal($$ select pg_temp.star('e3601', '901', 'items', false) $$),
  '23001 person_preference_unchanged', 'a screen not starred cannot be unstarred');
select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '901', 'fr') $$),
  '23514 person_preference_language_is_known', 'only Arabic and English');
select is(pg_temp.refusal($$ select pg_temp.star('e3601', '901', 'Items; drop') $$),
  '23514 person_preference_screen_is_a_menu_id', 'a favourite is a menu id, never free text');
select is(pg_temp.refusal($$ select erp.save_my_preference(pg_temp.u('e3601'), pg_temp.u('901'), 'language_set', 'en', 'items', now()) $$),
  '23514 person_preference_decision_names_its_screen', 'a language names no screen');
select is(pg_temp.refusal($$ select erp.save_my_preference(pg_temp.u('e3601'), pg_temp.u('901'), 'reset', null, null, now()) $$),
  '23514 person_preference_decision_kind_is_known', 'no other kind');
select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '905', 'en') $$),
  '23001 person_preference_person_is_active', 'a suspended person saves nothing');
select is(pg_temp.refusal($$
    select pg_temp.star('e36' || (10 + n)::text, '901', 'screen_' || n) from generate_series(1, 25) n $$),
  '23514 person_preference_favourites_are_few', 'at most 24 favourite screens');

-- ---------------------------------------------------------------------------
-- The record holds
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '901', 'en') $$, $$ delete from erp.person_preference $$),
  '23001 person_preference_never_deleted', 'CONTROL: preferences are changed by a decision, never deleted, by the owner either');
select is(pg_temp.refusal($$ select pg_temp.lang('e3601', '901', 'en') $$,
    $$ update erp.person_preference set person_id = pg_temp.u('900') $$),
  '23001 person_preference_fixed', 'preferences stay their person''s');

select * from finish();
rollback;

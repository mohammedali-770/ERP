-- pgTAP · scheduling facts, workplaces, rules and the facts check (0322, ADR-0323)
--
-- The Spicy Meal ERP's scheduling facts, stated whole and kept. Cases marked CONTROL are why the
-- suite exists. Every stateful case runs inside pg_temp.after(), which rolls back. Fixture ids are …0f322N.

begin;
select plan(19);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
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

create function pg_temp.branch() returns text language sql stable as $f$
  select 'f:' || facility_id::text from erp.facility where facility_type = 'branch' and status = 'open' order by code limit 1
$f$;

create function pg_temp.facts(p_over jsonb default '{}') returns jsonb language sql stable as $f$
  select jsonb_build_object('scheduling', 'scheduled', 'status_note', null, 'roles', jsonb_build_array('cashier'),
           'shifts', jsonb_build_array('evening', 'day'), 'daily_hours', 9, 'day_off', 'fri', 'cannot_days', null,
           'relief', 'no', 'preferred', jsonb_build_array(pg_temp.branch(), 'w:Call centre', 'w:call centre'),
           'covers', '[]'::jsonb, 'note', '  ', 'checked', true) || p_over
$f$;

-- Cashier One's facts, set by the administrator (or another actor).
create function pg_temp.set1(p_over jsonb default '{}', p_id text default 'f3221', p_expected text default null,
                             p_actor text default '900') returns text language sql stable as $f$
  select format($s$select erp.set_staff_facts(pg_temp.u(%L), pg_temp.u('901'), %L::jsonb, %s, pg_temp.u(%L), now())$s$,
                p_id, pg_temp.facts(p_over), coalesce(format('pg_temp.u(%L)', p_expected), 'null'), p_actor)
$f$;

create function pg_temp.place(p_ref text, p_over jsonb default '{}', p_id text default 'f3225') returns text language sql stable as $f$
  select format($s$select erp.set_workplace_facts(pg_temp.u(%L), %L, %L::jsonb, null, pg_temp.u('900'), now())$s$, p_id, p_ref,
    jsonb_build_object('shift_pattern', 'evening', 'day_start', null, 'day_end', null, 'eve_start', '16:00', 'eve_end', '23:59',
      'hours', jsonb_build_object('fri', jsonb_build_object('closed', true), 'sat', jsonb_build_object('open', '16:00', 'close', '23:59')),
      'needs', jsonb_build_object('cashier_eve', 2), 'busy', jsonb_build_object('thu', 1), 'support_rank', 1, 'note', null) || p_over)
$f$;

create function pg_temp.rules(p_over jsonb default '{}', p_id text default 'f3228') returns text language sql stable as $f$
  select format($s$select erp.set_scheduling_rules(pg_temp.u(%L), %L::jsonb, null, pg_temp.u('900'), now())$s$, p_id,
    jsonb_build_object('off_per_week', 1, 'no_off_days', jsonb_build_array('thu', 'fri'), 'min_rest_hours', 10, 'max_days_in_row', 6,
      'day_before_off', 'yes', 'fair_day', 'yes', 'double_shift', 'no', 'kitchen_as_cashier', 'need_support',
      'day_start', '08:00', 'day_end', '16:00', 'eve_start', '16:00', 'eve_end', '23:59', 'full_start', null, 'full_end', null,
      'cover_order', 'Relief first', 'ramadan', null, 'other', null) || p_over)
$f$;

select is(
  (select count(*)::integer from erp.scheduling_people(pg_temp.u('900'))),
  (select count(*)::integer from erp.person where person_type = 'employee'),
  'every employee is listed, facts or none');

select is(
  pg_temp.after($$select (select array_to_string(roles, ',') || '|' || array_to_string(shifts, ',') || '|' || daily_hours || '|'
                       || cardinality(preferred) || '|' || coalesce(note, 'none') || '|' || (checked_at is not null)
                     from erp.scheduling_people(pg_temp.u('900')) where person_id = pg_temp.u('901'))$$, pg_temp.set1()),
  'cashier|day,evening|9.0|2|none|true',
  'facts are kept in their known order, a place named twice once, a blank note as none, and a confirmation stamped');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1(), pg_temp.set1()),
  'refused 23505 staff_facts_decision_pkey',
  'a retry is answered on staff_facts_decision_pkey');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1(), pg_temp.set1('{}', 'f3222')),
  'refused 23001 staff_facts_stale',
  'CONTROL: facts set against none when some were set are stale');

select is(
  pg_temp.after($$select (select (checked_at = timestamptz '2026-01-01')::text from erp.staff_facts where person_id = pg_temp.u('901'))$$,
    pg_temp.set1(),
    $$update erp.staff_facts set checked_at = timestamptz '2026-01-01' where person_id = pg_temp.u('901')$$,
    format($s$select erp.set_staff_facts(pg_temp.u('f3222'), pg_temp.u('901'), %L::jsonb, pg_temp.u('f3221'), pg_temp.u('900'), now())$s$,
           pg_temp.facts('{"note": "again"}'))),
  'true',
  'a confirmation stays stamped when it was confirmed before');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1('{}', 'f3221', null, '901')),
  'refused 23001 -',
  'CONTROL: a cashier sets no facts');

select is(
  pg_temp.after($$select 'set'$$, format($s$select erp.set_staff_facts(pg_temp.u('f3221'), pg_temp.u('901'), %L::jsonb, null, pg_temp.u('900'), now())$s$,
    pg_temp.facts() - 'relief')),
  'refused 23514 staff_facts_shape',
  'CONTROL: a field left out is refused, never read as not recorded');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1('{"daily_hours": 8.25}')),
  'refused 23514 staff_facts_shape',
  'daily hours are whole or half hours');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1('{"roles": ["chef"]}')),
  'refused 23514 staff_facts_shape',
  'a job not on his list is refused');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.set1(jsonb_build_object('covers', jsonb_build_array('f:' || gen_random_uuid())))),
  'refused 23514 scheduling_place_unknown',
  'a facility nobody has is refused by name');

select is(
  pg_temp.after($$select (select shift_pattern || '|' || hours::text || '|' || needs::text from erp.scheduling_places(pg_temp.u('900'))
                           where place_ref = pg_temp.branch())$$, pg_temp.place(pg_temp.branch())),
  'evening|{"fri": {"closed": true}, "sat": {"open": "16:00", "close": "23:59"}}|{"cashier_eve": 2}',
  'a branch''s facts are kept as stated');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.place(pg_temp.branch(), '{"day_start": "08:00"}')),
  'refused 23514 workplace_facts_shape',
  'a shift needs both its times');

select is(
  pg_temp.after($$select 'set'$$, pg_temp.place(pg_temp.branch(), '{"needs": {"chef_day": 1}}')),
  'refused 23514 workplace_facts_shape',
  'people needed are named by job and shift');

select is(
  pg_temp.after($$select (select count(*)::text from erp.scheduling_places(pg_temp.u('900')) where lower(place_ref) = 'w:call centre')$$,
    pg_temp.place('w:Call centre'), pg_temp.place('w:call centre', '{}', 'f3226')),
  'refused 23001 workplace_facts_stale',
  'CONTROL: a workplace is one place whatever its case, so a second first setting is stale');

select is(
  pg_temp.after($$select (select label_en || '|' || is_facility from erp.scheduling_places(pg_temp.u('900')) where place_ref = 'w:Call centre')$$,
    pg_temp.place('w:Call centre')),
  'Call centre|false',
  'CONTROL: a workplace that is not a facility is listed by its name, never read as a facility id');

select is(
  pg_temp.after($$select (select array_to_string(no_off_days, ',') || '|' || min_rest_hours || '|' || cover_order
                           from erp.scheduling_rules_now(pg_temp.u('900')))$$, pg_temp.rules()),
  'thu,fri|10|Relief first',
  'the company''s rules are kept as stated');

select is(
  (select count(*)::integer || '|' || coalesce(max(as_of_decision_id::text), 'none') from erp.scheduling_rules_now(pg_temp.u('900'))),
  '1|none',
  'with no rules set, one row of nothing');

select is(
  pg_temp.after($$select string_agg(kind || ':' || array_to_string(detail, ','), ' ' order by kind)
                    from erp.scheduling_facts_check(pg_temp.u('900')) where person_id = pg_temp.u('901')$$,
    pg_temp.rules(),
    pg_temp.set1('{"roles": ["support"], "shifts": [], "day_off": "fri", "cannot_days": ["fri"], "preferred": [], "relief": "only"}')),
  'missing:shifts off_also_cannot:fri off_on_blocked_day:fri relief_no_places: support_no_places:',
  'the facts check points at what does not fit');

select is(
  pg_temp.after($$select string_agg(kind, ',') from erp.scheduling_facts_check(pg_temp.u('900'))
                    where kind = 'same_support_rank'$$,
    pg_temp.place(pg_temp.branch()), pg_temp.place('w:Call centre', '{}', 'f3226')),
  'same_support_rank',
  'two places sharing a support priority are pointed at');

select * from finish();
rollback;

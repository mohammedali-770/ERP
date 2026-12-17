-- pgTAP · a company-wide calendar: Wave 7, owner answer C1
--
-- 0231 (ADR-0104's C1 addendum). An entry made company-wide is read by everyone who may read the
-- calendar; only whoever holds people.company_calendar's write, organisation-wide, makes one; it
-- shares with no team, and is company-wide for good. Everything else is 0095's.
--
-- Who: the administrator (…0900) holds the company calendar by 0231; the warehouse manager (…0904)
-- holds the calendar and not the company calendar; Cashier One (…0901) reads the calendar at branch
-- …0401. Team Warehouse (…0e9910) holds the administrator and the warehouse manager.
--
-- Every stateful case runs inside pg_temp.refusal() or pg_temp.after(), which roll back.
-- Fixture ids are …0e23NN (…0e231N here), a range no seed row and no other suite uses.

begin;
select plan(16);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.f(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else pg_temp.u(p) end
$f$;

create function pg_temp.make(p_actor text, p_company boolean, p_team text default null, p_facility text default null)
returns void language sql as $f$
  select erp.make_calendar_entry(pg_temp.u('e2311'), pg_temp.u('e2310'), 'All-hands (synthetic)', null, 'Head office',
                                 false, timestamptz '2026-10-20 06:00:00+00', timestamptz '2026-10-20 07:00:00+00',
                                 null, null, pg_temp.f(p_team), p_company, '{}', pg_temp.u(p_actor), pg_temp.f(p_facility), now())
$f$;

create function pg_temp.title(p_actor text, p_facility text default null) returns text language sql as $f$
  select erp.get_calendar_entry(pg_temp.u(p_actor), pg_temp.f(p_facility), pg_temp.u('e2310')) ->> 'title'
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
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception when sqlstate 'P0099' then
  return v_out;
end
$f$;

-- Structure
select has_column('erp', 'calendar_entry', 'company', 'an entry says whether it is company-wide');
select is((select string_agg(depends_on_key, ',') from erp.capability_depends_on
            where capability_key = 'people.company_calendar'),
  'people.calendar', 'the company calendar depends on the calendar');

-- Who reads it
select is(pg_temp.after($$select pg_temp.title('901', '401')$$, $$select pg_temp.make('900', true)$$),
  'All-hands (synthetic)', 'a company-wide entry is read by someone neither invited nor in a team');
select is(pg_temp.after($$select pg_temp.title('904')$$, $$select pg_temp.make('900', true)$$),
  'All-hands (synthetic)', 'and by everyone else who may read the calendar');
select is(pg_temp.after($$select string_agg(e ->> 'title' || ':' || (e ->> 'company'), ',')
                            from jsonb_array_elements(erp.my_calendar(pg_temp.u('901'), pg_temp.u('401'),
                                                                      date '2026-10-20', date '2026-10-21') -> 'entries') e$$,
                        $$select pg_temp.make('900', true)$$),
  'All-hands (synthetic):true', 'it is listed in their calendar, saying it is company-wide');
select is(pg_temp.refusal($$select pg_temp.make('900', false)$$, $$select pg_temp.title('901', '401')$$),
  'P0002 calendar_entry_exists', 'CONTROL: the same entry made private is missing to them');
select is(pg_temp.refusal($$select pg_temp.make('900', true)$$,
                          $$select erp.get_calendar_entry(pg_temp.u('950'), null, pg_temp.u('e2310'))$$),
  '23001 -', 'someone who may not read the calendar reads none of it');

-- Who makes it
select is(pg_temp.refusal($$select pg_temp.make('904', true)$$),
  '23001 -', 'someone without the company calendar makes no company-wide entry');
select is(pg_temp.refusal($$select pg_temp.make('904', false)$$),
  'none', 'CONTROL: they still make a private one');
select is(pg_temp.refusal($$select pg_temp.make('900', true, p_team => '0e9910')$$),
  '23514 calendar_entry_company_shares_no_team', 'a company-wide entry is shared with no team');
select is(pg_temp.refusal($$select pg_temp.make('900', null)$$),
  '23502 calendar_entry_company_is_stated', 'an entry states whether it is company-wide');
select is(erp.calendar_people(pg_temp.u('900'), null) ->> 'company' || ',' || (erp.calendar_people(pg_temp.u('904'), null) ->> 'company'),
  'true,false', 'the form is told whether the asker may make one');

-- What stays
select is(pg_temp.refusal($$select pg_temp.make('900', true)$$,
                          $$select erp.change_calendar_entry(pg_temp.u('e2312'), pg_temp.u('e2310'), pg_temp.u('e2311'),
                              'Mine now', null, null, false, timestamptz '2026-10-20 06:00:00+00',
                              timestamptz '2026-10-20 07:00:00+00', null, null, pg_temp.u('904'), null, now())$$),
  '23001 calendar_decided_by_its_owner', 'a reader of a company-wide entry does not change it');
select is(pg_temp.refusal($$select pg_temp.make('900', true)$$,
                          $$update erp.calendar_entry set company = false where entry_id = pg_temp.u('e2310')$$),
  '23001 calendar_entry_fixed', 'it is company-wide for good, binding the owner too');
select is(pg_temp.after($$select (d.company and e.company)::text from erp.calendar_decision d
                             join erp.calendar_entry e on e.entry_id = d.entry_id where d.decision_id = pg_temp.u('e2311')$$,
                        $$select pg_temp.make('900', true)$$),
  'true', 'the making records it, and the entry follows');
select is(pg_temp.after($$select count(*)::int::text from erp.notification n
                             join erp.calendar_decision d on d.decision_id = n.calendar_decision_id
                            where d.entry_id = pg_temp.u('e2310')$$,
                        $$select pg_temp.make('900', true)$$),
  '0', 'being company-wide tells nobody on the bell');

select * from finish();
rollback;

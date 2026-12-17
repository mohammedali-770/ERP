-- pgTAP · calendar: Wave 7, step 4
--
-- 0095 (ADR-0104). An entry has one owner, who alone changes, invites to and cancels it. It is
-- private, shared with a team its owner belongs to, or open to the people invited, who answer it
-- (C1 as recommended). Anyone else is told it is missing. Refusals are asserted by the CONSTRAINT
-- they name.
--
-- Every stateful case runs inside pg_temp.refusal() or pg_temp.after(), which roll back.
--
-- The seed (0093): entry …0e9950, the warehouse manager's (…0904) stock meeting on 2026-10-06,
-- 06:00 to 07:00 UTC (09:00 to 10:00 Riyadh), Cashier One (…0901, at branch …0401) invited and
-- waiting. Team Warehouse (…0e9910, 0091 seed) holds the administrator (…0900) and the warehouse
-- manager.
--
-- Fixture ids are …0e95NN, a range no seed row and no other suite uses.

begin;
select plan(46);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.f(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else pg_temp.u(p) end
$f$;

create function pg_temp.people(p text[]) returns uuid[] language sql immutable as $f$
  select coalesce(array_agg(pg_temp.u(x)), '{}'::uuid[]) from unnest(p) x
$f$;

-- A timed entry, an hour long by default.
create function pg_temp.make(p_id text, p_entry text, p_actor text default '904', p_invitees text[] default '{}',
                             p_team text default null, p_facility text default null,
                             p_start timestamptz default timestamptz '2026-10-20 06:00:00+00',
                             p_end timestamptz default timestamptz '2026-10-20 07:00:00+00',
                             p_title text default 'Supplier visit')
returns void language sql as $f$
  select erp.make_calendar_entry(pg_temp.u(p_id), pg_temp.u(p_entry), p_title, 'Synthetic: testing.', 'Office',
                                 false, p_start, p_end, null, null, pg_temp.f(p_team), false, pg_temp.people(p_invitees),
                                 pg_temp.u(p_actor), pg_temp.f(p_facility), now())
$f$;

create function pg_temp.make_days(p_id text, p_entry text, p_first date, p_last date, p_actor text default '904')
returns void language sql as $f$
  select erp.make_calendar_entry(pg_temp.u(p_id), pg_temp.u(p_entry), 'Inspection', null, null,
                                 true, null, null, p_first, p_last, null, false, '{}', pg_temp.u(p_actor), null, now())
$f$;

create function pg_temp.title(p_entry text, p_actor text, p_facility text default null) returns text language sql as $f$
  select erp.get_calendar_entry(pg_temp.u(p_actor), pg_temp.f(p_facility), pg_temp.u(p_entry)) ->> 'title'
$f$;

create function pg_temp.listed(p_actor text, p_facility text, p_from date, p_to date) returns text language sql as $f$
  select coalesce(string_agg(e ->> 'title' || ':' || coalesce(e ->> 'my_answer', '-'), ',' order by e ->> 'title'), '')
    from jsonb_array_elements(erp.my_calendar(pg_temp.u(p_actor), pg_temp.f(p_facility), p_from, p_to) -> 'entries') e
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_state text;
  v_constraint text;
  v_context text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_context = pg_exception_context;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-')
         || case when split_part(v_context, E'\n', 1) like '% at RAISE' then '' else ' (native)' end;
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
select has_table('erp', 'calendar_decision', 'erp.calendar_decision exists');
select has_table('erp', 'calendar_entry', 'erp.calendar_entry exists');
select has_table('erp', 'calendar_invitation', 'erp.calendar_invitation exists');
select is((select count(*)::int from erp.capability_decision where capability_key = 'people.calendar' and decision_id <> pg_temp.u('0e9951')), 0,
  'people.calendar is opened by no migration: hidden, as every capability ships');

-- Making
select is(pg_temp.after($$select pg_temp.title('0e9501', '904')$$, $$select pg_temp.make('0e9502', '0e9501')$$),
  'Supplier visit', 'an entry is made, and its owner reads it');
select is(pg_temp.after($$select pg_temp.refusal($q$select pg_temp.title('0e9501', '900')$q$)$$, $$select pg_temp.make('0e9502', '0e9501')$$),
  'P0002 calendar_entry_exists', 'a private entry is missing to anyone else, the administrator included');
select is(pg_temp.after($$select pg_temp.title('0e9501', '901', '401')$$,
                        $$select pg_temp.make('0e9502', '0e9501', p_invitees => array['901'])$$),
  'Supplier visit', 'someone invited reads it');
select is(pg_temp.after($$select (erp.get_calendar_entry(pg_temp.u('904'), null, pg_temp.u('0e9501')) -> 'invitations' -> 0 ->> 'answer')$$,
                        $$select pg_temp.make('0e9502', '0e9501', p_invitees => array['901'])$$),
  'waiting', 'and has not answered yet');
select is(pg_temp.after($$select (e.owner_id = pg_temp.u('901'))::text from erp.calendar_entry e where e.entry_id = pg_temp.u('0e9501')$$,
                        $$select pg_temp.make('0e9502', '0e9501', '901', p_facility => '401')$$),
  'true', 'CONTROL: a branch worker makes an entry from their branch, and owns it');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', '901')$$),
  '23001 -', 'a branch worker is not asked organisation-wide, where they hold no role');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_title => '  ')$$),
  '23514 calendar_entry_title_is_short', 'an entry has a title');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_end => timestamptz '2026-10-20 06:00:00+00')$$),
  '23514 calendar_entry_ends_after_it_starts', 'an entry ends after it starts');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_end => timestamptz '2026-10-27 06:00:01+00')$$),
  '23514 calendar_entry_is_not_too_long', 'a timed entry is at most 7 days');
select is(pg_temp.refusal($$select pg_temp.make_days('0e9502', '0e9501', date '2026-10-01', date '2026-11-01')$$),
  '23514 calendar_entry_is_not_too_long', 'an all-day entry is at most 31 days');
select is(pg_temp.refusal($$select erp.make_calendar_entry(pg_temp.u('0e9502'), pg_temp.u('0e9501'), 'Mixed', null, null, true,
                                    now(), now() + interval '1 hour', date '2026-10-20', date '2026-10-20', null, false, '{}',
                                    pg_temp.u('904'), null, now())$$),
  '23514 calendar_entry_when_is_whole', 'an all-day entry states no time');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_invitees => array['904'])$$),
  '23001 calendar_owner_is_not_invited', 'its owner is not invited to it');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_invitees => array['905'])$$),
  '23001 calendar_invitee_is_active', 'a suspended person is not invited');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_invitees => array['901', '901'])$$),
  '23514 calendar_invitation_names_people', 'each person is named once');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501', p_team => '0e9910', p_actor => '907')$$),
  '23001 calendar_team_is_the_owners', 'an entry is shared only with a team its owner belongs to');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501')$$, $$select pg_temp.make('0e9502', '0e9503')$$),
  '23505 calendar_decision_pkey', 'a retry is answered on the decision''s key');
select is(pg_temp.refusal($$select pg_temp.make('0e9502', '0e9501')$$, $$select pg_temp.make('0e9504', '0e9501')$$),
  '23505 calendar_entry_made_once', 'an entry is made once');

-- Shared with a team
select is(pg_temp.after($$select pg_temp.title('0e9501', '900')$$, $$select pg_temp.make('0e9502', '0e9501', p_team => '0e9910')$$),
  'Supplier visit', 'a team''s member reads an entry shared with it');
select is(pg_temp.after($$select pg_temp.refusal($q$select pg_temp.title('0e9501', '900')$q$)$$,
                        $$select pg_temp.make('0e9502', '0e9501', p_team => '0e9910')$$,
                        $$select erp.change_team_member(pg_temp.u('0e9505'), pg_temp.u('0e9910'), pg_temp.u('900'), 'member_removed', pg_temp.u('900'), now())$$),
  'P0002 calendar_entry_exists', 'and no longer once they leave the team');

-- Changing
select is(pg_temp.after($$select e.place || '/' || (e.as_of_decision_id = pg_temp.u('0e9506')) from erp.calendar_entry e where e.entry_id = pg_temp.u('0e9950')$$,
                        $$select erp.change_calendar_entry(pg_temp.u('0e9506'), pg_temp.u('0e9950'), pg_temp.u('0e9952'), 'Stock meeting (synthetic)',
                                   null, 'Factory', false, timestamptz '2026-10-06 06:00:00+00', timestamptz '2026-10-06 07:00:00+00',
                                   null, null, pg_temp.u('904'), null, now())$$),
  'Factory/true', 'its owner changes it against the stamp they read');
select is(pg_temp.refusal($$select erp.change_calendar_entry(pg_temp.u('0e9506'), pg_temp.u('0e9950'), pg_temp.u('0e9506'), 'Moved',
                                   null, null, false, timestamptz '2026-10-06 06:00:00+00', timestamptz '2026-10-06 07:00:00+00',
                                   null, null, pg_temp.u('904'), null, now())$$),
  '23001 calendar_entry_stale', 'a change against a stamp it no longer has is stale');
select is(pg_temp.refusal($$select erp.change_calendar_entry(pg_temp.u('0e9506'), pg_temp.u('0e9950'), pg_temp.u('0e9952'), 'Moved',
                                   null, null, false, timestamptz '2026-10-06 06:00:00+00', timestamptz '2026-10-06 07:00:00+00',
                                   null, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 calendar_decided_by_its_owner', 'someone invited does not change it');
select is(pg_temp.refusal($$select erp.change_calendar_entry(pg_temp.u('0e9506'), pg_temp.u('0e9950'), pg_temp.u('0e9952'), 'Stock meeting (synthetic)',
                                   'Synthetic: the week''s counts.', 'Warehouse office', false, timestamptz '2026-10-06 06:00:00+00',
                                   timestamptz '2026-10-06 07:00:00+00', null, null, pg_temp.u('904'), null, now())$$),
  '23001 calendar_entry_unchanged', 'a change that changes nothing is refused');

-- Inviting and answering
select is(pg_temp.after($$select string_agg(i.person_id::text || ':' || i.answer, ',' order by i.person_id) from erp.calendar_invitation i
                           where i.entry_id = pg_temp.u('0e9950') and i.status = 'invited'$$,
                        $$select erp.invite_to_calendar_entry(pg_temp.u('0e9507'), pg_temp.u('0e9950'), pg_temp.people(array['902']), pg_temp.u('904'), null, now())$$),
  pg_temp.u('901')::text || ':waiting,' || pg_temp.u('902')::text || ':waiting', 'its owner invites more people');
select is(pg_temp.refusal($$select erp.invite_to_calendar_entry(pg_temp.u('0e9507'), pg_temp.u('0e9950'), pg_temp.people(array['901']), pg_temp.u('904'), null, now())$$),
  '23001 calendar_invitation_unchanged', 'someone already invited is not invited twice');
select is(pg_temp.after($$select i.answer from erp.calendar_invitation i where i.entry_id = pg_temp.u('0e9950') and i.person_id = pg_temp.u('901')$$,
                        $$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'accepted', 'someone invited answers');
select is(pg_temp.after($$select pg_temp.listed('901', '401', date '2026-10-06', date '2026-10-07')$$,
                        $$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'declined', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'Stock meeting (synthetic):declined', 'and their calendar shows their answer');
select is(pg_temp.refusal($$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('904'), null, now())$$),
  '23001 calendar_answered_by_its_invitee', 'only someone invited answers');
select is(pg_temp.refusal($$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'maybe', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23514 calendar_decision_answer_is_known', 'an answer is accepted or declined');
select is(pg_temp.refusal($$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.answer_calendar_invitation(pg_temp.u('0e9509'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 calendar_invitation_unchanged', 'the same answer twice is refused');
select is(pg_temp.after($$select pg_temp.refusal($q$select pg_temp.title('0e9950', '901', '401')$q$)$$,
                        $$select erp.uninvite_from_calendar_entry(pg_temp.u('0e9510'), pg_temp.u('0e9950'), pg_temp.people(array['901']), pg_temp.u('904'), null, now())$$),
  'P0002 calendar_entry_exists', 'someone taken off no longer reads it');
select is(pg_temp.after($$select i.status || '/' || i.answer from erp.calendar_invitation i where i.entry_id = pg_temp.u('0e9950') and i.person_id = pg_temp.u('901')$$,
                        $$select erp.answer_calendar_invitation(pg_temp.u('0e9508'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$,
                        $$select erp.uninvite_from_calendar_entry(pg_temp.u('0e9510'), pg_temp.u('0e9950'), pg_temp.people(array['901']), pg_temp.u('904'), null, now())$$,
                        $$select erp.invite_to_calendar_entry(pg_temp.u('0e9511'), pg_temp.u('0e9950'), pg_temp.people(array['901']), pg_temp.u('904'), null, now())$$),
  'invited/waiting', 'invited again, they answer afresh');

-- Cancelling
select is(pg_temp.after($$select pg_temp.listed('904', null, date '2026-10-06', date '2026-10-07')$$,
                        $$select erp.cancel_calendar_entry(pg_temp.u('0e9512'), pg_temp.u('0e9950'), 'No longer needed', pg_temp.u('904'), null, now())$$),
  '', 'a cancelled entry leaves the calendar');
select is(pg_temp.refusal($$select erp.cancel_calendar_entry(pg_temp.u('0e9512'), pg_temp.u('0e9950'), null, pg_temp.u('904'), null, now())$$,
                          $$select erp.answer_calendar_invitation(pg_temp.u('0e9513'), pg_temp.u('0e9950'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 calendar_entry_is_active', 'and nothing more is decided about it');
select is(pg_temp.refusal($$select erp.cancel_calendar_entry(pg_temp.u('0e9512'), pg_temp.u('0e9950'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 calendar_decided_by_its_owner', 'only its owner cancels it');

-- Reading a period
select is(pg_temp.listed('901', '401', date '2026-10-06', date '2026-10-07'), 'Stock meeting (synthetic):waiting',
  'an invitee''s calendar holds the seed''s meeting on its Riyadh day');
select is(pg_temp.after($$select pg_temp.listed('904', null, date '2026-10-07', date '2026-10-08') || '|' || pg_temp.listed('904', null, date '2026-10-08', date '2026-10-09')$$,
                        $$select pg_temp.make_days('0e9514', '0e9515', date '2026-10-05', date '2026-10-07')$$),
  'Inspection:-|', 'an all-day entry is read on its last day, and not the day after');
select is(pg_temp.refusal($$select erp.my_calendar(pg_temp.u('904'), null, date '2026-10-01', date '2026-12-03')$$),
  '23514 calendar_period_is_bounded', 'a calendar is read for at most 62 days');
select is((erp.calendar_people(pg_temp.u('904'), null) -> 'teams' -> 0 ->> 'team_id'), pg_temp.u('0e9910')::text,
  'an owner may share with the teams they belong to');

-- Guards
select is(pg_temp.refusal($$delete from erp.calendar_invitation$$), '23001 calendar_never_deleted', 'an invitation is never deleted');
select is(pg_temp.refusal($$update erp.calendar_entry set owner_id = pg_temp.u('900')$$), '23001 calendar_entry_fixed',
  'who owns an entry is written once, binding the owner too');
select is(pg_temp.refusal($$delete from erp.calendar_decision$$), '23001 -', 'the calendar log is append-only');

select * from finish();
rollback;

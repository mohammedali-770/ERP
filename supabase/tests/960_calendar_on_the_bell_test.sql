-- pgTAP · the calendar on the bell: Wave 7, step 4
--
-- 0096 (ADR-0104). An entry's decisions tell the other side, never whoever made them: those
-- invited are told they are invited, and of a change or a cancellation; the owner is told an
-- answer. A team the entry is shared with is not told (C2 as recommended). A line holds no
-- facility, and is shown only while its person may read the entry and people.calendar where the
-- bell is read.
--
-- The seed (0093): entry …0e9950, the warehouse manager's (…0904), Cashier One (…0901, at branch
-- …0401) invited. Team Warehouse (…0e9910) holds the administrator (…0900) and the manager.
--
-- Fixture ids are …0e96NN, a range no seed row and no other suite uses.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.f(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else pg_temp.u(p) end
$f$;

-- The kinds a person's bell shows, newest first, read where they work.
create function pg_temp.bell(p_person text, p_facility text default null) returns text language sql as $f$
  select coalesce(string_agg(n.kind, ',' order by n.seq desc), '-')
    from erp.list_notifications(pg_temp.u(p_person), pg_temp.f(p_facility), null, 100) n
   where n.kind like 'calendar\_%'
$f$;

create function pg_temp.make(p_id text, p_entry text, p_invitees text[], p_team text default null)
returns void language sql as $f$
  select erp.make_calendar_entry(pg_temp.u(p_id), pg_temp.u(p_entry), 'Supplier visit', null, null, false,
                                 timestamptz '2026-10-20 06:00:00+00', timestamptz '2026-10-20 07:00:00+00', null, null,
                                 pg_temp.f(p_team), false, (select coalesce(array_agg(pg_temp.u(x)), '{}') from unnest(p_invitees) x),
                                 pg_temp.u('904'), null, now())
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

select is((select count(*)::int from erp.notification n
            join erp.calendar_decision d on d.decision_id = n.calendar_decision_id), 0,
  'the seed tells nobody');
select is(erp.notification_topic('calendar_answered'), 'calendar', 'every calendar kind rings under calendar');

-- Invited
select is(pg_temp.after($$select pg_temp.bell('901', '401') || '|' || pg_temp.bell('904')$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$),
  'calendar_invited|-', 'someone invited is told, and the owner is not');
select is(pg_temp.after($$select l.calendar ->> 'title' from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401'), null, 5) l
                           where l.kind = 'calendar_invited'$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$),
  'Supplier visit', 'the line names the entry, read when the bell is read');
select is(pg_temp.after($$select (n.facility_id is null)::text from erp.notification n where n.calendar_decision_id = pg_temp.u('0e9601')$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$),
  'true', 'a calendar line names no facility');
select is(pg_temp.after($$select pg_temp.bell('900')$$, $$select pg_temp.make('0e9601', '0e9602', '{}', '0e9910')$$),
  '-', 'a team an entry is shared with is not told');
select is(pg_temp.after($$select pg_temp.bell('902', '401')$$,
                        $$select erp.invite_to_calendar_entry(pg_temp.u('0e9603'), pg_temp.u('0e9950'), array[pg_temp.u('902')], pg_temp.u('904'), null, now())$$),
  'calendar_invited', 'someone invited later is told too');

-- Changed, answered, cancelled
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select erp.change_calendar_entry(pg_temp.u('0e9604'), pg_temp.u('0e9950'), pg_temp.u('0e9952'), 'Stock meeting, moved',
                                   null, null, false, timestamptz '2026-10-07 06:00:00+00', timestamptz '2026-10-07 07:00:00+00',
                                   null, null, pg_temp.u('904'), null, now())$$),
  'calendar_changed', 'a change tells whoever is invited');
select is(pg_temp.after($$select pg_temp.bell('904') || '|' || (select l.calendar ->> 'answer' from erp.list_notifications(pg_temp.u('904'), null, null, 5) l where l.kind = 'calendar_answered')$$,
                        $$select erp.answer_calendar_invitation(pg_temp.u('0e9605'), pg_temp.u('0e9950'), 'declined', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'calendar_answered|declined', 'an answer tells the owner, with the answer');
select is(pg_temp.after($$select pg_temp.bell('901', '401') || '|' || pg_temp.bell('904')$$,
                        $$select erp.cancel_calendar_entry(pg_temp.u('0e9606'), pg_temp.u('0e9950'), null, pg_temp.u('904'), null, now())$$),
  'calendar_cancelled|-', 'a cancellation tells whoever is invited, never the owner');

-- Shown only while it may be read
select is(pg_temp.after($$select pg_temp.bell('902', '401')$$,
                        $$select erp.invite_to_calendar_entry(pg_temp.u('0e9603'), pg_temp.u('0e9950'), array[pg_temp.u('902')], pg_temp.u('904'), null, now())$$,
                        $$select erp.uninvite_from_calendar_entry(pg_temp.u('0e9607'), pg_temp.u('0e9950'), array[pg_temp.u('902')], pg_temp.u('904'), null, now())$$),
  '-', 'someone taken off is no longer shown the line');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$,
                        $$select erp.set_notification_choice(pg_temp.u('0e9608'), 'calendar', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '-', 'a person who turns the calendar off is not shown it');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$,
                        $$delete from erp.role_permission where capability_key = 'people.calendar' and role_key = 'branch_worker' and action = 'read'$$),
  '-', 'nor someone who no longer reads the calendar where the bell is read');
select is(pg_temp.after($$select (select count(*) from erp.notification n where n.calendar_decision_id = pg_temp.u('0e9609'))::text$$,
                        $$select pg_temp.make('0e9601', '0e9602', array['901'])$$,
                        $$select erp.answer_calendar_invitation(pg_temp.u('0e9609'), pg_temp.u('0e9602'), 'accepted', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '1', 'an answer is told once, to the owner alone');

select * from finish();
rollback;

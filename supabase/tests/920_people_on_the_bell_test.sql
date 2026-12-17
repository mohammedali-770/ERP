-- pgTAP · people on the bell: Wave 7, step 3
--
-- 0092 (ADR-0102). A new message tells everyone who may read its conversation but its sender,
-- once while unread; reading the conversation to its newest message marks it read. A request
-- decision tells the other side, never the actor. Each person turns topics off for their own bell.
--
-- The seed: conversation …0e9920 between the warehouse manager (…0904, at …0403) and Cashier One
-- (…0901, at …0401); request …0e9940 raised by …0904 for …0901. The seed tells nobody.
--
-- Fixture ids are …0e92NN, a range no seed row and no other suite uses.

begin;
select plan(27);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.today() returns date language sql stable as $f$ select erp.request_day(now()) $f$;

create function pg_temp.send(p_id text, p_actor text, p_facility text) returns void language sql as $f$
  select erp.send_message(pg_temp.u(p_id), pg_temp.u('0e9920'), 'Synthetic: hello.', pg_temp.u(p_actor), pg_temp.u(p_facility), now())
$f$;

create function pg_temp.bell(p_actor text, p_facility text) returns text language sql as $f$
  select coalesce(string_agg(kind, ',' order by seq), '-') from erp.list_notifications(pg_temp.u(p_actor), pg_temp.u(p_facility))
$f$;

create function pg_temp.unread(p_actor text, p_facility text) returns text language sql as $f$
  select erp.count_unread_notifications(pg_temp.u(p_actor), pg_temp.u(p_facility))::text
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


select is((select count(*)::int from erp.notification), 0, 'the seed tells nobody');

-- Messages
select is(pg_temp.after($$select pg_temp.bell('901', '401') || ' / ' || pg_temp.bell('904', '403')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$),
  'message_received / -', 'a message tells its reader, never its sender');
select is(pg_temp.after($$select count(*)::text from erp.notification where recipient_id = pg_temp.u('901')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select pg_temp.send('0e9202', '904', '403')$$,
                        $$select pg_temp.send('0e9203', '904', '403')$$),
  '1', 'three messages are one line while unread');
select is(pg_temp.after($$select (n.facility_id is null and n.conversation_id = pg_temp.u('0e9920')
                                   and n.data = jsonb_build_object('message_id', pg_temp.u('0e9201')))::text
                            from erp.notification n where n.recipient_id = pg_temp.u('901')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$),
  'true', 'with no facility, naming its conversation and message: ids only');
select is(pg_temp.after($$select l.conversation ->> 'subject' from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401')) l$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$),
  (select subject from erp.conversation where conversation_id = pg_temp.u('0e9920')), 'its subject is read when the bell is read');
select is(pg_temp.after($$select pg_temp.unread('901', '401')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select pg_temp.send('0e9202', '904', '403')$$,
                        $$select erp.mark_conversation_read(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9920'), pg_temp.u('0e9201'))$$),
  '1', 'CONTROL: reading an older message leaves the line standing');
select is(pg_temp.after($$select pg_temp.unread('901', '401')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select pg_temp.send('0e9202', '904', '403')$$,
                        $$select erp.mark_conversation_read(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9920'), pg_temp.u('0e9202'))$$),
  '0', 'reading the conversation to its newest message marks its line read');
select is(pg_temp.after($$select count(*)::text from erp.notification where recipient_id = pg_temp.u('901')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select erp.mark_notifications_read(pg_temp.u('901'), pg_temp.u('401'), null)$$,
                        $$select pg_temp.send('0e9202', '904', '403')$$),
  '2', 'a message after the line was read rings again');
select is(pg_temp.after($$select pg_temp.bell('900', null)$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$),
  '-', 'nobody outside the conversation is told, the administrator included');

select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select erp.change_role_permissions(pg_temp.u('0e9230'), 'branch_worker', '[]'::jsonb,
                                 '[{"capability_key": "people.messages", "action": "read"}]'::jsonb, 'testing', pg_temp.u('900'), now())$$),
  '-', 'a reader who may no longer read messages is not shown the line, nor its subject');

-- Requests (R1 as built)
select is(pg_temp.after($$select pg_temp.bell('901', '401') || ' / ' || pg_temp.bell('904', '403')$$,
                        $$select erp.raise_request(pg_temp.u('0e9210'), pg_temp.u('0e9211'), 'Check the fridge', null, pg_temp.u('901'),
                                                   pg_temp.today() + 2, null, null, pg_temp.u('904'), pg_temp.u('403'), now())$$),
  'request_given / -', 'a raised request tells its owner, never its raiser');
select is(pg_temp.after($$select l.request ->> 'title' from erp.list_notifications(pg_temp.u('901'), pg_temp.u('401')) l$$,
                        $$select erp.raise_request(pg_temp.u('0e9210'), pg_temp.u('0e9211'), 'Check the fridge', null, pg_temp.u('901'),
                                                   pg_temp.today() + 2, null, null, pg_temp.u('904'), pg_temp.u('403'), now())$$),
  'Check the fridge', 'its title is read when the bell is read');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select erp.raise_request(pg_temp.u('0e9210'), pg_temp.u('0e9211'), 'Check the fridge', null, pg_temp.u('901'),
                                                   pg_temp.today() + 2, null, null, pg_temp.u('904'), pg_temp.u('403'), now())$$,
                        $$select erp.change_role_permissions(pg_temp.u('0e9231'), 'branch_worker', '[]'::jsonb,
                                 '[{"capability_key": "people.requests", "action": "read"}]'::jsonb, 'testing', pg_temp.u('900'), now())$$),
  '-', 'an owner who may no longer read requests is not shown the line, nor its title');
select is(pg_temp.after($$select pg_temp.bell('904', '403') || ' / ' || pg_temp.bell('901', '401')$$,
                        $$select erp.finish_request(pg_temp.u('0e9212'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'request_done / -', 'done tells its raiser, never its owner');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select erp.finish_request(pg_temp.u('0e9212'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                        $$select erp.reopen_request(pg_temp.u('0e9213'), pg_temp.u('0e9940'), 'Not all', pg_temp.u('904'), null, now())$$),
  'request_reopened', 'a reopening tells its owner');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select erp.cancel_request(pg_temp.u('0e9212'), pg_temp.u('0e9940'), 'No longer needed', pg_temp.u('904'), null, now())$$),
  'request_cancelled', 'a cancellation tells its owner');
select is(pg_temp.after($$select pg_temp.bell('904', '403') || ' / ' || pg_temp.bell('901', '401')$$,
                        $$select erp.change_request_due(pg_temp.u('0e9212'), pg_temp.u('0e9940'), pg_temp.today() + 5, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'request_due_changed / -', 'a day moved by its owner tells its raiser');
select is(pg_temp.after($$select (select coalesce(string_agg(kind, ','), '-') from erp.notification where recipient_id = pg_temp.u('902')) || ' / ' || pg_temp.bell('904', '403') || ' / ' || pg_temp.bell('901', '401')$$,
                        $$select erp.reassign_request(pg_temp.u('0e9212'), pg_temp.u('0e9940'), pg_temp.u('902'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'request_given / request_handed_on / -', 'handed on: its new owner is given it and its raiser told; the one who handed it on, nothing');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select erp.raise_request(pg_temp.u('0e9210'), pg_temp.u('0e9211'), 'Check the fridge', null, pg_temp.u('901'),
                                                   pg_temp.today() + 2, null, null, pg_temp.u('904'), pg_temp.u('403'), now())$$,
                        $$select erp.reassign_request(pg_temp.u('0e9212'), pg_temp.u('0e9211'), pg_temp.u('902'), null, pg_temp.u('904'), pg_temp.u('403'), now())$$),
  '-', 'someone a request was taken from no longer sees what it told them');

-- Choices (ADR-0102 §4)
select is((select string_agg((x ->> 'topic') || ':' || (x ->> 'muted'), ',') from jsonb_array_elements(erp.notification_choices(pg_temp.u('901'), pg_temp.u('401'))) x),
  'stock:false,lots:false,branch_orders:false,messages:false,requests:false,approvals:false,calendar:false', 'every topic is on until turned off (0094 added approvals, 0096 calendar)');
select is(pg_temp.after($$select pg_temp.bell('901', '401') || ' ' || pg_temp.unread('901', '401')
                                 || ' ' || erp.mark_notifications_read(pg_temp.u('901'), pg_temp.u('401'), null)::text$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '- 0 0', 'a topic turned off is not listed, counted or marked by "all"');
select is(pg_temp.after($$select pg_temp.bell('901', '401')$$,
                        $$select pg_temp.send('0e9201', '904', '403')$$,
                        $$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                        $$select erp.set_notification_choice(pg_temp.u('0e9221'), 'messages', false, pg_temp.u('0e9220'), pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'message_received', 'turned on again, what it hid is shown: nothing was deleted');
select is(pg_temp.refusal($$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.set_notification_choice(pg_temp.u('0e9221'), 'messages', false, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 notification_choice_is_current', 'a choice is made against the one read');
select is(pg_temp.refusal($$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', false, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 notification_choice_unchanged', 'turning on what is on changes nothing');
select is(pg_temp.refusal($$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.set_notification_choice(pg_temp.u('0e9220'), 'lots', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23505 notification_choice_decision_pkey', 'a retry is answered as one');
select is(pg_temp.refusal($$select erp.set_notification_choice(pg_temp.u('0e9220'), 'payroll', true, null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23514 notification_choice_topic_is_known', 'only a known topic');
select is(pg_temp.refusal($$select erp.set_notification_choice(pg_temp.u('0e9220'), 'messages', true, null, pg_temp.u('901'), pg_temp.u('403'), now())$$),
  '23001 -', 'CONTROL: asked where the person may have a bell; elsewhere refused');

select * from finish();
rollback;

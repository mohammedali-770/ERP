-- pgTAP · teams and messages: Wave 7, step 1
--
-- 0090 (ADR-0100). The owner's answers of 2026-12-16: teams are a permission of their own (T1);
-- anyone holding write on messages writes to any active person or team (T2). Each rule is proved
-- by colliding with it; cases marked CONTROL are why the suite exists. Refusals are asserted by
-- the CONSTRAINT they name, through pg_temp.refusal().
--
-- ORDER MATTERS, as in 700: every stateful case runs inside pg_temp.refusal() or pg_temp.after(),
-- which roll back whatever they did.
--
-- The seed (0091): team Warehouse (…0e9910) holds the administrator (…0900) and the warehouse
-- manager (…0904). A conversation between the warehouse manager and Cashier One (…0901),
-- …0e9920, holds two messages; Cashier One has read the first. Everyone the seed signs in reads
-- and writes messages; only the administrator writes teams; the general manager reads them.
-- Cashier One and Cashier Three (…0903) hold their roles at their branches (…0401, …0402).
--
-- Fixture ids are …0e90NN, a range no seed row and no other suite uses.

begin;
select plan(61);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.team(p_id text, p_team text, p_en text, p_ar text, p_actor text default '900')
returns void language sql as $f$
  select erp.create_team(pg_temp.u(p_id), pg_temp.u(p_team), p_en, p_ar, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.member(p_id text, p_team text, p_person text, p_kind text default 'member_added',
                               p_actor text default '900')
returns void language sql as $f$
  select erp.change_team_member(pg_temp.u(p_id), pg_temp.u(p_team), pg_temp.u(p_person), p_kind, pg_temp.u(p_actor), now())
$f$;

-- A conversation between people: p_people is a comma-separated list of id tails.
create function pg_temp.to_people(p_conv text, p_msg text, p_people text, p_actor text default '904',
                                  p_facility text default null, p_subject text default 'Testing')
returns void language sql as $f$
  select erp.start_conversation(pg_temp.u(p_conv), pg_temp.u(p_msg), 'people', null,
                                (select array_agg(pg_temp.u(x)) from unnest(string_to_array(p_people, ',')) x),
                                p_subject, 'Synthetic: testing.', pg_temp.u(p_actor),
                                case when p_facility is null then null else pg_temp.u(p_facility) end, now())
$f$;

create function pg_temp.to_team(p_conv text, p_msg text, p_team text, p_actor text default '904',
                                p_facility text default null)
returns void language sql as $f$
  select erp.start_conversation(pg_temp.u(p_conv), pg_temp.u(p_msg), 'team', pg_temp.u(p_team), null,
                                'Testing', 'Synthetic: testing.', pg_temp.u(p_actor),
                                case when p_facility is null then null else pg_temp.u(p_facility) end, now())
$f$;

create function pg_temp.say(p_msg text, p_conv text, p_actor text, p_facility text default null,
                            p_body text default 'Synthetic: a reply.')
returns void language sql as $f$
  select erp.send_message(pg_temp.u(p_msg), pg_temp.u(p_conv), p_body, pg_temp.u(p_actor),
                          case when p_facility is null then null else pg_temp.u(p_facility) end, now())
$f$;

-- How many unread messages a person has, read where they work.
create function pg_temp.unread(p_actor text, p_facility text default null) returns bigint language sql as $f$
  select (erp.my_conversations(pg_temp.u(p_actor), case when p_facility is null then null else pg_temp.u(p_facility) end,
                               null, 100) ->> 'unread')::bigint
$f$;

-- The subjects of a person's conversations, newest first.
create function pg_temp.subjects(p_actor text, p_facility text default null) returns text language sql as $f$
  select string_agg(c ->> 'subject', ',' order by o)
    from jsonb_array_elements(erp.my_conversations(pg_temp.u(p_actor),
           case when p_facility is null then null else pg_temp.u(p_facility) end, null, 100) -> 'conversations')
         with ordinality as x(c, o)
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

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('erp', 'team_decision', 'erp.team_decision exists');
select has_table('erp', 'team', 'erp.team exists');
select has_table('erp', 'team_member', 'erp.team_member exists');
select has_table('erp', 'conversation', 'erp.conversation exists');
select has_table('erp', 'message', 'erp.message exists');
select has_table('erp', 'conversation_read', 'erp.conversation_read exists');
select is((select count(*)::int from erp.capability where capability_key in ('people.teams', 'people.messages')), 2,
  'both capabilities are registered');

-- ---------------------------------------------------------------------------
-- Teams (T1): people.teams write, organisation-wide
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select t.name_en || '/' || t.status || '/' || t.as_of_decision_id from erp.team t where t.team_id = pg_temp.u('0e9001')$$,
                        $$select pg_temp.team('0e9002', '0e9001', '  Kitchen  ', 'المطبخ')$$),
  'Kitchen/active/01936f00-0000-7000-8000-0000000e9002', 'a team is made, its names trimmed, stamped with its decision');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', 'Kitchen', 'المطبخ', '904')$$),
  '23001 -', 'CONTROL: the warehouse manager holds no write on teams, and makes none');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', 'warehouse', 'مستودع آخر')$$),
  '23505 team_name_is_taken', 'two active teams never share a name, whatever its case');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', 'Another', 'المستودع')$$),
  '23505 team_name_is_taken', 'nor an Arabic name');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', '', 'المطبخ')$$),
  '23514 team_decision_names_are_short', 'a team is named in both languages');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', 'Kitchen', 'المطبخ')$$,
                          $$select pg_temp.team('0e9002', '0e9003', 'Kitchen 2', 'المطبخ ٢')$$),
  '23505 team_decision_pkey', 'a decision sent again is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.team('0e9002', '0e9001', 'Kitchen', 'المطبخ')$$,
                          $$select pg_temp.team('0e9003', '0e9001', 'Kitchen 2', 'المطبخ ٢')$$),
  '23505 team_created_once', 'a team is made once');
select is(pg_temp.refusal($$select erp.rename_team(pg_temp.u('0e9004'), pg_temp.u('0e9910'), 'Warehouse', 'المستودع', pg_temp.u('900'), now())$$),
  '23001 team_unchanged', 'a rename that changes nothing is refused by name');
select is(pg_temp.after($$select t.name_en || '/' || t.as_of_decision_id from erp.team t where t.team_id = pg_temp.u('0e9910')$$,
                        $$select erp.rename_team(pg_temp.u('0e9004'), pg_temp.u('0e9910'), 'Stores', 'المخازن', pg_temp.u('900'), now())$$),
  'Stores/01936f00-0000-7000-8000-0000000e9004', 'a team is renamed');
select is(pg_temp.after($$select count(*)::text from erp.team_member m where m.team_id = pg_temp.u('0e9910') and m.status = 'member'$$,
                        $$select pg_temp.member('0e9005', '0e9910', '901')$$),
  '3', 'a member is added');
select is(pg_temp.refusal($$select pg_temp.member('0e9005', '0e9910', '904')$$),
  '23001 team_unchanged', 'someone already in it is not added twice');
select is(pg_temp.refusal($$select pg_temp.member('0e9005', '0e9910', '905')$$),
  '23001 team_member_is_active', 'a suspended person is not added');
select is(pg_temp.refusal($$select pg_temp.member('0e9005', '0e9910', '901', 'member_removed')$$),
  '23001 team_unchanged', 'someone not in it is not removed');
select is(pg_temp.after($$select m.status || '/' || m.as_of_decision_id from erp.team_member m where m.team_id = pg_temp.u('0e9910') and m.person_id = pg_temp.u('904')$$,
                        $$select pg_temp.member('0e9005', '0e9910', '904', 'member_removed')$$),
  'removed/01936f00-0000-7000-8000-0000000e9005', 'a member is removed, never deleted, stamped with the decision');
select is(pg_temp.refusal($$select erp.retire_team(pg_temp.u('0e9006'), pg_temp.u('0e9910'), pg_temp.u('900'), now())$$,
                          $$select pg_temp.member('0e9007', '0e9910', '901')$$),
  '23001 team_is_retired', 'a retired team takes no member');
select is(pg_temp.refusal($$select erp.retire_team(pg_temp.u('0e9006'), pg_temp.u('0e9910'), pg_temp.u('900'), now())$$,
                          $$select pg_temp.team('0e9007', '0e9001', 'Warehouse', 'المستودع')$$),
  'none', 'and its name is free again');
select is(jsonb_array_length(erp.get_team(pg_temp.u('900'), pg_temp.u('0e9910')) -> 'members'), 2,
  'a team is read with its members');
select is(pg_temp.refusal($$select erp.teams(pg_temp.u('901'))$$),
  '23001 -', 'CONTROL: a cashier reads no teams');
select ok(jsonb_array_length(erp.team_people(pg_temp.u('900'))) >= 7, 'who a team may be given: every active person');
select is(pg_temp.refusal($$select erp.team_people(pg_temp.u('904'))$$),
  '23001 -', 'asked only of someone who changes teams');

-- ---------------------------------------------------------------------------
-- Starting a conversation (T2)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903', '901', '401')$$),
  'none', 'a cashier writes, from their branch, to a cashier at another branch');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903', '901')$$),
  '23001 -', 'CONTROL: and not organisation-wide, where they hold no role');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903,903', '901', '401')$$),
  '23514 conversation_people_named_once', 'a person is named once');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '901', '901', '401')$$),
  '23514 conversation_names_others', 'the sender names the others, never themselves');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '905', '901', '401')$$),
  '23001 conversation_person_is_active', 'a suspended person is written to by nobody');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903', '901', '401', '   ')$$),
  '23514 conversation_subject_is_short', 'a conversation has a subject');
select is(pg_temp.refusal($$select erp.start_conversation(pg_temp.u('0e9010'), pg_temp.u('0e9011'), 'people', null,
                                                           array[pg_temp.u('903')], 'Testing', repeat('x', 4001),
                                                           pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23514 message_body_is_stated', 'a message is at most 4,000 characters');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903', '901', '401')$$,
                          $$select pg_temp.to_people('0e9010', '0e9012', '903', '901', '401')$$),
  '23505 conversation_pkey', 'a conversation sent again is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.to_people('0e9010', '0e9011', '903', '901', '401')$$,
                          $$select pg_temp.to_people('0e9013', '0e9011', '903', '901', '401')$$),
  '23505 message_pkey', 'and a message too');
select is(pg_temp.refusal($$select erp.start_conversation(pg_temp.u('0e9010'), pg_temp.u('0e9011'), 'team', pg_temp.u('0e9910'),
                                                           array[pg_temp.u('903')], 'Testing', 'Synthetic.', pg_temp.u('901'),
                                                           pg_temp.u('401'), now())$$),
  '23514 conversation_names_its_team', 'a conversation to a team names nobody else');
select is(pg_temp.refusal($$select erp.retire_team(pg_temp.u('0e9014'), pg_temp.u('0e9910'), pg_temp.u('900'), now())$$,
                          $$select pg_temp.to_team('0e9010', '0e9011', '0e9910', '901', '401')$$),
  '23001 team_is_retired', 'nobody writes to a retired team');

-- ---------------------------------------------------------------------------
-- Who reads what
-- ---------------------------------------------------------------------------

select is(pg_temp.subjects('901', '401'), 'Delivery tomorrow', 'Cashier One reads the seed''s conversation');
select is(pg_temp.unread('901', '401'), 1::bigint, 'with one message unread');
select is(pg_temp.unread('904'), 0::bigint, 'and its writer has read what they wrote');
select is(pg_temp.subjects('903', '402'), null, 'CONTROL: Cashier Three is in no conversation');
select is(pg_temp.refusal($$select erp.get_conversation(pg_temp.u('903'), pg_temp.u('402'), pg_temp.u('0e9920'), null, 50)$$),
  'P0002 conversation_exists', 'and is answered as if it did not exist');
select is(pg_temp.refusal($$select pg_temp.say('0e9020', '0e9920', '903', '402')$$),
  'P0002 conversation_exists', 'and writes nothing in it');

select is(pg_temp.after($$select pg_temp.subjects('900') || '|' || coalesce(pg_temp.subjects('901', '401'), '')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$),
  'Testing|Delivery tomorrow',
  'a conversation to a team reaches its members, not others');
select is(pg_temp.after($$select pg_temp.subjects('903', '402')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$),
  'Testing', 'and whoever started it, who is not a member');
select is(pg_temp.after($$select pg_temp.subjects('901', '401')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$,
                        $$select pg_temp.member('0e9023', '0e9910', '901')$$),
  'Testing,Delivery tomorrow', 'someone who joins the team reads its conversations, history included');
select is(pg_temp.after($$select coalesce(pg_temp.subjects('904'), '')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$,
                        $$select pg_temp.member('0e9023', '0e9910', '904', 'member_removed')$$),
  'Delivery tomorrow', 'and someone who leaves it no longer does');
select is(pg_temp.after($$select pg_temp.unread('903', '402') || '/' || pg_temp.unread('900') || '/' || pg_temp.unread('904')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$,
                        $$select pg_temp.say('0e9024', '0e9021', '904')$$),
  '1/2/0', 'a reply is unread by the others and read by its sender');
select is(pg_temp.refusal($$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$,
                          $$select erp.retire_team(pg_temp.u('0e9025'), pg_temp.u('0e9910'), pg_temp.u('900'), now())$$,
                          $$select pg_temp.say('0e9024', '0e9021', '904')$$),
  '23001 team_is_retired', 'a retired team''s conversation takes no new message');
select is(pg_temp.after($$select pg_temp.subjects('904')$$,
                        $$select pg_temp.to_team('0e9021', '0e9022', '0e9910', '903', '402')$$,
                        $$select erp.retire_team(pg_temp.u('0e9025'), pg_temp.u('0e9910'), pg_temp.u('900'), now())$$),
  'Testing,Delivery tomorrow', 'and stays readable by its members');

-- ---------------------------------------------------------------------------
-- Read marks
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.unread('901', '401')::text$$,
                        $$select erp.mark_conversation_read(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9920'), pg_temp.u('0e9922'))$$),
  '0', 'a conversation is marked read up to a message');
select is(pg_temp.after($$select r.as_of_message_id::text from erp.conversation_read r
                           where r.conversation_id = pg_temp.u('0e9920') and r.person_id = pg_temp.u('901')$$,
                        $$select erp.mark_conversation_read(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9920'), pg_temp.u('0e9922'))$$,
                        $$select erp.mark_conversation_read(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9920'), pg_temp.u('0e9921'))$$),
  '01936f00-0000-7000-8000-0000000e9922', 'and a mark behind it leaves it where it is');
select is(pg_temp.refusal($$update erp.conversation_read set as_of_message_id = pg_temp.u('0e9921')
                             where conversation_id = pg_temp.u('0e9920') and person_id = pg_temp.u('904')$$),
  '23001 conversation_read_moves_forward', 'CONTROL: a read mark moves only forward, even for the owner');
select is(pg_temp.refusal($$select erp.mark_conversation_read(pg_temp.u('903'), pg_temp.u('402'), pg_temp.u('0e9920'), pg_temp.u('0e9922'))$$),
  'P0002 conversation_exists', 'nobody marks a conversation they may not read');

-- ---------------------------------------------------------------------------
-- Written once, binding the owner
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.message set body = 'changed' where message_id = pg_temp.u('0e9921')$$),
  '23001 -', 'CONTROL: a message is never edited');
select is(pg_temp.refusal($$delete from erp.message where message_id = pg_temp.u('0e9921')$$),
  '23001 -', 'nor deleted');
select is(pg_temp.refusal($$delete from erp.conversation_person where conversation_id = pg_temp.u('0e9920')$$),
  '23001 -', 'nor is who a conversation is between');
select is(pg_temp.refusal($$delete from erp.team_member where team_id = pg_temp.u('0e9910')$$),
  '23001 team_never_deleted', 'a member is never deleted');
select is(pg_temp.refusal($$update erp.team_decision set name_en = 'changed'$$),
  '23001 -', 'and the team log is append-only');

-- ---------------------------------------------------------------------------
-- A hidden capability answers nothing
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.decide_capability(pg_temp.u('0e9030'), 'people.messages', null, 'hidden', 'testing',
                                                          pg_temp.u('900'), 'administrator', now())$$,
                          $$select erp.my_conversations(pg_temp.u('900'), null, null, 50)$$),
  '23001 -', 'CONTROL: with messages hidden, nobody reads them, the administrator included');

select * from finish();
rollback;

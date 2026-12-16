-- pgTAP · requests: Wave 7, step 2
--
-- 0091 (ADR-0101). A request has one owner and a due day; its owner marks it done, its raiser
-- reopens or cancels it, either hands it on or moves its day (R1 as recommended). Only its raiser
-- and its owner read it. Refusals are asserted by the CONSTRAINT they name.
--
-- Every stateful case runs inside pg_temp.refusal() or pg_temp.after(), which roll back.
--
-- The seed (0092): request …0e9940, open, raised by the warehouse manager (…0904) for Cashier One
-- (…0901, whose role is held at branch …0401), due 2026-10-05, about the stock list.
--
-- Fixture ids are …0e91NN, a range no seed row and no other suite uses.

begin;
select plan(41);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.f(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else pg_temp.u(p) end
$f$;

create function pg_temp.today() returns date language sql stable as $f$ select erp.request_day(now()) $f$;

create function pg_temp.raise(p_id text, p_req text, p_owner text, p_actor text default '904',
                              p_facility text default null, p_due date default null, p_title text default 'Check the fridge')
returns void language sql as $f$
  select erp.raise_request(pg_temp.u(p_id), pg_temp.u(p_req), p_title, 'Synthetic: testing.', pg_temp.u(p_owner),
                           coalesce(p_due, pg_temp.today() + 2), 'stock', '#stock', pg_temp.u(p_actor), pg_temp.f(p_facility), now())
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
select has_table('erp', 'request_decision', 'erp.request_decision exists');
select has_table('erp', 'request', 'erp.request exists');
select is((select count(*)::int from erp.capability where capability_key = 'people.requests'), 1, 'people.requests is registered');
select is((select count(*)::int from erp.capability_decision where capability_key = 'people.requests' and decision_id <> pg_temp.u('0e9930')), 0,
  'and opened by no migration: hidden, as every capability ships');

-- Raising
select is(pg_temp.after($$select r.title || '/' || r.status || '/' || r.owner_id || '/' || (r.due_on = pg_temp.today() + 2)
                           from erp.request r where r.request_id = pg_temp.u('0e9101')$$,
                        $$select pg_temp.raise('0e9102', '0e9101', '901')$$),
  'Check the fridge/open/01936f00-0000-7000-8000-000000000901/true', 'a request is raised for one owner and a day');
select is(pg_temp.after($$select r.raised_by::text from erp.request r where r.request_id = pg_temp.u('0e9101')$$,
                        $$select pg_temp.raise('0e9102', '0e9101', '904', '901', '401')$$),
  pg_temp.u('901')::text, 'CONTROL: a branch worker raises from their branch, and is the raiser whatever is said');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '904', '901', null)$$),
  '23001 -', 'CONTROL: a branch worker is not asked organisation-wide, where they hold no role');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '905')$$),
  '23001 request_owner_is_active', 'a request is not given to a suspended person');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '901', '904', null, pg_temp.today() - 1)$$),
  '23514 request_due_is_ahead', 'CONTROL: a request is not due before the day it is raised');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '901', '904', null, null, '   ')$$),
  '23514 request_title_is_short', 'a request has a title');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '901')$$, $$select pg_temp.raise('0e9102', '0e9103', '901')$$),
  '23505 request_decision_pkey', 'CONTROL: a retry is answered as a retry, on the log''s key');
select is(pg_temp.refusal($$select pg_temp.raise('0e9102', '0e9101', '901')$$, $$select pg_temp.raise('0e9104', '0e9101', '901')$$),
  '23505 request_raised_once', 'a request is raised once');
select is(pg_temp.refusal($$select erp.raise_request(pg_temp.u('0e9102'), pg_temp.u('0e9101'), 'T', null, pg_temp.u('901'),
                               pg_temp.today(), null, '#stock', pg_temp.u('904'), null, now())$$),
  '23514 request_about_names_a_screen', 'a page is named with its menu entry');
select is(pg_temp.refusal($$select erp.raise_request(pg_temp.u('0e9102'), pg_temp.u('0e9101'), 'T', null, pg_temp.u('901'),
                               pg_temp.today(), 'stock', 'https://evil.example', pg_temp.u('904'), null, now())$$),
  '23514 request_about_path_is_a_page', 'CONTROL: a page is a console address, never a link elsewhere');
select is(pg_temp.after($$select coalesce(r.body, '(none)') || '/' || coalesce(r.about_screen, '-') from erp.request r where r.request_id = pg_temp.u('0e9101')$$,
                        $$select erp.raise_request(pg_temp.u('0e9102'), pg_temp.u('0e9101'), 'T', '   ', pg_temp.u('904'),
                               pg_temp.today(), null, null, pg_temp.u('904'), null, now())$$),
  '(none)/-', 'a request may be a note to oneself, with no words and no page');

-- Who reads it
select is((erp.get_request(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('0e9940')) ->> 'title'), 'Count the freezer (synthetic)',
  'its owner reads it, from their branch');
select is((erp.get_request(pg_temp.u('904'), null, pg_temp.u('0e9940')) -> 'history' -> 0 ->> 'kind'), 'raised',
  'its raiser reads it and its history');
select is(pg_temp.refusal($$select erp.get_request(pg_temp.u('907'), null, pg_temp.u('0e9940'))$$),
  'P0002 request_exists', 'CONTROL: anyone else is told it is missing');
select is(pg_temp.refusal($$select erp.get_request(pg_temp.u('900'), null, pg_temp.u('0e9940'))$$),
  'P0002 request_exists', 'CONTROL: the administrator too: a request is its two people''s');
select is(jsonb_array_length(erp.my_requests(pg_temp.u('901'), pg_temp.u('401'), false) -> 'mine'), 1, 'it is on its owner''s list');
select is(jsonb_array_length(erp.my_requests(pg_temp.u('904'), null, false) -> 'asked'), 1, 'and on its raiser''s, as asked');
select is((erp.my_requests(pg_temp.u('901'), pg_temp.u('401'), false) -> 'mine' -> 0 ->> 'late'), 'true',
  'an open request past its day is late');

-- Moving it
select is(pg_temp.after($$select r.owner_id::text from erp.request r where r.request_id = pg_temp.u('0e9940')$$,
                        $$select erp.reassign_request(pg_temp.u('0e9110'), pg_temp.u('0e9940'), pg_temp.u('902'), 'Away today', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  pg_temp.u('902')::text, 'its owner hands it on');
select is(pg_temp.refusal($$select erp.reassign_request(pg_temp.u('0e9110'), pg_temp.u('0e9940'), pg_temp.u('901'), null, pg_temp.u('904'), null, now())$$),
  '23001 request_unchanged', 'handing it to whoever owns it changes nothing');
select is(pg_temp.after($$select (r.due_on = pg_temp.today() + 7)::text from erp.request r where r.request_id = pg_temp.u('0e9940')$$,
                        $$select erp.change_request_due(pg_temp.u('0e9111'), pg_temp.u('0e9940'), pg_temp.today() + 7, pg_temp.u('904'), null, now())$$),
  'true', 'its raiser moves its day');
select is(pg_temp.refusal($$select erp.change_request_due(pg_temp.u('0e9111'), pg_temp.u('0e9940'), pg_temp.today() - 1, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23514 request_due_is_ahead', 'never into the past');

-- Done, reopened, cancelled (R1)
select is(pg_temp.refusal($$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), null, pg_temp.u('904'), null, now())$$),
  '23001 request_done_by_its_owner', 'CONTROL: the raiser does not mark it done for its owner');
select is(pg_temp.after($$select r.status from erp.request r where r.request_id = pg_temp.u('0e9940')$$,
                        $$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), '  Counted: 14 boxes ', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'done', 'its owner marks it done, and it is closed');
select is(pg_temp.after($$select d.reason from erp.request_decision d where d.decision_id = pg_temp.u('0e9112')$$,
                        $$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), '  Counted: 14 boxes ', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  'Counted: 14 boxes', 'with its note, trimmed');
select is(pg_temp.refusal($$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.reassign_request(pg_temp.u('0e9113'), pg_temp.u('0e9940'), pg_temp.u('902'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 request_is_open', 'a done request is not handed on');
select is(pg_temp.refusal($$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.reopen_request(pg_temp.u('0e9113'), pg_temp.u('0e9940'), 'Not all', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 request_decided_by_its_raiser', 'CONTROL: its owner does not reopen it');
select is(pg_temp.refusal($$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                          $$select erp.reopen_request(pg_temp.u('0e9113'), pg_temp.u('0e9940'), '  ', pg_temp.u('904'), null, now())$$),
  '23514 request_decision_reason_is_stated', 'a reopening states why');
select is(pg_temp.after($$select r.status || '/' || r.owner_id from erp.request r where r.request_id = pg_temp.u('0e9940')$$,
                        $$select erp.finish_request(pg_temp.u('0e9112'), pg_temp.u('0e9940'), null, pg_temp.u('901'), pg_temp.u('401'), now())$$,
                        $$select erp.reopen_request(pg_temp.u('0e9113'), pg_temp.u('0e9940'), 'The top shelf too', pg_temp.u('904'), null, now())$$),
  'open/' || pg_temp.u('901'), 'its raiser reopens it, and it keeps its owner');
select is(pg_temp.refusal($$select erp.reopen_request(pg_temp.u('0e9113'), pg_temp.u('0e9940'), 'Why', pg_temp.u('904'), null, now())$$),
  '23001 request_is_done', 'only a done request is reopened');
select is(pg_temp.refusal($$select erp.cancel_request(pg_temp.u('0e9114'), pg_temp.u('0e9940'), 'No longer needed', pg_temp.u('901'), pg_temp.u('401'), now())$$),
  '23001 request_decided_by_its_raiser', 'its owner does not cancel it');
select is(pg_temp.refusal($$select erp.cancel_request(pg_temp.u('0e9114'), pg_temp.u('0e9940'), 'No longer needed', pg_temp.u('904'), null, now())$$,
                          $$select erp.change_request_due(pg_temp.u('0e9115'), pg_temp.u('0e9940'), pg_temp.today() + 3, pg_temp.u('904'), null, now())$$),
  '23001 request_is_open', 'a cancelled request moves no more');
select is(pg_temp.refusal($$select erp.cancel_request(pg_temp.u('0e9114'), pg_temp.u('0e9940'), 'No longer needed', pg_temp.u('904'), null, now())$$,
                          $$update erp.request set status = 'open' where request_id = pg_temp.u('0e9940')$$),
  '23001 request_cancelled_is_final', 'CONTROL: and binds the owner too');

-- Guards
select is(pg_temp.refusal($$delete from erp.request where request_id = pg_temp.u('0e9940')$$),
  '23001 request_never_deleted', 'a request is never deleted');
select is(pg_temp.refusal($$update erp.request set title = 'Something else' where request_id = pg_temp.u('0e9940')$$),
  '23001 request_fixed', 'what was asked is written once');
select is(pg_temp.refusal($$delete from erp.request_decision$$), '23001 -', 'the log is append-only');
select is(pg_temp.refusal($$truncate erp.request$$), '23001 -', 'and the requests are never truncated');

select * from finish();
rollback;

-- pgTAP · messages and requests: review fixes (0093)
--
-- Closed requests are listed newest first, after the open ones, whatever their due days; a reply
-- asks whether its sender may read a team's conversation after the team's lock, so a removed
-- member is refused. The races themselves are db:check's, with two real sessions.
--
-- Fixture ids are …0e93NN, a range no seed row and no other suite uses.

begin;
select plan(5);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.refusal(p_sql text) returns text language plpgsql as $f$
declare
  v_state text;
  v_constraint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

-- The warehouse manager (…0904) writes two notes to self: A due in two days, B in nine. A is
-- done first, B after it. Newest first: B, A. By due day, as 0091 listed them: A, B.
select erp.raise_request(pg_temp.u('0e9301'), pg_temp.u('0e9311'), 'Note A', 'Synthetic.', pg_temp.u('904'),
                         erp.request_day(now()) + 2, null, null, pg_temp.u('904'), null, now());
select erp.raise_request(pg_temp.u('0e9302'), pg_temp.u('0e9312'), 'Note B', 'Synthetic.', pg_temp.u('904'),
                         erp.request_day(now()) + 9, null, null, pg_temp.u('904'), null, now());
select erp.finish_request(pg_temp.u('0e9303'), pg_temp.u('0e9311'), null, pg_temp.u('904'), null, now());
select erp.finish_request(pg_temp.u('0e9304'), pg_temp.u('0e9312'), null, pg_temp.u('904'), null, now());

select is((select array_agg(e->>'title' order by o)
             from jsonb_array_elements(erp.my_requests(pg_temp.u('904'), null, true)->'mine') with ordinality x(e, o)
            where e->>'status' <> 'open'),
          array['Note B', 'Note A'],
          'closed requests are listed newest first, whatever their due days');

select is((select count(*)::int from jsonb_array_elements(erp.my_requests(pg_temp.u('904'), null, false)->'mine') e
            where e->>'status' <> 'open'),
          0, 'without closed, no closed request is listed');

select ok((select coalesce(max(o) filter (where e->>'status' = 'open'), 0)
                  < coalesce(min(o) filter (where e->>'status' <> 'open'), 1000000)
             from jsonb_array_elements(erp.my_requests(pg_temp.u('904'), null, true)->'asked') with ordinality x(e, o)),
          'open requests come before closed ones');

-- A team conversation, then its member removed: their reply is refused as if it were not there.
select erp.start_conversation(pg_temp.u('0e9321'), pg_temp.u('0e9322'), 'team', pg_temp.u('0e9910'), null,
                              'Removal', 'Synthetic: before.', pg_temp.u('900'), null, now());
select is(pg_temp.refusal($$select erp.send_message(pg_temp.u('0e9323'), pg_temp.u('0e9321'), 'Synthetic: a member replies.',
                                                    pg_temp.u('904'), null, now())$$),
          'none', 'a member replies in their team''s conversation');
select erp.change_team_member(pg_temp.u('0e9324'), pg_temp.u('0e9910'), pg_temp.u('904'), 'member_removed',
                              pg_temp.u('900'), now());
select is(pg_temp.refusal($$select erp.send_message(pg_temp.u('0e9325'), pg_temp.u('0e9321'), 'Synthetic: after removal.',
                                                    pg_temp.u('904'), null, now())$$),
          'P0002 conversation_exists', 'a removed member''s reply is refused as a missing conversation');

select * from finish();
rollback;

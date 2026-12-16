-- 0093 · Messages and requests: review fixes to 0090 and 0091
--
-- Requirements: SUP-005 · SUP-006 · IAM-006
-- ADR-0100 · ADR-0101 · invariants I-7
--
-- Three things found in review after 0090 and 0091 merged. Each function is made again whole;
-- nothing else changes, and every grant stands (CREATE OR REPLACE keeps a function's ACL).
--
-- 1. A REMOVED MEMBER SENDS NOTHING. 0090's send_message asked whether the sender may read the
--    conversation, then took the team's share lock. A removal held open under the team's lock
--    let a reply ask against the old membership, wait, and be sent once the removal committed,
--    by someone no longer in the team. The team's lock is now taken first and the question asked
--    after it, so a removal and a reply are one after the other.
--
-- 2. A READ MARK NEVER PASSES A MESSAGE NOT YET SEEN. A message's seq is drawn when it is
--    inserted. Two replies at once in one conversation could commit out of order, N+1 before N,
--    and a reader who read N+1 moved their mark past N before N existed for them; N was then
--    never counted unread. Every message in a conversation is now written under the
--    conversation's lock, held to commit, so its seqs commit in order.
--
-- 3. CLOSED REQUESTS NEWEST FIRST. 0091's my_requests sorted closed requests by due day, oldest
--    first, and cut both kinds at 200 together, so a request closed today could fall off the list
--    once a person had 200 older ones. Open requests are now listed by due day, at most 200, and
--    closed ones by the decision that closed them, newest first, at most 200 more.

-- 2. Every message is written under its conversation's lock.
create or replace function erp.write_message(
  p_message_id      uuid,
  p_conversation_id uuid,
  p_sender_id       uuid,
  p_body            text,
  p_sent_at         timestamptz
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.conversation:' || p_conversation_id::text, 0));
  insert into erp.message (message_id, conversation_id, sender_id, body, sent_at)
  values (p_message_id, p_conversation_id, p_sender_id, btrim(p_body), p_sent_at);
  insert into erp.conversation_read (conversation_id, person_id, as_of_message_id)
  values (p_conversation_id, p_sender_id, p_message_id)
  on conflict (conversation_id, person_id) do update
    set as_of_message_id = excluded.as_of_message_id, updated_at = now();
end;
$$;

-- 1. A reply, in a conversation the sender may read, asked after the team's lock.
create or replace function erp.send_message(
  p_message_id      uuid,
  p_conversation_id uuid,
  p_body            text,
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_sent_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.conversation;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'write', p_facility_id);
  perform erp.assert_message_is_new(p_message_id);
  perform erp.assert_message_body(p_body);

  select x.* into c from erp.conversation x where x.conversation_id = p_conversation_id;
  if found and c.kind = 'team' then
    perform 1 from erp.team t where t.team_id = c.team_id for share;
  end if;
  if not found or not erp.conversation_is_open_to(p_actor_id, p_conversation_id) then
    raise exception 'no conversation %', p_conversation_id
      using errcode = 'no_data_found', constraint = 'conversation_exists';
  end if;
  if c.kind = 'team'
     and (select t.status from erp.team t where t.team_id = c.team_id) = 'retired' then
    raise exception 'the team is retired: its conversations take no new message'
      using errcode = 'restrict_violation', constraint = 'team_is_retired';
  end if;

  perform erp.write_message(p_message_id, p_conversation_id, p_actor_id, p_body, p_sent_at);
end;
$$;

-- 3. A person's requests: open ones first by due day, then closed ones newest first, at most 200
-- of each in each list.
create or replace function erp.my_requests(p_actor_id uuid, p_facility_id uuid, p_closed boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today date := erp.request_day(now());
begin
  perform erp.assert_permitted(p_actor_id, 'people.requests', 'read', p_facility_id);
  if p_closed is null then
    raise exception 'say whether closed requests are listed'
      using errcode = 'not_null_violation', constraint = 'request_list_is_stated';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'mine', erp.request_list(p_actor_id, true, p_closed, v_today),
    'asked', erp.request_list(p_actor_id, false, p_closed, v_today));
end;
$$;

-- One of my_requests' two lists: those the person owns, or those they raised.
create or replace function erp.request_list(p_person_id uuid, p_owned boolean, p_closed boolean, p_today date)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_agg(erp.request_row(x.r, p_today) order by x.closed, x.n), '[]'::jsonb)
  from (
    (select r, false as closed,
            row_number() over (order by r.due_on, r.raised_at, r.request_id) as n
       from erp.request r
      where (case when p_owned then r.owner_id else r.raised_by end) = p_person_id and r.status = 'open'
      order by r.due_on, r.raised_at, r.request_id
      limit 200)
    union all
    (select r, true, row_number() over (order by d.seq desc)
       from erp.request r
       join erp.request_decision d on d.decision_id = r.as_of_decision_id
      where p_closed and (case when p_owned then r.owner_id else r.raised_by end) = p_person_id
        and r.status <> 'open'
      order by d.seq desc
      limit 200)
  ) x
$$;

revoke execute on function erp.request_list(uuid, boolean, boolean, date) from public;

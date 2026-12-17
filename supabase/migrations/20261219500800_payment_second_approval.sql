-- 0308 · A second approval for large payments
--
-- Requirements: FIN-009 · PRC-004
-- ADR-0308 (proposed) · ADR-0061 · ADR-0305 · the Spicy Meal merge plan, Phase E · owner answer Q4
--
-- The Spicy Meal ERP lets its administrator set an amount above which a payment the CFO has
-- approved also needs the administrator's approval before it is paid. Empty means no second
-- approval. So that a large payment cannot slip under the limit by being split, the limit is
-- compared with everything requested for the same supplier in the 7 days before, the request
-- itself included. The owner chose his rules where the two systems differ (Q4, 2026-12-17).
--
-- HOW IT IS KEPT
--   erp.payment_second_approval_limit_decision  the limit, set or switched off, against the last
--                                               decision read; the latest one is in force.
--   erp.payment_second_approval_decision        per approval: 'needed' (written by a trigger in
--                                               the CFO's approval, the decision's own id), then
--                                               'given' or 'refused' by someone else.
-- Both are logs: written once, never changed or deleted.
--
-- WHAT IT HOLDS BACK
--   A request whose approval needs a second approval is not marked paid, and takes no part
--   (0305), until it is given. Refused, it stays held: its raiser cancels it (0051). Nothing
--   else in 0051 or 0305 is changed: two triggers before their writes ask.
--
-- WHO
--   A new capability, finance.payment_second_approval: approve gives or refuses, write sets the
--   limit, held by the administrator. It is registered hidden, as every capability is, and while
--   it is hidden no limit can be set, so nothing needs a second approval.

-- ---------------------------------------------------------------------------
-- The limit
-- ---------------------------------------------------------------------------

create table erp.payment_second_approval_limit_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity
                                     constraint payment_second_approval_limit_decision_seq_key unique,
  -- null: no second approval.
  limit_minor          bigint      constraint payment_second_approval_limit_is_minor_units
                                     check (limit_minor is null or limit_minor between 1 and 2000000000000000),
  expected_decision_id uuid,
  reason               text        constraint payment_second_approval_limit_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint payment_second_approval_limit_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now()
);

comment on table erp.payment_second_approval_limit_decision is
  'ADR-0308. The amount above which an approved payment also needs a second approval; null switches it off. The latest decision is in force. Written once.';

create table erp.payment_second_approval_decision (
  -- 'needed': the CFO's approval decision itself. 'given' or 'refused': minted by the console.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity
                                     constraint payment_second_approval_decision_seq_key unique,
  kind                 text        not null constraint payment_second_approval_kind_is_known
                                     check (kind in ('needed', 'given', 'refused')),
  payment_request_id   uuid        not null constraint payment_second_approval_request_exists
                                     references erp.payment_request (payment_request_id) on delete no action,
  -- The approval it is about: a 0051 request_approved decision of this request.
  approval_decision_id uuid        not null,
  approval_kind        text        not null default 'request_approved'
    constraint payment_second_approval_of_an_approval check (approval_kind = 'request_approved'),
  -- On 'needed' alone: the limit in force and what it was compared with.
  limit_decision_id    uuid        constraint payment_second_approval_limit_exists
                                     references erp.payment_second_approval_limit_decision (decision_id) on delete no action,
  limit_minor          bigint,
  total_minor          bigint,
  reason               text        constraint payment_second_approval_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint payment_second_approval_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint payment_second_approval_about_its_approval foreign key (approval_decision_id, payment_request_id, approval_kind)
    references erp.payment_request_decision (decision_id, payment_request_id, kind),
  constraint payment_second_approval_shape check (
    case kind
      when 'needed' then decision_id = approval_decision_id and limit_decision_id is not null
                         and limit_minor is not null and total_minor > limit_minor
      when 'refused' then limit_decision_id is null and limit_minor is null and total_minor is null and reason is not null
      else limit_decision_id is null and limit_minor is null and total_minor is null
    end)
);

create unique index payment_second_approval_answered_once on erp.payment_second_approval_decision (approval_decision_id)
  where kind in ('given', 'refused');
create index payment_second_approval_request_idx on erp.payment_second_approval_decision (payment_request_id, seq);

comment on table erp.payment_second_approval_decision is
  'ADR-0308. A payment approval that needs a second approval, and its answer — given or refused — by someone who neither raised nor approved the request. Written once.';

create or replace function erp.payment_second_approval_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'A limit is changed by a new decision; a second approval is answered once.';
end;
$$;

create trigger payment_second_approval_limit_decision_append_only
  before update or delete or truncate on erp.payment_second_approval_limit_decision
  for each statement execute function erp.payment_second_approval_is_append_only();
create trigger payment_second_approval_decision_append_only
  before update or delete or truncate on erp.payment_second_approval_decision
  for each statement execute function erp.payment_second_approval_is_append_only();

-- The limit in force: the latest decision, or none.
create or replace function erp.payment_second_approval_limit_now()
returns table (decision_id uuid, limit_minor bigint)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.decision_id, d.limit_minor
    from erp.payment_second_approval_limit_decision d
   order by d.seq desc
   limit 1;
$$;

-- Where a request stands: 'none', 'waiting', 'given' or 'refused', for its latest approval.
create or replace function erp.payment_second_approval_state(p_payment_request_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  with approval as (
    select d.decision_id from erp.payment_request_decision d
     where d.payment_request_id = p_payment_request_id and d.kind = 'request_approved'
     order by d.seq desc limit 1
  )
  select case
           when not exists (select 1 from erp.payment_second_approval_decision s, approval a
                             where s.approval_decision_id = a.decision_id and s.kind = 'needed') then 'none'
           else coalesce((select s.kind from erp.payment_second_approval_decision s, approval a
                           where s.approval_decision_id = a.decision_id and s.kind in ('given', 'refused')), 'waiting')
         end;
$$;

-- ---------------------------------------------------------------------------
-- The approval asks; paying waits
-- ---------------------------------------------------------------------------

-- In the CFO's approval: above the limit, counting the same supplier's requests of the 7 days
-- before that still stand (waiting, approved or paid), the approval needs a second.
create or replace function erp.payment_second_approval_on_approval()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_limit record;
  v_request erp.payment_request;
  v_total bigint;
begin
  if new.kind <> 'request_approved' then
    return null;
  end if;
  select * into v_limit from erp.payment_second_approval_limit_now();
  if v_limit.decision_id is null or v_limit.limit_minor is null then
    return null;
  end if;
  select * into v_request from erp.payment_request r where r.payment_request_id = new.payment_request_id;
  select v_request.amount_minor + coalesce(sum(r.amount_minor), 0) into v_total
    from erp.payment_request r
   where r.supplier_id = v_request.supplier_id
     and r.payment_request_id <> v_request.payment_request_id
     and r.state in ('requested', 'approved', 'paid')
     and r.requested_at >= new.decided_at - interval '7 days';
  if v_total > v_limit.limit_minor then
    insert into erp.payment_second_approval_decision (
      decision_id, kind, payment_request_id, approval_decision_id, limit_decision_id, limit_minor, total_minor,
      reason, actor_id, decided_at)
    values (new.decision_id, 'needed', new.payment_request_id, new.decision_id, v_limit.decision_id, v_limit.limit_minor,
            v_total, null, new.actor_id, new.decided_at);
  end if;
  return null;
end;
$$;

create trigger payment_second_approval_on_approval
  after insert on erp.payment_request_decision
  for each row execute function erp.payment_second_approval_on_approval();

-- Before a payment is marked paid, or a part recorded: not while its second approval waits or
-- was refused.
create or replace function erp.payment_second_approval_before_paying()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_state text;
begin
  -- On the decision log only a paid decision is asked; payment_part has no kind to read.
  if tg_table_name = 'payment_request_decision' then
    if new.kind <> 'request_paid' then
      return new;
    end if;
  end if;
  v_state := erp.payment_second_approval_state(new.payment_request_id);
  if v_state = 'waiting' then
    raise exception 'payment request % waits for its second approval', new.payment_request_id
      using errcode = 'restrict_violation', constraint = 'payment_second_approval_waiting',
            hint = 'It is above the limit for a second approval; it is paid once that is given.';
  elsif v_state = 'refused' then
    raise exception 'payment request %''s second approval was refused', new.payment_request_id
      using errcode = 'restrict_violation', constraint = 'payment_second_approval_refused',
            hint = 'Its raiser cancels it, and raises it again if it is still owed.';
  end if;
  return new;
end;
$$;

create trigger payment_second_approval_before_paid
  before insert on erp.payment_request_decision
  for each row execute function erp.payment_second_approval_before_paying();
create trigger payment_second_approval_before_part
  before insert on erp.payment_part
  for each row execute function erp.payment_second_approval_before_paying();

-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

-- Sets the limit, or switches it off with null, against the latest decision read (null where
-- none was ever made).
create or replace function erp.set_payment_second_approval_limit(
  p_decision_id uuid, p_limit_minor bigint, p_expected_decision_id uuid, p_reason text, p_actor_id uuid,
  p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_second_approval', 'write', null);
  if p_decision_id is null then
    raise exception 'a decision needs its id' using errcode = 'not_null_violation',
      constraint = 'payment_second_approval_limit_decision_pkey';
  end if;
  if p_limit_minor is not null and (p_limit_minor < 1 or p_limit_minor > 2000000000000000) then
    raise exception 'a limit is a whole number of halalas more than nothing' using errcode = 'check_violation',
      constraint = 'payment_second_approval_limit_is_minor_units';
  end if;
  -- One limit: every setting waits for the one before it.
  perform pg_advisory_xact_lock(hashtext('erp.payment_second_approval_limit'));
  if exists (select 1 from erp.payment_second_approval_limit_decision d where d.decision_id = p_decision_id) then
    raise exception 'this limit was already set' using errcode = 'unique_violation',
      constraint = 'payment_second_approval_limit_decision_pkey';
  end if;
  select * into v_now from erp.payment_second_approval_limit_now();
  if v_now.decision_id is distinct from p_expected_decision_id then
    raise exception 'the limit changed since it was read' using errcode = 'restrict_violation',
      constraint = 'payment_second_approval_limit_stale';
  end if;
  if v_now.decision_id is not null and v_now.limit_minor is not distinct from p_limit_minor then
    raise exception 'the limit is already that' using errcode = 'restrict_violation',
      constraint = 'payment_second_approval_limit_unchanged';
  end if;
  insert into erp.payment_second_approval_limit_decision (decision_id, limit_minor, expected_decision_id, reason, actor_id, decided_at)
  values (p_decision_id, p_limit_minor, p_expected_decision_id, nullif(btrim(p_reason), ''), p_actor_id, p_decided_at);
end;
$$;

-- Gives or refuses the second approval of a request that waits for it. Never by whoever raised
-- the request or gave its first approval.
create or replace function erp.decide_payment_second_approval(
  p_decision_id uuid, p_payment_request_id uuid, p_kind text, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_request erp.payment_request;
  v_approval erp.payment_request_decision;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_second_approval', 'approve', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_decision_id is null then
    raise exception 'a decision needs its id' using errcode = 'not_null_violation',
      constraint = 'payment_second_approval_decision_pkey';
  end if;
  if p_kind is null or p_kind not in ('given', 'refused') then
    raise exception 'a second approval is given or refused' using errcode = 'check_violation',
      constraint = 'payment_second_approval_kind_is_known';
  end if;
  if p_kind = 'refused' and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'a refusal says why' using errcode = 'check_violation',
      constraint = 'payment_second_approval_reason_is_canonical';
  end if;
  -- Under the request's lock, as every decision about it is.
  select * into v_request from erp.payment_request r where r.payment_request_id = p_payment_request_id for update;
  if exists (select 1 from erp.payment_second_approval_decision s where s.decision_id = p_decision_id) then
    raise exception 'this second approval was already recorded' using errcode = 'unique_violation',
      constraint = 'payment_second_approval_decision_pkey';
  end if;
  if v_request.payment_request_id is null then
    raise exception 'no such payment request' using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  if v_request.state <> 'approved' or erp.payment_second_approval_state(p_payment_request_id) <> 'waiting' then
    raise exception 'payment request % is not waiting for a second approval', p_payment_request_id
      using errcode = 'restrict_violation', constraint = 'payment_second_approval_not_waiting';
  end if;
  select * into v_approval from erp.payment_request_decision d
   where d.payment_request_id = p_payment_request_id and d.kind = 'request_approved'
   order by d.seq desc limit 1;
  if p_actor_id = v_request.requested_by or p_actor_id = v_approval.actor_id then
    raise exception 'whoever raised or approved a payment does not give its second approval'
      using errcode = 'restrict_violation', constraint = 'payment_second_approval_self';
  end if;
  insert into erp.payment_second_approval_decision (
    decision_id, kind, payment_request_id, approval_decision_id, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, p_payment_request_id, v_approval.decision_id, nullif(btrim(p_reason), ''), p_actor_id,
          p_decided_at);
end;
$$;

-- The limit in force, for whoever reads payment requests.
create or replace function erp.payment_second_approval_limit(p_actor_id uuid)
returns table (decision_id uuid, limit_minor bigint, actor_id uuid, actor_name_en text, actor_name_ar text, decided_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  return query
  select d.decision_id, d.limit_minor, d.actor_id, p.full_name_en, p.full_name_ar, d.decided_at
    from erp.payment_second_approval_limit_decision d
    join erp.person p on p.person_id = d.actor_id
   order by d.seq desc
   limit 1;
end;
$$;

-- The requests whose second approval waits or was refused, and a request's own answer.
create or replace function erp.payment_second_approvals(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  payment_request_id uuid, state text, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  invoice_number text, amount_minor bigint, pay_by date, limit_minor bigint, total_minor bigint,
  approved_by uuid, approved_by_name_en text, approved_by_name_ar text, needed_at timestamptz,
  answered_by uuid, answered_by_name_en text, answered_by_name_ar text, answered_at timestamptz, reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  return query
  with latest as (
    select distinct on (d.payment_request_id) d.payment_request_id, d.decision_id
      from erp.payment_request_decision d
     where d.kind = 'request_approved'
       and (p_payment_request_id is null or d.payment_request_id = p_payment_request_id)
     order by d.payment_request_id, d.seq desc
  )
  select r.payment_request_id,
         coalesce(a.kind, 'waiting'),
         r.supplier_id, s.code::text, s.name_en, s.name_ar, i.number, r.amount_minor, r.pay_by,
         n.limit_minor, n.total_minor, n.actor_id, np.full_name_en, np.full_name_ar, n.decided_at,
         a.actor_id, ap.full_name_en, ap.full_name_ar, a.decided_at, a.reason
    from latest l
    join erp.payment_second_approval_decision n on n.decision_id = l.decision_id and n.kind = 'needed'
    join erp.payment_request r on r.payment_request_id = l.payment_request_id
    join erp.supplier s on s.supplier_id = r.supplier_id
    left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    join erp.person np on np.person_id = n.actor_id
    left join erp.payment_second_approval_decision a
      on a.approval_decision_id = l.decision_id and a.kind in ('given', 'refused')
    left join erp.person ap on ap.person_id = a.actor_id
   where p_payment_request_id is not null or (r.state = 'approved' and a.kind is distinct from 'given')
   order by n.decided_at, r.payment_request_id
   limit 500;
end;
$$;

comment on function erp.payment_second_approvals(uuid, uuid) is
  'With a request: its second approval, if its latest approval needed one. Without: every approved request whose second approval waits or was refused (ADR-0308).';

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden (F6)
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.payment_second_approval', 'Second approval of large payments', 'الموافقة الثانية على الدفعات الكبيرة',
   array['FIN-009', 'PRC-004', 'PRG-014'], false, timestamptz '2026-12-17 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'finance.payment_second_approval', 'read'),
  ('administrator', 'finance.payment_second_approval', 'write'),
  ('administrator', 'finance.payment_second_approval', 'approve');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;
revoke all on erp.payment_second_approval_limit_decision, erp.payment_second_approval_decision from public;

grant execute on function
  erp.set_payment_second_approval_limit(uuid, bigint, uuid, text, uuid, timestamptz),
  erp.decide_payment_second_approval(uuid, uuid, text, text, uuid, timestamptz),
  erp.payment_second_approval_limit(uuid),
  erp.payment_second_approvals(uuid, uuid)
to erp_app;

alter table erp.payment_second_approval_limit_decision enable row level security;
alter table erp.payment_second_approval_limit_decision force row level security;
create policy erp_read_all on erp.payment_second_approval_limit_decision for select to erp_read using (true);
alter table erp.payment_second_approval_decision enable row level security;
alter table erp.payment_second_approval_decision force row level security;
create policy erp_read_all on erp.payment_second_approval_decision for select to erp_read using (true);

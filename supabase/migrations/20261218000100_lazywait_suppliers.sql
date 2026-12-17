-- 0200 · Lazywait suppliers — the ERP's suppliers kept in step with Lazywait's supplier list each night
--
-- Requirements: PRC-005 · IAM-008 · SEC-008 · PRG-014
-- ADR-0005 · ADR-0120 · ADR-0121 · ADR-0140 (proposed) · invariants I-1, I-8
--
-- 0120 connects a brand to Lazywait's MCP server; 0160 keeps the ERP's people in step with its
-- staff list. The owner asked on 2026-12-17 for suppliers next, the way staff are kept: each night,
-- automatically (ADR-0140 S1). A supplier needs only a name and payment terms to be bought from, so
-- it can come in alone; what it supplies needs an item's unit and pack, which never change once
-- set, so that stays a person's to confirm (ADR-0140 S2, not here).
--
-- WHAT A NIGHT DOES, for each brand connected (the edge reads Lazywait's whole list of ACTIVE
-- suppliers first, and sends nothing if it could not read it whole):
--   a Lazywait supplier not yet linked is LINKED to the active ERP supplier of the same English or
--     Arabic name, or ADDED as a new supplier through 0016's own route, erp.create_supplier(),
--     under a code worked out from its Lazywait id (LW- and twelve letters or digits);
--   a linked supplier no longer on the list, and linked from no other brand, is RETIRED through
--     0016's erp.change_supplier_status(): orders already placed with it can still be received,
--     invoiced and paid;
--   a supplier this sync retired who is on the list again is REINSTATED. A supplier somebody
--     retired by hand stays as they left it.
-- Every step is recorded as by whoever connected Lazywait (0120's L1), so 0016 asks them for write
-- on suppliers, and a right taken away stops the sync.
--
-- What is not done, and why:
--   a supplier already in the ERP is never renamed, and its terms are never rewritten: the
--     supplier master is the administrator's (0016);
--   no contact detail crosses: a contact person, a phone or an e-mail is personal data the ERP keeps
--     only where 0016 can erase it, and Lazywait shares them only sometimes (SEC-008);
--   a supplier with no name at all, or whose name an ERP supplier already linked to another
--     Lazywait supplier holds, is SKIPPED and listed by line, never guessed at;
--   payment terms Lazywait did not state as whole days are taken as 30, the console's own
--     proposal, and the line says so;
--   a night that would retire more than half of the suppliers Lazywait keeps active is refused
--     whole and recorded failed (`too_many_leavers`), as 0160's is.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The syncs — append-only, one row per brand per night
-- ---------------------------------------------------------------------------

create table erp.lazywait_supplier_sync_log (
  -- UUIDv7, minted by the edge for each brand it syncs: the idempotency key.
  sync_id                uuid        primary key,
  seq                    bigint      generated always as identity constraint lazywait_supplier_sync_log_seq_key unique,
  brand_id               uuid        not null,
  connection_decision_id uuid        not null,
  outcome                text        not null
    constraint lazywait_supplier_sync_outcome_is_known check (outcome in ('synced', 'failed')),
  reason                 text
    constraint lazywait_supplier_sync_reason_is_known
    check (reason in ('signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable',
                      'too_many_suppliers', 'too_many_leavers', 'refused_by_suppliers')),
  -- How many suppliers Lazywait listed. What came of them is the sync's lines, counted when read.
  supplier_count         integer     not null constraint lazywait_supplier_sync_count_is_bounded
                                       check (supplier_count between 0 and 2000),
  actor_id               uuid        not null constraint lazywait_supplier_sync_log_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  started_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint lazywait_supplier_sync_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id),
  constraint lazywait_supplier_sync_shape check (
    case outcome when 'synced' then reason is null else reason is not null end),
  constraint lazywait_supplier_sync_of_brand unique (sync_id, brand_id)
);

comment on table erp.lazywait_supplier_sync_log is
  'Append-only record of every night''s supplier sync from Lazywait (ADR-0140): under which connection and how many suppliers Lazywait listed, or why it failed, in our words. What it did to which supplier is erp.lazywait_supplier_line_log.';

create index ix_lazywait_supplier_sync_log_brand on erp.lazywait_supplier_sync_log (brand_id, seq);

-- What each sync did to which supplier: one line per supplier it changed or skipped. Ids only.
create table erp.lazywait_supplier_line_log (
  sync_id              uuid        not null,
  line_no              integer     not null check (line_no between 1 and 4000),
  brand_id             uuid        not null,
  lazywait_supplier_id text        not null
    constraint lazywait_supplier_line_supplier_is_canonical check (lazywait_supplier_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  outcome              text        not null
    constraint lazywait_supplier_line_outcome_is_known
    check (outcome in ('added', 'linked', 'retired', 'reinstated', 'skipped')),
  reason               text
    constraint lazywait_supplier_line_reason_is_known
    check (reason in ('name_missing', 'name_taken', 'payment_terms_assumed')),
  supplier_id          uuid        constraint lazywait_supplier_line_supplier_exists
                                     references erp.supplier (supplier_id) on delete no action,
  -- The supplier decision the step made: 0016's own, on its own log.
  supplier_decision_id uuid        constraint lazywait_supplier_line_decision_exists
                                     references erp.supplier_decision (decision_id) on delete no action,
  recorded_at          timestamptz not null default now(),
  primary key (sync_id, line_no),
  constraint lazywait_supplier_line_of_its_sync foreign key (sync_id, brand_id)
    references erp.lazywait_supplier_sync_log (sync_id, brand_id),
  constraint lazywait_supplier_line_shape check (
    case outcome
      when 'added'   then reason is distinct from 'name_missing' and reason is distinct from 'name_taken'
                          and supplier_id is not null and supplier_decision_id is not null
      when 'linked'  then reason is null and supplier_id is not null and supplier_decision_id is null
      when 'skipped' then reason in ('name_missing', 'name_taken') and supplier_decision_id is null
      else reason is null and supplier_id is not null and supplier_decision_id is not null
    end)
);

comment on table erp.lazywait_supplier_line_log is
  'Append-only record of what each supplier sync did to which supplier (ADR-0140): the Lazywait supplier, the ERP supplier and the supplier decision it made, or why it skipped it. Ids only: names stay on erp.supplier.';

create index ix_lazywait_supplier_line_supplier on erp.lazywait_supplier_line_log (supplier_id) where supplier_id is not null;

-- A Lazywait supplier and the ERP supplier it is, linked once, for good.
create table erp.lazywait_supplier (
  brand_id             uuid        not null,
  lazywait_supplier_id text        not null
    constraint lazywait_supplier_id_is_canonical check (lazywait_supplier_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  supplier_id          uuid        not null constraint lazywait_supplier_supplier_exists
                                     references erp.supplier (supplier_id) on delete no action,
  -- I-8: the sync that linked it.
  as_of_sync_id        uuid        not null constraint lazywait_supplier_stamp_exists
                                     references erp.lazywait_supplier_sync_log (sync_id) on delete no action,
  primary key (brand_id, lazywait_supplier_id),
  constraint lazywait_supplier_once_per_brand unique (brand_id, supplier_id),
  constraint lazywait_supplier_linked_by_a_sync foreign key (as_of_sync_id, brand_id)
    references erp.lazywait_supplier_sync_log (sync_id, brand_id)
);

comment on table erp.lazywait_supplier is
  'Which ERP supplier each Lazywait supplier is (ADR-0140), linked by the sync named, once and for good: a supplier is retired, never deleted (0016), so neither is the link.';

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner included
-- ---------------------------------------------------------------------------

create trigger lazywait_supplier_sync_log_append_only
  before update or delete or truncate on erp.lazywait_supplier_sync_log
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_supplier_line_log_append_only
  before update or delete or truncate on erp.lazywait_supplier_line_log
  for each statement execute function erp.lazywait_log_is_append_only();

create or replace function erp.lazywait_supplier_is_kept()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a Lazywait supplier''s link to an ERP supplier is written once and kept (ADR-0140): % denied', tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger lazywait_supplier_is_kept
  before update or delete on erp.lazywait_supplier
  for each row execute function erp.lazywait_supplier_is_kept();
create trigger lazywait_supplier_never_truncated
  before truncate on erp.lazywait_supplier
  for each statement execute function erp.lazywait_supplier_is_kept();

-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_lazywait_supplier_sync_is_new(p_sync_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from erp.lazywait_supplier_sync_log s where s.sync_id = p_sync_id) then
    raise exception 'this Lazywait supplier sync is already recorded'
      using errcode = 'unique_violation', constraint = 'lazywait_supplier_sync_log_pkey';
  end if;
end;
$$;

-- The supplier decision a sync's line makes, worked out from the sync and the line, so the same
-- line names the same decision; the supplier a Lazywait supplier becomes; and its code.
create or replace function erp.lazywait_supplier_decision_id(p_sync_id uuid, p_line_no integer)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.lazywait_supplier_decision:' || p_sync_id::text || ':' || p_line_no::text)::uuid;
$$;

create or replace function erp.lazywait_supplier_erp_id(p_brand_id uuid, p_lazywait_supplier_id text)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.lazywait_supplier:' || p_brand_id::text || ':' || p_lazywait_supplier_id)::uuid;
$$;

-- 'LW-' and twelve upper-case hexadecimal digits: within 0016's code pattern, and the same code
-- for the same Lazywait supplier of the same brand, every time.
create or replace function erp.lazywait_supplier_code(p_brand_id uuid, p_lazywait_supplier_id text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select 'LW-' || upper(substr(md5('erp.lazywait_supplier_code:' || p_brand_id::text || ':' || p_lazywait_supplier_id), 1, 12));
$$;

-- A brand's active suppliers, as Lazywait listed them whole, brought into the ERP as by the
-- connection's actor. p_suppliers is every active supplier Lazywait listed:
--   [{"lazywait_supplier_id": text, "name_en": text | null, "name_ar": text | null,
--     "payment_terms_days": integer | null}]
-- Answers {"outcome": "synced", "added": n, "linked": n, "retired": n, "reinstated": n, "skipped": n}.
create or replace function erp.sync_lazywait_suppliers(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_suppliers              jsonb,
  p_started_at             timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c            erp.lazywait_connection;
  v_bad        record;
  r            record;
  v_line       integer := 0;
  v_en         text;
  v_ar         text;
  v_terms      integer;
  v_supplier   uuid;
  v_decision   uuid;
  v_status     text;
  v_active     integer;
  v_leaving    integer;
  v_added      integer := 0;
  v_linked     integer := 0;
  v_retired    integer := 0;
  v_reinstated integer := 0;
  v_skipped    integer := 0;
  v_reason     text;
  v_seen       text[];
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_permitted(c.connected_by, 'procurement.suppliers', 'write', null);
  perform erp.assert_lazywait_supplier_sync_is_new(p_sync_id);

  if p_suppliers is null or jsonb_typeof(p_suppliers) <> 'array' or jsonb_array_length(p_suppliers) > 2000 then
    raise exception 'a supplier sync lists Lazywait''s active suppliers, 0 to 2000 of them'
      using errcode = 'check_violation', constraint = 'lazywait_suppliers_are_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_suppliers) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or coalesce(jsonb_typeof(x.v -> 'lazywait_supplier_id'), '') <> 'string'
      or (x.v ->> 'lazywait_supplier_id') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(jsonb_typeof(x.v -> 'name_en'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'name_ar'), 'null') not in ('string', 'null')
      or length(coalesce(x.v ->> 'name_en', '')) > 160
      or length(coalesce(x.v ->> 'name_ar', '')) > 160
      or coalesce(jsonb_typeof(x.v -> 'payment_terms_days'), 'null') not in ('number', 'null')
      or (jsonb_typeof(x.v -> 'payment_terms_days') = 'number'
          and ((x.v ->> 'payment_terms_days') !~ '^[0-9]{1,3}$' or (x.v ->> 'payment_terms_days')::integer > 365))
   order by x.n limit 1;
  if found then
    raise exception 'Lazywait supplier %: an id, two names, each text or null, and whole days of terms or null', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_suppliers_are_a_list';
  end if;
  if (select count(distinct x.v ->> 'lazywait_supplier_id') from jsonb_array_elements(p_suppliers) x(v))
     <> jsonb_array_length(p_suppliers) then
    raise exception 'a supplier sync lists each Lazywait supplier once'
      using errcode = 'check_violation', constraint = 'lazywait_suppliers_are_a_list';
  end if;

  select array_agg(x.v ->> 'lazywait_supplier_id') into v_seen from jsonb_array_elements(p_suppliers) x(v);
  v_seen := coalesce(v_seen, array[]::text[]);

  -- A list cut short must not retire the ERP's suppliers: more than half of the active linked
  -- suppliers at once is refused whole, and recorded so somebody looks.
  select count(*) filter (where s.status = 'active'),
         count(*) filter (where s.status = 'active' and not (l.lazywait_supplier_id = any (v_seen)))
    into v_active, v_leaving
    from erp.lazywait_supplier l
    join erp.supplier s on s.supplier_id = l.supplier_id
   where l.brand_id = p_brand_id
     and not exists (select 1 from erp.lazywait_supplier o where o.supplier_id = l.supplier_id and o.brand_id <> p_brand_id);
  if v_leaving > 0 and v_leaving * 2 > v_active then
    insert into erp.lazywait_supplier_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                                supplier_count, actor_id, started_at)
    values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', 'too_many_leavers',
            jsonb_array_length(p_suppliers), c.connected_by, p_started_at);
    return jsonb_build_object('outcome', 'failed', 'reason', 'too_many_leavers');
  end if;

  insert into erp.lazywait_supplier_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                              supplier_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'synced', null,
          jsonb_array_length(p_suppliers), c.connected_by, p_started_at);

  -- Those on the list: link or add the new, reinstate those a sync retired.
  for r in
    select x.n, x.v ->> 'lazywait_supplier_id' as lw_id,
           erp.normalise_label(x.v ->> 'name_en') as name_en, erp.normalise_label(x.v ->> 'name_ar') as name_ar,
           case when jsonb_typeof(x.v -> 'payment_terms_days') = 'number'
                then (x.v ->> 'payment_terms_days')::integer end as terms,
           l.supplier_id as linked
      from jsonb_array_elements(p_suppliers) with ordinality as x(v, n)
      left join erp.lazywait_supplier l
        on l.brand_id = p_brand_id and l.lazywait_supplier_id = x.v ->> 'lazywait_supplier_id'
     order by x.n
  loop
    if r.linked is not null then
      -- Back on the list: reinstated only if a sync retired it and nothing since.
      select s.as_of_decision_id into v_decision
        from erp.supplier s
        join erp.lazywait_supplier_line_log ll
          on ll.supplier_decision_id = s.as_of_decision_id and ll.outcome = 'retired'
       where s.supplier_id = r.linked and s.status = 'retired';
      if found then
        v_line := v_line + 1;
        begin
          perform erp.change_supplier_status(erp.lazywait_supplier_decision_id(p_sync_id, v_line), r.linked,
                                             v_decision, 'active', 'Back on Lazywait''s supplier list.',
                                             c.connected_by, p_started_at);
          insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                      reason, supplier_id, supplier_decision_id)
          values (p_sync_id, v_line, p_brand_id, r.lw_id, 'reinstated', null, r.linked,
                  erp.lazywait_supplier_decision_id(p_sync_id, v_line));
          v_reinstated := v_reinstated + 1;
        exception when unique_violation then
          -- 0016: another active supplier has taken its name meanwhile. Left retired, and listed.
          insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                      reason, supplier_id, supplier_decision_id)
          values (p_sync_id, v_line, p_brand_id, r.lw_id, 'skipped', 'name_taken', r.linked, null);
          v_skipped := v_skipped + 1;
        end;
      end if;
      continue;
    end if;

    v_en := coalesce(r.name_en, r.name_ar);
    v_ar := coalesce(r.name_ar, r.name_en);
    v_reason := null;
    v_supplier := null;
    if v_en is null then
      v_reason := 'name_missing';
    else
      -- The active supplier of the same name, English first: 0016 keeps each name to one.
      select s.supplier_id into v_supplier
        from erp.supplier s
       where s.status = 'active' and (lower(s.name_en) = lower(v_en) or s.name_ar = v_ar)
       order by (lower(s.name_en) = lower(v_en)) desc, s.code
       limit 1;
      if v_supplier is not null and exists (select 1 from erp.lazywait_supplier l
                                             where l.brand_id = p_brand_id and l.supplier_id = v_supplier) then
        v_reason := 'name_taken';
      end if;
    end if;

    v_line := v_line + 1;
    if v_reason is not null then
      insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                  reason, supplier_id, supplier_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'skipped', v_reason, v_supplier, null);
      v_skipped := v_skipped + 1;
    elsif v_supplier is not null then
      -- Already in the ERP under this name: linked as it is, nothing rewritten.
      insert into erp.lazywait_supplier (brand_id, lazywait_supplier_id, supplier_id, as_of_sync_id)
      values (p_brand_id, r.lw_id, v_supplier, p_sync_id);
      insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                  reason, supplier_id, supplier_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'linked', null, v_supplier, null);
      v_linked := v_linked + 1;
    else
      v_supplier := erp.lazywait_supplier_erp_id(p_brand_id, r.lw_id);
      v_decision := erp.lazywait_supplier_decision_id(p_sync_id, v_line);
      v_terms := coalesce(r.terms, 30);
      perform erp.create_supplier(v_decision, v_supplier, erp.lazywait_supplier_code(p_brand_id, r.lw_id),
                                  v_en, v_ar, null, null, v_terms,
                                  'Added from Lazywait''s supplier list.', c.connected_by, p_started_at);
      insert into erp.lazywait_supplier (brand_id, lazywait_supplier_id, supplier_id, as_of_sync_id)
      values (p_brand_id, r.lw_id, v_supplier, p_sync_id);
      insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                  reason, supplier_id, supplier_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'added',
              case when r.terms is null then 'payment_terms_assumed' end, v_supplier, v_decision);
      v_added := v_added + 1;
    end if;
  end loop;

  -- Those no longer on the list, and on no other brand's: retired. One another brand still buys
  -- from is that brand's to keep.
  for r in
    select l.lazywait_supplier_id as lw_id, l.supplier_id, s.as_of_decision_id
      from erp.lazywait_supplier l
      join erp.supplier s on s.supplier_id = l.supplier_id
     where l.brand_id = p_brand_id and s.status = 'active' and not (l.lazywait_supplier_id = any (v_seen))
       and not exists (select 1 from erp.lazywait_supplier o
                        where o.supplier_id = l.supplier_id and o.brand_id <> p_brand_id)
     order by l.lazywait_supplier_id collate "C"
  loop
    v_line := v_line + 1;
    v_decision := erp.lazywait_supplier_decision_id(p_sync_id, v_line);
    perform erp.change_supplier_status(v_decision, r.supplier_id, r.as_of_decision_id, 'retired',
                                       'No longer on Lazywait''s supplier list.', c.connected_by, p_started_at);
    insert into erp.lazywait_supplier_line_log (sync_id, line_no, brand_id, lazywait_supplier_id, outcome,
                                                reason, supplier_id, supplier_decision_id)
    values (p_sync_id, v_line, p_brand_id, r.lw_id, 'retired', null, r.supplier_id, v_decision);
    v_retired := v_retired + 1;
  end loop;

  return jsonb_build_object('outcome', 'synced', 'added', v_added, 'linked', v_linked, 'retired', v_retired,
                            'reinstated', v_reinstated, 'skipped', v_skipped);
end;
$$;

-- A sync that could not finish, recorded in our words, under the connection it ran under.
create or replace function erp.record_lazywait_supplier_failure(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_reason                 text,
  p_started_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_supplier_sync_is_new(p_sync_id);
  if p_reason is null or p_reason not in ('signed_out', 'lazywait_unreachable', 'lazywait_refused',
                                          'lazywait_answer_unreadable', 'too_many_suppliers',
                                          'refused_by_suppliers') then
    raise exception 'a failed supplier sync says why, in one of the edge''s words'
      using errcode = 'check_violation', constraint = 'lazywait_supplier_sync_reason_is_known';
  end if;
  insert into erp.lazywait_supplier_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                              supplier_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', p_reason, 0, c.connected_by, p_started_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — for whoever reads suppliers
-- ---------------------------------------------------------------------------

-- The syncs of a brand, newest first, paged by seq.
create or replace function erp.lazywait_supplier_syncs(p_actor_id uuid, p_brand_id uuid, p_before bigint, p_limit integer)
returns table (seq bigint, sync_id uuid, outcome text, reason text, supplier_count integer, added_count integer,
               linked_count integer, retired_count integer, reinstated_count integer,
               skipped_count integer, actor_id uuid, started_at timestamptz, recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', null);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 syncs'
      using errcode = 'check_violation', constraint = 'lazywait_supplier_syncs_page_is_bounded';
  end if;
  return query
  select s.seq, s.sync_id, s.outcome, s.reason, s.supplier_count,
         (select count(*)::integer from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id and l.outcome = 'added'),
         (select count(*)::integer from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id and l.outcome = 'linked'),
         (select count(*)::integer from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id and l.outcome = 'retired'),
         (select count(*)::integer from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id and l.outcome = 'reinstated'),
         (select count(*)::integer from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id and l.outcome = 'skipped'),
         s.actor_id, s.started_at, s.recorded_at
    from erp.lazywait_supplier_sync_log s
   where s.brand_id = p_brand_id and (p_before is null or s.seq < p_before)
   order by s.seq desc
   limit p_limit;
end;
$$;

-- What one sync did to which supplier, with the supplier's code and names as they stand now.
create or replace function erp.lazywait_supplier_lines(p_actor_id uuid, p_sync_id uuid)
returns table (line_no integer, lazywait_supplier_id text, outcome text, reason text, supplier_id uuid,
               code text, name_en text, name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', null);
  return query
  select l.line_no, l.lazywait_supplier_id, l.outcome, l.reason, l.supplier_id, s.code::text,
         s.name_en, s.name_ar
    from erp.lazywait_supplier_line_log l
    left join erp.supplier s on s.supplier_id = l.supplier_id
   where l.sync_id = p_sync_id
   order by l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.sync_lazywait_suppliers(uuid, uuid, uuid, jsonb, timestamptz),
  erp.record_lazywait_supplier_failure(uuid, uuid, uuid, text, timestamptz),
  erp.lazywait_supplier_syncs(uuid, uuid, bigint, integer),
  erp.lazywait_supplier_lines(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['lazywait_supplier_sync_log', 'lazywait_supplier_line_log', 'lazywait_supplier'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

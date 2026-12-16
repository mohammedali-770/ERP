-- 0071 · Branch stock, step 2a — the closing count
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-009 · PRG-014 · CAP-P04
-- ADR-0080 (proposed), its step 2 addendum · ADR-0029 D3 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md. A branch's business day ends at its closing time
-- (Q-06, 0070). Its staff count what is left after they close, and the count closes that day.
--
-- WHICH DAY A CLOSING COUNT CLOSES (W3-A, the owner's answer on 2026-12-16): the last day the
-- branch closed, automatically, if the count is entered within 6 hours after that closing
-- moment. Later than that it is refused (branch_closing_count_too_late). Nobody types a day or
-- a moment: the route reads the clock under the branch's closing lock, finds the last closing
-- moment by the closing time in force then, and posts the count AT that moment through 0070's
-- seam. A closing moment belongs to the day it closes (0070), so the count is dated that day,
-- and 0020's late-count rule (D3) counts it against the book as it stood then: a sale or a
-- waste recorded after the close falls in the next day and is not counted twice.
--
-- ONE CLOSING COUNT PER BRANCH AND DAY (branch_closing_count_taken), under an advisory lock on
-- the pair, so two staff entering one at once are answered by name. A correction is an ordinary
-- count or adjustment afterwards, which 0020 already dates and checks.
--
-- What it records is a count, kind 'count', in 0020's tables, as any other. This migration adds
-- only the log that says which counts closed which day, for usage between two counts (step 3)
-- and the scorecard (step 5) to read. Its name ends in _log, so db-check's append-only
-- discovery holds it with every other log.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table erp.branch_closing_count_log (
  decision_id  uuid        primary key,
  facility_id  uuid        not null,
  kind         text        not null default 'count'
    constraint branch_closing_count_is_a_count check (kind = 'count'),
  -- The day it closes, and the moment that day closed: the count's own occurred_at and
  -- business_date, bound to it by the key below.
  business_day date        not null,
  closes_at    timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint branch_closing_count_taken unique (facility_id, business_day),
  constraint branch_closing_count_is_its_count foreign key (decision_id, kind, facility_id, closes_at, business_day)
    references erp.stock_decision (decision_id, kind, facility_id, occurred_at, business_date)
);

comment on table erp.branch_closing_count_log is
  'Append-only: which count closed which business day at a branch (W3-A, ADR-0080 step 2). The count itself is 0020''s.';

create or replace function erp.branch_closing_count_log_is_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'A closing count stands. Correct the stock with a further count or adjustment.';
end;
$$;

create trigger branch_closing_count_log_append_only
  before update or delete or truncate on erp.branch_closing_count_log
  for each statement
  execute function erp.branch_closing_count_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The window
-- ---------------------------------------------------------------------------

-- How long after closing a closing count is taken (W3-A).
create or replace function erp.branch_closing_count_window()
returns interval
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select interval '6 hours'
$$;

-- The last business day a branch closed at or before a moment, and when it closed, by the
-- closing time in force at that closing moment. NULL when no closing time was in force then.
-- The day the moment is in is closed at its own closing moment; the one before it is the last
-- closed one, unless the moment IS a closing moment, which belongs to the day it closes.
create or replace function erp.branch_last_closed(p_facility_id uuid, p_at timestamptz)
returns table (business_day date, closes_at timestamptz)
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tz      text;
  v_closing time;
  v_day     date;
  v_closes  timestamptz;
  v_then    time;
begin
  select f.tz_name into v_tz from erp.facility f where f.facility_id = p_facility_id;
  v_closing := erp.branch_closing_at(p_facility_id, p_at);
  if v_tz is null or v_closing is null then
    return;
  end if;
  v_day := erp.branch_day_for(p_at, v_tz, v_closing);
  v_closes := erp.branch_day_closes_at(v_day, v_tz, v_closing);
  if v_closes > p_at then
    v_day := v_day - 1;
    v_closes := erp.branch_day_closes_at(v_day, v_tz, v_closing);
  end if;
  -- A closing time changed since that day closed: it closed by the one in force then. A change
  -- never moves the day the branch is in (0070), so one step back is enough.
  v_then := erp.branch_closing_at(p_facility_id, v_closes);
  if v_then is null then
    return;
  end if;
  if v_then <> v_closing then
    v_closes := erp.branch_day_closes_at(v_day, v_tz, v_then);
  end if;
  business_day := v_day;
  closes_at := v_closes;
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

-- A count of what is left after closing, at a branch, closing the last day it closed. The lines
-- are 0020's count lines; the day and the moment are never the caller's.
create or replace function erp.record_branch_closing_count(
  p_decision_id uuid,
  p_facility_id uuid,
  p_lines       jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f      erp.facility;
  v_now  timestamptz;
  v_day  date;
  v_at   timestamptz;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type <> 'branch' then
    raise exception 'facility % is a %: a closing count is a branch''s', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_is_a_branchs',
            hint = 'Record an ordinary count instead.';
  end if;

  -- 0070's closing lock, shared, so a change of closing time is before this or after it; then
  -- the clock, read after the lock as every stock route reads "now".
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.branch_closing:' || f.facility_id::text, 0));
  v_now := clock_timestamp();
  select l.business_day, l.closes_at into v_day, v_at from erp.branch_last_closed(f.facility_id, v_now) l;
  if v_day is null then
    raise exception 'branch % had no closing time when it last closed, so no day is there to close', f.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_time_unset',
            hint = 'Record an ordinary count. A closing count is taken after a day closed under a closing time.';
  end if;
  if v_now > v_at + erp.branch_closing_count_window() then
    raise exception 'business day % at % closed at %: a closing count is taken within % of closing',
      v_day, f.code, erp.stock_moment(v_at, f.tz_name), erp.branch_closing_count_window()
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_too_late',
            hint = 'Record an ordinary count instead; it is dated now.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.branch_closing_count:' || f.facility_id::text || ':' || v_day::text, 0));
  if exists (select 1 from erp.branch_closing_count_log c where c.facility_id = f.facility_id and c.business_day = v_day) then
    raise exception 'business day % at % already has its closing count', v_day, f.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_taken',
            hint = 'Correct it with an ordinary count or an adjustment.';
  end if;

  perform erp.post_stock(p_decision_id, 'count', f.facility_id, v_at, p_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);
  insert into erp.branch_closing_count_log (decision_id, facility_id, business_day, closes_at)
  values (p_decision_id, f.facility_id, v_day, v_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

-- At one branch: the last day it closed, when, until when a closing count is taken, and the
-- count that closed it, if any. No row when no closing time was in force when it last closed.
create or replace function erp.branch_closing_count_due(p_actor_id uuid, p_facility_id uuid)
returns table (business_day date, closes_at timestamptz, open_until timestamptz, decision_id uuid)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  return query
  select l.business_day, l.closes_at, l.closes_at + erp.branch_closing_count_window(), c.decision_id
    from erp.facility f
    cross join lateral erp.branch_last_closed(f.facility_id, now()) l
    left join erp.branch_closing_count_log c on c.facility_id = f.facility_id and c.business_day = l.business_day
   where f.facility_id = p_facility_id and f.facility_type = 'branch';
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_branch_closing_count(uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.branch_closing_count_due(uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the log, for reporting.

alter table erp.branch_closing_count_log enable row level security;
alter table erp.branch_closing_count_log force row level security;
create policy erp_read_all on erp.branch_closing_count_log for select to erp_read using (true);

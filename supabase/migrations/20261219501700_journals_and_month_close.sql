-- 0317 · The books, step 3 — manual journals, and a month closed by accounts
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0317 (proposed) · ADR-0313 · ADR-0314 · the Spicy Meal merge plan, Phase F3 · invariants I-6, I-7
--
-- The Spicy Meal ERP's manual journals and month-end lock, by his rules (owner Q4):
--
--   A JOURNAL is written by accounts (write on finance.ledger) and posted by the CFO (approve);
--   one written by someone who may post it is posted at once. A journal waiting is posted or
--   returned saying why by someone else who may post, or withdrawn by its writer. A posted
--   journal is never changed or deleted: it is reversed by a new journal, posted at once, on a
--   day the person reversing it states. Lines: 2 to 200, each a debit or a credit in whole
--   halalas, to an active account, optionally naming a branch, a supplier and a cost centre, and
--   they balance. Numbered JV-<year>-<0001> in the year of its day.
--
--   A MONTH CLOSED by accounts (write on finance.ledger) — the current month or earlier — takes
--   no journal dated in it; a journal waiting in it cannot be posted until it is reopened. A month
--   is reopened, saying why, by the same right. What the books book themselves for a day in a
--   closed month is booked on the first day of the next month still open, keeping the day it was
--   for (his "booked automatically on the next open day, as a correction"). Closing books first,
--   so the month holds what its records said when it was closed.
--
-- His lock also refuses stock and payables records dated in a closed month; here the lock is
-- the books' alone (ADR-0317, "not yet").

-- ---------------------------------------------------------------------------
-- Months
-- ---------------------------------------------------------------------------

create table erp.gl_period_decision (
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint gl_period_decision_seq_key unique,
  kind         text        not null constraint gl_period_decision_kind_is_known check (kind in ('month_closed', 'month_reopened')),
  month        date        not null constraint gl_period_month_is_a_first check (month = date_trunc('month', month)::date),
  reason       text        constraint gl_period_reason_is_canonical
                             check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id     uuid        not null constraint gl_period_actor_is_a_person references erp.person (person_id),
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint gl_period_reopened_says_why check (kind <> 'month_reopened' or reason is not null)
);

comment on table erp.gl_period_decision is
  'A month closed or reopened by accounts (ADR-0317). Written once.';

create table erp.gl_period (
  month             date        primary key,
  closed            boolean     not null,
  as_of_decision_id uuid        not null constraint gl_period_as_of_decision references erp.gl_period_decision (decision_id),
  updated_at        timestamptz not null default now()
);

comment on table erp.gl_period is
  'Each month ever closed, and whether it is closed now: the latest decision about it (ADR-0317).';

create trigger gl_period_decision_append_only
  before update or delete or truncate on erp.gl_period_decision
  for each statement execute function erp.gl_account_log_is_append_only();

-- The first day on or after p_day in a month not closed.
create or replace function erp.gl_open_day(p_day date)
returns date
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_day date := p_day;
begin
  while exists (select 1 from erp.gl_period p where p.month = date_trunc('month', v_day)::date and p.closed) loop
    v_day := (date_trunc('month', v_day) + interval '1 month')::date;
  end loop;
  return v_day;
end;
$$;

-- What the books book themselves for a closed month is booked on the next open day.
alter table erp.gl_entry_ledger add column booked_for date;
comment on column erp.gl_entry_ledger.booked_for is
  'ADR-0317: the day an entry was for, where that day''s month was closed when it was booked and it was booked on the next open day instead; null otherwise.';

create or replace function erp.gl_entry_in_an_open_month()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_day date := erp.gl_open_day(new.entry_date);
begin
  if v_day <> new.entry_date then
    if new.source_kind = 'journal' then
      raise exception 'the month of % is closed', new.entry_date
        using errcode = 'restrict_violation', constraint = 'gl_month_closed';
    end if;
    new.booked_for := new.entry_date;
    new.entry_date := v_day;
  end if;
  return new;
end;
$$;

create trigger gl_entry_in_an_open_month
  before insert on erp.gl_entry_ledger
  for each row execute function erp.gl_entry_in_an_open_month();

create or replace function erp.assert_gl_period_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_period_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.gl_period_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'gl_period_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.gl_periods() to confirm.';
  end if;
end;
$$;

-- A month closed (p_close) or reopened saying why. The books are booked first.
create or replace function erp.close_gl_month(
  p_decision_id uuid,
  p_month       date,
  p_close       boolean,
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
  p        erp.gl_period;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_gl_period_decision_is_new(p_decision_id);
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is named by its first day'
      using errcode = 'check_violation', constraint = 'gl_period_month_is_a_first';
  end if;
  if p_close is null then
    raise exception 'say whether the month is closed or reopened'
      using errcode = 'not_null_violation', constraint = 'gl_period_close_is_stated';
  end if;
  if p_close and p_month > date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date then
    raise exception 'a month to come is not closed'
      using errcode = 'restrict_violation', constraint = 'gl_period_not_yet';
  end if;
  if not p_close and v_reason is null then
    raise exception 'a month reopened says why'
      using errcode = 'check_violation', constraint = 'gl_period_reopened_says_why';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'gl_period_reason_is_canonical';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_period', 0));
  select x.* into p from erp.gl_period x where x.month = p_month;
  if coalesce(p.closed, false) = p_close then
    raise exception 'this month is already %', case when p_close then 'closed' else 'open' end
      using errcode = 'restrict_violation', constraint = 'gl_period_unchanged';
  end if;
  -- The books first, so what is closed is what the month's records hold.
  if p_close then
    perform erp.book_books();
  end if;
  insert into erp.gl_period_decision (decision_id, kind, month, reason, actor_id, decided_at)
  values (p_decision_id, case when p_close then 'month_closed' else 'month_reopened' end, p_month, v_reason, p_actor_id, p_decided_at);
  insert into erp.gl_period (month, closed, as_of_decision_id) values (p_month, p_close, p_decision_id)
  on conflict (month) do update set closed = excluded.closed, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- The last twelve months and every month ever decided, newest first: closed or not, by whom, and
-- what is still waiting in it.
create or replace function erp.gl_periods(p_actor_id uuid)
returns table (
  month date, closed boolean, current boolean, as_of_decision_id uuid, decided_by uuid, decided_by_en text, decided_by_ar text,
  decided_at timestamptz, reason text, journals_waiting integer
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_now date := date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  with m as (
    select (v_now - make_interval(months => g))::date as month from generate_series(0, 11) g
    union
    select p.month from erp.gl_period p
  )
  select m.month, coalesce(p.closed, false), m.month = v_now, p.as_of_decision_id, d.actor_id, pe.full_name_en, pe.full_name_ar,
         d.decided_at, d.reason,
         (select count(*)::integer from erp.gl_journal j
           where j.state = 'written' and date_trunc('month', j.entry_date)::date = m.month)
    from m
    left join erp.gl_period p on p.month = m.month
    left join erp.gl_period_decision d on d.decision_id = p.as_of_decision_id
    left join erp.person pe on pe.person_id = d.actor_id
   order by m.month desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Journals
-- ---------------------------------------------------------------------------

create table erp.gl_journal_decision (
  decision_id         uuid        primary key,
  seq                 bigint      generated always as identity constraint gl_journal_decision_seq_key unique,
  kind                text        not null constraint gl_journal_decision_kind_is_known
                                    check (kind in ('journal_written', 'journal_posted', 'journal_returned', 'journal_withdrawn')),
  journal_id          uuid        not null,
  state               text        not null constraint gl_journal_decision_state_is_known
                                    check (state in ('written', 'posted', 'returned', 'withdrawn')),
  -- What a journal written states, once.
  number              text,
  entry_date          date,
  memo                text,
  reverses_journal_id uuid,
  reason              text        constraint gl_journal_reason_is_canonical
                                    check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id            uuid        not null constraint gl_journal_actor_is_a_person references erp.person (person_id),
  decided_at          timestamptz not null,
  recorded_at         timestamptz not null default now(),
  constraint gl_journal_decision_shape check (
    case kind
      when 'journal_written' then number is not null and entry_date is not null and memo is not null and state in ('written', 'posted')
      when 'journal_posted' then number is null and entry_date is null and memo is null and reverses_journal_id is null and state = 'posted'
      when 'journal_returned' then number is null and entry_date is null and memo is null and reverses_journal_id is null
                                   and state = 'returned' and reason is not null
      else number is null and entry_date is null and memo is null and reverses_journal_id is null and state = 'withdrawn'
    end)
);

comment on table erp.gl_journal_decision is
  'Every manual journal written, posted, returned or withdrawn (ADR-0317). Written once.';

create table erp.gl_journal (
  journal_id             uuid        primary key,
  number                 text        not null constraint gl_journal_number_is_unique unique
                                       constraint gl_journal_number_is_canonical check (number ~ '^JV-[0-9]{4}-[0-9]{4,}$'),
  entry_date             date        not null,
  memo                   text        not null constraint gl_journal_memo_is_canonical
                                       check (memo = btrim(memo) and length(memo) between 1 and 300),
  state                  text        not null constraint gl_journal_state_is_known
                                       check (state in ('written', 'posted', 'returned', 'withdrawn')),
  written_by             uuid        not null references erp.person (person_id),
  written_at             timestamptz not null,
  reverses_journal_id    uuid        constraint gl_journal_reverses_a_journal references erp.gl_journal (journal_id),
  reversed_by_journal_id uuid        constraint gl_journal_reversed_by_a_journal references erp.gl_journal (journal_id),
  total_minor            bigint      not null constraint gl_journal_total_is_something check (total_minor > 0),
  as_of_decision_id      uuid        not null constraint gl_journal_as_of_decision references erp.gl_journal_decision (decision_id),
  updated_at             timestamptz not null default now()
);

comment on table erp.gl_journal is
  'Each manual journal as its latest decision left it (ADR-0317).';

create table erp.gl_journal_line (
  journal_id     uuid    not null constraint gl_journal_line_of_a_journal references erp.gl_journal (journal_id),
  line_no        integer not null,
  gl_account_id  uuid    not null constraint gl_journal_line_account_exists references erp.gl_account (gl_account_id),
  amount_minor   bigint  not null constraint gl_journal_line_is_something check (amount_minor <> 0),
  branch_id      uuid    constraint gl_journal_line_branch_exists references erp.facility (facility_id),
  supplier_id    uuid    constraint gl_journal_line_supplier_exists references erp.supplier (supplier_id),
  cost_centre_id uuid    constraint gl_journal_line_cost_centre_exists references erp.cost_centre (cost_centre_id),
  memo           text    constraint gl_journal_line_memo_is_canonical
                           check (memo is null or (memo = btrim(memo) and length(memo) between 1 and 200)),
  constraint gl_journal_line_pkey primary key (journal_id, line_no)
);

comment on table erp.gl_journal_line is
  'The lines of a manual journal, signed halalas (debit +), written once with it (ADR-0317).';

create trigger gl_journal_decision_append_only
  before update or delete or truncate on erp.gl_journal_decision
  for each statement execute function erp.gl_account_log_is_append_only();

create or replace function erp.gl_journal_line_is_written_once()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a journal''s lines are written once with it'
    using errcode = 'restrict_violation', constraint = 'gl_journal_line_is_written_once';
end;
$$;

create trigger gl_journal_line_is_written_once
  before update or delete or truncate on erp.gl_journal_line
  for each statement execute function erp.gl_journal_line_is_written_once();

-- A journal is never deleted, its number, day, memo, writer and lines never change, and a
-- posted, returned or withdrawn journal stays so; only its reversal is added to a posted one.
create or replace function erp.gl_journal_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'a journal is never deleted'
      using errcode = 'restrict_violation', constraint = 'gl_journal_is_kept';
  end if;
  if new.number <> old.number or new.entry_date <> old.entry_date or new.memo <> old.memo
     or new.written_by <> old.written_by or new.written_at <> old.written_at or new.total_minor <> old.total_minor
     or new.reverses_journal_id is distinct from old.reverses_journal_id
     or (old.state <> 'written' and new.state <> old.state)
     or (old.reversed_by_journal_id is not null and new.reversed_by_journal_id is distinct from old.reversed_by_journal_id) then
    raise exception 'a journal is fixed as written, and moves only from written'
      using errcode = 'restrict_violation', constraint = 'gl_journal_is_fixed';
  end if;
  return new;
end;
$$;

create trigger gl_journal_guard
  before update or delete on erp.gl_journal
  for each row execute function erp.gl_journal_guard();

create trigger gl_journal_guard_truncate
  before truncate on erp.gl_journal
  for each statement execute function erp.gl_journal_line_is_written_once();

create or replace function erp.assert_gl_journal_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_journal_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.gl_journal_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'gl_journal_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.gl_journals() to confirm.';
  end if;
end;
$$;

-- A journal's lines into the books, as one entry, on its day.
create or replace function erp.gl_post_journal(p_journal_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  j       erp.gl_journal;
  v_entry uuid := gen_random_uuid();
begin
  select x.* into j from erp.gl_journal x where x.journal_id = p_journal_id;
  insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, reverses_kind, facility_id, entry_date)
  values (v_entry, 'journal', j.journal_id, case when j.reverses_journal_id is null then 'journal' else 'journal_reversal' end,
          null, null, j.entry_date);
  insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, branch_id, supplier_id, cost_centre_id)
  select v_entry, l.line_no, l.gl_account_id, l.amount_minor, l.branch_id, l.supplier_id, l.cost_centre_id
    from erp.gl_journal_line l where l.journal_id = j.journal_id;
end;
$$;

-- Its next number in the year of p_day, under the journals' lock.
create or replace function erp.gl_next_journal_number(p_day date)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select 'JV-' || to_char(p_day, 'YYYY') || '-' || lpad((coalesce(max(substr(j.number, 9)::integer), 0) + 1)::text, 4, '0')
    from erp.gl_journal j where j.number like 'JV-' || to_char(p_day, 'YYYY') || '-%'
$$;

-- A journal's lines checked, from JSON: [{gl_account_id, debit_minor, credit_minor, branch_id,
-- supplier_id, cost_centre_id, memo}], each a debit or a credit to an active account, balanced.
-- Answers the total of the debits; nothing is written.
create or replace function erp.gl_check_journal_lines(p_lines jsonb)
returns bigint
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  l       jsonb;
  v_no    integer := 0;
  v_dr    bigint;
  v_cr    bigint;
  v_sum   bigint := 0;
  v_total bigint := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 2 and 200 then
    raise exception 'a journal has 2 to 200 lines'
      using errcode = 'check_violation', constraint = 'gl_journal_lines_are_bounded';
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_no := v_no + 1;
    v_dr := coalesce((l ->> 'debit_minor')::bigint, 0);
    v_cr := coalesce((l ->> 'credit_minor')::bigint, 0);
    if v_dr < 0 or v_cr < 0 or (v_dr > 0) = (v_cr > 0) or v_dr > 10000000000000 or v_cr > 10000000000000 then
      raise exception 'line %: a line is a debit or a credit, more than nothing', v_no
        using errcode = 'check_violation', constraint = 'gl_journal_line_is_a_debit_or_a_credit';
    end if;
    if not exists (select 1 from erp.gl_account a where a.gl_account_id = (l ->> 'gl_account_id')::uuid and a.active) then
      raise exception 'line %: the account is missing or switched off', v_no
        using errcode = 'restrict_violation', constraint = 'gl_journal_line_account_is_active';
    end if;
    if (l ->> 'branch_id') is not null and not exists (
         select 1 from erp.facility f where f.facility_id = (l ->> 'branch_id')::uuid and f.facility_type = 'branch') then
      raise exception 'line %: no such branch', v_no
        using errcode = 'foreign_key_violation', constraint = 'gl_journal_line_branch_exists';
    end if;
    v_sum := v_sum + v_dr - v_cr;
    v_total := v_total + v_dr;
  end loop;
  if v_sum <> 0 then
    raise exception 'debits and credits differ by % halalas', abs(v_sum)
      using errcode = 'check_violation', constraint = 'gl_journal_balances';
  end if;
  return v_total;
end;
$$;

-- A journal written: by write on the books; posted at once when its writer may post.
create or replace function erp.write_gl_journal(
  p_decision_id uuid,
  p_journal_id  uuid,
  p_entry_date  date,
  p_memo        text,
  p_lines       jsonb,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_memo   text := btrim(p_memo);
  v_number text;
  v_total  bigint;
  v_posts  boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_gl_journal_decision_is_new(p_decision_id);
  if p_journal_id is null then
    raise exception 'a journal is named by its id'
      using errcode = 'not_null_violation', constraint = 'gl_journal_pkey';
  end if;
  if exists (select 1 from erp.gl_journal j where j.journal_id = p_journal_id) then
    raise exception 'journal % is already written', p_journal_id
      using errcode = 'unique_violation', constraint = 'gl_journal_pkey';
  end if;
  if v_memo is null or length(v_memo) not between 1 and 300 then
    raise exception 'a journal says what it is for, in 1 to 300 characters'
      using errcode = 'check_violation', constraint = 'gl_journal_memo_is_canonical';
  end if;
  if p_entry_date is null or p_entry_date > (now() at time zone 'Asia/Riyadh')::date + 366 then
    raise exception 'a journal is dated, at most a year ahead'
      using errcode = 'check_violation', constraint = 'gl_journal_day_is_stated';
  end if;
  if erp.gl_open_day(p_entry_date) <> p_entry_date then
    raise exception 'the month of % is closed', p_entry_date
      using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  v_posts := erp.capability_state_for('finance.ledger', null) <> 'hidden'
             and erp.permission_granted(p_actor_id, 'finance.ledger', 'approve', null);
  v_total := erp.gl_check_journal_lines(p_lines);
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_journal', 0));
  v_number := erp.gl_next_journal_number(p_entry_date);

  insert into erp.gl_journal_decision (decision_id, kind, journal_id, state, number, entry_date, memo, actor_id, decided_at)
  values (p_decision_id, 'journal_written', p_journal_id, case when v_posts then 'posted' else 'written' end,
          v_number, p_entry_date, v_memo, p_actor_id, p_decided_at);
  insert into erp.gl_journal (journal_id, number, entry_date, memo, state, written_by, written_at, total_minor, as_of_decision_id)
  values (p_journal_id, v_number, p_entry_date, v_memo, case when v_posts then 'posted' else 'written' end, p_actor_id,
          p_decided_at, v_total, p_decision_id);
  insert into erp.gl_journal_line (journal_id, line_no, gl_account_id, amount_minor, branch_id, supplier_id, cost_centre_id, memo)
  select p_journal_id, x.n::integer, (x.l ->> 'gl_account_id')::uuid,
         coalesce((x.l ->> 'debit_minor')::bigint, 0) - coalesce((x.l ->> 'credit_minor')::bigint, 0),
         (x.l ->> 'branch_id')::uuid, (x.l ->> 'supplier_id')::uuid, (x.l ->> 'cost_centre_id')::uuid,
         nullif(btrim(x.l ->> 'memo'), '')
    from jsonb_array_elements(p_lines) with ordinality x(l, n);
  if v_posts then
    perform erp.gl_post_journal(p_journal_id);
  end if;
  return v_number;
end;
$$;

-- A journal waiting: posted or returned (saying why) by someone else who may post it, or
-- withdrawn by whoever wrote it.
create or replace function erp.decide_gl_journal(
  p_decision_id uuid,
  p_journal_id  uuid,
  p_kind        text,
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
  j        erp.gl_journal;
  v_reason text := nullif(btrim(p_reason), '');
  v_state  text;
begin
  if p_kind is null or p_kind not in ('journal_posted', 'journal_returned', 'journal_withdrawn') then
    raise exception 'a journal is posted, returned or withdrawn'
      using errcode = 'check_violation', constraint = 'gl_journal_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', case when p_kind = 'journal_withdrawn' then 'write' else 'approve' end, null);
  perform erp.assert_gl_journal_decision_is_new(p_decision_id);
  select x.* into j from erp.gl_journal x where x.journal_id = p_journal_id for update;
  if not found then
    raise exception 'no journal %', p_journal_id
      using errcode = 'no_data_found', constraint = 'gl_journal_exists';
  end if;
  if j.state <> 'written' then
    raise exception 'this journal is %: only a journal waiting is decided', j.state
      using errcode = 'restrict_violation', constraint = 'gl_journal_not_waiting';
  end if;
  if p_kind = 'journal_withdrawn' and j.written_by <> p_actor_id then
    raise exception 'only whoever wrote a journal withdraws it'
      using errcode = 'restrict_violation', constraint = 'gl_journal_withdrawn_by_its_writer';
  end if;
  if p_kind <> 'journal_withdrawn' and j.written_by = p_actor_id then
    raise exception 'a journal is posted or returned by someone other than whoever wrote it'
      using errcode = 'restrict_violation', constraint = 'gl_journal_decided_by_another';
  end if;
  if p_kind = 'journal_returned' and v_reason is null then
    raise exception 'a journal returned says why'
      using errcode = 'check_violation', constraint = 'gl_journal_returned_says_why';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'gl_journal_reason_is_canonical';
  end if;
  if p_kind = 'journal_posted' and erp.gl_open_day(j.entry_date) <> j.entry_date then
    raise exception 'the month of % is closed', j.entry_date
      using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  v_state := case p_kind when 'journal_posted' then 'posted' when 'journal_returned' then 'returned' else 'withdrawn' end;
  insert into erp.gl_journal_decision (decision_id, kind, journal_id, state, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, p_journal_id, v_state, v_reason, p_actor_id, p_decided_at);
  update erp.gl_journal set state = v_state, as_of_decision_id = p_decision_id, updated_at = now()
   where journal_id = p_journal_id;
  if p_kind = 'journal_posted' then
    perform erp.gl_post_journal(p_journal_id);
  end if;
end;
$$;

-- A posted journal reversed: a new journal, its lines mirrored, posted at once on a day stated,
-- by someone who may post. A reversal is not itself reversed (write a new journal instead).
create or replace function erp.reverse_gl_journal(
  p_decision_id    uuid,
  p_journal_id     uuid,
  p_reversal_id    uuid,
  p_entry_date     date,
  p_reason         text,
  p_actor_id       uuid,
  p_decided_at     timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j        erp.gl_journal;
  v_reason text := nullif(btrim(p_reason), '');
  v_number text;
  v_memo   text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_gl_journal_decision_is_new(p_decision_id);
  select x.* into j from erp.gl_journal x where x.journal_id = p_journal_id for update;
  if not found then
    raise exception 'no journal %', p_journal_id
      using errcode = 'no_data_found', constraint = 'gl_journal_exists';
  end if;
  if j.state <> 'posted' or j.reversed_by_journal_id is not null or j.reverses_journal_id is not null then
    raise exception 'only a posted journal, not yet reversed and not itself a reversal, is reversed'
      using errcode = 'restrict_violation', constraint = 'gl_journal_not_reversible';
  end if;
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'a journal reversed says why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'gl_journal_reversed_says_why';
  end if;
  if p_reversal_id is null or exists (select 1 from erp.gl_journal x where x.journal_id = p_reversal_id) then
    raise exception 'a reversal is a new journal'
      using errcode = 'unique_violation', constraint = 'gl_journal_pkey';
  end if;
  if p_entry_date is null or p_entry_date > (now() at time zone 'Asia/Riyadh')::date + 366 then
    raise exception 'a journal is dated, at most a year ahead'
      using errcode = 'check_violation', constraint = 'gl_journal_day_is_stated';
  end if;
  if erp.gl_open_day(p_entry_date) <> p_entry_date then
    raise exception 'the month of % is closed', p_entry_date
      using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_journal', 0));
  v_number := erp.gl_next_journal_number(p_entry_date);
  v_memo := left('Reverses ' || j.number || ': ' || v_reason, 300);
  insert into erp.gl_journal_decision (decision_id, kind, journal_id, state, number, entry_date, memo, reverses_journal_id, reason,
                                       actor_id, decided_at)
  values (p_decision_id, 'journal_written', p_reversal_id, 'posted', v_number, p_entry_date, v_memo, j.journal_id, v_reason,
          p_actor_id, p_decided_at);
  insert into erp.gl_journal (journal_id, number, entry_date, memo, state, written_by, written_at, reverses_journal_id,
                              total_minor, as_of_decision_id)
  values (p_reversal_id, v_number, p_entry_date, v_memo, 'posted', p_actor_id, p_decided_at, j.journal_id, j.total_minor, p_decision_id);
  insert into erp.gl_journal_line (journal_id, line_no, gl_account_id, amount_minor, branch_id, supplier_id, cost_centre_id, memo)
  select p_reversal_id, l.line_no, l.gl_account_id, -l.amount_minor, l.branch_id, l.supplier_id, l.cost_centre_id, l.memo
    from erp.gl_journal_line l where l.journal_id = j.journal_id;
  update erp.gl_journal set reversed_by_journal_id = p_reversal_id, updated_at = now() where journal_id = j.journal_id;
  perform erp.gl_post_journal(p_reversal_id);
  return v_number;
end;
$$;

-- Journals, newest first, optionally in one state.
create or replace function erp.gl_journals(p_actor_id uuid, p_state text)
returns table (
  journal_id uuid, number text, entry_date date, memo text, state text, total_minor bigint,
  written_by uuid, written_by_en text, written_by_ar text, written_at timestamptz,
  reverses_journal_id uuid, reverses_number text, reversed_by_journal_id uuid, reversed_by_number text,
  as_of_decision_id uuid, decided_by uuid, decided_by_en text, decided_by_ar text, decided_at timestamptz, reason text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select j.journal_id, j.number, j.entry_date, j.memo, j.state, j.total_minor,
         j.written_by, w.full_name_en, w.full_name_ar, j.written_at,
         j.reverses_journal_id, rv.number, j.reversed_by_journal_id, rb.number,
         j.as_of_decision_id, d.actor_id, p.full_name_en, p.full_name_ar, d.decided_at, d.reason
    from erp.gl_journal j
    join erp.person w on w.person_id = j.written_by
    join erp.gl_journal_decision d on d.decision_id = j.as_of_decision_id
    join erp.person p on p.person_id = d.actor_id
    left join erp.gl_journal rv on rv.journal_id = j.reverses_journal_id
    left join erp.gl_journal rb on rb.journal_id = j.reversed_by_journal_id
   where p_state is null or j.state = p_state
   order by j.written_at desc, j.number desc
   limit 500;
end;
$$;

-- One journal's lines.
create or replace function erp.gl_journal_lines(p_actor_id uuid, p_journal_id uuid)
returns table (
  line_no integer, gl_account_id uuid, code text, name_en text, name_ar text, amount_minor bigint,
  branch_id uuid, branch_code text, branch_en text, branch_ar text,
  supplier_id uuid, supplier_code text, supplier_en text, supplier_ar text,
  cost_centre_id uuid, cost_centre_code text, cost_centre_en text, cost_centre_ar text, memo text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if not exists (select 1 from erp.gl_journal j where j.journal_id = p_journal_id) then
    raise exception 'no journal %', p_journal_id
      using errcode = 'no_data_found', constraint = 'gl_journal_exists';
  end if;
  return query
  select l.line_no, l.gl_account_id, a.code, a.name_en, a.name_ar, l.amount_minor,
         l.branch_id, b.code, b.name_en, b.name_ar,
         l.supplier_id, s.code, s.name_en, s.name_ar,
         l.cost_centre_id, c.code, c.name_en, c.name_ar, l.memo
    from erp.gl_journal_line l
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
    left join erp.facility b on b.facility_id = l.branch_id
    left join erp.supplier s on s.supplier_id = l.supplier_id
    left join erp.cost_centre c on c.cost_centre_id = l.cost_centre_id
   where l.journal_id = p_journal_id
   order by l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- The ledger books journals
-- ---------------------------------------------------------------------------

alter table erp.gl_entry_ledger drop constraint gl_entry_source_kind_is_known;
alter table erp.gl_entry_ledger add constraint gl_entry_source_kind_is_known check (source_kind in (
  'stock', 'stock_cost',
  'invoice', 'invoice_undone',
  'request_approved', 'request_cancelled', 'request_paid', 'request_unpaid',
  'payment_part', 'payment_part_void',
  'petty_spend', 'petty_spend_void', 'petty_top_up',
  'branch_stock', 'branch_month', 'till_day', 'till_day_replaced',
  'journal'));

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.gl_period_decision enable row level security;
alter table erp.gl_period_decision force row level security;
alter table erp.gl_period enable row level security;
alter table erp.gl_period force row level security;
alter table erp.gl_journal_decision enable row level security;
alter table erp.gl_journal_decision force row level security;
alter table erp.gl_journal enable row level security;
alter table erp.gl_journal force row level security;
alter table erp.gl_journal_line enable row level security;
alter table erp.gl_journal_line force row level security;
create policy erp_read_all on erp.gl_period_decision for select to erp_read using (true);
create policy erp_read_all on erp.gl_period for select to erp_read using (true);
create policy erp_read_all on erp.gl_journal_decision for select to erp_read using (true);
create policy erp_read_all on erp.gl_journal for select to erp_read using (true);
create policy erp_read_all on erp.gl_journal_line for select to erp_read using (true);

revoke all on erp.gl_period_decision, erp.gl_period, erp.gl_journal_decision, erp.gl_journal, erp.gl_journal_line from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.close_gl_month(uuid, date, boolean, text, uuid, timestamptz),
  erp.gl_periods(uuid),
  erp.write_gl_journal(uuid, uuid, date, text, jsonb, uuid, timestamptz),
  erp.decide_gl_journal(uuid, uuid, text, text, uuid, timestamptz),
  erp.reverse_gl_journal(uuid, uuid, uuid, date, text, uuid, timestamptz),
  erp.gl_journals(uuid, text),
  erp.gl_journal_lines(uuid, uuid)
to erp_app;

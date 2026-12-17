-- 0319 · The books, step 6 — the bank statement imported and matched to the payments made
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0320 (proposed) · ADR-0314 · ADR-0315 · ADR-0317 · the Spicy Meal merge plan, Phase F5 · invariants I-6, I-7
--
-- The Spicy Meal ERP's bank statement (owner Q4). Nothing here talks to a bank: a statement line
-- only records what the bank already did, read from the file the bank gave.
--
--   A BANK ACCOUNT is an active account of the chart's cash group (ADR-0313): the CFO adds one
--   there, "1120 Al Rajhi current", as any other account.
--
--   A STATEMENT is imported by accounts (write on finance.ledger) as rows the console read from
--   the file: a day, money out or in, an amount in whole halalas, a description, and a reference,
--   a beneficiary and the running balance where the file has them. Every row is checked and
--   nothing is saved unless all pass, each failing row named. A row the account already holds
--   (same day, direction, amount and reference, or description where there is none), or one
--   repeated in the file, is left out and said so; it is kept only where whoever may post (the
--   CFO) says why. A line is written once.
--
--   A LINE OF MONEY OUT is matched by a person, never by the system, to payments already marked
--   paid by bank transfer: a payment request marked paid or a part paid (ADR-0315 booked each to
--   CLEARING). The books then move that money from CLEARING to the bank account on the line's day.
--   A match is undone saying why, and its entry mirrored. What no payment explains (a bank fee, a
--   transfer between accounts) is set aside saying why, and brought back. Money in is listed. A
--   line imported by mistake is voided by the CFO, saying why, only with nothing matched to it.
--
--   THE RECONCILIATION of a month is read: the statement's movement and closing balance beside
--   the bank account's balance in the books, and what is still to match.
--
-- Nothing is deleted. The lines are a ledger; what happens to them is a log.

-- ---------------------------------------------------------------------------
-- The statement
-- ---------------------------------------------------------------------------

create table erp.bank_import_log (
  import_id      uuid        primary key,
  gl_account_id  uuid        not null constraint bank_import_account_exists references erp.gl_account (gl_account_id),
  file_name      text        not null constraint bank_import_file_name_is_canonical
                               check (file_name = btrim(file_name) and length(file_name) between 1 and 200),
  file_sha256    text        not null constraint bank_import_file_sha256_is_hex check (file_sha256 ~ '^[0-9a-f]{64}$'),
  rows_total     integer     not null check (rows_total > 0),
  imported       integer     not null check (imported >= 0),
  left_out       integer     not null check (left_out >= 0),
  kept_reason    text        constraint bank_import_kept_reason_is_canonical
                               check (kept_reason is null or (kept_reason = btrim(kept_reason) and length(kept_reason) between 1 and 300)),
  actor_id       uuid        not null references erp.person (person_id),
  decided_at     timestamptz not null,
  recorded_at    timestamptz not null default now()
);

comment on table erp.bank_import_log is 'Every bank statement file imported (ADR-0320). Written once.';

create table erp.bank_statement_ledger (
  line_id        uuid        primary key,
  seq            bigint      generated always as identity constraint bank_statement_ledger_seq_key unique,
  gl_account_id  uuid        not null constraint bank_line_account_exists references erp.gl_account (gl_account_id),
  line_date      date        not null,
  direction      text        not null constraint bank_line_direction_is_known check (direction in ('out', 'in')),
  amount_minor   bigint      not null constraint bank_line_amount_is_something check (amount_minor > 0 and amount_minor <= 10000000000000),
  description    text        not null constraint bank_line_description_is_canonical
                               check (description = btrim(description) and length(description) between 1 and 500),
  reference      text        constraint bank_line_reference_is_canonical
                               check (reference is null or (reference = btrim(reference) and length(reference) between 1 and 120)),
  beneficiary    text        constraint bank_line_beneficiary_is_canonical
                               check (beneficiary is null or (beneficiary = btrim(beneficiary) and length(beneficiary) between 1 and 200)),
  balance_minor  bigint      constraint bank_line_balance_is_bounded
                               check (balance_minor is null or balance_minor between -10000000000000 and 10000000000000),
  import_id      uuid        not null constraint bank_line_import_exists references erp.bank_import_log (import_id),
  import_row     integer     not null check (import_row > 0),
  fingerprint    text        not null,
  kept           boolean     not null default false,
  recorded_at    timestamptz not null default now()
);

comment on table erp.bank_statement_ledger is
  'Each line of a bank statement as the bank wrote it (ADR-0320). Written once; voided by a decision, never deleted.';

create index bank_statement_ledger_account_day on erp.bank_statement_ledger (gl_account_id, line_date);
create index bank_statement_ledger_fingerprint on erp.bank_statement_ledger (fingerprint);

create table erp.bank_line_decision (
  decision_id        uuid        primary key,
  seq                bigint      generated always as identity constraint bank_line_decision_seq_key unique,
  kind               text        not null constraint bank_line_decision_kind_is_known
                                   check (kind in ('match_made', 'match_undone', 'line_set_aside', 'line_brought_back', 'line_voided')),
  line_id            uuid        not null constraint bank_line_decision_line_exists references erp.bank_statement_ledger (line_id),
  -- A match: what it matched and how much. An undoing: the match it undoes.
  payment_kind       text        constraint bank_match_payment_kind_is_known check (payment_kind is null or payment_kind in ('request_paid', 'payment_part')),
  payment_id         uuid,
  amount_minor       bigint      check (amount_minor is null or amount_minor > 0),
  match_decision_id  uuid        constraint bank_match_undone_exists references erp.bank_line_decision (decision_id),
  reason             text        constraint bank_line_reason_is_canonical
                                   check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 300)),
  actor_id           uuid        not null references erp.person (person_id),
  decided_at         timestamptz not null,
  recorded_at        timestamptz not null default now(),
  constraint bank_line_decision_shape check (
    case kind
      when 'match_made' then payment_kind is not null and payment_id is not null and amount_minor is not null and match_decision_id is null
      when 'match_undone' then match_decision_id is not null and reason is not null and payment_id is null
      when 'line_brought_back' then payment_id is null and match_decision_id is null
      else reason is not null and payment_id is null and match_decision_id is null
    end)
);

comment on table erp.bank_line_decision is
  'Each bank line matched, unmatched, set aside, brought back or voided (ADR-0320). Written once.';

create trigger bank_import_log_append_only
  before update or delete or truncate on erp.bank_import_log
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger bank_statement_ledger_append_only
  before update or delete or truncate on erp.bank_statement_ledger
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger bank_line_decision_append_only
  before update or delete or truncate on erp.bank_line_decision
  for each statement execute function erp.gl_account_log_is_append_only();

-- ---------------------------------------------------------------------------
-- What a line is, and what can be matched
-- ---------------------------------------------------------------------------

-- The same money on the same day: its account, day, direction, amount and reference, or its
-- description where it has none, in lower case with its spaces run together.
create or replace function erp.bank_line_fingerprint(
  p_account uuid, p_day date, p_direction text, p_amount bigint, p_reference text, p_description text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5(concat_ws('|', p_account::text, p_day::text, p_direction, p_amount::text,
                       lower(regexp_replace(btrim(coalesce(nullif(btrim(p_reference), ''), p_description)), '\s+', ' ', 'g'))))
$$;

-- Every payment out by bank transfer the books hold on CLEARING, whether it still stands, and what it was.
-- A payment marked paid stands until it is taken back; a part, until it is voided or its round is taken back.
create or replace function erp.bank_payments_out()
returns table (
  payment_kind text, payment_id uuid, payment_request_id uuid, supplier_id uuid, paid_on date, amount_minor bigint,
  reference text, standing boolean
)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select 'request_paid'::text, d.decision_id, d.payment_request_id, q.supplier_id, d.paid_on, -l.amount_minor, d.reference,
         not exists (select 1 from erp.payment_request_decision u
                      where u.payment_request_id = d.payment_request_id and u.kind = 'request_unpaid' and u.seq > d.seq)
    from erp.payment_request_decision d
    join erp.payment_request q on q.payment_request_id = d.payment_request_id
    join erp.gl_entry_ledger e on e.source_kind = 'request_paid' and e.source_id = d.decision_id
    join erp.gl_line_ledger l on l.entry_id = e.entry_id and l.amount_minor < 0
    join erp.gl_account g on g.gl_account_id = l.gl_account_id and g.sys_key = 'CLEARING'
   where d.kind = 'request_paid'
  union all
  select 'payment_part', p.part_id, p.payment_request_id, q.supplier_id, p.paid_on, -l.amount_minor, p.reference,
         not exists (select 1 from erp.payment_part_void v where v.part_id = p.part_id)
         and not exists (select 1 from erp.payment_request_decision u
                          join erp.payment_request_decision r on r.decision_id = p.round_decision_id
                          where u.payment_request_id = p.payment_request_id and u.kind = 'request_unpaid' and u.seq > r.seq)
    from erp.payment_part p
    join erp.payment_request q on q.payment_request_id = p.payment_request_id
    join erp.gl_entry_ledger e on e.source_kind = 'payment_part' and e.source_id = p.part_id
    join erp.gl_line_ledger l on l.entry_id = e.entry_id and l.amount_minor < 0
    join erp.gl_account g on g.gl_account_id = l.gl_account_id and g.sys_key = 'CLEARING'
$$;

-- Matches still standing: made and not undone.
create or replace function erp.bank_matches_standing()
returns setof erp.bank_line_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select m.* from erp.bank_line_decision m
   where m.kind = 'match_made'
     and not exists (select 1 from erp.bank_line_decision u where u.kind = 'match_undone' and u.match_decision_id = m.decision_id)
$$;

-- A line as it stands: voided, set aside, how much is matched and what is left.
create or replace function erp.bank_line_state(p_line_id uuid)
returns table (voided boolean, aside boolean, aside_reason text, matched_minor bigint, rest_minor bigint)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select exists (select 1 from erp.bank_line_decision d where d.line_id = l.line_id and d.kind = 'line_voided'),
         coalesce((select d.kind = 'line_set_aside' from erp.bank_line_decision d
                    where d.line_id = l.line_id and d.kind in ('line_set_aside', 'line_brought_back') order by d.seq desc limit 1), false),
         (select d.reason from erp.bank_line_decision d
           where d.line_id = l.line_id and d.kind in ('line_set_aside', 'line_brought_back') order by d.seq desc limit 1),
         coalesce((select sum(m.amount_minor) from erp.bank_matches_standing() m where m.line_id = l.line_id), 0)::bigint,
         l.amount_minor - coalesce((select sum(m.amount_minor) from erp.bank_matches_standing() m where m.line_id = l.line_id), 0)::bigint
    from erp.bank_statement_ledger l
   where l.line_id = p_line_id
$$;

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_bank_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.bank_line_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'bank_line_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the line again to confirm.';
  end if;
end;
$$;

-- A bank account: an active account of the chart's cash group.
create or replace function erp.assert_bank_account(p_account_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_account_id is null or not exists (
       select 1 from erp.gl_account a where a.gl_account_id = p_account_id and a.active and a.statement_group = 'cash') then
    raise exception 'choose an active cash or bank account'
      using errcode = 'restrict_violation', constraint = 'bank_account_is_cash';
  end if;
end;
$$;

-- A statement imported, all or nothing. Returns each row's outcome: imported, duplicate (left out) or kept.
create or replace function erp.import_bank_statement(
  p_import_id     uuid,
  p_gl_account_id uuid,
  p_file_name     text,
  p_file_sha256   text,
  p_rows          jsonb,
  p_kept_reason   text,
  p_actor_id      uuid,
  p_decided_at    timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_today    date := (now() at time zone 'Asia/Riyadh')::date;
  v_reason   text := nullif(btrim(p_kept_reason), '');
  r          jsonb;
  v_line     integer;
  v_day      date;
  v_dir      text;
  v_amount   bigint;
  v_desc     text;
  v_ref      text;
  v_keep     boolean;
  v_fp       text;
  v_bad      text[] := '{}';
  v_out      jsonb := '[]'::jsonb;
  v_seen     text[] := '{}';
  v_imported integer := 0;
  v_left     integer := 0;
  v_kept     integer := 0;
  v_dup      boolean;
  v_take     jsonb := '[]'::jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_import_log:' || p_import_id::text, 0));
  if exists (select 1 from erp.bank_import_log i where i.import_id = p_import_id) then
    raise exception 'import % is already recorded', p_import_id
      using errcode = 'unique_violation', constraint = 'bank_import_log_pkey',
            hint = 'A retry of a call that already succeeded. Read the imports to confirm.';
  end if;
  perform erp.assert_bank_account(p_gl_account_id);
  if p_file_name is null or btrim(p_file_name) = '' or length(btrim(p_file_name)) > 200 then
    raise exception 'a file has a name, at most 200 characters'
      using errcode = 'check_violation', constraint = 'bank_import_file_name_is_canonical';
  end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'a file is named by its SHA-256 in lower-case hex'
      using errcode = 'check_violation', constraint = 'bank_import_file_sha256_is_hex';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 3000 then
    raise exception 'a statement has 1 to 3000 rows'
      using errcode = 'check_violation', constraint = 'bank_statement_rows_are_bounded';
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'a reason is at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_import_kept_reason_is_canonical';
  end if;

  -- One account's lines are imported one file at a time, so two files never both miss a repeat.
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_statement_ledger:' || p_gl_account_id::text, 0));

  -- Every row checked first, every failure named by its line.
  for r in select * from jsonb_array_elements(p_rows) loop
    v_line := case when jsonb_typeof(r -> 'line') = 'number' then (r ->> 'line')::numeric::integer end;
    if v_line is null or v_line < 1 then
      v_bad := v_bad || 'a row: line';
      continue;
    end if;
    begin
      v_day := (r ->> 'date')::date;
    exception when others then
      v_day := null;
    end;
    if v_day is null or (r ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$' then
      v_bad := v_bad || format('line %s: date', v_line);
    elsif v_day > v_today or v_day < v_today - 1100 then
      v_bad := v_bad || format('line %s: date_range', v_line);
    elsif erp.gl_open_day(v_day) <> v_day then
      v_bad := v_bad || format('line %s: month_closed', v_line);
    end if;
    if coalesce(r ->> 'direction', '') not in ('out', 'in') then
      v_bad := v_bad || format('line %s: direction', v_line);
    end if;
    if jsonb_typeof(r -> 'amount_minor') <> 'number' or (r ->> 'amount_minor') !~ '^\d+$'
       or (r ->> 'amount_minor')::numeric not between 1 and 10000000000000 then
      v_bad := v_bad || format('line %s: amount', v_line);
    end if;
    if jsonb_typeof(r -> 'description') <> 'string' or btrim(r ->> 'description') = '' or length(btrim(r ->> 'description')) > 500 then
      v_bad := v_bad || format('line %s: description', v_line);
    end if;
    if jsonb_typeof(r -> 'reference') = 'string' and length(btrim(r ->> 'reference')) > 120 then
      v_bad := v_bad || format('line %s: reference', v_line);
    end if;
    if jsonb_typeof(r -> 'beneficiary') = 'string' and length(btrim(r ->> 'beneficiary')) > 200 then
      v_bad := v_bad || format('line %s: beneficiary', v_line);
    end if;
    if jsonb_typeof(r -> 'balance_minor') = 'number'
       and ((r ->> 'balance_minor') !~ '^-?\d+$' or abs((r ->> 'balance_minor')::numeric) > 10000000000000) then
      v_bad := v_bad || format('line %s: balance', v_line);
    end if;
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'the statement has rows that cannot be read: %', array_to_string(v_bad, '; ')
      using errcode = 'check_violation', constraint = 'bank_statement_rows_are_valid', detail = array_to_string(v_bad, '; ');
  end if;

  -- Each row judged before anything is written: new, a repeat left out, or a repeat kept.
  for r in select * from jsonb_array_elements(p_rows) loop
    v_line := (r ->> 'line')::numeric::integer;
    v_day := (r ->> 'date')::date;
    v_dir := r ->> 'direction';
    v_amount := (r ->> 'amount_minor')::bigint;
    v_desc := btrim(r ->> 'description');
    v_ref := case when jsonb_typeof(r -> 'reference') = 'string' then nullif(btrim(r ->> 'reference'), '') end;
    v_keep := coalesce((r -> 'keep') = 'true'::jsonb, false);
    v_fp := erp.bank_line_fingerprint(p_gl_account_id, v_day, v_dir, v_amount, v_ref, v_desc);
    v_dup := v_fp = any (v_seen)
             or exists (select 1 from erp.bank_statement_ledger l
                         where l.fingerprint = v_fp
                           and not exists (select 1 from erp.bank_line_decision d
                                            where d.line_id = l.line_id and d.kind = 'line_voided'));
    v_seen := v_seen || v_fp;
    if v_dup and not v_keep then
      v_left := v_left + 1;
      v_out := v_out || jsonb_build_object('line', v_line, 'outcome', 'duplicate');
      continue;
    end if;
    if v_dup then
      v_kept := v_kept + 1;
    end if;
    v_imported := v_imported + 1;
    v_out := v_out || jsonb_build_object('line', v_line, 'outcome', case when v_dup then 'kept' else 'imported' end);
    v_take := v_take || (r || jsonb_build_object('_fp', v_fp, '_kept', v_dup));
  end loop;

  if v_imported = 0 then
    raise exception 'there is nothing new to import in this file'
      using errcode = 'restrict_violation', constraint = 'bank_import_has_something_new';
  end if;
  if v_kept > 0 then
    -- Keeping a repeat is whoever may post's, saying why.
    perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
    if v_reason is null then
      raise exception 'say why a line already here is imported again'
        using errcode = 'check_violation', constraint = 'bank_import_kept_says_why';
    end if;
  elsif v_reason is not null then
    raise exception 'a reason is given only for repeats kept'
      using errcode = 'check_violation', constraint = 'bank_import_kept_says_why';
  end if;

  insert into erp.bank_import_log (import_id, gl_account_id, file_name, file_sha256, rows_total, imported, left_out, kept_reason,
                                   actor_id, decided_at)
  values (p_import_id, p_gl_account_id, btrim(p_file_name), p_file_sha256, jsonb_array_length(p_rows), v_imported, v_left,
          v_reason, p_actor_id, p_decided_at);

  for r in select * from jsonb_array_elements(v_take) loop
    insert into erp.bank_statement_ledger (line_id, gl_account_id, line_date, direction, amount_minor, description, reference,
                                           beneficiary, balance_minor, import_id, import_row, fingerprint, kept)
    values (gen_random_uuid(), p_gl_account_id, (r ->> 'date')::date, r ->> 'direction', (r ->> 'amount_minor')::bigint,
            btrim(r ->> 'description'),
            case when jsonb_typeof(r -> 'reference') = 'string' then nullif(btrim(r ->> 'reference'), '') end,
            case when jsonb_typeof(r -> 'beneficiary') = 'string' then nullif(btrim(r ->> 'beneficiary'), '') end,
            case when jsonb_typeof(r -> 'balance_minor') = 'number' then (r ->> 'balance_minor')::bigint end,
            p_import_id, (r ->> 'line')::numeric::integer, r ->> '_fp', (r -> '_kept') = 'true'::jsonb);
  end loop;

  return jsonb_build_object('imported', v_imported, 'left_out', v_left, 'rows', v_out);
end;
$$;

-- A line of money out matched to a payment marked paid or a part paid by bank transfer.
create or replace function erp.match_bank_line(
  p_decision_id  uuid,
  p_line_id      uuid,
  p_payment_kind text,
  p_payment_id   uuid,
  p_actor_id     uuid,
  p_decided_at   timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l  erp.bank_statement_ledger;
  s  record;
  p  record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_bank_decision_is_new(p_decision_id);
  perform erp.book_books();
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || p_line_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_payment:' || coalesce(p_payment_id::text, ''), 0));
  select x.* into l from erp.bank_statement_ledger x where x.line_id = p_line_id;
  if not found then
    raise exception 'no bank line %', p_line_id using errcode = 'no_data_found', constraint = 'bank_line_exists';
  end if;
  select * into s from erp.bank_line_state(l.line_id);
  if s.voided then
    raise exception 'this bank line is voided' using errcode = 'restrict_violation', constraint = 'bank_line_is_voided';
  end if;
  if l.direction <> 'out' then
    raise exception 'only money going out is matched to a payment'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_money_in';
  end if;
  if s.aside then
    raise exception 'this bank line is set aside; bring it back first'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_aside';
  end if;
  if erp.gl_open_day(l.line_date) <> l.line_date then
    raise exception 'the month of % is closed', l.line_date using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  select x.* into p from erp.bank_payments_out() x where x.payment_kind = p_payment_kind and x.payment_id = p_payment_id;
  if not found or not p.standing then
    raise exception 'no payment by bank transfer standing to match'
      using errcode = 'restrict_violation', constraint = 'bank_match_payment_stands';
  end if;
  if exists (select 1 from erp.bank_matches_standing() m where m.payment_kind = p_payment_kind and m.payment_id = p_payment_id) then
    raise exception 'this payment is already matched to a bank line'
      using errcode = 'restrict_violation', constraint = 'bank_match_payment_is_free';
  end if;
  if p.amount_minor > s.rest_minor then
    raise exception 'the payment is more than what is left on this bank line'
      using errcode = 'restrict_violation', constraint = 'bank_match_within_the_line';
  end if;
  insert into erp.bank_line_decision (decision_id, kind, line_id, payment_kind, payment_id, amount_minor, actor_id, decided_at)
  values (p_decision_id, 'match_made', l.line_id, p_payment_kind, p_payment_id, p.amount_minor, p_actor_id, p_decided_at);
end;
$$;

-- A match undone, saying why. The payment stays paid; taking it back is the payables' own step.
create or replace function erp.undo_bank_match(
  p_decision_id uuid, p_match_id uuid, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  m        erp.bank_line_decision;
  v_reason text := nullif(btrim(p_reason), '');
  v_day    date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_bank_decision_is_new(p_decision_id);
  select d.* into m from erp.bank_line_decision d where d.decision_id = p_match_id and d.kind = 'match_made';
  if not found then
    raise exception 'no bank match %', p_match_id using errcode = 'no_data_found', constraint = 'bank_match_exists';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || m.line_id::text, 0));
  if exists (select 1 from erp.bank_line_decision u where u.kind = 'match_undone' and u.match_decision_id = m.decision_id) then
    raise exception 'this match is already undone' using errcode = 'restrict_violation', constraint = 'bank_match_is_standing';
  end if;
  select l.line_date into v_day from erp.bank_statement_ledger l where l.line_id = m.line_id;
  if erp.gl_open_day(v_day) <> v_day then
    raise exception 'the month of % is closed', v_day using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the match is undone, at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_line_reason_is_canonical';
  end if;
  insert into erp.bank_line_decision (decision_id, kind, line_id, match_decision_id, reason, actor_id, decided_at)
  values (p_decision_id, 'match_undone', m.line_id, m.decision_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

-- A line of money out set aside (no payment explains it), saying why, or brought back.
create or replace function erp.set_bank_line_aside(
  p_decision_id uuid, p_line_id uuid, p_aside boolean, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l        erp.bank_statement_ledger;
  s        record;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_bank_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || p_line_id::text, 0));
  select x.* into l from erp.bank_statement_ledger x where x.line_id = p_line_id;
  if not found then
    raise exception 'no bank line %', p_line_id using errcode = 'no_data_found', constraint = 'bank_line_exists';
  end if;
  select * into s from erp.bank_line_state(l.line_id);
  if s.voided then
    raise exception 'this bank line is voided' using errcode = 'restrict_violation', constraint = 'bank_line_is_voided';
  end if;
  if l.direction <> 'out' then
    raise exception 'only money going out is set aside' using errcode = 'restrict_violation', constraint = 'bank_line_is_money_in';
  end if;
  if p_aside is null then
    raise exception 'say whether the line is set aside or brought back'
      using errcode = 'check_violation', constraint = 'bank_line_aside_is_stated';
  end if;
  if p_aside = s.aside then
    raise exception 'the line is already so' using errcode = 'restrict_violation', constraint = 'bank_line_aside_unchanged';
  end if;
  if p_aside and s.rest_minor <= 0 then
    raise exception 'this bank line is already fully matched'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_matched';
  end if;
  if p_aside and (v_reason is null or length(v_reason) > 300) then
    raise exception 'say why the line is set aside (a bank fee, a transfer between accounts), at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_line_reason_is_canonical';
  end if;
  insert into erp.bank_line_decision (decision_id, kind, line_id, reason, actor_id, decided_at)
  values (p_decision_id, case when p_aside then 'line_set_aside' else 'line_brought_back' end, l.line_id,
          case when p_aside then v_reason else nullif(v_reason, '') end, p_actor_id, p_decided_at);
end;
$$;

-- A line imported by mistake voided by whoever may post, saying why, with nothing matched to it.
create or replace function erp.void_bank_line(
  p_decision_id uuid, p_line_id uuid, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l        erp.bank_statement_ledger;
  s        record;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_bank_decision_is_new(p_decision_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || p_line_id::text, 0));
  select x.* into l from erp.bank_statement_ledger x where x.line_id = p_line_id;
  if not found then
    raise exception 'no bank line %', p_line_id using errcode = 'no_data_found', constraint = 'bank_line_exists';
  end if;
  select * into s from erp.bank_line_state(l.line_id);
  if s.voided then
    raise exception 'this bank line is voided' using errcode = 'restrict_violation', constraint = 'bank_line_is_voided';
  end if;
  if s.matched_minor > 0 then
    raise exception 'undo the matches of this bank line before voiding it'
      using errcode = 'restrict_violation', constraint = 'bank_line_has_matches';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the line is voided, at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_line_reason_is_canonical';
  end if;
  insert into erp.bank_line_decision (decision_id, kind, line_id, reason, actor_id, decided_at)
  values (p_decision_id, 'line_voided', l.line_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The books move matched money from CLEARING to the bank account
-- ---------------------------------------------------------------------------

alter table erp.gl_entry_ledger drop constraint gl_entry_source_kind_is_known;
alter table erp.gl_entry_ledger add constraint gl_entry_source_kind_is_known check (source_kind in (
  'stock', 'stock_cost',
  'invoice', 'invoice_undone',
  'request_approved', 'request_cancelled', 'request_paid', 'request_unpaid',
  'payment_part', 'payment_part_void',
  'petty_spend', 'petty_spend_void', 'petty_top_up',
  'branch_stock', 'branch_month', 'till_day', 'till_day_replaced',
  'journal',
  'fixed_asset', 'fixed_asset_depreciation', 'fixed_asset_disposed', 'fixed_asset_cancelled',
  'bank_match', 'bank_match_undone'));

create or replace function erp.book_bank()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in
    select m.decision_id, m.amount_minor, l.line_date, l.gl_account_id
      from erp.bank_line_decision m
      join erp.bank_statement_ledger l on l.line_id = m.line_id
     where m.kind = 'match_made'
       and l.gl_account_id <> erp.gl_account_for('CLEARING')
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_match' and e.source_id = m.decision_id)
     order by m.seq
  loop
    perform erp.gl_book('bank_match', r.decision_id, 'bank_match', null, null, r.line_date, jsonb_build_array(
      jsonb_build_object('key', 'CLEARING', 'amount', r.amount_minor),
      jsonb_build_object('account_id', r.gl_account_id, 'amount', -r.amount_minor)));
    v_n := v_n + 1;
  end loop;
  for r in
    select u.decision_id, u.match_decision_id, u.decided_at
      from erp.bank_line_decision u
     where u.kind = 'match_undone'
       and exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_match' and e.source_id = u.match_decision_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_match_undone' and e.source_id = u.decision_id)
     order by u.seq
  loop
    perform erp.gl_book_mirror('bank_match_undone', r.decision_id, 'reversal', 'bank_match', null, erp.gl_riyadh_day(r.decided_at),
                               array['bank_match'], array[r.match_decision_id]);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function erp.book_books()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets() + erp.book_bank();
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- An account's lines in a period (two calendar days, the second the day after the last), newest first.
create or replace function erp.bank_lines(p_actor_id uuid, p_gl_account_id uuid, p_from date, p_to date)
returns table (
  line_id uuid, code text, line_date date, direction text, amount_minor bigint, description text, reference text, beneficiary text,
  balance_minor bigint, import_id uuid, import_row integer, kept boolean, status text, matched_minor bigint, rest_minor bigint,
  aside_reason text, void_reason text, last_decision_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days'
      using errcode = 'check_violation', constraint = 'gl_period_is_bounded';
  end if;
  return query
  select l.line_id, 'BL-' || lpad(l.seq::text, 6, '0'), l.line_date, l.direction, l.amount_minor, l.description, l.reference,
         l.beneficiary, l.balance_minor, l.import_id, l.import_row, l.kept,
         case when s.voided then 'voided' when l.direction = 'in' then 'money_in' when s.rest_minor <= 0 then 'matched'
              when s.aside then 'aside' when s.matched_minor > 0 then 'partly' else 'to_match' end,
         s.matched_minor, case when s.voided or l.direction = 'in' then 0 else s.rest_minor end,
         case when s.aside then s.aside_reason end,
         (select d.reason from erp.bank_line_decision d where d.line_id = l.line_id and d.kind = 'line_voided'),
         (select d.decision_id from erp.bank_line_decision d where d.line_id = l.line_id order by d.seq desc limit 1)
    from erp.bank_statement_ledger l
    cross join lateral erp.bank_line_state(l.line_id) s
   where l.gl_account_id = p_gl_account_id and l.line_date >= p_from and l.line_date < p_to
   order by l.line_date desc, l.seq desc;
end;
$$;

-- A line's matches, standing or undone, with what each matched.
create or replace function erp.bank_line_matches(p_actor_id uuid, p_line_id uuid)
returns table (
  match_id uuid, payment_kind text, payment_id uuid, amount_minor bigint, paid_on date, reference text, supplier_id uuid,
  supplier_code text, supplier_en text, supplier_ar text, payment_stands boolean, matched_by_en text, matched_by_ar text,
  matched_at timestamptz, undone boolean, undo_reason text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select m.decision_id, m.payment_kind, m.payment_id, m.amount_minor, p.paid_on, p.reference, p.supplier_id, s.code, s.name_en, s.name_ar,
         coalesce(p.standing, false), a.full_name_en, a.full_name_ar, m.decided_at,
         u.decision_id is not null, u.reason
    from erp.bank_line_decision m
    join erp.person a on a.person_id = m.actor_id
    left join erp.bank_payments_out() p on p.payment_kind = m.payment_kind and p.payment_id = m.payment_id
    left join erp.supplier s on s.supplier_id = p.supplier_id
    left join erp.bank_line_decision u on u.kind = 'match_undone' and u.match_decision_id = m.decision_id
   where m.line_id = p_line_id and m.kind = 'match_made'
   order by m.seq;
end;
$$;

-- Payments a line of money out may be: standing, not matched, no more than is left on it, within 60 days,
-- best first — the same amount, a near day, its reference or its supplier's name in the line.
create or replace function erp.bank_line_suggestions(p_actor_id uuid, p_line_id uuid)
returns table (
  payment_kind text, payment_id uuid, payment_request_id uuid, amount_minor bigint, paid_on date, reference text, supplier_id uuid,
  supplier_code text, supplier_en text, supplier_ar text, score integer, same_amount boolean, days_apart integer,
  same_reference boolean, same_name boolean
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  l erp.bank_statement_ledger;
  s record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.book_books();
  select x.* into l from erp.bank_statement_ledger x where x.line_id = p_line_id;
  if not found then
    raise exception 'no bank line %', p_line_id using errcode = 'no_data_found', constraint = 'bank_line_exists';
  end if;
  select * into s from erp.bank_line_state(l.line_id);
  if s.voided or s.aside or l.direction <> 'out' or s.rest_minor <= 0 then
    return;
  end if;
  return query
  with c as (
    select p.*, su.code as sc, su.name_en as sen, su.name_ar as sar,
           p.amount_minor = s.rest_minor as same_amt,
           abs(p.paid_on - l.line_date) as dd,
           (p.reference is not null and length(btrim(p.reference)) >= 4
             and position(lower(btrim(p.reference)) in lower(concat_ws(' ', l.description, l.reference, l.beneficiary))) > 0) as same_ref,
           (position(lower(su.name_en) in lower(concat_ws(' ', l.description, l.beneficiary))) > 0
             or position(su.name_ar in concat_ws(' ', l.description, l.beneficiary)) > 0) as same_nm
      from erp.bank_payments_out() p
      join erp.supplier su on su.supplier_id = p.supplier_id
     where p.standing and p.amount_minor <= s.rest_minor and abs(p.paid_on - l.line_date) <= 60
       and not exists (select 1 from erp.bank_matches_standing() m where m.payment_kind = p.payment_kind and m.payment_id = p.payment_id)
  )
  select c.payment_kind, c.payment_id, c.payment_request_id, c.amount_minor, c.paid_on, c.reference, c.supplier_id, c.sc, c.sen, c.sar,
         (case when c.same_amt then 50 else 8 end
          + case when c.dd <= 1 then 25 when c.dd <= 3 then 18 when c.dd <= 7 then 8 else 0 end
          + case when c.same_ref then 30 else 0 end
          + case when c.same_nm then 20 else 0 end)::integer,
         c.same_amt, c.dd::integer, c.same_ref, c.same_nm
    from c
   order by 11 desc, c.dd, c.paid_on desc
   limit 25;
end;
$$;

-- A month of one bank account set beside the books: the statement's movement and its last balance,
-- the account's balance in the books at the month's end, and what is still to match.
create or replace function erp.bank_reconciliation(p_actor_id uuid, p_gl_account_id uuid, p_month date)
returns table (
  month date, lines integer, money_in_minor bigint, money_out_minor bigint, statement_balance_minor bigint,
  books_balance_minor bigint, to_match integer, to_match_minor bigint, aside_minor bigint, matched_minor bigint
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_end date := (p_month + interval '1 month')::date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is named by its first day'
      using errcode = 'check_violation', constraint = 'gl_period_month_is_a_first';
  end if;
  perform erp.book_books();
  return query
  with x as (
    select l.*, s.voided, s.aside, s.matched_minor as m, s.rest_minor as rest
      from erp.bank_statement_ledger l cross join lateral erp.bank_line_state(l.line_id) s
     where l.gl_account_id = p_gl_account_id and l.line_date >= p_month and l.line_date < v_end
  )
  select p_month,
         (select count(*)::integer from x where not voided),
         coalesce((select sum(amount_minor) from x where not voided and direction = 'in'), 0)::bigint,
         coalesce((select sum(amount_minor) from x where not voided and direction = 'out'), 0)::bigint,
         (select balance_minor from x where not voided and balance_minor is not null order by line_date desc, seq desc limit 1),
         coalesce((select sum(gl.amount_minor) from erp.gl_line_ledger gl join erp.gl_entry_ledger e on e.entry_id = gl.entry_id
                    where gl.gl_account_id = p_gl_account_id and e.entry_date < v_end), 0)::bigint,
         (select count(*)::integer from x where not voided and direction = 'out' and not aside and rest > 0),
         coalesce((select sum(rest) from x where not voided and direction = 'out' and not aside and rest > 0), 0)::bigint,
         coalesce((select sum(rest) from x where not voided and direction = 'out' and aside), 0)::bigint,
         coalesce((select sum(m) from x where not voided), 0)::bigint;
end;
$$;

-- The files imported, newest first.
create or replace function erp.bank_imports(p_actor_id uuid)
returns table (
  import_id uuid, gl_account_id uuid, file_name text, rows_total integer, imported integer, left_out integer, kept_reason text,
  actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select i.import_id, i.gl_account_id, i.file_name, i.rows_total, i.imported, i.left_out, i.kept_reason, p.full_name_en, p.full_name_ar, i.decided_at
    from erp.bank_import_log i join erp.person p on p.person_id = i.actor_id
   order by i.recorded_at desc
   limit 200;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.bank_import_log enable row level security;
alter table erp.bank_import_log force row level security;
alter table erp.bank_statement_ledger enable row level security;
alter table erp.bank_statement_ledger force row level security;
alter table erp.bank_line_decision enable row level security;
alter table erp.bank_line_decision force row level security;
create policy erp_read_all on erp.bank_import_log for select to erp_read using (true);
create policy erp_read_all on erp.bank_statement_ledger for select to erp_read using (true);
create policy erp_read_all on erp.bank_line_decision for select to erp_read using (true);

revoke all on erp.bank_import_log, erp.bank_statement_ledger, erp.bank_line_decision from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.import_bank_statement(uuid, uuid, text, text, jsonb, text, uuid, timestamptz),
  erp.match_bank_line(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.undo_bank_match(uuid, uuid, text, uuid, timestamptz),
  erp.set_bank_line_aside(uuid, uuid, boolean, text, uuid, timestamptz),
  erp.void_bank_line(uuid, uuid, text, uuid, timestamptz),
  erp.bank_lines(uuid, uuid, date, date),
  erp.bank_line_matches(uuid, uuid),
  erp.bank_line_suggestions(uuid, uuid),
  erp.bank_reconciliation(uuid, uuid, date),
  erp.bank_imports(uuid)
to erp_app;

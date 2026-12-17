-- 0327 · The books, step 10 — bank lines booked to an account, and rules that book them next time
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0328 (proposed) · ADR-0320 · ADR-0314 · ADR-0317 · the Spicy Meal merge plan, Phase F · invariants I-6, I-7
--
-- The Spicy Meal ERP's "Bank lines to book" (owner Q4). 0319 matched a line of money out to the
-- payments already in the books, and only set aside what no payment explained; a bank fee, money
-- in or a transfer between accounts never reached the books. Now:
--
--   A LINE IS BOOKED to one account of the chart by accounts (write on finance.ledger): money out
--   is that account's debit and the bank account's credit, money in the other way round. Only a
--   whole line with nothing matched to it, not voided, in an open month, and never to its own bank
--   account. A line booked is not matched, set aside or voided until it is taken back out of the
--   books, saying why; the books then mirror its entry. A set-aside line may be booked: that is
--   what setting it aside was waiting for.
--
--   A RULE books such lines by themselves: a few letters the bank's description contains (3 to 80,
--   in any case), money in, out or either, and the account. Rules are set whole by accounts, against
--   the decision read, and switched off, never deleted. When the books are brought up to date, every
--   line waiting (not voided, nothing matched, not booked, in an open month) that an active rule fits
--   is booked by the first rule set, as by whoever last set that rule, and says so. A line a person
--   took back out is left for a person: a rule never books it again.
--
-- Nothing talks to a bank (CLAUDE.md §6). Nothing is deleted: bookings and rules are logs.

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

create table erp.bank_rule_decision (
  decision_id    uuid        primary key,
  seq            bigint      generated always as identity constraint bank_rule_decision_seq_key unique,
  rule_id        uuid        not null,
  contains       text        not null constraint bank_rule_contains_is_canonical
                               check (contains = btrim(contains) and length(contains) between 3 and 80),
  direction      text        not null constraint bank_rule_direction_is_known check (direction in ('in', 'out', 'any')),
  gl_account_id  uuid        not null constraint bank_rule_account_exists references erp.gl_account (gl_account_id),
  active         boolean     not null,
  actor_id       uuid        not null references erp.person (person_id),
  decided_at     timestamptz not null,
  recorded_at    timestamptz not null default now()
);

comment on table erp.bank_rule_decision is
  'Each bank rule set or switched off (ADR-0328). Written once; a rule is its latest decision.';

create index bank_rule_decision_rule on erp.bank_rule_decision (rule_id, seq);

-- ---------------------------------------------------------------------------
-- Bookings
-- ---------------------------------------------------------------------------

create table erp.bank_booking_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint bank_booking_decision_seq_key unique,
  kind                 text        not null constraint bank_booking_kind_is_known check (kind in ('booked', 'unbooked')),
  line_id              uuid        not null constraint bank_booking_line_exists references erp.bank_statement_ledger (line_id),
  gl_account_id        uuid        constraint bank_booking_account_exists references erp.gl_account (gl_account_id),
  rule_decision_id     uuid        constraint bank_booking_rule_exists references erp.bank_rule_decision (decision_id),
  booking_decision_id  uuid        constraint bank_booking_undone_exists references erp.bank_booking_decision (decision_id),
  note                 text        constraint bank_booking_note_is_canonical
                                     check (note is null or (note = btrim(note) and length(note) between 1 and 300)),
  actor_id             uuid        not null references erp.person (person_id),
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint bank_booking_shape check (
    case kind
      when 'booked' then gl_account_id is not null and booking_decision_id is null
      else gl_account_id is null and rule_decision_id is null and booking_decision_id is not null and note is not null
    end)
);

comment on table erp.bank_booking_decision is
  'Each bank line booked to an account, by a person or a rule, or taken back out of the books (ADR-0328). Written once.';

create unique index bank_booking_undone_once on erp.bank_booking_decision (booking_decision_id) where kind = 'unbooked';
create index bank_booking_decision_line on erp.bank_booking_decision (line_id, seq);

create trigger bank_rule_decision_append_only
  before update or delete or truncate on erp.bank_rule_decision
  for each statement execute function erp.gl_account_log_is_append_only();
create trigger bank_booking_decision_append_only
  before update or delete or truncate on erp.bank_booking_decision
  for each statement execute function erp.gl_account_log_is_append_only();

-- Rules as they stand: each rule's latest decision.
create or replace function erp.bank_rules_standing()
returns setof erp.bank_rule_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select distinct on (d.rule_id) d.* from erp.bank_rule_decision d order by d.rule_id, d.seq desc
$$;

-- Bookings still standing: booked and not taken back out.
create or replace function erp.bank_bookings_standing()
returns setof erp.bank_booking_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select b.* from erp.bank_booking_decision b
   where b.kind = 'booked'
     and not exists (select 1 from erp.bank_booking_decision u where u.kind = 'unbooked' and u.booking_decision_id = b.decision_id)
$$;

-- A line as it stands, now with whether it is booked, its booking and the account.
drop function erp.bank_line_state(uuid);
create function erp.bank_line_state(p_line_id uuid)
returns table (voided boolean, aside boolean, aside_reason text, matched_minor bigint, rest_minor bigint,
               booked boolean, booking_id uuid, booked_account_id uuid)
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
         l.amount_minor - coalesce((select sum(m.amount_minor) from erp.bank_matches_standing() m where m.line_id = l.line_id), 0)::bigint,
         b.decision_id is not null, b.decision_id, b.gl_account_id
    from erp.bank_statement_ledger l
    left join erp.bank_bookings_standing() b on b.line_id = l.line_id
   where l.line_id = p_line_id
$$;

-- ---------------------------------------------------------------------------
-- Booking a line, by a person or a rule
-- ---------------------------------------------------------------------------

create or replace function erp.assert_bank_booking_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_booking_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.bank_booking_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'bank_booking_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the line again to confirm.';
  end if;
end;
$$;

-- Why a line may not be booked to an account now, or null where it may. The line's lock is held.
create or replace function erp.bank_booking_refusal(p_line_id uuid, p_gl_account_id uuid)
returns text
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  l erp.bank_statement_ledger;
  s record;
begin
  select x.* into l from erp.bank_statement_ledger x where x.line_id = p_line_id;
  if not found then return 'bank_line_exists'; end if;
  select * into s from erp.bank_line_state(l.line_id);
  if s.voided then return 'bank_line_is_voided'; end if;
  if s.booked then return 'bank_line_is_booked'; end if;
  if s.matched_minor > 0 then return 'bank_line_has_matches'; end if;
  if erp.gl_open_day(l.line_date) <> l.line_date then return 'gl_month_closed'; end if;
  if p_gl_account_id is null or not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id and a.active) then
    return 'bank_booking_account_is_active';
  end if;
  if p_gl_account_id = l.gl_account_id then return 'bank_booking_account_is_the_bank'; end if;
  return null;
end;
$$;

create or replace function erp.raise_bank_booking_refusal(p_refusal text, p_line_id uuid)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  case p_refusal
    when 'bank_line_exists' then
      raise exception 'no bank line %', p_line_id using errcode = 'no_data_found', constraint = 'bank_line_exists';
    when 'bank_line_is_voided' then
      raise exception 'this bank line is voided' using errcode = 'restrict_violation', constraint = 'bank_line_is_voided';
    when 'bank_line_is_booked' then
      raise exception 'this bank line is already booked' using errcode = 'restrict_violation', constraint = 'bank_line_is_booked';
    when 'bank_line_has_matches' then
      raise exception 'this bank line is matched to a payment, which is already in the books'
        using errcode = 'restrict_violation', constraint = 'bank_line_has_matches';
    when 'gl_month_closed' then
      raise exception 'the month of this bank line is closed' using errcode = 'restrict_violation', constraint = 'gl_month_closed';
    when 'bank_booking_account_is_active' then
      raise exception 'choose an active account' using errcode = 'restrict_violation', constraint = 'bank_booking_account_is_active';
    else
      raise exception 'choose the other side of the line, not the bank account itself'
        using errcode = 'restrict_violation', constraint = 'bank_booking_account_is_the_bank';
  end case;
end;
$$;

-- A whole line booked to an account by accounts, with a note where they want one.
create or replace function erp.book_bank_line(
  p_decision_id uuid, p_line_id uuid, p_gl_account_id uuid, p_note text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_note    text := nullif(btrim(p_note), '');
  v_refusal text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_bank_booking_is_new(p_decision_id);
  perform erp.book_books();
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || coalesce(p_line_id::text, ''), 0));
  v_refusal := erp.bank_booking_refusal(p_line_id, p_gl_account_id);
  if v_refusal is not null then
    perform erp.raise_bank_booking_refusal(v_refusal, p_line_id);
  end if;
  if v_note is not null and length(v_note) > 300 then
    raise exception 'a note is at most 300 characters' using errcode = 'check_violation', constraint = 'bank_booking_note_is_canonical';
  end if;
  insert into erp.bank_booking_decision (decision_id, kind, line_id, gl_account_id, note, actor_id, decided_at)
  values (p_decision_id, 'booked', p_line_id, p_gl_account_id, v_note, p_actor_id, p_decided_at);
end;
$$;

-- A booking taken back out of the books, saying why, while the line's month is open.
create or replace function erp.unbook_bank_line(
  p_decision_id uuid, p_booking_id uuid, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  b        erp.bank_booking_decision;
  v_day    date;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_bank_booking_is_new(p_decision_id);
  select d.* into b from erp.bank_booking_decision d where d.decision_id = p_booking_id and d.kind = 'booked';
  if not found then
    raise exception 'no bank booking %', p_booking_id using errcode = 'no_data_found', constraint = 'bank_booking_exists';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_line:' || b.line_id::text, 0));
  if exists (select 1 from erp.bank_booking_decision u where u.kind = 'unbooked' and u.booking_decision_id = b.decision_id) then
    raise exception 'this booking is already taken back' using errcode = 'restrict_violation', constraint = 'bank_booking_is_standing';
  end if;
  select l.line_date into v_day from erp.bank_statement_ledger l where l.line_id = b.line_id;
  if erp.gl_open_day(v_day) <> v_day then
    raise exception 'the month of % is closed', v_day using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the line is taken back out of the books, at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_booking_note_is_canonical';
  end if;
  insert into erp.bank_booking_decision (decision_id, kind, line_id, booking_decision_id, note, actor_id, decided_at)
  values (p_decision_id, 'unbooked', b.line_id, b.decision_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

-- A rule set whole, or switched off, against the decision read (null for a new rule).
create or replace function erp.set_bank_rule(
  p_decision_id uuid, p_rule_id uuid, p_contains text, p_direction text, p_gl_account_id uuid, p_active boolean,
  p_expected_decision_id uuid, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_contains text := regexp_replace(btrim(coalesce(p_contains, '')), '\s+', ' ', 'g');
  v_last     uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_rule_decision:' || coalesce(p_decision_id::text, ''), 0));
  if exists (select 1 from erp.bank_rule_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'bank_rule_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the rules again to confirm.';
  end if;
  if p_rule_id is null then
    raise exception 'a rule is named' using errcode = 'check_violation', constraint = 'bank_rule_is_named';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.bank_rule:' || p_rule_id::text, 0));
  select d.decision_id into v_last from erp.bank_rule_decision d where d.rule_id = p_rule_id order by d.seq desc limit 1;
  if v_last is distinct from p_expected_decision_id then
    raise exception 'the rule changed since it was read' using errcode = 'restrict_violation', constraint = 'bank_rule_stale';
  end if;
  if length(v_contains) < 3 or length(v_contains) > 80 then
    raise exception 'a rule names 3 to 80 letters the bank description contains'
      using errcode = 'check_violation', constraint = 'bank_rule_contains_is_canonical';
  end if;
  if p_direction is null or p_direction not in ('in', 'out', 'any') then
    raise exception 'a rule is for money in, out or either' using errcode = 'check_violation', constraint = 'bank_rule_direction_is_known';
  end if;
  if p_active is null then
    raise exception 'say whether the rule is on' using errcode = 'check_violation', constraint = 'bank_rule_active_is_stated';
  end if;
  if p_gl_account_id is null or not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id and a.active) then
    raise exception 'choose an active account' using errcode = 'restrict_violation', constraint = 'bank_booking_account_is_active';
  end if;
  insert into erp.bank_rule_decision (decision_id, rule_id, contains, direction, gl_account_id, active, actor_id, decided_at)
  values (p_decision_id, p_rule_id, v_contains, p_direction, p_gl_account_id, p_active, p_actor_id, p_decided_at);
end;
$$;

-- Every line waiting that an active rule fits, booked by the first rule set, as by whoever last set it.
-- Granted to nobody: the books' sweep calls it. A line busy elsewhere is left for the next sweep, and a
-- line a person took back out of the books is never booked by a rule again.
create or replace function erp.apply_bank_rules()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r   record;
  v_n integer := 0;
begin
  if not exists (select 1 from erp.bank_rules_standing() x where x.active) then
    return 0;
  end if;
  for r in
    select l.line_id, k.decision_id as rule_decision_id, k.gl_account_id, k.actor_id
      from erp.bank_statement_ledger l
      cross join lateral (
        select x.* from erp.bank_rules_standing() x
          join erp.gl_account a on a.gl_account_id = x.gl_account_id and a.active
         where x.active and x.gl_account_id <> l.gl_account_id
           and (x.direction = 'any' or x.direction = l.direction)
           and position(lower(x.contains) in lower(regexp_replace(l.description, '\s+', ' ', 'g'))) > 0
         order by (select min(f.seq) from erp.bank_rule_decision f where f.rule_id = x.rule_id)
         limit 1) k
     where not exists (select 1 from erp.bank_booking_decision b where b.line_id = l.line_id)
       and not exists (select 1 from erp.bank_line_decision d where d.line_id = l.line_id and d.kind in ('line_voided', 'match_made'))
     order by l.seq
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('erp.bank_line:' || r.line_id::text, 0));
    continue when erp.bank_booking_refusal(r.line_id, r.gl_account_id) is not null;
    insert into erp.bank_booking_decision (decision_id, kind, line_id, gl_account_id, rule_decision_id, actor_id, decided_at)
    values (gen_random_uuid(), 'booked', r.line_id, r.gl_account_id, r.rule_decision_id, r.actor_id, now());
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- The books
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
  'bank_match', 'bank_match_undone',
  'customer_invoice', 'customer_invoice_cancelled', 'customer_receipt', 'customer_receipt_cancelled',
  'bank_booking', 'bank_booking_undone'));

-- Money out is the account's debit and the bank's credit; money in, the other way round.
create or replace function erp.book_bank_bookings()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r   record;
  v_n integer := 0;
  v_s bigint;
begin
  for r in
    select b.decision_id, b.gl_account_id, l.gl_account_id as bank_id, l.direction, l.amount_minor, l.line_date
      from erp.bank_booking_decision b
      join erp.bank_statement_ledger l on l.line_id = b.line_id
     where b.kind = 'booked'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_booking' and e.source_id = b.decision_id)
     order by b.seq
  loop
    v_s := case when r.direction = 'out' then r.amount_minor else -r.amount_minor end;
    perform erp.gl_book('bank_booking', r.decision_id, 'bank_booking', null, null, r.line_date, jsonb_build_array(
      jsonb_build_object('account_id', r.gl_account_id, 'amount', v_s),
      jsonb_build_object('account_id', r.bank_id, 'amount', -v_s)));
    v_n := v_n + 1;
  end loop;
  for r in
    select u.decision_id, u.booking_decision_id, u.decided_at
      from erp.bank_booking_decision u
     where u.kind = 'unbooked'
       and exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_booking' and e.source_id = u.booking_decision_id)
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'bank_booking_undone' and e.source_id = u.decision_id)
     order by u.seq
  loop
    perform erp.gl_book_mirror('bank_booking_undone', r.decision_id, 'reversal', 'bank_booking', null, erp.gl_riyadh_day(r.decided_at),
                               array['bank_booking'], array[r.booking_decision_id]);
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
  perform erp.apply_bank_rules();
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets() + erp.book_bank()
       + erp.book_customers() + erp.book_bank_bookings();
end;
$$;

-- ---------------------------------------------------------------------------
-- 0319's routes and reads, now knowing a booked line
-- ---------------------------------------------------------------------------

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
  if s.booked then
    raise exception 'this bank line is booked to an account; take it back out of the books first'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_booked';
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
  if s.booked then
    raise exception 'this bank line is booked to an account; take it back out of the books first'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_booked';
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
  if s.booked then
    raise exception 'this bank line is booked to an account; take it back out of the books first'
      using errcode = 'restrict_violation', constraint = 'bank_line_is_booked';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the line is voided, at most 300 characters'
      using errcode = 'check_violation', constraint = 'bank_line_reason_is_canonical';
  end if;
  insert into erp.bank_line_decision (decision_id, kind, line_id, reason, actor_id, decided_at)
  values (p_decision_id, 'line_voided', l.line_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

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
  if s.voided or s.aside or s.booked or l.direction <> 'out' or s.rest_minor <= 0 then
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

drop function erp.bank_lines(uuid, uuid, date, date);

create or replace function erp.bank_lines(p_actor_id uuid, p_gl_account_id uuid, p_from date, p_to date)
returns table (
  line_id uuid, code text, line_date date, direction text, amount_minor bigint, description text, reference text, beneficiary text,
  balance_minor bigint, import_id uuid, import_row integer, kept boolean, status text, matched_minor bigint, rest_minor bigint,
  aside_reason text, void_reason text, last_decision_id uuid,
  booking_id uuid, booked_account_id uuid, booked_account_code text, booked_account_en text, booked_account_ar text,
  booked_rule_id uuid, booked_note text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.book_books();
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days'
      using errcode = 'check_violation', constraint = 'gl_period_is_bounded';
  end if;
  return query
  select l.line_id, 'BL-' || lpad(l.seq::text, 6, '0'), l.line_date, l.direction, l.amount_minor, l.description, l.reference,
         l.beneficiary, l.balance_minor, l.import_id, l.import_row, l.kept,
         case when s.voided then 'voided' when s.booked then 'booked' when l.direction = 'in' then 'money_in' when s.rest_minor <= 0 then 'matched'
              when s.aside then 'aside' when s.matched_minor > 0 then 'partly' else 'to_match' end,
         s.matched_minor, case when s.voided or s.booked or l.direction = 'in' then 0 else s.rest_minor end,
         case when s.aside then s.aside_reason end,
         (select d.reason from erp.bank_line_decision d where d.line_id = l.line_id and d.kind = 'line_voided'),
         (select d.decision_id from erp.bank_line_decision d where d.line_id = l.line_id order by d.seq desc limit 1),
         s.booking_id, b.gl_account_id, g.code, g.name_en, g.name_ar, f.rule_id, b.note
    from erp.bank_statement_ledger l
    cross join lateral erp.bank_line_state(l.line_id) s
    left join erp.bank_booking_decision b on b.decision_id = s.booking_id
    left join erp.gl_account g on g.gl_account_id = b.gl_account_id
    left join erp.bank_rule_decision f on f.decision_id = b.rule_decision_id
   where l.gl_account_id = p_gl_account_id and l.line_date >= p_from and l.line_date < p_to
   order by l.line_date desc, l.seq desc;
end;
$$;

drop function erp.bank_reconciliation(uuid, uuid, date);

create or replace function erp.bank_reconciliation(p_actor_id uuid, p_gl_account_id uuid, p_month date)
returns table (
  month date, lines integer, money_in_minor bigint, money_out_minor bigint, statement_balance_minor bigint,
  books_balance_minor bigint, to_match integer, to_match_minor bigint, aside_minor bigint, matched_minor bigint,
  booked_minor bigint, in_to_book integer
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
    select l.*, s.voided, s.aside, s.booked, s.matched_minor as m, s.rest_minor as rest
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
         (select count(*)::integer from x where not voided and not booked and direction = 'out' and not aside and rest > 0),
         coalesce((select sum(rest) from x where not voided and not booked and direction = 'out' and not aside and rest > 0), 0)::bigint,
         coalesce((select sum(rest) from x where not voided and not booked and direction = 'out' and aside), 0)::bigint,
         coalesce((select sum(m) from x where not voided), 0)::bigint,
         coalesce((select sum(amount_minor) from x where not voided and booked), 0)::bigint,
         (select count(*)::integer from x where not voided and not booked and direction = 'in');
end;
$$;

-- The rules as they stand, the first set first, with how many lines each booked and how many still stand.
create or replace function erp.bank_rules(p_actor_id uuid)
returns table (
  rule_id uuid, contains text, direction text, gl_account_id uuid, account_code text, account_en text, account_ar text,
  active boolean, lines_booked integer, set_by_en text, set_by_ar text, set_at timestamptz, as_of_decision_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.book_books();
  return query
  select x.rule_id, x.contains, x.direction, x.gl_account_id, a.code, a.name_en, a.name_ar, x.active,
         (select count(*)::integer from erp.bank_bookings_standing() b
            join erp.bank_rule_decision f on f.decision_id = b.rule_decision_id
           where f.rule_id = x.rule_id),
         p.full_name_en, p.full_name_ar, x.decided_at, x.decision_id
    from erp.bank_rules_standing() x
    join erp.gl_account a on a.gl_account_id = x.gl_account_id
    join erp.person p on p.person_id = x.actor_id
   order by (select min(f.seq) from erp.bank_rule_decision f where f.rule_id = x.rule_id);
end;
$$;

-- A line's bookings, standing or taken back, newest first.
create or replace function erp.bank_line_bookings(p_actor_id uuid, p_line_id uuid)
returns table (
  booking_id uuid, gl_account_id uuid, account_code text, account_en text, account_ar text, rule_id uuid, rule_contains text,
  note text, booked_by_en text, booked_by_ar text, booked_at timestamptz, undone boolean, undo_decision_id uuid, undo_reason text,
  undone_by_en text, undone_by_ar text, undone_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select b.decision_id, b.gl_account_id, a.code, a.name_en, a.name_ar, f.rule_id, f.contains, b.note, p.full_name_en, p.full_name_ar,
         b.decided_at, u.decision_id is not null, u.decision_id, u.note, q.full_name_en, q.full_name_ar, u.decided_at
    from erp.bank_booking_decision b
    join erp.gl_account a on a.gl_account_id = b.gl_account_id
    join erp.person p on p.person_id = b.actor_id
    left join erp.bank_rule_decision f on f.decision_id = b.rule_decision_id
    left join erp.bank_booking_decision u on u.kind = 'unbooked' and u.booking_decision_id = b.decision_id
    left join erp.person q on q.person_id = u.actor_id
   where b.line_id = p_line_id and b.kind = 'booked'
   order by b.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.bank_rule_decision enable row level security;
alter table erp.bank_rule_decision force row level security;
alter table erp.bank_booking_decision enable row level security;
alter table erp.bank_booking_decision force row level security;
create policy erp_read_all on erp.bank_rule_decision for select to erp_read using (true);
create policy erp_read_all on erp.bank_booking_decision for select to erp_read using (true);

revoke all on erp.bank_rule_decision, erp.bank_booking_decision from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.book_bank_line(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.unbook_bank_line(uuid, uuid, text, uuid, timestamptz),
  erp.set_bank_rule(uuid, uuid, text, text, uuid, boolean, uuid, uuid, timestamptz),
  erp.bank_rules(uuid),
  erp.bank_line_bookings(uuid, uuid),
  erp.bank_lines(uuid, uuid, date, date),
  erp.bank_reconciliation(uuid, uuid, date)
to erp_app;

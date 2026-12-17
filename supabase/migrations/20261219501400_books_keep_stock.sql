-- 0314 · The books keep themselves, step 2a — every costed stock movement is booked
--
-- Requirements: FIN-001 · FIN-004 · INV-019 · CAP-P02 · PRG-014
-- ADR-0314 (proposed) · the Spicy Meal merge plan, Phase F (the books), step 2 · invariants I-6, I-7
--
-- The Spicy Meal ERP books its own entries from its records: a supplier delivery puts stock in
-- and owes the supplier, a branch order sends stock to a branch's food cost, a count difference,
-- a write-off, a return to a supplier and a factory batch each have their accounts, and a new
-- cost price revalues the shelf. He rebuilds every entry from the records on each read and
-- rewrites them; ours never rewrites a record. Here the source is 0033's cost ledger, which is
-- written once and already says what each movement was worth, so each costed stock decision at
-- a warehouse or factory is booked ONCE, as one balanced entry, and never changed.
--
-- WHAT THIS ADDS
--   erp.gl_entry_ledger      one row per entry: what it books (a stock decision, or a cost a
--                            person set), its day. Append-only.
--   erp.gl_line_ledger       its lines: account, signed halalas (debit +), and where — the
--                            facility, the branch, the supplier. Append-only; every entry sums
--                            to nothing at commit.
--   'account_made'           a chart decision recorded by nobody: the stock account of a
--                            warehouse or factory, made the first time it is booked to (his INV),
--                            numbered in 1311-1349, then 9000-9999.
--   erp.book_stock()         the sweep: costs what is not yet costed (0033), then books every
--                            costed decision not yet booked, oldest first. Granted to nobody;
--                            the books' reads call it, tried under a lock, as the bell's sweep.
--   erp.gl_trial_balance()   per account: before the period, debits, credits, after it.
--   erp.gl_account_lines()   one account's lines in a period.
--
-- WHICH ACCOUNTS (his rules)
--   receipt on an order   stock  /  suppliers (AP), the order's supplier
--   cash purchase         stock  /  cash at head office
--   dispatch              food sent to branches (the branch)  /  stock
--   a shortage back       stock  /  food sent to branches (the branch)
--   count, adjustment     stock  /  count differences; an opening stock import: opening balances
--   a part for a job      maintenance  /  stock
--   waste, damage, expiry waste  /  stock
--   return to a supplier  returns awaiting credit (the supplier)  /  stock
--   production            stock in and out  /  production differences
--   a reversal            the accounts of what it reverses, its amounts mirrored
--   a value the rules add (0033's adjustment: a first price, stock taken past zero, a cost set)
--                         stock  /  stock revalued
--   Branch shelves (his month-end counts), payables, sales and VAT are later steps.

-- ---------------------------------------------------------------------------
-- The chart learns to make an account when the books first need it
-- ---------------------------------------------------------------------------

alter table erp.gl_account_decision drop constraint gl_account_decision_kind_is_known;
alter table erp.gl_account_decision add constraint gl_account_decision_kind_is_known
  check (kind in ('account_standard', 'account_made', 'account_set', 'account_switched_off', 'account_switched_on'));

alter table erp.gl_account_decision drop constraint gl_account_decision_shape;
alter table erp.gl_account_decision add constraint gl_account_decision_shape check (
  case kind
    when 'account_standard'     then actor_id is null and active and sys_key is not null
    when 'account_made'         then actor_id is null and active and sys_key is not null
    when 'account_set'          then actor_id is not null and active
    when 'account_switched_off' then actor_id is not null and not active and reason is not null and sys_key is null
    else                             actor_id is not null and active
  end);

-- A made account's key names what it is for: INV:<facility id>.
alter table erp.gl_account_decision drop constraint gl_account_sys_key_is_canonical;
alter table erp.gl_account_decision add constraint gl_account_sys_key_is_canonical check (
  sys_key is null or sys_key ~ '^[A-Z][A-Z_:]{1,39}$'
  or sys_key ~ '^INV:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

-- The account the books book to for a key: the standard chart's, or, for a warehouse's or a
-- factory's stock, the one made the first time. Inside the sweep, under its lock and the chart's.
create or replace function erp.gl_account_for(p_key text)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id   uuid;
  v_code text;
  f      record;
  v_dec  uuid;
begin
  select a.gl_account_id into v_id from erp.gl_account a where a.sys_key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  if p_key !~ '^INV:' then
    raise exception 'the books have no account for %', p_key
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_account', 0));
  select a.gl_account_id into v_id from erp.gl_account a where a.sys_key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  select x.facility_id, x.code, x.name_en, x.name_ar into f
    from erp.facility x where x.facility_id = substr(p_key, 5)::uuid;
  select c::text into v_code
    from (select generate_series(1311, 1349) c union all select generate_series(9000, 9999)) s
   where not exists (select 1 from erp.gl_account a where a.code = s.c::text)
   order by (s.c >= 9000), s.c
   limit 1;
  v_id := gen_random_uuid();
  v_dec := gen_random_uuid();
  insert into erp.gl_account_decision
    (decision_id, kind, gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, reason, actor_id, decided_at)
  values
    (v_dec, 'account_made', v_id, v_code, p_key, 'asset', 'inventory',
     left('Stock — ' || f.name_en, 120), left('المخزون — ' || f.name_ar, 120), true, null, null, now());
  insert into erp.gl_account (gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, as_of_decision_id)
  values (v_id, v_code, p_key, 'asset', 'inventory', left('Stock — ' || f.name_en, 120), left('المخزون — ' || f.name_ar, 120), true, v_dec);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The ledger
-- ---------------------------------------------------------------------------

create table erp.gl_entry_ledger (
  entry_id     uuid        primary key,
  seq          bigint      generated always as identity constraint gl_entry_ledger_seq_key unique,
  -- What it books: a stock decision (0020), or a cost a person set (0033).
  source_kind  text        not null constraint gl_entry_source_kind_is_known check (source_kind in ('stock', 'stock_cost')),
  source_id    uuid        not null,
  -- For a stock decision, its kind (a reversal names what it reverses in reverses_kind).
  about        text        not null,
  reverses_kind text,
  facility_id  uuid        not null constraint gl_entry_facility_exists references erp.facility (facility_id),
  entry_date   date        not null,
  recorded_at  timestamptz not null default now(),
  constraint gl_entry_books_its_source_once unique (source_kind, source_id)
);

comment on table erp.gl_entry_ledger is
  'Every entry the books booked themselves (FIN-001, ADR-0314): what it books and its day. Written once; a mistake is corrected by a later entry, never by changing this one.';

create table erp.gl_line_ledger (
  entry_id      uuid        not null constraint gl_line_of_an_entry references erp.gl_entry_ledger (entry_id),
  line_no       integer     not null,
  gl_account_id uuid        not null constraint gl_line_account_exists references erp.gl_account (gl_account_id),
  -- Halalas, debit positive, credit negative; never nothing.
  amount_minor  bigint      not null constraint gl_line_is_something check (amount_minor <> 0),
  facility_id   uuid        constraint gl_line_facility_exists references erp.facility (facility_id),
  branch_id     uuid        constraint gl_line_branch_exists references erp.facility (facility_id),
  supplier_id   uuid        constraint gl_line_supplier_exists references erp.supplier (supplier_id),
  constraint gl_line_ledger_pkey primary key (entry_id, line_no)
);

comment on table erp.gl_line_ledger is
  'The lines of every entry (ADR-0314): an account, signed halalas (debit +) and where. Written once; each entry sums to nothing.';

create index ix_gl_line_account on erp.gl_line_ledger (gl_account_id);
create index ix_gl_entry_date on erp.gl_entry_ledger (entry_date);

create trigger gl_entry_ledger_append_only
  before update or delete or truncate on erp.gl_entry_ledger
  for each statement
  execute function erp.gl_account_log_is_append_only();

create trigger gl_line_ledger_append_only
  before update or delete or truncate on erp.gl_line_ledger
  for each statement
  execute function erp.gl_account_log_is_append_only();

-- Every entry balances: checked at commit, once all its lines are in.
create or replace function erp.gl_entry_balances()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_sum numeric;
begin
  select coalesce(sum(l.amount_minor), 0) into v_sum from erp.gl_line_ledger l where l.entry_id = new.entry_id;
  if v_sum <> 0 then
    raise exception 'an entry does not balance: its lines sum to %', v_sum
      using errcode = 'check_violation', constraint = 'gl_entry_balances';
  end if;
  return null;
end;
$$;

create constraint trigger gl_entry_balances
  after insert on erp.gl_line_ledger
  deferrable initially deferred
  for each row
  execute function erp.gl_entry_balances();

-- ---------------------------------------------------------------------------
-- Which account a stock decision's movement books against (his rules)
-- ---------------------------------------------------------------------------

create or replace function erp.gl_stock_contra(p_decision_id uuid)
returns table (sys_key text, branch_id uuid, supplier_id uuid)
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  d record;
begin
  select s.decision_id, s.kind, s.reverses_decision_id into d from erp.stock_decision s where s.decision_id = p_decision_id;
  -- A reversal books against what it reverses; its amounts, from the cost ledger, are mirrored already.
  if d.kind = 'reversal' and d.reverses_decision_id is not null then
    return query select * from erp.gl_stock_contra(d.reverses_decision_id);
    return;
  end if;
  if d.kind = 'receipt' then
    if exists (select 1 from erp.cash_purchase c where c.decision_id = d.decision_id) then
      return query select 'CASH_HQ'::text, null::uuid, null::uuid;
    else
      return query
      select 'AP'::text, null::uuid, o.supplier_id
        from erp.purchase_receipt r join erp.purchase_order o on o.purchase_order_id = r.purchase_order_id
       where r.decision_id = d.decision_id;
      if not found then
        return query select 'AP'::text, null::uuid, null::uuid;
      end if;
    end if;
  elsif d.kind in ('dispatch', 'return') then
    return query
    select 'COGS_FOOD'::text, b.branch_id, null::uuid
      from erp.branch_order_decision b where b.stock_decision_id = d.decision_id
     limit 1;
    if not found then
      return query select 'COGS_FOOD'::text, null::uuid, null::uuid;
    end if;
  elsif d.kind = 'supplier_return' then
    return query
    select 'SUPPLIER_CLAIMS'::text, null::uuid, r.supplier_id from erp.supplier_return r where r.decision_id = d.decision_id;
    if not found then
      return query select 'SUPPLIER_CLAIMS'::text, null::uuid, null::uuid;
    end if;
  elsif d.kind in ('waste', 'damage', 'expiry') then
    return query select 'WASTE'::text, null::uuid, null::uuid;
  elsif d.kind = 'production' then
    return query select 'PROD_VAR'::text, null::uuid, null::uuid;
  elsif exists (select 1 from erp.opening_stock_import_log o where o.decision_id = d.decision_id) then
    return query select 'OPENING'::text, null::uuid, null::uuid;
  elsif exists (select 1 from erp.maintenance_job_part m where m.stock_decision_id = d.decision_id) then
    return query select 'MAINTENANCE'::text, null::uuid, null::uuid;
  else
    return query select 'COUNT_DIFF'::text, null::uuid, null::uuid;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The sweep
-- ---------------------------------------------------------------------------

-- Books every costed stock decision at a warehouse or factory, and every cost a person set, not
-- yet booked, oldest first. Each is one entry, booked once: the cost ledger it reads is written
-- once. A second sweep while one is in flight skips its own; the next read books what it left.
create or replace function erp.book_stock()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r        record;
  c        record;
  v_entry  uuid;
  v_n      integer := 0;
  v_line   integer;
  v_inv    uuid;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.gl_book_sweep', 0)) then
    return 0;
  end if;
  perform erp.cost_stock();

  -- Stock decisions.
  for r in
    select s.decision_id, s.kind, s.facility_id, s.business_date, t.kind as target_kind,
           sum(case l.movement when 'in' then l.value_minor else -l.value_minor end) as moved,
           sum(l.adjustment_minor) as added
      from erp.stock_costing_log g
      join erp.stock_decision s on s.decision_id = g.decision_id
      join erp.facility f on f.facility_id = s.facility_id and f.facility_type in ('warehouse', 'factory')
      left join erp.stock_decision t on t.decision_id = s.reverses_decision_id
      left join erp.stock_cost_ledger l on l.stock_decision_id = s.decision_id
     where not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'stock' and e.source_id = s.decision_id)
     group by s.decision_id, s.kind, s.facility_id, s.business_date, t.kind, g.seq
     order by g.seq
  loop
    v_entry := gen_random_uuid();
    insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, reverses_kind, facility_id, entry_date)
    values (v_entry, 'stock', r.decision_id, r.kind, r.target_kind, r.facility_id, r.business_date);
    v_inv := erp.gl_account_for('INV:' || r.facility_id::text);
    v_line := 0;
    if coalesce(r.moved, 0) + coalesce(r.added, 0) <> 0 then
      v_line := v_line + 1;
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id)
      values (v_entry, v_line, v_inv, r.moved + r.added, r.facility_id);
    end if;
    if coalesce(r.moved, 0) <> 0 then
      select * into c from erp.gl_stock_contra(r.decision_id) limit 1;
      v_line := v_line + 1;
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id, branch_id, supplier_id)
      values (v_entry, v_line, erp.gl_account_for(c.sys_key), -r.moved,
              case when c.branch_id is null then r.facility_id end, c.branch_id, c.supplier_id);
    end if;
    if coalesce(r.added, 0) <> 0 then
      v_line := v_line + 1;
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id)
      values (v_entry, v_line, erp.gl_account_for('REVAL'), -r.added, r.facility_id);
    end if;
    v_n := v_n + 1;
  end loop;

  -- Costs a person set: the shelf revalued.
  for r in
    select l.cost_decision_id, l.facility_id, l.adjustment_minor as added,
           (l.costed_at at time zone f.tz_name)::date as day
      from erp.stock_cost_ledger l
      join erp.facility f on f.facility_id = l.facility_id
     where l.movement = 'cost_set'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'stock_cost' and e.source_id = l.cost_decision_id)
     order by l.cost_entry_id
  loop
    v_entry := gen_random_uuid();
    insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, facility_id, entry_date)
    values (v_entry, 'stock_cost', r.cost_decision_id, 'cost_set', r.facility_id, r.day);
    if r.added <> 0 then
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id) values
        (v_entry, 1, erp.gl_account_for('INV:' || r.facility_id::text), r.added, r.facility_id),
        (v_entry, 2, erp.gl_account_for('REVAL'), -r.added, r.facility_id);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

create or replace function erp.assert_gl_period(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, its last day sent as the day after'
      using errcode = 'check_violation', constraint = 'gl_period_is_bounded';
  end if;
end;
$$;

-- Every account with anything booked, and every active one: what it held before the period,
-- its debits and credits in it, and what it held after. Days run from p_from to before p_to.
create or replace function erp.gl_trial_balance(p_actor_id uuid, p_from date, p_to date)
returns table (
  gl_account_id uuid, code text, account_type text, statement_group text, name_en text, name_ar text, active boolean,
  opening_minor bigint, debit_minor bigint, credit_minor bigint, closing_minor bigint
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  perform erp.book_stock();
  return query
  with s as (
    select l.gl_account_id,
           coalesce(sum(l.amount_minor) filter (where e.entry_date < p_from), 0) as opening,
           coalesce(sum(l.amount_minor) filter (where e.entry_date >= p_from and e.entry_date < p_to and l.amount_minor > 0), 0) as debit,
           coalesce(-sum(l.amount_minor) filter (where e.entry_date >= p_from and e.entry_date < p_to and l.amount_minor < 0), 0) as credit
      from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
     where e.entry_date < p_to
     group by l.gl_account_id
  )
  select a.gl_account_id, a.code, a.account_type, a.statement_group, a.name_en, a.name_ar, a.active,
         coalesce(s.opening, 0)::bigint, coalesce(s.debit, 0)::bigint, coalesce(s.credit, 0)::bigint,
         (coalesce(s.opening, 0) + coalesce(s.debit, 0) - coalesce(s.credit, 0))::bigint
    from erp.gl_account a left join s on s.gl_account_id = a.gl_account_id
   where a.active or s.gl_account_id is not null
   order by a.code;
end;
$$;

-- One account's lines in a period, oldest first, with where and what they book.
create or replace function erp.gl_account_lines(p_actor_id uuid, p_gl_account_id uuid, p_from date, p_to date)
returns table (
  entry_id uuid, seq bigint, entry_date date, source_kind text, source_id uuid, about text, reverses_kind text,
  line_no integer, amount_minor bigint,
  facility_id uuid, facility_code text, facility_en text, facility_ar text,
  branch_id uuid, branch_code text, branch_en text, branch_ar text,
  supplier_id uuid, supplier_code text, supplier_en text, supplier_ar text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  if not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id) then
    raise exception 'no such account'
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  perform erp.book_stock();
  return query
  select e.entry_id, e.seq, e.entry_date, e.source_kind, e.source_id, e.about, e.reverses_kind, l.line_no, l.amount_minor,
         l.facility_id, f.code, f.name_en, f.name_ar,
         l.branch_id, b.code, b.name_en, b.name_ar,
         l.supplier_id, s.code, s.name_en, s.name_ar
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    left join erp.facility f on f.facility_id = l.facility_id
    left join erp.facility b on b.facility_id = l.branch_id
    left join erp.supplier s on s.supplier_id = l.supplier_id
   where l.gl_account_id = p_gl_account_id and e.entry_date >= p_from and e.entry_date < p_to
   order by e.entry_date, e.seq, l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.gl_entry_ledger enable row level security;
alter table erp.gl_entry_ledger force row level security;
alter table erp.gl_line_ledger enable row level security;
alter table erp.gl_line_ledger force row level security;
create policy erp_read_all on erp.gl_entry_ledger for select to erp_read using (true);
create policy erp_read_all on erp.gl_line_ledger for select to erp_read using (true);

revoke execute on all functions in schema erp from public;
revoke all on erp.gl_entry_ledger, erp.gl_line_ledger from public;

grant execute on function
  erp.gl_trial_balance(uuid, date, date),
  erp.gl_account_lines(uuid, uuid, date, date)
to erp_app;

-- 0326 · The books, step 9 — customers who buy on credit: invoices, credit notes, money received
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0327 (proposed) · ADR-0313 · ADR-0315 · ADR-0317 · the Spicy Meal merge plan, Phase F · invariants I-6, I-7
--
-- The Spicy Meal ERP's customers (catering, companies), by his rules (owner Q4):
--
--   A CUSTOMER is kept by accounts (write on finance.customers): a name no other customer has, a
--   Saudi VAT number of 15 digits, a commercial registration number, an address, credit days (0 to
--   365) and a credit limit, each stated, null for none, and whether it is active. No contact
--   person, phone or email is kept, as for suppliers (ADR-0026).
--
--   AN INVOICE is recorded by accounts for an active customer on a day in an open month: its lines
--   (a description, a quantity as decimal text, a price and a VAT rate in basis points), its income
--   account (an active income account, else catering sales), the branch it was for, and the number
--   of the official e-invoice the company's e-invoicing system issued. Nothing here is sent to
--   ZATCA. It is due its customer's credit days after its day, unless a due day is stated. Numbered
--   CI-YYYY-NNNN by its day's year.
--
--   A CREDIT NOTE lowers what an invoice is owed, by accounts, saying why, on a day not before the
--   invoice, for no more than is still owed on it. Numbered CN-YYYY-NNNN.
--
--   MONEY RECEIVED is recorded by accounts into an active cash or bank account, on a day not ahead
--   of today, set against the invoices accounts name, and whatever is left against the oldest
--   open invoices of that customer, then and whenever a new invoice is recorded. Numbered
--   RV-YYYY-NNNN.
--
--   NOTHING IS DELETED. A wrong invoice or credit note is cancelled by the CFO (approve on
--   finance.customers), saying why, only while no money was set against it and no credit note
--   stands on it; after that it is corrected with a credit note. Money received is cancelled the
--   same way, and stops counting against the invoices it was set against.
--
--   THE BOOKS book each invoice (customers, the income account, VAT out), each credit note as its
--   mirror, each receipt (the cash or bank account, customers), and mirror whatever is cancelled.
--   What is owed is worked out from the records when read, never kept.

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------

create table erp.customer_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint customer_decision_seq_key unique,
  kind                 text        not null constraint customer_decision_kind_is_known check (kind in ('customer_added', 'customer_changed')),
  customer_id          uuid        not null,
  name                 text        not null constraint customer_name_is_canonical
                                     check (name = btrim(name) and length(name) between 1 and 120),
  vat_number           text        constraint customer_vat_number_is_saudi check (vat_number ~ '^[0-9]{15}$'),
  cr_number            text        constraint customer_cr_number_is_canonical
                                     check (cr_number = btrim(cr_number) and length(cr_number) between 1 and 30),
  address              text        constraint customer_address_is_canonical
                                     check (address = btrim(address) and length(address) between 1 and 300),
  credit_days          integer     constraint customer_credit_days_are_bounded check (credit_days between 0 and 365),
  credit_limit_minor   bigint      constraint customer_credit_limit_is_minor_units check (credit_limit_minor between 0 and 10000000000000),
  active               boolean     not null,
  actor_id             uuid        not null constraint customer_actor_is_a_person references erp.person (person_id),
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now()
);

comment on table erp.customer_decision is
  'Every customer added or changed (ADR-0327). Written once; no contact person, phone or email is kept.';

create table erp.customer (
  customer_id          uuid        primary key,
  name                 text        not null,
  vat_number           text,
  cr_number            text,
  address              text,
  credit_days          integer,
  credit_limit_minor   bigint,
  active               boolean     not null,
  added_by             uuid        not null references erp.person (person_id),
  as_of_decision_id    uuid        not null constraint customer_as_of_decision references erp.customer_decision (decision_id),
  updated_at           timestamptz not null default now()
);

create unique index customer_name_is_unique on erp.customer (lower(name));

comment on table erp.customer is 'Each customer as its latest decision left it (ADR-0327).';

create trigger customer_decision_append_only
  before update or delete or truncate on erp.customer_decision
  for each statement execute function erp.gl_account_log_is_append_only();

create or replace function erp.customer_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' or new.customer_id <> old.customer_id or new.added_by <> old.added_by then
    raise exception 'a customer is never deleted; one no longer bought from is made inactive'
      using errcode = 'restrict_violation', constraint = 'customer_is_kept';
  end if;
  return new;
end;
$$;

create trigger customer_guard
  before update or delete on erp.customer
  for each row execute function erp.customer_guard();

create or replace function erp.customer_is_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'customers and their records are never deleted'
    using errcode = 'restrict_violation', constraint = 'customer_is_kept';
end;
$$;

create trigger customer_guard_truncate
  before truncate on erp.customer
  for each statement execute function erp.customer_is_never_truncated();

-- ---------------------------------------------------------------------------
-- Invoices and credit notes, money received, and what is set against what
-- ---------------------------------------------------------------------------

create table erp.customer_invoice (
  customer_invoice_id  uuid        primary key,
  number               text        not null constraint customer_invoice_number_is_unique unique
                                     constraint customer_invoice_number_is_canonical check (number ~ '^(CI|CN)-[0-9]{4}-[0-9]{4,}$'),
  kind                 text        not null constraint customer_invoice_kind_is_known check (kind in ('invoice', 'credit')),
  credit_of            uuid        constraint customer_credit_of_exists references erp.customer_invoice (customer_invoice_id),
  einvoice_no          text        constraint customer_einvoice_no_is_canonical
                                     check (einvoice_no = btrim(einvoice_no) and length(einvoice_no) between 1 and 60),
  customer_id          uuid        not null constraint customer_invoice_customer_exists references erp.customer (customer_id),
  invoice_date         date        not null,
  due_date             date        not null,
  branch_id            uuid        constraint customer_invoice_branch_exists references erp.facility (facility_id),
  gl_account_id        uuid        not null constraint customer_invoice_account_exists references erp.gl_account (gl_account_id),
  subtotal_minor       bigint      not null constraint customer_invoice_subtotal_is_something check (subtotal_minor > 0),
  vat_minor            bigint      not null constraint customer_invoice_vat_is_minor_units check (vat_minor >= 0),
  total_minor          bigint      not null,
  notes                text        constraint customer_invoice_notes_are_canonical
                                     check (notes = btrim(notes) and length(notes) between 1 and 500),
  status               text        not null constraint customer_invoice_status_is_known check (status in ('issued', 'cancelled')),
  created_by           uuid        not null references erp.person (person_id),
  created_at           timestamptz not null,
  cancel_decision_id   uuid,
  constraint customer_invoice_totals_add_up check (total_minor = subtotal_minor + vat_minor),
  constraint customer_invoice_due_after_day check (due_date >= invoice_date),
  constraint customer_invoice_credit_holds_together check ((kind = 'credit') = (credit_of is not null))
);

comment on table erp.customer_invoice is
  'Each invoice and credit note recorded for a customer (ADR-0327); written once, then only cancelled.';

create table erp.customer_invoice_line (
  customer_invoice_id  uuid        not null references erp.customer_invoice (customer_invoice_id),
  line_no              integer     not null constraint customer_invoice_line_no_is_bounded check (line_no between 1 and 100),
  description          text        not null constraint customer_invoice_line_description_is_canonical
                                     check (description = btrim(description) and length(description) between 1 and 200),
  quantity             numeric     not null constraint customer_invoice_line_quantity_is_bounded
                                     check (quantity > 0 and quantity <= 1000000 and scale(quantity) <= 3),
  unit_price_minor     bigint      not null constraint customer_invoice_line_price_is_minor_units check (unit_price_minor between 0 and 10000000000000),
  vat_rate_bp          integer     not null constraint customer_invoice_line_vat_rate_is_bounded check (vat_rate_bp between 0 and 10000),
  amount_minor         bigint      not null,
  vat_minor            bigint      not null,
  primary key (customer_invoice_id, line_no)
);

create table erp.customer_receipt (
  customer_receipt_id  uuid        primary key,
  number               text        not null constraint customer_receipt_number_is_unique unique
                                     constraint customer_receipt_number_is_canonical check (number ~ '^RV-[0-9]{4}-[0-9]{4,}$'),
  customer_id          uuid        not null constraint customer_receipt_customer_exists references erp.customer (customer_id),
  receipt_date         date        not null,
  amount_minor         bigint      not null constraint customer_receipt_amount_is_something check (amount_minor > 0 and amount_minor <= 10000000000000),
  gl_account_id        uuid        not null constraint customer_receipt_account_exists references erp.gl_account (gl_account_id),
  reference            text        constraint customer_receipt_reference_is_canonical
                                     check (reference = btrim(reference) and length(reference) between 1 and 80),
  notes                text        constraint customer_receipt_notes_are_canonical
                                     check (notes = btrim(notes) and length(notes) between 1 and 300),
  status               text        not null constraint customer_receipt_status_is_known check (status in ('posted', 'cancelled')),
  created_by           uuid        not null references erp.person (person_id),
  created_at           timestamptz not null,
  cancel_decision_id   uuid
);

comment on table erp.customer_receipt is
  'Each sum of money received from a customer (ADR-0327); written once, then only cancelled.';

create table erp.customer_allocation (
  seq                  bigint      generated always as identity primary key,
  customer_receipt_id  uuid        not null references erp.customer_receipt (customer_receipt_id),
  customer_invoice_id  uuid        not null references erp.customer_invoice (customer_invoice_id),
  amount_minor         bigint      not null constraint customer_allocation_is_something check (amount_minor > 0),
  chosen               boolean     not null,
  allocated_at         timestamptz not null default now()
);

create index customer_allocation_by_invoice on erp.customer_allocation (customer_invoice_id);
create index customer_allocation_by_receipt on erp.customer_allocation (customer_receipt_id);

comment on table erp.customer_allocation is
  'Money received set against an invoice, by accounts (chosen) or the oldest open first (ADR-0327); written once.';

-- A cancellation, by the CFO, saying why.
create table erp.customer_cancel_log (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint customer_cancel_log_seq_key unique,
  customer_invoice_id  uuid        references erp.customer_invoice (customer_invoice_id),
  customer_receipt_id  uuid        references erp.customer_receipt (customer_receipt_id),
  reason               text        not null constraint customer_cancel_reason_is_canonical
                                     check (reason = btrim(reason) and length(reason) between 1 and 300),
  actor_id             uuid        not null references erp.person (person_id),
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint customer_cancel_names_one check ((customer_invoice_id is null) <> (customer_receipt_id is null))
);

comment on table erp.customer_cancel_log is 'Every invoice, credit note or receipt cancelled, and why (ADR-0327). Written once.';

create trigger customer_cancel_log_append_only
  before update or delete or truncate on erp.customer_cancel_log
  for each statement execute function erp.gl_account_log_is_append_only();

-- Written once: an invoice and a receipt change only from standing to cancelled, naming the
-- cancellation; a line and an allocation never change.
create or replace function erp.customer_record_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if tg_table_name = 'customer_invoice' then
      if new.status = 'cancelled' and old.status = 'issued' and new.cancel_decision_id is not null
         and (new.customer_invoice_id, new.number, new.kind, new.credit_of, new.einvoice_no, new.customer_id, new.invoice_date,
              new.due_date, new.branch_id, new.gl_account_id, new.subtotal_minor, new.vat_minor, new.total_minor, new.notes,
              new.created_by, new.created_at)
             is not distinct from
             (old.customer_invoice_id, old.number, old.kind, old.credit_of, old.einvoice_no, old.customer_id, old.invoice_date,
              old.due_date, old.branch_id, old.gl_account_id, old.subtotal_minor, old.vat_minor, old.total_minor, old.notes,
              old.created_by, old.created_at) then
        return new;
      end if;
    elsif tg_table_name = 'customer_receipt' then
      if new.status = 'cancelled' and old.status = 'posted' and new.cancel_decision_id is not null
         and (new.customer_receipt_id, new.number, new.customer_id, new.receipt_date, new.amount_minor, new.gl_account_id,
              new.reference, new.notes, new.created_by, new.created_at)
             is not distinct from
             (old.customer_receipt_id, old.number, old.customer_id, old.receipt_date, old.amount_minor, old.gl_account_id,
              old.reference, old.notes, old.created_by, old.created_at) then
        return new;
      end if;
    end if;
  end if;
  raise exception 'a customer''s invoices, credit notes and money received are written once, and only cancelled'
    using errcode = 'restrict_violation', constraint = 'customer_record_is_fixed';
end;
$$;

create trigger customer_invoice_guard before update or delete on erp.customer_invoice
  for each row execute function erp.customer_record_guard();
create trigger customer_invoice_line_guard before update or delete on erp.customer_invoice_line
  for each row execute function erp.customer_record_guard();
create trigger customer_receipt_guard before update or delete on erp.customer_receipt
  for each row execute function erp.customer_record_guard();
create trigger customer_allocation_guard before update or delete on erp.customer_allocation
  for each row execute function erp.customer_record_guard();
create trigger customer_invoice_guard_truncate before truncate on erp.customer_invoice
  for each statement execute function erp.customer_is_never_truncated();
create trigger customer_invoice_line_guard_truncate before truncate on erp.customer_invoice_line
  for each statement execute function erp.customer_is_never_truncated();
create trigger customer_receipt_guard_truncate before truncate on erp.customer_receipt
  for each statement execute function erp.customer_is_never_truncated();
create trigger customer_allocation_guard_truncate before truncate on erp.customer_allocation
  for each statement execute function erp.customer_is_never_truncated();

-- ---------------------------------------------------------------------------
-- What is still owed
-- ---------------------------------------------------------------------------

-- An invoice's credit notes standing, money set against it from receipts standing, and what is left.
create or replace function erp.customer_invoice_open(p_invoice_id uuid)
returns table (credited_minor bigint, received_minor bigint, open_minor bigint)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  with i as (select * from erp.customer_invoice where customer_invoice_id = p_invoice_id),
       c as (select coalesce(sum(x.total_minor), 0)::bigint s from erp.customer_invoice x
              where x.credit_of = p_invoice_id and x.status = 'issued'),
       r as (select coalesce(sum(a.amount_minor), 0)::bigint s from erp.customer_allocation a
               join erp.customer_receipt rr on rr.customer_receipt_id = a.customer_receipt_id
              where a.customer_invoice_id = p_invoice_id and rr.status = 'posted')
  select c.s, r.s,
         case when i.kind = 'invoice' and i.status = 'issued' then i.total_minor - c.s - r.s else 0 end
    from i, c, r
$$;

-- A receipt's money not yet set against an invoice.
create or replace function erp.customer_receipt_unapplied(p_receipt_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case when r.status = 'posted'
              then r.amount_minor - coalesce((select sum(a.amount_minor) from erp.customer_allocation a
                                               where a.customer_receipt_id = r.customer_receipt_id), 0)
              else 0 end::bigint
    from erp.customer_receipt r where r.customer_receipt_id = p_receipt_id
$$;

-- Money received and not yet set against an invoice goes to the oldest open invoices of that customer.
create or replace function erp.apply_customer_money(p_customer_id uuid)
returns integer
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  r     record;
  i     record;
  v_u   bigint;
  v_o   bigint;
  v_a   bigint;
  v_n   integer := 0;
begin
  for r in select x.customer_receipt_id from erp.customer_receipt x
            where x.customer_id = p_customer_id and x.status = 'posted'
            order by x.receipt_date, x.number loop
    v_u := erp.customer_receipt_unapplied(r.customer_receipt_id);
    continue when v_u <= 0;
    for i in select x.customer_invoice_id from erp.customer_invoice x
              where x.customer_id = p_customer_id and x.kind = 'invoice' and x.status = 'issued'
              order by x.due_date, x.invoice_date, x.number loop
      exit when v_u <= 0;
      select o.open_minor into v_o from erp.customer_invoice_open(i.customer_invoice_id) o;
      continue when v_o <= 0;
      v_a := least(v_u, v_o);
      insert into erp.customer_allocation (customer_receipt_id, customer_invoice_id, amount_minor, chosen)
      values (r.customer_receipt_id, i.customer_invoice_id, v_a, false);
      v_u := v_u - v_a;
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;

-- The next number of a kind in a year: CI, CN or RV, under the numbering's lock.
create or replace function erp.customer_next_number(p_prefix text, p_day date)
returns text
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_y    text := to_char(p_day, 'YYYY');
  v_like text := p_prefix || '-' || v_y || '-%';
  v_next integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_number:' || p_prefix || v_y, 0));
  if p_prefix = 'RV' then
    select coalesce(max(split_part(x.number, '-', 3)::integer), 0) + 1 into v_next from erp.customer_receipt x where x.number like v_like;
  else
    select coalesce(max(split_part(x.number, '-', 3)::integer), 0) + 1 into v_next from erp.customer_invoice x where x.number like v_like;
  end if;
  return p_prefix || '-' || v_y || '-' || lpad(v_next::text, 4, '0');
end;
$$;

create or replace function erp.assert_customer_month_open(p_day date)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if erp.gl_open_day(p_day) <> p_day then
    raise exception 'the month of % is closed', p_day
      using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
end;
$$;

-- An invoice's or credit note's lines, checked: [{description, quantity (decimal text),
-- unit_price_minor, vat_rate_bp}], 1 to 100. Returns them as written, with the subtotal and the VAT,
-- so the invoice is written with its totals before its lines.
create or replace function erp.check_customer_lines(p_lines jsonb, out lines jsonb, out subtotal bigint, out vat bigint)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  l      jsonb;
  n      integer := 0;
  v_q    numeric;
  v_p    bigint;
  v_r    integer;
  v_d    text;
  v_amt  bigint;
  v_vat  bigint;
begin
  subtotal := 0;
  vat := 0;
  lines := '[]'::jsonb;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 100 then
    raise exception 'an invoice has 1 to 100 lines'
      using errcode = 'check_violation', constraint = 'customer_invoice_lines_are_bounded';
  end if;
  for l in select value from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if jsonb_typeof(l) <> 'object' or jsonb_typeof(l -> 'description') <> 'string' or jsonb_typeof(l -> 'quantity') <> 'string'
       or jsonb_typeof(l -> 'unit_price_minor') <> 'number' or jsonb_typeof(l -> 'vat_rate_bp') <> 'number' then
      raise exception 'line %: a description, a quantity as text, a price and a VAT rate', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_shape';
    end if;
    v_d := btrim(l ->> 'description');
    if v_d = '' or length(v_d) > 200 then
      raise exception 'line %: describe what was sold, at most 200 characters', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_description_is_canonical';
    end if;
    if (l ->> 'quantity') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' then
      raise exception 'line %: a quantity is a number with at most three decimals', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_quantity_is_bounded';
    end if;
    v_q := (l ->> 'quantity')::numeric;
    if (l ->> 'unit_price_minor') !~ '^[0-9]{1,14}$' or (l ->> 'vat_rate_bp') !~ '^[0-9]{1,5}$' then
      raise exception 'line %: the price and the VAT rate are whole numbers', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_shape';
    end if;
    v_p := (l ->> 'unit_price_minor')::bigint;
    v_r := (l ->> 'vat_rate_bp')::integer;
    v_amt := round(v_q * v_p)::bigint;
    v_vat := round(v_amt::numeric * v_r / 10000)::bigint;
    if v_p > 10000000000000 or v_r > 10000 then
      raise exception 'line %: the price or the VAT rate is too large', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_shape';
    end if;
    if v_q <= 0 then
      raise exception 'line %: a quantity is more than nothing', n
        using errcode = 'check_violation', constraint = 'customer_invoice_line_quantity_is_bounded';
    end if;
    lines := lines || jsonb_build_array(jsonb_build_object('line_no', n, 'description', v_d, 'quantity', v_q,
      'unit_price_minor', v_p, 'vat_rate_bp', v_r, 'amount_minor', v_amt, 'vat_minor', v_vat));
    subtotal := subtotal + v_amt;
    vat := vat + v_vat;
  end loop;
  if subtotal <= 0 then
    raise exception 'the total is more than nothing'
      using errcode = 'check_violation', constraint = 'customer_invoice_subtotal_is_something';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------

-- A customer added or changed, stated whole, against the decision read (null for a new one).
create or replace function erp.set_customer(
  p_decision_id          uuid,
  p_customer_id          uuid,
  p_name                 text,
  p_vat_number           text,
  p_cr_number            text,
  p_address              text,
  p_credit_days          integer,
  p_credit_limit_minor   bigint,
  p_active               boolean,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c      erp.customer;
  v_name text := btrim(p_name);
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.customer_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'customer_decision_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.customer', 0));
  select x.* into c from erp.customer x where x.customer_id = p_customer_id for update;
  if c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this customer has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'customer_stale';
  end if;
  if v_name is null or v_name = '' or length(v_name) > 120 then
    raise exception 'a customer has a name, at most 120 characters'
      using errcode = 'check_violation', constraint = 'customer_name_is_canonical';
  end if;
  if exists (select 1 from erp.customer x where lower(x.name) = lower(v_name) and x.customer_id <> p_customer_id) then
    raise exception 'another customer has this name'
      using errcode = 'unique_violation', constraint = 'customer_name_is_unique';
  end if;
  if p_vat_number is not null and p_vat_number !~ '^[0-9]{15}$' then
    raise exception 'a Saudi VAT number has 15 digits'
      using errcode = 'check_violation', constraint = 'customer_vat_number_is_saudi';
  end if;
  if p_credit_days is not null and p_credit_days not between 0 and 365 then
    raise exception 'credit days are 0 to 365'
      using errcode = 'check_violation', constraint = 'customer_credit_days_are_bounded';
  end if;
  if p_active is null then
    raise exception 'say whether the customer is active'
      using errcode = 'check_violation', constraint = 'customer_decision_shape';
  end if;
  insert into erp.customer_decision (decision_id, kind, customer_id, name, vat_number, cr_number, address, credit_days,
                                     credit_limit_minor, active, actor_id, decided_at)
  values (p_decision_id, case when c.customer_id is null then 'customer_added' else 'customer_changed' end, p_customer_id,
          v_name, p_vat_number, nullif(btrim(p_cr_number), ''), nullif(btrim(p_address), ''), p_credit_days,
          p_credit_limit_minor, p_active, p_actor_id, p_decided_at);
  if c.customer_id is null then
    insert into erp.customer (customer_id, name, vat_number, cr_number, address, credit_days, credit_limit_minor, active,
                              added_by, as_of_decision_id)
    values (p_customer_id, v_name, p_vat_number, nullif(btrim(p_cr_number), ''), nullif(btrim(p_address), ''), p_credit_days,
            p_credit_limit_minor, p_active, p_actor_id, p_decision_id);
  else
    update erp.customer
       set name = v_name, vat_number = p_vat_number, cr_number = nullif(btrim(p_cr_number), ''),
           address = nullif(btrim(p_address), ''), credit_days = p_credit_days, credit_limit_minor = p_credit_limit_minor,
           active = p_active, as_of_decision_id = p_decision_id, updated_at = now()
     where customer_id = p_customer_id;
  end if;
end;
$$;

-- An invoice recorded. Returns its number.
create or replace function erp.record_customer_invoice(
  p_invoice_id    uuid,
  p_customer_id   uuid,
  p_invoice_date  date,
  p_due_date      date,
  p_branch_id     uuid,
  p_gl_account_id uuid,
  p_einvoice_no   text,
  p_notes         text,
  p_lines         jsonb,
  p_actor_id      uuid,
  p_decided_at    timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c        erp.customer;
  v_acc    uuid;
  v_due    date;
  v_no     text;
  v_ein    text := nullif(btrim(p_einvoice_no), '');
  v_t      record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_invoice:' || p_invoice_id::text, 0));
  if exists (select 1 from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id) then
    raise exception 'invoice % is already recorded', p_invoice_id
      using errcode = 'unique_violation', constraint = 'customer_invoice_pkey';
  end if;
  select x.* into c from erp.customer x where x.customer_id = p_customer_id for update;
  if not found or not c.active then
    raise exception 'choose an active customer'
      using errcode = 'restrict_violation', constraint = 'customer_is_active';
  end if;
  if p_invoice_date is null then
    raise exception 'an invoice states its day'
      using errcode = 'check_violation', constraint = 'customer_invoice_day_is_stated';
  end if;
  perform erp.assert_customer_month_open(p_invoice_date);
  v_due := coalesce(p_due_date, p_invoice_date + coalesce(c.credit_days, 0));
  if v_due < p_invoice_date then
    raise exception 'the due day is not before the invoice day'
      using errcode = 'check_violation', constraint = 'customer_invoice_due_after_day';
  end if;
  if p_branch_id is not null and not exists (select 1 from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch') then
    raise exception 'no such branch'
      using errcode = 'foreign_key_violation', constraint = 'customer_invoice_branch_exists';
  end if;
  if p_gl_account_id is null then
    v_acc := erp.gl_account_for('SALES_CATERING');
  elsif exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id and a.active and a.account_type = 'income') then
    v_acc := p_gl_account_id;
  else
    raise exception 'choose an active income account'
      using errcode = 'restrict_violation', constraint = 'customer_invoice_account_is_income';
  end if;
  if v_ein is not null then
    if length(v_ein) > 60 then
      raise exception 'an e-invoice number is at most 60 characters'
        using errcode = 'check_violation', constraint = 'customer_einvoice_no_is_canonical';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('erp.customer_einvoice:' || v_ein, 0));
    if exists (select 1 from erp.customer_invoice x where x.einvoice_no = v_ein and x.status = 'issued') then
      raise exception 'e-invoice % is already recorded', v_ein
        using errcode = 'unique_violation', constraint = 'customer_einvoice_no_is_unique';
    end if;
  end if;
  if p_notes is not null and (btrim(p_notes) = '' or length(btrim(p_notes)) > 500) then
    raise exception 'notes are at most 500 characters'
      using errcode = 'check_violation', constraint = 'customer_invoice_notes_are_canonical';
  end if;
  select * into v_t from erp.check_customer_lines(p_lines);
  v_no := erp.customer_next_number('CI', p_invoice_date);
  insert into erp.customer_invoice (customer_invoice_id, number, kind, einvoice_no, customer_id, invoice_date, due_date, branch_id,
                                    gl_account_id, subtotal_minor, vat_minor, total_minor, notes, status, created_by, created_at)
  values (p_invoice_id, v_no, 'invoice', v_ein, c.customer_id, p_invoice_date, v_due, p_branch_id, v_acc, v_t.subtotal, v_t.vat,
          v_t.subtotal + v_t.vat, nullif(btrim(p_notes), ''), 'issued', p_actor_id, p_decided_at);
  insert into erp.customer_invoice_line (customer_invoice_id, line_no, description, quantity, unit_price_minor, vat_rate_bp,
                                         amount_minor, vat_minor)
  select p_invoice_id, x.line_no, x.description, x.quantity, x.unit_price_minor, x.vat_rate_bp, x.amount_minor, x.vat_minor
    from jsonb_to_recordset(v_t.lines) as x (line_no integer, description text, quantity numeric, unit_price_minor bigint,
                                             vat_rate_bp integer, amount_minor bigint, vat_minor bigint);
  perform erp.apply_customer_money(c.customer_id);
  return v_no;
end;
$$;

-- A credit note against an issued invoice, saying why. Returns its number.
create or replace function erp.record_customer_credit(
  p_credit_id    uuid,
  p_invoice_id   uuid,
  p_credit_date  date,
  p_einvoice_no  text,
  p_reason       text,
  p_lines        jsonb,
  p_actor_id     uuid,
  p_decided_at   timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i        erp.customer_invoice;
  v_open   bigint;
  v_no     text;
  v_reason text := nullif(btrim(p_reason), '');
  v_t      record;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_invoice:' || p_credit_id::text, 0));
  if exists (select 1 from erp.customer_invoice x where x.customer_invoice_id = p_credit_id) then
    raise exception 'credit note % is already recorded', p_credit_id
      using errcode = 'unique_violation', constraint = 'customer_invoice_pkey';
  end if;
  select x.* into i from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id for update;
  if not found then
    raise exception 'no invoice %', p_invoice_id using errcode = 'no_data_found', constraint = 'customer_invoice_exists';
  end if;
  if i.kind <> 'invoice' or i.status <> 'issued' then
    raise exception 'a credit note is made against an issued invoice'
      using errcode = 'restrict_violation', constraint = 'customer_credit_on_issued_invoice';
  end if;
  if p_credit_date is null or p_credit_date < i.invoice_date then
    raise exception 'a credit note is not dated before its invoice'
      using errcode = 'check_violation', constraint = 'customer_credit_day_after_invoice';
  end if;
  perform erp.assert_customer_month_open(p_credit_date);
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the credit note is given, at most 300 characters'
      using errcode = 'check_violation', constraint = 'customer_invoice_notes_are_canonical';
  end if;
  if p_einvoice_no is not null and (btrim(p_einvoice_no) = '' or length(btrim(p_einvoice_no)) > 60) then
    raise exception 'an e-invoice number is at most 60 characters'
      using errcode = 'check_violation', constraint = 'customer_einvoice_no_is_canonical';
  end if;
  select o.open_minor into v_open from erp.customer_invoice_open(i.customer_invoice_id) o;
  select * into v_t from erp.check_customer_lines(p_lines);
  if v_t.subtotal + v_t.vat > v_open then
    raise exception 'the credit note is more than is still owed on % (% halalas)', i.number, v_open
      using errcode = 'restrict_violation', constraint = 'customer_credit_within_open';
  end if;
  v_no := erp.customer_next_number('CN', p_credit_date);
  insert into erp.customer_invoice (customer_invoice_id, number, kind, credit_of, einvoice_no, customer_id, invoice_date, due_date,
                                    branch_id, gl_account_id, subtotal_minor, vat_minor, total_minor, notes, status, created_by, created_at)
  values (p_credit_id, v_no, 'credit', i.customer_invoice_id, nullif(btrim(p_einvoice_no), ''), i.customer_id, p_credit_date,
          p_credit_date, i.branch_id, i.gl_account_id, v_t.subtotal, v_t.vat, v_t.subtotal + v_t.vat, v_reason, 'issued',
          p_actor_id, p_decided_at);
  insert into erp.customer_invoice_line (customer_invoice_id, line_no, description, quantity, unit_price_minor, vat_rate_bp,
                                         amount_minor, vat_minor)
  select p_credit_id, x.line_no, x.description, x.quantity, x.unit_price_minor, x.vat_rate_bp, x.amount_minor, x.vat_minor
    from jsonb_to_recordset(v_t.lines) as x (line_no integer, description text, quantity numeric, unit_price_minor bigint,
                                             vat_rate_bp integer, amount_minor bigint, vat_minor bigint);
  return v_no;
end;
$$;

-- Money received, set against the invoices named ([{invoice_id, amount_minor}]) and the rest against
-- the oldest open. Returns its number.
create or replace function erp.record_customer_receipt(
  p_receipt_id    uuid,
  p_customer_id   uuid,
  p_receipt_date  date,
  p_amount_minor  bigint,
  p_gl_account_id uuid,
  p_reference     text,
  p_notes         text,
  p_allocations   jsonb,
  p_actor_id      uuid,
  p_decided_at    timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c      erp.customer;
  v_no   text;
  v_left bigint;
  a      jsonb;
  v_inv  uuid;
  v_amt  bigint;
  v_open bigint;
  v_seen uuid[] := '{}';
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'write', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_receipt:' || p_receipt_id::text, 0));
  if exists (select 1 from erp.customer_receipt x where x.customer_receipt_id = p_receipt_id) then
    raise exception 'receipt % is already recorded', p_receipt_id
      using errcode = 'unique_violation', constraint = 'customer_receipt_pkey';
  end if;
  select x.* into c from erp.customer x where x.customer_id = p_customer_id for update;
  if not found then
    raise exception 'no customer %', p_customer_id using errcode = 'no_data_found', constraint = 'customer_exists';
  end if;
  if p_receipt_date is null or p_receipt_date > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'the day money was received is stated, and not ahead of today'
      using errcode = 'check_violation', constraint = 'customer_receipt_day_is_stated';
  end if;
  perform erp.assert_customer_month_open(p_receipt_date);
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > 10000000000000 then
    raise exception 'the money received is more than nothing'
      using errcode = 'check_violation', constraint = 'customer_receipt_amount_is_something';
  end if;
  if p_gl_account_id is null or not exists (
       select 1 from erp.gl_account g where g.gl_account_id = p_gl_account_id and g.active and g.statement_group = 'cash') then
    raise exception 'choose the bank or cash account the money went into'
      using errcode = 'restrict_violation', constraint = 'customer_receipt_account_is_cash';
  end if;
  if p_reference is not null and (btrim(p_reference) = '' or length(btrim(p_reference)) > 80) then
    raise exception 'a reference is at most 80 characters'
      using errcode = 'check_violation', constraint = 'customer_receipt_reference_is_canonical';
  end if;
  if p_notes is not null and (btrim(p_notes) = '' or length(btrim(p_notes)) > 300) then
    raise exception 'notes are at most 300 characters'
      using errcode = 'check_violation', constraint = 'customer_receipt_notes_are_canonical';
  end if;
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' or jsonb_array_length(p_allocations) > 200 then
    raise exception 'the invoices money is set against are a list, at most 200'
      using errcode = 'check_violation', constraint = 'customer_allocation_shape';
  end if;
  v_no := erp.customer_next_number('RV', p_receipt_date);
  insert into erp.customer_receipt (customer_receipt_id, number, customer_id, receipt_date, amount_minor, gl_account_id, reference,
                                    notes, status, created_by, created_at)
  values (p_receipt_id, v_no, c.customer_id, p_receipt_date, p_amount_minor, p_gl_account_id, nullif(btrim(p_reference), ''),
          nullif(btrim(p_notes), ''), 'posted', p_actor_id, p_decided_at);
  v_left := p_amount_minor;
  for a in select value from jsonb_array_elements(p_allocations) loop
    if jsonb_typeof(a) <> 'object' or jsonb_typeof(a -> 'invoice_id') <> 'string' or jsonb_typeof(a -> 'amount_minor') <> 'number'
       or (a ->> 'amount_minor') !~ '^[0-9]+$' then
      raise exception 'each names an invoice and a whole amount'
        using errcode = 'check_violation', constraint = 'customer_allocation_shape';
    end if;
    begin
      v_inv := (a ->> 'invoice_id')::uuid;
    exception when others then
      raise exception 'an invoice is named by its id' using errcode = 'check_violation', constraint = 'customer_allocation_shape';
    end;
    v_amt := (a ->> 'amount_minor')::bigint;
    if not exists (select 1 from erp.customer_invoice x where x.customer_invoice_id = v_inv and x.customer_id = c.customer_id
                     and x.kind = 'invoice' and x.status = 'issued') then
      raise exception 'no open invoice % of this customer', v_inv
        using errcode = 'restrict_violation', constraint = 'customer_allocation_invoice_is_theirs';
    end if;
    if v_inv = any (v_seen) then
      raise exception 'an invoice is listed once'
        using errcode = 'check_violation', constraint = 'customer_allocation_shape';
    end if;
    v_seen := v_seen || v_inv;
    continue when v_amt = 0;
    select o.open_minor into v_open from erp.customer_invoice_open(v_inv) o;
    if v_amt > v_open then
      raise exception 'more than is owed on an invoice'
        using errcode = 'restrict_violation', constraint = 'customer_allocation_within_open';
    end if;
    if v_amt > v_left then
      raise exception 'the amounts set against invoices are more than the money received'
        using errcode = 'restrict_violation', constraint = 'customer_allocation_within_receipt';
    end if;
    insert into erp.customer_allocation (customer_receipt_id, customer_invoice_id, amount_minor, chosen)
    values (p_receipt_id, v_inv, v_amt, true);
    v_left := v_left - v_amt;
  end loop;
  perform erp.apply_customer_money(c.customer_id);
  return v_no;
end;
$$;

-- An invoice, credit note or receipt cancelled by the CFO, saying why.
create or replace function erp.cancel_customer_record(
  p_decision_id  uuid,
  p_invoice_id   uuid,
  p_receipt_id   uuid,
  p_reason       text,
  p_actor_id     uuid,
  p_decided_at   timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i        erp.customer_invoice;
  r        erp.customer_receipt;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'approve', null);
  perform pg_advisory_xact_lock(hashtextextended('erp.customer_cancel_log:' || p_decision_id::text, 0));
  if exists (select 1 from erp.customer_cancel_log d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'customer_cancel_log_pkey';
  end if;
  if (p_invoice_id is null) = (p_receipt_id is null) then
    raise exception 'name one invoice, credit note or receipt'
      using errcode = 'check_violation', constraint = 'customer_cancel_names_one';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why it is cancelled, at most 300 characters'
      using errcode = 'check_violation', constraint = 'customer_cancel_reason_is_canonical';
  end if;
  if p_invoice_id is not null then
    select x.* into i from erp.customer_invoice x where x.customer_invoice_id = p_invoice_id for update;
    if not found then
      raise exception 'no invoice %', p_invoice_id using errcode = 'no_data_found', constraint = 'customer_invoice_exists';
    end if;
    if i.status <> 'issued'
       or exists (select 1 from erp.customer_allocation a join erp.customer_receipt rr on rr.customer_receipt_id = a.customer_receipt_id
                   where a.customer_invoice_id = i.customer_invoice_id and rr.status = 'posted')
       or exists (select 1 from erp.customer_invoice x where x.credit_of = i.customer_invoice_id and x.status = 'issued') then
      raise exception 'only an issued invoice with no money set against it and no credit note on it is cancelled; give a credit note instead'
        using errcode = 'restrict_violation', constraint = 'customer_invoice_cannot_cancel';
    end if;
    perform erp.assert_customer_month_open(i.invoice_date);
    insert into erp.customer_cancel_log (decision_id, customer_invoice_id, reason, actor_id, decided_at)
    values (p_decision_id, i.customer_invoice_id, v_reason, p_actor_id, p_decided_at);
    update erp.customer_invoice set status = 'cancelled', cancel_decision_id = p_decision_id
     where customer_invoice_id = i.customer_invoice_id;
    -- money a credit note's cancellation leaves owed is set again from what is unapplied
    perform erp.apply_customer_money(i.customer_id);
  else
    select x.* into r from erp.customer_receipt x where x.customer_receipt_id = p_receipt_id for update;
    if not found then
      raise exception 'no receipt %', p_receipt_id using errcode = 'no_data_found', constraint = 'customer_receipt_exists';
    end if;
    if r.status <> 'posted' then
      raise exception 'this money received is already cancelled'
        using errcode = 'restrict_violation', constraint = 'customer_receipt_cannot_cancel';
    end if;
    perform erp.assert_customer_month_open(r.receipt_date);
    insert into erp.customer_cancel_log (decision_id, customer_receipt_id, reason, actor_id, decided_at)
    values (p_decision_id, r.customer_receipt_id, v_reason, p_actor_id, p_decided_at);
    update erp.customer_receipt set status = 'cancelled', cancel_decision_id = p_decision_id
     where customer_receipt_id = r.customer_receipt_id;
    -- what it paid is owed again, and money left over from other receipts goes to it
    perform erp.apply_customer_money(r.customer_id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The books book customers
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
  'customer_invoice', 'customer_invoice_cancelled', 'customer_receipt', 'customer_receipt_cancelled'));

create or replace function erp.book_customers()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i     erp.customer_invoice;
  r     erp.customer_receipt;
  s     integer;
  v_n   integer := 0;
  v_at  timestamptz;
begin
  for i in select x.* from erp.customer_invoice x order by x.created_at, x.number loop
    if not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'customer_invoice' and e.source_id = i.customer_invoice_id) then
      -- one cancelled before it was booked books nothing
      continue when i.status = 'cancelled';
      s := case when i.kind = 'invoice' then 1 else -1 end;
      perform erp.gl_book('customer_invoice', i.customer_invoice_id, i.kind, null, i.branch_id, i.invoice_date,
        jsonb_build_array(
          jsonb_build_object('key', 'AR', 'amount', s * i.total_minor),
          jsonb_build_object('account_id', i.gl_account_id, 'amount', -s * i.subtotal_minor, 'branch_id', i.branch_id),
          jsonb_build_object('key', 'VAT_OUTPUT', 'amount', -s * i.vat_minor)));
      v_n := v_n + 1;
    elsif i.status = 'cancelled'
          and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'customer_invoice_cancelled' and e.source_id = i.customer_invoice_id) then
      select d.decided_at into v_at from erp.customer_cancel_log d where d.decision_id = i.cancel_decision_id;
      perform erp.gl_book_mirror('customer_invoice_cancelled', i.customer_invoice_id, 'reversal', 'customer_invoice', i.branch_id,
                                 erp.gl_riyadh_day(v_at), array['customer_invoice'], array[i.customer_invoice_id]);
      v_n := v_n + 1;
    end if;
  end loop;
  for r in select x.* from erp.customer_receipt x order by x.created_at, x.number loop
    if not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'customer_receipt' and e.source_id = r.customer_receipt_id) then
      continue when r.status = 'cancelled';
      perform erp.gl_book('customer_receipt', r.customer_receipt_id, 'customer_receipt', null, null, r.receipt_date,
        jsonb_build_array(
          jsonb_build_object('account_id', r.gl_account_id, 'amount', r.amount_minor),
          jsonb_build_object('key', 'AR', 'amount', -r.amount_minor)));
      v_n := v_n + 1;
    elsif r.status = 'cancelled'
          and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'customer_receipt_cancelled' and e.source_id = r.customer_receipt_id) then
      select d.decided_at into v_at from erp.customer_cancel_log d where d.decision_id = r.cancel_decision_id;
      perform erp.gl_book_mirror('customer_receipt_cancelled', r.customer_receipt_id, 'reversal', 'customer_receipt', null,
                                 erp.gl_riyadh_day(v_at), array['customer_receipt'], array[r.customer_receipt_id]);
      v_n := v_n + 1;
    end if;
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
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets() + erp.book_bank()
       + erp.book_customers();
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads: organisation-wide, on read on finance.customers
-- ---------------------------------------------------------------------------

-- Every customer with what it owes now: open invoices less money received not yet set against one,
-- what of that is overdue on a stated day, and how many invoices are open.
create or replace function erp.customers(p_actor_id uuid, p_day date)
returns table (
  customer_id uuid, name text, vat_number text, cr_number text, address text, credit_days integer,
  credit_limit_minor bigint, active boolean, owed_minor bigint, overdue_minor bigint, unapplied_minor bigint,
  open_invoices integer, as_of_decision_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  if p_day is null then
    raise exception 'the day overdue is counted on is stated'
      using errcode = 'check_violation', constraint = 'customer_day_is_stated';
  end if;
  return query
  with o as (
    select i.customer_id, i.due_date, (select x.open_minor from erp.customer_invoice_open(i.customer_invoice_id) x) as open_minor
      from erp.customer_invoice i where i.kind = 'invoice' and i.status = 'issued'
  ), oc as (
    select o.customer_id, sum(o.open_minor)::bigint as owed, sum(o.open_minor) filter (where o.due_date < p_day)::bigint as overdue,
           count(*) filter (where o.open_minor > 0)::integer as n
      from o group by o.customer_id
  ), u as (
    select r.customer_id, sum(erp.customer_receipt_unapplied(r.customer_receipt_id))::bigint as unapplied
      from erp.customer_receipt r where r.status = 'posted' group by r.customer_id
  )
  select c.customer_id, c.name, c.vat_number, c.cr_number, c.address, c.credit_days, c.credit_limit_minor, c.active,
         coalesce(oc.owed, 0) - coalesce(u.unapplied, 0), coalesce(oc.overdue, 0), coalesce(u.unapplied, 0),
         coalesce(oc.n, 0), c.as_of_decision_id
    from erp.customer c
    left join oc on oc.customer_id = c.customer_id
    left join u on u.customer_id = c.customer_id
   order by c.active desc, lower(c.name);
end;
$$;

-- One customer's decisions, newest first.
create or replace function erp.customer_history(p_actor_id uuid, p_customer_id uuid)
returns table (
  decision_id uuid, kind text, name text, vat_number text, cr_number text, address text, credit_days integer,
  credit_limit_minor bigint, active boolean, actor_id uuid, actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  if not exists (select 1 from erp.customer c where c.customer_id = p_customer_id) then
    raise exception 'no customer %', p_customer_id using errcode = 'no_data_found', constraint = 'customer_exists';
  end if;
  return query
  select d.decision_id, d.kind, d.name, d.vat_number, d.cr_number, d.address, d.credit_days, d.credit_limit_minor, d.active,
         d.actor_id, p.full_name_en, p.full_name_ar, d.decided_at
    from erp.customer_decision d join erp.person p on p.person_id = d.actor_id
   where d.customer_id = p_customer_id
   order by d.seq desc;
end;
$$;

-- Invoices and credit notes, of one customer or all (null), newest first, with what is still owed.
create or replace function erp.customer_invoices(p_actor_id uuid, p_customer_id uuid)
returns table (
  customer_invoice_id uuid, number text, kind text, credit_of uuid, credit_of_number text, einvoice_no text,
  customer_id uuid, customer_name text, invoice_date date, due_date date, branch_id uuid, branch_code text,
  branch_en text, branch_ar text, gl_account_id uuid, account_code text, account_en text, account_ar text,
  subtotal_minor bigint, vat_minor bigint, total_minor bigint, credited_minor bigint, received_minor bigint,
  open_minor bigint, notes text, status text, created_by uuid, created_en text, created_ar text, created_at timestamptz,
  cancel_reason text, cancelled_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  return query
  select i.customer_invoice_id, i.number, i.kind, i.credit_of, ci.number, i.einvoice_no, i.customer_id, c.name,
         i.invoice_date, i.due_date, i.branch_id, f.code, f.name_en, f.name_ar, i.gl_account_id, g.code, g.name_en, g.name_ar,
         i.subtotal_minor, i.vat_minor, i.total_minor, o.credited_minor, o.received_minor, o.open_minor, i.notes, i.status,
         i.created_by, p.full_name_en, p.full_name_ar, i.created_at, d.reason, d.decided_at
    from erp.customer_invoice i
    join erp.customer c on c.customer_id = i.customer_id
    join erp.gl_account g on g.gl_account_id = i.gl_account_id
    join erp.person p on p.person_id = i.created_by
    cross join lateral erp.customer_invoice_open(i.customer_invoice_id) o
    left join erp.customer_invoice ci on ci.customer_invoice_id = i.credit_of
    left join erp.facility f on f.facility_id = i.branch_id
    left join erp.customer_cancel_log d on d.decision_id = i.cancel_decision_id
   where p_customer_id is null or i.customer_id = p_customer_id
   order by i.invoice_date desc, i.number desc;
end;
$$;

-- An invoice's or credit note's lines.
create or replace function erp.customer_invoice_lines(p_actor_id uuid, p_invoice_id uuid)
returns table (
  line_no integer, description text, quantity text, unit_price_minor bigint, vat_rate_bp integer, amount_minor bigint, vat_minor bigint
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  if not exists (select 1 from erp.customer_invoice i where i.customer_invoice_id = p_invoice_id) then
    raise exception 'no invoice %', p_invoice_id using errcode = 'no_data_found', constraint = 'customer_invoice_exists';
  end if;
  return query
  select l.line_no, l.description, l.quantity::text, l.unit_price_minor, l.vat_rate_bp, l.amount_minor, l.vat_minor
    from erp.customer_invoice_line l where l.customer_invoice_id = p_invoice_id order by l.line_no;
end;
$$;

-- Money received, of one customer or all (null), newest first, with what is not yet set against an invoice.
create or replace function erp.customer_receipts(p_actor_id uuid, p_customer_id uuid)
returns table (
  customer_receipt_id uuid, number text, customer_id uuid, customer_name text, receipt_date date, amount_minor bigint,
  gl_account_id uuid, account_code text, account_en text, account_ar text, reference text, notes text, status text,
  unapplied_minor bigint, created_by uuid, created_en text, created_ar text, created_at timestamptz,
  cancel_reason text, cancelled_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  return query
  select r.customer_receipt_id, r.number, r.customer_id, c.name, r.receipt_date, r.amount_minor, r.gl_account_id, g.code,
         g.name_en, g.name_ar, r.reference, r.notes, r.status, erp.customer_receipt_unapplied(r.customer_receipt_id),
         r.created_by, p.full_name_en, p.full_name_ar, r.created_at, d.reason, d.decided_at
    from erp.customer_receipt r
    join erp.customer c on c.customer_id = r.customer_id
    join erp.gl_account g on g.gl_account_id = r.gl_account_id
    join erp.person p on p.person_id = r.created_by
    left join erp.customer_cancel_log d on d.decision_id = r.cancel_decision_id
   where p_customer_id is null or r.customer_id = p_customer_id
   order by r.receipt_date desc, r.number desc;
end;
$$;

-- What money was set against what: for one invoice, or one receipt.
create or replace function erp.customer_allocations(p_actor_id uuid, p_invoice_id uuid, p_receipt_id uuid)
returns table (
  customer_receipt_id uuid, receipt_number text, receipt_date date, receipt_status text,
  customer_invoice_id uuid, invoice_number text, invoice_date date, amount_minor bigint, chosen boolean, allocated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.customers', 'read', null);
  if (p_invoice_id is null) = (p_receipt_id is null) then
    raise exception 'name one invoice or one receipt'
      using errcode = 'check_violation', constraint = 'customer_allocation_shape';
  end if;
  return query
  select a.customer_receipt_id, r.number, r.receipt_date, r.status, a.customer_invoice_id, i.number, i.invoice_date,
         a.amount_minor, a.chosen, a.allocated_at
    from erp.customer_allocation a
    join erp.customer_receipt r on r.customer_receipt_id = a.customer_receipt_id
    join erp.customer_invoice i on i.customer_invoice_id = a.customer_invoice_id
   where (p_invoice_id is not null and a.customer_invoice_id = p_invoice_id)
      or (p_receipt_id is not null and a.customer_receipt_id = p_receipt_id)
   order by a.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden (F6)
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.customers', 'Customers (credit sales, money received)', 'العملاء (المبيعات الآجلة والتحصيل)',
   array['FIN-001', 'FIN-004', 'PRG-014'], false, timestamptz '2026-12-17 00:00:00+00');

-- The accountant's grants are the seed's and a real database's role administration, as every
-- accountant grant is; the CFO cancels, and with the administrator reads.
insert into erp.role_permission (role_key, capability_key, action) values
  ('cfo',           'finance.customers', 'read'),
  ('cfo',           'finance.customers', 'approve'),
  ('administrator', 'finance.customers', 'read');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.customer_decision enable row level security;
alter table erp.customer_decision force row level security;
alter table erp.customer enable row level security;
alter table erp.customer force row level security;
alter table erp.customer_invoice enable row level security;
alter table erp.customer_invoice force row level security;
alter table erp.customer_invoice_line enable row level security;
alter table erp.customer_invoice_line force row level security;
alter table erp.customer_receipt enable row level security;
alter table erp.customer_receipt force row level security;
alter table erp.customer_allocation enable row level security;
alter table erp.customer_allocation force row level security;
alter table erp.customer_cancel_log enable row level security;
alter table erp.customer_cancel_log force row level security;
create policy erp_read_all on erp.customer_decision for select to erp_read using (true);
create policy erp_read_all on erp.customer for select to erp_read using (true);
create policy erp_read_all on erp.customer_invoice for select to erp_read using (true);
create policy erp_read_all on erp.customer_invoice_line for select to erp_read using (true);
create policy erp_read_all on erp.customer_receipt for select to erp_read using (true);
create policy erp_read_all on erp.customer_allocation for select to erp_read using (true);
create policy erp_read_all on erp.customer_cancel_log for select to erp_read using (true);

revoke all on erp.customer_decision, erp.customer, erp.customer_invoice, erp.customer_invoice_line, erp.customer_receipt,
  erp.customer_allocation, erp.customer_cancel_log from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_customer(uuid, uuid, text, text, text, text, integer, bigint, boolean, uuid, uuid, timestamptz),
  erp.record_customer_invoice(uuid, uuid, date, date, uuid, uuid, text, text, jsonb, uuid, timestamptz),
  erp.record_customer_credit(uuid, uuid, date, text, text, jsonb, uuid, timestamptz),
  erp.record_customer_receipt(uuid, uuid, date, bigint, uuid, text, text, jsonb, uuid, timestamptz),
  erp.cancel_customer_record(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.customers(uuid, date),
  erp.customer_history(uuid, uuid),
  erp.customer_invoices(uuid, uuid),
  erp.customer_invoice_lines(uuid, uuid),
  erp.customer_receipts(uuid, uuid),
  erp.customer_allocations(uuid, uuid, uuid)
to erp_app;

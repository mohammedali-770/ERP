-- 0050 · Supplier invoices — what a supplier billed for goods received, checked against the order and the receipts
--
-- Requirements: FIN-009 · PRC-001 · PRC-004 · PRC-007 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0026 · ADR-0032 · ADR-0060 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 5 of the feature-gap plan (docs/program/feature-gap-plan.md), its step 2: gaps 58 and
-- 67, the first of module 21. The warehouse kept supplier invoices against either of its two
-- families of purchase order (20261004090000_supplier_invoices.sql): lines matched to order
-- lines, a quantity up to what was received and not yet invoiced, a price within a percentage
-- of the order's, a total within an amount of lines plus VAT. Differences waited for the
-- general manager. Its money was numeric(…, 2) with an implicit currency, its lines cascaded
-- from their header, its invoice number was unique only by lower(trim()), and an invoice was
-- voided by rewriting it in place. Written fresh here under ADR-0060, the one finance ADR.
--
-- ADR-0060's foundation, which every finance module after this one follows:
--   F1  money is whole halalas in bigint, with its currency stated (SAR); a rate is basis
--       points; a product is rounded half away from zero to the halala, PostgreSQL's round().
--   F2  every finance record is a decision: an append-only log, a projection stamped with the
--       decision that produced it (I-8), records written once and refused every change.
--   F3  nothing here moves money or talks to anything that does (CLAUDE.md §6): no provider,
--       no bank, no refund. A payment is recorded by hand in a later step, never sent.
--   F4  finance is organisation-wide: every finance route and read is asked at the
--       organisation (a NULL facility), and so are the reads of purchase orders, suppliers and
--       items it shows, which only an organisation-wide holder passes.
--   F5  whoever records a thing does not approve it (PRC-004, SEC-004).
--   F6  every finance capability ships HIDDEN, and none is switched on for real data before
--       Q-20 is settled.
--
-- AN INVOICE IS AGAINST ONE PURCHASE ORDER that has received goods: approved, or closed short.
-- Its lines name the order's lines, each once, with a quantity of the order line's pack as
-- decimal text and the supplier's price per pack in halalas — the delivery's price, which may
-- not be the order's (gap 58). The header states the supplier's invoice number, the invoice
-- date, the due date (by default the supplier's payment terms after the invoice date), and the
-- VAT and the total as printed.
--
-- THE THREE-WAY CHECK (PRC-007), done when the invoice is recorded and kept with it:
--   quantity  a line is more than its order line has received, less what earlier invoices
--             still standing have billed of it;
--   price     a line's price is not the order's price for that pack;
--   vat       the VAT printed is not the lines' subtotal at the order's rate, rounded;
--   total     the total printed is not the subtotal plus the VAT printed.
-- No tolerance yet: any difference is one (ADR-0060 question 3). An invoice with none is
-- MATCHED, payable as it stands. One with any is PENDING, recorded with the recorder's reason
-- for it, until someone holding approve — never its recorder — approves or rejects it.
--
-- A REPEATED NUMBER IS STOPPED. An invoice number is compared after lower-casing, turning
-- Arabic-Indic digits into ASCII ones and dropping everything but letters and digits, so
-- 'INV-001', 'inv 001' and 'INV001' are one number. One standing invoice per supplier per
-- number; a rejected or voided one frees it.
--
-- AN INVOICE IS VOIDED, never deleted: recorded by mistake, it is voided with a reason, and
-- recorded again. Nothing pays it yet; the payment step will refuse to void one that a payment
-- stands on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The number's key (F1's neighbour: a rule written once, read everywhere)
-- ---------------------------------------------------------------------------

-- What makes two invoice numbers one: case, Arabic-Indic and Eastern Arabic-Indic digits, and
-- every character that is not a letter or a digit ignored.
create or replace function erp.supplier_invoice_number_key(p_number text)
returns text
language sql
immutable
strict
set search_path = pg_catalog, pg_temp
as $$
  select regexp_replace(
           translate(lower(p_number), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
           '[^[:alnum:]]', '', 'g')
$$;

-- ---------------------------------------------------------------------------
-- The decision log (F2)
-- ---------------------------------------------------------------------------

create table erp.supplier_invoice_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id         uuid        primary key,
  seq                 bigint      generated always as identity constraint supplier_invoice_decision_seq_key unique,
  kind                text        not null
    constraint supplier_invoice_decision_kind_is_known
    check (kind in ('invoice_recorded', 'invoice_approved', 'invoice_rejected', 'invoice_voided')),
  supplier_invoice_id uuid        not null,
  -- The state the decision puts in force. Recorded, an invoice is matched or pending, by its
  -- check; every other kind names one state.
  state               text        not null
    constraint supplier_invoice_state_is_known check (state in ('matched', 'pending', 'approved', 'rejected', 'voided')),
  -- THE INVOICE AS RECORDED, on the record alone, whole, as the purchase order log keeps its
  -- order. The projection copies it; its lines are erp.supplier_invoice_line, written once
  -- with it.
  supplier_id         uuid        constraint supplier_invoice_decision_supplier_exists
                                    references erp.supplier (supplier_id) on delete no action,
  purchase_order_id   uuid        constraint supplier_invoice_decision_order_exists
                                    references erp.purchase_order (purchase_order_id) on delete no action,
  number              text,
  number_key          text,
  invoice_date        date,
  due_date            date,
  currency            text        constraint supplier_invoice_currency_is_known check (currency = 'SAR'),
  -- The order's rate, in basis points, copied: the rate the VAT is checked against.
  vat_rate_bp         integer     constraint supplier_invoice_vat_rate_is_known check (vat_rate_bp between 0 and 10000),
  subtotal_minor      bigint      constraint supplier_invoice_subtotal_is_minor_units check (subtotal_minor between 0 and 1000000000000000),
  vat_minor           bigint      constraint supplier_invoice_vat_is_minor_units check (vat_minor between 0 and 1000000000000000),
  total_minor         bigint      constraint supplier_invoice_total_is_minor_units check (total_minor between 0 and 2000000000000000),
  expected_vat_minor  bigint      constraint supplier_invoice_expected_vat_is_minor_units check (expected_vat_minor between 0 and 1000000000000000),
  vat_differs         boolean,
  total_differs       boolean,
  reason              text        not null constraint supplier_invoice_reason_is_stated check (length(btrim(reason)) > 0),
  -- B-11: never nulled, never cascaded.
  actor_id            uuid        not null constraint supplier_invoice_decision_actor_is_a_person
                                    references erp.person (person_id) on delete no action,
  decided_at          timestamptz not null,
  recorded_at         timestamptz not null default now(),
  constraint supplier_invoice_number_is_canonical check (
    number is null or (number = btrim(number) and length(number) between 1 and 64
                       and number_key = erp.supplier_invoice_number_key(number) and length(number_key) > 0)),
  constraint supplier_invoice_decision_shape check (
    case kind
      when 'invoice_recorded' then
        state in ('matched', 'pending')
        and supplier_id is not null and purchase_order_id is not null and number is not null and number_key is not null
        and invoice_date is not null and due_date is not null and due_date >= invoice_date
        and currency is not null and vat_rate_bp is not null and subtotal_minor is not null and vat_minor is not null
        and total_minor is not null and expected_vat_minor is not null and vat_differs is not null and total_differs is not null
        and vat_differs = (vat_minor <> expected_vat_minor)
        and total_differs = (total_minor <> subtotal_minor + vat_minor)
      else
        supplier_id is null and purchase_order_id is null and number is null and number_key is null
        and invoice_date is null and due_date is null and currency is null and vat_rate_bp is null
        and subtotal_minor is null and vat_minor is null and total_minor is null and expected_vat_minor is null
        and vat_differs is null and total_differs is null
        and state = case kind when 'invoice_approved' then 'approved' when 'invoice_rejected' then 'rejected'
                              else 'voided' end
    end),
  -- Targets for the projection's two stamps: each names a decision about ITS invoice.
  constraint supplier_invoice_decision_about unique (decision_id, supplier_invoice_id),
  constraint supplier_invoice_decision_kind_about unique (decision_id, supplier_invoice_id, kind)
);

comment on table erp.supplier_invoice_decision is
  'Append-only record of every supplier invoice decision (FIN-009, PRC-007, ADR-0060): recorded — with the invoice whole and its check — approved, rejected or voided; who, when, why.';

-- One record per invoice; a race past the route's check is refused under this name.
create unique index supplier_invoice_recorded_once on erp.supplier_invoice_decision (supplier_invoice_id)
  where kind = 'invoice_recorded';
create index ix_supplier_invoice_decision_invoice on erp.supplier_invoice_decision (supplier_invoice_id, seq);

create or replace function erp.supplier_invoice_log_is_append_only()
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
          hint = 'Record a further decision. What a supplier billed, and who accepted it, is not unmade by deleting the record of it.';
end;
$$;

create trigger supplier_invoice_decision_append_only
  before update or delete or truncate on erp.supplier_invoice_decision
  for each statement
  execute function erp.supplier_invoice_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The invoice (I-8) — fixed facts from its record, and the state its latest decision put in force
-- ---------------------------------------------------------------------------

create table erp.supplier_invoice (
  -- UUIDv7, minted by the console (I-1).
  supplier_invoice_id   uuid        primary key,
  supplier_id           uuid        not null constraint supplier_invoice_supplier_exists
                                      references erp.supplier (supplier_id) on delete no action,
  purchase_order_id     uuid        not null constraint supplier_invoice_order_exists
                                      references erp.purchase_order (purchase_order_id) on delete no action,
  -- The order's facility, where the goods were received, copied for reading.
  facility_id           uuid        not null,
  number                text        not null,
  number_key            text        not null,
  invoice_date          date        not null,
  due_date              date        not null,
  currency              text        not null,
  vat_rate_bp           integer     not null,
  subtotal_minor        bigint      not null,
  vat_minor             bigint      not null,
  total_minor           bigint      not null,
  expected_vat_minor    bigint      not null,
  vat_differs           boolean     not null,
  total_differs         boolean     not null,
  recorded_by           uuid        not null constraint supplier_invoice_recorded_by_a_person
                                      references erp.person (person_id) on delete no action,
  recorded_at           timestamptz not null,
  -- The record, which holds what the invoice is. A constant kind, so the key can say it.
  recorded_decision_id  uuid        not null,
  recorded_kind         text        not null default 'invoice_recorded'
    constraint supplier_invoice_recorded_kind check (recorded_kind = 'invoice_recorded'),
  state                 text        not null,
  -- I-8. The single-column key is what db-check's projection-stamp-is-a-foreign-key-where-
  -- it-can-be finds; the composite one makes it impossible to stamp this invoice with another's.
  as_of_decision_id     uuid        not null constraint supplier_invoice_as_of_decision_id_fkey
                                      references erp.supplier_invoice_decision (decision_id),
  updated_at            timestamptz not null default now(),
  constraint supplier_invoice_of_supplier unique (supplier_invoice_id, supplier_id),
  constraint supplier_invoice_for_an_order_here foreign key (purchase_order_id, facility_id)
    references erp.purchase_order (purchase_order_id, facility_id),
  constraint supplier_invoice_stamp_is_its_decision foreign key (as_of_decision_id, supplier_invoice_id)
    references erp.supplier_invoice_decision (decision_id, supplier_invoice_id),
  constraint supplier_invoice_recorded_by_its_record foreign key (recorded_decision_id, supplier_invoice_id, recorded_kind)
    references erp.supplier_invoice_decision (decision_id, supplier_invoice_id, kind)
);

comment on table erp.supplier_invoice is
  'A supplier''s invoice for goods received against one purchase order (FIN-009, PRC-007, ADR-0060): as recorded, with its three-way check — fixed for good — and in the state its latest decision put in force. Voided, never deleted.';

-- A repeated invoice number is stopped (gap 58): one standing invoice per supplier per number.
create unique index supplier_invoice_number_once on erp.supplier_invoice (supplier_id, number_key)
  where state not in ('rejected', 'voided');
create index ix_supplier_invoice_order on erp.supplier_invoice (purchase_order_id);
create index ix_supplier_invoice_due on erp.supplier_invoice (due_date) where state in ('matched', 'approved');

-- What an invoice is never changes; its state moves only forward. Never deleted.
create or replace function erp.supplier_invoice_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an invoice is rejected or voided, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a supplier invoice is never deleted: it is rejected or voided, by a decision'
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_never_deleted';
  end if;
  if (new.supplier_invoice_id, new.supplier_id, new.purchase_order_id, new.facility_id, new.number, new.number_key,
      new.invoice_date, new.due_date, new.currency, new.vat_rate_bp, new.subtotal_minor, new.vat_minor,
      new.total_minor, new.expected_vat_minor, new.vat_differs, new.total_differs, new.recorded_by,
      new.recorded_at, new.recorded_decision_id, new.recorded_kind)
     is distinct from
     (old.supplier_invoice_id, old.supplier_id, old.purchase_order_id, old.facility_id, old.number, old.number_key,
      old.invoice_date, old.due_date, old.currency, old.vat_rate_bp, old.subtotal_minor, old.vat_minor,
      old.total_minor, old.expected_vat_minor, old.vat_differs, old.total_differs, old.recorded_by,
      old.recorded_at, old.recorded_decision_id, old.recorded_kind) then
    raise exception 'supplier invoice % is fixed as recorded: void it and record it again', old.number
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_fixed';
  end if;
  if new.state <> old.state and not (
       (old.state = 'pending' and new.state in ('approved', 'rejected', 'voided'))
    or (old.state in ('matched', 'approved') and new.state = 'voided')) then
    raise exception 'supplier invoice % does not go from % to %', old.number, old.state, new.state
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_state_moves_forward';
  end if;
  return new;
end;
$$;

create trigger supplier_invoice_is_fixed
  before update or delete on erp.supplier_invoice
  for each row
  execute function erp.supplier_invoice_is_fixed();
create trigger supplier_invoice_never_truncated
  before truncate on erp.supplier_invoice
  for each statement
  execute function erp.supplier_invoice_is_fixed();

-- ---------------------------------------------------------------------------
-- The invoice's lines (PRC-007, I-7) — written once, with the record
-- ---------------------------------------------------------------------------

create table erp.supplier_invoice_line (
  supplier_invoice_id  uuid    not null constraint supplier_invoice_line_invoice_exists
                                 references erp.supplier_invoice (supplier_invoice_id) on delete no action,
  line_no              integer not null constraint supplier_invoice_line_no_is_positive check (line_no > 0),
  -- The order line it bills, in that line's pack.
  purchase_order_id    uuid    not null,
  order_line_no        integer not null,
  quantity             numeric not null
    constraint supplier_invoice_line_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  -- The supplier's price per pack, before VAT, in halalas (gap 58: the delivery's price); and
  -- the line's amount, quantity × price rounded half away from zero to the halala (F1).
  price_minor          bigint  not null
    constraint supplier_invoice_line_price_is_minor_units check (price_minor between 0 and 100000000000),
  amount_minor         bigint  not null
    constraint supplier_invoice_line_amount_is_minor_units check (amount_minor between 0 and 100000000000000),
  -- THE CHECK, AS IT STOOD WHEN RECORDED: the order's price for the pack, and what the order
  -- line had received and not yet been billed for, then.
  order_price_minor    bigint  not null,
  available_quantity   numeric not null,
  price_differs        boolean not null,
  quantity_differs     boolean not null,
  constraint supplier_invoice_line_pkey primary key (supplier_invoice_id, line_no),
  constraint supplier_invoice_line_order_line_once unique (supplier_invoice_id, order_line_no),
  constraint supplier_invoice_line_against_its_order_line foreign key (purchase_order_id, order_line_no)
    references erp.purchase_order_line (purchase_order_id, line_no),
  constraint supplier_invoice_line_amount_is_quantity_times_price check (amount_minor = round(quantity * price_minor)),
  constraint supplier_invoice_line_check_is_kept check (
    price_differs = (price_minor <> order_price_minor) and quantity_differs = (quantity > available_quantity))
);

comment on table erp.supplier_invoice_line is
  'What a supplier invoice bills, line by line: an order line, a quantity of its pack and the supplier''s price, with the order''s price and what was left to bill when it was recorded. Written once with the invoice; never changed or deleted.';

create index ix_supplier_invoice_line_order on erp.supplier_invoice_line (purchase_order_id, order_line_no);

create or replace function erp.supplier_invoice_line_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is written once: % denied', tg_table_name, tg_op
    using errcode = 'restrict_violation',
          hint = 'An invoice recorded wrongly is voided, and recorded again.';
end;
$$;

create trigger supplier_invoice_line_is_fixed
  before update or delete on erp.supplier_invoice_line
  for each row
  execute function erp.supplier_invoice_line_is_fixed();
create trigger supplier_invoice_line_never_truncated
  before truncate on erp.supplier_invoice_line
  for each statement
  execute function erp.supplier_invoice_line_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- 0012's retry pattern: called straight after the gate, before any rule a committed first
-- attempt would itself now break, so a retry always answers 23505 on the log's primary key.
create or replace function erp.assert_supplier_invoice_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_invoice_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.supplier_invoice_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'supplier_invoice_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_supplier_invoice() to confirm.';
  end if;
end;
$$;

-- What each line of an order has been billed for by invoices still standing — matched,
-- pending or approved.
create or replace function erp.purchase_order_invoiced(p_purchase_order_id uuid)
returns table (line_no integer, invoiced numeric)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select l.line_no,
         coalesce((select sum(il.quantity)
                     from erp.supplier_invoice_line il
                     join erp.supplier_invoice si on si.supplier_invoice_id = il.supplier_invoice_id
                    where il.purchase_order_id = l.purchase_order_id and il.order_line_no = l.line_no
                      and si.state in ('matched', 'pending', 'approved')), 0)
    from erp.purchase_order_line l
   where l.purchase_order_id = p_purchase_order_id;
$$;

-- The reads a finance route shows: the invoices themselves, and the orders, suppliers and
-- items they name, all at the organisation (F4).
create or replace function erp.assert_supplier_invoice_reads(p_actor_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006) — the runtime's only way in
-- ---------------------------------------------------------------------------

-- A supplier's invoice for goods received against one order: its number, its date, its due
-- date (NULL for the supplier's terms), the VAT and the total as printed, in halalas, and 1 to
-- 200 lines of {line_no, quantity, price_minor} — an order line, a quantity of its pack as
-- decimal text, the supplier's price per pack in halalas as a whole JSON number. Checked three
-- ways as it is recorded (PRC-007), under the order's row lock, so two invoices recorded at
-- once against one line each see the other: matched, or pending with p_reason saying why.
create or replace function erp.record_supplier_invoice(
  p_decision_id         uuid,
  p_supplier_invoice_id uuid,
  p_purchase_order_id   uuid,
  p_number              text,
  p_invoice_date        date,
  p_due_date            date,
  p_vat_minor           bigint,
  p_total_minor         bigint,
  p_lines               jsonb,
  p_reason              text,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o            erp.purchase_order;
  s            erp.supplier;
  v_today      date;
  v_number     text := btrim(p_number);
  v_key        text;
  v_due        date;
  v_line       jsonb;
  v_no         integer := 0;
  v_order_line integer;
  ol           erp.purchase_order_line;
  v_received   numeric;
  v_invoiced   numeric;
  v_qty        numeric;
  v_price      bigint;
  v_amount     numeric;
  v_subtotal   numeric := 0;
  v_expected   numeric;
  v_differs    boolean := false;
  l_order      integer[] := '{}';
  l_qty        numeric[] := '{}';
  l_price      bigint[]  := '{}';
  l_amount     bigint[]  := '{}';
  l_oprice     bigint[]  := '{}';
  l_avail      numeric[] := '{}';
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'write', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  perform erp.assert_supplier_invoice_decision_is_new(p_decision_id);

  if p_supplier_invoice_id is null then
    raise exception 'an invoice is named by its id'
      using errcode = 'not_null_violation', constraint = 'supplier_invoice_pkey';
  end if;
  if exists (select 1 from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id) then
    raise exception 'supplier invoice % is already recorded', p_supplier_invoice_id
      using errcode = 'unique_violation', constraint = 'supplier_invoice_recorded_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'an invoice is recorded with a word on what it is, and on any difference'
      using errcode = 'check_violation', constraint = 'supplier_invoice_reason_is_stated';
  end if;
  if v_number is null or length(v_number) not between 1 and 64 then
    raise exception 'an invoice number is 1 to 64 characters, as printed'
      using errcode = 'check_violation', constraint = 'supplier_invoice_number_is_canonical';
  end if;
  v_key := erp.supplier_invoice_number_key(v_number);
  if length(v_key) = 0 then
    raise exception 'an invoice number has at least one letter or digit'
      using errcode = 'check_violation', constraint = 'supplier_invoice_number_is_canonical';
  end if;
  if p_vat_minor is null or p_vat_minor not between 0 and 1000000000000000 then
    raise exception 'the VAT printed is a whole number of halalas, nought or more'
      using errcode = 'check_violation', constraint = 'supplier_invoice_vat_is_minor_units';
  end if;
  if p_total_minor is null or p_total_minor not between 0 and 2000000000000000 then
    raise exception 'the total printed is a whole number of halalas, nought or more'
      using errcode = 'check_violation', constraint = 'supplier_invoice_total_is_minor_units';
  end if;

  -- The order, under its row lock: a receipt meanwhile, or another invoice against it, waits.
  select x.* into o from erp.purchase_order x where x.purchase_order_id = p_purchase_order_id;
  if not found then
    raise exception 'no purchase order %', p_purchase_order_id
      using errcode = 'no_data_found', constraint = 'purchase_order_exists';
  end if;
  o := erp.lock_purchase_order(o.purchase_order_id, o.facility_id);
  if o.state not in ('approved', 'closed') then
    raise exception 'purchase order % is %: only an approved order, or one closed short, is invoiced', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_order_not_invoiceable';
  end if;
  if erp.purchase_order_progress(o.purchase_order_id) = 'none' then
    raise exception 'nothing has been received against purchase order %: an invoice bills goods received', o.number
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_order_nothing_received';
  end if;
  select x.* into s from erp.supplier x where x.supplier_id = o.supplier_id;

  -- The dates: the invoice's own, never ahead of the receiving facility's today, and the due
  -- date the supplier's terms after it unless stated, never before it.
  select (now() at time zone f.tz_name)::date into v_today from erp.facility f where f.facility_id = o.facility_id;
  if p_invoice_date is null or p_invoice_date > v_today then
    raise exception 'an invoice is dated, and not after today'
      using errcode = 'check_violation', constraint = 'supplier_invoice_date_is_stated';
  end if;
  v_due := coalesce(p_due_date, p_invoice_date + s.payment_terms_days);
  if v_due < p_invoice_date then
    raise exception 'an invoice falls due on or after its date'
      using errcode = 'check_violation', constraint = 'supplier_invoice_decision_shape';
  end if;

  -- A repeated number is stopped, under a lock on the supplier and the number, so two
  -- recorded at once are one after the other.
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_invoice_number:' || s.supplier_id::text || ':' || v_key, 0));
  if exists (select 1 from erp.supplier_invoice x
              where x.supplier_id = s.supplier_id and x.number_key = v_key and x.state not in ('rejected', 'voided')) then
    raise exception 'invoice % from % is already recorded', v_number, s.code
      using errcode = 'unique_violation', constraint = 'supplier_invoice_number_once',
            hint = 'A supplier''s invoice is recorded once. Void the first, if it was wrong.';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'an invoice has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'supplier_invoice_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or jsonb_typeof(v_line -> 'line_no') is distinct from 'number'
       or (v_line ->> 'line_no') !~ '^[1-9][0-9]{0,3}$' then
      raise exception 'line %: a line names the order line it bills, by its number', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_lines_are_stated';
    end if;
    if exists (select 1 from jsonb_object_keys(v_line) k where k not in ('line_no', 'quantity', 'price_minor')) then
      raise exception 'line %: a line carries its order line, its quantity and its price, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_lines_are_stated';
    end if;
    v_order_line := (v_line ->> 'line_no')::integer;
    select x.* into ol from erp.purchase_order_line x
     where x.purchase_order_id = o.purchase_order_id and x.line_no = v_order_line;
    if not found then
      raise exception 'line %: purchase order % has no line %', v_no, o.number, v_order_line
        using errcode = 'no_data_found', constraint = 'supplier_invoice_line_against_its_order_line';
    end if;
    if v_order_line = any (l_order) then
      raise exception 'line %: order line % is already on line %', v_no, v_order_line, array_position(l_order, v_order_line)
        using errcode = 'check_violation', constraint = 'supplier_invoice_line_order_line_once';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') <> 'string'
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is decimal text with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_line_quantity_is_exact';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity billed is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_line_quantity_is_exact';
    end if;
    if jsonb_typeof(v_line -> 'price_minor') is distinct from 'number'
       or (v_line ->> 'price_minor') !~ '^[0-9]{1,11}$'
       or (v_line ->> 'price_minor')::numeric > 100000000000 then
      raise exception 'line %: a price is a whole number of halalas, at most 1,000,000,000.00 riyals a pack', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_line_price_is_minor_units';
    end if;
    v_price := (v_line ->> 'price_minor')::bigint;
    v_amount := round(v_qty * v_price);
    if v_amount > 100000000000000 then
      raise exception 'line %: a line is more than any one line may be', v_no
        using errcode = 'check_violation', constraint = 'supplier_invoice_line_amount_is_minor_units';
    end if;

    -- The check: what this order line has received and not yet been billed for, now.
    select r.received into v_received from erp.purchase_order_received(o.purchase_order_id) r where r.line_no = v_order_line;
    select i.invoiced into v_invoiced from erp.purchase_order_invoiced(o.purchase_order_id) i where i.line_no = v_order_line;

    l_order  := array_append(l_order, v_order_line);
    l_qty    := array_append(l_qty, v_qty);
    l_price  := array_append(l_price, v_price);
    l_amount := array_append(l_amount, v_amount::bigint);
    l_oprice := array_append(l_oprice, ol.price_minor);
    l_avail  := array_append(l_avail, trim_scale(v_received - v_invoiced));
    v_subtotal := v_subtotal + v_amount;
    v_differs := v_differs or v_price <> ol.price_minor or v_qty > v_received - v_invoiced;
  end loop;

  if v_subtotal > 1000000000000000 then
    raise exception 'this invoice is more than any one invoice may be'
      using errcode = 'check_violation', constraint = 'supplier_invoice_subtotal_is_minor_units';
  end if;
  v_expected := round(v_subtotal * o.vat_rate_bp / 10000.0);
  v_differs := v_differs or p_vat_minor <> v_expected or p_total_minor <> v_subtotal + p_vat_minor;

  insert into erp.supplier_invoice_decision (
    decision_id, kind, supplier_invoice_id, state, supplier_id, purchase_order_id, number, number_key,
    invoice_date, due_date, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor, expected_vat_minor,
    vat_differs, total_differs, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'invoice_recorded', p_supplier_invoice_id, case when v_differs then 'pending' else 'matched' end,
    s.supplier_id, o.purchase_order_id, v_number, v_key, p_invoice_date, v_due, 'SAR', o.vat_rate_bp,
    v_subtotal::bigint, p_vat_minor, p_total_minor, v_expected::bigint,
    p_vat_minor <> v_expected, p_total_minor <> v_subtotal + p_vat_minor, btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.supplier_invoice (
    supplier_invoice_id, supplier_id, purchase_order_id, facility_id, number, number_key, invoice_date, due_date,
    currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor, expected_vat_minor, vat_differs, total_differs,
    recorded_by, recorded_at, recorded_decision_id, state, as_of_decision_id
  ) select d.supplier_invoice_id, d.supplier_id, d.purchase_order_id, o.facility_id, d.number, d.number_key,
           d.invoice_date, d.due_date, d.currency, d.vat_rate_bp, d.subtotal_minor, d.vat_minor, d.total_minor,
           d.expected_vat_minor, d.vat_differs, d.total_differs, d.actor_id, d.decided_at, d.decision_id, d.state,
           d.decision_id
      from erp.supplier_invoice_decision d where d.decision_id = p_decision_id;
  insert into erp.supplier_invoice_line (
    supplier_invoice_id, line_no, purchase_order_id, order_line_no, quantity, price_minor, amount_minor,
    order_price_minor, available_quantity, price_differs, quantity_differs
  ) select p_supplier_invoice_id, x.n, o.purchase_order_id, x.ord, x.qty, x.price, x.amount, x.oprice, x.avail,
           x.price <> x.oprice, x.qty > x.avail
      from unnest(l_order, l_qty, l_price, l_amount, l_oprice, l_avail)
           with ordinality as x(ord, qty, price, amount, oprice, avail, n);
end;
$$;

-- What happens to an invoice next: a pending one approved or rejected by someone holding
-- approve who did not record it (PRC-004); any standing one voided, recorded by mistake.
create or replace function erp.decide_supplier_invoice(
  p_decision_id         uuid,
  p_supplier_invoice_id uuid,
  p_kind                text,
  p_reason              text,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i       erp.supplier_invoice;
  v_state text;
begin
  -- The kind decides which permission is asked, so it is read first; it reveals nothing.
  if p_kind is null or p_kind not in ('invoice_approved', 'invoice_rejected', 'invoice_voided') then
    raise exception 'an invoice is approved, rejected or voided'
      using errcode = 'check_violation', constraint = 'supplier_invoice_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices',
                               case when p_kind = 'invoice_voided' then 'write' else 'approve' end, null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  perform erp.assert_supplier_invoice_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a decision about an invoice states why'
      using errcode = 'check_violation', constraint = 'supplier_invoice_reason_is_stated';
  end if;

  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;

  if p_kind in ('invoice_approved', 'invoice_rejected') then
    if i.state <> 'pending' then
      raise exception 'supplier invoice % is %, not waiting for approval', i.number, i.state
        using errcode = 'restrict_violation', constraint = 'supplier_invoice_not_pending';
    end if;
    -- PRC-004 and F5: whoever recorded it does not decide it. They may void it.
    if i.recorded_by = p_actor_id then
      raise exception 'supplier invoice % was recorded by you: someone else approves or rejects it', i.number
        using errcode = 'restrict_violation', constraint = 'supplier_invoice_self_approval',
              hint = 'To withdraw your own invoice, void it.';
    end if;
  elsif i.state not in ('matched', 'pending', 'approved') then
    raise exception 'supplier invoice % is %, and is not voided', i.number, i.state
      using errcode = 'restrict_violation', constraint = 'supplier_invoice_is_finished';
  end if;

  v_state := case p_kind when 'invoice_approved' then 'approved' when 'invoice_rejected' then 'rejected' else 'voided' end;
  insert into erp.supplier_invoice_decision (decision_id, kind, supplier_invoice_id, state, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, i.supplier_invoice_id, v_state, btrim(p_reason), p_actor_id, p_decided_at);
  update erp.supplier_invoice
     set state = v_state, as_of_decision_id = p_decision_id, updated_at = now()
   where supplier_invoice_id = i.supplier_invoice_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- The orders an invoice may be recorded against: approved or closed short, with something
-- received that standing invoices have not billed, oldest first. Quantities are text.
create or replace function erp.purchase_orders_to_invoice(p_actor_id uuid, p_supplier_id uuid)
returns table (
  purchase_order_id uuid, number text, facility_id uuid, supplier_id uuid, supplier_code text,
  supplier_name_en text, supplier_name_ar text, state text, business_date date, vat_rate_bp integer,
  total_minor bigint, lines_to_bill integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);

  return query
  select o.purchase_order_id, o.number, o.facility_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, o.state,
         o.business_date, o.vat_rate_bp, o.total_minor, t.n
    from erp.purchase_order o
    join erp.supplier s on s.supplier_id = o.supplier_id
    cross join lateral (
      select count(*)::integer as n
        from erp.purchase_order_received(o.purchase_order_id) r
        join erp.purchase_order_invoiced(o.purchase_order_id) v on v.line_no = r.line_no
       where r.received > v.invoiced) t
   where o.state in ('approved', 'closed') and t.n > 0
     and (p_supplier_id is null or o.supplier_id = p_supplier_id)
   order by o.business_date, o.number;
end;
$$;

-- One order, as an invoice against it is entered: per line, the pack, what was ordered, what
-- has arrived, what standing invoices have billed, and the order's price; with the order's
-- rate and the supplier's terms.
create or replace function erp.purchase_order_for_invoice(p_actor_id uuid, p_purchase_order_id uuid)
returns table (
  purchase_order_id uuid, number text, facility_id uuid, state text, supplier_id uuid, supplier_code text,
  supplier_name_en text, supplier_name_ar text, payment_terms_days integer, currency text, vat_rate_bp integer,
  lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);

  return query
  select o.purchase_order_id, o.number, o.facility_id, o.state, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         s.payment_terms_days, o.currency, o.vat_rate_bp,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', l.item_id, 'code', it.code, 'name_en', it.name_en, 'name_ar', it.name_ar,
                   'item_unit_id', l.item_unit_id, 'unit_key', l.unit_key, 'factor', trim_scale(l.factor)::text,
                   'ordered', trim_scale(l.quantity)::text, 'received', trim_scale(r.received)::text,
                   'invoiced', trim_scale(v.invoiced)::text, 'price_minor', l.price_minor)
                 order by l.line_no), '[]'::jsonb)
            from erp.purchase_order_line l
            join erp.item it on it.item_id = l.item_id
            join erp.purchase_order_received(o.purchase_order_id) r on r.line_no = l.line_no
            join erp.purchase_order_invoiced(o.purchase_order_id) v on v.line_no = l.line_no
           where l.purchase_order_id = o.purchase_order_id)
    from erp.purchase_order o
    join erp.supplier s on s.supplier_id = o.supplier_id
   where o.purchase_order_id = p_purchase_order_id;
  if not found then
    raise exception 'no purchase order %', p_purchase_order_id
      using errcode = 'no_data_found', constraint = 'purchase_order_exists';
  end if;
end;
$$;

-- The invoices, newest first, filtered by state and supplier where given. Amounts are whole
-- halalas. Paged by seq of the record, as the purchase orders' list is.
create or replace function erp.supplier_invoices(
  p_actor_id    uuid,
  p_state       text,
  p_supplier_id uuid,
  p_before_seq  bigint,
  p_limit       integer
)
returns table (
  supplier_invoice_id uuid, seq bigint, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, purchase_order_id uuid, purchase_order_number text, facility_id uuid,
  invoice_date date, due_date date, currency text, subtotal_minor bigint, vat_minor bigint, total_minor bigint,
  differs boolean, state text, recorded_by uuid, recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);
  if p_state is not null and p_state not in ('matched', 'pending', 'approved', 'rejected', 'voided') then
    raise exception 'an invoice is matched, pending, approved, rejected or voided'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_invoice_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 invoices'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_invoice_page';
  end if;

  return query
  select i.supplier_invoice_id, d.seq, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         o.purchase_order_id, o.number, i.facility_id, i.invoice_date, i.due_date, i.currency,
         i.subtotal_minor, i.vat_minor, i.total_minor,
         i.vat_differs or i.total_differs or exists (
           select 1 from erp.supplier_invoice_line l
            where l.supplier_invoice_id = i.supplier_invoice_id and (l.price_differs or l.quantity_differs)),
         i.state, i.recorded_by, i.recorded_at
    from erp.supplier_invoice i
    join erp.supplier_invoice_decision d on d.decision_id = i.recorded_decision_id
    join erp.supplier s on s.supplier_id = i.supplier_id
    join erp.purchase_order o on o.purchase_order_id = i.purchase_order_id
   where (p_state is null or i.state = p_state)
     and (p_supplier_id is null or i.supplier_id = p_supplier_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- One invoice, whole: its check line by line, and every decision about it.
create or replace function erp.get_supplier_invoice(p_actor_id uuid, p_supplier_invoice_id uuid)
returns table (
  supplier_invoice_id uuid, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, purchase_order_id uuid, purchase_order_number text, facility_id uuid,
  invoice_date date, due_date date, currency text, vat_rate_bp integer, subtotal_minor bigint, vat_minor bigint,
  total_minor bigint, expected_vat_minor bigint, vat_differs boolean, total_differs boolean, state text,
  recorded_by uuid, recorded_at timestamptz, as_of_decision_id uuid, lines jsonb, history jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.supplier_invoices', 'read', null);
  perform erp.assert_supplier_invoice_reads(p_actor_id);

  return query
  select i.supplier_invoice_id, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         o.purchase_order_id, o.number, i.facility_id, i.invoice_date, i.due_date, i.currency, i.vat_rate_bp,
         i.subtotal_minor, i.vat_minor, i.total_minor, i.expected_vat_minor, i.vat_differs, i.total_differs,
         i.state, i.recorded_by, i.recorded_at, i.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'order_line_no', l.order_line_no, 'item_id', ol.item_id, 'code', it.code,
                   'name_en', it.name_en, 'name_ar', it.name_ar, 'unit_key', ol.unit_key,
                   'quantity', trim_scale(l.quantity)::text, 'price_minor', l.price_minor, 'amount_minor', l.amount_minor,
                   'order_price_minor', l.order_price_minor, 'available_quantity', trim_scale(l.available_quantity)::text,
                   'price_differs', l.price_differs, 'quantity_differs', l.quantity_differs)
                 order by l.line_no), '[]'::jsonb)
            from erp.supplier_invoice_line l
            join erp.purchase_order_line ol on ol.purchase_order_id = l.purchase_order_id and ol.line_no = l.order_line_no
            join erp.item it on it.item_id = ol.item_id
           where l.supplier_invoice_id = i.supplier_invoice_id),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.supplier_invoice_decision d where d.supplier_invoice_id = i.supplier_invoice_id)
    from erp.supplier_invoice i
    join erp.supplier s on s.supplier_id = i.supplier_id
    join erp.purchase_order o on o.purchase_order_id = i.purchase_order_id
   where i.supplier_invoice_id = p_supplier_invoice_id;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden (F6)
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.supplier_invoices', 'Supplier invoices', 'فواتير الموردين',
   array['FIN-009', 'PRC-001', 'PRC-004', 'PRC-007', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- No CAP-P07 edge, as purchase orders declare none: every route asks read on orders,
-- suppliers and items itself, so invoices stop the moment any of them is closed.

-- A real database's only role is the administrator (0011). An administrator holds approve and
-- still does not approve an invoice they recorded (F5): a real database needs a second person.
-- Who else holds what is the seed's business (0035) and the owner's (ADR-0060 questions 1, 2).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'finance.supplier_invoices', 'read'),
  ('administrator', 'finance.supplier_invoices', 'write'),
  ('administrator', 'finance.supplier_invoices', 'approve');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the three tables: writes through the two routes, reads through
-- the four gated functions. Not the helpers or the guards.
grant execute on function
  erp.record_supplier_invoice(uuid, uuid, uuid, text, date, date, bigint, bigint, jsonb, text, uuid, timestamptz),
  erp.decide_supplier_invoice(uuid, uuid, text, text, uuid, timestamptz),
  erp.purchase_orders_to_invoice(uuid, uuid),
  erp.purchase_order_for_invoice(uuid, uuid),
  erp.supplier_invoices(uuid, text, uuid, bigint, integer),
  erp.get_supplier_invoice(uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the three tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['supplier_invoice_decision', 'supplier_invoice', 'supplier_invoice_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

-- 0318 · The books, step 5 — the fixed asset register, depreciated month by month
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0319 (proposed) · ADR-0313 · ADR-0315 · ADR-0317 · the Spicy Meal merge plan, Phase F5 · invariants I-6, I-7
--
-- The Spicy Meal ERP's fixed assets, by his rules (owner Q4):
--
--   AN ASSET is added by accounts (write on finance.ledger): a name, a kind (vehicles, kitchen,
--   furniture, IT, leasehold, other), where it is (a facility, or the organisation), the day it
--   went into use, its cost and VAT in whole halalas, what it should be worth at the end, and its
--   useful life in months (1 to 600). It was paid from a cash or bank account, is owed to a
--   supplier, or was owned when the books started (then with the depreciation already charged,
--   and no VAT; its day is the day the books took it on and its life the months it has left).
--   Numbered FA-0001 on.
--
--   DEPRECIATION is straight line, from the month it went into use, booked by the books on their
--   own for every month that has ended, until it is fully depreciated, sold or cancelled. Each
--   month takes what is left to depreciate over the months left, the last month the rest, so a
--   change of life or end value reaches the months to come and never rewrites one booked.
--
--   A CHANGE by accounts reaches only its name, place, notes, invoice number, maintenance link,
--   life and end value. Its cost, VAT, day and how it was paid are fixed: an asset entered wrongly
--   is cancelled by whoever may post (the CFO), saying why, and every entry it made is mirrored.
--
--   SOLD OR WRITTEN OFF by accounts on a day not ahead of today and not before it went into use,
--   with what was received into a cash or bank account, saying why: the books take it off at cost
--   and its depreciation, book the money, and a gain or a loss. It is not depreciated from the
--   month it left.
--
-- Nothing is deleted. The log is written once; the register is its projection.

-- ---------------------------------------------------------------------------
-- The register
-- ---------------------------------------------------------------------------

create table erp.fixed_asset_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint fixed_asset_decision_seq_key unique,
  kind                 text        not null constraint fixed_asset_decision_kind_is_known
                                     check (kind in ('asset_added', 'asset_changed', 'asset_disposed', 'asset_cancelled')),
  fixed_asset_id       uuid        not null,
  -- What it is, stated whole on an addition and a change.
  name                 text        constraint fixed_asset_name_is_canonical
                                     check (name is null or (name = btrim(name) and length(name) between 1 and 120)),
  facility_id          uuid        constraint fixed_asset_facility_exists references erp.facility (facility_id),
  salvage_minor        bigint      constraint fixed_asset_salvage_is_minor_units check (salvage_minor is null or salvage_minor >= 0),
  life_months          integer     constraint fixed_asset_life_is_bounded check (life_months is null or life_months between 1 and 600),
  maintenance_asset_id uuid        constraint fixed_asset_maintenance_asset_exists references erp.maintenance_asset (maintenance_asset_id),
  invoice_no           text        constraint fixed_asset_invoice_no_is_canonical
                                     check (invoice_no is null or (invoice_no = btrim(invoice_no) and length(invoice_no) between 1 and 60)),
  notes                text        constraint fixed_asset_notes_are_canonical
                                     check (notes is null or (notes = btrim(notes) and length(notes) between 1 and 500)),
  -- How it left.
  disposed_on          date,
  proceeds_minor       bigint      constraint fixed_asset_proceeds_are_minor_units check (proceeds_minor is null or proceeds_minor >= 0),
  proceeds_account_id  uuid        constraint fixed_asset_proceeds_account_exists references erp.gl_account (gl_account_id),
  reason               text        constraint fixed_asset_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 300)),
  actor_id             uuid        not null constraint fixed_asset_actor_is_a_person references erp.person (person_id),
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint fixed_asset_decision_shape check (
    case kind
      when 'asset_added' then name is not null and salvage_minor is not null and life_months is not null and disposed_on is null
      when 'asset_changed' then name is not null and salvage_minor is not null and life_months is not null and disposed_on is null
      when 'asset_disposed' then name is null and disposed_on is not null and proceeds_minor is not null and reason is not null
      else name is null and disposed_on is null and reason is not null
    end)
);

comment on table erp.fixed_asset_decision is
  'Every fixed asset added, changed, sold or written off, and cancelled (ADR-0319). Written once.';

create table erp.fixed_asset (
  fixed_asset_id       uuid        primary key,
  code                 text        not null constraint fixed_asset_code_is_unique unique
                                     constraint fixed_asset_code_is_canonical check (code ~ '^FA-[0-9]{4,}$'),
  category             text        not null constraint fixed_asset_category_is_known
                                     check (category in ('vehicles', 'kitchen', 'furniture', 'it', 'leasehold', 'other')),
  acquired_on          date        not null,
  cost_minor           bigint      not null constraint fixed_asset_cost_is_something check (cost_minor > 0 and cost_minor <= 10000000000000),
  vat_minor            bigint      not null constraint fixed_asset_vat_is_minor_units check (vat_minor >= 0 and vat_minor <= 10000000000000),
  funding              text        not null constraint fixed_asset_funding_is_known check (funding in ('paid', 'supplier', 'opening')),
  paid_account_id      uuid        constraint fixed_asset_paid_account_exists references erp.gl_account (gl_account_id),
  supplier_id          uuid        constraint fixed_asset_supplier_exists references erp.supplier (supplier_id),
  opening_accum_minor  bigint      not null constraint fixed_asset_opening_is_minor_units check (opening_accum_minor >= 0),
  added_by             uuid        not null references erp.person (person_id),
  name                 text        not null,
  facility_id          uuid        references erp.facility (facility_id),
  salvage_minor        bigint      not null,
  life_months          integer     not null,
  maintenance_asset_id uuid        references erp.maintenance_asset (maintenance_asset_id),
  invoice_no           text,
  notes                text,
  status               text        not null constraint fixed_asset_status_is_known check (status in ('in_use', 'disposed', 'cancelled')),
  disposed_on          date,
  proceeds_minor       bigint,
  proceeds_account_id  uuid        references erp.gl_account (gl_account_id),
  reason               text,
  as_of_decision_id    uuid        not null constraint fixed_asset_as_of_decision references erp.fixed_asset_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint fixed_asset_salvage_below_cost check (salvage_minor < cost_minor),
  constraint fixed_asset_opening_within_cost check (opening_accum_minor <= cost_minor - salvage_minor),
  constraint fixed_asset_funding_holds_together check (
    case funding
      when 'paid' then paid_account_id is not null and supplier_id is null and opening_accum_minor = 0
      when 'supplier' then supplier_id is not null and paid_account_id is null and opening_accum_minor = 0
      else paid_account_id is null and supplier_id is null and vat_minor = 0
    end)
);

comment on table erp.fixed_asset is
  'Each fixed asset as its latest decision left it; what it was bought for, when and how is fixed (ADR-0319).';

create trigger fixed_asset_decision_append_only
  before update or delete or truncate on erp.fixed_asset_decision
  for each statement execute function erp.gl_account_log_is_append_only();

create or replace function erp.fixed_asset_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'a fixed asset is never deleted'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_is_kept';
  end if;
  if new.code <> old.code or new.category <> old.category or new.acquired_on <> old.acquired_on
     or new.cost_minor <> old.cost_minor or new.vat_minor <> old.vat_minor or new.funding <> old.funding
     or new.paid_account_id is distinct from old.paid_account_id or new.supplier_id is distinct from old.supplier_id
     or new.opening_accum_minor <> old.opening_accum_minor or new.added_by <> old.added_by
     or (old.status <> 'in_use' and row(new.*) is distinct from row(old.*)) then
    raise exception 'what a fixed asset was bought for, when and how is fixed, and one no longer in use stays so'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_is_fixed';
  end if;
  return new;
end;
$$;

create trigger fixed_asset_guard
  before update or delete on erp.fixed_asset
  for each row execute function erp.fixed_asset_guard();

create or replace function erp.fixed_asset_is_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a fixed asset is never deleted'
    using errcode = 'restrict_violation', constraint = 'fixed_asset_is_kept';
end;
$$;

create trigger fixed_asset_guard_truncate
  before truncate on erp.fixed_asset
  for each statement execute function erp.fixed_asset_is_never_truncated();

create or replace function erp.assert_fixed_asset_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.fixed_asset_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.fixed_asset_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'fixed_asset_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.fixed_assets() to confirm.';
  end if;
end;
$$;

-- A cash or bank account the money moved through: active, in the cash group.
create or replace function erp.assert_fixed_asset_cash_account(p_account_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_account_id is null or not exists (
       select 1 from erp.gl_account a where a.gl_account_id = p_account_id and a.active and a.statement_group = 'cash') then
    raise exception 'choose an active cash or bank account'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_account_is_cash';
  end if;
end;
$$;

-- What an addition and a change both state.
create or replace function erp.check_fixed_asset_fields(
  p_name text, p_facility_id uuid, p_salvage_minor bigint, p_life_months integer, p_maintenance_asset_id uuid,
  p_invoice_no text, p_notes text)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_name is null or btrim(p_name) = '' or length(btrim(p_name)) > 120 then
    raise exception 'an asset has a name, at most 120 characters'
      using errcode = 'check_violation', constraint = 'fixed_asset_name_is_canonical';
  end if;
  if p_life_months is null or p_life_months not between 1 and 600 then
    raise exception 'an asset''s useful life is 1 to 600 months'
      using errcode = 'check_violation', constraint = 'fixed_asset_life_is_bounded';
  end if;
  if p_salvage_minor is null or p_salvage_minor < 0 then
    raise exception 'what an asset is worth at the end is nothing or more'
      using errcode = 'check_violation', constraint = 'fixed_asset_salvage_is_minor_units';
  end if;
  if p_facility_id is not null and not exists (select 1 from erp.facility f where f.facility_id = p_facility_id) then
    raise exception 'no such facility'
      using errcode = 'foreign_key_violation', constraint = 'fixed_asset_facility_exists';
  end if;
  if p_maintenance_asset_id is not null
     and not exists (select 1 from erp.maintenance_asset m where m.maintenance_asset_id = p_maintenance_asset_id) then
    raise exception 'no such vehicle or piece of equipment'
      using errcode = 'foreign_key_violation', constraint = 'fixed_asset_maintenance_asset_exists';
  end if;
  if p_invoice_no is not null and (btrim(p_invoice_no) = '' or length(btrim(p_invoice_no)) > 60) then
    raise exception 'an invoice number is at most 60 characters'
      using errcode = 'check_violation', constraint = 'fixed_asset_invoice_no_is_canonical';
  end if;
  if p_notes is not null and (btrim(p_notes) = '' or length(btrim(p_notes)) > 500) then
    raise exception 'notes are at most 500 characters'
      using errcode = 'check_violation', constraint = 'fixed_asset_notes_are_canonical';
  end if;
end;
$$;

-- An asset added. Returns its code.
create or replace function erp.add_fixed_asset(
  p_decision_id          uuid,
  p_fixed_asset_id       uuid,
  p_name                 text,
  p_category             text,
  p_facility_id          uuid,
  p_acquired_on          date,
  p_cost_minor           bigint,
  p_vat_minor            bigint,
  p_salvage_minor        bigint,
  p_life_months          integer,
  p_funding              text,
  p_paid_account_id      uuid,
  p_supplier_id          uuid,
  p_opening_accum_minor  bigint,
  p_maintenance_asset_id uuid,
  p_invoice_no           text,
  p_notes                text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_code text;
  v_next integer;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_fixed_asset_decision_is_new(p_decision_id);
  if p_fixed_asset_id is null or exists (select 1 from erp.fixed_asset a where a.fixed_asset_id = p_fixed_asset_id) then
    raise exception 'asset % is already added', p_fixed_asset_id
      using errcode = 'unique_violation', constraint = 'fixed_asset_pkey';
  end if;
  perform erp.check_fixed_asset_fields(p_name, p_facility_id, p_salvage_minor, p_life_months, p_maintenance_asset_id,
                                       p_invoice_no, p_notes);
  if p_category is null or p_category not in ('vehicles', 'kitchen', 'furniture', 'it', 'leasehold', 'other') then
    raise exception 'an asset is vehicles, kitchen, furniture, IT, leasehold or other'
      using errcode = 'check_violation', constraint = 'fixed_asset_category_is_known';
  end if;
  if p_acquired_on is null or p_acquired_on > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'the day an asset went into use is stated, and not ahead of today'
      using errcode = 'check_violation', constraint = 'fixed_asset_day_is_stated';
  end if;
  if p_cost_minor is null or p_cost_minor <= 0 or p_cost_minor > 10000000000000 then
    raise exception 'an asset''s cost before VAT is more than nothing'
      using errcode = 'check_violation', constraint = 'fixed_asset_cost_is_something';
  end if;
  if p_vat_minor is null or p_vat_minor < 0 or p_vat_minor > 10000000000000 then
    raise exception 'VAT is nothing or more'
      using errcode = 'check_violation', constraint = 'fixed_asset_vat_is_minor_units';
  end if;
  if p_salvage_minor >= p_cost_minor then
    raise exception 'what an asset is worth at the end is less than its cost'
      using errcode = 'check_violation', constraint = 'fixed_asset_salvage_below_cost';
  end if;
  if p_funding is null or p_funding not in ('paid', 'supplier', 'opening') then
    raise exception 'say how the asset was paid for'
      using errcode = 'check_violation', constraint = 'fixed_asset_funding_is_known';
  end if;
  if p_funding = 'paid' then
    perform erp.assert_fixed_asset_cash_account(p_paid_account_id);
  end if;
  if p_funding = 'supplier' and not exists (select 1 from erp.supplier s where s.supplier_id = p_supplier_id) then
    raise exception 'no such supplier'
      using errcode = 'foreign_key_violation', constraint = 'fixed_asset_supplier_exists';
  end if;
  if p_funding = 'opening' and coalesce(p_vat_minor, 0) <> 0 then
    raise exception 'an asset owned when the books started has no VAT to book'
      using errcode = 'check_violation', constraint = 'fixed_asset_funding_holds_together';
  end if;
  if p_funding <> 'opening' and coalesce(p_opening_accum_minor, 0) <> 0 then
    raise exception 'only an asset owned when the books started has depreciation already charged'
      using errcode = 'check_violation', constraint = 'fixed_asset_funding_holds_together';
  end if;
  if coalesce(p_opening_accum_minor, 0) < 0 or coalesce(p_opening_accum_minor, 0) > p_cost_minor - p_salvage_minor then
    raise exception 'the depreciation already charged is at most the cost less what it is worth at the end'
      using errcode = 'check_violation', constraint = 'fixed_asset_opening_within_cost';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.fixed_asset', 0));
  select coalesce(max(substr(a.code, 4)::integer), 0) + 1 into v_next from erp.fixed_asset a;
  v_code := 'FA-' || lpad(v_next::text, 4, '0');

  insert into erp.fixed_asset_decision (decision_id, kind, fixed_asset_id, name, facility_id, salvage_minor, life_months,
                                        maintenance_asset_id, invoice_no, notes, actor_id, decided_at)
  values (p_decision_id, 'asset_added', p_fixed_asset_id, btrim(p_name), p_facility_id, p_salvage_minor, p_life_months,
          p_maintenance_asset_id, nullif(btrim(p_invoice_no), ''), nullif(btrim(p_notes), ''), p_actor_id, p_decided_at);
  insert into erp.fixed_asset (fixed_asset_id, code, category, acquired_on, cost_minor, vat_minor, funding, paid_account_id,
                               supplier_id, opening_accum_minor, added_by, name, facility_id, salvage_minor, life_months,
                               maintenance_asset_id, invoice_no, notes, status, as_of_decision_id)
  values (p_fixed_asset_id, v_code, p_category, p_acquired_on, p_cost_minor, coalesce(p_vat_minor, 0), p_funding,
          case when p_funding = 'paid' then p_paid_account_id end, case when p_funding = 'supplier' then p_supplier_id end,
          coalesce(p_opening_accum_minor, 0), p_actor_id, btrim(p_name), p_facility_id, p_salvage_minor, p_life_months,
          p_maintenance_asset_id, nullif(btrim(p_invoice_no), ''), nullif(btrim(p_notes), ''), 'in_use', p_decision_id);
  return v_code;
end;
$$;

-- An asset in use changed, against the decision read: its name, place, life, end value, link and notes.
create or replace function erp.change_fixed_asset(
  p_decision_id          uuid,
  p_fixed_asset_id       uuid,
  p_name                 text,
  p_facility_id          uuid,
  p_salvage_minor        bigint,
  p_life_months          integer,
  p_maintenance_asset_id uuid,
  p_invoice_no           text,
  p_notes                text,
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
  a erp.fixed_asset;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_fixed_asset_decision_is_new(p_decision_id);
  select x.* into a from erp.fixed_asset x where x.fixed_asset_id = p_fixed_asset_id for update;
  if not found then
    raise exception 'no fixed asset %', p_fixed_asset_id
      using errcode = 'no_data_found', constraint = 'fixed_asset_exists';
  end if;
  if a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this asset has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_stale';
  end if;
  if a.status <> 'in_use' then
    raise exception 'only an asset in use is changed'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_not_in_use';
  end if;
  perform erp.check_fixed_asset_fields(p_name, p_facility_id, p_salvage_minor, p_life_months, p_maintenance_asset_id,
                                       p_invoice_no, p_notes);
  if p_salvage_minor >= a.cost_minor then
    raise exception 'what an asset is worth at the end is less than its cost'
      using errcode = 'check_violation', constraint = 'fixed_asset_salvage_below_cost';
  end if;
  if a.opening_accum_minor > a.cost_minor - p_salvage_minor then
    raise exception 'the depreciation already charged is at most the cost less what it is worth at the end'
      using errcode = 'check_violation', constraint = 'fixed_asset_opening_within_cost';
  end if;
  insert into erp.fixed_asset_decision (decision_id, kind, fixed_asset_id, name, facility_id, salvage_minor, life_months,
                                        maintenance_asset_id, invoice_no, notes, actor_id, decided_at)
  values (p_decision_id, 'asset_changed', a.fixed_asset_id, btrim(p_name), p_facility_id, p_salvage_minor, p_life_months,
          p_maintenance_asset_id, nullif(btrim(p_invoice_no), ''), nullif(btrim(p_notes), ''), p_actor_id, p_decided_at);
  update erp.fixed_asset
     set name = btrim(p_name), facility_id = p_facility_id, salvage_minor = p_salvage_minor, life_months = p_life_months,
         maintenance_asset_id = p_maintenance_asset_id, invoice_no = nullif(btrim(p_invoice_no), ''),
         notes = nullif(btrim(p_notes), ''), as_of_decision_id = p_decision_id, updated_at = now()
   where fixed_asset_id = a.fixed_asset_id;
end;
$$;

-- An asset sold or written off on a day, with what was received, saying why.
create or replace function erp.dispose_fixed_asset(
  p_decision_id          uuid,
  p_fixed_asset_id       uuid,
  p_disposed_on          date,
  p_proceeds_minor       bigint,
  p_proceeds_account_id  uuid,
  p_reason               text,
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
  a        erp.fixed_asset;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_fixed_asset_decision_is_new(p_decision_id);
  select x.* into a from erp.fixed_asset x where x.fixed_asset_id = p_fixed_asset_id for update;
  if not found then
    raise exception 'no fixed asset %', p_fixed_asset_id
      using errcode = 'no_data_found', constraint = 'fixed_asset_exists';
  end if;
  if a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this asset has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_stale';
  end if;
  if a.status <> 'in_use' then
    raise exception 'only an asset in use leaves the books'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_not_in_use';
  end if;
  if p_disposed_on is null or p_disposed_on < a.acquired_on or p_disposed_on > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'the day it left is not before it went into use, nor ahead of today'
      using errcode = 'check_violation', constraint = 'fixed_asset_disposal_day_is_stated';
  end if;
  if erp.gl_open_day(p_disposed_on) <> p_disposed_on then
    raise exception 'the month of % is closed', p_disposed_on
      using errcode = 'restrict_violation', constraint = 'gl_month_closed';
  end if;
  if p_proceeds_minor is null or p_proceeds_minor < 0 or p_proceeds_minor > 10000000000000 then
    raise exception 'what was received is nothing or more'
      using errcode = 'check_violation', constraint = 'fixed_asset_proceeds_are_minor_units';
  end if;
  if p_proceeds_minor > 0 then
    perform erp.assert_fixed_asset_cash_account(p_proceeds_account_id);
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why it left (sold, scrapped, stolen), at most 300 characters'
      using errcode = 'check_violation', constraint = 'fixed_asset_reason_is_canonical';
  end if;
  insert into erp.fixed_asset_decision (decision_id, kind, fixed_asset_id, disposed_on, proceeds_minor, proceeds_account_id,
                                        reason, actor_id, decided_at)
  values (p_decision_id, 'asset_disposed', a.fixed_asset_id, p_disposed_on, p_proceeds_minor,
          case when p_proceeds_minor > 0 then p_proceeds_account_id end, v_reason, p_actor_id, p_decided_at);
  update erp.fixed_asset
     set status = 'disposed', disposed_on = p_disposed_on, proceeds_minor = p_proceeds_minor,
         proceeds_account_id = case when p_proceeds_minor > 0 then p_proceeds_account_id end, reason = v_reason,
         as_of_decision_id = p_decision_id, updated_at = now()
   where fixed_asset_id = a.fixed_asset_id;
end;
$$;

-- An asset entered by mistake cancelled by whoever may post, saying why; its entries are mirrored.
create or replace function erp.cancel_fixed_asset(
  p_decision_id          uuid,
  p_fixed_asset_id       uuid,
  p_reason               text,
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
  a        erp.fixed_asset;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  perform erp.assert_fixed_asset_decision_is_new(p_decision_id);
  select x.* into a from erp.fixed_asset x where x.fixed_asset_id = p_fixed_asset_id for update;
  if not found then
    raise exception 'no fixed asset %', p_fixed_asset_id
      using errcode = 'no_data_found', constraint = 'fixed_asset_exists';
  end if;
  if a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this asset has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_stale';
  end if;
  if a.status <> 'in_use' then
    raise exception 'only an asset in use is cancelled'
      using errcode = 'restrict_violation', constraint = 'fixed_asset_not_in_use';
  end if;
  if v_reason is null or length(v_reason) > 300 then
    raise exception 'say why the asset is cancelled, at most 300 characters'
      using errcode = 'check_violation', constraint = 'fixed_asset_reason_is_canonical';
  end if;
  insert into erp.fixed_asset_decision (decision_id, kind, fixed_asset_id, reason, actor_id, decided_at)
  values (p_decision_id, 'asset_cancelled', a.fixed_asset_id, v_reason, p_actor_id, p_decided_at);
  update erp.fixed_asset
     set status = 'cancelled', reason = v_reason, as_of_decision_id = p_decision_id, updated_at = now()
   where fixed_asset_id = a.fixed_asset_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The books book the register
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
  'fixed_asset', 'fixed_asset_depreciation', 'fixed_asset_disposed', 'fixed_asset_cancelled'));

-- A line may name its account by id where it has no key: a cash or bank account chosen by a person.
create or replace function erp.gl_book(
  p_source_kind text, p_source_id uuid, p_about text, p_reverses_kind text, p_facility_id uuid, p_day date, p_lines jsonb)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_entry uuid := gen_random_uuid();
  v_no    integer := 0;
  l       jsonb;
begin
  insert into erp.gl_entry_ledger (entry_id, source_kind, source_id, about, reverses_kind, facility_id, entry_date)
  values (v_entry, p_source_kind, p_source_id, p_about, p_reverses_kind, p_facility_id, p_day);
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce((l ->> 'amount')::bigint, 0) <> 0 then
      v_no := v_no + 1;
      insert into erp.gl_line_ledger (entry_id, line_no, gl_account_id, amount_minor, facility_id, branch_id, supplier_id, cost_centre_id)
      values (v_entry, v_no, coalesce((l ->> 'account_id')::uuid, erp.gl_account_for(l ->> 'key')), (l ->> 'amount')::bigint,
              (l ->> 'facility_id')::uuid, (l ->> 'branch_id')::uuid, (l ->> 'supplier_id')::uuid, (l ->> 'cost_centre_id')::uuid);
    end if;
  end loop;
end;
$$;

-- One asset-month's entry id.
create or replace function erp.fixed_asset_month_id(p_fixed_asset_id uuid, p_month date)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select md5('fixed_asset_depreciation:' || p_fixed_asset_id::text || ':' || to_char(p_month, 'YYYY-MM'))::uuid $$;

-- Depreciation booked for an asset so far: its months carry the asset in about.
create or replace function erp.fixed_asset_depreciated(p_fixed_asset_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(l.amount_minor), 0)::bigint
    from erp.gl_entry_ledger e
    join erp.gl_line_ledger l on l.entry_id = e.entry_id
    join erp.gl_account g on g.gl_account_id = l.gl_account_id
   where e.source_kind = 'fixed_asset_depreciation' and e.about = p_fixed_asset_id::text and g.sys_key = 'DEPRECIATION'
$$;

create or replace function erp.book_fixed_assets()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a        erp.fixed_asset;
  v_n      integer := 0;
  v_today  date := (now() at time zone 'Asia/Riyadh')::date;
  -- The last month that has ended: this month on its last day, else the month before.
  v_last   date;
  v_fa     text;
  v_fad    text;
  v_place  jsonb;
  v_month  date;
  v_k      integer;
  v_base   bigint;
  v_done   bigint;
  v_amt    bigint;
  v_gain   bigint;
  v_ids    uuid[];
  v_kinds  text[];
begin
  v_last := case when (date_trunc('month', v_today) + interval '1 month - 1 day')::date <= v_today
                 then date_trunc('month', v_today)::date
                 else (date_trunc('month', v_today) - interval '1 month')::date end;
  for a in select x.* from erp.fixed_asset x order by x.code loop
    v_fa := 'FA:' || upper(a.category);
    v_fad := 'FAD:' || upper(a.category);
    select case when f.facility_type = 'branch' then jsonb_build_object('branch_id', f.facility_id)
                else jsonb_build_object('facility_id', f.facility_id) end
      into v_place from erp.facility f where f.facility_id = a.facility_id;
    v_place := coalesce(v_place, '{}'::jsonb);

    -- Cancelled: mirror whatever it booked, once.
    if a.status = 'cancelled' then
      if exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id)
         and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset_cancelled' and e.source_id = a.fixed_asset_id) then
        select array_agg(e.source_kind), array_agg(e.source_id) into v_kinds, v_ids
          from erp.gl_entry_ledger e
         where (e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id)
            or (e.source_kind = 'fixed_asset_depreciation' and e.about = a.fixed_asset_id::text);
        perform erp.gl_book_mirror('fixed_asset_cancelled', a.fixed_asset_id, 'reversal', 'fixed_asset', a.facility_id,
                                   erp.gl_riyadh_day((select d.decided_at from erp.fixed_asset_decision d where d.decision_id = a.as_of_decision_id)),
                                   v_kinds, v_ids);
        v_n := v_n + 1;
      end if;
      continue;
    end if;

    -- Bought, or owned when the books started.
    if not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset' and e.source_id = a.fixed_asset_id) then
      perform erp.gl_book('fixed_asset', a.fixed_asset_id, 'fixed_asset', null, a.facility_id, a.acquired_on,
        jsonb_build_array(
          jsonb_build_object('key', v_fa, 'amount', a.cost_minor) || v_place,
          jsonb_build_object('key', v_fad, 'amount', -a.opening_accum_minor) || v_place,
          jsonb_build_object('key', 'VAT_INPUT', 'amount', a.vat_minor),
          case a.funding
            when 'opening' then jsonb_build_object('key', 'OPENING', 'amount', -(a.cost_minor - a.opening_accum_minor))
            when 'supplier' then jsonb_build_object('key', 'AP', 'amount', -(a.cost_minor + a.vat_minor), 'supplier_id', a.supplier_id)
            else jsonb_build_object('account_id', a.paid_account_id, 'amount', -(a.cost_minor + a.vat_minor))
          end));
      v_n := v_n + 1;
    end if;

    -- Depreciation, month by month: what is left over the months left; the last month the rest.
    v_base := a.cost_minor - a.salvage_minor - a.opening_accum_minor;
    v_done := erp.fixed_asset_depreciated(a.fixed_asset_id);
    v_month := date_trunc('month', a.acquired_on)::date;
    v_k := 0;
    while v_month <= v_last and v_k < a.life_months
          and (a.status <> 'disposed' or v_month < date_trunc('month', a.disposed_on)::date) loop
      if not exists (select 1 from erp.gl_entry_ledger e
                      where e.source_kind = 'fixed_asset_depreciation' and e.source_id = erp.fixed_asset_month_id(a.fixed_asset_id, v_month)) then
        v_amt := case when v_k = a.life_months - 1 then v_base - v_done
                      else (v_base - v_done) / (a.life_months - v_k) end;
        if v_amt > 0 then
          -- about holds the asset, so its months are found together.
          perform erp.gl_book('fixed_asset_depreciation', erp.fixed_asset_month_id(a.fixed_asset_id, v_month), a.fixed_asset_id::text,
            null, a.facility_id, (v_month + interval '1 month - 1 day')::date,
            jsonb_build_array(
              jsonb_build_object('key', 'DEPRECIATION', 'amount', v_amt) || v_place,
              jsonb_build_object('key', v_fad, 'amount', -v_amt) || v_place));
          v_done := v_done + v_amt;
          v_n := v_n + 1;
        end if;
      end if;
      v_month := (v_month + interval '1 month')::date;
      v_k := v_k + 1;
    end loop;

    -- Sold or written off: off the books at cost and its depreciation, the money in, a gain or a loss.
    if a.status = 'disposed'
       and not exists (select 1 from erp.gl_entry_ledger e where e.source_kind = 'fixed_asset_disposed' and e.source_id = a.fixed_asset_id) then
      v_done := a.opening_accum_minor + erp.fixed_asset_depreciated(a.fixed_asset_id);
      v_gain := a.proceeds_minor - (a.cost_minor - v_done);
      perform erp.gl_book('fixed_asset_disposed', a.fixed_asset_id, 'fixed_asset_disposed', null, a.facility_id, a.disposed_on,
        jsonb_build_array(
          jsonb_build_object('key', v_fad, 'amount', v_done) || v_place,
          jsonb_build_object('key', v_fa, 'amount', -a.cost_minor) || v_place,
          jsonb_build_object('account_id', a.proceeds_account_id, 'amount', a.proceeds_minor),
          case when v_gain > 0 then jsonb_build_object('key', 'ASSET_GAIN', 'amount', -v_gain) || v_place
               else jsonb_build_object('key', 'ASSET_LOSS', 'amount', -v_gain) || v_place end));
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
  return erp.book_stock() + erp.book_payables() + erp.book_branches() + erp.book_fixed_assets();
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- The register, booked first: each asset with what has been depreciated and what it is worth now.
create or replace function erp.fixed_assets(p_actor_id uuid)
returns table (
  fixed_asset_id uuid, code text, name text, category text, facility_id uuid, facility_code text, facility_en text, facility_ar text,
  acquired_on date, cost_minor bigint, vat_minor bigint, salvage_minor bigint, life_months integer, funding text,
  paid_account_id uuid, supplier_id uuid, supplier_code text, supplier_en text, supplier_ar text, opening_accum_minor bigint,
  maintenance_asset_id uuid, maintenance_asset_code text, invoice_no text, notes text, status text, disposed_on date,
  proceeds_minor bigint, proceeds_account_id uuid, reason text, depreciated_minor bigint, months_booked integer,
  book_value_minor bigint, added_by uuid, as_of_decision_id uuid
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
  select a.fixed_asset_id, a.code, a.name, a.category, a.facility_id, f.code, f.name_en, f.name_ar,
         a.acquired_on, a.cost_minor, a.vat_minor, a.salvage_minor, a.life_months, a.funding,
         a.paid_account_id, a.supplier_id, s.code, s.name_en, s.name_ar, a.opening_accum_minor,
         a.maintenance_asset_id, m.code, a.invoice_no, a.notes, a.status, a.disposed_on,
         a.proceeds_minor, a.proceeds_account_id, a.reason,
         erp.fixed_asset_depreciated(a.fixed_asset_id),
         (select count(*)::integer from erp.gl_entry_ledger e
           where e.source_kind = 'fixed_asset_depreciation' and e.about = a.fixed_asset_id::text),
         case when a.status = 'in_use'
              then a.cost_minor - a.opening_accum_minor - erp.fixed_asset_depreciated(a.fixed_asset_id) else 0 end,
         a.added_by, a.as_of_decision_id
    from erp.fixed_asset a
    left join erp.facility f on f.facility_id = a.facility_id
    left join erp.supplier s on s.supplier_id = a.supplier_id
    left join erp.maintenance_asset m on m.maintenance_asset_id = a.maintenance_asset_id
   order by a.code;
end;
$$;

-- One asset's decisions, newest first.
create or replace function erp.fixed_asset_history(p_actor_id uuid, p_fixed_asset_id uuid)
returns table (
  decision_id uuid, kind text, name text, facility_id uuid, salvage_minor bigint, life_months integer, disposed_on date,
  proceeds_minor bigint, reason text, actor_id uuid, actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if not exists (select 1 from erp.fixed_asset a where a.fixed_asset_id = p_fixed_asset_id) then
    raise exception 'no fixed asset %', p_fixed_asset_id
      using errcode = 'no_data_found', constraint = 'fixed_asset_exists';
  end if;
  return query
  select d.decision_id, d.kind, d.name, d.facility_id, d.salvage_minor, d.life_months, d.disposed_on, d.proceeds_minor, d.reason,
         d.actor_id, p.full_name_en, p.full_name_ar, d.decided_at
    from erp.fixed_asset_decision d
    join erp.person p on p.person_id = d.actor_id
   where d.fixed_asset_id = p_fixed_asset_id
   order by d.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.fixed_asset_decision enable row level security;
alter table erp.fixed_asset_decision force row level security;
alter table erp.fixed_asset enable row level security;
alter table erp.fixed_asset force row level security;
create policy erp_read_all on erp.fixed_asset_decision for select to erp_read using (true);
create policy erp_read_all on erp.fixed_asset for select to erp_read using (true);

revoke all on erp.fixed_asset_decision, erp.fixed_asset from public;
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.add_fixed_asset(uuid, uuid, text, text, uuid, date, bigint, bigint, bigint, integer, text, uuid, uuid, bigint, uuid, text, text,
                      uuid, timestamptz),
  erp.change_fixed_asset(uuid, uuid, text, uuid, bigint, integer, uuid, text, text, uuid, uuid, timestamptz),
  erp.dispose_fixed_asset(uuid, uuid, date, bigint, uuid, text, uuid, uuid, timestamptz),
  erp.cancel_fixed_asset(uuid, uuid, text, uuid, uuid, timestamptz),
  erp.fixed_assets(uuid),
  erp.fixed_asset_history(uuid, uuid)
to erp_app;

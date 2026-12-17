-- 0313 · The chart of accounts — the Spicy Meal ERP's standard chart, kept by accounts
--
-- Requirements: FIN-004 · CAP-P01 · CAP-P02 · PRG-014
-- ADR-0313 (proposed) · the Spicy Meal merge plan, Phase F (the books), step 1 · invariants I-6, I-7, I-8
--
-- The Spicy Meal ERP keeps its books in a general ledger whose standard chart is created at the
-- start; accounts add their own, and an account the automatic entries use is renamed or given
-- another code but never switched off and never changes type. The owner chose his rules where
-- the two systems differ (Q4, 2026-12-17) and the books after the look (Q6).
--
-- WHAT THIS ADDS
--   finance.ledger          a capability of its own, hidden (F6): the CFO (and, by the seed or
--                           role administration, the accountant) reads and keeps the chart; the
--                           administrator reads it.
--   erp.gl_account_decision the chart's log: every account as it then stood, append-only.
--   erp.gl_account          the chart as its latest decisions state it.
--   The standard chart      his 52 accounts, recorded by nobody at this migration, each with
--                           the system key the automatic entries (step 2) will book to.
--   Routes                  erp.set_gl_account(), erp.switch_gl_account(), erp.gl_accounts(),
--                           erp.gl_account_history().
-- WHAT IT DOES NOT
--   No entry is booked yet: the books keeping themselves is step 2, with the accounts made
--   when first needed (a stock account per warehouse, a bank account per bank, a petty cash
--   account per box, an expense account per expense category). Money never moves (CLAUDE.md §6).

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table erp.gl_account_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005); the standard chart's are fixed here.
  decision_id      uuid        primary key,
  seq              bigint      generated always as identity constraint gl_account_decision_seq_key unique,
  kind             text        not null
    constraint gl_account_decision_kind_is_known
      check (kind in ('account_standard', 'account_set', 'account_switched_off', 'account_switched_on')),
  gl_account_id    uuid        not null,
  -- THE ACCOUNT AS IT STANDS after this decision, on every row.
  code             text        not null constraint gl_account_code_is_canonical check (code ~ '^[1-9][0-9]{2,5}$'),
  sys_key          text        constraint gl_account_sys_key_is_canonical
                                 check (sys_key is null or sys_key ~ '^[A-Z][A-Z_:]{1,39}$'),
  account_type     text        not null constraint gl_account_type_is_known
                                 check (account_type in ('asset', 'liability', 'equity', 'income', 'cost', 'expense')),
  statement_group  text        not null,
  name_en          text        not null constraint gl_account_name_en_is_canonical
                                 check (name_en = btrim(name_en) and length(name_en) between 1 and 120),
  name_ar          text        not null constraint gl_account_name_ar_is_canonical
                                 check (name_ar = btrim(name_ar) and length(name_ar) between 1 and 120),
  active           boolean     not null,
  reason           text        constraint gl_account_reason_is_canonical
                                 check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  -- Only the standard chart, recorded by this migration, is recorded by nobody.
  actor_id         uuid        constraint gl_account_decision_actor_is_a_person
                                 references erp.person (person_id) on delete no action,
  decided_at       timestamptz not null,
  recorded_at      timestamptz not null default now(),
  constraint gl_account_group_fits_its_type check (
    case account_type
      when 'asset'     then statement_group in ('cash', 'receivable', 'inventory', 'other_current_asset', 'fixed_asset', 'accumulated_depreciation', 'other_asset')
      when 'liability' then statement_group in ('payable', 'tax', 'other_current_liability', 'long_term_liability')
      when 'equity'    then statement_group in ('capital', 'reserves', 'retained', 'owner', 'opening')
      when 'income'    then statement_group in ('sales', 'other_income')
      when 'cost'      then statement_group in ('cost_of_sales')
      else                  statement_group in ('operating', 'depreciation', 'finance', 'zakat')
    end),
  constraint gl_account_decision_shape check (
    case kind
      when 'account_standard'     then actor_id is null and active and sys_key is not null
      when 'account_set'          then actor_id is not null and active
      when 'account_switched_off' then actor_id is not null and not active and reason is not null and sys_key is null
      else                             actor_id is not null and active
    end),
  constraint gl_account_decision_about unique (decision_id, gl_account_id)
);

comment on table erp.gl_account_decision is
  'Append-only record of every chart of accounts decision (FIN-004, ADR-0313): the standard chart, an account set (added, renamed, recoded), switched off or on; who, when, why. Each row states the whole account as it then stood.';

create index ix_gl_account_decision_account on erp.gl_account_decision (gl_account_id, seq);

create or replace function erp.gl_account_log_is_append_only()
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
          hint = 'Record a further decision. An account the books used is never unmade.';
end;
$$;

create trigger gl_account_decision_append_only
  before update or delete or truncate on erp.gl_account_decision
  for each statement
  execute function erp.gl_account_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The chart, as its latest decisions state it
-- ---------------------------------------------------------------------------

create table erp.gl_account (
  gl_account_id     uuid        primary key,
  code              text        not null constraint gl_account_code_is_unique unique,
  sys_key           text        constraint gl_account_sys_key_is_unique unique,
  account_type      text        not null,
  statement_group   text        not null,
  name_en           text        not null,
  name_ar           text        not null,
  active            boolean     not null,
  as_of_decision_id uuid        not null constraint gl_account_as_of_decision_id_fkey
                                  references erp.gl_account_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint gl_account_stamp_is_its_decision foreign key (as_of_decision_id, gl_account_id)
    references erp.gl_account_decision (decision_id, gl_account_id)
);

comment on table erp.gl_account is
  'An account of the chart (FIN-004, ADR-0313) as its latest decision states it. A system key, a system account''s type and group never change, and no account is deleted: one is switched off.';

create or replace function erp.gl_account_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an account is switched off, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'an account is never deleted: it is switched off, by a decision'
      using errcode = 'restrict_violation', constraint = 'gl_account_never_deleted';
  end if;
  if new.gl_account_id is distinct from old.gl_account_id or new.sys_key is distinct from old.sys_key
     or new.account_type is distinct from old.account_type
     or (old.sys_key is not null and new.statement_group is distinct from old.statement_group) then
    raise exception 'an account keeps its type, and a system account its key and group'
      using errcode = 'restrict_violation', constraint = 'gl_account_fixed';
  end if;
  if old.sys_key is not null and not new.active then
    raise exception 'an account the books book to is never switched off'
      using errcode = 'restrict_violation', constraint = 'gl_account_is_the_books_own';
  end if;
  return new;
end;
$$;

create trigger gl_account_is_kept
  before update or delete on erp.gl_account
  for each row
  execute function erp.gl_account_is_kept();
create trigger gl_account_never_truncated
  before truncate on erp.gl_account
  for each statement
  execute function erp.gl_account_is_kept();

-- ---------------------------------------------------------------------------
-- The standard chart: the Spicy Meal ERP's, recorded by nobody at this migration
-- ---------------------------------------------------------------------------
-- Fixed ids, so two builds are identical: decisions …f313-0000-…<code>, accounts …f313-0001-….

insert into erp.gl_account_decision
  (decision_id, kind, gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, reason, actor_id,
   decided_at, recorded_at)
select ('01936f31-3000-7000-8000-00000000' || s.code)::uuid, 'account_standard', ('01936f31-3001-7000-8000-00000000' || s.code)::uuid,
       s.code, s.sys_key, s.account_type, s.statement_group, s.name_en, s.name_ar, true, null, null,
       timestamptz '2026-12-17 00:00:00+00', timestamptz '2026-12-17 00:00:00+00'
  from (values
  ('1110', 'CASH_HQ', 'asset', 'cash', 'Cash on hand — head office', 'النقدية بالصندوق — المركز الرئيسي'),
  ('1115', 'CLEARING', 'asset', 'cash', 'Payments not yet tied to a bank account', 'مدفوعات لم تُربط بحساب بنكي بعد'),
  ('1210', 'AR', 'asset', 'receivable', 'Customers (money owed to us)', 'العملاء (الذمم المدينة)'),
  ('1220', 'SUPPLIER_ADVANCES', 'asset', 'other_current_asset', 'Advances paid to suppliers', 'دفعات مقدمة للموردين'),
  ('1225', 'SUPPLIER_CLAIMS', 'asset', 'receivable', 'Goods returned to suppliers, credit awaited', 'مرتجعات للموردين بانتظار إشعار دائن'),
  ('1230', 'VAT_INPUT', 'asset', 'other_current_asset', 'VAT paid on purchases (input VAT)', 'ضريبة القيمة المضافة على المشتريات (مدخلات)'),
  ('1240', 'PREPAID', 'asset', 'other_current_asset', 'Prepaid expenses', 'مصروفات مدفوعة مقدماً'),
  ('1350', 'INV_BRANCHES', 'asset', 'inventory', 'Stock at branches (from month-end counts)', 'مخزون الفروع (من جرد نهاية الشهر)'),
  ('1510', 'FA:VEHICLES', 'asset', 'fixed_asset', 'Vehicles', 'السيارات'),
  ('1520', 'FA:KITCHEN', 'asset', 'fixed_asset', 'Kitchen equipment', 'معدات المطبخ'),
  ('1530', 'FA:FURNITURE', 'asset', 'fixed_asset', 'Furniture and fittings', 'الأثاث والتجهيزات'),
  ('1540', 'FA:IT', 'asset', 'fixed_asset', 'Computers and IT equipment', 'أجهزة الحاسب وتقنية المعلومات'),
  ('1550', 'FA:LEASEHOLD', 'asset', 'fixed_asset', 'Improvements to rented premises', 'تحسينات على المباني المستأجرة'),
  ('1560', 'FA:OTHER', 'asset', 'fixed_asset', 'Other equipment', 'معدات أخرى'),
  ('1591', 'FAD:VEHICLES', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — vehicles', 'مجمع الإهلاك — السيارات'),
  ('1592', 'FAD:KITCHEN', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — kitchen equipment', 'مجمع الإهلاك — معدات المطبخ'),
  ('1593', 'FAD:FURNITURE', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — furniture and fittings', 'مجمع الإهلاك — الأثاث والتجهيزات'),
  ('1594', 'FAD:IT', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — computers and IT', 'مجمع الإهلاك — أجهزة الحاسب وتقنية المعلومات'),
  ('1595', 'FAD:LEASEHOLD', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — improvements to rented premises', 'مجمع الإهلاك — تحسينات المباني المستأجرة'),
  ('1596', 'FAD:OTHER', 'asset', 'accumulated_depreciation', 'Accumulated depreciation — other equipment', 'مجمع الإهلاك — معدات أخرى'),
  ('2110', 'AP', 'liability', 'payable', 'Suppliers (money we owe)', 'الموردون (الذمم الدائنة)'),
  ('2120', 'AP_BILLS', 'liability', 'payable', 'Recurring bills to pay (rent, utilities…)', 'فواتير دورية مستحقة (إيجار، مرافق…)'),
  ('2130', 'ACCRUED', 'liability', 'other_current_liability', 'Accrued expenses', 'مصروفات مستحقة'),
  ('2140', 'CUSTOMER_ADVANCES', 'liability', 'other_current_liability', 'Advances received from customers', 'دفعات مقدمة من العملاء'),
  ('2210', 'VAT_OUTPUT', 'liability', 'tax', 'VAT charged on sales (output VAT)', 'ضريبة القيمة المضافة على المبيعات (مخرجات)'),
  ('2220', 'VAT_DUE', 'liability', 'tax', 'VAT due to ZATCA (filed returns)', 'ضريبة القيمة المضافة المستحقة للهيئة (إقرارات مقدمة)'),
  ('2230', 'ZAKAT_DUE', 'liability', 'tax', 'Zakat payable', 'الزكاة المستحقة'),
  ('2510', 'LOANS', 'liability', 'long_term_liability', 'Loans', 'القروض'),
  ('3110', 'CAPITAL', 'equity', 'capital', 'Capital', 'رأس المال'),
  ('3120', 'RESERVES', 'equity', 'reserves', 'Reserves', 'الاحتياطيات'),
  ('3130', 'RETAINED', 'equity', 'retained', 'Retained earnings', 'الأرباح المبقاة'),
  ('3140', 'OWNER', 'equity', 'owner', 'Owners'' current account', 'جاري الشركاء'),
  ('3190', 'OPENING', 'equity', 'opening', 'Opening balances (to be cleared)', 'أرصدة افتتاحية (للتسوية)'),
  ('4110', 'SALES_FOOD', 'income', 'sales', 'Restaurant sales', 'مبيعات المطاعم'),
  ('4120', 'SALES_CATERING', 'income', 'sales', 'Catering and company sales', 'مبيعات التموين والشركات'),
  ('4910', 'OTHER_INCOME', 'income', 'other_income', 'Other income', 'إيرادات أخرى'),
  ('4920', 'ASSET_GAIN', 'income', 'other_income', 'Gain on equipment sold', 'أرباح بيع أصول'),
  ('5110', 'COGS_FOOD', 'cost', 'cost_of_sales', 'Food and supplies sent to branches', 'المواد المرسلة للفروع'),
  ('5120', 'BRANCH_STOCK_CHANGE', 'cost', 'cost_of_sales', 'Change in stock at branches', 'التغير في مخزون الفروع'),
  ('5210', 'WASTE', 'cost', 'cost_of_sales', 'Waste and spoilage', 'الهدر والتالف'),
  ('5220', 'COUNT_DIFF', 'cost', 'cost_of_sales', 'Stock count differences', 'فروقات الجرد'),
  ('5230', 'TRANSIT_LOSS', 'cost', 'cost_of_sales', 'Short deliveries (sent but not received)', 'عجز التوصيل (أُرسل ولم يُستلم)'),
  ('5310', 'PPV', 'cost', 'cost_of_sales', 'Purchase price differences', 'فروقات أسعار الشراء'),
  ('5320', 'PROD_VAR', 'cost', 'cost_of_sales', 'Factory production differences', 'فروقات الإنتاج في المصنع'),
  ('5330', 'REVAL', 'cost', 'cost_of_sales', 'Stock revalued (cost price changes)', 'إعادة تقييم المخزون (تغير سعر التكلفة)'),
  ('6810', 'MAINTENANCE', 'expense', 'operating', 'Repairs and maintenance', 'الصيانة والإصلاحات'),
  ('6820', 'DEPRECIATION', 'expense', 'depreciation', 'Depreciation', 'الإهلاك'),
  ('6830', 'BANK_CHARGES', 'expense', 'finance', 'Bank charges', 'رسوم بنكية'),
  ('6840', 'CASH_DIFF', 'expense', 'operating', 'Cash shortages and overs', 'عجز وزيادة النقدية'),
  ('6850', 'ASSET_LOSS', 'expense', 'operating', 'Loss on equipment sold or written off', 'خسائر بيع أو شطب أصول'),
  ('6990', 'OTHER_EXPENSE', 'expense', 'operating', 'Other expenses', 'مصروفات أخرى'),
  ('7110', 'ZAKAT', 'expense', 'zakat', 'Zakat', 'الزكاة')
       ) as s (code, sys_key, account_type, statement_group, name_en, name_ar)
 order by s.code;

insert into erp.gl_account (gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, as_of_decision_id, updated_at)
select d.gl_account_id, d.code, d.sys_key, d.account_type, d.statement_group, d.name_en, d.name_ar, d.active, d.decision_id, d.decided_at
  from erp.gl_account_decision d
 where d.kind = 'account_standard';

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_gl_account_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_account_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.gl_account_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'gl_account_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.gl_accounts() to confirm.';
  end if;
end;
$$;

-- An account set — added, renamed or given another code — by whoever holds write on the books,
-- against the decision read: null for a new one. A new account has no system key; a system
-- account keeps its type and group, and any account its type (switch it off and add another).
create or replace function erp.set_gl_account(
  p_decision_id          uuid,
  p_gl_account_id        uuid,
  p_code                 text,
  p_account_type         text,
  p_statement_group      text,
  p_name_en              text,
  p_name_ar              text,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a        erp.gl_account;
  v_code   text := btrim(p_code);
  v_en     text := btrim(p_name_en);
  v_ar     text := btrim(p_name_ar);
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_gl_account_decision_is_new(p_decision_id);
  if p_gl_account_id is null then
    raise exception 'an account is named by its id'
      using errcode = 'not_null_violation', constraint = 'gl_account_pkey';
  end if;

  -- One lock for the chart: a code is unique across it, so two sets at once see each other.
  perform pg_advisory_xact_lock(hashtextextended('erp.gl_account', 0));
  select x.* into a from erp.gl_account x where x.gl_account_id = p_gl_account_id for update;
  if (a.gl_account_id is null and p_expected_decision_id is not null)
     or a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this account has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'gl_account_stale';
  end if;
  if a.gl_account_id is not null and not a.active then
    raise exception 'a switched-off account is switched on before it is changed'
      using errcode = 'restrict_violation', constraint = 'gl_account_is_switched_off';
  end if;
  if a.gl_account_id is not null and (a.account_type is distinct from p_account_type
       or (a.sys_key is not null and a.statement_group is distinct from p_statement_group)) then
    raise exception 'an account keeps its type, and a system account its group'
      using errcode = 'restrict_violation', constraint = 'gl_account_fixed';
  end if;
  if v_code is null or v_code !~ '^[1-9][0-9]{2,5}$' then
    raise exception 'an account''s code is 3 to 6 digits, not starting with 0'
      using errcode = 'check_violation', constraint = 'gl_account_code_is_canonical';
  end if;
  if exists (select 1 from erp.gl_account x where x.code = v_code and x.gl_account_id <> p_gl_account_id) then
    raise exception 'the code % is another account''s', v_code
      using errcode = 'unique_violation', constraint = 'gl_account_code_is_unique';
  end if;
  if a.gl_account_id is not null and a.code = v_code and a.name_en = v_en and a.name_ar = v_ar
     and a.statement_group = p_statement_group then
    raise exception 'nothing about this account would change'
      using errcode = 'restrict_violation', constraint = 'gl_account_unchanged';
  end if;

  insert into erp.gl_account_decision
    (decision_id, kind, gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, reason, actor_id, decided_at)
  values
    (p_decision_id, 'account_set', p_gl_account_id, v_code, a.sys_key, p_account_type, p_statement_group, v_en, v_ar, true,
     v_reason, p_actor_id, p_decided_at);

  insert into erp.gl_account (gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, as_of_decision_id)
  values (p_gl_account_id, v_code, a.sys_key, p_account_type, p_statement_group, v_en, v_ar, true, p_decision_id)
  on conflict (gl_account_id) do update
    set code = excluded.code, statement_group = excluded.statement_group, name_en = excluded.name_en,
        name_ar = excluded.name_ar, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- An account switched off — saying why — or back on, against the decision read. An account the
-- books book to (a system key) is never switched off.
create or replace function erp.switch_gl_account(
  p_decision_id          uuid,
  p_gl_account_id        uuid,
  p_active               boolean,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  a        erp.gl_account;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'write', null);
  perform erp.assert_gl_account_decision_is_new(p_decision_id);
  if p_active is null then
    raise exception 'say whether the account is switched on or off'
      using errcode = 'not_null_violation', constraint = 'gl_account_switch_is_stated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.gl_account', 0));
  select x.* into a from erp.gl_account x where x.gl_account_id = p_gl_account_id for update;
  if a.gl_account_id is null then
    raise exception 'no such account'
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  if a.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this account has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'gl_account_stale';
  end if;
  if a.active = p_active then
    raise exception 'the account is already %', case when p_active then 'on' else 'off' end
      using errcode = 'restrict_violation', constraint = 'gl_account_unchanged';
  end if;
  if not p_active and a.sys_key is not null then
    raise exception 'an account the books book to is never switched off'
      using errcode = 'restrict_violation', constraint = 'gl_account_is_the_books_own';
  end if;
  if not p_active and v_reason is null then
    raise exception 'say why the account is switched off'
      using errcode = 'not_null_violation', constraint = 'gl_account_reason_is_canonical';
  end if;

  insert into erp.gl_account_decision
    (decision_id, kind, gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, reason, actor_id, decided_at)
  values
    (p_decision_id, case when p_active then 'account_switched_on' else 'account_switched_off' end, a.gl_account_id, a.code,
     a.sys_key, a.account_type, a.statement_group, a.name_en, a.name_ar, p_active, v_reason, p_actor_id, p_decided_at);

  update erp.gl_account
     set active = p_active, as_of_decision_id = p_decision_id, updated_at = now()
   where gl_account_id = a.gl_account_id;
end;
$$;

-- The chart, by code, for whoever reads the books.
create or replace function erp.gl_accounts(p_actor_id uuid)
returns table (
  gl_account_id uuid, code text, sys_key text, account_type text, statement_group text,
  name_en text, name_ar text, active boolean, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  return query
  select a.gl_account_id, a.code, a.sys_key, a.account_type, a.statement_group, a.name_en, a.name_ar, a.active, a.as_of_decision_id
    from erp.gl_account a
   order by a.code;
end;
$$;

-- One account's decisions, newest first, with who made them; the standard chart's by nobody.
create or replace function erp.gl_account_history(p_actor_id uuid, p_gl_account_id uuid)
returns table (
  decision_id uuid, kind text, code text, statement_group text, name_en text, name_ar text, active boolean,
  reason text, actor_id uuid, actor_en text, actor_ar text, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  if not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id) then
    raise exception 'no such account'
      using errcode = 'no_data_found', constraint = 'gl_account_missing';
  end if;
  return query
  select d.decision_id, d.kind, d.code, d.statement_group, d.name_en, d.name_ar, d.active, d.reason, d.actor_id,
         p.full_name_en, p.full_name_ar, d.decided_at
    from erp.gl_account_decision d
    left join erp.person p on p.person_id = d.actor_id
   where d.gl_account_id = p_gl_account_id
   order by d.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden (F6)
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.ledger', 'The books (chart of accounts and general ledger)', 'الدفاتر (دليل الحسابات والأستاذ العام)',
   array['FIN-004', 'PRG-014'], false, timestamptz '2026-12-17 00:00:00+00');

-- The accountant's grants are the seed's and a real database's role administration (0060), as
-- every accountant grant is; the CFO and the administrator are granted here.
insert into erp.role_permission (role_key, capability_key, action) values
  ('cfo',           'finance.ledger', 'read'),
  ('cfo',           'finance.ledger', 'write'),
  ('cfo',           'finance.ledger', 'approve'),
  ('administrator', 'finance.ledger', 'read');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

alter table erp.gl_account_decision enable row level security;
alter table erp.gl_account_decision force row level security;
alter table erp.gl_account enable row level security;
alter table erp.gl_account force row level security;
create policy erp_read_all on erp.gl_account_decision for select to erp_read using (true);
create policy erp_read_all on erp.gl_account for select to erp_read using (true);

revoke execute on all functions in schema erp from public;
revoke all on erp.gl_account_decision, erp.gl_account from public;

grant execute on function
  erp.set_gl_account(uuid, uuid, text, text, text, text, text, uuid, text, uuid, timestamptz),
  erp.switch_gl_account(uuid, uuid, boolean, uuid, text, uuid, timestamptz),
  erp.gl_accounts(uuid),
  erp.gl_account_history(uuid, uuid)
to erp_app;

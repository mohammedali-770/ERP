-- 0240 · Lazywait menu — menu items ready for mapping before they first sell
--
-- Requirements: POS-P01 · INV-010 · PRG-014
-- ADR-0039 · ADR-0120 · ADR-0146 (proposed) · invariants I-1, I-7, I-8
--
-- 0031 makes a till product when the first import names it, and 0120's nightly pull imports
-- yesterday's sales. So a new dish is first seen the morning after its first sale, and that first
-- night counts against no ingredients: nobody could map it before it sold. The owner chose on
-- 2026-12-17 (ADR-0146 M1) to read Lazywait's MENU each night too, so that new menu items appear
-- among the till products, with their name and menu price, ready for the accountant to map.
--
-- WHAT A NIGHT DOES, for each brand connected:
--   a menu item not seen before is listed here, and becomes a till product under its menu item id,
--     the code 0120's sales pull already uses, unless the tills have already named it;
--   one whose names, category or price changed is updated, and the line says so.
-- A till product made here is the same product a later import names: 0031 finds it by its code and
-- makes no second one, under the same brand lock. Its name is the one the menu first gave, as an
-- import's is the one the first file gave; nothing renames it.
--
-- WHAT A NIGHT NEVER DOES: Lazywait answers a menu search with at most 100 items and no next page,
-- so the edge cannot always read the whole menu. A night therefore only adds and updates; it never
-- marks an item gone, and says when a search was cut at 100 (`capped`). An item it missed still
-- arrives with its first sale, as it did before.
--
-- It maps nothing and moves no stock. It is recorded as by whoever connected Lazywait (0120's L1),
-- who needs only read on Lazywait. The products list (0031's erp.till_products()) now shows each
-- product's menu price, read by whoever reads till sales.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The syncs — append-only, one row per brand per night
-- ---------------------------------------------------------------------------

create table erp.lazywait_menu_sync_log (
  -- UUIDv7, minted by the edge for each brand it syncs: the idempotency key.
  sync_id                uuid        primary key,
  seq                    bigint      generated always as identity constraint lazywait_menu_sync_log_seq_key unique,
  brand_id               uuid        not null,
  connection_decision_id uuid        not null,
  outcome                text        not null
    constraint lazywait_menu_sync_outcome_is_known check (outcome in ('synced', 'failed')),
  reason                 text
    constraint lazywait_menu_sync_reason_is_known
    check (reason in ('signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable')),
  -- How many menu items Lazywait listed, and whether any search stopped at its 100.
  item_count             integer     not null constraint lazywait_menu_sync_count_is_bounded
                                       check (item_count between 0 and 5000),
  capped                 boolean     not null,
  actor_id               uuid        not null constraint lazywait_menu_sync_log_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  started_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint lazywait_menu_sync_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id),
  constraint lazywait_menu_sync_shape check (
    case outcome when 'synced' then reason is null
                 else reason is not null and item_count = 0 and not capped end),
  constraint lazywait_menu_sync_of_brand unique (sync_id, brand_id)
);

comment on table erp.lazywait_menu_sync_log is
  'Append-only record of every night''s read of Lazywait''s menu (ADR-0146): under which connection, how many items it listed and whether a search was cut at 100, or why it failed, in our words. What changed is erp.lazywait_menu_line_log.';

create index ix_lazywait_menu_sync_log_brand on erp.lazywait_menu_sync_log (brand_id, seq);

-- What each sync changed: one line per menu item new or changed, with what it left. A menu item's
-- names are a dish's, never a person's.
create table erp.lazywait_menu_line_log (
  sync_id       uuid        not null,
  line_no       integer     not null check (line_no between 1 and 5000),
  brand_id      uuid        not null,
  menu_item_id  text        not null
    constraint lazywait_menu_line_id_is_canonical check (menu_item_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  outcome       text        not null
    constraint lazywait_menu_line_outcome_is_known check (outcome in ('new', 'changed')),
  name_en       text        check (length(name_en) between 1 and 200),
  name_ar       text        check (length(name_ar) between 1 and 200),
  category_name text        check (length(category_name) between 1 and 120),
  -- The menu price as Lazywait states it, VAT included (ADR-0039 B), in halalas; null where the
  -- menu states none of its own (an item priced by its sizes).
  price_minor   bigint      check (price_minor between 0 and 100000000),
  recorded_at   timestamptz not null default now(),
  primary key (sync_id, line_no),
  constraint lazywait_menu_line_of_its_sync foreign key (sync_id, brand_id)
    references erp.lazywait_menu_sync_log (sync_id, brand_id)
);

comment on table erp.lazywait_menu_line_log is
  'Append-only record of what each menu sync changed (ADR-0146): a menu item new or changed, with the names, category and menu price it was left with.';

create index ix_lazywait_menu_line_item on erp.lazywait_menu_line_log (brand_id, menu_item_id);

-- ---------------------------------------------------------------------------
-- A till product may be first named by the menu (S5's widening)
-- ---------------------------------------------------------------------------

-- Exactly one first: an import's decision, or a menu sync. Neither changes (0031's guard).
alter table erp.till_product
  alter column first_decision_id drop not null,
  add column first_menu_sync_id uuid,
  add constraint till_product_first_listed foreign key (first_menu_sync_id, brand_id)
    references erp.lazywait_menu_sync_log (sync_id, brand_id),
  add constraint till_product_has_one_first check ((first_decision_id is null) <> (first_menu_sync_id is null));

comment on table erp.till_product is
  'A product the tills sell, as they name it (POS-P01). Created by the first import that names it, or by the Lazywait menu sync that first lists it (ADR-0146), never changed, never deleted; what one sale of it uses is erp.till_mapping_decision.';

-- Every menu item Lazywait has listed for a brand, as its latest line left it, and the till
-- product it is.
create table erp.lazywait_menu_item (
  brand_id        uuid        not null,
  menu_item_id    text        not null
    constraint lazywait_menu_item_id_is_canonical check (menu_item_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  till_product_id uuid        not null,
  name_en         text        check (length(name_en) between 1 and 200),
  name_ar         text        check (length(name_ar) between 1 and 200),
  category_name   text        check (length(category_name) between 1 and 120),
  price_minor     bigint      check (price_minor between 0 and 100000000),
  -- I-8: the sync whose line left it so.
  as_of_sync_id   uuid        not null constraint lazywait_menu_item_stamp_exists
                                references erp.lazywait_menu_sync_log (sync_id) on delete no action,
  updated_at      timestamptz not null default now(),
  primary key (brand_id, menu_item_id),
  constraint lazywait_menu_item_is_a_product foreign key (till_product_id, brand_id)
    references erp.till_product (till_product_id, brand_id),
  constraint lazywait_menu_item_product_once unique (till_product_id),
  constraint lazywait_menu_item_left_by_a_sync foreign key (as_of_sync_id, brand_id)
    references erp.lazywait_menu_sync_log (sync_id, brand_id)
);

-- One item to a menu id in any case, as the sync matches it.
create unique index lazywait_menu_item_id_once on erp.lazywait_menu_item (brand_id, lower(menu_item_id));

comment on table erp.lazywait_menu_item is
  'Lazywait''s menu items for each brand, as the latest menu sync line about each left them (ADR-0146), each the till product of its code. Kept, never deleted: a menu read cut at 100 cannot say an item is gone.';

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner included
-- ---------------------------------------------------------------------------

create trigger lazywait_menu_sync_log_append_only
  before update or delete or truncate on erp.lazywait_menu_sync_log
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_menu_line_log_append_only
  before update or delete or truncate on erp.lazywait_menu_line_log
  for each statement execute function erp.lazywait_log_is_append_only();

-- A menu item stays its brand's, under its id, the same till product, and is never deleted.
create or replace function erp.lazywait_menu_item_is_kept()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.brand_id = old.brand_id and new.menu_item_id = old.menu_item_id
     and new.till_product_id = old.till_product_id then
    return new;
  end if;
  raise exception 'a Lazywait menu item stays its brand''s, under its id and its till product, and is kept (ADR-0146): % denied', tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger lazywait_menu_item_is_kept
  before update or delete on erp.lazywait_menu_item
  for each row execute function erp.lazywait_menu_item_is_kept();
create trigger lazywait_menu_item_never_truncated
  before truncate on erp.lazywait_menu_item
  for each statement execute function erp.lazywait_menu_item_is_kept();

-- ---------------------------------------------------------------------------
-- The night's routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_lazywait_menu_sync_is_new(p_sync_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from erp.lazywait_menu_sync_log s where s.sync_id = p_sync_id) then
    raise exception 'this Lazywait menu sync is already recorded'
      using errcode = 'unique_violation', constraint = 'lazywait_menu_sync_log_pkey';
  end if;
end;
$$;

-- A brand's menu, as far as Lazywait listed it, brought in as by the connection's actor.
-- p_items is every menu item the edge read:
--   [{"menu_item_id": text, "name_en": text | null, "name_ar": text | null,
--     "category_name": text | null, "price_minor": integer | null}]
-- p_capped says a search answered its 100. Answers
-- {"outcome": "synced", "new": n, "changed": n, "products_added": n}.
create or replace function erp.sync_lazywait_menu(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_items                  jsonb,
  p_capped                 boolean,
  p_started_at             timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c          erp.lazywait_connection;
  v_bad      record;
  r          record;
  v_line     integer := 0;
  v_new      integer := 0;
  v_changed  integer := 0;
  v_products integer := 0;
  v_product  uuid;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_menu_sync_is_new(p_sync_id);

  if p_capped is null then
    raise exception 'a menu sync says whether a search was cut at 100'
      using errcode = 'check_violation', constraint = 'lazywait_menu_is_a_list';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 5000 then
    raise exception 'a menu sync lists Lazywait''s menu items, 0 to 5000 of them'
      using errcode = 'check_violation', constraint = 'lazywait_menu_is_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_items) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or coalesce(jsonb_typeof(x.v -> 'menu_item_id'), '') <> 'string'
      or (x.v ->> 'menu_item_id') !~ '^[A-Za-z0-9_-]{1,100}$'
      or coalesce(jsonb_typeof(x.v -> 'name_en'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'name_ar'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'category_name'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'price_minor'), 'null') not in ('number', 'null')
      or length(coalesce(x.v ->> 'name_en', '')) > 200
      or length(coalesce(x.v ->> 'name_ar', '')) > 200
      or length(coalesce(x.v ->> 'category_name', '')) > 120
      or (jsonb_typeof(x.v -> 'price_minor') = 'number'
          and ((x.v ->> 'price_minor') !~ '^[0-9]{1,9}$' or (x.v ->> 'price_minor')::bigint > 100000000))
   order by x.n limit 1;
  if found then
    raise exception 'Lazywait menu item %: an id, two names, a category and a price in whole halalas, each text, a number or null', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_menu_is_a_list';
  end if;
  if (select count(distinct lower(x.v ->> 'menu_item_id')) from jsonb_array_elements(p_items) x(v))
     <> jsonb_array_length(p_items) then
    raise exception 'a menu sync lists each Lazywait menu item once'
      using errcode = 'check_violation', constraint = 'lazywait_menu_is_a_list';
  end if;

  -- 0031's own lock: a product is made once, whether by a file or by the menu.
  perform pg_advisory_xact_lock(hashtextextended('erp.till_sales:' || p_brand_id::text, 0));

  insert into erp.lazywait_menu_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                          item_count, capped, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'synced', null,
          jsonb_array_length(p_items), p_capped, c.connected_by, p_started_at);

  for r in
    select x.n, coalesce(m.menu_item_id, x.v ->> 'menu_item_id') as code,
           left(erp.normalise_label(x.v ->> 'name_en'), 200) as name_en,
           left(erp.normalise_label(x.v ->> 'name_ar'), 200) as name_ar,
           left(erp.normalise_label(x.v ->> 'category_name'), 120) as category_name,
           (x.v ->> 'price_minor')::bigint as price_minor,
           m.menu_item_id is not null as known,
           m.name_en as was_en, m.name_ar as was_ar, m.category_name as was_category, m.price_minor as was_price
      from jsonb_array_elements(p_items) with ordinality as x(v, n)
      -- Matched in any case, as the list was deduplicated and as a till code is: a menu id whose
      -- case changed is the item already kept, under the key it was first kept by.
      left join erp.lazywait_menu_item m
        on m.brand_id = p_brand_id and lower(m.menu_item_id) = lower(x.v ->> 'menu_item_id')
     order by x.n
  loop
    if not r.known then
      -- The till product of its code: the one the tills already named, or a new one.
      select p.till_product_id into v_product
        from erp.till_product p where p.brand_id = p_brand_id and lower(p.code) = lower(r.code);
      if not found then
        v_product := erp.till_product_id(p_brand_id, r.code);
        insert into erp.till_product (till_product_id, brand_id, code, name, first_decision_id, first_menu_sync_id)
        values (v_product, p_brand_id, r.code, coalesce(r.name_en, r.name_ar, r.code), null, p_sync_id);
        v_products := v_products + 1;
      end if;
      v_line := v_line + 1;
      insert into erp.lazywait_menu_line_log (sync_id, line_no, brand_id, menu_item_id, outcome,
                                              name_en, name_ar, category_name, price_minor)
      values (p_sync_id, v_line, p_brand_id, r.code, 'new', r.name_en, r.name_ar, r.category_name, r.price_minor);
      insert into erp.lazywait_menu_item (brand_id, menu_item_id, till_product_id, name_en, name_ar, category_name,
                                          price_minor, as_of_sync_id)
      values (p_brand_id, r.code, v_product, r.name_en, r.name_ar, r.category_name, r.price_minor, p_sync_id);
      v_new := v_new + 1;
    elsif (r.name_en, r.name_ar, r.category_name, r.price_minor)
          is distinct from (r.was_en, r.was_ar, r.was_category, r.was_price) then
      v_line := v_line + 1;
      insert into erp.lazywait_menu_line_log (sync_id, line_no, brand_id, menu_item_id, outcome,
                                              name_en, name_ar, category_name, price_minor)
      values (p_sync_id, v_line, p_brand_id, r.code, 'changed', r.name_en, r.name_ar, r.category_name, r.price_minor);
      update erp.lazywait_menu_item m
         set name_en = r.name_en, name_ar = r.name_ar, category_name = r.category_name, price_minor = r.price_minor,
             as_of_sync_id = p_sync_id, updated_at = now()
       where m.brand_id = p_brand_id and m.menu_item_id = r.code;
      v_changed := v_changed + 1;
    end if;
  end loop;

  return jsonb_build_object('outcome', 'synced', 'new', v_new, 'changed', v_changed, 'products_added', v_products);
end;
$$;

-- A sync that could not finish, recorded in our words, under the connection it ran under.
create or replace function erp.record_lazywait_menu_failure(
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
  perform erp.assert_lazywait_menu_sync_is_new(p_sync_id);
  if p_reason is null or p_reason not in ('signed_out', 'lazywait_unreachable', 'lazywait_refused',
                                          'lazywait_answer_unreadable') then
    raise exception 'a failed menu sync says why, in one of the edge''s words'
      using errcode = 'check_violation', constraint = 'lazywait_menu_sync_reason_is_known';
  end if;
  insert into erp.lazywait_menu_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                          item_count, capped, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', p_reason, 0, false, c.connected_by, p_started_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

-- 0031's products list, now also naming each product's menu price where Lazywait lists it, and
-- first seen when its first import or menu sync was recorded. Its columns grow, so it is
-- dropped and made again; everything else is as 0031 wrote it.
drop function erp.till_products(uuid, date, boolean, text, uuid, integer);

create function erp.till_products(
  p_actor_id      uuid,
  p_on            date,
  p_unmapped_only boolean,
  p_after_code    text,
  p_after_id      uuid,
  p_limit         integer
)
returns table (
  till_product_id uuid, brand_id uuid, code text, name text, first_decision_id uuid, first_seen_at timestamptz,
  mapping_decision_id uuid, mapping_effective_from date, mapping_line_count integer,
  first_menu_sync_id uuid, menu_price_minor bigint, menu_category_name text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_on date := coalesce(p_on, (clock_timestamp() at time zone 'Asia/Riyadh')::date);
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page holds 1 to 500 rows' using errcode = 'invalid_parameter_value', constraint = 'page_size';
  end if;
  if (p_after_code is null) <> (p_after_id is null) then
    raise exception 'a page starts after a product''s code and id together, or at the first'
      using errcode = 'invalid_parameter_value', constraint = 'till_products_cursor';
  end if;

  return query
  select p.till_product_id, p.brand_id, p.code, p.name, p.first_decision_id, coalesce(d.decided_at, s.recorded_at),
         m.decision_id, m.effective_from, m.line_count,
         p.first_menu_sync_id, lm.price_minor, lm.category_name
    from erp.till_product p
    left join erp.till_sales_import_decision d on d.decision_id = p.first_decision_id
    left join erp.lazywait_menu_sync_log s on s.sync_id = p.first_menu_sync_id
    left join erp.lazywait_menu_item lm on lm.till_product_id = p.till_product_id
    left join erp.till_mapping_decision m on m.decision_id = erp.till_mapping_in_force(p.till_product_id, v_on)
   where (p_after_code is null
          or (p.code collate "C", p.till_product_id) > (p_after_code collate "C", p_after_id))
     and (not coalesce(p_unmapped_only, false) or m.decision_id is null)
   order by p.code collate "C", p.till_product_id
   limit p_limit;
end;
$$;

-- The menu syncs of a brand, newest first, paged by seq.
create or replace function erp.lazywait_menu_syncs(p_actor_id uuid, p_brand_id uuid, p_before bigint, p_limit integer)
returns table (seq bigint, sync_id uuid, outcome text, reason text, item_count integer, capped boolean,
               new_count integer, changed_count integer, products_added integer, actor_id uuid,
               started_at timestamptz, recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 syncs'
      using errcode = 'check_violation', constraint = 'lazywait_menu_syncs_page_is_bounded';
  end if;
  return query
  select s.seq, s.sync_id, s.outcome, s.reason, s.item_count, s.capped,
         (select count(*)::integer from erp.lazywait_menu_line_log l where l.sync_id = s.sync_id and l.outcome = 'new'),
         (select count(*)::integer from erp.lazywait_menu_line_log l where l.sync_id = s.sync_id and l.outcome = 'changed'),
         (select count(*)::integer from erp.till_product p where p.first_menu_sync_id = s.sync_id),
         s.actor_id, s.started_at, s.recorded_at
    from erp.lazywait_menu_sync_log s
   where s.brand_id = p_brand_id and (p_before is null or s.seq < p_before)
   order by s.seq desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.sync_lazywait_menu(uuid, uuid, uuid, jsonb, boolean, timestamptz),
  erp.record_lazywait_menu_failure(uuid, uuid, uuid, text, timestamptz),
  erp.till_products(uuid, date, boolean, text, uuid, integer),
  erp.lazywait_menu_syncs(uuid, uuid, bigint, integer)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['lazywait_menu_sync_log', 'lazywait_menu_line_log', 'lazywait_menu_item'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

-- 0173 · Opening stock for items that expire — an expiry per lot, from the file
--
-- Requirements: PRG-013 · INV-006 · INV-007 · INV-012 · IAM-006 · IAM-008 · CAP-P04 · PRG-014
-- ADR-0038 (answer C addendum) · ADR-0037 §2, §4 · ADR-0011 §2, §4 · ADR-0130 · invariants I-6, I-7, I-8
--
-- 0030 refused every item with a lot rule (ADR-0038, O1): a count that raises stock begins a lot
-- of unknown expiry, which the bell never tells about and which goes out last. The owner's
-- answer C (2026-12-16): an OPTIONAL EXPIRY COLUMN, ONE LINE PER LOT. The first release starts
-- from a clean database (ADR-0130), so without this no item that expires could be loaded at all.
--
-- WHAT A FILE MAY NOW SAY. A row carries `expiry_date`, a calendar day written YYYY-MM-DD:
--   * an item WITH a lot rule states it on every line, and each line is one lot: the same item
--     and pack may appear once per expiry, and more than nothing is found on each;
--   * an item WITHOUT one states none, as a receipt's line (0029's lot_expiry_stated_iff_rule);
--   * an expiry before the day counted is refused: expired stock is thrown away, not loaded;
--   * an item that expires is loaded only where NONE OF IT IS HELD at the facility. Its count
--     then puts in exactly what the file found, and each lot begins at its own expiry. Where some
--     is already held, the stated lots could not be told from the stock there, so the line is
--     refused by name, and that item is counted on the count form instead.
-- Every failing line is still named at once, in the file's own line numbers, and nothing is
-- saved unless every line passes.
--
-- HOW IT IS POSTED. Still one count through 0020's seam, which refuses a pack twice on one
-- decision: the route adds an item's lots in one pack into one count line. The lots it stated go
-- to the seam's lot allocation in a transaction-local setting naming this decision, as 0071's
-- closing count marks its own, and are kept, line by line, in erp.opening_stock_lot_log, so the
-- file's rows are still all on record: the count's lines plus the lots that shared one add up to
-- the rows the import log says the file had (db:check's opening-stock-imports-are-counts).
-- 0029 let a ledger entry begin one lot; a count's one entry per item now begins one per expiry.
--
-- erp.allocate_stock_lots() is replaced, unchanged but for the opening branch. erp.post_stock()
-- is untouched. The right is still inventory.stock's write with items' read: nothing to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The lots an opening stated (ADR-0011 §4) — append-only
-- ---------------------------------------------------------------------------

create table erp.opening_stock_lot_log (
  decision_id    uuid        not null,
  -- The row's place in the file, 1 to 500, and its line as the file numbered it.
  row_no         integer     not null
    constraint opening_stock_lot_row_no_is_valid check (row_no between 1 and 500),
  line           text        not null,
  facility_id    uuid        not null,
  item_id        uuid        not null constraint opening_stock_lot_item_exists
                               references erp.item (item_id) on delete no action,
  item_unit_id   uuid        not null constraint opening_stock_lot_unit_exists
                               references erp.item_unit (item_unit_id) on delete no action,
  quantity       numeric     not null constraint opening_stock_lot_quantity_is_valid check (quantity > 0),
  base_quantity  numeric     not null constraint opening_stock_lot_base_is_valid check (base_quantity > 0),
  expires_on     date        not null,
  recorded_at    timestamptz not null default now(),
  constraint opening_stock_lot_log_pkey primary key (decision_id, row_no),
  -- B-11: never nulled, never cascaded. The import's count, at its own facility; that the count
  -- is an import's is db:check's (opening-stock-lots-match-their-lots), as a reference to the
  -- import log would stop TRUNCATE before that log's own refusal could answer it.
  constraint opening_stock_lot_is_a_count foreign key (decision_id, facility_id)
    references erp.stock_decision (decision_id, facility_id) on delete no action
);

comment on table erp.opening_stock_lot_log is
  'Append-only: each lot an opening stock import stated for an item that expires, by its file row, pack, quantity and expiry (ADR-0038 answer C).';

create index ix_opening_stock_lot_log_item on erp.opening_stock_lot_log (facility_id, item_id);

-- A count's ledger holds one entry per item, and an opening of an item that expires begins one
-- lot per expiry from it. 0029 let an entry begin one lot; it now begins one per expiry, and
-- still only one of unknown expiry, so no other kind's entry begins a second.
drop index erp.ux_stock_lot_begun_by;
create unique index ux_stock_lot_begun_by on erp.stock_lot (begun_by_entry_id, expires_on) nulls not distinct
  where begun_by_entry_id is not null;

create or replace function erp.opening_stock_lot_log_is_append_only()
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
          hint = 'An opening is corrected by counting again. What a file stated is not unmade.';
end;
$$;

create trigger opening_stock_lot_log_append_only
  before update or delete or truncate on erp.opening_stock_lot_log
  for each statement
  execute function erp.opening_stock_lot_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The seam's lot allocation, with the opening's lots (ADR-0037 §4)
-- ---------------------------------------------------------------------------

create or replace function erp.allocate_stock_lots(p_decision_id uuid, p_lines jsonb)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  d      erp.stock_decision;
  e      erp.stock_ledger;
  v_line jsonb;
  v_bal  numeric;
  v_held numeric;
  v_rest numeric;
  v_part numeric;
  v_exp  date;
  v_lot  erp.stock_lot;
  r      record;
  -- OPENING LOTS (0173): the lots an opening import stated, by item, for this count alone.
  v_stated jsonb;
begin
  select * into d from erp.stock_decision x where x.decision_id = p_decision_id;
  if d.kind = 'count' then
    v_stated := nullif(current_setting('erp.opening_lots', true), '')::jsonb;
    v_stated := case when v_stated ->> 'decision_id' = p_decision_id::text then v_stated -> 'items' end;
  end if;
  for e in select x.* from erp.stock_ledger x where x.decision_id = p_decision_id order by x.line_no loop
    v_line := coalesce(case when p_lines is not null then p_lines -> (e.line_no - 1) end, '{}'::jsonb);
    v_bal := coalesce((select b.on_hand from erp.stock_balance b
                        where b.facility_id = e.facility_id and b.item_id = e.item_id), 0)
           + coalesce((select sum(case x.direction when 'in' then x.base_quantity else -x.base_quantity end)
                         from erp.stock_ledger x
                        where x.decision_id = p_decision_id and x.item_id = e.item_id and x.line_no < e.line_no), 0);
    v_held := coalesce((select sum(l.on_hand) from erp.stock_lot l
                         where l.facility_id = e.facility_id and l.item_id = e.item_id), 0);

    -- OPENING LOTS (0173): an opening import of an item that expires states its lots, each by
    -- the expiry on its label (ADR-0038, answer C). Only where none of the item is held: the
    -- count then puts in exactly what was found, and each stated lot begins at its expiry, never
    -- of unknown expiry. Anywhere else the stated lots could not be told from the stock already
    -- there, so the import is refused by name, under the stock lock, whatever the route read.
    if v_stated is not null and v_stated ? e.item_id::text then
      if e.direction <> 'in' or v_bal <> 0 or v_held <> 0
         or e.base_quantity <> (select sum((x ->> 'base')::numeric) from jsonb_array_elements(v_stated -> e.item_id::text) x) then
        raise exception '% is already held at %: an opening states its lots only where none of it is held',
          (select i.code from erp.item i where i.item_id = e.item_id),
          (select f.code from erp.facility f where f.facility_id = e.facility_id)
          using errcode = 'restrict_violation', constraint = 'opening_lots_item_holds_stock',
                hint = 'Count it on the count form instead, or leave it out of the file.';
      end if;
      for r in
        select (x ->> 'expires_on')::date as expires_on, sum((x ->> 'base')::numeric) as base
          from jsonb_array_elements(v_stated -> e.item_id::text) x
         group by 1
         order by 1
      loop
        if r.expires_on < d.business_date then
          raise exception '% expired on %, before it was counted on %',
            (select i.code from erp.item i where i.item_id = e.item_id), r.expires_on, d.business_date
            using errcode = 'restrict_violation', constraint = 'lot_expiry_already_passed',
                  hint = 'Expired stock is thrown away, not loaded as opening stock.';
        end if;
        perform erp.begin_stock_lot(e, r.expires_on, trim_scale(r.base));
      end loop;
      continue;
    end if;

    if e.direction = 'in' then
      v_exp := null;
      if d.kind = 'receipt' and v_line ? 'expiry_date' then
        v_exp := erp.lot_date(v_line ->> 'expiry_date');
        if v_exp < d.business_date then
          raise exception 'line %: % expired on %, before it arrived on %', e.line_no,
            (select i.code from erp.item i where i.item_id = e.item_id), v_exp, d.business_date
            using errcode = 'restrict_violation', constraint = 'lot_expiry_already_passed',
                  hint = 'Check the date on the label. Stock that arrives expired is refused, not received.';
        end if;
      elsif d.kind = 'production' then
        v_exp := d.business_date + (select x.shelf_life_days from erp.lot_rule x where x.item_id = e.item_id);
      -- DELIVERY (0074): what a branch order brought carries its dispatch's earliest, the same way.
      elsif d.kind in ('transfer_in', 'delivery_in') and v_line ? 'transferred_from' then
        -- TRANSFER (0073): what arrives is what was taken first, first expiry first out, so it
        -- carries the earliest expiry its sending took of the item; none where none was known.
        v_exp := (select min(l.expires_on)
                    from erp.stock_lot_ledger o
                    join erp.stock_lot l on l.lot_id = o.lot_id
                   where o.decision_id = (v_line ->> 'transferred_from')::uuid
                     and o.item_id = e.item_id and o.direction = 'out');
      end if;
      -- A shortfall an override left is filled first: the lots hold only the stock above zero.
      v_rest := e.base_quantity - least(e.base_quantity, greatest(-v_bal, 0));
      -- Back where it came from: a reversal into the lots its target took, a return into the
      -- lots its dispatch took, last taken first, never more than each took and is still out.
      -- What was put back against a take is counted net of what was taken out of that put-back
      -- again, as a reversed return is: the return made again goes back to the same lot.
      -- TRANSFER (0073): what a receiver did not get goes back into the lots its sending took.
      if v_rest > 0 and (d.kind = 'reversal' or (d.kind in ('return', 'transfer_back') and v_line ? 'returns_from')) then
        for r in
          select o.lot_entry_id, o.lot_id,
                 o.base_quantity - coalesce((select sum(a.base_quantity
                                                        - coalesce((select sum(b.base_quantity) from erp.stock_lot_ledger b
                                                                     where b.against_lot_entry_id = a.lot_entry_id), 0))
                                               from erp.stock_lot_ledger a
                                              where a.against_lot_entry_id = o.lot_entry_id), 0) as avail
            from erp.stock_lot_ledger o
           where o.direction = 'out' and o.facility_id = e.facility_id and o.item_id = e.item_id
             and case when d.kind = 'reversal' then o.entry_id = e.reverses_entry_id
                      else o.decision_id = (v_line ->> 'returns_from')::uuid end
           order by o.lot_entry_id desc
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.avail);
          continue when v_part <= 0;
          perform erp.move_stock_lot(r.lot_id, e, 'in', v_part, r.lot_entry_id);
          v_rest := v_rest - v_part;
        end loop;
      end if;
      -- What is left begins a lot: a receipt's at its label, a batch's at its shelf life, and
      -- anything else's of unknown expiry.
      if v_rest > 0 then
        perform erp.begin_stock_lot(e, v_exp, v_rest);
      end if;

    else
      -- At most what the lots hold: the rest is the shortfall D1's override allows.
      v_rest := least(e.base_quantity, v_held);
      if v_line ? 'lot_id' then
        select * into v_lot from erp.stock_lot l where l.lot_id = (v_line ->> 'lot_id')::uuid for update;
        if v_lot.on_hand < e.base_quantity then
          raise exception 'line %: lot % holds %, and this takes out %', e.line_no, v_lot.code,
            trim_scale(v_lot.on_hand), trim_scale(e.base_quantity)
            using errcode = 'restrict_violation', constraint = 'stock_lot_holds_less',
                  hint = 'Write off what the lot holds, and the rest from the lot it came from.';
        end if;
        perform erp.move_stock_lot(v_lot.lot_id, e, 'out', e.base_quantity, null);
        v_rest := 0;
      end if;
      -- A reversal of a movement in takes first from the lots that movement put stock into.
      if v_rest > 0 and d.kind = 'reversal' then
        for r in
          select i.lot_entry_id, i.lot_id, least(l.on_hand, i.base_quantity) as avail
            from erp.stock_lot_ledger i
            join erp.stock_lot l on l.lot_id = i.lot_id
           where i.entry_id = e.reverses_entry_id and i.direction = 'in'
           order by i.lot_entry_id desc
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.avail);
          continue when v_part <= 0;
          perform erp.move_stock_lot(r.lot_id, e, 'out', v_part, r.lot_entry_id);
          v_rest := v_rest - v_part;
        end loop;
      end if;
      -- L3: what goes to a branch or into a batch is in date on its day; nothing expired is.
      -- TRANSFER (0073): nor to another branch.
      if v_rest > 0 and d.kind in ('dispatch', 'production', 'transfer_out')
         and coalesce((select sum(l.on_hand) from erp.stock_lot l
                        where l.facility_id = e.facility_id and l.item_id = e.item_id
                          and (l.expires_on is null or l.expires_on >= d.business_date)), 0) < v_rest then
        raise exception 'line %: % has % in date on %; % is needed, and the rest has expired', e.line_no,
          (select i.code from erp.item i where i.item_id = e.item_id),
          trim_scale(coalesce((select sum(l.on_hand) from erp.stock_lot l
                                where l.facility_id = e.facility_id and l.item_id = e.item_id
                                  and (l.expires_on is null or l.expires_on >= d.business_date)), 0)),
          d.business_date, trim_scale(v_rest)
          using errcode = 'restrict_violation', constraint = 'stock_lot_only_expired_left',
                hint = 'Write off the expired lots first. Expired stock is never sent to a branch or used in a batch (L3).';
      end if;
      -- First expiry first out: by expiry, unknown last, then the day it began, then its order.
      if v_rest > 0 then
        for r in
          select l.lot_id, l.on_hand
            from erp.stock_lot l
           where l.facility_id = e.facility_id and l.item_id = e.item_id and l.on_hand > 0
             and (d.kind not in ('dispatch', 'production', 'transfer_out') or l.expires_on is null or l.expires_on >= d.business_date)
           order by l.expires_on nulls last, l.begun_on, l.seq
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.on_hand);
          perform erp.move_stock_lot(r.lot_id, e, 'out', v_part, null);
          v_rest := v_rest - v_part;
        end loop;
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write route — 0030's, with an expiry per lot
-- ---------------------------------------------------------------------------

-- p_rows is 0030's, and a row may also carry expiry_date: calendar text, required for an item
-- that expires and refused for any other; blank is none. Answers {decision_id, lines, items,
-- lots}: the count's lines, the items counted, and the lots stated.
create or replace function erp.import_opening_stock(
  p_decision_id uuid,
  p_facility_id uuid,
  p_counted_at  timestamptz,
  p_file_name   text,
  p_file_sha256 text,
  p_rows        jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f        erp.facility;
  v_brand  uuid;
  r        record;
  v_line   text;
  v_code   text;
  v_key    text;
  v_qty    text;
  v_xtext  text;
  v_exp    date;
  v_today  date;
  v_item   erp.item;
  v_unit   erp.item_unit;
  v_expires boolean;
  v_dup    text;
  v_seen   jsonb  := '{}'::jsonb;
  v_errors text[] := '{}';
  -- One count line per pack: its quantity, added up across an item's lots.
  v_sum    jsonb  := '{}'::jsonb;
  v_units  uuid[] := '{}';
  v_lines  jsonb  := '[]'::jsonb;
  v_items  uuid[] := '{}';
  -- The lots stated, by item, for the seam; and line by line, for the log.
  v_stated jsonb  := '{}'::jsonb;
  v_lots   jsonb  := '[]'::jsonb;
  v_unit_id uuid;
  v_missing text;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);

  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type = 'branch' then
    raise exception 'branch % holds no stock record yet: a branch''s business day opens with its shift, and is still to be decided (Q-06)', f.code
      using errcode = 'restrict_violation', constraint = 'stock_branch_business_day_undecided',
            hint = 'Warehouse and factory stock is recorded now. Branch stock follows once a branch''s business day is decided.';
  elsif f.facility_type not in ('warehouse', 'factory') then
    raise exception 'facility % is an %, and holds no stock', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'stock_facility_holds_no_stock';
  end if;
  v_brand := erp.item_facility_brand(f.facility_id);
  -- The day counted, at the facility, for an expiry already passed. The seam reads the moment
  -- again, under its lock, and the lot allocation refuses one by the same rule.
  v_today := (coalesce(p_counted_at, greatest(clock_timestamp(), p_decided_at)) at time zone f.tz_name)::date;

  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'an import names its file by its SHA-256, written as 64 lower-case hex digits'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_file_sha256_is_valid';
  end if;
  if p_file_name is not null and length(btrim(p_file_name)) not between 1 and 255 then
    raise exception 'a file name is 1 to 255 characters'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_file_name_is_valid';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'an opening stock import holds 1 to 500 rows'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_shape',
            hint = 'Split a longer file: each part is a count of the items it lists, and the others are left as they are.';
  end if;

  for r in select e.value as row, e.ordinality as ord
             from jsonb_array_elements(p_rows) with ordinality as e
            order by e.ordinality
  loop
    v_line := r.ord::text;
    if jsonb_typeof(r.row) <> 'object' then
      v_errors := v_errors || ('line ' || v_line || ': a row is an object');
      continue;
    end if;
    v_line := coalesce(nullif(btrim(r.row ->> 'line'), ''), v_line);
    v_code := erp.normalise_item_code(r.row ->> 'item_code');
    v_key  := nullif(lower(btrim(r.row ->> 'unit_key')), '');
    v_qty  := btrim(r.row ->> 'quantity');
    v_xtext := case when jsonb_typeof(r.row -> 'expiry_date') = 'string' then nullif(btrim(r.row ->> 'expiry_date'), '') end;

    if v_code is null then
      v_errors := v_errors || ('line ' || v_line || ': the item code is missing');
      continue;
    end if;
    select * into v_item from erp.item i where i.code = v_code and i.brand_id = v_brand;
    if not found then
      v_errors := v_errors || ('line ' || v_line || ': no item ' || v_code || ' in ' || f.code || '''s brand');
      continue;
    end if;
    if v_item.status <> 'active' then
      v_errors := v_errors || ('line ' || v_line || ': item ' || v_code || ' is retired and admits no new work');
      continue;
    end if;
    -- The rule's own key, shared and held to commit, as 0029's receipt takes it: a rule set
    -- while this reads waits for the count, and one set before is read after it.
    perform pg_advisory_xact_lock_shared(hashtextextended('erp.lot_rule:' || v_item.item_id::text, 0));
    v_expires := exists (select 1 from erp.lot_rule l where l.item_id = v_item.item_id and l.warning_days is not null);
    -- Answer C: an item that expires states its expiry on every line; any other states none.
    if v_expires and v_xtext is null then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' expires: state the expiry on its label, as YYYY-MM-DD');
      continue;
    end if;
    if not v_expires and (v_xtext is not null or coalesce(jsonb_typeof(r.row -> 'expiry_date'), 'null') not in ('null', 'string')) then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' has no lot rule, and states no expiry');
      continue;
    end if;
    v_exp := null;
    if v_expires then
      v_exp := erp.lot_date(v_xtext);
      if v_exp is null then
        v_errors := v_errors || ('line ' || v_line || ': an expiry is a calendar day written YYYY-MM-DD');
        continue;
      end if;
    end if;

    if v_key is null then
      v_errors := v_errors || ('line ' || v_line || ': the pack is missing: write ' || v_item.base_unit_key
        || ' for the base unit');
      continue;
    end if;
    select * into v_unit from erp.item_unit u
     where u.item_id = v_item.item_id and u.unit_key = v_key and u.status = 'active';
    if not found then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' has no pack ' || v_key || ' in use. In use: '
        || (select string_agg(u.unit_key || case when u.factor = 1 then '' else ' (' || trim_scale(u.factor)::text || ' '
                                 || v_item.base_unit_key || ')' end, ', ' order by u.factor, u.unit_key)
              from erp.item_unit u where u.item_id = v_item.item_id and u.status = 'active'));
      continue;
    end if;
    -- One line per pack, and for an item that expires, one per pack and expiry: a lot.
    v_dup := v_unit.item_unit_id::text || coalesce('/' || v_exp::text, '');
    if v_seen ? v_dup then
      if v_exp is null then
        v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' in ' || v_key || ' is already on line '
          || (v_seen ->> v_dup) || ': add the quantities together');
      else
        v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' in ' || v_key || ' expiring ' || v_exp::text
          || ' is already on line ' || (v_seen ->> v_dup) || ': add the quantities together');
      end if;
      continue;
    end if;
    v_seen := v_seen || jsonb_build_object(v_dup, v_line);

    if coalesce(jsonb_typeof(r.row -> 'quantity'), '') <> 'string' or v_qty !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      v_errors := v_errors || ('line ' || v_line || ': a quantity is a number with up to twelve digits and six decimal places, written with a point');
      continue;
    end if;
    if v_qty::numeric * v_unit.factor <> round(v_qty::numeric * v_unit.factor, 6) then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_qty || ' ' || v_key || ' is past six decimal places in '
        || v_item.base_unit_key || ': enter it in a larger pack, or in the base unit');
      continue;
    end if;
    if v_qty::numeric * v_unit.factor >= 1e12 then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_qty || ' ' || v_key || ' is more than any store holds');
      continue;
    end if;

    if v_expires then
      if v_qty::numeric = 0 then
        v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' expires, so each line is a lot found, more than nothing');
        continue;
      end if;
      if v_exp < v_today then
        v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' expired on ' || v_exp::text
          || ': expired stock is thrown away, not loaded');
        continue;
      end if;
      -- Read here to name the line; the seam's allocation asks again under the stock lock.
      if exists (select 1 from erp.stock_balance b
                  where b.facility_id = f.facility_id and b.item_id = v_item.item_id and b.on_hand <> 0)
         or exists (select 1 from erp.stock_lot l
                     where l.facility_id = f.facility_id and l.item_id = v_item.item_id and l.on_hand <> 0) then
        v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' is already held at ' || f.code
          || ': count it on the count form instead');
        continue;
      end if;
      v_stated := jsonb_set(v_stated, array[v_item.item_id::text],
                            coalesce(v_stated -> v_item.item_id::text, '[]'::jsonb)
                            || jsonb_build_array(jsonb_build_object('expires_on', v_exp,
                                 'base', trim_scale(v_qty::numeric * v_unit.factor))));
      v_lots := v_lots || jsonb_build_array(jsonb_build_object(
        'row_no', r.ord, 'line', v_line, 'item_id', v_item.item_id, 'item_unit_id', v_unit.item_unit_id,
        'quantity', trim_scale(v_qty::numeric), 'base', trim_scale(v_qty::numeric * v_unit.factor), 'expires_on', v_exp));
    end if;

    if not (v_unit.item_unit_id = any (v_units)) then
      v_units := v_units || v_unit.item_unit_id;
      v_sum := v_sum || jsonb_build_object(v_unit.item_unit_id::text, v_qty::numeric);
    else
      v_sum := v_sum || jsonb_build_object(v_unit.item_unit_id::text,
                                           (v_sum ->> v_unit.item_unit_id::text)::numeric + v_qty::numeric);
    end if;
    if not (v_item.item_id = any (v_items)) then
      v_items := v_items || v_item.item_id;
    end if;
  end loop;

  if cardinality(v_errors) > 0 then
    raise exception 'opening stock import refused: % line(s) failed and nothing was saved', cardinality(v_errors)
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_refused',
            detail = array_to_string(v_errors[1:50], E'\n');
  end if;

  -- One count line per pack, in the order the file first named it. A pack's lots added up stay
  -- within the seam's pattern or are refused by it, naming that count line.
  foreach v_unit_id in array v_units loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'item_unit_id', v_unit_id, 'quantity', trim_scale((v_sum ->> v_unit_id::text)::numeric)::text));
  end loop;

  -- The lots, for this decision's allocation alone; cleared once the seam has run.
  perform set_config('erp.opening_lots',
                     case when v_stated = '{}'::jsonb then ''
                          else jsonb_build_object('decision_id', p_decision_id, 'items', v_stated)::text end, true);
  perform erp.post_stock(p_decision_id, 'count', f.facility_id, p_counted_at, v_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);
  perform set_config('erp.opening_lots', '', true);

  -- An item whose count moved nothing, or took out, began no lot: the allocation never saw it.
  select i.code into v_missing
    from jsonb_object_keys(v_stated) k(item_id)
    join erp.item i on i.item_id = k.item_id::uuid
   where not exists (select 1 from erp.stock_lot l
                       join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                      where e.decision_id = p_decision_id and l.item_id = i.item_id)
   order by i.code collate "C"
   limit 1;
  if found then
    raise exception '% is already held at %: an opening states its lots only where none of it is held', v_missing, f.code
      using errcode = 'restrict_violation', constraint = 'opening_lots_item_holds_stock',
            hint = 'Count it on the count form instead, or leave it out of the file.';
  end if;

  insert into erp.opening_stock_import_log (decision_id, facility_id, file_name, file_sha256, row_count, actor_id)
  values (p_decision_id, f.facility_id, nullif(btrim(p_file_name), ''), p_file_sha256,
          jsonb_array_length(p_rows), p_actor_id);

  insert into erp.opening_stock_lot_log (decision_id, row_no, line, facility_id, item_id, item_unit_id,
                                         quantity, base_quantity, expires_on)
  select p_decision_id, (x ->> 'row_no')::integer, x ->> 'line', f.facility_id, (x ->> 'item_id')::uuid,
         (x ->> 'item_unit_id')::uuid, (x ->> 'quantity')::numeric, (x ->> 'base')::numeric, (x ->> 'expires_on')::date
    from jsonb_array_elements(v_lots) x;

  return jsonb_build_object('decision_id', p_decision_id, 'lines', jsonb_array_length(v_lines),
                            'items', cardinality(v_items), 'lots', jsonb_array_length(v_lots));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- Replaced in place, so 0030's grant stands; stated again so this file reads whole.
grant execute on function
  erp.import_opening_stock(uuid, uuid, timestamptz, text, text, jsonb, text, uuid, timestamptz)
to erp_app;

-- erp_app gets no privilege on the lot log. erp_read keeps 0002's default SELECT, for reporting.
alter table erp.opening_stock_lot_log enable row level security;
alter table erp.opening_stock_lot_log force row level security;
create policy erp_read_all on erp.opening_stock_lot_log for select to erp_read using (true);

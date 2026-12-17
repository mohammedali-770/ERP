-- 0304 · Cost centres imported from a file
--
-- Requirements: FIN-009
-- ADR-0304 (proposed) · ADR-0066 · the Spicy Meal merge plan, Phase E
--
-- The Spicy Meal ERP imports its cost centres from the company's own Excel or CSV file: new
-- codes are added, changed names are renamed, the rest is left as it is. 0056 kept them one at a
-- time. This takes a file's rows whole, through 0056's own route, all or nothing:
--
--   erp.import_cost_centres()   by whoever keeps the lists (write on payment requests): each row
--                               a code, its English and Arabic names, and optionally the code of
--                               its facility and of a department there. A new code is set as a
--                               new cost centre; a known one with other names is renamed; one
--                               with the same names is unchanged. A row that would move a cost
--                               centre, name a retired one, repeat a code or break 0056's rules is
--                               named by its line, every one at once, and nothing is saved.
--   erp.cost_centre_import_log  append-only: one row per import, its file, what it did, who.
--
-- Each cost centre set is 0056's decision, as by the importer, its id worked out from the
-- import's and the line's, so the cost centres' own history says which import set them.

create table erp.cost_centre_import_log (
  import_id      uuid        primary key,
  seq            bigint      generated always as identity constraint cost_centre_import_log_seq_key unique,
  file_name      text        not null constraint cost_centre_import_file_name_is_canonical
                               check (file_name = btrim(file_name) and length(file_name) between 1 and 255),
  rows_read      integer     not null check (rows_read between 1 and 500),
  added          integer     not null check (added >= 0),
  renamed        integer     not null check (renamed >= 0),
  unchanged      integer     not null check (unchanged >= 0),
  reason         text        constraint cost_centre_import_reason_is_canonical
                               check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id       uuid        not null constraint cost_centre_import_actor_is_a_person
                               references erp.person (person_id) on delete no action,
  decided_at     timestamptz not null,
  recorded_at    timestamptz not null default now(),
  constraint cost_centre_import_adds_up check (added + renamed + unchanged = rows_read)
);

comment on table erp.cost_centre_import_log is
  'Append-only record of every cost centre import (FIN-009, ADR-0304): its file, how many rows were added, renamed or unchanged, who and when. Each cost centre it set is 0056''s decision.';

create or replace function erp.cost_centre_import_log_is_append_only()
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
          hint = 'Import the file again, or set the cost centre by hand.';
end;
$$;

create trigger cost_centre_import_log_append_only
  before update or delete or truncate on erp.cost_centre_import_log
  for each statement
  execute function erp.cost_centre_import_log_is_append_only();

-- The decision a line of an import makes, worked out so a retry of the import makes the same.
create or replace function erp.cost_centre_import_decision(p_import_id uuid, p_line integer)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('cost_centre_import:' || p_import_id::text || ':' || p_line::text)::uuid;
$$;

-- p_rows is a JSON array of {"line": n, "code": text, "name_en": text, "name_ar": text,
-- "facility_code": text or null, "department_code": text or null}: 1 to 500, as read from the
-- file, line being the file's own line number.
create or replace function erp.import_cost_centres(
  p_import_id  uuid,
  p_file_name  text,
  p_rows       jsonb,
  p_reason     text,
  p_actor_id   uuid,
  p_decided_at timestamptz
)
returns table (added integer, renamed integer, unchanged integer)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_file     text := btrim(p_file_name);
  v_reason   text := nullif(btrim(p_reason), '');
  v_why      text;
  v_errors   text[] := '{}';
  v_seen     text[] := '{}';
  v_added    integer := 0;
  v_renamed  integer := 0;
  v_same     integer := 0;
  v_n        integer;
  r          jsonb;
  v_line     integer;
  v_code     text;
  v_en       text;
  v_ar       text;
  v_fcode    text;
  v_dcode    text;
  v_fac      uuid;
  v_dep      uuid;
  c          erp.cost_centre;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.cost_centre_import_log:' || p_import_id::text, 0));
  if exists (select 1 from erp.cost_centre_import_log l where l.import_id = p_import_id) then
    raise exception 'import % is already recorded', p_import_id
      using errcode = 'unique_violation', constraint = 'cost_centre_import_log_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.cost_centre_imports() to confirm.';
  end if;
  if v_file is null or length(v_file) not between 1 and 255 then
    raise exception 'a file name is 1 to 255 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_import_file_name_is_canonical';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_import_reason_is_canonical';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'a cost centre import holds 1 to 500 rows'
      using errcode = 'check_violation', constraint = 'cost_centre_import_shape';
  end if;
  v_n := jsonb_array_length(p_rows);
  v_why := coalesce(v_reason, left('Imported from ' || v_file, 500));
  -- One import at a time: two files naming one new code would both find it free.
  perform pg_advisory_xact_lock(hashtextextended('erp.cost_centre_import', 0));

  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'line') <> 'number' then
      raise exception 'every row names its line in the file'
        using errcode = 'check_violation', constraint = 'cost_centre_import_shape';
    end if;
    v_line := (r ->> 'line')::integer;
    v_code := upper(btrim(coalesce(r ->> 'code', '')));
    v_en := btrim(coalesce(r ->> 'name_en', ''));
    v_ar := btrim(coalesce(r ->> 'name_ar', ''));
    v_fcode := nullif(upper(btrim(coalesce(r ->> 'facility_code', ''))), '');
    v_dcode := nullif(upper(btrim(coalesce(r ->> 'department_code', ''))), '');
    v_fac := null;
    v_dep := null;

    if v_code = any (v_seen) then
      v_errors := v_errors || format('line %s: cost centre %s is listed twice', v_line, v_code);
      continue;
    end if;
    v_seen := v_seen || v_code;
    if v_fcode is not null then
      select f.facility_id into v_fac from erp.facility f where upper(f.code) = v_fcode;
      if v_fac is null then
        v_errors := v_errors || format('line %s: there is no facility %s', v_line, v_fcode);
        continue;
      end if;
    end if;
    if v_dcode is not null then
      if v_fac is null then
        v_errors := v_errors || format('line %s: a department is named only with its facility', v_line);
        continue;
      end if;
      select d.department_id into v_dep from erp.department d where d.facility_id = v_fac and upper(d.code) = v_dcode;
      if v_dep is null then
        v_errors := v_errors || format('line %s: facility %s has no department %s', v_line, v_fcode, v_dcode);
        continue;
      end if;
    end if;

    c := null;
    select x.* into c from erp.cost_centre x where x.code = v_code;
    if c.cost_centre_id is not null then
      if c.status = 'retired' then
        v_errors := v_errors || format('line %s: cost centre %s is retired', v_line, v_code);
        continue;
      end if;
      if c.facility_id is distinct from v_fac or c.department_id is distinct from v_dep then
        v_errors := v_errors || format('line %s: cost centre %s keeps its facility and department', v_line, v_code);
        continue;
      end if;
      if c.name_en = v_en and c.name_ar = v_ar then
        v_same := v_same + 1;
        continue;
      end if;
    end if;

    begin
      perform erp.set_cost_centre(
        erp.cost_centre_import_decision(p_import_id, v_line),
        coalesce(c.cost_centre_id, md5('cost_centre_import:' || p_import_id::text || ':' || v_code)::uuid),
        v_fac, v_dep, v_code, v_en, v_ar, c.as_of_decision_id, v_why, p_actor_id, p_decided_at);
      if c.cost_centre_id is null then v_added := v_added + 1; else v_renamed := v_renamed + 1; end if;
    exception when check_violation or unique_violation or restrict_violation or not_null_violation then
      v_errors := v_errors || format('line %s: %s', v_line, sqlerrm);
    end;
  end loop;

  if cardinality(v_errors) > 0 then
    raise exception 'cost centre import refused: % line(s) failed and nothing was saved', cardinality(v_errors)
      using errcode = 'check_violation', constraint = 'cost_centre_import_refused',
            detail = array_to_string(v_errors[1:50], E'\n');
  end if;

  insert into erp.cost_centre_import_log (import_id, file_name, rows_read, added, renamed, unchanged, reason, actor_id,
                                          decided_at)
  values (p_import_id, v_file, v_n, v_added, v_renamed, v_same, v_reason, p_actor_id, p_decided_at);
  return query select v_added, v_renamed, v_same;
end;
$$;

-- The imports made, newest first.
create or replace function erp.cost_centre_imports(p_actor_id uuid)
returns table (
  import_id uuid, file_name text, rows_read integer, added integer, renamed integer, unchanged integer, reason text,
  actor_id uuid, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  return query
  select l.import_id, l.file_name, l.rows_read, l.added, l.renamed, l.unchanged, l.reason, l.actor_id, l.decided_at
    from erp.cost_centre_import_log l
   order by l.seq desc
   limit 200;
end;
$$;

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.import_cost_centres(uuid, text, jsonb, text, uuid, timestamptz),
  erp.cost_centre_imports(uuid)
to erp_app;

alter table erp.cost_centre_import_log enable row level security;
alter table erp.cost_centre_import_log force row level security;
create policy erp_read_all on erp.cost_centre_import_log for select to erp_read using (true);

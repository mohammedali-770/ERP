/**
 * The structural invariants, as SQL that returns offending rows.
 *
 * Every assertion here corresponds to a failure that has actually occurred in a
 * live project in this estate, documented in ADR-0018 and B-08. They are written
 * as "find the violations" rather than "check a boolean" so a failure names the
 * object rather than only reporting false.
 */

export interface Assertion {
  readonly id: string;
  readonly title: string;
  /** Why this exists. Printed on failure, so the fix is obvious from the output. */
  readonly because: string;
  /** Returns one row per violation. Zero rows passes. */
  readonly sql: string;
}

/**
 * Every append-only log, found by name: each %_log, %_decision and %_ledger table in erp
 * (a predicate on pg_class c). One copy, read by every-decision-log-is-append-only below
 * and by cli.ts's runtime probe, so the catalogue check and the attempted writes cannot
 * cover different tables. 0020's stock_ledger is the first %_ledger.
 */
export const LOG_BY_NAME =
  `(c.relname like '%\\_log' or c.relname like '%\\_decision' or c.relname like '%\\_ledger')`;

export const ASSERTIONS: readonly Assertion[] = [
  {
    id: 'database-is-utf8',
    title: 'the database is UTF8 with a Unicode character type, as Supabase\'s is',
    because:
      'In SQL_ASCII, length() counts bytes, so every Arabic string measures about twice ' +
      'its length; with ctype C, lower(), upper() and [[:space:]] are ASCII-only. The ' +
      'scratch cluster took both from the environment and disagreed with the real database ' +
      'about non-ASCII text wherever LANG was unset. Found when an 11-character Arabic unit ' +
      'name failed a 12-character check in 0012. The encoding is also checked before any ' +
      'migration runs (cluster.ts); this catches the character type, and a fallback to C ' +
      'on a machine with no UTF-8 locale installed.',
    sql: `select 'database ' || datname || ' is ' || pg_encoding_to_char(encoding) || ' with ctype ' || datctype as violation
          from pg_database
          where datname = current_database()
            and (pg_encoding_to_char(encoding) <> 'UTF8' or datctype in ('C', 'POSIX'))`,
  },
  {
    id: 'no-erp-object-in-public',
    title: 'public holds no ERP object: no relation, sequence, function, procedure or type',
    because:
      'A table in public inherits default privileges granting anon and authenticated ' +
      'insert, update and delete, with RLS off. ADR-0018 §1 — the trap that has already ' +
      'fired four times in this estate. A function is the same trap by another door: one ' +
      'created without its schema lands in public, executable by PUBLIC unless revoked, and ' +
      'PostgREST serves every function in an exposed schema to the anon key at ' +
      '/rest/v1/rpc/ (config.toml exposes public). Until 2026-10-16 this asked only about ' +
      'relations (found by a sweep of the checks). An extension\'s own objects are left to ' +
      'no-extension-in-public, which reports the extension itself.',
    sql: `select 'relation public.' || c.relname as violation
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r','p','v','m','S','f','c')
            and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass
                              and d.objid = c.oid and d.deptype = 'e')
          union all
          select 'routine public.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                              and d.objid = p.oid and d.deptype = 'e')
          union all
          select 'type public.' || t.typname
          from pg_type t
          join pg_namespace n on n.oid = t.typnamespace
          where n.nspname = 'public' and t.typtype in ('d','e','r','m')
            and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass
                              and d.objid = t.oid and d.deptype = 'e')`,
  },
  {
    id: 'no-extension-in-public',
    title: 'no extension is installed in public',
    because:
      'pg_trgm in public is what couples the estate inbox to a schema it should not ' +
      'depend on, and pins three SECURITY DEFINER functions to it.',
    sql: `select e.extname as violation
          from pg_extension e
          join pg_namespace n on n.oid = e.extnamespace
          where n.nspname = 'public' and e.extname <> 'plpgsql'`,
  },
  {
    id: 'api-roles-cannot-reach-erp',
    title: 'anon, authenticated and service_role hold no USAGE on erp',
    because:
      'service_role carries BYPASSRLS, which skips policy evaluation but not aclcheck. ' +
      'Withholding USAGE is what actually binds it (ADR-0018 §3).',
    sql: `select r.rolname as violation
          from pg_roles r
          where r.rolname in ('anon','authenticated','service_role')
            and has_schema_privilege(r.rolname, 'erp', 'USAGE')`,
  },
  {
    id: 'api-roles-hold-no-table-privilege',
    title: 'no erp table is reachable by anon or authenticated',
    because:
      'The inbox project protects tables with a hand-written revoke in every migration. ' +
      'That discipline failed four times out of nineteen. SELECT, INSERT and UPDATE are ' +
      'checked per column too: a column-level grant reaches a table as surely as a table ' +
      'one, and has_table_privilege does not see it.',
    sql: `select c.relname || ' -> ' || r.rolname as violation
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          cross join (select unnest(array['anon','authenticated']) as rolname) r
          where n.nspname = 'erp' and c.relkind in ('r','p')
            and (
              has_any_column_privilege(r.rolname, c.oid, 'SELECT') or
              has_any_column_privilege(r.rolname, c.oid, 'INSERT') or
              has_any_column_privilege(r.rolname, c.oid, 'UPDATE') or
              has_table_privilege(r.rolname, c.oid, 'DELETE') or
              has_table_privilege(r.rolname, c.oid, 'TRUNCATE')
            )`,
  },
  {
    id: 'default-privileges-grant-nothing-to-api-roles',
    title: 'default privileges in erp grant nothing to anon or authenticated',
    because:
      'The safe case must be the default. If a future migration forgets a revoke, ' +
      'nothing should happen — that is the whole difference from the inbox project.',
    sql: `select n.nspname || ' ' || d.defaclobjtype::text as violation
          from pg_default_acl d
          join pg_namespace n on n.oid = d.defaclnamespace
          where n.nspname = 'erp'
            and (array_to_string(d.defaclacl, ',') like '%anon=%'
              or array_to_string(d.defaclacl, ',') like '%authenticated=%')`,
  },
  {
    id: 'functions-pin-search-path',
    title: 'every erp function pins its search_path',
    because:
      'An unpinned search_path is how a SECURITY DEFINER function is hijacked by a ' +
      'shadowing object. Four functions in the estate inbox carry that defect today.',
    sql: `select p.proname as violation
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'erp'
            and not exists (
              select 1 from unnest(coalesce(p.proconfig, '{}')) cfg
              where cfg like 'search_path=%'
            )`,
  },
  {
    id: 'event-log-has-no-update-or-delete-grant',
    title: 'erp_app holds no UPDATE, DELETE or TRUNCATE on event_log',
    because:
      'ADR-0003 protection one. The grant is absent rather than revoked, so no future ' +
      'migration restores it by forgetting a line. UPDATE is checked per column too, since ' +
      'a column-level grant also lets a role rewrite a row. Its partitions are checked by ' +
      'every-decision-log-is-append-only.',
    sql: `select 'erp_app has ' || p.priv as violation
          from (values ('UPDATE'), ('DELETE'), ('TRUNCATE')) as p(priv)
          where case p.priv
                  when 'UPDATE' then has_any_column_privilege('erp_app', 'erp.event_log', 'UPDATE')
                  else has_table_privilege('erp_app', 'erp.event_log', p.priv)
                end`,
  },
  {
    id: 'event-log-append-only-trigger-exists',
    title: 'event_log carries a BEFORE UPDATE OR DELETE trigger',
    because:
      'ADR-0003 protection two. Both are required, because "a migration accidentally ' +
      'rewrote history" is not a recoverable event.',
    sql: `select 'missing' as violation
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = 'erp.event_log'::regclass
              and not t.tgisinternal
              and (t.tgtype & 2) = 2            -- BEFORE
              and (t.tgtype & 16) = 16          -- UPDATE
              and (t.tgtype & 8) = 8            -- DELETE
          )`,
  },
  {
    id: 'rls-enabled-on-every-erp-table',
    title: 'every erp table has row-level security enabled',
    because:
      'Four tables in the estate inbox have RLS switched off and are writable with the ' +
      'anon key. Enabled-with-no-policy denies; disabled exposes.',
    sql: `select c.relname as violation
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'erp' and c.relkind in ('r','p')
            and c.relispartition = false
            and c.relrowsecurity = false`,
  },
  {
    id: 'partial-unique-indexes-present',
    title: 'the three conflict-detection indexes exist and are partial',
    because:
      'Invariant I-3 — no financial fact is ever merged. A full unique index here would ' +
      'forbid history; the WHERE clause is the mechanism, not a detail.',
    sql: `select expected.name as violation
          from (values ('ux_one_live_intent'),('ux_one_open_shift'),('ux_one_open_drawer')) as expected(name)
          where not exists (
            select 1 from pg_index i
            join pg_class ic on ic.oid = i.indexrelid
            join pg_namespace n on n.oid = ic.relnamespace
            where n.nspname = 'erp' and ic.relname = expected.name
              and i.indisunique and i.indpred is not null
          )`,
  },
  {
    id: 'projection-stamp-is-mandatory',
    title: 'every projection stamp column is NOT NULL',
    because:
      'Invariant I-8 — a materialised row carries the record it was computed through, ' +
      'so it can always be checked. A nullable stamp permits a row that cannot be ' +
      'checked against its log at all, which is the failure the column exists to ' +
      'prevent. Migration 0006 left all four nullable; 0009 fixed it. ' +
      'The table list USED to be four names written out here, which meant a fifth ' +
      'projection passed this assertion while proving nothing about itself. It now ' +
      'discovers the columns by name, so a projection cannot be added without being ' +
      'covered — 0010 was the fifth and is how the gap was noticed.',
    sql: `select c.relname || '.' || a.attname as violation
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'erp'
            and c.relkind in ('r', 'p')
            and a.attnum > 0
            and not a.attisdropped
            and a.attname like 'as\\_of\\_%\\_id'
            and not a.attnotnull`,
  },
  {
    id: 'projection-stamp-is-a-foreign-key-where-it-can-be',
    title: 'every projection stamp that can be a foreign key is one',
    because:
      'The four event-log projections cannot have one: erp.event_log is partitioned ' +
      'on business_date, so its primary key is composite and a single-column ' +
      'reference is unavailable (0009 says so in full) — projection-stamp-resolves-' +
      'to-a-real-event stands in for it. Every other log is unpartitioned, so its ' +
      'stamps are enforced by structure, which is strictly stronger than a tool, and ' +
      'dropping one would silently downgrade the guarantee. This USED to name ' +
      'erp.capability_state alone; 0011 added three more stamped projections, and a ' +
      'name list would have passed them unchecked — so it now discovers the columns, ' +
      'and as_of_event_id is the one exception, named with its reason.',
    sql: `select c.relname || '.' || a.attname as violation
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'erp'
            and c.relkind in ('r', 'p')
            and c.relispartition = false
            and a.attnum > 0
            and not a.attisdropped
            and a.attname like 'as\\_of\\_%\\_id'
            and a.attname <> 'as_of_event_id'
            and not exists (
              select 1 from pg_constraint k
              where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum]
            )`,
  },
  {
    id: 'no-erp-function-is-executable-by-public',
    title: 'no erp function is executable by PUBLIC',
    because:
      'PostgreSQL grants EXECUTE on every new function to PUBLIC as a GLOBAL default, ' +
      'and 0002\'s `alter default privileges … in schema erp revoke … on functions` ' +
      'cannot undo it: a per-schema revoke only reverses a per-schema grant. So every ' +
      'erp function was callable by anyone with USAGE on the schema — including ' +
      'erp_read, which could call SECURITY DEFINER functions that write. 0011 revokes ' +
      'it; this catches the next migration that adds a function and forgets to.',
    sql: `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as violation
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'erp'
            and exists (
              select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE'
            )`,
  },
  {
    id: 'credential-tables-are-unreachable',
    title: 'no role but the owner holds any privilege on a credential table',
    because:
      'A PIN hash is checked by erp.verify_pin(), which is SECURITY DEFINER and ' +
      'answers with a status, so no role ever needs to read one. 0002 default-grants ' +
      'SELECT on every new erp table to erp_read, which put the hash in the reporting ' +
      'role\'s reach until 0011 revoked it. Discovered by name, so a credential table ' +
      'added later is covered without anyone remembering to list it: a table named for ' +
      'credentials, or one with a column named for a token. erp.session holds only a ' +
      'token\'s SHA-256 (0014), and is unreachable all the same: the routes answer for it.',
    sql: `with credential as (
            select c.oid, c.relname, c.relowner, c.relacl
            from pg_class c
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'erp'
              and c.relkind in ('r', 'p')
              and (c.relname like '%credential%'
                   or exists (select 1 from pg_attribute t
                               where t.attrelid = c.oid and t.attnum > 0 and not t.attisdropped
                                 and t.attname like '%token%'))
          )
          select c.relname || ' — ' || a.privilege_type || ' to ' ||
                 coalesce(r.rolname, 'PUBLIC') as violation
          from credential c
          cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
          left join pg_roles r on r.oid = a.grantee
          where a.grantee <> c.relowner
          union all
          -- A column-level grant reaches a column as surely as a table grant reaches the
          -- table, and relacl does not show it (found in review).
          select c.relname || '.' || t.attname || ' — ' || a.privilege_type || ' to ' ||
                 coalesce(r.rolname, 'PUBLIC')
          from credential c
          join pg_attribute t on t.attrelid = c.oid and t.attnum > 0 and not t.attisdropped
          cross join lateral aclexplode(t.attacl) a
          left join pg_roles r on r.oid = a.grantee
          where a.grantee <> c.relowner`,
  },
  {
    id: 'every-decision-log-is-append-only',
    title: 'every decision log, and every partition of one, refuses UPDATE, DELETE and TRUNCATE, by trigger and by grant, and none but the event log takes a direct INSERT',
    because:
      'A log that can be edited answers nothing. Discovered by name — every %_log, %_decision ' +
      'and %_ledger table, event_log, sign_in_log and stock_ledger among them — and through ' +
      'pg_inherits, so a ' +
      'new log or partition is covered ' +
      'without being listed. Each needs an enabled BEFORE UPDATE OR DELETE trigger with no ' +
      'WHEN clause, an enabled BEFORE TRUNCATE trigger (no UPDATE or DELETE trigger sees ' +
      'TRUNCATE), and no write grant to erp_app or erp_read, UPDATE checked per column. ' +
      'Nor may erp_app INSERT into any log but erp.event_log, which the branch runtime ' +
      'appends to by design (0004): every other log has one writer, its route, and a row ' +
      'appended past the route skips every check it makes and is never in force. 0010\'s ' +
      'INSERT on erp.capability_decision stood, unused, until 0025, because this asked only ' +
      'about UPDATE, DELETE and TRUNCATE (found by a sweep of the checks). A ' +
      'partitioned log also needs a ROW trigger: PostgreSQL fires a partitioned table\'s ' +
      'statement triggers only for statements that name the parent, so 0004\'s statement ' +
      'trigger never fired for "delete from erp.event_log_default", and the owner could ' +
      'delete every event (0013). Row triggers are cloned onto partitions; statement ' +
      'triggers are not, which is why each partition needs its own TRUNCATE trigger. That ' +
      'the triggers actually REFUSE is proved at runtime, below, on every table found here.',
    sql: `with recursive logs as (
            select c.oid, c.relname, c.relkind
            from pg_class c
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'erp' and c.relkind in ('r', 'p') and not c.relispartition
              and ${LOG_BY_NAME}
          ),
          partitions as (
            select i.inhrelid as oid from logs l join pg_inherits i on i.inhparent = l.oid
            union all
            select i.inhrelid from partitions p join pg_inherits i on i.inhparent = p.oid
          ),
          guarded as (
            select oid, relname, relkind from logs
            union all
            select c.oid, c.relname, c.relkind from partitions p join pg_class c on c.oid = p.oid
          )
          select g.relname || ': ' || p.problem as violation
          from guarded g
          cross join lateral (
            -- A trigger cloned from a partitioned parent counts: on PostgreSQL 14 and
            -- earlier it is marked internal, and tgparentid names its parent.
            select 'no enabled, unconditional BEFORE UPDATE OR DELETE trigger' as problem
             where not exists (
               select 1 from pg_trigger t
               where t.tgrelid = g.oid and (not t.tgisinternal or t.tgparentid <> 0)
                 and t.tgenabled in ('O', 'A') and t.tgqual is null
                 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 8)
            union all select 'no enabled, unconditional BEFORE TRUNCATE trigger'
             where not exists (
               select 1 from pg_trigger t
               where t.tgrelid = g.oid and not t.tgisinternal
                 and t.tgenabled in ('O', 'A') and t.tgqual is null
                 and (t.tgtype & 2) = 2 and (t.tgtype & 32) = 32)
            union all select 'partitioned, with no ROW trigger to reach its partitions'
             where g.relkind = 'p' and not exists (
               select 1 from pg_trigger t
               where t.tgrelid = g.oid and not t.tgisinternal
                 and t.tgenabled in ('O', 'A') and t.tgqual is null and (t.tgtype & 1) = 1
                 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 8)
            union all select 'erp_app may UPDATE' where has_any_column_privilege('erp_app', g.oid, 'UPDATE')
            union all select 'erp_app may DELETE or TRUNCATE'
             where has_table_privilege('erp_app', g.oid, 'DELETE') or has_table_privilege('erp_app', g.oid, 'TRUNCATE')
            union all select 'erp_app may INSERT, past the route that records it'
             where g.oid <> 'erp.event_log'::regclass and has_any_column_privilege('erp_app', g.oid, 'INSERT')
            union all select 'erp_read may INSERT, UPDATE, DELETE or TRUNCATE'
             where has_any_column_privilege('erp_read', g.oid, 'INSERT') or has_any_column_privilege('erp_read', g.oid, 'UPDATE')
                or has_table_privilege('erp_read', g.oid, 'DELETE') or has_table_privilege('erp_read', g.oid, 'TRUNCATE')
          ) p`,
  },
  {
    id: 'no-foreign-key-cascades-or-nulls-in-erp',
    title: 'no foreign key in erp cascades, nulls or defaults on delete or update',
    because:
      'B-11: the warehouse system cascades in 51 places and nulls the actor of a stock ' +
      'movement when a user is deleted, so removing a person or an item silently rewrote ' +
      'history. Here records are retired, never deleted, and a reference that could ' +
      'change underneath a row is refused. It passes for every migration so far; it binds ' +
      'every Phase 4 module from 0012 on.',
    sql: `select c.conrelid::regclass::text || ' ' || c.conname as violation
          from pg_constraint c
          join pg_namespace n on n.oid = c.connamespace
          where n.nspname = 'erp' and c.contype = 'f'
            and (c.confdeltype in ('c', 'n', 'd') or c.confupdtype in ('c', 'n', 'd'))`,
  },
  {
    id: 'item-guard-triggers-exist',
    title: 'erp.item and erp.item_unit carry their enabled guard triggers, TRUNCATE included',
    because:
      'INV-002, INV-005, B-11: an item\'s identity and a conversion\'s factor are fixed, and ' +
      'neither is ever deleted, only because 0012\'s triggers say so — and they bind the ' +
      'owner too. A seed written to be consistent passes with the triggers gone, so their ' +
      'presence is checked here directly: a BEFORE row trigger on UPDATE and DELETE (and ' +
      'INSERT, for conversions), and a BEFORE TRUNCATE statement trigger, since row ' +
      'triggers do not fire for TRUNCATE.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.item'::regclass,      27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                  ('erp.item_unit'::regclass, 31, 1, 'BEFORE INSERT OR UPDATE OR DELETE row trigger'),
                  ('erp.item'::regclass,      34, 0, 'BEFORE TRUNCATE statement trigger'),
                  ('erp.item_unit'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger')
               ) as x(rel, mask, row_bit, what)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'supplier-guard-triggers-exist',
    title: 'erp.supplier and erp.supplier_item carry their enabled guard triggers, TRUNCATE included',
    because:
      'PRC-005, I-7, B-11: a supplier\'s code and a supply\'s supplier and conversion are ' +
      'fixed, a retired supply stays retired, and neither is ever deleted, only because ' +
      '0016\'s triggers say so — and they bind the owner too. A consistent seed passes with ' +
      'the triggers gone, so their presence is checked directly, as item-guard-triggers-exist ' +
      'does for 0012: a BEFORE UPDATE OR DELETE row trigger and a BEFORE TRUNCATE statement ' +
      'trigger on each, each firing the function 0016 wrote for it.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.supplier'::regclass,      27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_is_fixed()'::regprocedure),
                  ('erp.supplier_item'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_item_is_fixed()'::regprocedure),
                  ('erp.supplier'::regclass,      34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_tables_are_never_truncated()'::regprocedure),
                  ('erp.supplier_item'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_tables_are_never_truncated()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'transfer-price-guard-triggers-exist',
    title: 'erp.transfer_price carries its enabled guard triggers, TRUNCATE included',
    because:
      'INV-017, I-7, B-11: a price\'s pack, amount and moment are fixed, a price in effect is ' +
      'never withdrawn, a withdrawal is final, and no price is ever deleted, only because ' +
      '0018\'s triggers say so — and they bind the owner too. A consistent seed passes with ' +
      'the triggers gone, so their presence is checked directly, as supplier-guard-triggers-exist ' +
      'does for 0016.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.transfer_price'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.transfer_price_is_fixed()'::regprocedure),
                  ('erp.transfer_price'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.transfer_prices_are_never_truncated()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'facility-guard-triggers-exist',
    title: 'erp.facility carries its enabled guard triggers, TRUNCATE included',
    because:
      'PRG-002, B-11, Q-22: a facility\'s code, type, brand and time zone are fixed and no facility ' +
      'is ever deleted, only because 0019\'s triggers say so — and they bind the owner too. Every ' +
      'role, order, shift and device points at a facility, so a branch moved to another brand or ' +
      'given another time zone would rewrite what they mean after the fact. A consistent seed ' +
      'passes with the triggers gone, so their presence is checked directly.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.facility'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.facility_is_fixed()'::regprocedure),
                  ('erp.facility'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.facilities_are_never_truncated()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'notification-guard-triggers-exist',
    title: 'erp.notification carries its enabled guard triggers, stock below zero its producer, and branch order decisions theirs',
    because:
      'N3 (ADR-0030): a notification changes once, from unread to read, and is deleted only past ' +
      '90 days, only because 0021\'s triggers say so, binding the owner too. N4: stock taken below ' +
      'zero by an override tells anyone only because two triggers on erp.stock_balance say so: ' +
      'ordinary AFTER INSERT and AFTER UPDATE statement triggers, with their transition tables and no ' +
      'WHEN, fired when the seam\'s one balance statement ends, reading what that decision left. A ' +
      'constraint trigger can be deferred or hurried by SET CONSTRAINTS, which needs no privilege; the ' +
      'first design was one, on the decision, and review found it told nobody when hurried and ' +
      'reported the wrong balance when deferred past a second decision. The second was a row ' +
      'trigger, which review found redid the whole notification once per item. 0032: a branch ' +
      'order decision tells the other side only because an ordinary AFTER INSERT row trigger on ' +
      'its log says so, one decision being one row. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.notification'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.notification_guard()'::regprocedure),
                  ('erp.notification'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.notification_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)
          union all
          select 'erp.stock_balance: no enabled AFTER ' || x.what || ' statement trigger with its transition ' ||
                 'tables, not a constraint trigger and with no WHEN, calling erp.notify_stock_below_zero()'
          from (values (4, 'INSERT', false), (16, 'UPDATE', true)) as x(event, what, needs_old)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = 'erp.stock_balance'::regclass and not t.tgisinternal
              and t.tgfoid = 'erp.notify_stock_below_zero()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgconstraint = 0 and t.tgqual is null
              and (t.tgtype & x.event) = x.event and (t.tgtype & 3) = 0
              and t.tgnewtable = 'new_rows' and (not x.needs_old or t.tgoldtable = 'old_rows'))
          union all
          select 'erp.branch_order_decision: no enabled AFTER INSERT row trigger, not a constraint trigger and ' ||
                 'with no WHEN, calling erp.notify_branch_order_decision()'
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = 'erp.branch_order_decision'::regclass and not t.tgisinternal
              and t.tgfoid = 'erp.notify_branch_order_decision()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgconstraint = 0 and t.tgqual is null
              and (t.tgtype & 4) = 4 and (t.tgtype & 3) = 1)`,
  },
  {
    id: 'stock-guard-triggers-exist',
    title: 'erp.stock_balance carries its enabled guard triggers, TRUNCATE included',
    because:
      'I-8, B-11: a balance is the sum of its ledger, so it stays the balance of one facility ' +
      'and item and is never deleted, only because 0020\'s triggers say so — and they bind the ' +
      'owner too. The three stock logs are covered by every-decision-log-is-append-only. A ' +
      'consistent seed passes with the triggers gone, so their presence is checked directly.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.stock_balance'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.stock_balance_is_fixed()'::regprocedure),
                  ('erp.stock_balance'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.stock_balances_are_never_truncated()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'stock-minimum-guard-triggers-exist',
    title: 'erp.stock_minimum carries its enabled guard triggers, and stock falling to a minimum its producer',
    because:
      'I-8, B-11: a minimum stays the minimum of one facility and item and is cleared, never ' +
      'deleted, only because 0022\'s triggers say so, binding the owner too; its log is covered by ' +
      'every-decision-log-is-append-only. A2 (ADR-0031): stock falling to its minimum tells anyone ' +
      'only because an AFTER UPDATE statement trigger on erp.stock_balance says so, with both ' +
      'transition tables, since a crossing is the balance before the posting against the balance ' +
      'after it. Not a constraint trigger and with no WHEN, for 0021\'s reasons. A consistent seed ' +
      'passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.stock_minimum'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.stock_minimum_is_fixed()'::regprocedure),
                  ('erp.stock_minimum'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.stock_minimum_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)
          union all
          select 'erp.stock_balance: no enabled AFTER UPDATE statement trigger with both transition tables, ' ||
                 'not a constraint trigger and with no WHEN, calling erp.notify_stock_low()'
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = 'erp.stock_balance'::regclass and not t.tgisinternal
              and t.tgfoid = 'erp.notify_stock_low()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgconstraint = 0 and t.tgqual is null
              and (t.tgtype & 16) = 16 and (t.tgtype & 3) = 0
              and t.tgnewtable = 'new_rows' and t.tgoldtable = 'old_rows')`,
  },
  {
    id: 'purchase-guard-triggers-exist',
    title: 'erp.purchase_order and erp.purchase_limit carry their guards, and an order\'s lines and receipts refuse every change',
    because:
      'I-8, B-11, ADR-0032: an order is fixed as raised and its state moves only forward, a limit stays ' +
      'its facility\'s and is cleared, never deleted, and an order\'s lines, its receipts and their lines ' +
      'are written once — only because 0023\'s triggers say so, binding the owner too. The two logs are ' +
      'covered by every-decision-log-is-append-only; these four tables are not logs by name, so they are ' +
      'named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.purchase_order'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.purchase_order_is_fixed()'::regprocedure),
                  ('erp.purchase_order'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.purchase_order_is_fixed()'::regprocedure),
                  ('erp.purchase_limit'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.purchase_limit_is_fixed()'::regprocedure),
                  ('erp.purchase_limit'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.purchase_limit_is_fixed()'::regprocedure),
                  ('erp.purchase_order_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure),
                  ('erp.purchase_order_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure),
                  ('erp.purchase_receipt'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure),
                  ('erp.purchase_receipt'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure),
                  ('erp.purchase_receipt_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure),
                  ('erp.purchase_receipt_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.purchase_record_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'supplier-return-guard-triggers-exist',
    title: 'erp.supplier_return and erp.supplier_return_line refuse every change, TRUNCATE included',
    because:
      'ADR-0052: a return and its lines are written once, and undone only by a reversal that names its ' +
      'stock decision — only because 0042\'s triggers say so, binding the owner too. They are not logs by ' +
      'name, so they are named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.supplier_return'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_return_is_fixed()'::regprocedure),
                  ('erp.supplier_return'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_return_is_fixed()'::regprocedure),
                  ('erp.supplier_return_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_return_is_fixed()'::regprocedure),
                  ('erp.supplier_return_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_return_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'delivery-photo-guard-triggers-exist',
    title: 'erp.delivery_photo refuses every change, refuses a delete younger than 90 days, and refuses TRUNCATE',
    because:
      'ADR-0054 P4: a delivery photo is never changed, and the owner purges it only past 90 days, never ' +
      'the runtime — only because 0045\'s triggers say so, binding the owner too, as the bell\'s N3. It ' +
      'is not a log by name, so it is named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.delivery_photo'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.delivery_photo_guard()'::regprocedure),
                  ('erp.delivery_photo'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.delivery_photo_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'branch-waste-photo-guard-triggers-exist',
    title: 'erp.branch_waste_photo refuses every change, refuses a delete younger than 90 days, and refuses TRUNCATE',
    because:
      'W3-B, ADR-0080 step 2b: a waste or damage photo at a branch is never changed, and the owner purges ' +
      'it only past 90 days, never the runtime (ADR-0054 P4) — only because 0072\'s triggers say so, binding ' +
      'the owner too. It is not a log by name, so it is named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.branch_waste_photo'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_waste_photo_guard()'::regprocedure),
                  ('erp.branch_waste_photo'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_waste_photo_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'branch-transfer-guard-triggers-exist',
    title: 'erp.branch_transfer and erp.branch_transfer_outcome refuse every change, TRUNCATE included',
    because:
      'ADR-0080 step 2c: a transfer and how it ended are written once; a correction is a count or an ' +
      'adjustment — only because 0073\'s triggers say so, binding the owner too. They are not logs by ' +
      'name, so they are named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.branch_transfer'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_transfer_is_fixed()'::regprocedure),
                  ('erp.branch_transfer'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_transfer_is_fixed()'::regprocedure),
                  ('erp.branch_transfer_outcome'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_transfer_is_fixed()'::regprocedure),
                  ('erp.branch_transfer_outcome'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_transfer_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'cash-purchase-guard-triggers-exist',
    title: 'erp.cash_purchase and erp.cash_purchase_line refuse every change, TRUNCATE included',
    because:
      'ADR-0041: a cash purchase and its lines are written once, and undone only by a reversal that names ' +
      'them — only because 0034\'s triggers say so, binding the owner too. They are not logs by name, so ' +
      'they are named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.cash_purchase'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.cash_purchase_is_fixed()'::regprocedure),
                  ('erp.cash_purchase'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.cash_purchase_is_fixed()'::regprocedure),
                  ('erp.cash_purchase_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.cash_purchase_is_fixed()'::regprocedure),
                  ('erp.cash_purchase_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.cash_purchase_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'supplier-invoice-guard-triggers-exist',
    title: 'erp.supplier_invoice and erp.supplier_invoice_line refuse every change but a state moving forward, TRUNCATE included',
    because:
      'ADR-0060 F2: an invoice is fixed as recorded and voided, never deleted, and its lines are written ' +
      'once — only because 0050\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; these two are not logs by name, so they are named here. A ' +
      'consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.supplier_invoice'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_invoice_is_fixed()'::regprocedure),
                  ('erp.supplier_invoice'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_invoice_is_fixed()'::regprocedure),
                  ('erp.supplier_invoice_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_invoice_line_is_fixed()'::regprocedure),
                  ('erp.supplier_invoice_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_invoice_line_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payment-request-guard-triggers-exist',
    title: 'erp.payment_request refuses every change but a state moving forward, TRUNCATE included, and a voided invoice is never paid',
    because:
      'ADR-0061: a payment request is fixed as raised and cancelled or rejected, never deleted, and an ' +
      'invoice a request stands on is not voided — only because 0051\'s triggers say so, binding the owner ' +
      'too. The log is covered by every-decision-log-is-append-only; the projection is not a log by name, ' +
      'so it is named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.payment_request'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.payment_request_is_fixed()'::regprocedure),
                  ('erp.payment_request'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.payment_request_is_fixed()'::regprocedure),
                  ('erp.supplier_invoice'::regclass, 19, 1, 'BEFORE UPDATE row trigger',
                   'erp.supplier_invoice_not_voided_under_a_request()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payment-change-guard-triggers-exist',
    title: 'erp.payment_change refuses every change but a state moving forward, TRUNCATE included',
    because:
      'ADR-0062: a payment change is fixed as asked and cancelled or rejected, never deleted — only ' +
      'because 0052\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the projection is not a log by name, so it is named here. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.payment_change'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.payment_change_is_fixed()'::regprocedure),
                  ('erp.payment_change'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.payment_change_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'driver-and-delivery-guard-triggers-exist',
    title: 'erp.driver_route_stop refuses every change, erp.driver_route a delete or a change of driver, and erp.delivery any step but forward, TRUNCATE included',
    because:
      'ADR-0090: a route\'s stops are written once, a route is cleared never deleted, and a delivery moves ' +
      'assigned, loaded, delivered — only because 0080\'s triggers say so, binding the owner too. The two ' +
      'logs are covered by every-decision-log-is-append-only; these three are not logs by name, so they are ' +
      'named here. A consistent seed passes with any gone. And the bell\'s producer (0190, W6): a plain ' +
      'AFTER INSERT row trigger on the delivery log with no WHEN, since a decision is written once.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.driver_route_stop'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.driver_route_stop_is_fixed()'::regprocedure),
                  ('erp.driver_route_stop'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.driver_route_stop_is_fixed()'::regprocedure),
                  ('erp.driver_route'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.driver_route_is_fixed()'::regprocedure),
                  ('erp.driver_route'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.driver_route_is_fixed()'::regprocedure),
                  ('erp.delivery'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.delivery_is_fixed()'::regprocedure),
                  ('erp.delivery'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.delivery_is_fixed()'::regprocedure),
                  ('erp.delivery_decision'::regclass, 5, 1, 'AFTER INSERT row trigger',
                   'erp.notify_delivery_decision()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit
              and (x.mask <> 5 or (t.tgtype & 2) = 0))`,
  },
  {
    id: 'supplier-statement-guard-triggers-exist',
    title: 'erp.supplier_statement_line refuses any change and any delete, TRUNCATE included',
    because:
      'ADR-0064: a supplier statement is fixed once recorded, and one typed wrongly is recorded again — ' +
      'only because 0054\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the lines are not a log by name, so they are named here. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.supplier_statement_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.supplier_statement_line_is_fixed()'::regprocedure),
                  ('erp.supplier_statement_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.supplier_statement_line_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'recurring-payment-guard-triggers-exist',
    title: 'erp.recurring_payment refuses a delete, a change of supplier and any change once retired, TRUNCATE included',
    because:
      'ADR-0065: a recurring payment stays its supplier\'s and is retired, never deleted, and a retired one ' +
      'stays retired — only because 0055\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the projection is not a log by name, so it is named here. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.recurring_payment'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.recurring_payment_is_kept()'::regprocedure),
                  ('erp.recurring_payment'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.recurring_payment_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'expense-category-and-cost-centre-guard-triggers-exist',
    title: 'erp.expense_category and erp.cost_centre refuse a delete, a change of code (or a cost centre\'s place) and any change once retired, TRUNCATE included',
    because:
      'ADR-0066: a category and a cost centre keep their code, and a cost centre its facility and department, ' +
      'and each is retired, never deleted — only because 0056\'s triggers say so, binding the owner too. The ' +
      'logs are covered by every-decision-log-is-append-only; the projections are not logs by name, so they ' +
      'are named here. A consistent seed passes with any gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.expense_category'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.expense_category_is_kept()'::regprocedure),
                  ('erp.expense_category'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.expense_category_is_kept()'::regprocedure),
                  ('erp.cost_centre'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.cost_centre_is_kept()'::regprocedure),
                  ('erp.cost_centre'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.cost_centre_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'budget-guard-triggers-exist',
    title: 'erp.budget refuses a delete and a change of month, category or cost centre, TRUNCATE included',
    because:
      'ADR-0067: a budget keeps its month, category and cost centre and is never deleted — only because 0059\'s ' +
      'triggers say so, binding the owner too. The log is covered by every-decision-log-is-append-only; the ' +
      'projection is not a log by name, so it is named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.budget'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.budget_is_kept()'::regprocedure),
                  ('erp.budget'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.budget_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payment-split-guard-triggers-exist',
    title: 'erp.payment_split_share refuses a change, a delete and TRUNCATE',
    because:
      'ADR-0303: a split\'s parts are written once with their decision, so a budget counts what was approved — ' +
      'only because 0303\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the parts are not a log by name, so they are named here.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.payment_split_share'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.payment_split_share_is_kept()'::regprocedure),
                  ('erp.payment_split_share'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.payment_split_share_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'petty-cash-guard-triggers-exist',
    title: 'erp.petty_cash_box, its top-ups, spends, receipts and voidings refuse a delete and every change their rules forbid, TRUNCATE included',
    because:
      'ADR-0068: a box keeps its facility, code and name and is retired never deleted; a top-up is fixed as ' +
      'raised and moves only forward; a spend, its receipt photos and its voiding are written once and kept for ' +
      'good — only because 0220\'s triggers say so, binding the owner too. The logs are covered by ' +
      'every-decision-log-is-append-only; these are not logs by name, so they are named here. A consistent ' +
      'seed passes with any gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.petty_cash_box'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.petty_cash_box_is_kept()'::regprocedure),
                  ('erp.petty_cash_box'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.petty_cash_box_is_kept()'::regprocedure),
                  ('erp.petty_cash_top_up'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.petty_cash_top_up_is_fixed()'::regprocedure),
                  ('erp.petty_cash_top_up'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.petty_cash_top_up_is_fixed()'::regprocedure),
                  ('erp.petty_cash_spend'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.petty_cash_record_is_kept()'::regprocedure),
                  ('erp.petty_cash_spend'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.petty_cash_record_is_kept()'::regprocedure),
                  ('erp.petty_cash_receipt'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.petty_cash_record_is_kept()'::regprocedure),
                  ('erp.petty_cash_receipt'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.petty_cash_record_is_kept()'::regprocedure),
                  ('erp.petty_cash_spend_void'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.petty_cash_record_is_kept()'::regprocedure),
                  ('erp.petty_cash_spend_void'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.petty_cash_record_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payment-part-guard-triggers-exist',
    title: 'erp.payment_part and erp.payment_part_void refuse every change and a delete, TRUNCATE included',
    because:
      'ADR-0305: a part of a payment and its voiding are written once and kept for good — only because ' +
      '0305\'s triggers say so, binding the owner too. They are not logs by name, so they are named here. ' +
      'A consistent seed passes with any gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.payment_part'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.payment_part_is_kept()'::regprocedure),
                  ('erp.payment_part'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.payment_part_is_kept()'::regprocedure),
                  ('erp.payment_part_void'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.payment_part_is_kept()'::regprocedure),
                  ('erp.payment_part_void'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.payment_part_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payment-parts-hold-together',
    title: 'every payment request\'s counting parts add up to no more than it, and to less unless it is paid',
    because:
      'ADR-0305: a part is never more than is left, and the part that pays the rest marks the request paid. ' +
      'An approved request whose parts reached its amount, or any request whose parts passed it, was paid twice.',
    sql: `select r.payment_request_id::text || ': parts ' || q.parts || ' of ' || r.amount_minor || ', ' || r.state as violation
          from erp.payment_request r
          cross join lateral (select erp.payment_request_parts_paid(r.payment_request_id, null) as parts) q
          where q.parts > r.amount_minor
             or (r.state = 'approved' and q.parts >= r.amount_minor)
             or (r.state not in ('approved', 'paid') and q.parts > 0)`,
  },
  {
    id: 'maintenance-job-guard-triggers-exist',
    title: 'erp.maintenance_job refuses every change but its state moving on, TRUNCATE included',
    because:
      'ADR-0110: a maintenance job is fixed as reported and closed or cancelled, never deleted — only ' +
      'because 0100\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the projection is not a log by name, so it is named here. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_job'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_job_is_fixed()'::regprocedure),
                  ('erp.maintenance_job'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_job_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-schedule-guard-triggers-exist',
    title: 'erp.maintenance_schedule refuses a delete, a move of facility and any change once retired, TRUNCATE included',
    because:
      'ADR-0111: a schedule stays at its facility and is retired, never deleted, and a retired one stays ' +
      'retired — only because 0102\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the projection is not a log by name, so it is named here. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_schedule'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_schedule_is_kept()'::regprocedure),
                  ('erp.maintenance_schedule'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_schedule_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-license-guard-triggers-exist',
    title: 'erp.maintenance_license refuses a delete, a move of facility and any change once retired, TRUNCATE included',
    because:
      'ADR-0112: a license stays at its facility and is retired, never deleted, and a retired one stays ' +
      'retired — only because 0103\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_license'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_license_is_kept()'::regprocedure),
                  ('erp.maintenance_license'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_license_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-license-copy-guard-triggers-exist',
    title: 'erp.maintenance_license_copy refuses any change and any delete, TRUNCATE included',
    because:
      'ADR-0112\'s scanned copy addendum: a license\'s copy records a legal paper and is kept for good, ' +
      'never changed — only because 0105\'s triggers say so, binding the owner too. A consistent seed ' +
      'passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_license_copy'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_license_copy_guard()'::regprocedure),
                  ('erp.maintenance_license_copy'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_license_copy_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'payables-document-guard-triggers-exist',
    title: 'erp.supplier_invoice_copy and erp.payment_proof refuse any change and any delete, TRUNCATE included',
    because:
      'ADR-0066\'s documents addendum: an invoice\'s scanned copy and a payment\'s proof are kept for good, ' +
      'never changed — only because 0057\'s triggers say so, binding the owner too. A consistent seed ' +
      'passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.supplier_invoice_copy'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.payables_document_guard()'::regprocedure),
                  ('erp.supplier_invoice_copy'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.payables_document_guard()'::regprocedure),
                  ('erp.payment_proof'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.payables_document_guard()'::regprocedure),
                  ('erp.payment_proof'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.payables_document_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-asset-guard-triggers-exist',
    title: 'erp.maintenance_asset refuses a delete, a change of code or kind and any change once retired, and erp.maintenance_job_asset any change, TRUNCATE included',
    because:
      'ADR-0113: an asset keeps its code and kind and is retired, never deleted, and which asset a job ' +
      'is about is written once — only because 0104\'s triggers say so, binding the owner too. The log ' +
      'is covered by every-decision-log-is-append-only. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_asset'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_asset_is_kept()'::regprocedure),
                  ('erp.maintenance_asset'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_asset_is_kept()'::regprocedure),
                  ('erp.maintenance_job_asset'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_job_asset_is_fixed()'::regprocedure),
                  ('erp.maintenance_job_asset'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_job_asset_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-bill-guard-triggers-exist',
    title: 'erp.maintenance_contractor_bill and its voiding refuse any change and any delete, TRUNCATE included',
    because:
      'ADR-0115: a contractor\'s bill and its voiding are written once — only because 0107\'s triggers ' +
      'say so, binding the owner too. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_contractor_bill'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_contractor_bill_guard()'::regprocedure),
                  ('erp.maintenance_contractor_bill'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_contractor_bill_guard()'::regprocedure),
                  ('erp.maintenance_contractor_bill_void'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_contractor_bill_guard()'::regprocedure),
                  ('erp.maintenance_contractor_bill_void'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_contractor_bill_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'maintenance-job-part-guard-triggers-exist',
    title: 'erp.maintenance_job_part refuses any change and any delete, TRUNCATE included',
    because:
      'ADR-0114: which job a part was issued to is written once — only because 0106\'s triggers say so, ' +
      'binding the owner too. The stock decision itself is 0020\'s, covered by its own guards. A ' +
      'consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.maintenance_job_part'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.maintenance_job_part_guard()'::regprocedure),
                  ('erp.maintenance_job_part'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.maintenance_job_part_guard()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lazywait-guard-triggers-exist',
    title: 'erp.lazywait_connection, erp.lazywait_branch and erp.lazywait_credential carry their enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0120: a connection stays its brand\'s and a Lazywait branch the one it is, and neither is ' +
      'deleted, only because 0120\'s triggers say so, binding the owner too; a credential stays its ' +
      'brand\'s and is never truncated. The three logs are covered by every-decision-log-is-append-only; ' +
      'these are not logs by name, so they are named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lazywait_connection'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_projection_is_kept()'::regprocedure),
                  ('erp.lazywait_connection'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_projection_is_kept()'::regprocedure),
                  ('erp.lazywait_branch'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_projection_is_kept()'::regprocedure),
                  ('erp.lazywait_branch'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_projection_is_kept()'::regprocedure),
                  ('erp.lazywait_credential'::regclass, 19, 1, 'BEFORE UPDATE row trigger',
                   'erp.lazywait_credential_is_kept()'::regprocedure),
                  ('erp.lazywait_credential'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_credential_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lazywait-staff-guard-triggers-exist',
    title: 'erp.lazywait_employee carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0121: a Lazywait employee stays linked to the ERP person they were linked to, and the link is ' +
      'never deleted, only because 0160\'s triggers say so, binding the owner too. The two staff logs are ' +
      'covered by every-decision-log-is-append-only; this link is not a log by name, so it is named here. ' +
      'A consistent seed passes with either trigger gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lazywait_employee'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_employee_is_kept()'::regprocedure),
                  ('erp.lazywait_employee'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_employee_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lazywait-supplier-guard-triggers-exist',
    title: 'erp.lazywait_supplier carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0140: a Lazywait supplier stays linked to the ERP supplier it was linked to, and the link is ' +
      'never deleted, only because 0200\'s triggers say so, binding the owner too. The two supplier sync ' +
      'logs are covered by every-decision-log-is-append-only; this link is not a log by name, so it is ' +
      'named here. A consistent seed passes with either trigger gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lazywait_supplier'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_supplier_is_kept()'::regprocedure),
                  ('erp.lazywait_supplier'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_supplier_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lazywait-raw-material-guard-triggers-exist',
    title: 'erp.lazywait_raw_material carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0141: a Lazywait raw material stays its brand\'s, under its id, and is never deleted, because ' +
      'the item keeper\'s decisions name it, only because 0210\'s triggers say so, binding the owner too. ' +
      'The sync and decision logs are covered by every-decision-log-is-append-only; this list is not a log ' +
      'by name, so it is named here. A consistent seed passes with either trigger gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lazywait_raw_material'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_raw_material_is_kept()'::regprocedure),
                  ('erp.lazywait_raw_material'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_raw_material_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lazywait-menu-guard-triggers-exist',
    title: 'erp.lazywait_menu_item carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0146: a Lazywait menu item stays its brand\'s, under its id and its till product, and is never ' +
      'deleted, only because 0240\'s triggers say so, binding the owner too. The sync and line logs are ' +
      'covered by every-decision-log-is-append-only; this list is not a log by name, so it is named here. ' +
      'A consistent seed passes with either trigger gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lazywait_menu_item'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lazywait_menu_item_is_kept()'::regprocedure),
                  ('erp.lazywait_menu_item'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lazywait_menu_item_is_kept()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'ordering-setup-guard-triggers-exist',
    title: 'erp.replenishment_source, erp.order_cutoff and erp.par_level carry their enabled guard triggers, TRUNCATE included',
    because:
      'I-8, B-11, ADR-0033: a source stays its item\'s, a cut-off its facility\'s and a par its branch\'s and ' +
      'item\'s, and each is cleared, never deleted, only because 0024\'s triggers say so, binding the owner ' +
      'too. The three logs are covered by every-decision-log-is-append-only; these three projections are not ' +
      'logs by name, so they are named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.replenishment_source'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                  ('erp.replenishment_source'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger'),
                  ('erp.order_cutoff'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                  ('erp.order_cutoff'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger'),
                  ('erp.par_level'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                  ('erp.par_level'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger')
               ) as x(rel, mask, row_bit, what)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = 'erp.ordering_setting_is_fixed()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'branch-closing-guard-triggers-exist',
    title: 'erp.branch_closing carries its enabled guard triggers, TRUNCATE included',
    because:
      'I-8, B-11, ADR-0080: a closing time stays its branch\'s and is changed, never deleted, only ' +
      'because 0070\'s triggers say so, binding the owner too. The log is covered by ' +
      'every-decision-log-is-append-only; the projection is not a log by name, so it is named here. ' +
      'A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.branch_closing'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                  ('erp.branch_closing'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger')
               ) as x(rel, mask, row_bit, what)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = 'erp.branch_closing_is_fixed()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'till-deduction-guard-triggers-exist',
    title: 'erp.till_deduction carries its guard triggers, and what a till sale took refuses every change',
    because:
      'I-8, B-11, ADR-0080 step 4: a branch\'s switch is changed by a decision, never deleted, and the ' +
      'binding of a till sale to its import is written once, only because 0076\'s triggers say so, binding ' +
      'the owner too. The log is covered by every-decision-log-is-append-only; these two tables are not ' +
      'logs by name, so they are named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.till_deduction'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_deduction_is_fixed()'::regprocedure),
                  ('erp.till_deduction'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_deduction_is_fixed()'::regprocedure),
                  ('erp.till_sale_stock'::regclass, 58, 0, 'BEFORE UPDATE OR DELETE OR TRUNCATE statement trigger',
                   'erp.till_deduction_log_is_append_only()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'branch-order-guard-triggers-exist',
    title: 'erp.branch_order carries its guards, and an order\'s lines and receipt lines refuse every change',
    because:
      'I-8, B-11, ADR-0034: an order is fixed as placed, its state moves only along its lifecycle and its ' +
      'lines only while it waits, and its lines and receipt lines are written once — only because 0026\'s ' +
      'triggers say so, binding the owner too. The log is covered by every-decision-log-is-append-only; ' +
      'these three tables are not logs by name, so they are named here. A consistent seed passes with any ' +
      'of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.branch_order'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_order_is_fixed()'::regprocedure),
                  ('erp.branch_order'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_order_is_fixed()'::regprocedure),
                  ('erp.branch_order_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_order_record_is_fixed()'::regprocedure),
                  ('erp.branch_order_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_order_record_is_fixed()'::regprocedure),
                  ('erp.branch_order_receipt_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.branch_order_record_is_fixed()'::regprocedure),
                  ('erp.branch_order_receipt_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.branch_order_record_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'recipe-and-production-guard-triggers-exist',
    title: 'erp.recipe and erp.production_batch carry their guards, and a version\'s and a batch\'s lines refuse every change',
    because:
      'I-7, I-8, B-11, ADR-0036: a recipe version is fixed once set and withdrawn only before its moment, ' +
      'a batch is fixed as recorded and reversed at most once, and their lines are written once — only ' +
      'because 0028\'s triggers say so, binding the owner too. The logs are covered by ' +
      'every-decision-log-is-append-only; these four tables are not logs by name, so they are named here. ' +
      'A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.recipe'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.recipe_is_fixed()'::regprocedure),
                  ('erp.recipe'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.recipe_is_fixed()'::regprocedure),
                  ('erp.recipe_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.recipe_record_is_fixed()'::regprocedure),
                  ('erp.recipe_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.recipe_record_is_fixed()'::regprocedure),
                  ('erp.production_batch'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.production_batch_is_fixed()'::regprocedure),
                  ('erp.production_batch'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.production_batch_is_fixed()'::regprocedure),
                  ('erp.production_batch_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.recipe_record_is_fixed()'::regprocedure),
                  ('erp.production_batch_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.recipe_record_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'lot-guard-triggers-exist',
    title: 'erp.lot_rule and erp.stock_lot carry their guards',
    because:
      'I-8, B-11, ADR-0037: a rule stays its item\'s and is cleared, never deleted; a lot keeps its ' +
      'item, code, day, expiry and beginning, and is emptied by movements, never deleted — only ' +
      'because 0029\'s triggers say so, binding the owner too. The two logs, lot_rule_decision and ' +
      'stock_lot_ledger, are covered by every-decision-log-is-append-only; these two are not logs by ' +
      'name, so they are named here. A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.lot_rule'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.lot_rule_is_fixed()'::regprocedure),
                  ('erp.lot_rule'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.lot_rule_is_fixed()'::regprocedure),
                  ('erp.stock_lot'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.stock_lot_is_fixed()'::regprocedure),
                  ('erp.stock_lot'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.stock_lot_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'item-barcode-guard-triggers-exist',
    title: 'erp.item_barcode carries its guards',
    because:
      'I-8, B-11, ADR-0300: an item\'s barcode row stays its item\'s and is cleared, never deleted — ' +
      'only because 0300\'s triggers say so, binding the owner too. The log, item_barcode_decision, ' +
      'is covered by every-decision-log-is-append-only; the projection is not a log by name, so it is ' +
      'named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.item_barcode'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.item_barcode_is_fixed()'::regprocedure),
                  ('erp.item_barcode'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.item_barcode_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'till-sales-guard-triggers-exist',
    title: 'erp.till_sales_day carries its guards, and a till product, an import\'s days and lines, and a mapping\'s lines refuse every change',
    because:
      'I-7, I-8, B-11, ADR-0039 S3 and S5: a branch\'s day stands on an import and moves only to a later ' +
      'one, never deleted; what an import said, the products it named and what a mapping uses are written ' +
      'once — only because 0031\'s triggers say so, binding the owner too. The two logs are covered by ' +
      'every-decision-log-is-append-only; these five tables are not logs by name, so they are named here. ' +
      'A consistent seed passes with any of them gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.till_sales_day'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_sales_day_is_fixed()'::regprocedure),
                  ('erp.till_sales_day'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_sales_day_is_fixed()'::regprocedure),
                  ('erp.till_product'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_product'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_sales_import_day'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_sales_import_day'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_sale_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_sale_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_mapping_line'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure),
                  ('erp.till_mapping_line'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.till_sales_record_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'stock-value-guard-triggers-exist',
    title: 'erp.stock_value carries its guards',
    because:
      'I-8, ADR-0042: a value stays the value of its facility and item, moves only forward through ' +
      'its cost ledger, and is never deleted or truncated — only because 0033\'s triggers say so, ' +
      'binding the owner too. Its three logs, stock_cost_decision, stock_costing_log and ' +
      'stock_cost_ledger, are covered by every-decision-log-is-append-only; this is not a log by ' +
      'name, so it is named here. A consistent seed passes with either gone.',
    sql: `select x.rel::text || ': no enabled ' || x.what as violation
          from (values
                  ('erp.stock_value'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.stock_value_is_fixed()'::regprocedure),
                  ('erp.stock_value'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.stock_values_are_never_truncated()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'every-runtime-definer-route-is-gated',
    title: 'every SECURITY DEFINER function the runtime may call contains a call to erp.assert_permitted()',
    because:
      'A definer function runs as its owner, so the capability gate and the permission check ' +
      'are the only thing standing between the runtime and the tables it writes. 0012\'s ' +
      'review found the gate proved on 2 of its 9 routes by tests; this finds a missing gate ' +
      'on any route, in any module, by reading the catalogue. It reads the source, so it ' +
      'proves the call is written, not that it runs first: each module\'s pgTAP suite proves ' +
      'that, route by route. The exceptions are the session routes, which are how a person ' +
      'comes to be named at all, so there is nobody yet to ask (ADR-0025): erp.sign_in(), ' +
      'erp.resolve_session() and erp.sign_out(), which ends only the session its own token ' +
      'proves. The fourth, since 0035, is erp.save_my_preference(), a person\'s own language ' +
      'and favourite screens, which the owner chose on 2026-12-16 to leave ungated: it changes ' +
      'nothing but the preferences of the person the edge resolved from the token (ADR-0043). ' +
      'erp.verify_pin() is no longer one: since 0014 the runtime cannot call it, ' +
      'and granting it back would be a way round the sign-in log, so this would report it. ' +
      'The exceptions are named by signature, not by name: an overload such as ' +
      'erp.sign_out(uuid) is reported like any other route (found in review). A mention is ' +
      'not a call: comments, quoted strings and quoted identifiers are taken out of the ' +
      'source first, in one pass that reads them in order, so a "--" inside a string and an ' +
      'apostrophe inside a comment or an identifier are each read as part of what holds ' +
      'them, and a line comment ends at a carriage return as at a newline, as the scanner ' +
      'reads it. Until 2026-10-16 a route whose only mention was a comment passed (found by ' +
      'a sweep of the checks). The call is looked for standing alone, so a lookalike such as ' +
      'noterp.assert_permitted( is not it, and a route that sets standard_conforming_strings ' +
      'is reported whatever its body: with it off, the scanner reads \\\' inside any string ' +
      'as a quote, which the stripping cannot follow (both found in this change\'s review). ' +
      'A regular expression still cannot read everything the scanner does: a nested ' +
      'comment, a backslash-escaped quote in an E\'\' string, and a dollar-quoted string ' +
      'inside a body each end early or late, so could hide a mention or a call. No route has ' +
      'one, and dead code still counts: that the call runs, and runs first, stays pgTAP\'s ' +
      'to prove.',
    sql: `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as violation
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'erp'
            and p.prosecdef
            and has_function_privilege('erp_app', p.oid, 'EXECUTE')
            and p.oid::regprocedure::text not in
                ('erp.sign_in(text,text,text)', 'erp.resolve_session(text)', 'erp.sign_out(text)',
                 'erp.save_my_preference(uuid,uuid,text,text,text,timestamp with time zone)')
            and (exists (select 1 from unnest(p.proconfig) c where c ilike 'standard_conforming_strings=%')
                 or regexp_replace(p.prosrc,
                      $re$/\\*([^*]|\\*+[^*/])*\\*+/|--[^\\n\\r]*|'([^']|'')*'|"([^"]|"")*"$re$, ' ', 'g')
                    !~ $nd$(^|[^A-Za-z0-9_$\\u0080-\\U0010FFFF])erp\\.assert_permitted\\($nd$)`,
  },
  {
    id: 'session-guard-triggers-exist',
    title: 'erp.session carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0025: a session\'s person, token and lifetime are fixed when it starts, an ended ' +
      'session never reopens, and none is deleted, because the sign-in log names it. Only ' +
      '0014\'s triggers say so, and they bind the owner too. A BEFORE UPDATE OR DELETE row ' +
      'trigger, and a BEFORE TRUNCATE statement trigger, which row triggers do not see. Both ' +
      'must fire erp.session_guard(): a trigger of the right shape that calls something else ' +
      'guards nothing (found in review). That the function still refuses is pgTAP 090\'s job.',
    sql: `select 'erp.session: no enabled ' || x.what as violation
          from (values (27, 1, 'BEFORE UPDATE OR DELETE row trigger'),
                       (34, 0, 'BEFORE TRUNCATE statement trigger')) as x(mask, row_bit, what)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = 'erp.session'::regclass and not t.tgisinternal
              and t.tgfoid = 'erp.session_guard()'::regprocedure
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'erp-edge-is-erp-app-and-nothing-more',
    title: 'erp_edge logs in, is a member of erp_app alone, and holds nothing of its own',
    because:
      'ADR-0023: the edge functions hold the database credential, and erp_edge is what it ' +
      'logs in as. It must be able to do exactly what the runtime can and nothing more: no ' +
      'second role, no superuser, CREATEROLE, CREATEDB, REPLICATION or BYPASSRLS, no grant ' +
      'of its own on any erp object, and a connection limit. And no password from a ' +
      'migration — one in the repository would be a credential in the repository; it is set ' +
      'out of band (0014). INHERIT, because a transaction-mode pooler keeps no SET ROLE.',
    sql: `with edge as (select * from pg_roles where rolname = 'erp_edge')
          select 'erp_edge does not exist' as violation where not exists (select 1 from edge)
          union all
          select 'erp_edge ' || p.problem
          from edge e
          cross join lateral (
            select 'cannot log in' as problem where not e.rolcanlogin
            union all select 'does not inherit, so erp_app''s grants do not reach it' where not e.rolinherit
            union all select 'is a superuser' where e.rolsuper
            union all select 'may create roles' where e.rolcreaterole
            union all select 'may create databases' where e.rolcreatedb
            union all select 'may replicate' where e.rolreplication
            union all select 'bypasses row-level security' where e.rolbypassrls
            union all select 'has no connection limit' where e.rolconnlimit < 0
            union all select 'has a password set by a migration'
             where exists (select 1 from pg_authid a where a.oid = e.oid and a.rolpassword is not null)
            union all select 'is not a member of erp_app'
             where not exists (select 1 from pg_auth_members m join pg_roles g on g.oid = m.roleid
                                where m.member = e.oid and g.rolname = 'erp_app')
            union all select 'is also a member of ' || g.rolname
             from pg_auth_members m join pg_roles g on g.oid = m.roleid
             where m.member = e.oid and g.rolname <> 'erp_app'
            union all select 'holds a grant of its own on ' || c.oid::regclass::text
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
             cross join lateral aclexplode(c.relacl) a
             where n.nspname = 'erp' and a.grantee = e.oid
            union all select 'holds a column grant of its own on ' || c.oid::regclass::text || '.' || t.attname
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
             join pg_attribute t on t.attrelid = c.oid and t.attnum > 0 and not t.attisdropped
             cross join lateral aclexplode(t.attacl) a
             where n.nspname = 'erp' and a.grantee = e.oid
            union all select 'holds a grant of its own on ' || p.oid::regprocedure::text
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             cross join lateral aclexplode(p.proacl) a
             where n.nspname = 'erp' and a.grantee = e.oid
            union all select 'holds a grant of its own on schema ' || n.nspname
             from pg_namespace n cross join lateral aclexplode(n.nspacl) a
             where a.grantee = e.oid
          ) p`,
  },
];

/**
 * The stock ledger's invariants (0020, ADR-0029), and those of the modules whose routes the
 * probes race: purchasing (0023), ordering setup (0024) and, since 0031, till sales. Seed assertions, because they
 * hold rows to rules, and exported apart because cli.ts asks them again after its
 * two-session probes have posted through the routes: a race the routes lost would show here.
 */
export const STOCK_ASSERTIONS: readonly Assertion[] = [
  {
    id: 'deliveries-match-their-decisions',
    title: 'every driver\'s route is its latest decision with as many stops as it states, and every delivery equals its latest decisions, marked only by its driver',
    because:
      'I-8 and ADR-0090: a picking sheet, a driver\'s day and the performance figures are read from the ' +
      'projections, so a delivery that drifted from its decisions would send a driver to a stop nobody gave ' +
      'them. Keys bind the stamps; these are the rules no key states: a route is its driver\'s latest ' +
      'decision and has the stops it counts; a delivery is in its latest decision\'s state, its driver, day ' +
      'and stop are its latest assignment\'s, its times are its loaded and delivered decisions\' (a load taken back by an unloading no longer counts, W5), only the ' +
      'driver it was given to marked it, and only an order going out was given. Asked of the seed and again ' +
      'after the probes, which move a delivery through the routes. And the bell (0190, W6): only a load ' +
      'tells anyone, at its branch, never the driver who marked it, holding the order\'s id alone.',
    sql: `select 'driver route of ' || r.driver_id || ' is not its latest decision' as violation
          from erp.driver_route r
          where exists (select 1 from erp.driver_route_decision l
                         where l.driver_id = r.driver_id and l.seq > (select d.seq from erp.driver_route_decision d
                                                                       where d.decision_id = r.as_of_decision_id))
          union all
          select 'route decision ' || d.decision_id || ' states ' || d.stop_count || ' stops and has others'
          from erp.driver_route_decision d
          where d.stop_count <> (select count(*) from erp.driver_route_stop s where s.decision_id = d.decision_id)
             or exists (select 1 from erp.driver_route_stop s where s.decision_id = d.decision_id and s.stop_no > d.stop_count)
          union all
          select 'delivery of ' || x.branch_order_id || ' is not in the state of its latest decision'
          from erp.delivery x
          join erp.delivery_decision d on d.decision_id = x.as_of_decision_id
          where d.state <> x.state or (d.supplier_id, d.branch_id) <> (x.supplier_id, x.branch_id)
             or exists (select 1 from erp.delivery_decision l where l.branch_order_id = x.branch_order_id and l.seq > d.seq)
          union all
          select 'delivery of ' || x.branch_order_id || ' is not its latest assignment'
          from erp.delivery x
          join erp.delivery_decision a on a.decision_id = x.assigned_decision_id
          where (a.driver_id, a.run_date, a.stop_no) <> (x.driver_id, x.run_date, x.stop_no)
             or exists (select 1 from erp.delivery_decision l
                         where l.branch_order_id = x.branch_order_id and l.kind = 'delivery_assigned' and l.seq > a.seq)
          union all
          select 'delivery of ' || x.branch_order_id || ' does not keep the moments it was loaded and delivered'
          from erp.delivery x
          where x.loaded_at is distinct from (select d.decided_at from erp.delivery_decision d
                                               where d.branch_order_id = x.branch_order_id and d.kind = 'delivery_loaded'
                                                 and not exists (select 1 from erp.delivery_decision u
                                                                  where u.branch_order_id = d.branch_order_id
                                                                    and u.kind = 'delivery_unloaded' and u.seq > d.seq)
                                               order by d.seq desc limit 1)
             or x.delivered_at is distinct from (select d.decided_at from erp.delivery_decision d
                                                  where d.branch_order_id = x.branch_order_id and d.kind = 'delivery_delivered')
          union all
          select 'delivery of ' || d.branch_order_id || ' was ' || d.kind || ' by someone it was not given to'
          from erp.delivery_decision d
          where d.kind in ('delivery_loaded', 'delivery_delivered')
            and d.actor_id is distinct from (
              select a.driver_id from erp.delivery_decision a
               where a.branch_order_id = d.branch_order_id and a.kind = 'delivery_assigned' and a.seq < d.seq
               order by a.seq desc limit 1)
          union all
          select 'delivery decision ' || d.decision_id || ' names sides its order does not have'
          from erp.delivery_decision d
          join erp.branch_order o on o.branch_order_id = d.branch_order_id
          where (d.supplier_id, d.branch_id) <> (o.supplier_id, o.branch_id)
          union all
          select 'notification ' || n.notification_id || ' tells the wrong person or place of a delivery'
          from erp.notification n
          join erp.delivery_decision d on d.decision_id = n.delivery_decision_id
          where d.kind <> 'delivery_loaded' or n.kind <> 'delivery_loaded'
             or n.recipient_id = d.actor_id or n.facility_id is distinct from d.branch_id
             or n.data is distinct from jsonb_build_object('branch_order_id', d.branch_order_id)`,
  },
  {
    id: 'maintenance-jobs-match-their-decisions',
    title: 'every maintenance job equals its report and its latest decisions, and none was closed by whoever did it',
    because:
      'I-8 and ADR-0110: who a job is given to, by when and in what state is read from the projection, so ' +
      'a job that drifted from its decisions would send a technician nobody chose. Keys bind the stamps; ' +
      'these are the rules no key states: the job is its report\'s, its state its latest decision\'s, ' +
      'its technician, priority and due day its latest assignment\'s (a send-back moves only the day), ' +
      'only the technician it was given to started it or marked it done, and a close is never by whoever ' +
      'marked it done. Asked of the seed and again after the probes, which move jobs through the routes.',
    sql: `select 'maintenance job ' || j.maintenance_job_id || ' is not its report' as violation
          from erp.maintenance_job j
          join erp.maintenance_job_decision d on d.decision_id = j.reported_decision_id
          where (d.facility_id, d.title, d.description, d.category, d.actor_id, d.decided_at)
                is distinct from (j.facility_id, j.title, j.description, j.category, j.reported_by, j.reported_at)
          union all
          select 'maintenance job ' || j.maintenance_job_id || ' is not in the state of its latest decision'
          from erp.maintenance_job j
          join erp.maintenance_job_decision d on d.decision_id = j.as_of_decision_id
          where d.state <> j.state
             or exists (select 1 from erp.maintenance_job_decision l
                         where l.maintenance_job_id = j.maintenance_job_id and l.seq > d.seq)
          union all
          select 'maintenance job ' || j.maintenance_job_id || ' is not its latest assignment'
          from erp.maintenance_job j
          cross join lateral (
            select (select a.technician_id from erp.maintenance_job_decision a
                     where a.maintenance_job_id = j.maintenance_job_id and a.kind = 'job_assigned'
                     order by a.seq desc limit 1) as technician_id,
                   (select a.priority from erp.maintenance_job_decision a
                     where a.maintenance_job_id = j.maintenance_job_id and a.kind in ('job_reported', 'job_assigned')
                     order by a.seq desc limit 1) as priority,
                   (select a.due_on from erp.maintenance_job_decision a
                     where a.maintenance_job_id = j.maintenance_job_id and a.kind in ('job_assigned', 'job_reopened')
                     order by a.seq desc limit 1) as due_on) w
          where (w.technician_id, w.priority, w.due_on) is distinct from (j.technician_id, j.priority, j.due_on)
          union all
          select 'maintenance job ' || d.maintenance_job_id || ' was ' || d.kind || ' by someone it was not given to'
          from erp.maintenance_job_decision d
          where d.kind in ('job_started', 'job_done')
            and d.actor_id is distinct from (
              select a.technician_id from erp.maintenance_job_decision a
               where a.maintenance_job_id = d.maintenance_job_id and a.kind = 'job_assigned' and a.seq < d.seq
               order by a.seq desc limit 1)
          union all
          select 'maintenance job ' || c.maintenance_job_id || ' was closed by whoever marked it done'
          from erp.maintenance_job_decision c
          where c.kind = 'job_closed'
            and c.actor_id = (select o.actor_id from erp.maintenance_job_decision o
                               where o.maintenance_job_id = c.maintenance_job_id and o.kind = 'job_done' and o.seq < c.seq
                               order by o.seq desc limit 1)`,
  },
  {
    id: 'maintenance-schedules-match-their-decisions',
    title: 'every maintenance schedule equals its latest decision, and every job a schedule raised is the schedule\'s work',
    because:
      'I-8 and ADR-0111: the sweep reads the projection to raise jobs, so a schedule that drifted from its ' +
      'decisions would raise work nobody set, or at a day nobody chose. Keys bind the stamps; these are the ' +
      'rules no key states: the schedule is its latest decision whole, a raise moved it past the day it was ' +
      'raised for, and the job a raise names was reported at the schedule\'s facility, as its title, by ' +
      'whoever set it and in the same moment. Asked of the seed and again after the probes.',
    sql: `select 'maintenance schedule ' || s.maintenance_schedule_id || ' is not its latest decision' as violation
          from erp.maintenance_schedule s
          join erp.maintenance_schedule_decision d on d.decision_id = s.as_of_decision_id
          where (d.facility_id, d.title, d.description, d.category, d.priority, d.every_days, d.lead_days,
                 d.next_due, d.status, d.set_by)
                is distinct from (s.facility_id, s.title, s.description, s.category, s.priority, s.every_days,
                                  s.lead_days, s.next_due, s.status, s.set_by)
             or exists (select 1 from erp.maintenance_schedule_decision l
                         where l.maintenance_schedule_id = s.maintenance_schedule_id and l.seq > d.seq)
          union all
          select 'maintenance schedule ' || d.maintenance_schedule_id || ' has no projection'
          from erp.maintenance_schedule_decision d
          where not exists (select 1 from erp.maintenance_schedule s
                             where s.maintenance_schedule_id = d.maintenance_schedule_id)
          union all
          select 'maintenance schedule ' || d.maintenance_schedule_id || ' raised job ' || d.maintenance_job_id ||
                 ' that is not its work'
          from erp.maintenance_schedule_decision d
          join erp.maintenance_job j on j.maintenance_job_id = d.maintenance_job_id
          join erp.maintenance_job_decision r on r.decision_id = j.reported_decision_id
          where d.kind = 'schedule_raised'
            and ((r.facility_id, r.title, r.description, r.category, r.priority, r.actor_id)
                 is distinct from (d.facility_id, d.title, d.description, d.category, d.priority, d.set_by)
                 or r.decided_at <> d.decided_at)`,
  },
  {
    id: 'maintenance-licenses-match-their-decisions',
    title: 'every license equals its latest decision, its renewal was raised once per expiry, and each renewal job is its license\'s',
    because:
      'I-8 and ADR-0112: the sweep reads the projection to raise renewals, so a license that drifted from its ' +
      'decisions would raise a renewal nobody asked for, or none. These are the rules no key states: the ' +
      'license is its latest decision whole; the renewal it last raised is its latest raise, for that ' +
      'raise\'s expiry and job; and the job a raise names was reported at the license\'s facility, by ' +
      'whoever set it, in the same moment. Asked of the seed and again after the probes.',
    sql: `select 'license ' || l.maintenance_license_id || ' is not its latest decision' as violation
          from erp.maintenance_license l
          join erp.maintenance_license_decision d on d.decision_id = l.as_of_decision_id
          where (d.facility_id, d.license_kind, d.title, d.license_number, d.issuer, d.issued_on, d.expires_on,
                 d.renew_lead_days, d.status, d.set_by)
                is distinct from (l.facility_id, l.license_kind, l.title, l.license_number, l.issuer, l.issued_on,
                                  l.expires_on, l.renew_lead_days, l.status, l.set_by)
             or exists (select 1 from erp.maintenance_license_decision x
                         where x.maintenance_license_id = l.maintenance_license_id and x.seq > d.seq)
          union all
          select 'license ' || l.maintenance_license_id || ' does not hold its latest renewal'
          from erp.maintenance_license l
          left join lateral (
            select r.raised_for, r.maintenance_job_id from erp.maintenance_license_decision r
             where r.maintenance_license_id = l.maintenance_license_id and r.kind = 'license_renewal_raised'
             order by r.seq desc limit 1) r on true
          where (r.raised_for, r.maintenance_job_id) is distinct from (l.renewal_raised_for, l.renewal_job_id)
          union all
          select 'license decision ' || d.decision_id || ' has no projection'
          from erp.maintenance_license_decision d
          where not exists (select 1 from erp.maintenance_license l where l.maintenance_license_id = d.maintenance_license_id)
          union all
          select 'license ' || d.maintenance_license_id || ' raised job ' || d.maintenance_job_id || ' that is not its renewal'
          from erp.maintenance_license_decision d
          join erp.maintenance_job j on j.maintenance_job_id = d.maintenance_job_id
          join erp.maintenance_job_decision r on r.decision_id = j.reported_decision_id
          where d.kind = 'license_renewal_raised'
            and ((r.facility_id, r.actor_id) is distinct from (d.facility_id, d.set_by) or r.decided_at <> d.decided_at)`,
  },
  {
    id: 'maintenance-assets-match-their-decisions',
    title: 'every asset equals its latest decision, and every job about an asset was reported where the asset then stood',
    because:
      'I-8 and ADR-0113: the reads list an asset from its projection, so one that drifted from its ' +
      'decisions would be shown where nobody put it. These are the rules no key states: the asset is ' +
      'its latest decision whole, with the code and kind of its first; and a job about it was reported ' +
      'at the facility its decision then in force kept it, active, by the link\'s own report. Asked of the ' +
      'seed and again after the probes.',
    sql: `select 'asset ' || a.maintenance_asset_id || ' is not its latest decision' as violation
          from erp.maintenance_asset a
          join erp.maintenance_asset_decision d on d.decision_id = a.as_of_decision_id
          where (d.facility_id, d.asset_kind, d.code, d.name, d.plate_number, d.make_model, d.serial_number,
                 d.in_service_on, d.driver_id, d.status)
                is distinct from (a.facility_id, a.asset_kind, a.code, a.name, a.plate_number, a.make_model,
                                  a.serial_number, a.in_service_on, a.driver_id, a.status)
             or exists (select 1 from erp.maintenance_asset_decision x
                         where x.maintenance_asset_id = a.maintenance_asset_id and x.seq > d.seq)
          union all
          select 'asset ' || d.maintenance_asset_id || ' changed its code or kind'
          from erp.maintenance_asset_decision d
          join erp.maintenance_asset a on a.maintenance_asset_id = d.maintenance_asset_id
          where (d.code, d.asset_kind) is distinct from (a.code, a.asset_kind)
          union all
          select 'asset decision ' || d.decision_id || ' has no projection'
          from erp.maintenance_asset_decision d
          where not exists (select 1 from erp.maintenance_asset a where a.maintenance_asset_id = d.maintenance_asset_id)
          union all
          select 'job ' || ja.maintenance_job_id || ' is about an asset not kept where it was reported'
          from erp.maintenance_job_asset ja
          join erp.maintenance_job j on j.maintenance_job_id = ja.maintenance_job_id
          join erp.maintenance_asset_decision d on d.decision_id = ja.asset_decision_id
          where ja.reported_decision_id <> j.reported_decision_id
             or d.facility_id <> j.facility_id or d.status <> 'active'
             or exists (select 1 from erp.maintenance_asset_decision x
                         where x.maintenance_asset_id = d.maintenance_asset_id and x.seq > d.seq
                           and x.recorded_at < (select r.recorded_at from erp.maintenance_job_decision r
                                                 where r.decision_id = j.reported_decision_id))`,
  },
  {
    id: 'maintenance-bills-hold-together',
    title: 'every contractor bill is at its job\'s facility, and no contractor has two standing bills of one number',
    because:
      'ADR-0115 §3: 0107 refuses a second standing bill of one number under that number\'s lock, which no ' +
      'key states, since a voided bill frees its number; and a bill is kept at its job\'s facility, which ' +
      'its reads are gated on. Asked of the seed and again after the probes.',
    sql: `select 'bill ' || b.bill_id || ' is not at its job''s facility' as violation
          from erp.maintenance_contractor_bill b
          join erp.maintenance_job j on j.maintenance_job_id = b.maintenance_job_id
          where b.facility_id <> j.facility_id
          union all
          select 'contractor ' || b.supplier_id || ' has ' || count(*) || ' standing bills numbered ' || b.number_key
          from erp.maintenance_contractor_bill b
          where not exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id)
          group by b.supplier_id, b.number_key
          having count(*) > 1`,
  },
  {
    id: 'maintenance-job-parts-match-their-stock',
    title: 'every part issued to a job is one stock adjustment out at the job\'s facility, never a reversal\'s',
    because:
      'ADR-0114 (owner, Q5): a spare part is ordinary stock, and using one on a job takes it out of the ' +
      'facility\'s own stock. 0106 posts it through 0020\'s seam as an adjustment, every line out; a link ' +
      'to a decision of another kind, with a line in, or at another facility than its job would count a ' +
      'part the stock never gave. Asked of the seed and again after the probes.',
    sql: `select 'part ' || p.stock_decision_id || ' is not an adjustment at its job''s facility' as violation
          from erp.maintenance_job_part p
          join erp.stock_decision d on d.decision_id = p.stock_decision_id
          join erp.maintenance_job j on j.maintenance_job_id = p.maintenance_job_id
          where d.kind <> 'adjustment' or d.facility_id <> j.facility_id or p.facility_id <> j.facility_id
          union all
          select 'part ' || l.decision_id || ' line ' || l.line_no || ' goes in'
          from erp.maintenance_job_part p
          join erp.stock_ledger l on l.decision_id = p.stock_decision_id
          where l.direction <> 'out'
          union all
          select 'part ' || p.stock_decision_id || ' has no line'
          from erp.maintenance_job_part p
          where not exists (select 1 from erp.stock_ledger l where l.decision_id = p.stock_decision_id)`,
  },
  {
    id: 'lazywait-matches-its-decisions',
    title: 'every Lazywait connection and branch equals its latest decision, every credential is its connection\'s, and every pull is its connection\'s',
    because:
      'I-8 and ADR-0120: the pull acts as the connection\'s actor and imports a Lazywait branch as the ' +
      'branch of ours its projection names, so a projection that drifted from its decisions would put ' +
      'sales at a branch nobody matched, under a name nobody connected. A credential kept after its ' +
      'connection was replaced or ended would keep a live key for nothing. An imported pull names an ' +
      'import made as by its connection\'s actor, of the day it pulled. Asked of the seed and again ' +
      'after the probes.',
    sql: `select 'connection of brand ' || c.brand_id || ' is not its latest decision' as violation
          from erp.lazywait_connection c
          join erp.lazywait_connection_decision d on d.decision_id = c.as_of_decision_id
          where d.kind is distinct from c.status or d.client_id is distinct from c.client_id
             or exists (select 1 from erp.lazywait_connection_decision x where x.brand_id = c.brand_id and x.seq > d.seq)
             or not exists (select 1 from erp.lazywait_connection_decision x
                             where x.brand_id = c.brand_id and x.kind = 'connected'
                               and x.actor_id = c.connected_by and x.decided_at = c.connected_at
                               and not exists (select 1 from erp.lazywait_connection_decision y
                                                where y.brand_id = c.brand_id and y.kind = 'connected' and y.seq > x.seq))
          union all
          select 'connection decision ' || d.decision_id || ' has no projection'
          from erp.lazywait_connection_decision d
          where not exists (select 1 from erp.lazywait_connection c where c.brand_id = d.brand_id)
          union all
          select 'credential of brand ' || k.brand_id || ' outlives its connection'
          from erp.lazywait_credential k
          left join erp.lazywait_connection c on c.brand_id = k.brand_id
          where c.status is distinct from 'connected' or c.as_of_decision_id <> k.connection_decision_id
          union all
          select 'Lazywait branch ' || b.lazywait_branch_id || ' is not its latest decision'
          from erp.lazywait_branch b
          join erp.lazywait_branch_decision d on d.decision_id = b.as_of_decision_id
          where (d.name_en, d.name_ar, d.facility_id) is distinct from (b.name_en, b.name_ar, b.facility_id)
             or exists (select 1 from erp.lazywait_branch_decision x
                         where x.brand_id = b.brand_id and x.lazywait_branch_id = b.lazywait_branch_id and x.seq > d.seq)
          union all
          select 'Lazywait branch decision ' || d.decision_id || ' has no projection'
          from erp.lazywait_branch_decision d
          where not exists (select 1 from erp.lazywait_branch b
                             where b.brand_id = d.brand_id and b.lazywait_branch_id = d.lazywait_branch_id)
          union all
          select 'Lazywait branch ' || b.lazywait_branch_id || ' is matched to something not a branch of its brand'
          from erp.lazywait_branch b
          join erp.facility f on f.facility_id = b.facility_id
          where f.facility_type <> 'branch' or erp.facility_brand(f) <> b.brand_id
          union all
          select 'pull ' || p.pull_id || ' is not its connection''s'
          from erp.lazywait_pull_log p
          join erp.lazywait_connection_decision d on d.decision_id = p.connection_decision_id
          where d.kind <> 'connected' or d.actor_id <> p.actor_id
          union all
          select 'pull ' || p.pull_id || ' names an import not of its day, or not by its actor'
          from erp.lazywait_pull_log p
          join erp.till_sales_import_decision i on i.decision_id = p.import_decision_id
          where i.actor_id <> p.actor_id or i.brand_id <> p.brand_id
             or (i.first_day, i.last_day) is distinct from (p.sales_day, p.sales_day)
             or i.amounts_vat_bp <> 0`,
  },
  {
    id: 'lazywait-staff-holds-together',
    title: 'every Lazywait staff line made the identity decision it names, as by its sync\'s actor, and every link was made by a line of its sync',
    because:
      'ADR-0121: a staff sync adds, switches off and switches on people only through 0011\'s own routes, as ' +
      'by whoever connected Lazywait, so a line naming a decision it did not make, or a decision of another ' +
      'kind, person or actor, would credit the sync with a change somebody else made — and the switch-on ' +
      'rule reads those lines to tell a sync\'s switch-off from an administrator\'s. A link with no line ' +
      'of its sync was made by nothing the log records. Asked of the seed and again after the probes.',
    sql: `select 'staff line ' || l.sync_id || '/' || l.line_no || ' does not match its identity decision' as violation
          from erp.lazywait_staff_line_log l
          join erp.lazywait_staff_sync_log s on s.sync_id = l.sync_id
          left join erp.identity_decision d on d.decision_id = l.identity_decision_id
          where l.outcome in ('added', 'switched_off', 'switched_on')
            and (d.decision_id is null or d.subject_person_id <> l.person_id or d.actor_id <> s.actor_id
                 or (d.kind, d.status) is distinct from (case l.outcome when 'added' then 'person_created'
                                                         else 'status_changed' end,
                                                         case l.outcome when 'switched_off' then 'suspended'
                                                         else 'active' end))
          union all
          select 'staff sync ' || s.sync_id || ' is not its connection''s'
          from erp.lazywait_staff_sync_log s
          join erp.lazywait_connection_decision d on d.decision_id = s.connection_decision_id
          where d.kind <> 'connected' or d.actor_id <> s.actor_id
          union all
          select 'failed staff sync ' || s.sync_id || ' has lines'
          from erp.lazywait_staff_sync_log s
          where s.outcome = 'failed' and exists (select 1 from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id)
          union all
          select 'Lazywait employee ' || e.lazywait_employee_id || ' was linked by no line of its sync'
          from erp.lazywait_employee e
          where not exists (select 1 from erp.lazywait_staff_line_log l
                             where l.sync_id = e.as_of_sync_id and l.lazywait_employee_id = e.lazywait_employee_id
                               and l.person_id = e.person_id and l.outcome in ('added', 'linked'))`,
  },
  {
    id: 'lazywait-suppliers-hold-together',
    title: 'every Lazywait supplier line made the supplier decision it names, as by its sync\'s actor, and every link was made by a line of its sync',
    because:
      'ADR-0140: a supplier sync adds, retires and reinstates suppliers only through 0016\'s own routes, as ' +
      'by whoever connected Lazywait, so a line naming a decision it did not make, or a decision of another ' +
      'kind, supplier or actor, would credit the sync with a change somebody else made — and the reinstate ' +
      'rule reads those lines to tell a sync\'s retirement from a person\'s. A link with no line of its ' +
      'sync was made by nothing the log records. Asked of the seed and again after the probes.',
    sql: `select 'supplier line ' || l.sync_id || '/' || l.line_no || ' does not match its supplier decision' as violation
          from erp.lazywait_supplier_line_log l
          join erp.lazywait_supplier_sync_log s on s.sync_id = l.sync_id
          left join erp.supplier_decision d on d.decision_id = l.supplier_decision_id
          where l.outcome in ('added', 'retired', 'reinstated')
            and (d.decision_id is null or d.supplier_id <> l.supplier_id or d.actor_id <> s.actor_id
                 or (d.kind, d.status) is distinct from (case l.outcome when 'added' then 'supplier_created'
                                                         else 'supplier_status_changed' end,
                                                         case l.outcome when 'retired' then 'retired'
                                                         else 'active' end))
          union all
          select 'supplier sync ' || s.sync_id || ' is not its connection''s'
          from erp.lazywait_supplier_sync_log s
          join erp.lazywait_connection_decision d on d.decision_id = s.connection_decision_id
          where d.kind <> 'connected' or d.actor_id <> s.actor_id
          union all
          select 'failed supplier sync ' || s.sync_id || ' has lines'
          from erp.lazywait_supplier_sync_log s
          where s.outcome = 'failed' and exists (select 1 from erp.lazywait_supplier_line_log l where l.sync_id = s.sync_id)
          union all
          select 'Lazywait supplier ' || e.lazywait_supplier_id || ' was linked by no line of its sync'
          from erp.lazywait_supplier e
          where not exists (select 1 from erp.lazywait_supplier_line_log l
                             where l.sync_id = e.as_of_sync_id and l.lazywait_supplier_id = e.lazywait_supplier_id
                               and l.supplier_id = e.supplier_id and l.outcome in ('added', 'linked'))`,
  },
  {
    id: 'lazywait-raw-materials-hold-together',
    title: 'every Lazywait raw material is as its latest sync line left it, and every review follows the one before and made what it names',
    because:
      'ADR-0141: the review list is what Lazywait last listed, so a row its lines do not explain was changed ' +
      'by nothing the log records. A review adds an item only through 0012\'s own route, as by the reviewer, ' +
      'and links only an item of its brand; a decision that names another item, another actor or another ' +
      'brand\'s would credit the review with what somebody else made. Each review follows the one before: ' +
      'only a reviewed raw material is reopened, and only a waiting one is reviewed. Asked of the seed and ' +
      'again after the probes.',
    sql: `select 'Lazywait raw material ' || m.lazywait_raw_material_id || ' is not as its latest line left it' as violation
          from erp.lazywait_raw_material m
          left join lateral (select l.* from erp.lazywait_raw_material_line_log l
                               join erp.lazywait_raw_material_sync_log s on s.sync_id = l.sync_id
                              where l.brand_id = m.brand_id and l.lazywait_raw_material_id = m.lazywait_raw_material_id
                              order by s.seq desc, l.line_no desc limit 1) l on true
          where l.sync_id is null or l.sync_id <> m.as_of_sync_id
             or (l.name_en, l.name_ar, l.unit_name, l.outcome <> 'gone')
                is distinct from (m.name_en, m.name_ar, m.unit_name, m.listed)
          union all
          select 'raw-material sync ' || s.sync_id || ' is not its connection''s'
          from erp.lazywait_raw_material_sync_log s
          join erp.lazywait_connection_decision d on d.decision_id = s.connection_decision_id
          where d.kind <> 'connected' or d.actor_id <> s.actor_id
          union all
          select 'failed raw-material sync ' || s.sync_id || ' has lines'
          from erp.lazywait_raw_material_sync_log s
          where s.outcome = 'failed'
            and exists (select 1 from erp.lazywait_raw_material_line_log l where l.sync_id = s.sync_id)
          union all
          select 'review ' || d.decision_id || ' does not follow the one before it'
          from erp.lazywait_raw_material_decision d
          left join lateral (select p.outcome from erp.lazywait_raw_material_decision p
                              where p.brand_id = d.brand_id and p.lazywait_raw_material_id = d.lazywait_raw_material_id
                                and p.seq < d.seq order by p.seq desc limit 1) p on true
          where (d.outcome = 'reopened') is distinct from (p.outcome is not null and p.outcome <> 'reopened')
          union all
          select 'review ' || d.decision_id || ' names an item it did not make or another brand''s'
          from erp.lazywait_raw_material_decision d
          join erp.item i on i.item_id = d.item_id
          left join erp.item_decision c on c.decision_id = d.item_decision_id
          left join erp.item_unit u on u.item_unit_id = d.pack_item_unit_id
          where i.brand_id <> d.brand_id
             or (d.outcome = 'added'
                 and (c.decision_id is null or c.kind <> 'item_created' or c.item_id <> d.item_id
                      or c.actor_id <> d.actor_id
                      or (d.pack_item_unit_id is not null and (u.item_unit_id is null or u.item_id <> d.item_id))))`,
  },
  {
    id: 'lazywait-menu-holds-together',
    title: 'every Lazywait menu item is as its latest sync line left it, and is the till product of its code',
    because:
      'ADR-0146: the menu list is what Lazywait last listed, so a row its lines do not explain was changed ' +
      'by nothing the log records; and a menu item is the till product of its own code, so its price is ' +
      'shown beside the product a sale of it counts against. A failed sync made nothing. Asked of the seed ' +
      'and again after the probes.',
    sql: `select 'Lazywait menu item ' || m.menu_item_id || ' is not as its latest line left it' as violation
          from erp.lazywait_menu_item m
          left join lateral (select l.* from erp.lazywait_menu_line_log l
                               join erp.lazywait_menu_sync_log s on s.sync_id = l.sync_id
                              where l.brand_id = m.brand_id and l.menu_item_id = m.menu_item_id
                              order by s.seq desc, l.line_no desc limit 1) l on true
          where l.sync_id is null or l.sync_id <> m.as_of_sync_id
             or (l.name_en, l.name_ar, l.category_name, l.price_minor)
                is distinct from (m.name_en, m.name_ar, m.category_name, m.price_minor)
          union all
          select 'Lazywait menu item ' || m.menu_item_id || ' is not the till product of its code'
          from erp.lazywait_menu_item m
          join erp.till_product p on p.till_product_id = m.till_product_id
          where lower(p.code) <> lower(m.menu_item_id) or p.brand_id <> m.brand_id
          union all
          select 'menu sync ' || s.sync_id || ' is not its connection''s'
          from erp.lazywait_menu_sync_log s
          join erp.lazywait_connection_decision d on d.decision_id = s.connection_decision_id
          where d.kind <> 'connected' or d.actor_id <> s.actor_id
          union all
          select 'failed menu sync ' || s.sync_id || ' has lines or products'
          from erp.lazywait_menu_sync_log s
          where s.outcome = 'failed'
            and (exists (select 1 from erp.lazywait_menu_line_log l where l.sync_id = s.sync_id)
                 or exists (select 1 from erp.till_product p where p.first_menu_sync_id = s.sync_id))`,
  },
  {
    id: 'branch-closings-match-their-decisions',
    title: 'every closing time equals the latest decision about it, at a branch, and no change moved the day the branch was in',
    because:
      'Q-06, ADR-0080: a branch\'s business day ends at its closing time, and every stock movement there ' +
      'is dated by the closing time in force at its moment. A projection that drifted from its log would ' +
      'tell a branch it is in a day the ledger does not date by. Each decision is in force from its ' +
      'effective_at; one made where the old and the new time gave different days would let a later ' +
      'moment fall in an earlier day, so it is refused, and this finds one that got past. Asked of the ' +
      'seed and again after the probes.',
    sql: `select 'closing time at ' || c.facility_id as violation
          from erp.branch_closing c
          left join erp.branch_closing_decision d on d.decision_id = c.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.closing) is distinct from (c.facility_id, c.closing)
             or exists (select 1 from erp.branch_closing_decision l
                        where l.facility_id = c.facility_id and (l.seq > d.seq or l.effective_at > d.effective_at))
          union all
          select 'decision ' || d.decision_id || ' names no closing time'
          from erp.branch_closing_decision d
          where not exists (select 1 from erp.branch_closing c where c.facility_id = d.facility_id)
          union all
          select 'decision ' || d.decision_id || ' is at ' || f.code || ', a ' || f.facility_type
          from erp.branch_closing_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type <> 'branch'
          union all
          select 'decision ' || d.decision_id || ' moved ' || f.code || ' from day '
                 || erp.branch_day_for(d.effective_at, f.tz_name, p.closing) || ' to '
                 || erp.branch_day_for(d.effective_at, f.tz_name, d.closing)
          from erp.branch_closing_decision d
          join erp.facility f on f.facility_id = d.facility_id
          join lateral (select x.closing from erp.branch_closing_decision x
                         where x.facility_id = d.facility_id and x.effective_at < d.effective_at
                         order by x.effective_at desc limit 1) p on true
          where erp.branch_day_for(d.effective_at, f.tz_name, p.closing)
                <> erp.branch_day_for(d.effective_at, f.tz_name, d.closing)`,
  },
  {
    id: 'till-deductions-match-their-decisions',
    title: 'every branch\'s till sales switch equals the latest decision about it, at a branch',
    because:
      'W3-F, ADR-0039 S4, ADR-0080 step 4: till sales come off a branch\'s stock only from the day its ' +
      'switch says. A projection that drifted from its log would take stock nobody switched on, or leave ' +
      'it where somebody did. Asked of the seed and again after the probes.',
    sql: `select 'switch at ' || t.facility_id as violation
          from erp.till_deduction t
          left join erp.till_deduction_decision d on d.decision_id = t.as_of_decision_id and d.facility_id = t.facility_id
          where d.decision_id is null
             or t.starts_on is distinct from (case when d.kind = 'deduction_started' then d.starts_on end)
             or exists (select 1 from erp.till_deduction_decision l
                        where l.facility_id = t.facility_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no switch'
          from erp.till_deduction_decision d
          where not exists (select 1 from erp.till_deduction t where t.facility_id = d.facility_id)
          union all
          select 'decision ' || d.decision_id || ' is at ' || f.code || ', a ' || f.facility_type
          from erp.till_deduction_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type <> 'branch'`,
  },
  {
    id: 'till-sales-match-their-stock',
    title: 'every till sale is bound to the import of its branch and day, at that branch, under the id worked out from them',
    because:
      'W3-F, ADR-0080 step 4: a till sale is posted only by 0076\'s trigger when a branch\'s day is ' +
      'imported, under an id worked out from the import, branch and day. A till sale with no binding was ' +
      'posted around the import, and a binding naming anything but a till sale at its branch would let a ' +
      're-import correct against stock it never took. What each import takes is worked out against the ' +
      'mapping in force when it was imported; a mapping set later for an earlier day is the next closing ' +
      'count\'s to correct, so the quantities are pgTAP 760\'s to hold, not this check\'s. Asked again ' +
      'after the probes.',
    sql: `select 'till sale ' || d.decision_id || ' has no binding' as violation
          from erp.stock_decision d
          where d.kind = 'till_sale'
            and not exists (select 1 from erp.till_sale_stock s
                            where s.decision_id = d.decision_id and s.branch_id = d.facility_id
                              and s.decision_id = erp.till_sale_stock_id(s.import_decision_id, s.branch_id, s.sale_day))
          union all
          select 'binding ' || s.decision_id || ' names a ' || coalesce(d.kind, 'missing decision')
          from erp.till_sale_stock s left join erp.stock_decision d on d.decision_id = s.decision_id
          where d.kind is distinct from 'till_sale' or d.facility_id <> s.branch_id`,
  },
  {
    id: 'branch-closing-counts-match-their-stock',
    title: 'every closing count is a count at a branch, dated at the moment its day closed by the closing time then, one per day',
    because:
      'W3-A, ADR-0080 step 2: a closing count closes the last day the branch closed, within six hours, ' +
      'posted at that closing moment so the late-count rule counts the book as it stood then. A log ' +
      'row whose count was dated otherwise would let usage between two counts read a day by a count ' +
      'that did not close it. Asked of the seed and again after the probes.',
    sql: `select 'closing count ' || c.decision_id || ' at ' || f.code || ' for ' || c.business_day as violation
          from erp.branch_closing_count_log c
          join erp.facility f on f.facility_id = c.facility_id
          join erp.stock_decision d on d.decision_id = c.decision_id
          where f.facility_type <> 'branch'
             or d.kind <> 'count'
             or (d.facility_id, d.occurred_at, d.business_date) is distinct from (c.facility_id, c.closes_at, c.business_day)
             or erp.branch_closing_at(c.facility_id, c.closes_at) is null
             or c.closes_at <> erp.branch_day_closes_at(c.business_day, f.tz_name, erp.branch_closing_at(c.facility_id, c.closes_at))
             or d.recorded_at > c.closes_at + erp.branch_closing_count_window() + interval '1 minute'`,
  },
  {
    id: 'branch-waste-has-its-photos',
    title: 'every waste or damage at a branch younger than 90 days has one to three photos, numbered from 1; every photo is of one',
    because:
      'W3-B, ADR-0080 step 2b: a write-off at a branch is recorded only with its photo, in one transaction, ' +
      'by 0072\'s route; 0070\'s route refuses one without. A write-off with no photo means a way in that ' +
      'skipped the rule; a photo of anything else means one kept against the wrong decision. Past 90 days ' +
      'the owner may purge them (ADR-0054 P4). Asked of the seed and again after the probes.',
    sql: `select 'stock decision ' || d.decision_id || ' (' || d.kind || ' at ' || f.code || ') has '
                 || count(p.seq) || ' photos' as violation
          from erp.stock_decision d
          join erp.facility f on f.facility_id = d.facility_id
          left join erp.branch_waste_photo p on p.decision_id = d.decision_id
          where f.facility_type = 'branch' and d.kind in ('waste', 'damage')
            and d.recorded_at > now() - interval '90 days'
          group by d.decision_id, d.kind, f.code
          having count(p.seq) not between 1 and 3 or coalesce(max(p.seq), 0) <> count(p.seq)
          union all
          select 'photo ' || p.seq || ' of ' || p.decision_id || ' is not of a waste or damage at a branch'
          from erp.branch_waste_photo p
          join erp.stock_decision d on d.decision_id = p.decision_id
          join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type <> 'branch' or d.kind not in ('waste', 'damage')`,
  },
  {
    id: 'branch-transfers-match-their-stock',
    title: 'every transfer stock decision is its transfer\'s, and what arrived and what went back add up to what was sent',
    because:
      'W3-C, ADR-0080 step 2c: what a receiving branch did not get goes back to the sender. A transfer ' +
      'is a transfer_out at the sender, and once ended, a transfer_in at the receiver and a ' +
      'transfer_back at the sender that together hold, pack for pack, exactly what was sent; a ' +
      'cancellation sends everything back. Keys bind each decision to its kind and branch; these are ' +
      'the sums no key states. A transfer kind with no transfer means a way in that skipped 0073\'s ' +
      'routes; what arrives carries the earliest expiry its sending took. Asked again after the probes.',
    sql: `select 'stock decision ' || d.decision_id || ' is a ' || d.kind || ' of no transfer' as violation
          from erp.stock_decision d
          where (d.kind = 'transfer_out' and not exists (select 1 from erp.branch_transfer t where t.transfer_id = d.decision_id))
             or (d.kind = 'transfer_in' and not exists (select 1 from erp.branch_transfer_outcome o where o.in_decision_id = d.decision_id))
             or (d.kind = 'transfer_back' and not exists (select 1 from erp.branch_transfer_outcome o where o.back_decision_id = d.decision_id))
          union all
          select 'transfer ' || o.transfer_id || ' line ' || e.line_no || ': sent ' || e.quantity || ', arrived '
                 || coalesce(i.quantity, 0) || ', went back ' || coalesce(b.quantity, 0)
          from erp.branch_transfer_outcome o
          join erp.stock_ledger e on e.decision_id = o.transfer_id
          left join erp.stock_ledger i on i.decision_id = o.in_decision_id and i.item_unit_id = e.item_unit_id
          left join erp.stock_ledger b on b.decision_id = o.back_decision_id and b.item_unit_id = e.item_unit_id
          where coalesce(i.quantity, 0) + coalesce(b.quantity, 0) <> e.quantity
             or (o.kind = 'cancelled' and i.entry_id is not null)
          union all
          select 'transfer ' || o.transfer_id || ' moved a pack it did not send'
          from erp.branch_transfer_outcome o
          join erp.stock_ledger x on x.decision_id in (o.in_decision_id, o.back_decision_id)
          where not exists (select 1 from erp.stock_ledger e where e.decision_id = o.transfer_id and e.item_unit_id = x.item_unit_id)
          union all
          select 'lot ' || l.code || ' arrived by transfer expiring ' || coalesce(l.expires_on::text, 'never')
                 || ', not its sending''s earliest'
          from erp.stock_lot l
          join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id and e.kind = 'transfer_in'
          join erp.branch_transfer_outcome o on o.in_decision_id = e.decision_id
          where l.expires_on is distinct from (select min(s.expires_on) from erp.stock_lot_ledger x
                                                join erp.stock_lot s on s.lot_id = x.lot_id
                                               where x.decision_id = o.transfer_id and x.item_id = e.item_id
                                                 and x.direction = 'out')`,
  },
  {
    id: 'branch-deliveries-match-their-receipts',
    title: 'every delivery into a branch is its receipt\'s, holds what arrived usable, and goes with its receipt',
    because:
      'ADR-0080 step 3a: when a branch records a branch order\'s receipt, what arrived usable — each ' +
      'line sent less short less damaged — goes into its stock as a delivery_in under the id worked ' +
      'out from the receipt\'s, so usage between two counts counts what came in. A delivery with no ' +
      'receipt means a way in that skipped 0074\'s route; a receipt at a branch that held stock when ' +
      'it was recorded and brought something usable has its delivery; a reversal of the receipt ' +
      'reverses the delivery, and a delivery is reversed by nothing else. What arrives carries the ' +
      'earliest expiry its dispatch took. No table binds them, so these are the sums no key states. ' +
      'Asked again after the probes.',
    sql: `with receipt as (
            select r.decision_id, r.branch_order_id, r.branch_id, r.recorded_at,
                   erp.branch_delivery_id(r.decision_id) as delivery_id,
                   (select x.stock_decision_id from erp.branch_order_decision x
                     where x.branch_order_id = r.branch_order_id and x.kind = 'order_dispatched' and x.seq < r.seq
                     order by x.seq desc limit 1) as dispatch_id
            from erp.branch_order_decision r
            where r.kind = 'order_received'
          ),
          usable as (
            select rc.decision_id, l.item_unit_id, trim_scale(l.quantity - l.short_quantity - l.damaged_quantity) as quantity
            from receipt rc
            join erp.branch_order_receipt_line l on l.decision_id = rc.decision_id
            where l.quantity - l.short_quantity - l.damaged_quantity > 0
          )
          select 'stock decision ' || d.decision_id || ' is a delivery of no receipt' as violation
          from erp.stock_decision d
          where d.kind = 'delivery_in'
            and not exists (select 1 from receipt rc where rc.delivery_id = d.decision_id and rc.branch_id = d.facility_id)
          union all
          select 'receipt ' || rc.decision_id || ' at a branch holding stock brought something usable and put nothing in'
          from receipt rc
          where exists (select 1 from usable u where u.decision_id = rc.decision_id)
            and erp.branch_closing_at(rc.branch_id, rc.recorded_at) is not null
            and not exists (select 1 from erp.stock_decision d where d.decision_id = rc.delivery_id)
          union all
          select 'delivery of receipt ' || rc.decision_id || ' does not hold what arrived usable'
          from receipt rc
          join erp.stock_decision d on d.decision_id = rc.delivery_id
          where exists (
            (select u.item_unit_id, u.quantity from usable u where u.decision_id = rc.decision_id
             except
             select e.item_unit_id, e.quantity from erp.stock_ledger e where e.decision_id = d.decision_id and e.direction = 'in')
            union all
            (select e.item_unit_id, e.quantity from erp.stock_ledger e where e.decision_id = d.decision_id
             except
             select u.item_unit_id, u.quantity from usable u where u.decision_id = rc.decision_id))
          union all
          select 'receipt reversal ' || v.decision_id || ' does not reverse the delivery of ' || v.reverses_decision_id
          from erp.branch_order_decision v
          where v.kind = 'receipt_reversed'
            and (exists (select 1 from erp.stock_decision d where d.decision_id = erp.branch_delivery_id(v.reverses_decision_id))
                 <> exists (select 1 from erp.stock_decision s
                             where s.decision_id = erp.branch_delivery_id(v.decision_id) and s.kind = 'reversal'
                               and s.reverses_decision_id = erp.branch_delivery_id(v.reverses_decision_id)))
          union all
          select 'reversal ' || s.decision_id || ' of a delivery is not its receipt''s reversal'
          from erp.stock_decision s
          join erp.stock_decision d on d.decision_id = s.reverses_decision_id and d.kind = 'delivery_in'
          where not exists (select 1 from erp.branch_order_decision v
                             where v.kind = 'receipt_reversed' and erp.branch_delivery_id(v.decision_id) = s.decision_id
                               and erp.branch_delivery_id(v.reverses_decision_id) = d.decision_id)
          union all
          select 'lot ' || l.code || ' arrived by branch order expiring ' || coalesce(l.expires_on::text, 'never')
                 || ', not its dispatch''s earliest'
          from erp.stock_lot l
          join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id and e.kind = 'delivery_in'
          join receipt rc on rc.delivery_id = e.decision_id
          where l.expires_on is distinct from (select min(s.expires_on) from erp.stock_lot_ledger x
                                                join erp.stock_lot s on s.lot_id = x.lot_id
                                               where x.decision_id = rc.dispatch_id and x.item_id = e.item_id
                                                 and x.direction = 'out')`,
  },
  {
    id: 'stock-balances-match-their-ledger',
    title: 'every stock balance equals its ledger, and none went below zero unless overridden',
    because:
      'I-8 and ledger-primitives: the ledger is the master and a balance its sum, so each ' +
      'balance must EQUAL the sum of its entries, be stamped with the latest decision that ' +
      'touched it, and carry the moment of its latest count; every facility and item with an ' +
      'entry or a count line has one. The warehouse kept the counter as the master and the ' +
      'movements as its side effect, and they drifted. And D1: replayed in the order the ' +
      'decisions were applied (seq, drawn under the balance lock), no decision took an item ' +
      'below zero without an override, and none recorded an override it did not need.',
    sql: `with sums as (
            select e.facility_id, e.item_id,
                   sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end) as total
            from erp.stock_ledger e group by e.facility_id, e.item_id
          ),
          counted as (
            select c.facility_id, c.item_id, max(c.occurred_at) as last
            from erp.stock_count_log c group by c.facility_id, c.item_id
          ),
          touched as (
            select e.facility_id, e.item_id, e.decision_id from erp.stock_ledger e
            union
            select c.facility_id, c.item_id, c.decision_id from erp.stock_count_log c
          ),
          latest as (
            select distinct on (t.facility_id, t.item_id) t.facility_id, t.item_id, t.decision_id
            from touched t join erp.stock_decision d on d.decision_id = t.decision_id
            order by t.facility_id, t.item_id, d.seq desc
          ),
          deltas as (
            select e.facility_id, e.item_id, d.decision_id, d.seq, d.kind, d.override_reason,
                   sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end) as delta
            from erp.stock_ledger e join erp.stock_decision d on d.decision_id = e.decision_id
            group by e.facility_id, e.item_id, d.decision_id, d.seq, d.kind, d.override_reason
          ),
          running as (
            select x.*, sum(x.delta) over (partition by x.facility_id, x.item_id order by x.seq) as after
            from deltas x
          )
          select 'balance ' || b.facility_id || '/' || b.item_id || ' is ' || b.on_hand
                 || ', its entries sum to ' || coalesce(s.total, 0) as violation
          from erp.stock_balance b
          left join sums s on s.facility_id = b.facility_id and s.item_id = b.item_id
          where b.on_hand <> coalesce(s.total, 0)
          union all
          select 'balance ' || b.facility_id || '/' || b.item_id || ' is stamped ' || b.as_of_decision_id
                 || ', not the latest decision about it, ' || coalesce(l.decision_id::text, 'none')
          from erp.stock_balance b
          left join latest l on l.facility_id = b.facility_id and l.item_id = b.item_id
          where l.decision_id is distinct from b.as_of_decision_id
          union all
          select 'balance ' || b.facility_id || '/' || b.item_id || ' was last counted at '
                 || coalesce(b.last_counted_at::text, 'never') || ', its counts say ' || coalesce(c.last::text, 'never')
          from erp.stock_balance b
          left join counted c on c.facility_id = b.facility_id and c.item_id = b.item_id
          where b.last_counted_at is distinct from c.last
          union all
          select 'no balance for ' || t.facility_id || '/' || t.item_id
          from (select distinct facility_id, item_id from touched) t
          where not exists (select 1 from erp.stock_balance b
                             where b.facility_id = t.facility_id and b.item_id = t.item_id)
          union all
          select 'decision ' || r.decision_id || ' took ' || r.facility_id || '/' || r.item_id || ' to ' || r.after
                 || ' with no override'
          from running r
          where r.kind <> 'count' and r.override_reason is null and r.delta < 0 and r.after < 0
          union all
          select 'decision ' || d.decision_id || ' records an override it did not need'
          from erp.stock_decision d
          where d.override_reason is not null
            and not exists (select 1 from running r where r.decision_id = d.decision_id and r.delta < 0 and r.after < 0)`,
  },
  {
    id: 'stock-ledger-matches-its-decisions',
    title: 'every stock decision is dated by D3, has its lines, and a reversal mirrors its target',
    because:
      'D3 (ADR-0029): a warehouse\'s or a factory\'s business day is the calendar date of the ' +
      'moment in the facility\'s time zone; a branch\'s ends at its closing time, by the closing ' +
      'time in force at the moment (Q-06, ADR-0080), and an office holds no stock — a date stamped ' +
      'on an append-only ledger can never be corrected. A branch makes only counts, adjustments, ' +
      'write-offs and their reversals. Nothing is recorded at or before a count of the item made earlier, ' +
      'and a count never shares a moment with a movement, or it is counted twice. What a count ' +
      'posts is what it found less the book at its moment. A reversal ' +
      'undoes an adjustment or a write-off whole: one mirrored entry per entry, the same ' +
      'conversion and quantity, the other way (I-6, I-7). Foreign keys bind each entry to its ' +
      'decision\'s kind, facility and moment and a reversal to its target\'s; these are the ' +
      'rules no key can state.',
    sql: `select 'decision ' || d.decision_id || ': business day ' || d.business_date
                 || ' is not the date of ' || d.occurred_at || ' at ' || f.code as violation
          from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type in ('warehouse', 'factory')
            and d.business_date <> (d.occurred_at at time zone f.tz_name)::date
          union all
          select 'decision ' || d.decision_id || ': business day ' || d.business_date
                 || ' is not the day ' || d.occurred_at || ' falls in at ' || f.code || ' by its closing time'
          from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type = 'branch'
            and d.business_date is distinct from
                erp.branch_day_for(d.occurred_at, f.tz_name, erp.branch_closing_at(d.facility_id, d.occurred_at))
          union all
          select 'decision ' || d.decision_id || ' is a ' || d.kind || ' at branch ' || f.code
          from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type = 'branch'
            and d.kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal',
                               'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in', 'till_sale')
          union all
          select 'decision ' || d.decision_id || ' is a ' || d.kind || ' at ' || f.code || ', a ' || f.facility_type
          from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type <> 'branch' and d.kind in ('transfer_out', 'transfer_in', 'transfer_back', 'delivery_in', 'till_sale')
          union all
          select 'decision ' || d.decision_id || ' is at ' || f.code || ', a ' || f.facility_type
          from erp.stock_decision d join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type not in ('warehouse', 'factory', 'branch')
          union all
          select 'decision ' || d.decision_id || ' has no lines'
          from erp.stock_decision d
          where (d.kind <> 'count' and not exists (select 1 from erp.stock_ledger e where e.decision_id = d.decision_id))
             or (d.kind = 'count' and not exists (select 1 from erp.stock_count_log c where c.decision_id = d.decision_id))
          union all
          select 'reversal ' || d.decision_id || ' reverses a ' || t.kind
          from erp.stock_decision d join erp.stock_decision t on t.decision_id = d.reverses_decision_id
          where t.kind not in ('adjustment', 'waste', 'damage', 'expiry', 'receipt', 'dispatch', 'return', 'production',
                               'supplier_return', 'delivery_in')
          union all
          select 'reversal ' || d.decision_id || ' does not mirror ' || d.reverses_decision_id || ' whole'
          from erp.stock_decision d
          where d.kind = 'reversal'
            and ((select count(*) from erp.stock_ledger t where t.decision_id = d.reverses_decision_id)
                 <> (select count(*) from erp.stock_ledger r where r.decision_id = d.decision_id)
                 or exists (
                   select 1 from erp.stock_ledger r
                   left join erp.stock_ledger t on t.entry_id = r.reverses_entry_id
                   where r.decision_id = d.decision_id
                     and (t.entry_id is null or t.decision_id <> d.reverses_decision_id or t.direction = r.direction
                          or (t.item_id, t.item_unit_id, t.unit_key, t.factor, t.quantity, t.base_quantity)
                             is distinct from (r.item_id, r.item_unit_id, r.unit_key, r.factor, r.quantity, r.base_quantity))))
          union all
          select 'count ' || e.decision_id || ' posts ' || i.code || '''s variance in ' || e.unit_key
                 || ', not its base unit, or more than once'
          from erp.stock_ledger e join erp.item i on i.item_id = e.item_id
          where e.kind = 'count'
            and (e.unit_key <> i.base_unit_key
                 or exists (select 1 from erp.stock_ledger o
                             where o.decision_id = e.decision_id and o.item_id = e.item_id and o.line_no <> e.line_no))
          union all
          select 'decision ' || e.decision_id || ' is dated at or before the count ' || c.decision_id
                 || ' of the same item, recorded before it'
          from erp.stock_ledger e
          join erp.stock_decision d on d.decision_id = e.decision_id
          join erp.stock_count_log c on c.facility_id = e.facility_id and c.item_id = e.item_id
          join erp.stock_decision cd on cd.decision_id = c.decision_id
          where cd.seq < d.seq
            and (e.occurred_at <= c.occurred_at
                 or (cd.moment_stated and e.kind <> 'count'
                     and e.occurred_at < date_trunc('minute', c.occurred_at) + interval '1 minute'))
          union all
          select 'decision ' || c.decision_id || ' is dated at or before the count ' || p.decision_id
                 || ' of the same item, recorded before it'
          from erp.stock_count_log c
          join erp.stock_decision cd on cd.decision_id = c.decision_id
          join erp.stock_count_log p on p.facility_id = c.facility_id and p.item_id = c.item_id
          join erp.stock_decision pd on pd.decision_id = p.decision_id
          where pd.seq < cd.seq and c.occurred_at <= p.occurred_at
          union all
          -- What a count posted is what it found less the book as it stood at its moment,
          -- as known when it was recorded: every earlier decision's entries dated at or
          -- before it. A balance kept equal to its entries says nothing about this; a count
          -- that read a stale book would pass every other check (found in review).
          select 'count ' || k.decision_id || ' posted ' || coalesce(v.variance, 0) || ' for ' || k.item_id
                 || ', not what it found less the book at its moment'
          from (select c.decision_id, c.facility_id, c.item_id, c.occurred_at, sum(c.base_quantity) as found
                  from erp.stock_count_log c
                 group by c.decision_id, c.facility_id, c.item_id, c.occurred_at) k
          join erp.stock_decision kd on kd.decision_id = k.decision_id
          left join lateral (
            select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end) as variance
              from erp.stock_ledger e where e.decision_id = k.decision_id and e.item_id = k.item_id) v on true
          where k.found - coalesce((
                  select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                    from erp.stock_ledger e join erp.stock_decision d on d.decision_id = e.decision_id
                   where e.facility_id = k.facility_id and e.item_id = k.item_id
                     and d.seq < kd.seq and e.occurred_at <= k.occurred_at), 0)
                <> coalesce(v.variance, 0)
          union all
          -- A stated count holds its whole minute; a count made now, its instant.
          select 'count ' || c.decision_id || ' shares its moment with ' || e.decision_id
          from erp.stock_count_log c
          join erp.stock_decision cd on cd.decision_id = c.decision_id
          join erp.stock_ledger e on e.facility_id = c.facility_id and e.item_id = c.item_id and e.kind <> 'count'
                                  and (e.occurred_at = c.occurred_at
                                       or (cd.moment_stated
                                           and e.occurred_at >= date_trunc('minute', c.occurred_at)
                                           and e.occurred_at < date_trunc('minute', c.occurred_at) + interval '1 minute'))`,
  },
  {
    id: 'purchase-orders-match-their-decisions',
    title: 'every purchase order is what its raise recorded, in the state its latest decision put in force, decided by the rules',
    because:
      'I-8, ADR-0032: an order\'s facts must EQUAL its raise — supplier, number, day, VAT rate and ' +
      'amounts — and its state and stamp its latest decision. Its subtotal is its lines\' amounts, its ' +
      'VAT the rate on the subtotal rounded to the halala, its number its facility\'s code and business ' +
      'day, which is the date it was raised there. Each line orders a pack its supplier supplies. P3: an ' +
      'order approved when raised was within a limit set at its facility, before VAT; every other ' +
      'approval or rejection was by someone other than whoever raised it (PRC-004), of an order then ' +
      'pending. Approved by a limit or a person, an order\'s amounts are a commitment others read, so ' +
      'one that drifted from its record would be a commitment nobody made. A limit set by whoever ' +
      'raised the order does not approve it, and the log moves only forward, as the projection\'s guard does.',
    sql: `select 'order ' || o.number || ' does not equal its raise' as violation
          from erp.purchase_order o
          join erp.purchase_order_decision r on r.decision_id = o.raised_decision_id
          where (r.kind, r.purchase_order_id, r.facility_id, r.supplier_id, r.number, r.business_date, r.day_seq,
                 r.currency, r.vat_rate_bp, r.subtotal_minor, r.vat_minor, r.total_minor, r.actor_id)
                is distinct from
                ('order_raised', o.purchase_order_id, o.facility_id, o.supplier_id, o.number, o.business_date, o.day_seq,
                 o.currency, o.vat_rate_bp, o.subtotal_minor, o.vat_minor, o.total_minor, o.raised_by)
          union all
          select 'order ' || o.number || ' is not in the state of its latest decision'
          from erp.purchase_order o
          join erp.purchase_order_decision d on d.decision_id = o.as_of_decision_id
          where d.state <> o.state
             or exists (select 1 from erp.purchase_order_decision l
                         where l.purchase_order_id = o.purchase_order_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' is about no order at its facility'
          from erp.purchase_order_decision d
          where not exists (select 1 from erp.purchase_order o
                             where o.purchase_order_id = d.purchase_order_id and o.facility_id = d.facility_id)
          union all
          select 'order ' || o.number || '''s amounts are not its lines'''
          from erp.purchase_order o
          where o.subtotal_minor <> (select coalesce(sum(l.amount_minor), -1) from erp.purchase_order_line l
                                      where l.purchase_order_id = o.purchase_order_id)
             or o.vat_minor <> round(o.subtotal_minor::numeric * o.vat_rate_bp / 10000)
             or o.total_minor <> o.subtotal_minor + o.vat_minor
          union all
          select 'order ' || o.number || ' is not numbered by its facility and day'
          from erp.purchase_order o join erp.facility f on f.facility_id = o.facility_id
          where o.business_date <> (o.raised_at at time zone f.tz_name)::date
             or o.number <> f.code || '-PO-' || to_char(o.business_date, 'YYYYMMDD') || '-'
                             || lpad(o.day_seq::text, greatest(4, length(o.day_seq::text)), '0')
          union all
          select 'order ' || o.number || ' line ' || l.line_no || ' orders a pack its supplier does not supply'
          from erp.purchase_order o
          join erp.purchase_order_line l on l.purchase_order_id = o.purchase_order_id
          join erp.supplier_item si on si.supplier_item_id = l.supplier_item_id
          where si.supplier_id <> o.supplier_id or si.item_unit_id <> l.item_unit_id
          union all
          select 'order ' || o.number || ' was approved when raised without a limit that allowed it'
          from erp.purchase_order o
          join erp.purchase_order_decision r on r.decision_id = o.raised_decision_id
          left join erp.purchase_limit_decision m on m.decision_id = r.limit_decision_id
          where r.state = 'approved'
            and (m.decision_id is null or m.kind <> 'limit_set' or m.facility_id <> o.facility_id
                 or o.subtotal_minor > m.limit_minor or m.actor_id = o.raised_by)
          union all
          select 'order ' || o.number || ' went from ' || coalesce(p.state, 'nothing') || ' to ' || d.state
          from erp.purchase_order o
          join erp.purchase_order_decision d on d.purchase_order_id = o.purchase_order_id and d.kind <> 'order_raised'
          left join lateral (select x.state from erp.purchase_order_decision x
                              where x.purchase_order_id = d.purchase_order_id and x.seq < d.seq
                              order by x.seq desc limit 1) p on true
          where not ((p.state = 'pending' and d.state in ('approved', 'rejected', 'cancelled'))
                     or (p.state = 'approved' and d.state in ('cancelled', 'closed')))
          union all
          select 'order ' || o.number || ' was ' || d.state || ' by whoever raised it, or when it was not pending'
          from erp.purchase_order o
          join erp.purchase_order_decision d on d.purchase_order_id = o.purchase_order_id
          where d.kind in ('order_approved', 'order_rejected')
            and (d.actor_id = o.raised_by
                 or (select p.state from erp.purchase_order_decision p
                      where p.purchase_order_id = d.purchase_order_id and p.seq < d.seq
                      order by p.seq desc limit 1) is distinct from 'pending')`,
  },
  {
    id: 'purchase-receipts-match-their-orders',
    title: 'every receipt is a stock receipt against an approved order, line for ledger line, and never more than was ordered — or a cash purchase (0034)',
    because:
      'ADR-0032 P4: what an order has received is never stored, it is the sum of its receipts not ' +
      'reversed, so it is only as true as the binding between a receipt and the stock it posted. Keys ' +
      'bind each receipt line to its ledger line and its order line; these are the rules no key can ' +
      'state: every receipt decision has its receipt and every ledger line of one its receipt line, ' +
      'every receipt arrived while its order was approved — the decision in force it names, read under ' +
      'the order\'s lock — and none still stands against an order since cancelled or rejected, and no ' +
      'order line has received more than it ordered. Asked again after the two-session probes, where ' +
      'two receipts raced one line.',
    sql: `select 'stock decision ' || d.decision_id || ' is a receipt against no order and no cash purchase' as violation
          from erp.stock_decision d
          where d.kind = 'receipt' and not exists (select 1 from erp.purchase_receipt r where r.decision_id = d.decision_id)
            and not exists (select 1 from erp.cash_purchase c where c.decision_id = d.decision_id)
          union all
          select 'stock decision ' || r.decision_id || ' is both a purchase receipt and a cash purchase'
          from erp.purchase_receipt r join erp.cash_purchase c on c.decision_id = r.decision_id
          union all
          select 'receipt ' || e.decision_id || ' posted line ' || e.line_no || ' against no order line'
          from erp.stock_ledger e
          where e.kind = 'receipt'
            and not exists (select 1 from erp.purchase_receipt_line r where r.decision_id = e.decision_id and r.line_no = e.line_no)
            and not exists (select 1 from erp.cash_purchase c where c.decision_id = e.decision_id)
          union all
          select 'receipt ' || r.decision_id || ' still stands against ' || o.number || ', which is ' || o.state
          from erp.purchase_receipt r join erp.purchase_order o on o.purchase_order_id = r.purchase_order_id
          where o.state not in ('approved', 'closed')
            and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = r.decision_id)
          union all
          select 'receipt ' || r.decision_id || ' arrived while ' || o.number || ' was ' || d.state
          from erp.purchase_receipt r
          join erp.purchase_order o on o.purchase_order_id = r.purchase_order_id
          join erp.purchase_order_decision d on d.decision_id = r.order_decision_id
          where d.state <> 'approved'
          union all
          select 'order ' || o.number || ' line ' || l.line_no || ' has received more than it ordered'
          from erp.purchase_order o
          join erp.purchase_order_line l on l.purchase_order_id = o.purchase_order_id
          where l.quantity < (select coalesce(sum(r.quantity), 0) from erp.purchase_receipt_line r
                               where r.purchase_order_id = l.purchase_order_id and r.order_line_no = l.line_no
                                 and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = r.decision_id))`,
  },
  {
    id: 'supplier-returns-match-their-stock',
    title: 'every return to a supplier is a stock decision of its kind, line for ledger line, never past what its receipt brought in',
    because:
      'ADR-0052: a return is bound by key to its stock decision, each line to its ledger line and to the ' +
      'receipt line it sends back. These are the rules no key can state: every ledger line of a return has ' +
      'its line, every supplier_return decision has its record, the receipt line is of the receipt the return ' +
      'names, no receipt line has sent back more than it brought in, counting returns not reversed, and no ' +
      'receipt was reversed while a return of it stands. ' +
      'A consistent seed passes with the route gone; asked again after the probes.',
    sql: `select 'return ' || e.decision_id || ' posted line ' || e.line_no || ' with no line of its own' as violation
          from erp.stock_ledger e join erp.supplier_return r on r.decision_id = e.decision_id
          where not exists (select 1 from erp.supplier_return_line l where l.decision_id = e.decision_id and l.line_no = e.line_no)
          union all
          select 'supplier_return ' || d.decision_id || ' has no return record'
          from erp.stock_decision d
          where d.kind = 'supplier_return' and not exists (select 1 from erp.supplier_return r where r.decision_id = d.decision_id)
          union all
          select 'return ' || l.decision_id || ' line ' || l.line_no || ' names another receipt than its return'
          from erp.supplier_return_line l join erp.supplier_return r on r.decision_id = l.decision_id
          where l.receipt_decision_id <> r.receipt_decision_id
          union all
          select 'receipt ' || rl.decision_id || ' line ' || rl.line_no || ' has sent back more than it brought in'
          from erp.purchase_receipt_line rl
          where rl.quantity < (select coalesce(sum(l.quantity), 0) from erp.supplier_return_line l
                                where l.receipt_decision_id = rl.decision_id and l.receipt_line_no = rl.line_no
                                  and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = l.decision_id))
          union all
          select 'receipt ' || r.receipt_decision_id || ' was reversed while return ' || r.decision_id || ' stands'
          from erp.supplier_return r
          where exists (select 1 from erp.stock_decision v where v.reverses_decision_id = r.receipt_decision_id)
            and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = r.decision_id)`,
  },
  {
    id: 'cash-purchases-match-their-stock',
    title: 'every cash purchase is a stock receipt at a warehouse or factory, line for ledger line, and totals its lines',
    because:
      'ADR-0041: a cash purchase is a stock decision of kind receipt with no order, and what was bought is ' +
      'read from the ledger, so it is only as true as the binding between the two. Keys bind each line to ' +
      'its ledger line and the purchase to its decision; these are the rules no key can state: every ledger ' +
      'line of a cash purchase has its line, the total is the sum of the lines, and the facility is a ' +
      'warehouse or factory. A consistent seed passes with the route gone; asked again after the probes.',
    sql: `select 'cash purchase ' || e.decision_id || ' posted line ' || e.line_no || ' with no line of its own' as violation
          from erp.stock_ledger e join erp.cash_purchase c on c.decision_id = e.decision_id
          where not exists (select 1 from erp.cash_purchase_line l where l.decision_id = e.decision_id and l.line_no = e.line_no)
          union all
          select 'cash purchase ' || c.decision_id || ' has no lines'
          from erp.cash_purchase c
          where not exists (select 1 from erp.cash_purchase_line l where l.decision_id = c.decision_id)
          union all
          select 'cash purchase ' || c.decision_id || ' totals ' || c.total_minor || ', not the sum of its lines'
          from erp.cash_purchase c
          where c.total_minor <> (select coalesce(sum(l.amount_minor), 0) from erp.cash_purchase_line l where l.decision_id = c.decision_id)
          union all
          select 'cash purchase ' || c.decision_id || ' is at ' || f.code || ', which holds no stock'
          from erp.cash_purchase c join erp.facility f on f.facility_id = c.facility_id
          where f.facility_type not in ('warehouse', 'factory')`,
  },
  {
    id: 'purchase-limits-match-their-decisions',
    title: 'every approval limit equals the latest decision about it',
    because:
      'I-8, as stock-minimums-match-their-decisions holds it for 0022: an order is approved when raised ' +
      'by reading the projection, not the log (ADR-0032 P3), so a limit that drifted from its decision ' +
      'would approve orders against a figure nobody set.',
    sql: `select 'limit at ' || m.facility_id as violation
          from erp.purchase_limit m
          left join erp.purchase_limit_decision d on d.decision_id = m.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.limit_minor, d.currency) is distinct from (m.facility_id, m.limit_minor, m.currency)
             or exists (select 1 from erp.purchase_limit_decision l where l.facility_id = m.facility_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no limit'
          from erp.purchase_limit_decision d
          where not exists (select 1 from erp.purchase_limit m where m.facility_id = d.facility_id)`,
  },
  {
    id: 'replenishment-sources-match-their-decisions',
    title: 'every item\'s source equals the latest decision about it, a warehouse or factory of the item\'s brand',
    because:
      'I-8, as stock-minimums-match-their-decisions holds it for 0022: module 10 sends an order line to ' +
      'the facility the projection names, and a par is set from it (ADR-0033 O1, O5), so a source that ' +
      'drifted from its decision would route orders, and admit managers, nobody chose. A source of ' +
      'another brand would send one brand\'s goods from another\'s site (ADR-0012). Asked again after ' +
      'the probes, whose source changes race pars.',
    sql: `select 'source of ' || s.item_id as violation
          from erp.replenishment_source s
          left join erp.replenishment_source_decision d on d.decision_id = s.as_of_decision_id
          where d.decision_id is null
             or (d.item_id, d.facility_id) is distinct from (s.item_id, s.facility_id)
             or exists (select 1 from erp.replenishment_source_decision l where l.item_id = s.item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no source'
          from erp.replenishment_source_decision d
          where not exists (select 1 from erp.replenishment_source s where s.item_id = d.item_id)
          union all
          select 'decision ' || d.decision_id || ' names a facility that is no warehouse or factory of the brand of its item'
          from erp.replenishment_source_decision d
          join erp.item i on i.item_id = d.item_id
          join erp.facility f on f.facility_id = d.facility_id
          join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
          where f.facility_type not in ('warehouse', 'factory') or ou.brand_id is distinct from i.brand_id`,
  },
  {
    id: 'order-cutoffs-match-their-decisions',
    title: 'every cut-off equals the latest decision about it, at a warehouse or factory',
    because:
      'I-8: module 10 dates an order by the projection, through erp.order_day(), and copies the decision ' +
      'that dated it (ADR-0033 O3), so a cut-off that drifted from its decision would date orders by a ' +
      'time nobody set, and name a decision that did not set it.',
    sql: `select 'cut-off at ' || c.facility_id as violation
          from erp.order_cutoff c
          left join erp.order_cutoff_decision d on d.decision_id = c.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.cutoff) is distinct from (c.facility_id, c.cutoff)
             or exists (select 1 from erp.order_cutoff_decision l where l.facility_id = c.facility_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no cut-off'
          from erp.order_cutoff_decision d
          where not exists (select 1 from erp.order_cutoff c where c.facility_id = d.facility_id)
          union all
          select 'decision ' || d.decision_id || ' is at a facility that supplies no branch'
          from erp.order_cutoff_decision d
          join erp.facility f on f.facility_id = d.facility_id
          where f.facility_type not in ('warehouse', 'factory')`,
  },
  {
    id: 'par-levels-match-their-decisions',
    title: 'every par equals the latest decision about it, at a branch',
    because:
      'I-8: module 10 suggests an order from the projection, not the log (ADR-0033 O4), so a par that ' +
      'drifted from its decision would suggest a figure nobody set. A par is a branch\'s, for an item of ' +
      'its brand: one at a warehouse or factory, or for another brand\'s item, is a setting nobody can ' +
      'read or order against (ADR-0012). Asked again after ' +
      'the probes, whose pars race retirements and source changes.',
    sql: `select 'par of ' || m.item_id || ' at ' || m.facility_id as violation
          from erp.par_level m
          left join erp.par_level_decision d on d.decision_id = m.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.item_id, d.par) is distinct from (m.facility_id, m.item_id, m.par)
             or exists (select 1 from erp.par_level_decision l
                         where l.facility_id = m.facility_id and l.item_id = m.item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no par'
          from erp.par_level_decision d
          where not exists (select 1 from erp.par_level m where m.facility_id = d.facility_id and m.item_id = d.item_id)
          union all
          select 'decision ' || d.decision_id || ' is at a facility that is no branch, or of another brand than its item'
          from erp.par_level_decision d
          join erp.facility f on f.facility_id = d.facility_id
          join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
          join erp.item i on i.item_id = d.item_id
          where f.facility_type <> 'branch' or ou.brand_id is distinct from i.brand_id`,
  },
  {
    id: 'branch-orders-match-their-decisions',
    title: 'every branch order is what its placement recorded, in the state its latest decision put in force, moved by its lifecycle',
    because:
      'I-8, ADR-0034: an order\'s facts must EQUAL its placement — its two sides, number, day, the day it ' +
      'is for and the cut-off that dated it — and its state and stamp its latest decision, its lines its ' +
      'latest placement, change or approval. Its number is its supplier\'s code and business day, the date ' +
      'it was placed there; the day it is for is erp.order_day_for() under the cut-off it names, which was ' +
      'that supplier\'s. Every line is an item of the branch\'s brand, priced as its pack was when the ' +
      'order was placed (ADR-0027 §8), and every decision is about an order between the same two ' +
      'facilities. The log moves only along the lifecycle, as the projection\'s guard does, and its lines ' +
      'change only while the order waits (B3, B7). Module 16 will charge a branch from these lines, so one ' +
      'that drifted from its record would be a charge nobody agreed. Asked again after the probes.',
    sql: `select 'order ' || o.number || ' does not equal its placement' as violation
          from erp.branch_order o
          join erp.branch_order_decision p on p.decision_id = o.placed_decision_id
          where (p.kind, p.branch_order_id, p.branch_id, p.supplier_id, p.number, p.business_date, p.day_seq,
                 p.for_date, p.cutoff_decision_id, p.placed_at, p.actor_id)
                is distinct from
                ('order_placed', o.branch_order_id, o.branch_id, o.supplier_id, o.number, o.business_date, o.day_seq,
                 o.for_date, o.cutoff_decision_id, o.placed_at, o.placed_by)
          union all
          select 'order ' || o.number || ' is not in the state of its latest decision'
          from erp.branch_order o
          join erp.branch_order_decision d on d.decision_id = o.as_of_decision_id
          where d.state <> o.state
             or exists (select 1 from erp.branch_order_decision l
                         where l.branch_order_id = o.branch_order_id and l.seq > d.seq)
          union all
          select 'order ' || o.number || '''s lines are not its latest placement, change or approval'
          from erp.branch_order o
          where o.lines_decision_id is distinct from
                (select l.decision_id from erp.branch_order_decision l
                  where l.branch_order_id = o.branch_order_id
                    and l.kind in ('order_placed', 'order_changed', 'order_approved')
                  order by l.seq desc limit 1)
          union all
          select 'decision ' || d.decision_id || ' is about no order between its facilities'
          from erp.branch_order_decision d
          where not exists (select 1 from erp.branch_order o
                             where o.branch_order_id = d.branch_order_id
                               and o.branch_id = d.branch_id and o.supplier_id = d.supplier_id)
          union all
          select 'order ' || o.number || ' is not from a branch to a warehouse or factory of its brand'
          from erp.branch_order o
          join erp.facility b on b.facility_id = o.branch_id
          join erp.operating_unit bu on bu.operating_unit_id = b.operating_unit_id
          join erp.facility s on s.facility_id = o.supplier_id
          join erp.operating_unit su on su.operating_unit_id = s.operating_unit_id
          where b.facility_type <> 'branch' or s.facility_type not in ('warehouse', 'factory')
             or bu.brand_id <> su.brand_id
          union all
          select 'order ' || o.number || ' is not numbered, or not dated, by its supplier''s day and cut-off'
          from erp.branch_order o
          join erp.facility s on s.facility_id = o.supplier_id
          left join erp.order_cutoff_decision c on c.decision_id = o.cutoff_decision_id
          where o.business_date <> (o.placed_at at time zone s.tz_name)::date
             or o.number <> s.code || '-BO-' || to_char(o.business_date, 'YYYYMMDD') || '-'
                             || lpad(o.day_seq::text, greatest(4, length(o.day_seq::text)), '0')
             or (c.decision_id is not null and c.facility_id <> o.supplier_id)
             or o.for_date <> erp.order_day_for(o.placed_at, s.tz_name, c.cutoff)
          union all
          select 'order ' || o.number || ' line ' || l.line_no || ' of ' || l.decision_id
                 || ' is not an item of its branch''s brand at the price in force when it was placed'
          from erp.branch_order o
          join erp.branch_order_line l on l.branch_order_id = o.branch_order_id
          join erp.item i on i.item_id = l.item_id
          join erp.facility b on b.facility_id = o.branch_id
          join erp.operating_unit bu on bu.operating_unit_id = b.operating_unit_id
          where i.brand_id <> bu.brand_id
             or l.price_minor is distinct from (erp.transfer_price_in_force(l.item_unit_id, o.placed_at)).price_minor
          union all
          select 'order ' || o.number || ' went from ' || coalesce(p.state, 'nothing') || ' to ' || d.state
                 || ' by ' || d.kind
          from erp.branch_order o
          join erp.branch_order_decision d on d.branch_order_id = o.branch_order_id and d.kind <> 'order_placed'
          left join lateral (select x.state from erp.branch_order_decision x
                              where x.branch_order_id = d.branch_order_id and x.seq < d.seq
                              order by x.seq desc limit 1) p on true
          where (p.state, d.kind) is distinct from (case d.kind
                   when 'order_changed' then 'pending' when 'order_approved' then 'pending'
                   when 'order_rejected' then 'pending' when 'order_dispatched' then 'approved'
                   when 'dispatch_reversed' then 'dispatched' when 'order_received' then 'dispatched'
                   when 'receipt_reversed' then 'received' else p.state end, d.kind)
             or (d.kind = 'order_cancelled' and p.state not in ('pending', 'approved'))
          union all
          select 'reversal ' || d.decision_id || ' does not reverse the ' || d.reverses_kind || ' in force before it'
          from erp.branch_order_decision d
          where d.reverses_decision_id is not null
            and d.reverses_decision_id is distinct from
                (select x.decision_id from erp.branch_order_decision x
                  where x.branch_order_id = d.branch_order_id and x.seq < d.seq and x.kind = d.reverses_kind
                  order by x.seq desc limit 1)`,
  },
  {
    id: 'branch-order-stock-matches-its-decisions',
    title: 'every dispatch sends its approval line for ledger line, every return puts back what was short, and every reversal undoes its own',
    because:
      'ADR-0034 B1–B3: what a branch order moved is a stock decision under the order decision\'s own id, ' +
      'at the supplier, bound by key to its kind; these are the rules no key can state. A dispatch posts ' +
      'every line of the approval in force, in its order, pack and quantity, out; a receipt posts back, ' +
      'in, exactly what it found short, and nothing when nothing was; a reversal of either posts the ' +
      'stock reversal of the decision it reverses. No dispatch or return is a stock decision without its ' +
      'order, so 0020\'s route can never take one back unseen. Asked again after the probes, where ' +
      'orders are sent, received and reversed.',
    sql: `select 'stock decision ' || s.decision_id || ' is a ' || s.kind || ' with no branch order' as violation
          from erp.stock_decision s
          where s.kind in ('dispatch', 'return')
            and not exists (select 1 from erp.branch_order_decision d where d.stock_decision_id = s.decision_id)
          union all
          select 'dispatch ' || d.decision_id || ' does not send the lines of ' || o.number
          from erp.branch_order_decision d
          join erp.branch_order o on o.branch_order_id = d.branch_order_id
          where d.kind = 'order_dispatched'
            and exists (
              (select l.line_no, l.item_unit_id, l.quantity, 'out'::text from erp.branch_order_line l
                where l.decision_id = (select x.decision_id from erp.branch_order_decision x
                                        where x.branch_order_id = d.branch_order_id and x.seq < d.seq
                                          and x.kind in ('order_placed', 'order_changed', 'order_approved')
                                        order by x.seq desc limit 1)
               except
               select e.line_no, e.item_unit_id, e.quantity, e.direction from erp.stock_ledger e
                where e.decision_id = d.stock_decision_id)
              union all
              (select e.line_no, e.item_unit_id, e.quantity, e.direction from erp.stock_ledger e
                where e.decision_id = d.stock_decision_id
               except
               select l.line_no, l.item_unit_id, l.quantity, 'out'::text from erp.branch_order_line l
                where l.decision_id = (select x.decision_id from erp.branch_order_decision x
                                        where x.branch_order_id = d.branch_order_id and x.seq < d.seq
                                          and x.kind in ('order_placed', 'order_changed', 'order_approved')
                                        order by x.seq desc limit 1)))
          union all
          select 'receipt ' || d.decision_id || ' of ' || o.number || ' does not state every line sent, once'
          from erp.branch_order_decision d
          join erp.branch_order o on o.branch_order_id = d.branch_order_id
          where d.kind = 'order_received'
            and (select count(*) from erp.branch_order_receipt_line r where r.decision_id = d.decision_id)
                <> (select count(*) from erp.branch_order_line l where l.decision_id = o.lines_decision_id)
          union all
          select 'receipt ' || d.decision_id || ' returns other than what it found short'
          from erp.branch_order_decision d
          where d.kind = 'order_received'
            and ((d.stock_decision_id is not null)
                   <> exists (select 1 from erp.branch_order_receipt_line r where r.decision_id = d.decision_id and r.short_quantity > 0)
                 or (select count(*) from erp.stock_ledger e where e.decision_id = d.decision_id)
                   <> (select count(*) from erp.branch_order_receipt_line r where r.decision_id = d.decision_id and r.short_quantity > 0))
          union all
          select 'reversal ' || d.decision_id || ' does not reverse the stock of ' || d.reverses_decision_id
          from erp.branch_order_decision d
          join erp.branch_order_decision t on t.decision_id = d.reverses_decision_id
          left join erp.stock_decision s on s.decision_id = d.stock_decision_id
          where (t.stock_decision_id is null) <> (d.stock_decision_id is null)
             or s.reverses_decision_id is distinct from t.stock_decision_id`,
  },
  {
    id: 'recipes-match-their-decisions',
    title: 'every recipe version equals the latest decision about it, none was backdated or withdrawn in effect, and none contains itself',
    because:
      'I-8, ADR-0036 P1 and P2: each version must EQUAL its stamp, with no later decision about it, and ' +
      'every decision must name a real version of the same item. A version takes effect no earlier than ' +
      'the decision that set it and is withdrawn only before its moment, so "what was the recipe on the ' +
      '3rd" cannot change after the 3rd, and a batch keeps the version it was made by. Every version has ' +
      'lines, each a raw ingredient, a semi-finished item or packaging of the brand of the item it makes, ' +
      'never that item; and no version not withdrawn uses, through any chain of versions not withdrawn, ' +
      'the item it makes (MFG-003). Asked again after the probes, where versions are set and withdrawn.',
    sql: `select 'recipe ' || r.recipe_id || ' does not equal its latest decision' as violation
          from erp.recipe r
          left join erp.recipe_decision d on d.decision_id = r.as_of_decision_id
          where d.decision_id is null
             or (d.recipe_id, d.item_id, d.yield_unit_id, d.unit_key, d.factor, d.yield_quantity, d.yield_base,
                 d.effective_from, d.status)
                is distinct from
                (r.recipe_id, r.item_id, r.yield_unit_id, r.unit_key, r.factor, r.yield_quantity, r.yield_base,
                 r.effective_from, r.status)
             or exists (select 1 from erp.recipe_decision l where l.recipe_id = r.recipe_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no version of its item'
          from erp.recipe_decision d
          where not exists (select 1 from erp.recipe r where r.recipe_id = d.recipe_id and r.item_id = d.item_id)
          union all
          select 'recipe ' || f.recipe_id || ': its first decision is not its one recipe_set'
          from (select d.recipe_id,
                       (array_agg(d.kind order by d.seq))[1] as first_kind,
                       count(*) filter (where d.kind = 'recipe_set') as sets,
                       count(distinct (d.item_id, d.yield_unit_id, d.unit_key, d.factor, d.yield_quantity, d.yield_base,
                                       d.effective_from)) as shapes
                from erp.recipe_decision d group by d.recipe_id) f
          where f.first_kind <> 'recipe_set' or f.sets <> 1 or f.shapes <> 1
          union all
          select 'decision ' || d.decision_id || ' set a recipe before it was decided'
          from erp.recipe_decision d
          where d.kind = 'recipe_set' and d.effective_from < d.decided_at
          union all
          select 'decision ' || d.decision_id || ' withdrew a recipe already in effect'
          from erp.recipe_decision d
          where d.kind = 'recipe_withdrawn' and d.effective_from <= d.decided_at
          union all
          select 'recipe ' || r.recipe_id || ' has no lines'
          from erp.recipe r
          where not exists (select 1 from erp.recipe_line l where l.recipe_id = r.recipe_id)
          union all
          select 'recipe ' || r.recipe_id || ' line ' || l.line_no || ' is not an ingredient of its brand'
          from erp.recipe r
          join erp.item o on o.item_id = r.item_id
          join erp.recipe_line l on l.recipe_id = r.recipe_id
          join erp.item i on i.item_id = l.item_id
          where o.item_kind not in ('semi_finished', 'finished_product')
             or i.item_kind not in ('raw_ingredient', 'semi_finished', 'packaging')
             or i.brand_id <> o.brand_id or l.item_id = r.item_id
          union all
          select 'decision ' || d.decision_id || ' was decided at ' || f.code || ', not a factory of its item''s brand'
          from erp.recipe_decision d
          join erp.facility f on f.facility_id = d.facility_id
          join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
          join erp.item i on i.item_id = d.item_id
          where f.facility_type <> 'factory' or ou.brand_id <> i.brand_id
          union all
          (with recursive uses (origin, item_id, path) as (
             select r.item_id, l.item_id, array[r.item_id, l.item_id]
               from erp.recipe r join erp.recipe_line l on l.recipe_id = r.recipe_id
              where r.status = 'active'
             union
             select u.origin, l.item_id, u.path || l.item_id
               from uses u
               join erp.recipe r on r.item_id = u.item_id and r.status = 'active'
               join erp.recipe_line l on l.recipe_id = r.recipe_id
              where not (l.item_id = any (u.path[2:]))
           )
           select distinct 'item ' || u.origin || ' is made, in the end, from itself'
           from uses u where u.item_id = u.origin)`,
  },
  {
    id: 'production-matches-its-decisions',
    title: 'every batch is its recording, made by the version in force then, and moved stock line for line',
    because:
      'I-8, ADR-0036 P1 and P3: a batch\'s facts must EQUAL its recording and its state and stamp its ' +
      'latest decision; it was made at a factory of its item\'s brand, by the version of its recipe in ' +
      'force at its moment, at the moment and on the business day of its stock decision. Every item that ' +
      'version names is stated, and each line\'s expected figure is that version scaled to what was made. ' +
      'Its stock decision takes out exactly what was used — every line above nothing, in its pack — and ' +
      'puts in what was made, last; a reversal posts the stock reversal of the recording. No production ' +
      'is a stock decision without its batch, so 0020\'s route can never take one back unseen. Module 16 ' +
      'will cost what a batch used, so a line that drifted from its stock would be a cost nobody incurred. ' +
      'Asked again after the probes.',
    sql: `select 'batch ' || b.batch_id || ' does not equal its recording' as violation
          from erp.production_batch b
          join erp.production_decision p on p.decision_id = b.recorded_decision_id
          join erp.stock_decision s on s.decision_id = p.stock_decision_id
          where (p.kind, p.batch_id, p.facility_id, p.item_unit_id, p.item_id, p.unit_key, p.factor, p.quantity,
                 p.base_quantity, p.recipe_id, p.produced_at, p.business_date, p.actor_id)
                is distinct from
                ('batch_recorded', b.batch_id, b.facility_id, b.item_unit_id, b.item_id, b.unit_key, b.factor, b.quantity,
                 b.base_quantity, b.recipe_id, b.produced_at, b.business_date, b.recorded_by)
             or (s.occurred_at, s.business_date) is distinct from (b.produced_at, b.business_date)
          union all
          select 'batch ' || b.batch_id || ' is not in the state of its latest decision'
          from erp.production_batch b
          join erp.production_decision d on d.decision_id = b.as_of_decision_id
          where d.state <> b.state
             or exists (select 1 from erp.production_decision l where l.batch_id = b.batch_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' is about no batch at its facility'
          from erp.production_decision d
          where not exists (select 1 from erp.production_batch b
                             where b.batch_id = d.batch_id and b.facility_id = d.facility_id)
          union all
          select 'batch ' || b.batch_id || ' was not made at a factory of its item''s brand'
          from erp.production_batch b
          join erp.facility f on f.facility_id = b.facility_id
          join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
          join erp.item i on i.item_id = b.item_id
          where f.facility_type <> 'factory' or ou.brand_id <> i.brand_id
             or i.item_kind not in ('semi_finished', 'finished_product')
          union all
          select 'batch ' || b.batch_id || ' was not made by the version in force at its moment'
          from erp.production_batch b
          where b.recipe_id is distinct from (erp.recipe_in_force(b.item_id, b.produced_at)).recipe_id
          union all
          select 'batch ' || b.batch_id || ' does not state ' || l.item_id || ', or did not expect what its recipe says'
          from erp.production_batch b
          join erp.recipe_expected(b.recipe_id, b.base_quantity) l on true
          left join erp.production_batch_line x on x.batch_id = b.batch_id and x.item_id = l.item_id
          where x.expected_base_quantity is distinct from l.expected_base
          union all
          select 'batch ' || b.batch_id || ' line ' || x.line_no || ' expects what its recipe does not name'
          from erp.production_batch b
          join erp.production_batch_line x on x.batch_id = b.batch_id
          where x.expected_base_quantity <> 0
            and not exists (select 1 from erp.recipe_line l where l.recipe_id = b.recipe_id and l.item_id = x.item_id)
          union all
          select 'batch ' || b.batch_id || ' line ' || x.line_no || ' used nothing its recipe does not name'
          from erp.production_batch b
          join erp.production_batch_line x on x.batch_id = b.batch_id
          where x.quantity = 0
            and not exists (select 1 from erp.recipe_line l where l.recipe_id = b.recipe_id and l.item_id = x.item_id)
          union all
          select 'batch ' || b.batch_id || ' line ' || x.line_no || ' is not an ingredient of its brand'
          from erp.production_batch b
          join erp.production_batch_line x on x.batch_id = b.batch_id
          join erp.item o on o.item_id = b.item_id
          join erp.item i on i.item_id = x.item_id
          where i.item_kind not in ('raw_ingredient', 'semi_finished', 'packaging')
             or i.brand_id <> o.brand_id or x.item_id = b.item_id
          union all
          select 'stock decision ' || s.decision_id || ' is a production with no batch'
          from erp.stock_decision s
          where s.kind = 'production'
            and not exists (select 1 from erp.production_decision d where d.stock_decision_id = s.decision_id)
          union all
          select 'batch ' || b.batch_id || ' did not move its stock line for line'
          from erp.production_batch b
          where exists (
              (select (row_number() over (order by x.line_no))::integer, x.item_unit_id, x.quantity, 'out'::text
                 from erp.production_batch_line x
                where x.batch_id = b.batch_id and x.quantity > 0
               union all
               select (select count(*) + 1 from erp.production_batch_line x where x.batch_id = b.batch_id and x.quantity > 0)::integer,
                      b.item_unit_id, b.quantity, 'in'::text
               except
               select e.line_no, e.item_unit_id, e.quantity, e.direction from erp.stock_ledger e
                where e.decision_id = b.recorded_decision_id)
              union all
              (select e.line_no, e.item_unit_id, e.quantity, e.direction from erp.stock_ledger e
                where e.decision_id = b.recorded_decision_id
               except
               (select (row_number() over (order by x.line_no))::integer, x.item_unit_id, x.quantity, 'out'::text
                  from erp.production_batch_line x
                 where x.batch_id = b.batch_id and x.quantity > 0
                union all
                select (select count(*) + 1 from erp.production_batch_line x where x.batch_id = b.batch_id and x.quantity > 0)::integer,
                       b.item_unit_id, b.quantity, 'in'::text)))
          union all
          select 'reversal ' || d.decision_id || ' does not reverse the stock of ' || d.reverses_decision_id
          from erp.production_decision d
          join erp.stock_decision s on s.decision_id = d.stock_decision_id
          where d.kind = 'batch_reversed' and s.reverses_decision_id is distinct from d.reverses_decision_id`,
  },
  {
    id: 'lot-rules-match-their-decisions',
    title: 'every lot rule equals the latest decision about it',
    because:
      'I-8, as stock-minimums-match-their-decisions holds it for 0022: each rule must EQUAL its ' +
      'stamp — the warning period and the shelf life, both empty once cleared — with no later ' +
      'decision about the same item, and every decision must be about a rule that exists. A ' +
      'receipt is told whether to state an expiry, and a batch what its lot expires on, by the ' +
      'projection, not the log (ADR-0037 §2), so a drifted rule would date stock by a figure ' +
      'nobody set. And a shelf life only on a kind a recipe makes.',
    sql: `select 'rule of ' || r.item_id as violation
          from erp.lot_rule r
          left join erp.lot_rule_decision d on d.decision_id = r.as_of_decision_id
          where d.decision_id is null
             or (d.item_id, d.warning_days, d.shelf_life_days) is distinct from (r.item_id, r.warning_days, r.shelf_life_days)
             or exists (select 1 from erp.lot_rule_decision l where l.item_id = r.item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no rule'
          from erp.lot_rule_decision d
          where not exists (select 1 from erp.lot_rule r where r.item_id = d.item_id)
          union all
          select 'decision ' || d.decision_id || ' gives a shelf life to a ' || i.item_kind
          from erp.lot_rule_decision d
          join erp.item i on i.item_id = d.item_id
          where d.shelf_life_days is not null and i.item_kind not in ('semi_finished', 'finished_product')`,
  },
  {
    id: 'item-barcodes-match-their-decisions',
    title: 'every item barcode equals the latest decision about it, and none is another item\'s code',
    because:
      'I-8, as lot-rules-match-their-decisions holds it for 0029: each barcode must EQUAL its stamp, ' +
      'empty once cleared, with no later decision about the same item, and every decision must be ' +
      'about a row that exists. A scan reads the projection (ADR-0300 B3), so a drifted barcode ' +
      'would add a line for an item nobody chose; and a barcode that is another item\'s code would ' +
      'hide that item from a scan (B2).',
    sql: `select 'barcode of ' || b.item_id as violation
          from erp.item_barcode b
          left join erp.item_barcode_decision d on d.decision_id = b.as_of_decision_id
          where d.decision_id is null
             or (d.item_id, d.barcode) is distinct from (b.item_id, b.barcode)
             or exists (select 1 from erp.item_barcode_decision l where l.item_id = b.item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no barcode row'
          from erp.item_barcode_decision d
          where not exists (select 1 from erp.item_barcode b where b.item_id = d.item_id)
          union all
          select 'barcode of ' || b.item_id || ' is the code of ' || i.item_id
          from erp.item_barcode b
          join erp.item i on i.code = upper(b.barcode) and i.item_id <> b.item_id`,
  },
  {
    id: 'stock-lots-match-their-ledger',
    title: 'the lots hold the stock above zero, each lot equals its ledger, and nothing expired went to a branch or a batch',
    because:
      'ADR-0037 §3 and §4, I-8: for every facility and item the lots add up to the balance when it ' +
      'is positive and to nothing otherwise; each lot holds its opening quantity plus what went in ' +
      'less what came out, and is stamped with the decision that last moved it; no entry is split ' +
      'into more than it moved, and nothing is put back against a take for more than that take, net ' +
      'of what was taken out of a put-back again, as a reversed return is (found in review); a ' +
      'lot begun by an entry is that entry\'s first share; a receipt\'s lot never expired before ' +
      'its day, and a batch\'s expires on its day plus a shelf life; and L3 — no dispatch or ' +
      'batch took from a lot expired on its day. The warehouse kept lots for the factory alone, ' +
      'and sent expired stock when nothing else was left.',
    sql: `select 'lots of ' || b.item_id || ' at ' || b.facility_id || ' hold ' || coalesce(l.held, 0) || ', not ' || greatest(b.on_hand, 0) as violation
          from erp.stock_balance b
          left join (select facility_id, item_id, sum(on_hand) as held from erp.stock_lot group by 1, 2) l
            on l.facility_id = b.facility_id and l.item_id = b.item_id
          where coalesce(l.held, 0) <> greatest(b.on_hand, 0)
          union all
          select 'lots of ' || l.item_id || ' at ' || l.facility_id || ' have no balance'
          from erp.stock_lot l
          where l.on_hand > 0
            and not exists (select 1 from erp.stock_balance b where b.facility_id = l.facility_id and b.item_id = l.item_id)
          union all
          select 'lot ' || l.code || ' holds ' || l.on_hand || ', not its ledger''s ' || (l.opening_quantity + coalesce(x.net, 0))
          from erp.stock_lot l
          left join (select lot_id, sum(case direction when 'in' then base_quantity else -base_quantity end) as net
                       from erp.stock_lot_ledger group by 1) x on x.lot_id = l.lot_id
          where l.on_hand <> l.opening_quantity + coalesce(x.net, 0)
          union all
          select 'lot ' || l.code || ' is stamped ' || l.as_of_decision_id || ', not its last movement'
          from erp.stock_lot l
          where exists (select 1 from erp.stock_lot_ledger x where x.lot_id = l.lot_id)
            and l.as_of_decision_id <> (select x.decision_id from erp.stock_lot_ledger x where x.lot_id = l.lot_id
                                         order by x.lot_entry_id desc limit 1)
          union all
          select 'entry ' || e.entry_id || ' gives its lots ' || sum(x.base_quantity) || ' of ' || e.base_quantity
          from erp.stock_ledger e
          join erp.stock_lot_ledger x on x.entry_id = e.entry_id
          group by e.entry_id, e.base_quantity
          having sum(x.base_quantity) > e.base_quantity or count(distinct x.direction) > 1
          union all
          select 'take ' || t.lot_entry_id || ' has ' || sum(a.net) || ' put back against ' || t.base_quantity
          from erp.stock_lot_ledger t
          join (select a.*, a.base_quantity - coalesce((select sum(b.base_quantity) from erp.stock_lot_ledger b
                                                         where b.against_lot_entry_id = a.lot_entry_id), 0) as net
                  from erp.stock_lot_ledger a) a on a.against_lot_entry_id = t.lot_entry_id
          group by t.lot_entry_id, t.base_quantity
          having sum(a.net) > t.base_quantity or bool_or(a.net < 0)
             or bool_or(a.lot_id <> t.lot_id) or bool_or(a.direction = t.direction)
          union all
          select 'lot ' || l.code || ' did not begin with its entry'
          from erp.stock_lot l
          where l.begun_by_entry_id is not null
            and (select x.entry_id from erp.stock_lot_ledger x where x.lot_id = l.lot_id order by x.lot_entry_id limit 1)
                is distinct from l.begun_by_entry_id
          union all
          select 'lot ' || l.code || ' began ' || l.begun_on || ', not on its entry''s day'
          from erp.stock_lot l
          join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
          where e.business_date <> l.begun_on or e.direction <> 'in'
             or (e.kind = 'receipt' and l.expires_on < l.begun_on)
             or (e.kind = 'production' and (l.expires_on is null or l.expires_on <= l.begun_on))
          union all
          select 'lot ' || l.code || ' expired on ' || l.expires_on || ' and went out by a ' || e.kind || ' on ' || e.business_date
          from erp.stock_lot_ledger x
          join erp.stock_ledger e on e.entry_id = x.entry_id
          join erp.stock_lot l on l.lot_id = x.lot_id
          where x.direction = 'out' and e.kind in ('dispatch', 'production') and l.expires_on < e.business_date`,
  },
  {
    id: 'opening-stock-imports-are-counts',
    title: 'every opening stock import is one count at its facility, of as many lines as its file had rows',
    because:
      'ADR-0038 and ADR-0011 §4: an opening is a count posted through 0020\'s seam, and its log ' +
      'names the file it came from. A log row whose decision is not a count, or whose count holds ' +
      'more or fewer lines than the rows it says the file had, would trace a figure to a file that ' +
      'did not produce it. Since 0173 an item that expires is one row per lot, and its lots in one ' +
      'pack share a count line, so the rows are the count\'s lines plus the lots that shared one. ' +
      'That an item that expires states its expiry on every line is not asked ' +
      'here: a log\'s recorded_at is its transaction\'s start, which does not order a rule against an ' +
      'import (found in review). The race probe below holds it instead.',
    sql: `select 'import ' || o.decision_id || ' is a ' || coalesce(d.kind, 'missing decision') || ' at '
                 || coalesce(d.facility_id::text, 'nowhere') as violation
          from erp.opening_stock_import_log o
          left join erp.stock_decision d on d.decision_id = o.decision_id
          where d.kind is distinct from 'count' or d.facility_id is distinct from o.facility_id
          union all
          select 'import ' || o.decision_id || ' had ' || o.row_count || ' rows and counted ' || k.lines
                 || ' lines, with ' || k.lots || ' lots in ' || k.lot_packs || ' of them'
          from erp.opening_stock_import_log o
          cross join lateral (
            select (select count(*) from erp.stock_count_log c where c.decision_id = o.decision_id) as lines,
                   (select count(*) from erp.opening_stock_lot_log s where s.decision_id = o.decision_id) as lots,
                   (select count(distinct s.item_unit_id) from erp.opening_stock_lot_log s
                     where s.decision_id = o.decision_id) as lot_packs) k
          where k.lines - k.lot_packs + k.lots <> o.row_count`,
  },
  {
    id: 'opening-stock-lots-match-their-lots',
    title: 'every lot an opening stock import stated began, at its expiry, by that import\'s count, and no count began another with an expiry',
    because:
      'ADR-0038 answer C (0173): an opening of an item that expires states its lots, and each begins ' +
      'at the expiry on its label, never of unknown expiry. A stated lot with no lot behind it, or a ' +
      'lot begun by a count with an expiry no file stated, would put a date on stock nobody read off ' +
      'a label, and the bell would tell, or keep quiet, by it. A count\'s lots otherwise begin of ' +
      'unknown expiry (0029).',
    sql: `select 'count ' || coalesce(s.decision_id, b.decision_id) || ' of item ' || coalesce(s.item_id, b.item_id)
                 || ' expiring ' || coalesce(s.expires_on, b.expires_on) || ': stated ' || coalesce(s.base, 0)
                 || ', began ' || coalesce(b.base, 0) as violation
          from (select x.decision_id, x.item_id, x.expires_on, sum(x.base_quantity) as base
                  from erp.opening_stock_lot_log x
                 group by x.decision_id, x.item_id, x.expires_on) s
          full join (select e.decision_id, l.item_id, l.expires_on, sum(x.base_quantity) as base
                       from erp.stock_lot l
                       join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                       join erp.stock_lot_ledger x on x.lot_id = l.lot_id and x.entry_id = e.entry_id and x.direction = 'in'
                      where e.kind = 'count' and l.expires_on is not null
                      group by e.decision_id, l.item_id, l.expires_on) b
            on b.decision_id = s.decision_id and b.item_id = s.item_id and b.expires_on = s.expires_on
          where s.base is distinct from b.base`,
  },
  {
    id: 'till-sales-match-their-imports',
    title: 'every branch\'s day stands on the latest import of it, and every import says what its lines add up to',
    because:
      'ADR-0039 S2, S3 and S6, I-8: the reads count a day\'s sales from the import its projection ' +
      'names, so a stamp left on an earlier file would report figures somebody replaced, and a day ' +
      'an import covered with no projection row would never be counted. Each import\'s period is ' +
      'its days\', its left-out count its list\'s, and each line\'s amount without VAT is the one ' +
      'the route works out from what the file stated — rounded half away from zero, once a line. ' +
      'Every day is a branch of the import\'s brand. A till product\'s id is its brand and code\'s ' +
      '(so a retry mints no second one), and its first import is the first that names it.',
    sql: `select 'sales of ' || s.branch_id || ' on ' || s.sale_day || ' stand on ' || s.as_of_decision_id
                 || ', not the latest import of the day' as violation
          from erp.till_sales_day s
          join erp.till_sales_import_decision d on d.decision_id = s.as_of_decision_id
          where exists (select 1 from erp.till_sales_import_day x
                          join erp.till_sales_import_decision e on e.decision_id = x.decision_id
                         where x.branch_id = s.branch_id and x.sale_day = s.sale_day and e.seq > d.seq)
          union all
          select 'import ' || x.decision_id || ' covers ' || x.branch_id || ' on ' || x.sale_day || ', which stands on nothing'
          from erp.till_sales_import_day x
          where not exists (select 1 from erp.till_sales_day s where s.branch_id = x.branch_id and s.sale_day = x.sale_day)
          union all
          select 'import ' || x.decision_id || ' covers ' || x.branch_id || ' on ' || x.sale_day || ' with no line'
          from erp.till_sales_import_day x
          where not exists (select 1 from erp.till_sale_line l
                             where l.decision_id = x.decision_id and l.branch_id = x.branch_id and l.sale_day = x.sale_day)
          union all
          select 'import ' || d.decision_id || ' runs ' || d.first_day || ' to ' || d.last_day || ', its days '
                 || coalesce(k.first_day || ' to ' || k.last_day, 'none')
          from erp.till_sales_import_decision d
          cross join lateral (select min(x.sale_day) as first_day, max(x.sale_day) as last_day
                                from erp.till_sales_import_day x where x.decision_id = d.decision_id) k
          where (k.first_day, k.last_day) is distinct from (d.first_day, d.last_day)
          union all
          select 'import ' || d.decision_id || ' counts ' || d.left_out_row_count || ' rows left out, and lists '
                 || coalesce((select sum((e.value ->> 'rows')::integer) from jsonb_array_elements(d.left_out) e), 0)
          from erp.till_sales_import_decision d
          where d.left_out_row_count
                <> coalesce((select sum((e.value ->> 'rows')::integer) from jsonb_array_elements(d.left_out) e), 0)
          union all
          select 'import ' || k.decision_id || ' has ' || k.n || ' lines, numbered to ' || k.m || ', from ' || d.row_count || ' rows'
          from (select l.decision_id, count(*) as n, max(l.line_no) as m from erp.till_sale_line l group by l.decision_id) k
          join erp.till_sales_import_decision d on d.decision_id = k.decision_id
          where k.n <> k.m or k.n > d.row_count
          union all
          select 'line ' || l.decision_id || ' ' || l.line_no || ' comes to ' || l.amount_minor || ' without VAT, from '
                 || l.stated_amount_minor || ' at ' || d.amounts_vat_bp || ' bp'
          from erp.till_sale_line l
          join erp.till_sales_import_decision d on d.decision_id = l.decision_id
          where l.amount_minor <> case when d.amounts_vat_bp = 0 then l.stated_amount_minor
                                       else round(l.stated_amount_minor::numeric * 10000 / (10000 + d.amounts_vat_bp))::bigint end
          union all
          select 'import ' || x.decision_id || ' covers ' || f.code || ', not a branch of its brand'
          from erp.till_sales_import_day x
          join erp.facility f on f.facility_id = x.branch_id
          join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
          where f.facility_type <> 'branch' or ou.brand_id <> x.brand_id
          union all
          select 'till product ' || p.code || ' is not first listed by the menu sync of its brand that names it'
          from erp.till_product p
          where p.first_menu_sync_id is not null
            and (p.till_product_id <> erp.till_product_id(p.brand_id, p.code)
                 or not exists (select 1 from erp.lazywait_menu_line_log l
                                 join erp.lazywait_menu_item m
                                   on m.brand_id = l.brand_id and m.menu_item_id = l.menu_item_id
                                where l.sync_id = p.first_menu_sync_id and l.outcome = 'new'
                                  and m.till_product_id = p.till_product_id))
          union all
          select 'till product ' || p.code || ' is not its code''s, or not first named by its first import'
          from erp.till_product p
          join erp.till_sales_import_decision f on f.decision_id = p.first_decision_id
          where p.till_product_id <> erp.till_product_id(p.brand_id, p.code)
             or not exists (select 1 from erp.till_sale_line l
                             where l.decision_id = p.first_decision_id and l.till_product_id = p.till_product_id)
             or exists (select 1 from erp.till_sale_line l
                          join erp.till_sales_import_decision e on e.decision_id = l.decision_id
                         where l.till_product_id = p.till_product_id and e.seq < f.seq)`,
  },
  {
    id: 'till-mappings-match-their-decisions',
    title: 'every till mapping has the lines it states, each an item of its product\'s brand that a sale can use',
    because:
      'ADR-0039 S5, I-7: the reads count a sale through the mapping in force on its day, line by ' +
      'line, so a mapping missing a line would under-count what sales should have used, and a ' +
      'clearing with lines would count what nobody mapped. A line is a raw ingredient, a ' +
      'semi-finished item, a finished product or packaging of the product\'s own brand, as the ' +
      'route asks.',
    sql: `select 'mapping ' || d.decision_id || ' states ' || d.line_count || ' lines, and has ' || k.n
                 || ' numbered to ' || coalesce(k.m, 0) as violation
          from erp.till_mapping_decision d
          cross join lateral (select count(*) as n, max(l.line_no) as m
                                from erp.till_mapping_line l where l.decision_id = d.decision_id) k
          where d.line_count <> k.n or k.n <> coalesce(k.m, 0)
          union all
          select 'mapping ' || l.decision_id || ' line ' || l.line_no || ' uses ' || i.code || ', a ' || i.item_kind
                 || case when i.brand_id <> p.brand_id then ' of another brand' else '' end
          from erp.till_mapping_line l
          join erp.till_mapping_decision d on d.decision_id = l.decision_id
          join erp.till_product p on p.till_product_id = d.till_product_id
          join erp.item i on i.item_id = l.item_id
          where i.brand_id <> p.brand_id
             or i.item_kind not in ('raw_ingredient', 'semi_finished', 'finished_product', 'packaging')`,
  },
  {
    id: 'stock-values-match-their-cost-ledger',
    title: 'every stock value is its cost ledger\'s latest entry, each entry follows from the one before, and a costed item holds its balance',
    because:
      'ADR-0042, I-8: a value in halalas per warehouse or factory and item, worked out entry by entry ' +
      'in the order of its decisions. Each cost entry\'s quantity and value follow from the one before ' +
      'it (in adds, out takes away, the adjustment is the rest); each costs its stock entry\'s own ' +
      'facility, item, direction and quantity, once, and every entry of a decision costed is costed; ' +
      'a purchase is valued at its order line\'s price for the packs received (P2: before VAT); a ' +
      'batch\'s output carries exactly what its ingredients took (C2); and once every decision of an ' +
      'item is costed, its value holds the balance 0020 holds. The warehouse re-averaged a column in ' +
      'place from a session setting, so no one could say how a cost came to be.',
    sql: `with c as (
            select x.*,
                   coalesce(lag(x.on_hand_after) over w, 0) as q0,
                   coalesce(lag(x.value_after_minor) over w, 0) as v0,
                   row_number() over (partition by x.facility_id, x.item_id order by x.cost_entry_id desc) as newest
              from erp.stock_cost_ledger x
            window w as (partition by x.facility_id, x.item_id order by x.cost_entry_id))
          select 'cost entry ' || c.cost_entry_id || ' does not follow from the one before it' as violation
          from c
          where c.on_hand_after <> c.q0 + case c.movement when 'in' then c.base_quantity when 'out' then -c.base_quantity else 0 end
             or c.value_after_minor <> c.v0 + case c.movement when 'in' then c.value_minor when 'out' then -c.value_minor else 0 end
                                       + c.adjustment_minor
          union all
          select 'value of ' || v.item_id || ' at ' || v.facility_id || ' is not its latest cost entry'
          from erp.stock_value v
          left join c on c.facility_id = v.facility_id and c.item_id = v.item_id and c.newest = 1
          where c.cost_entry_id is distinct from v.as_of_cost_entry_id
             or (c.on_hand_after, c.value_after_minor) is distinct from (v.on_hand, v.value_minor)
             or c.unit_cost_after is distinct from v.unit_cost
          union all
          select 'cost entry ' || c.cost_entry_id || ' is not of its stock entry'
          from c
          join erp.stock_ledger e on e.entry_id = c.entry_id
          where (e.decision_id, e.facility_id, e.item_id, e.direction, e.base_quantity)
                is distinct from (c.stock_decision_id, c.facility_id, c.item_id, c.movement, c.base_quantity)
          union all
          select 'entry ' || e.entry_id || ' of costed decision ' || e.decision_id || ' was never costed'
          from erp.stock_ledger e
          join erp.stock_costing_log k on k.decision_id = e.decision_id
          where not exists (select 1 from erp.stock_cost_ledger x where x.entry_id = e.entry_id)
          union all
          select 'receipt entry ' || c.entry_id || ' is worth ' || c.value_minor || ', not its order''s price'
          from c
          join erp.stock_ledger e on e.entry_id = c.entry_id
          join erp.purchase_receipt_line pr on pr.decision_id = e.decision_id and pr.line_no = e.line_no
          join erp.purchase_order_line ol on ol.purchase_order_id = pr.purchase_order_id and ol.line_no = pr.order_line_no
          where c.basis <> 'purchase' or c.value_minor <> round(e.quantity * ol.price_minor)
          union all
          select 'cash purchase entry ' || c.entry_id || ' is worth ' || c.value_minor || ', not what was paid before VAT'
          from c
          join erp.stock_ledger e on e.entry_id = c.entry_id
          join erp.cash_purchase_line l on l.decision_id = e.decision_id and l.line_no = e.line_no
          where c.basis <> 'cash' or c.value_minor <> erp.cash_purchase_net_minor(l.amount_minor, l.vat_included)
          union all
          select 'batch ' || k.decision_id || ' made ' || coalesce(i.made, 0) || ', not the ' || coalesce(o.used, 0) || ' it used'
          from erp.stock_costing_log k
          join erp.stock_decision d on d.decision_id = k.decision_id and d.kind = 'production'
          left join (select stock_decision_id, sum(value_minor) as made, bool_or(basis = 'none') as unknown
                       from erp.stock_cost_ledger where movement = 'in' group by 1) i on i.stock_decision_id = d.decision_id
          left join (select stock_decision_id, sum(value_minor) as used, bool_or(basis = 'none') as unknown
                       from erp.stock_cost_ledger where movement = 'out' group by 1) o on o.stock_decision_id = d.decision_id
          where case when coalesce(o.unknown, false) then coalesce(i.made, 0) <> 0 or not coalesce(i.unknown, false)
                     else coalesce(i.made, 0) <> coalesce(o.used, 0) end
          union all
          select 'value of ' || b.item_id || ' at ' || b.facility_id || ' holds ' || coalesce(v.on_hand::text, 'nothing')
                 || ', not its balance''s ' || b.on_hand
          from erp.stock_balance b
          left join erp.stock_value v on v.facility_id = b.facility_id and v.item_id = b.item_id
          where v.on_hand is distinct from b.on_hand
            and not exists (select 1 from erp.stock_ledger e
                             where e.facility_id = b.facility_id and e.item_id = b.item_id
                               and not exists (select 1 from erp.stock_costing_log k where k.decision_id = e.decision_id))
            and not exists (select 1 from erp.stock_count_log e
                             where e.facility_id = b.facility_id and e.item_id = b.item_id
                               and not exists (select 1 from erp.stock_costing_log k where k.decision_id = e.decision_id))`,
  },
  {
    id: 'lot-alerts-match-their-lots',
    title: 'every lot alert is of a lot that held something, at the expiry it has, and each of its notifications names that lot',
    because:
      'ADR-0037 §7, L4: the bell tells a lot due or expired once, when it is read, from erp.lot_alert_log. ' +
      'An alert must be of its lot\'s facility and item, at the lot\'s own expiry (which never ' +
      'changes), found no earlier than the lot began; and each notification of it must be of its ' +
      'kind, at its facility, and hold exactly one item: the alert\'s lot and item, its quantity and ' +
      'its expiry. A notification naming another lot would send a person to stock nobody warned of.',
    sql: `select 'alert ' || a.alert_id || ' is of lot ' || a.lot_id || ' as it is not' as violation
          from erp.lot_alert_log a
          join erp.stock_lot l on l.lot_id = a.lot_id
          where (l.facility_id, l.item_id) is distinct from (a.facility_id, a.item_id)
             or l.expires_on is distinct from a.expires_on
             or a.business_date < l.begun_on
          union all
          select 'notification ' || n.notification_id || ' does not name its alert''s lot'
          from erp.notification n
          join erp.lot_alert_log a on a.alert_id = n.lot_alert_id
          where n.kind <> a.kind or n.facility_id <> a.facility_id
             or jsonb_array_length(n.data -> 'items') <> 1
             or n.data -> 'items' -> 0 is distinct from jsonb_build_object(
                  'item_id', a.item_id, 'on_hand', trim_scale(a.on_hand)::text,
                  'lot_id', a.lot_id, 'expires_on', to_char(a.expires_on, 'YYYY-MM-DD'))`,
  },
  {
    id: 'branch-order-notifications-match-their-decisions',
    title: 'every branch order notification is of its decision\'s kind, told at the side that did not make it, to someone other than who did',
    because:
      'ADR-0034 question 4 (0032): a branch order decision tells the other side. The supplier is told ' +
      'of an order placed, changed, received, or withdrawn while it waited; the branch of everything ' +
      'else. A notification at the wrong side tells the person who acted of their own work and leaves ' +
      'the side it was for in the dark; one to the actor is the same mistake in one row. Its data holds ' +
      'the order\'s id and nothing more (SUP-007). Asked again after the probes, which place, approve, ' +
      'send and cancel orders through the routes.',
    sql: `select 'notification ' || n.notification_id || ' is not told as decision ' || d.decision_id || ' is' as violation
          from erp.notification n
          join erp.branch_order_decision d on d.decision_id = n.branch_order_decision_id
          where n.kind <> case when d.kind like 'order\\_%' then 'branch_' || d.kind else 'branch_order_' || d.kind end
             or n.recipient_id = d.actor_id
             or n.data <> jsonb_build_object('branch_order_id', d.branch_order_id)
             or n.facility_id <> case
                  when d.kind in ('order_placed', 'order_changed', 'order_received') then d.supplier_id
                  when d.kind = 'order_cancelled' and (select p.state from erp.branch_order_decision p
                                                        where p.branch_order_id = d.branch_order_id and p.seq < d.seq
                                                        order by p.seq desc limit 1) = 'pending' then d.supplier_id
                  else d.branch_id end`,
  },
  {
    id: 'approval-notifications-match-their-decisions',
    title: 'every approval notification is of its decision\'s kind, told where its record is read, to someone other than who decided',
    because:
      'ADR-0103 (0094): what waits for an approval tells whoever may approve it, never its asker, and ' +
      'only when it truly waits (an order raised pending, an invoice recorded pending, a request or ' +
      'change asked); an approval or a rejection tells the asker, never whoever decided. An order\'s ' +
      'line is told at its facility, finance\'s at none. A payment marked paid tells its raiser too, ' +
      'never whoever marked it (0230, A2). Its data holds the record\'s id and nothing ' +
      'more (SUP-007): no amount reaches the bell.',
    sql: `select 'notification ' || n.notification_id || ' is not told as purchase order decision ' || d.decision_id || ' is' as violation
          from erp.notification n
          join erp.purchase_order_decision d on d.decision_id = n.purchase_order_decision_id
          where n.kind is distinct from case when d.kind = 'order_raised' and d.state = 'pending' then 'purchase_order_waiting'
                               when d.kind = 'order_approved' then 'purchase_order_approved'
                               when d.kind = 'order_rejected' then 'purchase_order_rejected' end
             or n.recipient_id = d.actor_id
             or n.facility_id is distinct from d.facility_id
             or n.data <> jsonb_build_object('purchase_order_id', d.purchase_order_id)
             or (n.kind <> 'purchase_order_waiting' and n.recipient_id is distinct from
                   (select r.actor_id from erp.purchase_order_decision r
                     where r.purchase_order_id = d.purchase_order_id and r.kind = 'order_raised'))
          union all
          select 'notification ' || n.notification_id || ' is not told as invoice decision ' || d.decision_id || ' is'
          from erp.notification n
          join erp.supplier_invoice_decision d on d.decision_id = n.supplier_invoice_decision_id
          where n.kind is distinct from case when d.kind = 'invoice_recorded' and d.state = 'pending' then 'supplier_invoice_waiting'
                               when d.kind = 'invoice_approved' then 'supplier_invoice_approved'
                               when d.kind = 'invoice_rejected' then 'supplier_invoice_rejected' end
             or n.recipient_id = d.actor_id
             or n.facility_id is not null
             or n.data <> jsonb_build_object('supplier_invoice_id', d.supplier_invoice_id)
             or (n.kind <> 'supplier_invoice_waiting' and n.recipient_id is distinct from
                   (select r.actor_id from erp.supplier_invoice_decision r
                     where r.supplier_invoice_id = d.supplier_invoice_id and r.kind = 'invoice_recorded'))
          union all
          select 'notification ' || n.notification_id || ' is not told as payment request decision ' || d.decision_id || ' is'
          from erp.notification n
          join erp.payment_request_decision d on d.decision_id = n.payment_request_decision_id
          where n.kind is distinct from case d.kind when 'request_raised' then 'payment_request_waiting'
                               when 'request_approved' then 'payment_request_approved'
                               when 'request_rejected' then 'payment_request_rejected'
                               when 'request_paid' then 'payment_request_paid' end
             or n.recipient_id = d.actor_id
             or n.facility_id is not null
             or n.data <> jsonb_build_object('payment_request_id', d.payment_request_id)
             or (n.kind <> 'payment_request_waiting' and n.recipient_id is distinct from
                   (select r.actor_id from erp.payment_request_decision r
                     where r.payment_request_id = d.payment_request_id and r.kind = 'request_raised'))
          union all
          select 'notification ' || n.notification_id || ' is not told as payment change decision ' || d.decision_id || ' is'
          from erp.notification n
          join erp.payment_change_decision d on d.decision_id = n.payment_change_decision_id
          where n.kind is distinct from case d.kind when 'change_requested' then 'payment_change_waiting'
                               when 'change_approved' then 'payment_change_approved'
                               when 'change_rejected' then 'payment_change_rejected' end
             or n.recipient_id = d.actor_id
             or n.facility_id is not null
             or n.data <> jsonb_build_object('payment_change_id', d.payment_change_id)
             or (n.kind <> 'payment_change_waiting' and n.recipient_id is distinct from
                   (select r.actor_id from erp.payment_change_decision r
                     where r.payment_change_id = d.payment_change_id and r.kind = 'change_requested'))`,
  },
  {
    id: 'role-permissions-match-their-decisions',
    title: 'every permission a role decision spoke of is held or not as its latest decision left it, and every role made by one has its names',
    because:
      'ADR-0070. erp.role_permission carries no stamp, because every module migration and the ' +
      'seed go on inserting the permissions their routes need, and none of those is a decision. ' +
      'So the log is held where it has spoken: for each role, capability and action named by ' +
      'erp.role_permission_log, the permission is held if and only if its latest entry granted ' +
      'it; each role created, renamed or retired by a decision has the names and the status its ' +
      'latest such decision left; and a retired role is held by nobody (R3). The protected ' +
      'administrator holds every action it was ever given on a protected capability (R2, ' +
      'CAP-P08). Asked of the seed and again after the probes, which create, change and retire ' +
      'roles through the routes.',
    sql: `select 'role ' || l.role_key || ' ' || l.capability_key || ' ' || l.action || ' should be ' || l.change as violation
          from (select distinct on (d.role_key, x.capability_key, x.action) d.role_key, x.capability_key, x.action, x.change
                from erp.role_permission_log x
                join erp.role_decision d on d.decision_id = x.decision_id
                order by d.role_key, x.capability_key, x.action, d.seq desc) l
          where (l.change = 'granted') <> exists (
                  select 1 from erp.role_permission rp
                  where rp.role_key = l.role_key and rp.capability_key = l.capability_key and rp.action = l.action)
          union all
          select 'role ' || n.role_key || ' does not have the names its latest decision gave it'
          from (select distinct on (d.role_key) d.role_key, d.name_en, d.name_ar
                from erp.role_decision d where d.kind in ('role_created', 'role_renamed')
                order by d.role_key, d.seq desc) n
          join erp.role r on r.role_key = n.role_key
          where (r.name_en, r.name_ar) is distinct from (n.name_en, n.name_ar)
          union all
          select 'role ' || r.role_key || ' is ' || r.status || ', not as its decisions left it'
          from erp.role r
          where (r.status = 'retired') <> exists (select 1 from erp.role_decision d
                                                   where d.role_key = r.role_key and d.kind = 'role_retired')
          union all
          select 'role ' || r.role_key || ' is created by a decision, but was not new then'
          from erp.role r
          where (select count(*) from erp.role_decision d where d.role_key = r.role_key and d.kind = 'role_created') > 1
             or exists (select 1 from erp.role_decision d where d.role_key = r.role_key and d.kind = 'role_created'
                          and exists (select 1 from erp.role_decision e where e.role_key = r.role_key and e.seq < d.seq))
          union all
          select 'retired role ' || pr.role_key || ' is held by ' || pr.person_id
          from erp.person_role pr join erp.role r on r.role_key = pr.role_key
          where r.status = 'retired'
          union all
          select 'protected role ' || r.role_key || ' lost ' || x.capability_key || ' ' || x.action
          from erp.role r
          join erp.role_decision d on d.role_key = r.role_key
          join erp.role_permission_log x on x.decision_id = d.decision_id and x.change = 'revoked'
          join erp.capability c on c.capability_key = x.capability_key and c.protected
          where r.protected`,
  },
  {
    id: 'role-guard-triggers-exist',
    title: 'erp.role carries its enabled guard triggers, TRUNCATE included',
    because:
      'ADR-0070 R3: a role keeps its key and protection, is retired and never deleted, and a ' +
      'retirement is final, binding the owner too. The logs are covered by ' +
      'every-decision-log-is-append-only; the role is held here.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.role'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.role_is_fixed()'::regprocedure),
                  ('erp.role'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.role_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'supplier-invoices-match-their-decisions',
    title: 'every supplier invoice equals its record and its latest decision, totals its lines, and kept its check',
    because:
      'I-8 and ADR-0060: a payment will be requested against the projection, not the log, so an invoice ' +
      'that drifted from its decisions would be paid at a figure, or in a state, nobody recorded. Keys bind ' +
      'the stamps; these are the rules no key states: the header is its record\'s, the state its latest ' +
      'decision\'s, the subtotal the sum of its lines, a matched invoice differs nowhere and a pending one ' +
      'somewhere, its order was approved or closed, and no supplier has two standing invoices of one number. ' +
      'An invoice on a contractor\'s bill (0108) is that bill as billed, has no lines, is checked against the ' +
      'bill\'s amount, stands alone on its bill, and its bill is not voided under it. ' +
      'Asked of the seed and again after the probes, which record invoices through the route.',
    sql: `select 'invoice ' || i.number || ' is not its record' as violation
          from erp.supplier_invoice i
          join erp.supplier_invoice_decision r on r.decision_id = i.recorded_decision_id
          where (r.supplier_id, r.purchase_order_id, r.maintenance_contractor_bill_id, r.number, r.number_key,
                 r.invoice_date, r.due_date, r.currency, r.vat_rate_bp, r.subtotal_minor, r.vat_minor, r.total_minor,
                 r.expected_vat_minor, r.vat_differs, r.total_differs, r.bill_differs, r.actor_id, r.decided_at)
                is distinct from
                (i.supplier_id, i.purchase_order_id, i.maintenance_contractor_bill_id, i.number, i.number_key,
                 i.invoice_date, i.due_date, i.currency, i.vat_rate_bp, i.subtotal_minor, i.vat_minor, i.total_minor,
                 i.expected_vat_minor, i.vat_differs, i.total_differs, i.bill_differs, i.recorded_by, i.recorded_at)
          union all
          select 'invoice ' || i.number || ' is not in the state of its latest decision'
          from erp.supplier_invoice i
          join erp.supplier_invoice_decision d on d.decision_id = i.as_of_decision_id
          where d.state <> i.state
             or exists (select 1 from erp.supplier_invoice_decision l
                         where l.supplier_invoice_id = i.supplier_invoice_id and l.seq > d.seq)
          union all
          select 'invoice ' || i.number || ' is ' || i.subtotal_minor || ' before VAT, not the sum of its lines'
          from erp.supplier_invoice i
          where i.purchase_order_id is not null
            and (i.subtotal_minor <> (select coalesce(sum(l.amount_minor), 0) from erp.supplier_invoice_line l
                                       where l.supplier_invoice_id = i.supplier_invoice_id)
                 or not exists (select 1 from erp.supplier_invoice_line l where l.supplier_invoice_id = i.supplier_invoice_id))
          union all
          select 'invoice ' || i.number || ' is ' || r.state || ' as recorded, against its own check'
          from erp.supplier_invoice i
          join erp.supplier_invoice_decision r on r.decision_id = i.recorded_decision_id
          where (r.state = 'pending') <> (i.vat_differs or i.total_differs or coalesce(i.bill_differs, false) or exists (
                  select 1 from erp.supplier_invoice_line l
                   where l.supplier_invoice_id = i.supplier_invoice_id and (l.price_differs or l.quantity_differs)))
             or i.expected_vat_minor <> round(i.subtotal_minor * i.vat_rate_bp / 10000.0)
          union all
          select 'invoice ' || i.number || ' bills ' || o.number || ', which is ' || o.state
          from erp.supplier_invoice i
          join erp.purchase_order o on o.purchase_order_id = i.purchase_order_id
          where o.state not in ('approved', 'closed') or i.vat_rate_bp <> o.vat_rate_bp or i.supplier_id <> o.supplier_id
             or i.facility_id <> o.facility_id
          union all
          select 'invoice line ' || i.number || '/' || l.line_no || ' bills another order''s line, or not at its price'
          from erp.supplier_invoice i
          join erp.supplier_invoice_line l on l.supplier_invoice_id = i.supplier_invoice_id
          join erp.purchase_order_line ol on ol.purchase_order_id = l.purchase_order_id and ol.line_no = l.order_line_no
          where l.purchase_order_id <> i.purchase_order_id or l.order_price_minor <> ol.price_minor
          union all
          select 'supplier ' || i.supplier_id || ' has two standing invoices numbered ' || i.number_key
          from erp.supplier_invoice i
          where i.state not in ('rejected', 'voided')
          group by i.supplier_id, i.number_key
          having count(*) > 1
          union all
          select 'invoice ' || i.number || ' stands on bill ' || b.bill_number || ' but is not that bill as billed'
          from erp.supplier_invoice i
          join erp.maintenance_contractor_bill b on b.bill_id = i.maintenance_contractor_bill_id
          where i.number <> b.bill_number or i.number_key <> b.number_key or i.invoice_date <> b.billed_on
             or i.bill_differs <> (i.total_minor <> b.amount_minor) or i.subtotal_minor <> i.total_minor - i.vat_minor
             or i.total_differs
             or exists (select 1 from erp.supplier_invoice_line l where l.supplier_invoice_id = i.supplier_invoice_id)
          union all
          select 'bill ' || b.bill_number || ' is voided with invoice ' || i.number || ' standing on it'
          from erp.supplier_invoice i
          join erp.maintenance_contractor_bill b on b.bill_id = i.maintenance_contractor_bill_id
          join erp.maintenance_contractor_bill_void v on v.bill_id = b.bill_id
          where i.state not in ('rejected', 'voided')
          union all
          select 'bill ' || i.maintenance_contractor_bill_id || ' has two standing invoices'
          from erp.supplier_invoice i
          where i.maintenance_contractor_bill_id is not null and i.state not in ('rejected', 'voided')
          group by i.maintenance_contractor_bill_id
          having count(*) > 1`,
  },
  {
    id: 'payment-requests-match-their-decisions',
    title: 'every payment request equals its raise and its latest decision, and no invoice is asked for more than it is to pay',
    because:
      'I-8 and ADR-0061: what is paid is read from the projection, so a request that drifted from its ' +
      'decisions would be paid at an amount, or in a state, nobody decided. Keys bind the stamps and the ' +
      'invoice\'s supplier; these are the rules no key states: the request is its raise\'s, its state its ' +
      'latest decision\'s, an approval is never its raiser\'s, a paid request was approved first, the ' +
      'standing requests of an invoice ask for no more than its amount to pay (0052), a payment is taken back ' +
      'only by an approved payment change, an approval\'s repeats checked are invoices of its supplier and ' +
      'total within 30 days (0053), and an invoice a request stands on ' +
      'is matched or approved. Asked of the seed and again after the probes, which raise requests through ' +
      'the route.',
    sql: `select 'payment request ' || r.payment_request_id || ' is not its raise' as violation
          from erp.payment_request r
          join erp.payment_request_decision d on d.decision_id = r.raised_decision_id
          where (d.supplier_invoice_id, d.recurring_payment_id, d.due_on, d.supplier_id, d.currency, d.amount_minor,
                 d.pay_by, d.actor_id, d.decided_at, d.expense_category_id, d.cost_centre_id)
                is distinct from
                (r.supplier_invoice_id, r.recurring_payment_id, r.due_on, r.supplier_id, r.currency, r.amount_minor,
                 r.pay_by, r.requested_by, r.requested_at, r.expense_category_id, r.cost_centre_id)
          union all
          select 'payment request ' || r.payment_request_id || ' is not in the state of its latest decision'
          from erp.payment_request r
          join erp.payment_request_decision d on d.decision_id = r.as_of_decision_id
          where d.state <> r.state
             or exists (select 1 from erp.payment_request_decision l
                         where l.payment_request_id = r.payment_request_id and l.seq > d.seq)
          union all
          select 'payment request ' || r.payment_request_id || ' was ' || d.kind || ' by the person who raised it'
          from erp.payment_request r
          join erp.payment_request_decision d on d.payment_request_id = r.payment_request_id
          where d.kind in ('request_approved', 'request_rejected') and d.actor_id = r.requested_by
          union all
          select 'payment request ' || r.payment_request_id || ' is paid without an approval before it'
          from erp.payment_request r
          join erp.payment_request_decision p on p.payment_request_id = r.payment_request_id and p.kind = 'request_paid'
          where not exists (select 1 from erp.payment_request_decision a
                             where a.payment_request_id = r.payment_request_id and a.kind = 'request_approved'
                               and a.seq < p.seq)
          union all
          select 'invoice ' || i.number || ' is asked for ' || sum(r.amount_minor) || ' halalas of its '
                 || erp.supplier_invoice_payable(i.supplier_invoice_id) || ' to pay'
          from erp.supplier_invoice i
          join erp.payment_request r on r.supplier_invoice_id = i.supplier_invoice_id
          where r.state in ('requested', 'approved', 'paid')
          group by i.supplier_invoice_id, i.number
          having sum(r.amount_minor) > erp.supplier_invoice_payable(i.supplier_invoice_id)
          union all
          select 'payment request ' || r.payment_request_id || ' was approved having checked ' || c.checked
                 || ', which is no invoice of its supplier and total within 30 days'
          from erp.payment_request r
          join erp.payment_request_decision d on d.payment_request_id = r.payment_request_id
          join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
          cross join lateral unnest(d.repeats_checked) as c(checked)
          where not exists (select 1 from erp.supplier_invoice o
                             where o.supplier_invoice_id = c.checked and o.supplier_invoice_id <> i.supplier_invoice_id
                               and o.supplier_id = i.supplier_id and o.total_minor = i.total_minor
                               and o.invoice_date between i.invoice_date - 30 and i.invoice_date + 30)
          union all
          select 'payment request ' || d.payment_request_id || ' was taken back by ' || d.decision_id
                 || ', which is no approved payment change taking it back'
          from erp.payment_request_decision d
          where d.kind = 'request_unpaid'
            and not exists (select 1 from erp.payment_change_decision a
                             join erp.payment_change c on c.payment_change_id = a.payment_change_id
                             where a.decision_id = d.decision_id and a.kind = 'change_approved'
                               and c.change_kind = 'payment_reversal' and c.payment_request_id = d.payment_request_id
                               and a.actor_id = d.actor_id)
          union all
          select 'invoice ' || i.number || ' is ' || i.state || ' with a payment request standing on it'
          from erp.supplier_invoice i
          where i.state not in ('matched', 'approved')
            and exists (select 1 from erp.payment_request r
                         where r.supplier_invoice_id = i.supplier_invoice_id and r.state in ('requested', 'approved', 'paid'))`,
  },  {
    id: 'payment-changes-match-their-decisions',
    title: 'every payment change equals its request and its latest decision, decided by someone who did not ask it',
    because:
      'I-8 and ADR-0062: an invoice\'s amount to pay is read from the approved changes in the projection, ' +
      'so a change that drifted from its decisions would pay an amount nobody approved. Keys bind the ' +
      'stamps and a reversal\'s request to its invoice; these are the rules no key states: the change is its ' +
      'request\'s, its state its latest decision\'s, an approval or rejection is never its asker\'s, and an ' +
      'approved reversal took its request back in the request\'s own log. Asked of the seed and again after ' +
      'the probes, which ask and approve changes through the routes.',
    sql: `select 'payment change ' || c.payment_change_id || ' is not its request' as violation
          from erp.payment_change c
          join erp.payment_change_decision d on d.decision_id = c.requested_decision_id
          where (d.change_kind, d.supplier_invoice_id, d.adjustment, d.amount_minor, d.payment_request_id, d.actor_id,
                 d.decided_at)
                is distinct from
                (c.change_kind, c.supplier_invoice_id, c.adjustment, c.amount_minor, c.payment_request_id,
                 c.requested_by, c.requested_at)
          union all
          select 'payment change ' || c.payment_change_id || ' is not in the state of its latest decision'
          from erp.payment_change c
          join erp.payment_change_decision d on d.decision_id = c.as_of_decision_id
          where d.state <> c.state
             or exists (select 1 from erp.payment_change_decision l
                         where l.payment_change_id = c.payment_change_id and l.seq > d.seq)
          union all
          select 'payment change ' || c.payment_change_id || ' was ' || d.kind || ' by the person who asked it'
          from erp.payment_change c
          join erp.payment_change_decision d on d.payment_change_id = c.payment_change_id
          where d.kind in ('change_approved', 'change_rejected') and d.actor_id = c.requested_by
          union all
          select 'payment change ' || c.payment_change_id || ' took back a payment its request never recorded'
          from erp.payment_change c
          where c.change_kind = 'payment_reversal' and c.state = 'approved'
            and not exists (select 1 from erp.payment_request_decision u
                             where u.decision_id = c.as_of_decision_id and u.kind = 'request_unpaid'
                               and u.payment_request_id = c.payment_request_id)`,
  },
  {
    id: 'recurring-payments-match-their-decisions',
    title: 'every recurring payment equals its latest decision, and every request it raised is its occurrence\'s',
    because:
      'I-8 and ADR-0065: the sweep reads the projection to raise payment requests, so a recurring payment ' +
      'that drifted from its decisions would ask for money nobody set, or on a day nobody chose. Keys bind ' +
      'the stamps and a request\'s supplier; these are the rules no key states: the recurring payment is its ' +
      'latest decision whole, a raise names a request of that recurring payment, due on the day raised for, ' +
      'for its amount, raised by whoever set it in the same moment, and every occurrence falls on its ' +
      'start moved on by whole periods. Asked of the seed and again after the probes.',
    sql: `select 'recurring payment ' || p.recurring_payment_id || ' is not its latest decision' as violation
          from erp.recurring_payment p
          join erp.recurring_payment_decision d on d.decision_id = p.as_of_decision_id
          where (d.supplier_id, d.title, d.currency, d.amount_minor, d.every_months, d.starts_on, d.next_due,
                 d.ends_on, d.status, d.set_by, d.expense_category_id, d.cost_centre_id)
                is distinct from (p.supplier_id, p.title, p.currency, p.amount_minor, p.every_months, p.starts_on,
                                  p.next_due, p.ends_on, p.status, p.set_by, p.expense_category_id, p.cost_centre_id)
             or exists (select 1 from erp.recurring_payment_decision l
                         where l.recurring_payment_id = p.recurring_payment_id and l.seq > d.seq)
          union all
          select 'recurring payment ' || d.recurring_payment_id || ' has no projection'
          from erp.recurring_payment_decision d
          where not exists (select 1 from erp.recurring_payment p where p.recurring_payment_id = d.recurring_payment_id)
          union all
          select 'recurring payment ' || d.recurring_payment_id || ' raised request ' || d.payment_request_id
                 || ' that is not its occurrence'
          from erp.recurring_payment_decision d
          left join erp.payment_request r on r.payment_request_id = d.payment_request_id
          left join erp.payment_request_decision q on q.decision_id = r.raised_decision_id
          where d.kind = 'recurring_raised'
            and (r.payment_request_id is null
                 or (r.recurring_payment_id, r.due_on, r.pay_by, r.supplier_id, r.amount_minor, r.requested_by,
                     r.expense_category_id, r.cost_centre_id)
                    is distinct from (d.recurring_payment_id, d.raised_for, d.raised_for, d.supplier_id,
                                      d.amount_minor, d.set_by, d.expense_category_id, d.cost_centre_id)
                 or q.decided_at <> d.decided_at
                 or d.next_due <> erp.recurring_payment_next_after(d.starts_on, d.every_months, d.raised_for)
                 or d.raised_for <> (d.starts_on + make_interval(months => d.every_months * (
                      ((extract(year from d.raised_for)::integer - extract(year from d.starts_on)::integer) * 12
                       + extract(month from d.raised_for)::integer - extract(month from d.starts_on)::integer)
                      / d.every_months)))::date)
          union all
          select 'payment request ' || r.payment_request_id || ' stands on recurring payment '
                 || r.recurring_payment_id || ' but no raise of it names it'
          from erp.payment_request r
          where r.recurring_payment_id is not null
            and not exists (select 1 from erp.recurring_payment_decision d
                             where d.payment_request_id = r.payment_request_id and d.kind = 'recurring_raised'
                               and d.recurring_payment_id = r.recurring_payment_id)`,
  },
  {
    id: 'expense-categories-and-cost-centres-match-their-decisions',
    title: 'every expense category and cost centre equals its latest decision, and only a cost centre older than its log was recorded by nobody',
    because:
      'I-8 and ADR-0066: every payment request names a category and a cost centre from these lists, and budgets ' +
      '(gap 46) will count spend by them, so a list that drifted from its decisions would put money under a ' +
      'heading nobody set. Keys bind the stamps; these are the rules no key states: each is its latest decision ' +
      'whole, every decision has its projection, and each has one beginning. Asked of the seed and again after ' +
      'the probes.',
    sql: `select 'expense category ' || c.expense_category_id || ' is not its latest decision' as violation
          from erp.expense_category c
          join erp.expense_category_decision d on d.decision_id = c.as_of_decision_id
          where (d.code, d.name_en, d.name_ar, d.status) is distinct from (c.code, c.name_en, c.name_ar, c.status)
             or exists (select 1 from erp.expense_category_decision l
                         where l.expense_category_id = c.expense_category_id and l.seq > d.seq)
          union all
          select 'expense category ' || d.expense_category_id || ' has no projection'
          from erp.expense_category_decision d
          where not exists (select 1 from erp.expense_category c where c.expense_category_id = d.expense_category_id)
          union all
          select 'cost centre ' || c.cost_centre_id || ' is not its latest decision'
          from erp.cost_centre c
          join erp.cost_centre_decision d on d.decision_id = c.as_of_decision_id
          where (d.facility_id, d.department_id, d.code, d.name_en, d.name_ar, d.status)
                is distinct from (c.facility_id, c.department_id, c.code, c.name_en, c.name_ar, c.status)
             or exists (select 1 from erp.cost_centre_decision l
                         where l.cost_centre_id = c.cost_centre_id and l.seq > d.seq)
          union all
          select 'cost centre ' || d.cost_centre_id || ' has no projection'
          from erp.cost_centre_decision d
          where not exists (select 1 from erp.cost_centre c where c.cost_centre_id = d.cost_centre_id)
          union all
          select 'cost centre ' || x.cost_centre_id || ' has ' || x.births || ' beginnings'
          from (select d.cost_centre_id,
                       count(*) filter (where d.kind = 'cost_centre_recorded'
                                           or d.seq = (select min(f.seq) from erp.cost_centre_decision f
                                                        where f.cost_centre_id = d.cost_centre_id)) as births,
                       bool_or(d.kind = 'cost_centre_recorded' and d.seq <> (select min(f.seq) from erp.cost_centre_decision f
                                                                            where f.cost_centre_id = d.cost_centre_id)) as late
                  from erp.cost_centre_decision d group by d.cost_centre_id) x
          where x.births <> 1 or x.late`,
  },
  {
    id: 'budgets-match-their-decisions',
    title: 'every budget equals its latest decision, began with a proposal, and was approved by someone who did not propose it',
    because:
      'I-8 and ADR-0067: the CFO approves every budget the accountant proposes (the owner, 2026-12-17), and the ' +
      'CFO is warned on a request by the figure in force, so a budget that drifted from its decisions would ' +
      'warn against a figure nobody approved. Keys bind the stamps; these are the rules no key states. Asked ' +
      'of the seed and again after the probes.',
    sql: `select 'budget ' || b.budget_id || ' is not its latest decision' as violation
          from erp.budget b
          join erp.budget_decision d on d.decision_id = b.as_of_decision_id
          where (d.month, d.expense_category_id, d.cost_centre_id, d.approved_minor, d.proposed_minor)
                is distinct from (b.month, b.expense_category_id, b.cost_centre_id, b.approved_minor, b.proposed_minor)
             or exists (select 1 from erp.budget_decision l where l.budget_id = b.budget_id and l.seq > d.seq)
             or (b.approved_decision_id is not null and not exists (
                   select 1 from erp.budget_decision a where a.decision_id = b.approved_decision_id
                      and a.budget_id = b.budget_id and a.kind = 'budget_approved' and a.approved_minor = b.approved_minor))
          union all
          select 'budget ' || d.budget_id || ' has no projection'
          from erp.budget_decision d
          where not exists (select 1 from erp.budget b where b.budget_id = d.budget_id)
          union all
          select 'budget ' || f.budget_id || ' began with ' || f.kind
          from erp.budget_decision f
          where f.seq = (select min(x.seq) from erp.budget_decision x where x.budget_id = f.budget_id)
            and f.kind <> 'budget_proposed'
          union all
          select 'budget decision ' || a.decision_id || ' was approved by whoever proposed it'
          from erp.budget_decision a
          where a.kind in ('budget_approved', 'budget_rejected')
            and a.actor_id = (select p.actor_id from erp.budget_decision p
                               where p.budget_id = a.budget_id and p.kind = 'budget_proposed' and p.seq < a.seq
                               order by p.seq desc limit 1)`,
  },
  {
    id: 'payment-splits-match-their-decisions',
    title: 'every payment request\'s split is its latest split decision, and a set split\'s parts add up to the request exactly',
    because:
      'ADR-0303: a budget counts a split request\'s parts where they fall, so a split that drifted from its ' +
      'decisions, or parts that did not add up, would count money nobody charged there. Asked of the seed and ' +
      'again after the probes.',
    sql: `select 'payment request ' || r.payment_request_id || ' is not its latest split decision' as violation
          from erp.payment_request r
          left join lateral (select d.decision_id, d.kind from erp.payment_split_decision d
                              where d.payment_request_id = r.payment_request_id order by d.seq desc limit 1) l on true
          where r.split_decision_id is distinct from (case when l.kind = 'split_set' then l.decision_id end)
          union all
          select 'split ' || d.decision_id || ' has ' || count(s.line_no) || ' parts adding up to ' ||
                 coalesce(sum(s.amount_minor), 0) || ' of ' || r.amount_minor
          from erp.payment_split_decision d
          join erp.payment_request r on r.payment_request_id = d.payment_request_id
          left join erp.payment_split_share s on s.decision_id = d.decision_id
          where d.kind = 'split_set'
          group by d.decision_id, r.amount_minor
          having count(s.line_no) not between 2 and 30 or coalesce(sum(s.amount_minor), 0) <> r.amount_minor
          union all
          select 'cleared split ' || d.decision_id || ' has parts'
          from erp.payment_split_decision d
          where d.kind = 'split_cleared' and exists (select 1 from erp.payment_split_share s where s.decision_id = d.decision_id)`,
  },
  {
    id: 'petty-cash-matches-its-decisions',
    title: 'every petty cash box and top-up equals its latest decision, was approved by someone who did not ask, and every spend keeps one to three receipts',
    because:
      'I-8 and ADR-0068: the CFO approves every box and top-up the accountant asks for (the owner, 2026-12-17), ' +
      'a keeper spends only from what is in the box and within its cap, and every spend shows its receipt. A box ' +
      'that drifted from its decisions would let a keeper nobody approved spend. Keys bind the stamps; these are ' +
      'the rules no key states. Asked of the seed and again after the probes.',
    sql: `select 'petty cash box ' || b.box_id || ' is not its latest decision' as violation
          from erp.petty_cash_box b
          join erp.petty_cash_box_decision d on d.decision_id = b.as_of_decision_id
          where (d.facility_id, d.code, d.name, d.approved_keeper_id, d.approved_float_minor, d.approved_cap_minor,
                 d.proposed_keeper_id, d.proposed_float_minor, d.proposed_cap_minor, d.status)
                is distinct from (b.facility_id, b.code, b.name, b.keeper_id, b.float_minor, b.cap_minor,
                 b.proposed_keeper_id, b.proposed_float_minor, b.proposed_cap_minor, b.status)
             or exists (select 1 from erp.petty_cash_box_decision l where l.box_id = b.box_id and l.seq > d.seq)
          union all
          select 'petty cash box ' || f.box_id || ' began with ' || f.kind
          from erp.petty_cash_box_decision f
          where f.seq = (select min(x.seq) from erp.petty_cash_box_decision x where x.box_id = f.box_id)
            and f.kind <> 'box_proposed'
          union all
          select 'petty cash box decision ' || a.decision_id || ' was decided by whoever proposed it'
          from erp.petty_cash_box_decision a
          where a.kind in ('box_approved', 'box_rejected')
            and a.actor_id = (select p.actor_id from erp.petty_cash_box_decision p
                               where p.box_id = a.box_id and p.kind = 'box_proposed' and p.seq < a.seq
                               order by p.seq desc limit 1)
          union all
          select 'top-up ' || t.top_up_id || ' is not its latest decision'
          from erp.petty_cash_top_up t
          join erp.petty_cash_top_up_decision d on d.decision_id = t.as_of_decision_id
          where (d.box_id, d.state, d.amount_minor, d.handed_on, d.way, d.reference)
                is distinct from (t.box_id, t.state, t.amount_minor, t.handed_on, t.way, t.reference)
             or exists (select 1 from erp.petty_cash_top_up_decision l where l.top_up_id = t.top_up_id and l.seq > d.seq)
             or not exists (select 1 from erp.petty_cash_top_up_decision r where r.top_up_id = t.top_up_id
                              and r.kind = 'top_up_raised' and r.actor_id = t.requested_by and r.amount_minor = t.amount_minor)
          union all
          select 'top-up decision ' || a.decision_id || ' was decided by whoever raised it'
          from erp.petty_cash_top_up_decision a
          join erp.petty_cash_top_up t on t.top_up_id = a.top_up_id
          where a.kind in ('top_up_approved', 'top_up_rejected') and a.actor_id = t.requested_by
          union all
          select 'petty cash spend ' || s.spend_id || ' has ' || (select count(*) from erp.petty_cash_receipt r
                                                                where r.spend_id = s.spend_id) || ' receipts'
          from erp.petty_cash_spend s
          where (select count(*) from erp.petty_cash_receipt r where r.spend_id = s.spend_id) not between 1 and 3
          union all
          select 'petty cash spend ' || s.spend_id || ' was not recorded by its box''s keeper, within its cap'
          from erp.petty_cash_spend s
          where not exists (select 1 from erp.petty_cash_box_decision d
                             where d.box_id = s.box_id and d.kind = 'box_approved' and d.keeper_id = s.recorded_by
                               and d.cap_minor >= s.amount_minor)
          union all
          select 'petty cash box ' || b.box_id || ' holds less than nothing'
          from erp.petty_cash_box b
          where erp.petty_cash_balance(b.box_id) < 0`,
  },
  {
    id: 'calendar-matches-its-decisions',
    title: 'every calendar entry and invitation equals the latest decision about it, and each was decided by whom 0095 takes it from',
    because:
      'I-8, as requests-match-their-decisions holds it: an entry must carry the words and time of ' +
      'its latest making or change, be cancelled only by a cancellation, and be stamped with its ' +
      'latest such decision; it was made once, first, by its owner, at its moment, from where and ' +
      'for the team it names, company-wide or not (0231, C1). An invitation must be the latest decision naming its person, taken ' +
      'off only by a taking off, and carry the answer given since it was last made. Its owner alone ' +
      'changes, invites, takes off and cancels; only the person invited answers (ADR-0104). A ' +
      'drifted invitation would show an entry to someone taken off it. And the producer\'s rules ' +
      '(0096): a calendar line names no facility and is never its actor\'s; an invitation tells ' +
      'only those it names, and an answer only the owner.',
    sql: `select 'entry ' || e.entry_id as violation
          from erp.calendar_entry e
          left join lateral (select d.* from erp.calendar_decision d where d.entry_id = e.entry_id
                             and d.kind in ('made', 'changed', 'cancelled') order by d.seq desc limit 1) l on true
          left join lateral (select d.* from erp.calendar_decision d where d.entry_id = e.entry_id
                             and d.kind in ('made', 'changed') order by d.seq desc limit 1) w on true
          left join lateral (select d.* from erp.calendar_decision d where d.entry_id = e.entry_id
                             order by d.seq limit 1) f on true
          where l.decision_id is distinct from e.as_of_decision_id
             or (w.title, w.notes, w.place, w.all_day, w.starts_at, w.ends_at, w.first_day, w.last_day)
                is distinct from (e.title, e.notes, e.place, e.all_day, e.starts_at, e.ends_at, e.first_day, e.last_day)
             or e.status <> case l.kind when 'cancelled' then 'cancelled' else 'active' end
             or f.kind is distinct from 'made' or f.actor_id is distinct from e.owner_id
             or f.decided_at is distinct from e.made_at or f.facility_id is distinct from e.facility_id
             or f.team_id is distinct from e.team_id or f.company is distinct from e.company
          union all
          select 'invitation ' || i.entry_id || '/' || i.person_id
          from erp.calendar_invitation i
          left join lateral (select d.* from erp.calendar_decision d where d.entry_id = i.entry_id
                             and i.person_id = any (d.person_ids) order by d.seq desc limit 1) l on true
          left join lateral (select d.seq from erp.calendar_decision d where d.entry_id = i.entry_id
                             and d.kind in ('made', 'invited') and i.person_id = any (d.person_ids)
                             order by d.seq desc limit 1) m on true
          left join lateral (select d.answer from erp.calendar_decision d where d.entry_id = i.entry_id
                             and d.kind = 'answered' and i.person_id = any (d.person_ids) and d.seq > m.seq
                             order by d.seq desc limit 1) a on true
          where l.decision_id is distinct from i.as_of_decision_id
             or i.status <> case l.kind when 'uninvited' then 'uninvited' else 'invited' end
             or i.answer <> coalesce(a.answer, 'waiting')
          union all
          select 'decision ' || d.decision_id || ' names no entry or invitation, or was made by the wrong person'
          from erp.calendar_decision d
          left join erp.calendar_entry e on e.entry_id = d.entry_id
          where e.entry_id is null
             or (d.kind = 'made' and (select count(*) from erp.calendar_decision x
                                       where x.entry_id = d.entry_id and x.kind = 'made') <> 1)
             or (d.kind in ('changed', 'invited', 'uninvited', 'cancelled') and d.actor_id <> e.owner_id)
             or (d.kind = 'answered' and d.person_ids is distinct from array[d.actor_id])
             or exists (select 1 from unnest(d.person_ids) p
                         where not exists (select 1 from erp.calendar_invitation i
                                            where i.entry_id = d.entry_id and i.person_id = p))
          union all
          select 'notification ' || n.notification_id || ' tells the wrong person of its decision'
          from erp.notification n
          join erp.calendar_decision d on d.decision_id = n.calendar_decision_id
          join erp.calendar_entry e on e.entry_id = d.entry_id
          where n.recipient_id = d.actor_id or n.facility_id is not null
             or n.kind is distinct from case d.kind when 'made' then 'calendar_invited' when 'invited' then 'calendar_invited'
                                         when 'changed' then 'calendar_changed' when 'cancelled' then 'calendar_cancelled'
                                         when 'answered' then 'calendar_answered' end
             or (d.kind in ('made', 'invited') and not n.recipient_id = any (d.person_ids))
             or (d.kind = 'answered' and n.recipient_id <> e.owner_id)`,
  },
  {
    id: 'calendar-guard-triggers-exist',
    title: 'calendar entries and invitations carry their enabled guard triggers, TRUNCATE included, and the calendar log its producer',
    because:
      'An entry is cancelled and an invitation taken off, never deleted; who made an entry, when, ' +
      'where and for which team is written once (ADR-0104). The calendar log is covered by ' +
      'every-decision-log-is-append-only; the projections are held here, binding the owner too. The ' +
      'producer (0096) is a plain AFTER INSERT row trigger with no WHEN: a decision is written once.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.calendar_entry'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.calendar_is_fixed()'::regprocedure),
                  ('erp.calendar_entry'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.calendar_is_fixed()'::regprocedure),
                  ('erp.calendar_invitation'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.calendar_is_fixed()'::regprocedure),
                  ('erp.calendar_invitation'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.calendar_is_fixed()'::regprocedure),
                  ('erp.calendar_decision'::regclass, 5, 1, 'AFTER INSERT row trigger', 'erp.notify_calendar_decision()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit
              and (x.mask <> 5 or (t.tgtype & 2) = 0))`,
  },
  {
    id: 'supplier-statements-hold-together',
    title: 'every supplier statement has the lines it counts, numbered from 1, each its number\'s one line',
    because:
      'ADR-0064: the check reads a statement\'s lines and its list shows its line count, so a statement ' +
      'whose lines drifted from its record would be checked against what nobody typed. Asked of the seed ' +
      'and again after the probes, which record a statement through the route.',
    sql: `select 'supplier statement ' || d.supplier_statement_id || ' counts ' || d.line_count || ' lines and has '
                 || count(l.line_no) as violation
          from erp.supplier_statement_decision d
          left join erp.supplier_statement_line l on l.supplier_statement_id = d.supplier_statement_id
          group by d.supplier_statement_id, d.line_count
          having count(l.line_no) <> d.line_count or coalesce(max(l.line_no), 0) <> d.line_count`,
  },
];

/**
 * Assertions about the seed, which exist because "synthetic, no real data" and
 * "reproducible" are claims a reader cannot check and a reviewer will not.
 *
 * SEC-012 forbids production data in development or testing without approved
 * masking. The cheapest way to keep that true is to make a violation fail a
 * build.
 */
export const SEED_ASSERTIONS: readonly Assertion[] = [
  {
    id: 'seed-actually-loaded',
    title: 'the seed inserted rows',
    because:
      'A seed that silently inserts nothing still exits zero, and every test built ' +
      'on it then passes against an empty database.',
    sql: `select 'no rows in ' || t as violation
          from unnest(array['erp.company','erp.facility','erp.orders','erp.event_log',
                             'erp.item','erp.item_unit','erp.item_decision']) as t
          where (xpath('/row/c/text()',
                 query_to_xml('select count(*) as c from ' || t, false, true, '')))[1]::text::int = 0`,
  },
  {
    id: 'seed-holds-no-real-mobile',
    title: 'no Saudi mobile number outside the synthetic block',
    because:
      'A real customer number in a seed is a personal-data leak that travels into ' +
      'every developer machine and every CI log (SEC-005, SEC-008, SEC-012).',
    sql: `select distinct substring(payload::text from '(\\+?9665[0-9]{8})') as violation
          from erp.event_log
          where payload::text ~ '\\+?9665[0-9]{8}'
            and substring(payload::text from '(\\+?9665[0-9]{8})') !~ '^\\+?9665[0-9]{2}00000'`,
  },
  {
    id: 'seed-holds-no-iban-or-card',
    title: 'no IBAN or card-shaped number anywhere in the seed',
    because:
      'Payroll and payment data must never appear in a development seed. Shape is ' +
      'the only check available, so shape is what is checked.',
    sql: `select distinct substring(payload::text from '(SA[0-9]{22}|[0-9]{13,19})') as violation
          from erp.event_log
          where payload::text ~ '(SA[0-9]{22}|\\m[0-9]{13,19}\\M)'`,
  },
  {
    id: 'cashier-actors-resolve-to-a-person',
    title: 'every cashier named by the event log is a person',
    because:
      'erp.event_log.actor_id deliberately carries no foreign key: actor_type admits ' +
      'integrations, whose identifiers are not people, the envelope contract declares ' +
      'it nullable, and I-5 forbids an operational write that needs a central lookup. ' +
      'So for the cashier rows, this is the check that stands in for the constraint — ' +
      'the same arrangement as projection-stamp-resolves-to-a-real-event.',
    sql: `select distinct e.actor_id::text as violation
          from erp.event_log e
          where e.actor_type = 'cashier'
            and (e.actor_id is null
                 or not exists (select 1 from erp.person p where p.person_id = e.actor_id))`,
  },
  {
    id: 'item-projections-match-their-decisions',
    title: 'every item and conversion equals the latest decision about it',
    because:
      'I-8 asks that a projection row name the record that produced it. erp.item_decision ' +
      'carries whole states, so 0012 can ask more: that the row EQUALS that record, and that ' +
      'no later decision about the same subject exists. It also stands in for the foreign ' +
      'keys the log deliberately lacks — every decision must name a real item and ' +
      'conversion — as projection-stamp-resolves-to-a-real-event does for the event log.',
    sql: `select 'item ' || i.code as violation
          from erp.item i
          left join erp.item_decision d on d.decision_id = i.as_of_decision_id
          where d.decision_id is null
             or d.kind not in ('item_created', 'item_amended', 'item_status_changed')
             or (d.code, d.item_kind, d.base_unit_key, d.brand_id, d.name_en, d.name_ar,
                 d.description_en, d.description_ar, d.picture_path, d.status)
                is distinct from
                (i.code, i.item_kind, i.base_unit_key, i.brand_id, i.name_en, i.name_ar,
                 i.description_en, i.description_ar, i.picture_path, i.status)
             or exists (select 1 from erp.item_decision l
                         where l.item_id = i.item_id and l.item_unit_id is null and l.seq > d.seq)
          union all
          select 'conversion ' || u.item_unit_id
          from erp.item_unit u
          left join erp.item_decision d on d.decision_id = u.as_of_decision_id
          where d.decision_id is null
             or d.kind not in ('unit_added', 'unit_retired')
             or (d.item_id, d.unit_key, d.factor, d.status) is distinct from (u.item_id, u.unit_key, u.factor, u.status)
             or exists (select 1 from erp.item_decision l
                         where l.item_unit_id = u.item_unit_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names nothing'
          from erp.item_decision d
          where not exists (select 1 from erp.item i where i.item_id = d.item_id)
             or (d.item_unit_id is not null
                 and not exists (select 1 from erp.item_unit u
                                  where u.item_unit_id = d.item_unit_id and u.item_id = d.item_id))`,
  },
  {
    id: 'item-units-are-consistent',
    title: 'every item has one active base conversion at 1, and same-dimension conversions agree',
    because:
      'INV-005: a quantity in any unit must have exactly one meaning in the base unit. The ' +
      'warehouse let an item exist with no ratio and then read it as 1, and let a ratio be ' +
      'edited under the stock it described. 0012 enforces this by trigger and pgTAP 080 ' +
      'tests the trigger; this holds it over the seeded data, so a seed that contradicts ' +
      'INV-005 fails the build even where the trigger is absent. Whether the triggers exist ' +
      'is item-guard-triggers-exist\'s job.',
    sql: `select i.code || ': no single active base conversion at factor 1' as violation
          from erp.item i
          where (select count(*) from erp.item_unit u
                  where u.item_id = i.item_id and u.unit_key = i.base_unit_key
                    and u.status = 'active' and u.factor = 1) <> 1
             or exists (select 1 from erp.item_unit u
                         where u.item_id = i.item_id and u.unit_key = i.base_unit_key
                           and (u.status <> 'active' or u.factor <> 1))
          union all
          select i.code || ': ' || a.unit_key || ' and ' || b.unit_key || ' disagree'
          from erp.item_unit a
          join erp.item_unit b on b.item_id = a.item_id and b.item_unit_id > a.item_unit_id
          join erp.unit ua on ua.unit_key = a.unit_key
          join erp.unit ub on ub.unit_key = b.unit_key
          join erp.item i on i.item_id = a.item_id
          where a.status = 'active' and b.status = 'active'
            and ua.dimension = ub.dimension and ua.dimension <> 'pack'
            and a.factor * ub.per_reference <> b.factor * ua.per_reference`,
  },
  {
    id: 'supplier-projections-match-their-decisions',
    title: 'every supplier and supply equals the latest decision about it, and no decision holds a contact',
    because:
      'I-8, as item-projections-match-their-decisions holds it for 0012: erp.supplier_decision ' +
      'carries whole states, so each supplier\'s business record and each supply must EQUAL ' +
      'its stamp, with no later decision about the same subject, and every decision must name ' +
      'a real supplier and supply. A supply\'s copy of its conversion must match its decision ' +
      'too, since the decision is what a purchase order line will be read against. Contacts ' +
      'are not compared, because they are not decided: SEC-008 keeps them out of the log, and ' +
      'that is checked here as the absence of any contact column on it.',
    sql: `select 'supplier ' || s.code as violation
          from erp.supplier s
          left join erp.supplier_decision d on d.decision_id = s.as_of_decision_id
          where d.decision_id is null
             or d.kind not in ('supplier_created', 'supplier_amended', 'supplier_status_changed', 'supplier_contact_changed')
             or (d.code, d.name_en, d.name_ar, d.vat_number, d.cr_number, d.payment_terms_days, d.status)
                is distinct from
                (s.code, s.name_en, s.name_ar, s.vat_number, s.cr_number, s.payment_terms_days, s.status)
             or exists (select 1 from erp.supplier_decision l
                         where l.supplier_id = s.supplier_id and l.supplier_item_id is null and l.seq > d.seq)
          union all
          select 'supply ' || x.supplier_item_id
          from erp.supplier_item x
          left join erp.supplier_decision d on d.decision_id = x.as_of_decision_id
          where d.decision_id is null
             or d.kind not in ('supply_added', 'supply_amended', 'supply_retired')
             or (d.supplier_id, d.item_unit_id, d.item_id, d.unit_key, d.factor, d.supplier_code, d.preferred, d.status)
                is distinct from
                (x.supplier_id, x.item_unit_id, x.item_id, x.unit_key, x.factor, x.supplier_code, x.preferred, x.status)
             or exists (select 1 from erp.supplier_decision l
                         where l.supplier_item_id = x.supplier_item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names nothing'
          from erp.supplier_decision d
          where not exists (select 1 from erp.supplier s where s.supplier_id = d.supplier_id)
             or (d.supplier_item_id is not null
                 and not exists (select 1 from erp.supplier_item x
                                  where x.supplier_item_id = d.supplier_item_id and x.supplier_id = d.supplier_id))
          union all
          select 'erp.supplier_decision has a contact column: ' || a.attname
          from pg_attribute a
          where a.attrelid = 'erp.supplier_decision'::regclass and a.attnum > 0 and not a.attisdropped
            and a.attname in ('contact_person', 'phone', 'email', 'address')`,
  },
  {
    id: 'stock-minimums-match-their-decisions',
    title: 'every stock minimum equals the latest decision about it',
    because:
      'I-8, as supplier-projections-match-their-decisions holds it for 0016: each minimum must ' +
      'EQUAL its stamp — the facility, the item and the base quantity, empty once cleared — with ' +
      'no later decision about the same item at the same facility, and every decision must be ' +
      'about a minimum that exists. The bell reads the projection, not the log (ADR-0031), so a ' +
      'minimum that drifted from its decision would ring at a figure nobody set.',
    sql: `select 'minimum of ' || m.item_id || ' at ' || m.facility_id as violation
          from erp.stock_minimum m
          left join erp.stock_minimum_decision d on d.decision_id = m.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.item_id, d.minimum) is distinct from (m.facility_id, m.item_id, m.minimum)
             or exists (select 1 from erp.stock_minimum_decision l
                         where l.facility_id = m.facility_id and l.item_id = m.item_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no minimum'
          from erp.stock_minimum_decision d
          where not exists (select 1 from erp.stock_minimum m
                             where m.facility_id = d.facility_id and m.item_id = d.item_id)`,
  },
  {
    id: 'person-preferences-match-their-decisions',
    title: 'every person\'s preferences equal the latest decision about them, and each decision follows from the one before',
    because:
      'I-8, as stock-minimums-match-their-decisions holds it: each person\'s language and ' +
      'favourite screens must EQUAL the latest decision about them, and every decision must be ' +
      'about preferences that exist. Each decision holds the preferences as they stand after ' +
      'it, so it is also asked to follow from the one before: a language set changes the ' +
      'language and nothing else, a favourite added appends its screen and a favourite removed ' +
      'takes it out, with no screen twice (ADR-0043). A decision that did not follow would mean ' +
      'a write that read a stale list, which the row lock exists to prevent.',
    sql: `select 'preferences of ' || p.person_id as violation
          from erp.person_preference p
          left join erp.person_preference_decision d on d.decision_id = p.as_of_decision_id
          where d.decision_id is null
             or (d.person_id, d.language, d.favourites) is distinct from (p.person_id, p.language, p.favourites)
             or exists (select 1 from erp.person_preference_decision l
                         where l.person_id = p.person_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no preferences'
          from erp.person_preference_decision d
          where not exists (select 1 from erp.person_preference p where p.person_id = d.person_id)
          union all
          select 'decision ' || d.decision_id || ' does not follow from the one before it'
          from erp.person_preference_decision d
          left join lateral (select b.language, b.favourites from erp.person_preference_decision b
                             where b.person_id = d.person_id and b.seq < d.seq
                             order by b.seq desc limit 1) prev on true
          where (select count(*) from unnest(d.favourites) f) <> (select count(distinct f) from unnest(d.favourites) f)
             or case d.kind
                  when 'language_set' then
                    d.language is not distinct from prev.language
                    or d.favourites is distinct from coalesce(prev.favourites, array[]::text[])
                  when 'favourite_added' then
                    d.language is distinct from prev.language
                    or d.favourites is distinct from coalesce(prev.favourites, array[]::text[]) || d.screen_id
                    or d.screen_id = any (coalesce(prev.favourites, array[]::text[]))
                  else
                    d.language is distinct from prev.language
                    or d.favourites is distinct from array_remove(prev.favourites, d.screen_id)
                    or not (d.screen_id = any (coalesce(prev.favourites, array[]::text[])))
                end`,
  },
  {
    id: 'person-preference-guard-triggers-exist',
    title: 'erp.person_preference carries its enabled guard triggers, TRUNCATE included',
    because:
      'A person\'s preferences are changed by a decision, never deleted, and stay their ' +
      'person\'s (ADR-0043). The log is covered by every-decision-log-is-append-only; the ' +
      'projection is held here, as stock-minimum-guard-triggers-exist holds 0022\'s.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.person_preference'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.person_preference_is_fixed()'::regprocedure),
                  ('erp.person_preference'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.person_preference_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'teams-match-their-decisions',
    title: 'every team and member equals the latest decision about it, and every decision names one',
    because:
      'I-8, as person-preferences-match-their-decisions holds it: a team must EQUAL the latest ' +
      'decision that made, renamed or retired it, carrying the names of the latest that named ' +
      'it and retired exactly when one retired it; a member must EQUAL the latest decision that ' +
      'added or removed them (ADR-0100, T1). Messages to a team reach its members as the ' +
      'projection holds them, so a drifted member would read, or miss, what nobody decided.',
    sql: `select 'team ' || t.team_id as violation
          from erp.team t
          left join lateral (select d.* from erp.team_decision d
                             where d.team_id = t.team_id and d.kind in ('team_created', 'team_renamed', 'team_retired')
                             order by d.seq desc limit 1) l on true
          left join lateral (select d.name_en, d.name_ar from erp.team_decision d
                             where d.team_id = t.team_id and d.kind in ('team_created', 'team_renamed')
                             order by d.seq desc limit 1) n on true
          where l.decision_id is distinct from t.as_of_decision_id
             or (n.name_en, n.name_ar) is distinct from (t.name_en, t.name_ar)
             or (t.status = 'retired') <> exists (select 1 from erp.team_decision d
                                                    where d.team_id = t.team_id and d.kind = 'team_retired')
          union all
          select 'member ' || m.person_id || ' of team ' || m.team_id
          from erp.team_member m
          left join lateral (select d.* from erp.team_decision d
                             where d.team_id = m.team_id and d.person_id = m.person_id
                             order by d.seq desc limit 1) l on true
          where l.decision_id is distinct from m.as_of_decision_id
             or m.status <> case l.kind when 'member_added' then 'member' else 'removed' end
          union all
          select 'decision ' || d.decision_id || ' names no team, or no member row'
          from erp.team_decision d
          where not exists (select 1 from erp.team t where t.team_id = d.team_id)
             or (d.person_id is not null
                 and not exists (select 1 from erp.team_member m where m.team_id = d.team_id and m.person_id = d.person_id))
          union all
          select 'team ' || x.team_id || ': its first decision is not its one creation'
          from (select d.team_id, (array_agg(d.kind order by d.seq))[1] as first_kind,
                       count(*) filter (where d.kind = 'team_created') as births
                from erp.team_decision d group by d.team_id) x
          where x.first_kind <> 'team_created' or x.births <> 1`,
  },
  {
    id: 'conversations-hold-together',
    title: 'every conversation names who it is between, opens with its starter\'s message, and every read mark is of someone who may read it',
    because:
      'ADR-0100: who may read a conversation is fixed when it starts. Between people, its ' +
      'people include the starter and at least one other; to a team, it names nobody, since the ' +
      'team\'s members read it. Its first message is the starter\'s, sent as it started. A read ' +
      'mark of someone who was never in it would mean a route marked what it never showed.',
    sql: `select 'conversation ' || c.conversation_id || ' does not name who it is between' as violation
          from erp.conversation c
          where (c.kind = 'people'
                 and (not exists (select 1 from erp.conversation_person p
                                   where p.conversation_id = c.conversation_id and p.person_id = c.started_by)
                      or (select count(*) from erp.conversation_person p where p.conversation_id = c.conversation_id) < 2))
             or (c.kind = 'team'
                 and exists (select 1 from erp.conversation_person p where p.conversation_id = c.conversation_id))
          union all
          select 'conversation ' || c.conversation_id || ' does not open with its starter''s message'
          from erp.conversation c
          left join lateral (select m.sender_id, m.sent_at from erp.message m
                             where m.conversation_id = c.conversation_id order by m.seq limit 1) f on true
          where f.sender_id is distinct from c.started_by or f.sent_at is distinct from c.started_at
          union all
          select 'read mark of ' || r.person_id || ' in ' || r.conversation_id || ' is of someone never in it'
          from erp.conversation_read r
          join erp.conversation c on c.conversation_id = r.conversation_id
          where r.person_id <> c.started_by
            and not exists (select 1 from erp.conversation_person p
                             where p.conversation_id = r.conversation_id and p.person_id = r.person_id)
            and not exists (select 1 from erp.team_decision d
                             where d.team_id = c.team_id and d.person_id = r.person_id and d.kind = 'member_added')`,
  },
  {
    id: 'team-and-message-guard-triggers-exist',
    title: 'teams, members, conversations, messages and read marks carry their enabled guard triggers, TRUNCATE included',
    because:
      'A team is retired and a member removed, never deleted; a conversation, its people and its ' +
      'messages are written once; a read mark moves only forward (ADR-0100). The team log is ' +
      'covered by every-decision-log-is-append-only; the rest is held here, binding the owner too.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.team'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.team_is_fixed()'::regprocedure),
                  ('erp.team'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.team_is_fixed()'::regprocedure),
                  ('erp.team_member'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.team_is_fixed()'::regprocedure),
                  ('erp.team_member'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.team_is_fixed()'::regprocedure),
                  ('erp.conversation'::regclass, 58, 0, 'BEFORE UPDATE OR DELETE OR TRUNCATE statement trigger',
                   'erp.message_is_written_once()'::regprocedure),
                  ('erp.conversation_person'::regclass, 58, 0, 'BEFORE UPDATE OR DELETE OR TRUNCATE statement trigger',
                   'erp.message_is_written_once()'::regprocedure),
                  ('erp.message'::regclass, 58, 0, 'BEFORE UPDATE OR DELETE OR TRUNCATE statement trigger',
                   'erp.message_is_written_once()'::regprocedure),
                  ('erp.conversation_read'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.conversation_read_moves_forward()'::regprocedure),
                  ('erp.conversation_read'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.conversation_read_moves_forward()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'requests-match-their-decisions',
    title: 'every request equals its raising and the latest decision about its owner, day and state',
    because:
      'I-8, as teams-match-their-decisions holds it: a request must carry the owner of the latest ' +
      'decision that gave it one, the day of the latest that set one, the state its latest state ' +
      'decision left, and be stamped with its latest decision; it was raised once, first, by the ' +
      'person it names as raiser, at its moment; a done request was done by its owner of the time, ' +
      'and a reopening or cancellation by its raiser (ADR-0101, R1). A drifted owner would show ' +
      'somebody work nobody gave them.',
    sql: `select 'request ' || r.request_id as violation
          from erp.request r
          left join lateral (select d.* from erp.request_decision d where d.request_id = r.request_id
                             order by d.seq desc limit 1) l on true
          left join lateral (select d.owner_id from erp.request_decision d where d.request_id = r.request_id
                             and d.kind in ('raised', 'reassigned') order by d.seq desc limit 1) o on true
          left join lateral (select d.due_on from erp.request_decision d where d.request_id = r.request_id
                             and d.kind in ('raised', 'due_changed') order by d.seq desc limit 1) w on true
          left join lateral (select d.kind from erp.request_decision d where d.request_id = r.request_id
                             and d.kind in ('raised', 'done', 'reopened', 'cancelled') order by d.seq desc limit 1) st on true
          left join lateral (select d.* from erp.request_decision d where d.request_id = r.request_id
                             order by d.seq limit 1) f on true
          where l.decision_id is distinct from r.as_of_decision_id
             or o.owner_id is distinct from r.owner_id
             or w.due_on is distinct from r.due_on
             or r.status <> case st.kind when 'done' then 'done' when 'cancelled' then 'cancelled' else 'open' end
             or f.kind is distinct from 'raised' or f.actor_id is distinct from r.raised_by
             or f.decided_at is distinct from r.raised_at or f.facility_id is distinct from r.facility_id
          union all
          select 'decision ' || d.decision_id || ' names no request, or was made by the wrong person'
          from erp.request_decision d
          left join erp.request r on r.request_id = d.request_id
          where r.request_id is null
             or (d.kind = 'raised' and (select count(*) from erp.request_decision x
                                         where x.request_id = d.request_id and x.kind = 'raised') <> 1)
             or (d.kind in ('reopened', 'cancelled') and d.actor_id <> r.raised_by)
             or (d.kind = 'done' and d.actor_id is distinct from (
                   select x.owner_id from erp.request_decision x where x.request_id = d.request_id
                      and x.kind in ('raised', 'reassigned') and x.seq < d.seq order by x.seq desc limit 1))`,
  },
  {
    id: 'request-guard-triggers-exist',
    title: 'requests carry their enabled guard triggers, TRUNCATE included',
    because:
      'A request is cancelled, never deleted, and what was asked, by whom and when, is written once ' +
      '(ADR-0101). The request log is covered by every-decision-log-is-append-only; the projection ' +
      'is held here, binding the owner too.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.request'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger', 'erp.request_is_fixed()'::regprocedure),
                  ('erp.request'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger', 'erp.request_is_fixed()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit)`,
  },
  {
    id: 'notification-choices-match-their-decisions',
    title: 'every bell choice equals the latest decision about its person and topic, and every person and request notification tells the other side',
    because:
      'I-8 and ADR-0102: the bell hides what a person turned off, so a drifted choice would hide or ' +
      'show what nobody chose. And the producers\' rules no key states: a message notification is ' +
      'of a conversation its recipient may read, never its sender\'s, with no facility; a request ' +
      'notification is never its actor\'s, with no facility. Asked of the seed and again after the ' +
      'probes, which send messages and move requests through the routes.',
    sql: `select 'choice ' || c.person_id || '/' || c.topic as violation
          from erp.notification_choice c
          left join lateral (select d.* from erp.notification_choice_decision d
                             where d.person_id = c.person_id and d.topic = c.topic order by d.seq desc limit 1) l on true
          where l.decision_id is distinct from c.as_of_decision_id or l.muted is distinct from c.muted
          union all
          select 'decision ' || d.decision_id || ' has no choice'
          from erp.notification_choice_decision d
          where not exists (select 1 from erp.notification_choice c where c.person_id = d.person_id and c.topic = d.topic)
          union all
          select 'message notification ' || n.notification_id || ' is told to its sender or at a facility'
          from erp.notification n
          join erp.message m on m.message_id = (n.data ->> 'message_id')::uuid
          where n.kind = 'message_received'
            and (m.sender_id = n.recipient_id or n.facility_id is not null or m.conversation_id <> n.conversation_id)
          union all
          select 'request notification ' || n.notification_id || ' is told to its actor or at a facility'
          from erp.notification n
          join erp.request_decision d on d.decision_id = n.request_decision_id
          where d.actor_id = n.recipient_id or n.facility_id is not null`,
  },
  {
    id: 'notification-choice-guard-triggers-exist',
    title: 'bell choices carry their enabled guard triggers, and messages and request decisions their producers',
    because:
      'A choice stays its person\'s and topic\'s and is never deleted (ADR-0102 §4); the log is covered ' +
      'by every-decision-log-is-append-only. The producers are plain AFTER INSERT row triggers with no ' +
      'WHEN, as 0032\'s: a message or a decision is written once, so each fires once, in its route\'s ' +
      'transaction.',
    sql: `select x.what || ' on ' || x.rel::text as violation
          from (values
                  ('erp.notification_choice'::regclass, 27, 1, 'BEFORE UPDATE OR DELETE row trigger',
                   'erp.notification_choice_is_fixed()'::regprocedure),
                  ('erp.notification_choice'::regclass, 34, 0, 'BEFORE TRUNCATE statement trigger',
                   'erp.notification_choice_is_fixed()'::regprocedure),
                  ('erp.message'::regclass, 5, 1, 'AFTER INSERT row trigger', 'erp.notify_message()'::regprocedure),
                  ('erp.request_decision'::regclass, 5, 1, 'AFTER INSERT row trigger',
                   'erp.notify_request_decision()'::regprocedure)
               ) as x(rel, mask, row_bit, what, fn)
          where not exists (
            select 1 from pg_trigger t
            where t.tgrelid = x.rel and not t.tgisinternal and t.tgfoid = x.fn
              and t.tgenabled in ('O', 'A') and t.tgqual is null
              and (t.tgtype & x.mask) = x.mask and (t.tgtype & 1) = x.row_bit
              and (x.mask <> 5 or (t.tgtype & 2) = 0))`,
  },
  {
    id: 'transfer-prices-match-their-decisions',
    title: 'every transfer price equals the latest decision about it, and none was backdated',
    because:
      'I-8, as supplier-projections-match-their-decisions holds it for 0016: each price must ' +
      'EQUAL its stamp, with no later decision about it, and every decision must name a real ' +
      'price on the same pack. And the rule a branch order will rely on (I-7): no price was ' +
      'ever set to take effect before the decision that set it, and none was withdrawn once ' +
      'in effect — otherwise "what a carton cost on the 3rd" could change after the 3rd. Nor ' +
      'does any active price repeat the one before it. The routes refuse all three; this holds ' +
      'every row, the seed\'s included, to them.',
    sql: `select 'price ' || p.price_id as violation
          from erp.transfer_price p
          left join erp.transfer_price_decision d on d.decision_id = p.as_of_decision_id
          where d.decision_id is null
             or (d.price_id, d.item_unit_id, d.item_id, d.unit_key, d.factor, d.price_minor, d.currency,
                 d.effective_from, d.status)
                is distinct from
                (p.price_id, p.item_unit_id, p.item_id, p.unit_key, p.factor, p.price_minor, p.currency,
                 p.effective_from, p.status)
             or exists (select 1 from erp.transfer_price_decision l where l.price_id = p.price_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names nothing'
          from erp.transfer_price_decision d
          where not exists (select 1 from erp.transfer_price p
                             where p.price_id = d.price_id and p.item_unit_id = d.item_unit_id)
          union all
          -- The pack, amount, currency and moment are fixed for a price's life, so every
          -- decision about it agrees on them, and its first decision is its one price_set
          -- (found in review: a history claiming another amount passed).
          select 'price ' || d.price_id || ': its decisions disagree on what it is'
          from erp.transfer_price_decision d
          group by d.price_id
          having count(distinct (d.item_unit_id, d.item_id, d.unit_key, d.factor, d.price_minor, d.currency,
                                 d.effective_from)) > 1
          union all
          select 'price ' || f.price_id || ': its first decision is not its one price_set'
          from (select d.price_id,
                       (array_agg(d.kind order by d.seq))[1] as first_kind,
                       count(*) filter (where d.kind = 'price_set') as sets
                from erp.transfer_price_decision d group by d.price_id) f
          where f.first_kind <> 'price_set' or f.sets <> 1
          union all
          select 'decision ' || d.decision_id || ' set a price before it was decided'
          from erp.transfer_price_decision d
          where d.kind = 'price_set' and d.effective_from < d.decided_at
          union all
          select 'decision ' || d.decision_id || ' withdrew a price already in effect'
          from erp.transfer_price_decision d
          where d.kind = 'price_withdrawn' and d.effective_from <= d.decided_at
          union all
          -- A price that changes nothing: the same as the active price before it. Setting
          -- one out of order, or withdrawing the price between two equal ones, made one
          -- (found in review); both routes refuse it now.
          select 'price ' || x.price_id || ' repeats the price before it'
          from (select p.price_id, p.price_minor, p.currency,
                       lag(p.price_minor) over w as prev_minor, lag(p.currency) over w as prev_currency
                from erp.transfer_price p where p.status = 'active'
                window w as (partition by p.item_unit_id order by p.effective_from)) x
          where (x.prev_minor, x.prev_currency) = (x.price_minor, x.currency)`,
  },
  {
    id: 'facilities-match-their-decisions',
    title: 'every facility equals the latest decision about it, and its history agrees with itself',
    because:
      'I-8, as transfer-prices-match-their-decisions holds it for 0018: each facility must EQUAL ' +
      'its stamp, with no later decision about it, and every decision must name a real facility ' +
      'with the same fixed fields — code, type, brand and time zone never change, so no decision ' +
      'about a facility may disagree on them. Its first decision is its one creation or record, ' +
      'and a decision with no actor is a record of a facility that predates the log, never a ' +
      'change somebody made. The routes and triggers hold all of it; this holds every row, the ' +
      'seed\'s and 0019\'s backfill included.',
    sql: `select 'facility ' || f.code as violation
          from erp.facility f
          left join erp.facility_decision d on d.decision_id = f.as_of_decision_id
          where d.decision_id is null
             or (d.facility_id, d.operating_unit_id, d.facility_type, d.code, d.name_en, d.name_ar, d.address_en,
                 d.address_ar, d.tz_name, d.latitude, d.longitude, d.geofence_radius_m, d.status)
                is distinct from
                (f.facility_id, f.operating_unit_id, f.facility_type, f.code, f.name_en, f.name_ar, f.address_en,
                 f.address_ar, f.tz_name, f.latitude, f.longitude, f.geofence_radius_m, f.status)
             or exists (select 1 from erp.facility_decision l where l.facility_id = f.facility_id and l.seq > d.seq)
          union all
          select 'decision ' || d.decision_id || ' names no facility, or disagrees with it on what is fixed'
          from erp.facility_decision d
          where not exists (select 1 from erp.facility f
                             where f.facility_id = d.facility_id and f.operating_unit_id = d.operating_unit_id
                               and f.facility_type = d.facility_type and f.code = d.code and f.tz_name = d.tz_name)
          union all
          select 'facility ' || x.facility_id || ': its first decision is not its one creation or record'
          from (select d.facility_id,
                       (array_agg(d.kind order by d.seq))[1] as first_kind,
                       count(*) filter (where d.kind in ('facility_created', 'facility_recorded')) as births
                from erp.facility_decision d group by d.facility_id) x
          where x.first_kind not in ('facility_created', 'facility_recorded') or x.births <> 1`,
  },
  ...STOCK_ASSERTIONS,
  {
    id: 'projection-stamp-resolves-to-a-real-event',
    title: 'every as_of_event_id names an event that exists',
    because:
      'NOT NULL only forces a value; it cannot force a TRUE one. erp.event_log is ' +
      'partitioned on business_date, so its primary key is composite and a ' +
      'single-column foreign key from the projections is not available (migration ' +
      '0009 says so in full). This assertion is what stands in its place — without ' +
      'it, I-8 guarantees a stamp rather than a verifiable one.',
    sql: `select t || ' ' || id::text as violation
          from (
            select 'orders'             as t, order_id::text            as id, as_of_event_id from erp.orders
            union all
            select 'payment_intents',       payment_intent_id::text,        as_of_event_id from erp.payment_intents
            union all
            select 'shifts',                shift_id::text,                 as_of_event_id from erp.shifts
            union all
            select 'drawer_assignments',    drawer_assignment_id::text,     as_of_event_id from erp.drawer_assignments
          ) stamped
          where not exists (
            select 1 from erp.event_log e where e.event_id = stamped.as_of_event_id
          )`,
  },
];

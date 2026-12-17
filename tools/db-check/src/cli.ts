/**
 * npm run db:check
 *
 * Applies every migration to a throwaway PostgreSQL cluster in filename order,
 * then asserts the structural invariants. No Docker, no dependency.
 *
 * What this proves: the migrations apply cleanly, in order, from nothing — which
 * is requirement 3's core claim — and that the security posture ADR-0018
 * specified actually holds in the built database rather than only in prose.
 *
 * What it does NOT prove: Supabase behaviour. Storage policies, auth and
 * PostgREST exposure need the real stack, and are the pgTAP suite's job
 * (`npm run db:test`). This runs in more places; that one runs deeper.
 */
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { loadMigrations, duplicateVersions, unrecognisedFiles } from './migrations.ts';
import { ASSERTIONS, LOG_BY_NAME, SEED_ASSERTIONS, STOCK_ASSERTIONS, type Assertion } from './assertions.ts';
import { findPostgresBin, startCluster, type Cluster } from './cluster.ts';
import { planSeed } from './seed.ts';
import { readdirSync } from 'node:fs';

const MIGRATIONS_DIR = 'supabase/migrations';
const CONFIG = 'supabase/config.toml';

// Declared before fail(), which stops it: process.exit() skips the finally below, so a
// run that failed after the cluster started left its postmaster running (found in review).
let cluster: Cluster | null = null;

function fail(message: string): never {
  console.error(`\n  db-check: ${message}`);
  cluster?.stop();
  process.exit(1);
}

const binDir = findPostgresBin();
if (!binDir) {
  fail(
    'no PostgreSQL server binaries found (initdb, pg_ctl).\n' +
    '  Install postgresql locally, or run the full stack check instead: npm run db:test',
  );
}

const files = readdirSync(MIGRATIONS_DIR);
const migrations = loadMigrations(MIGRATIONS_DIR);

const seed = planSeed(CONFIG);
if (seed.missing.length > 0) {
  fail(`config.toml declares seed files that do not exist: ${seed.missing.join(', ')}`);
}
if (seed.undeclared.length > 0) {
  fail(
    `these seed files exist but config.toml does not list them, so they never load: ${seed.undeclared.join(', ')}`,
  );
}

const stray = unrecognisedFiles(files);
if (stray.length > 0) {
  fail(`these .sql files are not migrations and would never be applied: ${stray.join(', ')}`);
}
const dupes = duplicateVersions(migrations);
if (dupes.length > 0) {
  fail(`two migrations share a version, so their order is ambiguous: ${dupes.join(', ')}`);
}
if (migrations.length === 0) fail(`no migrations found in ${MIGRATIONS_DIR}`);

console.log('db-check — migrations applied to a scratch cluster, then asserted\n');
console.log(`  postgres    ${binDir}`);
console.log(`  migrations  ${migrations.length}`);
console.log(`  seed files  ${seed.files.length}\n`);

const started = Date.now();
let failures = 0;

try {
  cluster = startCluster(binDir);

  for (const m of migrations) {
    try {
      cluster.file(join(MIGRATIONS_DIR, m.file));
      console.log(`  applied  ${m.file}`);
    } catch (error) {
      console.error(`  FAILED   ${m.file}`);
      console.error(String(error).split('\n').map((l) => `           ${l}`).join('\n'));
      fail(`migration ${m.file} did not apply. The chain stops here — later migrations were not attempted.`);
    }
  }

  for (const file of seed.files) {
    try {
      cluster.file(file);
      console.log(`  applied  ${file}`);
    } catch (error) {
      console.error(String(error));
      fail(`the seed file ${file} did not load against a freshly migrated database.`);
    }
  }

  // Every assertion names its one column `violation`, and each row is read after a record
  // separator, chr(30), so it counts whatever its text. psql prints NULL and an empty string
  // as an empty line, the reader's trim() emptied a line of nothing but whitespace, and
  // empty lines were dropped, so such a violation read as none: the actor_id-is-null half
  // of cashier-actors-resolve-to-a-person could never fail (found by a sweep of the checks,
  // 2026-10-16, and its whitespace half in that change's review). A violation that spans
  // lines is one row, and a separator inside one is read as a space, not as another row.
  const violations = (c: Cluster, sql: string): string[] =>
    c.sql(`select chr(30) || coalesce(replace(v.violation::text, chr(30), ' '), '') from (${sql}) v`)
      .split('\u001e').slice(1).map((r) => r.trim() || '(a violation with no text)');

  const check = (c: Cluster, group: string, list: readonly Assertion[]): void => {
    console.log(`\n  ${group}\n`);
    for (const a of list) {
      const rows = violations(c, a.sql);
      if (rows.length === 0) {
        console.log(`  pass  ${a.title}`);
      } else {
        failures++;
        console.log(`  FAIL  ${a.title}`);
        console.log(`        ${a.because}`);
        for (const r of rows.slice(0, 8)) console.log(`        · ${r}`);
        if (rows.length > 8) console.log(`        · ... and ${rows.length - 8} more`);
      }
    }
  };

  check(cluster, 'Structural assertions', ASSERTIONS);
  if (seed.files.length > 0) check(cluster, 'Seed assertions', SEED_ASSERTIONS);

  // Catalogue reads cannot see an ALTER DEFAULT PRIVILEGES that names the wrong
  // role: it is present, correct-looking, and inert. The only way to know is to
  // create a table the way a future migration will and ask who can reach it.
  console.log('');
  cluster.sql('create table erp.__default_privilege_probe (id int)');
  const reachable = cluster
    .sql(`select r.rolname
          from (select unnest(array['anon','authenticated','service_role']) as rolname) r
          where has_table_privilege(r.rolname, 'erp.__default_privilege_probe', 'SELECT')
             or has_table_privilege(r.rolname, 'erp.__default_privilege_probe', 'INSERT')`)
    .split('\n').map((x) => x.trim()).filter(Boolean);
  cluster.sql('drop table erp.__default_privilege_probe');
  if (reachable.length === 0) {
    console.log('  pass  a newly created erp table is reachable by no API role');
  } else {
    failures++;
    console.log(`  FAIL  a new erp table is reachable by: ${reachable.join(', ')}`);
    console.log('        The default privileges are set for a role that does not create these tables.');
  }

  // The reader, and two checks, proved against what they must report, as the default
  // privileges are just above. A check that returns nothing passes, so one that cannot see
  // what it looks for passes too. Each control makes the thing, asks the check's own SQL,
  // and takes it away again (found by a sweep of the checks against what they claim,
  // 2026-10-16).
  console.log('');
  const control = (name: string, ok: boolean, why: string): void => {
    if (ok) {
      console.log(`  pass  ${name}`);
    } else {
      failures++;
      console.log(`  FAIL  ${name}`);
      console.log(`        ${why}`);
    }
  };
  const assertion = (id: string): Assertion =>
    ASSERTIONS.find((a) => a.id === id) ?? fail(`no assertion ${id}, so the control for it has nothing to ask`);

  const blank = violations(cluster,
    `select null::text as violation union all select '' union all select '  ' union all select chr(9)
     union all select chr(160) union all select 'two' || chr(10) || 'lines'
     union all select 'one' || chr(30) || 'separator'`);
  const none = violations(cluster, `select 'never' as violation where false`);
  control('a violation with no text, or only whitespace, still counts as one, and one over two lines or holding a separator as one',
    blank.length === 7 && none.length === 0,
    `Seven violations read as ${blank.length}, and none as ${none.length}: a NULL or blank violation would pass.`);

  // What an unqualified CREATE leaves in public: a routine, a sequence, a domain.
  cluster.sql(`create function public.__public_probe() returns int language sql as 'select 1';
               create sequence public.__public_probe_seq;
               create domain public.__public_probe_domain as int`);
  const inPublic = violations(cluster, assertion('no-erp-object-in-public').sql);
  cluster.sql(`drop function public.__public_probe(); drop sequence public.__public_probe_seq;
               drop domain public.__public_probe_domain`);
  control('no-erp-object-in-public reports a routine, a sequence and a domain left in public',
    ['routine public.__public_probe()', 'relation public.__public_probe_seq', 'type public.__public_probe_domain']
      .every((v) => inPublic.includes(v)),
    `It reported ${inPublic.join(', ') || 'nothing'}.`);

  // Three definer routes the runtime may call. The first only mentions the gate, in a line
  // comment, a block comment, a string and a quoted identifier, and calls a lookalike in
  // another schema. The second calls it after a comment holding apostrophes and a lone
  // double quote, a comment ended by a bare carriage return, and, on the call's own line,
  // after an identifier holding an apostrophe and a string holding "--": misread, each would
  // hide the call, and a gated route would be reported. The third sets
  // standard_conforming_strings off, under which the scanner reads \' in any string as a
  // quote and the stripping cannot follow, so it must be reported whatever its body.
  cluster.sql(`create function erp.__ungated_probe() returns void language plpgsql security definer
                 set search_path = pg_catalog, pg_temp as $$
               declare
                 "erp.assert_permitted(" int := 0;
               begin
                 -- erp.assert_permitted() is called by the edge instead
                 /* erp.assert_permitted( */
                 raise notice 'erp.assert_permitted(';
                 perform noterp.assert_permitted(null, 'platform.capability_admin', 'read', null);
               end $$;
               create function erp.__gated_probe() returns void language plpgsql security definer
                 set search_path = pg_catalog, pg_temp as $$
               declare
                 "the edge's" int := 0;
               begin
                 -- the caller's permission, which isn't the edge's to decide, and a lone " too
                 -- a comment ended by a bare carriage return\r "the edge's" := 1; raise notice 'a -- b'; perform erp.assert_permitted(null, 'platform.capability_admin', 'read', null);
               end $$;
               create function erp.__scs_probe() returns void language plpgsql security definer
                 set search_path = pg_catalog, pg_temp set standard_conforming_strings = off as $$
               begin
                 raise notice 'it\\'s erp.assert_permitted( \\'';
               end $$;
               revoke all on function erp.__ungated_probe(), erp.__gated_probe(), erp.__scs_probe() from public;
               grant execute on function erp.__ungated_probe(), erp.__gated_probe(), erp.__scs_probe() to erp_app`);
  const ungated = violations(cluster, assertion('every-runtime-definer-route-is-gated').sql);
  cluster.sql('drop function erp.__ungated_probe(); drop function erp.__gated_probe(); drop function erp.__scs_probe()');
  control('every-runtime-definer-route-is-gated reports a route that only mentions the gate, or sets standard_conforming_strings, and not one that calls it',
    ungated.includes('__ungated_probe()') && ungated.includes('__scs_probe()') && !ungated.includes('__gated_probe()'),
    `It reported ${ungated.join(', ') || 'nothing'}.`);

  // Requirement 3's actual claim is not "db reset runs" but "db reset recreates
  // the COMPLETE database" — which is only meaningful if it lands in the same
  // place every time. Build it a second time and compare the data.
  if (seed.files.length > 0) {
    console.log('');
    const second = 'erp_check_again';
    cluster.createDatabase(second);
    for (const m of migrations) cluster.fileIn(second, join(MIGRATIONS_DIR, m.file));
    for (const file of seed.files) cluster.fileIn(second, file);
    const a = cluster.dumpData(cluster.database);
    const b = cluster.dumpData(second);
    if (a === b) {
      console.log('  pass  a second build from scratch produces identical data');
    } else {
      failures++;
      console.log('  FAIL  two builds from the same files differ — the seed is not deterministic');
      console.log('        A seed that varies means a regression run does not start from a known state (LAB-005).');
    }
  }

  // ADR-0130: the first release runs on a database built from the migrations with NO seed,
  // then given its organisation and first administrator by the owner. Nothing else built such
  // a database, so nothing proved it could be set up. Build one and set it up as the runbook
  // says: erp.set_up_organisation() once, then erp.bootstrap_administrator(). A second set-up
  // must be refused, and the runtime must not be able to call either.
  {
    console.log('');
    const clean = 'erp_check_clean';
    cluster.createDatabase(clean);
    for (const m of migrations) cluster.fileIn(clean, join(MIGRATIONS_DIR, m.file));
    const setUp = `select count(*) from erp.set_up_organisation(
      'FT', 'First Taste', 'الطعم الأول', 'FT-LE1', 'First Taste Trading', 'شركة الطعم الأول التجارية',
      null, 'SPICY', 'Spicy Meal', 'سبايسي ميل', 'OU-CENTRAL', 'Central Region', 'المنطقة الوسطى')`;
    const problems: string[] = [];
    try {
      if (cluster.sqlIn(clean, 'select count(*) from erp.company').trim() !== '0') problems.push('a database built with no seed already holds a company');
      cluster.sqlIn(clean, setUp);
      const counts = cluster.sqlIn(clean, `select (select count(*) from erp.company) || ',' || (select count(*) from erp.legal_entity)
        || ',' || (select count(*) from erp.brand) || ',' || (select count(*) from erp.operating_unit)`).trim();
      if (counts !== '1,1,1,1') problems.push(`the set-up made ${counts} company, legal entity, brand and operating unit, not one of each`);
      cluster.sqlIn(clean, `select erp.bootstrap_administrator(gen_random_uuid(), gen_random_uuid(), '1', 'First Administrator', 'المسؤول الأول', 'Clean start (db:check).')`);
      const admins = cluster.sqlIn(clean, `select count(*) from erp.person_role pr join erp.person p using (person_id)
        where pr.role_key = 'administrator' and p.status = 'active'`).trim();
      if (admins !== '1') problems.push(`the bootstrap left ${admins} active administrators, not one`);
      let refused = false;
      try { cluster.sqlIn(clean, setUp); } catch (e) { refused = String(e).includes('already set up'); }
      if (!refused) problems.push('a second erp.set_up_organisation() was not refused by name');
      for (const role of ['erp_app', 'erp_edge', 'erp_read', 'anon', 'authenticated']) {
        const may = cluster.sqlIn(clean, `select exists (select 1 from pg_roles where rolname = '${role}')
          and has_function_privilege('${role}', 'erp.set_up_organisation(text, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute')`).trim();
        if (may === 't') problems.push(`${role} may execute erp.set_up_organisation()`);
      }
    } catch (error) {
      problems.push(`the clean start failed: ${String(error).split('\n')[0]}`);
    }
    if (problems.length === 0) {
      console.log('  pass  a database built with no seed is set up once, by the owner, and its first administrator bootstrapped (ADR-0130)');
    } else {
      failures++;
      console.log('  FAIL  a database built with no seed could not be set up as the runbook says (ADR-0130)');
      for (const p of problems) console.log(`        · ${p}`);
    }
  }

  // Asserted by attempting the write, not by reading the catalogue: a trigger
  // that exists and does not fire is the failure this is looking for.
  console.log('');
  // Every log every-decision-log-is-append-only discovers — each %_log, %_decision and
  // %_ledger table, by the one predicate both read — and every partition of one. That assertion proves the triggers exist; only an
  // attempted write proves they refuse. A partition is tried by name because naming it
  // is what slipped past 0004's statement trigger (0013). Each attempt runs in a
  // transaction that is rolled back, so an unprotected table is reported without being
  // changed. TRUNCATE takes CASCADE, or a log that others reference would be refused for
  // that instead of by its trigger. And a refusal counts only if it names the table tried:
  // CASCADE reaches other logs, and truncating a parent reaches its partitions, whose own
  // triggers would otherwise refuse on its behalf (found by this check's controls).
  //
  // An EMPTY table is a partition made ahead of its dates, legitimately. UPDATE and DELETE
  // there touch no row, so a row trigger has nothing to fire on and proves nothing either
  // way; what does exist is asserted by every-decision-log-is-append-only, which requires
  // the enabled trigger on every partition. So an empty table is still tried with
  // TRUNCATE, which statement triggers refuse on an empty table, and its UPDATE and
  // DELETE are reported as not tried rather than failed. A row is never fabricated in a
  // log to make one fire (found in review).
  const guarded = cluster
    .sql(`with recursive logs as (
            select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'erp' and c.relkind in ('r', 'p') and not c.relispartition
              and ${LOG_BY_NAME}
          ),
          partitions as (
            select i.inhrelid as oid from logs l join pg_inherits i on i.inhparent = l.oid
            union all
            select i.inhrelid from partitions p join pg_inherits i on i.inhparent = p.oid
          )
          select c.relname from pg_class c
          where c.oid in (select oid from logs union all select oid from partitions)
          order by 1`)
    .split('\n').map((x) => x.trim()).filter(Boolean);
  for (const table of guarded) {
    // The first column a plain UPDATE may set to itself. An identity column refuses that in
    // the rewriter, before any trigger fires — "can only be updated to DEFAULT" — so a log
    // whose first column were one would read as unprotected. None is today: stock_ledger,
    // the first log with an identity besides seq, was declared decision_id first for this
    // reason; this keeps the next one from depending on column order (found in review).
    const column = cluster
      .sql(`select attname from pg_attribute where attrelid = 'erp.${table}'::regclass and attnum > 0
              and not attisdropped and attidentity = '' and attgenerated = '' order by attnum limit 1`).trim();
    const unrefused: string[] = [];
    for (const [op, statement] of [
      ['UPDATE', `update erp.${table} set ${column} = ${column} where true`],
      ['DELETE', `delete from erp.${table} where true`],
      ['TRUNCATE', `truncate erp.${table} cascade`],
    ] as const) {
      let refused = false;
      try {
        cluster.sql(`begin; ${statement}; rollback;`);
      } catch (error) {
        // Every log's trigger says "<log> is append-only (...): <OP> denied on <table>".
        refused = new RegExp(`append-only .*: ${op} denied on ${table}(\\s|$)`, 'm').test(String(error));
      }
      if (!refused) unrefused.push(op);
    }
    const empty = cluster.sql(`select not exists (select 1 from erp.${table})`).trim() === 't';
    const failed = empty ? unrefused.filter((op) => op === 'TRUNCATE') : unrefused;
    if (failed.length > 0) {
      failures++;
      console.log(`  FAIL  ${table} did not itself refuse ${failed.join(', ')} — a log that can be edited answers nothing`);
    } else if (unrefused.length > 0) {
      console.log(`  pass  ${table} rejects TRUNCATE at runtime; it is empty, so UPDATE and DELETE had no row ` +
        'to refuse and were not tried (its row trigger is asserted by every-decision-log-is-append-only)');
    } else {
      console.log(`  pass  ${table} rejects UPDATE, DELETE and TRUNCATE at runtime`);
    }
  }

  // A retry that OVERLAPS its original must still be answered as a retry: 23505 naming
  // the log's primary key (item_decision_pkey, supplier_decision_pkey), the one answer the
  // edge reads back through the module's history read.
  // Checked by SQLSTATE, constraint and the server routine that raised it, which is what
  // the edge matches, not by wording.
  // Two sessions, one decision id, for every write route from items (0012) to ordering setup
  // (0024) and all three imports. The original commits only
  // once the retry is seen waiting on a lock, so the overlap is arranged rather than
  // hoped for. Without erp.assert_item_decision_is_new()'s
  // lock, both passed its check before either committed, and the retry came back "has
  // changed since it was read" although the original had succeeded (found in review).
  // Last, because the originals commit: an amendment, a retirement, a conversion added, a
  // conversion retired and an item created, all on the synthetic seed.
  console.log('');
  const id = (tail: string) => `'01936f00-0000-7000-8000-${tail}'::uuid`;
  const admin = id('000000000900');
  // BRANCH CLOSING COUNTS (0071). A closing count closes the last day a branch closed, within
  // six hours of it, by the closing time in force then; a closing time set through the route is
  // in force only from now. So two synthetic branches are given, as the owner, a closing time an
  // hour before this run, in force for two days: one for the retry below, one for the race.
  // Their records are backdated as the owner, which no route can do.
  const closingCountProbeBranch = (facility: string, decision: string, closing: string, code: string) => {
    cluster!.sql(`select erp.create_facility(${id(decision)}, ${id(facility)}, ${id('000000000301')}, 'branch',
                   '${code}', 'Closing count probe branch (synthetic)', 'فرع فحص جرد الإغلاق (تجريبي)', null, null,
                   'db-check closing count probe', ${admin}, now())`);
    // Its record begins two days back too, as a branch that has traded would (stock_moment_before_facility).
    cluster!.sql(`update erp.facility set created_at = now() - interval '2 days' where facility_id = ${id(facility)}`);
    cluster!.sql(`insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
                  values (${id(closing)}, 'closing_set', ${id(facility)},
                          date_trunc('minute', (now() - interval '1 hour') at time zone 'Asia/Riyadh')::time(0),
                          now() - interval '2 days', 'db-check closing count probe', ${admin}, now() - interval '2 days');
                  insert into erp.branch_closing (facility_id, closing, as_of_decision_id)
                  select facility_id, closing, decision_id from erp.branch_closing_decision where decision_id = ${id(closing)}`);
  };
  closingCountProbeBranch('0000000d7005', '0000000d7006', '0000000d7009', 'BR-COUNT-PROBE-1');
  closingCountProbeBranch('0000000d7007', '0000000d7008', '0000000d7010', 'BR-COUNT-PROBE-2');
  const closingCount = (decision: string, facility: string) => `select erp.record_branch_closing_count(${decision}, ${id(facility)},
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "3"}]'::jsonb,
       'db-check closing count probe', ${admin}, now())`;
  // [route, call, the decision log's primary key the retry must name]
  const routes: ReadonlyArray<readonly [string, (decision: string) => string, string?]> = [
    ['amend_item', (d) => `select erp.amend_item(${d}, ${id('000000004111')}, ${id('000000004342')},
       'Basmati rice, aged (synthetic)', 'أرز بسمتي معتق (تجريبي)', null, null, null, 'db-check retry probe', ${admin}, now())`],
    ['change_item_status', (d) => `select erp.change_item_status(${d}, ${id('000000004108')}, ${id('000000004315')},
       'retired', 'db-check retry probe', ${admin}, now())`],
    ['add_item_unit', (d) => `select erp.add_item_unit(${d}, ${id('0000000d0101')}, ${id('000000004107')}, 'carton', 10,
       'db-check retry probe', ${admin}, now())`],
    ['retire_item_unit', (d) => `select erp.retire_item_unit(${d}, ${id('000000004203')}, 'db-check retry probe', ${admin}, now())`],
    ['create_item', (d) => `select erp.create_item(${d}, ${id('0000000d0102')}, ${id('0000000d0103')}, ${id('0000000d0104')},
       ${id('000000000201')}, 'ZZ-RETRY-PROBE', 'packaging', 'piece', 'Retry probe lid (synthetic)', 'غطاء فحص الإعادة (تجريبي)',
       null, null, null, 'db-check retry probe', ${admin}, now())`],
    // 0016's seven write routes, against its seed: the same lock, under its own log.
    ['amend_supplier', (d) => `select erp.amend_supplier(${d}, ${id('000000005102')}, ${id('000000005303')},
       'Gulf Packaging Co. (synthetic)', 'الخليج للتغليف (تجريبي)', '310000000000103', '1010000002', 60,
       'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    ['change_supplier_status', (d) => `select erp.change_supplier_status(${d}, ${id('000000005105')}, ${id('000000005309')},
       'retired', 'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    ['set_supplier_contact', (d) => `select erp.set_supplier_contact(${d}, ${id('000000005103')}, ${id('000000005304')},
       null, '+966550000002', null, null, ${admin}, now())`, 'supplier_decision_pkey'],
    ['add_supplier_item', (d) => `select erp.add_supplier_item(${d}, ${id('0000000d0201')}, ${id('000000005102')},
       ${id('000000004213')}, null, false, 'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    ['amend_supplier_item', (d) => `select erp.amend_supplier_item(${d}, ${id('000000005202')}, ${id('000000005312')},
       'WP-CB-KG', false, 'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    ['retire_supplier_item', (d) => `select erp.retire_supplier_item(${d}, ${id('000000005203')},
       'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    ['create_supplier', (d) => `select erp.create_supplier(${d}, ${id('0000000d0202')}, 'ZZ-RETRY-PROBE',
       'Retry probe supplier (synthetic)', 'مورد فحص الإعادة (تجريبي)', null, null, 30,
       'db-check retry probe', ${admin}, now())`, 'supplier_decision_pkey'],
    // An import sent twice while the first is still running: its rows' decision ids are
    // the first sending's, so the second must be answered as a retry, not as "nothing was
    // saved" when the first saved everything.
    ['import_suppliers', (d) => `select erp.import_suppliers(${admin}, 'db-check retry probe', now(),
       jsonb_build_array(jsonb_build_object('code', 'ZZ-RETRY-IMPORT', 'name_en', 'Retry probe import (synthetic)',
         'name_ar', 'استيراد فحص الإعادة (تجريبي)', 'payment_terms_days', '30', 'decision_id', ${d},
         'contact_decision_id', ${id('0000000d0203')}, 'supplier_id', ${id('0000000d0204')})))`, 'supplier_decision_pkey'],
    // The same for 0012's import, which swallowed the retry as a failed line until 0017.
    ['import_items', (d) => `select erp.import_items(${admin}, 'db-check retry probe', now(),
       jsonb_build_array(jsonb_build_object('code', 'ZZ-RETRY-IMPORT', 'item_kind', 'packaging', 'base_unit_key', 'piece',
         'brand_id', ${id('000000000201')}, 'name_en', 'Retry probe import (synthetic)',
         'name_ar', 'استيراد فحص الإعادة (تجريبي)', 'decision_id', ${d}, 'item_id', ${id('0000000d0105')},
         'base_unit_decision_id', ${id('0000000d0106')}, 'base_item_unit_id', ${id('0000000d0107')})))`],
    // 0018's two write routes, against its seed: the same lock, under its own log. A price
    // for the meal box's unpriced pack of 50, from now; and the chicken carton's price set
    // ahead from 2099, withdrawn.
    ['set_transfer_price', (d) => `select erp.set_transfer_price(${d}, ${id('0000000d0301')}, ${id('000000004213')},
       1200, 'SAR', null, 'db-check retry probe', ${admin}, now())`, 'transfer_price_decision_pkey'],
    ['withdraw_transfer_price', (d) => `select erp.withdraw_transfer_price(${d}, ${id('000000005403')},
       'db-check retry probe', ${admin}, now())`, 'transfer_price_decision_pkey'],
    // 0019's four write routes, against its seed: the same lock, under its own log. A new
    // warehouse; BR-002 renamed from its seeded record; BR-001's area widened from its
    // seeded record; and the new warehouse closed, from the decision that created it —
    // index 16's, so its decision id is …d0017.
    ['create_facility', (d) => `select erp.create_facility(${d}, ${id('0000000d0501')}, ${id('000000000301')}, 'warehouse',
       'WH-RETRY-PROBE', 'Retry probe warehouse (synthetic)', 'مستودع فحص الإعادة (تجريبي)', null, null,
       'db-check retry probe', ${admin}, now())`, 'facility_decision_pkey'],
    ['amend_facility', (d) => `select erp.amend_facility(${d}, ${id('000000000402')}, ${id('000000005602')},
       'Test Branch Two (renamed)', 'الفرع التجريبي الثاني (معدل)', null, null, 'db-check retry probe', ${admin}, now())`,
     'facility_decision_pkey'],
    ['set_facility_area', (d) => `select erp.set_facility_area(${d}, ${id('000000000401')}, ${id('000000005601')},
       24.713600, 46.675300, 200, 'db-check retry probe', ${admin}, now())`, 'facility_decision_pkey'],
    ['change_facility_status', (d) => `select erp.change_facility_status(${d}, ${id('0000000d0501')}, ${id('0000000d0017')},
       'closed', 'db-check retry probe', ${admin}, now())`, 'facility_decision_pkey'],
    // 0020's three write routes, against 0070's seed: the same lock, under its own log. A
    // kilogram of rice wasted at WH-001; the factory's strips counted; WH-001's chicken
    // waste reversed. Each passes the route's every rule the first time, so the retry is
    // refused for being one, and for nothing else.
    ['record_stock_adjustment', (d) => `select erp.record_stock_adjustment(${d}, ${id('000000000403')}, 'waste', null,
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "1"}]'::jsonb,
       'db-check retry probe', null, ${admin}, now())`, 'stock_decision_pkey'],
    ['record_stock_count', (d) => `select erp.record_stock_count(${d}, ${id('000000000404')}, null,
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004205", "quantity": "170"}]'::jsonb,
       'db-check retry probe', ${admin}, now())`, 'stock_decision_pkey'],
    ['reverse_stock_decision', (d) => `select erp.reverse_stock_decision(${d}, ${id('000000000403')}, ${id('000000005703')},
       'db-check retry probe', null, ${admin}, now())`, 'stock_decision_pkey'],
    // 0022's two write routes, against 0075's seed: the same lock, under its own log.
    // WH-001's chicken minimum lowered to 80 kg, and FA-001's strips' cleared, each from
    // the decision the seed stamped it with.
    ['set_stock_minimum', (d) => `select erp.set_stock_minimum(${d}, ${id('000000000403')}, ${id('000000004201')}, '80',
       ${id('000000005801')}, 'db-check retry probe', ${admin}, now())`, 'stock_minimum_decision_pkey'],
    ['clear_stock_minimum', (d) => `select erp.clear_stock_minimum(${d}, ${id('000000000404')}, ${id('000000004102')},
       ${id('000000005805')}, 'db-check retry probe', ${admin}, now())`, 'stock_minimum_decision_pkey'],
    // 0023's six write routes, against 0080's seed: the same lock, under each one's log. An
    // order for 10 kg of loose chicken at WH-001, within its limit so approved when raised
    // (index 25, …d0026, order …d0801); the seeded pending chicken order approved by the
    // accountant; 4 kg received against the new order (…d0028), then that receipt
    // reversed; a limit set at FA-001, which has none, then cleared from it (…d0030). A
    // receipt and its reversal are stock decisions, so they answer on stock_decision_pkey.
    ['raise_purchase_order', (d) => `select erp.raise_purchase_order(${d}, ${id('0000000d0801')}, ${id('000000000403')},
       ${id('000000005101')}, 1500, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "10",
       "price_minor": 1300}]'::jsonb, 'db-check retry probe', ${id('000000000904')}, now())`, 'purchase_order_decision_pkey'],
    ['decide_purchase_order', (d) => `select erp.decide_purchase_order(${d}, ${id('000000000403')}, ${id('000000005901')},
       'order_approved', 'db-check retry probe', ${id('000000000907')}, now())`, 'purchase_order_decision_pkey'],
    ['receive_purchase_order', (d) => `select erp.receive_purchase_order(${d}, ${id('000000000403')}, ${id('0000000d0801')},
       null, '[{"line_no": 1, "quantity": "4"}]'::jsonb, 'DN-RETRY', ${id('000000000904')}, now())`, 'stock_decision_pkey'],
    ['reverse_purchase_receipt', (d) => `select erp.reverse_purchase_receipt(${d}, ${id('000000000403')}, ${id('0000000d0028')},
       'db-check retry probe', null, ${id('000000000904')}, now())`, 'stock_decision_pkey'],
    ['set_purchase_limit', (d) => `select erp.set_purchase_limit(${d}, ${id('000000000404')}, 200000, 'SAR', null,
       'db-check retry probe', ${admin}, now())`, 'purchase_limit_decision_pkey'],
    ['clear_purchase_limit', (d) => `select erp.clear_purchase_limit(${d}, ${id('000000000404')}, ${id('0000000d0030')},
       'db-check retry probe', ${admin}, now())`, 'purchase_limit_decision_pkey'],
    // 0024's six write routes, against 0085's seed: the same lock, under each one's log. The
    // frying oil, which has no source, given WH-001, then cleared from it (index 31, …d0032);
    // WH-001's cut-off moved to 15:00 (…d0034) and FA-001's cleared, each from the seed's
    // stamp; the factory manager, at the factory, giving BR-002 a par of a tray of strips
    // (…d0036); the warehouse manager, at the warehouse, clearing BR-001's cola.
    ['set_replenishment_source', (d) => `select erp.set_replenishment_source(${d}, ${id('000000004110')}, ${id('000000000403')},
       null, 'db-check retry probe', ${admin}, now())`, 'replenishment_source_decision_pkey'],
    ['clear_replenishment_source', (d) => `select erp.clear_replenishment_source(${d}, ${id('000000004110')}, ${id('0000000d0032')},
       'db-check retry probe', ${admin}, now())`, 'replenishment_source_decision_pkey'],
    ['set_order_cutoff', (d) => `select erp.set_order_cutoff(${d}, ${id('000000000403')}, '15:00', ${id('000000006211')},
       'db-check retry probe', ${admin}, now())`, 'order_cutoff_decision_pkey'],
    ['clear_order_cutoff', (d) => `select erp.clear_order_cutoff(${d}, ${id('000000000404')}, ${id('000000006213')},
       'db-check retry probe', ${admin}, now())`, 'order_cutoff_decision_pkey'],
    ['set_par_level', (d) => `select erp.set_par_level(${d}, ${id('000000000404')}, ${id('000000000402')}, ${id('000000004207')},
       '1', null, 'db-check retry probe', ${id('000000000908')}, now())`, 'par_level_decision_pkey'],
    ['clear_par_level', (d) => `select erp.clear_par_level(${d}, ${id('000000000403')}, ${id('000000000401')}, ${id('000000004103')},
       ${id('000000006223')}, 'db-check retry probe', ${id('000000000904')}, now())`, 'par_level_decision_pkey'],
    // 0026's nine write routes, against 0087's seed: the same lock, under its own log. The
    // warehouse manager, organisation-wide, places an order from BR-002 to WH-001 for a carton
    // of 200 meal boxes (order …d1001; BR-002's seeded order is approved, so none is waiting),
    // changes it to two cartons and ten loose boxes, approves it as it stands at WH-001, sends
    // it, receives it with one carton short, reverses the receipt and then the dispatch, and
    // cancels it, approved and not sent. BR-001's waiting seeded order is rejected. Each
    // answers on branch_order_decision_pkey, a dispatch and a receipt too: the order's log is
    // asked before the stock decision posted under the same id.
    ['place_branch_order', (d) => `select erp.place_branch_order(${d}, ${id('0000000d1001')}, null, ${id('000000000402')},
       ${id('000000000403')}, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004212", "quantity": "1"}]'::jsonb,
       'db-check retry probe', null, null, null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['change_branch_order', (d) => `select erp.change_branch_order(${d}, null, ${id('0000000d1001')},
       ${decisionOf('place_branch_order')}, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004212", "quantity": "2"},
       {"item_unit_id": "01936f00-0000-7000-8000-000000004211", "quantity": "10"}]'::jsonb,
       'db-check retry probe', null, null, null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['approve_branch_order', (d) => `select erp.approve_branch_order(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       ${decisionOf('change_branch_order')}, null, 'db-check retry probe', ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    // 0080's four write routes (and 0081's unloading, below). The warehouse manager gives the seed's second driver (…e8002) a
    // route of BR-002 alone, gives them the order just approved — its stop read from that route —
    // takes it back and gives it again; once sent, the driver marks it loaded. Delivered asks
    // BR-002's area, which it has none of, so the probe stops at loaded.
    ['set_driver_route', (d) => `select erp.set_driver_route(${d}, ${id('0000000e8002')}, null,
       '["01936f00-0000-7000-8000-000000000402"]'::jsonb, 'db-check retry probe', ${id('000000000904')}, now())`,
     'driver_route_decision_pkey'],
    ['assign_delivery', (d) => `select erp.assign_delivery(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       ${id('0000000e8002')}, (now() at time zone 'Asia/Riyadh')::date, null, 'db-check retry probe',
       ${id('000000000904')}, now())`, 'delivery_decision_pkey'],
    ['unassign_delivery', (d) => `select erp.unassign_delivery(${d}, null, ${id('0000000d1001')}, 'db-check retry probe',
       ${id('000000000904')}, now())`, 'delivery_decision_pkey'],
    ['assign_delivery (again)', (d) => `select erp.assign_delivery(${d}, null, ${id('0000000d1001')},
       ${id('0000000e8002')}, (now() at time zone 'Asia/Riyadh')::date, 4, null, ${id('000000000904')}, now())`,
     'delivery_decision_pkey'],
    ['dispatch_branch_order', (d) => `select erp.dispatch_branch_order(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       'db-check retry probe', null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['mark_delivery (loaded)', (d) => `select erp.mark_delivery(${d}, ${id('0000000d1001')}, 'delivery_loaded',
       null, null, null, ${id('0000000e8002')}, now())`, 'delivery_decision_pkey'],
    // 0081 (W5): the van breaks down. The warehouse manager takes the loaded order back, saying
    // why, gives it to the same driver again, and the driver loads it once more.
    ['unassign_delivery (unload)', (d) => `select erp.unassign_delivery(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       'db-check retry probe: the van broke down', ${id('000000000904')}, now())`, 'delivery_decision_pkey'],
    ['assign_delivery (after unload)', (d) => `select erp.assign_delivery(${d}, null, ${id('0000000d1001')},
       ${id('0000000e8002')}, (now() at time zone 'Asia/Riyadh')::date, 4, null, ${id('000000000904')}, now())`,
     'delivery_decision_pkey'],
    ['mark_delivery (loaded again)', (d) => `select erp.mark_delivery(${d}, ${id('0000000d1001')}, 'delivery_loaded',
       null, null, null, ${id('0000000e8002')}, now())`, 'delivery_decision_pkey'],
    ['receive_branch_order', (d) => `select erp.receive_branch_order(${d}, null, ${id('0000000d1001')},
       '[{"line_no": 1, "short_quantity": "1", "damaged_quantity": "0"},
         {"line_no": 2, "short_quantity": "0", "damaged_quantity": "2"}]'::jsonb,
       'db-check retry probe', null, null, null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['reverse_branch_order_receipt', (d) => `select erp.reverse_branch_order_receipt(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       'db-check retry probe', null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['reverse_branch_order_dispatch', (d) => `select erp.reverse_branch_order_dispatch(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       'db-check retry probe', null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['cancel_branch_order', (d) => `select erp.cancel_branch_order(${d}, ${id('000000000403')}, ${id('0000000d1001')},
       'db-check retry probe', null, null, null, ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    ['reject_branch_order', (d) => `select erp.reject_branch_order(${d}, ${id('000000000403')}, ${id('000000006402')},
       'db-check retry probe', ${id('000000000904')}, now())`, 'branch_order_decision_pkey'],
    // 0028's four write routes, against 0088's seed: the same lock, under their own logs. The
    // factory manager, at FA-001, sets the strips a version a month ahead and withdraws it, then
    // records a tray of strips by the version in force — taking FA-001's chicken further below
    // zero, by their override — and reverses it. A batch answers on production_decision_pkey:
    // its log is asked before the stock decision posted under the same id.
    ['set_recipe', (d) => `select erp.set_recipe(${d}, ${id('000000000404')}, ${id('0000000d1201')}, ${id('000000004207')},
       '1', '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "5"},
       {"item_unit_id": "01936f00-0000-7000-8000-000000004223", "quantity": "0.5"}]'::jsonb, now() + interval '30 days',
       'db-check retry probe', ${id('000000000908')}, now())`, 'recipe_decision_pkey'],
    ['withdraw_recipe', (d) => `select erp.withdraw_recipe(${d}, ${id('000000000404')}, ${id('0000000d1201')},
       'db-check retry probe', ${id('000000000908')}, now())`, 'recipe_decision_pkey'],
    ['record_production_batch', (d) => `select erp.record_production_batch(${d}, ${id('000000000404')}, ${id('0000000d1202')},
       ${id('000000004207')}, '1', '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "4.4"},
       {"item_unit_id": "01936f00-0000-7000-8000-000000004223", "quantity": "0.5"}]'::jsonb, null, 'db-check retry probe',
       'db-check retry probe', ${id('000000000908')}, now())`, 'production_decision_pkey'],
    ['reverse_production_batch', (d) => `select erp.reverse_production_batch(${d}, ${id('000000000404')}, ${id('0000000d1202')},
       'db-check retry probe', null, ${id('000000000908')}, now())`, 'production_decision_pkey'],
    // 0029's two write routes, against 0089's seed: the same lock, under their own log. The
    // administrator gives the frying oil a warning period, then clears it from that decision.
    ['set_lot_rule', (d) => `select erp.set_lot_rule(${d}, ${id('000000004110')}, 3, null, null,
       'db-check retry probe', ${admin}, now())`, 'lot_rule_decision_pkey'],
    ['clear_lot_rule', (d) => `select erp.clear_lot_rule(${d}, ${id('000000004110')}, ${decisionOf('set_lot_rule')},
       'db-check retry probe', ${admin}, now())`, 'lot_rule_decision_pkey'],
    // 0300's two write routes (Spicy Meal merge): the administrator gives the frying oil a
    // barcode, then clears it from that decision.
    ['set_item_barcode', (d) => `select erp.set_item_barcode(${d}, ${id('000000004110')}, '6281000000017', null,
       'db-check retry probe', ${admin}, now())`, 'item_barcode_decision_pkey'],
    ['clear_item_barcode', (d) => `select erp.clear_item_barcode(${d}, ${id('000000004110')}, ${decisionOf('set_item_barcode')},
       'db-check retry probe', ${admin}, now())`, 'item_barcode_decision_pkey'],
    // 0030's import, against 0070's seed: the warehouse manager imports WH-001's gloves, which
    // no other probe moves, as 4 cartons and 3 loose boxes. An import is a count, so it answers
    // on stock_decision_pkey, before any line is read.
    ['import_opening_stock', (d) => `select erp.import_opening_stock(${d}, ${id('000000000403')}, null, 'opening.csv',
       repeat('ab', 32), '[{"line": "2", "item_code": "op-gloves", "unit_key": "carton", "quantity": "4"},
         {"line": "3", "item_code": "OP-GLOVES", "unit_key": "box", "quantity": "3"}]'::jsonb,
       'db-check retry probe', ${id('000000000904')}, now())`, 'stock_decision_pkey'],
    // 0031's three write routes, against 0086's seed: the same lock, under their own logs. The
    // accountant imports a day of BR-002's wraps, yesterday in Riyadh; maps the fries, never
    // mapped, to a meal box from today; and clears the wrap's mapping from today.
    ['import_till_sales', (d) => `select erp.import_till_sales(${d}, 'db-check-retry.csv', 1500,
       jsonb_build_array(jsonb_build_object('line', 2, 'branch_id', ${id('000000000402')},
         'day', ((now() at time zone 'Asia/Riyadh')::date - 1)::text, 'code', 'SW-01', 'name', 'Spicy wrap',
         'quantity', '5', 'amount_minor', 11500)),
       '[]'::jsonb, null, ${id('000000000907')}, now())`, 'till_sales_import_decision_pkey'],
    ['set_till_product_mapping', (d) => `select erp.set_till_product_mapping(${d},
       erp.till_product_id(${id('000000000201')}, 'FRIES'), (now() at time zone 'Asia/Riyadh')::date,
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004211", "quantity": "1"}]'::jsonb,
       'db-check retry probe', ${id('000000000907')}, now())`, 'till_mapping_decision_pkey'],
    ['clear_till_product_mapping', (d) => `select erp.clear_till_product_mapping(${d},
       erp.till_product_id(${id('000000000201')}, 'SW-01'), (now() at time zone 'Asia/Riyadh')::date,
       'db-check retry probe', ${id('000000000907')}, now())`, 'till_mapping_decision_pkey'],
    // 0120's three write routes that take an id, against 0086's seed: the same lock, under their
    // own logs. The administrator connects the seed's brand to Lazywait; the accountant matches
    // Lazywait's branch dc-2 to BR-002; and the pull imports yesterday's wrap sold there, as by
    // the administrator who connected (L1), under its own import id.
    ['connect_lazywait', (d) => `select erp.connect_lazywait(${d}, ${id('000000000201')}, 'lwmcpc_dbcheck',
       repeat('A', 64), now() + interval '1 hour', ${admin}, now())`, 'lazywait_connection_decision_pkey'],
    ['set_lazywait_branch', (d) => `select erp.set_lazywait_branch(${d}, ${id('000000000201')}, 'dc-2', 'Branch two', null,
       ${id('000000000402')}, null, ${id('000000000907')}, now())`, 'lazywait_branch_decision_pkey'],
    ['pull_lazywait_day', (d) => `select erp.pull_lazywait_day(${d}, ${id('0000000dc001')}, ${id('000000000201')},
       ${decisionOf('connect_lazywait')}, (now() at time zone 'Asia/Riyadh')::date - 1,
       '[{"lazywait_branch_id": "dc-2", "name_en": "Branch two"}]'::jsonb,
       '[{"lazywait_branch_id": "dc-2", "code": "SW-01", "name": "Spicy wrap", "quantity": "3", "amount_minor": 6000}]'::jsonb,
       now())`, 'lazywait_pull_log_pkey'],
    // 0160's one write route that takes an id, under the same connection: the night's staff sync
    // adds Lazywait employee dc-e1 as a new person, as by the administrator who connected.
    ['sync_lazywait_staff', (d) => `select erp.sync_lazywait_staff(${d}, ${id('000000000201')},
       ${decisionOf('connect_lazywait')},
       '[{"lazywait_employee_id": "dc-e1", "employee_number": "9001", "name_en": "Probe Cook", "name_ar": null,
          "lazywait_branch_id": "dc-2"}]'::jsonb, now())`, 'lazywait_staff_sync_log_pkey'],
    // 0200's one write route that takes an id, under the same connection: the night's supplier sync
    // adds Lazywait supplier dc-s1 as a new supplier, as by the administrator who connected.
    ['sync_lazywait_suppliers', (d) => `select erp.sync_lazywait_suppliers(${d}, ${id('000000000201')},
       ${decisionOf('connect_lazywait')},
       '[{"lazywait_supplier_id": "dc-s1", "name_en": "Probe Farms", "name_ar": null,
          "payment_terms_days": 14}]'::jsonb, now())`, 'lazywait_supplier_sync_log_pkey'],
    // 0210's two write routes that take an id, under the same connection: the night's read of
    // Lazywait's raw materials puts dc-r1 on the review list, as by the administrator who
    // connected; and the administrator, who may change items, skips it.
    ['sync_lazywait_raw_materials', (d) => `select erp.sync_lazywait_raw_materials(${d}, ${id('000000000201')},
       ${decisionOf('connect_lazywait')},
       '[{"lazywait_raw_material_id": "dc-r1", "name_en": "Probe flour", "name_ar": null, "unit_name": "kg"}]'::jsonb,
       now())`, 'lazywait_raw_material_sync_log_pkey'],
    ['review_lazywait_raw_material', (d) => `select erp.review_lazywait_raw_material(${d}, ${id('000000000201')}, 'dc-r1',
       null, 'skipped', null, null, null, null, null, null, null, null, 'db-check retry probe', ${admin}, now())`,
     'lazywait_raw_material_decision_pkey'],
    // 0240's one write route that takes an id, under the same connection: the night's read of
    // Lazywait's menu lists dc-m1 and makes it a till product ready for mapping, as by the
    // administrator who connected.
    ['sync_lazywait_menu', (d) => `select erp.sync_lazywait_menu(${d}, ${id('000000000201')},
       ${decisionOf('connect_lazywait')},
       '[{"menu_item_id": "dc-m1", "name_en": "Probe burger", "name_ar": null, "category_name": "Burgers",
          "price_minor": 2300}]'::jsonb, false, now())`, 'lazywait_menu_sync_log_pkey'],
    // 0034's two write routes, against 0070's seed: the same lock, under the stock log. The
    // administrator buys 5 kg of rice for cash at WH-001 from the seeded supplier, then reverses
    // it. Both are stock decisions, so they answer on stock_decision_pkey.
    ['record_cash_purchase', (d) => `select erp.record_cash_purchase(${d}, ${id('000000000403')}, ${id('000000005101')},
       null, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "5", "amount_minor": 2250}]'::jsonb,
       'SLIP-RETRY', ${admin}, now())`, 'stock_decision_pkey'],
    ['reverse_cash_purchase', (d) => `select erp.reverse_cash_purchase(${d}, ${id('000000000403')}, ${decisionOf('record_cash_purchase')},
       'db-check retry probe', null, ${admin}, now())`, 'stock_decision_pkey'],
    // 0033's one write route, against the seed: the same lock, under its own log. The accountant
    // sets WH-001's rice at 40.00 a bag, where it never had a cost.
    ['set_stock_cost', (d) => `select erp.set_stock_cost(${d}, ${id('000000000403')}, ${id('000000004226')}, 4000, null,
       'db-check retry probe', ${id('000000000907')}, now())`, 'stock_cost_decision_pkey'],
    // 0035's route, as the seed's administrator: their language set to English. It asks no
    // permission (ADR-0043), so the retry's answer comes from the same lock as everyone's.
    ['save_my_preference', (d) => `select erp.save_my_preference(${d}, ${admin}, 'language_set', 'en', null, now())`,
     'person_preference_decision_pkey'],
    // 0060's four role routes and 0011's two assignment routes, made retry-safe by 0060, as the
    // seed's administrator: a role made with one permission, renamed, given write and losing
    // read, given to a cashier organisation-wide and taken back, then retired, held by nobody.
    ['create_role', (d) => `select erp.create_role(${d}, 'db_check_role', 'DB check role', 'دور الفحص',
       '[{"capability_key": "inventory.items", "action": "read"}]'::jsonb, 'db-check retry probe', ${admin}, now())`,
     'role_decision_pkey'],
    ['rename_role', (d) => `select erp.rename_role(${d}, 'db_check_role', 'DB check role, renamed', 'دور الفحص المعدل',
       'db-check retry probe', ${admin}, now())`, 'role_decision_pkey'],
    ['change_role_permissions', (d) => `select erp.change_role_permissions(${d}, 'db_check_role',
       '[{"capability_key": "inventory.items", "action": "write"}]'::jsonb,
       '[{"capability_key": "inventory.items", "action": "read"}]'::jsonb, 'db-check retry probe', ${admin}, now())`,
     'role_decision_pkey'],
    ['grant_role', (d) => `select erp.grant_role(${d}, ${id('000000000901')}, 'db_check_role', null,
       'db-check retry probe', ${admin}, now())`, 'identity_decision_pkey'],
    ['revoke_role', (d) => `select erp.revoke_role(${d}, ${id('000000000901')}, 'db_check_role', null,
       'db-check retry probe', ${admin}, now())`, 'identity_decision_pkey'],
    ['retire_role', (d) => `select erp.retire_role(${d}, 'db_check_role', 'db-check retry probe', ${admin}, now())`,
     'role_decision_pkey'],
    // 0050's two write routes, against the order the purchase-order probes raised at WH-001
    // (…d0801), approved by its limit, whose 4 kg were received and reversed above. 3 kg more
    // arrive first, through 0023's route again; the accountant bills them at the order's price,
    // matched, and then voids the invoice, as recorded by mistake.
    ['receive_purchase_order (to invoice)', (d) => `select erp.receive_purchase_order(${d}, ${id('000000000403')},
       ${id('0000000d0801')}, null, '[{"line_no": 1, "quantity": "3"}]'::jsonb, 'DN-INVOICE', ${id('000000000904')}, now())`,
     'stock_decision_pkey'],
    ['record_supplier_invoice', (d) => `select erp.record_supplier_invoice(${d}, ${id('0000000d5001')}, ${id('0000000d0801')},
       'INV-RETRY', (now() at time zone 'Asia/Riyadh')::date, null, 585, 4485,
       '[{"line_no": 1, "quantity": "3", "price_minor": 1300}]'::jsonb, 'db-check retry probe', ${id('000000000907')}, now())`,
     'supplier_invoice_decision_pkey'],
    ['decide_supplier_invoice', (d) => `select erp.decide_supplier_invoice(${d}, ${id('0000000d5001')}, 'invoice_voided',
       'db-check retry probe', ${id('000000000907')}, now())`, 'supplier_invoice_decision_pkey'],
    // 0042's route, against the 10 kg order above: the warehouse manager receives 2 kg of it,
    // which the administrator sends 1 kg of back to the supplier. Both are stock decisions.
    ['receive_purchase_order (to send back)', (d) => `select erp.receive_purchase_order(${d}, ${id('000000000403')},
       ${id('0000000d0801')}, null, '[{"line_no": 1, "quantity": "2"}]'::jsonb, 'DN-RETURN', ${id('000000000904')}, now())`,
     'stock_decision_pkey'],
    ['return_to_supplier', (d) => `select erp.return_to_supplier(${d}, ${id('000000000403')},
       ${decisionOf('receive_purchase_order (to send back)')}, '[{"receipt_line_no": 1, "quantity": "1"}]'::jsonb,
       'db-check retry probe', null, ${admin}, now())`, 'stock_decision_pkey'],
    // 0051's three write routes. 1 kg more arrives against the same order and is billed,
    // matched, as INV-PAY (…d5002, 1,495 halalas with its VAT); the accountant asks for 1,000
    // of it (…d5101), the seed's CFO approves, and the accountant marks it paid by hand. The
    // 495 left are what the race below asks for twice.
    ['receive_purchase_order (to pay)', (d) => `select erp.receive_purchase_order(${d}, ${id('000000000403')},
       ${id('0000000d0801')}, null, '[{"line_no": 1, "quantity": "1"}]'::jsonb, 'DN-PAY', ${id('000000000904')}, now())`,
     'stock_decision_pkey'],
    ['record_supplier_invoice (to pay)', (d) => `select erp.record_supplier_invoice(${d}, ${id('0000000d5002')},
       ${id('0000000d0801')}, 'INV-PAY', (now() at time zone 'Asia/Riyadh')::date, null, 195, 1495,
       '[{"line_no": 1, "quantity": "1", "price_minor": 1300}]'::jsonb, 'db-check retry probe', ${id('000000000907')}, now())`,
     'supplier_invoice_decision_pkey'],
    ['raise_payment_request', (d) => `select erp.raise_payment_request(${d}, ${id('0000000d5101')}, ${id('0000000d5002')},
       1000, null, 'db-check retry probe', ${id('0000000c5621')}, ${id('0000000c5641')}, ${id('000000000907')}, now())`, 'payment_request_decision_pkey'],
    // 0303's write route: the accountant splits the waiting request between CC-HQ and CC-FOH-01.
    ['set_payment_split', (d) => `select erp.set_payment_split(${d}, ${id('0000000d5101')},
       jsonb_build_array(jsonb_build_object('cost_centre_id', ${id('0000000c5641')}, 'amount_minor', 600),
                         jsonb_build_object('cost_centre_id', ${id('000000000601')}, 'amount_minor', 400)),
       null, 'db-check retry probe', ${id('000000000907')}, now())`, 'payment_split_decision_pkey'],
    ['decide_payment_request', (d) => `select erp.decide_payment_request(${d}, ${id('0000000d5101')}, 'request_approved', false,
       'db-check retry probe', ${id('000000000950')}, now())`, 'payment_request_decision_pkey'],
    // 0305's two write routes: the accountant pays 100 halalas of the approved request as a part,
    // then voids it as typed twice; the part id is the retried one.
    ['record_payment_part', (d) => `select erp.record_payment_part(${d}, ${id('0000000d5101')}, 100,
       (now() at time zone 'Asia/Riyadh')::date, 'cash', null, 'db-check retry probe', ${id('000000000907')}, now())`,
     'payment_part_pkey'],
    ['void_payment_part', () => `select erp.void_payment_part(${decisionOf('record_payment_part')},
       'db-check retry probe', ${id('000000000907')}, now())`, 'payment_part_void_pkey'],
    ['mark_payment_request_paid', (d) => `select erp.mark_payment_request_paid(${d}, ${id('0000000d5101')},
       (now() at time zone 'Asia/Riyadh')::date, 'bank_transfer', 'TRX-RETRY', 'db-check retry probe',
       ${id('000000000907')}, now())`, 'payment_request_decision_pkey'],
    // 0057's two write routes: the accountant adds a scanned copy of INV-PAY, and the proof of
    // the payment just marked paid, against that decision; each id the retried one.
    ['add_supplier_invoice_copy', (d) => `select erp.add_supplier_invoice_copy(${d}, ${id('0000000d5002')},
       'application/pdf', convert_to('%PDF-1.7 db-check', 'UTF8'), ${id('000000000907')}, now())`,
     'supplier_invoice_copy_pkey'],
    ['add_payment_proof', (d) => `select erp.add_payment_proof(${d}, ${id('0000000d5101')},
       ${decisionOf('mark_payment_request_paid')}, 'application/pdf', convert_to('%PDF-1.7 db-check', 'UTF8'),
       ${id('000000000907')}, now())`, 'payment_proof_pkey'],
    // 0059's two write routes: the accountant proposes a budget for INV-PAY's month under RENT and
    // CC-HQ (…d5901), and the CFO approves it against that decision.
    ['propose_budget', (d) => `select erp.propose_budget(${d}, ${id('0000000d5901')},
       (date_trunc('month', (now() at time zone 'Asia/Riyadh')) + interval '1 year')::date, ${id('0000000c5621')},
       ${id('0000000c5641')}, 100000, null, 'db-check retry probe', ${id('000000000907')}, now())`, 'budget_decision_pkey'],
    ['decide_budget', (d) => `select erp.decide_budget(${d}, ${id('0000000d5901')}, 'budget_approved',
       ${decisionOf('propose_budget')}, 'db-check retry probe', ${id('000000000950')}, now())`, 'budget_decision_pkey'],
    // 0309's write route: the CFO sets the warehouse's purchase budget for a month two years ahead.
    ['set_purchase_budget', (d) => `select erp.set_purchase_budget(${d},
       (date_trunc('month', (now() at time zone 'Asia/Riyadh')) + interval '2 years')::date, 'warehouse', 100000, null,
       'db-check retry probe', ${id('000000000950')}, now())`, 'purchase_budget_decision_pkey'],
    // 0331's write route: the CFO sets the company's other expenses for a year ahead.
    ['set_gl_budget', (d) => `select erp.set_gl_budget(${d}, extract(year from now())::integer + 1, null,
       (select a.gl_account_id from erp.gl_account a where a.sys_key = 'OTHER_EXPENSE'),
       '[100, null, null, null, null, null, null, null, null, null, null, null]'::jsonb, null,
       'db-check retry probe', ${id('000000000950')}, now())`, 'gl_budget_decision_pkey'],
    // 0220's six write routes. The accountant proposes box PC-PROBE at BR-001 (…e2001), kept by
    // the seed's branch worker …0901, and the CFO approves it; its first top-up (…e2002) is
    // raised, approved and handed over; the keeper spends 10.00 riyals with one receipt photo,
    // the spend's id the retried one; and the accountant voids it, whose key is that id too.
    ['propose_petty_cash_box', (d) => `select erp.propose_petty_cash_box(${d}, ${id('0000000e2001')}, ${id('000000000401')},
       'PC-PROBE', 'db-check probe box', ${id('000000000901')}, 50000, 5000, null, 'db-check retry probe',
       ${id('000000000907')}, now())`, 'petty_cash_box_decision_pkey'],
    ['decide_petty_cash_box', (d) => `select erp.decide_petty_cash_box(${d}, ${id('0000000e2001')}, 'box_approved',
       ${decisionOf('propose_petty_cash_box')}, 'db-check retry probe', ${id('000000000950')}, now())`,
     'petty_cash_box_decision_pkey'],
    ['raise_petty_cash_top_up', (d) => `select erp.raise_petty_cash_top_up(${d}, ${id('0000000e2002')}, ${id('0000000e2001')},
       ${id('000000000907')}, now())`, 'petty_cash_top_up_decision_pkey'],
    ['decide_petty_cash_top_up (approve)', (d) => `select erp.decide_petty_cash_top_up(${d}, ${id('0000000e2002')},
       'top_up_approved', null, null, null, null, ${id('000000000950')}, now())`, 'petty_cash_top_up_decision_pkey'],
    ['decide_petty_cash_top_up (hand over)', (d) => `select erp.decide_petty_cash_top_up(${d}, ${id('0000000e2002')},
       'top_up_handed_over', (now() at time zone 'Asia/Riyadh')::date, 'cash', null, null, ${id('000000000907')}, now())`,
     'petty_cash_top_up_decision_pkey'],
    ['record_petty_cash_spend', (d) => `select erp.record_petty_cash_spend(${d}, ${id('0000000e2001')}, 1000,
       (now() at time zone 'Asia/Riyadh')::date, ${id('0000000c5621')}, ${id('0000000c5641')}, 'db-check retry probe',
       array['image/jpeg'], array['\\xffd8ffe000104a464946'::bytea], ${id('000000000901')}, now())`,
     'petty_cash_spend_pkey'],
    ['void_petty_cash_spend', () => `select erp.void_petty_cash_spend(${decisionOf('record_petty_cash_spend')},
       'db-check retry probe', ${id('000000000907')}, now())`, 'petty_cash_spend_void_pkey'],
    // 0052's two write routes. The accountant asks for 100 halalas off INV-PAY as a discount and
    // the CFO approves it, so its amount to pay is 1,395; then asks for the payment just marked
    // to be taken back, which the CFO approves, so …d5101 is approved again and still asks
    // 1,000. The 395 left are what the payment race below asks for twice.
    ['request_payment_change (adjustment)', (d) => `select erp.request_payment_change(${d}, ${id('0000000d5201')},
       'invoice_adjustment', ${id('0000000d5002')}, 'discount', 100, null, 'db-check retry probe',
       ${id('000000000907')}, now())`, 'payment_change_decision_pkey'],
    ['decide_payment_change (adjustment)', (d) => `select erp.decide_payment_change(${d}, ${id('0000000d5201')},
       'change_approved', 'db-check retry probe', ${id('000000000950')}, now())`, 'payment_change_decision_pkey'],
    ['request_payment_change (reversal)', (d) => `select erp.request_payment_change(${d}, ${id('0000000d5202')},
       'payment_reversal', null, null, null, ${id('0000000d5101')}, 'db-check retry probe',
       ${id('000000000907')}, now())`, 'payment_change_decision_pkey'],
    ['decide_payment_change (reversal)', (d) => `select erp.decide_payment_change(${d}, ${id('0000000d5202')},
       'change_approved', 'db-check retry probe', ${id('000000000950')}, now())`, 'payment_change_decision_pkey'],
    // 0054's route: the supplier of INV-PAY sends a statement listing it, typed in by the
    // accountant (…d5401).
    ['record_supplier_statement', (d) => `select erp.record_supplier_statement(${d}, ${id('0000000d5401')},
       (select supplier_id from erp.purchase_order where purchase_order_id = ${id('0000000d0801')}),
       (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date - 30,
       (now() at time zone 'Asia/Riyadh')::date, 1495, '[{"number": "INV-PAY", "amount_minor": 1495}]'::jsonb,
       'db-check retry probe', ${id('000000000907')}, now())`, 'supplier_statement_decision_pkey'],
    // 0055's two write routes. The accountant sets up a yearly payment to INV-PAY's supplier
    // (…d5501), first due a year ahead so no read raises it, then retires it against that decision.
    ['set_recurring_payment', (d) => `select erp.set_recurring_payment(${d}, ${id('0000000d5501')},
       (select supplier_id from erp.purchase_order where purchase_order_id = ${id('0000000d0801')}),
       'db-check rent', 100000, 12, (now() at time zone 'Asia/Riyadh')::date + 365, null, null,
       'db-check retry probe', ${id('0000000c5621')}, ${id('0000000c5641')}, ${id('000000000907')}, now())`,
       'recurring_payment_decision_pkey'],
    ['retire_recurring_payment', (d) => `select erp.retire_recurring_payment(${d}, ${id('0000000d5501')},
       ${decisionOf('set_recurring_payment')}, 'db-check retry probe', ${id('000000000907')}, now())`,
     'recurring_payment_decision_pkey'],
    // 0056's four write routes. The accountant adds an expense category (…d5601) and an
    // organisation-wide cost centre (…d5602), then retires each against that decision.
    ['set_expense_category', (d) => `select erp.set_expense_category(${d}, ${id('0000000d5601')},
       'DBCHECK', 'db-check category', 'فئة الفحص', null, 'db-check retry probe', ${id('000000000907')}, now())`,
     'expense_category_decision_pkey'],
    ['retire_expense_category', (d) => `select erp.retire_expense_category(${d}, ${id('0000000d5601')},
       ${decisionOf('set_expense_category')}, 'db-check retry probe', ${id('000000000907')}, now())`,
     'expense_category_decision_pkey'],
    ['set_cost_centre', (d) => `select erp.set_cost_centre(${d}, ${id('0000000d5602')}, null, null,
       'CC-DBCHECK', 'db-check centre', 'مركز الفحص', null, 'db-check retry probe', ${id('000000000907')}, now())`,
     'cost_centre_decision_pkey'],
    ['retire_cost_centre', (d) => `select erp.retire_cost_centre(${d}, ${id('0000000d5602')},
       ${decisionOf('set_cost_centre')}, 'db-check retry probe', ${id('000000000907')}, now())`,
     'cost_centre_decision_pkey'],
    // 0304's route: the accountant imports a one-row file adding CC-DBIMPORT; the import id is
    // the retried one.
    ['import_cost_centres', (d) => `select erp.import_cost_centres(${d}, 'db-check.csv',
       jsonb_build_array(jsonb_build_object('line', 2, 'code', 'CC-DBIMPORT', 'name_en', 'db-check import',
                                            'name_ar', 'استيراد الفحص')),
       'db-check retry probe', ${id('000000000907')}, now())`, 'cost_centre_import_log_pkey'],
    // 0070's route, and 0020's at a branch. BR-002, which has no closing time, given one at 23:00
    // from none; then two kilograms of rice taken in at BR-001 by its own branch worker, dated by
    // its 02:00 closing time. The stock route answers on stock_decision_pkey wherever it acts.
    ['set_branch_closing', (d) => `select erp.set_branch_closing(${d}, ${id('000000000402')}, '23:00', null,
       'db-check retry probe', ${admin}, now())`, 'branch_closing_decision_pkey'],
    ['record_stock_adjustment (branch)', (d) => `select erp.record_stock_adjustment(${d}, ${id('000000000401')},
       'adjustment', null, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "2", "direction": "in"}]'::jsonb,
       'db-check retry probe', null, ${id('000000000901')}, now())`, 'stock_decision_pkey'],
    // 0076's: till sales switched on at BR-001 from a month ahead, so no probe's stock moves.
    ['set_till_deduction', (d) => `select erp.set_till_deduction(${d}, ${id('000000000401')},
       current_date + 30, null, 'db-check retry probe', ${admin}, now())`, 'till_deduction_decision_pkey'],
    // 0071's: a closing count at the first probe branch, closing the day that closed an hour ago.
    ['record_branch_closing_count', (d) => closingCount(d, '0000000d7005'), 'stock_decision_pkey'],
    // 0072's: a kilogram of the rice just taken in at BR-001 wasted there by its worker, with a
    // photo (W3-B). A stock decision, so it is answered on stock_decision_pkey too.
    ['record_branch_waste', (d) => `select erp.record_branch_waste(${d}, ${id('000000000401')}, 'waste', null,
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "1"}]'::jsonb,
       'db-check retry probe', null, array['image/jpeg'], array['\\xffd8ffe000104a464946'::bytea],
       ${id('000000000901')}, now())`, 'stock_decision_pkey'],
    // 0073's: half a kilogram of that rice sent from BR-001 to BR-002, which has its closing time
    // from the probe above; BR-002's worker finds 0.3 arrived, so 0.2 goes back (W3-C). A tenth
    // more is sent and cancelled by the sender. A sending is a stock decision; a receipt and a
    // cancellation are answered on their own outcome's key.
    ['send_branch_transfer', (d) => `select erp.send_branch_transfer(${d}, ${id('000000000401')}, ${id('000000000402')},
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "0.5"}]'::jsonb,
       'db-check retry probe', ${id('000000000901')}, now())`, 'stock_decision_pkey'],
    ['receive_branch_transfer', (d) => `select erp.receive_branch_transfer(${d}, ${id('000000000402')},
       ${decisionOf('send_branch_transfer')}, '[{"line_no": 1, "received": "0.3"}]'::jsonb, ${id('000000000903')}, now())`,
     'branch_transfer_outcome_pkey'],
    ['send_branch_transfer (to cancel)', (d) => `select erp.send_branch_transfer(${d}, ${id('000000000401')},
       ${id('000000000402')}, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "0.1"}]'::jsonb,
       'db-check retry probe', ${id('000000000901')}, now())`, 'stock_decision_pkey'],
    ['cancel_branch_transfer', (d) => `select erp.cancel_branch_transfer(${d}, ${id('000000000401')},
       ${decisionOf('send_branch_transfer (to cancel)')}, 'db-check retry probe', ${id('000000000901')}, now())`,
     'branch_transfer_outcome_pkey'],
    // 0090's routes. A team made, renamed and given Cashier One; a conversation started to it and
    // answered; then the team retired. A conversation and a message are keyed by their own ids,
    // the console's, so each is answered on its own primary key.
    ['create_team', (d) => `select erp.create_team(${d}, ${id('0000000d9001')}, 'Retry probe team (synthetic)',
       'فريق فحص الإعادة (تجريبي)', ${admin}, now())`, 'team_decision_pkey'],
    ['rename_team', (d) => `select erp.rename_team(${d}, ${id('0000000d9001')}, 'Retry probe team, renamed (synthetic)',
       'فريق فحص الإعادة، معدل (تجريبي)', ${admin}, now())`, 'team_decision_pkey'],
    ['change_team_member', (d) => `select erp.change_team_member(${d}, ${id('0000000d9001')}, ${id('000000000901')},
       'member_added', ${admin}, now())`, 'team_decision_pkey'],
    ['start_conversation', (d) => `select erp.start_conversation(${d}, ${id('0000000d9002')}, 'team',
       ${id('0000000d9001')}, null, 'Retry probe', 'Synthetic: db-check retry probe.', ${admin}, null, now())`, 'conversation_pkey'],
    ['send_message', (d) => `select erp.send_message(${d}, ${decisionOf('start_conversation')},
       'Synthetic: db-check retry probe, answered.', ${id('000000000901')}, ${id('000000000401')}, now())`, 'message_pkey'],
    ['retire_team', (d) => `select erp.retire_team(${d}, ${id('0000000d9001')}, ${admin}, now())`, 'team_decision_pkey'],
    // 0091's routes. The warehouse manager asks Cashier One for something due in two days; it is
    // handed back to the manager, moved a day, done by the manager, reopened, then cancelled.
    ['raise_request', (d) => `select erp.raise_request(${d}, ${id('0000000d9101')}, 'Retry probe (synthetic)', null,
       ${id('000000000901')}, erp.request_day(now()) + 2, null, null, ${id('000000000904')}, null, now())`, 'request_decision_pkey'],
    ['reassign_request', (d) => `select erp.reassign_request(${d}, ${id('0000000d9101')}, ${id('000000000904')}, null,
       ${id('000000000901')}, ${id('000000000401')}, now())`, 'request_decision_pkey'],
    ['change_request_due', (d) => `select erp.change_request_due(${d}, ${id('0000000d9101')}, erp.request_day(now()) + 3,
       ${id('000000000904')}, null, now())`, 'request_decision_pkey'],
    ['finish_request', (d) => `select erp.finish_request(${d}, ${id('0000000d9101')}, null, ${id('000000000904')}, null, now())`,
     'request_decision_pkey'],
    ['reopen_request', (d) => `select erp.reopen_request(${d}, ${id('0000000d9101')}, 'db-check retry probe',
       ${id('000000000904')}, null, now())`, 'request_decision_pkey'],
    ['cancel_request', (d) => `select erp.cancel_request(${d}, ${id('0000000d9101')}, 'db-check retry probe',
       ${id('000000000904')}, null, now())`, 'request_decision_pkey'],
    // 0092's one write route: Cashier One turns lots off on their own bell.
    ['set_notification_choice', (d) => `select erp.set_notification_choice(${d}, 'lots', true, null,
       ${id('000000000901')}, ${id('000000000401')}, now())`, 'notification_choice_decision_pkey'],
    // 0095's routes. The warehouse manager makes an entry for tomorrow (…d9501) with Cashier One
    // invited, moves its place, invites Cashier Two; Cashier One accepts; Cashier Two is taken off;
    // the manager cancels it.
    ['make_calendar_entry', (d) => `select erp.make_calendar_entry(${d}, ${id('0000000d9501')}, 'Retry probe (synthetic)',
       null, 'Office', false, now() + interval '1 day', now() + interval '25 hours', null, null, null, false,
       array[${id('000000000901')}]::uuid[], ${id('000000000904')}, null, now())`, 'calendar_decision_pkey'],
    ['change_calendar_entry', (d) => `select erp.change_calendar_entry(${d}, ${id('0000000d9501')},
       ${decisionOf('make_calendar_entry')}, 'Retry probe (synthetic)', null, 'Warehouse', false,
       now() + interval '1 day', now() + interval '25 hours', null, null, ${id('000000000904')}, null, now())`,
     'calendar_decision_pkey'],
    ['invite_to_calendar_entry', (d) => `select erp.invite_to_calendar_entry(${d}, ${id('0000000d9501')},
       array[${id('000000000902')}]::uuid[], ${id('000000000904')}, null, now())`, 'calendar_decision_pkey'],
    ['answer_calendar_invitation', (d) => `select erp.answer_calendar_invitation(${d}, ${id('0000000d9501')}, 'accepted',
       ${id('000000000901')}, ${id('000000000401')}, now())`, 'calendar_decision_pkey'],
    ['uninvite_from_calendar_entry', (d) => `select erp.uninvite_from_calendar_entry(${d}, ${id('0000000d9501')},
       array[${id('000000000902')}]::uuid[], ${id('000000000904')}, null, now())`, 'calendar_decision_pkey'],
    ['cancel_calendar_entry', (d) => `select erp.cancel_calendar_entry(${d}, ${id('0000000d9501')}, 'db-check retry probe',
       ${id('000000000904')}, null, now())`, 'calendar_decision_pkey'],
    // 0100's four write routes. A cashier reports a broken freezer at BR-001 (…da001); the seed's
    // maintenance supervisor gives it to the first technician, due today; the technician starts
    // it and marks it done; the supervisor closes it.
    ['report_maintenance_job', (d) => `select erp.report_maintenance_job(${d}, ${id('0000000da001')}, ${id('000000000401')},
       'Freezer alarm', 'db-check retry probe', 'refrigeration', 'urgent', ${id('000000000901')}, now())`,
     'maintenance_job_decision_pkey'],
    ['assign_maintenance_job', (d) => `select erp.assign_maintenance_job(${d}, ${id('0000000da001')}, ${id('0000000ea002')},
       'urgent', (now() at time zone 'Asia/Riyadh')::date, 'db-check retry probe', ${id('0000000ea001')}, now())`,
     'maintenance_job_decision_pkey'],
    ['work_maintenance_job (started)', (d) => `select erp.work_maintenance_job(${d}, ${id('0000000da001')}, 'job_started',
       null, ${id('0000000ea002')}, now())`, 'maintenance_job_decision_pkey'],
    ['work_maintenance_job (done)', (d) => `select erp.work_maintenance_job(${d}, ${id('0000000da001')}, 'job_done',
       'db-check retry probe', ${id('0000000ea002')}, now())`, 'maintenance_job_decision_pkey'],
    ['decide_maintenance_job', (d) => `select erp.decide_maintenance_job(${d}, ${id('0000000da001')}, 'job_closed', null,
       'db-check retry probe', ${id('0000000ea001')}, now())`, 'maintenance_job_decision_pkey'],
    // 0102's two write routes. The supervisor sets a schedule at BR-001 (…da002), due in a year so
    // no read raises it, then retires it against the decision that set it.
    ['set_maintenance_schedule', (d) => `select erp.set_maintenance_schedule(${d}, ${id('0000000da002')},
       ${id('000000000401')}, 'Descale the dishwasher', 'db-check retry probe', 'equipment', 'normal', 30, 3,
       (now() at time zone 'Asia/Riyadh')::date + 365, null, null, ${id('0000000ea001')}, now())`,
     'maintenance_schedule_decision_pkey'],
    ['retire_maintenance_schedule', (d) => `select erp.retire_maintenance_schedule(${d}, ${id('0000000da002')},
       ${decisionOf('set_maintenance_schedule')}, 'db-check retry probe', ${id('0000000ea001')}, now())`,
     'maintenance_schedule_decision_pkey'],
    // 0103's two write routes. The supervisor records BR-001's trade license (…da003), running out
    // in two years so no read raises its renewal, then retires it against the decision that set it.
    ['set_maintenance_license', (d) => `select erp.set_maintenance_license(${d}, ${id('0000000da003')},
       ${id('000000000401')}, 'trade', 'Trade license', 'db-check', null, null,
       (now() at time zone 'Asia/Riyadh')::date + 730, 30, null, null, ${id('0000000ea001')}, now())`,
     'maintenance_license_decision_pkey'],
    // 0105's one write route: a scanned copy of that license, against the decision that set it,
    // the copy's id the retried one.
    ['add_maintenance_license_copy', (d) => `select erp.add_maintenance_license_copy(${d}, ${id('0000000da003')},
       ${decisionOf('set_maintenance_license')}, 'application/pdf', convert_to('%PDF-1.7 db-check', 'UTF8'),
       ${id('0000000ea001')}, now())`,
     'maintenance_license_copy_pkey'],
    ['retire_maintenance_license', (d) => `select erp.retire_maintenance_license(${d}, ${id('0000000da003')},
       ${decisionOf('set_maintenance_license')}, 'db-check retry probe', ${id('0000000ea001')}, now())`,
     'maintenance_license_decision_pkey'],
    // 0104's three write routes. The supervisor registers BR-001's mixer (…da004), a cashier there
    // reports a problem about it (job …da005), then the supervisor retires it against its stamp.
    ['set_maintenance_asset', (d) => `select erp.set_maintenance_asset(${d}, ${id('0000000da004')},
       ${id('000000000401')}, 'equipment', 'DBCHECK-MIX', 'Mixer', null, null, null, null, null, null, null,
       ${id('0000000ea001')}, now())`,
     'maintenance_asset_decision_pkey'],
    ['report_maintenance_job_about_asset', (d) => `select erp.report_maintenance_job_about_asset(${d},
       ${id('0000000da005')}, ${id('000000000401')}, ${id('0000000da004')}, 'Mixer stalls', 'db-check retry probe',
       'equipment', 'normal', ${id('000000000901')}, now())`,
     'maintenance_job_decision_pkey'],
    ['retire_maintenance_asset', (d) => `select erp.retire_maintenance_asset(${d}, ${id('0000000da004')},
       ${decisionOf('set_maintenance_asset')}, 'db-check retry probe', ${id('0000000ea001')}, now())`,
     'maintenance_asset_decision_pkey'],
    // 0106's one write route: the warehouse manager, who keeps WH-001's stock, hands a tenth of a
    // kilogram of its rice to the seed's open chiller job there (…ea052). A stock decision, so it
    // is answered on stock_decision_pkey.
    ['issue_maintenance_parts', (d) => `select erp.issue_maintenance_parts(${d}, ${id('0000000ea052')},
       '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "0.1"}]'::jsonb, null,
       ${id('000000000904')}, now())`,
     'stock_decision_pkey'],
    // 0107's two write routes: the supervisor records SUP-LOCAL's bill on the probe job …da005 at
    // BR-001, the bill's id the retried one; then voids it, whose key is that bill's id too.
    ['record_maintenance_bill', (d) => `select erp.record_maintenance_bill(${d}, ${id('0000000da005')},
       ${id('000000005103')}, 'DBCHECK-1', erp.maintenance_today(), 1000, 'db-check retry probe', null, null,
       ${id('0000000ea001')}, now())`,
     'maintenance_contractor_bill_pkey'],
    ['void_maintenance_bill', () => `select erp.void_maintenance_bill(${decisionOf('record_maintenance_bill')},
       'db-check retry probe', ${id('0000000ea001')}, now())`,
     'maintenance_contractor_bill_void_pkey'],
    // 0108's route: a second bill, DBCHECK-2 for 10.00 riyals, which the accountant records as a
    // supplier invoice (…da006) at 0% VAT, matched against its amount.
    ['record_maintenance_bill (to invoice)', (d) => `select erp.record_maintenance_bill(${d}, ${id('0000000da005')},
       ${id('000000005103')}, 'DBCHECK-2', erp.maintenance_today(), 1000, 'db-check retry probe', null, null,
       ${id('0000000ea001')}, now())`,
     'maintenance_contractor_bill_pkey'],
    ['record_supplier_invoice_for_bill', (d) => `select erp.record_supplier_invoice_for_bill(${d}, ${id('0000000da006')},
       ${decisionOf('record_maintenance_bill (to invoice)')}, null, 0, 0, 1000, 'db-check retry probe',
       ${id('000000000907')}, now())`,
     'supplier_invoice_decision_pkey'],
    // 0172's route (ADR-0130 §6): the administrator opens payroll, which the seed never decided,
    // against no stamp.
    ['set_capability_state', (d) => `select erp.set_capability_state(${d}, 'hr.payroll', null, 'pilot', null,
       'db-check retry probe', ${admin}, now())`, 'capability_decision_pkey'],
  ];
  // The decision a route above was given, for a later route that states it as its stamp.
  function decisionOf(route: string): string {
    return id(`0000000d${String(routes.findIndex(([r]) => r === route) + 1).padStart(4, '0')}`);
  }
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const errorOf = (r: { status: number | null; stderr: string }) =>
    r.status === 0 ? 'nothing (it succeeded)' : (r.stderr.split('\n').find((l) => l.includes('ERROR')) ?? r.stderr).replace(/^.*ERROR:\s*/, '');
  // And raised by a route (exec_stmt_raise, plpgsql's RAISE), as the edge requires: the
  // same constraint raised by PostgreSQL itself (_bt_check_unique) is a collision, which
  // the edge answers as a conflict. Without the lock, a create's retry collides natively
  // on the log's primary key, and SQLSTATE and constraint alone would pass it (found in
  // module 2 step 2's review).
  const isRetrySignal = (stderr: string, constraint: string) =>
    /ERROR:\s+23505:/.test(stderr) && new RegExp(`CONSTRAINT NAME:\\s+${constraint}(\\s|$)`, 'm').test(stderr)
    && /LOCATION:\s+exec_stmt_raise,/.test(stderr);
  for (const [index, [route, call, constraint = 'item_decision_pkey']] of routes.entries()) {
    const decision = id(`0000000d${String(index + 1).padStart(4, '0')}`);
    const original = cluster.sqlConcurrently(`begin; ${call(decision)};
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_retry_duplicate' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_retry_original');
    // The retry starts only once the original has written, and so holds its locks.
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_retry_original'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const retry = cluster.sqlConcurrently(call(decision), 'erp_retry_duplicate');
    const [first, second] = await Promise.all([original, retry]);
    if (first.status === 0 && isRetrySignal(second.stderr, constraint)) {
      console.log(`  pass  ${route}: a retry that overlaps its original is answered as a retry`);
    } else {
      failures++;
      console.log(`  FAIL  ${route}: an overlapping retry was answered "${errorOf(second)}"` +
        (first.status === 0 ? ', not as a retry, although the original succeeded' : `; the original failed too: ${errorOf(first)}`));
    }
  }

  // An order priced while its pack is being retired must wait for the retirement and then
  // be refused: erp.transfer_price_at() checks the pack under the item's share lock, which
  // retire_item_unit() takes for update. Checked by the caller alone, through an unlocked
  // read, the order saw the pack active, the retirement committed, and the order was
  // charged a price for a pack that no longer existed (found in review). The meal box's
  // carton of 200, priced in the seed; the retirement commits only once the order is seen
  // waiting on a lock, so the overlap is arranged, as above.
  {
    const retirement = cluster.sqlConcurrently(`begin;
      select erp.retire_item_unit(${id('0000000d0401')}, ${id('000000004212')}, 'db-check price probe', ${admin}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_price_order' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_price_retirement');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_price_retirement'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const order = cluster.sqlConcurrently(`select erp.transfer_price_at(${id('000000004212')}, now())`, 'erp_price_order');
    const [retired, priced] = await Promise.all([retirement, order]);
    const refused = /ERROR:\s+23001:/.test(priced.stderr)
      && /CONSTRAINT NAME:\s+transfer_price_conversion_is_active(\s|$)/m.test(priced.stderr);
    if (retired.status === 0 && refused) {
      console.log('  pass  transfer_price_at: an order priced while its pack is retired waits, and is refused');
    } else {
      failures++;
      console.log(`  FAIL  transfer_price_at: an order priced while its pack was retired was answered "${errorOf(priced)}"` +
        (retired.status === 0 ? '' : `; the retirement failed too: ${errorOf(retired)}`));
    }
  }

  // A role given to someone while it is being retired must wait for the retirement and then be
  // refused (ADR-0070 R3): erp.grant_role() reads the role under a share lock, which
  // erp.retire_role() takes for update. Read without it, the grant saw the role active, the
  // retirement found nobody holding it and committed, and a retired role was held.
  {
    cluster.sql(`select erp.create_role(${id('0000000d6001')}, 'db_check_race', 'DB check race', 'سباق الفحص',
      '[]'::jsonb, 'db-check role probe', ${admin}, now())`);
    const retirement = cluster.sqlConcurrently(`begin;
      select erp.retire_role(${id('0000000d6002')}, 'db_check_race', 'db-check role probe', ${admin}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_role_grant' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_role_retirement');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_role_retirement'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const grant = cluster.sqlConcurrently(`select erp.grant_role(${id('0000000d6003')}, ${id('000000000901')}, 'db_check_race',
      null, 'db-check role probe', ${admin}, now())`, 'erp_role_grant');
    const [retired, granted] = await Promise.all([retirement, grant]);
    const refused = /ERROR:\s+23001:/.test(granted.stderr)
      && /CONSTRAINT NAME:\s+role_is_retired(\s|$)/m.test(granted.stderr);
    if (retired.status === 0 && refused) {
      console.log('  pass  grant_role: a role given while it is retired waits, and is refused');
    } else {
      failures++;
      console.log(`  FAIL  grant_role: a role given while it was retired was answered "${errorOf(granted)}"` +
        (retired.status === 0 ? '' : `; the retirement failed too: ${errorOf(retired)}`));
    }
  }

  // A minimum set in a pack while the pack is being retired must wait for the retirement
  // and then be refused: erp.set_stock_minimum() reads the pack again under the item's share
  // lock, which retire_item_unit() takes for update. Read only before it waited, a pack
  // retired meanwhile was taken as current, and the minimum named a retired carton (found
  // in review). The gloves' carton of 10 at WH-001, which nothing else here uses.
  {
    const retirement = cluster.sqlConcurrently(`begin;
      select erp.retire_item_unit(${id('0000000d0402')}, ${id('000000004218')}, 'db-check minimum probe', ${admin}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_minimum_set' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_minimum_retirement');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_minimum_retirement'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const set = cluster.sqlConcurrently(`select erp.set_stock_minimum(${id('0000000d0701')}, ${id('000000000403')},
      ${id('000000004218')}, '2', null, 'db-check minimum probe', ${admin}, now())`, 'erp_minimum_set');
    const [retired, minimum] = await Promise.all([retirement, set]);
    const refused = /ERROR:\s+23001:/.test(minimum.stderr)
      && /CONSTRAINT NAME:\s+stock_minimum_pack_is_retired(\s|$)/m.test(minimum.stderr);
    if (retired.status === 0 && refused) {
      console.log('  pass  set_stock_minimum: a minimum set while its pack is retired waits, and is refused');
    } else {
      failures++;
      console.log(`  FAIL  set_stock_minimum: a minimum set while its pack was retired was answered "${errorOf(minimum)}"` +
        (retired.status === 0 ? '' : `; the retirement failed too: ${errorOf(retired)}`));
    }
  }

  // An order checked against a branch's area while the branch is being closed must wait
  // for the closure and then be refused: erp.assert_at_facility() reads the facility under
  // its share lock, which every facility route takes for update. Without it, the order
  // saw the branch open, the closure committed, and a closed branch took an order. BR-001,
  // whose stamp is the area probe's decision above (index 18, …d0019); the closure commits
  // only once the order is seen waiting on a lock, as above.
  {
    const closure = cluster.sqlConcurrently(`begin;
      select erp.change_facility_status(${id('0000000d0502')}, ${id('000000000401')}, ${id('0000000d0019')}, 'closed',
        'db-check area probe', ${admin}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_area_order' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_area_closure');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_area_closure'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const order = cluster.sqlConcurrently(`select erp.assert_at_facility(${id('000000000401')}, 24.713600, 46.675300, 10)`,
      'erp_area_order');
    const [closed, checked] = await Promise.all([closure, order]);
    const refused = /ERROR:\s+23001:/.test(checked.stderr)
      && /CONSTRAINT NAME:\s+facility_admits_no_new_work(\s|$)/m.test(checked.stderr);
    if (closed.status === 0 && refused) {
      console.log('  pass  assert_at_facility: an order checked while its branch is closed waits, and is refused');
    } else {
      failures++;
      console.log(`  FAIL  assert_at_facility: an order checked while its branch was closed was answered "${errorOf(checked)}"` +
        (closed.status === 0 ? '' : `; the closure failed too: ${errorOf(closed)}`));
    }
  }

  // STOCK (0020). Every writer of a balance takes erp.lock_stock()'s key lock, and every
  // rule that reads the balance is judged after it. Each race below is two real sessions,
  // the first holding its transaction open until the second is seen waiting on a lock, as
  // above; all at WH-001, on items no earlier probe touched. Without the lock — the draft
  // locked balance ROWS, which do not exist before an item's first movement — each of them
  // went wrong (found in review).
  const warehouse = id('000000000403');
  const manager = id('000000000904');
  const lines = (...l: ReadonlyArray<readonly [string, string, string?]>) => `'${JSON.stringify(
    l.map(([unit, quantity, direction]) => ({ item_unit_id: `01936f00-0000-7000-8000-${unit}`, quantity,
      ...(direction ? { direction } : {}) })))}'::jsonb`;
  const adjust = (decision: string, kind: string, at: string, body: string) =>
    `select erp.record_stock_adjustment(${id(decision)}, ${warehouse}, '${kind}', ${at}, ${body},
       'db-check stock probe', null, ${manager}, now())`;
  const count = (decision: string, body: string) =>
    `select erp.record_stock_count(${id(decision)}, ${warehouse}, null, ${body}, 'db-check stock probe', ${manager}, now())`;
  const raisedAs = (stderr: string, state: string, constraint: string) =>
    new RegExp(`ERROR:\\s+${state}:`).test(stderr)
    && new RegExp(`CONSTRAINT NAME:\\s+${constraint}(\\s|$)`, 'm').test(stderr)
    && /LOCATION:\s+exec_stmt_raise,/.test(stderr);
  const overlap = async (held: string, waiter: string, tag: string) => {
    const holder = `erp_${tag}_held`;
    const waiting = `erp_${tag}_waiter`;
    const first = cluster!.sqlConcurrently(`begin; ${held};
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = '${waiting}' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, holder);
    for (let i = 0; i < 400; i++) {
      const written = cluster!.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                     where a.application_name = '${holder}'
                                       and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    return Promise.all([first, cluster!.sqlConcurrently(waiter, waiting)]);
  };
  const report = (ok: boolean, pass: string, fail: string) => {
    if (ok) console.log(`  pass  ${pass}`);
    else { failures++; console.log(`  FAIL  ${fail}`); }
  };
  console.log('');
  {
    // D1: two outward adjustments, each within the 108 l of frying oil held, together beyond
    // it. The second must wait and read the book with the first in: since 0311 (owner Q4, the
    // Spicy Meal ERP's rule) it is recorded below zero, but only WITH the warning. Read before
    // the first committed, it took the oil to -12 with nobody's override and no warning.
    const take = (d: string) => adjust(d, 'adjustment', 'null', lines(['000000004223', '60', 'out']));
    const [first, second] = await overlap(take('0000000d0601'), take('0000000d0602'), 'stock_negative');
    const [onHand, warned] = cluster.sql(`select b.on_hand, d.override_reason = erp.stock_below_zero_warning()
                                       from erp.stock_decision d
                                       join erp.item_unit u on u.item_unit_id = ${id('000000004223')}
                                       join erp.stock_balance b on b.facility_id = d.facility_id and b.item_id = u.item_id
                                      where d.decision_id = ${id('0000000d0602')}`).trim().split('|');
    report(first.status === 0 && second.status === 0 && Number(onHand) < 0 && warned === 't',
      'post_stock: two withdrawals that together overdraw an item — the second waits, and goes below zero only with the warning',
      `post_stock: the second of two overdrawing withdrawals was answered "${errorOf(second)}", leaving ${onHand} with warning ${warned}` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }
  {
    // The first movements of two items that have no balance yet, listed in opposite orders.
    // The draft's placeholder rows, inserted in line order, deadlocked here (40P01); both
    // must be recorded. This guards against bringing placeholders back. It does not test the
    // key lock: the balances are written per item in item order, so without any lock these
    // two still cannot deadlock. The next probe but two does (found in review).
    const gloves = ['000000004217', '2', 'in'] as const;
    const basket = ['000000004220', '1', 'in'] as const;
    const [first, second] = await overlap(adjust('0000000d0603', 'adjustment', 'null', lines(gloves, basket)),
      adjust('0000000d0604', 'adjustment', 'null', lines(basket, gloves)), 'stock_first');
    report(first.status === 0 && second.status === 0,
      'post_stock: two first movements of the same new items, in opposite orders, are both recorded',
      `post_stock: two first movements in opposite orders were answered "${errorOf(first)}" and "${errorOf(second)}"`);
  }
  {
    // Two reversals of one adjustment, with different ids. The second must be refused by
    // the route, under its own name — not by the unique key's own words, which the edge
    // answers as a bare conflict.
    const reverse = (d: string) => `select erp.reverse_stock_decision(${id(d)}, ${warehouse}, ${id('000000005704')},
       'db-check stock probe', null, ${manager}, now())`;
    const [first, second] = await overlap(reverse('0000000d0605'), reverse('0000000d0606'), 'stock_reversal');
    report(first.status === 0 && raisedAs(second.stderr, '23505', 'stock_already_reversed'),
      'reverse_stock_decision: a second reversal of one decision waits, and is refused as already reversed',
      `reverse_stock_decision: a second reversal was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }
  {
    // A count racing a waste dated before it. The count must wait and read the book with the
    // waste in it: 40 l held, 10 l wasted an hour ago, 35 l found now — so 35 l. Read before
    // the waste committed, the count posted -5 against 40, the waste then took 10 more, and
    // the balance said 25 with 35 on the shelf.
    const [waste, counted] = await overlap(
      adjust('0000000d0607', 'waste', "now() - interval '1 hour'", lines(['000000004216', '2'])),
      count('0000000d0608', lines(['000000004216', '7'])), 'stock_count');
    // The balance AND its ledger: without the lock the count still wrote 35 over the
    // waste's 30, so the balance read right while the entries summed to 25 (found by this
    // probe's control).
    const [onHand, entries] = cluster.sql(`select b.on_hand, (select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                                            from erp.stock_ledger e where e.facility_id = b.facility_id and e.item_id = b.item_id)
                                         from erp.stock_balance b
                                        where b.facility_id = ${warehouse} and b.item_id = ${id('000000004105')}`).trim().split('|');
    report(waste.status === 0 && counted.status === 0 && Number(onHand) === 35 && Number(entries) === 35,
      'record_stock_count: a count racing a waste dated before it waits, and the balance and its entries equal what was found',
      `record_stock_count: a count racing an earlier waste left a balance of ${onHand} l and entries summing to ${entries}` +
        ` against 35 found ("${errorOf(waste)}", "${errorOf(counted)}")`);
  }
  {
    // A count racing an item's FIRST movement, dated before the count: what a row lock
    // cannot cover, because there is no row yet to lock. 10 strips put in an hour ago, 10
    // found now, so nothing to post. Under row locks, the count read no balance, posted +10
    // and wrote 10 over the movement's 10, so the balance read right and its entries said 20
    // (found in review).
    const [movement, counted] = await overlap(
      adjust('0000000d0611', 'adjustment', "now() - interval '1 hour'", lines(['000000004205', '10', 'in'])),
      count('0000000d0612', lines(['000000004205', '10'])), 'stock_unborn');
    const [onHand, entries] = cluster.sql(`select b.on_hand, (select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                                            from erp.stock_ledger e where e.facility_id = b.facility_id and e.item_id = b.item_id)
                                         from erp.stock_balance b
                                        where b.facility_id = ${warehouse} and b.item_id = ${id('000000004102')}`).trim().split('|');
    report(movement.status === 0 && counted.status === 0 && Number(onHand) === 10 && Number(entries) === 10,
      'record_stock_count: a count racing an item\'s first movement waits on the key lock, and posts nothing it did not find',
      `record_stock_count: a count racing an item's first movement left a balance of ${onHand} and entries summing to ${entries}` +
        ` against 10 found ("${errorOf(movement)}", "${errorOf(counted)}")`);
  }
  {
    // "Now" is the clock once the lock is held. The waste's transaction begins first, then
    // waits behind a count of the same item made "now"; it must be dated after the count and
    // recorded. Dated from its own transaction's start, it fell before the count it waited
    // for and was refused as backdated (0018's finding, for stock).
    const waiting = 'erp_stock_now_waiter';
    const holder = 'erp_stock_now_held';
    const waste = cluster.sqlConcurrently(`begin; select now();
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                            where a.application_name = '${holder}' and l.locktype = 'transactionid' and l.granted);
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      ${adjust('0000000d0609', 'waste', 'null', lines(['000000004211', '10']))};
      commit;`, waiting);
    for (let i = 0; i < 400; i++) {
      const started = cluster.sql(`select exists (select 1 from pg_stat_activity
                                    where application_name = '${waiting}' and xact_start is not null)`).trim() === 't';
      if (started) break;
      await pause(25);
    }
    const held = cluster.sqlConcurrently(`begin; ${count('0000000d0610', lines(['000000004211', '500']))};
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = '${waiting}' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, holder);
    const [counted, wasted] = await Promise.all([held, waste]);
    const after = cluster.sql(`select (select occurred_at from erp.stock_decision where decision_id = ${id('0000000d0609')})
                                    > (select occurred_at from erp.stock_decision where decision_id = ${id('0000000d0610')})`).trim();
    report(counted.status === 0 && wasted.status === 0 && after === 't',
      'post_stock: a movement made "now" that waited behind a count is dated after it, and recorded',
      `post_stock: a "now" movement that waited behind a count was answered "${errorOf(wasted)}"` +
        (counted.status === 0 ? '' : `; the count failed too: ${errorOf(counted)}`));
  }

  // PURCHASING (0023). Each race is two real sessions, as above.
  {
    // Two receipts against one order line, each within what is still to come, together beyond
    // it: the 10 kg order the retry probes raised, whose 4 kg receipt was reversed, then 3 kg
    // kept to invoice, 2 kg kept to send back (1 kg of it sent back, which leaves it received)
    // and 1 kg kept to pay, so 4 are to come. Each takes the order's row lock before it reads
    // what has arrived, so the second waits, sees the first, and is refused; read before the
    // first committed, both took 3 kg and the line received 12 of 10.
    const receive = (d: string) => `select erp.receive_purchase_order(${id(d)}, ${warehouse}, ${id('0000000d0801')}, null,
      '[{"line_no": 1, "quantity": "3"}]'::jsonb, null, ${manager}, now())`;
    const [first, second] = await overlap(receive('0000000d0802'), receive('0000000d0803'), 'purchase_receipt');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'purchase_receipt_exceeds_order'),
      'receive_purchase_order: two receipts that together exceed an order line — the second waits, and is refused',
      `receive_purchase_order: the second of two receipts exceeding an order line was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }
  {
    // RETURNS TO A SUPPLIER (0042). The receipt the retry probes kept 2 kg of, 1 kg already sent
    // back. Two returns of 0.6 kg, each within the 1 kg left, together beyond it: each takes the
    // receipt's return lock before it reads what is left, so the second waits, sees the first,
    // and is refused. Then a return of the last 0.4 kg held open while the receipt is reversed:
    // the reversal takes the same lock, waits, sees the return, and is refused; checked unlocked,
    // the receipt was reversed and took back out goods already gone.
    const receipt = decisionOf('receive_purchase_order (to send back)');
    const send = (d: string, quantity: string) => `select erp.return_to_supplier(${id(d)}, ${warehouse}, ${receipt},
      '[{"receipt_line_no": 1, "quantity": "${quantity}"}]'::jsonb, 'db-check return probe', null, ${manager}, now())`;
    const [first, second] = await overlap(send('0000000d4201', '0.6'), send('0000000d4202', '0.6'), 'supplier_return');
    report(first.status === 0 && raisedAs(second.stderr, '23514', 'supplier_return_within_receipt'),
      'return_to_supplier: two returns that together send back more than a receipt line brought in — the second waits, and is refused',
      `return_to_supplier: the second of two returns exceeding a receipt line was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
    const reverse = `select erp.reverse_purchase_receipt(${id('0000000d4204')}, ${warehouse}, ${receipt},
      'db-check return probe', null, ${manager}, now())`;
    const [returned, reversed] = await overlap(send('0000000d4203', '0.4'), reverse, 'supplier_return_reversal');
    report(returned.status === 0 && raisedAs(reversed.stderr, '23001', 'purchase_receipt_has_supplier_returns'),
      'reverse_purchase_receipt: a receipt reversed while a return of it is in flight waits, and is refused',
      `reverse_purchase_receipt: a receipt reversed during a return of it was answered "${errorOf(reversed)}"` +
        (returned.status === 0 ? '' : `; the return failed too: ${errorOf(returned)}`));
  }
  {
    // Two orders raised at one facility at once: each takes the next number of the day under
    // the facility's lock, so both are raised, numbered one after the other. Without the lock
    // both read the same last number and the second was refused by the key, a bare conflict.
    const raise = (d: string, order: string) => `select erp.raise_purchase_order(${id(d)}, ${id(order)}, ${warehouse},
      ${id('000000005103')}, 0, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004226", "quantity": "2",
      "price_minor": 4500}]'::jsonb, 'db-check purchase probe', ${manager}, now())`;
    const [first, second] = await overlap(raise('0000000d0804', '0000000d0805'), raise('0000000d0806', '0000000d0807'),
      'purchase_number');
    const numbers = cluster.sql(`select string_agg(day_seq::text, ',' order by day_seq) from erp.purchase_order
                                  where purchase_order_id in (${id('0000000d0805')}, ${id('0000000d0807')})`).trim();
    const consecutive = /^(\d+),(\d+)$/.exec(numbers);
    report(first.status === 0 && second.status === 0 && !!consecutive && Number(consecutive[2]) === Number(consecutive[1]) + 1,
      'raise_purchase_order: two orders raised at once at one facility are both raised, numbered one after the other',
      `raise_purchase_order: two orders raised at once were answered "${errorOf(first)}" and "${errorOf(second)}", numbered ${numbers}`);
  }
  {
    // An order raised for a pack while the supplier's supply of it is retired must wait for
    // the retirement and then be refused. A retirement takes its supplier's row for update
    // first, and the raise holds that row under erp.assert_supplier_active()'s share lock, so
    // the two serialise there; the supply is then read, and held, under its own share lock as
    // well. Read with neither, the order named a supply that no longer existed (a control
    // removing both fails this). The poultry supplier's loose kilograms, which no later probe
    // orders.
    const [retired, raised] = await overlap(
      `select erp.retire_supplier_item(${id('0000000d0808')}, ${id('000000005202')}, 'db-check purchase probe', ${admin}, now())`,
      `select erp.raise_purchase_order(${id('0000000d0809')}, ${id('0000000d0810')}, ${warehouse}, ${id('000000005101')}, 1500,
        '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "1", "price_minor": 1300}]'::jsonb,
        'db-check purchase probe', ${manager}, now())`, 'purchase_supply');
    report(retired.status === 0 && raisedAs(raised.stderr, '23001', 'purchase_order_line_not_supplied'),
      'raise_purchase_order: an order raised while its supply is retired waits, and is refused',
      `raise_purchase_order: an order raised while its supply was retired was answered "${errorOf(raised)}"` +
        (retired.status === 0 ? '' : `; the retirement failed too: ${errorOf(retired)}`));
  }

  // ORDERING SETUP (0024). Each race is two real sessions, as above.
  {
    // A par set in a pack while the pack is being retired must wait for the retirement and
    // then be refused: erp.set_par_level() reads the pack again under the item's share lock,
    // which retire_item_unit() takes for update, as 0022's minimum does. The strips' kilogram
    // pack, which nothing else here uses, at BR-002, organisation-wide.
    const [retired, set] = await overlap(
      `select erp.retire_item_unit(${id('0000000d0901')}, ${id('000000004206')}, 'db-check par probe', ${admin}, now())`,
      `select erp.set_par_level(${id('0000000d0902')}, null, ${id('000000000402')}, ${id('000000004206')}, '2',
        ${id('0000000d0036')}, 'db-check par probe', ${admin}, now())`, 'par_pack');
    report(retired.status === 0 && raisedAs(set.stderr, '23001', 'par_level_pack_is_retired'),
      'set_par_level: a par set while its pack is retired waits, and is refused',
      `set_par_level: a par set while its pack was retired was answered "${errorOf(set)}"` +
        (retired.status === 0 ? '' : `; the retirement failed too: ${errorOf(retired)}`));
  }
  {
    // A par set at the facility that supplies the item, while the item's source moves away from
    // it, must wait for the move and then be refused: the par takes the source's lock shared,
    // which every source decision about the item takes exclusively. Read without it, the
    // factory manager set a par for strips the warehouse had just been made to supply — a
    // manager admitted by a source no longer in force (O5). The par the retry probes gave
    // BR-002 (…d0036), raised from the factory.
    const [moved, set] = await overlap(
      `select erp.set_replenishment_source(${id('0000000d0903')}, ${id('000000004102')}, ${warehouse}, ${id('000000006202')},
        'db-check par probe', ${admin}, now())`,
      `select erp.set_par_level(${id('0000000d0904')}, ${id('000000000404')}, ${id('000000000402')}, ${id('000000004207')}, '3',
        ${id('0000000d0036')}, 'db-check par probe', ${id('000000000908')}, now())`, 'par_source');
    report(moved.status === 0 && raisedAs(set.stderr, '23001', 'par_level_not_its_source'),
      'set_par_level: a par set while its item\'s source moves away waits, and is refused',
      `set_par_level: a par set while its item's source moved away was answered "${errorOf(set)}"` +
        (moved.status === 0 ? '' : `; the move failed too: ${errorOf(moved)}`));
  }
  {
    // An order dated while the cut-off it is dated by is being changed must wait for the change
    // and be dated by what it left, naming that decision: erp.order_day() takes the cut-off's
    // lock shared, which every cut-off decision at the facility takes exclusively. Read without
    // it, the order was dated by the cut-off being replaced and named a decision no longer in
    // force. WH-001's cut-off, moved by the retry probes to 15:00 (…d0034), moved to 00:00, at
    // which every order is for the next day.
    const [changed, dated] = await overlap(
      `select erp.set_order_cutoff(${id('0000000d0905')}, ${warehouse}, '00:00', ${id('0000000d0034')},
        'db-check cut-off probe', ${admin}, now())`,
      `select d.cutoff_decision_id::text || ' ' || (d.for_date = (d.placed_at at time zone 'Asia/Riyadh')::date + 1)
         from erp.order_day(${warehouse}) d`, 'order_day');
    report(changed.status === 0 && dated.status === 0
             && dated.stdout.includes('01936f00-0000-7000-8000-0000000d0905 t'),
      'order_day: an order dated while its cut-off changes waits, and is dated by the new one',
      `order_day: an order dated while its cut-off changed was answered "${dated.stdout.trim() || errorOf(dated)}"` +
        (changed.status === 0 ? '' : `; the change failed too: ${errorOf(changed)}`));
  }

  {
    // Two first pars for one item at one branch, each stating that it has none: the second must
    // wait and then be refused as stale. A first par has no row to lock, so the route takes an
    // advisory lock on the branch and item before it reads the stamp; without it both read "never
    // set" and the second overwrote the first unseen. BR-002's cola, which has never had a par,
    // from the warehouse that supplies it.
    const par = (d: string, cartons: string) => `select erp.set_par_level(${id(d)}, ${warehouse}, ${id('000000000402')},
      ${id('000000004210')}, '${cartons}', null, 'db-check par probe', ${manager}, now())`;
    const [first, second] = await overlap(par('0000000d0906', '1'), par('0000000d0907', '2'), 'par_first');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'par_level_stale'),
      'set_par_level: two first pars racing — the second waits, and is refused as stale',
      `set_par_level: the second of two first pars was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }
  {
    // The same for a first source: the fryer basket, which has never had one.
    const source = (d: string, facility: string) => `select erp.set_replenishment_source(${id(d)}, ${id('000000004107')},
      ${facility}, null, 'db-check source probe', ${admin}, now())`;
    const [first, second] = await overlap(source('0000000d0908', warehouse), source('0000000d0909', id('000000000404')),
      'source_first');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'replenishment_source_stale'),
      'set_replenishment_source: two first sources racing — the second waits, and is refused as stale',
      `set_replenishment_source: the second of two first sources was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  // RECIPES (0028). Two real sessions, as above. Two semi-finished items, created for it, are
  // each given a version that uses the other: the second must wait for the brand's recipe lock,
  // see the first, and be refused, since together they would make each from itself. Without
  // the lock both found no loop, and both were set (MFG-003).
  {
    const manager = id('000000000908');
    const factory = id('000000000404');
    for (const [item, unit, code] of [['0000000d1301', '0000000d1302', 'ZZ-LOOP-A'], ['0000000d1303', '0000000d1304', 'ZZ-LOOP-B']] as const) {
      cluster.sql(`select erp.create_item(${id(item.replace('d13', 'd14'))}, ${id(item)}, ${id(unit.replace('d13', 'd14'))},
        ${id(unit)}, ${id('000000000201')}, '${code}', 'semi_finished', 'piece', '${code} (synthetic)', '${code} (تجريبي)',
        null, null, null, 'db-check recipe probe', ${admin}, now())`);
    }
    const uses = (d: string, recipe: string, yieldUnit: string, used: string) => `select erp.set_recipe(${id(d)}, ${factory},
      ${id(recipe)}, ${id(yieldUnit)}, '1', '[{"item_unit_id": "01936f00-0000-7000-8000-${used}", "quantity": "1"}]'::jsonb,
      null, 'db-check recipe probe', ${manager}, now())`;
    const [first, second] = await overlap(uses('0000000d1305', '0000000d1306', '0000000d1302', '0000000d1304'),
      uses('0000000d1307', '0000000d1308', '0000000d1304', '0000000d1302'), 'recipe_loop');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'recipe_contains_itself'),
      'set_recipe: two versions set at once that would each use the other — the second waits, and is refused',
      `set_recipe: the second of two versions that use each other was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  // BRANCH ORDERS (0026). Each race is two real sessions, as above. The warehouse manager,
  // organisation-wide, orders loose meal boxes, which WH-001 supplies at no charge and holds
  // hundreds of. BR-002's probe order was cancelled by the retry probes, so it has none
  // waiting; BR-001 was closed by the area probe, so a branch is opened for the numbering race.
  {
    const manager = id('000000000904');
    const warehouse = id('000000000403');
    cluster.sql(`select erp.create_facility(${id('0000000d1100')}, ${id('0000000d1199')}, ${id('000000000301')}, 'branch',
      'BR-D10', 'Probe branch (synthetic)', 'فرع فحص (تجريبي)', null, null, 'db-check branch order probe', ${admin}, now())`);
    const place = (d: string, order: string, branch: string) => `select erp.place_branch_order(${id(d)}, ${id(order)}, null,
      ${id(branch)}, ${warehouse}, '[{"item_unit_id": "01936f00-0000-7000-8000-000000004211", "quantity": "5"}]'::jsonb,
      'db-check branch order probe', null, null, null, ${manager}, now())`;
    {
      // Two orders placed at once for one branch at one supplier: the second must wait, see the
      // first waiting, and be refused, as the warehouse kept one waiting order per branch and
      // category. Without the pair's lock both found none, and the second met the partial
      // unique index as a bare conflict.
      const [first, second] = await overlap(place('0000000d1101', '0000000d1102', '000000000402'),
        place('0000000d1103', '0000000d1104', '000000000402'), 'branch_pending');
      report(first.status === 0 && raisedAs(second.stderr, '23001', 'branch_order_one_pending'),
        'place_branch_order: two orders placed at once for one branch at one supplier — the second waits, and is refused',
        `place_branch_order: the second of two orders placed at once was answered "${errorOf(second)}"` +
          (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
    }
    {
      // An approved order sent while its supplier cancels it: the dispatch must wait for the
      // order's row lock and then be refused, so no stock leaves for an order nobody will
      // receive. The order placed above, approved first.
      cluster.sql(`select erp.approve_branch_order(${id('0000000d1105')}, ${warehouse}, ${id('0000000d1102')},
        ${id('0000000d1101')}, null, null, ${manager}, now())`);
      const [cancelled, sent] = await overlap(
        `select erp.cancel_branch_order(${id('0000000d1106')}, ${warehouse}, ${id('0000000d1102')}, 'db-check branch order probe',
          null, null, null, ${manager}, now())`,
        `select erp.dispatch_branch_order(${id('0000000d1107')}, ${warehouse}, ${id('0000000d1102')}, null, null, ${manager}, now())`,
        'branch_cancel');
      const moved = cluster.sql(`select count(*) from erp.stock_decision where decision_id = ${id('0000000d1107')}`).trim();
      report(cancelled.status === 0 && raisedAs(sent.stderr, '23001', 'branch_order_not_approved') && moved === '0',
        'dispatch_branch_order: an order sent while it is cancelled waits, is refused, and moves no stock',
        `dispatch_branch_order: an order sent while it was cancelled was answered "${errorOf(sent)}", moving ${moved} decision(s)` +
          (cancelled.status === 0 ? '' : `; the cancellation failed too: ${errorOf(cancelled)}`));
    }
    {
      // Two orders placed at once at one supplier, for two branches: each takes the next number
      // of the supplier's day under its lock, so both are placed, numbered one after the other.
      const [first, second] = await overlap(place('0000000d1108', '0000000d1109', '000000000402'),
        place('0000000d1110', '0000000d1111', '0000000d1199'), 'branch_number');
      const numbers = cluster.sql(`select string_agg(day_seq::text, ',' order by day_seq) from erp.branch_order
                                    where branch_order_id in (${id('0000000d1109')}, ${id('0000000d1111')})`).trim();
      const consecutive = /^(\d+),(\d+)$/.exec(numbers);
      report(first.status === 0 && second.status === 0 && !!consecutive && Number(consecutive[2]) === Number(consecutive[1]) + 1,
        'place_branch_order: two orders placed at once at one supplier are both placed, numbered one after the other',
        `place_branch_order: two orders placed at once were answered "${errorOf(first)}" and "${errorOf(second)}", numbered ${numbers}`);
    }
    {
      // A waiting order changed while its item's source moves to another facility must wait
      // for the source decision and then be refused: every line is read under the source's
      // lock, shared, which the source decision takes exclusively. Read without it, the line
      // was accepted for WH-001 after the meal boxes had moved to FA-001, and WH-001 would have
      // been asked to send what it no longer supplies. BR-002's order placed just above.
      const [moved, changed] = await overlap(
        `select erp.set_replenishment_source(${id('0000000d1112')}, ${id('000000004104')}, ${id('000000000404')},
          ${id('000000006204')}, 'db-check branch order probe', ${admin}, now())`,
        `select erp.change_branch_order(${id('0000000d1113')}, null, ${id('0000000d1109')}, ${id('0000000d1108')},
          '[{"item_unit_id": "01936f00-0000-7000-8000-000000004211", "quantity": "6"}]'::jsonb, null, null, null, null,
          ${manager}, now())`, 'branch_source');
      report(moved.status === 0 && raisedAs(changed.stderr, '23001', 'branch_order_line_not_supplied'),
        'change_branch_order: an order changed while its item\'s source moves away waits, and is refused',
        `change_branch_order: an order changed while its item's source moved away was answered "${errorOf(changed)}"` +
          (moved.status === 0 ? '' : `; the source change failed too: ${errorOf(moved)}`));
    }
    {
      // Two files imported at once, each naming a product nobody has imported and the same
      // branch's day. The second must wait for the first, then find the product made and take
      // the day over: one import of a brand at a time. Without the brand's lock, both created
      // the product and the second collided on till_product_pkey, losing its whole file.
      const imported = (d: string) => `select erp.import_till_sales(${id(d)}, 'db-check-race.csv', 0,
        jsonb_build_array(jsonb_build_object('branch_id', ${id('000000000401')},
          'day', ((now() at time zone 'Asia/Riyadh')::date - 2)::text, 'code', 'RACE-1', 'name', 'Race probe',
          'quantity', '1', 'amount_minor', 100)),
        '[]'::jsonb, null, ${id('000000000907')}, now())`;
      const [first, second] = await overlap(imported('0000000d1801'), imported('0000000d1802'), 'till_import');
      const state = cluster.sql(`select (select count(*) from erp.till_product where code = 'RACE-1') || ',' ||
        (select as_of_decision_id from erp.till_sales_day
          where branch_id = ${id('000000000401')} and sale_day = (now() at time zone 'Asia/Riyadh')::date - 2)`).trim();
      report(first.status === 0 && second.status === 0 && state === `1,${'01936f00-0000-7000-8000-0000000d1802'}`,
        'import_till_sales: two imports at once of a new product and one day — the second waits, makes no second product, and stands',
        `import_till_sales: two imports at once were answered "${errorOf(first)}" and "${errorOf(second)}", leaving ${state}`);
    }
  }

  // OPENING STOCK (0030, 0173). An import of an item whose lot rule is being set must wait for
  // the rule and then refuse the line by name, since it states no expiry (answer C): the import
  // reads each rule under its key,
  // shared, which every rule decision takes exclusively. Read without it, the import saw no
  // rule, counted the item, and began a lot of unknown expiry for an item that expires (found
  // in review). The fryer basket at WH-001, which nothing here counts or gives a rule.
  {
    const [ruled, imported] = await overlap(
      `select erp.set_lot_rule(${id('0000000d1701')}, ${id('000000004107')}, 3, null, null,
        'db-check opening probe', ${admin}, now())`,
      `select erp.import_opening_stock(${id('0000000d1702')}, ${id('000000000403')}, null, 'db-check-probe.csv',
        repeat('cd', 32), '[{"line": "2", "item_code": "EQ-FRYER-BASKET", "unit_key": "piece", "quantity": "2"}]'::jsonb,
        'db-check opening probe', ${id('000000000904')}, now())`, 'opening_rule');
    const ok = ruled.status === 0 && /ERROR:\s+22023:/.test(imported.stderr)
      && /CONSTRAINT NAME:\s+opening_stock_import_refused(\s|$)/m.test(imported.stderr)
      && imported.stderr.includes('EQ-FRYER-BASKET expires');
    if (ok) {
      console.log('  pass  import_opening_stock: an import while its item\'s lot rule is set waits, and refuses the item');
    } else {
      failures++;
      console.log(`  FAIL  import_opening_stock: an import while its item's lot rule was set was answered "${errorOf(imported)}"` +
        (ruled.status === 0 ? '' : `; the rule failed too: ${errorOf(ruled)}`));
    }
  }

  // LOT EXPIRY ALERTS (0030). The bell sweeps when it is read, under an advisory lock taken with
  // pg_try_advisory_xact_lock(), so a bell read while another's sweep is in flight is never held
  // by it, and a lot is still told once. The strips are given a warning of three days, and a tray
  // is made at FA-001 — by the factory manager's override, as the retry probe's was — so its lot,
  // three days from expiry, is due. The factory manager's bell holds its sweep open; the
  // administrator's, read meanwhile, must finish first, and the lot is recorded once. With a
  // blocking lock, or none, the second read waited on the first (checked by hand, 2026-12-16).
  {
    const factory = id('000000000404');
    const factoryManager = id('000000000908');
    cluster.sql(`select erp.set_lot_rule(${id('0000000d1401')}, ${id('000000004102')}, 3, 3, ${id('000000006701')},
      'db-check lot alert probe', ${admin}, now())`);
    cluster.sql(`select erp.record_production_batch(${id('0000000d1402')}, ${factory}, ${id('0000000d1403')},
      ${id('000000004207')}, '1', '[{"item_unit_id": "01936f00-0000-7000-8000-000000004201", "quantity": "4.4"},
      {"item_unit_id": "01936f00-0000-7000-8000-000000004223", "quantity": "0.5"}]'::jsonb, null, 'db-check lot alert probe',
      'db-check lot alert probe', ${factoryManager}, now())`);
    const reader = 'erp_lot_sweep_reader';
    const finished: string[] = [];
    const sweeping = cluster.sqlConcurrently(`begin;
      select erp.count_unread_notifications(${factoryManager}, ${factory});
      do $wait$ declare seen boolean := false; begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          if exists (select 1 from pg_stat_activity where application_name = '${reader}') then
            seen := true;
            exit when exists (select 1 from pg_stat_activity
                              where application_name = '${reader}' and wait_event_type = 'Lock');
          elsif seen then
            exit;
          end if;
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_lot_sweep_held').then((r) => { finished.push('held'); return r; });
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_lot_sweep_held'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const reading = cluster.sqlConcurrently(`select erp.count_unread_notifications(${admin}, null)`, reader)
      .then((r) => { finished.push('reader'); return r; });
    const [held, read] = await Promise.all([sweeping, reading]);
    cluster.sql(`select erp.count_unread_notifications(${admin}, null)`);
    const told = cluster.sql(`select (select string_agg(a.kind, ',') from erp.lot_alert_log a
                                       join erp.stock_lot l on l.lot_id = a.lot_id
                                       join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                                      where e.decision_id = ${id('0000000d1402')})
                                || ' ' || (select count(*) = count(distinct n.recipient_id) and count(*) > 0
                                             from erp.notification n
                                             join erp.lot_alert_log a on a.alert_id = n.lot_alert_id
                                             join erp.stock_lot l on l.lot_id = a.lot_id
                                             join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
                                            where e.decision_id = ${id('0000000d1402')})`).trim();
    report(held.status === 0 && read.status === 0 && finished[0] === 'reader' && told === 'lot_due true',
      'sweep_lot_alerts: a bell read while another\'s sweep is in flight is not held by it, and the lot is told once',
      `sweep_lot_alerts: the second read was answered "${errorOf(read)}", finished ${finished[0] === 'reader' ? 'first' : 'after the held sweep'}, ` +
        `and the lot was told "${told}"` + (held.status === 0 ? '' : `; the held sweep failed too: ${errorOf(held)}`));
  }

  // COSTING (0033). A cost set while a movement of its item is in flight must wait for it, and
  // price the stock that movement left: erp.set_stock_cost() takes the item's stock key before
  // it sweeps. Without it, the cost read the quantity before the waste, the waste was costed
  // after it at the new average, and the cost entry named a quantity the item never held
  // (checked by hand, 2026-12-16). Half a kilo of WH-001's rice is wasted and held open until the
  // accountant's cost, against the retry probe's, is seen waiting.
  {
    const waste = cluster.sqlConcurrently(`begin;
      select erp.record_stock_adjustment(${id('0000000d1601')}, ${id('000000000403')}, 'waste', null,
        '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "0.5"}]'::jsonb,
        'db-check costing probe', null, ${id('000000000904')}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_cost_set' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_cost_waste');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_cost_waste'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const set = cluster.sqlConcurrently(`select erp.set_stock_cost(${id('0000000d1602')}, ${id('000000000403')},
      ${id('000000004226')}, 4200, ${decisionOf('set_stock_cost')}, 'db-check costing probe', ${id('000000000907')}, now())`,
      'erp_cost_set');
    const [wasted, costed] = await Promise.all([waste, set]);
    const holds = cluster.sql(`select coalesce((select c.on_hand_after = b.on_hand
                                 from erp.stock_cost_ledger c
                                 join erp.stock_balance b on b.facility_id = c.facility_id and b.item_id = c.item_id
                                where c.cost_decision_id = ${id('0000000d1602')}), false)`).trim() === 't';
    report(wasted.status === 0 && costed.status === 0 && holds,
      'set_stock_cost: a cost set while a movement of its item is in flight waits, and prices what it left',
      `set_stock_cost: a cost set during a waste was answered "${errorOf(costed)}"` +
        (holds ? '' : ', and priced a quantity the rice never held') +
        (wasted.status === 0 ? '' : `; the waste failed too: ${errorOf(wasted)}`));
  }

  // SUPPLIER INVOICES (0050). Two invoices recorded at once against one order line must see
  // each other: erp.record_supplier_invoice() checks what is left to bill under the order's row
  // lock, so the second waits, finds the first's 3 kg billed, and records a difference. Two
  // recorded at once under one number must be one after the other: the second waits on the
  // supplier-and-number lock and is refused. Without the locks both were matched, and both
  // numbered alike, each reading before the other wrote (ADR-0060 §4). The order the retry
  // probes received against and billed, freed again by voiding.
  for (const [what, second, expect] of [
    ['two invoices billing one line', `'INV-RACE-2'`, 'pending'],
    ['two invoices of one number', `'INV-RACE-1'`, 'refused'],
  ] as const) {
    const n = what.startsWith('two invoices billing') ? '1' : '3';
    // All the line has received and not been billed for, whatever the probes above received:
    // each bills it whole, at the order's price, its VAT at the order's 15%.
    const left = cluster.sql(`select trim_scale(r.received - v.invoiced)::text
                                from erp.purchase_order_received(${id('0000000d0801')}) r
                                join erp.purchase_order_invoiced(${id('0000000d0801')}) v using (line_no)
                               where line_no = 1`).trim();
    const sub = `round(${left}::numeric * 1300)`;
    const amounts = `round(${sub} * 15 / 100.0)::bigint, (${sub} + round(${sub} * 15 / 100.0))::bigint,
        jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '${left}', 'price_minor', 1300))`;
    const first = cluster.sqlConcurrently(`begin;
      select erp.record_supplier_invoice(${id(`0000000d50${n}1`)}, ${id(`0000000d50${n}2`)}, ${id('0000000d0801')},
        'INV-RACE-1', (now() at time zone 'Asia/Riyadh')::date, null, ${amounts}, 'db-check invoice probe', ${id('000000000907')}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_invoice_second' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_invoice_first');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_invoice_first'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const next = cluster.sqlConcurrently(`select erp.record_supplier_invoice(${id(`0000000d50${n}3`)}, ${id(`0000000d50${n}4`)},
      ${id('0000000d0801')}, ${second}, (now() at time zone 'Asia/Riyadh')::date, null, ${amounts}, 'db-check invoice probe',
      ${id('000000000907')}, now())`,
      'erp_invoice_second');
    const [one, two] = await Promise.all([first, next]);
    const got = two.status === 0
      ? cluster.sql(`select state from erp.supplier_invoice where supplier_invoice_id = ${id(`0000000d50${n}4`)}`).trim()
      : (/ERROR:\s+23505:/.test(two.stderr) && /CONSTRAINT NAME:\s+supplier_invoice_number_once(\s|$)/m.test(two.stderr)
          ? 'refused' : errorOf(two));
    report(one.status === 0 && got === expect,
      `record_supplier_invoice: ${what} at once are one after the other`,
      `record_supplier_invoice: ${what} at once left the second "${got}", not "${expect}"` +
        (one.status === 0 ? '' : `; the first failed too: ${errorOf(one)}`));
    // Free the line and the number for the next, as a mistake is: voided, by the accountant.
    cluster.sql(`select erp.decide_supplier_invoice(${id(`0000000d50${n}5`)}, ${id(`0000000d50${n}2`)}, 'invoice_voided',
                   'db-check invoice probe', ${id('000000000907')}, now())`);
    if (two.status === 0) {
      cluster.sql(`select erp.decide_supplier_invoice(${id(`0000000d50${n}6`)}, ${id(`0000000d50${n}4`)}, 'invoice_voided',
                     'db-check invoice probe', ${id('000000000907')}, now())`);
    }
  }

  // A SUPPLIER INVOICE ON A BILL (0108). An invoice recorded on a contractor's bill while the
  // supervisor voids the bill: both take the bill's own lock, so the voiding waits, finds the
  // invoice standing, and is refused. Without the lock the voiding read no invoice, and a bill
  // was voided under an invoice that would be paid (ADR-0116 S4). A bill of its own, DBCHECK-3
  // (…da007), on the probe job …da005; the invoice …da008.
  {
    cluster.sql(`select erp.record_maintenance_bill(${id('0000000da007')}, ${id('0000000da005')}, ${id('000000005103')},
                   'DBCHECK-3', erp.maintenance_today(), 1000, 'db-check bill probe', null, null, ${id('0000000ea001')}, now())`);
    const first = cluster.sqlConcurrently(`begin;
      select erp.record_supplier_invoice_for_bill(${id('0000000da009')}, ${id('0000000da008')}, ${id('0000000da007')},
        null, 0, 0, 1000, 'db-check bill probe', ${id('000000000907')}, now());
      do $wait$ begin
        for i in 1..400 loop
          perform pg_stat_clear_snapshot();
          exit when exists (select 1 from pg_stat_activity
                            where application_name = 'erp_bill_void' and wait_event_type = 'Lock');
          perform pg_sleep(0.025);
        end loop;
      end $wait$;
      commit;`, 'erp_bill_invoice');
    for (let i = 0; i < 400; i++) {
      const written = cluster.sql(`select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
                                    where a.application_name = 'erp_bill_invoice'
                                      and l.locktype = 'transactionid' and l.granted)`).trim() === 't';
      if (written) break;
      await pause(25);
    }
    const next = cluster.sqlConcurrently(`select erp.void_maintenance_bill(${id('0000000da007')}, 'db-check bill probe',
      ${id('0000000ea001')}, now())`, 'erp_bill_void');
    const [one, two] = await Promise.all([first, next]);
    const refused = two.status !== 0 && /ERROR:\s+23001:/.test(two.stderr)
      && /CONSTRAINT NAME:\s+maintenance_bill_is_invoiced(\s|$)/m.test(two.stderr);
    report(one.status === 0 && refused,
      'void_maintenance_bill: a bill voided while an invoice is recorded on it waits, and is refused',
      `void_maintenance_bill: a bill voided during its invoice was answered "${two.status === 0 ? 'voided' : errorOf(two)}"` +
        (one.status === 0 ? '' : `; the invoice failed too: ${errorOf(one)}`));
  }

  {
    // PAYMENT REQUESTS (0051). Two requests raised at once over one invoice's remainder, each
    // within it, together beyond it: INV-PAY's 395 halalas left of its 1,395 to pay, asked for
    // as 300 twice. Each takes the invoice's row lock before it reads what is requested, so the
    // second waits, sees the first, and is refused; read before the first committed, both were
    // raised and the invoice was asked for 1,600 of its 1,395 (ADR-0061 §3).
    const ask = (d: string, r: string) => `select erp.raise_payment_request(${id(d)}, ${id(r)}, ${id('0000000d5002')},
      300, null, 'db-check payment probe', ${id('0000000c5621')}, ${id('0000000c5641')}, ${id('000000000907')}, now())`;
    const [first, second] = await overlap(ask('0000000d5111', '0000000d5112'), ask('0000000d5113', '0000000d5114'),
      'payment_request');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'payment_request_more_than_left'),
      'raise_payment_request: two requests that together exceed an invoice — the second waits, and is refused',
      `raise_payment_request: the second of two requests exceeding an invoice was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  {
    // PAYMENT CHANGES (0052). Two discounts of 60 asked on INV-PAY, each within the 95 halalas
    // its requests now leave, together beyond them, approved by the CFO at once. Each approval
    // takes the invoice's row lock before it reads what is left, so the second waits, sees the
    // first, and is refused; read before the first committed, both counted and the invoice
    // would be asked for 1,300 of its 1,275 to pay (ADR-0062 §3).
    for (const n of ['1', '2']) {
      cluster.sql(`select erp.request_payment_change(${id(`0000000d522${n}`)}, ${id(`0000000d521${n}`)},
                     'invoice_adjustment', ${id('0000000d5002')}, 'discount', 60, null, 'db-check change probe',
                     ${id('000000000907')}, now())`);
    }
    const approve = (n: string) => `select erp.decide_payment_change(${id(`0000000d523${n}`)}, ${id(`0000000d521${n}`)},
      'change_approved', 'db-check change probe', ${id('000000000950')}, now())`;
    const [first, second] = await overlap(approve('1'), approve('2'), 'payment_change');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'payment_change_more_than_left'),
      'decide_payment_change: two reductions that together take an invoice below its requests — the second waits, and is refused',
      `decide_payment_change: the second of two reductions beyond what is left was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  {
    // BRANCH STOCK (0070). A movement at a branch whose first closing time is being set must wait
    // for it and be dated by it: the seam takes the closing time's lock shared, which every
    // closing decision takes exclusively. Read without it, the movement saw no closing time and
    // was refused, or, past a change, was dated by the time being replaced. A new branch, with no
    // closing time; the administrator takes a kilogram of rice in there as it is set.
    cluster.sql(`select erp.create_facility(${id('0000000d7001')}, ${id('0000000d7002')}, ${id('000000000301')}, 'branch',
                   'BR-RACE-PROBE', 'Race probe branch (synthetic)', 'فرع فحص السباق (تجريبي)', null, null,
                   'db-check closing probe', ${admin}, now())`);
    const [set, moved] = await overlap(
      `select erp.set_branch_closing(${id('0000000d7003')}, ${id('0000000d7002')}, '01:00', null,
        'db-check closing probe', ${admin}, now())`,
      `select erp.record_stock_adjustment(${id('0000000d7004')}, ${id('0000000d7002')}, 'adjustment', null,
        '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "1", "direction": "in"}]'::jsonb,
        'db-check closing probe', null, ${admin}, now())`, 'branch_closing');
    report(set.status === 0 && moved.status === 0,
      'post_stock: a branch movement made while its closing time is set waits, and is dated by it',
      `post_stock: a branch movement made while its closing time was set was answered "${errorOf(moved)}"` +
        (set.status === 0 ? '' : `; the setting failed too: ${errorOf(set)}`));
  }

  {
    // BRANCH CLOSING COUNTS (0071). Two staff entering the closing count of one day at once: the
    // second waits on the day's lock and is refused by name. Without the lock both read no count
    // for the day and the second collided natively on branch_closing_count_taken's index.
    const [first, second] = await overlap(closingCount(id('0000000d7011'), '0000000d7007'),
      closingCount(id('0000000d7012'), '0000000d7007'), 'closing_count');
    report(first.status === 0 && raisedAs(second.stderr, '23001', 'branch_closing_count_taken'),
      'record_branch_closing_count: two closing counts of one day at once — the second waits, and is refused by name',
      `record_branch_closing_count: the second of two closing counts of one day was answered "${errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  {
    // BRANCH TRANSFERS (0073). A receipt and a cancellation of one transfer at once: the second
    // waits on the transfer's row lock and is refused by name, so what was sent never both
    // arrives and goes back. The race probe branch sends 0.4 kg of its rice to BR-002 (BR-001 is closed by the probe above).
    cluster.sql(`select erp.send_branch_transfer(${id('0000000d7013')}, ${id('0000000d7002')}, ${id('000000000402')},
      '[{"item_unit_id": "01936f00-0000-7000-8000-000000004225", "quantity": "0.4"}]'::jsonb,
      'db-check transfer probe', ${admin}, now())`);
    const [received, cancelled] = await overlap(
      `select erp.receive_branch_transfer(${id('0000000d7014')}, ${id('000000000402')}, ${id('0000000d7013')},
        '[{"line_no": 1, "received": "0.4"}]'::jsonb, ${admin}, now())`,
      `select erp.cancel_branch_transfer(${id('0000000d7015')}, ${id('0000000d7002')}, ${id('0000000d7013')},
        'db-check transfer probe', ${admin}, now())`, 'branch_transfer');
    report(received.status === 0 && raisedAs(cancelled.stderr, '23001', 'branch_transfer_ended'),
      'receive_branch_transfer: a cancellation made while its transfer is received waits, and is refused by name',
      `receive_branch_transfer: a cancellation made while its transfer was received was answered "${errorOf(cancelled)}"` +
        (received.status === 0 ? '' : `; the receipt failed too: ${errorOf(received)}`));
  }

  {
    // BRANCH DELIVERIES (0074). BR-002 has a closing time since the probes above, so what a
    // branch order brings it now goes into its stock. Its seeded approved order from WH-001
    // (…6403: two cartons of rice, fifty meal boxes) is sent and received whole; the receipt is
    // reversed, which takes the delivery back out; and it is received again with half a carton
    // short and two boxes damaged. Not a race: it gives branch-deliveries-match-their-receipts a
    // delivery, a reversal and a delivery made again to hold, asked after the probes.
    const lines = (short: string, damaged: string) => `'[{"line_no": 1, "short_quantity": "${short}", "damaged_quantity": "0"},
        {"line_no": 2, "short_quantity": "0", "damaged_quantity": "${damaged}"}]'::jsonb`;
    const steps = [
      `select erp.dispatch_branch_order(${id('0000000d7016')}, ${id('000000000403')}, ${id('000000006403')},
        'db-check delivery probe', null, ${id('000000000904')}, now())`,
      `select erp.receive_branch_order(${id('0000000d7020')}, null, ${id('000000006403')}, ${lines('0', '0')},
        'db-check delivery probe', null, null, null, ${id('000000000904')}, now())`,
      `select erp.reverse_branch_order_receipt(${id('0000000d7021')}, ${id('000000000403')}, ${id('000000006403')},
        'db-check delivery probe', null, ${id('000000000904')}, now())`,
      `select erp.receive_branch_order(${id('0000000d7022')}, null, ${id('000000006403')}, ${lines('0.5', '2')},
        'db-check delivery probe', null, null, null, ${id('000000000904')}, now())`,
    ];
    let failed = '';
    try {
      for (const step of steps) cluster.sql(step);
      const held = cluster.sql(`select count(*) from erp.stock_decision s
        where s.decision_id in (erp.branch_delivery_id(${id('0000000d7020')}), erp.branch_delivery_id(${id('0000000d7022')}))
          and s.kind = 'delivery_in' and s.facility_id = ${id('000000000402')}
           or s.decision_id = erp.branch_delivery_id(${id('0000000d7021')})
          and s.reverses_decision_id = erp.branch_delivery_id(${id('0000000d7020')})`).trim();
      if (held !== '3') failed = `expected two deliveries and one reversal at BR-002, found ${held}`;
    } catch (e) {
      failed = (e as Error).message;
    }
    report(failed === '',
      'receive_branch_order: a branch with a closing time takes in what arrived, and gives it back when the receipt is reversed',
      `receive_branch_order: the delivery probe failed: ${failed}`);
  }

  {
    // MESSAGES (0093). A member removed from a team while they reply in its conversation: the
    // reply waits on the team's lock and is refused, since it asks after the lock. 0090 asked
    // before it, against the old membership, and sent the reply once the removal committed.
    cluster.sql(`select erp.start_conversation(${id('0000000d9301')}, ${id('0000000d9302')}, 'team',
      ${id('0000000e9910')}, null, 'Removal probe', 'Synthetic: db-check removal probe.', ${admin}, null, now())`);
    const [removed, reply] = await overlap(
      `select erp.change_team_member(${id('0000000d9303')}, ${id('0000000e9910')}, ${id('000000000904')},
        'member_removed', ${admin}, now())`,
      `select erp.send_message(${id('0000000d9304')}, ${id('0000000d9301')}, 'Synthetic: sent while removed.',
        ${id('000000000904')}, null, now())`, 'team_removal');
    report(removed.status === 0 && raisedAs(reply.stderr, 'P0002', 'conversation_exists'),
      'send_message: a reply racing its sender\'s removal from the team waits, and is refused',
      `send_message: a reply racing its sender's removal was answered "${reply.status === 0 ? 'sent' : errorOf(reply)}"` +
        (removed.status === 0 ? '' : `; the removal failed too: ${errorOf(removed)}`));
  }

  {
    // MESSAGES (0093). Two replies at once in one conversation: the second waits on the
    // conversation's lock, so when it is written the first is already there to read. Without it
    // the second committed first with the later seq, and a reader's mark could pass the first.
    const [first, second] = await overlap(
      `select erp.send_message(${id('0000000d9305')}, ${id('0000000e9920')}, 'Synthetic: first of two.',
        ${id('000000000904')}, null, now())`,
      `select erp.send_message(${id('0000000d9306')}, ${id('0000000e9920')}, 'Synthetic: second of two.',
        ${id('000000000901')}, ${id('000000000401')}, now());
       select 'first seen ' || exists (select 1 from erp.message m where m.message_id = ${id('0000000d9305')})`,
      'conversation_order');
    report(first.status === 0 && second.status === 0 && second.stdout.includes('first seen t'),
      'send_message: two replies at once in one conversation are written one after the other',
      `send_message: the second of two replies at once was answered "${second.stdout.trim() || errorOf(second)}"` +
        (first.status === 0 ? '' : `; the first failed too: ${errorOf(first)}`));
  }

  {
    // THE BELL (0092). A message written while its reader marks the conversation read: the mark
    // waits on the conversation's lock, sees the new message, and leaves the bell's line standing.
    // Without it the new message found the old unread line and added none, the mark cleared that
    // line, and the message was unread with nothing on the bell. The warehouse manager has not
    // read Cashier One's reply above (…d9306); Cashier One writes again while they read it.
    const [sent, marked] = await overlap(
      `select erp.send_message(${id('0000000d9307')}, ${id('0000000e9920')}, 'Synthetic: and a third.',
        ${id('000000000901')}, ${id('000000000401')}, now())`,
      `select erp.mark_conversation_read(${id('000000000904')}, null, ${id('0000000e9920')}, ${id('0000000d9306')})`,
      'bell_mark');
    const standing = cluster.sql(`select count(*) from erp.notification
      where recipient_id = ${id('000000000904')} and conversation_id = ${id('0000000e9920')}
        and kind = 'message_received' and read_at is null`).trim();
    report(sent.status === 0 && marked.status === 0 && standing === '1',
      'mark_conversation_read: a message written while its conversation is read keeps its line on the bell',
      `mark_conversation_read: a message written while its conversation was read left ${standing} unread line(s)` +
        (sent.status === 0 ? '' : `; the message failed: ${errorOf(sent)}`) +
        (marked.status === 0 ? '' : `; the mark failed: ${errorOf(marked)}`));
  }

  {
    // THE BOOKS (0333). A journal posted while its month is being closed: the month's check on
    // every entry takes the period lock shared, which erp.close_gl_month() holds for good, so the
    // posting waits for the close, reads the month closed, and is refused by name. Without it
    // the posting read the month open, the close committed, and the month held an entry posted
    // after it was closed (found in review). The CFO writes and posts at once, today; the
    // accountant closes this month, and opens it again after, saying why.
    const today = `(now() at time zone 'Asia/Riyadh')::date`;
    const [closed, posted] = await overlap(
      `select erp.close_gl_month(${id('0000000f3321')}, date_trunc('month', ${today})::date, true, null,
        ${id('000000000907')}, now())`,
      `select erp.write_gl_journal(${id('0000000f3322')}, ${id('0000000f3323')}, ${today}, 'db-check month probe',
        jsonb_build_array(
          jsonb_build_object('gl_account_id', erp.gl_account_for('OTHER_EXPENSE'), 'debit_minor', 100),
          jsonb_build_object('gl_account_id', erp.gl_account_for('CASH_HQ'), 'credit_minor', 100)),
        ${id('000000000950')}, now())`,
      'gl_month');
    report(closed.status === 0 && /ERROR:\s+23001:/.test(posted.stderr)
        && /CONSTRAINT NAME:\s+gl_month_closed(\s|$)/m.test(posted.stderr),
      'close_gl_month: a journal posted while its month is closed waits for the close, and is refused',
      `close_gl_month: a journal posted while its month was closed was answered "${errorOf(posted)}"` +
        (closed.status === 0 ? '' : `; the close failed too: ${errorOf(closed)}`));
    cluster.sql(`select erp.close_gl_month(${id('0000000f3324')}, date_trunc('month', ${today})::date, false,
      'db-check month probe', ${id('000000000907')}, now())`);
  }

  {
    // CUSTOMERS (0333). An invoice cancelled while money received is set against it: a receipt
    // sets money against the customer's invoices under the customer's lock, which the
    // cancellation now takes first, so the receipt waits, finds the invoice cancelled, and sets
    // nothing against it. Without it the receipt read the invoice issued, and money stood
    // against an invoice that was then cancelled (found in review). A customer and an invoice of
    // the probe's own; the CFO cancels while the accountant records 10 riyals received.
    const today = `(now() at time zone 'Asia/Riyadh')::date`;
    cluster.sql(`select erp.set_customer(${id('0000000f3330')}, ${id('0000000f3331')}, 'DB check customer', null, null, null,
      30, 100000, true, null, ${id('000000000907')}, now())`);
    cluster.sql(`select erp.record_customer_invoice(${id('0000000f3332')}, ${id('0000000f3331')}, ${today} - 10, null,
      ${id('000000000401')}, null, null, null,
      '[{"description": "Lunch boxes", "quantity": "1", "unit_price_minor": 5000, "vat_rate_bp": 0}]'::jsonb,
      ${id('000000000907')}, now())`);
    const [cancelled, received] = await overlap(
      `select erp.cancel_customer_record(${id('0000000f3333')}, ${id('0000000f3332')}, null, 'db-check customer probe',
        ${id('000000000950')}, now())`,
      `select erp.record_customer_receipt(${id('0000000f3334')}, ${id('0000000f3331')}, ${today}, 1000,
        erp.gl_account_for('CASH_HQ'), null, null, '[]'::jsonb, ${id('000000000907')}, now())`,
      'customer_cancel');
    const against = cluster.sql(`select count(*) from erp.customer_allocation a
      join erp.customer_receipt r on r.customer_receipt_id = a.customer_receipt_id and r.status = 'posted'
      join erp.customer_invoice i on i.customer_invoice_id = a.customer_invoice_id and i.status = 'cancelled'`).trim();
    report(cancelled.status === 0 && received.status === 0 && against === '0',
      'cancel_customer_record: money received while an invoice is cancelled is set against nothing cancelled',
      `cancel_customer_record: ${against} allocation(s) stand against a cancelled invoice` +
        (cancelled.status === 0 ? '' : `; the cancellation failed: ${errorOf(cancelled)}`) +
        (received.status === 0 ? '' : `; the receipt failed: ${errorOf(received)}`));
  }

  // And the ledger's rules again, over everything the probes above posted through the
  // routes, races included — costed first, as a costing read would.
  cluster.sql('select erp.cost_stock()');
  check(cluster, 'Stock assertions, after the probes', STOCK_ASSERTIONS);
} finally {
  cluster?.stop();
}

const elapsed = Date.now() - started;
console.log(`\n  wall time ${elapsed} ms`);
console.log(`\n  ${failures === 0 ? 'PASS' : `FAIL — ${failures} assertion(s)`}`);
process.exit(failures === 0 ? 0 : 1);

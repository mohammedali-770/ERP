import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type MaintenanceCost, type MaintenanceJob } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, type Viewer } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  assignBody, decideJobBody, JOB_CATEGORIES, JOB_PRIORITIES, JOB_STATES, jobActions, jobHoldsDecision, MAINTENANCE_JOBS,
  MAINTENANCE_WORK, MAX_DESCRIPTION, MAX_REASON, MAX_RESOLUTION, MAX_TITLE, maintenanceRights, NO_MAINTENANCE_RIGHTS, reportBody,
  MAX_EVERY_DAYS, MAX_LEAD_DAYS, retireScheduleBody, scheduleBody, scheduleHoldsDecision, scheduleProblem, setsNewSchedule,
  statedReason, workBody, ASSET_CODE, ASSET_KINDS, assetBody, assetHoldsDecision, assetProblem, retireAssetBody, LICENSE_KINDS, licenseBody, licenseHoldsDecision, licenseProblem, MAX_RENEW_LEAD_DAYS, retireLicenseBody,
  COPIES_PER_VERSION, COPY_MAX_BYTES, COPY_TYPES, copyAdmitted, copyBody, copyUrl, holdsCopy, prepareCopy, sniffCopyType,
  holdsPart, partsBody, partsOffered,
  billBody, billProblem, billsOffered, holdsBill, holdsVoid, MAX_BILL_NUMBER, MAX_WORK_DONE,
  costGroups, costTotals, STOCK_COSTING,
} from '../src/maintenance.ts';
import { stockLines } from '../src/stock.ts';
import { isDay } from '../src/branch-order-reports.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216010000_maintenance_jobs.sql');
const EDGE = read('supabase/functions/_shared/maintenance.ts');
const SCREEN = read('apps/console/src/screens/Maintenance.tsx');
const APP = read('apps/console/src/App.tsx');
const SCHEDULES = read('supabase/migrations/20261216010200_maintenance_schedules.sql');
const SCHEDULE_SCREEN = read('apps/console/src/screens/MaintenanceSchedules.tsx');
const LICENSES = read('supabase/migrations/20261216010300_maintenance_licenses.sql');
const LICENSE_SCREEN = read('apps/console/src/screens/MaintenanceLicenses.tsx');
const ASSETS = read('supabase/migrations/20261216010400_maintenance_assets.sql');
const COPIES = read('supabase/migrations/20261216010500_maintenance_license_copies.sql');
const ASSET_SCREEN = read('apps/console/src/screens/MaintenanceAssets.tsx');

const JOB = '01936f00-0000-7000-8000-0000000fa051';
const D = '01936f00-0000-7000-8000-0000000fa001';
const FACILITY = '01936f00-0000-7000-8000-000000000401';
const ME = '01936f00-0000-7000-8000-0000000ea002';
const OTHER = '01936f00-0000-7000-8000-0000000ea003';
const ENTRIES = {
  jobs: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'maintenance')!,
  work: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'my_jobs')!,
};

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', jobs: [], next_before: null, technicians: [], job: {} }),
      { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
const path = (url: string) => url.replace('https://edge.test/functions/v1', '');

function viewer(jobs: readonly string[], work: readonly string[], state = 'pilot', preview = false): Viewer {
  const states = new Map<string, string>([[MAINTENANCE_JOBS, state], [MAINTENANCE_WORK, state]]);
  const permissions = new Set<string>([...jobs.map((a) => `${MAINTENANCE_JOBS}:${a}`), ...work.map((a) => `${MAINTENANCE_WORK}:${a}`)]);
  return { states, permissions, preview } as unknown as Viewer;
}
const rights = (v: Viewer, facilityId: string | null = FACILITY) => maintenanceRights(facilityId, v, ENTRIES, itemIsVisible);

// --- the client ----------------------------------------------------------------

test('CONTROL: no maintenance call names an actor, a kind or a state; the job and its step are the path', async () => {
  const f = fake();
  const a = api(f);
  await a.reportMaintenanceJob(reportBody({ decision_id: D, maintenance_job_id: JOB }, FACILITY, {
    title: ' Fryer cold ', description: ' Does not heat. ', category: 'equipment', priority: 'high',
  }));
  await a.assignMaintenanceJob(JOB, assignBody({ decision_id: D }, { technicianId: ME, priority: 'high', dueOn: ' 2026-12-20 ', reason: ' ' }));
  await a.startMaintenanceJob(JOB, workBody({ decision_id: D }, 'start', 'ignored'));
  await a.doneMaintenanceJob(JOB, workBody({ decision_id: D }, 'done', ' New thermostat. '));
  await a.closeMaintenanceJob(JOB, decideJobBody({ decision_id: D }, 'close', { dueOn: '2026-12-21', reason: '' }));
  await a.reopenMaintenanceJob(JOB, decideJobBody({ decision_id: D }, 'reopen', { dueOn: '2026-12-21', reason: ' Still cold. ' }));
  await a.cancelMaintenanceJob(JOB, decideJobBody({ decision_id: D }, 'cancel', { dueOn: '2026-12-21', reason: ' Replaced. ' }));
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    'POST /maintenance/jobs', `POST /maintenance/jobs/${JOB}/assign`, `POST /maintenance/jobs/${JOB}/start`,
    `POST /maintenance/jobs/${JOB}/done`, `POST /maintenance/jobs/${JOB}/close`, `POST /maintenance/jobs/${JOB}/reopen`,
    `POST /maintenance/jobs/${JOB}/cancel`,
  ]);
  for (const s of f.sent) {
    for (const k of keys(s.body)) assert.doesNotMatch(k, /actor|person_id|^kind$|^state$/, k);
  }
  // Only the report carries the job's id: every other request names it in the path.
  assert.deepEqual(f.sent.filter((s) => keys(s.body).includes('maintenance_job_id')).length, 1);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, maintenance_job_id: JOB, facility_id: FACILITY, title: 'Fryer cold', description: 'Does not heat.',
    category: 'equipment', priority: 'high', maintenance_asset_id: null,
  });
  assert.deepEqual(f.sent[1]!.body, { decision_id: D, technician_id: ME, priority: 'high', due_on: '2026-12-20', reason: null });
  assert.deepEqual(f.sent[2]!.body, { decision_id: D });
  assert.deepEqual(f.sent[3]!.body, { decision_id: D, resolution: 'New thermostat.' });
  assert.deepEqual(f.sent[4]!.body, { decision_id: D, reason: null }, 'a close states its reason, null for none');
  assert.deepEqual(f.sent[5]!.body, { decision_id: D, due_on: '2026-12-21', reason: 'Still cold.' });
  assert.deepEqual(f.sent[6]!.body, { decision_id: D, reason: 'Replaced.' });
});

test('the reads ask where the person works, or nothing; my jobs never name a facility', async () => {
  const f = fake();
  const a = api(f);
  await a.maintenanceJobs({ facilityId: FACILITY, state: 'done', before: '17', limit: 100 });
  await a.maintenanceJobs({ facilityId: null, state: null, before: null, limit: 100 });
  await a.myMaintenanceJobs({ state: null, before: null, limit: 100 });
  await a.getMaintenanceJob(JOB);
  await a.maintenanceTechnicians();
  assert.deepEqual(f.sent.map((s) => path(s.url)), [
    `/maintenance/jobs?facility_id=${FACILITY}&state=done&before=17&limit=100`, '/maintenance/jobs?limit=100',
    '/maintenance/jobs/mine?limit=100', `/maintenance/jobs/${JOB}`, '/maintenance/technicians',
  ]);
});

test('a reason is stated, never left out: what was typed, or null', () => {
  assert.equal(statedReason('  '), null);
  assert.equal(statedReason(' Why. '), 'Why.');
  assert.ok('reason' in assignBody({ decision_id: D }, { technicianId: ME, priority: 'low', dueOn: '2026-12-20', reason: '' }));
  assert.ok('reason' in decideJobBody({ decision_id: D }, 'close', { dueOn: '', reason: '' }));
});

// --- rights and what is offered ------------------------------------------------

test('a report is offered only at a facility, with write, where the capability admits new work', () => {
  assert.equal(rights(viewer(['read', 'write'], [])).reports, true);
  assert.equal(rights(viewer(['read', 'write'], []), null).reports, false, 'organisation-wide: 0100 refuses a report with no facility');
  assert.equal(rights(viewer(['read'], [])).reports, false);
  assert.equal(rights(viewer(['read', 'write'], [], 'read_only')).reports, false);
  assert.equal(rights(viewer(['read', 'write'], [], 'pilot', true)).reports, false, 'a preview writes nothing');
  assert.deepEqual(rights(viewer(['read', 'write'], [], 'hidden')), NO_MAINTENANCE_RIGHTS);
});

test('the supervisor holds approve; the technician holds work, and sees only "My jobs"', () => {
  const sup = rights(viewer(['read', 'write', 'approve'], []), null);
  assert.equal(sup.supervises, true);
  assert.equal(sup.holdsWork, false);
  const tech = rights(viewer([], ['read', 'write']), null);
  assert.deepEqual(tech, { holdsJobs: false, reports: false, supervises: false, holdsWork: true, works: true, readsCosts: false });
});

test('what a job page offers follows 0100: start and done only to its technician; close never to whoever did it', () => {
  const tech = rights(viewer([], ['read', 'write']));
  const sup = rights(viewer(['read', 'write', 'approve'], []));
  const job = (state: string, technician: string | null = ME, doneBy: string | null = null) => ({ state, technician_id: technician, done_by: doneBy });
  assert.deepEqual(jobActions(job('assigned'), ME, tech), ['start', 'done']);
  assert.deepEqual(jobActions(job('in_progress'), ME, tech), ['done']);
  assert.deepEqual(jobActions(job('assigned', OTHER), ME, tech), [], 'another technician\'s job');
  assert.deepEqual(jobActions(job('done', ME, ME), ME, tech), []);
  assert.deepEqual(jobActions(job('reported', null), ME, sup), ['assign', 'cancel']);
  assert.deepEqual(jobActions(job('in_progress'), OTHER, sup), ['assign', 'cancel']);
  assert.deepEqual(jobActions(job('done', ME, ME), OTHER, sup), ['close', 'reopen']);
  assert.deepEqual(jobActions(job('done', OTHER, OTHER), OTHER, sup), ['reopen'], 'whoever marked it done does not close it');
  assert.deepEqual(jobActions(job('closed'), OTHER, sup), []);
  assert.deepEqual(jobActions(job('cancelled'), OTHER, sup), []);
});

test('a lost decision is found on the job\'s history by its own id', () => {
  const seen = { history: [{ decision_id: D }] } as unknown as MaintenanceJob;
  assert.equal(jobHoldsDecision(seen, D), true);
  assert.equal(jobHoldsDecision(seen, JOB), false);
  assert.equal(jobHoldsDecision(null, D), false);
});

// --- the vocabulary is 0100's ----------------------------------------------------

test('the kinds, priorities, states and lengths are 0100\'s', () => {
  const list = (name: string) => {
    const m = MIGRATION.match(new RegExp(`constraint ${name}\\s+check \\(\\w+ in \\(([^)]*)\\)\\)`));
    assert.ok(m, name);
    return m[1]!.split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
  };
  assert.deepEqual(list('maintenance_job_category_is_known'), [...JOB_CATEGORIES]);
  assert.deepEqual(list('maintenance_job_priority_is_known'), [...JOB_PRIORITIES]);
  assert.deepEqual(list('maintenance_job_state_is_known'), [...JOB_STATES]);
  assert.match(MIGRATION, new RegExp(`1 to ${MAX_TITLE} characters`));
  for (const n of [MAX_DESCRIPTION, MAX_RESOLUTION, MAX_REASON]) assert.match(MIGRATION, new RegExp(`${n} characters`));
  assert.match(EDGE, /'resolution', 2000/);
});

test('every word the screens use is in both languages', () => {
  const kinds = list0100Kinds();
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of [...JOB_STATES.map((s) => `mnt_state_${s}`), ...kinds.map((k) => `mnt_kind_${k}`),
    ...JOB_CATEGORIES.map((c) => `mnt_category_${c}`), ...JOB_PRIORITIES.map((p) => `mnt_priority_${p}`),
    ...['start', 'done', 'close', 'reopen', 'cancel'].flatMap((a) => [`mnt_${a}`, `mnt_${a}_hint`]),
    'maintenance_jobs', 'my_jobs', 'nav_maintenance', ...[...SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
});

function list0100Kinds(): string[] {
  const m = MIGRATION.match(/constraint maintenance_job_decision_kind_is_known\s+check \(kind in \(([^)]*)\)\)/);
  assert.ok(m);
  return m[1]!.split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
}

test('every constraint 0100 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  const owners = new Set(['maintenance_job_fixed', 'maintenance_job_never_deleted', 'maintenance_job_state_moves_forward',
    'maintenance_job_pkey', 'maintenance_job_decision_pkey', 'facility_exists']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 20, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /maintenance_job_decision_pkey:|maintenance_job_pkey:/, 'a native collision is no "already saved"');
  // 0106's parts refusal is its own migration's (maintenance_job_part_…), checked with it below.
  for (const c of [...messages.matchAll(/^\s+(maintenance_job_(?!part_)\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`), `${c} is one 0100 raises`);
  }
});

// --- routes and the shell ----------------------------------------------------------

test('the routes round-trip and belong to their entries', () => {
  for (const r of [{ screen: 'maintenance_jobs' }, { screen: 'maintenance_job_new' }, { screen: 'maintenance_job', maintenanceJobId: JOB }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'maintenance');
  }
  for (const r of [{ screen: 'my_jobs' }, { screen: 'my_job', maintenanceJobId: JOB }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'my_jobs');
  }
  assert.equal(parseRoute('#maintenance/not-an-id').screen, 'unknown');
  assert.equal(parseRoute('#my_jobs/new').screen, 'unknown', 'a technician reports nothing from their own list');
});

test('the shell refuses each door without its right, and the screens never name a person or a facility in a write', () => {
  assert.match(APP, /if \(!ctx\.maintenance\.holdsJobs\) return <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;/);
  assert.match(APP, /if \(!ctx\.maintenance\.holdsWork\) return <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;/);
  assert.doesNotMatch(SCREEN, /actor_id:|person_id:|kind:/);
  // A report is sent only with the facility worked at, read once the right says it may.
  assert.match(SCREEN, /if \(!ctx\.maintenance\.reports \|\| facilityId === null\) return/);
});

test('CONTROL: a job page holds its other forms while one has a request out or in doubt', () => {
  // Start and Mark done (or Give out and Cancel) are offered together: a decision made on one
  // reloads the job and unmounts the other, so one in doubt must hold the rest (found in review).
  assert.match(SCREEN, /const page: PageHooks = \{ started: \(\) => setBanner\(null\), doubt: \(on\) => setHeld\(\(n\) => n \+ \(on \? 1 : -1\)\), held: held > 0 \};/);
  assert.equal([...SCREEN.matchAll(/jobHoldsDecision\(seen, ids\.decision_id\), undefined, page\);/g)].length, 3, 'every decision form reports to the page');
  assert.match(SCREEN, /holdsPart\(seen, ids\.decision_id\), undefined, page\);/, 'and so does handing over parts');
  assert.match(SCREEN, /holdsBill\(seen, ids\.bill_id\), undefined, page\);/, 'and recording a bill');
  assert.match(SCREEN, /holdsVoid\(seen, bill\.bill_id\), undefined, page\);/, 'and voiding one');
  assert.equal([...SCREEN.matchAll(/page=\{page\}/g)].length, 8);
});

// --- preventive schedules (0102, ADR-0111) ---------------------------------------------

const SCHEDULE = '01936f00-0000-7000-8000-0000000fa071';
const STAMP = '01936f00-0000-7000-8000-0000000fa081';
const FIELDS = {
  title: ' Clean the fryers ', description: ' Drain and scrub. ', category: 'equipment', priority: 'normal',
  everyDays: ' 30 ', leadDays: '3', nextDue: '2026-12-30', reason: ' ',
};

test('CONTROL: a schedule is the path; its days go as JSON integers, its stamp and reason stated, and no actor or kind', async () => {
  const f = fake();
  const a = api(f);
  await a.setMaintenanceSchedule(SCHEDULE, scheduleBody({ decision_id: D }, FACILITY, null, FIELDS));
  await a.setMaintenanceSchedule(SCHEDULE, scheduleBody({ decision_id: D }, FACILITY, STAMP, { ...FIELDS, reason: 'Twice a month now.' }));
  await a.retireMaintenanceSchedule(SCHEDULE, retireScheduleBody({ decision_id: D }, STAMP, ' Fryers replaced. '));
  await a.maintenanceSchedules(null);
  await a.maintenanceSchedules(FACILITY);
  await a.getMaintenanceSchedule(SCHEDULE);
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `POST /maintenance/schedules/${SCHEDULE}`, `POST /maintenance/schedules/${SCHEDULE}`, `POST /maintenance/schedules/${SCHEDULE}/retire`,
    'GET /maintenance/schedules', `GET /maintenance/schedules?facility_id=${FACILITY}`, `GET /maintenance/schedules/${SCHEDULE}`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, facility_id: FACILITY, title: 'Clean the fryers', description: 'Drain and scrub.', category: 'equipment',
    priority: 'normal', every_days: 30, lead_days: 3, next_due: '2026-12-30', expected_decision_id: null, reason: null,
  });
  assert.equal((f.sent[1]!.body as Record<string, unknown>)['expected_decision_id'], STAMP);
  assert.deepEqual(f.sent[2]!.body, { decision_id: D, expected_decision_id: STAMP, reason: 'Fryers replaced.' });
  for (const s of f.sent) {
    assert.ok(!keys(s.body).some((k) => ['actor_id', 'person_id', 'kind', 'status', 'set_by', 'maintenance_schedule_id'].includes(k)),
      `${s.url} names nothing the path or the token says`);
  }
});

test('the days and the next due day are checked as 0102 checks them, before sending', () => {
  const today = '2026-12-17';
  const p = (everyDays: string, leadDays: string, nextDue = today) => scheduleProblem({ everyDays, leadDays, nextDue }, today, isDay);
  assert.equal(p('30', '3'), null);
  assert.equal(p('1', '0'), null);
  assert.equal(p(String(MAX_EVERY_DAYS), String(MAX_LEAD_DAYS)), null);
  for (const every of ['0', '', '3661', '1.5', '-3', '1e2', ' ']) assert.equal(p(every, '0'), 'mnt_sched_bad_every', every);
  for (const lead of ['30', '31', '366', '', '1.5', '-1']) assert.equal(p(lead === '366' ? '3000' : '30', lead), 'mnt_sched_bad_lead', lead);
  assert.equal(p('7', '7'), 'mnt_sched_bad_lead', 'raised no fewer days ahead than it repeats');
  for (const due of ['2026-12-16', '2026-02-30', '', '17/12/2026']) assert.equal(p('30', '3', due), 'mnt_sched_bad_next_due', due);
  // 0102's own words.
  assert.match(SCHEDULES, new RegExp(`every_days between 1 and ${MAX_EVERY_DAYS}`));
  assert.match(SCHEDULES, new RegExp(`lead_days between 0 and ${MAX_LEAD_DAYS} and lead_days < every_days`));
  assert.match(SCHEDULES, /p_next_due < erp\.maintenance_today\(\)/);
});

test('a new schedule is offered only to the supervisor, at a facility; a change or a retirement against the stamp read', () => {
  const supervisor = rights(viewer(['read', 'write', 'approve'], []));
  assert.equal(setsNewSchedule(supervisor, FACILITY), true);
  assert.equal(setsNewSchedule(supervisor, null), false, 'organisation-wide: 0102 keeps a schedule at its facility');
  assert.equal(setsNewSchedule(rights(viewer(['read', 'write'], [])), FACILITY), false, 'a reporter sets none');
  assert.equal(setsNewSchedule(rights(viewer(['read', 'write', 'approve'], [], 'pilot', true)), FACILITY), false, 'nor in a preview');
  assert.equal(setsNewSchedule(NO_MAINTENANCE_RIGHTS, FACILITY), false);
  assert.match(SCHEDULE_SCREEN, /if \(!setsNewSchedule\(ctx\.maintenance, facilityId\) \|\| facilityId === null\) return/);
  assert.match(SCHEDULE_SCREEN, /const body = scheduleBody\(ids, facilityId, null, f\);/, 'a new one states no stamp');
  assert.match(SCHEDULE_SCREEN, /const body = scheduleBody\(ids, schedule\.facility_id, schedule\.as_of_decision_id, f\);/,
    'a change keeps its facility and states the stamp read');
  assert.match(SCHEDULE_SCREEN, /const body = retireScheduleBody\(ids, schedule\.as_of_decision_id, reason\);/);
  assert.match(SCHEDULE_SCREEN, /const changes = ctx\.maintenance\.supervises && schedule\.status === 'active';/);
  assert.doesNotMatch(SCHEDULE_SCREEN, /actor_id:|person_id:|kind:/);
  assert.equal([...SCHEDULE_SCREEN.matchAll(/scheduleHoldsDecision\(seen, ids\.decision_id\), undefined, page\);/g)].length, 2,
    'both forms report to the page, so one in doubt holds the other');
});

test('a schedule read after a lost answer is known by its own decision', () => {
  const seen = { history: [{ decision_id: STAMP }, { decision_id: D }] };
  assert.equal(scheduleHoldsDecision(seen, D), true);
  assert.equal(scheduleHoldsDecision({ history: [{ decision_id: STAMP }] }, D), false);
  assert.equal(scheduleHoldsDecision(null, D), false);
});

test('the schedule routes round-trip and belong to the jobs\' door', () => {
  for (const r of [{ screen: 'maintenance_schedules' }, { screen: 'maintenance_schedule_new' },
    { screen: 'maintenance_schedule', maintenanceScheduleId: SCHEDULE }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'maintenance');
  }
  assert.equal(parseRoute('#maintenance/schedules/not-an-id').screen, 'unknown');
  assert.equal(parseRoute(`#maintenance/schedules/${SCHEDULE}/retire`).screen, 'unknown');
});

test('every word the schedule screens use, and every 0102 refusal, is in both languages', () => {
  const i18n = read('apps/console/src/i18n.ts');
  const kinds = SCHEDULES.match(/check \(kind in \(([^)]*)\)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  for (const k of [...kinds.map((x) => `mnt_kind_${x}`), 'mnt_sched_bad_every', 'mnt_sched_bad_lead', 'mnt_sched_bad_next_due',
    ...[...SCHEDULE_SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
  const owners = new Set(['maintenance_schedule_never_deleted', 'maintenance_schedule_pkey', 'maintenance_schedule_decision_pkey',
    'facility_exists']);
  const raised = [...new Set([...SCHEDULES.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 12, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /maintenance_schedule_decision_pkey:|maintenance_schedule_pkey:/);
  for (const c of [...messages.matchAll(/^\s+(maintenance_schedule_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(SCHEDULES.includes(`constraint = '${c}'`) || SCHEDULES.includes(`constraint ${c}`), `${c} is one 0102 raises`);
  }
});

// --- licenses and documents (0103, ADR-0112) ---------------------------------------------

const LICENSE = '01936f00-0000-7000-8000-0000000fa072';
const LFIELDS = {
  licenseKind: 'civil_defence', title: ' Civil defence certificate ', licenseNumber: ' ', issuer: ' Civil Defence ', issuedOn: '',
  expiresOn: '2027-06-30', renewLeadDays: ' 30 ', reason: ' ',
};

test('CONTROL: a license is the path; what is not known goes as null, its days as a JSON integer, and no actor or kind', async () => {
  const f = fake();
  const a = api(f);
  await a.setMaintenanceLicense(LICENSE, licenseBody({ decision_id: D }, FACILITY, null, LFIELDS));
  await a.setMaintenanceLicense(LICENSE, licenseBody({ decision_id: D }, FACILITY, STAMP, { ...LFIELDS, issuedOn: '2026-07-01', reason: 'Renewed.' }));
  await a.retireMaintenanceLicense(LICENSE, retireLicenseBody({ decision_id: D }, STAMP, ' Branch closed. '));
  await a.maintenanceLicenses(null);
  await a.maintenanceLicenses(FACILITY);
  await a.getMaintenanceLicense(LICENSE);
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `POST /maintenance/licenses/${LICENSE}`, `POST /maintenance/licenses/${LICENSE}`, `POST /maintenance/licenses/${LICENSE}/retire`,
    'GET /maintenance/licenses', `GET /maintenance/licenses?facility_id=${FACILITY}`, `GET /maintenance/licenses/${LICENSE}`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, facility_id: FACILITY, license_kind: 'civil_defence', title: 'Civil defence certificate', license_number: null,
    issuer: 'Civil Defence', issued_on: null, expires_on: '2027-06-30', renew_lead_days: 30, expected_decision_id: null, reason: null,
  });
  const second = f.sent[1]!.body as Record<string, unknown>;
  assert.equal(second['expected_decision_id'], STAMP);
  assert.equal(second['issued_on'], '2026-07-01');
  assert.deepEqual(f.sent[2]!.body, { decision_id: D, expected_decision_id: STAMP, reason: 'Branch closed.' });
  for (const s of f.sent) {
    assert.ok(!keys(s.body).some((k) => ['actor_id', 'person_id', 'kind', 'status', 'set_by', 'maintenance_license_id'].includes(k)),
      `${s.url} names nothing the path or the token says`);
  }
});

test('a license\'s days are checked as 0103 checks them, before sending; one already run out may be recorded', () => {
  const today = '2026-12-17';
  const p = (renewLeadDays: string, expiresOn: string, issuedOn = '') => licenseProblem({ renewLeadDays, expiresOn, issuedOn }, today, isDay);
  assert.equal(p('30', '2027-06-30'), null);
  assert.equal(p('0', '2026-01-01'), null, 'run out already: recorded, and its renewal raised urgent');
  assert.equal(p(String(MAX_RENEW_LEAD_DAYS), '2027-06-30', today), null);
  for (const lead of ['', '366', '1.5', '-1', '1e2', ' ']) assert.equal(p(lead, '2027-06-30'), 'mnt_lic_bad_lead', lead);
  for (const exp of ['', '2027-02-30', '30/06/2027']) assert.equal(p('30', exp), 'mnt_lic_bad_expires', exp);
  for (const iss of ['2026-12-18', '2027-07-01', '2026-02-30']) assert.equal(p('30', '2027-06-30', iss), 'mnt_lic_bad_issued', iss);
  assert.equal(p('30', '2026-06-30', '2026-07-01'), 'mnt_lic_bad_issued', 'issued after it runs out');
  // 0103's own words.
  assert.match(LICENSES, new RegExp(`renew_lead_days between 0 and ${MAX_RENEW_LEAD_DAYS}`));
  const kinds = LICENSES.match(/license_kind in \(([^)]*)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  assert.deepEqual(kinds, [...LICENSE_KINDS]);
});

test('a new license is offered only to the supervisor, at a facility; a change or a retirement against the stamp read', () => {
  assert.match(LICENSE_SCREEN, /if \(!setsNewSchedule\(ctx\.maintenance, facilityId\) \|\| facilityId === null\) return/);
  assert.match(LICENSE_SCREEN, /const body = licenseBody\(ids, facilityId, null, f\);/, 'a new one states no stamp');
  assert.match(LICENSE_SCREEN, /const body = licenseBody\(ids, license\.facility_id, license\.as_of_decision_id, f\);/,
    'a change keeps its facility and states the stamp read');
  assert.match(LICENSE_SCREEN, /const body = retireLicenseBody\(ids, license\.as_of_decision_id, reason\);/);
  assert.match(LICENSE_SCREEN, /const changes = ctx\.maintenance\.supervises && license\.status === 'active';/);
  assert.doesNotMatch(LICENSE_SCREEN, /actor_id:|person_id:|kind:/);
  assert.equal([...LICENSE_SCREEN.matchAll(/licenseHoldsDecision\(seen, ids\.decision_id\), undefined, page\);/g)].length, 2,
    'both forms report to the page, so one in doubt holds the other');
});

test('a license read after a lost answer is known by its own decision', () => {
  assert.equal(licenseHoldsDecision({ history: [{ decision_id: STAMP }, { decision_id: D }] }, D), true);
  assert.equal(licenseHoldsDecision({ history: [{ decision_id: STAMP }] }, D), false);
  assert.equal(licenseHoldsDecision(null, D), false);
});

test('the license routes round-trip and belong to the jobs\' door', () => {
  for (const r of [{ screen: 'maintenance_licenses' }, { screen: 'maintenance_license_new' },
    { screen: 'maintenance_license', maintenanceLicenseId: LICENSE }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'maintenance');
  }
  assert.equal(parseRoute('#maintenance/licenses/not-an-id').screen, 'unknown');
  assert.equal(parseRoute(`#maintenance/licenses/${LICENSE}/retire`).screen, 'unknown');
});

test('every word the license screens use, and every 0103 refusal, is in both languages', () => {
  const i18n = read('apps/console/src/i18n.ts');
  const kinds = LICENSES.match(/check \(kind in \(([^)]*)\)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  for (const k of [...kinds.map((x) => `mnt_kind_${x}`), ...LICENSE_KINDS.map((x) => `mnt_lic_kind_${x}`),
    'mnt_lic_bad_lead', 'mnt_lic_bad_expires', 'mnt_lic_bad_issued',
    ...[...LICENSE_SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
  const owners = new Set(['maintenance_license_never_deleted', 'maintenance_license_pkey', 'maintenance_license_decision_pkey',
    'facility_exists']);
  const raised = [...new Set([...LICENSES.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 12, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
});

// --- vehicles and equipment (0104, ADR-0113) -------------------------------------------------

const ASSET = '01936f00-0000-7000-8000-0000000fa074';
const AFIELDS = {
  assetKind: 'vehicle', code: ' van-01 ', name: ' Delivery van one ', plateNumber: ' abc 1234 ', makeModel: ' ', serialNumber: '',
  inServiceOn: '', driverId: '', reason: ' ',
};
const ADRIVER = '01936f00-0000-7000-8000-0000000e8001';

test('CONTROL: an asset is the path; what there is none of goes as null, and no actor, kind of decision or state', async () => {
  const f = fake();
  const a = api(f);
  await a.setMaintenanceAsset(ASSET, assetBody({ decision_id: D }, FACILITY, null, AFIELDS));
  await a.setMaintenanceAsset(ASSET, assetBody({ decision_id: D }, FACILITY, STAMP, { ...AFIELDS, assetKind: 'equipment' }));
  await a.retireMaintenanceAsset(ASSET, retireAssetBody({ decision_id: D }, STAMP, ' Sold. '));
  await a.maintenanceAssets(null);
  await a.maintenanceAssets(FACILITY);
  await a.getMaintenanceAsset(ASSET);
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `POST /maintenance/assets/${ASSET}`, `POST /maintenance/assets/${ASSET}`, `POST /maintenance/assets/${ASSET}/retire`,
    'GET /maintenance/assets', `GET /maintenance/assets?facility_id=${FACILITY}`, `GET /maintenance/assets/${ASSET}`,
  ]);
  assert.deepEqual(f.sent[0]!.body, {
    decision_id: D, facility_id: FACILITY, asset_kind: 'vehicle', code: 'VAN-01', name: 'Delivery van one',
    plate_number: 'abc 1234', make_model: null, serial_number: null, in_service_on: null, driver_id: null,
    expected_decision_id: null, reason: null,
  });
  const second = f.sent[1]!.body as Record<string, unknown>;
  assert.equal(second['expected_decision_id'], STAMP);
  assert.equal(second['plate_number'], null, 'a plate typed before the kind changed is not sent: only a vehicle has one');
  assert.deepEqual(f.sent[2]!.body, { decision_id: D, expected_decision_id: STAMP, reason: 'Sold.' });
  // A vehicle's driver is sent as chosen; equipment has none, whatever was chosen before the kind changed (0302).
  assert.equal(assetBody({ decision_id: D }, FACILITY, null, { ...AFIELDS, driverId: ADRIVER }).driver_id, ADRIVER);
  assert.equal(assetBody({ decision_id: D }, FACILITY, null, { ...AFIELDS, assetKind: 'equipment', driverId: ADRIVER }).driver_id, null);
  for (const s of f.sent) {
    assert.ok(!keys(s.body).some((k) => ['actor_id', 'person_id', 'kind', 'status', 'maintenance_asset_id'].includes(k)),
      `${s.url} names nothing the path or the token says`);
  }
});

test('a report names its asset only where one was chosen; otherwise it states none', async () => {
  const ids = { decision_id: D, maintenance_job_id: JOB };
  const f = { title: 'x', description: 'y', category: 'vehicle', priority: 'high' };
  assert.equal(reportBody(ids, FACILITY, { ...f, assetId: ASSET }).maintenance_asset_id, ASSET);
  assert.equal(reportBody(ids, FACILITY, { ...f, assetId: '' }).maintenance_asset_id, null);
  assert.equal(reportBody(ids, FACILITY, f).maintenance_asset_id, null);
  // The asset is chosen from those kept where the report is made, never typed.
  assert.match(SCREEN, /api\.maintenanceAssets\(facilityId\)/);
  assert.match(SCREEN, /const body = reportBody\(ids, facilityId, \{ title, description, category, priority, assetId \}\);/);
});

test('an asset\'s code and day are checked as 0104 checks them, before sending', () => {
  const today = '2026-12-17';
  const p = (code: string, inServiceOn = '') => assetProblem({ code, inServiceOn }, today, isDay);
  assert.equal(p('VAN-01'), null);
  assert.equal(p(' van-01 '), null, 'upper-cased and trimmed, as 0104 does');
  assert.equal(p('A'.repeat(32)), null);
  for (const code of ['', '-VAN', 'VAN 01', 'A'.repeat(33), 'VAN_01']) assert.equal(p(code), 'mnt_asset_bad_code', code);
  assert.equal(p('VAN-01', today), null);
  for (const d of ['2026-12-18', '2026-02-30', '17/12/2026']) assert.equal(p('VAN-01', d), 'mnt_asset_bad_in_service', d);
  // 0104's own words.
  assert.ok(ASSETS.includes(`code ~ '${ASSET_CODE.source}'`), 'the console\'s pattern is 0104\'s');
  const kinds = ASSETS.match(/asset_kind in \(([^)]*)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  assert.deepEqual(kinds, [...ASSET_KINDS]);
});

test('a new asset is offered only to the supervisor, at a facility; a change, a move here or a retirement against the stamp read', () => {
  assert.match(ASSET_SCREEN, /if \(!setsNewSchedule\(ctx\.maintenance, facilityId\) \|\| facilityId === null\) return/);
  assert.match(ASSET_SCREEN, /const body = assetBody\(ids, facilityId, null, f\);/, 'a new one states no stamp');
  assert.match(ASSET_SCREEN, /const body = assetBody\(ids, asset\.facility_id, asset\.as_of_decision_id, f\);/,
    'a change keeps its facility and states the stamp read');
  assert.match(ASSET_SCREEN, /const body = assetBody\(ids, here, asset\.as_of_decision_id, \{ \.\.\.fieldsOf\(asset\), reason \}\);/,
    'a move is to the facility worked at, as the asset stands');
  assert.match(ASSET_SCREEN, /const movesHere = changes && ctx\.facilityId !== null && ctx\.facilityId !== asset\.facility_id;/);
  assert.match(ASSET_SCREEN, /const body = retireAssetBody\(ids, asset\.as_of_decision_id, reason\);/);
  assert.match(ASSET_SCREEN, /const changes = ctx\.maintenance\.supervises && asset\.status === 'active';/);
  assert.doesNotMatch(ASSET_SCREEN, /actor_id:|person_id:|kind:/);
  assert.equal([...ASSET_SCREEN.matchAll(/assetHoldsDecision\(seen, ids\.decision_id\), undefined, page\);/g)].length, 3,
    'every form reports to the page, so one in doubt holds the others');
});

test('an asset read after a lost answer is known by its own decision', () => {
  assert.equal(assetHoldsDecision({ history: [{ decision_id: STAMP }, { decision_id: D }] }, D), true);
  assert.equal(assetHoldsDecision({ history: [{ decision_id: STAMP }] }, D), false);
  assert.equal(assetHoldsDecision(null, D), false);
});

test('the asset routes round-trip and belong to the jobs\' door', () => {
  for (const r of [{ screen: 'maintenance_assets' }, { screen: 'maintenance_asset_new' },
    { screen: 'maintenance_asset', maintenanceAssetId: ASSET }] as Route[]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'maintenance');
  }
  assert.equal(parseRoute('#maintenance/assets/VAN-01').screen, 'unknown');
  assert.equal(parseRoute(`#maintenance/assets/${ASSET}/retire`).screen, 'unknown');
});

test('every word the asset screens use, and every 0104 refusal, is in both languages', () => {
  const i18n = read('apps/console/src/i18n.ts');
  const kinds = ASSETS.match(/check \(kind in \(([^)]*)\)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  for (const k of [...kinds.map((x) => `mnt_kind_${x}`), ...ASSET_KINDS.map((x) => `mnt_asset_kind_${x}`),
    'mnt_asset_bad_code', 'mnt_asset_bad_in_service', 'mnt_asset_about', 'mnt_asset_about_none',
    ...[...ASSET_SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
  const owners = new Set(['maintenance_asset_never_deleted', 'maintenance_asset_pkey', 'maintenance_asset_decision_pkey',
    'facility_exists', 'maintenance_job_asset_is_fixed', 'maintenance_job_facility_is_named']);
  const raised = [...new Set([...ASSETS.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 14, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
});

// --- a license's scanned copy (0105, owner answer Q4) ---------------------------------------

test('a copy\'s types, size and count are 0105\'s, read from the migration', () => {
  const types = COPIES.match(/content_type in \(([^)]*)\)\)/)![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  assert.deepEqual([...COPY_TYPES], types);
  assert.ok(COPIES.includes(`octet_length(content) between 1 and ${COPY_MAX_BYTES}`));
  assert.ok(COPIES.includes(`check (seq between 1 and ${COPIES_PER_VERSION})`));
});

test('a copy is what its first bytes say, as 0105 checks them, and is refused before sending otherwise', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  assert.equal(sniffCopyType(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
  assert.equal(sniffCopyType(new TextEncoder().encode('%PDF-1.7')), 'application/pdf');
  assert.equal(sniffCopyType(new TextEncoder().encode('%PDF')), null, 'CONTROL: a cut-off signature is nothing');
  assert.equal(sniffCopyType(new TextEncoder().encode('GIF89a')), null);
  assert.deepEqual(prepareCopy(new Uint8Array(0)), { ok: false, problem: 'empty' });
  assert.deepEqual(prepareCopy(new Uint8Array(COPY_MAX_BYTES + 1)), { ok: false, problem: 'too_large' });
  assert.deepEqual(prepareCopy(new TextEncoder().encode('hello')), { ok: false, problem: 'not_a_scan' });
  const pdf = prepareCopy(new TextEncoder().encode('%PDF-1.7 scan'));
  assert.ok(pdf.ok);
  assert.deepEqual(copyBody({ copy_id: 'c1' }, 'd1', pdf), {
    copy_id: 'c1', expected_decision_id: 'd1', content_type: 'application/pdf', content_base64: btoa('%PDF-1.7 scan'),
  }, 'the stamp read, the type the bytes say; no license, actor or seq');
  assert.equal(copyUrl({ content_type: 'application/pdf', content_base64: 'QQ==' }), 'data:application/pdf;base64,QQ==');
});

test('a copy is offered only to the supervisor, on an active license, while its version holds fewer than three', () => {
  const current = { current: true };
  const earlier = { current: false };
  assert.equal(copyAdmitted(true, 'active', []), true, 'none is needed (Q4)');
  assert.equal(copyAdmitted(true, 'active', [current, current, earlier, earlier, earlier]), true, 'earlier versions do not count');
  assert.equal(copyAdmitted(true, 'active', [current, current, current]), false, 'CONTROL: three is all');
  assert.equal(copyAdmitted(false, 'active', []), false, 'whoever only reads adds nothing');
  assert.equal(copyAdmitted(true, 'retired', []), false, 'a retired license takes none');
  assert.equal(holdsCopy([{ copy_id: 'c1' }], 'c1'), true);
  assert.equal(holdsCopy([{ copy_id: 'c2' }], 'c1'), false, 'a copy is known by its own id');
});

test('every word the copy screen uses, and every 0105 refusal, is in both languages', () => {
  const i18n = read('apps/console/src/i18n.ts');
  for (const k of ['mnt_copy_not_a_scan', 'mnt_copy_too_large', 'mnt_copy_empty',
    ...[...LICENSE_SCREEN.matchAll(/t\(lang, '(mnt_copy_\w+)'/g)].map((m) => m[1]!)]) {
    assert.equal([...i18n.matchAll(new RegExp(`^  ${k}: `, 'gm'))].length, 2, k);
  }
  const owners = new Set(['maintenance_license_copy_pkey', 'maintenance_license_copy_is_kept', 'maintenance_license_copy_is_fixed',
    'maintenance_license_exists', 'maintenance_license_retired_is_final', 'maintenance_license_stale']);
  const raised = [...new Set([...COPIES.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 4, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
});

test('CONTROL: a copy is sent under its license\'s path, and read only when asked for', async () => {
  const f = fake();
  await api(f).addMaintenanceLicenseCopy('l1', { copy_id: 'c1', expected_decision_id: 'd1', content_type: 'application/pdf', content_base64: 'QQ==' });
  await api(f).maintenanceLicenseCopies('l1');
  assert.deepEqual(f.sent.map((x) => [x.method, path(x.url)]), [
    ['POST', '/maintenance/licenses/l1/copies'], ['GET', '/maintenance/licenses/l1/copies'],
  ]);
  assert.deepEqual(keys(f.sent[0]!.body).sort(), ['content_base64', 'content_type', 'copy_id', 'expected_decision_id']);
  assert.doesNotMatch(LICENSE_SCREEN, /setInterval|setTimeout/, 'no copy is read on a timer');
  // A copy moves no stamp on the license, so a reload of the license alone left the new copy unseen
  // and the form offered after three (found in review): its own done reads the list again.
  assert.match(LICENSE_SCREEN, /\}, \[api, onFailure, id, reads\]\);/, 'the copies are read again on their counter');
  assert.match(LICENSE_SCREEN, /onDone=\{\(outcome\) => \{ setReads\(\(n\) => n \+ 1\); onDone\(outcome\); \}\}/,
    'CONTROL: every outcome of an add, a lost one confirmed included, reads the copies again');
});

// --- spare parts (0106, ADR-0114; owner answers Q5 and Q6) -------------------------------

const PARTS = read('supabase/migrations/20261216010600_maintenance_job_parts.sql');
const PACK = '01936f00-0000-7000-8000-000000004225';

test('CONTROL: parts are offered only to the storekeeper AT the job\'s facility, while the job is open', () => {
  for (const state of JOB_STATES) {
    const job = { state, facility_id: FACILITY };
    assert.equal(partsOffered(job, FACILITY, true), state !== 'closed' && state !== 'cancelled', state);
    assert.equal(partsOffered(job, FACILITY, false), false, `${state}: not without stock changes here`);
  }
  assert.equal(partsOffered({ state: 'assigned', facility_id: FACILITY }, null, true), false, 'not organisation-wide');
  assert.equal(partsOffered({ state: 'assigned', facility_id: FACILITY }, '01936f00-0000-7000-8000-000000000403', true), false,
    'not from another facility: 0106 asks the stock right at the job\'s');
  assert.match(PARTS, /'closed', 'cancelled'/, 'the states 0106 refuses are the ones not offered');
  assert.match(SCREEN, /partsOffered\(job, ctx\.facilityId, ctx\.stockWritable\)/, 'the screen asks the stock screens\' own rule');
});

test('CONTROL: parts go as a pack and a quantity per line, every line out, named only by the job\'s path', async () => {
  const built = stockLines('waste', [{ itemUnitId: PACK, quantity: ' 2.5 ', direction: 'in' }]);
  assert.ok(built.ok);
  const body = partsBody({ decision_id: D }, built.value, '  ');
  assert.deepEqual(body, { decision_id: D, lines: [{ item_unit_id: PACK, quantity: '2.5' }], override_reason: null });
  assert.equal(partsBody({ decision_id: D }, built.value, ' Shelf count wrong. ').override_reason, 'Shelf count wrong.');
  const f = fake();
  const a = api(f);
  await a.issueMaintenanceParts(JOB, body);
  await a.maintenanceJobParts(JOB);
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [`POST /maintenance/jobs/${JOB}/parts`, `GET /maintenance/jobs/${JOB}/parts`]);
  assert.deepEqual(keys(f.sent[0]!.body).sort(), ['decision_id', 'item_unit_id', 'lines', 'override_reason', 'quantity']);
  assert.match(SCREEN, /const body = partsBody\(ids, built\.value, ctx\.stockOverride \? override : ''\);\n\s+void w\.run\(\(\) => api\.issueMaintenanceParts\(id, body\)\);/);
});

test('a lost issue is known by its own stock decision among the job\'s parts', () => {
  const part = { stock_decision_id: D, line_no: 1 };
  assert.equal(holdsPart([part], D), true);
  assert.equal(holdsPart([part], JOB), false);
  assert.equal(holdsPart(null, D), false);
});

test('0106\'s refusal is worded in both languages', () => {
  const raised = [...new Set([...PARTS.matchAll(/constraint = '(maintenance_job_part_\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised, ['maintenance_job_part_is_fixed', 'maintenance_job_part_job_is_open']);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: 'maintenance_job_part_job_is_open', detail: null, field: null });
    assert.notEqual(m.text, generic, lang);
  }
});

// --- contractor bills (0107, ADR-0115; owner answers Q2 and Q7) ---------------------------

const BILLS = read('supabase/migrations/20261216010700_maintenance_contractor_bills.sql');
const BILL = '01936f00-0000-7000-8000-0000000fa0a1';
const CONTRACTOR = '01936f00-0000-7000-8000-000000005103';
const BFIELDS = { supplierId: CONTRACTOR, billNumber: ' INV-77 ', billedOn: '2026-12-16', amount: '575.5', workDone: ' New thermostat. ' };

test('a bill is offered to the supervisor on any job not cancelled', () => {
  for (const state of JOB_STATES) {
    assert.equal(billsOffered({ state }, true), state !== 'cancelled', state);
    assert.equal(billsOffered({ state }, false), false, state);
  }
  assert.match(BILLS, /if j\.state = 'cancelled' then/, 'the one state 0107 refuses');
});

test('CONTROL: a bill is checked as 0107 checks it, and its riyals become halalas by their digits', () => {
  const today = '2026-12-17';
  assert.equal(billProblem(BFIELDS, today), null);
  assert.equal(billProblem({ ...BFIELDS, supplierId: '' }, today), 'contractor');
  assert.equal(billProblem({ ...BFIELDS, billNumber: ' -/ ' }, today), 'number');
  assert.equal(billProblem({ ...BFIELDS, billNumber: 'ف١٢' }, today), null, 'an Arabic number has letters and digits');
  assert.equal(billProblem({ ...BFIELDS, billNumber: 'x'.repeat(MAX_BILL_NUMBER + 1) }, today), 'number');
  assert.equal(billProblem({ ...BFIELDS, billedOn: '' }, today), 'day');
  assert.equal(billProblem({ ...BFIELDS, billedOn: '2026-12-18' }, today), 'future');
  for (const amount of ['0', '0.00', '1.234', '1,5', 'abc', '']) assert.equal(billProblem({ ...BFIELDS, amount }, today), 'amount', amount);
  assert.equal(billProblem({ ...BFIELDS, workDone: ' ' }, today), 'work');
  assert.equal(billProblem({ ...BFIELDS, workDone: 'x'.repeat(MAX_WORK_DONE + 1) }, today), 'work');
  assert.match(BILLS, new RegExp(`length\\(btrim\\(bill_number\\)\\) between 1 and ${MAX_BILL_NUMBER}`));
  assert.match(BILLS, new RegExp(`length\\(btrim\\(work_done\\)\\) between 1 and ${MAX_WORK_DONE}`));
  const body = billBody({ bill_id: BILL }, BFIELDS, null);
  assert.deepEqual(body, {
    bill_id: BILL, supplier_id: CONTRACTOR, bill_number: 'INV-77', billed_on: '2026-12-16', amount_minor: 57550,
    work_done: 'New thermostat.', copy_type: null, copy_base64: null,
  });
  assert.equal(billBody({ bill_id: BILL }, { ...BFIELDS, amount: '0.29' }, null).amount_minor, 29, '0.29 riyals is 29 halalas');
  const pdf = billBody({ bill_id: BILL }, BFIELDS, { ok: true, contentType: 'application/pdf', base64: 'JVBERi0=', bytes: 5 });
  assert.deepEqual([pdf.copy_type, pdf.copy_base64], ['application/pdf', 'JVBERi0=']);
});

test('CONTROL: a bill names its job only in the path and no actor; a void names its bill only in the path', async () => {
  const f = fake();
  const a = api(f);
  await a.recordMaintenanceBill(JOB, billBody({ bill_id: BILL }, BFIELDS, null));
  await a.voidMaintenanceBill(BILL, { reason: 'Entered twice.' });
  await a.maintenanceJobBills(JOB);
  await a.maintenanceBillCopy(BILL);
  await a.maintenanceContractors();
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `POST /maintenance/jobs/${JOB}/bills`, `POST /maintenance/bills/${BILL}/void`, `GET /maintenance/jobs/${JOB}/bills`,
    `GET /maintenance/bills/${BILL}/copy`, 'GET /maintenance/contractors',
  ]);
  for (const s of f.sent) assert.doesNotMatch(JSON.stringify(s.body ?? {}), /actor|maintenance_job_id|facility_id|voided/);
  assert.deepEqual(f.sent[1]!.body, { reason: 'Entered twice.' });
});

test('a lost bill or void is known by the job\'s bills read again', () => {
  const row = { bill_id: BILL, voided: false };
  assert.equal(holdsBill([row], BILL), true);
  assert.equal(holdsBill([row], JOB), false);
  assert.equal(holdsVoid([row], BILL), false);
  assert.equal(holdsVoid([{ ...row, voided: true }], BILL), true);
});

test('every constraint 0107 raises for a person to act on is worded in both languages, and its retry keys are not', () => {
  const owners = new Set(['maintenance_job_exists', 'maintenance_contractor_bill_pkey', 'maintenance_contractor_bill_void_pkey',
    'maintenance_bill_is_fixed', 'maintenance_bill_exists']);
  const raised = [...new Set([...BILLS.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => !owners.has(c));
  assert.ok(raised.length >= 8, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /maintenance_contractor_bill(_void)?_pkey:/, 'a native collision is no "already saved"');
});

// --- what maintenance cost (0109, ADR-0117) -----------------------------------------

const costRow = (o: Partial<MaintenanceCost>): MaintenanceCost => ({
  maintenance_job_id: JOB, job_no: '1', facility_id: FACILITY, facility_code: 'WH-001', title: 'Seal', state: 'assigned',
  maintenance_asset_id: null, asset_code: null, asset_name: null, parts_minor: 0, parts_unpriced: false, bills_minor: 0,
  bill_count: 0, total_minor: 0, ...o,
});

test('maintenance costs are read only with read on the jobs and on stock costs, as 0109 asks both', () => {
  const withCosting = (state: string, actions: readonly string[]) => {
    const v = viewer(['read'], []) as unknown as { states: Map<string, string>; permissions: Set<string> };
    v.states.set(STOCK_COSTING, state);
    for (const a of actions) v.permissions.add(`${STOCK_COSTING}:${a}`);
    return v as unknown as Viewer;
  };
  assert.equal(rights(withCosting('pilot', ['read'])).readsCosts, true);
  assert.equal(rights(withCosting('pilot', ['read']), null).readsCosts, true, 'organisation-wide too');
  assert.equal(rights(withCosting('pilot', [])).readsCosts, false, 'CONTROL: the supervisor holds no stock costs');
  assert.equal(rights(withCosting('hidden', ['read'])).readsCosts, false, 'stock costs hidden');
  assert.equal(rights(viewer([], [])).readsCosts, false, 'no jobs read');
});

test('the costs page is its own route, asks a stated period, and names no actor', async () => {
  const r: Route = { screen: 'maintenance_costs' };
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(navIdOf(r), 'maintenance');
  const f = fake();
  await api(f).maintenanceCosts({ facilityId: FACILITY, from: '2026-12-01', to: '2027-01-01' });
  await api(f).maintenanceCosts({ facilityId: null, from: '2026-12-01', to: '2027-01-01' });
  assert.deepEqual(f.sent.map((s) => `${s.method} ${path(s.url)}`), [
    `GET /maintenance/costs?facility_id=${FACILITY}&from=2026-12-01&to=2027-01-01`,
    'GET /maintenance/costs?from=2026-12-01&to=2027-01-01',
  ]);
});

test('CONTROL: costs are added up in BigInt, so sums past 2^53 stay exact, by facility and by asset', () => {
  const big = Number.MAX_SAFE_INTEGER;
  const rows = [
    costRow({ maintenance_job_id: 'a', parts_minor: big, bills_minor: 0, maintenance_asset_id: 'v', asset_code: 'VAN-01', asset_name: 'Van' }),
    costRow({ maintenance_job_id: 'b', parts_minor: 2, bills_minor: 57500, parts_unpriced: true }),
    costRow({ maintenance_job_id: 'c', facility_id: 'br', facility_code: 'BR-001', bills_minor: 11500,
              maintenance_asset_id: 'v', asset_code: 'VAN-01', asset_name: 'Van' }),
  ];
  const sums = costTotals(rows);
  assert.equal(sums.parts, BigInt(big) + 2n);
  assert.equal(sums.total, BigInt(big) + 2n + 57500n + 11500n);
  const byFacility = costGroups(rows, 'facility');
  assert.deepEqual(byFacility.map((g) => [g.code, g.jobs, g.total, g.unpriced]),
    [['WH-001', 2, BigInt(big) + 57502n, true], ['BR-001', 1, 11500n, false]]);
  const byAsset = costGroups(rows, 'asset');
  assert.deepEqual(byAsset.map((g) => [g.key, g.jobs, g.total]), [['v', 2, BigInt(big) + 11500n], ['', 1, 57502n]]);
  assert.equal(byAsset.reduce((n, g) => n + g.total, 0n), sums.total, 'the asset view adds up to the whole');
});

test('the costs page asks on the person\'s doing, never on a timer, reads Riyadh\'s month, and says every word in both languages', () => {
  const page = read('apps/console/src/screens/MaintenanceCosts.tsx');
  assert.doesNotMatch(page, /setInterval|setTimeout/);
  assert.match(page, /monthOf\(new Date\(\)\)/);
  assert.doesNotMatch(page, /parseFloat|Number\(|toFixed/);
  const i18n = read('apps/console/src/i18n.ts');
  for (const key of new Set([...page.matchAll(/'(mnt_costs[a-z_]*)'/g)].map((m) => m[1]!))) {
    assert.equal(i18n.split(`  ${key}: `).length - 1, 2, key);
  }
});

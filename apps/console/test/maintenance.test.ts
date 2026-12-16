import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type MaintenanceJob } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, type Viewer } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  assignBody, decideJobBody, JOB_CATEGORIES, JOB_PRIORITIES, JOB_STATES, jobActions, jobHoldsDecision, MAINTENANCE_JOBS,
  MAINTENANCE_WORK, MAX_DESCRIPTION, MAX_REASON, MAX_RESOLUTION, MAX_TITLE, maintenanceRights, NO_MAINTENANCE_RIGHTS, reportBody,
  statedReason, workBody,
} from '../src/maintenance.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216010000_maintenance_jobs.sql');
const EDGE = read('supabase/functions/_shared/maintenance.ts');
const SCREEN = read('apps/console/src/screens/Maintenance.tsx');
const APP = read('apps/console/src/App.tsx');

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
    category: 'equipment', priority: 'high',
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
  assert.deepEqual(tech, { holdsJobs: false, reports: false, supervises: false, holdsWork: true, works: true });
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
  for (const c of [...messages.matchAll(/^\s+(maintenance_job_\w+): '/gm)].map((m) => m[1]!)) {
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
  assert.equal([...SCREEN.matchAll(/page=\{page\}/g)].length, 3);
});

/**
 * The maintenance function: 0100's four write routes and four reads over HTTP (Wave 8,
 * ADR-0110).
 *
 *   GET   /maintenance/jobs                       erp.maintenance_jobs(), at ?facility_id= or organisation-wide
 *   GET   /maintenance/jobs/mine                  erp.my_maintenance_jobs(): the technician's own
 *   GET   /maintenance/jobs/{maintenance_job_id}  erp.get_maintenance_job()
 *   GET   /maintenance/technicians                erp.maintenance_technicians()
 *   POST  /maintenance/jobs                       erp.report_maintenance_job()
 *   POST  /maintenance/jobs/{id}/assign           erp.assign_maintenance_job()
 *   POST  /maintenance/jobs/{id}/start            erp.work_maintenance_job(), job_started
 *   POST  /maintenance/jobs/{id}/done             erp.work_maintenance_job(), job_done
 *   POST  /maintenance/jobs/{id}/close            erp.decide_maintenance_job(), job_closed
 *   POST  /maintenance/jobs/{id}/reopen           erp.decide_maintenance_job(), job_reopened
 *   POST  /maintenance/jobs/{id}/cancel           erp.decide_maintenance_job(), job_cancelled
 *
 * As ./payment-requests.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor, and no
 *   technician is read as the one acting: on /start and /done the technician is the token.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may report where, who is a technician, which
 *   step follows which: every rule is 0100's, and its refusal comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: seven paths, so no body names a kind or a state, and the job
 *   decided is named only in the path.
 *
 *   A RETRY is 409 already_recorded on maintenance_job_decision_pkey.
 *
 * TWO THINGS OF ITS OWN:
 *
 *   A PROBLEM NAMES WHERE IT IS: a report's facility_id is a uuid, and missing, empty or null
 *   is a 400, never read as organisation-wide.
 *
 *   A DAY IS CALENDAR TEXT, AND A REASON IS STATED: due_on is 'YYYY-MM-DD'; on /assign and
 *   /close the reason is text or null, and missing is a 400, never read as none.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, listLimit, Malformed, noSuchRoute, ok, optionalText, optionalUuid, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { DecideMaintenanceJob } from './maintenance-db.ts';

const DECISIONS: Readonly<Record<string, DecideMaintenanceJob['kind']>> = {
  close: 'job_closed',
  reopen: 'job_reopened',
  cancel: 'job_cancelled',
};

/** A page ends before a job number: decimal text of a positive int8. */
function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

/** A reason stated: text of up to 500 characters, or null; missing is a 400. */
function statedReason(source: Source): string | null {
  if (!('reason' in source)) throw new Malformed('reason');
  return optionalText(source, 'reason', 500);
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q: Source = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path.length === 1 && path[0] === 'technicians') {
    return ok({ technicians: await db.maintenanceTechnicians(actor) });
  }
  if (path[0] !== 'jobs') return noSuchRoute;
  if (path.length === 1 || (path.length === 2 && path[1] === 'mine')) {
    const limit = listLimit(q);
    const state = optionalText(q, 'state', 16);
    const before = beforeSeq(q);
    const jobs = path.length === 1
      ? await db.maintenanceJobs(actor, { facilityId: optionalUuid(q, 'facility_id'), state, beforeSeq: before, limit })
      : await db.myMaintenanceJobs(actor, { state, beforeSeq: before, limit });
    const last = jobs[jobs.length - 1];
    return ok({ jobs, next_before: jobs.length === limit && last !== undefined ? last.job_no : null });
  }
  if (path.length === 2) {
    const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
    return ok({ job: await db.getMaintenanceJob(actor, maintenanceJobId) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'maintenance');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path[0] !== 'jobs') return noSuchRoute;
  if (path.length === 1) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const maintenanceJobId = uuid(b, 'maintenance_job_id');
    await db.reportMaintenanceJob(actor, {
      decisionId, maintenanceJobId, facilityId: uuid(b, 'facility_id'), title: text(b, 'title', 120),
      description: text(b, 'description', 2000), category: text(b, 'category', 16), priority: text(b, 'priority', 16),
    });
    return ok({ decision_id: decisionId, maintenance_job_id: maintenanceJobId });
  }
  if (path.length !== 3 || path[1] === 'mine') return noSuchRoute;
  const step = path[2]!;
  const decided = DECISIONS[step];
  if (decided === undefined && !['assign', 'start', 'done'].includes(step)) return noSuchRoute;
  const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (step === 'assign') {
    await db.assignMaintenanceJob(actor, {
      decisionId, maintenanceJobId, technicianId: uuid(b, 'technician_id'), priority: text(b, 'priority', 16),
      dueOn: day(b, 'due_on'), reason: statedReason(b),
    });
  } else if (step === 'start' || step === 'done') {
    await db.workMaintenanceJob(actor, {
      decisionId, maintenanceJobId, kind: step === 'start' ? 'job_started' : 'job_done',
      resolution: step === 'done' ? text(b, 'resolution', 2000) : null,
    });
  } else {
    await db.decideMaintenanceJob(actor, {
      decisionId, maintenanceJobId, kind: decided!,
      dueOn: decided === 'job_reopened' ? day(b, 'due_on') : null,
      reason: decided === 'job_closed' ? statedReason(b) : text(b, 'reason', 500),
    });
  }
  return ok({ decision_id: decisionId });
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const maintenance = endpoint(['GET', 'POST'], shaped(dispatch));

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
 *   GET   /maintenance/schedules                  erp.maintenance_schedules(), at ?facility_id= or organisation-wide
 *   GET   /maintenance/schedules/{id}             erp.get_maintenance_schedule()
 *   POST  /maintenance/schedules/{id}             erp.set_maintenance_schedule(): made or changed (0102)
 *   POST  /maintenance/schedules/{id}/retire      erp.retire_maintenance_schedule()
 *
 *   GET   /maintenance/licenses                   erp.maintenance_licenses(), at ?facility_id= or organisation-wide
 *   GET   /maintenance/licenses/{id}              erp.get_maintenance_license()
 *   POST  /maintenance/licenses/{id}              erp.set_maintenance_license(): recorded, changed or renewed (0103)
 *   POST  /maintenance/licenses/{id}/retire       erp.retire_maintenance_license()
 *
 *   GET   /maintenance/assets                     erp.maintenance_assets(), at ?facility_id= or organisation-wide
 *   GET   /maintenance/assets/{id}                erp.get_maintenance_asset()
 *   POST  /maintenance/assets/{id}                erp.set_maintenance_asset(): registered, changed or moved (0104)
 *   POST  /maintenance/assets/{id}/retire         erp.retire_maintenance_asset()
 *   GET   /maintenance/asset-drivers              erp.maintenance_asset_drivers(), at ?facility_id= or organisation-wide (0302)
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
 *
 * A SCHEDULE (ADR-0111) is named in its path, made and changed by one route, and names its
 * facility on every set, never null. Its every_days and lead_days are JSON integers, never text
 * or a fraction; next_due is calendar text; expected_decision_id is stated, null only for a
 * schedule not yet made; its reason is stated, null for none. A retirement states the stamp it
 * read and why. A retry is 409 on maintenance_schedule_decision_pkey.
 *
 * A LICENSE (ADR-0112) is the same shape: named in its path, its facility on every set. Its
 * license_number, issuer and issued_on are stated, null where not known; expires_on is calendar
 * text; renew_lead_days a JSON integer. A retry is 409 on maintenance_license_decision_pkey.
 *
 *   GET   /maintenance/licenses/{id}/copies            erp.maintenance_license_copies(): every version's, no bytes
 *   GET   /maintenance/licenses/{id}/copies/{copy_id}  erp.maintenance_license_copy_content(), whole as base64
 *   POST  /maintenance/licenses/{id}/copies            erp.add_maintenance_license_copy() (0105)
 * A SCANNED COPY (owner answer Q4) is optional: one at a time, its copy_id minted by the console,
 * the stamp the page read stated, its type as text and its bytes as standard base64, 1 byte to
 * 2 MiB. Which types are kept, and that the bytes are what the type says, are 0105's to refuse by
 * name. A copy of another license is 404. A retry is 409 on maintenance_license_copy_pkey.
 *
 * AN ASSET (ADR-0113) is the same shape: named in its path, its facility on every set (a move is a
 * set at another). Its plate_number, make_model, serial_number and in_service_on are stated, null
 * where there is none. A report about an asset is POST /maintenance/jobs with maintenance_asset_id
 * a uuid (erp.report_maintenance_job_about_asset()); absent or null, the report is about no asset,
 * as before 0104. A retry is 409 on maintenance_asset_decision_pkey, or the job's.
 *
 *   GET   /maintenance/jobs/{id}/parts            erp.maintenance_job_parts(): for whoever reads the job
 *   POST  /maintenance/jobs/{id}/parts            erp.issue_maintenance_parts() (0106)
 * A SPARE PART (owner answers Q5, Q6; ADR-0114) is ordinary stock, handed over by whoever keeps the
 * job's facility's stock. The job is the path and names the facility, so no body names one; its
 * lines are ./stock.ts's, carrying on only a pack and a quantity as decimal text, since every line
 * goes out; override_reason is 0020's, null for none. A retry is 409 on stock_decision_pkey.
 *
 *   GET   /maintenance/contractors                erp.maintenance_contractors(): active suppliers, for the supervisor
 *   GET   /maintenance/jobs/{id}/bills            erp.maintenance_job_bills(): for whoever reads the job, no bytes
 *   GET   /maintenance/bills/{bill_id}/copy       erp.maintenance_bill_copy(), whole as base64
 *   POST  /maintenance/jobs/{id}/bills            erp.record_maintenance_bill() (0107)
 *   POST  /maintenance/bills/{bill_id}/void       erp.void_maintenance_bill()
 *   GET   /maintenance/costs?from=&to=[&facility_id=]  erp.maintenance_costs() (0109, ADR-0117)
 * A CONTRACTOR'S BILL (owner answers Q2, Q7; ADR-0115) is recorded on its job by the supervisor:
 * its bill_id minted by the console, the job in the path, the contractor a supplier's uuid, the
 * number and what was done as text, billed_on calendar text, amount_minor whole halalas in a JSON
 * integer, never text or a fraction; copy_type and copy_base64 both stated, null for no copy, of 1
 * byte to 2 MiB. A void names the bill in the path and states why. A retry is 409 on
 * maintenance_contractor_bill_pkey or maintenance_contractor_bill_void_pkey.
 *
 * WHAT MAINTENANCE COST (ADR-0117) is read for a period stated as two calendar days, `from` the
 * first and `to` the day after the last, never defaulted, as ./branch-order-reports.ts reads one;
 * a day off the calendar is a 400 naming it. facility_id absent means organisation-wide. Amounts
 * answer as whole halalas in JSON integers.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, listLimit, Malformed, noSuchRoute, ok, optionalText, optionalUuid, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';
import { base64Of } from './branch-orders.ts';
import { DOCUMENT_LIMIT, lines } from './stock.ts';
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

/** A whole number of days, as JSON's number: never text, never a fraction. Its range is 0102's. */
function days(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(field);
  return v;
}

/** The stamp the form read: present, a UUID or null. Absent or empty is malformed, never "none". */
function statedStamp(source: Source): string | null {
  if (!('expected_decision_id' in source)) throw new Malformed('expected_decision_id');
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

/** A field stated: present, and text or null. Missing is a 400, never read as none. */
function statedText(source: Source, field: string, max: number): string | null {
  if (!(field in source)) throw new Malformed(field);
  return optionalText(source, field, max);
}

/** A day stated: present, calendar text or null. Missing is a 400, never read as none. */
function statedDay(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : day(source, field);
}

/** A reason stated: text of up to 500 characters, or null; missing is a 400. */
function statedReason(source: Source): string | null {
  if (!('reason' in source)) throw new Malformed('reason');
  return optionalText(source, 'reason', 500);
}

/** A copy's body: 2 MiB of bytes as base64 is under 2.8 MB, and the rest of the form is small. */
export const COPY_BODY_LIMIT = 3_000_000;
const COPY_MAX_BYTES = 2_097_152;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Standard base64, padded, to bytes: anything else, nothing, or past 2 MiB is malformed. */
export function copyBytes(source: Source, field: string): Uint8Array {
  const v = source[field];
  if (typeof v !== 'string' || v.length === 0 || !BASE64.test(v)) throw new Malformed(field);
  const binary = atob(v);
  if (binary.length === 0 || binary.length > COPY_MAX_BYTES) throw new Malformed(field);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A whole number of halalas, more than nothing, as a JSON number. */
function amountMinor(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Malformed(field);
  return v;
}

/** A bill's copy: its type and bytes both stated, or both null; missing is a 400, never read as none. */
function billCopy(source: Source): { copyType: string | null; copyContent: Uint8Array | null } {
  if (!('copy_type' in source)) throw new Malformed('copy_type');
  if (!('copy_base64' in source)) throw new Malformed('copy_base64');
  if (source['copy_type'] === null && source['copy_base64'] === null) return { copyType: null, copyContent: null };
  return { copyType: text(source, 'copy_type', 32), copyContent: copyBytes(source, 'copy_base64') };
}

/** GET /maintenance/licenses/{id}/copies[/{copy_id}]. A copy is read only under its own license. */
async function readCopies(path: string[], actor: string, deps: Deps): Promise<Reply> {
  const maintenanceLicenseId = uuid({ maintenance_license_id: path[1] }, 'maintenance_license_id');
  if (path.length === 3) {
    return ok({ copies: await deps.db.maintenanceLicenseCopies(actor, maintenanceLicenseId) });
  }
  const copy = await deps.db.maintenanceLicenseCopyContent(actor, uuid({ copy_id: path[3] }, 'copy_id'));
  if (copy.maintenance_license_id !== maintenanceLicenseId) return noSuchRoute;
  return ok({
    copy: { copy_id: copy.copy_id, content_type: copy.content_type, sha256: copy.sha256, content_base64: base64Of(copy.content) },
  });
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q: Source = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path.length === 1 && path[0] === 'technicians') {
    return ok({ technicians: await db.maintenanceTechnicians(actor) });
  }
  if (path.length === 1 && path[0] === 'costs') {
    const period = { facilityId: optionalUuid(q, 'facility_id'), from: day(q, 'from'), to: day(q, 'to') };
    return ok({ costs: await db.maintenanceCosts(actor, period) });
  }
  if (path.length === 1 && path[0] === 'contractors') {
    return ok({ contractors: await db.maintenanceContractors(actor) });
  }
  if (path.length === 3 && path[0] === 'bills' && path[2] === 'copy') {
    const c = await db.maintenanceBillCopy(actor, uuid({ bill_id: path[1] }, 'bill_id'));
    return ok({ copy: { bill_id: c.bill_id, copy_type: c.copy_type, sha256: c.copy_sha256, content_base64: base64Of(c.copy_content) } });
  }
  if (path.length === 1 && path[0] === 'asset-drivers') {
    return ok({ drivers: await db.maintenanceAssetDrivers(actor, optionalUuid(q, 'facility_id')) });
  }
  if (path[0] === 'assets') {
    if (path.length === 1) {
      return ok({ assets: await db.maintenanceAssets(actor, optionalUuid(q, 'facility_id')) });
    }
    if (path.length === 2) {
      const maintenanceAssetId = uuid({ maintenance_asset_id: path[1] }, 'maintenance_asset_id');
      return ok({ asset: await db.getMaintenanceAsset(actor, maintenanceAssetId) });
    }
    return noSuchRoute;
  }
  if (path[0] === 'licenses') {
    if (path.length === 1) {
      return ok({ licenses: await db.maintenanceLicenses(actor, optionalUuid(q, 'facility_id')) });
    }
    if (path.length === 2) {
      const maintenanceLicenseId = uuid({ maintenance_license_id: path[1] }, 'maintenance_license_id');
      return ok({ license: await db.getMaintenanceLicense(actor, maintenanceLicenseId) });
    }
    if ((path.length === 3 || path.length === 4) && path[2] === 'copies') return readCopies(path, actor, deps);
    return noSuchRoute;
  }
  if (path[0] === 'schedules') {
    if (path.length === 1) {
      return ok({ schedules: await db.maintenanceSchedules(actor, optionalUuid(q, 'facility_id')) });
    }
    if (path.length === 2) {
      const maintenanceScheduleId = uuid({ maintenance_schedule_id: path[1] }, 'maintenance_schedule_id');
      return ok({ schedule: await db.getMaintenanceSchedule(actor, maintenanceScheduleId) });
    }
    return noSuchRoute;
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
  if (path.length === 3 && path[2] === 'parts' && path[1] !== 'mine') {
    const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
    return ok({ parts: await db.maintenanceJobParts(actor, maintenanceJobId) });
  }
  if (path.length === 3 && path[2] === 'bills' && path[1] !== 'mine') {
    const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
    return ok({ bills: await db.maintenanceJobBills(actor, maintenanceJobId) });
  }
  return noSuchRoute;
}

/** POST /maintenance/schedules/{id} sets; /retire retires. The schedule is the path. */
async function schedule(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length !== 2 && !(path.length === 3 && path[2] === 'retire')) return noSuchRoute;
  const maintenanceScheduleId = uuid({ maintenance_schedule_id: path[1] }, 'maintenance_schedule_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (path.length === 3) {
    await deps.db.retireMaintenanceSchedule(actor, {
      decisionId, maintenanceScheduleId, expectedDecisionId: uuid(b, 'expected_decision_id'), reason: text(b, 'reason', 500),
    });
  } else {
    await deps.db.setMaintenanceSchedule(actor, {
      decisionId, maintenanceScheduleId, facilityId: uuid(b, 'facility_id'), title: text(b, 'title', 120),
      description: text(b, 'description', 2000), category: text(b, 'category', 16), priority: text(b, 'priority', 16),
      everyDays: days(b, 'every_days'), leadDays: days(b, 'lead_days'), nextDue: day(b, 'next_due'),
      expectedDecisionId: statedStamp(b), reason: statedReason(b),
    });
  }
  return ok({ decision_id: decisionId, maintenance_schedule_id: maintenanceScheduleId });
}

/** POST /maintenance/licenses/{id} sets; /retire retires. The license is the path. */
async function license(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length === 3 && path[2] === 'copies') {
    const maintenanceLicenseId = uuid({ maintenance_license_id: path[1] }, 'maintenance_license_id');
    const b = await form(request, COPY_BODY_LIMIT);
    const copyId = uuid(b, 'copy_id');
    await deps.db.addMaintenanceLicenseCopy(actor, {
      copyId, maintenanceLicenseId, expectedDecisionId: uuid(b, 'expected_decision_id'),
      contentType: text(b, 'content_type', 32), content: copyBytes(b, 'content_base64'),
    });
    return ok({ copy_id: copyId, maintenance_license_id: maintenanceLicenseId });
  }
  if (path.length !== 2 && !(path.length === 3 && path[2] === 'retire')) return noSuchRoute;
  const maintenanceLicenseId = uuid({ maintenance_license_id: path[1] }, 'maintenance_license_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (path.length === 3) {
    await deps.db.retireMaintenanceLicense(actor, {
      decisionId, maintenanceLicenseId, expectedDecisionId: uuid(b, 'expected_decision_id'), reason: text(b, 'reason', 500),
    });
  } else {
    await deps.db.setMaintenanceLicense(actor, {
      decisionId, maintenanceLicenseId, facilityId: uuid(b, 'facility_id'), licenseKind: text(b, 'license_kind', 16),
      title: text(b, 'title', 120), licenseNumber: statedText(b, 'license_number', 64), issuer: statedText(b, 'issuer', 120),
      issuedOn: statedDay(b, 'issued_on'), expiresOn: day(b, 'expires_on'), renewLeadDays: days(b, 'renew_lead_days'),
      expectedDecisionId: statedStamp(b), reason: statedReason(b),
    });
  }
  return ok({ decision_id: decisionId, maintenance_license_id: maintenanceLicenseId });
}

/** A vehicle's driver (0302): a uuid, or null for none; absent or empty is malformed, never read as none. */
function statedDriver(source: Source): string | null {
  if (!Object.hasOwn(source, 'driver_id')) throw new Malformed('driver_id');
  return source['driver_id'] === null ? null : uuid(source, 'driver_id');
}

/** POST /maintenance/assets/{id} sets; /retire retires. The asset is the path. */
async function asset(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length !== 2 && !(path.length === 3 && path[2] === 'retire')) return noSuchRoute;
  const maintenanceAssetId = uuid({ maintenance_asset_id: path[1] }, 'maintenance_asset_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (path.length === 3) {
    await deps.db.retireMaintenanceAsset(actor, {
      decisionId, maintenanceAssetId, expectedDecisionId: uuid(b, 'expected_decision_id'), reason: text(b, 'reason', 500),
    });
  } else {
    await deps.db.setMaintenanceAsset(actor, {
      decisionId, maintenanceAssetId, facilityId: uuid(b, 'facility_id'), assetKind: text(b, 'asset_kind', 16),
      code: text(b, 'code', 32), name: text(b, 'name', 120), plateNumber: statedText(b, 'plate_number', 20),
      makeModel: statedText(b, 'make_model', 120), serialNumber: statedText(b, 'serial_number', 64),
      inServiceOn: statedDay(b, 'in_service_on'), driverId: statedDriver(b), expectedDecisionId: statedStamp(b),
      reason: statedReason(b),
    });
  }
  return ok({ decision_id: decisionId, maintenance_asset_id: maintenanceAssetId });
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'maintenance');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path[0] === 'schedules') return schedule(request, path, actor, deps);
  if (path[0] === 'licenses') return license(request, path, actor, deps);
  if (path[0] === 'assets') return asset(request, path, actor, deps);
  if (path[0] === 'bills') {
    if (path.length !== 3 || path[2] !== 'void') return noSuchRoute;
    const billId = uuid({ bill_id: path[1] }, 'bill_id');
    const b = await form(request);
    await db.voidMaintenanceBill(actor, { billId, reason: text(b, 'reason', 500) });
    return ok({ bill_id: billId });
  }
  if (path[0] !== 'jobs') return noSuchRoute;
  if (path.length === 3 && path[2] === 'bills' && path[1] !== 'mine') {
    const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
    const b = await form(request, COPY_BODY_LIMIT);
    const billId = uuid(b, 'bill_id');
    await db.recordMaintenanceBill(actor, {
      billId, maintenanceJobId, supplierId: uuid(b, 'supplier_id'), billNumber: text(b, 'bill_number', 64),
      billedOn: day(b, 'billed_on'), amountMinor: amountMinor(b, 'amount_minor'), workDone: text(b, 'work_done', 2000),
      ...billCopy(b),
    });
    return ok({ bill_id: billId, maintenance_job_id: maintenanceJobId });
  }
  if (path.length === 1) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const maintenanceJobId = uuid(b, 'maintenance_job_id');
    const report = {
      decisionId, maintenanceJobId, facilityId: uuid(b, 'facility_id'), title: text(b, 'title', 120),
      description: text(b, 'description', 2000), category: text(b, 'category', 16), priority: text(b, 'priority', 16),
    };
    const maintenanceAssetId = optionalUuid(b, 'maintenance_asset_id');
    if (maintenanceAssetId === null) await db.reportMaintenanceJob(actor, report);
    else await db.reportMaintenanceJobAboutAsset(actor, { ...report, maintenanceAssetId });
    return ok({ decision_id: decisionId, maintenance_job_id: maintenanceJobId });
  }
  if (path.length !== 3 || path[1] === 'mine') return noSuchRoute;
  const step = path[2]!;
  const decided = DECISIONS[step];
  if (decided === undefined && !['assign', 'start', 'done', 'parts'].includes(step)) return noSuchRoute;
  const maintenanceJobId = uuid({ maintenance_job_id: path[1] }, 'maintenance_job_id');
  // Parts are a stock document of up to 500 lines, read with stock's own limit (found in review).
  const b = await form(request, step === 'parts' ? DOCUMENT_LIMIT : undefined);
  const decisionId = uuid(b, 'decision_id');
  if (step === 'parts') {
    await db.issueMaintenanceParts(actor, {
      decisionId, maintenanceJobId,
      lines: lines(b).map((l) => ({ item_unit_id: l.item_unit_id, quantity: l.quantity })),
      overrideReason: optionalText(b, 'override_reason', 500),
    });
  } else if (step === 'assign') {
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

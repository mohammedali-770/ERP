/**
 * The maintenance screens' logic (Wave 8, ADR-0110), kept out of .tsx so
 * test/maintenance.test.ts can read it.
 *
 * TWO DOORS. "Maintenance jobs" is maintenance.jobs: read the jobs where the person works, or
 * organisation-wide; report a problem AT the facility worked at (0100 refuses a report with no
 * facility); and, holding approve, give a job out, close it, send it back or cancel it. "My jobs"
 * is maintenance.work, the technician's: only the jobs given to them, started and marked done.
 *
 * Nothing here decides who may: every rule is 0100's. These only keep the console from offering
 * what 0100 would refuse — approve and work where the capability admits new work, a report only
 * at a facility, close never to whoever marked the job done.
 *
 * A DAY IS CALENDAR TEXT, Riyadh's: a due day is typed as 'YYYY-MM-DD' and sent as typed.
 *
 * Requirements: AST-004 · AST-005 · EMP-009 · PRG-014
 */
import type {
  MaintenanceCost,
  AssignMaintenanceJobInput, DecideMaintenanceJobInput, MaintenanceAsset, MaintenanceJob, MaintenanceLicense,
  MaintenanceSchedule, ReportMaintenanceJobInput, RetireMaintenanceAssetInput, RetireMaintenanceLicenseInput,
  SetMaintenanceAssetInput, RetireMaintenanceScheduleInput, SetMaintenanceLicenseInput,
  SetMaintenanceScheduleInput, WorkMaintenanceJobInput,
  AddMaintenanceLicenseCopyInput, MaintenanceLicenseCopyRow, IssueMaintenancePartsInput, MaintenanceJobPart, StockLineInput, MaintenanceBill, RecordMaintenanceBillInput,
} from './api.ts';
import { amountInput } from './cash-purchases.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';

/** The two capabilities (0100). */
export const MAINTENANCE_JOBS = 'maintenance.jobs';
export const MAINTENANCE_WORK = 'maintenance.work';

/** 0100's kinds of problem (maintenance_job_category_is_known), in its order. */
export const JOB_CATEGORIES = ['equipment', 'refrigeration', 'electrical', 'plumbing', 'building', 'it', 'vehicle', 'other'] as const;

/** 0100's priorities (maintenance_job_priority_is_known), lowest first. */
export const JOB_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

/** 0100's states, in its order. */
export const JOB_STATES = ['reported', 'assigned', 'in_progress', 'done', 'closed', 'cancelled'] as const;
export type JobState = (typeof JOB_STATES)[number];

/** What a job page offers: the supervisor's four, and the technician's two. */
export type JobAction = 'assign' | 'close' | 'reopen' | 'cancel' | 'start' | 'done';

/** 0100's lengths. */
export const MAX_TITLE = 120;
export const MAX_DESCRIPTION = 2000;
export const MAX_RESOLUTION = 2000;
export const MAX_REASON = 500;

/** The lists' page (0100 answers 1 to 500). */
export const JOB_PAGE = 100;

// --- rights --------------------------------------------------------------------

export interface MaintenanceRights {
  /** Holds read on the jobs (the menu shows "Maintenance jobs"). */
  readonly holdsJobs: boolean;
  /** Reports a problem: write, where the capability admits new work, AT a facility. */
  readonly reports: boolean;
  /** Gives jobs out, closes, sends back and cancels: approve, where the capability admits new work. */
  readonly supervises: boolean;
  /** Holds read on their own work (the menu shows "My jobs"). */
  readonly holdsWork: boolean;
  /** Starts and marks done the jobs given to them: write on maintenance.work, where it admits new work. */
  readonly works: boolean;
  /** Reads what maintenance cost (0109): read on the jobs and on stock costs, as 0109 asks both. */
  readonly readsCosts: boolean;
}

export const NO_MAINTENANCE_RIGHTS: MaintenanceRights = {
  holdsJobs: false, reports: false, supervises: false, holdsWork: false, works: false, readsCosts: false,
};

/** 0033's right, which 0109 asks beside the jobs' own. */
export const STOCK_COSTING = 'inventory.costing';

function admits(viewer: Viewer, capability: string, action: 'write' | 'approve'): boolean {
  const state = stateOf(viewer, capability);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, capability, action);
}

/** What the person may do, by the menu entries' own checks. A report needs a facility worked at. */
export function maintenanceRights(facilityId: string | null, viewer: Viewer, entries: { jobs: NavItem; work: NavItem },
                                  visible: (i: NavItem, v: Viewer) => boolean): MaintenanceRights {
  const holdsJobs = visible(entries.jobs, viewer);
  const holdsWork = visible(entries.work, viewer);
  return {
    holdsJobs,
    reports: holdsJobs && facilityId !== null && admits(viewer, MAINTENANCE_JOBS, 'write'),
    supervises: holdsJobs && admits(viewer, MAINTENANCE_JOBS, 'approve'),
    holdsWork,
    works: holdsWork && admits(viewer, MAINTENANCE_WORK, 'write'),
    readsCosts: holdsJobs && stateOf(viewer, STOCK_COSTING) !== 'hidden' && holds(viewer, STOCK_COSTING, 'read'),
  };
}

/**
 * What is offered on one job, as 0100 takes it: give out while reported, assigned or in
 * progress; close or send back once done, close never to whoever marked it done; cancel before
 * it is done; start once given out, done while in hand — only to the technician it is given to.
 */
export function jobActions(job: Pick<MaintenanceJob, 'state' | 'technician_id' | 'done_by'>, personId: string,
                           rights: MaintenanceRights): readonly JobAction[] {
  const out: JobAction[] = [];
  const mine = rights.works && job.technician_id === personId;
  if (mine && job.state === 'assigned') out.push('start');
  if (mine && (job.state === 'assigned' || job.state === 'in_progress')) out.push('done');
  if (rights.supervises) {
    if (job.state === 'reported' || job.state === 'assigned' || job.state === 'in_progress') out.push('assign');
    if (job.state === 'done' && job.done_by !== personId) out.push('close');
    if (job.state === 'done') out.push('reopen');
    if (job.state === 'reported' || job.state === 'assigned' || job.state === 'in_progress') out.push('cancel');
  }
  return out;
}

// --- bodies ---------------------------------------------------------------------

/** A report: its ids minted when the form opened, AT the facility worked at, trimmed. */
export function reportBody(ids: { decision_id: string; maintenance_job_id: string }, facilityId: string, f: {
  title: string; description: string; category: string; priority: string; assetId?: string;
}): ReportMaintenanceJobInput {
  return {
    decision_id: ids.decision_id,
    maintenance_job_id: ids.maintenance_job_id,
    facility_id: facilityId,
    title: f.title.trim(),
    description: f.description.trim(),
    category: f.category,
    priority: f.priority,
    // Stated, null for none (0104): the asset chosen from those kept here, never typed.
    maintenance_asset_id: f.assetId === undefined || f.assetId === '' ? null : f.assetId,
  };
}

/** A reason stated: what was typed, or null for none — never left out (the edge's step 2 addendum). */
export function statedReason(raw: string): string | null {
  const r = raw.trim();
  return r === '' ? null : r;
}

/** A job given out: the job is the path, never here. */
export function assignBody(ids: { decision_id: string }, f: {
  technicianId: string; priority: string; dueOn: string; reason: string;
}): AssignMaintenanceJobInput {
  return {
    decision_id: ids.decision_id, technician_id: f.technicianId, priority: f.priority, due_on: f.dueOn.trim(),
    reason: statedReason(f.reason),
  };
}

/** Start or done: the technician is the token, never named; only done says what was done. */
export function workBody(ids: { decision_id: string }, step: 'start' | 'done', resolution: string): WorkMaintenanceJobInput {
  return step === 'done' ? { decision_id: ids.decision_id, resolution: resolution.trim() } : { decision_id: ids.decision_id };
}

/** Close, send back or cancel: a close's reason may be none; a send-back states its new day. */
export function decideJobBody(ids: { decision_id: string }, step: 'close' | 'reopen' | 'cancel', f: {
  dueOn: string; reason: string;
}): DecideMaintenanceJobInput {
  if (step === 'close') return { decision_id: ids.decision_id, reason: statedReason(f.reason) };
  if (step === 'reopen') return { decision_id: ids.decision_id, due_on: f.dueOn.trim(), reason: f.reason.trim() };
  return { decision_id: ids.decision_id, reason: f.reason.trim() };
}

/** Whether a job read after a lost answer holds the decision in doubt. */
export function jobHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as MaintenanceJob | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

// --- preventive schedules (0102, ADR-0111) ----------------------------------------------

/**
 * A schedule is the supervisor's: made AT the facility worked at, since 0102 keeps it there for
 * good, and changed or retired wherever the supervisor reads it. A due schedule raises its job
 * when maintenance is read (the owner's answer, 2026-12-17): nothing here raises anything.
 */

/** 0102's bounds: every_days 1 to 3660, lead_days 0 to 365 and fewer than every_days. */
export const MAX_EVERY_DAYS = 3660;
export const MAX_LEAD_DAYS = 365;

/** Whole days as typed: digits only, no sign, no fraction, no exponent. */
const WHOLE = /^\d{1,4}$/;

export interface ScheduleFields {
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
  readonly everyDays: string;
  readonly leadDays: string;
  readonly nextDue: string;
  readonly reason: string;
}

export type ScheduleProblem = 'mnt_sched_bad_every' | 'mnt_sched_bad_lead' | 'mnt_sched_bad_next_due' | null;

/** What 0102 would refuse in the numbers and the day, said before sending. `today` is Riyadh's. */
export function scheduleProblem(f: Pick<ScheduleFields, 'everyDays' | 'leadDays' | 'nextDue'>, today: string,
                                isDay: (s: string) => boolean): ScheduleProblem {
  const every = f.everyDays.trim();
  const lead = f.leadDays.trim();
  if (!WHOLE.test(every) || Number(every) < 1 || Number(every) > MAX_EVERY_DAYS) return 'mnt_sched_bad_every';
  if (!WHOLE.test(lead) || Number(lead) > MAX_LEAD_DAYS || Number(lead) >= Number(every)) return 'mnt_sched_bad_lead';
  const due = f.nextDue.trim();
  // Calendar text compares as the calendar does.
  if (!isDay(due) || due < today) return 'mnt_sched_bad_next_due';
  return null;
}

/**
 * A schedule set: its ids minted when the form opened; the facility it is kept at (worked at
 * for a new one, its own for a change); the stamp read, null for a new one; whole days as JSON
 * integers; a reason or null.
 */
export function scheduleBody(ids: { decision_id: string }, facilityId: string, expected: string | null,
                             f: ScheduleFields): SetMaintenanceScheduleInput {
  return {
    decision_id: ids.decision_id,
    facility_id: facilityId,
    title: f.title.trim(),
    description: f.description.trim(),
    category: f.category,
    priority: f.priority,
    every_days: Number(f.everyDays.trim()),
    lead_days: Number(f.leadDays.trim()),
    next_due: f.nextDue.trim(),
    expected_decision_id: expected,
    reason: statedReason(f.reason),
  };
}

/** A schedule retired, against the stamp read, saying why. */
export function retireScheduleBody(ids: { decision_id: string }, expected: string, reason: string): RetireMaintenanceScheduleInput {
  return { decision_id: ids.decision_id, expected_decision_id: expected, reason: reason.trim() };
}

/** Whether a schedule read after a lost answer holds the decision in doubt. */
export function scheduleHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as MaintenanceSchedule | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

/** A new schedule is offered to whoever supervises, AT a facility: 0102 keeps it there for good. */
export function setsNewSchedule(rights: MaintenanceRights, facilityId: string | null): boolean {
  return rights.supervises && facilityId !== null;
}

// --- licenses and documents (0103, ADR-0112) -------------------------------------------------

/** 0103's kinds of license (maintenance_license_kind_is_known), in its order. */
export const LICENSE_KINDS = ['trade', 'municipality', 'civil_defence', 'health', 'insurance', 'other'] as const;

/** 0103's bounds. */
export const MAX_LICENSE_NUMBER = 64;
export const MAX_ISSUER = 120;
export const MAX_RENEW_LEAD_DAYS = 365;

export interface LicenseFields {
  readonly licenseKind: string;
  readonly title: string;
  readonly licenseNumber: string;
  readonly issuer: string;
  /** Empty for not known. */
  readonly issuedOn: string;
  readonly expiresOn: string;
  readonly renewLeadDays: string;
  readonly reason: string;
}

export type LicenseProblem = 'mnt_lic_bad_lead' | 'mnt_lic_bad_expires' | 'mnt_lic_bad_issued' | null;

/** What 0103 would refuse in the days, said before sending. `today` is Riyadh's. A license already run out may be recorded. */
export function licenseProblem(f: Pick<LicenseFields, 'issuedOn' | 'expiresOn' | 'renewLeadDays'>, today: string,
                               isDay: (s: string) => boolean): LicenseProblem {
  const lead = f.renewLeadDays.trim();
  if (!/^\d{1,3}$/.test(lead) || Number(lead) > MAX_RENEW_LEAD_DAYS) return 'mnt_lic_bad_lead';
  const expires = f.expiresOn.trim();
  if (!isDay(expires)) return 'mnt_lic_bad_expires';
  const issued = f.issuedOn.trim();
  if (issued !== '' && (!isDay(issued) || issued > expires || issued > today)) return 'mnt_lic_bad_issued';
  return null;
}

/** Text that may be none: what was typed, trimmed, or null — never left out (the edge's addendum). */
function statedOrNull(raw: string): string | null {
  const v = raw.trim();
  return v === '' ? null : v;
}

/** A license set: the facility it is kept at, the stamp read (null for a new one), days as typed. */
export function licenseBody(ids: { decision_id: string }, facilityId: string, expected: string | null,
                            f: LicenseFields): SetMaintenanceLicenseInput {
  return {
    decision_id: ids.decision_id,
    facility_id: facilityId,
    license_kind: f.licenseKind,
    title: f.title.trim(),
    license_number: statedOrNull(f.licenseNumber),
    issuer: statedOrNull(f.issuer),
    issued_on: statedOrNull(f.issuedOn),
    expires_on: f.expiresOn.trim(),
    renew_lead_days: Number(f.renewLeadDays.trim()),
    expected_decision_id: expected,
    reason: statedReason(f.reason),
  };
}

/** A license retired, against the stamp read, saying why. */
export function retireLicenseBody(ids: { decision_id: string }, expected: string, reason: string): RetireMaintenanceLicenseInput {
  return { decision_id: ids.decision_id, expected_decision_id: expected, reason: reason.trim() };
}

/** Whether a license read after a lost answer holds the decision in doubt. */
export function licenseHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as MaintenanceLicense | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

// --- vehicles and equipment (0104, ADR-0113) -------------------------------------------------

/** 0104's kinds of asset (maintenance_asset_kind_is_known), in its order. */
export const ASSET_KINDS = ['vehicle', 'equipment'] as const;

/** 0104's bounds and its code pattern. */
export const MAX_ASSET_CODE = 32;
export const MAX_ASSET_NAME = 120;
export const MAX_PLATE = 20;
export const MAX_MAKE_MODEL = 120;
export const MAX_SERIAL = 64;
export const ASSET_CODE = /^[A-Z0-9][A-Z0-9-]{0,31}$/;

export interface AssetFields {
  readonly assetKind: string;
  readonly code: string;
  readonly name: string;
  /** A vehicle's only; empty for none. */
  readonly plateNumber: string;
  readonly makeModel: string;
  readonly serialNumber: string;
  /** Empty for not known. */
  readonly inServiceOn: string;
  /** A vehicle's usual driver, by id; empty for none (0302). */
  readonly driverId: string;
  readonly reason: string;
}

export type AssetProblem = 'mnt_asset_bad_code' | 'mnt_asset_bad_in_service' | null;

/** What 0104 would refuse in the code and the day, said before sending. `today` is Riyadh's. */
export function assetProblem(f: Pick<AssetFields, 'code' | 'inServiceOn'>, today: string,
                             isDay: (s: string) => boolean): AssetProblem {
  if (!ASSET_CODE.test(f.code.trim().toUpperCase())) return 'mnt_asset_bad_code';
  const day = f.inServiceOn.trim();
  if (day !== '' && (!isDay(day) || day > today)) return 'mnt_asset_bad_in_service';
  return null;
}

/** An asset set: where it is kept (another than before is a move), the stamp read, null where none. */
export function assetBody(ids: { decision_id: string }, facilityId: string, expected: string | null,
                          f: AssetFields): SetMaintenanceAssetInput {
  return {
    decision_id: ids.decision_id,
    facility_id: facilityId,
    asset_kind: f.assetKind,
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    // Only a vehicle has a plate (0104): one typed before the kind changed is not sent.
    plate_number: f.assetKind === 'vehicle' ? statedOrNull(f.plateNumber) : null,
    make_model: statedOrNull(f.makeModel),
    serial_number: statedOrNull(f.serialNumber),
    in_service_on: statedOrNull(f.inServiceOn),
    // Only a vehicle has a driver (0302): one chosen before the kind changed is not sent.
    driver_id: f.assetKind === 'vehicle' && f.driverId !== '' ? f.driverId : null,
    expected_decision_id: expected,
    reason: statedReason(f.reason),
  };
}

/** An asset retired, against the stamp read, saying why. */
export function retireAssetBody(ids: { decision_id: string }, expected: string, reason: string): RetireMaintenanceAssetInput {
  return { decision_id: ids.decision_id, expected_decision_id: expected, reason: reason.trim() };
}

/** Whether an asset read after a lost answer holds the decision in doubt. */
export function assetHoldsDecision(seen: unknown, decisionId: string): boolean {
  return ((seen as MaintenanceAsset | null)?.history ?? []).some((h) => h.decision_id === decisionId);
}

// --- a license's scanned copy (0105, owner answer Q4) ---------------------------------------

/** 0105's types, size cap and count per version, which the test reads from the migration. */
export const COPY_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const COPY_MAX_BYTES = 2097152;
export const COPIES_PER_VERSION = 3;

/** What a file's first bytes say it is, as 0105 checks them; null for anything else. */
export function sniffCopyType(bytes: Uint8Array): (typeof COPY_TYPES)[number] | null {
  const at = (i: number, ...b: number[]) => bytes.length >= i + b.length && b.every((x, k) => bytes[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  return null;
}

/** A copy ready to send, or why it cannot be. */
export type PreparedCopy =
  | { readonly ok: true; readonly contentType: string; readonly base64: string; readonly bytes: number }
  | { readonly ok: false; readonly problem: 'not_a_scan' | 'too_large' | 'empty' };

/** The bytes to send (a photo already shrunk by the screen, a PDF as scanned), checked as 0105 will. */
export function prepareCopy(bytes: Uint8Array): PreparedCopy {
  if (bytes.length === 0) return { ok: false, problem: 'empty' };
  if (bytes.length > COPY_MAX_BYTES) return { ok: false, problem: 'too_large' };
  const contentType = sniffCopyType(bytes);
  if (contentType === null) return { ok: false, problem: 'not_a_scan' };
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { ok: true, contentType, base64: btoa(binary), bytes: bytes.length };
}

/** Whether a copy may be added from here: the supervisor, an active license, fewer than three on the version in force. */
export function copyAdmitted(supervises: boolean, status: string, copies: readonly Pick<MaintenanceLicenseCopyRow, 'current'>[]): boolean {
  return supervises && status === 'active' && copies.filter((c) => c.current).length < COPIES_PER_VERSION;
}

/** The request: the copy's id is the form's, the stamp the one the license page read. */
export function copyBody(ids: { copy_id: string }, expected: string, copy: Extract<PreparedCopy, { ok: true }>): AddMaintenanceLicenseCopyInput {
  return { copy_id: ids.copy_id, expected_decision_id: expected, content_type: copy.contentType, content_base64: copy.base64 };
}

/** Whether the copies read after a lost answer hold the copy in doubt: a copy is known by its own id. */
export function holdsCopy(seen: unknown, copyId: string): boolean {
  return ((seen as readonly MaintenanceLicenseCopyRow[] | null) ?? []).some((c) => c.copy_id === copyId);
}

/** A copy to open: a data URL of the type the database checked, never one the file claimed. */
export function copyUrl(c: { content_type: string; content_base64: string }): string {
  return `data:${c.content_type};base64,${c.content_base64}`;
}

// --- spare parts (0106, ADR-0114; owner answers Q5 and Q6) ---------------------------------------

/**
 * Parts are offered to the storekeeper (owner answer Q6): whoever may change stock AT the facility
 * worked at — the stock screens' own rule, which reads the stock right there, branch stock
 * included — and only on a job of that same facility, while it is still open. A job opened from
 * another facility, or organisation-wide, offers none: 0106 asks the stock right at the job's
 * facility, and the console never switches facility for it.
 */
export function partsOffered(job: Pick<MaintenanceJob, 'state' | 'facility_id'>, facilityId: string | null,
                             stockWritable: boolean): boolean {
  return stockWritable && facilityId !== null && facilityId === job.facility_id
    && job.state !== 'closed' && job.state !== 'cancelled';
}

/**
 * Parts handed over: the lines as stock.ts's stockLines() built them, carrying on only a pack and
 * a quantity, since 0106 takes every line out; an override reason only where one was typed.
 */
export function partsBody(ids: { decision_id: string }, lines: readonly StockLineInput[], overrideReason: string):
  IssueMaintenancePartsInput {
  const override = overrideReason.trim();
  return {
    decision_id: ids.decision_id,
    lines: lines.map((l) => ({ item_unit_id: l.item_unit_id, quantity: l.quantity })),
    override_reason: override === '' ? null : override,
  };
}

/** Whether a lost issue was recorded: its own stock decision is among the job's parts. */
export function holdsPart(seen: unknown, decisionId: string): boolean {
  return ((seen as readonly MaintenanceJobPart[] | null) ?? []).some((p) => p.stock_decision_id === decisionId);
}

// --- contractor bills (0107, ADR-0115; owner answers Q2 and Q7) ------------------------------------

/** 0107's lengths. */
export const MAX_BILL_NUMBER = 64;
export const MAX_WORK_DONE = 2000;

/** A bill is recorded by the supervisor, on any job not cancelled: a bill often arrives after the close. */
export function billsOffered(job: Pick<MaintenanceJob, 'state'>, supervises: boolean): boolean {
  return supervises && job.state !== 'cancelled';
}

export type BillProblem = 'contractor' | 'number' | 'day' | 'future' | 'amount' | 'work';

/**
 * A bill as typed, checked as 0107 will check it: a contractor chosen, a number with a letter or a
 * digit, a calendar day not after Riyadh's today, an amount in riyals read into whole halalas by its
 * digits, and what was done. `today` is the console's Riyadh day.
 */
export function billProblem(f: { supplierId: string; billNumber: string; billedOn: string; amount: string; workDone: string },
                            today: string): BillProblem | null {
  if (f.supplierId === '') return 'contractor';
  const n = f.billNumber.trim();
  if (n.length === 0 || [...n].length > MAX_BILL_NUMBER || !/[\p{L}\p{N}]/u.test(n)) return 'number';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.billedOn) || Number.isNaN(Date.parse(`${f.billedOn}T00:00:00Z`))) return 'day';
  if (f.billedOn > today) return 'future';
  const a = amountInput(f.amount);
  if (!a.ok || a.value < 1) return 'amount';
  const w = f.workDone.trim();
  if (w.length === 0 || [...w].length > MAX_WORK_DONE) return 'work';
  return null;
}

/** A bill to send, once billProblem() is null; a copy only where one was chosen and passed. */
export function billBody(ids: { bill_id: string }, f: {
  supplierId: string; billNumber: string; billedOn: string; amount: string; workDone: string;
}, copy: Extract<PreparedCopy, { ok: true }> | null): RecordMaintenanceBillInput {
  const a = amountInput(f.amount);
  if (!a.ok) throw new Error('billBody before billProblem');
  return {
    bill_id: ids.bill_id,
    supplier_id: f.supplierId,
    bill_number: f.billNumber.trim(),
    billed_on: f.billedOn,
    amount_minor: a.value,
    work_done: f.workDone.trim(),
    copy_type: copy === null ? null : copy.contentType,
    copy_base64: copy === null ? null : copy.base64,
  };
}

/** Whether a lost bill was recorded: it is among the job's bills by its own id. */
export function holdsBill(seen: unknown, billId: string): boolean {
  return ((seen as readonly MaintenanceBill[] | null) ?? []).some((b) => b.bill_id === billId);
}

/** Whether a lost void was recorded: the bill reads as voided. */
export function holdsVoid(seen: unknown, billId: string): boolean {
  return ((seen as readonly MaintenanceBill[] | null) ?? []).some((b) => b.bill_id === billId && b.voided);
}

// --- what maintenance cost (0109, ADR-0117) ----------------------------------------

/** One line of a grouping on the costs page: what it is, how many jobs, and its sums in BigInt. */
export interface CostGroup {
  readonly key: string;
  readonly code: string;
  readonly name: string | null;
  readonly jobs: number;
  readonly parts: bigint;
  readonly bills: bigint;
  readonly total: bigint;
  readonly unpriced: boolean;
}

/**
 * The jobs' costs added up by facility or by asset, in BigInt, costliest first. A job about no
 * asset goes under "no asset" (key ''), so the asset view still adds up to the whole.
 */
export function costGroups(rows: readonly MaintenanceCost[], by: 'facility' | 'asset'): CostGroup[] {
  const groups = new Map<string, { code: string; name: string | null; jobs: number; parts: bigint; bills: bigint; unpriced: boolean }>();
  for (const r of rows) {
    const key = by === 'facility' ? r.facility_id : r.maintenance_asset_id ?? '';
    const code = by === 'facility' ? r.facility_code : r.asset_code ?? '';
    const name = by === 'facility' ? null : r.asset_name;
    const g = groups.get(key) ?? { code, name, jobs: 0, parts: 0n, bills: 0n, unpriced: false };
    g.jobs += 1;
    g.parts += BigInt(r.parts_minor);
    g.bills += BigInt(r.bills_minor);
    g.unpriced = g.unpriced || r.parts_unpriced;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({ key, ...g, total: g.parts + g.bills }))
    .sort((a, b) => (a.total === b.total ? (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) : a.total > b.total ? -1 : 1));
}

/** The whole period's sums, in BigInt. */
export function costTotals(rows: readonly MaintenanceCost[]): { parts: bigint; bills: bigint; total: bigint } {
  let parts = 0n;
  let bills = 0n;
  for (const r of rows) {
    parts += BigInt(r.parts_minor);
    bills += BigInt(r.bills_minor);
  }
  return { parts, bills, total: parts + bills };
}

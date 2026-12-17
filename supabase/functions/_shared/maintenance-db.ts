/**
 * What the maintenance function asks the database: 0100's four write routes and four reads,
 * 0102's two schedule routes and two reads, and 0103's two license routes and two reads, one
 * method each (Wave 8, ADR-0110, ADR-0111, ADR-0112).
 *
 * As ./payment-requests-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./maintenance.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a parameter:
 * the driver passes the database's now().
 *
 * A DAY IS 'YYYY-MM-DD' TEXT and A SEQ IS DECIMAL TEXT: never a Date, never a float.
 */

export type MaintenanceJobState = 'reported' | 'assigned' | 'in_progress' | 'done' | 'closed' | 'cancelled';

/** One job as erp.maintenance_jobs() and erp.my_maintenance_jobs() list it, newest first. */
export interface MaintenanceJobRow {
  readonly maintenance_job_id: string;
  /** Decimal text: the job's number, and the page cursor. */
  readonly job_no: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly state: MaintenanceJobState;
  readonly technician_id: string | null;
  readonly technician_name_en: string | null;
  readonly technician_name_ar: string | null;
  /** 'YYYY-MM-DD', once given to a technician. */
  readonly due_on: string | null;
  readonly overdue: boolean;
  readonly reported_by: string;
  readonly reported_at: string;
}

/** Someone a job may be given to, with how many jobs they have open. */
export interface MaintenanceTechnician {
  readonly person_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  /** Decimal text. */
  readonly open_jobs: string;
}

export interface MaintenanceJobQuery {
  /** The facility read at, or null for organisation-wide. */
  readonly facilityId: string | null;
  readonly state: string | null;
  /** Decimal text, or null for the newest page. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface ReportMaintenanceJob {
  readonly decisionId: string;
  readonly maintenanceJobId: string;
  /** Where the problem is: always stated (ADR-0110 §1). */
  readonly facilityId: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
}

export interface AssignMaintenanceJob {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceJobId: string;
  readonly technicianId: string;
  readonly priority: string;
  /** 'YYYY-MM-DD'. */
  readonly dueOn: string;
  readonly reason: string | null;
}

export interface WorkMaintenanceJob {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceJobId: string;
  readonly kind: 'job_started' | 'job_done';
  /** What was done, on job_done; null on job_started. */
  readonly resolution: string | null;
}

export interface DecideMaintenanceJob {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceJobId: string;
  readonly kind: 'job_closed' | 'job_reopened' | 'job_cancelled';
  /** 'YYYY-MM-DD' on a job sent back; null otherwise. */
  readonly dueOn: string | null;
  readonly reason: string | null;
}

/** One schedule as erp.maintenance_schedules() lists it, soonest due first. */
export interface MaintenanceScheduleRow {
  readonly maintenance_schedule_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly every_days: number;
  readonly lead_days: number;
  /** 'YYYY-MM-DD'. */
  readonly next_due: string;
  readonly status: 'active' | 'retired';
  /** The last job the schedule raised, its state and the day it was due for; null before any. */
  readonly last_job_id: string | null;
  readonly last_job_state: MaintenanceJobState | null;
  readonly last_raised_for: string | null;
  readonly as_of_decision_id: string;
}

export interface SetMaintenanceSchedule {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceScheduleId: string;
  /** Where the work is: always stated, and kept (ADR-0111 §3). */
  readonly facilityId: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: string;
  readonly everyDays: number;
  readonly leadDays: number;
  /** 'YYYY-MM-DD'. */
  readonly nextDue: string;
  /** The decision the form read; null for a schedule that does not exist yet. */
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

export interface RetireMaintenanceSchedule {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceScheduleId: string;
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** One license as erp.maintenance_licenses() lists it, soonest to run out first (0103). */
export interface MaintenanceLicenseRow {
  readonly maintenance_license_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly license_kind: string;
  readonly title: string;
  readonly license_number: string | null;
  readonly issuer: string | null;
  /** 'YYYY-MM-DD'. */
  readonly expires_on: string;
  readonly renew_lead_days: number;
  readonly status: 'active' | 'retired';
  readonly expired: boolean;
  readonly renewal_raised_for: string | null;
  readonly renewal_job_id: string | null;
  readonly renewal_job_state: MaintenanceJobState | null;
  readonly as_of_decision_id: string;
}

export interface SetMaintenanceLicense {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceLicenseId: string;
  /** Where the license is kept: always stated, and kept (ADR-0112 §1). */
  readonly facilityId: string;
  readonly licenseKind: string;
  readonly title: string;
  readonly licenseNumber: string | null;
  readonly issuer: string | null;
  /** 'YYYY-MM-DD', or null where not known. */
  readonly issuedOn: string | null;
  /** 'YYYY-MM-DD'. */
  readonly expiresOn: string;
  readonly renewLeadDays: number;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** One scanned copy of a license, as erp.maintenance_license_copies() lists it, without its bytes (0105). */
export interface MaintenanceLicenseCopyRow {
  readonly copy_id: string;
  readonly license_decision_id: string;
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_by: string;
  readonly added_at: string;
  /** Whether it belongs to the license as it stands, not an earlier version. */
  readonly current: boolean;
}

/** One copy whole (0105). */
export interface MaintenanceLicenseCopyContent {
  readonly copy_id: string;
  readonly maintenance_license_id: string;
  readonly content_type: string;
  readonly content: Uint8Array;
  readonly sha256: string;
}

/** A scanned copy added to a license, against the stamp the page read (0105). */
export interface AddMaintenanceLicenseCopy {
  /** Minted by the console; a retry is answered on maintenance_license_copy_pkey. */
  readonly copyId: string;
  readonly maintenanceLicenseId: string;
  readonly expectedDecisionId: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

export interface RetireMaintenanceLicense {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceLicenseId: string;
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** One vehicle or piece of equipment as erp.maintenance_assets() lists it (0104). */
export interface MaintenanceAssetRow {
  readonly maintenance_asset_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly facility_name_en: string;
  readonly facility_name_ar: string;
  readonly asset_kind: 'vehicle' | 'equipment';
  readonly code: string;
  readonly name: string;
  readonly plate_number: string | null;
  readonly make_model: string | null;
  readonly status: 'active' | 'retired';
  /** The vehicle's usual driver (0302), or null. */
  readonly driver_id: string | null;
  readonly driver_name_en: string | null;
  readonly driver_name_ar: string | null;
  readonly open_jobs: number;
  readonly last_job_id: string | null;
  readonly last_job_state: MaintenanceJobState | null;
  readonly last_reported_at: string | null;
  readonly as_of_decision_id: string;
}

export interface SetMaintenanceAsset {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceAssetId: string;
  /** Where the asset is kept now: always stated; another than before is a move (ADR-0113 §2). */
  readonly facilityId: string;
  readonly assetKind: string;
  readonly code: string;
  readonly name: string;
  readonly plateNumber: string | null;
  readonly makeModel: string | null;
  readonly serialNumber: string | null;
  /** 'YYYY-MM-DD', or null where not known. */
  readonly inServiceOn: string | null;
  /** The vehicle's usual driver, stated: null for none (0302). */
  readonly driverId: string | null;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** A driver a vehicle may be given to (0302, erp.maintenance_asset_drivers()). */
export interface MaintenanceAssetDriver {
  readonly driver_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
}

export interface RetireMaintenanceAsset {
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceAssetId: string;
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** A problem reported about an asset kept where it is reported (ADR-0113 §3). */
export interface ReportMaintenanceJobAboutAsset extends ReportMaintenanceJob {
  readonly maintenanceAssetId: string;
}

/** A part handed over for a job (ADR-0114): one line of the stock adjustment out, as 0106 reads it. */
export interface MaintenanceJobPartRow {
  readonly stock_decision_id: string;
  readonly line_no: number;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text, as 0020 keeps it. */
  readonly quantity: string;
  readonly issued_by: string;
  readonly issued_at: string;
  /** Whether 0020's reversal has taken it back into stock. */
  readonly reversed: boolean;
}

/** Parts taken from the job's facility's stock for a job: every line goes out (ADR-0114 §1). */
export interface IssueMaintenanceParts {
  /** A stock decision's id: a retry is answered on stock_decision_pkey. */
  readonly decisionId: string;
  /** Named in the path. */
  readonly maintenanceJobId: string;
  /** Each a pack and a quantity as decimal text; nothing else on a line goes on. */
  readonly lines: readonly { readonly item_unit_id: string; readonly quantity: string }[];
  /** 0020's D1: why stock may go below zero, or null for no override. */
  readonly overrideReason: string | null;
}

/** A contractor's bill on a job, without its copy's bytes (erp.maintenance_job_bills(), 0107, ADR-0115). */
export interface MaintenanceBillRow {
  readonly bill_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly bill_number: string;
  /** 'YYYY-MM-DD'. */
  readonly billed_on: string;
  /** Whole halalas, with VAT. */
  readonly amount_minor: number;
  readonly currency: string;
  readonly work_done: string;
  readonly copy_type: string | null;
  readonly copy_bytes: number | null;
  readonly recorded_by: string;
  readonly recorded_at: string;
  readonly voided: boolean;
  readonly void_reason: string | null;
  readonly voided_by: string | null;
  readonly voided_at: string | null;
}

export interface MaintenanceBillCopy {
  readonly bill_id: string;
  readonly maintenance_job_id: string;
  readonly copy_type: string;
  readonly copy_content: Uint8Array;
  readonly copy_sha256: string;
}

export interface MaintenanceContractor {
  readonly supplier_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A contractor's bill recorded on a job by the supervisor (ADR-0115). */
export interface RecordMaintenanceBill {
  /** Minted by the console: a retry is answered on maintenance_contractor_bill_pkey. */
  readonly billId: string;
  /** Named in the path. */
  readonly maintenanceJobId: string;
  readonly supplierId: string;
  readonly billNumber: string;
  /** 'YYYY-MM-DD'. */
  readonly billedOn: string;
  /** Whole halalas, with VAT. */
  readonly amountMinor: number;
  readonly workDone: string;
  /** Both, or null for no copy. */
  readonly copyType: string | null;
  readonly copyContent: Uint8Array | null;
}

export interface VoidMaintenanceBill {
  /** Named in the path: a retry is answered on maintenance_contractor_bill_void_pkey. */
  readonly billId: string;
  readonly reason: string;
}

/**
 * A bill waiting for a supplier invoice (erp.maintenance_bills_to_invoice(), 0108, ADR-0116): not
 * voided, with no invoice standing on it. Read by finance, organisation-wide.
 */
export interface MaintenanceBillToInvoiceRow {
  readonly bill_id: string;
  readonly maintenance_job_id: string;
  readonly job_title: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly bill_number: string;
  /** 'YYYY-MM-DD'. */
  readonly billed_on: string;
  /** Whole halalas, with VAT. */
  readonly amount_minor: number;
  readonly currency: string;
  readonly work_done: string;
  readonly copy_type: string | null;
  readonly recorded_at: string;
}

/** A supplier invoice that stands on a contractor's bill, recorded by finance (ADR-0116). */
export interface RecordSupplierInvoiceForBill {
  /** A supplier invoice decision's id: a retry is answered on supplier_invoice_decision_pkey. */
  readonly decisionId: string;
  readonly supplierInvoiceId: string;
  /** Named in the path. */
  readonly billId: string;
  /** 'YYYY-MM-DD', or null for the contractor's payment terms after the day billed. */
  readonly dueDate: string | null;
  /** Basis points: 1500 is 15%. */
  readonly vatRateBp: number;
  readonly vatMinor: number;
  readonly totalMinor: number;
  readonly reason: string;
}

export interface MaintenanceDb {
  maintenanceJobs(actor: string, query: MaintenanceJobQuery): Promise<readonly MaintenanceJobRow[]>;
  myMaintenanceJobs(actor: string, query: Omit<MaintenanceJobQuery, 'facilityId'>): Promise<readonly MaintenanceJobRow[]>;
  getMaintenanceJob(actor: string, maintenanceJobId: string): Promise<Record<string, unknown>>;
  maintenanceTechnicians(actor: string): Promise<readonly MaintenanceTechnician[]>;
  reportMaintenanceJob(actor: string, input: ReportMaintenanceJob): Promise<void>;
  assignMaintenanceJob(actor: string, input: AssignMaintenanceJob): Promise<void>;
  workMaintenanceJob(actor: string, input: WorkMaintenanceJob): Promise<void>;
  decideMaintenanceJob(actor: string, input: DecideMaintenanceJob): Promise<void>;
  maintenanceSchedules(actor: string, facilityId: string | null): Promise<readonly MaintenanceScheduleRow[]>;
  getMaintenanceSchedule(actor: string, maintenanceScheduleId: string): Promise<Record<string, unknown>>;
  setMaintenanceSchedule(actor: string, input: SetMaintenanceSchedule): Promise<void>;
  retireMaintenanceSchedule(actor: string, input: RetireMaintenanceSchedule): Promise<void>;
  maintenanceLicenses(actor: string, facilityId: string | null): Promise<readonly MaintenanceLicenseRow[]>;
  getMaintenanceLicense(actor: string, maintenanceLicenseId: string): Promise<Record<string, unknown>>;
  setMaintenanceLicense(actor: string, input: SetMaintenanceLicense): Promise<void>;
  retireMaintenanceLicense(actor: string, input: RetireMaintenanceLicense): Promise<void>;
  maintenanceLicenseCopies(actor: string, maintenanceLicenseId: string): Promise<readonly MaintenanceLicenseCopyRow[]>;
  maintenanceLicenseCopyContent(actor: string, copyId: string): Promise<MaintenanceLicenseCopyContent>;
  addMaintenanceLicenseCopy(actor: string, input: AddMaintenanceLicenseCopy): Promise<void>;
  maintenanceAssets(actor: string, facilityId: string | null): Promise<readonly MaintenanceAssetRow[]>;
  getMaintenanceAsset(actor: string, maintenanceAssetId: string): Promise<Record<string, unknown>>;
  setMaintenanceAsset(actor: string, input: SetMaintenanceAsset): Promise<void>;
  maintenanceAssetDrivers(actor: string, facilityId: string | null): Promise<readonly MaintenanceAssetDriver[]>;
  retireMaintenanceAsset(actor: string, input: RetireMaintenanceAsset): Promise<void>;
  reportMaintenanceJobAboutAsset(actor: string, input: ReportMaintenanceJobAboutAsset): Promise<void>;
  maintenanceJobParts(actor: string, maintenanceJobId: string): Promise<readonly MaintenanceJobPartRow[]>;
  issueMaintenanceParts(actor: string, input: IssueMaintenanceParts): Promise<void>;
  maintenanceJobBills(actor: string, maintenanceJobId: string): Promise<readonly MaintenanceBillRow[]>;
  maintenanceBillCopy(actor: string, billId: string): Promise<MaintenanceBillCopy>;
  maintenanceContractors(actor: string): Promise<readonly MaintenanceContractor[]>;
  recordMaintenanceBill(actor: string, input: RecordMaintenanceBill): Promise<void>;
  voidMaintenanceBill(actor: string, input: VoidMaintenanceBill): Promise<void>;
  maintenanceBillsToInvoice(actor: string): Promise<readonly MaintenanceBillToInvoiceRow[]>;
  recordSupplierInvoiceForBill(actor: string, input: RecordSupplierInvoiceForBill): Promise<void>;
  maintenanceCosts(actor: string, period: MaintenanceCostsPeriod): Promise<readonly MaintenanceCostRow[]>;
}

/** GET /maintenance/costs (0109, ADR-0117): a stated period, at a facility or organisation-wide. */
export interface MaintenanceCostsPeriod {
  readonly facilityId: string | null;
  readonly from: string;
  readonly to: string;
}

/** A job's cost in the period: parts at their stock cost, bills as billed with VAT, in whole halalas. */
export interface MaintenanceCostRow {
  readonly maintenance_job_id: string;
  readonly job_no: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly title: string;
  readonly state: string;
  readonly maintenance_asset_id: string | null;
  readonly asset_code: string | null;
  readonly asset_name: string | null;
  readonly parts_minor: number;
  readonly parts_unpriced: boolean;
  readonly bills_minor: number;
  readonly bill_count: number;
  readonly total_minor: number;
}

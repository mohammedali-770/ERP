/**
 * The staff list's database calls (0321; ADR-0322), apart from ./db.ts's so a fake Db gains them
 * with one spread (./test/staff-not-used.ts).
 */

export interface SetStaffProfileInput {
  readonly decisionId: string;
  readonly personId: string;
  readonly jobTitle: string | null;
  readonly department: string | null;
  readonly workplace: string | null;
  readonly note: string | null;
  readonly lastDay: string | null;
  readonly expectedDecisionId: string | null;
}

/** One row of a staff file, as the console read it: each detail text, or null to keep what is there. */
export interface StaffRowInput {
  readonly line: number;
  readonly employee_number: string;
  readonly job_title: string | null;
  readonly department: string | null;
  readonly workplace: string | null;
  readonly note: string | null;
}

export interface ImportStaffInput {
  readonly importId: string;
  readonly fileName: string;
  readonly rows: readonly StaffRowInput[];
}

export interface StaffImportResult {
  readonly changed: number;
  readonly unchanged: number;
}

/** A person's, a workplace's or the company's scheduling facts, stated whole (0322; ADR-0323). */
export interface SetSchedulingFactsInput {
  readonly decisionId: string;
  readonly expectedDecisionId: string | null;
  readonly facts: Readonly<Record<string, unknown>>;
}

export interface StaffDb {
  schedulingPeople(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  schedulingPlaces(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  schedulingRules(actor: string): Promise<Readonly<Record<string, unknown>>>;
  schedulingCheck(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setStaffFacts(actor: string, personId: string, input: SetSchedulingFactsInput): Promise<void>;
  setWorkplaceFacts(actor: string, placeRef: string, input: SetSchedulingFactsInput): Promise<void>;
  setSchedulingRules(actor: string, input: SetSchedulingFactsInput): Promise<void>;
  staffList(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  staffHistory(actor: string, personId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  staffImports(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setStaffProfile(actor: string, input: SetStaffProfileInput): Promise<void>;
  importStaffProfiles(actor: string, input: ImportStaffInput): Promise<StaffImportResult>;
}

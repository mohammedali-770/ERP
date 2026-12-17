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

/** A staff schedule's plan file, stated whole (0324; ADR-0325). */
export interface LoadStaffScheduleInput {
  readonly decisionId: string;
  readonly scheduleId: string;
  readonly plan: Readonly<Record<string, unknown>>;
}

/** The builder's draft: its plan in 0324's shape and the builder's report (0325; ADR-0326). */
export interface BuildStaffScheduleInput extends LoadStaffScheduleInput {
  readonly build: Readonly<Record<string, unknown>>;
}

export interface StaffScheduleChange {
  readonly decisionId: string;
  readonly scheduleId: string;
  readonly expectedDecisionId: string;
}

export interface SetStaffScheduleDayInput extends StaffScheduleChange {
  readonly job: string;
  readonly personId: string;
  readonly day: string;
  readonly shifts: readonly unknown[];
  readonly reason: string | null;
}

export interface SetStaffSchedulePersonInput extends StaffScheduleChange {
  readonly job: string;
  readonly personId: string;
  readonly on: boolean;
}

export interface SetStaffScheduleSettingsInput extends StaffScheduleChange {
  readonly settings: Readonly<Record<string, unknown>>;
}

export interface SetStaffScheduleStatusInput extends StaffScheduleChange {
  readonly putAway: boolean;
  readonly reason: string | null;
}

export interface StaffDb {
  staffSchedules(actor: string, personId: string | null): Promise<readonly Readonly<Record<string, unknown>>[]>;
  staffSchedule(actor: string, scheduleId: string): Promise<Readonly<Record<string, unknown>>>;
  staffScheduleChanges(actor: string, scheduleId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  loadStaffSchedule(actor: string, input: LoadStaffScheduleInput): Promise<number>;
  setStaffScheduleDay(actor: string, input: SetStaffScheduleDayInput): Promise<number>;
  setStaffSchedulePerson(actor: string, input: SetStaffSchedulePersonInput): Promise<number>;
  setStaffScheduleSettings(actor: string, input: SetStaffScheduleSettingsInput): Promise<void>;
  setStaffScheduleStatus(actor: string, input: SetStaffScheduleStatusInput): Promise<void>;
  buildStaffSchedule(actor: string, input: BuildStaffScheduleInput): Promise<number>;
  startStaffSchedule(actor: string, input: StaffScheduleChange): Promise<number>;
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

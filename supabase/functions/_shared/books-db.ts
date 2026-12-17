/**
 * What the books function asks the database: 0313's chart of accounts (ADR-0313), 0314's reads and
 * 0317's journals and month close (ADR-0317). Later steps of the books add their routes here.
 *
 * As every module's: the actor is the FIRST argument and its own, never inside an input object,
 * and the only caller is ./books.ts, which passes `session.personId` there and nothing else
 * (ADR-0025). The decision time is not a parameter: the driver passes now().
 */

/** One account of the chart, as erp.gl_accounts() lists it. */
export interface GlAccountRow {
  readonly gl_account_id: string;
  readonly code: string;
  /** The key the automatic entries book to; null for an account accounts added. */
  readonly sys_key: string | null;
  readonly account_type: string;
  readonly statement_group: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly active: boolean;
  readonly as_of_decision_id: string;
}

/** An account set — added, renamed or recoded — against the decision read; null for a new one. */
export interface SetGlAccountInput {
  readonly decisionId: string;
  readonly glAccountId: string;
  readonly code: string;
  readonly accountType: string;
  readonly statementGroup: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** An account switched off, saying why, or back on, against the decision read. */
export interface SwitchGlAccountInput {
  readonly decisionId: string;
  readonly glAccountId: string;
  readonly active: boolean;
  readonly expectedDecisionId: string;
  readonly reason: string | null;
}

/** One account in a trial balance: before the period, its debits and credits, and after (ADR-0314). */
export interface TrialBalanceRow {
  readonly gl_account_id: string;
  readonly code: string;
  readonly account_type: string;
  readonly statement_group: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly active: boolean;
  readonly opening_minor: number;
  readonly debit_minor: number;
  readonly credit_minor: number;
  readonly closing_minor: number;
}

/** A period: two calendar days, the second the day after the last. */
export interface BooksPeriod {
  readonly from: string;
  readonly to: string;
}

/** One line of a journal as written: a debit or a credit in whole halalas, and what it is about. */
export interface JournalLineInput {
  readonly gl_account_id: string;
  readonly debit_minor: number;
  readonly credit_minor: number;
  readonly branch_id: string | null;
  readonly supplier_id: string | null;
  readonly cost_centre_id: string | null;
  readonly memo: string | null;
}

/** A journal written (0317; ADR-0317): posted at once when its writer may post. */
export interface WriteJournalInput {
  readonly decisionId: string;
  readonly journalId: string;
  readonly entryDate: string;
  readonly memo: string;
  readonly lines: readonly JournalLineInput[];
}

/** A journal posted, returned or withdrawn, saying why where it must. */
export interface DecideJournalInput {
  readonly decisionId: string;
  readonly journalId: string;
  readonly kind: 'journal_posted' | 'journal_returned' | 'journal_withdrawn';
  readonly reason: string | null;
}

/** A posted journal reversed by a new journal of its own, on a stated day. */
export interface ReverseJournalInput {
  readonly decisionId: string;
  readonly journalId: string;
  readonly reversalId: string;
  readonly entryDate: string;
  readonly reason: string;
}

/** A month closed or opened again. */
export interface DecidePeriodInput {
  readonly decisionId: string;
  readonly month: string;
  readonly close: boolean;
  readonly reason: string | null;
}

/** A fixed asset added (0318; ADR-0319). Paid from a cash account, owed to a supplier, or owned when the books started. */
export interface AddFixedAssetInput {
  readonly decisionId: string;
  readonly fixedAssetId: string;
  readonly name: string;
  readonly category: string;
  readonly facilityId: string | null;
  readonly acquiredOn: string;
  readonly costMinor: number;
  readonly vatMinor: number;
  readonly salvageMinor: number;
  readonly lifeMonths: number;
  readonly funding: string;
  readonly paidAccountId: string | null;
  readonly supplierId: string | null;
  readonly openingAccumMinor: number;
  readonly maintenanceAssetId: string | null;
  readonly invoiceNo: string | null;
  readonly notes: string | null;
}

/** What a change of an asset in use states whole, against the decision read. */
export interface ChangeFixedAssetInput {
  readonly decisionId: string;
  readonly fixedAssetId: string;
  readonly name: string;
  readonly facilityId: string | null;
  readonly salvageMinor: number;
  readonly lifeMonths: number;
  readonly maintenanceAssetId: string | null;
  readonly invoiceNo: string | null;
  readonly notes: string | null;
  readonly expectedDecisionId: string;
}

/** An asset sold or written off on a day, with what was received and where, saying why. */
export interface DisposeFixedAssetInput {
  readonly decisionId: string;
  readonly fixedAssetId: string;
  readonly disposedOn: string;
  readonly proceedsMinor: number;
  readonly proceedsAccountId: string | null;
  readonly reason: string;
  readonly expectedDecisionId: string;
}

/** An asset entered by mistake cancelled, saying why. */
export interface CancelFixedAssetInput {
  readonly decisionId: string;
  readonly fixedAssetId: string;
  readonly reason: string;
  readonly expectedDecisionId: string;
}

/** One row of a bank statement as the console read it from the file (0319; ADR-0320). */
export interface BankRowInput {
  readonly line: number;
  readonly date: string;
  readonly direction: string;
  readonly amount_minor: number;
  readonly description: string;
  readonly reference: string | null;
  readonly beneficiary: string | null;
  readonly balance_minor: number | null;
  readonly keep: boolean;
}

/** A bank statement imported whole, its file named by its SHA-256. */
export interface ImportBankStatementInput {
  readonly importId: string;
  readonly glAccountId: string;
  readonly fileName: string;
  readonly fileSha256: string;
  readonly rows: readonly BankRowInput[];
  readonly keptReason: string | null;
}

/** What the import did: each row imported, left out as a repeat, or a repeat kept. */
export interface BankImportResult {
  readonly imported: number;
  readonly left_out: number;
  readonly rows: readonly { readonly line: number; readonly outcome: string }[];
}

/** A line of money out matched to a payment by bank transfer. */
export interface MatchBankLineInput {
  readonly decisionId: string;
  readonly lineId: string;
  readonly paymentKind: string;
  readonly paymentId: string;
}

/** A match undone, saying why. */
export interface UndoBankMatchInput {
  readonly decisionId: string;
  readonly matchId: string;
  readonly reason: string;
}

/** A line set aside, saying why, or brought back. */
export interface SetBankLineAsideInput {
  readonly decisionId: string;
  readonly lineId: string;
  readonly aside: boolean;
  readonly reason: string | null;
}

/** A line imported by mistake voided, saying why. */
export interface VoidBankLineInput {
  readonly decisionId: string;
  readonly lineId: string;
  readonly reason: string;
}

export interface BooksDb {
  glExportLines(actor: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bankLines(actor: string, glAccountId: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bankLineMatches(actor: string, lineId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bankLineSuggestions(actor: string, lineId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bankReconciliation(actor: string, glAccountId: string, month: string): Promise<Readonly<Record<string, unknown>> | null>;
  bankImports(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  importBankStatement(actor: string, input: ImportBankStatementInput): Promise<BankImportResult>;
  matchBankLine(actor: string, input: MatchBankLineInput): Promise<void>;
  undoBankMatch(actor: string, input: UndoBankMatchInput): Promise<void>;
  setBankLineAside(actor: string, input: SetBankLineAsideInput): Promise<void>;
  voidBankLine(actor: string, input: VoidBankLineInput): Promise<void>;
  fixedAssets(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  fixedAssetHistory(actor: string, fixedAssetId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  addFixedAsset(actor: string, input: AddFixedAssetInput): Promise<string>;
  changeFixedAsset(actor: string, input: ChangeFixedAssetInput): Promise<void>;
  disposeFixedAsset(actor: string, input: DisposeFixedAssetInput): Promise<void>;
  cancelFixedAsset(actor: string, input: CancelFixedAssetInput): Promise<void>;
  glJournals(actor: string, state: string | null): Promise<readonly Readonly<Record<string, unknown>>[]>;
  glJournalLines(actor: string, journalId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  writeGlJournal(actor: string, input: WriteJournalInput): Promise<string>;
  decideGlJournal(actor: string, input: DecideJournalInput): Promise<void>;
  reverseGlJournal(actor: string, input: ReverseJournalInput): Promise<string>;
  glPeriods(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  decideGlPeriod(actor: string, input: DecidePeriodInput): Promise<void>;
  glTrialBalance(actor: string, period: BooksPeriod): Promise<readonly TrialBalanceRow[]>;
  glAccountLines(actor: string, glAccountId: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  glAccounts(actor: string): Promise<readonly GlAccountRow[]>;
  glAccountHistory(actor: string, glAccountId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setGlAccount(actor: string, input: SetGlAccountInput): Promise<void>;
  switchGlAccount(actor: string, input: SwitchGlAccountInput): Promise<void>;
}

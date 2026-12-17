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

/** A whole bank line booked to an account (0327; ADR-0328). */
export interface BookBankLineInput {
  readonly decisionId: string;
  readonly lineId: string;
  readonly glAccountId: string;
  readonly note: string | null;
}

/** A booking taken back out of the books, saying why. */
export interface UnbookBankLineInput {
  readonly decisionId: string;
  readonly bookingId: string;
  readonly reason: string;
}

/** A bank rule set whole, against the decision read; null for a new rule. */
export interface SetBankRuleInput {
  readonly decisionId: string;
  readonly ruleId: string;
  readonly contains: string;
  readonly direction: string;
  readonly glAccountId: string;
  readonly active: boolean;
  readonly expectedDecisionId: string | null;
}

/** An account's twelve months for a year, for the company (null) or a branch, against the decision read (0331; ADR-0332). */
export interface SetGlBudgetInput {
  readonly decisionId: string;
  readonly year: number;
  readonly branchId: string | null;
  readonly glAccountId: string;
  readonly months: readonly (number | null)[];
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** A whole month or quarter recorded as filed on ZATCA's portal (0328; ADR-0329). */
export interface FileVatReturnInput {
  readonly decisionId: string;
  readonly vatReturnId: string;
  readonly from: string;
  readonly to: string;
  readonly filedOn: string;
  readonly reference: string | null;
}

/** A return with VAT to pay recorded as paid from a cash or bank account. */
export interface PayVatReturnInput {
  readonly decisionId: string;
  readonly vatReturnId: string;
  readonly paidOn: string;
  readonly glAccountId: string;
  readonly reference: string | null;
}

/** A return not paid cancelled, saying why. */
export interface CancelVatReturnInput {
  readonly decisionId: string;
  readonly vatReturnId: string;
  readonly reason: string;
}

/** A customer stated whole against the decision read; null for a new one (0326; ADR-0327). */
export interface SetCustomerInput {
  readonly decisionId: string;
  readonly customerId: string;
  readonly name: string;
  readonly vatNumber: string | null;
  readonly crNumber: string | null;
  readonly address: string | null;
  readonly creditDays: number | null;
  readonly creditLimitMinor: number | null;
  readonly active: boolean;
  readonly expectedDecisionId: string | null;
}

/** One line of a customer's invoice or credit note, as it crosses. */
export interface CustomerLineInput {
  readonly description: string;
  readonly quantity: string;
  readonly unit_price_minor: number;
  readonly vat_rate_bp: number;
}

export interface RecordCustomerInvoiceInput {
  readonly invoiceId: string;
  readonly customerId: string;
  readonly invoiceDate: string;
  readonly dueDate: string | null;
  readonly branchId: string | null;
  readonly glAccountId: string | null;
  readonly einvoiceNo: string | null;
  readonly notes: string | null;
  readonly lines: readonly CustomerLineInput[];
}

export interface RecordCustomerCreditInput {
  readonly creditId: string;
  readonly invoiceId: string;
  readonly creditDate: string;
  readonly einvoiceNo: string | null;
  readonly reason: string;
  readonly lines: readonly CustomerLineInput[];
}

/** Money set against one invoice. */
export interface CustomerAllocationInput {
  readonly invoice_id: string;
  readonly amount_minor: number;
}

export interface RecordCustomerReceiptInput {
  readonly receiptId: string;
  readonly customerId: string;
  readonly receiptDate: string;
  readonly amountMinor: number;
  readonly glAccountId: string;
  readonly reference: string | null;
  readonly notes: string | null;
  readonly allocations: readonly CustomerAllocationInput[];
}

/** An invoice, credit note or receipt cancelled by the CFO: one of the two ids. */
export interface CancelCustomerRecordInput {
  readonly decisionId: string;
  readonly invoiceId: string | null;
  readonly receiptId: string | null;
  readonly reason: string;
}

export interface BooksDb {
  customers(actor: string, day: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  customerHistory(actor: string, customerId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setCustomer(actor: string, input: SetCustomerInput): Promise<void>;
  customerInvoices(actor: string, customerId: string | null): Promise<readonly Readonly<Record<string, unknown>>[]>;
  customerInvoiceLines(actor: string, invoiceId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  customerReceipts(actor: string, customerId: string | null): Promise<readonly Readonly<Record<string, unknown>>[]>;
  customerAllocations(
    actor: string, of: { readonly invoiceId: string | null; readonly receiptId: string | null },
  ): Promise<readonly Readonly<Record<string, unknown>>[]>;
  recordCustomerInvoice(actor: string, input: RecordCustomerInvoiceInput): Promise<string>;
  recordCustomerCredit(actor: string, input: RecordCustomerCreditInput): Promise<string>;
  recordCustomerReceipt(actor: string, input: RecordCustomerReceiptInput): Promise<string>;
  cancelCustomerRecord(actor: string, input: CancelCustomerRecordInput): Promise<void>;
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
  bankLineBookings(actor: string, lineId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bankRules(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  bookBankLine(actor: string, input: BookBankLineInput): Promise<void>;
  unbookBankLine(actor: string, input: UnbookBankLineInput): Promise<void>;
  setBankRule(actor: string, input: SetBankRuleInput): Promise<void>;
  vatReturnFigures(actor: string, period: BooksPeriod): Promise<Readonly<Record<string, unknown>> | null>;
  vatReturnEntries(actor: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  vatReturns(actor: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** 0330 (ADR-0331): the period's income, cost and expense lines summed by branch in his columns. */
  glBranchResults(actor: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** 0330: cash at the start, each class of what moved it, opening balances apart, and cash at the end. */
  glCashFlow(actor: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** 0332 (ADR-0333): sales, other income, cost and expenses for each month the period touches. */
  glMonthResults(actor: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** 0330: every supplier's balance in the books on a stated day, debit positive. */
  glSupplierBalances(actor: string, on: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** 0331 (ADR-0332): a year's plan, each income, cost and expense account's budget beside the books' actual. */
  glBudgets(actor: string, year: number, branchId: string | null): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setGlBudget(actor: string, input: SetGlBudgetInput): Promise<void>;
  /** 0329 (ADR-0330): what is still open before a month, stated by its first day, is closed. */
  booksCheck(actor: string, month: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  fileVatReturn(actor: string, input: FileVatReturnInput): Promise<void>;
  payVatReturn(actor: string, input: PayVatReturnInput): Promise<void>;
  cancelVatReturn(actor: string, input: CancelVatReturnInput): Promise<void>;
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

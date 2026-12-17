/**
 * What the books function asks the database: 0313's chart of accounts (ADR-0313). Later steps of
 * the books (entries, journals, statements) add their routes here.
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

export interface BooksDb {
  glTrialBalance(actor: string, period: BooksPeriod): Promise<readonly TrialBalanceRow[]>;
  glAccountLines(actor: string, glAccountId: string, period: BooksPeriod): Promise<readonly Readonly<Record<string, unknown>>[]>;
  glAccounts(actor: string): Promise<readonly GlAccountRow[]>;
  glAccountHistory(actor: string, glAccountId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setGlAccount(actor: string, input: SetGlAccountInput): Promise<void>;
  switchGlAccount(actor: string, input: SwitchGlAccountInput): Promise<void>;
}

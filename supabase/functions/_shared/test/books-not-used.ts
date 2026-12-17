/**
 * The books routes (0313; ADR-0313), for every other module's test: none may reach them.
 * Kept in a file of its own so a fake Db gains them with one import and one spread.
 */
import type { BooksDb } from '../books-db.ts';
import { notUsed } from './not-used.ts';

export const booksNotUsed = notUsed<BooksDb>('books', {
  glAccounts: true, glAccountHistory: true, setGlAccount: true, switchGlAccount: true, glTrialBalance: true, glAccountLines: true,
  glJournals: true, glJournalLines: true, writeGlJournal: true, decideGlJournal: true, reverseGlJournal: true,
  glPeriods: true, decideGlPeriod: true,
  fixedAssets: true, fixedAssetHistory: true, addFixedAsset: true, changeFixedAsset: true, disposeFixedAsset: true,
  cancelFixedAsset: true,
  bankLines: true, bankLineMatches: true, bankLineSuggestions: true, bankReconciliation: true, bankImports: true,
  glExportLines: true,
  importBankStatement: true, matchBankLine: true, undoBankMatch: true, setBankLineAside: true, voidBankLine: true,
  bankLineBookings: true, bankRules: true, bookBankLine: true, unbookBankLine: true, setBankRule: true,
  vatReturnFigures: true, vatReturnEntries: true, vatReturns: true, booksCheck: true, glBudgets: true, setGlBudget: true, glBranchResults: true, glCashFlow: true, glSupplierBalances: true, glMonthResults: true, fileVatReturn: true, payVatReturn: true, cancelVatReturn: true,
  customers: true, customerHistory: true, setCustomer: true, customerInvoices: true, customerInvoiceLines: true,
  customerReceipts: true, customerAllocations: true, recordCustomerInvoice: true, recordCustomerCredit: true,
  recordCustomerReceipt: true, cancelCustomerRecord: true,
});

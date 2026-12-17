/**
 * The books function: the general ledger over HTTP (the Spicy Meal merge, Phase F; ADR-0313).
 *
 *   GET   /books/accounts                      erp.gl_accounts()
 *   GET   /books/accounts/{id}/history         erp.gl_account_history()
 *   POST  /books/accounts/{id}                 erp.set_gl_account()
 *   POST  /books/accounts/{id}/switch          erp.switch_gl_account()
 *   GET   /books/trial-balance?from&to         erp.gl_trial_balance()      (ADR-0314)
 *   GET   /books/accounts/{id}/lines?from&to   erp.gl_account_lines()
 *   GET   /books/journals?state                erp.gl_journals()           (ADR-0317)
 *   GET   /books/journals/{id}/lines           erp.gl_journal_lines()
 *   POST  /books/journals/{id}                 erp.write_gl_journal()
 *   POST  /books/journals/{id}/post            erp.decide_gl_journal('posted')
 *   POST  /books/journals/{id}/return          erp.decide_gl_journal('returned')
 *   POST  /books/journals/{id}/withdraw        erp.decide_gl_journal('withdrawn')
 *   POST  /books/journals/{id}/reverse         erp.reverse_gl_journal()
 *   GET   /books/periods                       erp.gl_periods()
 *   POST  /books/periods/{YYYY-MM-01}/close    erp.close_gl_month(close)
 *   POST  /books/periods/{YYYY-MM-01}/reopen   erp.close_gl_month(reopen)
 *   GET   /books/fixed-assets                  erp.fixed_assets()          (ADR-0319)
 *   GET   /books/fixed-assets/{id}/history     erp.fixed_asset_history()
 *   POST  /books/fixed-assets/{id}             erp.add_fixed_asset()
 *   POST  /books/fixed-assets/{id}/change      erp.change_fixed_asset()
 *   POST  /books/fixed-assets/{id}/dispose     erp.dispose_fixed_asset()
 *   POST  /books/fixed-assets/{id}/cancel      erp.cancel_fixed_asset()
 *   GET   /books/export?from&to                erp.gl_export_lines()       (ADR-0321)
 *   GET   /books/branch-results?from&to        erp.gl_branch_results()     (ADR-0331)
 *   GET   /books/cash-flow?from&to             erp.gl_cash_flow()
 *   GET   /books/supplier-balances?on          erp.gl_supplier_balances()
 *   GET   /books/month-results?from&to         erp.gl_month_results()      (ADR-0333)
 *   GET   /books/budgets/{year}                erp.gl_budgets(company)     (ADR-0332)
 *   GET   /books/budgets/{year}/branches/{id}  erp.gl_budgets(branch)
 *   POST  /books/budgets/{year}/accounts/{id}  erp.set_gl_budget()
 *   GET   /books/bank/lines?account&from&to    erp.bank_lines()            (ADR-0320)
 *   GET   /books/bank/lines/{id}/matches       erp.bank_line_matches()
 *   GET   /books/bank/lines/{id}/suggestions   erp.bank_line_suggestions()
 *   GET   /books/bank/reconciliation?account&month  erp.bank_reconciliation()
 *   GET   /books/bank/imports                  erp.bank_imports()
 *   POST  /books/bank/imports/{id}             erp.import_bank_statement()
 *   POST  /books/bank/lines/{id}/match         erp.match_bank_line()
 *   POST  /books/bank/lines/{id}/aside         erp.set_bank_line_aside()
 *   POST  /books/bank/lines/{id}/void          erp.void_bank_line()
 *   POST  /books/bank/matches/{id}/undo        erp.undo_bank_match()
 *   GET   /books/bank/lines/{id}/bookings      erp.bank_line_bookings()    (ADR-0328)
 *   GET   /books/bank/rules                    erp.bank_rules()
 *   POST  /books/bank/lines/{id}/book          erp.book_bank_line()
 *   POST  /books/bank/bookings/{id}/undo       erp.unbook_bank_line()
 *   POST  /books/bank/rules/{id}               erp.set_bank_rule()
 *   GET   /books/vat/figures?from&to           erp.vat_return_figures()    (ADR-0329)
 *   GET   /books/vat/entries?from&to           erp.vat_return_entries()
 *   GET   /books/vat/returns                   erp.vat_returns()
 *   POST  /books/vat/returns/{id}              erp.file_vat_return()
 *   POST  /books/vat/returns/{id}/pay          erp.pay_vat_return()
 *   POST  /books/vat/returns/{id}/cancel       erp.cancel_vat_return()
 *   GET   /books/check?month                   erp.books_check()           (ADR-0330)
 *   …     /books/customers, /books/customer-invoices, /books/customer-receipts   (ADR-0327; ./customers.ts)
 *
 *   A JOURNAL LINE carries on only its account, `debit_minor` and `credit_minor` as whole JSON
 *   numbers (one more than nothing, the other nothing), `branch_id`, `supplier_id` and
 *   `cost_centre_id` as uuids, and its `memo`, each stated with `null` for none; anything else on a
 *   line is dropped. Whether it balances, its account is on and its branch is a branch is 0317's.
 *   A journal's step, and a month's, is the path: no body names a kind. A reason is stated, `null`
 *   for none; whether one is needed is 0317's.
 *
 *   A FIXED ASSET states its money as whole JSON numbers and its life as a JSON integer; its
 *   `facility_id` (where it is, `null` for the organisation), `paid_account_id`, `supplier_id`,
 *   `maintenance_asset_id`, `invoice_no` and `notes` are stated, `null` for none. Which of them
 *   its funding needs, and every bound, is 0318's. A change, a disposal and a cancellation state
 *   the stamp they were read against; the asset and its step are the path.
 *
 *   A BANK STATEMENT crosses as the rows the console read from the bank's file: 1 to 3000, each its
 *   `line` and `amount_minor` as whole JSON numbers, `date`, `direction` and `description` as text,
 *   `reference` and `beneficiary` as text or `null`, `balance_minor` a whole JSON number or `null`,
 *   and `keep` a JSON boolean, each stated; anything else on a row is dropped. Which rows can be read
 *   is 0319's, which names each failing line. The file is named by its lower-case SHA-256, and
 *   `kept_reason` is stated, `null` for none. A match names its `payment_kind` and `payment_id`; the
 *   line, the match and the step are the path.
 *
 *   A PERIOD is two calendar days, `from` and `to` (the day after the last), stated, never
 *   defaulted to the edge's today; how long it may be is 0314's refusal.
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts): a code, a type, a group and names are text, a stamp
 *   a uuid or null, `active` a JSON boolean. Whether the code is canonical and free, the group
 *   fits the type, the stamp is current or the account is the books' own is 0313's, and its
 *   refusal comes back through ./refusal.ts.
 *
 *   AGAINST WHAT AND WHY ARE STATED. `expected_decision_id` and `reason` must be present: `null`
 *   says a new account, and no reason. Absent, either is a 400, never read as either.
 *
 *   THE ACCOUNT IS THE PATH, so no body names another. The books are organisation-wide: a
 *   `facility_id` sent anywhere is never passed on.
 *
 *   A RETRY is 409 already_recorded on gl_account_decision_pkey; the console confirms it through
 *   the account's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { day } from './branch-order-reports.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid, type Source } from './fields.ts';
import type { BankRowInput, JournalLineInput } from './books-db.ts';
import { customerInvoices, customerReceipts, customers } from './customers.ts';

/** A uuid or null, which must be stated: absent is never read as null. */
function statedUuid(source: Source, field: string): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : uuid(source, field);
}

/** Text or null, which must be stated: absent is never read as none. */
function statedText(source: Source, field: string, max: number): string | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : text(source, field, max);
}

/** A JSON boolean, never a string or a number read as one. */
function flag(source: Source, field: string): boolean {
  const v = source[field];
  if (typeof v !== 'boolean') throw new Malformed(field);
  return v;
}

const JOURNAL_STEPS = { post: 'journal_posted', return: 'journal_returned', withdraw: 'journal_withdrawn' } as const;
const JOURNAL_STATES: ReadonlySet<string> = new Set(['written', 'posted', 'returned', 'withdrawn']);
const MAX_MINOR = 10_000_000_000_000;

/** Whole halalas in a JSON number, nothing or more: never text, a fraction or past a safe integer. */
function minor(source: Source, field: string, label: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > MAX_MINOR) throw new Malformed(label);
  return v;
}

/** A journal's lines: 1 to 200 objects, each carrying on only its own fields. */
function journalLines(source: Source): JournalLineInput[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 200) throw new Malformed('lines');
  return v.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Malformed(`lines[${i}]`);
    const l = raw as Source;
    const name = (f: string) => `lines[${i}].${f}`;
    const stated = (f: string) => {
      if (!(f in l)) throw new Malformed(name(f));
      if (l[f] === null) return null;
      if (typeof l[f] !== 'string' || !UUID.test(l[f] as string)) throw new Malformed(name(f));
      return l[f] as string;
    };
    if (typeof l['gl_account_id'] !== 'string' || !UUID.test(l['gl_account_id'])) throw new Malformed(name('gl_account_id'));
    if (!('memo' in l) || (l['memo'] !== null && (typeof l['memo'] !== 'string' || l['memo'].length > 300))) {
      throw new Malformed(name('memo'));
    }
    return {
      gl_account_id: l['gl_account_id'],
      debit_minor: minor(l, 'debit_minor', name('debit_minor')),
      credit_minor: minor(l, 'credit_minor', name('credit_minor')),
      branch_id: stated('branch_id'),
      supplier_id: stated('supplier_id'),
      cost_centre_id: stated('cost_centre_id'),
      memo: l['memo'] as string | null,
    };
  });
}

/** A month is named in the path by its first day. */
function monthOf(segment: string): string {
  const m = day({ month: segment }, 'month');
  if (!m.endsWith('-01')) throw new Malformed('month');
  return m;
}

async function journals(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length === 1) {
      const q = new URL(request.url).searchParams.get('state');
      if (q !== null && !JOURNAL_STATES.has(q)) throw new Malformed('state');
      return ok({ journals: await deps.db.glJournals(actor, q) });
    }
    if (path.length === 3 && path[2] === 'lines') {
      return ok({ lines: await deps.db.glJournalLines(actor, uuid({ id: path[1] }, 'id')) });
    }
    return noSuchRoute;
  }
  if (path.length === 2) {
    const journalId = uuid({ journal_id: path[1] }, 'journal_id');
    const b = await form(request, JOURNAL_FORM_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const number = await deps.db.writeGlJournal(actor, {
      decisionId, journalId, entryDate: day(b, 'entry_date'), memo: text(b, 'memo', 300), lines: journalLines(b),
    });
    return ok({ decision_id: decisionId, number });
  }
  if (path.length === 3 && path[2] === 'reverse') {
    const journalId = uuid({ journal_id: path[1] }, 'journal_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const number = await deps.db.reverseGlJournal(actor, {
      decisionId, journalId, reversalId: uuid(b, 'reversal_id'), entryDate: day(b, 'entry_date'), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId, number });
  }
  if (path.length === 3 && path[2]! in JOURNAL_STEPS) {
    const journalId = uuid({ journal_id: path[1] }, 'journal_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.decideGlJournal(actor, {
      decisionId, journalId, kind: JOURNAL_STEPS[path[2] as keyof typeof JOURNAL_STEPS], reason: statedText(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

async function periods(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') return path.length === 1 ? ok({ periods: await deps.db.glPeriods(actor) }) : noSuchRoute;
  if (path.length !== 3 || (path[2] !== 'close' && path[2] !== 'reopen')) return noSuchRoute;
  const month = monthOf(path[1]!);
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  await deps.db.decideGlPeriod(actor, { decisionId, month, close: path[2] === 'close', reason: statedText(b, 'reason', 500) });
  return ok({ decision_id: decisionId });
}

/** A whole number of months, 1 to 600 checked by 0318: a JSON integer, never text. */
function months(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(field);
  return v;
}

async function fixedAssets(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    if (path.length === 1) return ok({ assets: await deps.db.fixedAssets(actor) });
    if (path.length === 3 && path[2] === 'history') {
      return ok({ decisions: await deps.db.fixedAssetHistory(actor, uuid({ id: path[1] }, 'id')) });
    }
    return noSuchRoute;
  }
  if (path.length < 2 || path.length > 3) return noSuchRoute;
  const step = path[2];
  if (step !== undefined && step !== 'change' && step !== 'dispose' && step !== 'cancel') return noSuchRoute;
  const fixedAssetId = uuid({ fixed_asset_id: path[1] }, 'fixed_asset_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (step === undefined) {
    const code = await deps.db.addFixedAsset(actor, {
      decisionId, fixedAssetId,
      name: text(b, 'name', 120),
      category: text(b, 'category', 20),
      facilityId: statedUuid(b, 'facility_id'),
      acquiredOn: day(b, 'acquired_on'),
      costMinor: minor(b, 'cost_minor', 'cost_minor'),
      vatMinor: minor(b, 'vat_minor', 'vat_minor'),
      salvageMinor: minor(b, 'salvage_minor', 'salvage_minor'),
      lifeMonths: months(b, 'life_months'),
      funding: text(b, 'funding', 20),
      paidAccountId: statedUuid(b, 'paid_account_id'),
      supplierId: statedUuid(b, 'supplier_id'),
      openingAccumMinor: minor(b, 'opening_accum_minor', 'opening_accum_minor'),
      maintenanceAssetId: statedUuid(b, 'maintenance_asset_id'),
      invoiceNo: statedText(b, 'invoice_no', 60),
      notes: statedText(b, 'notes', 500),
    });
    return ok({ decision_id: decisionId, code });
  }
  const expectedDecisionId = uuid(b, 'expected_decision_id');
  if (step === 'change') {
    await deps.db.changeFixedAsset(actor, {
      decisionId, fixedAssetId, expectedDecisionId,
      name: text(b, 'name', 120),
      facilityId: statedUuid(b, 'facility_id'),
      salvageMinor: minor(b, 'salvage_minor', 'salvage_minor'),
      lifeMonths: months(b, 'life_months'),
      maintenanceAssetId: statedUuid(b, 'maintenance_asset_id'),
      invoiceNo: statedText(b, 'invoice_no', 60),
      notes: statedText(b, 'notes', 500),
    });
  } else if (step === 'dispose') {
    await deps.db.disposeFixedAsset(actor, {
      decisionId, fixedAssetId, expectedDecisionId,
      disposedOn: day(b, 'disposed_on'),
      proceedsMinor: minor(b, 'proceeds_minor', 'proceeds_minor'),
      proceedsAccountId: statedUuid(b, 'proceeds_account_id'),
      reason: text(b, 'reason', 300),
    });
  } else {
    await deps.db.cancelFixedAsset(actor, { decisionId, fixedAssetId, expectedDecisionId, reason: text(b, 'reason', 300) });
  }
  return ok({ decision_id: decisionId });
}

const MAX_BANK_ROWS = 3000;

/** A whole JSON number, of either sign: never text or a fraction. */
function whole(source: Source, field: string, label: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed(label);
  return v;
}

/** A statement's rows: 1 to 3000 objects, each carrying on only its own fields, each stated. */
function bankRows(source: Source): BankRowInput[] {
  const v = source['rows'];
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_BANK_ROWS) throw new Malformed('rows');
  return v.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Malformed(`rows[${i}]`);
    const r = raw as Source;
    const name = (f: string) => `rows[${i}].${f}`;
    const txt = (f: string, max: number) => {
      if (typeof r[f] !== 'string' || (r[f] as string).length > max) throw new Malformed(name(f));
      return r[f] as string;
    };
    const orNull = (f: string, max: number) => {
      if (!(f in r)) throw new Malformed(name(f));
      return r[f] === null ? null : txt(f, max);
    };
    if (!('balance_minor' in r)) throw new Malformed(name('balance_minor'));
    if (typeof r['keep'] !== 'boolean') throw new Malformed(name('keep'));
    return {
      line: whole(r, 'line', name('line')),
      date: txt('date', 10),
      direction: txt('direction', 3),
      amount_minor: whole(r, 'amount_minor', name('amount_minor')),
      description: txt('description', 600),
      reference: orNull('reference', 200),
      beneficiary: orNull('beneficiary', 300),
      balance_minor: r['balance_minor'] === null ? null : whole(r, 'balance_minor', name('balance_minor')),
      keep: r['keep'],
    };
  });
}

const SHA256 = /^[0-9a-f]{64}$/;
/** 3000 rows, each up to a long description, a reference and a beneficiary in Arabic: 8 MiB, never the 8 KiB a form is. */
export const BANK_FORM_LIMIT = 8 * 1024 * 1024;
/** 200 journal lines with their memos: 128 KiB. */
export const JOURNAL_FORM_LIMIT = 128 * 1024;

async function bank(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  if (request.method === 'GET') {
    if (path.length === 2 && path[1] === 'lines') {
      const account = uuid(q, 'account');
      return ok({ lines: await deps.db.bankLines(actor, account, { from: day(q, 'from'), to: day(q, 'to') }) });
    }
    if (path.length === 2 && path[1] === 'imports') return ok({ imports: await deps.db.bankImports(actor) });
    if (path.length === 2 && path[1] === 'rules') return ok({ rules: await deps.db.bankRules(actor) });
    if (path.length === 4 && path[1] === 'lines' && path[3] === 'bookings') {
      return ok({ bookings: await deps.db.bankLineBookings(actor, uuid({ id: path[2] }, 'id')) });
    }
    if (path.length === 2 && path[1] === 'reconciliation') {
      const account = uuid(q, 'account');
      return ok({ reconciliation: await deps.db.bankReconciliation(actor, account, monthOf(q['month'] ?? '')) });
    }
    if (path.length === 4 && path[1] === 'lines' && path[3] === 'matches') {
      return ok({ matches: await deps.db.bankLineMatches(actor, uuid({ id: path[2] }, 'id')) });
    }
    if (path.length === 4 && path[1] === 'lines' && path[3] === 'suggestions') {
      return ok({ suggestions: await deps.db.bankLineSuggestions(actor, uuid({ id: path[2] }, 'id')) });
    }
    return noSuchRoute;
  }
  if (path.length === 3 && path[1] === 'imports') {
    const importId = uuid({ import_id: path[2] }, 'import_id');
    const b = await form(request, BANK_FORM_LIMIT);
    const sha = b['file_sha256'];
    if (typeof sha !== 'string' || !SHA256.test(sha)) throw new Malformed('file_sha256');
    const result = await deps.db.importBankStatement(actor, {
      importId,
      glAccountId: uuid(b, 'gl_account_id'),
      fileName: text(b, 'file_name', 200),
      fileSha256: sha,
      rows: bankRows(b),
      keptReason: statedText(b, 'kept_reason', 300),
    });
    return ok({ import_id: importId, ...result });
  }
  if (path.length === 3 && path[1] === 'rules') {
    const ruleId = uuid({ rule_id: path[2] }, 'rule_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setBankRule(actor, {
      decisionId,
      ruleId,
      contains: text(b, 'contains', 80),
      direction: text(b, 'direction', 3),
      glAccountId: uuid(b, 'gl_account_id'),
      active: flag(b, 'active'),
      expectedDecisionId: statedUuid(b, 'expected_decision_id'),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[1] === 'bookings' && path[3] === 'undo') {
    const bookingId = uuid({ booking_id: path[2] }, 'booking_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.unbookBankLine(actor, { decisionId, bookingId, reason: text(b, 'reason', 300) });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[1] === 'lines' && path[3] === 'book') {
    const lineId = uuid({ line_id: path[2] }, 'line_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.bookBankLine(actor, {
      decisionId, lineId, glAccountId: uuid(b, 'gl_account_id'), note: statedText(b, 'note', 300),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[1] === 'matches' && path[3] === 'undo') {
    const matchId = uuid({ match_id: path[2] }, 'match_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.undoBankMatch(actor, { decisionId, matchId, reason: text(b, 'reason', 300) });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[1] === 'lines' && (path[3] === 'match' || path[3] === 'aside' || path[3] === 'void')) {
    const lineId = uuid({ line_id: path[2] }, 'line_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    if (path[3] === 'match') {
      await deps.db.matchBankLine(actor, {
        decisionId, lineId, paymentKind: text(b, 'payment_kind', 20), paymentId: uuid(b, 'payment_id'),
      });
    } else if (path[3] === 'aside') {
      await deps.db.setBankLineAside(actor, { decisionId, lineId, aside: flag(b, 'aside'), reason: statedText(b, 'reason', 300) });
    } else {
      await deps.db.voidBankLine(actor, { decisionId, lineId, reason: text(b, 'reason', 300) });
    }
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** The VAT return (0328; ADR-0329): its figures read, and a return filed, paid or cancelled by its path. */
async function vat(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (request.method === 'GET') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    if (path.length === 2 && path[1] === 'figures') {
      return ok({ figures: await deps.db.vatReturnFigures(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
    }
    if (path.length === 2 && path[1] === 'entries') {
      return ok({ entries: await deps.db.vatReturnEntries(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
    }
    if (path.length === 2 && path[1] === 'returns') return ok({ returns: await deps.db.vatReturns(actor) });
    return noSuchRoute;
  }
  if (path[1] !== 'returns' || path.length < 3 || path.length > 4) return noSuchRoute;
  const vatReturnId = uuid({ vat_return_id: path[2] }, 'vat_return_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (path.length === 3) {
    await deps.db.fileVatReturn(actor, {
      decisionId, vatReturnId, from: day(b, 'from'), to: day(b, 'to'), filedOn: day(b, 'filed_on'),
      reference: statedText(b, 'reference', 80),
    });
  } else if (path[3] === 'pay') {
    await deps.db.payVatReturn(actor, {
      decisionId, vatReturnId, paidOn: day(b, 'paid_on'), glAccountId: uuid(b, 'gl_account_id'),
      reference: statedText(b, 'reference', 80),
    });
  } else if (path[3] === 'cancel') {
    await deps.db.cancelVatReturn(actor, { decisionId, vatReturnId, reason: text(b, 'reason', 300) });
  } else {
    return noSuchRoute;
  }
  return ok({ decision_id: decisionId });
}

/** A year in the path: four digits, bounded by 0331. */
function yearOf(segment: string | undefined): number {
  if (segment === undefined || !/^[0-9]{4}$/.test(segment)) throw new Malformed('year');
  return Number(segment);
}

/** Twelve months, each whole halalas in a JSON number, nothing or more, or null: never text or a fraction. */
function planMonths(source: Source): (number | null)[] {
  const v = source['months'];
  if (!Array.isArray(v) || v.length !== 12) throw new Malformed('months');
  return v.map((m: unknown) => (m === null ? null : minor({ m } as Source, 'm', 'months')));
}

/** The profit plan (0331; ADR-0332): a year's twelve months per account, for the company or a branch. */
async function budgets(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const year = yearOf(path[1]);
  if (request.method === 'GET') {
    if (path.length === 2) return ok({ accounts: await deps.db.glBudgets(actor, year, null) });
    if (path.length === 4 && path[2] === 'branches') {
      return ok({ accounts: await deps.db.glBudgets(actor, year, uuid({ branch_id: path[3] }, 'branch_id')) });
    }
    return noSuchRoute;
  }
  if (path.length !== 4 || path[2] !== 'accounts') return noSuchRoute;
  const glAccountId = uuid({ gl_account_id: path[3] }, 'gl_account_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  await deps.db.setGlBudget(actor, {
    decisionId, year, glAccountId,
    branchId: statedUuid(b, 'branch_id'),
    months: planMonths(b),
    expectedDecisionId: statedUuid(b, 'expected_decision_id'),
    reason: statedText(b, 'reason', 500),
  });
  return ok({ decision_id: decisionId });
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'books');
  const actor = s.personId;
  if (request.method === 'GET' && path.length === 1 && path[0] === 'trial-balance') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ accounts: await deps.db.glTrialBalance(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (request.method === 'GET' && path.length === 1 && path[0] === 'export') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ lines: await deps.db.glExportLines(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (request.method === 'GET' && path.length === 1 && path[0] === 'branch-results') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ branches: await deps.db.glBranchResults(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (request.method === 'GET' && path.length === 1 && path[0] === 'cash-flow') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ flows: await deps.db.glCashFlow(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (request.method === 'GET' && path.length === 1 && path[0] === 'month-results') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ months: await deps.db.glMonthResults(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (request.method === 'GET' && path.length === 1 && path[0] === 'supplier-balances') {
    // The day is stated as calendar text, never the edge's today (0330).
    const on = day(Object.fromEntries(new URL(request.url).searchParams), 'on');
    return ok({ suppliers: await deps.db.glSupplierBalances(actor, on) });
  }
  if (path[0] === 'budgets') return budgets(request, path, actor, deps);
  if (path[0] === 'journals') return journals(request, path, actor, deps);
  if (path[0] === 'periods') return periods(request, path, actor, deps);
  if (path[0] === 'fixed-assets') return fixedAssets(request, path, actor, deps);
  if (path[0] === 'bank') return bank(request, path, actor, deps);
  if (path[0] === 'vat') return vat(request, path, actor, deps);
  if (path[0] === 'check' && path.length === 1 && request.method === 'GET') {
    // The month is stated by its first day as calendar text, never the edge's today (0329).
    const month = day(Object.fromEntries(new URL(request.url).searchParams), 'month');
    return ok({ checks: await deps.db.booksCheck(actor, month) });
  }
  if (path[0] === 'customers') return customers(request, path, actor, deps);
  if (path[0] === 'customer-invoices') return customerInvoices(request, path, actor, deps);
  if (path[0] === 'customer-receipts') return customerReceipts(request, path, actor, deps);
  if (path[0] !== 'accounts') return noSuchRoute;

  if (request.method === 'GET') {
    if (path.length === 1) return ok({ accounts: await deps.db.glAccounts(actor) });
    if (path.length === 3 && path[2] === 'lines') {
      const q = Object.fromEntries(new URL(request.url).searchParams);
      const id = uuid({ id: path[1] }, 'id');
      return ok({ lines: await deps.db.glAccountLines(actor, id, { from: day(q, 'from'), to: day(q, 'to') }) });
    }
    if (path.length === 3 && path[2] === 'history') {
      return ok({ decisions: await deps.db.glAccountHistory(actor, uuid({ id: path[1] }, 'id')) });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 2) {
    const glAccountId = uuid({ gl_account_id: path[1] }, 'gl_account_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setGlAccount(actor, {
      decisionId,
      glAccountId,
      code: text(b, 'code', 12),
      accountType: text(b, 'account_type', 32),
      statementGroup: text(b, 'statement_group', 40),
      nameEn: text(b, 'name_en', 200),
      nameAr: text(b, 'name_ar', 200),
      expectedDecisionId: statedUuid(b, 'expected_decision_id'),
      reason: statedText(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 3 && path[2] === 'switch') {
    const glAccountId = uuid({ gl_account_id: path[1] }, 'gl_account_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.switchGlAccount(actor, {
      decisionId,
      glAccountId,
      active: flag(b, 'active'),
      expectedDecisionId: uuid(b, 'expected_decision_id'),
      reason: statedText(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const books = endpoint(['GET', 'POST'], shaped(dispatch));

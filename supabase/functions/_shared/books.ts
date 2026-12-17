/**
 * The books function: the general ledger over HTTP (the Spicy Meal merge, Phase F; ADR-0313).
 *
 *   GET   /books/accounts                      erp.gl_accounts()
 *   GET   /books/accounts/{id}/history         erp.gl_account_history()
 *   POST  /books/accounts/{id}                 erp.set_gl_account()
 *   POST  /books/accounts/{id}/switch          erp.switch_gl_account()
 *   GET   /books/trial-balance?from&to         erp.gl_trial_balance()      (ADR-0314)
 *   GET   /books/accounts/{id}/lines?from&to   erp.gl_account_lines()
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
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';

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

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'books');
  const actor = s.personId;
  if (request.method === 'GET' && path.length === 1 && path[0] === 'trial-balance') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    return ok({ accounts: await deps.db.glTrialBalance(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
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

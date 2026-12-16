/**
 * The till-sales function: 0031's three write routes and six reads over HTTP (module 18,
 * step 2).
 *
 *   GET   /till-sales/imports                                 erp.till_sales_imports()
 *   GET   /till-sales/imports/{decision_id}                   erp.till_sales_imports(), one
 *   POST  /till-sales/imports                                 erp.import_till_sales()
 *   GET   /till-sales/products                                erp.till_products()
 *   GET   /till-sales/products/{till_product_id}/mappings     erp.till_product_mappings()
 *   POST  /till-sales/products/{till_product_id}/mapping      erp.set_till_product_mapping()
 *   POST  /till-sales/products/{till_product_id}/mapping/clear erp.clear_till_product_mapping()
 *   GET   /till-sales/branches                                erp.till_sales_by_branch()
 *   GET   /till-sales/branches/{branch_id}/products           erp.till_sales_by_product()
 *   GET   /till-sales/branches/{branch_id}/usage              erp.till_sales_usage()
 *
 * As ./production.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether a row names a branch of one brand, a
 *   day not yet reached, a product code twice with different names; whether a mapping's
 *   pack is the product's brand's and active — every rule is 0031's, and its refusal comes
 *   back through ./refusal.ts naming the file's line.
 *
 *   THE DECISION IS THE PATH: clearing a mapping is a path, and no body names a kind. The
 *   product mapped and the branch read are named only in the path.
 *
 *   THE DECISION IDS are minted by the console (I-1). A retried write is answered 409
 *   already_recorded on till_sales_import_decision_pkey or till_mapping_decision_pkey; the
 *   console confirms an import by reading /imports/{decision_id}, and a mapping by reading
 *   its product's mappings.
 *
 * THREE THINGS OF ITS OWN:
 *
 *   NOTHING NAMES A FACILITY. The figures are finance's and are read and written
 *   organisation-wide (ADR-0039 §6); a `facility_id` sent anywhere is ignored, never passed.
 *
 *   A FILE CROSSES WHOLE: 1 to 50,000 rows, 0031's bound, each an object whose amount is a
 *   whole number of halalas no float has rounded, and whose quantity is decimal text — a
 *   refund's negative included. What else a row holds is 0031's to check, row by row.
 *
 *   A DAY IS A CALENDAR DAY, 'YYYY-MM-DD', never defaulted where a period is asked: a
 *   period is `from`, the first day, and `to`, the day after the last, as the reports'
 *   (./branch-order-reports.ts). A mapping's day is the first sale day it counts for (S5).
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  form, listLimit, Malformed, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, UUID, type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import type { LeftOut, MappingLine } from './till-sales-db.ts';

/** 0031's bound on a file's rows. */
export const ROW_LIMIT = 50_000;

/**
 * A file of 50,000 rows. A realistic row — a uuid, a day, a code, a name of 40 characters,
 * a quantity and an amount — is about 200 bytes, so 50,000 are about 10 MB.
 */
export const FILE_LIMIT = 16 * 1024 * 1024;

/** A mapping is up to 50 lines (0031). */
export const MAPPING_LIMIT = 16 * 1024;

/** Decimal text, unsigned: a mapping's quantity. Whether 0 is allowed is 0031's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** The rows of a file: objects, an amount a safe whole number and a quantity text where present. */
function rows(source: Source): Record<string, unknown>[] {
  const v = source['rows'];
  if (!Array.isArray(v) || v.length < 1 || v.length > ROW_LIMIT) throw new Malformed('rows');
  v.forEach((row: unknown, i: number) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Malformed(`rows[${i}]`);
    const r = row as Source;
    // A number past 2^53 was rounded by JSON.parse before this line ran: refused, never sent.
    if (Object.hasOwn(r, 'amount_minor') && !Number.isSafeInteger(r['amount_minor'])) {
      throw new Malformed(`rows[${i}].amount_minor`);
    }
    if (Object.hasOwn(r, 'quantity') && typeof r['quantity'] !== 'string') throw new Malformed(`rows[${i}].quantity`);
  });
  return v as Record<string, unknown>[];
}

/** The branches left out on purpose (S6): 0 to 500 of {label, rows}, and nothing else on each. */
function leftOut(source: Source): LeftOut[] {
  const v = source['left_out'];
  if (!Array.isArray(v) || v.length > 500) throw new Malformed('left_out');
  return v.map((entry: unknown, i: number) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Malformed(`left_out[${i}]`);
    const e = entry as Source;
    if (typeof e['label'] !== 'string' || e['label'].length > 200) throw new Malformed(`left_out[${i}].label`);
    if (!Number.isSafeInteger(e['rows'])) throw new Malformed(`left_out[${i}].rows`);
    return { label: e['label'], rows: e['rows'] as number };
  });
}

/** S2: the VAT the amounts include, in whole basis points, present. 0031 bounds it. */
function vatBp(source: Source): number {
  const v = source['amounts_vat_bp'];
  if (!Number.isSafeInteger(v)) throw new Malformed('amounts_vat_bp');
  return v as number;
}

/** 1 to 50 lines, each a pack by id and a quantity as decimal text, and nothing else. */
function mappingLines(source: Source): MappingLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    const q = l['quantity'];
    if (typeof q !== 'string' || !QUANTITY.test(q)) throw new Malformed(`lines[${i}].quantity`);
    return { item_unit_id: itemUnitId, quantity: q };
  });
}

/** A page of imports ends before a seq: decimal text of a positive int8. */
function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

/** `true` or `false` when asked; absent is false. */
function flag(query: Source, field: string): boolean {
  const v = query[field];
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  throw new Malformed(field);
}

/** A page of products starts after a code and an id, both or neither. */
function after(query: Source): { afterCode: string | null; afterId: string | null } {
  const code = query['after_code'];
  const id = query['after_id'];
  if (code === undefined && id === undefined) return { afterCode: null, afterId: null };
  if (typeof code !== 'string' || code.length < 1 || code.length > 100) throw new Malformed('after_code');
  return { afterCode: code, afterId: uuid(query, 'after_id') };
}

const pathId = (segment: string | undefined, field: string) => uuid({ [field]: segment }, field);

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path[0] === 'imports' && path.length === 1) {
    const limit = listLimit(q);
    const imports = await db.tillSalesImports(actor, { decisionId: null, beforeSeq: beforeSeq(q), limit });
    // Newest first: a full page may have an older one, which ends before its last seq.
    const last = imports[imports.length - 1];
    return ok({ imports, next_before: imports.length === limit && last !== undefined ? String(last.seq) : null });
  }
  if (path[0] === 'imports' && path.length === 2) {
    const decisionId = pathId(path[1], 'decision_id');
    const [found] = await db.tillSalesImports(actor, { decisionId, beforeSeq: null, limit: 1 });
    return found === undefined
      ? { http: 404, body: { status: 'not_found', message: 'no such import', constraint: 'till_sales_import_exists' } }
      : ok({ import: found });
  }
  if (path[0] === 'products' && path.length === 1) {
    const limit = listLimit(q);
    const products = await db.tillProducts(actor, {
      on: q['on'] === undefined ? null : day(q, 'on'), unmappedOnly: flag(q, 'unmapped_only'), ...after(q), limit,
    });
    const last = products[products.length - 1];
    return ok({
      products,
      next: products.length === limit && last !== undefined ? { after_code: last.code, after_id: last.till_product_id } : null,
    });
  }
  if (path[0] === 'products' && path.length === 3 && path[2] === 'mappings') {
    return ok({ mappings: await db.tillProductMappings(actor, pathId(path[1], 'till_product_id')) });
  }
  if (path[0] === 'branches' && path.length === 1) {
    return ok({ branches: await db.tillSalesByBranch(actor, { from: day(q, 'from'), to: day(q, 'to') }) });
  }
  if (path[0] === 'branches' && path.length === 3 && (path[2] === 'products' || path[2] === 'usage')) {
    const query = { branchId: pathId(path[1], 'branch_id'), from: day(q, 'from'), to: day(q, 'to') };
    return path[2] === 'products'
      ? ok({ products: await db.tillSalesByProduct(actor, query) })
      : ok({ usage: await db.tillSalesUsage(actor, query) });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'till-sales');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path.length === 1 && path[0] === 'imports') {
    const b = await form(request, FILE_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const summary = await db.importTillSales(actor, {
      decisionId, fileName: text(b, 'file_name', 255), amountsVatBp: vatBp(b), rows: rows(b), leftOut: leftOut(b),
      note: optionalText(b, 'note', 500),
    });
    return ok({ summary });
  }
  if (path.length === 3 && path[0] === 'products' && path[2] === 'mapping') {
    const tillProductId = pathId(path[1], 'till_product_id');
    const b = await form(request, MAPPING_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    await db.setTillProductMapping(actor, {
      decisionId, tillProductId, effectiveFrom: day(b, 'effective_from'), lines: mappingLines(b),
      reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[0] === 'products' && path[2] === 'mapping' && path[3] === 'clear') {
    const tillProductId = pathId(path[1], 'till_product_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.clearTillProductMapping(actor, {
      decisionId, tillProductId, effectiveFrom: day(b, 'effective_from'), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const tillSales = endpoint(['GET', 'POST'], shaped(dispatch));

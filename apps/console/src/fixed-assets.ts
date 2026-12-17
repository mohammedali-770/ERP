/**
 * The fixed asset register (0318, ADR-0319), the Spicy Meal ERP's fixed assets: added by accounts,
 * depreciated month by month by the books, sold or written off, and cancelled by whoever may post.
 *
 * THIS IS NOT A CONTROL. erp.add_fixed_asset() checks every bound and what each way of paying
 * needs; erp.book_fixed_assets() books the purchase, each month and the sale. This file reads
 * riyals by their digits into whole halalas, builds what is sent and offers each step only to whom
 * 0318 takes it from.
 */
import type { FixedAssetRow } from './api.ts';
import { riyalsInput, type JournalRights } from './journals.ts';
import { latinDigits } from './format.ts';

/** 0318's bounds, read by test/fixed-assets.test.ts from the migration. */
export const MAX_ASSET_NAME = 120;
export const MAX_ASSET_LIFE = 600;
export const MAX_ASSET_INVOICE = 60;
export const MAX_ASSET_NOTES = 500;
export const MAX_ASSET_REASON = 300;

export const ASSET_CATEGORIES = ['vehicles', 'kitchen', 'furniture', 'it', 'leasehold', 'other'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export const ASSET_FUNDINGS = ['paid', 'supplier', 'opening'] as const;
export type AssetFunding = (typeof ASSET_FUNDINGS)[number];

/** An addition as the form holds it: money in riyals as typed, '' for none. */
export interface AssetDraft {
  readonly name: string;
  readonly category: AssetCategory;
  readonly facilityId: string;
  readonly acquiredOn: string;
  readonly cost: string;
  readonly vat: string;
  readonly salvage: string;
  readonly life: string;
  readonly funding: AssetFunding;
  readonly paidAccountId: string;
  readonly supplierId: string;
  readonly openingAccum: string;
  readonly invoiceNo: string;
  readonly notes: string;
}

export type AssetProblem =
  | 'name' | 'day' | 'cost' | 'vat' | 'salvage' | 'life' | 'account' | 'supplier' | 'opening' | 'invoice' | 'notes' | 'reason';

export interface AddAssetBody {
  readonly decision_id: string;
  readonly name: string;
  readonly category: AssetCategory;
  readonly facility_id: string | null;
  readonly acquired_on: string;
  readonly cost_minor: number;
  readonly vat_minor: number;
  readonly salvage_minor: number;
  readonly life_months: number;
  readonly funding: AssetFunding;
  readonly paid_account_id: string | null;
  readonly supplier_id: string | null;
  readonly opening_accum_minor: number;
  readonly maintenance_asset_id: string | null;
  readonly invoice_no: string | null;
  readonly notes: string | null;
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const optional = (v: string) => (v.trim() === '' ? null : v.trim());

/** A life in whole months, 1 to 0318's 600, or null. */
export function lifeInput(raw: string): number | null {
  const v = latinDigits(raw).trim();
  if (!/^\d{1,3}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_ASSET_LIFE ? n : null;
}

type Built<T> = { ok: true; body: T } | { ok: false; problem: AssetProblem };

/** The name, end value, life, invoice number and notes an addition and a change both state. */
function common(d: Pick<AssetDraft, 'name' | 'salvage' | 'life' | 'invoiceNo' | 'notes'>, cost: bigint):
    { ok: true; name: string; salvage: bigint; life: number; invoiceNo: string | null; notes: string | null }
    | { ok: false; problem: AssetProblem } {
  const name = d.name.trim();
  if (name === '' || [...name].length > MAX_ASSET_NAME) return { ok: false, problem: 'name' };
  const salvage = riyalsInput(d.salvage);
  if (salvage === null || salvage >= cost) return { ok: false, problem: 'salvage' };
  const life = lifeInput(d.life);
  if (life === null) return { ok: false, problem: 'life' };
  const invoiceNo = optional(d.invoiceNo);
  if (invoiceNo !== null && [...invoiceNo].length > MAX_ASSET_INVOICE) return { ok: false, problem: 'invoice' };
  const notes = optional(d.notes);
  if (notes !== null && [...notes].length > MAX_ASSET_NOTES) return { ok: false, problem: 'notes' };
  return { ok: true, name, salvage, life, invoiceNo, notes };
}

/** The body erp.add_fixed_asset() is sent, or the first thing wrong; what a way of paying does not use is sent as null. */
export function addAssetBody(decisionId: string, d: AssetDraft, today: string): Built<AddAssetBody> {
  if (!isDay(d.acquiredOn) || d.acquiredOn > today) return { ok: false, problem: 'day' };
  const cost = riyalsInput(d.cost);
  if (cost === null || cost <= 0n) return { ok: false, problem: 'cost' };
  const c = common(d, cost);
  if (!c.ok) return c;
  const vat = d.funding === 'opening' ? 0n : riyalsInput(d.vat);
  if (vat === null) return { ok: false, problem: 'vat' };
  const opening = d.funding === 'opening' ? riyalsInput(d.openingAccum) : 0n;
  if (opening === null || opening > cost - c.salvage) return { ok: false, problem: 'opening' };
  if (d.funding === 'paid' && d.paidAccountId === '') return { ok: false, problem: 'account' };
  if (d.funding === 'supplier' && d.supplierId === '') return { ok: false, problem: 'supplier' };
  return {
    ok: true,
    body: {
      decision_id: decisionId, name: c.name, category: d.category, facility_id: d.facilityId === '' ? null : d.facilityId,
      acquired_on: d.acquiredOn, cost_minor: Number(cost), vat_minor: Number(vat), salvage_minor: Number(c.salvage),
      life_months: c.life, funding: d.funding,
      paid_account_id: d.funding === 'paid' ? d.paidAccountId : null,
      supplier_id: d.funding === 'supplier' ? d.supplierId : null,
      opening_accum_minor: Number(opening), maintenance_asset_id: null, invoice_no: c.invoiceNo, notes: c.notes,
    },
  };
}

/** A change, stated whole against the stamp read; the link to a vehicle or piece of equipment is kept as it is. */
export function changeAssetBody(decisionId: string, row: FixedAssetRow,
    d: Pick<AssetDraft, 'name' | 'facilityId' | 'salvage' | 'life' | 'invoiceNo' | 'notes'>) {
  const c = common(d, BigInt(row.cost_minor));
  if (!c.ok) return c;
  if (BigInt(row.opening_accum_minor) > BigInt(row.cost_minor) - c.salvage) return { ok: false as const, problem: 'salvage' as const };
  return {
    ok: true as const,
    body: {
      decision_id: decisionId, name: c.name, facility_id: d.facilityId === '' ? null : d.facilityId,
      salvage_minor: Number(c.salvage), life_months: c.life, maintenance_asset_id: row.maintenance_asset_id,
      invoice_no: c.invoiceNo, notes: c.notes, expected_decision_id: row.as_of_decision_id,
    },
  };
}

/** A sale or write-off: a day not before it went into use nor after today, what came in and where, and why. */
export function disposeAssetBody(decisionId: string, row: FixedAssetRow, day: string, proceeds: string, accountId: string,
    reason: string, today: string) {
  if (!isDay(day) || day < row.acquired_on || day > today) return { ok: false as const, problem: 'day' as const };
  const money = riyalsInput(proceeds);
  if (money === null) return { ok: false as const, problem: 'cost' as const };
  if (money > 0n && accountId === '') return { ok: false as const, problem: 'account' as const };
  const why = reason.trim();
  if (why === '' || [...why].length > MAX_ASSET_REASON) return { ok: false as const, problem: 'reason' as const };
  return {
    ok: true as const,
    body: {
      decision_id: decisionId, disposed_on: day, proceeds_minor: Number(money),
      proceeds_account_id: money > 0n ? accountId : null, reason: why, expected_decision_id: row.as_of_decision_id,
    },
  };
}

export type AssetAction = 'change' | 'dispose' | 'cancel';

/** The steps 0318 takes from this person on this asset: change and dispose by write, cancel by approve, only in use. */
export function assetActions(row: Pick<FixedAssetRow, 'status'>, rights: JournalRights): AssetAction[] {
  if (row.status !== 'in_use') return [];
  const out: AssetAction[] = [];
  if (rights.writes) out.push('change', 'dispose');
  if (rights.posts) out.push('cancel');
  return out;
}

/** Whether what was read holds the lost decision: an asset stands on it, or it added one. */
export function assetHolds(seen: unknown, decisionId: string, fixedAssetId: string | null): boolean {
  const rows = seen as readonly FixedAssetRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId || (fixedAssetId !== null && r.fixed_asset_id === fixedAssetId));
}

/** The register's totals in BigInt: cost, depreciated and what the assets in use are worth now. */
export function assetTotals(rows: readonly FixedAssetRow[]): { cost: bigint; depreciated: bigint; book: bigint } {
  let cost = 0n;
  let depreciated = 0n;
  let book = 0n;
  for (const r of rows) {
    if (r.status !== 'in_use') continue;
    cost += BigInt(r.cost_minor);
    depreciated += BigInt(r.opening_accum_minor) + BigInt(r.depreciated_minor);
    book += BigInt(r.book_value_minor);
  }
  return { cost, depreciated, book };
}

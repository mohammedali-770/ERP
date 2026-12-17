/**
 * The costing screens' logic (module 16, step 3), kept out of .tsx so test/costing.test.ts
 * can read it.
 *
 * A VALUE IS A WAREHOUSE'S OR A FACTORY'S (C1). The valuation is read at the one worked at,
 * or organisation-wide; an item's cost card, and a cost set, only at a warehouse or factory,
 * where 0033 reads and writes them (branch-order-reports.ts, reportPlace, which says the same).
 *
 * MONEY IS NEVER A FLOAT. A value is whole halalas, shown from the integer and totalled in
 * BigInt; a cost per base unit is decimal text of halalas, turned into riyals by moving its
 * point, rounded half up in BigInt. A cost per pack is typed in riyals and sent as whole
 * halalas (transfer-prices.ts, priceInput).
 *
 * THE STAMP IS THE LAST COST SET HERE. A set sends `expected_decision_id`: the valuation's
 * `cost_decision_id` for the item, or null where the item has never had a cost set here
 * (ADR-0042's step 2 addendum). A cost card's entries are the history, never the stamp: the
 * last cost set may be pages back.
 *
 * WHAT IS CHECKED HERE IS A COURTESY. 0033 decides every rule.
 *
 * Requirements: INV-019 · INV-P11 · PRG-014
 */
import type { ItemUnit, LossRow, RecipeCostRow, SetCostInput, UsageCostRow, ValuationRow } from './api.ts';
import { isDay, REPORT_TIME_ZONE } from './branch-order-reports.ts';
import { latinDigits } from './format.ts';
import type { Lang } from './i18n.ts';
import { CURRENCY, priceInput } from './transfer-prices.ts';

/** 0033's cap, stock_cost_decision_price_is_minor_units: 0 to 100,000,000,000 halalas per pack. */
export const MAX_COST_MINOR = 100_000_000_000;

/** A cost per pack as typed, in riyals, as whole halalas: nothing or more, within 0033's cap. */
export function costInput(raw: string): { ok: true; value: number } | { ok: false } {
  const p = priceInput(raw);
  return p.ok && p.value <= MAX_COST_MINOR ? p : { ok: false };
}

/**
 * A cost per base unit, decimal text of halalas ("816.666667"), as riyals to four places,
 * rounded half up: "8.1667". Trailing zeros past the second place are dropped ("8.00").
 * Never through a float.
 */
export function unitCostRiyals(halalas: string): string | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(halalas);
  if (m === null) return null;
  // In millionths of a halala, then in ten-thousandths of a riyal: 1e-4 SAR = 1e-2 halala = 1e4 millionths.
  const micro = BigInt(m[2]! + (m[3] ?? '').padEnd(6, '0').slice(0, 6));
  const rest = (m[3] ?? '').slice(6);
  const exact = micro * 10n + (rest === '' ? 0n : BigInt(rest[0]!));
  const q = (exact + 50_000n) / 100_000n;
  const whole = q / 10_000n;
  let frac = String(q % 10_000n).padStart(4, '0');
  while (frac.length > 2 && frac.endsWith('0')) frac = frac.slice(0, -1);
  const sign = m[1] === '-' && q !== 0n ? '-' : '';
  return `${sign}${whole}.${frac}`;
}

/** What the rows listed are worth together, in whole halalas, in BigInt. */
export function totalValue(rows: readonly Pick<ValuationRow, 'value_minor'>[]): bigint {
  return rows.reduce((sum, r) => sum + BigInt(r.value_minor), 0n);
}

/** Whole halalas, from a BigInt, as the riyals transfer-prices.ts formatMinor writes. */
export function bigMinorText(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const riyals = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${riyals}.${String(abs % 100n).padStart(2, '0')}`;
}

/** A BigInt of halalas as transfer-prices.ts formatMinor shows money: the currency in the reader's own language. */
export function formatBigMinor(lang: Lang, minor: bigint): string {
  return lang === 'ar' ? `${bigMinorText(minor)} ر.س` : `${CURRENCY} ${bigMinorText(minor)}`;
}

/** A cost per base unit, as unitCostRiyals writes it, with the currency as money is shown and the unit it is per. */
export function formatUnitCost(lang: Lang, riyals: string, unit: string): string {
  return lang === 'ar' ? `${riyals} ر.س / ${unit}` : `${CURRENCY} ${riyals} / ${unit}`;
}

/** The rows with no cost (C3), or every row. Held items first is the database's order: by facility, then code. */
export function valuationRows(rows: readonly ValuationRow[], noCostOnly: boolean): ValuationRow[] {
  return noCostOnly ? rows.filter((r) => !r.has_cost) : [...rows];
}

/** The stamp a set is checked against: the last cost set for the item here, or null where none ever was. */
export function costStamp(rows: readonly ValuationRow[], facilityId: string, itemId: string): string | null {
  return rows.find((r) => r.facility_id === facilityId && r.item_id === itemId)?.cost_decision_id ?? null;
}

/** The packs a cost may be stated in: the item's current ones (0033 refuses a retired pack). */
export function costPacks(units: readonly ItemUnit[]): ItemUnit[] {
  return units.filter((u) => u.status === 'active');
}

/** A set's body: the id minted when the form opened, at the facility worked at, against the stamp read. */
export function setCostBody(ids: { decision_id: string }, f: {
  facilityId: string; itemUnitId: string; priceMinor: number; expectedDecisionId: string | null; reason: string;
}): SetCostInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    item_unit_id: f.itemUnitId,
    price_minor: f.priceMinor,
    // Stated, null included: the edge refuses a set that leaves it out (ADR-0042's step 2 addendum).
    expected_decision_id: f.expectedDecisionId,
    reason: f.reason.trim(),
  };
}

/** Where a cost entry's value came from (0033, stock_cost_ledger.basis), for labels. */
export const COST_BASES = ['purchase', 'cash', 'production', 'dispatch', 'reversal', 'average', 'last_cost', 'none', 'cost_set'] as const;

/** The size of a cost card's page: an older page is asked when one came back full. */
export const COST_PAGE = 50;

// --- losses and the value on a day (0040, ADR-0050) ---------------------------------

/** The reasons 0040 reports a loss under, in the order the page lists them. */
export const LOSS_REASONS = ['waste', 'damage', 'expiry', 'count_shortfall'] as const;

/** Today in Riyadh, as 'YYYY-MM-DD': the day a value is read on unless another is chosen. Never UTC's. */
export function riyadhToday(now: Date, timeZone: string = REPORT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A day typed or picked for the value on a day: a real calendar day, not after today. 0040 decides again. */
export function valueDay(raw: string, today: string): string | null {
  const day = latinDigits(raw).trim();
  return isDay(day) && day <= today ? day : null;
}

/** What the losses listed come to, per reason and together, in BigInt halalas; and how many lines hold stock with no cost. */
export function lossTotals(rows: readonly LossRow[]): { byReason: Map<LossRow['reason'], bigint>; total: bigint; unpricedLines: number } {
  const byReason = new Map<LossRow['reason'], bigint>();
  let total = 0n;
  let unpricedLines = 0;
  for (const r of rows) {
    byReason.set(r.reason, (byReason.get(r.reason) ?? 0n) + BigInt(r.value_minor));
    total += BigInt(r.value_minor);
    if (!/^-?0*(\.0*)?$/.test(r.unpriced_base_quantity)) unpricedLines++;
  }
  return { byReason, total, unpricedLines };
}

// --- recipe cost, food cost and usage in money (0130, ADR-0042's step 1b addendum) ---------

/** The views the Stock value page offers. Recipe costs and usage are a factory's alone, as 0130 reads them. */
export function costingViews(facilityType: string | null): readonly ('now' | 'day' | 'losses' | 'recipes' | 'usage')[] {
  return facilityType === 'factory' ? ['now', 'day', 'losses', 'recipes', 'usage'] : ['now', 'day', 'losses'];
}

/** Recipes whose cost cannot be worked out: a line's item has no cost at the factory (C3). Counted once per item. */
export function uncostedRecipes(rows: readonly RecipeCostRow[]): number {
  return new Set(rows.filter((r) => r.batch_cost_minor === null).map((r) => r.item_id)).size;
}

/**
 * A food cost percentage, decimal text to one place, as a band for the reader: up to 30% is
 * healthy, past 30 and up to 40 worth a look, past 40 high. The warehouse's own bands; compared
 * as tenths in BigInt, never as a float.
 */
export function foodCostBand(percent: string): 'ok' | 'watch' | 'high' | null {
  const m = /^(\d+)(?:\.(\d))?$/.exec(percent);
  if (m === null) return null;
  const tenths = BigInt(m[1]!) * 10n + BigInt(m[2] ?? '0');
  return tenths <= 300n ? 'ok' : tenths <= 400n ? 'watch' : 'high';
}

/** What the usage listed costs past the recipes, together, in BigInt halalas; and how many ingredients have no cost. */
export function usageTotals(rows: readonly UsageCostRow[]): { difference: bigint; uncosted: number } {
  let difference = 0n;
  let uncosted = 0;
  for (const r of rows) {
    if (r.difference_value_minor === null) uncosted++;
    else difference += BigInt(r.difference_value_minor);
  }
  return { difference, uncosted };
}

/**
 * A payment request split across cost centres (0303, ADR-0303): the Spicy Meal ERP's split by
 * percentage or by amount. 0303 keeps only whole halalas per cost centre, adding up to the
 * request exactly, so a percentage is turned into halalas here, in BigInt, by largest
 * remainder: the parts always add up, and the first parts take any halala left over.
 *
 * Plain TypeScript, so Node tests it (CLAUDE.md: Node cannot load .tsx).
 */

import type { PaymentSplitRow, SetPaymentSplitInput } from './api.ts';
import { amountInput } from './cash-purchases.ts';
import { latinDigits } from './format.ts';

/** 0303's bounds, read by the tests from the migration. */
export const SPLIT_MIN_PARTS = 2;
export const SPLIT_MAX_PARTS = 30;

export type SplitMode = 'percent' | 'amount';

/** One line as the form holds it: the cost centre chosen and the share as typed. */
export interface SplitLine {
  readonly costCentreId: string;
  /** A percentage (up to two decimals) or riyals, by the form's mode. */
  readonly value: string;
}

export type SplitProblem =
  | 'split_parts'          // fewer than two lines, or more than thirty
  | 'split_centre'         // a line with no cost centre chosen
  | 'split_centre_twice'   // a cost centre chosen twice
  | 'split_value'          // a share that is not a number of its kind, or nothing
  | 'split_not_100'        // percentages that do not add up to 100
  | 'split_not_total';     // amounts that do not add up to the request

export type SplitResult =
  | { readonly ok: true; readonly shares: ReadonlyArray<{ cost_centre_id: string; amount_minor: number }> }
  | { readonly ok: false; readonly problem: SplitProblem; readonly line?: number };

/** A percentage typed as basis points: "33.33" → 3333; "%" allowed at the end; null when not one. */
export function percentBp(raw: string): number | null {
  const v = latinDigits(raw).trim().replace(/%$/, '').trim();
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp > 10000 ? null : bp;
}

/**
 * Shares `totalMinor` by `weights` in whole halalas, adding up to exactly the total: each part
 * its floor, then one halala each to the largest remainders, the earlier line first on a tie.
 */
export function distribute(totalMinor: number, weights: readonly number[]): number[] {
  const total = BigInt(totalMinor);
  const sum = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (sum <= 0n) return weights.map(() => 0);
  const floors = weights.map((w) => (total * BigInt(w)) / sum);
  const rest = weights.map((w, i) => ({ i, r: (total * BigInt(w)) % sum }));
  let left = total - floors.reduce((a, f) => a + f, 0n);
  rest.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0n; k++, left--) floors[rest[k % rest.length]!.i]! += 1n;
  return floors.map(Number);
}

/** The lines as 0303 takes them, or the first problem, by its line (1-based) where it has one. */
export function splitShares(lines: readonly SplitLine[], mode: SplitMode, totalMinor: number): SplitResult {
  if (lines.length < SPLIT_MIN_PARTS || lines.length > SPLIT_MAX_PARTS) return { ok: false, problem: 'split_parts' };
  const seen = new Set<string>();
  const values: number[] = [];
  for (const [i, l] of lines.entries()) {
    if (l.costCentreId === '') return { ok: false, problem: 'split_centre', line: i + 1 };
    if (seen.has(l.costCentreId)) return { ok: false, problem: 'split_centre_twice', line: i + 1 };
    seen.add(l.costCentreId);
    if (mode === 'percent') {
      const bp = percentBp(l.value);
      if (bp === null || bp < 1) return { ok: false, problem: 'split_value', line: i + 1 };
      values.push(bp);
    } else {
      const a = amountInput(l.value);
      if (!a.ok || a.value < 1) return { ok: false, problem: 'split_value', line: i + 1 };
      values.push(a.value);
    }
  }
  const sum = values.reduce((a, v) => a + BigInt(v), 0n);
  if (mode === 'percent') {
    if (sum !== 10000n) return { ok: false, problem: 'split_not_100' };
    const parts = distribute(totalMinor, values);
    // A tiny payment split thinly could leave a part with nothing, which 0303 refuses.
    const empty = parts.findIndex((p) => p < 1);
    if (empty >= 0) return { ok: false, problem: 'split_value', line: empty + 1 };
    return { ok: true, shares: lines.map((l, i) => ({ cost_centre_id: l.costCentreId, amount_minor: parts[i]! })) };
  }
  if (sum !== BigInt(totalMinor)) return { ok: false, problem: 'split_not_total' };
  return { ok: true, shares: lines.map((l, i) => ({ cost_centre_id: l.costCentreId, amount_minor: values[i]! })) };
}

/** What is still to place, in halalas, by amount: the request less the amounts typed so far, unreadable ones as nothing. */
export function leftToSplit(lines: readonly SplitLine[], totalMinor: number): number {
  let placed = 0n;
  for (const l of lines) {
    const a = amountInput(l.value);
    if (a.ok) placed += BigInt(a.value);
  }
  return Number(BigInt(totalMinor) - placed);
}

/** The basis points typed so far, unreadable ones as nothing: 10000 is a whole split. */
export function percentPlaced(lines: readonly SplitLine[]): number {
  return lines.reduce((a, l) => a + (percentBp(l.value) ?? 0), 0);
}

/** A split set or cleared (an empty list), against the split read: null where the request had none. */
export function splitBody(ids: { decision_id: string }, shares: SetPaymentSplitInput['shares'], expected: string | null,
                          reason: string): SetPaymentSplitInput {
  const r = reason.trim();
  return { decision_id: ids.decision_id, shares, expected_decision_id: expected, reason: r === '' ? null : r };
}

/** The split in force: the stamp its rows carry, null for none. */
export function splitStamp(rows: readonly PaymentSplitRow[]): string | null {
  return rows[0]?.split_decision_id ?? null;
}

/**
 * Whether a split read after a lost answer holds the request sent: a set is known by its own
 * decision; a clearing by there being no parts, which is what it asked for either way.
 */
export function splitHolds(seen: unknown, decisionId: string, clearing: boolean): boolean {
  if (!Array.isArray(seen)) return false;
  const rows = seen as readonly PaymentSplitRow[];
  return clearing ? rows.length === 0 : splitStamp(rows) === decisionId;
}

/** A split is changed only while the request waits for approval, by whoever raises requests (0303). */
export function maySplit(request: { state: string }, rights: { raises: boolean }): boolean {
  return request.state === 'requested' && rights.raises;
}

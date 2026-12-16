/**
 * An item's lot rule on the console (module 14, step 3b), kept out of .tsx so
 * test/lots.test.ts can read it.
 *
 * A RULE IS THE ITEM'S, ORGANISATION-WIDE (ADR-0037 §2). 0029's set and clear ask write on
 * items with no facility, so the item page offers them where it offers every item change:
 * organisation-wide, on an active item (Ctx.writable). Reading needs only the item page.
 *
 * THE STAMP IS THE HISTORY'S. A set states the newest decision the item's rule history
 * marks: the rule in force, or the clearing that left none, so a cleared rule is set again
 * against the decision that cleared it; null only where the item never had a rule. A clear
 * states the rule in force. Never a list's stamp, as minimums and pars do (ADR-0031, ADR-0033).
 *
 * DAYS ARE WHOLE NUMBERS, sent as JSON numbers, never text: the edge refuses text and a
 * fraction. Their ranges are 0029's, read from the migration by the test. A shelf life is
 * offered only for what a recipe makes; anything bought has its expiry on its label.
 */
import type { ClearLotRuleInput, LotRuleDecision, SetLotRuleInput } from './api.ts';
import { latinDigits } from './format.ts';

/** 0029's set_lot_rule() bounds. */
export const MAX_WARNING_DAYS = 365;
export const MAX_SHELF_LIFE_DAYS = 3650;

/** The kinds a shelf life is for: what a recipe makes (0029's lot_rule_shelf_life_is_for_what_is_made). */
export const SHELF_LIFE_KINDS: ReadonlySet<string> = new Set(['semi_finished', 'finished_product']);

/** Whole days as typed, Arabic-Indic digits read as Latin, within `min` to `max`; anything else is no number. */
export function daysInput(raw: string, min: number, max: number): { ok: true; value: number } | { ok: false } {
  const v = latinDigits(raw).trim();
  if (!/^\d{1,4}$/.test(v)) return { ok: false };
  const n = Number(v);
  return n >= min && n <= max ? { ok: true, value: n } : { ok: false };
}

/** The rule in force, or null where there is none: the current decision, if it is a set. */
export function ruleInForce(history: readonly LotRuleDecision[]): LotRuleDecision | null {
  const current = history.find((d) => d.is_current);
  return current !== undefined && current.kind === 'lot_rule_set' ? current : null;
}

/** What a set is stated against: the newest decision the history marks, or null where none ever was. */
export function setStamp(history: readonly LotRuleDecision[]): string | null {
  return history.find((d) => d.is_current)?.decision_id ?? history[0]?.decision_id ?? null;
}

export type RuleProblem = { readonly kind: 'warning' } | { readonly kind: 'shelf' };

/** A set's body, from what was typed: the shelf life only for what a recipe makes, and blank there is none. */
export function setRuleBody(ids: { decision_id: string }, f: {
  itemKind: string; warning: string; shelfLife: string; history: readonly LotRuleDecision[]; reason: string;
}): { ok: true; value: SetLotRuleInput } | { ok: false; problem: RuleProblem } {
  const w = daysInput(f.warning, 0, MAX_WARNING_DAYS);
  if (!w.ok) return { ok: false, problem: { kind: 'warning' } };
  let shelf: number | null = null;
  if (SHELF_LIFE_KINDS.has(f.itemKind) && f.shelfLife.trim() !== '') {
    const s = daysInput(f.shelfLife, 1, MAX_SHELF_LIFE_DAYS);
    if (!s.ok) return { ok: false, problem: { kind: 'shelf' } };
    shelf = s.value;
  }
  return {
    ok: true,
    value: {
      decision_id: ids.decision_id, warning_days: w.value, shelf_life_days: shelf,
      expected_decision_id: setStamp(f.history), reason: f.reason.trim(),
    },
  };
}

/** A clear's body: against the rule in force, which the caller has checked there is. */
export function clearRuleBody(ids: { decision_id: string }, inForce: LotRuleDecision, reason: string): ClearLotRuleInput {
  return { decision_id: ids.decision_id, expected_decision_id: inForce.decision_id, reason: reason.trim() };
}

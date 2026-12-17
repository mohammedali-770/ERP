/**
 * When a screen may read itself again on its own (screens/useRefresh.tsx), kept out of .tsx so
 * test/refresh.test.ts can read it. The Spicy Meal system's rule: waiting screens check every
 * 20 seconds, and never while someone is typing.
 */

/** How often a waiting screen reads again: the Spicy Meal system's 20 seconds. */
export const REFRESH_EVERY_MS = 20_000;

/** What the rule reads of the page: whether it is in front, and what has the keyboard. */
export interface PageState {
  readonly visibilityState: string;
  readonly activeElement: { readonly tagName: string; readonly isContentEditable?: boolean } | null;
}

/** The tags a person types or chooses in: a refresh then waits, so nothing moves under them. */
const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Only with the tab in front, and with nothing being typed or chosen. */
export function mayRefresh(page: PageState): boolean {
  if (page.visibilityState !== 'visible') return false;
  const a = page.activeElement;
  return a === null || !(TYPING.has(a.tagName) || a.isContentEditable === true);
}

/**
 * Whether a read was asked by the tick, not by the person: a quiet read keeps what is shown
 * until its answer arrives, instead of drawing "Loading" over it. `last` is the tick the
 * screen read last; the caller stores `tick` after asking.
 */
export function quietRead(last: number, tick: number): boolean {
  return last !== tick;
}

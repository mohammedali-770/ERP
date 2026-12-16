/**
 * A person's own language and favourite screens, kept on the person (0035, ADR-0043; the
 * owner's answers of 2026-12-16). Plain TypeScript so `npm test` holds it; App.tsx and
 * screens/ScreenSearch.tsx are the thin side.
 *
 * THE LANGUAGE: the browser's choice opens the sign-in page, as before (session.ts). Once
 * signed in, the person's saved language wins, and every change they make is saved on them,
 * so the next computer they sign in at opens in it.
 *
 * FAVOURITES: menu ids, at most 24, in the order starred. A star is one screen added or
 * taken out, never a whole list sent, so two tabs starring two screens keep both. A screen
 * the person may no longer open is not shown (screen-search.ts, entriesFor); it stays saved,
 * and comes back if access does.
 *
 * Requirements: PRG-014 · CAP-P04
 */
import type { Failure } from './api.ts';
import type { Lang } from './i18n.ts';

export const MAX_FAVOURITES = 24;

/** The language to show once the person's preferences are read: theirs, if they chose one. */
export function signedInLanguage(saved: Lang | null, current: Lang): Lang {
  return saved ?? current;
}

/** The favourites with `id` starred or unstarred, as 0035 will record them. */
export function withStar(favourites: readonly string[], id: string, starred: boolean): string[] {
  const rest = favourites.filter((f) => f !== id);
  return starred ? (favourites.includes(id) ? [...favourites] : [...rest, id]) : rest;
}

/** Whether another screen may be starred. */
export function canStarMore(favourites: readonly string[]): boolean {
  return favourites.length < MAX_FAVOURITES;
}

/**
 * Whether a refused star or language means the saved preferences already say so: another
 * tab or computer made the same change. Nothing is wrong; the screen reads them again.
 */
export function alreadySo(f: Failure): boolean {
  return f.constraint === 'person_preference_unchanged';
}

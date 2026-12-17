/**
 * The how-to guide (Spicy Meal merge plan, Phase D, 2026-12-17): every screen has a short guide
 * of its own, in English and Arabic, opened from the "?" in the top bar beside the screen, as the
 * Spicy Meal ERP's help panel is. It says what the screen is for, the steps to use it and a few
 * tips. The words are written for this console's own screens (help-content.ts); none is copied
 * from the other system, whose screens differ.
 *
 * A guide is keyed by the menu entry its screen belongs to (route.ts navIdOf), or `home` for
 * the launcher, so a record opened from a list shares its list's guide.
 *
 * Plain TypeScript, so `npm test` exercises it; screens/Help.tsx is the panel around it.
 */
import type { Lang } from './i18n.ts';

/** One sentence in both languages: [English, Arabic]. `**words**` are set in bold. */
export type Both = readonly [en: string, ar: string];

export interface HelpTopic {
  /** What the screen is for, in a sentence or two. */
  readonly what: Both;
  /** The steps of its usual job, in order. */
  readonly steps: readonly Both[];
  /** Things worth knowing that are not a step. */
  readonly tips?: readonly Both[];
}

export function inLang(both: Both, lang: Lang): string {
  return lang === 'ar' ? both[1] : both[0];
}

/** A sentence cut into plain and bold runs at its `**` marks. */
export function runs(text: string): { readonly text: string; readonly bold: boolean }[] {
  return text.split('**').map((part, i) => ({ text: part, bold: i % 2 === 1 })).filter((r) => r.text !== '');
}

/** The guide for a screen, by its menu entry, or `home` for the launcher; null where none is written. */
export function helpFor(topics: Readonly<Record<string, HelpTopic>>, navId: string | null): HelpTopic | null {
  return topics[navId ?? 'home'] ?? null;
}

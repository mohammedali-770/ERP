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

/** One application's guides on the help page, in its menu order. */
export interface HelpChapter {
  readonly id: string;
  readonly labelKey: string;
  readonly guides: readonly { readonly id: string; readonly labelKey: string; readonly topic: HelpTopic }[];
}

/**
 * The help page (gap 22, "a user manual per role"): the guides of the screens this person may
 * open, by application, as the menu lists them; each screen once, and a screen with no guide
 * left out. The groups passed are the menu already cut to the viewer (navigation.ts), so the
 * manual is the person's role's.
 */
export function helpChapters(
  groups: readonly { readonly id: string; readonly labelKey: string; readonly items: readonly { readonly id: string; readonly labelKey: string }[] }[],
  topics: Readonly<Record<string, HelpTopic>>,
): HelpChapter[] {
  const seen = new Set<string>();
  return groups
    .map((g) => ({
      id: g.id,
      labelKey: g.labelKey,
      guides: g.items.flatMap((i) => {
        const topic = topics[i.id];
        if (topic === undefined || seen.has(i.id)) return [];
        seen.add(i.id);
        return [{ id: i.id, labelKey: i.labelKey, topic }];
      }),
    }))
    .filter((c) => c.guides.length > 0);
}

/** A name as a step writes it and as a control shows it: spaces squeezed, case and closing marks ignored. */
export function plainName(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/[.:…]+$/u, '').toLocaleLowerCase();
}

/**
 * "Show me" (his help's): which of a step's bold names a control on the screen carries. `shown` is
 * each control's visible text, in the screen's order; the first control matching the first name
 * that any matches is the one to point at. Null when the step names nothing on the screen now.
 */
export function showMeIndex(step: string, shown: readonly string[]): number | null {
  const names = runs(step).filter((r) => r.bold).map((r) => plainName(r.text));
  const plain = shown.map(plainName);
  for (const name of names) {
    const i = plain.indexOf(name);
    if (name !== '' && i !== -1) return i;
  }
  return null;
}

/**
 * Getting around the console: the screen search (Ctrl K) and recent screens (the
 * feature-gap plan's Phase 1, gaps 2 and 3). Favourite screens are kept on the person,
 * with their language (the owner's answer of 2026-12-16), and arrive with that record.
 *
 * Plain TypeScript, as navigation.ts is, so `npm test` exercises it; screens/ScreenSearch.tsx is
 * the thin dialog around it.
 *
 * WHAT IT SEARCHES: the menu's own entries, after visibleNavigation() has removed what the
 * viewer may not open, and the bell's page when the bell is shown. Nothing else: a screen
 * the menu does not offer is never offered here, so the search can show no door the menu
 * hides. Like the menu, it is NOT A CONTROL (CAP-P04): every route asks the database.
 *
 * Both languages are searched whichever is shown, so a person who knows a screen by its
 * English name finds it from the Arabic console, and Arabic is matched without its
 * diacritics and with its alef, ya and ta marbuta forms folded together, as people type it.
 *
 * WHERE RECENT SCREENS ARE KEPT: in this browser's localStorage, one list per person
 * (keyed by the session's person id, never their name), holding menu ids and nothing
 * else. A stored id is shown only while the viewer may still open its entry, so losing
 * access removes it from the list without anything being rewritten.
 *
 * Requirements: CAP-P04 · PRG-014
 */
import { STRINGS, asKey, type Lang } from './i18n.ts';
import type { NavGroup } from './navigation.ts';
import type { StorageLike } from './session.ts';

/** One screen the search can open. `id` is the menu id, which is also its URL hash. */
export interface ScreenEntry {
  readonly id: string;
  readonly labelKey: string;
  readonly groupKey: string | null;
}

/** The bell's page is not in the menu; it is a screen all the same. */
const BELL: ScreenEntry = { id: 'notifications', labelKey: 'notifications', groupKey: null };

/** The entries to search: the menu as the viewer sees it, then the bell's page when shown. */
export function screenEntries(visible: readonly NavGroup[], seesBell: boolean): ScreenEntry[] {
  const entries: ScreenEntry[] = visible.flatMap((g) => g.items.map((i) => ({ id: i.id, labelKey: i.labelKey, groupKey: g.labelKey })));
  if (seesBell) entries.push(BELL);
  return entries;
}

/**
 * Text as it is compared: lower case, Arabic diacritics and tatweel removed, the forms of
 * alef, ya and ta marbuta folded, and runs of spaces made one.
 */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function text(lang: Lang, key: string | null): string {
  if (key === null) return '';
  const k = asKey(key);
  return k === null ? key : STRINGS[lang][k];
}

/** How well `query` matches `target`: 3 whole start, 2 a word's start, 1 anywhere, 0 none. */
function score(target: string, query: string): number {
  if (target.startsWith(query)) return 3;
  if (target.split(' ').some((w) => w.startsWith(query))) return 2;
  return target.includes(query) ? 1 : 0;
}

/**
 * The entries matching `query`, best first. Every word typed must match the screen's name
 * or its group's name, in either language; a name counts twice its group. Ties keep the
 * menu's order. An empty query matches nothing: the dialog shows recent screens instead.
 */
export function searchScreens(entries: readonly ScreenEntry[], query: string): ScreenEntry[] {
  const words = normalise(query).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const ranked: { entry: ScreenEntry; rank: number; order: number }[] = [];
  entries.forEach((entry, order) => {
    const names = (['en', 'ar'] as const).map((l) => normalise(text(l, entry.labelKey)));
    const groups = (['en', 'ar'] as const).map((l) => normalise(text(l, entry.groupKey)));
    let rank = 0;
    for (const word of words) {
      const best = Math.max(...names.map((n) => score(n, word) * 2), ...groups.map((g) => score(g, word)));
      if (best === 0) return;
      rank += best;
    }
    ranked.push({ entry, rank, order });
  });
  return ranked.sort((a, b) => b.rank - a.rank || a.order - b.order).map((r) => r.entry);
}

export const MAX_RECENT = 8;
const NAV_ID = /^[a-z][a-z0-9_]{0,63}$/;
const PERSON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses what was stored: menu ids, most recent first. Anything else reads as nothing kept. */
export function parseRecent(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const id of v) {
      if (typeof id === 'string' && NAV_ID.test(id) && !out.includes(id)) out.push(id);
      if (out.length === MAX_RECENT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** `id` visited: moved to the front of the recent list, which keeps the last MAX_RECENT. */
export function visit(recent: readonly string[], id: string): string[] {
  if (!NAV_ID.test(id)) return [...recent];
  return [id, ...recent.filter((r) => r !== id)].slice(0, MAX_RECENT);
}

/** The stored ids the viewer may still open, as entries, in the stored order. */
export function entriesFor(stored: readonly string[], entries: readonly ScreenEntry[]): ScreenEntry[] {
  return stored.flatMap((id) => entries.filter((e) => e.id === id));
}

export interface RecentStore {
  read(): string[];
  write(recent: readonly string[]): void;
}

/**
 * One person's recent screens in this browser. Without a person id of the session's shape
 * nothing is read or kept, and storage that is missing or throws keeps nothing, as the
 * language does.
 */
export function recentStore(storage: StorageLike | null, personId: string): RecentStore {
  const key = PERSON.test(personId) ? `erp.console.recent.${personId.toLowerCase()}` : null;
  return {
    read() {
      if (key === null) return [];
      try {
        return parseRecent(storage?.getItem(key) ?? null);
      } catch {
        return [];
      }
    },
    write(recent) {
      if (key === null) return;
      try {
        storage?.setItem(key, JSON.stringify(recent.slice(0, MAX_RECENT)));
      } catch {
        // Kept for this page only.
      }
    },
  };
}

/** Whether a key press opens the search: Ctrl K, or ⌘ K on a Mac. */
export function opensScreenSearch(e: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean; readonly shiftKey: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K' || e.key === 'ك');
}

/**
 * Whether every word typed matches one of the names (translation keys), in either language,
 * as the screen search matches: the sidebar's filter box (navigation.ts, filterMenu()).
 */
export function labelsMatch(labelKeys: readonly string[], query: string): boolean {
  const words = normalise(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const names = labelKeys.flatMap((k) => (['en', 'ar'] as const).map((l) => normalise(text(l, k))));
  return words.every((w) => names.some((n) => score(n, w) > 0));
}

const GROUP_KEY = /^nav_[a-z_]{1,40}$/;

/** Parses the sidebar sections stored open: group keys. Anything else reads as none open. */
export function parseOpenGroups(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((k): k is string => typeof k === 'string' && GROUP_KEY.test(k)))].slice(0, 32);
  } catch {
    return [];
  }
}

export interface OpenGroupsStore {
  read(): string[];
  write(open: readonly string[]): void;
}

/**
 * Which sidebar sections one person keeps open in this browser (owner answer S2, 2026-12-17),
 * kept as the recent screens are: by the session's person id, group keys and nothing else.
 */
export function openGroupsStore(storage: StorageLike | null, personId: string): OpenGroupsStore {
  const key = PERSON.test(personId) ? `erp.console.menu-open.${personId.toLowerCase()}` : null;
  return {
    read() {
      if (key === null) return [];
      try {
        return parseOpenGroups(storage?.getItem(key) ?? null);
      } catch {
        return [];
      }
    },
    write(open) {
      if (key === null) return;
      try {
        storage?.setItem(key, JSON.stringify(parseOpenGroups(JSON.stringify(open))));
      } catch {
        // Kept for this page only.
      }
    },
  };
}

/**
 * The launcher (Spicy Meal merge plan, Phase A, 2026-12-17): the first screen after signing
 * in, as the Spicy Meal ERP draws it — a greeting, a search box, the person's favourites and
 * recent screens, and one tile per application they may open.
 *
 * Plain TypeScript, as navigation.ts is, so `npm test` exercises it; screens/Launcher.tsx is
 * the markup around it. Like the menu it is NOT A CONTROL (CAP-P04): a tile links to a hash,
 * and every route asks the database.
 */
import { builtEntries, filterMenu, type MenuEntry, type MenuGroup } from './navigation.ts';
import { labelsMatch } from './screen-search.ts';

/** The hour in Riyadh, 0 to 23, whatever the device's own clock zone is. */
export function riyadhHour(now: Date): number {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 0;
}

/** The greeting for an hour: before noon morning, before six afternoon, then evening. */
export function greetingKey(hour: number): 'lx_morning' | 'lx_afternoon' | 'lx_evening' {
  return hour < 12 ? 'lx_morning' : hour < 18 ? 'lx_afternoon' : 'lx_evening';
}

/** What a tile says under its name: how many screens it opens, or that none is built yet. */
export function tileCount(group: MenuGroup): { key: 'lx_screen_count' | 'lx_one_screen' | 'lx_soon_only'; n: number } {
  const n = builtEntries(group).length;
  return n === 0 ? { key: 'lx_soon_only', n } : n === 1 ? { key: 'lx_one_screen', n } : { key: 'lx_screen_count', n };
}

/** One screen found by the launcher's search, with the application it is in. */
export interface FoundScreen {
  readonly entry: MenuEntry;
  readonly app: MenuGroup;
}

/**
 * What the launcher's search finds: the applications whose name or description matches, and
 * every screen whose own name matches, in either language. Planned screens are found too; they
 * open the "not built yet" page. An empty search finds nothing: the launcher shows its tiles.
 */
export function launcherSearch(groups: readonly MenuGroup[], query: string): { apps: MenuGroup[]; screens: FoundScreen[] } {
  if (query.trim() === '') return { apps: [], screens: [] };
  const apps = groups.filter((g) => labelsMatch([g.labelKey, g.descKey], query));
  const screens = filterMenu(groups, query, (keys, q) => labelsMatch(keys.slice(0, 1), q))
    .flatMap((g) => g.entries.map((entry) => ({ entry, app: groups.find((x) => x.id === g.id)! })));
  return { apps, screens };
}

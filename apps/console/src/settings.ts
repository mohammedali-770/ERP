/**
 * The settings page (Spicy Meal merge plan, Phase E; feature-gap 9, "one settings page"): every
 * setting the console keeps, gathered on one page in Administration, as the Spicy Meal ERP's
 * Settings screen gathers its order cut-off, purchase approval limit, second payment approval,
 * reminders and first day of the week.
 *
 * Here each setting stays a recorded decision on its own page, with its own rights and its own
 * history, so this page holds no setting of its own and writes nothing: it is a map. Each row is
 * shown only where its page would open (navigation.ts itemIsVisible); the settings his system
 * has and this one does not yet are listed as "Soon", as planned menu entries are (owner answer
 * S1, 2026-12-17).
 *
 * Plain TypeScript, so `npm test` exercises it; screens/Settings.tsx draws it.
 */
import { NAVIGATION, itemIsVisible, type NavItem, type Viewer } from './navigation.ts';

/** One setting: the menu entry whose page keeps it, and a line saying what it decides. */
export interface SettingRow {
  /** The menu entry (navigation.ts) whose page keeps the setting; its visibility is the row's. */
  readonly navId: string;
  /** Where the row links: the entry's own page, or one of its sub-pages. */
  readonly hash: string;
  readonly labelKey: string;
  readonly descKey: string;
}

/** A setting his system has and this one does not yet. */
export interface SoonRow {
  readonly labelKey: string;
  readonly descKey: string;
}

export interface SettingsSection {
  readonly titleKey: string;
  readonly rows: readonly SettingRow[];
  readonly soon?: readonly SoonRow[];
}

const row = (navId: string, descKey: string, sub?: { hash: string; labelKey: string }): SettingRow => ({
  navId,
  hash: sub?.hash ?? `#${navId}`,
  labelKey: sub?.labelKey ?? labelKeyOf(navId),
  descKey,
});

function labelKeyOf(navId: string): string {
  const item = entry(navId);
  if (item === undefined) throw new Error(`settings: no menu entry ${navId}`);
  return item.labelKey;
}

function entry(navId: string): NavItem | undefined {
  return NAVIGATION.flatMap((g) => g.items).find((i) => i.id === navId);
}

/** Every setting, by what it is about. Order is the page's. */
export const SETTINGS: readonly SettingsSection[] = [
  {
    titleKey: 'settings_ordering',
    rows: [
      row('order_cutoffs', 'settings_order_cutoffs'),
      row('par_levels', 'settings_par_levels'),
      row('replenishment_sources', 'settings_replenishment_sources'),
    ],
  },
  {
    titleKey: 'settings_purchasing',
    rows: [row('purchase_limits', 'settings_purchase_limits')],
  },
  {
    titleKey: 'settings_places',
    rows: [
      row('facilities', 'settings_facilities'),
      row('branch_closings', 'settings_branch_closings'),
      row('transfer_prices', 'settings_transfer_prices'),
    ],
  },
  {
    titleKey: 'settings_finance',
    rows: [
      row('payment_requests', 'settings_spend_lists', { hash: '#payment_requests/lists', labelKey: 'spend_title' }),
      row('payment_requests', 'settings_reminders_desc', { hash: '#payment_requests/reminders', labelKey: 'settings_reminders' }),
      row('payment_requests', 'settings_second_approval_desc', { hash: '#payment_requests/second-approval', labelKey: 'settings_second_approval' }),
      row('payment_requests', 'settings_purchase_budgets_desc', { hash: '#payment_requests/purchase-budgets', labelKey: 'settings_purchase_budgets' }),
    ],
    soon: [
      { labelKey: 'settings_due_horizon', descKey: 'settings_due_horizon_desc' },
      { labelKey: 'settings_week_start', descKey: 'settings_week_start_desc' },
    ],
  },
  {
    titleKey: 'settings_people',
    rows: [
      row('users', 'settings_users'),
      row('roles', 'settings_roles'),
      row('teams', 'settings_teams'),
    ],
  },
  {
    titleKey: 'settings_system',
    rows: [
      row('capabilities', 'settings_capabilities'),
      row('lazywait', 'settings_lazywait'),
    ],
  },
];

/** Every menu entry a setting lives on: the settings entry is shown wherever one of them is. */
export const SETTINGS_PAGES: readonly string[] = [...new Set(SETTINGS.flatMap((s) => s.rows.map((r) => r.navId)))];

/**
 * The page as this viewer sees it: each row only where its page opens, and a section only with a
 * row or a "Soon" line in it. The "Soon" lines are shown to whoever sees the page at all.
 */
export function settingsFor(viewer: Viewer): SettingsSection[] {
  return SETTINGS
    .map((s) => ({ ...s, rows: s.rows.filter((r) => { const e = entry(r.navId); return e !== undefined && itemIsVisible(e, viewer); }) }))
    .filter((s) => s.rows.length > 0 || (s.soon ?? []).length > 0);
}

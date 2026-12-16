/**
 * What the preferences function asks the database: 0035's route and its read.
 *
 * As every module's: the person is the FIRST argument and its own, never inside an input
 * object, and the only caller is ./preferences.ts, which passes `session.personId` there and
 * nothing else (ADR-0025). The decision time is not a parameter: the driver passes now().
 */

/** A person's preferences, as erp.my_preferences() answers them. */
export interface PreferencesRow {
  /** 'ar' or 'en'; null where the person never chose one. */
  readonly language: 'ar' | 'en' | null;
  /** Menu ids, in the order starred. */
  readonly favourites: readonly string[];
  /** The latest decision about them; null where the person never saved anything. */
  readonly as_of_decision_id: string | null;
}

export type PreferenceInput =
  | { readonly decisionId: string; readonly kind: 'language_set'; readonly language: 'ar' | 'en' }
  | { readonly decisionId: string; readonly kind: 'favourite_added' | 'favourite_removed'; readonly screenId: string };

export interface PreferencesDb {
  myPreferences(personId: string): Promise<PreferencesRow>;
  saveMyPreference(personId: string, input: PreferenceInput): Promise<void>;
}

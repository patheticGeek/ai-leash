import type { Preferences } from "@ai-leash/core/types";

/** What a panel over some of the user's preferences takes: their values now,
 * and a change to any of them (applied at once, saved by the app). */
export interface PreferencesProps<K extends keyof Preferences> {
  values: Pick<Preferences, K>;
  onChange: (patch: Partial<Pick<Preferences, K>>) => void;
}

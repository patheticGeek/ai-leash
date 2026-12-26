import type {
  HostPreferences,
  UpdatePreferencesParams,
} from "./generated/host.ts";
import type { DevicePreferences } from "./generated/hostLocal.ts";

// How a screen looks and behaves is the device's own. Only the desktop's window
// keeps these with the host (`@ai-leash/core/host-local`).
export type { DevicePreferences };

/** What Settings shows: the computer's preferences and this window's. */
export type Preferences = HostPreferences & DevicePreferences;

/** A change to either: what's left out stays, and `null` takes away what a kind
 * of thread starts with. */
export type PreferencesPatch = UpdatePreferencesParams &
  Partial<DevicePreferences>;

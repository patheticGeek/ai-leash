import type {
  DevicePreferences,
  HostPreferences,
  Preferences,
} from "../types/index.ts";

// UI bounds and the size the font scale is measured against. Rust
// (`preferences.rs`) owns the real defaults and clamps every write, so keep
// these in step with it: they only shape the inputs, never the stored value.
export const DEFAULT_IDE_COMMAND = "code";
export const DEFAULT_UI_FONT_SIZE = 14;
export const DEFAULT_CODE_FONT_SIZE = 12;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 32;
// The message box starts 3 lines tall and grows with its text up to
// `composerMaxRows` before it scrolls.
export const COMPOSER_MIN_ROWS = 3;
export const DEFAULT_COMPOSER_MAX_ROWS = 6;
export const MAX_COMPOSER_MAX_ROWS = 12;
// Settings > Terminal's choices; Rust clamps to 100–100,000.
export const DEFAULT_TERMINAL_SCROLLBACK = 5000;
export const TERMINAL_SCROLLBACK_CHOICES = [1000, 5000, 10000, 50000, 100000];
// Settings > Files' "Excluded from watching": VS Code's own
// `files.watcherExclude` default (VS Code 1.147), as Rust's
// `DEFAULT_WATCHER_EXCLUDE`.
export const DEFAULT_WATCHER_EXCLUDE = [
  ".git/objects/**",
  ".git/subtree-cache/**",
  ".hg/store/**",
  "*/.git/objects/**",
  "*/.git/subtree-cache/**",
  "*/.hg/store/**",
];

const IS_HOST_PREFERENCE = {
  onboardingDone: true,
  ideCommand: true,
  sideThreadDefaultBackend: true,
  sideThreadDefaultModel: true,
  sideThreadDefaultAgentMode: true,
  sideThreadDefaultEffort: true,
  sideThreadDefaultPermission: true,
  projectThreadDefaultBackend: true,
  projectThreadDefaultModel: true,
  projectThreadDefaultAgentMode: true,
  projectThreadDefaultEffort: true,
  projectThreadDefaultPermission: true,
  taskThreadDefaultBackend: true,
  taskThreadDefaultModel: true,
  taskThreadDefaultAgentMode: true,
  taskThreadDefaultEffort: true,
  taskThreadDefaultPermission: true,
  autoResumeOnLimit: true,
  watcherExclude: true,
} as const satisfies Record<keyof HostPreferences, true>;

/** Which of `patch` the host has, and which the device's own preferences. */
export function splitPreferences(patch: Partial<Preferences>): {
  host: Partial<HostPreferences>;
  device: Partial<DevicePreferences>;
} {
  const entries = Object.entries(patch);
  const isHost = ([key]: [string, unknown]) => key in IS_HOST_PREFERENCE;
  return {
    host: Object.fromEntries(entries.filter(isHost)),
    device: Object.fromEntries(entries.filter((entry) => !isHost(entry))),
  };
}

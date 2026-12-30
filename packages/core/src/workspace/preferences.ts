import type {
  DevicePreferences,
  HostPreferences,
  Preferences,
  PreferencesPatch,
  ThreadPick,
  ThreadPickPatch,
  UpdatePreferencesParams,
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
  sideThreads: true,
  projectThreads: true,
  taskThreads: true,
  autoResumeOnLimit: true,
  pickedWorktrees: true,
  ideCommand: true,
  watcherExclude: true,
  onboardingDone: true,
  sends: true,
  character: true,
} as const satisfies Record<keyof HostPreferences, true>;

/** Which of `patch` the computer keeps, and which the device's own. */
export function splitPreferences(patch: PreferencesPatch): {
  host: UpdatePreferencesParams;
  device: Partial<DevicePreferences>;
} {
  const entries = Object.entries(patch);
  const isHost = ([key]: [string, unknown]) => key in IS_HOST_PREFERENCE;
  return {
    host: Object.fromEntries(entries.filter(isHost)),
    device: Object.fromEntries(entries.filter((entry) => !isHost(entry))),
  };
}

function withPick(pick: ThreadPick, patch: ThreadPickPatch = {}): ThreadPick {
  const { agent = null, permission } = pick;
  const isNewAgent = patch.agent !== undefined && patch.agent !== agent;
  // Those of the agent before mean nothing to another.
  const kept = isNewAgent ? { permission } : pick;
  const entries = Object.entries({ ...kept, ...patch });
  return Object.fromEntries(entries.filter(([, value]) => value != null));
}

/** The preferences once `patch` is saved, as far as that can be told here: the
 * host may still clamp or tidy a value. */
export function withPreferences(
  preferences: Preferences,
  { sideThreads, projectThreads, taskThreads, ...rest }: PreferencesPatch,
): Preferences {
  return {
    ...preferences,
    ...rest,
    sideThreads: withPick(preferences.sideThreads, sideThreads),
    projectThreads: withPick(preferences.projectThreads, projectThreads),
    taskThreads: withPick(preferences.taskThreads, taskThreads),
  };
}

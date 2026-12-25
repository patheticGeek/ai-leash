// The computer's own preferences on the phone: what the `preferences.…` methods
// (`rpc.ts`) take and give. `crates/protocol/src/preferences.rs` mirrors it,
// under the same rules as `messages.ts`.
//
// Reading them takes Read, changing them Read & write. How a screen looks isn't
// among them: the phone keeps its own.

import type { HostPreferences, PermissionLevel } from "../types/index.ts";

/** What a new thread starts with. An empty text isn't set: then it's as the
 * thread before it, or the agent's own. */
export interface RemoteThreadDefaults {
  agent: string;
  model: string;
  effort: string;
  /** The agent's own mode. */
  mode: string;
  permission: RemotePermission;
}

type RemotePermission = "ask_first" | "auto_review" | "full_access";

export interface RemotePreferences {
  sideThreads: RemoteThreadDefaults;
  /** A project's own. */
  projectThreads: RemoteThreadDefaults;
  /** A task's, and any other. */
  taskThreads: RemoteThreadDefaults;
  autoResumeOnLimit: boolean;
  /** What the computer's "Open in IDE" runs. */
  ideCommand: string;
  /** Globs of files whose changes the computer doesn't watch for. */
  watcherExclude: string[];
  /** The first-run setup was finished, or skipped. */
  onboardingDone: boolean;
  /** Only to show: it's chosen on the computer. Left out by desktops from
   * before a phone was told. */
  sends?: SendsToPhones;
}

/** What every phone is told besides how the threads are (Settings >
 * Connectivity, "Send to phones"). */
export interface SendsToPhones {
  finished: boolean;
  failed: boolean;
  usageLimit: boolean;
  /** Permission requests and questions. */
  prompts: boolean;
}

export type RemoteThreadsKey = "sideThreads" | "projectThreads" | "taskThreads";

/** What's left out stays. */
export type RemotePreferencesPatch = Partial<
  Omit<RemotePreferences, RemoteThreadsKey | "sends"> &
    Record<RemoteThreadsKey, Partial<RemoteThreadDefaults>>
>;

export interface PreferencesMethods {
  "preferences.get": {
    params: Record<string, never>;
    result: RemotePreferences;
  };
  /** As they are then. `failed` with why, and nothing changed, if a glob isn't
   * one. */
  "preferences.set": {
    params: RemotePreferencesPatch;
    result: RemotePreferences;
  };
}

// ---- As the app has it ------------------------------------------------------

const ROLES = [
  ["sideThreads", "side"],
  ["projectThreads", "project"],
  ["taskThreads", "task"],
] as const;

const FIELDS = [
  ["agent", "Backend"],
  ["model", "Model"],
  ["effort", "Effort"],
  ["mode", "AgentMode"],
] as const;

const LEVELS: Record<RemotePermission, PermissionLevel> = {
  ask_first: "ask-first",
  auto_review: "auto-review",
  full_access: "full-access",
};

/** A permission level it doesn't know shows as the one that asks most. */
export function readPreferences(now: RemotePreferences): HostPreferences {
  const defaults: Record<string, string> = {};
  for (const [threads, role] of ROLES) {
    const { permission, ...texts } = now[threads];
    for (const [field, name] of FIELDS) {
      defaults[`${role}ThreadDefault${name}`] = texts[field] ?? "";
    }
    defaults[`${role}ThreadDefaultPermission`] =
      LEVELS[permission] ?? "ask-first";
  }
  const { autoResumeOnLimit, ideCommand, watcherExclude, onboardingDone } = now;
  return {
    ...(defaults as unknown as HostPreferences),
    autoResumeOnLimit,
    ideCommand,
    watcherExclude,
    onboardingDone,
  };
}

/** A change to them, as the computer takes it. */
export function writePreferences(
  patch: Partial<HostPreferences>,
): RemotePreferencesPatch {
  const { autoResumeOnLimit, ideCommand, watcherExclude, onboardingDone } =
    patch;
  const written: RemotePreferencesPatch = {
    ...(autoResumeOnLimit === undefined ? {} : { autoResumeOnLimit }),
    ...(ideCommand === undefined ? {} : { ideCommand }),
    ...(watcherExclude === undefined ? {} : { watcherExclude }),
    ...(onboardingDone === undefined ? {} : { onboardingDone }),
  };
  for (const [threads, role] of ROLES) {
    const defaults: Partial<RemoteThreadDefaults> = {};
    for (const [field, name] of FIELDS) {
      const value = patch[`${role}ThreadDefault${name}`];
      if (value !== undefined) defaults[field] = value;
    }
    const level = patch[`${role}ThreadDefaultPermission`];
    if (level !== undefined) {
      defaults.permission = level.replace("-", "_") as RemotePermission;
    }
    if (Object.keys(defaults).length > 0) written[threads] = defaults;
  }
  return written;
}

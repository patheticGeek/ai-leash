// The preferences of the demo's computer, as a new one has them: nothing in the
// demo goes by them.

import type {
  PreferencesMethods,
  RemotePreferences,
  RemoteThreadDefaults,
} from "@ai-leash/core/remote";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type PreferencesAnswers = {
  [M in keyof PreferencesMethods]: (
    demo: ComputerLink,
    params: PreferencesMethods[M]["params"],
  ) => PreferencesMethods[M]["result"] | null;
};

const UNSET: RemoteThreadDefaults = {
  agent: "",
  model: "",
  effort: "",
  mode: "",
  permission: "ask_first",
};

const NEW: RemotePreferences = {
  sideThreads: UNSET,
  projectThreads: UNSET,
  taskThreads: UNSET,
  autoResumeOnLimit: true,
  ideCommand: "code",
  watcherExclude: [],
  onboardingDone: true,
  sends: { finished: true, failed: true, usageLimit: true, prompts: true },
};

export function createDemoPreferences() {
  let now = NEW;
  const answers: PreferencesAnswers = {
    "preferences.get": () => now,
    "preferences.set": (_demo, patch) => {
      const { sideThreads, projectThreads, taskThreads, ...rest } = patch;
      now = {
        ...now,
        ...rest,
        sideThreads: { ...now.sideThreads, ...sideThreads },
        projectThreads: { ...now.projectThreads, ...projectThreads },
        taskThreads: { ...now.taskThreads, ...taskThreads },
      };
      return now;
    },
  };
  return {
    answers,
    forget: () => {
      now = NEW;
    },
  };
}

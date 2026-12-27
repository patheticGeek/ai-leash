import { isUsable } from "@ai-leash/core/workspace";
import { checkInstalled, getAgentSettings } from "../data/agentSettings";

/** What the first-run dialog shows: the setup steps, or only the features. */
export type FirstRun = "setup" | "features";

/**
 * Which one this launch needs. The settings loaded at boot can predate the
 * host's check of the built-in agents, which would make a missing one look usable,
 * so this waits for a check of its own (`node --version` and a look on
 * `PATH`; no agent is started).
 */
export async function firstRunAtLaunch(): Promise<FirstRun> {
  try {
    await checkInstalled();
  } catch (e) {
    // Go by what was loaded at boot.
    console.error("couldn't check the built-in agents", e);
  }
  return getAgentSettings().agents.some(isUsable) ? "features" : "setup";
}

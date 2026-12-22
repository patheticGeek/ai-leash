import { isUsable } from "@ai-leash/core/workspace";
import { getRegistry, refreshBuiltinAgents } from "../data/backends";

/** What the first-run dialog shows: the setup steps, or only the features. */
export type FirstRun = "setup" | "features";

/**
 * Which one this launch needs. The registry loaded at boot can predate Rust's
 * check of the built-in agents, which would make a missing one look usable,
 * so this waits for a check of its own (`node --version` and a look on
 * `PATH`; no agent is started).
 */
export async function firstRunAtLaunch(): Promise<FirstRun> {
  try {
    await refreshBuiltinAgents();
  } catch (e) {
    // Go by what was loaded at boot.
    console.error("couldn't check the built-in agents", e);
  }
  return getRegistry().backends.some(isUsable) ? "features" : "setup";
}

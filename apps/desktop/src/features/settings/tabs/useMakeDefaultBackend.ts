import { setDefaultBackend, useDefaultBackendId } from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";

const ROLES = ["sideThread", "projectThread", "taskThread"] as const;

/**
 * Sets the Default backend (`set_default_backend`). The per-thread defaults
 * follow it (their effort and permission pickers show its options), so
 * changing it clears the model, effort and mode of every thread type that
 * follows the default — they belonged to the old agent. Shared by this card's
 * selector and the Agents panel's "Make default" item.
 */
export function useMakeDefaultBackend(): (id: string) => void {
  const defaultId = useDefaultBackendId();
  const roleBackends = {
    sideThread: usePreference("sideThreadDefaultBackend"),
    projectThread: usePreference("projectThreadDefaultBackend"),
    taskThread: usePreference("taskThreadDefaultBackend"),
  };
  const setPreferences = useSetPreferences();

  return (id: string) => {
    if (id === defaultId) return;
    const patch: Record<string, string> = {};
    for (const role of ROLES) {
      if (roleBackends[role]) continue;
      patch[`${role}DefaultModel`] = "";
      patch[`${role}DefaultEffort`] = "";
      patch[`${role}DefaultAgentMode`] = "";
    }
    setPreferences(patch);
    void setDefaultBackend(id);
  };
}

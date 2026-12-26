import { AGENTS, useTopic } from "@ai-leash/client/topics";
import { useEffect } from "react";
import type { ComputerHost } from "./link/computerHosts";

/** What there is to answer a thread, while one is picked (`isOn`). */
export function useModels({ host, topics }: ComputerHost, isOn: boolean) {
  const agents = useTopic(topics, AGENTS, isOn ? {} : null);

  // They may have others by now. The topic tells.
  useEffect(() => {
    if (isOn) host.request("agents.refresh_models", {}).catch(() => {});
  }, [host, isOn]);

  return {
    models: agents.value?.agents ?? null,
    modelsError: agents.error?.message ?? null,
    onReloadModels: agents.retry,
  };
}

import type { Agent, AgentList } from "@ai-leash/core/types";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// The agents a thread can be given, with what each offers, which the host tells
// this window of whenever it changes (`bootAgents`): nothing here fetches them.
// How they're set up is in `agentSettings.ts`.
const LIST = queryOptions<AgentList>({
  queryKey: qk.agents,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

const NO_AGENTS: Agent[] = [];

/** The agents that are turned on, in the order of the settings. */
export function useAgents(): Agent[] {
  return (
    useQuery({ ...LIST, select: ({ agents }) => agents }).data ?? NO_AGENTS
  );
}

/** Follows the agents for as long as the page is there. Resolves once they
 * are. */
export async function bootAgents(): Promise<void> {
  const setList = (list: AgentList) =>
    queryClient.setQueryData(qk.agents, list);
  await new Promise<void>((resolve) => {
    host.subscribe(
      "agents",
      {},
      {
        onState: (list) => {
          setList(list);
          resolve();
        },
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "changed") setList(event.list);
          }
        },
        // The window is still good for the rest.
        onError: (error) => {
          console.error(error);
          resolve();
        },
      },
    );
  });
}

// Models are pulled and removed outside this app, which nobody tells the host
// of. Often enough for a list that changes when you pull a model.
const REFRESH_MS = 60_000;

/** Has the host look for new models now and then. */
export function useModelsRefresh(): void {
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      host.request("agents.refresh_models", {}).catch(console.error);
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
}

/** Whether a model takes images: undefined until that's known. Asked for only
 * while `isAsked` (images are attached), and again each time that turns on. */
export function useSeesImages(
  agent: string,
  model: string,
  isAsked: boolean,
): boolean | undefined {
  const { data } = useQuery({
    queryKey: qk.seesImages(agent, model),
    queryFn: () => host.request("agents.sees_images", { agent, model }),
    enabled: isAsked && agent !== "" && model !== "",
    staleTime: 0,
  });
  return data?.seesImages;
}

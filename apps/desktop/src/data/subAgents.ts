import type { FoundThread, SubAgent } from "@ai-leash/core/types";
import { type SubAgentJob, subAgentJob } from "@ai-leash/core/workspace";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { followed, useFollowed } from "./followed";
import { qk } from "./keys";
import { useFoundThread } from "./threads";

// The sub-agents a thread started, latest first, as the host tells of them.
export const SUB_AGENTS = followed<string, SubAgentJob[]>({
  key: qk.subAgents,
  follow(threadId, set, fail) {
    const take = (subAgents: SubAgent[]) => {
      // One's own tab shows it, too (`useSubAgent`).
      for (const subAgent of subAgents) {
        const key = qk.foundThread(subAgent.id);
        queryClient.setQueryData<FoundThread>(key, { subAgent });
      }
      set(subAgents.map(subAgentJob));
    };
    return host.subscribe(
      "sub_agents",
      { threadId },
      {
        onState: ({ subAgents }) => take(subAgents),
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "changed") take(event.subAgents);
          }
        },
        onError: fail,
      },
    );
  },
});

const NONE: SubAgentJob[] = [];

// Every sub-agent `ownerId` spawned: its running banner and transcript rows
// read this.
export function useSubAgents(ownerId: string | null): SubAgentJob[] {
  const owners = ownerId === null ? [] : [ownerId];
  const [told] = useFollowed(SUB_AGENTS, owners);
  return told?.value ?? NONE;
}

// Several threads' sub-agents in one list: the open thread's and its side
// threads' (`useShownSubAgents`), with how that stands for the Sub-agents tab's
// loading and error states. No owners (a new thread) is never "loading".
export function useSubAgentsOf(ownerIds: readonly string[]) {
  const all = useFollowed(SUB_AGENTS, ownerIds);
  return {
    jobs: all.flatMap(({ value }) => value ?? NONE),
    isLoading: all.some(({ value, error }) => !value && !error),
    error: all.find(({ error }) => error)?.error,
    refetch: () => ownerIds.forEach(SUB_AGENTS.retry),
  };
}

// One sub-agent by its own id, whoever spawned it. Undefined until it has
// loaded, and when no sub-agent has that id.
export function useSubAgent(subThreadId: string): SubAgentJob | undefined {
  const agent = useFoundThread(subThreadId)?.subAgent;
  return agent && subAgentJob(agent);
}

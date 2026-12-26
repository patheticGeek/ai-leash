import { type SubAgentJob, subAgentJob } from "@ai-leash/core/workspace";
import {
  type UseQueryResult,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { useTauriEvent } from "../lib/useTauriEvent";
import { useAppStore } from "../store";
import { qk } from "./keys";
import { useFoundThread } from "./threads";

async function listSubAgents(threadId: string): Promise<SubAgentJob[]> {
  const { subAgents } = await host.request("threads.sub_agents", { threadId });
  return subAgents.map(subAgentJob);
}

const NONE: SubAgentJob[] = [];

// Every sub-agent `ownerId` spawned, newest first — its running banner and
// transcript rows read this. Kept live by `useSubAgentsListener` (mounted
// once in `App.tsx`), never by per-sub-agent listeners.
export function useSubAgents(ownerId: string | null): SubAgentJob[] {
  const { data } = useQuery({
    queryKey: qk.subAgents(ownerId ?? ""),
    queryFn: () => listSubAgents(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return data ?? NONE;
}

const combineSubAgents = (queries: UseQueryResult<SubAgentJob[]>[]) => ({
  jobs: queries.flatMap((q) => q.data ?? NONE),
  isLoading: queries.some((q) => q.isPending),
  error: queries.find((q) => q.error)?.error ?? null,
  refetch: () => Promise.all(queries.map((q) => q.refetch())),
});

// Several threads' sub-agents in one list: the open thread's and its side
// threads' (`useShownSubAgents`), with the queries' state for the Sub-agents
// tab's loading and error states. No owners (a new thread) is never "loading".
export function useSubAgentsOf(ownerIds: readonly string[]) {
  return useQueries({
    queries: ownerIds.map((id) => ({
      queryKey: qk.subAgents(id),
      queryFn: () => listSubAgents(id),
    })),
    combine: combineSubAgents,
  });
}

// One sub-agent by its own id, whoever spawned it. Undefined until it has
// loaded, and when no sub-agent has that id.
export function useSubAgent(subThreadId: string): SubAgentJob | undefined {
  const agent = useFoundThread(subThreadId)?.subAgent;
  return agent && subAgentJob(agent);
}

// Carries ids in its payload, so one always-mounted listener covers every
// thread. It fires when a sub-agent starts, when it finishes and when it's
// deleted, also with its thread or as that is cleared.
export function useSubAgentsListener() {
  useTauriEvent<{ threadId: string; ownerId: string; lifecycle: string }>(
    "sub_agent://lifecycle",
    ({ threadId, ownerId, lifecycle }) => {
      void queryClient.invalidateQueries({ queryKey: qk.subAgents(ownerId) });
      void queryClient.invalidateQueries({
        queryKey: qk.foundThread(threadId),
      });
      if (lifecycle === "deleted") {
        useAppStore.getState().closeThreadTabs(threadId);
      }
    },
  );
}

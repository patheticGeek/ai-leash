import type { SubAgentSummary } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

// One sub-agent as the UI uses it — the backend's `SubAgentSummary` with
// millisecond timestamps (the elapsed-time displays compare against
// `Date.now()`) and the field names the Sub-agents tab has always used.
export interface SubAgentJob {
  subThreadId: string;
  ownerThreadId: string;
  description: string;
  status: SubAgentSummary["status"];
  startedAt: number;
  endedAt?: number;
  model: string;
  effort?: string;
  // Stopped on a usage limit that resets then (epoch ms); see
  // `SubAgentSummary.rateLimitResetAt`.
  rateLimitResetAt?: number;
}

function toJob(r: SubAgentSummary): SubAgentJob {
  return {
    subThreadId: r.id,
    ownerThreadId: r.ownerThreadId,
    description: r.description,
    status: r.status,
    startedAt: r.startedAt * 1000,
    endedAt: r.finishedAt ? r.finishedAt * 1000 : undefined,
    model: r.model,
    effort: r.effort ?? undefined,
    rateLimitResetAt: r.rateLimitResetAt ?? undefined,
  };
}

async function listSubAgents(ownerId: string): Promise<SubAgentJob[]> {
  return (await api.listSubAgents(ownerId)).map(toJob);
}

const NONE: SubAgentJob[] = [];

// Every sub-agent `ownerId` spawned, newest first — the Sub-agents tab and
// every running-count badge read this. Kept live by `useSubAgentsListener`
// (mounted once in `App.tsx`), never by per-sub-agent listeners.
export function useSubAgents(ownerId: string | null): SubAgentJob[] {
  return useSubAgentsQuery(ownerId).jobs;
}

// The same query with its state, for the Sub-agents tab's loading and error
// states. A new thread (no owner yet) is never "loading": it has none.
export function useSubAgentsQuery(ownerId: string | null) {
  const query = useQuery({
    queryKey: qk.subAgents(ownerId ?? ""),
    queryFn: () => listSubAgents(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return {
    jobs: query.data ?? NONE,
    isLoading: !!ownerId && query.isPending,
    error: query.error,
    refetch: query.refetch,
  };
}

async function getSubAgent(subThreadId: string): Promise<SubAgentJob | null> {
  const row = await api.getSubAgent(subThreadId);
  return row ? toJob(row) : null;
}

// One sub-agent by its own id, whoever spawned it: `undefined` until it has
// loaded, `null` when no sub-agent has that id. Only fetched when `enabled`
// (a thread mention's chip asks for an id that isn't a listed thread).
export function useSubAgent(
  subThreadId: string | null | undefined,
  enabled: boolean,
): SubAgentJob | null | undefined {
  const { data } = useQuery({
    queryKey: qk.subAgent(subThreadId ?? ""),
    queryFn: () => getSubAgent(subThreadId ?? ""),
    enabled: enabled && !!subThreadId,
  });
  return data;
}

// The one sub-agent whose id starts with `handle` (an agent reply's
// `@thread:<handle>` that names no listed thread), whoever spawned it:
// `undefined` until it has loaded, `null` for none or more than one. Cached
// per handle, so a streamed reply re-rendering its chips asks once; the
// match also fills `useSubAgent`'s cache for the chip it becomes.
export function useSubAgentByHandle(
  handle: string,
  enabled: boolean,
): SubAgentJob | null | undefined {
  const { data } = useQuery({
    queryKey: qk.subAgentByHandle(handle),
    queryFn: async () => {
      const row = await api.findSubAgent(handle);
      if (!row) return null;
      const task = toJob(row);
      queryClient.setQueryData(qk.subAgent(task.subThreadId), task);
      return task;
    },
    enabled,
  });
  return data;
}

// The same, outside React (`showThread`), from the cache when it's there.
export function fetchSubAgent(
  subThreadId: string,
): Promise<SubAgentJob | null> {
  return queryClient.fetchQuery({
    queryKey: qk.subAgent(subThreadId),
    queryFn: () => getSubAgent(subThreadId),
  });
}

export function getSubAgents(ownerId: string): SubAgentJob[] {
  return queryClient.getQueryData<SubAgentJob[]>(qk.subAgents(ownerId)) ?? [];
}

export function setSubAgents(
  ownerId: string,
  updater: (prev: SubAgentJob[]) => SubAgentJob[],
): void {
  queryClient.setQueryData<SubAgentJob[]>(qk.subAgents(ownerId), (old) =>
    updater(old ?? []),
  );
}

// Both events carry ids in their payload, so one always-mounted listener
// each covers every thread — see `useGeneratingListener`'s doc comment
// (`generatingQuery.ts`) for why that beats listening per sub-agent (the
// cause of the two sub-agent status races fixed before this query existed).
// `sub_agent://lifecycle` fires when a sub-agent starts and when it finishes;
// clearing or deleting a thread also drops everything it spawned.
export function useSubAgentsListener() {
  useTauriEvent<{ threadId: string; ownerId: string; lifecycle: string }>(
    "sub_agent://lifecycle",
    (payload) => {
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(payload.ownerId),
      });
      void queryClient.invalidateQueries({
        queryKey: qk.subAgent(payload.threadId),
      });
      void queryClient.invalidateQueries({ queryKey: qk.runningUnderThreads });
    },
  );
  useTauriEvent<{ threadId: string; reason: string }>(
    "thread://changed",
    (payload) => {
      if (payload.reason !== "cleared" && payload.reason !== "deleted") return;
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(payload.threadId),
      });
      // Its sub-agents went with it; a chip naming one says so.
      void queryClient.invalidateQueries({ queryKey: qk.subAgentAll });
    },
  );
}

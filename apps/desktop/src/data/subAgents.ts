import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api, type SubAgentSummary } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

// One sub-agent as the UI uses it — the backend's `SubAgentSummary` with
// millisecond timestamps (the elapsed-time displays compare against
// `Date.now()`) and the field names the Sub Agents tab has always used.
export interface SubAgentTask {
  subSessionId: string;
  parentSessionId: string;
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

function toTask(r: SubAgentSummary): SubAgentTask {
  return {
    subSessionId: r.id,
    parentSessionId: r.parentSessionId,
    description: r.description,
    status: r.status,
    startedAt: r.startedAt * 1000,
    endedAt: r.finishedAt ? r.finishedAt * 1000 : undefined,
    model: r.model,
    effort: r.effort ?? undefined,
    rateLimitResetAt: r.rateLimitResetAt ?? undefined,
  };
}

async function listSubAgents(ownerId: string): Promise<SubAgentTask[]> {
  return (await api.listSubAgents(ownerId)).map(toTask);
}

const NONE: SubAgentTask[] = [];

// Every sub-agent `ownerId` spawned, newest first — the Sub Agents tab and
// every running-count badge read this. Kept live by `useSubAgentsListener`
// (mounted once in `App.tsx`), never by per-sub-agent listeners.
export function useSubAgents(ownerId: string | null): SubAgentTask[] {
  return useSubAgentsQuery(ownerId).tasks;
}

// The same query with its state, for the Sub agents tab's loading and error
// states. A new thread (no owner yet) is never "loading": it has none.
export function useSubAgentsQuery(ownerId: string | null) {
  const query = useQuery({
    queryKey: qk.subAgents(ownerId ?? ""),
    queryFn: () => listSubAgents(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return {
    tasks: query.data ?? NONE,
    isLoading: !!ownerId && query.isPending,
    error: query.error,
    refetch: query.refetch,
  };
}

async function getSubAgent(subSessionId: string): Promise<SubAgentTask | null> {
  const row = await api.getSubAgent(subSessionId);
  return row ? toTask(row) : null;
}

// One sub-agent by its own id, whoever spawned it: `undefined` until it has
// loaded, `null` when no sub-agent has that id. Only fetched when `enabled`
// (a chat reference's chip asks for an id that isn't a listed chat).
export function useSubAgent(
  subSessionId: string | null | undefined,
  enabled: boolean,
): SubAgentTask | null | undefined {
  const { data } = useQuery({
    queryKey: qk.subAgent(subSessionId ?? ""),
    queryFn: () => getSubAgent(subSessionId ?? ""),
    enabled: enabled && !!subSessionId,
  });
  return data;
}

// The one sub-agent whose id starts with `handle` (an agent reply's
// `@chat:<handle>` that names no listed chat), whoever spawned it:
// `undefined` until it has loaded, `null` for none or more than one. Cached
// per handle, so a streamed reply re-rendering its chips asks once; the
// match also fills `useSubAgent`'s cache for the chip it becomes.
export function useSubAgentByHandle(
  handle: string,
  enabled: boolean,
): SubAgentTask | null | undefined {
  const { data } = useQuery({
    queryKey: qk.subAgentByHandle(handle),
    queryFn: async () => {
      const row = await api.findSubAgent(handle);
      if (!row) return null;
      const task = toTask(row);
      queryClient.setQueryData(qk.subAgent(task.subSessionId), task);
      return task;
    },
    enabled,
  });
  return data;
}

// The same, outside React (`openChat`), from the cache when it's there.
export function fetchSubAgent(
  subSessionId: string,
): Promise<SubAgentTask | null> {
  return queryClient.fetchQuery({
    queryKey: qk.subAgent(subSessionId),
    queryFn: () => getSubAgent(subSessionId),
  });
}

export function getSubAgents(ownerId: string): SubAgentTask[] {
  return queryClient.getQueryData<SubAgentTask[]>(qk.subAgents(ownerId)) ?? [];
}

export function setSubAgents(
  ownerId: string,
  updater: (prev: SubAgentTask[]) => SubAgentTask[],
): void {
  queryClient.setQueryData<SubAgentTask[]>(qk.subAgents(ownerId), (old) =>
    updater(old ?? []),
  );
}

// Both events carry ids in their payload, so one always-mounted listener
// each covers every conversation — see `useGeneratingListener`'s doc comment
// (`generatingQuery.ts`) for why that beats listening per sub-agent (the
// cause of the two sub-agent status races fixed before this query existed).
// `agent://lifecycle` fires when a sub-agent starts and when it finishes;
// clearing or deleting a conversation also drops everything it spawned.
export function useSubAgentsListener() {
  useTauriEvent<{ conversationId: string; ownerId: string; lifecycle: string }>(
    "agent://lifecycle",
    (payload) => {
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(payload.ownerId),
      });
      void queryClient.invalidateQueries({
        queryKey: qk.subAgent(payload.conversationId),
      });
      void queryClient.invalidateQueries({ queryKey: qk.runningUnderChats });
    },
  );
  useTauriEvent<{ conversationId: string; reason: string }>(
    "conversation://changed",
    (payload) => {
      if (payload.reason !== "cleared" && payload.reason !== "deleted") return;
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(payload.conversationId),
      });
      // Its sub-agents went with it; a chip naming one says so.
      void queryClient.invalidateQueries({ queryKey: qk.subAgentAll });
    },
  );
}

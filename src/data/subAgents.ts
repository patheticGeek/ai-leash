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
  // The role its chat gave it, if any.
  role?: string;
  // The registry backend it runs on; unset for a sub-agent from an older
  // version.
  backend?: string;
  // A long-lived helper (`start_helper`), which its chat and the user can
  // write to; otherwise a one-shot sub-agent (`spawn_sub_agent`).
  longLived: boolean;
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
    role: r.role ?? undefined,
    backend: r.backend ?? undefined,
    longLived: r.longLived,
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
    },
  );
  useTauriEvent<{ conversationId: string; reason: string }>(
    "conversation://changed",
    (payload) => {
      if (payload.reason !== "cleared" && payload.reason !== "deleted") return;
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(payload.conversationId),
      });
    },
  );
}

/** A helper's role as a label: "reviewer" → "Reviewer". */
export function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** Whether it's a long-lived helper that can still be written to. */
export function isOpenHelper(task: SubAgentTask): boolean {
  return (
    task.longLived && (task.status === "running" || task.status === "idle")
  );
}

/** "Reviewer helper", "Planner sub-agent", "Helper", "Sub-agent". */
export function agentLabel(task: SubAgentTask): string {
  const kind = task.longLived ? "helper" : "sub-agent";
  return task.role
    ? `${roleLabel(task.role)} ${kind}`
    : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** Which side-panel tab lists it: one-shot sub-agents or helpers. */
export type AgentListKind = "subagents" | "helpers";

export function listKindOf(task: SubAgentTask): AgentListKind {
  return task.longLived ? "helpers" : "subagents";
}

/** How many of `ownerId`'s sub-agents and helpers have a turn running. */
export function useRunningAgents(
  ownerId: string | null,
): Record<AgentListKind, number> {
  const tasks = useSubAgents(ownerId);
  const running = { subagents: 0, helpers: 0 };
  for (const t of tasks) {
    if (t.status === "running") running[listKindOf(t)] += 1;
  }
  return running;
}

const STATUS_DOT = {
  running: { variant: "accent", label: "Running" },
  idle: { variant: "neutral", label: "Waiting" },
  done: { variant: "success", label: "Finished" },
  error: { variant: "error", label: "Failed" },
} as const;

/** Its `StatusDot` variant and word. A helper that's done was closed: green
 * like any finished work (design guide: green = done), so it never looks
 * like a grey, still-open "Waiting" one. */
export function statusDotFor(task: Pick<SubAgentTask, "status" | "longLived">) {
  return task.longLived && task.status === "done"
    ? ({ variant: "success", label: "Closed" } as const)
    : STATUS_DOT[task.status];
}
